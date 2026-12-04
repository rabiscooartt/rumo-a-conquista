// Etapa A1 — backup criptografado, restauração, cofre de credenciais e configuração do OBS.
// Tudo em pastas temporárias, com um "safeStorage" falso (cada instância = um Windows/usuário com
// a própria chave). Nenhum teste toca a pasta de dados real, o OBS ou o site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SCHEMA_VERSION } from "../../agent/src/store/database.ts";
import {
  BackupError,
  collectPayload,
  inspectBackup,
  restoreBackup,
  writeBackupFile,
} from "../../desktop/src/backup.js";
import { migrateSecretsFromConfig, readSecrets, secretsEnv, secretsStatus, writeSecrets } from "../../desktop/src/secrets.js";
import { detectObs } from "../../desktop/src/obs-detect.js";
import { testSiteToken, waitObsConnection } from "../../desktop/src/integrations.js";

const OBS_PASS = "senha-obs-de-teste-123";
const TOKEN = "t".repeat(40);
const PASSWORD = "senha-do-backup";

const tmp = (t: { after: (fn: () => void) => void }, prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** DPAPI falso: só decifra com a mesma chave (mesmo "Windows"). */
function fakeSafe(key: string) {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`${key}|${Buffer.from(s).toString("hex")}`),
    decryptString: (b: Buffer) => {
      const [k, hex] = b.toString().split("|");
      if (k !== key) throw new Error("chave de outro usuário");
      return Buffer.from(hex, "hex").toString();
    },
  };
}

/** Pasta de dados com banco real do agente (esquema atual) e um marcador. */
function makeDataDir(dir: string, marker: string, config: Record<string, unknown> = {}) {
  const db = openDatabase(join(dir, "agent.db"));
  db.prepare("INSERT INTO agent_state (key, value, updated_at) VALUES (?, ?, ?)").run("marker", marker, Date.now());
  db.close();
  writeFileSync(join(dir, "config.json"), JSON.stringify({ controlPort: 47821, clipPreSeconds: 120, ...config }, null, 2));
  writeFileSync(join(dir, "desktop.json"), JSON.stringify({ hotkey: "F9" }));
}
function marker(dir: string) {
  const db = openDatabase(join(dir, "agent.db"));
  try {
    return db.prepare("SELECT value FROM agent_state WHERE key = 'marker'").get()?.value;
  } finally {
    db.close();
  }
}
const writer = (dir: string, safe: ReturnType<typeof fakeSafe>) => (values: Record<string, string>) => writeSecrets(dir, safe, values);

function createBackup(t: { after: (fn: () => void) => void }, secrets: Record<string, string> = { obsPassword: OBS_PASS, siteAgentToken: TOKEN }) {
  const src = tmp(t, "bk-src-");
  makeDataDir(src, "do-backup", { clipPreSeconds: 240 });
  const file = join(tmp(t, "bk-out-"), "teste.rumobackup");
  writeBackupFile(file, collectPayload({ dataDir: src, secrets, appVersion: "0.5.0" }), PASSWORD);
  return { src, file };
}

test("1. backup: arquivo criptografado, íntegro, sem credenciais nem dados em texto aberto", (t) => {
  const { file } = createBackup(t);
  const buf = readFileSync(file);
  assert.equal(buf.subarray(0, 8).toString(), "RUMOBKP1");
  for (const plain of [OBS_PASS, TOKEN, "do-backup", "agent_state"]) assert.equal(buf.includes(plain), false, `vazou: ${plain}`);
  const { info, opened } = inspectBackup({ file, password: PASSWORD, maxSchema: SCHEMA_VERSION });
  assert.equal(info.summary.schema, SCHEMA_VERSION);
  assert.deepEqual(info.credentials, { obsPassword: true, siteAgentToken: true });
  assert.equal(JSON.parse(opened.files["config.json"].toString()).obsPassword, undefined);
  assert.throws(() => writeBackupFile(join(tmpdir(), "x.rumobackup"), collectPayload({ dataDir: createBackup(t).src, secrets: {} }), "curta"), (e: BackupError) => e.code === "weak_password");
});

