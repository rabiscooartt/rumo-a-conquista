import { NextResponse } from "next/server";
import { rejectUnlessAdmin } from "@/lib/admin-guard";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { invalidatePublicGameData } from "@/lib/publicDataCache";
import { MASTERY_PLAN_KEY, normalizeMasteryPlan } from "@/lib/achievements/masteryPlan";

// Planejamento de Maestria (Admin): POST {slug, plan} grava em review.__masteryPlan, sem mexer
// no resto do review. plan null (ou vazio) apaga o planejamento.
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

export async function POST(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;
  let slug = "";
  let rawPlan: unknown = null;
  try {
    const body = (await request.json()) as { slug?: unknown; plan?: unknown };
    slug = typeof body.slug === "string" ? body.slug.trim() : "";
    rawPlan = body.plan ?? null;
  } catch {
    // corpo inválido: tratado abaixo
  }
  if (!SLUG.test(slug)) return NextResponse.json({ error: "Jogo inválido." }, { status: 400 });
  const plan = normalizeMasteryPlan(rawPlan);
  try {
    const client = createAdminSupabaseClient();
    const { data, error } = await client.from("games").select("review, is_deleted").eq("slug", slug).maybeSingle();
    if (error) throw error;
    const row = data as { review?: unknown; is_deleted?: boolean } | null;
    if (!row || row.is_deleted === true) return NextResponse.json({ error: "Jogo não encontrado." }, { status: 404 });
    const review = row.review && typeof row.review === "object" && !Array.isArray(row.review) ? { ...(row.review as Record<string, unknown>) } : {};
    if (plan) review[MASTERY_PLAN_KEY] = plan;
    else delete review[MASTERY_PLAN_KEY];
    const { error: updateError } = await client.from("games").update({ review }).eq("slug", slug);
    if (updateError) throw updateError;
    invalidatePublicGameData();
    return NextResponse.json({ ok: true, plan });
  } catch (error) {
    console.error("[Planejamento de Maestria]", error);
    return NextResponse.json({ error: "Não foi possível salvar o planejamento." }, { status: 500 });
  }
}
