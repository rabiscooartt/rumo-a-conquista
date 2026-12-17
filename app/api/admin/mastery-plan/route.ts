import { NextResponse } from "next/server";
import { rejectUnlessAdmin } from "@/lib/admin-guard";
import { normalizeMasteryPlan } from "@/lib/achievements/masteryPlan";
import { supabaseMasteryPlanStore } from "@/lib/masteryPlanStore";

// Planejamento de Maestria no Admin (privado): GET ?slug= lê; POST {slug, plan} grava.
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;
  const slug = new URL(request.url).searchParams.get("slug")?.trim() ?? "";
  if (!SLUG.test(slug)) return NextResponse.json({ error: "Jogo inválido." }, { status: 400 });
  try {
    const stored = await supabaseMasteryPlanStore().read(slug);
    return NextResponse.json({ ok: true, plan: stored?.plan ?? null, source: stored?.source ?? null, updatedAt: stored?.updatedAt ?? null }, { headers: NO_STORE });
  } catch (error) {
    console.error("[Plano de Maestria] leitura:", error);
    return NextResponse.json({ error: "Não foi possível ler o plano (a migração já foi aplicada?)." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;
  let slug = "";
  let rawPlan: unknown = null;
  try {
    const body = (await request.json()) as { slug?: unknown; plan?: unknown };
    slug = typeof body.slug === "string" ? body.slug.trim() : "";
    rawPlan = body.plan;
  } catch {
    // tratado abaixo
  }
  if (!SLUG.test(slug)) return NextResponse.json({ error: "Jogo inválido." }, { status: 400 });
  const plan = normalizeMasteryPlan(rawPlan);
  if (!plan) return NextResponse.json({ error: "Plano inválido." }, { status: 400 });
  try {
    const store = supabaseMasteryPlanStore();
    if (!(await store.gameExists(slug))) return NextResponse.json({ error: "Jogo não encontrado." }, { status: 404 });
    const stored = await store.write(slug, plan, "admin");
    return NextResponse.json({ ok: true, ...stored }, { headers: NO_STORE });
  } catch (error) {
    console.error("[Plano de Maestria] gravação:", error);
    return NextResponse.json({ error: "Não foi possível salvar o plano (a migração já foi aplicada?)." }, { status: 500 });
  }
}
