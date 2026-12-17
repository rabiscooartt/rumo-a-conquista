// Planejamento de Maestria (privado: só Admin e programa). Formato gerado pelo programa do PC a
// partir da resposta do ChatGPT. Normaliza tudo o que chega: campos fora da lista viram "incerto"
// ou null, textos têm limite. Guardado em public.game_mastery_plans (nunca no catálogo público).

const RUN_TYPES = ["uma_run", "run_mais_limpeza", "duas_campanhas", "varias_runs", "incerto"] as const;
const SAVE_SITUATIONS = ["continua", "continua_com_limite", "nova_campanha", "incerto"] as const;
const SERVERS = ["ativos", "desligados", "nao_se_aplica", "incerto"] as const;
const POST_CAMPAIGN = ["nao_ha", "obrigatorio", "opcional", "incerto"] as const;
const CERTAINTY = ["confirmado", "a_confirmar"] as const;
const VERIFICATION = ["verificado", "em_analise", "pendente"] as const;

type Certainty = (typeof CERTAINTY)[number];

export type MasteryPlan = {
  jogo: string;
  resumo: string;
  runs: { obrigatorias: number | null; recomendadas: number | null; tipo: (typeof RUN_TYPES)[number]; certeza: Certainty };
  save: { situacao: (typeof SAVE_SITUATIONS)[number]; limpeza_depois_do_final: boolean | null; certeza: Certainty };
  perdiveis: { existe: boolean | null; min: number | null; max: number | null; certeza: Certainty };
  online: { existe: boolean | null; min: number | null; max: number | null; servidores: (typeof SERVERS)[number]; certeza: Certainty };
  pos_campanha: { situacao: (typeof POST_CAMPAIGN)[number]; certeza: Certainty };
  dlc: { existe: boolean | null; quantidade: number | null; entra_no_100: boolean | null; certeza: Certainty };
  verificacao: (typeof VERIFICATION)[number];
  fontes: string[];
  observacao: string;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function oneOf<T extends readonly string[]>(value: unknown, list: T, fallback: T[number]): T[number] {
  return typeof value === "string" && (list as readonly string[]).includes(value.trim()) ? (value.trim() as T[number]) : fallback;
}
function bool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === "sim") return true;
  if (value === "nao" || value === "não") return false;
  return null;
}
function count(value: unknown, max = 9999): number | null {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max ? n : null;
}
const certainty = (value: unknown) => oneOf(value, CERTAINTY, "a_confirmar");

/** Plano limpo, ou null quando não é um objeto. */
export function normalizeMasteryPlan(value: unknown): MasteryPlan | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = record(value);
  const runs = record(v.runs);
  const save = record(v.save);
  const perdiveis = record(v.perdiveis);
  const online = record(v.online);
  const pos = record(v.pos_campanha);
  const dlc = record(v.dlc);
  return {
    jogo: text(v.jogo, 200),
    resumo: text(v.resumo, 2000),
    runs: { obrigatorias: count(runs.obrigatorias, 50), recomendadas: count(runs.recomendadas, 50), tipo: oneOf(runs.tipo, RUN_TYPES, "incerto"), certeza: certainty(runs.certeza) },
    save: { situacao: oneOf(save.situacao, SAVE_SITUATIONS, "incerto"), limpeza_depois_do_final: bool(save.limpeza_depois_do_final), certeza: certainty(save.certeza) },
    perdiveis: { existe: bool(perdiveis.existe), min: count(perdiveis.min), max: count(perdiveis.max), certeza: certainty(perdiveis.certeza) },
    online: { existe: bool(online.existe), min: count(online.min), max: count(online.max), servidores: oneOf(online.servidores, SERVERS, "incerto"), certeza: certainty(online.certeza) },
    pos_campanha: { situacao: oneOf(pos.situacao, POST_CAMPAIGN, "incerto"), certeza: certainty(pos.certeza) },
    dlc: { existe: bool(dlc.existe), quantidade: count(dlc.quantidade, 200), entra_no_100: bool(dlc.entra_no_100), certeza: certainty(dlc.certeza) },
    verificacao: oneOf(v.verificacao, VERIFICATION, "pendente"),
    fontes: (Array.isArray(v.fontes) ? v.fontes : []).map((item) => text(item, 300)).filter(Boolean).slice(0, 20),
    observacao: text(v.observacao, 4000),
  };
}

/** Resposta do ChatGPT colada no Admin (pode vir com texto e cercas ```json). */
export function parseMasteryPlanAnswer(answer: string): MasteryPlan | null {
  const source = String(answer ?? "");
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : source;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return normalizeMasteryPlan(JSON.parse(candidate.slice(start, end + 1)));
  } catch {
    return null;
  }
}

export const MASTERY_PLAN_LABELS = {
  tipo: { uma_run: "Uma run", run_mais_limpeza: "Uma run + limpeza", duas_campanhas: "Duas campanhas", varias_runs: "Várias runs", incerto: "Incerto" },
  situacao: { continua: "Continua no mesmo save", continua_com_limite: "Continua, com limite", nova_campanha: "Precisa de nova campanha", incerto: "Incerto" },
  servidores: { ativos: "Servidores ativos", desligados: "Servidores desligados", nao_se_aplica: "Não se aplica", incerto: "Incerto" },
  pos: { nao_ha: "Não há", obrigatorio: "Obrigatório", opcional: "Opcional", incerto: "Incerto" },
  verificacao: { verificado: "Verificado", em_analise: "Em análise", pendente: "Pendente" },
  certeza: { confirmado: "confirmado", a_confirmar: "a confirmar" },
} as const;
