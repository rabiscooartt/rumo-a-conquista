import { NextResponse } from "next/server";
import { rejectUnlessAdmin } from "@/lib/admin-guard";
import { invalidatePublicGameData } from "@/lib/publicDataCache";
import { supabaseMasteryStore } from "@/lib/agentSync/supabaseStore";
import { unlockMastery } from "@/lib/agentSync/mastery";
import { masteryProgress } from "@/lib/achievements/masteryUnlock";

// "Zerei o jogo" no Admin (momento da platina), separado da Jornada de Estreia:
//  GET  ?slug=        → quantas conquistas que contam ainda faltam.
//  POST {slug, date}  → libera a Maestria Final e o Emblema na data (mesma regra do programa).
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

export async function GET(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;
  const slug = new URL(request.url).searchParams.get("slug")?.trim() ?? "";
  if (!SLUG.test(slug)) return NextResponse.json({ error: "Jogo inválido." }, { status: 400 });
  try {
    const { achievements } = await supabaseMasteryStore().inputs(slug);
    return NextResponse.json({ ok: true, ...masteryProgress(achievements) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[Maestria] progresso:", error);
    return NextResponse.json({ error: "Não foi possível ler as conquistas." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;
  let slug = "";
  let date = "";
  try {
    const body = (await request.json()) as { slug?: unknown; date?: unknown };
    slug = typeof body.slug === "string" ? body.slug.trim() : "";
    date = typeof body.date === "string" ? body.date.trim() : "";
  } catch {
    // corpo inválido: tratado abaixo
  }
  if (!SLUG.test(slug)) return NextResponse.json({ error: "Jogo inválido." }, { status: 400 });
  try {
    const result = await unlockMastery(supabaseMasteryStore(), slug, date);
    if (result.status === 200) invalidatePublicGameData();
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("[Maestria] zerei o jogo:", error);
    return NextResponse.json({ error: "Não foi possível liberar a Maestria." }, { status: 500 });
  }
}
