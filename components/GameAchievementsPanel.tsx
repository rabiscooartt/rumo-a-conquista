"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSiteAchievements } from "@/lib/useSiteAchievements";
import { mergeProgressEpisodes } from "@/lib/achievements/progressEpisodes";
import { finalMasteryDate } from "@/lib/achievements/finalMastery";
import { homeImageSrc } from "@/lib/homeImages";
import type { SiteAchievement } from "@/lib/achievements/types";
import { countsInVersion, type AchievementVersion } from "@/lib/achievements/version";
import { campaignGroups, dlcOf } from "@/lib/achievements/campaign";
import { formatAchievementDescription, formatAchievementTitle } from "@/lib/useSiteGames";
// Resolução das imagens das conquistas: fonte única, compartilhada com o inventário do ciclo de vida.
import {
  buildAchievementImageCandidates,
  buildAutoImagePath,
  slugifyAchievementTitle,
} from "@/lib/achievementImageCandidates";

export type Rank = "Bronze" | "Prata" | "Ouro" | "Diamante";
export type AchievementStatus = "locked" | "progress" | "completed";
type SortMode = "rarity" | "status" | "date" | "episode";
type SortDirection = "asc" | "desc";

export type AchievementInput = {
  id?: string;
  title: string;
  description: string;
  trophy: string;
  difficulty: string;
  status?: AchievementStatus | string;
  earnedDate?: string;
  icon?: string;
  image?: string;
  isCustom?: boolean;
  isHidden?: boolean;
  hidden?: boolean;
  isOnline?: boolean;
  isSecret?: boolean;
  /** Nome da DLC da conquista; vazio = jogo base. */
  dlc?: string;
  /** EP e link da live de conquista feita fora da Jornada (achievement_progress). */
  episode?: string;
  liveUrl?: string;
};

export type ManualAchievementState = {
  rank: Rank;
  status: AchievementStatus;
  date: string;
  image?: string;
};

export type AchievementJourneyMeta = {
  episode?: string;
  date?: string;
  liveUrl?: string;
};

type CustomAchievement = AchievementInput & {
  id: string;
  isCustom: true;
};

type GameAchievementsPanelProps = {
  slug?: string;
  /** Fonte das conquistas já entregues pelo servidor; com ela, o painel não repete a consulta. */
  achievementsSource?: "supabase" | "base";
  gameSlug?: string;
  gameTitle?: string;
  title?: string;
  achievements?: AchievementInput[];
  achievementsList?: AchievementInput[];
  onStatesChange?: (states: Record<string, ManualAchievementState>) => void;
  /** Jogo finalizado: último dia na Atividade (AAAA-MM-DD), usado como data das conquistas da Jornada. */
  journeyCompletionDate?: string;
  journeyPreview?: boolean;
  journeyLockActive?: boolean;
  journeyIds?: string[];
  youtubePlaylistUrl?: string;
  achievementMeta?: Record<string, AchievementJourneyMeta>;
  finalBadge?: {
    title?: string;
    icon?: string;
    image?: string;
    description?: string;
  };
  game?: {
    slug?: string;
    title?: string;
    achievementsList?: AchievementInput[];
  };
  /** Na versão não oficial, as conquistas online ficam fora do total e da Maestria. */
  achievementVersion?: AchievementVersion;
  [key: string]: unknown;
};

const RANK_OPTIONS: Rank[] = ["Bronze", "Prata", "Ouro", "Diamante"];

function rankLabel(rank: Rank) {
  return rank === "Diamante" ? "Maestria" : rank;
}

const STATUS_OPTIONS: { label: string; value: AchievementStatus }[] = [
  { label: "Travada", value: "locked" },
  { label: "Em progresso", value: "progress" },
  { label: "Desbloqueada", value: "completed" },
];

const SORT_OPTIONS: { label: string; value: SortMode }[] = [
  { label: "Raridade", value: "rarity" },
  { label: "Status", value: "status" },
  { label: "Data", value: "date" },
  { label: "Episódio", value: "episode" },
];

const ACHIEVEMENTS_UPDATED_EVENT = "rumo-a-conquista-achievements-updated";

const achievementSearchCache = new Map<string, string>();

const rankDifficulty: Record<Rank, string> = {
  Bronze: "Simples",
  Prata: "Média",
  Ouro: "Difícil",
  Diamante: "Extrema",
};

const rankTrophy: Record<Rank, string> = {
  Bronze: "🥉",
  Prata: "🥈",
  Ouro: "🥇",
  Diamante: "💎",
};

const rankOrder: Record<Rank, number> = {
  Bronze: 1,
  Prata: 2,
  Ouro: 3,
  Diamante: 4,
};

const statusOrder: Record<AchievementStatus, number> = {
  locked: 1,
  progress: 2,
  completed: 3,
};

function createId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeText(text?: string) {
  return (text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function isAchievementPubliclyHidden(achievement: AchievementInput) {
  const achievementRecord = achievement as AchievementInput & {
    isHidden?: unknown;
    hidden?: unknown;
  };

  return achievementRecord.isHidden === true || achievementRecord.hidden === true;
}

function normalizeStatus(status?: string): AchievementStatus {
  const normalizedStatus = normalizeText(status).replace(/[^a-z0-9]/g, "");

  if (
    normalizedStatus === "completed" ||
    normalizedStatus === "concluido" ||
    normalizedStatus === "concluida" ||
    normalizedStatus === "desbloqueado" ||
    normalizedStatus === "desbloqueada"
  ) {
    return "completed";
  }

  if (
    normalizedStatus === "progress" ||
    normalizedStatus === "emprogresso" ||
    normalizedStatus === "emandamento"
  ) {
    return "progress";
  }

  return "locked";
}

// Mesma função usada pelo inventário do ciclo de vida das imagens (lib/achievementImageCandidates).
const slugify = slugifyAchievementTitle;

function getAchievementKey(achievement: AchievementInput) {
  return achievement.id?.trim() || `title:${normalizeText(achievement.title)}`;
}

function getAchievementTitleKey(title?: string) {
  return normalizeText(title).replace(/\s+/g, " ").trim();
}

function formatJourneyEpisode(value?: string) {
  const match = String(value ?? "").match(/\d+/);
  if (!match) return String(value ?? "").trim();

  return String(Number(match[0]));
}

function formatJourneyDate(value?: string) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";

  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const [year, month, day] = raw.slice(0, 10).split("-");
    if (year && month && day) return day + "/" + month + "/" + year;
  }

  return raw;
}

function trophyImagePath(rank: Rank) {
  if (rank === "Diamante") return "/images/trophies/maestria.png";
  if (rank === "Ouro") return "/images/trophies/ouro.png";
  if (rank === "Prata") return "/images/trophies/prata.png";
  return "/images/trophies/bronze.png";
}

