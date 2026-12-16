// Jornada de Estreia em andamento: o agente registra os desbloqueios em silêncio.
// Nas páginas públicas eles ficam escondidos (como bloqueados) até o jogo ser zerado;
// ao concluir a Jornada, aparecem com a data registrada. O Admin e o agente veem tudo.

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** true quando a Jornada de Estreia do jogo (games.review.__firstJourney) está em andamento. */
export function journeyHidesProgress(review: unknown): boolean {
  return isRecord(review) && isRecord(review.__firstJourney) && review.__firstJourney.status === "in_progress";
}

/** Progresso como o público deve ver: durante a Jornada, sem conclusão nem data. */
export function publicProgress<P extends { status?: string | null; earned_at?: string | null }>(
  progress: P | undefined,
  hide: boolean
): P | undefined {
  if (!hide || !progress) return progress;
  // EP e link da live também entregam o que já foi feito.
  return { ...progress, status: "locked", earned_at: null, ...("episode" in progress ? { episode: null } : {}), ...("live_url" in progress ? { live_url: null } : {}) };
}

/**
 * Review como o público deve ver: com a Jornada em andamento, sem a lista de conquistas
 * e sem EP/data/link de cada uma (isso entrega o que já foi feito antes de zerar).
 * Status, início e o resto do review continuam. O Admin e o agente (Bearer) leem o original.
 */
export function publicReview<R>(review: R): R {
  if (!journeyHidesProgress(review)) return review;
  const record = review as unknown as Record<string, unknown>;
  const journey = { ...(record.__firstJourney as Record<string, unknown>) };
  delete journey.achievementIds;
  delete journey.achievementMeta;
  return { ...record, __firstJourney: journey } as unknown as R;
}
