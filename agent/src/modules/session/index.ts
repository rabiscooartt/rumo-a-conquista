import { HttpError } from "../../control/controlServer.ts";
import type { AgentModule } from "../../core/module.ts";
import { USER_AGENT } from "../../version.ts";
import type { AchievementVersion, SiteAchievementsCache } from "../achievements/siteAchievements.ts";
import type { GamesService } from "../games/index.ts";
import { SESSION_CSP, SESSION_CSS, SESSION_HTML, SESSION_JS } from "./page.ts";

/*
 * Parte D — preparação da sessão de gameplay ("Vou jogar [jogo] · versão oficial / não oficial").
 *
 *  - Versão do jogo: fica no site (games.achievement_version), para a Maestria do site e a do app
 *    nunca divergirem. A escolha vale no agente na hora (cópia local) e é enviada ao site por
 *    POST /api/agent/game-version, com o mesmo token da sincronização; sem internet, fica
 *    pendente e é reenviada.
 *  - Modo sem spoiler: só local (é sobre o que aparece na live). Global ou por jogo.
 *  - Não mexe na detecção do jogo: o jogo escolhido só define o que esta tela configura.
 */
export const GAME_VERSION_PATH = "/api/agent/game-version";
const RETRY_MS = 5 * 60_000;

export type SessionPrep = {
  gameSlug: string | null;
  preparedAt: number | null;
  /** Sem spoiler em todos os jogos. */
  spoilerAll: boolean;
  /** Jogos com o modo sem spoiler ligado. */
  spoilerGames: string[];
};

export type SessionService = {
  /** O modo sem spoiler vale para este jogo? */
  spoilerFor(slug: string | null): boolean;
  prep(): SessionPrep;
};

const EMPTY: SessionPrep = { gameSlug: null, preparedAt: null, spoilerAll: false, spoilerGames: [] };
const UNOFFICIAL_EMULATORS = new Set(["codex", "rune", "goldberg"]);

