import { NextResponse } from "next/server";
import { rejectUnlessAdmin } from "@/lib/admin-guard";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { invalidatePublicGameData } from "@/lib/publicDataCache";
import { planJourneyFinish, type FinishAchievement } from "@/lib/journey/finish";
import { gameLives, type GameLive } from "@/lib/achievements/liveEpisodes";
import { loadChannelUploads } from "@/lib/youtubeUploads";

// Jornada de Estreia no Admin:
//  GET  ?slug=  → prévia: dias de jogo, EP de cada conquista já feita e o próximo EP (etapa 3).
//  POST {slug}  → "Zerei o jogo": conclui a Jornada e grava EP e data de cada conquista feita nela
//                 (etapa 4). O que foi anotado à mão é mantido.
const OWNER_KEY = "default";
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

type ProgressRow = { owner_key: string; status: string | null; earned_at: string | null };
type AchievementRow = { id: string; legacy_id: string | null; title: string | null; achievement_progress: ProgressRow[] | null };

async function loadPlan(slug: string) {
  const client = createAdminSupabaseClient();
  const [game, achievements, playDays, entries] = await Promise.all([
    client.from("games").select("slug, title, review, is_deleted").eq("slug", slug).maybeSingle(),
    client
      .from("achievements")
      .select("id, legacy_id, title, achievement_progress(owner_key, status, earned_at)")
      .eq("game_slug", slug)
      .order("sort_order", { ascending: true }),
    client.from("game_play_days").select("play_date").eq("game_slug", slug),
    // Os dias do mapa de atividade (registros de jogo) também são dias de jogo.
    client.from("journey_entries").select("date").eq("gameSlug", slug).not("date", "is", null),
  ]);
  if (game.error) throw game.error;
  if (achievements.error) throw achievements.error;
  if (playDays.error) throw playDays.error;
  if (entries.error) throw entries.error;
  if (!game.data || game.data.is_deleted === true) return { client, plan: null, review: null, livesError: null };

  const list: FinishAchievement[] = ((achievements.data ?? []) as unknown as AchievementRow[]).map((row) => {
    const progress = (row.achievement_progress ?? []).find((item) => item.owner_key === OWNER_KEY);
    return {
      key: String(row.legacy_id || row.id).trim(),
      title: String(row.title ?? "").trim(),
      status: String(progress?.status ?? "locked"),
      earnedAt: progress?.earned_at ?? null,
    };
  });
  // EP pelas lives do YouTube ("DIA 12", "EP 12" no título). Sem YouTube, vale a contagem de dias.
  let lives: GameLive[] = [];
  let livesError: string | null = null;
  try {
    lives = gameLives(await loadChannelUploads(), String(game.data.title ?? ""));
  } catch (error) {
    livesError = error instanceof Error ? error.message : "YouTube indisponível";
    console.warn("[Jornada] lives do YouTube:", livesError);
  }
  const plan = planJourneyFinish({
    review: game.data.review,
    achievements: list,
    playDays: [
      ...(playDays.data ?? []).map((row) => String(row.play_date)),
      ...(entries.data ?? []).map((row) => String(row.date)),
    ],
    lives,
    now: new Date(),
  });
  return { client, plan, review: game.data.review as unknown, livesError };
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
  try {
    const body = (await request.json()) as { slug?: unknown };
    slug = typeof body.slug === "string" ? body.slug.trim() : "";
  } catch {
    // corpo inválido: tratado abaixo
  }
  if (!SLUG.test(slug)) return NextResponse.json({ error: "Jogo inválido." }, { status: 400 });

  try {
    const { client, plan, review } = await loadPlan(slug);
    if (!plan) return NextResponse.json({ error: "Jogo não encontrado." }, { status: 404 });
    if (journeyStatus(review) !== "in_progress") {
      return NextResponse.json({ error: "A Jornada de Estreia deste jogo não está em andamento." }, { status: 409 });
    }
    const { error } = await client.from("games").update({ review: plan.review }).eq("slug", slug);
    if (error) throw error;
    invalidatePublicGameData();
    return NextResponse.json({ ok: true, firstJourney: plan.firstJourney, achievements: plan.preview });
  } catch (error) {
    console.error("[Jornada] concluir:", error);
    return NextResponse.json({ error: "Não foi possível concluir a Jornada." }, { status: 500 });
  }
}
