import { handleAgentMasteryPlanGet, handleAgentMasteryPlanPost } from "@/lib/agentSync/masteryPlan";
import { supabaseMasteryPlanStore } from "@/lib/masteryPlanStore";

// Planejamento de Maestria do programa (privado; fora do catálogo público).
// Autenticação: "Authorization: Bearer <AGENT_SYNC_TOKEN>".
const deps = () => ({
  expectedToken: process.env.AGENT_SYNC_TOKEN,
  store: supabaseMasteryPlanStore,
  log: (message: string, data?: Record<string, unknown>) => console.info(`[Agent Sync] ${message}`, data ?? {}),
});

export async function GET(request: Request) {
  return handleAgentMasteryPlanGet(request, deps());
}

export async function POST(request: Request) {
  return handleAgentMasteryPlanPost(request, deps());
}
