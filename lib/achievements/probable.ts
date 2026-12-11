// "Prováveis por zerar": conquistas que quase certamente saem ao terminar a campanha (jogo base
// e/ou DLC), com o EP e a data estimados pelas lives. A IA diz em que ponto da campanha cada uma
// sai (0 = início, 1 = final); aqui esse ponto vira um EP dentro da faixa de episódios da campanha.
// Puro: a rota chama a IA e busca as lives; o Admin confere e confirma.

export type ProbableCampaign = "base" | "dlc";

/** muito_alta = consequência praticamente inevitável da campanha (a única que entra na estimativa);
 *  alta = ligada à progressão, mas dá para terminar sem ela; incerta = sem evidência suficiente. */
export type ProbableConfidence = "muito_alta" | "alta" | "incerta";

export type ProbableItem = {
  id: string;
  campaign: ProbableCampaign;
  /** Ponto da progressão narrativa em que a conquista sai: 0 = início, 1 = final da campanha. */
  progress: number;
  reason: string;
  confidence: ProbableConfidence;
  /** Evidência que sustenta a inclusão (missão/chefe obrigatório e a fonte). */
  evidence: string;
};

function readConfidence(value: unknown): ProbableConfidence {
  const text = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\s-]+/g, "_");
  if (text === "muito_alta" || text === "very_high" || text === "muitoalta") return "muito_alta";
  if (text === "alta" || text === "high") return "alta";
  return "incerta";
}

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
      confidence: readConfidence(record.confidence),
      evidence: String(record.evidence ?? "").trim().slice(0, 300),
    });
  }
  return items;
}

export type PromptAchievement = { id: string; title: string; description: string };

/**
 * Prompt para colar no ChatGPT (site, de graça). Em vez de pedir "as que parecem da história", ele
 * obriga a investigar a campanha primeiro (missões, chefes e ranks obrigatórios, na ordem) e só
 * depois julgar cada conquista com as 5 perguntas, com nível de confiança e evidência. Só a
 * confiança MUITO ALTA entra na estimativa; o JSON vem num bloco ```json no fim.
 */
