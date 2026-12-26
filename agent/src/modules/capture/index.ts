import type { AgentModule } from "../../core/module.ts";
import { ACHIEVEMENT_UNLOCKED } from "../achievements/watcher.ts";
import type { SiteAchievementsCache } from "../achievements/siteAchievements.ts";
import type { GamesService } from "../games/index.ts";
import { matchCatalog } from "../games/titles.ts";
import { registerDemo } from "./demo.ts";
import { CAPTURE_CSP, CAPTURE_CSS, CAPTURE_HTML, CAPTURE_JS } from "./page.ts";

/*
 * Aba "Captura automática": para um jogo do catálogo, mostra como ele é captado (Steam, emulador ou
 * nenhum), a última leitura e as últimas conquistas captadas com a situação do envio. Só lê o que os
 * módulos games, library e achievements já gravam; as ações (cadastrar .exe, ligar/desligar a captura)
 * usam as rotas de "Meus jogos" (/modules/library/). A forma de captar e o site não mudam.
 */
export type CaptureKind = "steam" | "emulator" | "none";

export function captureModule(): AgentModule {
  let demo: { stop(): void } | null = null;
  return {
    name: "capture",
    start(ctx) {
      demo = registerDemo(ctx);
      const games = () => ctx.services.get<GamesService>("games");
      const site = () => ctx.services.get<SiteAchievementsCache>("siteAchievements");

      // Jogos instalados pela Steam: lidos dos manifestos locais, guardados por 30 s (a tela atualiza sempre).
      let installed: { at: number; apps: { appId: number; name: string; installPath: string | null }[] } | null = null;
      const steamInstalled = () => {
        if (!installed || Date.now() - installed.at > 30_000) {
          let apps: { appId: number; name: string; installPath: string | null }[] = [];
          try {
            apps = games()?.steamInstalled?.() ?? [];
          } catch (error) {
            ctx.log.warn("Não foi possível ler os jogos instalados da Steam", { error: (error as Error).message });
          }
          installed = { at: Date.now(), apps };
        }
        return installed.apps;
      };
      /** O jogo do catálogo instalado pela Steam: pelo AppId já vinculado ou pelo nome (mesma regra da detecção). */
      const steamInstallFor = (slug: string, steamKeys: string[], catalog: { slug: string; title: string }[]) => {
        const apps = steamInstalled();
        const linked = apps.find((a) => steamKeys.includes(`steam:${a.appId}`));
        if (linked) return linked;
        const list = catalog.map((g) => ({ ...g, platform: null, status: null }));
        return apps.find((a) => matchCatalog(a.name, list)?.slug === slug) ?? null;
      };

      const sourceInfo = (provider: string, key: string) => {
        const src = ctx.db.prepare("SELECT last_read_at, last_error FROM achievement_sources WHERE provider = ? AND source_key = ?").get(provider, key);
        if (!src) return null;
        const sum = ctx.db
          .prepare("SELECT COUNT(*) AS total, SUM(unlocked) AS unlocked FROM achievement_states WHERE provider = ? AND source_key = ?")
          .get(provider, key);
        return {
          provider,
          sourceKey: key,
          lastReadAt: Number(src.last_read_at),
          lastError: src.last_error === null ? null : String(src.last_error),
          total: Number(sum?.total ?? 0),
          unlocked: Number(sum?.unlocked ?? 0),
        };
      };

      ctx.control.route("GET", "/state", async ({ query }) => {
        const cache = site();
        if (cache) await cache.ensureFresh(query.get("refresh") === "1");
        const catalog = games()?.catalogGames() ?? [];
        const session = games()?.activeSession() ?? null;
        const asked = String(query.get("slug") ?? "");
        const slug = catalog.some((g) => g.slug === asked) ? asked : session?.slug && catalog.some((g) => g.slug === session.slug) ? session.slug : null;
        const base = { games: catalog, sessionSlug: session?.slug ?? null, slug };
        if (!slug) return { body: { ...base, capture: null } };

        // Steam: vínculos steam:<appid> → jogo (feitos ao abrir pela Steam ou à mão).
        const steamKeys = ctx.db
          .prepare("SELECT detection_key FROM game_mappings WHERE slug = ? AND ignored = 0 AND detection_key LIKE 'steam:%'")
          .all(slug)
          .map((r) => String(r.detection_key));
        // Emulador: cadastro do .exe em "Meus jogos".
        const library = ctx.db.prepare("SELECT * FROM game_library WHERE slug = ? ORDER BY updated_at DESC").all(slug).map((r) => ({
          id: String(r.id),
          exeName: String(r.exe_name),
          exePath: String(r.exe_path),
          emulator: String(r.emulator),
          appId: r.app_id === null ? null : String(r.app_id),
          autoCapture: Number(r.auto_capture) === 1,
          automatic: (JSON.parse(String(r.detection)) as { automatic?: boolean }).automatic === true,
          summary: (JSON.parse(String(r.detection)) as { summary?: string }).summary ?? "",
        }));
        const achievements = cache?.forGame(slug) ?? [];
        const steamLinked = achievements.filter((a) => (a.source ?? "") === "steam" && a.externalId).length;

        const sources = [
          ...steamKeys.map((k) => sourceInfo("steam-local", k)),
          ...library.filter((e) => e.appId && ["codex", "rune", "goldberg"].includes(e.emulator)).map((e) => sourceInfo("emulator-files", `emu:${e.emulator}:${e.appId}|${slug}`)),
        ].filter((s): s is NonNullable<typeof s> => s !== null);

        const emulatorEntry = library.find((e) => e.emulator !== "steam" && e.automatic) ?? null;
        const steamInstall = steamInstallFor(slug, steamKeys, catalog);
        const kind: CaptureKind = steamKeys.length || steamInstall || library.some((e) => e.emulator === "steam") ? "steam" : emulatorEntry ? "emulator" : "none";

        // Últimas conquistas captadas sozinhas (fora as marcadas à mão e os testes).
        const names = new Map(achievements.map((a) => [a.id, a.title]));
        const recent = ctx.db
          .prepare("SELECT id, status, payload, last_error, created_at FROM events WHERE type = ? AND source != 'operator' AND is_test = 0 ORDER BY seq DESC LIMIT 400")
          .all(ACHIEVEMENT_UNLOCKED)
          .map((r) => ({ row: r, p: JSON.parse(String(r.payload)) as Record<string, unknown> }))
          .filter(({ p }) => p.gameSlug === slug || games()?.slugForKey(String(p.sourceKey ?? "")) === slug || String(p.sourceKey ?? "").endsWith(`|${slug}`))
          .slice(0, 20)
          .map(({ row, p }) => {
            const ext = String(p.externalId ?? "");
            const viaSite = cache?.byExternal(slug, ext) ?? null;
            return {
              id: String(row.id),
              name: (typeof p.name === "string" && p.name) || viaSite?.title || names.get(ext) || ext,
              unlockedAt: typeof p.unlockedAt === "string" ? p.unlockedAt : null,
              status: String(row.status),
              error: row.last_error === null ? null : String(row.last_error),
              createdAt: Number(row.created_at),
            };
          });

        return {
          body: {
            ...base,
            capture: { kind, steamKeys, steamInstall, library, emulatorEntry, sources, steamLinked, totalOnSite: achievements.length, recent },
          },
        };
      });

      const page = { "content-security-policy": CAPTURE_CSP, "referrer-policy": "no-referrer" };
      ctx.control.route("GET", "", () => ({ status: 302, body: "", contentType: "text/plain", headers: { location: "/modules/capture/" } }));
      ctx.control.route("GET", "/", () => ({ body: CAPTURE_HTML, contentType: "text/html; charset=utf-8", headers: page }));
      ctx.control.route("GET", "/capture.css", () => ({ body: CAPTURE_CSS, contentType: "text/css; charset=utf-8" }));
      ctx.control.route("GET", "/capture.js", () => ({ body: CAPTURE_JS, contentType: "text/javascript; charset=utf-8" }));
    },
    stop() {
      demo?.stop();
    },
  };
}
