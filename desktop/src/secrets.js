// Cofre local das credenciais do agente (senha do OBS e token do site).
//
// Guardadas em <dados>/secrets.dat, criptografadas com a proteção do usuário do Windows (DPAPI,
// via safeStorage do Electron): só este usuário, neste Windows, consegue decifrar. Depois de uma
// formatação a chave antiga deixa de existir — por isso o backup leva as credenciais dentro do
// próprio pacote, protegido pela senha do backup (ver backup.js).
//
// O agente continua lendo RUMO_AGENT_OBS_PASSWORD / RUMO_AGENT_SITE_TOKEN: o aplicativo decifra e
// passa por variável de ambiente ao iniciá-lo. Nada daqui vai para logs, janelas ou para o site.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SECRET_KEYS = /** @type {const} */ (["obsPassword", "siteAgentToken"]);
export const SECRET_ENV = { obsPassword: "RUMO_AGENT_OBS_PASSWORD", siteAgentToken: "RUMO_AGENT_SITE_TOKEN" };
const FORMAT = "rumo-a-conquista-secrets";

const secretsPath = (dataDir) => join(dataDir, "secrets.dat");
const configPath = (dataDir) => join(dataDir, "config.json");

function atomicWrite(path, text) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/**
 * Lê as credenciais. Nunca lança: arquivo ausente = nada guardado; arquivo que não decifra
 * (outro usuário/Windows, ou corrompido) = `unreadable: true`, para a tela pedir de novo.
 * @param {string} dataDir
 * @param {{ isEncryptionAvailable(): boolean, decryptString(b: Buffer): string }} safe
 */
export function readSecrets(dataDir, safe) {
  const path = secretsPath(dataDir);
  if (!existsSync(path)) return { values: {}, unreadable: false };
  try {
    const file = JSON.parse(readFileSync(path, "utf8"));
    if (file?.format !== FORMAT || typeof file.values !== "object") throw new Error("formato");
    const values = {};
    for (const key of SECRET_KEYS) {
      const enc = file.values[key];
      if (typeof enc === "string" && enc) values[key] = safe.decryptString(Buffer.from(enc, "base64"));
    }
    return { values, unreadable: false };
  } catch {
    return { values: {}, unreadable: true };
  }
}

/**
 * Grava (substitui) as credenciais. Valor vazio ou ausente = não guardado.
 * Confere lendo de volta antes de retornar.
 */
export function writeSecrets(dataDir, safe, values) {
  if (!safe.isEncryptionAvailable()) throw new Error("A proteção de credenciais do Windows não está disponível");
  const out = {};
  const clean = {};
  for (const key of SECRET_KEYS) {
    const v = typeof values?.[key] === "string" ? values[key] : "";
    if (!v) continue;
    clean[key] = v;
    out[key] = safe.encryptString(v).toString("base64");
  }
  atomicWrite(secretsPath(dataDir), JSON.stringify({ format: FORMAT, version: 1, values: out }, null, 2));
  const back = readSecrets(dataDir, safe);
  if (back.unreadable || SECRET_KEYS.some((k) => (back.values[k] ?? "") !== (clean[k] ?? ""))) {
    throw new Error("As credenciais gravadas não puderam ser conferidas");
  }
  return clean;
}

/** Atualiza só as chaves informadas (as demais ficam como estão). */
export function updateSecrets(dataDir, safe, patch) {
  const current = readSecrets(dataDir, safe);
  const next = { ...(current.unreadable ? {} : current.values) };
  for (const key of SECRET_KEYS) if (key in patch) next[key] = patch[key] ?? "";
  return writeSecrets(dataDir, safe, next);
}

/** Estado sem revelar nada: só se cada credencial existe. */
export function secretsStatus(dataDir, safe) {
  const { values, unreadable } = readSecrets(dataDir, safe);
  return { obsPassword: Boolean(values.obsPassword), siteAgentToken: Boolean(values.siteAgentToken), unreadable };
}

/** Variáveis de ambiente para iniciar o agente com as credenciais do cofre. */
export function secretsEnv(dataDir, safe) {
  const { values } = readSecrets(dataDir, safe);
  const env = {};
  for (const key of SECRET_KEYS) if (values[key]) env[SECRET_ENV[key]] = values[key];
  return env;
}

/**
 * Migração única: tira a senha do OBS e o token do site do config.json (texto aberto) e passa
 * para o cofre. Só remove do config.json depois de gravar e conferir o cofre. Se o Windows não
 * oferecer a proteção, não mexe em nada.
 * @returns {{ migrated: string[], skipped?: string }}
 */
export function migrateSecretsFromConfig(dataDir, safe) {
  const path = configPath(dataDir);
  if (!existsSync(path)) return { migrated: [] };
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return { migrated: [], skipped: "config.json ilegível" };
  }
  const found = SECRET_KEYS.filter((k) => typeof raw[k] === "string" && raw[k].trim() !== "");
  const empty = SECRET_KEYS.filter((k) => k in raw && !found.includes(k));
  if (!found.length && !empty.length) return { migrated: [] };
  if (found.length) {
    if (!safe.isEncryptionAvailable()) return { migrated: [], skipped: "proteção do Windows indisponível" };
    const patch = Object.fromEntries(found.map((k) => [k, raw[k].trim()]));
    updateSecrets(dataDir, safe, patch); // grava e confere; lança se falhar (config.json fica intacto)
  }
  for (const k of [...found, ...empty]) delete raw[k];
  atomicWrite(path, JSON.stringify(raw, null, 2));
  return { migrated: found };
}
