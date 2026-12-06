// Backup e restauração dos dados do agente (para formatar o Windows sem refazer tudo).
//
// Arquivo .rumobackup:
//   "RUMOBKP1" (8 bytes) | tamanho do cabeçalho (uint32 BE) | cabeçalho JSON | dados cifrados | tag (16 bytes)
// Os dados são gzip(JSON) cifrados com AES-256-GCM; a chave vem da senha do backup por scrypt.
// O cabeçalho (formato, versão, data, parâmetros) entra como dado autenticado: qualquer byte
// alterado — no cabeçalho ou nos dados — faz a abertura falhar.
//
// Conteúdo: banco SQLite (cópia consistente via VACUUM INTO), config.json sem credenciais,
// configurações do aplicativo (desktop.json) e as credenciais (senha do OBS, token do site).
// Ficam de fora, porque o aplicativo recria: logs, trava, token de controle local e o som.
//
// A restauração substitui o banco inteiro (não junta registros, então não duplica nada), guarda
// antes uma cópia completa da pasta atual e volta a ela sozinha se algo der errado.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { SECRET_KEYS } from "./secrets.js";

export const BACKUP_FORMAT = "rumo-a-conquista-backup";
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_EXTENSION = "rumobackup";
const MAGIC = Buffer.from("RUMOBKP1", "ascii");
const KDF = { name: "scrypt", N: 1 << 15, r: 8, p: 1 };
const MIN_PASSWORD = 8;
/** Arquivos da pasta de dados levados no backup (além do banco). */
const DATA_FILES = ["config.json", "desktop.json"];
/** Tabelas sem as quais o arquivo não é um banco do agente. */
const REQUIRED_TABLES = ["events", "agent_state"];

export class BackupError extends Error {
  /** @param {"not_backup"|"corrupted"|"unsupported_version"|"wrong_password"|"invalid_db"|"newer_schema"|"weak_password"|"no_data"} code */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const deriveKey = (password, salt, kdf) => scryptSync(password, salt, 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r });

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** Cópia consistente do banco, mesmo com o agente gravando (VACUUM INTO lê um instantâneo). */
export function snapshotDatabase(dbPath, outPath) {
  rmSync(outPath, { force: true });
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.prepare("VACUUM INTO ?").run(outPath);
  } finally {
    db.close();
  }
}

/** Confere um banco e resume o que ele tem (para a tela de confirmação). */
export function inspectDatabase(path, { maxSchema = null } = {}) {
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    const ok = db.prepare("PRAGMA integrity_check").get();
    if (Object.values(ok ?? {})[0] !== "ok") throw new Error("integridade");
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    if (REQUIRED_TABLES.some((t) => !tables.has(t))) throw new Error("tabelas");
    const schema = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (maxSchema !== null && schema > maxSchema) {
      throw new BackupError("newer_schema", `Este backup veio de uma versão mais nova do aplicativo (banco v${schema}; esta versão entende até v${maxSchema}). Atualize o aplicativo antes de restaurar.`);
    }
    const count = (t, where = "") => (tables.has(t) ? Number(db.prepare(`SELECT count(*) AS n FROM ${t} ${where}`).get().n) : 0);
    return {
      schema,
      games: count("game_mappings"),
      library: count("game_library"),
      sessions: count("game_sessions"),
      achievements: count("achievement_states"),
      moments: count("moments"),
      pendingEvents: count("events", "WHERE status IN ('pending','retry_wait','processing')"),
    };
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("invalid_db", "O banco dentro do backup está danificado ou não é do Rumo à Conquista.");
  } finally {
    db?.close();
  }
}

/**
 * Monta o pacote (ainda sem cifrar) a partir da pasta de dados.
 * @param {{ dataDir: string, secrets: Record<string,string>, appVersion?: string, workDir?: string }} options
 */
