import { handleAgentPlayDay } from "@/lib/agentSync/playDay";
import { supabasePlayDayStore } from "@/lib/agentSync/supabaseStore";
import { scheduleLiveEpisodes } from "@/lib/achievements/scheduleLiveEpisodes";

// Dia de jogo avisado pelo aplicativo (Jornada de Estreia, etapa 3: EP automático).
// Autenticação: "Authorization: Bearer <AGENT_SYNC_TOKEN>", como em /api/agent/achievements.
export async function POST(request: Request) {
  const copy = request.clone();
  const response = await handleAgentPlayDay(request, {
    expectedToken: process.env.AGENT_SYNC_TOKEN,
    store: supabasePlayDayStore,
    log: (message, data) => console.info(`[Agent Sync] ${message}`, data ?? {}),
  });
  // Ao abrir o jogo de novo, completa o EP das conquistas cuja live só apareceu no canal depois.
  if (response.ok) scheduleLiveEpisodes(((await copy.json()) as { gameSlug: string }).gameSlug.trim());
  return response;
}
