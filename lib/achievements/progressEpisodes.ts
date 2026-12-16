// EP e link das conquistas feitas DEPOIS da Jornada de Estreia.
// Ficam em achievement_progress.episode / live_url. A Jornada continua em
// review.__firstJourney.achievementMeta. Ordem de leitura de cada conquista:
//   1. da Jornada: achievementMeta (como sempre);
//   2. fora da Jornada: as colunas novas;
//   3. colunas vazias: o achievementMeta antigo (EPs gravados antes das colunas).
import { liveForDate, type GameLive } from "./liveEpisodes.ts";

export type EpisodeMeta = { episode?: string; date?: string; liveUrl?: string };

function text(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

/** Campos do site (episode, liveUrl) a partir da linha de progresso; vazio quando não há EP. */
export function progressEpisodeFields(progress?: { episode?: string | null; live_url?: string | null } | null) {
  const episode = text(progress?.episode);
  const liveUrl = text(progress?.live_url);
  return {
    ...(episode ? { episode } : {}),
    ...(liveUrl ? { liveUrl } : {}),
  };
}

/** Ids da Jornada guardados no review (legacy_id ou id de cada conquista). */
export function journeyAchievementIds(review: unknown): Set<string> {
  const record = review && typeof review === "object" && !Array.isArray(review) ? review as Record<string, unknown> : {};
  const journey = record.__firstJourney && typeof record.__firstJourney === "object" && !Array.isArray(record.__firstJourney)
    ? record.__firstJourney as Record<string, unknown>
    : {};
  const ids = Array.isArray(journey.achievementIds) ? journey.achievementIds : [];
  return new Set(ids.map((id) => text(id)).filter(Boolean));
}

/**
 * Metadados de exibição: os da Jornada como estão; para as demais, o EP e o link das
 * colunas novas valem sobre os antigos. A data antiga (date) é mantida.
 */
export function mergeProgressEpisodes<A extends { episode?: string; liveUrl?: string }>(
  meta: Record<string, EpisodeMeta>,
  achievements: A[],
  keyOf: (achievement: A) => string,
  isJourney: (key: string, achievement: A) => boolean
): Record<string, EpisodeMeta> {
  let merged: Record<string, EpisodeMeta> | null = null;
  for (const achievement of achievements) {
    const episode = text(achievement.episode);
    if (!episode) continue;
    const key = keyOf(achievement);
    if (!key || isJourney(key, achievement)) continue;
    merged ??= { ...meta };
    const next: EpisodeMeta = { ...(merged[key] ?? {}), episode };
    const liveUrl = text(achievement.liveUrl);
    if (liveUrl) next.liveUrl = liveUrl;
    else delete next.liveUrl;
    merged[key] = next;
  }
  return merged ?? meta;
}

/** EP e link pela live do dia (a mesma regra do "Zerei o jogo"); null quando não houve live. */
export function liveEpisodeFor(lives: GameLive[], earnedAt: string | null) {
  const live = liveForDate(lives, earnedAt);
  return live ? { episode: `EP ${live.number}`, liveUrl: live.url } : null;
}
