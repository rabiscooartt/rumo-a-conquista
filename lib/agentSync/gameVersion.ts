// Versão do jogo (oficial / não oficial) definida pelo agente Windows ao preparar a sessão.
//
// Mesmo token e mesmas garantias da sincronização de conquistas: sem dependência do Next nem do
// Supabase (a rota injeta o armazenamento), valida tudo o que chega e só altera o campo
// games.achievement_version de um jogo que já existe. Nunca cria jogos.
import { AGENT_TOKEN_HEADER, MIN_TOKEN_LENGTH, tokensMatch } from "./achievementUnlock.ts";
import type { AchievementVersion } from "../achievements/version.ts";

const MAX_BODY_BYTES = 2 * 1024;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

export interface GameVersionStore {
  /** Versão atual, ou null se o jogo não existe (ou está excluído). */
  getVersion(slug: string): Promise<AchievementVersion | null>;
  setVersion(slug: string, version: AchievementVersion): Promise<void>;
}

export type GameVersionDeps = {
  store: GameVersionStore | (() => GameVersionStore);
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

export async function handleAgentGameVersion(request: Request, deps: GameVersionDeps): Promise<Response> {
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
  const version = body.version;
  if (!SLUG.test(gameSlug) || (version !== "official" && version !== "unofficial")) {
    return json(400, { ok: false, result: "invalid", error: 'Informe gameSlug e version ("official" ou "unofficial").' });
  }

  try {
    const store = typeof deps.store === "function" ? deps.store() : deps.store;
    const current = await store.getVersion(gameSlug);
    if (current === null) return json(422, { ok: false, result: "unknown_game", error: `O jogo "${gameSlug}" não existe no site.` });
    if (current === version) return json(200, { ok: true, result: "unchanged", gameSlug, version });
    await store.setVersion(gameSlug, version);
    deps.invalidate?.();
    log("versão do jogo alterada", { gameSlug, from: current, to: version });
    return json(200, { ok: true, result: "updated", gameSlug, version });
  } catch (error) {
    log("falha ao alterar a versão do jogo", { gameSlug, error: (error as Error).message });
    return json(503, { ok: false, result: "temporarily_unavailable", error: "Banco indisponível no momento." });
  }
}
