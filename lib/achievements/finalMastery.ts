// Maestria Final liberada pelo "Zerei o jogo": a data fica em
// review.__firstJourney.achievementMeta["<slug>-final-mastery"].date. Puro (site e servidor).

export function finalMasteryKey(slug: string) {
  return `${slug}-final-mastery`;
}

/** Data (AAAA-MM-DD) em que a Maestria foi liberada, ou "" quando ainda não foi. */
export function finalMasteryDate(
  slug: string | undefined,
  achievementMeta: Record<string, { date?: unknown } | undefined> | undefined | null
) {
  if (!slug || !achievementMeta) return "";
  const value = achievementMeta[finalMasteryKey(slug)]?.date;
  const date = typeof value === "string" ? value.trim().slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
}