function getDefaultRank(achievement: AchievementInput): Rank {
  const difficulty = normalizeText(achievement.difficulty);

  if (difficulty === "extrema" || difficulty === "diamante") return "Diamante";

  if (
    difficulty === "dificil" ||
    difficulty === "difícil" ||
    difficulty === "ouro"
  ) {
    return "Ouro";
  }

  if (
    difficulty === "media" ||
    difficulty === "média" ||
    difficulty === "prata"
  ) {
    return "Prata";
  }

  if (achievement.trophy?.includes("💎") || achievement.icon?.includes("💎")) {
    return "Diamante";
  }

  if (
    achievement.trophy?.includes("🥇") ||
    achievement.trophy?.includes("🏆") ||
    achievement.icon?.includes("🥇") ||
    achievement.icon?.includes("🏆")
  ) {
    return "Ouro";
  }

  if (achievement.trophy?.includes("🥈") || achievement.icon?.includes("🥈")) {
    return "Prata";
  }

  return "Bronze";
}

function toInputDate(date?: string) {
  if (!date) return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return date;
  }

  const [day, month, year] = date.split("/");

  if (!day || !month || !year) {
    return "";
  }

  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function getRankTheme(rank: Rank) {
  if (rank === "Diamante") {
    return {
      border: "border-rose-400/45",
      rowBorder: "border-l-rose-400/80",
      bg: "achievement-row-bg--mastery",
      pill: "border-rose-300/45 bg-rose-500/18 text-rose-100",
      glow: "shadow-[0_0_32px_rgba(244,63,94,0.14)]",
    };
  }

  if (rank === "Ouro") {
    return {
      border: "border-yellow-400/35",
      rowBorder: "border-l-yellow-400/70",
      bg: "achievement-row-bg--gold",
      pill: "border-yellow-300/35 bg-yellow-500/15 text-yellow-100",
      glow: "shadow-[0_0_32px_rgba(250,204,21,0.12)]",
    };
  }

  if (rank === "Prata") {
    return {
      border: "border-white/20",
      rowBorder: "border-l-white/35",
      bg: "achievement-row-bg--silver",
      pill: "border-white/25 bg-white/10 text-white/85",
      glow: "shadow-[0_0_32px_rgba(255,255,255,0.06)]",
    };
  }

  return {
    border: "border-orange-500/35",
    rowBorder: "border-l-orange-500/70",
    bg: "achievement-row-bg--bronze",
    pill: "border-orange-300/35 bg-orange-500/15 text-orange-100",
    glow: "shadow-[0_0_32px_rgba(249,115,22,0.13)]",
  };
}

// buildAutoImagePath e buildAchievementImageCandidates: lib/achievementImageCandidates (fonte única).

function getImagePath(
  gameSlug: string,
  achievement: AchievementInput,
  state?: ManualAchievementState,
  index?: number
) {
  return buildAchievementImageCandidates(gameSlug, achievement, state, index)[0] ?? "";
}

function createDefaultStates(achievements: AchievementInput[]) {
  return achievements.reduce<Record<string, ManualAchievementState>>(
    (acc, achievement) => {
      acc[achievement.title] = {
        rank: getDefaultRank(achievement),
        status: normalizeStatus(achievement.status),
        date: toInputDate(achievement.earnedDate),
        image: achievement.image ?? "",
      };

      return acc;
    },
    {}
  );
}

function getSortableDate(value?: string): number | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;

  let normalized = "";
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    normalized = raw.slice(0, 10);
  } else {
    const dmy = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if (dmy) {
      normalized = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    }
  }

  if (!normalized) return null;
  const [year, month, day] = normalized.split("-").map(Number);
  if (!year || !month || !day) return null;
  return year * 10000 + month * 100 + day;
}

function sortAchievements(
  achievements: AchievementInput[],
  states: Record<string, ManualAchievementState>,
  sortMode: SortMode,
  sortDirection: SortDirection,
  achievementMeta: Record<string, AchievementJourneyMeta>,
  journeyIdList: string[],
  journeyLockActive: boolean
) {
  const multiplier = sortDirection === "asc" ? 1 : -1;

  const metadataFor = (achievement: AchievementInput) =>
    achievementMeta[getAchievementKey(achievement)] ?? {};

  const isJourneySelected = (achievement: AchievementInput) => {
    if (!journeyLockActive) return false;

    const achievementKey = getAchievementKey(achievement);
    const titleKey = slugify(achievement.title);
    return (
      journeyIdList.includes(achievementKey) ||
      journeyIdList.some((id) => {
        const normalizedId = slugify(id);
        return normalizedId === titleKey || normalizedId.endsWith("-" + titleKey);
      })
    );
  };

  const episodeNumberFor = (achievement: AchievementInput) => {
    const episode = formatJourneyEpisode(metadataFor(achievement).episode);
    if (episode && /^\d+$/.test(episode)) {
      const value = Number(episode);
      return Number.isFinite(value) ? value : null;
    }

    // Se uma conquista pertence à Jornada mas ainda não tem EP individual,
    // tratamos como EP 1 para ordenação. Ela continua seguindo a direção da seta:
    // primeiro na ordem crescente e depois dos episódios maiores na decrescente.
    return isJourneySelected(achievement) ? 1 : null;
  };

  const dateFor = (achievement: AchievementInput, state: ManualAchievementState) => {
    const meta = metadataFor(achievement);
    return getSortableDate(meta.date || achievement.earnedDate || state.date);
  };

  return [...achievements].sort((a, b) => {
    const stateA = states[a.title] ?? createDefaultStates([a])[a.title];
    const stateB = states[b.title] ?? createDefaultStates([b])[b.title];

    if (sortMode === "rarity") {
      const result = rankOrder[stateA.rank] - rankOrder[stateB.rank];
      if (result !== 0) return result * multiplier;
    }

    if (sortMode === "status") {
      const result = statusOrder[stateA.status] - statusOrder[stateB.status];
      if (result !== 0) return result * multiplier;
    }

    if (sortMode === "date") {
      const dateA = dateFor(a, stateA);
      const dateB = dateFor(b, stateB);
      // Registros sem data ficam sempre no final, independentemente da direção.
      if (dateA === null && dateB !== null) return 1;
      if (dateA !== null && dateB === null) return -1;
      if (dateA !== null && dateB !== null && dateA !== dateB) {
        return (dateA - dateB) * multiplier;
      }
      return 0;
    }

    if (sortMode === "episode") {
      const episodeA = episodeNumberFor(a);
      const episodeB = episodeNumberFor(b);

      // Entradas sem episódio ficam no final em ambas as direções.
      if (episodeA === null && episodeB !== null) return 1;
      if (episodeA !== null && episodeB === null) return -1;

      // Ordenação numérica real: EP 2 vem antes de EP 10 na crescente,
      // e EP 10 passa para cima de EP 2 na decrescente.
      if (episodeA !== null && episodeB !== null && episodeA !== episodeB) {
        return (episodeA - episodeB) * multiplier;
      }

      // Desempate pelo título também respeita a seta, inclusive para vários EP 1.
      return a.title.localeCompare(b.title) * multiplier;
    }

    return a.title.localeCompare(b.title) * multiplier;
  });
}

