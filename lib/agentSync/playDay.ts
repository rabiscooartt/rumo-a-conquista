// Dia de jogo avisado pelo agente Windows (Jornada de Estreia, etapa 3): "hoje joguei este jogo".
//
// Mesmo token e mesmas garantias da sincronização de conquistas. Idempotente: o mesmo dia avisado
// de novo não muda nada. Só registra para jogos que já existem; nunca cria jogos.
import { AGENT_TOKEN_HEADER, MIN_TOKEN_LENGTH, tokensMatch } from "./achievementUnlock.ts";

const MAX_BODY_BYTES = 2 * 1024;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Tolerância para o relógio do PC: aceita até um dia à frente e no máximo um ano para trás. */
const MAX_AHEAD_MS = 36 * 60 * 60 * 1000;
const MAX_BEHIND_MS = 366 * 24 * 60 * 60 * 1000;

export interface PlayDayStore {
  /** false se o jogo não existe (ou está excluído). */
  gameExists(slug: string): Promise<boolean>;
  /** true se o dia foi gravado agora; false se já existia. */
  addPlayDay(slug: string, date: string): Promise<boolean>;
}

export type PlayDayDeps = {
  store: PlayDayStore | (() => PlayDayStore);
  expectedToken: string | undefined;
  now?: () => number;
  log?: (message: string, data?: Record<string, unknown>) => void;
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function validDate(value: string, now: number) {
  if (!DATE.test(value)) return false;
  const time = Date.parse(value + "T12:00:00Z");
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return false;
  return time <= now + MAX_AHEAD_MS && time >= now - MAX_BEHIND_MS;
}

export async function handleAgentPlayDay(request: Request, deps: PlayDayDeps): Promise<Response> {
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
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json(413, { ok: false, result: "invalid", error: "Corpo grande demais." });
    raw = JSON.parse(text);
  } catch {
    return json(400, { ok: false, result: "invalid", error: "JSON inválido." });
  }
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const gameSlug = typeof body.gameSlug === "string" ? body.gameSlug.trim() : "";
  const date = typeof body.date === "string" ? body.date.trim() : "";
  if (!SLUG.test(gameSlug) || !validDate(date, (deps.now ?? Date.now)())) {
    return json(400, { ok: false, result: "invalid", error: "Informe gameSlug e date (AAAA-MM-DD, perto de hoje)." });
  }

  try {
    const store = typeof deps.store === "function" ? deps.store() : deps.store;
    if (!(await store.gameExists(gameSlug))) {
      return json(422, { ok: false, result: "unknown_game", error: `O jogo "${gameSlug}" não existe no site.` });
    }
    const created = await store.addPlayDay(gameSlug, date);
    if (created) log("dia de jogo registrado", { gameSlug, date });
    return json(200, { ok: true, result: created ? "recorded" : "already_recorded", gameSlug, date });
  } catch (error) {
    log("falha ao registrar o dia de jogo", { gameSlug, error: (error as Error).message });
    return json(503, { ok: false, result: "temporarily_unavailable", error: "Banco indisponível no momento." });
  }
}
