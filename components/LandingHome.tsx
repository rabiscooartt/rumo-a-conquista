"use client";

import Link from "next/link";
import BannerBackground from "@/components/BannerBackground";
import ProfileAvatar, { type InitialAvatar } from "@/components/ProfileAvatar";
import { useEffect, useMemo, useRef, useState } from "react";
import PlatformIcon from "@/components/PlatformIcon";
import StarRating from "@/components/StarRating";
import { type HomeGamesCatalog, type SiteGame, useSiteGames } from "@/lib/useSiteGames";
import { games as baseGames } from "@/data/games";
import { supabase } from "@/lib/supabase";
import { fallbackToOriginal, homeImageSrc, lightImageCandidates } from "@/lib/homeImages";

type HomeGame = SiteGame & {
  mastery?: string;
  isInBacklog?: boolean;
  backlogStatus?: "next" | "waiting" | "future";
  backlogOrder?: number | null;
};
type AchievementLike = {
  id?: string;
  title?: string;
  description?: string;
  status?: string;
  image?: string;
  officialImage?: string;
  icon?: string;
  trophy?: string;
  rank?: string;
  difficulty?: string;
  earnedDate?: string;
  [key: string]: unknown;
};
type SavedAchievementState = { status?: string; rank?: string; date?: string; image?: string };
type YoutubeItem = { id: string; title: string; description?: string; publishedAt?: string; thumbnail: string; url: string };
type YoutubePayload = { videos?: YoutubeItem[]; liveNow?: YoutubeItem | null; error?: string };
type LivePlatform = "youtube" | "twitch";
type TwitchLiveItem = { id: string; title: string; gameName?: string; thumbnail: string; url: string };
type TwitchPayload = { available?: boolean; live?: TwitchLiveItem | null; error?: string };
type LiveStream = { platform: LivePlatform; id: string; title: string; thumbnail: string; url: string };

// O servidor roda em outro fuso: um fuso fixo mantém as datas iguais às do HTML.
const HOME_TIME_ZONE = "America/Sao_Paulo";
const GAMES_UNAVAILABLE_MESSAGE = "Não foi possível carregar os jogos agora. Tente atualizar a página.";

function normalizeKey(value: unknown) {
  return String(value ?? "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}
// Só depois da hidratação: o HTML do servidor não conhece os dados guardados no navegador.
let localDataReady = false;

function readLocalJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined" || !localDataReady) return fallback;
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch { return fallback; }
}
function readText(value: unknown, fallback = "") {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return fallback;
}
function getGameStatus(game: HomeGame): "completed" | "progress" | "planned" | "other" {
  const status = normalizeKey(game.status);
  const mastery = normalizeKey(game.mastery);
  if (
    Number(game.progress) >= 100 ||
    ["completed", "finalizado", "finalizada", "concluido", "concluida"].includes(status) ||
    ["concluido", "concluida", "finalizado", "finalizada"].includes(mastery)
  ) return "completed";
  if (["planned", "planejado", "planejada", "backlog", "future", "futuro"].includes(status)) return "planned";
  if (
    ["progress", "emprogresso", "emandamento", "jogando", "playing", "inprogress"].includes(status) ||
    game.firstJourney?.status === "in_progress"
  ) return "progress";
  return "other";
}
function getGameTimestamp(game: HomeGame) {
  const updated = Date.parse(readText(game.updatedAt, ""));
  if (Number.isFinite(updated) && updated > 0) return updated;
  const created = Date.parse(readText(game.createdAt, ""));
  return Number.isFinite(created) && created > 0 ? created : 0;
}
function parseHoursToMinutes(value: unknown) {
  const text = readText(value, "").toLowerCase().replace(",", ".");
  if (!text.trim()) return 0;
  let minutes = 0;
  for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*(?:h|hora|horas)\b/g)) {
    const hours = Number(match[1]);
    if (Number.isFinite(hours)) minutes += Math.round(hours * 60);
  }
  for (const match of text.matchAll(/(\d+)\s*(?:m|min|minuto|minutos)\b/g)) {
    const part = Number(match[1]);
    if (Number.isFinite(part)) minutes += part;
  }
  return minutes;
}
function formatTotalHours(totalMinutes: number) {
  if (!totalMinutes) return "—";
  return new Intl.NumberFormat("pt-BR").format(Math.floor(totalMinutes / 60)) + " h";
}
function hasUsefulTimeValue(value: unknown) {
  const raw = readText(value, "").trim();
  if (!raw || /^[?—–-]+$/.test(raw)) return false;
  const normalized = normalizeKey(raw);
  return !["0", "0h", "0hora", "0horas", "na", "nd", "nada"].includes(normalized);
}
function getAchievementCounts(game: HomeGame) {
  if (typeof game.achievementsUnlocked === "number" && typeof game.achievementsTotal === "number") {
    return { unlocked: Math.max(0, game.achievementsUnlocked), total: Math.max(0, game.achievementsTotal) };
  }
  const achievements = Array.isArray(game.achievementsList) ? game.achievementsList as AchievementLike[] : [];
  const unlocked = achievements.filter((item) =>
    ["completed", "concluido", "concluida", "desbloqueado", "desbloqueada"].includes(normalizeKey(item.status))
  ).length;
  return { unlocked, total: achievements.length };
}
function getGameEmblemImage(game: HomeGame | null | undefined) {
  if (!game) return "";
  const configured = readText(game.emblem?.image, "") || readText(game.finalBadge?.image, "");
  if (configured) return configured;
  const fallbackBySlug: Record<string, string> = {
    "crisol-theater-of-idols": "/images/games/crisol-theater-of-idols/emblem.png",
    "hades": "/images/games/hades/emblem.png",
    "hollow-knight": "/images/games/hollow-knight/emblem.png",
    "howgarts-legacy": "/images/games/howgarts-legacy/emblem.png",
    "metro-last-light": "/images/games/metro-last-light/emblem.png",
    "monster-hunter-world-iceborne": "/images/games/monster-hunter-world-iceborne/emblem.png",
    "mouse-p-i-for-hire": "/images/games/mouse-p-i-for-hire/emblem.png",
    "song-of-nunu": "/images/games/song-of-nunu/emblem.png",
    "the-surge": "/images/games/the-surge/emblem.png",
    "tom-clancy-s-the-division": "/images/games/tom-clancy-s-the-division/emblem.png",
  };
  return fallbackBySlug[game.slug] || "";
}
function getUnlockedAchievements(game: HomeGame) {
  const list = Array.isArray(game.achievementsList) ? game.achievementsList as AchievementLike[] : [];
  return list.filter((item) =>
    ["completed", "concluido", "concluida", "desbloqueado", "desbloqueada"].includes(normalizeKey(item.status))
  );
}

type HomeTrophyTier = "bronze" | "prata" | "ouro" | "maestria";
type HomeTrophyCounter = { unlocked: number; total: number };
type HomeTrophySummary = Record<HomeTrophyTier, HomeTrophyCounter>;

const HOME_TROPHY_TIERS: Array<{
  key: HomeTrophyTier;
  label: string;
  image: string;
  border: string;
  background: string;
}> = [
  {
    key: "bronze",
    label: "Bronze",
    image: "/images/trophies/bronze.png",
    border: "border-[#8B5A35]/55",
    background: "bg-[#120D09]",
  },
  {
    key: "prata",
    label: "Prata",
    image: "/images/trophies/prata.png",
    border: "border-[#8C95A1]/55",
    background: "bg-[#0D1014]",
  },
  {
    key: "ouro",
    label: "Ouro",
    image: "/images/trophies/ouro.png",
    border: "border-[#C6A038]/55",
    background: "bg-[#151106]",
  },
  {
    key: "maestria",
    label: "Maestria",
    image: "/images/trophies/maestria.png",
    border: "border-[#FB2C36]/60",
    background: "bg-[#16080A]",
  },
];

function isMasteryAchievement(achievement: AchievementLike) {
  const title = normalizeKey(achievement.title);
  const difficulty = normalizeKey(
    readText(achievement.difficulty, "") || readText(achievement.rank, "")
  );
  const trophy = readText(achievement.trophy, "") || readText(achievement.icon, "");

  return (
    achievement.isEmblem === true ||
    title.includes("maestria") ||
    title.includes("mastery") ||
    difficulty === "diamante" ||
    difficulty === "extrema" ||
    trophy.includes("💎")
  );
}

function getNormalTrophyTier(achievement: AchievementLike): Exclude<HomeTrophyTier, "maestria"> {
  const difficulty = normalizeKey(
    readText(achievement.difficulty, "") || readText(achievement.rank, "")
  );
  const trophy = readText(achievement.trophy, "") || readText(achievement.icon, "");

  if (
    difficulty === "ouro" ||
    difficulty === "dificil" ||
    trophy.includes("🥇") ||
    trophy.includes("🏆")
  ) {
    return "ouro";
  }

  if (
    difficulty === "prata" ||
    difficulty === "media" ||
    trophy.includes("🥈")
  ) {
    return "prata";
  }

  return "bronze";
}

function isHomeAchievementUnlocked(game: HomeGame, achievement: AchievementLike) {
  const status = normalizeKey(achievement.status);
  if (["completed", "concluido", "concluida", "desbloqueado", "desbloqueada"].includes(status)) {
    return true;
  }

  // Keep completed First Journey selections in sync with the achievement panel.
  if (game.firstJourney?.status !== "completed") return false;

  const titleKey = normalizeKey(achievement.title);
  const achievementId = readText(achievement.id, "").trim();
  const journeyIds = Array.isArray(game.firstJourney.achievementIds)
    ? game.firstJourney.achievementIds
    : [];

  return journeyIds.some((journeyId) => {
    const rawJourneyId = String(journeyId ?? "").trim();
    const normalizedJourneyId = normalizeKey(rawJourneyId);
    return (
      Boolean(achievementId && rawJourneyId === achievementId) ||
      Boolean(titleKey && (
        normalizedJourneyId === titleKey ||
        normalizedJourneyId.endsWith(titleKey)
      ))
    );
  });
}

