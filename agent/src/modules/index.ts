import type { AgentModule } from "../core/module.ts";
import { achievementsModule } from "./achievements/index.ts";
import { alertsModule } from "./alerts/index.ts";
import { diagnosticsModule } from "./diagnostics.ts";
import { dockModule } from "./dock/index.ts";
import { gamesModule } from "./games/index.ts";
import { libraryModule } from "./library/index.ts";
import { marksModule } from "./marks/index.ts";
import { captureModule } from "./capture/index.ts";
import { planningModule } from "./planning/index.ts";
import { masteryModule } from "./mastery/index.ts";
import { clipsModule } from "./clips/index.ts";
import { momentsModule } from "./moments/index.ts";
import { overlayModule } from "./overlay/index.ts";
import { sessionModule } from "./session/index.ts";

/**
 * Módulos carregados pelo agente, na ordem de inicialização (o encerramento é inverso).
 * "achievements", "alerts" e "dock" usam o serviço "games"; "dock" também usa "alerts".
 * "marks" (Marcar conquistas) usa "games" e o catálogo do site oferecido por "achievements".
 * "mastery" usa o catálogo do site oferecido por "achievements" ("siteAchievements").
 * "clips" lê os mesmos eventos por um cursor próprio e não depende de "alerts".
 * O caderno manual da Jornada de Estreia ("journey") foi aposentado: a Jornada agora é feita no Admin do
 * site (desbloqueios captados em silêncio, EP automático pelos dias de jogo, "Zerei o jogo"). O código e os
 * dados locais do caderno ficam guardados; ele só não é mais carregado.
 * Próximos blocos: comunidade.
 */
export function defaultModules(): AgentModule[] {
  return [diagnosticsModule(), gamesModule(), libraryModule(), achievementsModule(), marksModule(), captureModule(), planningModule(), sessionModule(), masteryModule(), clipsModule(), momentsModule(), alertsModule(), overlayModule(), dockModule()];
}
