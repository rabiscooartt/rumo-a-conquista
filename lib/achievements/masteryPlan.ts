// Planejamento de Maestria de um jogo: quantas runs, mesmo save x nova campanha, pós-campanha
// e fontes verificáveis. Guardado em games.review.__masteryPlan (sem migração); as conquistas
// perdíveis usam o is_missable de cada conquista. Lido pelo programa no catálogo (masteryPlan).
// Sem IA paga: o Admin copia um prompt para o ChatGPT e cola a resposta (parseMasteryPlanAnswer).

export const MASTERY_PLAN_KEY = "__masteryPlan";

export type MasteryPlanSource = { label: string; url: string };
export type MasteryPlan = {
  runs: number | null;
  sameSave: boolean | null;
  newCampaign: boolean | null;
  postCampaign: string;
  notes: string;
  sources: MasteryPlanSource[];
  /** Nomes de conquistas perdíveis sugeridos pela pesquisa (marcadas à parte, com "Colar perdíveis"). */
  missable: string[];
  updatedAt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/\s+\n/g, "\n").trim().slice(0, max) : "";
}

function bool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    if (["sim", "true", "yes", "s"].includes(v)) return true;
    if (["não", "nao", "false", "no", "n"].includes(v)) return false;
  }
  return null;
}

function safeUrl(value: unknown) {
  const raw = text(value, 500);
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

/** Plano limpo e com limites; null quando não há nada preenchido. */
export function normalizeMasteryPlan(value: unknown): MasteryPlan | null {
  if (!isRecord(value)) return null;
  const runsNumber = Number(value.runs);
  const runs = Number.isInteger(runsNumber) && runsNumber >= 1 && runsNumber <= 20 ? runsNumber : null;
  const sources = (Array.isArray(value.sources) ? value.sources : [])
    .map((item) => (isRecord(item) ? { label: text(item.label, 120), url: safeUrl(item.url) } : { label: "", url: safeUrl(item) }))
    .filter((item) => item.url)
    .map((item) => ({ label: item.label || new URL(item.url).hostname, url: item.url }))
    .slice(0, 12);
  const missable = (Array.isArray(value.missable) ? value.missable : [])
    .map((item) => text(item, 160))
    .filter(Boolean)
    .slice(0, 200);
  const plan: MasteryPlan = {
    runs,
    sameSave: bool(value.sameSave),
    newCampaign: bool(value.newCampaign),
    postCampaign: text(value.postCampaign, 2000),
    notes: text(value.notes, 4000),
    sources,
    missable,
    updatedAt: /^\d{4}-\d{2}-\d{2}/.test(text(value.updatedAt, 40)) ? text(value.updatedAt, 10) : "",
  };
  const empty = plan.runs === null && plan.sameSave === null && plan.newCampaign === null && !plan.postCampaign && !plan.notes && plan.sources.length === 0 && plan.missable.length === 0;
  return empty ? null : plan;
}

export function readMasteryPlan(review: unknown): MasteryPlan | null {
  return isRecord(review) ? normalizeMasteryPlan(review[MASTERY_PLAN_KEY]) : null;
}

/** Prompt para o ChatGPT grátis: pesquisa com fontes e devolve só o JSON do plano. */
export function masteryPlanPrompt(input: { title: string; platform?: string; achievements: { title: string; description: string }[] }) {
  const list = input.achievements
    .filter((item) => item.title.trim())
    .slice(0, 300)
    .map((item) => `- ${item.title.trim()}${item.description.trim() ? `: ${item.description.trim()}` : ""}`)
    .join("\n");
  return `Pesquise na internet o caminho para fazer 100% das conquistas de "${input.title}" (${input.platform || "Steam"}).
Use só fontes verificáveis (guias da Steam, TrueAchievements, PowerPyx, PlayStationTrophies, wikis) e cite os links.
Não dê spoilers da história: descreva o pós-campanha de forma neutra.

Responda APENAS com um bloco JSON neste formato:
{
  "runs": 1,
  "sameSave": true,
  "newCampaign": false,
  "postCampaign": "o que dá para fazer depois do final, sem spoilers",
  "notes": "ordem sugerida, dificuldades, o que fazer antes de qual ponto (sem spoilers)",
  "missable": ["nome exato de cada conquista perdível, como na lista abaixo"],
  "sources": [{ "label": "nome do guia", "url": "https://..." }]
}

Regras: "runs" é o número mínimo de jogadas completas; "sameSave" diz se dá para terminar tudo no mesmo save depois do final; "newCampaign" diz se é preciso começar uma nova campanha (NG+, outra dificuldade ou outra rota). Se não tiver certeza, use null e explique em "notes".

Conquistas do jogo:
${list || "(lista não disponível)"}`;
}

/** Lê a resposta colada do ChatGPT (pode vir com texto e cercas \`\`\`json). */
export function parseMasteryPlanAnswer(answer: string, today: string): MasteryPlan | null {
  const source = String(answer ?? "");
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : source;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(candidate.slice(start, end + 1));
    return normalizeMasteryPlan(isRecord(parsed) ? { ...parsed, updatedAt: today } : null);
  } catch {
    return null;
  }
}
