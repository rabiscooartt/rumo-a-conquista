import { handleAgentPlayDay } from "@/lib/agentSync/playDay";
import { supabasePlayDayStore } from "@/lib/agentSync/supabaseStore";

// Dia de jogo avisado pelo aplicativo (Jornada de Estreia, etapa 3: EP automático).
// Autenticação: "Authorization: Bearer <AGENT_SYNC_TOKEN>", como em /api/agent/achievements.
export async function POST(request: Request) {
  return handleAgentPlayDay(request, {
    expectedToken: process.env.AGENT_SYNC_TOKEN,
    store: supabasePlayDayStore,
    log: (message, data) => console.info(`[Agent Sync] ${message}`, data ?? {}),
  });
}
