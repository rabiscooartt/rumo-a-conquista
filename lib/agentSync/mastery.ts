// "Zerei o jogo" enviado pelo programa (momento da platina): POST /api/agent/mastery
// { gameSlug, date: "AAAA-MM-DD" }. Mesmo token das outras rotas do agente. Mesma regra do Admin
// (planMasteryUnlock): só com todas as conquistas que contam feitas; Maestria e Emblema na data.
// Separado da Jornada de Estreia. Sem dependência do Next nem do Supabase (a rota injeta o armazenamento).
import { AGENT_TOKEN_HEADER, MIN_TOKEN_LENGTH, tokensMatch } from "./achievementUnlock.ts";
import { planMasteryUnlock, emblemWithUnlockDate, type MasteryAchievement } from "../achievements/masteryUnlock.ts";
import type { GameLive } from "../achievements/liveEpisodes.ts";

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

export interface MasteryStore {
  /** review e emblema atuais, ou undefined se o jogo não existe (ou está excluído). */
  getGame(slug: string): Promise<{ review: unknown; emblem: unknown } | undefined>;
  /** Conquistas com progresso, dias de jogo e lives (o mesmo carregador da Jornada). */
  inputs(slug: string): Promise<{ achievements: MasteryAchievement[]; playDays: string[]; lives: GameLive[] }>;
  save(slug: string, update: { review: unknown; emblem?: unknown }): Promise<void>;
}

export type MasteryDeps = {
  store: MasteryStore | (() => MasteryStore);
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

/** Aplica o "Zerei o jogo" num jogo: usado pela rota do agente e pela do Admin. */
export async function unlockMastery(store: MasteryStore, slug: string, date: string) {
  const game = await store.getGame(slug);
  if (!game) return { status: 422 as const, body: { ok: false, result: "unknown_game", error: `O jogo "${slug}" não existe no site.` } };
  const inputs = await store.inputs(slug);
  const plan = planMasteryUnlock({ review: game.review, slug, date, ...inputs });
  if (!plan.ok) {
    const error = plan.reason === "invalid_date"
      ? "Data inválida: use AAAA-MM-DD."
      : plan.reason === "no_achievements"
        ? "Este jogo ainda não tem conquistas."
        : plan.pending === 1 ? "Ainda falta 1 conquista." : `Ainda faltam ${plan.pending} conquistas.`;
    return { status: plan.reason === "invalid_date" ? (400 as const) : (409 as const), body: { ok: false, result: plan.reason, pending: plan.pending, error } };
  }
  const emblem = emblemWithUnlockDate(game.emblem, plan.mastery.date);
  await store.save(slug, { review: plan.review, ...(emblem ? { emblem } : {}) });
  return { status: 200 as const, body: { ok: true, result: "unlocked", gameSlug: slug, mastery: plan.mastery } };
}

export async function handleAgentMastery(request: Request, deps: MasteryDeps): Promise<Response> {
  const log = deps.log ?? (() => undefined);
  if (!deps.expectedToken || deps.expectedToken.length < MIN_TOKEN_LENGTH) {
    return json(503, { ok: false, result: "not_configured", error: "Sincronização do agente não configurada no servidor." });
  }
  const header = request.headers.get(AGENT_TOKEN_HEADER) ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || !tokensMatch(token, deps.expectedToken)) {
    return json(401, { ok: false, result: "unauthorized", error: "Token do agente ausente ou inválido." });
  }
  let body: Record<string, unknown> = {};
  try {
    const raw: unknown = JSON.parse(await request.text());
    if (raw && typeof raw === "object" && !Array.isArray(raw)) body = raw as Record<string, unknown>;
  } catch {
    return json(400, { ok: false, result: "invalid", error: "JSON inválido." });
  }
  const gameSlug = typeof body.gameSlug === "string" ? body.gameSlug.trim() : "";
  const date = typeof body.date === "string" ? body.date.trim() : "";
  if (!SLUG.test(gameSlug)) return json(400, { ok: false, result: "invalid", error: "Informe gameSlug." });
  try {
    const store = typeof deps.store === "function" ? deps.store() : deps.store;
    const result = await unlockMastery(store, gameSlug, date);
    if (result.status === 200) {
      deps.invalidate?.();
      log("Maestria liberada pelo aplicativo", { gameSlug, data: date });
    }
    return json(result.status, result.body);
  } catch (error) {
    log("falha ao liberar a Maestria", { gameSlug, error: (error as Error).message });
    return json(503, { ok: false, result: "temporarily_unavailable", error: "Banco indisponível no momento." });
  }
}
