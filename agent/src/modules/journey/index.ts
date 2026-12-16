import { HttpError } from "../../control/controlServer.ts";
import type { AgentModule } from "../../core/module.ts";
import { USER_AGENT } from "../../version.ts";
import type { SiteAchievementsCache } from "../achievements/siteAchievements.ts";
import type { GamesService } from "../games/index.ts";
import { JOURNEY_CSP, JOURNEY_CSS, JOURNEY_HTML, JOURNEY_JS } from "./page.ts";
import { JourneyError, JourneyStore, payloadHash, searchAchievements, toSitePayload, type Journey } from "./store.ts";

/*
 * Jornada de Estreia no aplicativo — o "caderno" da Jornada.
 *
 *  - O site continua dono do catálogo, das conquistas e da curadoria (Admin). Aqui só se escolhe
 *    um jogo do catálogo e se anotam episódios e conquistas (digitadas depois da live).
 *  - Tudo fica salvo no banco local. Nada vai ao site sozinho: o envio só acontece pela ação
 *    "Enviar ao site", depois de o usuário ver a prévia e confirmar exatamente aquele conteúdo.
 *  - Destino: POST /api/agent/journey (app/api/agent/journey + lib/agentSync/journey.ts). Enquanto
 *    a rota não estiver publicada, o envio só informa que o site ainda não aceita — nada é gravado.
 *  - Não mexe nas conquistas automáticas (Steam/emuladores), na detecção nem no OBS.
 */
export const JOURNEY_SITE_PATH = "/api/agent/journey";
const SITE_STATE_TTL_MS = 60_000;

