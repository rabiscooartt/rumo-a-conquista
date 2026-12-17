import { HttpError } from "../../control/controlServer.ts";
import type { AgentModule } from "../../core/module.ts";
import { operatorUnlockEvent } from "../achievements/index.ts";
import type { SiteAchievementsCache } from "../achievements/siteAchievements.ts";
import type { GamesService } from "../games/index.ts";
import { MARKS_CSP, MARKS_CSS, MARKS_HTML, MARKS_JS } from "./page.ts";

/*
 * "Marcar conquistas" — o foco do programa: você marca as conquistas que fez (com a data) num rascunho
 * local e só clica "Publicar" quando quiser. Publicar registra o mesmo desbloqueio do CUSTOM do dock
 * (operatorUnlockEvent, provider "site", data informada) e a fila de eventos envia ao site, com nova
 * tentativa se ele estiver fora. Nada sai do PC antes do clique. O site e o banco remoto não mudam.
 */
export type Mark = {
  slug: string;
  achievementId: string;
  title: string;
  date: string;
  createdAt: number;
  updatedAt: number;
  eventId: string | null;
  publishedAt: number | null;
  /** Situação do envio (só depois de publicar). */
  sync: { status: string; error: string | null } | null;
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "AAAA-MM-DD" do dia local. */
export function localDay(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Valida a data da marcação: dia real, de 2003 até hoje. */
export function checkDate(value: unknown, now: number) {
  const text = typeof value === "string" ? value.trim() : "";
  const m = DATE.exec(text);
  if (!m) throw new HttpError(400, "Data inválida (use AAAA-MM-DD)");
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(y, mo - 1, d);
  if (day.getFullYear() !== y || day.getMonth() !== mo - 1 || day.getDate() !== d) throw new HttpError(400, "Data inválida");
  if (y < 2003) throw new HttpError(400, "Data anterior a 2003");
  if (text > localDay(now)) throw new HttpError(400, "A data não pode ser no futuro");
  return text;
}

/** Instante enviado ao site para o dia marcado: meio-dia local (nunca depois de agora). */
export function instantForDay(date: string, now: number) {
  const [y, mo, d] = date.split("-").map(Number);
  return Math.min(new Date(y, mo - 1, d, 12).getTime(), now);
}

export function marksModule(options: { now?: () => number } = {}): AgentModule {
  const now = options.now ?? Date.now;
  return {
    name: "marks",
    start(ctx) {
      const games = () => ctx.services.get<GamesService>("games");
      const site = () => ctx.services.get<SiteAchievementsCache>("siteAchievements");

      const toMark = (r: Record<string, unknown>): Mark => {
        const eventId = r.event_id === null ? null : String(r.event_id);
        const event = eventId ? ctx.events.store.get(eventId) : null;
        return {
          slug: String(r.game_slug),
          achievementId: String(r.achievement_id),
          title: String(r.title),
          date: String(r.date),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
          eventId,
          publishedAt: r.published_at === null ? null : Number(r.published_at),
          sync: eventId ? { status: event?.status ?? "unknown", error: event?.lastError ?? null } : null,
        };
      };
      const marksFor = (slug: string) =>
        ctx.db.prepare("SELECT * FROM achievement_marks WHERE game_slug = ? ORDER BY date DESC, updated_at DESC").all(slug).map(toMark);
      const drafts = () =>
        ctx.db.prepare("SELECT * FROM achievement_marks WHERE published_at IS NULL ORDER BY game_slug, date DESC").all().map(toMark);
      const getMark = (slug: string, id: string) => {
        const row = ctx.db.prepare("SELECT * FROM achievement_marks WHERE game_slug = ? AND achievement_id = ?").get(slug, id);
        return row ? toMark(row) : null;
      };
      const requireGame = (value: unknown) => {
        const slug = typeof value === "string" ? value.trim() : "";
        if (!slug || !games()?.titleForSlug(slug)) throw new HttpError(404, "Escolha um jogo do catálogo do site");
        return slug;
      };

      // Tudo que a tela precisa: jogos, conquistas do site para o jogo, marcações e rascunhos.
      ctx.control.route("GET", "/state", async ({ query }) => {
        const cache = site();
        if (cache) await cache.ensureFresh(query.get("refresh") === "1");
        const catalog = games()?.catalogGames() ?? [];
        const session = games()?.activeSession() ?? null;
        const asked = String(query.get("slug") ?? "");
        const slug = catalog.some((g) => g.slug === asked) ? asked : session?.slug && catalog.some((g) => g.slug === session.slug) ? session.slug : null;
        const pending = drafts();
        const titles = new Map(catalog.map((g) => [g.slug, g.title]));
        // Situação de cada jogo no site (só leitura): em progresso, na fila (posição), finalizado e Jornada.
        const withStatus = catalog.map((g) => {
          const meta = cache?.game(g.slug) ?? null;
          return { ...g, status: meta?.status ?? null, backlogOrder: meta?.backlogOrder ?? null, journey: meta?.journeyStatus ?? null };
        });
        return {
          body: {
            today: localDay(now()),
            games: withStatus,
            sessionSlug: session?.slug ?? null,
            slug,
            achievements: slug && cache ? cache.forGame(slug) : [],
            // Conquistas que o site lista na Jornada de Estreia concluída do jogo (selo na tela).
            journeyIds: slug && cache ? (cache.game(slug)?.journeyIds ?? []) : [],
            marks: slug ? marksFor(slug) : [],
            drafts: pending.map((m) => ({ ...m, gameTitle: titles.get(m.slug) ?? m.slug })),
            site: cache?.info() ?? null,
          },
        };
      });

      // Marcar (ou mudar a data) — só no rascunho local.
      ctx.control.route(
        "POST",
        "/mark",
        async ({ body }) => {
          const input = (body ?? {}) as { slug?: unknown; achievementId?: unknown; date?: unknown };
          const slug = requireGame(input.slug);
          const id = typeof input.achievementId === "string" ? input.achievementId.trim() : "";
          const cache = site();
          if (cache) await cache.ensureFresh();
          const achievement = id && cache ? cache.byId(slug, id) : null;
          if (!achievement) throw new HttpError(404, "Conquista não encontrada entre as publicadas pelo site para este jogo");
          const date = checkDate(input.date ?? localDay(now()), now());
          const existing = getMark(slug, id);
          if (existing?.publishedAt) throw new HttpError(409, "Esta conquista já foi publicada");
          const at = now();
          ctx.db
            .prepare(
              `INSERT INTO achievement_marks (game_slug, achievement_id, title, date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(game_slug, achievement_id) DO UPDATE SET title = excluded.title, date = excluded.date, updated_at = excluded.updated_at`,
            )
            .run(slug, id, achievement.title, date, at, at);
          return { status: existing ? 200 : 201, body: { mark: getMark(slug, id) } };
        },
        { requireToken: false },
      );

      // Desmarcar — só enquanto for rascunho (o que já foi publicado fica guardado).
      ctx.control.route(
        "POST",
        "/unmark",
        ({ body }) => {
          const input = (body ?? {}) as { slug?: unknown; achievementId?: unknown };
          const slug = typeof input.slug === "string" ? input.slug.trim() : "";
          const id = typeof input.achievementId === "string" ? input.achievementId.trim() : "";
          const existing = getMark(slug, id);
          if (!existing) throw new HttpError(404, "Marcação não encontrada");
          if (existing.publishedAt) throw new HttpError(409, "Esta conquista já foi publicada");
          ctx.db.prepare("DELETE FROM achievement_marks WHERE game_slug = ? AND achievement_id = ? AND published_at IS NULL").run(slug, id);
          return { body: { removed: { slug, achievementId: id } } };
        },
        { requireToken: false },
      );

      // Publicar — a única ação que envia ao site. Sem "slug", publica todos os rascunhos.
      ctx.control.route(
        "POST",
        "/publish",
        async ({ body }) => {
          const input = (body ?? {}) as { slug?: unknown };
          const only = typeof input.slug === "string" && input.slug.trim() ? input.slug.trim() : null;
          const list = drafts().filter((m) => !only || m.slug === only);
          if (!list.length) throw new HttpError(400, "Nada para publicar");
          const cache = site();
          if (cache) await cache.ensureFresh();
          const results = list.map((mark) => {
            const achievement = cache?.byId(mark.slug, mark.achievementId) ?? null;
            const event = operatorUnlockEvent(
              {
                slug: mark.slug,
                achievementId: mark.achievementId,
                name: achievement?.title ?? mark.title,
                description: achievement?.description ?? null,
                image: achievement?.image ?? null,
                isCustom: achievement?.isCustom === true,
                at: instantForDay(mark.date, now()),
                evidence: { origin: "marks", date: mark.date },
              },
              now(),
            );
            const recorded = ctx.events.record(event);
            ctx.db
              .prepare("UPDATE achievement_marks SET event_id = ?, published_at = ?, updated_at = ? WHERE game_slug = ? AND achievement_id = ?")
              .run(recorded.event.id, now(), now(), mark.slug, mark.achievementId);
            return { slug: mark.slug, achievementId: mark.achievementId, title: mark.title, eventId: recorded.event.id, created: recorded.created };
          });
          ctx.log.info("Conquistas publicadas pela tela Marcar", { total: results.length });
          return { body: { published: results } };
        },
        { requireToken: false },
      );

      const page = { "content-security-policy": MARKS_CSP, "referrer-policy": "no-referrer" };
      ctx.control.route("GET", "", () => ({ status: 302, body: "", contentType: "text/plain", headers: { location: "/modules/marks/" } }));
      ctx.control.route("GET", "/", () => ({ body: MARKS_HTML, contentType: "text/html; charset=utf-8", headers: page }));
      ctx.control.route("GET", "/marks.css", () => ({ body: MARKS_CSS, contentType: "text/css; charset=utf-8" }));
      ctx.control.route("GET", "/marks.js", () => ({ body: MARKS_JS, contentType: "text/javascript; charset=utf-8" }));
    },
  };
}