test("2. restauração na mesma instalação: substitui sem duplicar e guarda cópia de segurança", (t) => {
  const { file } = createBackup(t);
  const dir = tmp(t, "bk-same-");
  const safe = fakeSafe("pc-1");
  makeDataDir(dir, "atual");
  writeSecrets(dir, safe, { obsPassword: "antiga" });
  writeFileSync(join(dir, "agent.lock"), "{}");
  const { opened } = inspectBackup({ file, password: PASSWORD, maxSchema: SCHEMA_VERSION });
  const { safetyCopy } = restoreBackup({ dataDir: dir, opened, currentSecrets: readSecrets(dir, safe).values, writeSecrets: writer(dir, safe) });
  t.after(() => rmSync(safetyCopy, { recursive: true, force: true }));
  assert.equal(marker(dir), "do-backup");
  const db = openDatabase(join(dir, "agent.db"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM agent_state WHERE key = 'marker'").get()?.n, 1); // sem duplicar
  db.close();
  assert.equal(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).clipPreSeconds, 240);
  assert.deepEqual(readSecrets(dir, safe).values, { obsPassword: OBS_PASS, siteAgentToken: TOKEN });
  assert.equal(existsSync(join(dir, "agent.lock")), false);
  assert.equal(marker(safetyCopy), "atual");
});

test("3. Windows formatado: pasta vazia, outra chave do Windows — credenciais voltam do backup", (t) => {
  const { file } = createBackup(t);
  const dir = join(tmp(t, "bk-clean-"), "agent");
  const novo = fakeSafe("pc-formatado");
  const { opened } = inspectBackup({ file, password: PASSWORD, maxSchema: SCHEMA_VERSION });
  const { safetyCopy } = restoreBackup({ dataDir: dir, opened, writeSecrets: writer(dir, novo) });
  t.after(() => rmSync(safetyCopy, { recursive: true, force: true }));
  assert.equal(marker(dir), "do-backup");
  assert.deepEqual(secretsEnv(dir, novo), { RUMO_AGENT_OBS_PASSWORD: OBS_PASS, RUMO_AGENT_SITE_TOKEN: TOKEN });
  assert.equal(readSecrets(dir, fakeSafe("outro-pc")).unreadable, true); // cofre preso ao Windows novo
});

test("4. senha errada: recusa e não toca em nada", (t) => {
  const { file } = createBackup(t);
  assert.throws(() => inspectBackup({ file, password: "senha-errada!", maxSchema: SCHEMA_VERSION }), (e: BackupError) => e.code === "wrong_password");
});

test("5. arquivo corrompido, truncado ou de outro tipo: recusa com mensagem clara", (t) => {
  const { file } = createBackup(t);
  const good = readFileSync(file);
  const dir = tmp(t, "bk-bad-");
  const case_ = (name: string, buf: Buffer) => {
    const p = join(dir, name);
    writeFileSync(p, buf);
    return () => inspectBackup({ file: p, password: PASSWORD });
  };
  const flipped = Buffer.from(good);
  flipped[flipped.length - 40] ^= 0xff;
  assert.throws(case_("alterado", flipped), (e: BackupError) => e.code === "wrong_password");
  assert.throws(case_("truncado", good.subarray(0, 30)), (e: BackupError) => e.code === "corrupted");
  assert.throws(case_("foto.jpg", Buffer.from("isto não é um backup")), (e: BackupError) => e.code === "not_backup");
  const header = Buffer.from(good);
  const i = header.indexOf('"formatVersion":1');
  header.write('"formatVersion":9', i);
  assert.throws(case_("versao", header), (e: BackupError) => e.code === "unsupported_version");
});

test("6. backup de versão mais nova do banco: recusa até atualizar o aplicativo", (t) => {
  const { file } = createBackup(t);
  assert.throws(() => inspectBackup({ file, password: PASSWORD, maxSchema: SCHEMA_VERSION - 1 }), (e: BackupError) => e.code === "newer_schema");
});

test("7. backup sem credenciais: mantém as atuais; falha na gravação volta tudo ao estado anterior", (t) => {
  const { file } = createBackup(t, {});
  const dir = tmp(t, "bk-keep-");
  const safe = fakeSafe("pc-1");
  makeDataDir(dir, "atual");
  writeSecrets(dir, safe, { obsPassword: "atual-obs", siteAgentToken: TOKEN });
  const { opened } = inspectBackup({ file, password: PASSWORD });
  const r = restoreBackup({ dataDir: dir, opened, currentSecrets: readSecrets(dir, safe).values, writeSecrets: writer(dir, safe) });
  t.after(() => rmSync(r.safetyCopy, { recursive: true, force: true }));
  assert.deepEqual(readSecrets(dir, safe).values, { obsPassword: "atual-obs", siteAgentToken: TOKEN });

  const dir2 = tmp(t, "bk-fail-");
  makeDataDir(dir2, "intacto");
  assert.throws(() =>
    restoreBackup({ dataDir: dir2, opened, writeSecrets: () => { throw new Error("cofre indisponível"); } }),
  );
  const copy = readdirSafety(dir2);
  if (copy) t.after(() => rmSync(copy, { recursive: true, force: true }));
  assert.equal(marker(dir2), "intacto");
  assert.equal(JSON.parse(readFileSync(join(dir2, "config.json"), "utf8")).clipPreSeconds, 120);
});
function readdirSafety(dir: string) {
  const parent = join(dir, "..");
  const name = readdirSync(parent).find((n) => n.startsWith(`${dir.split(/[\\/]/).pop()}-antes-da-restauracao-`));
  return name ? join(parent, name) : "";
}

test("8. detecção do OBS: registro, pasta padrão e ausente (sem ler a configuração do OBS)", () => {
  const exe = "C:\\Apps\\OBS\\bin\\64bit\\obs64.exe";
  const reg = detectObs({ env: {}, exists: (p) => p === exe, run: () => "    (Padrão)    REG_SZ    C:\\Apps\\OBS\r\n" });
  assert.deepEqual(reg, { installed: true, path: exe, source: "registro" });
  const pf = "C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe";
  const folder = detectObs({ env: { ProgramFiles: "C:\\Program Files" }, exists: (p) => p === pf, run: () => { throw new Error("sem chave"); } });
  assert.deepEqual(folder, { installed: true, path: pf, source: "pasta" });
  const none = detectObs({ env: { ProgramFiles: "C:\\Program Files" }, exists: () => false, run: () => { throw new Error("sem chave"); } });
  assert.deepEqual(none, { installed: false, path: null, source: null });
});

test("9. conexão: WebSocket do OBS (sucesso e senha errada) e token do site (aceito/recusado)", async () => {
  let n = 0;
  const ok = await waitObsConnection(async () => ({ connections: [{ name: "obs", state: ++n < 3 ? "connecting" : "connected", detail: { obsVersion: "33.0.3" } }] }), { stepMs: 5 });
  assert.equal(ok.ok, true);
  assert.match(ok.message, /33\.0\.3/);
  const bad = await waitObsConnection(async () => ({ connections: [{ name: "obs", state: "reconnecting", lastError: "Autenticação recusada" }] }), { stepMs: 5 });
  assert.deepEqual([bad.ok, bad.message], [false, "Autenticação recusada"]);
  const off = await waitObsConnection(async () => { throw new Error("fora"); }, { timeoutMs: 30, stepMs: 5 });
  assert.equal(off.ok, false);

  const calls: { url: string; body: unknown }[] = [];
  const fakeFetch = (status: number) => async (url: string, init: { body: string }) => {
    calls.push({ url, body: init.body });
    return { status } as Response;
  };
  assert.equal((await testSiteToken("https://site.test/", TOKEN, fakeFetch(400) as never)).result, "accepted");
  assert.equal((await testSiteToken("https://site.test", TOKEN, fakeFetch(401) as never)).result, "rejected");
  assert.equal((await testSiteToken("https://site.test", TOKEN, fakeFetch(503) as never)).result, "site_not_configured");
  assert.equal((await testSiteToken("https://site.test", "curto", fakeFetch(400) as never)).result, "invalid");
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.url === "https://site.test/api/agent/game-version" && c.body === "{}")); // nada é gravado no site
});

