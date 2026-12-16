// Jornada de Estreia enviada pelo aplicativo (caderno da Jornada), por ação explícita do usuário.
//
// Mesmo token e mesmas garantias das outras rotas do agente: sem dependência do Next nem do
// Supabase (a rota injeta o armazenamento), valida tudo o que chega e só substitui o campo
// games.review.__firstJourney de um jogo que já existe. Nunca cria jogos nem conquistas, e só
// aceita conquistas que pertencem ao jogo. Os demais campos de review ficam intactos.
//
// O envio JUNTA com o que já está no site, nunca substitui tudo: o início da Jornada (startedAt),
// as anotações do Admin e a data da Maestria Final (<slug>-final-mastery) continuam. Ao chegar
// "completed", aplica o mesmo cálculo do "Zerei o jogo" do Admin (planJourneyFinish): EP pela live
// do dia ou pela contagem de dias, mantendo o que foi anotado à mão. Com "masteryDate" (AAAA-MM-DD)
// e todas as conquistas que contam feitas, também libera a Maestria Final e o Emblema nessa data.
import { AGENT_TOKEN_HEADER, MIN_TOKEN_LENGTH, tokensMatch } from "./achievementUnlock.ts";
import { planJourneyFinish, type FinishAchievement } from "../journey/finish.ts";
import type { GameLive } from "../achievements/liveEpisodes.ts";

const MAX_BODY_BYTES = 256 * 1024;
const MAX_ACHIEVEMENTS = 2000;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type FirstJourney = {
  status: "in_progress" | "completed";
  completedAt?: string;
  achievementIds: string[];
  achievementMeta: Record<string, { episode?: string; date?: string; liveUrl?: string }>;
};

export interface JourneyStore {
  /** review atual do jogo, ou undefined se o jogo não existe (ou está excluído). */
  getReview(slug: string): Promise<{ review: unknown } | undefined>;
  /** Identificadores das conquistas do jogo, como o catálogo os publica (legacy_id ou id). */
  achievementIds(slug: string): Promise<Set<string>>;
  setReview(slug: string, review: unknown): Promise<void>;
  /** Conquistas com progresso, dias de jogo e lives: o cálculo de EP do "Zerei o jogo". */
  finishInputs?(slug: string): Promise<{ achievements: FinishAchievement[]; playDays: string[]; lives: GameLive[] }>;
  /** Data da Maestria (a do "Zerei o jogo") também no Emblema. */
  setEmblemDate?(slug: string, date: string): Promise<void>;
}

export type JourneyDeps = {
  store: JourneyStore | (() => JourneyStore);
  expectedToken: string | undefined;
  invalidate?: () => void;
  log?: (message: string, data?: Record<string, unknown>) => void;
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Valida e normaliza a Jornada recebida. Retorna null se o formato não serve. */
export function parseFirstJourney(value: unknown): FirstJourney | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.status !== "in_progress" && record.status !== "completed") return null;
  if (!Array.isArray(record.achievementIds) || record.achievementIds.length > MAX_ACHIEVEMENTS) return null;
  const achievementIds = [...new Set(record.achievementIds.map((id) => text(id, 200)).filter(Boolean))];
  const rawMeta = record.achievementMeta && typeof record.achievementMeta === "object" && !Array.isArray(record.achievementMeta)
    ? (record.achievementMeta as Record<string, unknown>)
    : {};
  const achievementMeta: FirstJourney["achievementMeta"] = {};
  for (const id of achievementIds) {
    const meta = rawMeta[id];
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) continue;
    const m = meta as Record<string, unknown>;
    const episode = text(m.episode, 40);
    const date = text(m.date, 10);
    const liveUrl = text(m.liveUrl, 500);
    if (date && !DAY.test(date)) return null;
    if (liveUrl && !/^https:\/\//i.test(liveUrl)) return null;
    const entry = { ...(episode ? { episode } : {}), ...(date ? { date } : {}), ...(liveUrl ? { liveUrl } : {}) };
    if (Object.keys(entry).length) achievementMeta[id] = entry;
  }
  let completedAt: string | undefined;
  if (record.status === "completed") {
    const at = text(record.completedAt, 40);
    if (at && !Number.isFinite(Date.parse(at))) return null;
    completedAt = at || undefined;
  }
  return { status: record.status, ...(completedAt ? { completedAt } : {}), achievementIds, achievementMeta };
}

/**
 * JSON com as chaves dos objetos em ordem alfabética (a ordem dos arrays é mantida). O Postgres
 * guarda jsonb com as chaves reordenadas; comparar assim reconhece um reenvio idêntico.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * Junta a Jornada enviada com a que está no site. Campos do site que o aplicativo não manda
 * (startedAt, outros) ficam; a lista de conquistas é a do aplicativo; o EP/data/link de cada
 * conquista é juntado campo a campo (o enviado vale, o resto fica); anotações de conquistas fora
 * da lista (registros do Admin, Maestria Final) ficam como estão.
 */
