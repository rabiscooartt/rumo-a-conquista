// O que a página pública do jogo recebe de cada conquista. Um campo que não estiver aqui não chega
// à lista: isOnline (jogo pirata) e dlc (filtro Jogo base / DLC) dependem disto.

function readText(value: unknown, fallback = "") {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return fallback;
}

function readFlag(value: unknown) {
  if (typeof value === "boolean") return value;
  return typeof value === "string" && ["true", "1", "sim", "yes", "oculta", "oculto", "hidden"].includes(value.trim().toLowerCase());
}

const DIFFICULTY: Record<string, string> = { Diamante: "Extrema", Ouro: "Difícil", Prata: "Média" };
const TROPHY: Record<string, string> = {
  Diamante: "💎", Extrema: "💎", Ouro: "🥇", "Difícil": "🥇", Prata: "🥈", "Média": "🥈",
};

export function toPageAchievement(achievement: Record<string, unknown>, index: number) {
  const title = readText(achievement.title, `Conquista ${index + 1}`);
  const rank = readText(achievement.difficulty) || readText(achievement.rank, "Bronze");
  const trophy = readText(achievement.trophy) || readText(achievement.icon) || TROPHY[rank] || "🥉";

  return {
    id: readText(achievement.id, `${title}-${index}`),
    title,
    description: readText(achievement.description, "Descrição da conquista ainda não definida."),
    trophy,
    difficulty: DIFFICULTY[rank] ?? rank,
    status: readText(achievement.status, "locked"),
    earnedDate: readText(achievement.earnedDate),
    icon: trophy,
    image: readText(achievement.image),
    isCustom: Boolean(achievement.isCustom ?? true),
    // Só a escondida no Admin sai da página. Secreta é aviso para o alerta sem spoiler.
    isHidden: readFlag(achievement.isHidden) || readFlag(achievement.hidden),
    isOnline: readFlag(achievement.isOnline),
    isSecret: readFlag(achievement.isSecret),
    dlc: readText(achievement.dlc),
    episode: readText(achievement.episode),
    liveUrl: readText(achievement.liveUrl),
  };
}