export function journeyModule(options: { fetchImpl?: typeof fetch; now?: () => number } = {}): AgentModule {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;

  return {
    name: "journey",
    start(ctx) {
      const store = new JourneyStore(ctx.db, now);
      const cache = () => ctx.services.get<SiteAchievementsCache>("siteAchievements");
      const games = () => ctx.services.get<GamesService>("games");
      const siteState = new Map<string, { at: number; value: unknown }>();

      const wrap = <T>(fn: () => T): T => {
        try {
          return fn();
        } catch (error) {
          if (error instanceof JourneyError) throw new HttpError(error.status, error.message);
          throw error;
        }
      };
      const num = (value: unknown, what: string) => {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1) throw new HttpError(400, `${what} inválido`);
        return n;
      };
      const catalogFor = (slug: string) => cache()?.forGame(slug) ?? [];

      /** Estado público da Jornada no site (só leitura, para comparar). */
      const readSiteState = async (slug: string) => {
        const hit = siteState.get(slug);
        if (hit && now() - hit.at < SITE_STATE_TTL_MS) return hit.value;
        let value: unknown = null;
        try {
          // Com o token, o site mostra a Jornada em andamento inteira (o público não vê a lista).
          const token = ctx.config.site.agentToken;
          const r = await fetchImpl(`${ctx.config.site.url}/api/games/journey?slug=${encodeURIComponent(slug)}`, {
            headers: { "user-agent": USER_AGENT, ...(token ? { authorization: `Bearer ${token}` } : {}) },
            signal: AbortSignal.timeout(10_000),
          });
          const body = (await r.json().catch(() => ({}))) as { firstJourney?: { status?: string; achievementIds?: string[] } };
          value = r.ok ? { status: body.firstJourney?.status ?? "not_started", achievements: body.firstJourney?.achievementIds?.length ?? 0 } : null;
        } catch {
          value = null;
        }
        siteState.set(slug, { at: now(), value });
        return value;
      };

      const detail = async (journey: Journey) => {
        const catalog = catalogFor(journey.gameSlug).map((a) => ({
          id: a.id,
          title: a.title,
          description: a.description,
          image: a.image,
          isOnline: Boolean(a.isOnline),
          isSecret: Boolean(a.isSecret),
          isCustom: a.isCustom,
        }));
        const payload = toSitePayload(journey);
        return {
          journey,
          catalog,
          catalogLoaded: catalog.length > 0,
          preview: { payload, hash: payloadHash(payload), destination: `${ctx.config.site.url}${JOURNEY_SITE_PATH}` },
          site: await readSiteState(journey.gameSlug),
        };
      };

      ctx.control.route("GET", "/status", async () => {
        await cache()?.ensureFresh();
        return {
          body: {
            games: games()?.catalogGames() ?? [],
            journeys: store.list().map((j) => ({
              id: j.id,
              gameSlug: j.gameSlug,
              gameTitle: j.gameTitle,
              status: j.status,
              startedAt: j.startedAt,
              completedAt: j.completedAt,
              episodes: j.episodes.length,
              achievements: j.episodes.reduce((n, e) => n + e.achievementIds.length, 0) + j.looseAchievementIds.length,
              total: catalogFor(j.gameSlug).length,
              pendingSend: j.pendingSend,
            })),
          },
        };
      });

      ctx.control.route("GET", "/journey", async ({ query }) => {
        await cache()?.ensureFresh();
        const journey = store.get(num(query.get("id"), "Jornada"));
        if (!journey) throw new HttpError(404, "Jornada não encontrada");
        return { body: await detail(journey) };
      });

      ctx.control.route("GET", "/search", ({ query }) => {
        const journey = store.get(num(query.get("id"), "Jornada"));
        if (!journey) throw new HttpError(404, "Jornada não encontrada");
        const noted = new Set([...journey.episodes.flatMap((e) => e.achievementIds), ...journey.looseAchievementIds]);
        const results = searchAchievements(catalogFor(journey.gameSlug), query.get("q") ?? "").map((a) => ({
          id: a.id,
          title: a.title,
          description: a.description,
          noted: noted.has(a.id),
        }));
        return { body: { results } };
      });

      const post = (path: string, handler: (input: Record<string, unknown>) => unknown) =>
        ctx.control.route(
          "POST",
          path,
          async ({ body }) => {
            const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
            const result = await handler(input);
            return { body: result };
          },
          { requireToken: false },
        );

      post("/start", async (input) => {
        const slug = typeof input.gameSlug === "string" ? input.gameSlug.trim() : "";
        const title = slug ? games()?.titleForSlug(slug) : null;
        if (!slug || !title) throw new HttpError(404, "Escolha um jogo do catálogo do site");
        const journey = wrap(() => store.start(slug, title));
        ctx.log.info("Jornada iniciada", { jogo: slug });
        return { ok: true, ...(await detail(journey)) };
      });
      post("/notes", async (input) => ({ ok: true, ...(await detail(wrap(() => store.updateNotes(num(input.id, "Jornada"), input.notes)))) }));
      post("/episode", async (input) => ({ ok: true, ...(await detail(wrap(() => store.addEpisode(num(input.journeyId, "Jornada"), input)))) }));
      post("/episode/update", async (input) => ({ ok: true, ...(await detail(wrap(() => store.updateEpisode(num(input.id, "Episódio"), input)))) }));
      post("/episode/delete", async (input) => ({ ok: true, ...(await detail(wrap(() => store.deleteEpisode(num(input.id, "Episódio"))))) }));
      post("/achievements", async (input) => {
        const id = num(input.journeyId, "Jornada");
        const journey = store.get(id);
        if (!journey) throw new HttpError(404, "Jornada não encontrada");
        const catalog = catalogFor(journey.gameSlug);
        if (!catalog.length) throw new HttpError(503, "O catálogo de conquistas do site ainda não foi carregado. Confira a conexão com o site.");
        const ids = Array.isArray(input.ids) ? input.ids.map(String) : [];
        const known = new Set(catalog.map((a) => a.id));
        const unknown = ids.filter((a) => !known.has(a));
        if (unknown.length) throw new HttpError(400, "Conquista fora do catálogo deste jogo no site");
        const episodeId = input.episodeId === null || input.episodeId === undefined ? null : num(input.episodeId, "Episódio");
        const { journey: next, moved } = wrap(() => store.addAchievements(id, episodeId, ids));
        return { ok: true, moved, ...(await detail(next)) };
      });
      post("/achievements/remove", async (input) =>
        ({ ok: true, ...(await detail(wrap(() => store.removeAchievement(num(input.journeyId, "Jornada"), String(input.achievementId ?? ""))))) }),
      );
      post("/complete", async (input) => {
        const journey = wrap(() => store.complete(num(input.id, "Jornada")));
        ctx.log.info("Jornada concluída (zerei o jogo)", { jogo: journey.gameSlug });
        return { ok: true, ...(await detail(journey)) };
      });
      post("/reopen", async (input) => ({ ok: true, ...(await detail(wrap(() => store.reopen(num(input.id, "Jornada"))))) }));

      // Envio ao site: só com a confirmação explícita do conteúdo mostrado na prévia (hash).
      post("/send", async (input) => {
        const id = num(input.id, "Jornada");
        const journey = store.get(id);
        if (!journey) throw new HttpError(404, "Jornada não encontrada");
        const payload = toSitePayload(journey);
        if (input.confirm !== true || input.hash !== payloadHash(payload)) {
          throw new HttpError(409, "A Jornada mudou depois da prévia. Confira a prévia de novo antes de enviar.");
        }
        const token = ctx.config.site.agentToken;
        if (!token) throw new HttpError(400, "Token do site não configurado (Configurações → Integrações)");
        let result: { sent: boolean; message: string };
        try {
          const r = await fetchImpl(`${ctx.config.site.url}${JOURNEY_SITE_PATH}`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "user-agent": USER_AGENT },
            body: JSON.stringify({ gameSlug: journey.gameSlug, firstJourney: payload }),
            signal: AbortSignal.timeout(15_000),
          });
          const body = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
          if (r.ok && body.ok) result = { sent: true, message: "Jornada enviada ao site." };
          else if (r.status === 404 || r.status === 405) result = { sent: false, message: "O site ainda não aceita o envio da Jornada pelo aplicativo (a atualização do site ainda não foi publicada). Nada foi gravado no site." };
          else result = { sent: false, message: body.error ?? `O site recusou o envio (HTTP ${r.status}).` };
        } catch {
          result = { sent: false, message: "Não foi possível falar com o site agora. Os registros continuam salvos no aplicativo." };
        }
        if (result.sent) {
          store.markSent(id, payload);
          siteState.delete(journey.gameSlug);
          await cache()?.ensureFresh(true);
        } else store.markSendError(id, result.message);
        ctx.log.info("Envio da Jornada ao site", { jogo: journey.gameSlug, enviado: result.sent });
        return { ok: result.sent, message: result.message, ...(await detail(store.get(id)!)) };
      });

      const page = { "content-security-policy": JOURNEY_CSP, "referrer-policy": "no-referrer" };
      ctx.control.route("GET", "", () => ({ status: 302, body: "", contentType: "text/plain", headers: { location: "/modules/journey/" } }));
      ctx.control.route("GET", "/", () => ({ body: JOURNEY_HTML, contentType: "text/html; charset=utf-8", headers: page }));
      ctx.control.route("GET", "/journey.css", () => ({ body: JOURNEY_CSS, contentType: "text/css; charset=utf-8" }));
      ctx.control.route("GET", "/journey.js", () => ({ body: JOURNEY_JS, contentType: "text/javascript; charset=utf-8" }));
    },
    health() {
      return { ok: true };
    },
  };
}