export function collectPayload({ dataDir, secrets, appVersion = "", workDir = tmpdir() }) {
  const dbPath = join(dataDir, "agent.db");
  if (!existsSync(dbPath)) throw new BackupError("no_data", "Não há dados do agente para copiar nesta pasta.");
  const snap = join(workDir, `rumo-backup-${process.pid}-${Date.now()}.db`);
  try {
    snapshotDatabase(dbPath, snap);
    const files = { "agent.db": readFileSync(snap) };
    for (const name of DATA_FILES) {
      const path = join(dataDir, name);
      if (!existsSync(path)) continue;
      if (name === "config.json") {
        const cfg = readJson(path) ?? {};
        for (const k of SECRET_KEYS) delete cfg[k]; // credenciais vão separadas, nunca no config
        files[name] = Buffer.from(JSON.stringify(cfg, null, 2));
      } else {
        files[name] = readFileSync(path);
      }
    }
    const summary = inspectDatabase(snap);
    const cleanSecrets = {};
    for (const k of SECRET_KEYS) if (typeof secrets?.[k] === "string" && secrets[k]) cleanSecrets[k] = secrets[k];
    return {
      manifest: {
        createdAt: new Date().toISOString(),
        appVersion,
        files: Object.entries(files).map(([name, buf]) => ({ name, size: buf.length, sha256: sha256(buf) })),
        credentials: { obsPassword: Boolean(cleanSecrets.obsPassword), siteAgentToken: Boolean(cleanSecrets.siteAgentToken) },
        summary,
      },
      files: Object.fromEntries(Object.entries(files).map(([n, b]) => [n, b.toString("base64")])),
      secrets: cleanSecrets,
    };
  } finally {
    rmSync(snap, { force: true });
  }
}

/** Cifra o pacote com a senha. */
export function encryptPayload(payload, password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) {
    throw new BackupError("weak_password", `A senha do backup precisa ter pelo menos ${MIN_PASSWORD} caracteres.`);
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt: payload.manifest.createdAt,
    appVersion: payload.manifest.appVersion,
    kdf: { ...KDF, salt: salt.toString("base64") },
    cipher: { name: "aes-256-gcm", iv: iv.toString("base64") },
  };
  const headerBuf = Buffer.from(JSON.stringify(header), "utf8");
  const key = deriveKey(password, salt, KDF);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(headerBuf);
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(payload), "utf8"))), cipher.final()]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(headerBuf.length);
  return Buffer.concat([MAGIC, len, headerBuf, body, cipher.getAuthTag()]);
}

/** Lê só o cabeçalho (sem senha): para dizer se é um backup e de quando. */
export function readHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < MAGIC.length + 4 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new BackupError("not_backup", "Este arquivo não é um backup do Rumo à Conquista.");
  }
  const len = buf.readUInt32BE(MAGIC.length);
  const start = MAGIC.length + 4;
  if (len < 2 || len > 64 * 1024 || start + len + 16 > buf.length) throw new BackupError("corrupted", "O arquivo de backup está incompleto ou danificado.");
  const headerBuf = buf.subarray(start, start + len);
  let header;
  try {
    header = JSON.parse(headerBuf.toString("utf8"));
  } catch {
    throw new BackupError("corrupted", "O arquivo de backup está danificado.");
  }
  if (header?.format !== BACKUP_FORMAT) throw new BackupError("not_backup", "Este arquivo não é um backup do Rumo à Conquista.");
  if (!Number.isInteger(header.formatVersion) || header.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new BackupError("unsupported_version", `Formato de backup v${header.formatVersion} não suportado por esta versão do aplicativo (até v${BACKUP_FORMAT_VERSION}). Atualize o aplicativo.`);
  }
  return { header, headerBuf, body: buf.subarray(start + len, buf.length - 16), tag: buf.subarray(buf.length - 16) };
}

/** Decifra e confere o pacote inteiro. Não grava nada. */
export function decryptBackup(buf, password) {
  const { header, headerBuf, body, tag } = readHeader(buf);
  const kdf = header.kdf ?? {};
  if (kdf.name !== "scrypt" || ![kdf.N, kdf.r, kdf.p].every(Number.isInteger) || kdf.N > 1 << 20) {
    throw new BackupError("corrupted", "O arquivo de backup está danificado.");
  }
  let plain;
  try {
    const key = deriveKey(String(password ?? ""), Buffer.from(kdf.salt, "base64"), kdf);
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(header.cipher.iv, "base64"));
    decipher.setAAD(headerBuf);
    decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    // GCM não separa "senha errada" de "arquivo alterado": os dois falham na autenticação.
    throw new BackupError("wrong_password", "Senha incorreta, ou o arquivo foi alterado depois de criado.");
  }
  let payload;
  try {
    payload = JSON.parse(gunzipSync(plain).toString("utf8"));
  } catch {
    throw new BackupError("corrupted", "O conteúdo do backup está danificado.");
  }
  /** @type {Record<string, Buffer>} */
  const files = {};
  for (const entry of payload?.manifest?.files ?? []) {
    const b64 = payload.files?.[entry.name];
    const data = typeof b64 === "string" ? Buffer.from(b64, "base64") : null;
    if (!data || data.length !== entry.size || sha256(data) !== entry.sha256) {
      throw new BackupError("corrupted", `O arquivo ${entry.name} dentro do backup não confere.`);
    }
    files[entry.name] = data;
  }
  if (!files["agent.db"]) throw new BackupError("corrupted", "O backup não contém o banco do agente.");
  return { header, manifest: payload.manifest, files, secrets: payload.secrets ?? {} };
}

