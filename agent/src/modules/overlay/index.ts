import { createHash } from "node:crypto";
import { HttpError } from "../../control/controlServer.ts";
import type { AgentModule } from "../../core/module.ts";
import { PresenterUnavailableError } from "../alerts/engine.ts";
import type { AlertsService } from "../alerts/index.ts";
import type { SiteAchievementsCache } from "../achievements/siteAchievements.ts";
import type { Alert } from "../alerts/alertStore.ts";
import type { SessionService } from "../session/index.ts";
import { OverlayHub, toPresentation, type OverlayTiming, type Presentation } from "./hub.ts";
import { OVERLAY_CSP, OVERLAY_CSS, OVERLAY_HTML, OVERLAY_JS } from "./page.ts";

export const OVERLAY_DEFAULTS = { enterMs: 1500, exitMs: 900 };
/** Maestria: anúncio (enter) + revelação, permanência mínima maior e saída mais lenta. */
export const MASTERY_TIMING = { enterMs: 2600, minHoldMs: 9000, exitMs: 1000 };
export const SECRET_NAME = "Conquista secreta";

/**
 * Modo sem spoiler (Parte D): a conquista sai sem imagem e sem descrição; numa conquista secreta,
 * o nome também é trocado. A Maestria não muda (não revela nada da história).
 */
export function spoilerFreePresentation(base: Presentation, secret: boolean): Presentation {
  if (base.kind !== "achievement") return base;
  return { ...base, spoilerFree: true, image: null, description: null, name: secret ? SECRET_NAME : base.name };
}

type SecretLookup = Pick<SiteAchievementsCache, "byId" | "byExternal" | "customByTitle">;

/** Apresentação do alerta com o modo sem spoiler aplicado, quando ligado para o jogo. */
export function presentAlert(alert: Alert, session: Pick<SessionService, "spoilerFor"> | undefined, cache: SecretLookup | undefined): Presentation {
  const base = toPresentation(alert);
  if (base.kind !== "achievement" || !session?.spoilerFor(alert.gameSlug)) return base;
  const p = alert.payload as Record<string, unknown>;
  const id = String(p.achievementId ?? alert.subjectId ?? "");
  const name = typeof p.name === "string" ? p.name : "";
  const slug = alert.gameSlug;
  const found =
    slug && cache ? (id && (cache.byId(slug, id) ?? cache.byExternal(slug, id))) || (name && cache.customByTitle(slug, name)) || null : null;
  // Sem como saber se é secreta (fora do catálogo local), esconde o nome por segurança.
  return spoilerFreePresentation(base, found ? found.isSecret === true : true);
}

/**
 * Fase 4.3 — primeiro apresentador real: Browser Source do OBS servida pelo agente em
 *   http://127.0.0.1:47821/modules/overlay/
 * Registra-se como apresentador da fila de alertas enquanto houver um overlay conectado.
 */
export function overlayModule(
  options: { timing?: Partial<OverlayTiming>; masteryTiming?: Partial<OverlayTiming>; startTimeoutMs?: number } = {},
): AgentModule {
  let hub: OverlayHub | null = null;

  return {
    name: "overlay",
    start(ctx) {
      const alerts = ctx.services.get<AlertsService>("alerts");
      const timing = (): OverlayTiming => ({
        enterMs: OVERLAY_DEFAULTS.enterMs,
        exitMs: OVERLAY_DEFAULTS.exitMs,
        holdMs: ctx.config.alerts.displayMs,
        ...options.timing,
      });
      const masteryTiming = (): OverlayTiming => ({
        enterMs: MASTERY_TIMING.enterMs,
        exitMs: MASTERY_TIMING.exitMs,
        holdMs: Math.max(MASTERY_TIMING.minHoldMs, ctx.config.alerts.displayMs),
        ...options.masteryTiming,
      });
      const present = (alert: Alert) =>
        presentAlert(alert, ctx.services.get<SessionService>("session"), ctx.services.get<SiteAchievementsCache>("siteAchievements"));
      hub = new OverlayHub({
        log: ctx.log,
        present,
        timing,
        masteryTiming,
        startTimeoutMs: options.startTimeoutMs,
        onAvailability: (available) => alerts?.setPresenter(available ? hub : null),
      });

      // O OBS guarda a página em cache: sem isto, depois de atualizar o programa ele continuava com o visual antigo.
      // Nada em cache, e o endereço do CSS/JS muda junto com o conteúdo.
      const fresh = { "cache-control": "no-store, max-age=0" };
      const v = createHash("sha256").update(OVERLAY_CSS).update(OVERLAY_JS).digest("hex").slice(0, 10);
      const html = OVERLAY_HTML.replace("./overlay.css", `./overlay.css?v=${v}`).replace("./overlay.js", `./overlay.js?v=${v}`);
      const page = { "content-security-policy": OVERLAY_CSP, "referrer-policy": "no-referrer", ...fresh };
      ctx.control.route("GET", "", () => ({ status: 302, body: "", contentType: "text/plain", headers: { location: "/modules/overlay/" } }));
      ctx.control.route("GET", "/", () => ({ body: html, contentType: "text/html; charset=utf-8", headers: page }));
      ctx.control.route("GET", "/overlay.css", () => ({ body: OVERLAY_CSS, contentType: "text/css; charset=utf-8", headers: fresh }));
      ctx.control.route("GET", "/overlay.js", () => ({ body: OVERLAY_JS, contentType: "text/javascript; charset=utf-8", headers: fresh }));
      ctx.control.route("GET", "/events", () => ({ body: null, raw: (req, res) => hub!.attach(req, res) }));
      // Sem token: a Browser Source não guarda segredo. Proteção: mesma origem + nonce da apresentação.
      ctx.control.route(
        "POST",
        "/ack",
        ({ body }) => {
          const input = (body ?? {}) as { nonce?: unknown; phase?: unknown };
          return hub!.ack(input.nonce, input.phase) ? { body: { ok: true } } : { status: 409, body: { ok: false, error: "Apresentação desconhecida ou já encerrada" } };
        },
        { requireToken: false },
      );
      ctx.control.route("GET", "/status", () => ({
        body: { clients: hub!.connectedClients(), busy: hub!.busy(), timing: timing(), masteryTiming: masteryTiming(), stats: hub!.stats },
      }));
      // Teste isolado (com token): mesmo caminho visual, sem fila, sem conquista, sem dados.
      ctx.control.route("POST", "/test", async ({ body }) => {
        const kind = (body as { kind?: unknown } | undefined)?.kind === "mastery" ? "mastery" : "achievement";
        try {
          return { body: { ok: true, kind, ...(await hub!.test(undefined, kind)) } };
        } catch (error) {
          if (error instanceof PresenterUnavailableError) throw new HttpError(409, error.message);
          if ((error as Error).message.startsWith("Overlay ocupado")) throw new HttpError(409, (error as Error).message);
          throw new HttpError(502, (error as Error).message);
        }
      });
    },
    stop() {
      hub?.close();
    },
    health() {
      return { ok: true, detail: { overlaysConectados: hub?.connectedClients() ?? 0, apresentando: hub?.busy() ?? false } };
    },
  };
}
