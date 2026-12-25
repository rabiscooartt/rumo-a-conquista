import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { games as legacyGames } from "@/data/games";
import { journeyHidesProgress, publicProgress, publicReview } from "@/lib/achievements/journeyPrivacy";
import { progressSummary } from "@/lib/achievements/progressSummary";
import { normalizeAchievementVersion } from "@/lib/achievements/version";
import { progressEpisodeFields } from "@/lib/achievements/progressEpisodes";

const OWNER_KEY = "default";

type DatabaseAchievementRow = {
  id: string;
  game_slug: string;
  legacy_id: string;
  title: string;
  description: string;
  trophy: string;
  rank: string;
  image: string;
  sort_order: number;
  is_custom: boolean;
  is_hidden: boolean;
  source: string | null;
  external_id: string | null;
  official_image: string | null;
  is_online: boolean | null;
  dlc: string | null;
};

type DatabaseAchievementProgressRow = {
  achievement_id: string;
  owner_key: string;
  status: string;
  earned_at: string | null;
  rank_override: string | null;
  image_override: string | null;
  episode?: string | null;
  live_url?: string | null;
};

type DatabaseAchievementWithProgressRow = DatabaseAchievementRow & {
  achievement_progress?: DatabaseAchievementProgressRow[];
};

function readText(value: unknown, fallback = "") {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return fallback;
}

function extractYoutubePlaylistUrl(review: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return "";
  }

  const value = (review as Record<string, unknown>).__youtubePlaylistUrl;
  return typeof value === "string" ? value.trim() : "";
}

function extractYoutubeFirstLiveUrl(review: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return "";
  }

  const value = (review as Record<string, unknown>).__youtubeFirstLiveUrl;
  return typeof value === "string" ? value.trim() : "";
}

function extractYoutubeFirstLiveEpisode(review: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return "";
  }

  const value = (review as Record<string, unknown>).__youtubeFirstLiveEpisode;
  return typeof value === "string" ? value.trim() : "";
}

function extractFirstJourney(review: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return undefined;
  }

  const value = (review as Record<string, unknown>).__firstJourney;

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const status = record.status;

  if (
    status !== "not_started" &&
    status !== "in_progress" &&
    status !== "completed"
  ) {
    return undefined;
  }

  const achievementIds = Array.isArray(record.achievementIds)
    ? record.achievementIds
        .map((item) => String(item).trim())
        .filter(Boolean)
    : undefined;

  const achievementMeta =
    record.achievementMeta &&
    typeof record.achievementMeta === "object" &&
    !Array.isArray(record.achievementMeta)
      ? record.achievementMeta
      : undefined;

  return {
    status,
    completedAt:
      typeof record.completedAt === "string" && record.completedAt.trim()
        ? record.completedAt.trim()
        : undefined,
    ...(achievementIds ? { achievementIds } : {}),
    ...(achievementMeta ? { achievementMeta } : {}),
  };
}

function normalizeAchievement(
  achievement: DatabaseAchievementRow,
  progress?: DatabaseAchievementProgressRow
) {
  return {
    id: achievement.legacy_id || achievement.id,
    title: achievement.title,
    description: achievement.description,
    trophy: achievement.trophy,
    icon: achievement.trophy,
    rank: progress?.rank_override ?? achievement.rank,
    difficulty: progress?.rank_override ?? achievement.rank,
    status: progress?.status ?? "locked",
    earnedDate: progress?.earned_at ?? "",
    ...progressEpisodeFields(progress),
    image: progress?.image_override || achievement.image || "",
    isCustom: achievement.is_custom,
    isHidden: achievement.is_hidden,
    source: achievement.source ?? "manual",
    externalId: achievement.external_id ?? undefined,
    officialImage: achievement.official_image ?? undefined,
    isOnline: achievement.is_online === true,
    dlc: achievement.dlc ?? "",
  };
}

function normalizeLegacyAchievement(achievement: Record<string, unknown>) {
  return {
    id: readText(achievement.legacy_id) || readText(achievement.id),
    title: readText(achievement.title),
    description: readText(achievement.description),
    trophy: readText(achievement.trophy) || readText(achievement.icon),
    icon:
      readText(achievement.trophy) ||
      readText(achievement.icon),
    rank:
      readText(achievement.rank) ||
      readText(achievement.difficulty) ||
      "Bronze",
    difficulty:
      readText(achievement.difficulty) ||
      readText(achievement.rank) ||
      "Bronze",
    status: readText(achievement.status, "locked"),
    earnedDate: readText(achievement.earnedDate),
    image: readText(achievement.image),
    isCustom: Boolean(achievement.is_custom ?? achievement.isCustom ?? true),
    isHidden: Boolean(achievement.is_hidden ?? achievement.isHidden ?? false),
    source: readText(achievement.source, "manual"),
    externalId:
      readText(achievement.external_id) ||
      readText(achievement.externalId) ||
      undefined,
    officialImage:
      readText(achievement.official_image) ||
      readText(achievement.officialImage) ||
      undefined,
  };
}

