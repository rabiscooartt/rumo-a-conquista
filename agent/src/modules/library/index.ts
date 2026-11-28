import { randomUUID } from "node:crypto";
import { HttpError } from "../../control/controlServer.ts";
import type { AgentModule } from "../../core/module.ts";
import type { GamesService } from "../games/index.ts";
import { defaultPaths, detectGame, type Detection, type DetectionPaths, type Emulator } from "./detect.ts";
import { LIBRARY_CSP, LIBRARY_CSS, LIBRARY_HTML, LIBRARY_JS } from "./page.ts";

/*
 * Parte C — "Meus jogos": você cadastra o .exe do jogo; o agente detecta (só lendo) o emulador, o AppId
 * e onde ficam as conquistas, associa o .exe ao jogo do site e liga/desliga a captura automática.
 * O provedor "emulator-files" (achievements) consulta este cadastro.
 */
export type LibraryEntry = {
  id: string;
  exeName: string;
  exePath: string;
  installDir: string;
  slug: string;
  title: string | null;
  emulator: Emulator;
  appId: string | null;
  autoCapture: boolean;
  detection: Detection;
  updatedAt: number;
};

export type LibraryService = {
  /** Cadastro do jogo para uma detecção "exe:<nome>" (usado pelo provedor dos emuladores). */
  forDetectionKey(detectionKey: string): { slug: string; emulator: Emulator; appId: string | null; autoCapture: boolean } | null;
};

