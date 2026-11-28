import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/*
 * Parte C — detecção (somente leitura) de como um jogo instalado registra conquistas.
 * Recebe o .exe do jogo; examina a pasta de instalação e as pastas onde os emuladores da API da
 * Steam gravam conquistas. Nunca altera nada no jogo, no emulador ou nos saves.
 *
 *   codex / rune  steam_emu.ini (AppId=…) → <Público>\Documents\Steam\{CODEX|RUNE}\<appid>\achievements.ini
 *   goldberg      steam_settings\ + steam_appid.txt → %APPDATA%\{Goldberg SteamEmu Saves|GSE Saves}\<appid>\achievements.json
 *   steam         jogo dentro de …\steamapps\common\ (versão oficial: o agente já lê o cache da Steam)
 *   none          nenhum mecanismo local conhecido (fica a marcação manual / atalho)
 */
export type Emulator = "codex" | "rune" | "goldberg" | "steam" | "none";

export type DetectionPaths = {
  /** Pasta "Documents\Steam" pública (CODEX/RUNE). Padrão: %PUBLIC%\Documents\Steam. */
  publicSteam: string;
  /** %APPDATA% (Goldberg/GSE). */
  appData: string;
};

export type Detection = {
  exeName: string;
  exePath: string;
  installDir: string;
  emulator: Emulator;
  appId: string | null;
  /** Arquivo de conquistas que o emulador usa (ou usará quando a primeira conquista sair). */
  achievementsFile: string | null;
  /** O arquivo já existe? Com quantas conquistas desbloqueadas registradas. */
  fileExists: boolean;
  unlockedCount: number;
  /** A captura automática é possível com esta configuração? */
  automatic: boolean;
  /** Explicação para mostrar na tela. */
  summary: string;
  /** Onde a evidência foi encontrada (arquivo de configuração do emulador etc.). */
  evidence: string | null;
};

/** Jogo que tem o emulador mas não registra conquistas nele (ex.: Monster Hunter World). */
const ZERO_NOTE =
  " Se você já desbloqueou conquistas neste jogo e esse número continua 0, ele não registra no emulador: desligue a captura automática e use o atalho.";

export function defaultPaths(env: NodeJS.ProcessEnv = process.env): DetectionPaths {
  return {
    publicSteam: join(env.PUBLIC || "C:\\Users\\Public", "Documents", "Steam"),
    appData: env.APPDATA || join(env.USERPROFILE || "C:\\Users\\Default", "AppData", "Roaming"),
  };
}

/** Procura arquivos pelo nome dentro da pasta do jogo (profundidade e quantidade limitadas). */
function findFiles(root: string, names: Set<string>, maxDepth = 8, budget = { n: 40_000 }) {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || budget.n <= 0) return;
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (--budget.n <= 0) return;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (names.has(e.name.toLowerCase())) found.push(p);
    }
  };
  walk(root, 0);
  return found;
}

function findDirs(root: string, name: string, maxDepth = 8) {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const p = join(dir, e.name);
      if (e.name.toLowerCase() === name) found.push(p);
      else walk(p, depth + 1);
    }
  };
  walk(root, 0);
  return found;
}

const readText = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

/** Conta conquistas desbloqueadas num achievements.ini (CODEX/RUNE) ou achievements.json (Goldberg). */
export function countUnlocked(file: string) {
  const text = readText(file);
  if (!text) return 0;
  if (file.toLowerCase().endsWith(".json")) {
    try {
      const data = JSON.parse(text) as Record<string, { earned?: unknown }>;
      return Object.values(data).filter((a) => a && a.earned === true).length;
    } catch {
      return 0;
    }
  }
  return (text.match(/^\s*Achieved\s*=\s*1\s*$/gim) ?? []).length;
}

