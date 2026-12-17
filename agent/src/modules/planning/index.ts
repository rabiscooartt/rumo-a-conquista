import type { AgentModule } from "../../core/module.ts";
import type { GamesService } from "../games/index.ts";
import { PLANNING_CSP, PLANNING_CSS, PLANNING_HTML, PLANNING_JS } from "./page.ts";

/*
 * Aba "Planejar Maestria" (etapa 1, só no programa): escolhe um jogo do catálogo do site ou digita o
 * nome, gera um prompt SEM SPOILER para colar no ChatGPT (só a estrutura: quantas runs, se o save
 * continua, se há perdíveis/online, pós-campanha) e mostra em cartões o bloco que a resposta traz.
 * Nada é salvo nem enviado: o dono do planejamento será o site (etapa 2, na conversa do site).
 */
export function planningModule(): AgentModule {
  return {
    name: "planning",
    start(ctx) {
      const games = () => ctx.services.get<GamesService>("games");

      ctx.control.route("GET", "/state", () => {
        const catalog = games()?.catalogGames() ?? [];
        const session = games()?.activeSession() ?? null;
        return { body: { games: catalog, sessionSlug: session?.slug ?? null } };
      });

      const page = { "content-security-policy": PLANNING_CSP, "referrer-policy": "no-referrer" };
      ctx.control.route("GET", "", () => ({ status: 302, body: "", contentType: "text/plain", headers: { location: "/modules/planning/" } }));
      ctx.control.route("GET", "/", () => ({ body: PLANNING_HTML, contentType: "text/html; charset=utf-8", headers: page }));
      ctx.control.route("GET", "/planning.css", () => ({ body: PLANNING_CSS, contentType: "text/css; charset=utf-8" }));
      ctx.control.route("GET", "/planning.js", () => ({ body: PLANNING_JS, contentType: "text/javascript; charset=utf-8" }));
    },
  };
}
