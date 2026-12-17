import { handleAgentMastery } from "@/lib/agentSync/mastery";
import { supabaseMasteryStore } from "@/lib/agentSync/supabaseStore";
import { invalidatePublicGameData } from "@/lib/publicDataCache";

// "Zerei o jogo" enviado pelo aplicativo: libera a Maestria Final e o Emblema na data escolhida.
// Autenticação: "Authorization: Bearer <AGENT_SYNC_TOKEN>", como nas outras rotas do agente.
export async function POST(request: Request) {
  return handleAgentMastery(request, {
    expectedToken: process.env.AGENT_SYNC_TOKEN,
    store: supabaseMasteryStore,
    invalidate: invalidatePublicGameData,
    log: (message, data) => console.info(`[Agent Sync] ${message}`, data ?? {}),
  });
}
