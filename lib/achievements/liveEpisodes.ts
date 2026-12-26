// EP pelas lives do YouTube (Jornada de Estreia).
//
// Os títulos das lives trazem o jogo e o número do episódio, ex.:
//   "🏆 MONSTER HUNTER ICEBORNE - DIA 36 | APRENDENDO NOVA ARMA"
//   "VOLTEI, NÃO CONTA PRA NINGUÉM | MONSTER HUNTER ICEBORNE #37"
// O EP de uma conquista é o da live do dia em que ela foi feita; o próximo EP é o maior publicado + 1.
// Puro: quem chama busca os vídeos do canal.

/** startedAt/endedAt: horário real da live. O publishedAt pode ser do dia seguinte (vídeo liberado depois). */
export type ChannelVideo = { id: string; title: string; publishedAt: string; startedAt?: string; endedAt?: string };
/** endDate: dia em que a live terminou, quando o YouTube informa. */
export type GameLive = { date: string; endDate?: string; number: number; url: string; title: string; publishedAt: string };

const SITE_TIME_ZONE = "America/Sao_Paulo";
const MARKER = /(?:^|[^a-z0-9])(?:ep(?:isodio)?|episode|dia|parte|part)\s*\.?\s*#?\s*0*(\d{1,4})(?![0-9])/;
// "#37" sozinho: só vale depois do nome do jogo e quando não há "EP"/"DIA" no trecho.
const HASH = /#\s*0*(\d{1,4})(?![0-9])/;
const STOP = new Set(["the", "of", "and", "de", "do", "da", "dos", "das", "a", "o", "e", "for"]);

function normalize(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function tokens(value: string) {
  return normalize(value)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 2 && !STOP.has(word));
}

function siteDate(iso: string) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: SITE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(time));
}

/** Número do episódio no título ("EP 12", "Episódio 12", "DIA 36"); null sem número. */
export function liveEpisodeNumber(title: string) {
  const match = normalize(title).match(MARKER);
  const number = match ? Number.parseInt(match[1], 10) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** Número do EP no trecho do título que fala do jogo; null quando a live não é dele. */
export function gameEpisodeNumber(title: string, gameTitle: string) {
  // O nome do jogo pode vir depois de uma chamada: "CHAMADA | JOGO #37".
  const parts = title.split("|");
  for (let index = 0; index < parts.length; index += 1) {
    const rest = normalize(parts.slice(index).join("|"));
    for (const marker of [MARKER, HASH]) {
      const match = rest.match(marker);
      const number = match ? Number.parseInt(match[1], 10) : 0;
      if (match && number > 0 && namesGame(rest.slice(0, match.index), gameTitle)) return number;
    }
  }
  return null;
}

/** A live é deste jogo? Todas as palavras do nome no título (antes do "DIA N") estão no nome do jogo. */
export function liveIsFromGame(title: string, gameTitle: string) {
  return gameEpisodeNumber(title, gameTitle) !== null;
}

function namesGame(text: string, gameTitle: string) {
  const gameWords = new Set(tokens(gameTitle));
  const titleWords = tokens(text);
  if (titleWords.length === 0 || gameWords.size === 0) return false;
  const known = titleWords.filter((word) => gameWords.has(word)).length;
  return known === titleWords.length && known >= Math.min(2, gameWords.size);
}

/** Lives do jogo com número de EP, da mais antiga para a mais nova (repetidas pelo mesmo EP ficam uma vez). */
export function gameLives(videos: ChannelVideo[], gameTitle: string): GameLive[] {
  const byNumber = new Map<number, GameLive>();
  for (const video of videos) {
    const number = gameEpisodeNumber(video.title, gameTitle);
    const date = siteDate(video.startedAt || video.publishedAt);
    const endDate = video.endedAt ? siteDate(video.endedAt) : null;
    if (!number || !date) continue;
    const live: GameLive = { date, ...(endDate ? { endDate } : {}), number, url: `https://www.youtube.com/watch?v=${video.id}`, title: video.title, publishedAt: video.publishedAt };
    const current = byNumber.get(number);
    // Live reenviada com o mesmo EP: vale a primeira.
    if (!current || live.publishedAt < current.publishedAt) byNumber.set(number, live);
  }
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

function previousDay(date: string) {
  const time = Date.parse(date + "T12:00:00Z") - 24 * 60 * 60 * 1000;
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * Live em que a conquista foi feita: a do mesmo dia (a última, se houve duas) ou, sem live no dia,
 * a da véspera (live que passou da meia-noite). null quando não houve live.
 */
export function liveForDate(lives: GameLive[], earnedDate: string | null) {
  const date = earnedDate?.slice(0, 10);
  if (!date) return null;
  const sameDay = lives.filter((live) => live.date === date);
  if (sameDay.length) return sameDay[sameDay.length - 1];
  const dayBefore = lives.filter((live) => live.date === previousDay(date));
  return dayBefore.length ? dayBefore[dayBefore.length - 1] : null;
}