const newest = (files: string[]) =>
  files
    .filter((f) => existsSync(f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;

/** Arquivos candidatos de conquistas para um emulador + AppId (o mais recente que existir vence). */
export function achievementsCandidates(emulator: Emulator, appId: string, paths: DetectionPaths) {
  if (emulator === "codex" || emulator === "rune") {
    return ["CODEX", "RUNE"].map((group) => join(paths.publicSteam, group, appId, "achievements.ini"));
  }
  if (emulator === "goldberg") {
    return ["Goldberg SteamEmu Saves", "GSE Saves"].map((group) => join(paths.appData, group, appId, "achievements.json"));
  }
  return [];
}

export function detectGame(exePath: string, paths: DetectionPaths = defaultPaths()): Detection {
  const exeName = basename(exePath);
  if (!/\.exe$/i.test(exeName)) throw new Error("Escolha o arquivo .exe do jogo");
  if (!existsSync(exePath)) throw new Error(`Arquivo não encontrado: ${exePath}`);
  const installDir = dirname(exePath);
  // Alguns jogos têm o .exe numa subpasta (ex.: bin\, Binaries\Win64\): sobe até 3 níveis
  // enquanto a pasta ainda parece ser do próprio jogo (antes de chegar em Games/Program Files).
  let root = installDir;
  for (let i = 0; i < 3; i++) {
    const parent = dirname(root);
    if (parent === root || /^(games|jogos|program files( \(x86\))?|common|steamapps)$/i.test(basename(parent)) || /^[A-Za-z]:\\?$/.test(parent)) break;
    if (!/^(bin|binaries|win64|win32|x64|x86|shipping)$/i.test(basename(root))) break;
    root = parent;
  }
  const base = { exeName, exePath, installDir: root };

  if (/[\\/]steamapps[\\/]common[\\/]/i.test(exePath)) {
    return {
      ...base,
      emulator: "steam",
      appId: null,
      achievementsFile: null,
      fileExists: false,
      unlockedCount: 0,
      automatic: true,
      summary: "Versão oficial da Steam: as conquistas já são captadas automaticamente pelo cache da Steam.",
      evidence: null,
    };
  }

  const emuIni = findFiles(root, new Set(["steam_emu.ini"]))[0] ?? null;
  if (emuIni) {
    const appId = /^\s*AppId\s*=\s*(\d+)/im.exec(readText(emuIni))?.[1] ?? null;
    if (appId) {
      const [codex, rune] = achievementsCandidates("codex", appId, paths);
      const file = newest([codex, rune]);
      const emulator: Emulator = file === rune ? "rune" : "codex";
      const target = file ?? codex;
      const unlocked = file ? countUnlocked(file) : 0;
      const label = emulator === "rune" ? "RUNE" : "CODEX";
      return {
        ...base,
        emulator,
        appId,
        achievementsFile: target,
        fileExists: Boolean(file),
        unlockedCount: unlocked,
        automatic: true,
        summary: file
          ? `Emulador ${label} (AppId ${appId}). Arquivo de conquistas encontrado com ${unlocked} desbloqueada(s).${unlocked === 0 ? ZERO_NOTE : ""}`
          : `Emulador ${label}/RUNE (AppId ${appId}). O arquivo de conquistas ainda não existe: ele aparece quando a primeira conquista sair.`,
        evidence: emuIni,
      };
    }
  }

  const settings = findDirs(root, "steam_settings")[0] ?? null;
  if (settings) {
    const appIdFile = [join(settings, "steam_appid.txt"), join(dirname(settings), "steam_appid.txt")].find((f) => existsSync(f));
    const appId = appIdFile ? (readText(appIdFile).trim().match(/^\d+/)?.[0] ?? null) : null;
    if (appId) {
      const candidates = achievementsCandidates("goldberg", appId, paths);
      const file = newest(candidates);
      const unlocked = file ? countUnlocked(file) : 0;
      return {
        ...base,
        emulator: "goldberg",
        appId,
        achievementsFile: file ?? candidates[0],
        fileExists: Boolean(file),
        unlockedCount: unlocked,
        automatic: true,
        summary: file
          ? `Emulador Goldberg (AppId ${appId}). Arquivo de conquistas encontrado com ${unlocked} desbloqueada(s).${unlocked === 0 ? ZERO_NOTE : ""}`
          : `Emulador Goldberg (AppId ${appId}). O arquivo de conquistas ainda não existe: ele aparece quando a primeira conquista sair.`,
        evidence: settings,
      };
    }
  }

  return {
    ...base,
    emulator: "none",
    appId: null,
    achievementsFile: null,
    fileExists: false,
    unlockedCount: 0,
    automatic: false,
    summary: "Nenhum registro local de conquistas encontrado. Use o atalho (Pause) e a revisão para este jogo.",
    evidence: null,
  };
}
