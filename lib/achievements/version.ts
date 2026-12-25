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
