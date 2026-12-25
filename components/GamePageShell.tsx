"use client";

import { useEffect, useMemo, useState } from "react";
import { finalMasteryDate } from "@/lib/achievements/finalMastery";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import StarRating from "@/components/StarRating";
import { useJourneyEntries } from "@/lib/useJourneyEntries";
import { formatAchievementDescription, formatAchievementTitle } from "@/lib/useSiteGames";
import GameAchievementsPanel, {
  type AchievementInput,
  type AchievementJourneyMeta,
  type ManualAchievementState,
} from "@/components/GameAchievementsPanel";
import type { ReviewInput } from "@/components/GameReviewPanel";
import { inferPrimaryGenre } from "@/lib/gameGenres";
import { countsInVersion } from "@/lib/achievements/version";
import { homeImageSrc, largeImageSrc, lightImageCandidates } from "@/lib/homeImages";
import { getTrophyRank, TROPHY_META as SHARED_TROPHY_META } from "@/lib/trophyRanks";

export type GamePageShellInput = {
  title: string;
  subtitle: string;
  image: string;
  cardImage?: string;
  achievements?: string | number;
  progress: number;
  mastery?: string;
  hours: string;
  status: string;
  currentObjective?: string;
  objective?: string;
  /** Versão em que o jogo é jogado; na não oficial, as conquistas online não contam. */
  achievementVersion?: "official" | "unofficial";
  achievementsList: AchievementInput[];
  achievementsSource?: "supabase" | "base";
  review?: ReviewInput;
  platform?: string;
  /** Explicit Admin override; when empty the site picks one genre from metadata. */
  primaryGenre?: string;
  genres?: string[];
  developer?: string;
  releaseYear?: string;
  manualTotalPlayedMinutes?: number | null;
  finalBadge?: {
    title?: string;
    icon?: string;
    image?: string;
    description?: string;
  };
  youtubePlaylistUrl?: string;
  youtubeFirstLiveUrl?: string;
  youtubeFirstLiveEpisode?: string;
  firstJourney?: {
    status: "not_started" | "in_progress" | "completed";
    completedAt?: string;
    achievementIds?: string[];
    achievementMeta?: Record<string, AchievementJourneyMeta>;
  };
  emblem?: {
    title?: string;
    image?: string;
    description?: string;
    tags?: string[];
    unlockedAt?: string;
  };
};

type Props = {
  slug: string;
  game: GamePageShellInput;
  initialJourneyRows?: Record<string, unknown>[] | null;
};

function normalizeText(value?: string) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function normalizeStatus(value?: string) {
  const normalized = normalizeText(value);
  if (["completed", "finalizado", "concluido", "concluida"].includes(normalized)) {
    return "completed";
  }
  if (["planned", "planejado", "backlog", "futuro"].includes(normalized)) {
    return "planned";
  }
  return "progress";
}

function getStatusLabel(value?: string) {
  const status = normalizeStatus(value);
  if (status === "completed") return "Finalizado";
  if (status === "planned") return "Na fila";
  return "Em progresso";
}

function clamp(value: number) {
  return Math.min(100, Math.max(0, Number(value) || 0));
}

function normalizeGameKey(value?: string) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function formatPlayedTime(minutes: number) {
  const safe = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;

  if (hours <= 0 && mins <= 0) return "0h";
  if (mins <= 0) return `${hours}h`;
  if (hours <= 0) return `${mins}min`;
  return `${hours}h ${mins}min`;
}