export function sessionModule(options: { fetchImpl?: typeof fetch; now?: () => number } = {}): AgentModule {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  let retry: NodeJS.Timeout | null = null;

  return {
    name: "session",
    start(ctx) {
      const cache = () => ctx.services.get<SiteAchievementsCache>("siteAchievements");
      const games = () => ctx.services.get<GamesService>("games");
      let prep: SessionPrep = { ...EMPTY, ...(ctx.state.get<SessionPrep>("sessionPrep") ?? {}) };
      const save = (next: SessionPrep) => {
        prep = next;
        ctx.state.set("sessionPrep", prep);
      };

      const spoilerFor = (slug: string | null) => prep.spoilerAll || (slug !== null && prep.spoilerGames.includes(slug));
      ctx.services.provide<SessionService>("session", { spoilerFor, prep: () => prep });

      /** Versão sugerida pelo cadastro em "Meus jogos" (emulador = não oficial). */
      const suggestedVersion = (slug: string): AchievementVersion | null => {
        const rows = ctx.db.prepare("SELECT emulator FROM game_library WHERE slug = ?").all(slug);
        if (!rows.length) return null;
        return rows.some((r) => UNOFFICIAL_EMULATORS.has(String(r.emulator))) ? "unofficial" : "official";
      };

      /** Envia ao site; retorna o resultado sem lançar (a versão local já vale). */
      const pushVersion = async (slug: string, version: AchievementVersion) => {
        const token = ctx.config.site.agentToken;
        if (!token) return { synced: false, reason: "Token de sincronização não configurado (siteAgentToken)" };
        try {
          const response = await fetchImpl(`${ctx.config.site.url}${GAME_VERSION_PATH}`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "user-agent": USER_AGENT },
            body: JSON.stringify({ gameSlug: slug, version }),
            signal: AbortSignal.timeout(15_000),
          });
          const body = (await response.json().catch(() => ({}))) as { ok?: boolean; result?: string; error?: string };
          if (response.ok && body.ok) {
            // Só confirma se a escolha local ainda for esta (resposta atrasada não vence a mais nova).
            if (cache()?.confirmLocalVersion(slug, version, now())) await cache()?.ensureFresh(true);
            ctx.log.info("Versão do jogo confirmada pelo site", { jogo: slug, versao: version, resultado: body.result });
            return { synced: true, reason: null };
          }
          // Recusa definitiva (jogo inexistente, dados inválidos, token errado): não adianta reenviar,
          // e manter a escolha local faria o agente divergir do site. Volta a valer a versão do site.
          const permanent = response.status === 400 || response.status === 401 || response.status === 422;
          if (permanent) cache()?.dropLocalVersion(slug, version);
          ctx.log.warn("O site não aceitou a versão do jogo", { jogo: slug, status: response.status, resultado: body.result ?? null });
          return { synced: false, reason: body.error ?? `HTTP ${response.status}` };
        } catch (error) {
          ctx.log.warn("Site indisponível; a versão do jogo fica pendente", { jogo: slug, error: (error as Error).message });
          return { synced: false, reason: "Site indisponível; a versão será reenviada" };
        }
      };

      const flushPending = async () => {
        for (const pending of cache()?.pendingVersions() ?? []) await pushVersion(pending.slug, pending.version);
      };
      retry = setInterval(() => void flushPending(), RETRY_MS);
      retry.unref?.();
      void flushPending();

      const status = (slug: string | null) => {
        const c = cache();
        const target = slug ?? prep.gameSlug ?? games()?.activeSession()?.slug ?? null;
        const achievements = target && c ? c.forGame(target) : [];
        return {
          prep,
          activeSession: games()?.activeSession() ?? null,
          games: games()?.catalogGames() ?? [],
          game: target
            ? {
                slug: target,
                title: games()?.titleForSlug(target) ?? c?.game(target)?.title ?? target,
                version: c?.version(target) ?? "official",
                local: c?.localVersion(target) ?? null,
                suggested: suggestedVersion(target),
                spoiler: spoilerFor(target),
                online: achievements.filter((a) => a.isOnline).length,
                secret: achievements.filter((a) => a.isSecret).length,
                total: achievements.length,
              }
            : null,
        };
      };

      ctx.control.route("GET", "/status", async ({ query }) => {
        await cache()?.ensureFresh();
        return { body: status(query.get("slug")?.trim() || null) };
      });
      // Sem token, como as outras ações do painel: só da própria origem.
      ctx.control.route(
        "POST",
        "/prepare",
        async ({ body }) => {
          const input = (body ?? {}) as { gameSlug?: unknown; version?: unknown; spoiler?: unknown; spoilerAll?: unknown };
          const slug = typeof input.gameSlug === "string" ? input.gameSlug.trim() : "";
          if (!slug || !games()?.titleForSlug(slug)) throw new HttpError(404, "Escolha um jogo do catálogo do site");
          if (input.version !== "official" && input.version !== "unofficial") throw new HttpError(400, 'Versão deve ser "official" ou "unofficial"');
          const version = input.version;
          const spoilerGames = new Set(prep.spoilerGames);
          if (input.spoiler === true) spoilerGames.add(slug);
          else if (input.spoiler === false) spoilerGames.delete(slug);
          save({
            gameSlug: slug,
            preparedAt: now(),
            spoilerAll: typeof input.spoilerAll === "boolean" ? input.spoilerAll : prep.spoilerAll,
            spoilerGames: [...spoilerGames],
          });
          const c = cache();
          let sync: { synced: boolean; reason: string | null } = { synced: true, reason: null };
          if (c && (c.version(slug) !== version || c.localVersion(slug)?.synced === false)) {
            c.setLocalVersion(slug, version, false, now());
            sync = await pushVersion(slug, version);
          }
          ctx.log.info("Sessão preparada", { jogo: slug, versao: version, semSpoiler: spoilerFor(slug) });
          return { body: { ok: true, sync, ...status(slug) } };
        },
        { requireToken: false },
      );

      const page = { "content-security-policy": SESSION_CSP, "referrer-policy": "no-referrer" };
      ctx.control.route("GET", "", () => ({ status: 302, body: "", contentType: "text/plain", headers: { location: "/modules/session/" } }));
      ctx.control.route("GET", "/", () => ({ body: SESSION_HTML, contentType: "text/html; charset=utf-8", headers: page }));
      ctx.control.route("GET", "/session.css", () => ({ body: SESSION_CSS, contentType: "text/css; charset=utf-8" }));
      ctx.control.route("GET", "/session.js", () => ({ body: SESSION_JS, contentType: "text/javascript; charset=utf-8" }));
    },
    stop() {
      if (retry) clearInterval(retry);
      retry = null;
    },
    health() {
      return { ok: true };
    },
  };
}