test("10. atualização: credenciais saem do config.json para o cofre sem perder dados", (t) => {
  const dir = tmp(t, "bk-migrate-");
  const safe = fakeSafe("pc-1");
  makeDataDir(dir, "preservado", { obsPassword: OBS_PASS, siteAgentToken: TOKEN, clipsDir: "D:\\Clips" });
  assert.deepEqual(migrateSecretsFromConfig(dir, safe).migrated, ["obsPassword", "siteAgentToken"]);
  const cfg = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  assert.deepEqual(cfg, { controlPort: 47821, clipPreSeconds: 120, clipsDir: "D:\\Clips" });
  assert.equal(readFileSync(join(dir, "secrets.dat"), "utf8").includes(OBS_PASS), false);
  assert.deepEqual(secretsStatus(dir, safe), { obsPassword: true, siteAgentToken: true, unreadable: false });
  assert.deepEqual(migrateSecretsFromConfig(dir, safe).migrated, []); // segunda abertura: nada muda
  assert.equal(marker(dir), "preservado");

  // Sem a proteção do Windows: não mexe em nada.
  const dir2 = tmp(t, "bk-noenc-");
  makeDataDir(dir2, "x", { obsPassword: OBS_PASS });
  const r = migrateSecretsFromConfig(dir2, { ...safe, isEncryptionAvailable: () => false });
  assert.equal(r.migrated.length, 0);
  assert.equal(JSON.parse(readFileSync(join(dir2, "config.json"), "utf8")).obsPassword, OBS_PASS);
});
