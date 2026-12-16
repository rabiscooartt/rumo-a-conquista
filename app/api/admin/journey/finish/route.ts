import { NextResponse } from "next/server";
import { rejectUnlessAdmin } from "@/lib/admin-guard";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { invalidatePublicGameData } from "@/lib/publicDataCache";
import { planJourneyFinish } from "@/lib/journey/finish";
import { loadJourneyFinishInputs } from "@/lib/journey/finishInputs";

// Jornada de Estreia no Admin:
//  GET  ?slug=  → prévia: dias de jogo, EP de cada conquista já feita e o próximo EP (etapa 3).
//  POST {slug}  → "Zerei o jogo": conclui a Jornada e grava EP e data de cada conquista feita nela
//                 (etapa 4). O que foi anotado à mão é mantido.
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

async function loadPlan(slug: string, masteryDate?: string) {
  const client = createAdminSupabaseClient();
  const game = await client.from("games").select("slug, title, review, emblem, achievement_version, is_deleted").eq("slug", slug).maybeSingle();
  if (game.error) throw game.error;
  if (!game.data || game.data.is_deleted === true) return { client, plan: null, review: null, livesError: null };

  // Mesmo carregador do aplicativo (/api/agent/journey): um cálculo de EP só.
  const inputs = await loadJourneyFinishInputs(client, slug, String(game.data.title ?? ""), game.data.achievement_version);
  const plan = planJourneyFinish({
    review: game.data.review,
    achievements: inputs.achievements,
    playDays: inputs.playDays,
    lives: inputs.lives,
    now: new Date(),
    slug,
    masteryDate,
  });
  return { client, plan, review: game.data.review as unknown, emblem: game.data.emblem as unknown, livesError: inputs.livesError };
}

/** Emblema com a data da Maestria (a do "Zerei o jogo"); null quando não há emblema. */
function emblemWithDate(emblem: unknown, date: string) {
  if (!emblem || typeof emblem !== "object" || Array.isArray(emblem)) return null;
  const record = emblem as Record<string, unknown>;
  return { ...record, unlockedAt: date };
}

function journeyStatus(review: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) return null;
  const journey = (review as Record<string, unknown>).__firstJourney;
  if (!journey || typeof journey !== "object" || Array.isArray(journey)) return null;
  return String((journey as Record<string, unknown>).status ?? "") || null;
}

export async function GET(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;
  const slug = new URL(request.url).searchParams.get("slug")?.trim() ?? "";
  if (!SLUG.test(slug)) return NextResponse.json({ error: "Jogo inválido." }, { status: 400 });
  try {
    const { plan, livesError } = await loadPlan(slug);
    if (!plan) return NextResponse.json({ error: "Jogo não encontrado." }, { status: 404 });
    return NextResponse.json(
      {
        ok: true,
        playDayCount: plan.playDayCount,
        nextEpisode: plan.nextEpisode,
        episodeSource: plan.episodeSource,
        lastLive: plan.lastLive ? { number: plan.lastLive.number, date: plan.lastLive.date, url: plan.lastLive.url } : null,
        livesError,
        achievements: plan.preview,
        masteryPending: plan.masteryPending,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Jornada] prévia:", error);
    return NextResponse.json({ error: "Não foi possível ler a Jornada." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;
  let slug = "";
  let masteryDate = "";
  try {
    const body = (await request.json()) as { slug?: unknown; masteryDate?: unknown };
    slug = typeof body.slug === "string" ? body.slug.trim() : "";
    masteryDate = typeof body.masteryDate === "string" ? body.masteryDate.trim() : "";
  } catch {
    // corpo inválido: tratado abaixo
  }
  if (!SLUG.test(slug)) return NextResponse.json({ error: "Jogo inválido." }, { status: 400 });
  if (masteryDate && !/^\d{4}-\d{2}-\d{2}$/.test(masteryDate)) {
    return NextResponse.json({ error: "A data da Maestria é inválida." }, { status: 400 });
  }

  try {
    const { client, plan, review, emblem } = await loadPlan(slug, masteryDate || undefined);
    if (!plan) return NextResponse.json({ error: "Jogo não encontrado." }, { status: 404 });
    if (journeyStatus(review) !== "in_progress") {
      return NextResponse.json({ error: "A Jornada de Estreia deste jogo não está em andamento." }, { status: 409 });
    }
    // Maestria liberada: o Emblema ganha a mesma data.
    const nextEmblem = plan.mastery ? emblemWithDate(emblem, plan.mastery.date) : null;
    const { error } = await client
      .from("games")
      .update({ review: plan.review, ...(nextEmblem ? { emblem: nextEmblem } : {}) })
      .eq("slug", slug);
    if (error) throw error;
    invalidatePublicGameData();
    return NextResponse.json({
      ok: true,
      firstJourney: plan.firstJourney,
      achievements: plan.preview,
      mastery: plan.mastery,
      masteryPending: plan.masteryPending,
    });
  } catch (error) {
    console.error("[Jornada] concluir:", error);
    return NextResponse.json({ error: "Não foi possível concluir a Jornada." }, { status: 500 });
  }
}