function getHomeTrophySummary(games: HomeGame[]): HomeTrophySummary {
  const summary: HomeTrophySummary = {
    bronze: { unlocked: 0, total: 0 },
    prata: { unlocked: 0, total: 0 },
    ouro: { unlocked: 0, total: 0 },
    maestria: { unlocked: 0, total: 0 },
  };

  for (const game of games) {
    const achievements = (Array.isArray(game.achievementsList) ? game.achievementsList : [])
      .filter((achievement) =>
        Boolean(readText(achievement.title, "").trim()) &&
        achievement.isHidden !== true &&
        achievement.hidden !== true
      ) as AchievementLike[];

    const normalAchievements = achievements.filter((achievement) => !isMasteryAchievement(achievement));

    for (const achievement of normalAchievements) {
      const tier = getNormalTrophyTier(achievement);
      summary[tier].total += 1;
      if (isHomeAchievementUnlocked(game, achievement)) {
        summary[tier].unlocked += 1;
      }
    }

    const masteryConfigured =
      typeof game.finalBadgeConfigured === "boolean"
        ? game.finalBadgeConfigured
        : Boolean(game.finalBadge?.title || game.finalBadge?.image || game.finalBadge?.description);
    const hasMasteryEntry = achievements.some(isMasteryAchievement);

    // A game's final mastery is represented once, even if its legacy achievement
    // list also contains a mastery record.
    if (masteryConfigured || hasMasteryEntry) {
      summary.maestria.total += 1;
      const normalCompleted = normalAchievements.filter((achievement) =>
        isHomeAchievementUnlocked(game, achievement)
      ).length;
      if (normalAchievements.length > 0 && normalCompleted === normalAchievements.length) {
        summary.maestria.unlocked += 1;
      }
    }
  }

  return summary;
}
function getAchievementTitle(achievement: AchievementLike, index: number) {
  return readText(achievement.title, "Conquista " + (index + 1)).trim();
}
function parseDateValue(value: unknown) {
  const text = readText(value, "").trim();
  if (!text) return 0;
  const brazilian = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brazilian) {
    const day = Number(brazilian[1]); const month = Number(brazilian[2]); const year = Number(brazilian[3]);
    return new Date(year, month - 1, day).getTime();
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : 0;
}
function formatPublishedDate(value: string | undefined) {
  if (!value) return "";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric" })
    .format(new Date(timestamp))
    .replace(".", "");
}
function formatShortDate(timestamp: number) {
  if (!timestamp) return "";
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: HOME_TIME_ZONE }).format(new Date(timestamp)).replace(".", "");
}
function getAchievementSymbol(achievement: AchievementLike) {
  const rank = normalizeKey(achievement.rank || achievement.difficulty || achievement.trophy);
  if (rank.includes("ouro") || readText(achievement.trophy, "").includes("🥇")) return "🥇";
  if (rank.includes("prata") || readText(achievement.trophy, "").includes("🥈")) return "🥈";
  if (rank.includes("diamante") || readText(achievement.trophy, "").includes("💎")) return "💎";
  return readText(achievement.icon, "") || readText(achievement.trophy, "") || "🏆";
}
function SectionTitle({ title, href, linkLabel = "Ver todos" }: { title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="min-w-0 text-sm font-black uppercase tracking-[0.06em] text-white sm:text-[15px]">{title}</h2>
      {href ? <Link href={href} className="shrink-0 text-[11px] font-bold text-white/55 transition hover:text-white">{linkLabel} <span className="text-[#FB2C36]">→</span></Link> : null}
    </div>
  );
}
function StatIcon({ symbol }: { symbol: string }) {
  const common = {
    viewBox: "0 0 24 24",
    className: "h-[22px] w-[22px]",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  if (symbol === "library") {
    return (
      <svg {...common} strokeWidth={2.1}>
        <rect x="4.5" y="4.5" width="6.2" height="6.2" rx="1.2" />
        <rect x="13.3" y="4.5" width="6.2" height="6.2" rx="1.2" />
        <rect x="4.5" y="13.3" width="6.2" height="6.2" rx="1.2" />
        <rect x="13.3" y="13.3" width="6.2" height="6.2" rx="1.2" />
      </svg>
    );
  }

  if (symbol === "check") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8.5" strokeWidth="1.9" />
        <path d="m8.1 12.2 2.6 2.6 5.3-5.5" strokeWidth="2" />
      </svg>
    );
  }

  if (symbol === "trophy") {
    return (
      <svg {...common}>
        <path d="M8 4.25H16V9.25C16 12.35 14.45 14.65 12 14.65C9.55 14.65 8 12.35 8 9.25V4.25Z" strokeWidth="1.9" />
        <path d="M8 6.25H5.8C4.8 6.25 4.25 6.9 4.25 7.8V8.3C4.25 10.65 5.9 12.25 8 12.45M16 6.25H18.2C19.2 6.25 19.75 6.9 19.75 7.8V8.3C19.75 10.65 18.1 12.25 16 12.45" strokeWidth="1.9" />
        <path d="M12 14.65V18.2M8.3 20H15.7" strokeWidth="1.9" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8.6" strokeWidth="1.9" />
      <path d="M12 7.5V12L15.2 14" strokeWidth="2.1" />
    </svg>
  );
}

function Stat({ symbol, value, label, divided = false }: { symbol: string; value: string | number; label: string; divided?: boolean }) {
  return (
    <div className={`flex min-w-0 items-stretch gap-2 ${divided ? "md:border-l md:border-white/10 md:pl-3" : "md:pr-4"}`}>
      <span className="flex min-h-[38px] w-7 shrink-0 self-stretch items-center justify-start text-red-500">
        <StatIcon symbol={symbol} />
      </span>
      <div className="min-w-0">
        {/* Unidade do tempo de jogo em maiúscula ("113 H"), no celular e no desktop. */}
        <p className={`rac-stat-value truncate text-[18px] font-black leading-none tracking-tight text-white ${symbol === "clock" ? "uppercase" : ""}`}>{value}</p>
        <p className={`mt-1 !text-[12px] font-medium leading-[1.25] text-white/55 ${label === "Conquistas desbloqueadas" ? "2xl:whitespace-nowrap" : ""}`}>{label}</p>
      </div>
    </div>
  );
}

function getAchievementFallbackImage(achievement: AchievementLike) {
  if (isMasteryAchievement(achievement)) return "/images/trophies/maestria.png";

  const rank = normalizeKey(
    readText(achievement.rank, "") || readText(achievement.difficulty, "")
  );
  const trophy = readText(achievement.trophy, "") || readText(achievement.icon, "");

  if (rank.includes("ouro") || trophy.includes("🥇")) return "/images/trophies/ouro.png";
  if (rank.includes("prata") || trophy.includes("🥈")) return "/images/trophies/prata.png";
  return "/images/trophies/bronze.png";
}

function AchievementArtwork({ achievement, className }: { achievement: AchievementLike; className: string }) {
  const image = readText(achievement.image, "").trim() || readText(achievement.officialImage, "").trim();
  // Cópia leve → original → troféu da categoria.
  const sources = [...lightImageCandidates([image]), getAchievementFallbackImage(achievement)];
  const [sourceIndex, setSourceIndex] = useState(0);
  const src = sources[Math.min(sourceIndex, sources.length - 1)];

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => { if (sourceIndex < sources.length - 1) setSourceIndex((current) => current + 1); }}
      className={className}
    />
  );
}

function getIndividualAchievementImages(achievement: AchievementLike) {
  const candidates = [
    readText(achievement.image, "").trim(),
    readText(achievement.officialImage, "").trim(),
  ];

  return Array.from(new Set(
    candidates.filter((src) => src && !src.toLowerCase().includes("/images/trophies/"))
  ));
}

type CurrentGameTheme = {
  accent: string;
  rgb: string;
  border: string;
  glow: string;
  soft: string;
};

function getCurrentGameTheme(game: HomeGame | null): CurrentGameTheme {
  const normalized = game ? normalizeKey(game.slug + " " + game.title) : "";
  const presets = [
    { match: ["monsterhunter", "iceborne"], accent: "#22D6F4" },
    { match: ["hogwarts", "howgarts"], accent: "#D5B36B" },
    { match: ["hades"], accent: "#F0783E" },
    { match: ["crisol"], accent: "#BD4A43" },
    { match: ["mousepiforhire", "mouse"], accent: "#C5CBD3" },
    { match: ["thesurge"], accent: "#D58A47" },
    { match: ["division"], accent: "#E9843D" },
    { match: ["childoflight"], accent: "#8CC6E8" },
  ];
  const configured = game
    ? readText((game as HomeGame & { accentColor?: unknown; themeColor?: unknown }).accentColor, "") ||
      readText((game as HomeGame & { accentColor?: unknown; themeColor?: unknown }).themeColor, "")
    : "";
  const configuredHex = /^#[0-9a-fA-F]{6}$/.test(configured) ? configured : "";
  const preset = presets.find((item) => item.match.some((part) => normalized.includes(normalizeKey(part))));
  const accent = configuredHex || preset?.accent || "#FB2C36";
  const rgb = [
    parseInt(accent.slice(1, 3), 16),
    parseInt(accent.slice(3, 5), 16),
    parseInt(accent.slice(5, 7), 16),
  ].join(", ");
  return {
    accent,
    rgb,
    border: "rgba(" + rgb + ", 0.26)",
    glow: "rgba(" + rgb + ", 0.07)",
    soft: "rgba(" + rgb + ", 0.095)",
  };
}

function AchievementPreviewLink({
  game,
  achievement,
  index,
  onUnavailable,
}: {
  game: HomeGame;
  achievement: AchievementLike;
  index: number;
  onUnavailable?: (key: string) => void;
}) {
  // Cópia WebP leve primeiro; o original só é baixado se a cópia falhar.
  const individualImages = lightImageCandidates(getIndividualAchievementImages(achievement));
  // Troféu padrão também em cópia leve (o original fica como reserva).
  const fallbackImages = lightImageCandidates([getAchievementFallbackImage(achievement)]);
  const imageSources = Array.from(new Set([...individualImages, ...fallbackImages]));
  const [sourceIndex, setSourceIndex] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);

  if (imageSources.length === 0 || imageFailed) return null;

  const title = getAchievementTitle(achievement, index);
  const unlocked = isHomeAchievementUnlocked(game, achievement);
  const theme = getCurrentGameTheme(game);
  const showingFallback = sourceIndex >= individualImages.length;

  return (
    <Link
      href={"/games/" + game.slug}
      title={title + (unlocked ? " — desbloqueada" : " — bloqueada")}
      aria-label={title + (unlocked ? " — desbloqueada" : " — bloqueada")}
      className={"group relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-[#0b0d11]/90 p-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition sm:h-11 sm:w-11 lg:h-12 lg:w-12 " + (unlocked ? "border-emerald-400/40" : "border-white/20 opacity-95 grayscale-[0.35]")}
      style={!unlocked ? { borderColor: theme.border } : undefined}
    >
      <img
        src={imageSources[sourceIndex]}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => {
          if (sourceIndex < imageSources.length - 1) {
            setSourceIndex((current) => current + 1);
          } else {
            setImageFailed(true);
            onUnavailable?.(readText(achievement.id, title || String(index)));
          }
        }}
        className={"h-full w-full object-contain " + (showingFallback ? "p-1 opacity-80" : "")}
      />
      {!unlocked ? (
        <span aria-hidden="true" className="absolute bottom-0 right-0 flex h-3.5 w-3.5 items-center justify-center rounded-tl bg-[#05070b]/95" style={{ color: theme.accent }}>
          <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2.5" y="5.2" width="7" height="5.2" rx="1" />
            <path d="M4 5.2V3.8a2 2 0 0 1 4 0v1.4" />
          </svg>
        </span>
      ) : null}
    </Link>
  );
}

function AchievementIcon({ achievement }: { achievement: AchievementLike }) {
  return (
    <span title={readText(achievement.title, "Conquista desbloqueada")} className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/[0.12] bg-black/45 text-sm">
      <AchievementArtwork achievement={achievement} className="h-full w-full object-contain p-0.5" />
    </span>
  );
}


type RecentAchievementPreviewItem = {
  key: string;
  title: string;
  image?: string;
  fallback: string;
};

function isRecentAchievementImageSource(value: string) {
  const source = value.trim().toLowerCase();
  return source.startsWith("https://") ||
    source.startsWith("http://") ||
    source.startsWith("/") ||
    source.startsWith("data:image/");
}

function getRecentAchievementPreviews(game: HomeGame): RecentAchievementPreviewItem[] {
  const achievements = Array.isArray(game.achievementsList)
    ? game.achievementsList as AchievementLike[]
    : [];
  const manualStates = readLocalJson<Record<string, SavedAchievementState>>(
    "rumo-a-conquista-achievements-" + game.slug,
    {}
  );
  const hiddenTitles = readLocalJson<string[]>(
    "rumo-a-conquista-hidden-achievements-" + game.slug,
    []
  );

  return achievements.flatMap((achievement, index) => {
    const title = getAchievementTitle(achievement, index);
    if (Boolean(achievement.isHidden) || hiddenTitles.includes(title)) return [];

    const manualState = manualStates[title];
    const manualCompleted = ["completed", "concluido", "concluida", "desbloqueado", "desbloqueada"]
      .includes(normalizeKey(manualState?.status));
    const sourceCompleted = isHomeAchievementUnlocked(game, achievement);
    if (!manualCompleted && !sourceCompleted) return [];

    const imageCandidates = [
      readText(manualState?.image, ""),
      readText(achievement.image, ""),
      readText(achievement.officialImage, ""),
      readText(achievement.icon, ""),
      readText(achievement.trophy, ""),
    ];
    const image = imageCandidates.find(isRecentAchievementImageSource) || "";
    const fallback = [
      readText(achievement.icon, ""),
      readText(achievement.trophy, ""),
    ].find((value) => value && !isRecentAchievementImageSource(value) && value.length <= 6);

    return [{
      key: readText(achievement.id, title + "-" + index),
      title,
      image: image || undefined,
      fallback: fallback || getAchievementSymbol(achievement),
    }];
  });
}