function AchievementImage({
  sources,
  fallback,
  locked,
}: {
  sources: string[];
  fallback: string;
  locked: boolean;
}) {
  // A cópia leve vem primeiro; se falhar, o original continua como alternativa.
  const candidates = useMemo(
    () =>
      sources.flatMap((source) => {
        const light = homeImageSrc(source);
        return light !== source ? [light, source] : [source];
      }),
    [sources]
  );
  const candidatesKey = candidates.join("|");
  const [sourceIndex, setSourceIndex] = useState(0);
  const src = candidates[sourceIndex] ?? "";
  const [hasError, setHasError] = useState(false);
  const [loadedKey, setLoadedKey] = useState(candidatesKey);

  // Reinicia só quando as imagens mudam, sem apagar uma falha que já aconteceu.
  if (loadedKey !== candidatesKey) {
    setLoadedKey(candidatesKey);
    setSourceIndex(0);
    setHasError(false);
  }

  function handleFailure() {
    if (sourceIndex < candidates.length - 1) {
      setSourceIndex((current) => current + 1);
      return;
    }
    setHasError(true);
  }

  if (!src || hasError) {
    return (
      <div
        className={`flex h-full w-full items-center justify-center text-4xl ${
          locked ? "opacity-35 grayscale" : ""
        }`}
      >
        {fallback}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      // A falha pode acontecer antes da hidratação, quando onError ainda não existe.
      ref={(image) => {
        if (image?.complete && image.naturalWidth === 0) handleFailure();
      }}
      className={`h-full w-full object-cover ${
        locked ? "opacity-35 grayscale" : ""
      }`}
      onError={handleFailure}
    />
  );
}

function SortButton({
  label,
  active,
  direction,
  onClick,
}: {
  label: string;
  active: boolean;
  direction: SortDirection;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex min-h-10 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border px-3 py-2 text-[11px] font-black uppercase tracking-[0.12em] transition sm:px-4 sm:text-xs sm:tracking-[0.14em] ${
        active
          ? "border-red-500/35 bg-red-500/15 text-red-100 shadow-[0_0_18px_rgba(239,68,68,0.12)]"
          : "border-white/10 bg-white/[0.03] text-white/45 hover:border-white/20 hover:text-white"
      }`}
    >
      {label} {active ? (direction === "asc" ? "↑" : "↓") : ""}
    </button>
  );
}

export default function GameAchievementsPanel(
  props: GameAchievementsPanelProps
) {
  const searchParams = useSearchParams();
  const isEditMode = searchParams.get("editar") === "1";
  const requestedAchievementId = searchParams.get("achievement")?.trim() ?? "";

  const gameSlug =
    props.gameSlug ?? props.slug ?? props.game?.slug ?? "jogo-sem-slug";

  const gameTitle = props.gameTitle ?? props.title ?? props.game?.title ?? "Jogo";

  const legacyBaseAchievements =
    props.achievements ??
    props.achievementsList ??
    props.game?.achievementsList ??
    [];

  const {
    achievements: persistedAchievements,
    source: achievementsSource,
    save: saveToSupabase,
  } = useSiteAchievements(
    gameSlug,
    legacyBaseAchievements as SiteAchievement[],
    props.achievementsSource
  );

  // O Supabase é a fonte quando realmente possui conquistas para este jogo.
  // Se a consulta voltar vazia, preservamos as conquistas que já vieram do jogo.
  const baseAchievements =
    achievementsSource === "supabase" && persistedAchievements.length > 0
      ? (persistedAchievements as AchievementInput[])
      : legacyBaseAchievements;

  const onStatesChange = props.onStatesChange;
  const journeyPreview = props.journeyPreview === true;
  const journeyLockActive = props.journeyLockActive === true;
  const journeyIdList = useMemo(
    () =>
      (props.journeyIds ?? [])
        .map((id) => String(id).trim())
        .filter(Boolean),
    [props.journeyIds]
  );

  const journeyIdSet = useMemo(
    () => new Set(journeyIdList),
    [journeyIdList]
  );
  const youtubePlaylistUrl = props.youtubePlaylistUrl?.trim() ?? "";
  const rawAchievementMeta = props.achievementMeta;
  // Da Jornada: achievementMeta. Fora dela: EP e link das colunas novas; vazias, o antigo.
  const achievementMeta = useMemo(
    () =>
      mergeProgressEpisodes(
        rawAchievementMeta ?? {},
        baseAchievements,
        getAchievementKey,
        (key) => journeyIdSet.has(key)
      ),
    [rawAchievementMeta, baseAchievements, journeyIdSet]
  );

  const [manualStates, setManualStates] = useState<
    Record<string, ManualAchievementState>
  >({});

  const [customAchievements, setCustomAchievements] = useState<
    CustomAchievement[]
  >([]);

  const [hiddenAchievementIds, setHiddenAchievementIds] = useState<string[]>([]);

  const [sortMode, setSortMode] = useState<SortMode>("rarity");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [savedAchievementTitle, setSavedAchievementTitle] = useState("");
  const [highlightedAchievementId, setHighlightedAchievementId] = useState("");
  // Jogo com DLC: qual parte a lista mostra (null = todas). Um link novo para uma conquista
  // (?achievement=) volta para "Todas", para o destino estar sempre na lista.
  const [campaignChoice, setCampaignChoice] = useState<{ key: string | null; request: string }>({ key: null, request: "" });
  const [achievementSearch, setAchievementSearch] = useState(() =>
    achievementSearchCache.get(gameSlug) ?? ""
  );

  const [newAchievement, setNewAchievement] = useState({
    title: "",
    description: "",
    rank: "Bronze" as Rank,
    status: "locked" as AchievementStatus,
    image: "",
  });

  const visibleBaseAchievements = useMemo(() => {
    return baseAchievements.filter((achievement) => {
      if (hiddenAchievementIds.includes(getAchievementKey(achievement))) {
        return false;
      }

      if (!isEditMode && isAchievementPubliclyHidden(achievement)) {
        return false;
      }

      return true;
    });
  }, [baseAchievements, hiddenAchievementIds, isEditMode]);

  const visibleCustomAchievements = useMemo(() => {
    if (isEditMode) {
      return customAchievements;
    }

    return customAchievements.filter(
      (achievement) => !isAchievementPubliclyHidden(achievement)
    );
  }, [customAchievements, isEditMode]);

  const allAchievements = useMemo(() => {
    const seenTitles = new Set<string>();
    const uniqueAchievements: AchievementInput[] = [];

    for (const achievement of [
      ...visibleBaseAchievements,
      ...visibleCustomAchievements,
    ]) {
      const titleKey = getAchievementTitleKey(achievement.title);

      if (titleKey && seenTitles.has(titleKey)) {
        continue;
      }

      if (titleKey) {
        seenTitles.add(titleKey);
      }

      uniqueAchievements.push(achievement);
    }

    return uniqueAchievements;
  }, [visibleBaseAchievements, visibleCustomAchievements]);

  useEffect(() => {
    const defaultStates = createDefaultStates(baseAchievements);

    // O Supabase é a fonte oficial dos dados globais.
    // Não usamos localStorage para estado de conquistas.
    const persistedCustomAchievements = baseAchievements.filter(
      (achievement) => achievement.isCustom === true
    ) as CustomAchievement[];

    const persistedHiddenIds = baseAchievements
      .filter((achievement) => achievement.isHidden === true || achievement.hidden === true)
      .map((achievement) => getAchievementKey(achievement));

    const timeout = window.setTimeout(() => {
      setCustomAchievements(
        achievementsSource === "supabase"
          ? persistedCustomAchievements
          : []
      );
      setHiddenAchievementIds(persistedHiddenIds);
      setManualStates(defaultStates);
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [achievementsSource, baseAchievements]);

  useEffect(() => {
    onStatesChange?.(manualStates);
  }, [manualStates, onStatesChange]);

  useEffect(() => {
    setAchievementSearch(achievementSearchCache.get(gameSlug) ?? "");
  }, [gameSlug]);

  function handleAchievementSearchChange(value: string) {
    achievementSearchCache.set(gameSlug, value);
    setAchievementSearch(value);
  }

  function updateAchievementState(
    achievementTitle: string,
    update: Partial<ManualAchievementState>
  ) {
    setManualStates((current) => {
      const currentState = current[achievementTitle] ?? {
        rank: "Bronze",
        status: "locked",
        date: "",
        image: "",
      };

      const nextStatus = update.status ?? currentState.status;
      let nextDate = update.date ?? currentState.date;

      // Ao desbloquear uma conquista, registra automaticamente a data atual.
      if (nextStatus === "completed" && currentState.status !== "completed") {
        nextDate = new Date().toISOString().slice(0, 10);
      }

      // Se deixar de estar desbloqueada, remove a data.
      if (nextStatus !== "completed") {
        nextDate = "";
      }

      return {
        ...current,
        [achievementTitle]: {
          ...currentState,
          ...update,
          status: nextStatus,
          date: nextDate,
        },
      };
    });
  }

  function updateCustomAchievement(
    achievementId: string,
    field: "title" | "description",
    value: string
  ) {
    setCustomAchievements((currentAchievements) => {
      const achievement = currentAchievements.find(
        (item) => item.id === achievementId
      );

      if (!achievement) {
        return currentAchievements;
      }

      const oldTitle = achievement.title;
      const nextTitle =
        field === "title" ? formatAchievementTitle(value) : achievement.title;
      const formattedValue =
        field === "title" ? nextTitle : formatAchievementDescription(value);

      if (field === "title" && nextTitle.trim().length > 0) {
        const duplicateExists = [...baseAchievements, ...currentAchievements].some(
          (item) =>
            item.id !== achievementId &&
            getAchievementTitleKey(item.title) === getAchievementTitleKey(nextTitle)
        );

        if (duplicateExists) {
          alert("Já existe uma conquista com esse nome neste jogo.");
          return currentAchievements;
        }

        setManualStates((currentStates) => {
          const oldState = currentStates[oldTitle];

          if (!oldState) {
            return currentStates;
          }

          const nextStates = { ...currentStates };
          delete nextStates[oldTitle];

          return {
            ...nextStates,
            [nextTitle]: oldState,
          };
        });
      }

      return currentAchievements.map((item) => {
        if (item.id !== achievementId) {
          return item;
        }

        return {
          ...item,
          [field]: formattedValue,
        };
      });
    });
  }

  function addAchievement() {
    const title = formatAchievementTitle(newAchievement.title.trim());

    if (!title) {
      alert("Digite o nome da conquista.");
      return;
    }

    const alreadyExists = [...baseAchievements, ...customAchievements].some(
      (achievement) => normalizeText(achievement.title) === normalizeText(title)
    );

    if (alreadyExists) {
      alert("Já existe uma conquista com esse nome.");
      return;
    }

    const customAchievement: CustomAchievement = {
      id: createId(),
      isCustom: true,
      title,
      description:
        formatAchievementDescription(newAchievement.description.trim()) ||
        "Descrição da conquista ainda não definida.",
      trophy: rankTrophy[newAchievement.rank],
      difficulty: rankDifficulty[newAchievement.rank],
      status: newAchievement.status,
      earnedDate: "",
      icon: rankTrophy[newAchievement.rank],
      image: newAchievement.image.trim(),
    };

    setCustomAchievements((current) => [...current, customAchievement]);

    setManualStates((current) => ({
      ...current,
      [title]: {
        rank: newAchievement.rank,
        status: newAchievement.status,
        date: "",
        image: newAchievement.image.trim(),
      },
    }));

    setNewAchievement({
      title: "",
      description: "",
      rank: "Bronze",
      status: "locked",
      image: "",
    });
  }

  async function removeAchievement(achievement: AchievementInput) {
    const isCustom = achievement.isCustom === true;

    const confirmed = window.confirm(
      isCustom
        ? `Remover a conquista "${achievement.title}"?`
        : `Ocultar a conquista "${achievement.title}"? Ela veio do data/games.ts e poderá ser restaurada depois.`
    );

    if (!confirmed) {
      return;
    }

    const nextCustomAchievements = isCustom
      ? customAchievements.filter((item) => item.id !== achievement.id)
      : customAchievements;

    const nextHiddenAchievementIds = isCustom
      ? hiddenAchievementIds
      : (() => {
          const achievementKey = getAchievementKey(achievement);
          return hiddenAchievementIds.includes(achievementKey)
            ? hiddenAchievementIds
            : [...hiddenAchievementIds, achievementKey];
        })();

    const nextManualStates = { ...manualStates };

    const otherSameTitleExists = [...baseAchievements, ...customAchievements].some(
      (item) =>
        item.id !== achievement.id &&
        normalizeText(item.title) === normalizeText(achievement.title)
    );

    if (!otherSameTitleExists) {
      delete nextManualStates[achievement.title];
    }

    const snapshot = buildSnapshot(
      nextCustomAchievements,
      nextHiddenAchievementIds,
      nextManualStates
    );

    const saved = await persistChanges(snapshot, nextManualStates, true);

    if (!saved) {
      return;
    }

    setCustomAchievements(nextCustomAchievements);
    setHiddenAchievementIds(nextHiddenAchievementIds);
  }

  function restoreRemovedAchievements() {
    const confirmed = window.confirm(
      "Restaurar todas as conquistas ocultadas deste jogo?"
    );

    if (!confirmed) {
      return;
    }

    const defaultStates = createDefaultStates(baseAchievements);

    setHiddenAchievementIds([]);

    setManualStates((current) => ({
      ...defaultStates,
      ...current,
    }));
  }

  function buildSnapshot(
    nextCustomAchievements: CustomAchievement[] = customAchievements,
    nextHiddenAchievementIds: string[] = hiddenAchievementIds,
    nextManualStates: Record<string, ManualAchievementState> = manualStates
  ) {
    const visibleAndHiddenBase = baseAchievements;
    const combined = [...visibleAndHiddenBase, ...nextCustomAchievements];

    const uniqueByTitle = new Set<string>();
    const uniqueAchievements: AchievementInput[] = [];

    for (const achievement of combined) {
      const titleKey = getAchievementTitleKey(achievement.title);

      if (!titleKey) {
        continue;
      }

      if (uniqueByTitle.has(titleKey)) {
        continue;
      }

      uniqueByTitle.add(titleKey);
      uniqueAchievements.push(achievement);
    }

    return uniqueAchievements.map((achievement) => {
      const state = nextManualStates[achievement.title];
      const rank = state?.rank ?? getDefaultRank(achievement);
      const status = state?.status ?? normalizeStatus(achievement.status);
      const earnedDate =
        status === "completed"
          ? state?.date ||
            toInputDate(achievement.earnedDate) ||
            new Date().toISOString().slice(0, 10)
          : "";

      return {
        ...achievement,
        rank,
        difficulty: rank,
        status,
        earnedDate,
        image: state?.image ?? achievement.image ?? "",
        isHidden:
          nextHiddenAchievementIds.includes(getAchievementKey(achievement)) ||
          achievement.isHidden === true,
      } as SiteAchievement;
    });
  }

  async function persistChanges(
    snapshot: SiteAchievement[],
    nextManualStates: Record<string, ManualAchievementState>,
    showAlert: boolean
  ) {
    try {
      await saveToSupabase(snapshot);

      setManualStates(nextManualStates);
      onStatesChange?.(nextManualStates);
      window.dispatchEvent(new Event(ACHIEVEMENTS_UPDATED_EVENT));

      if (showAlert) {
        alert("Conquistas salvas com sucesso!");
      }

      return true;
    } catch (error) {
      console.error("Erro salvando conquistas no Supabase:", error);
      alert(
        error instanceof Error
          ? error.message
          : "Não foi possível salvar as conquistas no Supabase."
      );
      return false;
    }
  }

  async function saveChanges(showAlert = true) {
    const nextManualStates = { ...manualStates };
    const snapshot = buildSnapshot(
      customAchievements,
      hiddenAchievementIds,
      nextManualStates
    );

    return persistChanges(snapshot, nextManualStates, showAlert);
  }

  async function confirmAchievement(achievementTitle: string) {
    const saved = await saveChanges(false);

    if (!saved) {
      return;
    }

    setSavedAchievementTitle(achievementTitle);

    window.setTimeout(() => {
      setSavedAchievementTitle((current) =>
        current === achievementTitle ? "" : current
      );
    }, 1300);
  }

  function handleSortClick(nextSortMode: SortMode) {
    if (nextSortMode === sortMode) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }

    setSortMode(nextSortMode);
    setSortDirection(
      nextSortMode === "date" || nextSortMode === "episode" ? "asc" : "desc"
    );
  }

  const finalBadge = props.finalBadge;
  const masteryConfigured = Boolean(
    finalBadge?.title ||
    finalBadge?.image ||
    finalBadge?.description
  );

  // Conquistas que contam nesta versão do jogo (a não oficial deixa as online de fora).
  const countedAchievements = allAchievements.filter((achievement) =>
    countsInVersion(achievement, props.achievementVersion)
  );

  const isAchievementDone = (achievement: AchievementInput) => {
    const state = manualStates[achievement.title];
    const achievementKey = getAchievementKey(achievement);
    const isJourneySelected =
      journeyLockActive &&
      (
        journeyIdSet.has(achievementKey) ||
        journeyIdList.some((journeyId) => {
          const normalizedId = slugify(journeyId);
          const titleKey = slugify(achievement.title);
          return (
            normalizedId === titleKey ||
            normalizedId.endsWith("-" + titleKey)
          );
        })
      );

    return state?.status === "completed" || isJourneySelected;
  };

  const normalCompletedCount = countedAchievements.filter(isAchievementDone).length;
  const campaigns = journeyPreview ? [] : campaignGroups(countedAchievements, isAchievementDone);
  const campaign =
    campaignChoice.request === requestedAchievementId && campaigns.some((group) => group.key === campaignChoice.key)
      ? campaignChoice.key
      : null;

  // Maestria: tudo feito E a data do "Zerei o jogo" (o encerramento na live) já gravada.
  const masteryUnlocked =
    masteryConfigured &&
    countedAchievements.length > 0 &&
    normalCompletedCount === countedAchievements.length &&
    Boolean(finalMasteryDate(gameSlug, rawAchievementMeta));

  const masteryEntry = useMemo<AchievementInput | null>(() => {
    if (!masteryConfigured) return null;

    return {
      id: `${gameSlug}-final-mastery`,
      title: finalBadge?.title?.trim() || "Maestria Final",
      description:
        finalBadge?.description?.trim() ||
        "Conclua todas as conquistas para alcançar a Maestria Final.",
      trophy: "💎",
      icon: "💎",
      difficulty: "Diamante",
      status: masteryUnlocked ? "completed" : "locked",
      image: finalBadge?.image?.trim() || "",
      isCustom: false,
      isHidden: false,
    };
  }, [finalBadge, gameSlug, masteryConfigured, masteryUnlocked]);

  const displayAchievements = useMemo(() => {
    // Jogo pirata: a online não pode ser feita e sai da lista, como já saía do total.
    const listed = isEditMode
      ? allAchievements
      : allAchievements.filter((achievement) => countsInVersion(achievement, props.achievementVersion));
    // A Maestria é do jogo inteiro: só aparece em "Todas".
    if (campaign !== null) return listed.filter((achievement) => dlcOf(achievement) === campaign);
    return masteryEntry ? [...listed, masteryEntry] : listed;
  }, [allAchievements, campaign, isEditMode, masteryEntry, props.achievementVersion]);

  const displayStates = useMemo(() => {
    if (!masteryEntry) return manualStates;

    return {
      ...manualStates,
      [masteryEntry.title]: {
        rank: "Diamante" as Rank,
        status: masteryEntry.status as AchievementStatus,
        date: "",
        image: masteryEntry.image ?? "",
      },
    };
  }, [manualStates, masteryEntry]);

  const completedCount = normalCompletedCount + (masteryUnlocked ? 1 : 0);
  const displayCompletedCount = journeyPreview ? 0 : completedCount;
  const countedTotal = countedAchievements.length + (masteryEntry ? 1 : 0);
  const displayTotalCount = journeyPreview ? 0 : countedTotal;
  const progress =
    journeyPreview || countedTotal === 0
      ? 0
      : Math.round((completedCount / countedTotal) * 100);

  const filteredAchievements = useMemo(() => {
    const search = normalizeText(achievementSearch).trim();

    if (!search) {
      return displayAchievements;
    }

    return displayAchievements.filter((achievement) => {
      return (
        normalizeText(achievement.title).includes(search) ||
        normalizeText(achievement.description).includes(search)
      );
    });
  }, [achievementSearch, displayAchievements]);

  const sortedAchievements = useMemo(() => {
    return sortAchievements(
      filteredAchievements,
      displayStates,
      sortMode,
      sortDirection,
      achievementMeta,
      journeyIdList,
      journeyLockActive
    );
  }, [
    achievementMeta,
    displayStates,
    filteredAchievements,
    journeyIdList,
    journeyLockActive,
    sortDirection,
    sortMode,
  ]);

  useEffect(() => {
    if (!requestedAchievementId) {
      setHighlightedAchievementId("");
      return;
    }

    // A busca pode ter ficado preenchida de uma visita anterior; limpe-a
    // para garantir que o destino solicitado esteja presente na lista.
    if (achievementSearch) {
      achievementSearchCache.set(gameSlug, "");
      setAchievementSearch("");
      return;
    }

    const destination = allAchievements.find((achievement) => {
      const id = achievement.id?.trim() || getAchievementKey(achievement);
      return id === requestedAchievementId || achievement.title === requestedAchievementId;
    });
    if (!destination) return;

    const achievementKey = getAchievementKey(destination);
    const targetId = `achievement-${achievementKey}`;
    const scrollTimeout = window.setTimeout(() => {
      const target = document.getElementById(targetId);
      if (!target) return;

      setHighlightedAchievementId(achievementKey);
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.focus({ preventScroll: true });
    }, 250);
    const highlightTimeout = window.setTimeout(() => {
      setHighlightedAchievementId((current) =>
        current === achievementKey ? "" : current
      );
    }, 6500);

    return () => {
      window.clearTimeout(scrollTimeout);
      window.clearTimeout(highlightTimeout);
    };
  }, [
    achievementSearch,
    allAchievements,
    gameSlug,
    requestedAchievementId,
  ]);

  return (
    <section id="conquistas" className="scroll-mt-24 overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#090909]">
      <div className="border-b border-white/[0.08] px-4 pb-4 pt-2.5 sm:px-5 sm:pb-5 sm:pt-3">
        <div className="flex flex-col gap-4">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.22em] text-red-400">
                Conquistas
              </p>
              <h2 className="mt-1.5 text-xl font-black tracking-[-0.02em] text-white">
                Progressão
              </h2>
            </div>
            <div className="flex shrink-0 flex-col items-center justify-end">
              <img
                src={homeImageSrc("/images/trophies/todos.png")}
                alt=""
                aria-hidden="true"
                className="h-12 w-12 object-contain"
              />
              <span className="mt-0.5 text-sm font-black leading-none text-white">
                {displayCompletedCount}/{displayTotalCount}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2 lg:flex-row">
            <div className="relative min-w-0 flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/25">⌕</span>
              <input
                type="search"
                value={achievementSearch}
                onChange={(event) => handleAchievementSearchChange(event.target.value)}
                placeholder="Buscar conquista..."
                aria-label="Buscar conquista"
                className="w-full rounded-[9px] border border-white/[0.08] bg-black/30 px-9 py-2.5 text-base font-bold text-white outline-none transition placeholder:text-white/25 focus:border-red-500/35 sm:text-[10px]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 sm:flex">
              {SORT_OPTIONS.map((option) => (
                <SortButton
                  key={option.value}
                  label={option.label}
                  active={sortMode === option.value}
                  direction={sortDirection}
                  onClick={() => handleSortClick(option.value)}
                />
              ))}
            </div>
          </div>

          {campaigns.length > 0 && (
            <div role="group" aria-label="Jogo base e DLC" className="flex flex-wrap gap-2">
              {[{ key: null, label: "Todas", count: "" }, ...campaigns.map((group) => ({ key: group.key, label: group.label, count: `${group.done}/${group.total}` }))].map((option) => (
                <button
                  key={option.key ?? "todas"}
                  type="button"
                  aria-pressed={campaign === option.key}
                  onClick={() => setCampaignChoice({ key: option.key, request: requestedAchievementId })}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-black transition ${
                    campaign === option.key
                      ? "border-red-500/35 bg-red-500/15 text-red-100"
                      : "border-white/10 bg-white/[0.03] text-white/45 hover:border-white/20 hover:text-white"
                  }`}
                >
                  {option.label}
                  {option.count && <span className="text-[10px] opacity-60">{option.count}</span>}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className={`h-full rounded-full ${progress >= 100 ? "bg-emerald-400" : "bg-red-500"}`}
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="text-[9px] font-black text-white/35">{progress}%</span>
          </div>

          {isEditMode && (
            <div className="mt-1 rounded-[10px] border border-red-500/15 bg-black/20 p-3">
              <p className="text-[9px] font-black uppercase tracking-[0.14em] text-red-300">
                Modo de edição
              </p>
              <p className="mt-1 text-[9px] text-white/30">
                Use a área de edição abaixo para alterar ou salvar conquistas.
              </p>
            </div>
          )}
        </div>
      </div>

      {isEditMode && (
        <section className="border-b border-red-500/20 bg-red-500/[0.045] p-6">
          <div className="flex flex-col gap-2">
            <p className="text-xs font-black uppercase tracking-[0.3em] text-red-300">
              Editor de conquistas
            </p>

            <h3 className="text-2xl font-black text-white">
              + Adicionar nova conquista
            </h3>

            <p className="text-xs leading-relaxed text-white/45">
              Para imagem automática, salve o arquivo em{" "}
              <span className="font-black text-red-200">
                public/images/games/{gameSlug}/achievements/nome-da-conquista.png
              </span>
              .
            </p>
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-[1.1fr_1.3fr_0.7fr_0.8fr_1.4fr_auto]">
            <label className="block">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                Nome
              </span>

              <input
                value={newAchievement.title}
                onChange={(event) =>
                  setNewAchievement((current) => ({
                    ...current,
                    title: event.target.value,
                  }))
                }
                placeholder="Ex: Finalização do jogo"
                className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
              />
            </label>

            <label className="block">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                Descrição
              </span>

              <input
                value={newAchievement.description}
                onChange={(event) =>
                  setNewAchievement((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
                placeholder="Ex: Finalize a campanha principal."
                className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
              />
            </label>

            <label className="block">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                Rank
              </span>

              <select
                value={newAchievement.rank}
                onChange={(event) =>
                  setNewAchievement((current) => ({
                    ...current,
                    rank: event.target.value as Rank,
                  }))
                }
                className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
              >
                {RANK_OPTIONS.map((rank) => (
                  <option key={rank} value={rank}>
                    {rankLabel(rank)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                Status
              </span>

              <select
                value={newAchievement.status}
                onChange={(event) =>
                  setNewAchievement((current) => ({
                    ...current,
                    status: event.target.value as AchievementStatus,
                  }))
                }
                className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
              >
                {STATUS_OPTIONS.map((status) => (
                  <option key={status.value} value={status.value}>
                    {status.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                Imagem
              </span>

              <input
                value={newAchievement.image}
                onChange={(event) =>
                  setNewAchievement((current) => ({
                    ...current,
                    image: event.target.value,
                  }))
                }
                placeholder={`/images/games/${gameSlug}/achievements/${slugify(
                  newAchievement.title || "nome-da-conquista"
                )}.png`}
                className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
              />
            </label>

            <div className="flex items-end">
              <button
                type="button"
                onClick={addAchievement}
                className="w-full rounded-xl border border-red-500/35 bg-red-500/15 px-5 py-3 text-sm font-black text-red-100 transition hover:bg-red-500/25"
              >
                + Adicionar
              </button>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap justify-end gap-3">
            {hiddenAchievementIds.length > 0 && (
              <button
                type="button"
                onClick={restoreRemovedAchievements}
                className="rounded-xl border border-white/10 bg-white/[0.03] px-6 py-3 text-sm font-black text-white/60 transition hover:border-cyan-400/30 hover:bg-cyan-500/10 hover:text-cyan-200"
              >
                Restaurar removidas ({hiddenAchievementIds.length})
              </button>
            )}

            <button
              type="button"
              onClick={() => saveChanges(true)}
              className="rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-6 py-3 text-sm font-black text-emerald-200 transition hover:bg-emerald-500/25"
            >
              Salvar todas
            </button>
          </div>
        </section>
      )}

      <div className="divide-y divide-white/10">
        {journeyPreview ? (
          <div className="p-8 text-sm text-white/45">
            Nenhuma conquista cadastrada ainda.
          </div>
        ) : sortedAchievements.length > 0 ? (
          sortedAchievements.map((achievement, index) => {
            const isFinalMastery = achievement.id === masteryEntry?.id;
            const state =
              displayStates[achievement.title] ??
              createDefaultStates([achievement])[achievement.title];

            const rank = state.rank;
            const status = state.status;
            const theme = getRankTheme(rank);
            const isLocked = status === "locked";
            const achievementKey = getAchievementKey(achievement);
            const titleKey = slugify(achievement.title);
            const isJourneyAchievement =
              !isFinalMastery &&
              (
                journeyIdSet.has(achievementKey) ||
                journeyIdList.some((id) => {
                const normalizedId = slugify(id);
                return (
                  normalizedId === titleKey ||
                  normalizedId.endsWith("-" + titleKey)
                );
                })
              );
            const achievementJourneyMeta = achievementMeta[achievementKey];
            const episodeNumber = formatJourneyEpisode(achievementJourneyMeta?.episode);
            const hasEpisodeMetadata = Boolean(episodeNumber || achievementJourneyMeta?.date);
            const isFirstEpisodeAchievement =
              !isFinalMastery && episodeNumber === "1";
            const showJourneyLabel =
              !isFinalMastery &&
              (isFirstEpisodeAchievement ||
                // Conquista da Jornada de Estreia leva sempre o selo, mesmo com o EP gravado pelo programa.
                (isJourneyAchievement && journeyLockActive));
            // Fora da Jornada continuam bloqueadas somente as conquistas
            // ainda não obtidas. Um registro manual publicado como completed
            // deve aparecer desbloqueado mesmo quando o bloqueio da Jornada está ativo.
            const isJourneyBlocked =
              journeyLockActive && !isJourneyAchievement && status !== "completed";
            const journeyVisible =
              journeyLockActive && isJourneyAchievement;
            const visuallyLocked =
              !journeyVisible && (isLocked || isJourneyBlocked);
            const imageCandidates = buildAchievementImageCandidates(
              gameSlug,
              achievement,
              state,
              index
            );
            const isSaved = savedAchievementTitle === achievement.title;

            return (
              <article
                id={`achievement-${achievementKey}`}
                key={achievement.id ?? achievement.title}
                tabIndex={-1}
                className={`relative border-l-2 border-b border-white/[0.06] transition duration-500 outline-none ${
                  highlightedAchievementId === achievementKey
                    ? "ring-2 ring-inset ring-red-400 bg-red-500/15 shadow-[0_0_35px_rgba(239,68,68,0.32)]"
                    : ""
                } ${
                  visuallyLocked
                    ? "border-l-white/10 achievement-row-bg--locked"
                    : isFinalMastery
                      ? "border-l-red-400/90 achievement-row-bg--mastery shadow-[0_0_32px_rgba(185,28,28,0.18)]"
                      : `${theme.rowBorder} ${theme.bg} ${theme.glow}`
                }`}
              >
                <div className="p-3 sm:p-4">
                  {/* Celular: ícone + texto na primeira linha; troféu (sob o ícone) + episódio e data na segunda. */}
                  <div className="grid grid-cols-[52px_minmax(0,1fr)_32px] items-start gap-x-3 gap-y-2 md:grid-cols-[52px_minmax(0,1fr)_48px_146px] md:items-center md:gap-x-2 md:gap-y-4">
                    <div
                      className={`h-[52px] w-[52px] overflow-hidden rounded-[10px] border bg-black/45 ${
                        visuallyLocked
                          ? "border-white/10"
                          : theme.border
                      }`}
                    >
                      {isJourneyBlocked ? (
                        <div className="relative h-full w-full">
                          <div className="absolute inset-0 scale-105 blur-[4px] opacity-75">
                            <AchievementImage
                              sources={imageCandidates}
                              fallback={rankTrophy[rank]}
                              locked={false}
                            />
                          </div>
                          <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                            <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black/70 text-sm shadow-[0_6px_18px_rgba(0,0,0,0.55)]">
                              🔒
                            </span>
                          </div>
                        </div>
                      ) : (
                        <AchievementImage
                          sources={imageCandidates}
                          fallback={rankTrophy[rank]}
                          locked={visuallyLocked}
                        />
                      )}
                    </div>

                    <div className={visuallyLocked ? "min-w-0 col-span-2 md:col-span-3" : "min-w-0"}>
                      <h3 className="text-sm font-black tracking-[-0.01em] text-white sm:text-[15px]">
                        {formatAchievementTitle(achievement.title)}
                      </h3>

                      <p className="mt-1 max-w-[760px] text-[12px] font-medium leading-[1.5] text-white/65 sm:text-[13px]">
                        {formatAchievementDescription(achievement.description) ||
                          "Descrição ainda não definida."}
                      </p>
                    </div>

                    {!visuallyLocked && (
                      <>
                        <div className="flex min-w-0 items-start justify-end md:items-center">
                          <img
                            src={homeImageSrc(trophyImagePath(rank))}
                            alt={rankLabel(rank)}
                            title={rankLabel(rank)}
                            aria-hidden="false"
                            className="h-8 w-8 shrink-0 object-contain md:h-11 md:w-11"
                          />
                        </div>

                        <div className={showJourneyLabel || hasEpisodeMetadata
                          ? "col-span-2 col-start-2 flex min-w-0 flex-row flex-wrap items-center justify-start gap-x-3 gap-y-1 text-left md:col-span-1 md:col-start-auto md:flex-col md:justify-center md:gap-1 md:text-center md:pl-1.5"
                          : "col-span-2 col-start-2 flex min-w-0 flex-col items-start justify-center gap-1 text-left md:col-span-1 md:col-start-auto md:items-end md:text-right"}>
                          {showJourneyLabel ? (
                            (() => {
                              const journeyDateValue =
                                props.journeyCompletionDate ||
                                achievementMeta[achievementKey]?.date ||
                                achievement.earnedDate ||
                                "";
                              const journeyDate = formatJourneyDate(journeyDateValue);

                              return (
                                <>
                                  <a
                                    href={youtubePlaylistUrl || undefined}
                                    target="_blank"
                                    rel="noreferrer"
                                    aria-label={`Abrir playlist da Jornada de Estreia de ${gameTitle}`}
                                    title={youtubePlaylistUrl ? "Abrir playlist do YouTube" : "Playlist do YouTube ainda não cadastrada"}
                                    className={`inline-flex max-w-full items-center justify-center gap-1 rounded-md border border-emerald-400/25 bg-emerald-400/[.07] px-2 py-1 text-center text-[9px] font-extrabold uppercase tracking-[0.01em] transition ${
                                      youtubePlaylistUrl
                                        ? "text-emerald-200 hover:border-emerald-300/45 hover:bg-emerald-400/[.12] hover:text-emerald-100"
                                        : "cursor-default text-emerald-200"
                                    }`}
                                    onClick={(event) => {
                                      if (!youtubePlaylistUrl) event.preventDefault();
                                    }}
                                  >
                                    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3 w-3 shrink-0 opacity-90" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                      <rect x="3" y="5" width="18" height="16" rx="2" />
                                      <path d="M16 3v4M8 3v4M3 10h18" />
                                    </svg>
                                    <span className="whitespace-nowrap leading-tight">JORNADA DE ESTREIA</span>
                                  </a>
                                  {journeyDate ? (
                                    <time dateTime={journeyDateValue} className="whitespace-nowrap text-[10px] font-semibold tabular-nums leading-tight text-white/65 md:w-full md:text-center">
                                      {journeyDate}
                                    </time>
                                  ) : null}
                                </>
                              );
                            })()
                          ) : (
                            (() => {
                              const meta = achievementMeta[achievementKey];
                              const episode = formatJourneyEpisode(meta?.episode);
                              const dateValue = meta?.date || achievement.earnedDate || "";
                              const date = formatJourneyDate(dateValue);
                              const liveUrl = String(meta?.liveUrl ?? "").trim();
                              const hasRecord = Boolean(episode || date || liveUrl);
                              const episodeLabel = episode ? `EPISÓDIO ${episode}` : "LIVE";

                              if (!hasRecord) return null;

                              return (
                                <div className="flex w-full min-w-0 flex-row flex-wrap items-center justify-start gap-x-3 gap-y-1 text-left md:flex-col md:justify-center md:gap-1 md:text-center md:pl-1.5">
                                  {liveUrl ? (
                                    <a
                                      href={liveUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      aria-label={episode ? `Abrir live do episódio ${episode} de ${gameTitle}` : `Abrir live da conquista ${achievement.title}`}
                                      title="Abrir live"
                                      className="inline-flex max-w-full items-center justify-center gap-1 rounded-md border border-sky-400/25 bg-sky-400/[.07] px-2.5 py-1 text-center text-[10px] font-extrabold uppercase tracking-[0.01em] text-sky-200 transition hover:border-sky-300/45 hover:bg-sky-400/[.12] hover:text-sky-100"
                                    >
                                      <span aria-hidden="true" className="text-sky-300">▶</span>
                                      <span className="whitespace-nowrap leading-tight">{episodeLabel}</span>
                                    </a>
                                  ) : episode ? (
                                    <span className="inline-flex max-w-full items-center justify-center gap-1 rounded-md border border-sky-400/25 bg-sky-400/[.07] px-2.5 py-1 text-center text-[10px] font-extrabold uppercase tracking-[0.01em] text-sky-200">
                                      <span aria-hidden="true" className="text-sky-300">▶</span>
                                      <span className="whitespace-nowrap leading-tight">{episodeLabel}</span>
                                    </span>
                                  ) : null}
                                  {date ? (
                                    <time dateTime={dateValue} className="whitespace-nowrap text-center text-[10px] font-semibold tabular-nums leading-tight text-white/65">
                                      {date}
                                    </time>
                                  ) : null}
                                </div>
                              );
                            })()
                          )}
                        </div>
                      </>
                    )}
                                    </div>
                  {isEditMode && !isFinalMastery && (
                    <div className="mt-6 rounded-[22px] border border-white/10 bg-black/25 p-4">
                      {achievement.isCustom === true && (
                        <div className="mb-4 grid gap-4 lg:grid-cols-2">
                          <label className="block">
                            <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                              Nome da conquista
                            </span>

                            <input
                              value={achievement.title}
                              onChange={(event) =>
                                updateCustomAchievement(
                                  achievement.id ?? "",
                                  "title",
                                  event.target.value
                                )
                              }
                              className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
                            />
                          </label>

                          <label className="block">
                            <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                              Descrição
                            </span>

                            <input
                              value={achievement.description}
                              onChange={(event) =>
                                updateCustomAchievement(
                                  achievement.id ?? "",
                                  "description",
                                  event.target.value
                                )
                              }
                              className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
                            />
                          </label>
                        </div>
                      )}

                      <div className="grid gap-4 lg:grid-cols-[0.9fr_0.9fr_1.5fr_auto]">
                        <label className="block">
                          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                            Status
                          </span>

                          <select
                            value={state.status}
                            onChange={(event) =>
                              updateAchievementState(achievement.title, {
                                status: event.target.value as AchievementStatus,
                              })
                            }
                            className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
                          >
                            {STATUS_OPTIONS.map((statusOption) => (
                              <option
                                key={statusOption.value}
                                value={statusOption.value}
                              >
                                {statusOption.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block">
                          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                            Rank
                          </span>

                          <select
                            value={state.rank}
                            onChange={(event) =>
                              updateAchievementState(achievement.title, {
                                rank: event.target.value as Rank,
                              })
                            }
                            className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
                          >
                            {RANK_OPTIONS.map((rankOption) => (
                              <option key={rankOption} value={rankOption}>
                                    {rankLabel(rankOption)}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block">
                          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/35">
                            Imagem
                          </span>

                          <input
                            value={state.image ?? ""}
                            onChange={(event) =>
                              updateAchievementState(achievement.title, {
                                image: event.target.value,
                              })
                            }
                            placeholder={buildAutoImagePath(
                              gameSlug,
                              achievement.title
                            )}
                            className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-red-500/50"
                          />
                        </label>

                        <div className="flex items-end gap-2">
                          <button
                            type="button"
                            onClick={() => confirmAchievement(achievement.title)}
                            className="rounded-xl border border-red-500/35 bg-red-500/15 px-5 py-3 text-sm font-black text-red-100 transition hover:bg-red-500/25"
                          >
                            {isSaved ? "Salvo" : "Confirmar"}
                          </button>

                          <button
                            type="button"
                            onClick={() => void removeAchievement(achievement)}
                            className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm font-black text-white/45 transition hover:border-red-500/35 hover:bg-red-500/10 hover:text-red-200"
                          >
                            Remover
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })
        ) : (
          <div className="p-8 text-sm text-white/45">
            {achievementSearch.trim()
              ? `Nenhuma conquista encontrada para "${achievementSearch}".`
              : "Nenhuma conquista cadastrada ainda."}
          </div>
        )}
      </div>
    </section>
  );
}