/** Grava o backup em `outPath` (escrita atômica) e confere reabrindo o arquivo gravado. */
export function writeBackupFile(outPath, payload, password) {
  const buf = encryptPayload(payload, password);
  mkdirSync(dirname(outPath), { recursive: true });
  const tmp = `${outPath}.tmp`;
  writeFileSync(tmp, buf);
  decryptBackup(readFileSync(tmp), password); // confere antes de entregar
  renameSync(tmp, outPath);
  return { path: outPath, size: buf.length };
}

/**
 * Abre e valida um backup sem mexer em nada: devolve o resumo para o usuário confirmar.
 * @param {{ file: string, password: string, maxSchema?: number|null, workDir?: string }} options
 */
export function inspectBackup({ file, password, maxSchema = null, workDir = tmpdir() }) {
  const opened = decryptBackup(readFileSync(file), password);
  const probe = join(workDir, `rumo-restore-check-${process.pid}-${Date.now()}.db`);
  try {
    writeFileSync(probe, opened.files["agent.db"]);
    const summary = inspectDatabase(probe, { maxSchema });
    return {
      opened,
      info: {
        createdAt: opened.manifest.createdAt,
        appVersion: opened.manifest.appVersion,
        summary,
        credentials: { obsPassword: Boolean(opened.secrets.obsPassword), siteAgentToken: Boolean(opened.secrets.siteAgentToken) },
      },
    };
  } finally {
    rmSync(probe, { force: true });
  }
}

/**
 * Restaura na pasta de dados. O agente PRECISA estar parado (quem chama garante).
 *  - guarda a pasta atual inteira em <pasta>-antes-da-restauracao-<data>;
 *  - troca banco (e remove -wal/-shm antigos, que pertencem ao banco anterior), config e desktop.json;
 *  - credenciais: grava as do backup; se o backup não tiver uma, mantém a atual;
 *  - qualquer falha volta a pasta ao estado anterior.
 * @param {{ dataDir: string, opened: ReturnType<typeof decryptBackup>, writeSecrets: (s: Record<string,string>) => void,
 *           currentSecrets?: Record<string,string> }} options
 * @returns {{ safetyCopy: string }}
 */
export function restoreBackup({ dataDir, opened, writeSecrets, currentSecrets = {} }) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safetyCopy = join(dirname(dataDir), `${basename(dataDir)}-antes-da-restauracao-${stamp}`);
  mkdirSync(dataDir, { recursive: true });
  cpSync(dataDir, safetyCopy, { recursive: true });
  try {
    for (const suffix of ["-wal", "-shm"]) rmSync(join(dataDir, `agent.db${suffix}`), { force: true });
    const dbTmp = join(dataDir, "agent.db.restaurando");
    writeFileSync(dbTmp, opened.files["agent.db"]);
    renameSync(dbTmp, join(dataDir, "agent.db"));
    for (const name of DATA_FILES) {
      if (!opened.files[name]) continue;
      let data = opened.files[name];
      if (name === "config.json") {
        // Porta e demais ajustes vêm do backup; credenciais nunca ficam no config.
        const cfg = JSON.parse(data.toString("utf8"));
        for (const k of SECRET_KEYS) delete cfg[k];
        data = Buffer.from(JSON.stringify(cfg, null, 2));
      }
      const tmp = join(dataDir, `${name}.restaurando`);
      writeFileSync(tmp, data);
      renameSync(tmp, join(dataDir, name));
    }
    const merged = {};
    for (const k of SECRET_KEYS) {
      const v = opened.secrets[k] || currentSecrets[k] || "";
      if (v) merged[k] = v;
    }
    writeSecrets(merged);
    rmSync(join(dataDir, "agent.lock"), { force: true }); // trava do banco anterior
    return { safetyCopy };
  } catch (error) {
    rollback(dataDir, safetyCopy);
    throw error;
  }
}

/** Devolve a pasta de dados ao estado da cópia de segurança. */
export function rollback(dataDir, safetyCopy) {
  // Remove o que a restauração pode ter criado e que não existia antes; depois repõe a cópia.
  for (const name of ["agent.db", "agent.db-wal", "agent.db-shm", ...DATA_FILES, "secrets.dat"]) rmSync(join(dataDir, name), { force: true });
  cpSync(safetyCopy, dataDir, { recursive: true, force: true });
}