export function buildProbablePrompt(gameTitle: string, base: boolean, dlc: boolean, dlcName: string, achievements: PromptAchievement[], version = ""): string {
  const dlcLabel = dlcName.trim() ? `da DLC "${dlcName.trim()}"` : "da DLC";
  const zerou = [base ? "a campanha principal do jogo base" : null, dlc ? `a campanha ${dlcLabel}` : null].filter(Boolean).join(" e ");
  const campanhas = base && dlc ? '"base" ou "dlc"' : `somente "${base ? "base" : "dlc"}"`;
  const lista = achievements
    .map((item, index) => `${index + 1}. ${item.title}${item.description.trim() ? ` — ${item.description.trim()}` : ""}`)
    .join("\n");
  return [
    `Eu terminei ${zerou} de ${gameTitle}${version.trim() ? ` (versão: ${version.trim()})` : ""}. Quero saber quais conquistas da lista abaixo eu desbloqueei, com segurança, só por ter terminado essa história.`,
    "",
    "PASSO 1 — INVESTIGUE A CAMPANHA (use a busca na web se puder)",
    "Antes de olhar as conquistas, monte a progressão OBRIGATÓRIA da campanha desta versão do jogo, do início ao confronto final: capítulos e missões obrigatórias em ordem, chefes que precisam ser derrotados, ranks/níveis que a história exige, eventos narrativos indispensáveis e os requisitos para chegar ao final. Não presuma que outras versões do jogo têm a mesma progressão.",
    "Fontes, nesta ordem: informação oficial; guias detalhados de progressão; wikis especializadas; guias de conquistas (Steam, PowerPyx, TrueAchievements). Cruze pelo menos duas quando puder. Não invente requisitos.",
    "OBRIGATÓRIO: procure o guia/roadmap de troféus ou conquistas do jogo (PowerPyx, TrueAchievements, PlayStationTrophies ou guias da Steam). Esses guias marcam cada conquista como \"story-related\", \"unmissable\" ou \"cannot be missed\": toda conquista marcada assim é, no mínimo, candidata a \"muito_alta\". Diga na evidência qual guia consultou.",
    ...(base && dlc ? ["Separe as duas campanhas: a do jogo base só tem marcos da história original; a da DLC só tem marcos da expansão. Não misture."] : [`Considere só ${base ? "o jogo base" : "a DLC"}: conquistas da outra campanha ficam de fora.`]),
    "",
    "PASSO 2 — JULGUE CADA CONQUISTA, UMA A UMA",
    "Para cada conquista, responda: (1) alguma exigência obrigatória da campanha a desbloqueia? (2) o jogador necessariamente faz essa ação na história? (3) ela sai naturalmente durante a progressão? (4) dá, de forma razoável, para terminar a campanha sem ela? (5) depende de atividade opcional, sorte, multiplayer ou condição extra?",
    "Não decida só pelo nome ou pela descrição: decida pela progressão real que você montou no passo 1.",
    "Fora (não liste): colecionáveis, exploração opcional, farm e contagens, coroas, pesquisa completa, missões opcionais, desafios e arenas, multiplayer, sorte, pós-jogo (o que só abre depois dos créditos finais), 100% e \"todas as conquistas\". Atividade comum NÃO é atividade obrigatória.",
    "Mas não deixe de fora o que é obrigatório: se a história exige derrotar 5 chefes e há uma conquista para cada um, liste as 5. Percorra a campanha inteira.",
    "Cuidado com conquistas que PARECEM de coleção (\"todas as X\", \"colete\", \"desbloqueie todas\"): às vezes a própria história entrega todos esses itens (ex.: todas as pistas, habilidades ou armas dadas por missões principais). Antes de excluir uma delas, confira no guia de troféus se ela é marcada como da história.",
    "Antes de responder, revise a lista inteira uma última vez procurando conquistas obrigatórias que você deixou de fora.",
    "",
    "PASSO 3 — CONFIANÇA",
    '"muito_alta": consequência praticamente inevitável de terminar a campanha (missão/chefe/rank obrigatório).',
    '"alta": ligada à progressão, mas existe um jeito razoável de terminar sem ela.',
    '"incerta": não há evidência suficiente. Na dúvida, use "incerta" — ou deixe de fora.',
    "",
    "RESPOSTA",
    "Primeiro, escreva em poucas linhas a progressão obrigatória que você encontrou. Depois, termine com UM bloco ```json neste formato (só as conquistas ligadas à campanha, de qualquer confiança):",
    "```json",
    '{"itens":[{"n":1,"campanha":"base","ponto":0.25,"confianca":"muito_alta","motivo":"chefe obrigatório do capítulo 2","evidencia":"missão principal X exige derrotá-lo (wiki Y)"}]}',
    "```",
    `"n" = número da lista; "campanha" = ${campanhas}; "ponto" = ponto da PROGRESSÃO NARRATIVA em que ela sai, de 0 (início) a 1 (final da campanha) — não é a porcentagem de jogadores; "motivo" = frase curta; "evidencia" = o que comprova (missão ou chefe obrigatório e a fonte).`,
    "",
    "Conquistas:",
    lista,
  ].join("\n");
}

/**
 * Lê a resposta colada do ChatGPT: acha o JSON, troca o número da lista pelo id
 * da conquista e limpa (ids conhecidos, campanha pedida, ponto entre 0 e 1, sem repetidos).
 */
export function parseProbableAnswer(text: string, achievements: PromptAchievement[], campaigns: Set<ProbableCampaign>): ProbableItem[] | null {
  // A resposta traz a progressão em texto antes do JSON: vale o último bloco ```json; sem ele, do
  // primeiro "{" ao último "}".
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1]).filter((block) => block.includes("{"));
  const candidates = [...fenced.reverse(), text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)];
  let parsed: unknown = null;
  for (const candidate of candidates) {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try {
      parsed = JSON.parse(candidate.slice(start, end + 1));
      break;
    } catch {
      parsed = null;
    }
  }
  if (!parsed) return null;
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
      confidence: item.confianca ?? item.confiança ?? item.confidence,
      evidence: item.evidencia ?? item.evidência ?? item.evidence,
    };
  });
  return cleanProbableItems({ items }, new Set(achievements.map((item) => item.id)), campaigns);
}
