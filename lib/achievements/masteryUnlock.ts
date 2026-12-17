// "Zerei o jogo" (momento da platina): libera a Maestria Final e o Emblema na data escolhida.
// Separado da Jornada de Estreia. Só com todas as conquistas que contam concluídas. Grava em
// review.__firstJourney.achievementMeta["<slug>-final-mastery"] a data, o EP e o link da live do dia
// (sem live, a contagem de dias de jogo). A data do "Zerei o jogo" vale: substitui a anterior.
// Puro: quem chama lê e grava o banco (Admin e programa usam esta mesma regra).
import { episodeByDay, episodeLabel } from "./episodes.ts";
import { liveForDate, type GameLive } from "./liveEpisodes.ts";

export type MasteryAchievement = { key: string; status: string; earnedAt: string | null; counted?: boolean };
export type MasteryUnlock = { date: string; episode: string | null; liveUrl: string | null };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** Conquistas que contam (não escondidas, válidas na versão) e quantas faltam. */
export function masteryProgress(achievements: MasteryAchievement[]) {
  const counted = achievements.filter((item) => item.key.trim() && item.counted !== false);
  return { total: counted.length, pending: counted.filter((item) => item.status !== "completed").length };
}

export function planMasteryUnlock(input: {
  review: unknown;
  slug: string;
  date: string;
  achievements: MasteryAchievement[];
  playDays: string[];
  lives: GameLive[];
}):
  | { ok: true; review: Record<string, unknown>; mastery: MasteryUnlock }
  | { ok: false; reason: "invalid_date" | "no_achievements" | "pending"; pending: number } {
  const date = String(input.date ?? "").trim();
  const { total, pending } = masteryProgress(input.achievements);
  if (!DAY.test(date)) return { ok: false, reason: "invalid_date", pending };
  if (total === 0) return { ok: false, reason: "no_achievements", pending };
  if (pending > 0) return { ok: false, reason: "pending", pending };

  const review = isRecord(input.review) ? input.review : {};
  const journey = isRecord(review.__firstJourney) ? review.__firstJourney : {};
  const meta = isRecord(journey.achievementMeta) ? journey.achievementMeta : {};
  const startedAt = typeof journey.startedAt === "string" ? journey.startedAt.trim() : "";
  const episodes = episodeByDay({
    startEpisode: review.__youtubeFirstLiveEpisode,
    playDays: startedAt ? input.playDays.filter((day) => day.slice(0, 10) >= startedAt) : input.playDays,
    earnedDates: [...input.achievements.map((item) => item.earnedAt), date],
  });
  const live = liveForDate(input.lives, date);
  const episode = live ? `EP ${live.number}` : episodeLabel(episodes, date);
  const liveUrl = live ? live.url : null;

  const key = `${input.slug}-final-mastery`;
  const current: Record<string, unknown> = { ...(isRecord(meta[key]) ? meta[key] : {}), date };
  if (episode) current.episode = episode;
  else delete current.episode;
  if (liveUrl) current.liveUrl = liveUrl;
  else delete current.liveUrl;

  // Jogo sem Jornada: o status "not_started" mantém a anotação legível pelo catálogo.
  const status = ["not_started", "in_progress", "completed"].includes(String(journey.status)) ? journey.status : "not_started";
  return {
    ok: true,
    review: { ...review, __firstJourney: { ...journey, status, achievementMeta: { ...meta, [key]: current } } },
    mastery: { date, episode: episode || null, liveUrl },
  };
}

/** Emblema com a data da Maestria; null quando o jogo não tem emblema. */
export function emblemWithUnlockDate(emblem: unknown, date: string) {
  if (!isRecord(emblem)) return null;
  return { ...emblem, unlockedAt: date };
}
