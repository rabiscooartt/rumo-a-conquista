import { DeferEventError, PermanentEventError, type HandlerContext } from "../../events/processor.ts";
import type { AgentEvent } from "../../events/eventStore.ts";
import { USER_AGENT } from "../../version.ts";

/*
 * Jornada de Estreia, etapa 3 (EP automático): cada sessão de jogo iniciada avisa o site
 * "joguei este jogo neste dia". O site conta os dias de jogo para numerar os EPs, inclusive
 * os dias sem conquista. Idempotente no site: avisar o mesmo dia de novo não muda nada.
 */
export const PLAY_DAY_PATH = "/api/agent/play-day";
/** O mesmo fuso do site (earned_at): o dia de jogo e o dia da conquista batem. */
const SITE_TIME_ZONE = "America/Sao_Paulo";

export function playDate(iso: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: SITE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

export type PlayDayOutcome = { result: "recorded" | "already_recorded" | "no_slug" | "unknown_game" | "skipped_test"; date?: string; gameSlug?: string };

export function createPlayDayHandler(options: { siteUrl: string; token: () => string; fetchImpl?: typeof fetch; notConfiguredDeferMs?: number }) {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (event: AgentEvent, ctx: HandlerContext): Promise<PlayDayOutcome> => {
    if (event.isTest) return { result: "skipped_test" };
    const payload = event.payload as { slug?: unknown; startedAt?: unknown };
    const gameSlug = typeof payload?.slug === "string" ? payload.slug : "";
    // Jogo fora do catálogo do site: não há Jornada para numerar.
    if (!gameSlug) return { result: "no_slug" };
    const startedAt = typeof payload.startedAt === "string" ? payload.startedAt : new Date(event.occurredAt).toISOString();
    const date = playDate(startedAt);
    const token = options.token();
    if (!token) throw new DeferEventError("Token de sincronização não configurado (siteAgentToken)", options.notConfiguredDeferMs ?? 300_000);

    let response: Response;
    try {
      response = await fetchImpl(`${options.siteUrl}${PLAY_DAY_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "user-agent": USER_AGENT },
        body: JSON.stringify({ gameSlug, date }),
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(15_000)]),
      });
    } catch (error) {
      throw new Error(`Falha de rede ao avisar o dia de jogo: ${(error as Error).message}`);
    }
    const body = (await response.json().catch(() => ({}))) as { result?: string; error?: string };
    const result = String(body.result ?? "");
    if (response.ok && (result === "recorded" || result === "already_recorded")) {
      if (result === "recorded") ctx.log.info("Dia de jogo registrado no site", { gameSlug, date });
      return { result, date, gameSlug };
    }
    if (response.status === 422 && result === "unknown_game") return { result: "unknown_game", date, gameSlug };
    if (response.status === 401 || result === "not_configured" || (response.status === 404 && !result)) {
      throw new DeferEventError(`Site ainda não aceita o dia de jogo: ${body.error ?? `HTTP ${response.status}`}`, options.notConfiguredDeferMs ?? 300_000);
    }
    if (response.status === 400 || response.status === 413) throw new PermanentEventError(`Site recusou o dia de jogo: ${body.error ?? response.status}`);
    throw new Error(`Site indisponível (${response.status}): ${body.error ?? ""}`);
  };
}
