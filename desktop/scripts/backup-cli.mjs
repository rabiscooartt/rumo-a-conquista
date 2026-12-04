// Cria um backup (.rumobackup) de uma pasta de dados do agente pela linha de comando — para pastas
// que o aplicativo não enxerga (ex.: cópia antiga de outro usuário/ambiente). Só LÊ a pasta de origem.
//
//   node desktop/scripts/backup-cli.mjs create --from "<pasta de dados>" --to "<arquivo.rumobackup>"
//
// A senha do backup é pedida no terminal (não aparece na tela nem fica no histórico). As credenciais
// vêm do config.json da origem (formato antigo, em texto aberto); em pastas já migradas o cofre
// (secrets.dat) só abre pelo aplicativo, no mesmo Windows — use o próprio aplicativo nesse caso.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { collectPayload, writeBackupFile } from "../src/backup.js";
import { SECRET_KEYS } from "../src/secrets.js";

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function askHidden(question) {
  return new Promise((resolvePromise, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return reject(new Error("Rode num terminal interativo (a senha é digitada sem aparecer)."));
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (ch) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolvePromise(value);
        }
        if (c === "\u0003") {
          process.stdout.write("\nCancelado. Nada foi criado.\n");
          process.exit(1);
        }
        if (c === "\u0008" || c === "\u007f") value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  if (process.argv[2] !== "create" || !arg("from") || !arg("to")) {
    console.log('Uso: node desktop/scripts/backup-cli.mjs create --from "<pasta de dados>" --to "<arquivo.rumobackup>"');
    process.exit(2);
  }
  const from = resolve(arg("from"));
  let to = resolve(arg("to"));
  if (!to.endsWith(".rumobackup")) to += ".rumobackup";
  if (existsSync(to)) throw new Error(`Já existe um arquivo em ${to}. Escolha outro nome.`);

  let secrets = {};
  try {
    const cfg = JSON.parse(readFileSync(resolve(from, "config.json"), "utf8"));
    secrets = Object.fromEntries(SECRET_KEYS.filter((k) => typeof cfg[k] === "string" && cfg[k].trim()).map((k) => [k, cfg[k].trim()]));
  } catch {
    // sem config.json: backup sem credenciais
  }
  if (existsSync(resolve(from, "secrets.dat"))) {
    console.log("Aviso: esta pasta tem o cofre do Windows (secrets.dat), que só o aplicativo abre. Credenciais do cofre não entram neste backup.");
  }

  const pass = await askHidden("Senha do backup (mínimo 8 caracteres): ");
  const again = await askHidden("Repita a senha: ");
  if (pass !== again) throw new Error("As senhas não conferem. Nada foi criado.");

  const payload = collectPayload({ dataDir: from, secrets, appVersion: "cli" });
  const written = writeBackupFile(to, payload, pass);
  const s = payload.manifest.summary;
  console.log(`\nBackup criado e conferido: ${written.path} (${written.size} bytes)`);
  console.log(`  ${s.games} jogo(s) mapeado(s), ${s.library} em Meus jogos, ${s.sessions} sessão(ões), ${s.achievements} conquista(s), ${s.moments} momento(s), ${s.pendingEvents} evento(s) pendente(s)`);
  console.log(`  Credenciais: senha do OBS ${payload.manifest.credentials.obsPassword ? "sim" : "não"} · token do site ${payload.manifest.credentials.siteAgentToken ? "sim" : "não"}`);
}

main().catch((error) => {
  console.error(`Erro: ${error.message}`);
  process.exit(1);
});
