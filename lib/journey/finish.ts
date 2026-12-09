// "Zerei o jogo" (Jornada de Estreia, etapa 4): conclui a Jornada e revela o que foi feito nela.
//
// As conquistas concluídas durante a Jornada (captadas pelo agente ou marcadas no Admin) entram
// na Jornada com o EP automático do dia em que foram feitas (etapa 3) e a data. O que já foi
// anotado à mão (EP, data, link da live) é mantido. Puro: a rota lê e grava o banco.
import { episodeByDay, episodeLabel, startEpisodeNumber } from "../achievements/episodes.ts";

export type FinishAchievement = {
  /** legacy_id ou id: a mesma chave de achievementMeta e achievementIds. */
  key: string;
  title: string;
  status: string;
  earnedAt: string | null;
};

export type FinishPreviewItem = { key: string; title: string; earnedDate: string | null; episode: string | null; manual: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function planJourneyFinish(input: {
  review: unknown;
  achievements: FinishAchievement[];
  playDays: string[];
  now: Date;
}) {
  const review = isRecord(input.review) ? input.review : {};
  const journey = isRecord(review.__firstJourney) ? review.__firstJourney : {};
  const meta: Record<string, Record<string, unknown>> = isRecord(journey.achievementMeta)
    ? Object.fromEntries(Object.entries(journey.achievementMeta).map(([key, value]) => [key, isRecord(value) ? { ...value } : {}]))
    : {};
  // Feitas na Jornada: as concluídas (captadas pelo agente ou marcadas no Admin) e as já anotadas
  // na Jornada (caderno do app, Admin), mesmo sem o progresso concluído.
  const previousIds = Array.isArray(journey.achievementIds) ? journey.achievementIds.map((id) => String(id).trim()).filter(Boolean) : [];
  const annotated = new Set([...previousIds, ...Object.keys(meta)]);
  const byKey = new Map(input.achievements.map((item) => [item.key, item]));
  const completed: FinishAchievement[] = [
    ...input.achievements.filter((item) => item.key.trim() && (item.status === "completed" || annotated.has(item.key))),
    ...[...annotated].filter((key) => !byKey.has(key)).map((key) => ({ key, title: key, status: "completed", earnedAt: null })),
  ];
  // Dias de jogo antes do início da Jornada (jogo já aberto antes) não viram EP.
  const startedAt = text(journey.startedAt);
  const episodes = episodeByDay({
    startEpisode: review.__youtubeFirstLiveEpisode,
    playDays: startedAt ? input.playDays.filter((day) => day.slice(0, 10) >= startedAt) : input.playDays,
    earnedDates: completed.map((item) => text(meta[item.key]?.date) || item.earnedAt),
  });

  const preview: FinishPreviewItem[] = completed.map((item) => {
    const current = meta[item.key] ?? {};
    const manualEpisode = text(current.episode);
    const earnedDate = text(current.date) || (item.earnedAt ? item.earnedAt.slice(0, 10) : "") || null;
    return {
      key: item.key,
      title: item.title,
      earnedDate,
      episode: manualEpisode || episodeLabel(episodes, earnedDate),
      manual: Boolean(manualEpisode),
    };
  });

  for (const item of preview) {
    const current = { ...(meta[item.key] ?? {}) };
    if (item.episode) current.episode = item.episode;
    if (item.earnedDate) current.date = item.earnedDate;
    meta[item.key] = current;
  }

  const achievementIds = [...new Set([...previousIds, ...preview.map((item) => item.key)])];
  const firstJourney = {
    status: "completed" as const,
    ...(startedAt ? { startedAt } : {}),
    completedAt: text(journey.completedAt) || input.now.toISOString(),
    ...(achievementIds.length ? { achievementIds } : {}),
    ...(Object.keys(meta).length ? { achievementMeta: meta } : {}),
  };

  return {
    review: { ...review, __firstJourney: firstJourney } as Record<string, unknown>,
    firstJourney,
    preview,
    playDayCount: episodes.size,
    nextEpisode: episodes.size ? Math.max(...episodes.values()) + 1 : startEpisodeNumber(review.__youtubeFirstLiveEpisode),
  };
}