export function libraryModule(options: { paths?: () => DetectionPaths; now?: () => number } = {}): AgentModule {
  const paths = options.paths ?? (() => defaultPaths());
  const now = options.now ?? Date.now;

  return {
    name: "library",
    start(ctx) {
      const games = () => ctx.services.get<GamesService>("games");
      const toEntry = (r: Record<string, unknown>): LibraryEntry => ({
        id: String(r.id),
        exeName: String(r.exe_name),
        exePath: String(r.exe_path),
        installDir: String(r.install_dir),
        slug: String(r.slug),
        title: games()?.titleForSlug(String(r.slug)) ?? null,
        emulator: String(r.emulator) as Emulator,
        appId: r.app_id === null ? null : String(r.app_id),
        autoCapture: Number(r.auto_capture) === 1,
        detection: JSON.parse(String(r.detection)) as Detection,
        updatedAt: Number(r.updated_at),
      });
      const list = () => ctx.db.prepare("SELECT * FROM game_library ORDER BY updated_at DESC").all().map(toEntry);
      const get = (id: string) => {
        const row = ctx.db.prepare("SELECT * FROM game_library WHERE id = ?").get(id);
        return row ? toEntry(row) : null;
      };
      const detect = (exePath: unknown) => {
        const path = typeof exePath === "string" ? exePath.trim().replace(/^"|"$/g, "") : "";
        if (!path) throw new HttpError(400, "Informe o caminho do .exe do jogo");
        try {
          return detectGame(path, paths());
        } catch (error) {
          throw new HttpError(400, (error as Error).message);
        }
      };

      ctx.services.provide<LibraryService>("library", {
        forDetectionKey: (key) => {
          if (!key.startsWith("exe:")) return null;
          const row = ctx.db.prepare("SELECT slug, emulator, app_id, auto_capture FROM game_library WHERE exe_name = ?").get(key.slice(4).toLowerCase());
          return row ? { slug: String(row.slug), emulator: String(row.emulator) as Emulator, appId: row.app_id === null ? null : String(row.app_id), autoCapture: Number(row.auto_capture) === 1 } : null;
        },
      });

      ctx.control.route("GET", "/entries", () => ({ body: { entries: list(), games: games()?.catalogGames() ?? [] } }));
      // Ações da tela "Meus jogos": sem token, só da própria origem (como os controles do dock).
      ctx.control.route("POST", "/detect", ({ body }) => ({ body: { detection: detect((body as { exePath?: unknown } | undefined)?.exePath) } }), { requireToken: false });
      ctx.control.route(
        "POST",
        "/save",
        ({ body }) => {
          const input = (body ?? {}) as { exePath?: unknown; slug?: unknown; autoCapture?: unknown };
          const detection = detect(input.exePath);
          const slug = typeof input.slug === "string" ? input.slug.trim() : "";
          if (!games()?.titleForSlug(slug)) throw new HttpError(404, "Escolha um jogo do catálogo do site");
          const auto = detection.automatic && detection.emulator !== "steam" ? input.autoCapture !== false : false;
          const at = now();
          const exeName = detection.exeName.toLowerCase();
          const existing = ctx.db.prepare("SELECT id FROM game_library WHERE exe_name = ?").get(exeName);
          const id = existing ? String(existing.id) : randomUUID();
          ctx.db
            .prepare(
              `INSERT INTO game_library (id, exe_name, exe_path, install_dir, slug, emulator, app_id, auto_capture, detection, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(exe_name) DO UPDATE SET exe_path = excluded.exe_path, install_dir = excluded.install_dir, slug = excluded.slug,
                 emulator = excluded.emulator, app_id = excluded.app_id, auto_capture = excluded.auto_capture, detection = excluded.detection, updated_at = excluded.updated_at`,
            )
            .run(id, exeName, detection.exePath, detection.installDir, slug, detection.emulator, detection.appId, auto ? 1 : 0, JSON.stringify(detection), at, at);
          // O .exe passa a identificar o jogo nas sessões (mesmo mapeamento manual de "games map").
          const key = games()!.mapExe(detection.exeName, slug);
          ctx.log.info("Jogo cadastrado", { exe: detection.exeName, jogo: slug, emulador: detection.emulator, captura: auto });
          return { status: existing ? 200 : 201, body: { entry: get(id), mapping: key } };
        },
        { requireToken: false },
      );
      ctx.control.route(
        "POST",
        "/toggle",
        ({ body }) => {
          const input = (body ?? {}) as { id?: unknown; autoCapture?: unknown };
          const entry = get(String(input.id ?? ""));
          if (!entry) throw new HttpError(404, "Jogo não cadastrado");
          const want = input.autoCapture === true;
          if (want && (!entry.detection.automatic || entry.emulator === "steam")) throw new HttpError(409, "Este jogo não tem captura automática por emulador");
          ctx.db.prepare("UPDATE game_library SET auto_capture = ?, updated_at = ? WHERE id = ?").run(want ? 1 : 0, now(), entry.id);
          return { body: { entry: get(entry.id) } };
        },
        { requireToken: false },
      );
      ctx.control.route(
        "POST",
        "/redetect",
        ({ body }) => {
          const entry = get(String((body as { id?: unknown } | undefined)?.id ?? ""));
          if (!entry) throw new HttpError(404, "Jogo não cadastrado");
          const detection = detect(entry.exePath);
          ctx.db
            .prepare("UPDATE game_library SET emulator = ?, app_id = ?, detection = ?, auto_capture = CASE WHEN ? THEN auto_capture ELSE 0 END, updated_at = ? WHERE id = ?")
            .run(detection.emulator, detection.appId, JSON.stringify(detection), detection.automatic && detection.emulator !== "steam" ? 1 : 0, now(), entry.id);
          return { body: { entry: get(entry.id) } };
        },
        { requireToken: false },
      );
      ctx.control.route(
        "POST",
        "/remove",
        ({ body }) => {
          const entry = get(String((body as { id?: unknown } | undefined)?.id ?? ""));
          if (!entry) throw new HttpError(404, "Jogo não cadastrado");
          ctx.db.prepare("DELETE FROM game_library WHERE id = ?").run(entry.id);
          return { body: { removed: entry.id } };
        },
        { requireToken: false },
      );

      const page = { "content-security-policy": LIBRARY_CSP, "referrer-policy": "no-referrer" };
      ctx.control.route("GET", "", () => ({ status: 302, body: "", contentType: "text/plain", headers: { location: "/modules/library/" } }));
      ctx.control.route("GET", "/", () => ({ body: LIBRARY_HTML, contentType: "text/html; charset=utf-8", headers: page }));
      ctx.control.route("GET", "/library.css", () => ({ body: LIBRARY_CSS, contentType: "text/css; charset=utf-8" }));
      ctx.control.route("GET", "/library.js", () => ({ body: LIBRARY_JS, contentType: "text/javascript; charset=utf-8" }));
    },
  };
}
