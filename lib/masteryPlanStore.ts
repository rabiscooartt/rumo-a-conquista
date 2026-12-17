import "server-only";

import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { normalizeMasteryPlan } from "@/lib/achievements/masteryPlan";
import type { MasteryPlanStore } from "@/lib/agentSync/masteryPlan";

/** Planos de Maestria em public.game_mastery_plans (privado: só pelo servidor). */
export function supabaseMasteryPlanStore(): MasteryPlanStore {
  const client = createAdminSupabaseClient();
  return {
    async gameExists(slug) {
      const { data, error } = await client.from("games").select("slug, is_deleted").eq("slug", slug).maybeSingle();
      if (error) throw error;
      const row = data as { is_deleted?: boolean } | null;
      return Boolean(row && row.is_deleted !== true);
    },
    async read(slug) {
      const { data, error } = await client.from("game_mastery_plans").select("plan, source, updated_at").eq("game_slug", slug).maybeSingle();
      if (error) throw error;
      const row = data as { plan?: unknown; source?: string; updated_at?: string } | null;
      const plan = normalizeMasteryPlan(row?.plan);
      if (!row || !plan) return null;
      return { plan, source: row.source === "admin" ? "admin" : "agent", updatedAt: String(row.updated_at ?? "") };
    },
    async write(slug, plan, source) {
      const updatedAt = new Date().toISOString();
      const { error } = await client
        .from("game_mastery_plans")
        .upsert({ game_slug: slug, plan, source, updated_at: updatedAt }, { onConflict: "game_slug" });
      if (error) throw error;
      return { plan, source, updatedAt };
    },
  };
}
