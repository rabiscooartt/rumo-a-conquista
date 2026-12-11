// "Prováveis por zerar": conquistas que quase certamente saem ao terminar a campanha (jogo base
// e/ou DLC), com o EP e a data estimados pelas lives. A IA diz em que ponto da campanha cada uma
// sai (0 = início, 1 = final); aqui esse ponto vira um EP dentro da faixa de episódios da campanha.
// Puro: a rota chama a IA e busca as lives; o Admin confere e confirma.

export type ProbableCampaign = "base" | "dlc";

export type ProbableItem = {
  id: string;
  campaign: ProbableCampaign;
  /** Ponto da campanha em que a conquista sai: 0 = início, 1 = final. */
  progress: number;
  reason: string;
};

export type EpisodeLive = { number: number; date: string; url: string };

export type EpisodeRange = { start: number; end: number };

/** Faixa de EPs padrão: com base e DLC, metade para cada; só uma, todas as lives. */
export function defaultRanges(lives: EpisodeLive[], base: boolean, dlc: boolean): Record<ProbableCampaign, EpisodeRange | null> {
  if (lives.length === 0) return { base: null, dlc: null };
  const numbers = lives.map((live) => live.number).sort((a, b) => a - b);
  const first = numbers[0];
  const last = numbers[numbers.length - 1];
  if (base && dlc) {
    const middle = first + Math.floor((last - first) / 2);
    return { base: { start: first, end: middle }, dlc: { start: Math.min(last, middle + 1), end: last } };
  }
  return { base: base ? { start: first, end: last } : null, dlc: dlc ? { start: first, end: last } : null };
}

/**
 * EP e data estimados: o ponto da campanha cai na faixa de EPs; vale a live com esse número
 * ou, sem ela, a mais próxima dentro da faixa. Sem lives na faixa, null.
 */
export function estimateLive(progress: number, range: EpisodeRange | null, lives: EpisodeLive[]): EpisodeLive | null {
  if (!range) return null;
  const start = Math.min(range.start, range.end);
  const end = Math.max(range.start, range.end);
  const inRange = lives.filter((live) => live.number >= start && live.number <= end);
  if (inRange.length === 0) return null;
  const point = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const target = start + Math.round(point * (end - start));
  return inRange.reduce((best, live) => (Math.abs(live.number - target) < Math.abs(best.number - target) ? live : best));
}

/** Limpa a resposta da IA: só ids conhecidos, campanha pedida, ponto entre 0 e 1, sem repetidos. */
export function cleanProbableItems(raw: unknown, knownIds: Set<string>, campaigns: Set<ProbableCampaign>): ProbableItem[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : [];
  const seen = new Set<string>();
  const items: ProbableItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const id = String(record.id ?? "").trim();
    const campaign = record.campaign === "dlc" ? "dlc" : record.campaign === "base" ? "base" : null;
    if (!id || seen.has(id) || !knownIds.has(id) || !campaign || !campaigns.has(campaign)) continue;
    seen.add(id);
    const progress = Number(record.progress);
    items.push({
      id,
      campaign,
      progress: Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0.5,
      reason: String(record.reason ?? "").trim().slice(0, 200),
    });
  }
  return items;
}

export type PromptAchievement = { id: string; title: string; description: string };

/**
 * Prompt para colar no ChatGPT (site, de graça): cada conquista vai numerada; a resposta pede
 * um bloco JSON com o número, a campanha, o ponto da campanha e o motivo.
 */
export function buildProbablePrompt(gameTitle: string, base: boolean, dlc: boolean, dlcName: string, achievements: PromptAchievement[]): string {
  const zerou = [base ? "a campanha principal do jogo base" : null, dlc ? `a campanha da DLC${dlcName.trim() ? ` (${dlcName.trim()})` : ""}` : null]
    .filter(Boolean)
    .join(" e ");
  const lista = achievements
    .map((item, index) => `${index + 1}. ${item.title}${item.description.trim() ? ` — ${item.description.trim()}` : ""}`)
    .join("\n");
  return [
    `Eu terminei ${zerou} de ${gameTitle}.`,
    "Abaixo está a lista numerada das conquistas do jogo. Diga quais eu quase certamente já tenho só por ter terminado essa campanha: marcos obrigatórios da história (capítulos, chefes obrigatórios, ranks que a história exige) e coisas que o jogo obriga a fazer no caminho.",
    "NÃO inclua: colecionáveis, farm, contagens altas, coroas, pesquisa completa, missões opcionais, arena, desafios, 100%, pós-jogo ou 'todas as conquistas'. Na dúvida, deixe de fora.",
    `Para cada uma, diga: "n" = o número da lista; "campanha" = "base" ou "dlc"${base && dlc ? "" : ` (só use "${base ? "base" : "dlc"}")`}; "ponto" = em que ponto da campanha ela sai, de 0 (início) a 1 (final); "motivo" = uma frase curta.`,
    "Responda SOMENTE com um bloco JSON neste formato, sem texto antes ou depois:",
    '{"itens":[{"n":1,"campanha":"base","ponto":0.1,"motivo":"chefe obrigatório do começo"}]}',
    "",
    "Conquistas:",
    lista,
  ].join("\n");
}

/**
 * Lê a resposta colada do ChatGPT: acha o JSON (com ou sem ```), troca o número da lista pelo id
 * da conquista e limpa (ids conhecidos, campanha pedida, ponto entre 0 e 1, sem repetidos).
 */
export function parseProbableAnswer(text: string, achievements: PromptAchievement[], campaigns: Set<ProbableCampaign>): ProbableItem[] | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const record = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  const list = Array.isArray(record.itens) ? record.itens : Array.isArray(record.items) ? record.items : null;
  if (!list) return null;
  const items = list.map((entry) => {
    const item = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    const index = Number(item.n ?? item.numero ?? item.id) - 1;
    return {
      id: Number.isInteger(index) && achievements[index] ? achievements[index].id : "",
      campaign: item.campanha ?? item.campaign,
      progress: item.ponto ?? item.progress,
      reason: item.motivo ?? item.reason,
    };
  });
  return cleanProbableItems({ items }, new Set(achievements.map((item) => item.id)), campaigns);
}