function achievementImagePath(gameSlug: string, achievement?: AchievementInput) {
  if (!achievement) return "";
  if (achievement.image?.trim()) return achievement.image.trim();

  const title = String(achievement.title || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return title
    ? "/images/games/" + gameSlug + "/achievements/" + title + ".png"
    : "";
}

const TROPHY_META = SHARED_TROPHY_META.map(({ rank, label }) => ({ rank, label }));

// Miniatura da próxima conquista: se o arquivo não existir, mostra o troféu em vez de uma imagem quebrada.
// O ref também detecta a falha que acontece antes da hidratação, quando onError já passou.
function NextAchievementThumb({ src: requestedSrc, alt }: { src: string; alt: string }) {
  // Cópia leve primeiro; se ela falhar, o original; se ambos falharem, o troféu.
  const sources = lightImageCandidates([requestedSrc]);
  const [failed, setFailed] = useState<string[]>([]);
  const src = sources.find((candidate) => !failed.includes(candidate)) ?? "";
  const setFailedSrc = (value: string) =>
    setFailed((current) => (current.includes(value) ? current : [...current, value]));
  if (!src) {
    return <div className="flex h-full w-full items-center justify-center text-2xl opacity-35">🏆</div>;
  }
  return (
    <img
      ref={(node) => {
        if (node && node.complete && node.naturalWidth === 0) setFailedSrc(src);
      }}
      src={src}
      alt={alt}
      onError={() => setFailedSrc(src)}
      className="h-full w-full object-contain"
    />
  );
}

function IconGamepad({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M7.2 8.5H16.8C19.2 8.5 20.5 10.7 20.8 13.4L21.3 17.2C21.6 19.5 18.8 20.2 17.4 18.5L15.4 16H8.6L6.6 18.5C5.2 20.2 2.4 19.5 2.7 17.2L3.2 13.4C3.5 10.7 4.8 8.5 7.2 8.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M7 11V15M5 13H9M15.5 12.5H15.51M18 15H18.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function IconTrophy({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M8 4.5H16V9.3C16 12.3 14.5 14.6 12 14.6C9.5 14.6 8 12.3 8 9.3V4.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M8 6H5.8C4.6 6 4.2 7 4.5 8.2C4.9 10.1 6.1 11.3 8.1 11.5M16 6H18.2C19.4 6 19.8 7 19.5 8.2C19.1 10.1 17.9 11.3 15.9 11.5M12 14.6V18M8.5 19.5H15.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconClock({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 7.4V12L15.2 14" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconCalendar({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="4" y="5.5" width="16" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M7.5 3.8V7.2M16.5 3.8V7.2M4.5 9.5H19.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-[20px] w-[2px] shrink-0 bg-red-500" />
      <h2 className="text-[12px] font-black uppercase tracking-[0.12em] text-white">
        {children}
      </h2>
    </div>
  );
}

export default function GamePageShell({ slug, game, initialJourneyRows }: Props) {
  const { entries: activityEntries } = useJourneyEntries(initialJourneyRows);
  const [manualStates, setManualStates] = useState<Record<string, ManualAchievementState>>({});
  const [automaticMetadata, setAutomaticMetadata] = useState<{
    genres: string[];
    primaryGenre: string;
    platforms: string[];
    developer: string;
    releaseYear: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadAutomaticMetadata() {
      try {
        const query = new URLSearchParams({
          title: game.title,
          platform: game.platform || "",
        });

        const response = await fetch(`/api/games/metadata?${query.toString()}`, {
          cache: "no-store",
        });

        if (!response.ok) return;

        const payload = (await response.json()) as {
          metadata?: {
            genres?: string[];
            primaryGenre?: string;
            platforms?: string[];
            developer?: string;
            releaseYear?: string;
          };
        };

        if (!cancelled && payload.metadata) {
          setAutomaticMetadata({
            genres: Array.isArray(payload.metadata.genres) ? payload.metadata.genres : [],
            primaryGenre: String(payload.metadata.primaryGenre || "").trim(),
            platforms: Array.isArray(payload.metadata.platforms) ? payload.metadata.platforms : [],
            developer: String(payload.metadata.developer || "").trim(),
            releaseYear: String(payload.metadata.releaseYear || "").trim(),
          });
        }
      } catch {
        // Mantém os dados cadastrados caso a fonte externa esteja indisponível.
      }
    }

    loadAutomaticMetadata();

    return () => {
      cancelled = true;
    };
  }, [game.title, game.platform]);

  const achievements = Array.isArray(game.achievementsList) ? game.achievementsList : [];
  const countedAchievements = achievements.filter((achievement) =>
    countsInVersion(achievement, game.achievementVersion)
  );
  const resolvedFirstJourney = game.firstJourney
  const journeyIdList = Array.isArray(resolvedFirstJourney?.achievementIds)
    ? resolvedFirstJourney.achievementIds.map((id) => String(id).trim()).filter(Boolean)
    : [];
  const journeyIdSet = new Set(journeyIdList);
  // Conquistas da Jornada de Estreia só contam quando ela foi concluída — a mesma regra do
  // progresso da biblioteca (useSiteGames) e da Maestria no agente. Em andamento, não contam.
  const journeyCountsAsCompleted = resolvedFirstJourney?.status === "completed";
  const isJourneySelected = (achievement: AchievementInput) => {
    if (!journeyCountsAsCompleted) return false;
    const id = String(achievement.id || "").trim();
    if (id && journeyIdSet.has(id)) return true;

    const titleKey = normalizeGameKey(achievement.title);
    if (!titleKey) return false;

    return journeyIdList.some((journeyId) => normalizeGameKey(journeyId) === titleKey);
  };
  const completedCount = useMemo(
    () =>
      countedAchievements.filter(
        (achievement) =>
          ["completed", "concluido", "concluida"].includes(normalizeText(achievement.status)) ||
          isJourneySelected(achievement)
      ).length,
    [countedAchievements, journeyIdList, journeyCountsAsCompleted]
  );
  const totalCount = countedAchievements.length;
  const progress = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  const review = game.review;
  const reviewScoreText = String(review?.nota ?? "").trim();
  const reviewScore = Number(reviewScoreText.replace(",", "."));
  const reviewText = String(review?.texto ?? "").trim();
  const reviewSummarySource = String(review?.resumo || reviewText).trim();
  const reviewSummarySentence = (
    reviewSummarySource.match(/^.*?[.!?](?=\s|$)/)?.[0] || reviewSummarySource
  ).trim();
  const reviewSummary =
    reviewSummarySentence.length > 110
      ? reviewSummarySentence.slice(0, 107).trimEnd() + "…"
      : reviewSummarySentence;
  const reviewStatus = normalizeText(review?.status);
  const reviewStatusUnlocked = [
    "liberada",
    "reviewliberada",
    "liberadapublicada",
    "publicada",
    "publicado",
    "reviewpublicada",
    "reviewpublicado",
    "released",
    "published",
    "completed",
    "concluido",
    "concluida",
  ].includes(reviewStatus);
  const reviewUnlocked =
    reviewStatusUnlocked ||
    (totalCount > 0 && completedCount >= totalCount);
  const reviewScoreValid =
    reviewScoreText.length > 0 &&
    Number.isFinite(reviewScore) &&
    reviewScore >= 0 &&
    reviewScore <= 10;
  // A página pública mostra o cartão quando a review foi liberada,
  // mesmo que a nota ou a frase ainda não tenham sido preenchidas.
  const reviewSidebarIsReady = reviewUnlocked;
  // A nota administrativa vai de 0 a 10; a apresentação usa a escala
  // de 0 a 5 com uma casa decimal e estrelas parcialmente preenchidas.
  const reviewRatingValue = reviewScoreValid
    ? Math.min(5, Math.max(0, reviewScore / 2))
    : 0;
  const reviewScoreDisplay = reviewScoreValid
    ? String(Math.round(reviewScore))
    : "—";
  // Mesma casa decimal das estrelas: 7/10 é 3,5 estrelas, não 4.
  const reviewRatingText = reviewScoreValid
    ? reviewRatingValue.toLocaleString("pt-BR", { maximumFractionDigits: 1 })
    : "—";
  const status =
    resolvedFirstJourney?.status === "in_progress"
      ? "progress"
      : normalizeStatus(game.status);
  const statusLabel =
    status === "completed"
      ? "Finalizado"
      : status === "planned"
        ? "Na fila"
        : "Em progresso";
  // Jogo finalizado: a conclusão é o último dia em que ele foi registrado na Atividade.
  const lastActivityDay = useMemo(() => {
    const targetSlug = normalizeGameKey(slug);
    let last = "";
    for (const entry of activityEntries) {
      if (normalizeGameKey(entry.gameSlug) !== targetSlug) continue;
      const day = String(entry.date ?? "").trim().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day > last) last = day;
    }
    return last;
  }, [activityEntries, slug]);
  const journeyCompletionDay = status === "completed" ? lastActivityDay : "";
  const objective = game.currentObjective || game.objective || "Definir próximo objetivo";
  const cover = game.cardImage || game.image || `/images/games/${slug}/cover.jpg`;

  const objectiveKey = normalizeGameKey(objective);
  const nextAchievement =
    countedAchievements.find(
      (achievement) =>
        objectiveKey &&
        normalizeGameKey(achievement.title) === objectiveKey
    ) ??
    countedAchievements.find(
      (achievement) =>
        !["completed", "concluido", "concluida"].includes(
          normalizeText(achievement.status)
        )
    );
  const nextAchievementImage = achievementImagePath(slug, nextAchievement);
  const genres = automaticMetadata?.genres.length
    ? automaticMetadata.genres
    : Array.isArray(game.genres)
      ? game.genres.filter(Boolean)
      : [];
  const primaryGenre =
    game.primaryGenre?.trim() ||
    automaticMetadata?.primaryGenre ||
    inferPrimaryGenre(genres) ||
    "—";
  const automaticPlatform = automaticMetadata?.platforms?.[0] || "";
  const platform = automaticPlatform || game.platform || "—";
  const releaseYear = automaticMetadata?.releaseYear || game.releaseYear || "—";
  const emblem = game.emblem;
  const emblemUnlocked = status === "completed" || progress >= 100;
  const emblemDate = emblem?.unlockedAt
    ? (() => {
        const value = emblem.unlockedAt!.trim();
        const dateOnly = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);

        // YYYY-MM-DD is a calendar date, not a UTC timestamp. Formatting it
        // through new Date() can move it to the previous day in Brazil.
        if (dateOnly) {
          return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
        }

        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime())
          ? value
          : parsed.toLocaleDateString("pt-BR", {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
            });
      })()
    : "";

  const activityPlayedMinutes = useMemo(() => {
    const targetSlug = normalizeGameKey(slug);
    const targetTitle = normalizeGameKey(game.title);

    return activityEntries.reduce((total, entry) => {
      const entrySlug = normalizeGameKey(entry.gameSlug);
      const entryTitle = normalizeGameKey(entry.gameTitle);

      const titleMatches =
        entryTitle === targetTitle ||
        (entryTitle.length > 0 &&
          targetTitle.length > 0 &&
          (entryTitle.includes(targetTitle) || targetTitle.includes(entryTitle)));

      const slugMatches =
        entrySlug === targetSlug && targetSlug.length > 0;

      const matches = slugMatches || titleMatches;

      return matches
        ? total + Math.max(0, Number(entry.playedMinutes) || 0)
        : total;
    }, 0);
  }, [activityEntries, game.title, slug]);

  const storedPlayedMinutes = Math.max(
    0,
    Number(game.manualTotalPlayedMinutes) || 0
  );

  const hoursText = String(game.hours ?? "").trim();
  const hoursMatch = hoursText.match(/(\d+(?:[.,]\d+)?)\s*h/i);
  const minutesMatch = hoursText.match(/(\d+(?:[.,]\d+)?)\s*(?:min|m)\b/i);

  const hoursFallbackMinutes =
    hoursMatch || minutesMatch
      ? Math.max(
          0,
          Math.round(
            (hoursMatch
              ? Number(String(hoursMatch[1]).replace(",", "."))
              : 0) *
              60 +
              (minutesMatch
                ? Number(String(minutesMatch[1]).replace(",", "."))
                : 0)
          )
        )
      : 0;

  const playedTimeMinutes =
    activityPlayedMinutes > 0
      ? activityPlayedMinutes
      : storedPlayedMinutes > 0
        ? storedPlayedMinutes
        : hoursFallbackMinutes;

  const playedTime = formatPlayedTime(playedTimeMinutes);
  const showFirstJourneyPreview =
    resolvedFirstJourney?.status === "in_progress";
  const journeyLockActive =
    resolvedFirstJourney?.status === "completed" &&
    Array.isArray(resolvedFirstJourney.achievementIds) &&
    resolvedFirstJourney.achievementIds.length > 0;
  const journeyIds = journeyLockActive
    ? resolvedFirstJourney?.achievementIds ?? []
    : [];
  const showQueuePreview =
    normalizeStatus(game.status) === "planned" && !showFirstJourneyPreview;
  const masteryConfigured = Boolean(
    game.finalBadge?.title ||
    game.finalBadge?.image ||
    game.finalBadge?.description
  );
  // Maestria: jogo finalizado E a data do "Zerei o jogo" já gravada.
  const masteryUnlocked =
    masteryConfigured &&
    (
      normalizeStatus(game.status) === "completed" ||
      clamp(game.progress) >= 100
    ) &&
    Boolean(finalMasteryDate(slug, resolvedFirstJourney?.achievementMeta));

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <Navbar />

      <div className="mx-auto w-full max-w-[1500px] px-5 py-6 lg:px-8 lg:py-8">
        {showQueuePreview && (
          <div className="fixed inset-0 z-[80] overflow-auto bg-black/52 px-5 py-8 backdrop-blur-[8px]">
            <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[980px] items-center">
              <section
                aria-labelledby="queue-title"
                className="relative grid w-full items-center gap-10 overflow-hidden px-2 py-6 sm:grid-cols-[minmax(0,1fr)_360px] sm:px-6 lg:grid-cols-[minmax(0,1fr)_430px] lg:px-8"
              >
                <div className="relative z-10 max-w-[560px]">
                  <div className="flex items-center gap-2">
                    <span className="h-[20px] w-[2px] bg-red-500" />
                    <p className="text-[11px] font-black uppercase tracking-[0.16em] text-white">
                      Próxima Maestria
                    </p>
                  </div>

                  <div className="mt-7 inline-flex items-center rounded-full border border-red-500/20 bg-red-500/[0.08] px-2.5 py-1 text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.14em] text-red-400">
                    Na fila
                  </div>

                  <h1
                    id="queue-title"
                    className="mt-4 text-[34px] font-black leading-none tracking-[-0.04em] text-white sm:text-[42px]"
                  >
                    Aguardando sua vez.
                  </h1>

                  <p className="mt-5 max-w-[520px] text-[13px] leading-relaxed text-white/60">
                    Este jogo está na fila. Quando chegar a vez dele, começa a
                    Jornada de Estreia.
                  </p>

                  <div className="mt-8 flex items-center gap-4 border-t border-white/[0.08] pt-5">
                    <div>
                      <p className="text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.16em] text-white/25">
                        Próximo passo
                      </p>
                      <p className="mt-1 text-[11px] font-black uppercase tracking-[0.10em] text-white/65">
                        Começar a jogar
                      </p>
                    </div>

                    <div className="h-8 w-px bg-white/[0.08]" />

                    <div className="min-w-0">
                      <p className="text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.16em] text-white/25">
                        Jogo
                      </p>
                      <p className="mt-1 truncate text-[12px] font-black text-white/75">
                        {game.title}
                      </p>
                    </div>
                  </div>

                  <p className="mt-10 text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.14em] text-white/20">
                    Rumo à Conquista
                  </p>
                </div>

                <div className="relative mx-auto flex h-[360px] w-full max-w-[430px] items-center justify-center sm:h-[430px]">
                  <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(239,68,68,0.12),transparent_62%)]" />
                  <div className="absolute inset-x-6 bottom-8 h-24 rounded-full bg-black/60 blur-2xl" />
                  <div className="relative h-[330px] w-[245px] rotate-[3deg] overflow-hidden rounded-[16px] border border-white/[0.10] bg-[#090909] shadow-[0_30px_90px_rgba(0,0,0,0.65)] sm:h-[400px] sm:w-[295px]">
                    <img
                      src={largeImageSrc(cover)}
                      alt={game.title}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
                    <div className="absolute bottom-5 left-5 right-5">
                      <p className="text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.18em] text-white/45">
                        Jogo
                      </p>
                      <p className="mt-1 text-[15px] font-black leading-tight text-white">
                        {game.title}
                      </p>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </div>
        )}
        {showFirstJourneyPreview && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 px-5 py-6 backdrop-blur-[9px]">

            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="first-journey-title"
              className="w-full max-w-[650px] overflow-hidden rounded-[20px] border border-white/[0.10] bg-[#090909] shadow-[0_30px_100px_rgba(0,0,0,0.75)]"
            >
              <div className="h-1 w-full bg-red-500" />

              <div className="grid gap-0 sm:grid-cols-[150px_minmax(0,1fr)]">
                <div className="relative hidden min-h-[260px] overflow-hidden bg-black sm:block">
                  <img
                    src={largeImageSrc(cover)}
                    alt=""
                    aria-hidden="true"
                    className="absolute inset-0 h-full w-full object-cover opacity-55"
                  />
                  <div className="absolute inset-0 bg-gradient-to-r from-black/25 via-black/30 to-[#090909]" />
                  <div className="absolute bottom-4 left-4 right-4">
                    <p className="text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.18em] text-white/45">
                      Jogo
                    </p>
                    <p className="mt-1 text-[13px] font-black leading-tight text-white">
                      {game.title}
                    </p>
                  </div>
                </div>

                <div className="flex min-h-[300px] flex-col justify-center p-6 sm:p-7">
                  <div className="flex items-center gap-2">
                    <span className="h-[20px] w-[2px] bg-red-500" />
                    <p className="text-[11px] font-black uppercase tracking-[0.16em] text-white">
                      Estreia no canal
                    </p>
                  </div>

                  <div className="mt-7">
                    <div className="inline-flex items-center rounded-full border border-red-500/20 bg-red-500/[0.08] px-2.5 py-1 text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.14em] text-red-400">
                      Em andamento
                    </div>

                    <h1
                      id="first-journey-title"
                      className="mt-3 text-[26px] font-black leading-none tracking-[-0.03em] text-white"
                    >
                      Estamos jogando.
                    </h1>

                    <p className="mt-4 text-[12px] leading-relaxed text-white/55">
                      Toda história começa com uma primeira vez. Esta é a primeira
                      passagem deste jogo pelo Rumo à Conquista.
                    </p>

                    <p className="mt-3 text-[11px] leading-relaxed text-white/30">
                      As conquistas ainda estão sendo definidas. Quando a Jornada de
                      Estreia terminar, a progressão será liberada.
                    </p>
                  </div>

                  <div className="mt-7 border-t border-white/[0.07] pt-4">
                    <p className="text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.14em] text-white/25">
                      Rumo à Conquista
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[205px_minmax(0,1fr)_260px] xl:grid-cols-[220px_minmax(0,1fr)_275px]">
                  <aside className="game-sidebar-text-contrast lg:sticky lg:top-24 lg:block lg:self-start">
                    <div className="space-y-5">
                      <Link href="/biblioteca" className="inline-flex min-h-10 items-center text-[11px] font-black uppercase tracking-[0.12em] text-red-500 transition hover:text-red-400 lg:hidden">
                        ← Biblioteca
                      </Link>
                      <div className="border-b border-white/[0.08] pb-5">
                        <SectionTitle>Jogo</SectionTitle>
                      </div>
        
                      <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-4 border-b border-white/[0.08] pb-6 lg:block">
                        <div className="row-span-2 overflow-hidden rounded-[12px] border border-white/[0.10] bg-[#090909] shadow-[0_12px_40px_rgba(0,0,0,0.35)]">
                          {cover ? (
                            <img src={largeImageSrc(cover)} alt={game.title} className="aspect-[3/4] w-full object-cover" />
                          ) : (
                            <div className="flex aspect-[3/4] items-center justify-center text-[10px] font-black uppercase text-white/25">Sem capa</div>
                          )}
                        </div>
        
                        <p className="col-start-2 self-end line-clamp-3 text-[17px] font-black leading-tight text-white lg:mt-3 lg:text-[12px]" title={game.title}>
                          {game.title}
                        </p>
        
                        <div className="col-start-2 mt-2 flex flex-wrap items-center gap-1.5 self-start">
                          <span className={`rounded-full border px-1.5 py-0.5 text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.08em] ${status === "completed" ? "border-emerald-400/25 bg-emerald-500/[0.08] text-emerald-300" : status === "planned" ? "border-cyan-400/25 bg-cyan-500/[0.08] text-cyan-300" : "border-red-500/25 bg-red-500/[0.08] text-red-500"}`}>
                            {statusLabel}
                          </span>
                          {game.platform && (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.02] px-1.5 py-0.5 text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.08em] text-white/40">
                              {normalizeText(game.platform) === "steam" ? (
                                <img
                                  src="/images/platforms/steam.png"
                                  alt=""
                                  aria-hidden="true"
                                  className="h-3 w-3 shrink-0 object-contain"
                                />
                              ) : null}
                              {game.platform}
                            </span>
                          )}
                        </div>
                      </div>
        
                      <div className="border-b border-white/[0.08] pb-5">
                        <div className="mb-3">
                          <SectionTitle>Troféus / Conquistas</SectionTitle>
                        </div>
        
                        <div className="grid grid-cols-4 gap-1.5">
                          {TROPHY_META.map(({ rank, label }) => {
                            const isMastery = rank === "Maestria";
                            const total = isMastery
                              ? masteryConfigured
                                ? 1
                                : 0
                              : countedAchievements.filter(
                                  (achievement) => getTrophyRank(achievement) === rank
                                ).length;
                            const completed = isMastery
                              ? masteryUnlocked
                                ? 1
                                : 0
                              : countedAchievements.filter(
                                  (achievement) =>
                                    getTrophyRank(achievement) === rank &&
                                    (
                                      ["completed", "concluido", "concluida"].includes(
                                        normalizeText(achievement.status)
                                      ) ||
                                      isJourneySelected(achievement)
                                    )
                                ).length;
        
                            return (
                              <div
                                key={rank}
                                title={label}
                                className="flex min-w-0 flex-col items-center justify-center rounded-[10px] border border-white/[0.08] bg-[#090909] px-1 py-3"
                              >
                                <div className="flex h-10 w-full items-center justify-center">
                                  <img
                                    src={homeImageSrc(
                                      rank === "Bronze"
                                        ? "/images/trophies/bronze.png"
                                        : rank === "Prata"
                                          ? "/images/trophies/prata.png"
                                          : rank === "Ouro"
                                            ? "/images/trophies/ouro.png"
                                            : "/images/trophies/maestria.png"
                                    )}
                                    alt=""
                                    aria-hidden="true"
                                    className="h-11 w-11 object-contain"
                                  />
                                </div>
                                <span className="mt-2 text-[14px] font-black tabular-nums leading-none text-white/95">
                                  {completed}/{total}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
        
                      <Link href="/biblioteca" className="hidden text-[9px] lg:inline-flex font-black uppercase tracking-[0.12em] text-red-500 transition hover:text-red-500">
                        ← Voltar para Biblioteca
                      </Link>
                    </div>
                  </aside>
        
                  <section id="conquistas" className="min-w-0 scroll-mt-24">
                    <GameAchievementsPanel
                      slug={slug}
                      achievements={achievements}
                      achievementsSource={game.achievementsSource}
                      journeyPreview={showFirstJourneyPreview}
                      journeyLockActive={journeyLockActive}
                      journeyIds={journeyIds}
                      youtubePlaylistUrl={game.youtubePlaylistUrl}
                      achievementMeta={resolvedFirstJourney?.achievementMeta}
                      journeyCompletionDate={journeyCompletionDay || undefined}
                      finalBadge={game.finalBadge}
                      achievementVersion={game.achievementVersion}
                      onStatesChange={setManualStates}
                    />
                  </section>
        
                  <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start">
                    <div className="space-y-5">


                      {reviewSidebarIsReady && (
                        <section className="relative overflow-hidden rounded-[14px] border border-red-500/25 bg-gradient-to-br from-[#140809] via-[#0b0808] to-[#080808] p-4 shadow-[0_0_26px_rgba(239,68,68,0.06)]">
                          <div className="pointer-events-none absolute right-0 top-0 h-24 w-24 rounded-full bg-red-500/[0.07] blur-2xl" />
                          <div className="relative flex items-center justify-start gap-2">
                            <div className="flex items-center gap-2">
                              <div className="h-[20px] w-[2px] shrink-0 bg-red-500" />
                              <h2 className="text-[11px] font-black uppercase tracking-[0.14em] text-white">
                                Nota final
                              </h2>
                            </div>
                          </div>

                          <div className="relative mt-4 flex flex-col items-center text-center">
                            <div className="flex items-baseline justify-center gap-1.5">
                              <span className="text-[36px] font-black leading-none tracking-[-0.04em] text-white tabular-nums">
                                {reviewScoreDisplay}
                              </span>
                              <span className="text-[11px] font-bold text-white/40">/10</span>
                            </div>
                            <StarRating
                              rating={reviewScoreValid ? reviewRatingValue : 0}
                              size="medium"
                              tone="vivid"
                              className="mt-2"
                              ariaLabel={reviewScoreValid ? `Nota ${reviewScoreDisplay} de 10, equivalente a ${reviewRatingText} estrelas de 5` : "Nota ainda não cadastrada"}
                              title={reviewScoreValid ? `${reviewScoreDisplay}/10 · ${reviewRatingText}/5 estrelas` : "Nota pendente"}
                            />
                            {!reviewScoreValid && (
                              <p className="mt-1 text-[8px] max-lg:text-[10px] font-bold uppercase tracking-[0.1em] text-white/40">
                                Nota pendente
                              </p>
                            )}
                          </div>

                          <Link
                            href={"/games/" + slug + "/review"}
                            aria-label={"Ler a review completa de " + game.title}
                            className="relative mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-red-400/35 bg-red-500/[0.10] px-3 py-3 text-[9px] font-black uppercase tracking-[0.1em] text-red-100 transition hover:border-red-400/60 hover:bg-red-500/[0.18] focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-400"
                          >
                            Ver review completa
                            <span aria-hidden="true">→</span>
                          </Link>
                        </section>
                      )}

                      <section className="relative overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#090909] p-5">
                        <img
                          src={largeImageSrc(cover)}
                          alt=""
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-[0.24]"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#090909]/82 via-[#090909]/62 to-[#090909]/28" />
                        <div className="relative">
                          <SectionTitle>Sobre o Jogo</SectionTitle>
        
                          <div className="mt-4 space-y-4">
                            <div className="grid grid-cols-[20px_96px_minmax(0,1fr)] items-center gap-2.5">
                              <IconGamepad className="h-5 w-5 text-white/80" />
                              <span className="whitespace-nowrap text-[12px] font-bold text-white/55">Gênero</span>
                              <span className="min-w-0 truncate text-right text-[16px] font-black leading-tight text-white/95" title={primaryGenre === "—" ? "Não informado" : primaryGenre}>
                                {primaryGenre === "—" ? "Não informado" : primaryGenre}
                              </span>
                            </div>
        
                            <div className="grid grid-cols-[20px_96px_minmax(0,1fr)] items-center gap-2.5">
                              <IconGamepad className="h-4 w-4 text-white/70" />
                              <span className="whitespace-nowrap text-[12px] font-bold text-white/55">Plataforma</span>
                              <span className="min-w-0 truncate text-right text-[16px] font-black text-white/95" title={platform}>
                                {game.platform || "Não informado"}
                              </span>
                            </div>
        
                            <div className="grid grid-cols-[20px_96px_minmax(0,1fr)] items-center gap-2.5">
                              <IconClock className="h-4 w-4 text-white/70" />
                              <span className="whitespace-nowrap text-[12px] font-bold text-white/55">Tempo de jogo</span>
                              <span className="min-w-0 truncate text-right text-[16px] font-black text-white/95" title={playedTime}>{playedTime}</span>
                            </div>
        
                            <div className="grid grid-cols-[20px_96px_minmax(0,1fr)] items-center gap-2.5">
                              <IconCalendar className="h-4 w-4 text-white/70" />
                              <span className="whitespace-nowrap text-[12px] font-bold text-white/55">Lançamento</span>
                              <span className="min-w-0 truncate text-right text-[16px] font-black text-white/95" title={releaseYear || "Não informado"}>
                                {releaseYear || "Não informado"}
                              </span>
                            </div>
                          </div>
                        </div>
                      </section>

                      <section className="overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#090909] p-5">
                        <SectionTitle>Emblema</SectionTitle>
        
                        <div className="mt-3 flex flex-col items-center justify-center px-1 pb-1 text-center">
                          <div className="relative flex h-[245px] w-full max-w-[235px] items-center justify-center overflow-visible">
                            {emblemUnlocked && (
                              <Link
                                href={`/sagas#emblem-${slug}`}
                                aria-label={`Ver ${emblem?.title || "emblema"} na coleção de emblemas`}
                                title="Ver este emblema na coleção"
                                className="absolute inset-0 z-10 cursor-pointer rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500"
                              />
                            )}
                            <img
                              src={largeImageSrc(emblem?.image || `/images/games/${slug}/emblem.png`)}
                              alt={emblem?.title || "Emblema"}
                              className={`pointer-events-none absolute left-1/2 top-1/2 h-[125%] w-[125%] max-w-none -translate-x-1/2 -translate-y-1/2 object-contain transition-all duration-300 ${
                                emblemUnlocked
                                  ? ""
                                  : "blur-[7px] opacity-45 grayscale"
                              }`}
                            />
                            {!emblemUnlocked && (
                              <div className="absolute inset-0 flex items-center justify-center">
                                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.14] bg-black/70 text-lg">
                                  🔒
                                </div>
                              </div>
                            )}
                          </div>
                          <p className={`mt-3 text-[12px] font-black uppercase tracking-[0.12em] ${emblemUnlocked ? "text-red-500" : "text-white/40"}`}>
                            {emblemUnlocked ? "Conquistado" : "Bloqueado"}
                          </p>
        
                          {emblemUnlocked ? (
                            <p className="mt-1 text-[11px] font-bold text-white/55">
                              {emblemDate ? `Conquistado em ${emblemDate}` : "Conquista registrada"}
                            </p>
                          ) : (
                            <p className="mt-1 max-w-[200px] text-[10px] leading-relaxed text-white/35">
                              Conquiste a maestria para desbloquear
                            </p>
                          )}
                        </div>
                      </section>
        

                      {status !== "completed" && progress < 100 ? (
                        <section id="proxima-conquista" className="rounded-[14px] border border-white/[0.08] bg-[#090909] p-4">
                          <div className="flex items-center gap-2">
                            <div className="h-[20px] w-[2px] shrink-0 bg-red-500" />
                            <h2 className="text-[13px] font-black uppercase tracking-[0.12em] text-white">
                              Próxima Conquista
                            </h2>
                          </div>
        
                          <div className="mt-4 flex items-center gap-3.5 rounded-[10px] border border-white/[0.08] bg-[#0b0b0b] p-3">
                            <div className="relative h-[66px] w-[66px] shrink-0 overflow-hidden rounded-[8px] border border-white/[0.08] bg-black/40">
                              {nextAchievementImage ? (
                                <NextAchievementThumb
                                  src={nextAchievementImage}
                                  alt={nextAchievement?.title || objective}
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-2xl opacity-35">
                                  🏆
                                </div>
                              )}
                            </div>
        
                            <div className="min-w-0 flex-1">
                              <p className="text-[8px] max-lg:text-[10px] font-black uppercase tracking-[0.14em] text-red-500">
                                Objetivo atual
                              </p>
                              <p className="mt-1 truncate text-[13px] font-black leading-tight text-white">
                                {formatAchievementTitle(nextAchievement?.title || objective)}
                              </p>
        
                              {nextAchievement?.description ? (
                                <p className="mt-1 line-clamp-2 text-[9px] leading-relaxed text-white/40">
                                  {formatAchievementDescription(nextAchievement.description)}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        </section>
                      ) : null}
        
        
                    </div>
                  </aside>
                </div>

        
      </div>
    </main>
  );
}