export function mergeFirstJourney(current: unknown, incoming: FirstJourney): Record<string, unknown> {
  const base = isRecord(current) ? current : {};
  const baseMeta = isRecord(base.achievementMeta) ? base.achievementMeta : {};
  const meta: Record<string, unknown> = { ...baseMeta };
  for (const [id, entry] of Object.entries(incoming.achievementMeta)) {
    meta[id] = { ...(isRecord(baseMeta[id]) ? baseMeta[id] : {}), ...entry };
  }
  const merged: Record<string, unknown> = { ...base, status: incoming.status, achievementIds: incoming.achievementIds, achievementMeta: meta };
  if (incoming.status === "completed") {
    if (incoming.completedAt) merged.completedAt = incoming.completedAt;
  } else {
    delete merged.completedAt;
  }
  return merged;
}

/** Coloca a Jornada no review sem perder os outros campos (mesma regra do Admin). */
export function withFirstJourney(review: unknown, firstJourney: Record<string, unknown> | FirstJourney) {
  if (review && typeof review === "object" && !Array.isArray(review)) {
    return { ...(review as Record<string, unknown>), __firstJourney: firstJourney };
  }
  return { __firstJourney: firstJourney, value: review ?? null };
}

export async function handleAgentJourney(request: Request, deps: JourneyDeps): Promise<Response> {
  const log = deps.log ?? (() => undefined);
  if (!deps.expectedToken || deps.expectedToken.length < MIN_TOKEN_LENGTH) {
    return json(503, { ok: false, result: "not_configured", error: "Sincronização do agente não configurada no servidor." });
  }
  const header = request.headers.get(AGENT_TOKEN_HEADER) ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || !tokensMatch(token, deps.expectedToken)) {
    return json(401, { ok: false, result: "unauthorized", error: "Token do agente ausente ou inválido." });
  }

  let raw: unknown;
  try {
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) return json(413, { ok: false, result: "invalid", error: "Corpo grande demais." });
    raw = JSON.parse(body);
  } catch {
    return json(400, { ok: false, result: "invalid", error: "JSON inválido." });
  }
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const gameSlug = typeof body.gameSlug === "string" ? body.gameSlug.trim() : "";
  const firstJourney = parseFirstJourney(body.firstJourney);
  if (!SLUG.test(gameSlug) || !firstJourney) {
    return json(400, { ok: false, result: "invalid", error: "Informe gameSlug e uma firstJourney válida." });
  }
  const masteryDate = text(body.masteryDate, 10);
  if (masteryDate && !DAY.test(masteryDate)) {
    return json(400, { ok: false, result: "invalid", error: "masteryDate deve ser AAAA-MM-DD." });
  }

  try {
    const store = typeof deps.store === "function" ? deps.store() : deps.store;
    const game = await store.getReview(gameSlug);
    if (!game) return json(422, { ok: false, result: "unknown_game", error: `O jogo "${gameSlug}" não existe no site.` });
    const known = await store.achievementIds(gameSlug);
    const foreign = firstJourney.achievementIds.filter((id) => !known.has(id));
    if (foreign.length) {
      return json(422, { ok: false, result: "unknown_achievements", error: `${foreign.length} conquista(s) não pertencem a este jogo no site.`, ids: foreign.slice(0, 20) });
    }
    const current = game.review && typeof game.review === "object" && !Array.isArray(game.review)
      ? (game.review as Record<string, unknown>).__firstJourney
      : undefined;
    let next = mergeFirstJourney(current, firstJourney);
    let mastery: { date: string; episode: string | null; liveUrl: string | null } | null = null;
    let masteryPending: number | undefined;
    if (firstJourney.status === "completed" && store.finishInputs) {
      // Mesmo cálculo do "Zerei o jogo" do Admin: EP pela live ou pelos dias; o anotado fica.
      const inputs = await store.finishInputs(gameSlug);
      const plan = planJourneyFinish({
        review: withFirstJourney(game.review, next),
        ...inputs,
        now: new Date(),
        slug: gameSlug,
        masteryDate: masteryDate || null,
      });
      next = { ...next, ...plan.firstJourney };
      mastery = plan.mastery;
      masteryPending = plan.masteryPending;
    }
    const extra = { ...(mastery ? { mastery } : {}), ...(masteryDate && masteryPending !== undefined ? { masteryPending } : {}) };
    if (canonicalJson(current ?? null) === canonicalJson(next)) {
      return json(200, { ok: true, result: "unchanged", gameSlug, ...extra });
    }
    await store.setReview(gameSlug, withFirstJourney(game.review, next));
    if (mastery && store.setEmblemDate) await store.setEmblemDate(gameSlug, mastery.date);
    deps.invalidate?.();
    log("Jornada de Estreia atualizada pelo aplicativo", { gameSlug, status: firstJourney.status, conquistas: firstJourney.achievementIds.length, maestria: mastery?.date });
    return json(200, { ok: true, result: "updated", gameSlug, ...extra });
  } catch (error) {
    log("falha ao gravar a Jornada de Estreia", { gameSlug, error: (error as Error).message });
    return json(503, { ok: false, result: "temporarily_unavailable", error: "Banco indisponível no momento." });
  }
}
