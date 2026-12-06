import { handleAgentJourney } from "@/lib/agentSync/journey";
import { supabaseJourneyStore } from "@/lib/agentSync/supabaseStore";
import { invalidatePublicGameData } from "@/lib/publicDataCache";

// Jornada de Estreia enviada pelo aplicativo (caderno da Jornada), só por ação explícita do usuário.
// Autenticação: "Authorization: Bearer <AGENT_SYNC_TOKEN>", como em /api/agent/game-version.
export async function POST(request: Request) {
  return handleAgentJourney(request, {
    expectedToken: process.env.AGENT_SYNC_TOKEN,
    store: supabaseJourneyStore,
    invalidate: invalidatePublicGameData,
    log: (message, data) => console.info(`[Agent Sync] ${message}`, data ?? {}),
  });
}