function RecentAchievementMiniatures({ items }: { items: RecentAchievementPreviewItem[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Estimativa até a medição real, para o HTML já trazer as miniaturas.
  const [availableWidth, setAvailableWidth] = useState(360);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const measure = () => setAvailableWidth(element.getBoundingClientRect().width);
    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [items.length]);

  if (items.length === 0) return null;

  const itemSize = 36;
  const gap = 4;
  const moreMinimumWidth = 34;
  const capacityWithoutMore = Math.max(0, Math.floor((availableWidth + gap) / (itemSize + gap)));
  let visibleCount = Math.min(items.length, capacityWithoutMore);

  if (items.length > capacityWithoutMore) {
    visibleCount = Math.max(0, capacityWithoutMore - 1);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const hiddenCount = items.length - visibleCount;
      const moreWidth = Math.max(moreMinimumWidth, 25 + String(hiddenCount).length * 6);
      const nextVisibleCount = Math.max(0, Math.floor((availableWidth - moreWidth + gap) / (itemSize + gap)));
      if (nextVisibleCount === visibleCount) break;
      visibleCount = nextVisibleCount;
    }
  }

  const hiddenCount = items.length - visibleCount;
  if (availableWidth <= 0) {
    return <div ref={containerRef} className="mt-2.5 h-9 w-full min-w-0" aria-hidden="true" />;
  }

  return (
    <div
      ref={containerRef}
      className="mt-2.5 flex min-w-0 w-full items-center gap-1 overflow-hidden"
      aria-label={items.length + " conquistas desbloqueadas"}
    >
      {items.slice(0, visibleCount).map((item) => (
        <span
          key={item.key}
          title={item.title}
          aria-label={item.title}
          className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-emerald-400/25 bg-[#101914] text-sm"
        >
          <span aria-hidden="true">{item.fallback}</span>
          {item.image ? (
            <img
              src={homeImageSrc(item.image)}
              alt=""
              loading="lazy"
              className="absolute inset-0 h-full w-full object-cover"
              onError={(event) => { event.currentTarget.style.display = "none"; }}
            />
          ) : null}
        </span>
      ))}
      {hiddenCount > 0 ? (
        <span
          title={hiddenCount + " conquistas adicionais"}
          className="inline-flex h-9 min-w-[34px] shrink-0 items-center justify-center rounded-[4px] border border-emerald-400/20 bg-emerald-500/[0.05] px-1.5 text-[10px] font-black text-emerald-100/80"
        >
          +{hiddenCount}
        </span>
      ) : null}
    </div>
  );
}

function getRecentGameRating(game: HomeGame) {
  const directReview = (game as HomeGame & { review?: { nota?: unknown } }).review;
  const directValue = Number(readText(directReview?.nota, "").replace(",", "."));
  if (Number.isFinite(directValue) && directValue > 0) {
    return Math.min(5, Math.max(0, directValue / 2));
  }

  const baseGame = (baseGames as unknown as Record<string, { review?: { nota?: unknown } }>)[game.slug];
  const baseValue = Number(readText(baseGame?.review?.nota, "").replace(",", "."));
  return Number.isFinite(baseValue) && baseValue > 0
    ? Math.min(5, Math.max(0, baseValue / 2))
    : 0;
}

// Reserva manual para jogos anteriores à aba Atividade (sem registros lá). O início real vem do primeiro
// registro do jogo na Atividade; o término de reserva só vale se o registro da Maestria não carregar.
const RECENT_GAME_KNOWN_DATES: Record<string, { start: string; end?: string }> = {
  crisoltheaterofidols: { start: "27/03/2026", end: "06/04/2026" },
  hogwartslegacy: { start: "25/01/2026", end: "10/02/2026" },
};

/** "AAAA-MM-DD" (ou ISO) para "DD/MM/AAAA", sem conversão de fuso. */
function formatIsoDay(value: string) {
  const isoDate = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return isoDate ? `${isoDate[3]}/${isoDate[2]}/${isoDate[1]}` : "";
}

/** Primeiro registro de cada jogo na aba Atividade (journey_entries), por slug e por título normalizado. */
function buildFirstActivityDates(rows: Array<{ gameSlug?: unknown; gameTitle?: unknown; date?: unknown }>) {
  const firstDates: Record<string, string> = {};
  for (const row of rows) {
    const day = formatIsoDay(readText(row.date, ""));
    if (!day) continue;
    const sortable = day.split("/").reverse().join("");
    for (const key of [readText(row.gameSlug, "").trim(), normalizeKey(readText(row.gameTitle, ""))]) {
      if (!key) continue;
      const current = firstDates[key];
      if (!current || sortable < current.split("/").reverse().join("")) firstDates[key] = day;
    }
  }
  return firstDates;
}

/**
 * Data de término = data em que a Maestria foi conquistada. Ela vem do registro da Maestria Final
 * (firstJourney.achievementMeta["<slug>-final-mastery"].date), gravado pelo admin junto com a conquista;
 * sem esse registro não há término.
 */
function getFinalMasteryDate(game: HomeGame) {
  const raw = readText(game.firstJourney?.achievementMeta?.[game.slug + "-final-mastery"]?.date, "").trim();
  return formatIsoDay(raw) || (/^\d{2}\/\d{2}\/\d{4}$/.test(raw) ? raw : "");
}

/**
 * Início = primeiro registro do jogo na aba Atividade; término = data da Maestria.
 * firstActivityDates vem de buildFirstActivityDates (vazio enquanto a consulta não termina).
 */
function getRecentGameDates(game: HomeGame, firstActivityDates: Record<string, string> = {}) {
  const known = RECENT_GAME_KNOWN_DATES[normalizeKey(game.title)];
  const start = firstActivityDates[game.slug] || firstActivityDates[normalizeKey(game.title)] || known?.start || "";
  const end = getFinalMasteryDate(game) || known?.end || "";
  if (end) return { start, end, other: "" };

  const raw = readText(game.updatedAt, "") || readText(game.createdAt, "");
  const date = raw ? new Date(raw) : null;
  const other = date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString("pt-BR", { timeZone: HOME_TIME_ZONE })
    : "";
  return { start, end: "", other };
}

/** Início da jornada do jogo atual: primeiro registro na Atividade; sem ele, a data antiga (atualização do jogo). */
function getCurrentGameStartTimestamp(game: HomeGame, firstActivityDates: Record<string, string>) {
  const day = firstActivityDates[game.slug] || firstActivityDates[normalizeKey(game.title)] || "";
  const match = day.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  // Meio-dia UTC cai no mesmo dia no fuso do site.
  if (match) return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]), 12);
  return getGameTimestamp(game);
}

function getRecentGameDate(game: HomeGame, firstActivityDates: Record<string, string> = {}) {
  const { start, end, other } = getRecentGameDates(game, firstActivityDates);
  if (end) return start ? `${start} → ${end}` : end;
  return other;
}

function parseRecentGameTimestamp(value: unknown) {
  const raw = readText(value, "").trim();
  if (!raw) return Number.NaN;

  const brazilianDate = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brazilianDate) {
    const [, day, month, year] = brazilianDate;
    return new Date(`${year}-${month}-${day}T23:59:59-03:00`).getTime();
  }

  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? timestamp : Number.NaN;
}

function getLatestRecentAchievementTimestamp(game: HomeGame) {
  const achievements = Array.isArray(game.achievementsList)
    ? game.achievementsList as AchievementLike[]
    : [];
  const manualStates = readLocalJson<Record<string, SavedAchievementState>>(
    `rumo-a-conquista-achievements-${game.slug}`,
    {}
  );

  let latest = Number.NaN;
  achievements.forEach((achievement, index) => {
    const title = getAchievementTitle(achievement, index);
    const directDate = parseRecentGameTimestamp(achievement.earnedDate);
    const savedDate = parseRecentGameTimestamp(manualStates[title]?.date);
    const timestamp = Number.isNaN(directDate) ? savedDate : directDate;

    if (!Number.isNaN(timestamp) && (Number.isNaN(latest) || timestamp > latest)) {
      latest = timestamp;
    }
  });

  return latest;
}

function getHomeCompletionTimestamp(game: HomeGame) {
  const explicitDates = [
    game.firstJourney?.completedAt,
    game["completionDate"],
    game["completedAt"],
    game["completedDate"],
    game["finishedAt"],
    game["concludedAt"],
  ];

  for (const value of explicitDates) {
    const timestamp = parseRecentGameTimestamp(value);
    if (!Number.isNaN(timestamp)) return timestamp;
  }

  const displayedDate = getRecentGameDate(game);
  if (displayedDate.includes("→")) {
    const completionDate = displayedDate.split("→").pop()?.trim();
    const timestamp = parseRecentGameTimestamp(completionDate);
    if (!Number.isNaN(timestamp)) return timestamp;
  }

  const latestAchievement = getLatestRecentAchievementTimestamp(game);
  if (!Number.isNaN(latestAchievement)) return latestAchievement;

  return parseRecentGameTimestamp(game.updatedAt || game.createdAt);
}

function getHomeRecentActivityTimestamp(game: HomeGame) {
  const latestAchievement = getLatestRecentAchievementTimestamp(game);
  if (!Number.isNaN(latestAchievement)) return latestAchievement;
  return parseRecentGameTimestamp(game.updatedAt || game.createdAt);
}

function compareRecentTimestampsDescending(a: number, b: number) {
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  if (Number.isNaN(a)) return 1;
  if (Number.isNaN(b)) return -1;
  return b - a;
}

function RecentMetadataIcon({ type, className }: { type: "trophy" | "clock" | "calendar"; className: string }) {
  if (type === "trophy") {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 4.25H16V9.25C16 12.35 14.45 14.65 12 14.65C9.55 14.65 8 12.35 8 9.25V4.25Z" />
        <path d="M8 6.25H5.8C4.8 6.25 4.25 6.9 4.25 7.8V8.3C4.25 10.65 5.9 12.25 8 12.45M16 6.25H18.2C19.2 6.25 19.75 6.9 19.75 7.8V8.3C19.75 10.65 18.1 12.25 16 12.45" />
        <path d="M12 14.65V18.2M8.3 20H15.7" />
      </svg>
    );
  }

  if (type === "calendar") {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.75" y="5" width="16.5" height="15" rx="2" />
        <path d="M7.5 3.5V6.5M16.5 3.5V6.5M3.75 9H20.25" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.5V12L15.2 14" />
    </svg>
  );
}

