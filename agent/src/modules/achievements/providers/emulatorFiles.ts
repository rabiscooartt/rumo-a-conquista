import { existsSync, readFileSync, statSync } from "node:fs";
import { achievementsCandidates, defaultPaths, type DetectionPaths, type Emulator } from "../../library/detect.ts";
import { ProviderUnavailableError, type AchievementProvider, type ProviderAchievement, type ProviderSnapshot } from "./types.ts";

/*
 * Parte C — provedor "emulator-files": lê, somente leitura, o arquivo de conquistas que o emulador da
 * API da Steam grava para jogos cadastrados pelo usuário (com captura automática ligada).
 *   CODEX/RUNE  achievements.ini   [NOME_API] Achieved=1, UnlockTime=<segundos Unix>
 *   Goldberg    achievements.json  { "NOME_API": { "earned": true, "earned_time": <segundos> } }
 * Os identificadores são os nomes da API da Steam do jogo, os mesmos que o site usa para conquistas
 * oficiais (achievements.source = "steam", external_id). Nomes exibidos vêm do catálogo do site.
 */
export type LibraryEntry = { slug: string; emulator: Emulator; appId: string | null; autoCapture: boolean };

export class EmulatorFilesProvider implements AchievementProvider {
  readonly id = "emulator-files";
  readonly siteProvider = "steam" as const;
  private readonly lookup: (detectionKey: string) => LibraryEntry | null;
  private readonly names: (slug: string, externalId: string) => { name: string | null; description: string | null } | null;
  private readonly paths: () => DetectionPaths;

  constructor(options: {
    lookup: (detectionKey: string) => LibraryEntry | null;
    names?: (slug: string, externalId: string) => { name: string | null; description: string | null } | null;
    paths?: () => DetectionPaths;
  }) {
    this.lookup = options.lookup;
    this.names = options.names ?? (() => null);
    this.paths = options.paths ?? (() => defaultPaths());
  }

  /** emu:<emulador>:<appid>|<slug> — só para jogos cadastrados com captura automática ligada. */
  sourceKeyFor(detectionKey: string) {
    const entry = this.lookup(detectionKey);
    if (!entry?.autoCapture || !entry.appId || !["codex", "rune", "goldberg"].includes(entry.emulator)) return null;
    return `emu:${entry.emulator}:${entry.appId}|${entry.slug}`;
  }

  private parse(sourceKey: string) {
    const m = /^emu:(codex|rune|goldberg):(\d+)\|(.+)$/.exec(sourceKey);
    if (!m) throw new ProviderUnavailableError(`Fonte inválida: ${sourceKey}`);
    return { emulator: m[1] as Emulator, appId: m[2], slug: m[3] };
  }

  /** O arquivo mais recente entre os candidatos (CODEX e RUNE usam pastas irmãs). */
  private file(sourceKey: string) {
    const { emulator, appId } = this.parse(sourceKey);
    const files = achievementsCandidates(emulator, appId, this.paths()).filter((f) => existsSync(f));
    files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    return files[0] ?? null;
  }

  async fingerprint(sourceKey: string) {
    const file = this.file(sourceKey);
    if (!file) return null;
    const s = statSync(file);
    return `${file}|${s.size}|${Math.trunc(s.mtimeMs)}`;
  }

  async read(sourceKey: string): Promise<ProviderSnapshot | null> {
    const { slug } = this.parse(sourceKey);
    const file = this.file(sourceKey);
    // Sem arquivo ainda = o jogo não registrou nenhuma conquista (ou não registra): nada a ler.
    if (!file) return null;
    let text: string;
    try {
      text = readFileSync(file, "utf8").replace(/^﻿/, "");
    } catch (error) {
      throw new ProviderUnavailableError(`Não foi possível ler ${file}: ${(error as Error).message}`);
    }
    const raw = file.toLowerCase().endsWith(".json") ? parseGoldberg(text) : parseIni(text);
    const achievements: ProviderAchievement[] = raw.map((a) => {
      const named = this.names(slug, a.externalId);
      return { ...a, name: named?.name ?? null, description: named?.description ?? null, evidence: { file } };
    });
    return { sourceKey, achievements, evidence: { file, emulator: this.parse(sourceKey).emulator } };
  }
}

type Raw = { externalId: string; unlocked: boolean; unlockedAt: number | null };

/** achievements.ini (CODEX/RUNE): uma seção por conquista; [SteamAchievements] é só um índice. */
export function parseIni(text: string): Raw[] {
  const out: Raw[] = [];
  let current: { id: string; achieved: boolean; time: number } | null = null;
  const flush = () => {
    if (current && current.id.toLowerCase() !== "steamachievements") {
      out.push({ externalId: current.id, unlocked: current.achieved, unlockedAt: current.achieved && current.time > 0 ? current.time * 1000 : null });
    }
  };
  for (const line of text.split(/\r?\n/)) {
    const section = /^\s*\[(.+?)\]\s*$/.exec(line);
    if (section) {
      flush();
      current = { id: section[1].trim(), achieved: false, time: 0 };
      continue;
    }
    const kv = /^\s*([^=]+?)\s*=\s*(.*?)\s*$/.exec(line);
    if (!kv || !current) continue;
    const key = kv[1].toLowerCase();
    if (key === "achieved") current.achieved = kv[2] === "1" || kv[2].toLowerCase() === "true";
    else if (key === "unlocktime") current.time = Number(kv[2]) || 0;
  }
  flush();
  return out;
}

/** achievements.json (Goldberg/GSE). */
export function parseGoldberg(text: string): Raw[] {
  let data: Record<string, { earned?: unknown; earned_time?: unknown }>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ProviderUnavailableError("achievements.json inválido (o emulador pode estar gravando agora)");
  }
  return Object.entries(data).map(([id, a]) => {
    const earned = a?.earned === true;
    const t = Number(a?.earned_time) || 0;
    return { externalId: id, unlocked: earned, unlockedAt: earned && t > 0 ? t * 1000 : null };
  });
}
