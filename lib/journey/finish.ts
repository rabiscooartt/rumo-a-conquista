// "Zerei o jogo" (Jornada de Estreia, etapa 4): conclui a Jornada e revela o que foi feito nela.
//
// As conquistas concluídas durante a Jornada (captadas pelo agente ou marcadas no Admin) entram
// na Jornada com o EP automático e a data. O EP vem da live do YouTube do dia (título "DIA 12",
// "EP 12"), com o link da live; sem live do jogo, vem da contagem de dias de jogo (etapa 3).
// O que já foi anotado à mão (EP, data, link da live) é mantido. Puro: a rota lê e grava o banco.
//
// Com a data da Maestria (masteryDate) e todas as conquistas que contam já feitas, o "Zerei o jogo"
// também libera a Maestria Final: grava a data, o EP e o link da live daquele dia em
// achievementMeta["<slug>-final-mastery"]. A data do "Zerei o jogo" vale: substitui a anterior,
// e o EP e o link são recalculados por ela.
import { episodeByDay, episodeLabel, startEpisodeNumber } from "../achievements/episodes.ts";
import { liveForDate, type GameLive } from "../achievements/liveEpisodes.ts";

export type FinishAchievement = {
  /** legacy_id ou id: a mesma chave de achievementMeta e achievementIds. */
  key: string;
  title: string;
  status: string;
  earnedAt: string | null;
  /** Conta para a Maestria (não escondida e válida na versão do jogo). Ausente: conta. */
  counted?: boolean;
};

export type FinishMastery = { date: string; episode: string | null; liveUrl: string | null };

export type FinishPreviewItem = {
  key: string;
  title: string;
  earnedDate: string | null;
  episode: string | null;
  manual: boolean;
  /** De onde veio o EP: anotado à mão, live do YouTube ou contagem de dias de jogo. */
  source: "manual" | "live" | "days" | null;
  liveUrl: string | null;
};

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
  /** Lives do jogo no YouTube com número de EP (vazio: só a contagem de dias). */
  lives?: GameLive[];
  now: Date;
  /** Slug do jogo e data (AAAA-MM-DD) escolhida para liberar a Maestria Final. */
  slug?: string;
  masteryDate?: string | null;
}) {
  const lives = input.lives ?? [];
  const review = isRecord(input.review) ? input.review : {};
  const journey = isRecord(review.__firstJourney) ? review.__firstJourney : {};
  const meta: Record<string, Record<string, unknown>> = isRecord(journey.achievementMeta)
    ? Object.fromEntries(Object.entries(journey.achievementMeta).map(([key, value]) => [key, isRecord(value) ? { ...value } : {}]))
    : {};
  // Feitas na Jornada: as concluídas (captadas pelo agente ou marcadas no Admin) e as já anotadas
  // na Jornada (caderno do app, Admin), mesmo sem o progresso concluído.
  const previousIds = Array.isArray(journey.achievementIds) ? journey.achievementIds.map((id) => String(id).trim()).filter(Boolean) : [];
  const byKey = new Map(input.achievements.map((item) => [item.key, item]));
  // Anotação só conta se for de uma conquista do jogo: a data da Maestria Final
  // (<slug>-final-mastery) e chaves que não são conquistas não viram conquista da Jornada.
  const annotated = new Set([...previousIds, ...Object.keys(meta).filter((key) => byKey.has(key))]);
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
    const live = liveForDate(lives, earnedDate);
    const counted = episodeLabel(episodes, earnedDate);
    const episode = manualEpisode || (live ? `EP ${live.number}` : counted);
    return {
      key: item.key,
      title: item.title,
      earnedDate,
      episode,
      manual: Boolean(manualEpisode),
      source: manualEpisode ? "manual" : live ? "live" : counted ? "days" : null,
      liveUrl: text(current.liveUrl) || (!manualEpisode && live ? live.url : null),
    };
  });

  for (const item of preview) {
    const current = { ...(meta[item.key] ?? {}) };
    if (item.episode) current.episode = item.episode;
    if (item.earnedDate) current.date = item.earnedDate;
    if (item.liveUrl && !text(current.liveUrl)) current.liveUrl = item.liveUrl;
    meta[item.key] = current;
  }

  // Maestria Final: só com a data escolhida e com todas as conquistas que contam já feitas.
  const counted = input.achievements.filter((item) => item.key.trim() && item.counted !== false);
  const masteryPending = counted.filter((item) => item.status !== "completed").length;
  const requestedDate = text(input.masteryDate);
  let mastery: FinishMastery | null = null;
  if (input.slug && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && counted.length > 0 && masteryPending === 0) {
    const key = `${input.slug}-final-mastery`;
    const current = { ...(meta[key] ?? {}) };
    const date = requestedDate;
    const live = liveForDate(lives, date);
    const episode = live ? `EP ${live.number}` : episodeLabel(episodes, date);
    const liveUrl = live ? live.url : null;
    current.date = date;
    if (episode) current.episode = episode;
    else delete current.episode;
    if (liveUrl) current.liveUrl = liveUrl;
    else delete current.liveUrl;
    meta[key] = current;
    mastery = { date, episode: episode || null, liveUrl: liveUrl || null };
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
    /** Maestria liberada agora (ou já liberada antes), ou null. */
    mastery,
    /** Conquistas que contam ainda não feitas: com alguma, a Maestria não é liberada. */
    masteryPending,
    playDayCount: episodes.size,
    // Com lives do jogo, o próximo EP é a última live + 1; sem elas, o próximo dia de jogo.
    nextEpisode: lives.length
      ? Math.max(...lives.map((live) => live.number)) + 1
      : episodes.size
        ? Math.max(...episodes.values()) + 1
        : startEpisodeNumber(review.__youtubeFirstLiveEpisode),
    episodeSource: lives.length ? ("lives" as const) : ("days" as const),
    lastLive: lives.length ? lives[lives.length - 1] : null,
  };
}
