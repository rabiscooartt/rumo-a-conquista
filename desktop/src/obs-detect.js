// Detecção do OBS Studio instalado — só leitura.
// Procura o registro do instalador oficial e as pastas padrão. Não abre o arquivo de configuração
// do WebSocket do OBS (ele guarda a senha): se o WebSocket responde e se a senha confere, quem
// diz é a conexão do próprio agente (estado "obs" em /status).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const EXE = join("bin", "64bit", "obs64.exe");

function registryInstallDir(run) {
  for (const key of ["HKLM\\SOFTWARE\\OBS Studio", "HKLM\\SOFTWARE\\WOW6432Node\\OBS Studio", "HKCU\\SOFTWARE\\OBS Studio"]) {
    try {
      const out = run("reg", ["query", key, "/ve"]);
      const m = /REG_SZ\s+(.+)\s*$/m.exec(out);
      if (m) return m[1].trim();
    } catch {
      // chave ausente
    }
  }
  return null;
}

/**
 * @param {{ env?: Record<string, string | undefined>, exists?: (p: string) => boolean, run?: (cmd: string, args: string[]) => string }} [deps]
 * @returns {{ installed: boolean, path: string | null, source: "registro" | "pasta" | null }}
 */
export function detectObs(deps = {}) {
  const env = deps.env ?? process.env;
  const exists = deps.exists ?? existsSync;
  const run = deps.run ?? ((cmd, args) => execFileSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 5_000 }));
  const fromRegistry = registryInstallDir(run);
  if (fromRegistry && exists(join(fromRegistry, EXE))) return { installed: true, path: join(fromRegistry, EXE), source: "registro" };
  const candidates = [env.ProgramFiles, env["ProgramFiles(x86)"], env.ProgramW6432]
    .filter(Boolean)
    .map((base) => join(base, "obs-studio", EXE));
  const found = candidates.find((p) => exists(p));
  return found ? { installed: true, path: found, source: "pasta" } : { installed: false, path: null, source: null };
}
