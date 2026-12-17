// Planejamento de Maestria pelo programa (privado): GET ?gameSlug= lê, POST {gameSlug, plan} grava.
// Mesmo token das outras rotas do agente. Sem dependência do Next nem do Supabase (a rota injeta).
import { AGENT_TOKEN_HEADER, MIN_TOKEN_LENGTH, tokensMatch } from "./achievementUnlock.ts";
import { normalizeMasteryPlan, type MasteryPlan } from "../achievements/masteryPlan.ts";

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const MAX_BODY_BYTES = 64 * 1024;

export type StoredMasteryPlan = { plan: MasteryPlan; source: "agent" | "admin"; updatedAt: string };

export interface MasteryPlanStore {
  /** false quando o jogo não existe no site (ou está excluído). */
  gameExists(slug: string): Promise<boolean>;
  read(slug: string): Promise<StoredMasteryPlan | null>;
  write(slug: string, plan: MasteryPlan, source: "agent" | "admin"): Promise<StoredMasteryPlan>;
}

export type MasteryPlanDeps = {
  store: MasteryPlanStore | (() => MasteryPlanStore);
  expectedToken: string | undefined;
  log?: (message: string, data?: Record<string, unknown>) => void;
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function authError(request: Request, expected: string | undefined) {
  if (!expected || expected.length < MIN_TOKEN_LENGTH) {
    return json(503, { ok: false, result: "not_configured", error: "Sincronização do agente não configurada no servidor." });
  }
  const header = request.headers.get(AGENT_TOKEN_HEADER) ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || !tokensMatch(token, expected)) {
    return json(401, { ok: false, result: "unauthorized", error: "Token do agente ausente ou inválido." });
  }
  return null;
}

export async function handleAgentMasteryPlanGet(request: Request, deps: MasteryPlanDeps): Promise<Response> {
  const denied = authError(request, deps.expectedToken);
  if (denied) return denied;
  const gameSlug = new URL(request.url).searchParams.get("gameSlug")?.trim() ?? "";
  if (!SLUG.test(gameSlug)) return json(400, { ok: false, result: "invalid", error: "Informe gameSlug." });
  try {
    const store = typeof deps.store === "function" ? deps.store() : deps.store;
    if (!(await store.gameExists(gameSlug))) return json(422, { ok: false, result: "unknown_game", error: `O jogo "${gameSlug}" não existe no site.` });
    const stored = await store.read(gameSlug);
    return json(200, { ok: true, gameSlug, plan: stored?.plan ?? null, source: stored?.source ?? null, updatedAt: stored?.updatedAt ?? null });
  } catch (error) {
    deps.log?.("falha ao ler o plano de Maestria", { gameSlug, error: (error as Error).message });
    return json(503, { ok: false, result: "temporarily_unavailable", error: "Banco indisponível no momento." });
  }
}

export async function handleAgentMasteryPlanPost(request: Request, deps: MasteryPlanDeps): Promise<Response> {
  const denied = authError(request, deps.expectedToken);
  if (denied) return denied;
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { ok: false, result: "invalid", error: "Plano grande demais." });
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    return json(400, { ok: false, result: "invalid", error: "JSON inválido." });
  }
  const gameSlug = typeof body.gameSlug === "string" ? body.gameSlug.trim() : "";
  if (!SLUG.test(gameSlug)) return json(400, { ok: false, result: "invalid", error: "Informe gameSlug." });
  const plan = normalizeMasteryPlan(body.plan);
  if (!plan) return json(400, { ok: false, result: "invalid", error: "Informe plan (objeto)." });
  try {
    const store = typeof deps.store === "function" ? deps.store() : deps.store;
    if (!(await store.gameExists(gameSlug))) return json(422, { ok: false, result: "unknown_game", error: `O jogo "${gameSlug}" não existe no site.` });
    const stored = await store.write(gameSlug, plan, "agent");
    deps.log?.("plano de Maestria salvo pelo aplicativo", { gameSlug });
    return json(200, { ok: true, result: "saved", gameSlug, plan: stored.plan, updatedAt: stored.updatedAt });
  } catch (error) {
    deps.log?.("falha ao salvar o plano de Maestria", { gameSlug, error: (error as Error).message });
    return json(503, { ok: false, result: "temporarily_unavailable", error: "Banco indisponível no momento." });
  }
}
