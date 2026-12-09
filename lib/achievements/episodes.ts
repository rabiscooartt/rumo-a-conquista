// EP automático da Jornada de Estreia (etapa 3).
//
// Cada dia de jogo é um episódio. O EP de uma conquista é o "EP de início" do jogo mais a posição
// do dia em que ela foi feita entre os dias de jogo. Os dias de jogo são os avisados pelo agente
// (jogo aberto, mesmo sem conquista) somados aos dias em que houve desbloqueio.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function day(value: unknown) {
  const text = typeof value === "string" ? value.trim().slice(0, 10) : "";
  return DATE.test(text) ? text : null;
}

/** Número do EP de início ("EP 05", "5", "Ep. 5" → 5). Sem número válido, começa no 1. */
export function startEpisodeNumber(value: unknown) {
  const match = String(value ?? "").match(/\d+/);
  const number = match ? Number.parseInt(match[0], 10) : NaN;
  return Number.isFinite(number) && number > 0 ? number : 1;
}

/** Dia → número do EP, para todos os dias de jogo conhecidos, em ordem. */
export function episodeByDay(options: { startEpisode: unknown; playDays: unknown[]; earnedDates: unknown[] }) {
  const start = startEpisodeNumber(options.startEpisode);
  const days = [...new Set([...options.playDays, ...options.earnedDates].map(day).filter((d): d is string => d !== null))].sort();
  return new Map(days.map((d, index) => [d, start + index]));
}

/** "EP 7" no mesmo formato das anotações manuais; null sem data válida. */
export function episodeLabel(map: Map<string, number>, earnedDate: unknown) {
  const d = day(earnedDate);
  const number = d ? map.get(d) : undefined;
  return number ? `EP ${number}` : null;
}