export async function GET(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get("slug")?.trim();

  if (!slug) {
    return NextResponse.json(
      { error: "O slug do jogo é obrigatório." },
      { status: 400 }
    );
  }

  try {
    const client = createAdminSupabaseClient();

    const [
      { data: game, error: gameError },
      { data: achievements, error: achievementsError },
    ] = await Promise.all([
      client
        .from("games")
        .select(
          "slug, title, subtitle, status, progress, hours, current_objective, image, card_image, platform, final_badge, emblem, trophies, review, manual_total_played_minutes, achievement_version, created_at, updated_at, is_hidden, is_deleted"
        )
        .eq("slug", slug)
        .eq("is_deleted", false)
        .eq("is_hidden", false)
        .maybeSingle(),
      client
        .from("achievements")
        .select(
          "id, game_slug, legacy_id, title, description, trophy, rank, image, sort_order, is_custom, is_hidden, source, external_id, official_image, is_online, dlc, achievement_progress(achievement_id, owner_key, status, earned_at, rank_override, image_override, episode, live_url)"
        )
        .eq("game_slug", slug)
        .eq("is_hidden", false)
        .order("sort_order", { ascending: true }),
    ]);

    if (gameError) throw gameError;
    if (achievementsError) throw achievementsError;

    if (!game) {
      return NextResponse.json(
        { error: "Jogo não encontrado." },
        { status: 404 }
      );
    }

    let effectiveReview: unknown = game.review;

    // Also repair through the public game-data path, so the persisted record
    // is corrected the next time Hogwarts Legacy is opened.
    if (slug === "howgarts-legacy") {
      const currentReview =
        game.review &&
        typeof game.review === "object" &&
        !Array.isArray(game.review)
          ? (game.review as Record<string, unknown>)
          : {};
      const currentTitle = String(currentReview.titulo ?? "").toLowerCase();
      const currentText = String(currentReview.texto ?? "").toLowerCase();
      const containsForeignCrisolReview =
        currentTitle.includes("crisol") ||
        currentText.includes("crisol mistura terror em primeira pessoa");

      const legacyRecord = (
        legacyGames as unknown as Record<string, { review?: unknown }>
      )[slug];
      const originalReview = legacyRecord?.review;

      if (
        containsForeignCrisolReview &&
        originalReview &&
        typeof originalReview === "object" &&
        !Array.isArray(originalReview)
      ) {
        const privateMetadata = Object.fromEntries(
          Object.entries(currentReview).filter(([key]) => key.startsWith("__"))
        );
        const restoredReview = {
          ...(originalReview as Record<string, unknown>),
          ...privateMetadata,
        };
        const { data: repairedRow, error: repairError } = await client
          .from("games")
          .update({
            review: restoredReview,
            updated_at: new Date().toISOString(),
          })
          .eq("slug", slug)
          .select("slug")
          .maybeSingle();

        if (repairError) throw repairError;
        if (repairedRow) effectiveReview = restoredReview;
      }
    }

    const achievementRows =
      (achievements ?? []) as unknown as DatabaseAchievementWithProgressRow[];

    const effectiveReviewRecord =
      effectiveReview && typeof effectiveReview === "object" && !Array.isArray(effectiveReview)
        ? (effectiveReview as Record<string, unknown>)
        : {};
    const achievementsExplicitlyCleared =
      effectiveReviewRecord.__achievementsListExplicitlyCleared === true;

    const legacyAchievements =
      !achievementsExplicitlyCleared && achievementRows.length === 0
        ? ((legacyGames as Record<string, { achievementsList?: unknown[] }>)[slug]
            ?.achievementsList ?? [])
        : [];

    const achievementsList =
      achievementRows.length > 0
        ? achievementRows.map((achievement) =>
            normalizeAchievement(
              achievement,
              // Jornada em andamento: os desbloqueios do agente ficam escondidos até o jogo ser zerado.
              publicProgress(
                (achievement.achievement_progress ?? []).find(
                  (progress) => progress.owner_key === OWNER_KEY
                ),
                journeyHidesProgress(effectiveReviewRecord)
              )
            )
          )
        : legacyAchievements.map((achievement) =>
            normalizeLegacyAchievement(achievement as Record<string, unknown>)
          );

    const achievementVersion = normalizeAchievementVersion(game.achievement_version);
    const firstJourney = extractFirstJourney(publicReview(effectiveReview));

    return NextResponse.json(
      {
        ok: true,
        game: {
          slug: game.slug,
          title: game.title,
          subtitle: game.subtitle ?? "",
          status: game.status ?? "progress",
          progress: game.progress ?? 0,
          hours: game.hours ?? "0h",
          currentObjective: game.current_objective ?? "",
          objective: game.current_objective ?? "",
          image: game.image ?? "",
          cardImage: game.card_image ?? "",
          platform: game.platform ?? "Steam",
          createdAt: game.created_at ?? undefined,
          updatedAt: game.updated_at ?? undefined,
          finalBadge: game.final_badge ?? undefined,
          emblem: game.emblem ?? undefined,
          trophies: game.trophies ?? undefined,
          // Jornada em andamento: sem a lista de conquistas nem EP/data de cada uma.
          review: publicReview(effectiveReview) ?? undefined,
          firstJourney,
          youtubePlaylistUrl: extractYoutubePlaylistUrl(effectiveReview),
          youtubeFirstLiveUrl: extractYoutubeFirstLiveUrl(effectiveReview),
          youtubeFirstLiveEpisode: extractYoutubeFirstLiveEpisode(effectiveReview),
          manualTotalPlayedMinutes: game.manual_total_played_minutes ?? null,
          achievementVersion,
          // A conta pronta (feitas, total e partes): quem lê de fora mostra o mesmo que o site.
          progressSummary: progressSummary(game.slug, achievementsList, {
            achievementVersion,
            finalBadge: game.final_badge,
            firstJourney,
          }),
          achievementsList,
        },
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30",
          // Leitura pública: o painel e a moldura da webcam no OBS rodam como arquivo local.
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  } catch (error) {
    console.error("[Public Game Data] Erro:", error);

    return NextResponse.json(
      // Rota pública: o detalhe do erro (banco, ambiente) fica só no log do servidor.
      { error: "Não foi possível carregar o jogo." },
      { status: 500 }
    );
  }
}
