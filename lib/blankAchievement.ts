/**
 * Conquista em branco: sem descrição e com título de rascunho ("Nova conquista", "Conquista 3"…).
 * Ela nunca é gravada: uma conquista bloqueada a mais trava a Maestria de um jogo já concluído.
 */
export function isBlankAchievement(achievement: { title?: unknown; description?: unknown }) {
  const description = typeof achievement.description === "string" ? achievement.description.trim() : "";
  if (description) return false;
  const title = (typeof achievement.title === "string" ? achievement.title : "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
  return !title || /^(nova )?conquista( \d+)?$/.test(title);
}
