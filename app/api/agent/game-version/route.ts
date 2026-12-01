import { handleAgentGameVersion } from "@/lib/agentSync/gameVersion";
import { supabaseGameVersionStore } from "@/lib/agentSync/supabaseStore";
import { invalidatePublicGameData } from "@/lib/publicDataCache";

// Versão do jogo (oficial / não oficial) escolhida no aplicativo ao preparar a sessão.
// Autenticação: "Authorization: Bearer <AGENT_SYNC_TOKEN>", como em /api/agent/achievements.
export async function POST(request: Request) {
  return handleAgentGameVersion(request, {
    expectedToken: process.env.AGENT_SYNC_TOKEN,
    store: supabaseGameVersionStore,
    invalidate: invalidatePublicGameData,
    log: (message, data) => console.info(`[Agent Sync] ${message}`, data ?? {}),
  });
}
