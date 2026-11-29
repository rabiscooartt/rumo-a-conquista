// Versão em que o jogo é jogado (Parte D). Na versão não oficial, as conquistas online não
// podem ser obtidas: ficam fora do total, da Maestria e das sugestões. A regra é a mesma no
// site e no agente Windows (agent/src/modules/mastery/criteria.ts).
export type AchievementVersion = "official" | "unofficial";

export function normalizeAchievementVersion(value: unknown): AchievementVersion {
  return value === "unofficial" ? "unofficial" : "official";
}

/** A conquista conta para o progresso e a Maestria nesta versão do jogo? */
export function countsInVersion(
  achievement: { isOnline?: unknown },
  version: unknown
): boolean {
  return !(normalizeAchievementVersion(version) === "unofficial" && achievement.isOnline === true);
}

/** Palavras que sugerem uma conquista online (o Admin confirma; nada é marcado sozinho). */
const ONLINE_HINT =
  /\b(online|multijogador|multiplayer|coop|co-op|cooperativ[oa]|pvp|jogador(?:es)? reais|partida ranqueada|ranked|servidor(?:es)?|lobby|guilda?)\b/i;

export function suggestsOnline(achievement: { title?: unknown; description?: unknown }): boolean {
  const text = `${typeof achievement.title === "string" ? achievement.title : ""} ${
    typeof achievement.description === "string" ? achievement.description : ""
  }`;
  return ONLINE_HINT.test(text);
}
