import { supabase } from "@/lib/supabase";
import { progressEpisodeFields } from "@/lib/achievements/progressEpisodes";
import type {
  AchievementLoadResult,
  AchievementRank,
  AchievementStatus,
  SiteAchievement,
} from "@/lib/achievements/types";

const OWNER_KEY = "default";

type DatabaseAchievement = {
  id: string;
  legacy_id: string;
  title: string;
  description: string;
  trophy: string;
  rank: AchievementRank;
  image: string;
  source: "manual" | "playstation" | "steam" | "xbox" | null;
  external_id: string | null;
  official_image: string | null;
  sort_order: number;
  is_custom: boolean;
  is_hidden: boolean;
  is_online?: boolean;
  is_secret?: boolean;
  dlc?: string | null;
  achievement_progress?: Array<{
    status: AchievementStatus;
    earned_at: string | null;
    rank_override: AchievementRank | null;
    image_override: string | null;
    episode?: string | null;
    live_url?: string | null;
  }>;
};

function rankFrom(value?: string): AchievementRank {
  return value === "Prata" || value === "Ouro" || value === "Diamante"
    ? value
    : "Bronze";
}

function statusFrom(value?: string): AchievementStatus {
  return value === "completed" || value === "progress" ? value : "locked";
}

function normalizeTitle(value?: string) {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

function localJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;

  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function getLocalAchievementFallback(
  gameSlug: string,
  baseAchievements: SiteAchievement[]
): SiteAchievement[] {
  const states = localJson<Record<string, { rank?: string; status?: string; date?: string; image?: string }>>(
    `rumo-a-conquista-achievements-${gameSlug}`,
    {}
  );
  const custom = localJson<SiteAchievement[]>(
    `rumo-a-conquista-custom-achievements-${gameSlug}`,
    []
  );
  const hidden = localJson<string[]>(
    `rumo-a-conquista-hidden-achievements-${gameSlug}`,
    []
  );

  const seenTitles = new Set<string>();
  return [...baseAchievements, ...custom].filter((achievement) => {
    const key = normalizeTitle(achievement.title);
    if (!key || seenTitles.has(key)) return false;
    seenTitles.add(key);
    return true;
  }).map((achievement) => {
    const state = states[achievement.title];
    const rank = rankFrom(state?.rank ?? achievement.rank ?? achievement.difficulty);

    return {
      ...achievement,
      trophy: achievement.trophy || achievement.icon || "",
      icon: achievement.icon || achievement.trophy || "",
      rank,
      difficulty: rank,
      status: statusFrom(state?.status ?? achievement.status),
      earnedDate: state?.date ?? achievement.earnedDate ?? "",
      image: state?.image ?? achievement.image ?? "",
      isHidden: hidden.includes(achievement.title) || achievement.isHidden === true,
    };
  });
}

export async function loadAchievementsForGame(
  gameSlug: string,
  baseAchievements: SiteAchievement[]
): Promise<AchievementLoadResult> {
  console.group(`[Achievements] ${gameSlug}`);

  const { data, error } = await supabase
    .from("achievements")
    .select(`
      id,
      legacy_id,
      title,
      description,
      trophy,
      rank,
      image,
      source,
      external_id,
      official_image,
      sort_order,
      is_custom,
      is_hidden,
      is_online,
      is_secret,
      dlc,
      achievement_progress(
        status,
        earned_at,
        rank_override,
        image_override,
        episode,
        live_url
      )
    `)
    .eq("game_slug", gameSlug)
    .order("sort_order", { ascending: true });

  console.log("Game Slug:", gameSlug);
  console.log("Supabase Error:", error);
  console.log("Achievements encontrados:", data?.length ?? 0);

  if (error) {
    console.warn("Usando FALLBACK");
    console.groupEnd();

    const fallback = getLocalAchievementFallback(gameSlug, baseAchievements);
    return {
      achievements: fallback,
      source: fallback.length > 0 ? "localStorage" : "base",
    };
  }

  console.info("Usando SUPABASE");
  console.groupEnd();

  return {
    source: "supabase",
    achievements: mapAchievementRows(data ?? []),
  };
}

/** Converts database rows, with their progress, into the site's achievement format. */
export function mapAchievementRows(rows: unknown[]) {
  const seenTitles = new Set<string>();
  const uniqueRows = (rows as DatabaseAchievement[]).filter((achievement) => {
    const key = normalizeTitle(achievement.title);
    if (!key || seenTitles.has(key)) return false;
    seenTitles.add(key);
    return true;
  });

  return uniqueRows.map((achievement) => {
    const progress = achievement.achievement_progress?.[0];
    const rank = progress?.rank_override ?? achievement.rank;

    return {
      id: achievement.legacy_id || achievement.id,
      title: achievement.title,
      description: achievement.description,
      trophy: achievement.trophy,
      icon: achievement.trophy,
      rank,
      difficulty: rank,
      status: progress?.status ?? "locked",
      earnedDate: progress?.earned_at ?? "",
      ...progressEpisodeFields(progress),
      image: progress?.image_override || achievement.image,
      source: achievement.source ?? "manual",
      externalId: achievement.external_id ?? undefined,
      officialImage: achievement.official_image ?? undefined,
      isCustom: achievement.is_custom,
      isHidden: achievement.is_hidden,
      isOnline: achievement.is_online === true,
      isSecret: achievement.is_secret === true,
      dlc: achievement.dlc ?? "",
    };
  });
}

export async function saveAchievementsForGame(
  gameSlug: string,
  achievements: SiteAchievement[]
) {
  const response = await fetch("/admin/api/achievements", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gameSlug, achievements, ownerKey: OWNER_KEY }),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "Não foi possível salvar as conquistas.");
  }
}
