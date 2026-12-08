// Conquistas parecidas: antes de criar uma conquista a partir de uma anotação,
// procura as que já existem no jogo com o mesmo sentido (base: regra do "Preparar jogo",
// com radical curto para aceitar o verbo no passado da anotação).

const STOP_WORDS = new Set([
  "a", "as", "o", "os", "um", "uma", "uns", "umas", "de", "do", "da", "dos", "das",
  "em", "no", "na", "nos", "nas", "e", "ou", "que", "com", "sem", "por", "para",
  "ao", "aos", "se", "sua", "seu", "suas", "seus", "the", "of", "and", "to", "in",
  "an", "on", "with", "without", "your",
]);

function tokenize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    // Radical curto: "derrotei", "derrote" e "derrotar" contam como a mesma palavra,
    // assim como singular e plural ("peixe", "peixes").
    .map((word) => (word.length > 5 ? word.slice(0, 5) : word));
}

/** Nota de 0 a 1: palavras em comum, um texto contido no outro e pares de palavras seguidas. */
export function similarityScore(left: string, right: string) {
  const a = tokenize(left);
  const b = tokenize(right);
  if (!a.length || !b.length) return 0;

  const setA = new Set(a);
  const setB = new Set(b);
  const intersection = [...setA].filter((word) => setB.has(word)).length;
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union ? intersection / union : 0;

  const compactA = a.join("");
  const compactB = b.join("");
  const contains = compactA.includes(compactB) || compactB.includes(compactA) ? 0.2 : 0;

  const bigrams = (tokens: string[]) =>
    new Set(tokens.slice(0, -1).map((word, index) => word + " " + tokens[index + 1]));
  const bigramsB = bigrams(b);
  const shared = [...bigrams(a)].filter((item) => bigramsB.has(item)).length;
  const bigramBonus = Math.min(0.2, shared * 0.08);

  return Math.min(1, jaccard * 0.65 + contains + bigramBonus);
}

export type SimilarAchievement<T> = { achievement: T; score: number };

/** As até `limit` conquistas mais parecidas com a anotação (nota mínima 0,35). */
export function findSimilarAchievements<T extends { title: string; description?: string }>(
  note: string,
  achievements: T[],
  limit = 3
): SimilarAchievement<T>[] {
  if (!note.trim()) return [];
  return achievements
    .map((achievement) => ({
      achievement,
      score: similarityScore(note, achievement.title + " " + (achievement.description ?? "")),
    }))
    .filter(({ score }) => score >= 0.35)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit);
}