export default function LandingHome({
  initialCatalog,
  initialAvatar,
}: {
  initialCatalog: (HomeGamesCatalog & { generatedAt: number }) | null;
  initialAvatar: InitialAvatar | null;
}) {
  const { gamesList, isLoaded, loadFailed } = useSiteGames({ publicOnly: true, initialCatalog });
  // Início das jornadas: primeiro registro de cada jogo na aba Atividade (consulta única, só leitura).
  const [firstActivityDates, setFirstActivityDates] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    void supabase
      .from("journey_entries")
      .select("gameSlug,gameTitle,date")
      .then(({ data, error }) => {
        if (!active || error || !data) return;
        setFirstActivityDates(buildFirstActivityDates(data));
      });
    return () => {
      active = false;
    };
  }, []);
  const [featuredVideo, setFeaturedVideo] = useState<YoutubeItem | null>(null);
  const [recentVideos, setRecentVideos] = useState<YoutubeItem[]>([]);
  const [isLive, setIsLive] = useState(false);
  const [twitchLive, setTwitchLive] = useState<TwitchLiveItem | null>(null);
  const [expandedLivePlatform, setExpandedLivePlatform] = useState<LivePlatform | null>(null);
  const [youtubeLoaded, setYoutubeLoaded] = useState(false);
  const [youtubeFailed, setYoutubeFailed] = useState(false);
  const [liveStatusLoaded, setLiveStatusLoaded] = useState(false);

  const liveStreams = useMemo<LiveStream[]>(() => {
    const streams: LiveStream[] = [];
    if (isLive && featuredVideo?.id) {
      streams.push({
        platform: "youtube",
        id: featuredVideo.id,
        title: featuredVideo.title,
        thumbnail: featuredVideo.thumbnail,
        url: featuredVideo.url,
      });
    }
    if (twitchLive?.id) {
      streams.push({
        platform: "twitch",
        id: twitchLive.id,
        title: twitchLive.title,
        thumbnail: twitchLive.thumbnail,
        url: twitchLive.url,
      });
    }
    return streams;
  }, [isLive, featuredVideo, twitchLive]);

  const sidebarRecentVideos = useMemo(
    () => recentVideos.filter((video) => !(isLive && featuredVideo?.id === video.id)).slice(0, 4),
    [recentVideos, isLive, featuredVideo?.id]
  );

  const activeLivePlayer = liveStreams.find((stream) => stream.platform === expandedLivePlatform) ?? null;

  const allGames = useMemo(
    () => (gamesList || []).filter((game) => Boolean(game.slug && game.title)) as HomeGame[],
    [gamesList]
  );
  const gamesUnavailable = isLoaded && loadFailed && allGames.length === 0;
  const hasGameData = isLoaded && !gamesUnavailable;

  useEffect(() => {
    localDataReady = true;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

    async function loadFeaturedContent() {
      try {
        const response = await fetch(
          "/api/youtube/channel?handle=" + encodeURIComponent("@orabiisco") + "&maxResults=9",
          { signal: controller.signal, cache: "no-store" }
        );
        const payload = await response.json() as YoutubePayload;
        if (!response.ok) throw new Error(payload.error || "Não foi possível buscar o conteúdo.");
        const live = payload.liveNow ?? null;
        const videos = Array.isArray(payload.videos) ? payload.videos : [];
        const uniqueVideos = new Map<string, YoutubeItem>();
        [...(live ? [live] : []), ...videos].forEach((video) => {
          if (video?.id && !uniqueVideos.has(video.id)) uniqueVideos.set(video.id, video);
        });
        setRecentVideos(Array.from(uniqueVideos.values()).slice(0, 4));
        setFeaturedVideo(live || videos[0] || null);
        setIsLive(Boolean(live));
        setYoutubeFailed(false);
      } catch {
        if (!controller.signal.aborted) {
          setFeaturedVideo(null);
          setRecentVideos([]);
          setIsLive(false);
          setYoutubeFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) setYoutubeLoaded(true);
      }
    }

    async function loadTwitchStatus() {
      try {
        const response = await fetch("/api/twitch/live", {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Não foi possível confirmar o estado da Twitch.");
        const payload = await response.json() as TwitchPayload;
        setTwitchLive(payload.available ? payload.live ?? null : null);
      } catch {
        if (!controller.signal.aborted) setTwitchLive(null);
      }
    }

    async function refreshLiveStatus() {
      await Promise.all([loadFeaturedContent(), loadTwitchStatus()]);
      if (!controller.signal.aborted) {
        setLiveStatusLoaded(true);
        refreshTimer = setTimeout(refreshLiveStatus, 60_000);
      }
    }

    void refreshLiveStatus();
    return () => {
      controller.abort();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, []);

  useEffect(() => {
    if (expandedLivePlatform && !liveStreams.some((stream) => stream.platform === expandedLivePlatform)) {
      setExpandedLivePlatform(null);
    }
  }, [expandedLivePlatform, liveStreams]);

  const gamesByUpdated = useMemo(
    () => [...allGames].sort((a, b) => getGameTimestamp(b) - getGameTimestamp(a)),
    [allGames]
  );
  const currentGame = useMemo(
    () => gamesByUpdated.find((game) => getGameStatus(game) === "progress") ?? null,
    [gamesByUpdated]
  );
  const [unavailableCurrentAchievementKeys, setUnavailableCurrentAchievementKeys] = useState<string[]>([]);
  const currentAchievementRailRef = useRef<HTMLDivElement | null>(null);
  const [currentAchievementRailCapacity, setCurrentAchievementRailCapacity] = useState(4);
  useEffect(() => {
    setUnavailableCurrentAchievementKeys([]);
  }, [currentGame?.slug]);
  const nextMastery = useMemo(() => {
    const queue = allGames
      .filter((game) => getGameStatus(game) === "planned" && typeof game.backlogOrder === "number")
      .sort((a, b) => Number(a.backlogOrder) - Number(b.backlogOrder));

    return queue[0] ?? null;
  }, [allGames]);

  const recentGames = useMemo(() => {
    const reserved = new Set([currentGame?.slug, nextMastery?.slug].filter((slug): slug is string => Boolean(slug)));
    const eligibleGames = gamesByUpdated.filter((game) => {
      const status = getGameStatus(game);
      return !reserved.has(game.slug) && (status === "progress" || status === "completed");
    });

    // Keep the Home aligned with Biblioteca > Recentes:
    // other active journeys first, then completed games by completion date.
    const progressGames = eligibleGames
      .filter((game) => getGameStatus(game) === "progress")
      .sort((a, b) => {
        const order = compareRecentTimestampsDescending(
          getHomeRecentActivityTimestamp(a),
          getHomeRecentActivityTimestamp(b)
        );
        return order || readText(a.title, "").localeCompare(readText(b.title, ""), "pt-BR");
      });

    const completedGames = eligibleGames
      .filter((game) => getGameStatus(game) === "completed")
      .sort((a, b) => {
        const order = compareRecentTimestampsDescending(
          getHomeCompletionTimestamp(a),
          getHomeCompletionTimestamp(b)
        );
        return order || readText(a.title, "").localeCompare(readText(b.title, ""), "pt-BR");
      });

    return [...progressGames, ...completedGames].slice(0, 3);
  }, [gamesByUpdated, currentGame, nextMastery]);

  const summary = useMemo(() => {
    const completed = allGames.filter((game) => getGameStatus(game) === "completed").length;
    const unlocked = allGames.reduce((total, game) => total + getAchievementCounts(game).unlocked, 0);
    const totalMinutes = allGames.reduce((total, game) => total + parseHoursToMinutes(game.hours), 0);
    return {
      games: allGames.length,
      completed,
      unlocked,
      hours: formatTotalHours(totalMinutes),
    };
  }, [allGames]);

  const currentCounts = currentGame ? getAchievementCounts(currentGame) : null;
  const currentProgress = currentGame ? Math.min(100, Math.max(0, Number(currentGame.progress) || 0)) : 0;
  const currentGameTheme = getCurrentGameTheme(currentGame);
  const nextCounts = nextMastery ? getAchievementCounts(nextMastery) : null;
  const nextProgress = nextMastery ? Math.min(100, Math.max(0, Number(nextMastery.progress) || 0)) : 0;
  const currentHiddenAchievementTitles = currentGame
    ? readLocalJson<string[]>("rumo-a-conquista-hidden-achievements-" + currentGame.slug, [])
    : [];
  const currentManualAchievementStates = currentGame
    ? readLocalJson<Record<string, SavedAchievementState>>("rumo-a-conquista-achievements-" + currentGame.slug, {})
    : {};
  const currentAchievementList = currentGame && Array.isArray(currentGame.achievementsList)
    ? (currentGame.achievementsList as AchievementLike[]).filter((achievement) => {
        const title = readText(achievement.title, "").trim();
        return Boolean(title) &&
          achievement.isHidden !== true &&
          achievement.hidden !== true &&
          !currentHiddenAchievementTitles.includes(title);
      })
    : [];
  // Jogo atual mostra somente desafios pendentes; a Biblioteca/Recentes destaca o que já foi conquistado.
  const pendingCurrentAchievementList = currentGame
    ? currentAchievementList.filter((achievement) => {
        const title = getAchievementTitle(achievement, currentAchievementList.indexOf(achievement));
        const manualStatus = normalizeKey(currentManualAchievementStates[title]?.status);
        const manuallyUnlocked = ["completed", "concluido", "concluida", "desbloqueado", "desbloqueada"].includes(manualStatus);
        return !manuallyUnlocked && !isHomeAchievementUnlocked(currentGame, achievement);
      })
    : [];
  // Todas as conquistas pendentes entram na faixa: usa a arte individual e, quando não existe,
  // a miniatura padrão da categoria de troféu (bronze, prata, ouro ou maestria).
  const visibleCurrentAchievements = pendingCurrentAchievementList;
  const unavailableCurrentAchievementSet = new Set(unavailableCurrentAchievementKeys);
  const loadedCurrentAchievementCandidates = visibleCurrentAchievements.filter((achievement, index) => {
    const key = readText(achievement.id, getAchievementTitle(achievement, index));
    return !unavailableCurrentAchievementSet.has(key);
  });
  const visibleCurrentAchievementCount = Math.min(currentAchievementRailCapacity, loadedCurrentAchievementCandidates.length);
  const remainingCurrentAchievementCount = Math.max(0, pendingCurrentAchievementList.length - visibleCurrentAchievementCount);
  // During the active debut journey, preparation replaces progress and trophy previews.
  const showFirstJourneyPlaceholder =
    currentGame?.firstJourney?.status === "in_progress";

  useEffect(() => {
    const rail = currentAchievementRailRef.current;
    if (!rail || showFirstJourneyPlaceholder || typeof ResizeObserver === "undefined") return;

    const updateCapacity = () => {
      // Largura útil da trilha (sem o espaçamento interno) e o espaço real entre as miniaturas.
      const style = window.getComputedStyle(rail);
      const width = rail.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      if (width <= 0) return;

      const tileSize = window.innerWidth >= 1024 ? 48 : window.innerWidth >= 640 ? 44 : 40;
      const moreTileSize = window.innerWidth >= 1024 ? 54 : window.innerWidth >= 640 ? 50 : 48;
      const gap = parseFloat(style.columnGap) || 8;
      const availableSlots = Math.max(1, Math.floor((width + gap) / (tileSize + gap)));
      const total = loadedCurrentAchievementCandidates.length;
      const needsMoreTile = total > availableSlots;
      // Com o indicador "+N", reserva a largura real dele antes de contar as miniaturas.
      const visibleCount = needsMoreTile
        ? Math.max(1, Math.floor((width - moreTileSize) / (tileSize + gap)))
        : Math.min(total, availableSlots);

      setCurrentAchievementRailCapacity((current) => current === visibleCount ? current : visibleCount);
    };

    updateCapacity();
    const observer = new ResizeObserver(updateCapacity);
    observer.observe(rail);
    window.addEventListener("resize", updateCapacity);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateCapacity);
    };
  }, [loadedCurrentAchievementCandidates.length, showFirstJourneyPlaceholder, currentGame?.slug]);
  const trophySummary = useMemo(() => getHomeTrophySummary(allGames), [allGames]);

  return (
    <div className="mx-auto grid w-full max-w-[1620px] grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="hidden min-h-[calc(100vh-74px)] border-r border-white/[0.08] px-4 py-5 lg:block" aria-label="Resumo lateral da Home">
        <div className="sticky top-20 flex min-h-[calc(100vh-94px)] flex-col">
          <div className="border-b border-white/[0.08] pb-5 pt-2">
            <div className="flex flex-col items-center text-center">
              <ProfileAvatar initial={initialAvatar} />
              <h2 className="mt-3 text-lg font-black leading-tight text-white">Rabiisco</h2>
              <p className="mt-1 text-[10px] font-semibold leading-relaxed text-white/60">Criador do Rumo à Conquista</p>
              <p className="mt-2 max-w-[180px] text-[11px] italic leading-relaxed text-white/50">Jogador por paixão. Conquistas por propósito.</p>

              <div className="mt-4 flex items-center justify-center gap-4" role="group" aria-label="Redes sociais do Rabiisco">
                <a href="https://www.youtube.com/@orabiisco" target="_blank" rel="noreferrer" aria-label="YouTube do Rabiisco" title="YouTube" className="text-[#FB2C36] transition hover:scale-110 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400">
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
                    <path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8ZM9.6 15.6V8.4l6.2 3.6-6.2 3.6Z" />
                  </svg>
                </a>
                <a href="https://www.instagram.com/orabiisco/" target="_blank" rel="noreferrer" aria-label="Instagram do Rabiisco" title="Instagram" className="text-[#E879B9] transition hover:scale-110 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-400">
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="3" width="18" height="18" rx="5" />
                    <circle cx="12" cy="12" r="4" />
                    <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
                  </svg>
                </a>
                <a href="https://www.twitch.tv/orabiisco" target="_blank" rel="noreferrer" aria-label="Twitch do Rabiisco" title="Twitch" className="text-[#BF94FF] transition hover:scale-110 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400">
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
                    <path d="M4.3 2 1 5.3v14.1h5.4V22h3.3l2.6-2.6h4.1L23 12.7V2H4.3Zm16.4 9.6-3.3 3.3h-4.1l-2.6 2.6v-2.6H6.4V4.1h14.3v7.5ZM16 6.8h2.1v6.1H16V6.8Zm-5.7 0h2.1v6.1h-2.1V6.8Z" />
                  </svg>
                </a>
                <a href="https://kick.com/orabiisco" target="_blank" rel="noreferrer" aria-label="Kick do Rabiisco" title="Kick" className="text-[#53E0A0] transition hover:scale-110 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
                    <path d="M4 3h5v6l6-6h6l-7.2 8L21 21h-6l-4.5-6L9 17v4H4V3Z" />
                  </svg>
                </a>
              </div>
            </div>
          </div>
          <div className="mt-5 border-b border-white/[0.08] pb-5">
            <div className="flex items-center gap-2">
              <div className="h-[20px] w-[2px] shrink-0 bg-red-500" />
              <h2 className="text-[11px] font-black uppercase tracking-[0.12em] text-white">Ranks conquistados</h2>
            </div>

            <div className="mt-3 grid grid-cols-4 gap-1.5">
              {HOME_TROPHY_TIERS.map((tier) => {
                const count = trophySummary[tier.key];
                const countLabel = hasGameData ? String(count.unlocked) : "—";
                const countDescription = hasGameData
                  ? `${tier.label}: ${count.unlocked} desbloqueadas de ${count.total}`
                  : `${tier.label}: ${gamesUnavailable ? "contagens indisponíveis" : "carregando contagens"}`;

                return (
                  <div
                    key={tier.key}
                    title={countDescription}
                    aria-label={countDescription}
                    className={`flex min-w-0 flex-col items-center justify-center rounded-md border px-0.5 py-1.5 ${tier.border} ${tier.background}`}
                  >
                    <img
                      src={homeImageSrc(tier.image)}
                      alt={tier.label}
                      loading="eager"
                      onError={fallbackToOriginal(tier.image)}
                      className="h-8 w-8 max-w-full object-contain"
                    />
                    <p className="mt-1 whitespace-nowrap text-[13px] font-black leading-none text-white">
                      {countLabel}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-6">
            <div className="flex items-center gap-2">
              <div className="h-[20px] w-[2px] shrink-0 bg-red-500" />
              <h2 className="text-[12px] font-black uppercase tracking-[0.12em] text-white">SETUP</h2>
            </div>

            <div className="mt-3">
              {[
                { name: "RTX 3060 12GB", type: "GPU", icon: "gpu" },
                { name: "i5-12400F", type: "CPU", icon: "chip" },
                { name: "32 GB", type: "RAM", icon: "ram" },
                { name: '27" 75Hz', type: "Monitor", icon: "monitor" },
              ].map((item, index) => (
                <div
                  key={item.name}
                  className={`flex items-center gap-3 py-2.5 ${
                    index > 0 ? "border-t border-white/[0.05]" : ""
                  }`}
                >
                  <div className="flex h-5 w-5 shrink-0 items-center justify-center text-red-500">
                    {item.icon === "gpu" ? (
                      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3.5" y="5" width="17" height="14" rx="2" />
                        <path d="M7 15.5l3-3 2.2 2.2 2.3-2.3 2.5 2.6M7 8.5h.01M10 8.5h.01" />
                      </svg>
                    ) : item.icon === "chip" ? (
                      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />
                        <path d="M9 1.8v3M12 1.8v3M15 1.8v3M9 19.2v3M12 19.2v3M15 19.2v3M1.8 9h3M1.8 12h3M1.8 15h3M19.2 9h3M19.2 12h3M19.2 15h3" />
                      </svg>
                    ) : item.icon === "ram" ? (
                      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3.5" y="7" width="17" height="10" rx="1.5" />
                        <path d="M7 10v4M10 10v4M13 10v4M16 10v4M6 17v2M9 17v2M12 17v2M15 17v2M18 17v2" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3.5" y="5" width="17" height="12" rx="2" />
                        <path d="M8 20h8M12 17v3" />
                      </svg>
                    )}
                  </div>

                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-black leading-tight text-white">{item.name}</p>
                    <p className="mt-0.5 text-[10px] font-medium leading-tight text-white/50">{item.type}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </aside>

      <div className="min-w-0 px-4 pb-12 pt-4 sm:px-5 lg:px-5 lg:pt-5">
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-4">
      {/* Banner principal integrado com as estatísticas, seguindo o padrão visual de Jogos e Conteúdo */}
      <section
        aria-label="Banner principal e resumo da jornada"
        className="relative isolate overflow-hidden rounded-xl border border-white/[0.10] bg-[#050609] shadow-[0_6px_22px_rgba(0,0,0,0.16)]"
      >
        <BannerBackground
          bannerKey="home"
          imageUrl="/images/home-profile-banner-art.webp"
          className="pointer-events-none absolute inset-0 -z-20"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgba(5,6,9,0.99)_0%,rgba(5,6,9,0.97)_24%,rgba(5,6,9,0.78)_46%,rgba(5,6,9,0.22)_78%,rgba(5,6,9,0.06)_100%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-28 bg-[linear-gradient(180deg,transparent_0%,rgba(5,6,9,0.55)_48%,rgba(5,6,9,0.96)_100%)]"
        />
        {/* No celular o texto ocupa a largura toda e passa sobre a lua: véu leve para manter a leitura. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[#050609]/35 md:hidden" />

        <div className="relative min-h-[296px] px-4 pb-5 pt-6 max-sm:min-h-0 max-sm:pb-4 max-sm:pt-4 sm:px-6 sm:pb-5 sm:pt-6 md:min-h-[330px] md:px-8 md:pt-8">
          <div className="max-w-[600px]">
            <p className="flex items-center gap-2 text-[9px] font-black uppercase tracking-[0.22em] text-red-500 sm:text-[10px]">
              <span className="text-[10px] leading-none">✣</span>
              Minha jornada, minhas conquistas
            </p>
            <h1 id="home-journey-title" className="mt-2 text-[30px] font-black uppercase leading-none tracking-tight text-white max-sm:mt-1.5 max-sm:!text-[30px] sm:text-[36px] md:text-[38px]">
              Cada desafio conta.
            </h1>
            <p className="mt-3 max-w-[460px] text-[12px] font-medium leading-[1.5] text-white/72 max-sm:mt-2 max-sm:leading-[1.4] sm:text-[13px]">
              Cada jogo tem uma história. Aqui registro minhas jornadas, celebro minhas vitórias e busco a maestria, uma conquista de cada vez.
            </p>
            <Link
              href="/biblioteca"
              aria-label="Explorar os jogos do Rumo à Conquista"
              className="mt-5 inline-flex min-h-9 items-center gap-2 rounded-md border border-red-400/50 bg-[#FB2C36] px-4 py-1.5 text-[13px] font-bold max-sm:mt-3 max-sm:gap-1.5 max-sm:px-3.5 max-sm:text-[12px] tracking-[0.01em] text-white shadow-[0_5px_20px_rgba(251,44,54,0.16)] transition hover:border-red-300 hover:bg-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#06070a] sm:px-4"
            >
              Explorar jogos <span aria-hidden="true">→</span>
            </Link>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 max-sm:mt-4 max-sm:gap-y-3 md:absolute md:bottom-6 md:left-8 md:right-8 md:mt-0 md:grid-cols-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.12fr)_minmax(0,1fr)] md:gap-x-0 md:gap-y-0">
            <Stat symbol="library" value={hasGameData ? summary.games.toLocaleString("pt-BR") : "—"} label="Jogos registrados" />
            <Stat symbol="check" value={hasGameData ? summary.completed.toLocaleString("pt-BR") : "—"} label="Jogos concluídos" divided />
            <Stat symbol="trophy" value={hasGameData ? summary.unlocked.toLocaleString("pt-BR") : "—"} label="Conquistas desbloqueadas" divided />
            <Stat symbol="clock" value={hasGameData ? summary.hours : "—"} label="Tempo de jogo" divided />
          </div>
        </div>
      </section>

      {/* Jogo atual: estrutura horizontal temática inspirada na referência */}
      <section
        className="relative isolate overflow-hidden rounded-2xl border bg-[#06090e] shadow-[0_12px_34px_rgba(0,0,0,0.30)]"
        style={{ borderColor: currentGameTheme.border, boxShadow: "0 12px 34px rgba(0,0,0,0.30)" }}
        aria-labelledby="current-game-title"
      >
        {currentGame ? (
          <>
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
              <img
                key={currentGame.slug + ":ambient"}
                src={homeImageSrc(currentGame.image || currentGame.cardImage || "")}
                alt=""
                loading="eager"
                decoding="async"
                className="h-full w-full scale-[1.08] object-cover object-[72%_45%] opacity-40 blur-[3px] saturate-[1.05] contrast-110 brightness-[0.62]"
                onError={(event) => {
                  const fallback = currentGame.cardImage;
                  if (fallback && fallback !== currentGame.image && event.currentTarget.dataset.fallbackApplied !== "true") {
                    event.currentTarget.dataset.fallbackApplied = "true";
                    event.currentTarget.src = fallback;
                  } else {
                    event.currentTarget.style.display = "none";
                  }
                }}
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#05070b]/90 via-[#05070b]/64 to-[#05070b]/36" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#05070b]/80 via-[#05070b]/28 to-[#05070b]/36" />
              <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at 82% 38%, rgba(" + currentGameTheme.rgb + ", 0.12), transparent 58%)" }} />
            </div>

            <div className="relative z-10">
              <div className="flex min-h-[58px] items-center justify-between gap-3 border-b border-white/[0.10] bg-[#05070b]/45 px-4 py-2.5 sm:px-5">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-black/20"
                    style={{ color: currentGameTheme.accent, borderColor: currentGameTheme.border }}
                  >
                    <svg viewBox="0 0 32 32" className="h-7 w-7" fill="currentColor" aria-hidden="true">
                      <path d="M4 10.5 9.2 14l6.8-8 6.8 8 5.2-3.5-2.2 13H6.2L4 10.5Z" />
                      <path d="M7 26h18v2H7z" />
                      <circle cx="4.7" cy="9.5" r="2" />
                      <circle cx="27.3" cy="9.5" r="2" />
                      <circle cx="16" cy="5" r="2.2" />
                    </svg>
                  </span>
                  <span className="min-w-0">
                    <h2 id="current-game-title" className="whitespace-nowrap text-sm font-black uppercase tracking-[0.07em] text-white sm:text-base">Jogo atual</h2>
                    <p className="mt-0.5 hidden text-[11px] leading-snug text-white/70 sm:block">Sua jornada em andamento. Conquiste, explore e complete!</p>
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                  <span className="hidden items-center gap-1.5 rounded-full min-[420px]:inline-flex border bg-black/25 px-2.5 py-1.5 text-[8px] font-black uppercase tracking-[0.07em] sm:px-3 sm:text-[9px]" style={{ color: currentGameTheme.accent, borderColor: currentGameTheme.border }}>
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: currentGameTheme.accent, boxShadow: "0 0 8px " + currentGameTheme.glow }} />
                    Em andamento
                  </span>
                  <Link href={"/games/" + currentGame.slug} className="whitespace-nowrap py-2 text-[11px] font-bold text-white/55 transition hover:text-white">
                    Abrir jogo <span style={{ color: currentGameTheme.accent }}>→</span>
                  </Link>
                </div>
              </div>

              {/* Duas colunas: a capa ocupa a altura do card; a coluna de informações sempre termina no bloco de status
                  (progresso ou Jornada de Estreia), então não sobra coluna vazia em nenhum estado do jogo. */}
              <div className="grid grid-cols-1 items-stretch gap-4 px-3 py-3 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] sm:gap-5 sm:px-4 sm:py-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1fr)] lg:gap-6 lg:px-5 lg:py-5">
                <Link
                  href={"/games/" + currentGame.slug}
                  aria-label={"Abrir jogo: " + currentGame.title}
                  className="group relative block aspect-[16/9] w-full overflow-hidden rounded-xl border border-white/[0.16] bg-black/50 shadow-[0_8px_26px_rgba(0,0,0,0.38)] transition sm:aspect-auto sm:h-full sm:min-h-[210px] lg:aspect-[16/9] lg:min-h-0"
                  style={{ borderColor: "rgba(" + currentGameTheme.rgb + ", 0.35)" }}
                >
                  <img
                    src={homeImageSrc(currentGame.image || currentGame.cardImage || "")}
                    alt={currentGame.title + " — arte do jogo"}
                    loading="eager"
                    decoding="async"
                    className="h-full w-full object-cover object-center brightness-[1.08] contrast-[1.05] saturate-[1.08] transition duration-500 group-hover:scale-[1.025]"
                    onError={(event) => {
                      const fallback = currentGame.cardImage;
                      if (fallback && fallback !== currentGame.image && event.currentTarget.dataset.fallbackApplied !== "true") {
                        event.currentTarget.dataset.fallbackApplied = "true";
                        event.currentTarget.src = fallback;
                      }
                    }}
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/20 via-transparent to-white/[0.02]" />
                </Link>

                {/* Desktop (lg): título e gêneros com divisória; plataforma | data | tempo; painel de progresso até a base da capa. */}
                <div className="flex min-w-0 flex-col justify-between gap-4 sm:py-1 lg:justify-start lg:gap-3.5 lg:py-0.5">
                  <div className="min-w-0 lg:border-b lg:border-white/10 lg:pb-3.5">
                    <h3 className="font-[family-name:var(--font-display)] text-[26px] font-bold leading-[1.02] tracking-[0.005em] text-white sm:text-[28px] lg:text-[clamp(21px,1.42vw,28px)] lg:leading-[1.05]">{currentGame.title}</h3>
                    <p className="mt-1.5 text-xs leading-snug text-white/65 lg:mt-1 lg:text-white/70">{currentGame.subtitle || "Sua jornada em andamento"}</p>
                  </div>
                  <div className="flex min-w-0 flex-col gap-3 lg:flex-1 lg:gap-3.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-bold text-white/85 sm:gap-x-4 sm:text-xs lg:!text-[clamp(12px,0.78vw,15px)]">
                    {currentGame.platform ? (
                      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap lg:order-1 lg:rounded-full lg:border lg:border-white/15 lg:bg-white/[0.03] lg:py-1 lg:pl-1.5 lg:pr-3">
                        <PlatformIcon platform={currentGame.platform} className="h-[19px] w-[19px]" />
                        {currentGame.platform}
                      </span>
                    ) : null}
                    <span aria-hidden="true" className="hidden h-5 w-px bg-white/15 lg:order-2 lg:block" />
                    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-white/70 lg:order-5 lg:text-white/85">
                      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="8.5" />
                        <path d="M12 7.5v5l3 2" />
                      </svg>
                      {hasUsefulTimeValue(currentGame.hours) ? readText(currentGame.hours, "") : "-"}
                    </span>
                    {getCurrentGameStartTimestamp(currentGame, firstActivityDates) ? (
                      <>
                        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-white/55 lg:order-3 lg:text-white/85">
                          <span aria-hidden="true" className="h-3.5 w-px bg-white/25 lg:hidden" />
                          <svg aria-hidden="true" viewBox="0 0 24 24" className="hidden h-4 w-4 lg:block" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
                            <path d="M16 3v4M8 3v4M3.5 10h17M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01" />
                          </svg>
                          {formatShortDate(getCurrentGameStartTimestamp(currentGame, firstActivityDates))}
                        </span>
                        <span aria-hidden="true" className="hidden h-5 w-px bg-white/15 lg:order-4 lg:block" />
                      </>
                    ) : null}
                  </div>
                  {showFirstJourneyPlaceholder ? (
                    /* Desktop (lg): mesma presença do painel de progresso, ocupando o espaço até a base da capa. */
                    <div
                      className="hidden min-h-0 min-w-0 flex-col justify-between gap-3 rounded-2xl border bg-[#060b10]/70 px-5 py-4 backdrop-blur-[14px] lg:flex lg:flex-1"
                      style={{ borderColor: "rgba(" + currentGameTheme.rgb + ", 0.45)" }}
                    >
                      <div className="flex min-w-0 items-center gap-4">
                        <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border bg-black/30 2xl:h-12 2xl:w-12" style={{ borderColor: "rgba(" + currentGameTheme.rgb + ", 0.35)", color: currentGameTheme.accent }}>
                          {/* Conquista em andamento: anel de progresso parcial com uma estrela ao centro. */}
                          <svg viewBox="0 0 24 24" className="h-[22px] w-[22px] 2xl:h-6 2xl:w-6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 3a9 9 0 1 1-9 9" />
                            <path d="M3 12a9 9 0 0 1 9-9" opacity="0.3" />
                            <path d="M12 8.1l1.06 2.74 2.93.16-2.28 1.86.76 2.84L12 14.1l-2.47 1.6.76-2.84L8.01 11l2.93-.16Z" />
                          </svg>
                        </span>
                        <span className="flex min-w-0 items-center gap-2.5 whitespace-nowrap">
                          <span className="font-[family-name:var(--font-display)] text-[clamp(18px,1.15vw,22px)] font-bold leading-none tracking-[0.01em] text-white">Jornada de Estreia</span>
                          <span aria-hidden="true" className="text-white/30">·</span>
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/[0.07] px-2 py-0.5 text-[9px] font-black uppercase leading-none tracking-[0.08em] text-emerald-300 2xl:text-[10px]">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.6)]" />
                            Em andamento
                          </span>
                        </span>
                      </div>
                      <div aria-hidden="true" className="h-px w-full bg-white/10" />
                      <p className="flex items-start gap-2.5 text-[13px] leading-snug text-white/75 2xl:text-[14px]">
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0 text-white/55" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="5" y="10.5" width="14" height="10" rx="2" />
                          <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
                        </svg>
                        Conclua esta etapa para revelar as miniaturas das conquistas.
                      </p>
                    </div>
                  ) : null}
                  {showFirstJourneyPlaceholder ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-l-2 bg-black/25 px-3 py-2 lg:hidden" style={{ borderColor: currentGameTheme.accent }}>
                      <span className="text-xs font-bold text-white">Jornada de Estreia</span>
                      <span className="inline-flex items-center gap-1.5 text-[9px] font-black uppercase tracking-[0.06em] text-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                        Em andamento
                      </span>
                      <span className="basis-full text-[11px] leading-snug text-white/55">Conclua esta etapa para revelar as miniaturas das conquistas.</span>
                    </div>
                  ) : null}

                {!showFirstJourneyPlaceholder && currentCounts && currentCounts.total > 0 ? (
                  /* Painel de progresso do desktop, conforme a referência: ocupa o espaço até a base da capa. */
                  <div
                    className="hidden min-h-0 min-w-0 flex-col justify-between gap-3 rounded-2xl border bg-[#060b10]/70 px-4 py-3.5 lg:flex lg:flex-1 2xl:px-5 2xl:py-4"
                    style={{ borderColor: "rgba(" + currentGameTheme.rgb + ", 0.55)" }}
                    aria-label={"Progresso de " + currentGame.title + ": " + currentCounts.unlocked + " de " + currentCounts.total + " conquistas"}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-8 w-8 shrink-0 2xl:h-9 2xl:w-9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ color: currentGameTheme.accent }}>
                          <path d="M8 4.5h8v4.7a4 4 0 0 1-8 0V4.5Z" />
                          <path d="M8 6H5.5v2a3 3 0 0 0 3 3M16 6h2.5v2a3 3 0 0 1-3 3M12 13v4M8.5 20h7" />
                        </svg>
                        <span className="min-w-0">
                          <span className="rac-num block text-[clamp(16px,1vw,20px)] leading-none text-white">{currentCounts.unlocked} / {currentCounts.total}</span>
                          <span className="mt-1 block text-[11px] font-medium text-white/70">Conquistas desbloqueadas</span>
                        </span>
                      </div>
                      <span className="rac-num shrink-0 text-[clamp(20px,1.3vw,26px)] leading-none text-white">{currentProgress}%</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.12]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={currentProgress} aria-label={"Progresso de " + currentGame.title}>
                      <div className="h-full rounded-full transition-[width] duration-300" style={{ width: currentProgress + "%", backgroundColor: currentGameTheme.accent }} />
                    </div>
                    {getGameTimestamp(currentGame) ? (
                      <p className="inline-flex items-center gap-2 text-[11px] font-medium text-white/65">
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 text-white/55" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4" />
                        </svg>
                        Atualizado em {formatShortDate(getGameTimestamp(currentGame))}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {!showFirstJourneyPlaceholder && currentCounts && currentCounts.total > 0 ? (
                  <div
                    className="min-w-0 rounded-xl border bg-black/25 px-3 py-3 lg:hidden"
                    style={{ borderColor: "rgba(" + currentGameTheme.rgb + ", 0.20)", backgroundColor: "rgba(0,0,0,0.24)" }}
                    aria-label={"Progresso de " + currentGame.title + ": " + currentCounts.unlocked + " de " + currentCounts.total + " conquistas"}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-black text-white/90 sm:text-xs">
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{ color: currentGameTheme.accent }}>
                          <path d="M8 4.5h8v4.7a4 4 0 0 1-8 0V4.5Z" />
                          <path d="M8 6H5.5v2a3 3 0 0 0 3 3M16 6h2.5v2a3 3 0 0 1-3 3M12 13v4M8.5 20h7" />
                        </svg>
                        {currentCounts.unlocked} / {currentCounts.total}
                      </span>
                      <span className="shrink-0 text-xs font-black text-white sm:text-[13px]">{currentProgress}%</span>
                    </div>
                    <div className="mt-1.5 h-[7px] w-full overflow-hidden rounded-full bg-white/[0.14] sm:h-[8px]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={currentProgress} aria-label={"Progresso de " + currentGame.title}>
                      <div className="h-full rounded-full transition-[width] duration-300" style={{ width: currentProgress + "%", backgroundColor: currentGameTheme.accent, boxShadow: "0 0 12px " + currentGameTheme.glow }} />
                    </div>
                    {getGameTimestamp(currentGame) ? (
                      <p className="mt-2 text-right text-[9px] font-semibold text-white/40">Atualizado em {formatShortDate(getGameTimestamp(currentGame))}</p>
                    ) : null}
                  </div>
                ) : null}
                  </div>
                </div>
              </div>

              {!showFirstJourneyPlaceholder ? (
                <div
                  className="mx-3 mb-3 grid grid-cols-1 gap-2.5 rounded-xl border bg-black/35 px-3 py-2.5 sm:mx-4 sm:mb-4 sm:grid-cols-[190px_minmax(0,1fr)_auto] sm:items-center sm:gap-3 sm:px-4 lg:mx-5 lg:mb-5 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:gap-0 lg:rounded-2xl lg:bg-[#060b10]/70 lg:px-4 lg:py-3"
                  style={{ borderColor: "rgba(" + currentGameTheme.rgb + ", 0.38)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04), 0 0 18px " + currentGameTheme.glow }}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-black/25 lg:h-10 lg:w-10" style={{ borderColor: "rgba(" + currentGameTheme.rgb + ", 0.35)", color: currentGameTheme.accent }}>
                      <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="8.2" />
                        <circle cx="12" cy="12" r="2.7" />
                        <path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3" />
                      </svg>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[9px] font-black uppercase tracking-[0.09em] text-white sm:text-[10px] lg:font-[family-name:var(--font-display)] lg:text-[15px] lg:font-bold lg:tracking-[0.03em]">Próximas conquistas</span>
                      <span className="mt-0.5 block text-[9px] font-semibold text-white/45 lg:text-[11px] lg:font-medium lg:text-white/65">{pendingCurrentAchievementList.length} pendentes</span>
                    </span>
                  </div>
                  <div
                    ref={currentAchievementRailRef}
                    className="flex min-w-0 items-center gap-2 overflow-hidden py-0.5 lg:mx-5 lg:gap-2.5 lg:border-x lg:border-white/10 lg:px-5"
                    aria-label="Miniaturas das próximas conquistas"
                  >
                    {loadedCurrentAchievementCandidates.slice(0, visibleCurrentAchievementCount).map((achievement, index) => (
                      <AchievementPreviewLink
                        key={currentGame.slug + ":preview:" + (achievement.id || index)}
                        game={currentGame}
                        achievement={achievement}
                        index={index}
                        onUnavailable={(key) => setUnavailableCurrentAchievementKeys((current) => current.includes(key) ? current : [...current, key])}
                      />
                    ))}
                    {pendingCurrentAchievementList.length === 0 ? (
                      <p className="min-w-0 text-[10px] text-white/50">Todas as conquistas desta jornada já foram desbloqueadas.</p>
                    ) : null}
                    {remainingCurrentAchievementCount > 0 ? (
                      <Link
                        href={"/games/" + currentGame.slug}
                        aria-label={remainingCurrentAchievementCount + " conquistas restantes. Ver todas."}
                        className="flex h-10 min-w-[48px] shrink-0 items-center justify-center rounded-md border bg-black/30 px-2 text-[10px] font-black text-white/90 transition hover:bg-black/50 sm:h-11 sm:min-w-[50px] lg:h-12 lg:min-w-[54px]"
                        style={{ borderColor: currentGameTheme.border, color: currentGameTheme.accent }}
                      >
                        +{remainingCurrentAchievementCount}
                      </Link>
                    ) : null}
                  </div>
                  <Link href={"/games/" + currentGame.slug} aria-label="Ver todas as conquistas" className="shrink-0 whitespace-nowrap text-right text-[10px] font-black uppercase text-white/75 transition hover:text-white sm:text-left lg:pr-1 lg:font-[family-name:var(--font-display)] lg:text-[15px] lg:font-bold lg:tracking-[0.04em]" style={{ color: currentGameTheme.accent }}>
                    Ver todas <span aria-hidden="true">→</span>
                  </Link>
                </div>
              ) : null}
            </div>
          </>
        ) : gamesUnavailable ? (
          <div className="p-5 sm:p-7" role="alert">
            <h2 id="current-game-title" className="text-sm font-black uppercase tracking-[0.07em] text-white sm:text-base">Jogo atual</h2>
            <p className="mt-2 text-sm text-white/55">{GAMES_UNAVAILABLE_MESSAGE}</p>
          </div>
        ) : !isLoaded ? (
          <div className="p-5 sm:p-7" role="status">
            <h2 id="current-game-title" className="text-sm font-black uppercase tracking-[0.07em] text-white sm:text-base">Jogo atual</h2>
            <p className="mt-2 text-sm text-white/55">Carregando a jornada atual…</p>
          </div>
        ) : (
          <div className="p-5 sm:p-7">
            <h3 className="text-base font-black text-white">Nenhum jogo em andamento</h3>
            <p className="mt-2 text-sm text-white/55">Selecione uma jornada na Biblioteca para definir o jogo atual.</p>
            <Link href="/biblioteca" className="mt-3 inline-flex text-xs font-bold text-red-300 hover:text-white">Abrir biblioteca →</Link>
          </div>
        )}
      </section>

      {/* Jogos recentes em linhas horizontais, seguindo a lista de jornadas já existente */}
      <section className="overflow-hidden rounded-xl border border-white/[0.09] bg-[#07090d]/95" aria-labelledby="recent-games-title">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.09] px-4 py-3 sm:px-5">
          <div>
            <h2 id="recent-games-title" className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-white sm:text-base">
              <span aria-hidden="true" className="h-5 w-1 rounded-full bg-[#FB2C36]" /> Jogos recentes
            </h2>
            <p className="mt-1 text-[11px] text-white/60 sm:text-xs">Conquistas já desbloqueadas nas suas jornadas recentes.</p>
          </div>
          <Link href="/biblioteca" className="shrink-0 text-[11px] font-bold text-[#FB2C36] transition hover:text-white sm:text-xs max-lg:-my-3 max-lg:py-3">Ver todos <span aria-hidden="true">→</span></Link>
        </div>

        {recentGames.length ? (
          <div className="divide-y divide-white/[0.09]">
            {recentGames.slice(0, 3).map((game) => {
              const counts = getAchievementCounts(game);
              const completed = getGameStatus(game) === "completed";
              const progress = completed ? 100 : Math.max(0, Math.min(100, Number(game.progress) || 0));
              const emblem = homeImageSrc(getGameEmblemImage(game) || "/images/games/emblem.png");
              const date = getRecentGameDate(game, firstActivityDates);
              const rating = getRecentGameRating(game);
              const platform = readText(game.platform, "").trim() || "Steam";
              const playedTime = readText(game.hours, "0h");
              const statusLabel = completed ? "Finalizado" : "Em progresso";
              const statusClass = completed
                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
                : "border-red-500/25 bg-red-500/10 text-red-300";
              const progressClass = completed
                ? "bg-emerald-400 shadow-[0_0_14px_rgba(16,185,129,0.55)]"
                : "bg-red-500 shadow-[0_0_14px_rgba(239,68,68,0.45)]";
              const achievementPreviews = getRecentAchievementPreviews(game);
              // No celular as datas ganham faixa própria: início (quando registrado) e término (data da Maestria) rotulados.
              const { start: dateStart, end: dateEnd, other: dateOther } = getRecentGameDates(game, firstActivityDates);

              return (
                <Link
                  key={game.slug}
                  href={"/games/" + game.slug}
                  className="group/recent-row block border-b border-white/[0.07] px-3 py-[18px] transition hover:bg-white/[0.025] last:border-b-0"
                >
                  <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-3 max-sm:items-start max-sm:gap-y-0 sm:grid-cols-[103px_minmax(0,1fr)_108px] sm:gap-4 lg:grid-cols-[112px_minmax(0,1fr)_108px]">
                    <div className="h-[93px] w-[72px] shrink-0 overflow-hidden rounded-sm border border-white/15 bg-black shadow-[0_0_0_1px_rgba(255,255,255,0.02)] max-sm:row-span-2 sm:h-[132px] sm:w-[103px] lg:h-[144px] lg:w-[112px]">
                      <img
                        src={homeImageSrc(game.cardImage || game.image || "")}
                        alt={game.title + " — capa"}
                        loading="lazy"
                        className="h-full w-full object-cover object-center transition duration-700 group-hover/recent-row:scale-105"
                      />
                    </div>

                    {/* No celular este bloco se desfaz (contents): título e informações ficam ao lado da capa,
                        e datas, progresso e miniaturas ocupam a largura toda abaixo dela. */}
                    <div className="min-w-0 pt-0.5 max-sm:contents">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 overflow-hidden max-sm:col-start-2 max-sm:self-end sm:flex-nowrap sm:gap-x-2 sm:gap-y-1">
                        <h3
                          className={"min-w-0 basis-full line-clamp-2 break-words text-[16px] leading-tight sm:truncate sm:leading-normal sm:max-w-[72%] sm:shrink sm:basis-auto font-black tracking-tight text-white sm:text-[19px]" + (completed ? " max-sm:flex-1 max-sm:basis-[calc(100%-2rem)]" : "")}
                          title={game.title}
                        >
                          {game.title}
                        </h3>
                        {completed ? (
                          // Celular: jogo concluído indicado só por um check circular verde no canto do título.
                          <span role="img" aria-label="Finalizado" title="Finalizado" className="shrink-0 self-start text-emerald-400 sm:hidden">
                            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <circle cx="12" cy="12" r="9.25" />
                              <path d="m8 12.3 2.7 2.7L16 9.7" />
                            </svg>
                          </span>
                        ) : null}
                        {completed && rating > 0 ? (
                          <StarRating
                            rating={rating}
                            size="small"
                            className="h-[14px] !text-[12px] !tracking-[-0.04em]"
                          />
                        ) : null}
                        <span className={"shrink-0 rounded-full border px-2 py-0.5 max-sm:ml-auto text-[10px] font-black uppercase tracking-[0.08em] " + (completed ? "max-sm:hidden " : "") + statusClass}>
                          {statusLabel}
                        </span>
                      </div>

                      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] max-sm:col-start-2 max-sm:self-start sm:mt-2.5 sm:gap-x-2.5 sm:gap-y-1 font-medium text-white/65">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <PlatformIcon platform={platform} className="h-[18px] w-[18px] text-white/65" />
                          <span className="max-sm:sr-only">{platform}</span>
                        </span>
                        <span className="hidden h-4 w-px bg-white/15 sm:block" />
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <RecentMetadataIcon type="trophy" className="h-[18px] w-[18px] text-amber-400" />
                          {counts.unlocked}/{counts.total}
                        </span>
                        <span className="hidden h-4 w-px bg-white/15 sm:block" />
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <RecentMetadataIcon type="clock" className="h-4 w-4 text-sky-400" />
                          {playedTime}
                        </span>
                        {date ? (
                          <>
                            <span className="hidden h-4 w-px bg-white/15 sm:block" />
                            <span className="inline-flex max-w-full items-center gap-1.5 max-sm:hidden sm:whitespace-nowrap">
                              <RecentMetadataIcon type="calendar" className="h-4 w-4 shrink-0 text-violet-400" />
                              <span className="min-w-0">{date}</span>
                            </span>
                          </>
                        ) : null}
                      </div>

                      {date ? (
                        <div className="col-span-2 mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-white/[0.07] pt-2.5 text-[12px] font-medium text-white/75 sm:hidden">
                          {dateEnd ? (
                            <>
                              {dateStart ? (
                                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                                  <RecentMetadataIcon type="calendar" className="h-4 w-4 shrink-0 text-violet-400" />
                                  <span className="text-white/45">Início</span>
                                  {dateStart}
                                </span>
                              ) : null}
                              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                                <RecentMetadataIcon type="calendar" className="h-4 w-4 shrink-0 text-emerald-400" />
                                <span className="text-white/45">Término</span>
                                {dateEnd}
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                              <RecentMetadataIcon type="calendar" className="h-4 w-4 shrink-0 text-violet-400" />
                              {dateOther}
                            </span>
                          )}
                        </div>
                      ) : null}

                      <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)_40px] items-center gap-x-2.5 gap-y-0 max-sm:col-span-2">
                        <div className="h-[5px] min-w-0 overflow-hidden rounded-full bg-white/[0.07]">
                          <div className={"h-full rounded-full transition-all duration-500 " + progressClass} style={{ width: progress + "%" }} />
                        </div>
                        <span className={"w-10 shrink-0 text-right text-[12px] font-black " + (completed ? "text-emerald-300" : "text-white/60")}>
                          {progress}%
                        </span>
                        <div className="col-start-1 row-start-2 min-w-0">
                          <RecentAchievementMiniatures items={achievementPreviews} />
                        </div>
                      </div>
                    </div>

                    <div className="hidden h-[82px] w-[64px] items-center justify-end sm:flex sm:h-[115px] sm:w-[90px]">
                      <div className="relative flex h-[82px] w-[64px] shrink-0 items-center justify-center overflow-visible sm:h-[115px] sm:w-[90px]">
                        <div className={"relative h-full w-full transition duration-300 " + (
                          completed
                            ? "scale-[1.30]"
                            : "scale-[0.98] opacity-25 blur-[5px] grayscale saturate-0 brightness-[0.45]"
                        )}>
                          <img
                            src={emblem}
                            alt={game.title + " — emblema"}
                            loading="lazy"
                            className="h-full w-full object-contain"
                            onError={(event) => {
                              // Emblema padrão em cópia leve (o original tem 2,4 MB); tenta uma vez só.
                              const fallback = homeImageSrc("/images/games/emblem.png");
                              if (event.currentTarget.getAttribute("src") !== fallback) event.currentTarget.src = fallback;
                            }}
                          />
                        </div>
                        {!completed ? (
                          <div className="pointer-events-none absolute right-0 top-1/2 z-20 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/75 text-sm shadow-[0_0_18px_rgba(0,0,0,0.5)] backdrop-blur-sm">
                            🔒
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <p className="p-5 text-sm text-white/50" role={isLoaded ? undefined : "status"}>
            {gamesUnavailable ? GAMES_UNAVAILABLE_MESSAGE : isLoaded ? "Os jogos recentes aparecerão aqui conforme o progresso for registrado." : "Carregando os jogos recentes…"}
          </p>
        )}
      </section>

          </div>

          <aside className="min-w-0 space-y-3" aria-label="Painel lateral da jornada">
          {liveStreams.length > 0 ? (
            <section
              className="overflow-hidden rounded-lg border border-red-500/20 bg-[#07090d]/95 shadow-[0_0_18px_rgba(251,44,54,0.035)]"
              aria-label="Transmissão ao vivo"
              aria-live="polite"
            >
              <div className="flex min-h-[38px] items-center justify-between gap-3 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span aria-hidden="true" className="relative flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#FB2C36] opacity-55" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[#FB2C36]" />
                  </span>
                  <span className="shrink-0 text-[9px] font-black uppercase tracking-[0.10em] text-red-300">Ao vivo</span>
                  <span aria-hidden="true" className="h-3 w-px shrink-0 bg-white/15" />
                  <span className="truncate text-[9px] font-semibold text-white/55">
                    {liveStreams.length > 1 ? "YouTube + Twitch" : liveStreams[0].platform === "youtube" ? "YouTube" : "Twitch"}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  {liveStreams.map((stream) => (
                    <button
                      key={stream.platform}
                      type="button"
                      onClick={() => setExpandedLivePlatform((current) => current === stream.platform ? null : stream.platform)}
                      aria-expanded={expandedLivePlatform === stream.platform}
                      aria-controls="live-player-panel"
                      className="whitespace-nowrap text-[9px] font-bold text-white/65 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                    >
                      {expandedLivePlatform === stream.platform
                        ? "Fechar"
                        : liveStreams.length === 1
                          ? "Assistir →"
                          : (stream.platform === "youtube" ? "YouTube →" : "Twitch →")}
                    </button>
                  ))}
                </div>
              </div>

              {activeLivePlayer ? (
                <div id="live-player-panel" className="border-t border-white/[0.08] p-3">
                  <div className="overflow-hidden rounded-lg border border-white/[0.10] bg-black">
                    <div className="aspect-video w-full">
                      <iframe
                        key={activeLivePlayer.platform + "-" + activeLivePlayer.id}
                        src={activeLivePlayer.platform === "youtube"
                          ? "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(activeLivePlayer.id) + "?autoplay=1&playsinline=1&rel=0"
                          : "https://player.twitch.tv/?channel=orabiisco&parent=rumo-a-conquista.vercel.app&autoplay=true&muted=false"}
                        title={"Transmissão ao vivo no " + (activeLivePlayer.platform === "youtube" ? "YouTube" : "Twitch")}
                        className="h-full w-full"
                        allow="autoplay; fullscreen; picture-in-picture"
                        allowFullScreen
                        referrerPolicy="strict-origin-when-cross-origin"
                      />
                    </div>
                    <a href={activeLivePlayer.url} target="_blank" rel="noreferrer" className="block px-3 py-2 text-center text-[10px] font-bold text-[#FB2C36] transition hover:text-white">
                      Abrir na plataforma ↗
                    </a>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}
          <section className="overflow-hidden rounded-xl border border-white/[0.09] bg-[#07090d]/95" aria-labelledby="next-mastery-title">
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.09] px-3.5 py-3">
              <h2 id="next-mastery-title" className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-white sm:text-sm"><span aria-hidden="true" className="h-4 w-1 rounded-full bg-[#FB2C36]" /> Próxima Maestria</h2>
              <Link href="/backlog" className="shrink-0 text-[11px] font-bold text-white/55 transition hover:text-white max-lg:-my-3 max-lg:py-3">Fila →</Link>
            </div>
            {nextMastery ? (
              <>
                <div className="grid grid-cols-[86px_minmax(0,1fr)] items-center gap-3 p-3">
                  <Link href={"/games/" + nextMastery.slug} className="group relative flex h-[112px] w-full items-center justify-center overflow-hidden rounded-lg border border-white/[0.10] bg-black/45 transition hover:border-red-500/40">
                    <img src={homeImageSrc(nextMastery.cardImage || nextMastery.image || "")} onError={fallbackToOriginal(nextMastery.cardImage || nextMastery.image || "")} alt={nextMastery.title + " — capa"} loading="lazy" className="h-full w-full object-cover object-center brightness-90 contrast-110 transition duration-700 group-hover:scale-105 group-hover:brightness-105" />
                  </Link>
                  <div className="min-w-0">
                    <h3 className="text-xs font-black leading-snug text-white sm:text-sm">{nextMastery.title}</h3>
                    <p className="mt-1 text-[11px] text-white/65">{nextCounts?.unlocked ?? 0} / {nextCounts?.total ?? 0} conquistas</p>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.10]"><div className="h-full rounded-full bg-amber-400" style={{ width: nextProgress + "%" }} /></div>
                      <span className="text-[11px] font-black text-white">{nextProgress}%</span>
                    </div>
                    <Link href={"/games/" + nextMastery.slug} className="mt-3 inline-flex text-[11px] font-bold text-[#FB2C36] transition hover:text-white max-lg:-mb-3 max-lg:mt-0 max-lg:py-3">Ver detalhes <span className="ml-1">→</span></Link>
                  </div>
                </div>
              </>
            ) : gamesUnavailable ? (
              <div className="p-3.5" role="alert">
                <p className="text-[10px] text-white/50">{GAMES_UNAVAILABLE_MESSAGE}</p>
              </div>
            ) : !isLoaded ? (
              <div className="p-3.5" role="status">
                <p className="text-[10px] text-white/50">Carregando a próxima Maestria…</p>
              </div>
            ) : (
              <div className="p-3.5">
                <p className="text-xs font-bold text-white">Sua próxima Maestria ainda não foi definida.</p>
                <p className="mt-1 text-[10px] leading-relaxed text-white/50">Escolha um jogo na fila para destacá-lo aqui.</p>
                <Link href="/backlog" className="mt-3 inline-flex text-[10px] font-bold text-[#FB2C36] hover:text-white">Organizar fila →</Link>
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-xl border border-white/[0.09] bg-[#07090d]/95" aria-labelledby="recent-content-title">
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.09] px-3.5 py-3">
              <h2 id="recent-content-title" className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-white sm:text-sm"><span aria-hidden="true" className="h-4 w-1 rounded-full bg-[#FB2C36]" /> Conteúdo recente</h2>
              <Link href="/conteudo" className="shrink-0 text-[11px] font-bold text-[#FB2C36] transition hover:text-white max-lg:-my-3 max-lg:py-3">Ver todos →</Link>
            </div>
            {sidebarRecentVideos.length ? (
              <div className="p-3">
                {sidebarRecentVideos.slice(0, 1).map((video) => (
                  <a key={video.id} href={video.url} target="_blank" rel="noreferrer" className="group block min-w-0 rounded-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400">
                    <div className="relative aspect-video w-full overflow-hidden rounded-md border border-white/[0.09] bg-black/50">
                      {video.thumbnail ? (
                        <img src={video.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                      ) : null}
                      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent opacity-80" />
                      <span className="absolute right-2 top-2 rounded-sm bg-black/75 px-1.5 py-0.5 text-[7px] font-bold uppercase tracking-[0.06em] text-white/75 max-lg:text-[10px]">Vídeo</span>
                      <span className="absolute bottom-2 left-2 flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-[#FB2C36] text-xs text-white shadow-lg transition group-hover:scale-105">▶</span>
                    </div>
                    <h3 className="mt-2.5 line-clamp-2 text-[12px] font-bold leading-snug text-white/95 transition group-hover:text-white">{video.title}</h3>
                    <div className="mt-2 flex min-h-4 min-w-0 items-center gap-1.5 text-[10px] text-white/60">
                      <span className="font-semibold text-white/65">YouTube</span>
                      <span aria-hidden="true" className="text-white/25">·</span>
                      <span className="truncate">{formatPublishedDate(video.publishedAt) || "Canal Rabiisco"}</span>
                    </div>
                  </a>
                ))}
              </div>
            ) : (
              <div className="p-3.5">
                <p className="text-[10px] text-white/50">{youtubeFailed ? "Não foi possível carregar o conteúdo do canal agora." : youtubeLoaded ? "Nenhum conteúdo recente foi localizado agora." : "Buscando o conteúdo do canal…"}</p>
                <Link href="/conteudo" className="mt-2 inline-flex text-[10px] font-bold text-[#FB2C36] hover:text-white">Abrir Conteúdo →</Link>
              </div>
            )}
          </section>
          </aside>
        </div>

        <footer className="mt-8 border-t border-white/[0.08] py-4 text-center text-[9px] font-semibold tracking-[0.16em] text-white/30">
          RUMO À CONQUISTA · CADA JOGO CONTA. CADA CONQUISTA FICA.
        </footer>
      </div>
    </div>
  );
}