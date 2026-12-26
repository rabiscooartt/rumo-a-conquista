import { after } from "next/server";
import { handleAgentPlayDay } from "@/lib/agentSync/playDay";
import { supabasePlayDayStore } from "@/lib/agentSync/supabaseStore";
import { fillLiveEpisodes } from "@/lib/achievements/fillLiveEpisodes";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { invalidatePublicGameData } from "@/lib/publicDataCache";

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
  if (response.ok) {
    after(async () => {
      try {
        const { gameSlug } = (await copy.json()) as { gameSlug: string };
        if ((await fillLiveEpisodes(createAdminSupabaseClient(), gameSlug.trim())).size) invalidatePublicGameData();
      } catch (error) {
        console.warn("[Agent Sync] EP das lives não completado:", error instanceof Error ? error.message : error);
      }
    });
  }
  return response;
}
