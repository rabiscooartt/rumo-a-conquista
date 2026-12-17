import { isBlankAchievement } from "@/lib/blankAchievement";
import { revalidateTag } from "next/cache";
import { rejectUnlessAdmin, requireAdminActor } from "@/lib/admin-guard";
import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import {
  loadBacklogOrders,
  readBacklogPosition,
  saveGameWithBacklogPosition,
} from "@/lib/backlogOrder";
import { HOME_CATALOG_CACHE_TAG } from "@/lib/homeInitialData";
import { isImmutableImageName, stripImageVersion } from "@/lib/images/naming";
import { games as legacyGames } from "@/data/games";
import { supabaseLifecycleRpc } from "@/lib/images/lifecycle/tracked";
import { auditedGameSave, type GameWritePlan, type ScopeGame } from "@/lib/images/lifecycle/referenceSync";
import { lifecycleErrorResponse } from "@/lib/images/lifecycle/httpErrors";

type IncomingAchievement = {
  id?: string;
  title?: string;
  description?: string;
  trophy?: string;
  icon?: string;
  rank?: string;
  difficulty?: string;
  status?: string;
  earnedDate?: string;
  image?: string;
  source?: "manual" | "exophase" | "playstation" | "steam" | "xbox";
  externalId?: string;
  officialImage?: string;
  isCustom?: boolean;
  isHidden?: boolean;
  hidden?: boolean;
  /** Exige jogo online (fica fora da Maestria na versão não oficial). */
  isOnline?: boolean;
  /** Conquista secreta: o nome não aparece no modo sem spoiler. */
  isSecret?: boolean;
  /** Perdível: some se o jogador avançar sem fazê-la (aviso da Jornada de Estreia). */
  isMissable?: boolean;
};

const OWNER_KEY = "default";
const VALID_RANKS = new Set(["Bronze", "Prata", "Ouro", "Diamante"]);
const VALID_STATUSES = new Set(["locked", "progress", "completed"]);

function normalizeText(value: unknown, fallback = "") {
  if (typeof value !== "string" && typeof value !== "number") return fallback;

  return String(value)
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

function normalizeDisplayText(value: unknown, fallback = "") {
  if (typeof value !== "string" && typeof value !== "number") return fallback;

  return String(value)
    .trim()
    .replace(/\s+/g, " ");
}

function describeSaveError(error: unknown, fallback: string) {
  if (error instanceof Error && error.message.trim()) return error.message.trim();

  if (error && typeof error === "object") {
    const record = error as {
      message?: unknown;
      code?: unknown;
      details?: unknown;
      hint?: unknown;
    };
    const message = typeof record.message === "string" ? record.message.trim() : "";
    const code = typeof record.code === "string" ? record.code.trim() : "";
    const details = typeof record.details === "string" ? record.details.trim() : "";
    const hint = typeof record.hint === "string" ? record.hint.trim() : "";
    const parts = [message, code ? `Código: ${code}` : "", details, hint].filter(Boolean);
    if (parts.length) return parts.join(" — ");
  }

  return fallback;
}

function normalizeTitle(value?: string) {
  return normalizeText(value)
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeAchievementFilename(value: string) {
  // "01-titulo.<hash>.webp" (envio otimizado) e "01-titulo.png" (legado) são a mesma conquista.
  return stripImageVersion(String(value || ""))
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/^\d+[-_\s]*/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function recoverStoredAchievementImages(
  client: ReturnType<typeof createAdminSupabaseClient>,
  gameSlug: string,
  achievements: IncomingAchievement[]
) {
  try {
    const { data: files, error } = await client.storage
      .from("achievement-art")
      .list(`games/${gameSlug}/achievements`, {
        limit: 1000,
        sortBy: { column: "name", order: "asc" },
      });

    if (error || !files) {
      if (error) {
        console.warn("[Achievement Art Recovery]", error.message);
      }
      return;
    }

    // A versão WebP otimizada vem antes do arquivo legado da mesma conquista.
    const candidates = [...files]
      .sort((left, right) => Number(isImmutableImageName(right.name)) - Number(isImmutableImageName(left.name)))
      .filter((file) => typeof file.name === "string" && file.name.trim())
      .map((file) => ({
        name: file.name.trim(),
        key: normalizeAchievementFilename(file.name),
        number: Number(
          (file.name.match(/^(\d+)[-_\s]/) ?? [])[1] || 0
        ),
      }));

    for (let index = 0; index < achievements.length; index += 1) {
      const achievement = achievements[index];
      const currentImage = achievement.image?.trim() || "";
      const looksLikeLocalPreparedImage =
        currentImage.startsWith(
          `/images/games/${gameSlug}/achievements/`
        );
      if (currentImage && !looksLikeLocalPreparedImage) continue;

      const key = normalizeAchievementFilename(achievement.title || "");
      if (!key) continue;

      const numbered = candidates.find(
        (file) => file.number === index + 1 && file.key === key
      );
      const direct = candidates.find((file) => file.key === key);
      const match = numbered ?? direct;

      if (!match) continue;

      const storagePath = `games/${gameSlug}/achievements/${match.name}`;
      const { data } = client.storage
        .from("achievement-art")
        .getPublicUrl(storagePath);

      if (data?.publicUrl) {
        achievement.image = data.publicUrl;
      }
    }
  } catch (error) {
    console.warn("[Achievement Art Recovery] Falha:", error);
  }
}


function normalizeSlug(value?: string) {
  return value?.trim() || "";
}

function normalizeNumber(value: unknown, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizeRank(value?: string) {
  return value && VALID_RANKS.has(value) ? value : "Bronze";
}

function normalizeStatus(value?: string) {
  return value && VALID_STATUSES.has(value) ? value : "locked";
}

function legacyIdFor(achievement: IncomingAchievement, index: number) {
  return (
    achievement.id?.trim() ||
    `legacy-${index}-${achievement.title?.trim() || "sem-titulo"}`
  );
}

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
  is_online: boolean;
  is_secret: boolean;
  is_missable: boolean;
  source: string | null;
  external_id: string | null;
  official_image: string | null;
};

type DatabaseAchievementProgressRow = {
  achievement_id: string;
  owner_key: string;
  status: string;
  earned_at: string | null;
  rank_override: string | null;
  image_override: string | null;
};

type FirstJourneyAchievementMeta = {
  episode?: string;
  date?: string;
  liveUrl?: string;
};

type FirstJourneyState = {
  status?: "not_started" | "in_progress" | "completed";
  startedAt?: string;
  completedAt?: string;
  achievementIds?: string[];
  achievementMeta?: Record<string, FirstJourneyAchievementMeta>;
};

type GamePayload = {
  action?: "review" | "final-mastery" | "emblem";
  slug?: string;
  /** Confirms the review editor still belongs to the game being saved. */
  reviewOwnerSlug?: string;
  title?: string;
  subtitle?: string;
  status?: string;
  progress?: number;
  hours?: string | number;
  currentObjective?: string;
  objective?: string;
  image?: string;
  cardImage?: string;
  platform?: string;
  finalBadge?: unknown;
  emblem?: unknown;
  trophies?: unknown;
  review?: unknown;
  firstJourney?: FirstJourneyState;
  youtubePlaylistUrl?: string;
  youtubeFirstLiveUrl?: string;
  youtubeFirstLiveEpisode?: string;
  manualTotalPlayedMinutes?: number | null;
  /** Versão do jogo ("unofficial" = jogo pirata). Só é gravada quando vem no pedido. */
  achievementVersion?: string;
  /** Enviado só quando a posição na fila da Próxima Maestria muda. */
  backlogPosition?: number;
  achievementsList?: IncomingAchievement[];
  isHidden?: boolean;
  isDeleted?: boolean;
};

function normalizeFirstJourney(
  value?: FirstJourneyState
): FirstJourneyState | null {
  if (!value || !["not_started", "in_progress", "completed"].includes(String(value.status))) {
    return null;
  }

  const achievementIds = Array.isArray(value.achievementIds)
    ? value.achievementIds
        .map((item) => String(item).trim())
        .filter(Boolean)
    : undefined;

  const achievementMeta =
    value.achievementMeta &&
    typeof value.achievementMeta === "object" &&
    !Array.isArray(value.achievementMeta)
      ? Object.fromEntries(
          Object.entries(value.achievementMeta as Record<string, unknown>).map(
            ([id, rawMeta]) => {
              const meta =
                rawMeta && typeof rawMeta === "object" && !Array.isArray(rawMeta)
                  ? (rawMeta as Record<string, unknown>)
                  : {};

              return [
                String(id).trim(),
                {
                  ...(typeof meta.episode === "string" && meta.episode.trim()
                    ? { episode: meta.episode.trim() }
                    : {}),
                  ...(typeof meta.date === "string" && meta.date.trim()
                    ? { date: meta.date.trim() }
                    : {}),
                  ...(typeof meta.liveUrl === "string" && meta.liveUrl.trim()
                    ? { liveUrl: meta.liveUrl.trim() }
                    : {}),
                },
              ] as const;
            }
          )
        )
      : undefined;

  return {
    status: value.status as FirstJourneyState["status"],
    ...(typeof value.startedAt === "string" && /^d{4}-d{2}-d{2}$/.test(value.startedAt.trim())
      ? { startedAt: value.startedAt.trim() }
      : {}),
    completedAt:
      typeof value.completedAt === "string" && value.completedAt.trim()
        ? value.completedAt.trim()
        : undefined,
    ...(achievementIds ? { achievementIds } : {}),
    ...(achievementMeta ? { achievementMeta } : {}),
  };
}

function withFirstJourneyInReview(
  review: unknown,
  firstJourney?: FirstJourneyState
) {
  const normalized = normalizeFirstJourney(firstJourney);
  if (!normalized) return review ?? null;

  if (review && typeof review === "object" && !Array.isArray(review)) {
    return {
      ...(review as Record<string, unknown>),
      __firstJourney: normalized,
    };
  }

  return {
    __firstJourney: normalized,
    value: review ?? null,
  };
}

function withYoutubePlaylistInReview(
  review: unknown,
  youtubePlaylistUrl?: string
) {
  if (youtubePlaylistUrl === undefined) {
    return review ?? null;
  }

  const normalizedUrl = String(youtubePlaylistUrl).trim();

  if (review && typeof review === "object" && !Array.isArray(review)) {
    const next = {
      ...(review as Record<string, unknown>),
    };

    if (normalizedUrl) {
      next.__youtubePlaylistUrl = normalizedUrl;
    } else {
      delete next.__youtubePlaylistUrl;
    }

    return Object.keys(next).length > 0 ? next : null;
  }

  if (!normalizedUrl) {
    return review ?? null;
  }

  return {
    __youtubePlaylistUrl: normalizedUrl,
    value: review ?? null,
  };
}

function extractYoutubePlaylistUrl(review: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return "";
  }

  const value = (review as Record<string, unknown>).__youtubePlaylistUrl;
  return typeof value === "string" ? value.trim() : "";
}

function withYoutubeFirstLiveEpisodeInReview(
  review: unknown,
  youtubeFirstLiveEpisode?: string
) {
  if (youtubeFirstLiveEpisode === undefined) {
    return review ?? null;
  }

  const normalizedEpisode = String(youtubeFirstLiveEpisode).trim();

  if (review && typeof review === "object" && !Array.isArray(review)) {
    const next = {
      ...(review as Record<string, unknown>),
    };

    if (normalizedEpisode) {
      next.__youtubeFirstLiveEpisode = normalizedEpisode;
    } else {
      delete next.__youtubeFirstLiveEpisode;
    }

    return Object.keys(next).length > 0 ? next : null;
  }

  if (!normalizedEpisode) {
    return review ?? null;
  }

  return {
    __youtubeFirstLiveEpisode: normalizedEpisode,
    value: review ?? null,
  };
}

function extractYoutubeFirstLiveEpisode(review: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return "";
  }

  const value = (review as Record<string, unknown>).__youtubeFirstLiveEpisode;
  return typeof value === "string" ? value.trim() : "";
}

function withYoutubeFirstLiveInReview(
  review: unknown,
  youtubeFirstLiveUrl?: string
) {
  if (youtubeFirstLiveUrl === undefined) {
    return review ?? null;
  }

  const normalizedUrl = String(youtubeFirstLiveUrl).trim();

  if (review && typeof review === "object" && !Array.isArray(review)) {
    const next = {
      ...(review as Record<string, unknown>),
    };

    if (normalizedUrl) {
      next.__youtubeFirstLiveUrl = normalizedUrl;
    } else {
      delete next.__youtubeFirstLiveUrl;
    }

    return Object.keys(next).length > 0 ? next : null;
  }

  if (!normalizedUrl) {
    return review ?? null;
  }

  return {
    __youtubeFirstLiveUrl: normalizedUrl,
    value: review ?? null,
  };
}

function extractYoutubeFirstLiveUrl(review: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return "";
  }

  const value = (review as Record<string, unknown>).__youtubeFirstLiveUrl;
  return typeof value === "string" ? value.trim() : "";
}

function extractFirstJourney(review: unknown): FirstJourneyState | undefined {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return undefined;
  }

  const value = (review as Record<string, unknown>).__firstJourney;
  return normalizeFirstJourney(
    value && typeof value === "object"
      ? (value as FirstJourneyState)
      : undefined
  ) ?? undefined;
}

/** O review que chega do Admin pode não trazer o Planejamento de Maestria: mantém o do banco. */
function withPreservedMasteryPlan(review: unknown, existingReview: unknown) {
  if (!review || typeof review !== "object" || Array.isArray(review)) return review;
  if ("__masteryPlan" in (review as Record<string, unknown>)) return review;
  const existingPlan =
    existingReview && typeof existingReview === "object" && !Array.isArray(existingReview)
      ? (existingReview as Record<string, unknown>).__masteryPlan
      : undefined;
  return existingPlan === undefined ? review : { ...(review as Record<string, unknown>), __masteryPlan: existingPlan };
}

const ACHIEVEMENTS_CLEARED_REVIEW_KEY = "__achievementsListExplicitlyCleared";

function withAchievementsListClearState(
  review: unknown,
  achievementsList: IncomingAchievement[] | undefined
) {
  if (!Array.isArray(achievementsList)) return review ?? null;

  const next: Record<string, unknown> =
    review && typeof review === "object" && !Array.isArray(review)
      ? { ...(review as Record<string, unknown>) }
      : review === null || review === undefined
        ? {}
        : { value: review };

  if (achievementsList.length === 0) {
    next[ACHIEVEMENTS_CLEARED_REVIEW_KEY] = true;
  } else {
    delete next[ACHIEVEMENTS_CLEARED_REVIEW_KEY];
  }

  return Object.keys(next).length > 0 ? next : null;
}

function buildGameData(game: GamePayload) {
  const slug = normalizeSlug(game.slug);

  const manualTimeProvided = Object.prototype.hasOwnProperty.call(
    game,
    "manualTotalPlayedMinutes"
  );

  const manualTotalPlayedMinutes =
    game.manualTotalPlayedMinutes === null ||
    game.manualTotalPlayedMinutes === undefined
      ? null
      : Math.max(
          0,
          Math.round(
            normalizeNumber(game.manualTotalPlayedMinutes, 0)
          )
        );

  return {
    slug,
    title: normalizeDisplayText(game.title, "Jogo sem nome"),
    subtitle: normalizeText(game.subtitle),
    status: normalizeText(game.status, "progress"),
    progress: Math.min(
      100,
      Math.max(0, Math.round(normalizeNumber(game.progress, 0)))
    ),
    hours:
      typeof game.hours === "number"
        ? String(game.hours)
        : normalizeText(game.hours, "0h"),
    current_objective: normalizeText(
      game.currentObjective ?? game.objective
    ),
    image: normalizeText(game.image),
    card_image: normalizeText(game.cardImage),
    platform: typeof game.platform === "string" ? game.platform.trim() || "Steam" : "Steam",
    final_badge: game.finalBadge ?? null,
    emblem: game.emblem ?? null,
    trophies: game.trophies ?? null,
    review: withYoutubeFirstLiveEpisodeInReview(
      withYoutubeFirstLiveInReview(
        withYoutubePlaylistInReview(
          withFirstJourneyInReview(game.review, game.firstJourney),
          game.youtubePlaylistUrl
        ),
        game.youtubeFirstLiveUrl
      ),
      game.youtubeFirstLiveEpisode
    ),
    ...(manualTimeProvided
      ? { manual_total_played_minutes: manualTotalPlayedMinutes }
      : {}),
    // Sem o campo (ou com valor inválido), mantém a versão já gravada (o agente também a altera).
    ...(game.achievementVersion === "official" || game.achievementVersion === "unofficial"
      ? { achievement_version: game.achievementVersion }
      : {}),
    is_hidden: game.isHidden === true,
    is_deleted: game.isDeleted === true,
    updated_at: new Date().toISOString(),
  };
}

function buildAchievementDefinition(
  achievement: IncomingAchievement,
  index: number,
  gameSlug: string,
  existing?: Pick<DatabaseAchievementRow, "is_online" | "is_secret" | "is_missable">
) {
  const legacyId = legacyIdFor(achievement, index);
  const title = normalizeText(
    achievement.title,
    `Conquista ${index + 1}`
  );

  return {
    game_slug: gameSlug,
    legacy_id: legacyId,
    title: normalizeDisplayText(achievement.title, `Conquista ${index + 1}`),
    description: normalizeDisplayText(achievement.description),
    trophy: normalizeText(achievement.trophy ?? achievement.icon, ""),
    rank: normalizeRank(achievement.rank || achievement.difficulty),
    image: normalizeDisplayText(achievement.image),
    source: normalizeDisplayText(achievement.source, "manual"),
    external_id: normalizeDisplayText(achievement.externalId) || null,
    official_image: normalizeDisplayText(achievement.officialImage) || null,
    sort_order: index,
    is_custom: achievement.isCustom === true,
    is_hidden:
      achievement.isHidden === true || achievement.hidden === true,
    // Sem o campo no payload (outras telas), mantém o valor já gravado.
    is_online:
      typeof achievement.isOnline === "boolean" ? achievement.isOnline : existing?.is_online === true,
    is_secret:
      typeof achievement.isSecret === "boolean" ? achievement.isSecret : existing?.is_secret === true,
    is_missable:
      typeof achievement.isMissable === "boolean" ? achievement.isMissable : existing?.is_missable === true,
  };
}

function buildAchievementProgress(
  achievement: IncomingAchievement,
  index: number,
  idByLegacyId: Map<string, string>
) {
  return {
    achievement_id:
      idByLegacyId.get(legacyIdFor(achievement, index)) ?? "",
    owner_key: OWNER_KEY,
    status: normalizeStatus(achievement.status),
    earned_at: normalizeDisplayText(achievement.earnedDate) || null,
    rank_override: normalizeRank(
      achievement.rank || achievement.difficulty
    ),
    image_override: normalizeDisplayText(achievement.image) || null,
  };
}

type PreparedAchievements = {
  idsToDelete: string[];
  uniqueIncoming: IncomingAchievement[];
  definitions: ReturnType<typeof buildAchievementDefinition>[];
} | null;

// Calcula tudo o que a sincronização vai gravar SEM gravar nada, para que a auditoria das imagens
// registre a intenção antes da primeira escrita (Etapa 5.1). Só lê o banco e lista o Storage.
async function prepareAchievements(
  client: ReturnType<typeof createAdminSupabaseClient>,
  gameSlug: string,
  achievements: IncomingAchievement[] | undefined
): Promise<PreparedAchievements> {
  // No editor envia a lista completa. Uma chamada com lista vazia significa
  // que o jogo ficou sem conquistas e, portanto, os registros antigos devem sair.
  if (!Array.isArray(achievements)) {
    return null;
  }

  // Regra: um jogo pode ter somente uma conquista por nome normalizado.
  const uniqueIncoming: IncomingAchievement[] = [];
  const seenTitles = new Set<string>();

  for (const achievement of achievements) {
    if (isBlankAchievement(achievement)) continue;
    const title = String(
      achievement.title?.trim() || "Conquista"
    ).trim();
    const titleKey = normalizeTitle(title);

    if (!titleKey || seenTitles.has(titleKey)) {
      continue;
    }

    seenTitles.add(titleKey);
    uniqueIncoming.push({
      ...achievement,
      title,
    });
  }

  // Primeiro buscamos os registros atuais para saber exatamente o que precisa
  // ser mantido, atualizado ou excluído.
  const { data: existingData, error: existingError } = await client
    .from("achievements")
    .select(
      "id, game_slug, legacy_id, title, description, trophy, rank, image, sort_order, is_custom, is_hidden, is_online, is_secret, is_missable, source, external_id, official_image"
    )
    .eq("game_slug", gameSlug)
    .order("sort_order", { ascending: true });

  if (existingError) throw existingError;

  const existingRows = (existingData ?? []) as DatabaseAchievementRow[];

  // Para cada nome, escolhemos o registro que o payload atual realmente
  // representa. Isso evita manter uma duplicata antiga só porque ela aparece
  // primeiro no banco.
  const existingByTitle = new Map<
    string,
    DatabaseAchievementRow[]
  >();

  for (const row of existingRows) {
    const key = normalizeTitle(row.title);
    if (!key) continue;

    const bucket = existingByTitle.get(key) ?? [];
    bucket.push(row);
    existingByTitle.set(key, bucket);
  }

  const incomingLegacyByTitle = new Map<string, string>();

  uniqueIncoming.forEach((achievement, index) => {
    incomingLegacyByTitle.set(
      normalizeTitle(achievement.title),
      legacyIdFor(achievement, index)
    );
  });

  const idsToDelete = new Set<string>();

  // Remove duplicatas físicas existentes. Mantemos a linha que corresponde ao
  // id/legacy_id enviado pelo editor; se não houver correspondência, mantemos
  // a primeira linha.
  for (const [titleKey, rows] of existingByTitle) {
    if (rows.length <= 1) continue;

    const desiredLegacyId = incomingLegacyByTitle.get(titleKey);
    const keeper =
      rows.find(
        (row) =>
          desiredLegacyId !== undefined &&
          row.legacy_id === desiredLegacyId
      ) ?? rows[0];

    for (const row of rows) {
      if (row.id !== keeper.id) {
        idsToDelete.add(row.id);
      }
    }
  }

  // Qualquer registro que não esteja mais presente no payload completo do
  // editor foi removido da lista atual. Para o editor de jogos isso vale para
  // conquistas customizadas e oficiais: se o usuário removeu, sai do banco.
  const incomingKeys = new Set(
    uniqueIncoming.map((achievement, index) =>
      legacyIdFor(achievement, index)
    )
  );

  for (const row of existingRows) {
    // Escondida e em branco é lixo de rascunho: sai do banco no próximo salvamento.
    if (row.is_hidden && isBlankAchievement(row)) {
      idsToDelete.add(row.id);
      continue;
    }

    if (row.is_hidden && !incomingKeys.has(row.legacy_id)) {
      // Conquistas ocultas não são carregadas no payload administrativo normal.
      // Preservamos a linha para que uma edição de outra conquista não a apague.
      continue;
    }

    if (!incomingKeys.has(row.legacy_id)) {
      idsToDelete.add(row.id);
    }
  }

  // Recupera artes que já estão no bucket mesmo quando a preparação atual
  // não trouxe a URL. Isso evita apagar a arte em uma republicação.
  await recoverStoredAchievementImages(client, gameSlug, uniqueIncoming);

  // Agora salvamos somente o conjunto único e atualizado.
  const definitions = uniqueIncoming.map((achievement, index) =>
    buildAchievementDefinition(
      achievement,
      index,
      gameSlug,
      existingRows.find((row) => row.legacy_id === legacyIdFor(achievement, index))
    )
  );

  return { idsToDelete: [...idsToDelete], uniqueIncoming, definitions };
}

/** O que a sincronização das conquistas grava, para a auditoria das imagens. */
function achievementsWritePlan(prepared: PreparedAchievements): GameWritePlan {
  if (!prepared) return {};
  return {
    deleteAchievementIds: prepared.idsToDelete,
    upsertAchievements: prepared.definitions.map((definition) => ({
      legacy_id: definition.legacy_id,
      image: definition.image,
      official_image: definition.official_image,
    })),
    upsertProgress: prepared.definitions.length === 0 ? [] : prepared.uniqueIncoming.map((achievement, index) => ({
      legacy_id: legacyIdFor(achievement, index),
      owner_key: OWNER_KEY,
      image_override: normalizeDisplayText(achievement.image) || null,
    })),
  };
}

/** Colunas do jogo que podem guardar imagem, como serão gravadas. */
function gameImageColumns(game: Record<string, unknown>): ScopeGame {
  const picked: ScopeGame = {};
  for (const column of ["image", "card_image", "final_badge", "emblem", "trophies", "review"] as const) {
    if (column in game) (picked as Record<string, unknown>)[column] = game[column];
  }
  return picked;
}

class GameNotFoundError extends Error {}

async function syncAchievements(
  client: ReturnType<typeof createAdminSupabaseClient>,
  prepared: PreparedAchievements
) {
  if (!prepared) {
    return { saved: [], progress: [] };
  }
  const { idsToDelete, uniqueIncoming, definitions } = prepared;

  if (idsToDelete.length > 0) {
    const ids = [...idsToDelete];

    const { error: progressDeleteError } = await client
      .from("achievement_progress")
      .delete()
      .in("achievement_id", ids);

    if (progressDeleteError) throw progressDeleteError;

    const { error: achievementsDeleteError } = await client
      .from("achievements")
      .delete()
      .in("id", ids);

    if (achievementsDeleteError) throw achievementsDeleteError;
  }

  if (definitions.length === 0) {
    return { saved: [], progress: [] };
  }

  const { data: saved, error: definitionsError } = await client
    .from("achievements")
    .upsert(definitions, {
      onConflict: "game_slug,legacy_id",
    })
    .select(
      "id, game_slug, legacy_id, title, description, trophy, rank, image, sort_order, is_custom, is_hidden, source, external_id, official_image"
    );

  if (definitionsError || !saved) {
    throw (
      definitionsError ||
      new Error("Não foi possível salvar as definições.")
    );
  }

  const savedRows = saved as DatabaseAchievementRow[];
  const idByLegacyId = new Map(
    savedRows.map((achievement) => [
      achievement.legacy_id,
      achievement.id,
    ])
  );

  const progress = uniqueIncoming.map((achievement, index) =>
    buildAchievementProgress(achievement, index, idByLegacyId)
  );

  if (progress.some((item) => !item.achievement_id)) {
    throw new Error(
      "Não foi possível vincular o progresso às conquistas."
    );
  }

  const { data: savedProgress, error: progressError } = await client
    .from("achievement_progress")
    .upsert(progress, {
      onConflict: "owner_key,achievement_id",
    })
    .select(
      "achievement_id, owner_key, status, earned_at, rank_override, image_override"
    );

  if (progressError) throw progressError;

  return {
    saved: savedRows,
    progress:
      (savedProgress ?? []) as DatabaseAchievementProgressRow[],
  };
}

function normalizeAchievementFromDatabase(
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
    image:
      progress?.image_override || achievement.image || "",
    isCustom: achievement.is_custom,
    isHidden: achievement.is_hidden,
    isOnline: achievement.is_online === true,
    isSecret: achievement.is_secret === true,
    isMissable: achievement.is_missable === true,
    source: achievement.source ?? "manual",
    externalId: achievement.external_id ?? undefined,
    officialImage:
      achievement.official_image ?? undefined,
    isExophase:
      String(achievement.source ?? "").trim().toLowerCase() === "exophase",
  };
}

async function fetchEnrichedGame(
  client: ReturnType<typeof createAdminSupabaseClient>,
  slug: string
) {
  const { data: game, error: gameError } = await client
    .from("games")
    .select(
      `
      id,
      slug,
      title,
      subtitle,
      status,
      progress,
      hours,
      current_objective,
      image,
      card_image,
      platform,
      final_badge,
      emblem,
      trophies,
      review,
      is_hidden,
      is_deleted,
      created_at,
      updated_at
      `
    )
    .eq("slug", slug)
    .single();

  if (gameError) throw gameError;

  const { data: achievements, error: achievementsError } =
    await client
      .from("achievements")
      .select(
        `
        id,
        game_slug,
        legacy_id,
        title,
        description,
        trophy,
        rank,
        image,
        sort_order,
        is_custom,
        is_hidden,
        is_online,
        is_secret,
        is_missable,
        source,
        external_id,
        official_image
        `
      )
      .eq("game_slug", slug)
      .order("sort_order", { ascending: true });

  if (achievementsError) throw achievementsError;

  const achievementRows =
    (achievements ?? []) as DatabaseAchievementRow[];
  const achievementIds = achievementRows.map(
    (achievement) => achievement.id
  );

  let progressRows: DatabaseAchievementProgressRow[] = [];

  if (achievementIds.length > 0) {
    const { data: progress, error: progressError } = await client
      .from("achievement_progress")
      .select(
        `
          achievement_id,
          owner_key,
          status,
          earned_at,
          rank_override,
          image_override
          `
      )
      .eq("owner_key", OWNER_KEY)
      .in("achievement_id", achievementIds);

    if (progressError) throw progressError;
    progressRows =
      (progress ?? []) as DatabaseAchievementProgressRow[];
  }

  const progressByAchievementId = new Map(
    progressRows.map((progress) => [
      progress.achievement_id,
      progress,
    ])
  );

  const backlogOrders = await loadBacklogOrders(client);

  return {
    ...game,
    backlog_order: backlogOrders.get(slug) ?? null,
    firstJourney: extractFirstJourney(game.review),
    youtubePlaylistUrl: extractYoutubePlaylistUrl(game.review),
    youtubeFirstLiveUrl: extractYoutubeFirstLiveUrl(game.review),
    youtubeFirstLiveEpisode: extractYoutubeFirstLiveEpisode(game.review),
    achievementsList: achievementRows.map((achievement) =>
      normalizeAchievementFromDatabase(
        achievement,
        progressByAchievementId.get(achievement.id)
      )
    ),
  };
}

/**
 * GET
 *
 * Retorna todos os jogos não excluídos junto com suas conquistas e o progresso
 * salvo no Supabase.
 */
export async function GET(request: NextRequest) {
  try {
    // O editor administrativo precisa carregar também conquistas ocultas para
    // permitir restaurá-las. O site público continua recebendo apenas visíveis.
    const includeHiddenAchievements =
      new URL(request.url).searchParams.get("includeHiddenAchievements") === "1";
    const client = createAdminSupabaseClient();

    const { data: games, error: gamesError } = await client
      .from("games")
      .select(
        `
        id,
        slug,
        title,
        subtitle,
        status,
        progress,
        hours,
        current_objective,
        image,
        card_image,
        final_badge,
        emblem,
        trophies,
        review,
        manual_total_played_minutes,
        achievement_version,
        is_hidden,
        is_deleted,
        created_at,
        updated_at
        `
      )
      .eq("is_deleted", false)
      .order("updated_at", { ascending: false });

    if (gamesError) throw gamesError;

    const gameRows = games ?? [];
    const reviewRepairOverrides = new Map<string, Record<string, unknown>>();

    // Reconcile older records that already have a published review but were
    // left in progress by an earlier version of the automatic-finalization flow.
    // Run only for the Admin's full editor load, and persist the canonical status.
    const reviewPublicationFinalizations = new Set<string>();
    if (includeHiddenAchievements) {
      const slugsToFinalize = gameRows
        .filter((game) => {
          const review =
            game.review &&
            typeof game.review === "object" &&
            !Array.isArray(game.review)
              ? (game.review as Record<string, unknown>)
              : {};
          const reviewStatus = normalizeText(review.status);
          const isPublishedReview = [
            "liberada",
            "publicada",
            "liberada / publicada",
          ].includes(reviewStatus);
          return isPublishedReview && normalizeText(game.status) !== "completed";
        })
        .map((game) => game.slug)
        .filter(Boolean);

      if (slugsToFinalize.length > 0) {
        const { data: finalizedRows, error: finalizationError } = await client
          .from("games")
          .update({
            status: "completed",
            updated_at: new Date().toISOString(),
          })
          .in("slug", slugsToFinalize)
          .select("slug, status");

        if (finalizationError) throw finalizationError;

        for (const row of finalizedRows ?? []) {
          if (normalizeText(row.status) === "completed") {
            reviewPublicationFinalizations.add(row.slug);
          }
        }

        if (reviewPublicationFinalizations.size !== slugsToFinalize.length) {
          throw new Error(
            "O Admin identificou reviews publicadas, mas o banco não confirmou a finalização de todos os jogos."
          );
        }

        console.info(
          "[Games API] Jogos finalizados por já possuírem review publicada:",
          [...reviewPublicationFinalizations]
        );
      }
    }

    // One-time data repair for a confirmed cross-game review overwrite.
    // Hogwarts has a valid original review in data/games.ts; if the database
    // contains Crisol's title/text under Hogwarts' slug, restore the original
    // fields while preserving private journey/YouTube/genre metadata.
    const hogwartsRow = gameRows.find((game) => game.slug === "howgarts-legacy");
    const hogwartsReview =
      hogwartsRow?.review &&
      typeof hogwartsRow.review === "object" &&
      !Array.isArray(hogwartsRow.review)
        ? (hogwartsRow.review as Record<string, unknown>)
        : {};
    const hogwartsReviewTitle = String(hogwartsReview.titulo ?? "").toLowerCase();
    const hogwartsReviewText = String(hogwartsReview.texto ?? "").toLowerCase();
    const reviewContainsForeignCrisolContent =
      hogwartsReviewTitle.includes("crisol") ||
      hogwartsReviewText.includes("crisol mistura terror em primeira pessoa");

    const legacyCatalog = legacyGames as unknown as Record<
      string,
      { review?: unknown }
    >;
    const originalHogwartsReview = legacyCatalog["howgarts-legacy"]?.review;

    if (
      reviewContainsForeignCrisolContent &&
      originalHogwartsReview &&
      typeof originalHogwartsReview === "object" &&
      !Array.isArray(originalHogwartsReview)
    ) {
      const preservedPrivateFields = Object.fromEntries(
        Object.entries(hogwartsReview).filter(([key]) => key.startsWith("__"))
      );
      const restoredReview = {
        ...(originalHogwartsReview as Record<string, unknown>),
        ...preservedPrivateFields,
      };
      const { data: repairedRow, error: repairError } = await client
        .from("games")
        .update({
          review: restoredReview,
          updated_at: new Date().toISOString(),
        })
        .eq("slug", "howgarts-legacy")
        .select("slug")
        .maybeSingle();

      if (repairError) throw repairError;
      if (repairedRow) {
        reviewRepairOverrides.set("howgarts-legacy", restoredReview);
        console.warn("[Games API] Review original de Hogwarts Legacy restaurada.");
      }
    }

    const gameSlugs = gameRows
      .map((game) => game.slug)
      .filter(Boolean);

    if (gameSlugs.length === 0) {
      return NextResponse.json({
        ok: true,
        games: [],
      });
    }

    let achievementsQuery = client
      .from("achievements")
      .select(
        `
        id,
        game_slug,
        legacy_id,
        title,
        description,
        trophy,
        rank,
        image,
        sort_order,
        is_custom,
        is_hidden,
        is_online,
        is_secret,
        is_missable,
        source,
        external_id,
        official_image
        `
      )
      .in("game_slug", gameSlugs);

    if (!includeHiddenAchievements) {
      achievementsQuery = achievementsQuery.eq("is_hidden", false);
    }

    const { data: achievements, error: achievementsError } =
      await achievementsQuery.order("sort_order", { ascending: true });

    if (achievementsError) throw achievementsError;

    const achievementRows =
      (achievements ?? []) as DatabaseAchievementRow[];
    const achievementIds = achievementRows.map(
      (achievement) => achievement.id
    );

    let progressRows: DatabaseAchievementProgressRow[] = [];

    if (achievementIds.length > 0) {
      const { data: progress, error: progressError } =
        await client
          .from("achievement_progress")
          .select(
            `
            achievement_id,
            owner_key,
            status,
            earned_at,
            rank_override,
            image_override
            `
          )
          .eq("owner_key", OWNER_KEY)
          .in("achievement_id", achievementIds);

      if (progressError) throw progressError;
      progressRows =
        (progress ?? []) as DatabaseAchievementProgressRow[];
    }

    const progressByAchievementId = new Map(
      progressRows.map((progress) => [
        progress.achievement_id,
        progress,
      ])
    );

    const achievementsByGameSlug = new Map<
      string,
      ReturnType<typeof normalizeAchievementFromDatabase>[]
    >();

    for (const achievement of achievementRows) {
      const current =
        achievementsByGameSlug.get(achievement.game_slug) ?? [];

      current.push(
        normalizeAchievementFromDatabase(
          achievement,
          progressByAchievementId.get(achievement.id)
        )
      );

      achievementsByGameSlug.set(
        achievement.game_slug,
        current
      );
    }

    const backlogOrders = await loadBacklogOrders(client);

    const enrichedGames = gameRows.map((game) => {
      const repairedReview = reviewRepairOverrides.get(game.slug);
      const review = repairedReview ?? game.review;
      return {
        ...game,
        backlog_order: backlogOrders.get(game.slug) ?? null,
        ...(reviewPublicationFinalizations.has(game.slug)
          ? { status: "completed" }
          : {}),
        review,
        firstJourney: extractFirstJourney(review),
        youtubePlaylistUrl: extractYoutubePlaylistUrl(review),
        youtubeFirstLiveUrl: extractYoutubeFirstLiveUrl(review),
        youtubeFirstLiveEpisode: extractYoutubeFirstLiveEpisode(review),
        achievementsList:
          achievementsByGameSlug.get(game.slug) ?? [],
      };
    });

    console.info(
      "[Games API] Jogos:",
      enrichedGames.length,
      "Conquistas:",
      achievementRows.length,
      "Progressos:",
      progressRows.length
    );

    return NextResponse.json({
      ok: true,
      games: enrichedGames,
    });
  } catch (error) {
    console.error("Erro carregando jogos:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Não foi possível carregar os jogos.",
      },
      { status: 500 }
    );
  }
}

/**
 * POST
 *
 * Cria/atualiza o jogo e, quando achievementsList estiver presente,
 * sincroniza também as definições e o progresso das conquistas.
 */
export async function POST(request: NextRequest) {
  // O ator da auditoria de imagens vem da sessão validada aqui, nunca do navegador.
  const session = await requireAdminActor(request);
  if (session.denied) return session.denied;

  try {
    const body = (await request.json()) as GamePayload;
    const slug = normalizeSlug(body.slug);

    if (!slug) {
      return NextResponse.json(
        { error: "O slug do jogo é obrigatório." },
        { status: 400 }
      );
    }

    const client = createAdminSupabaseClient();
    const rpc = supabaseLifecycleRpc(client);

    // Salvamentos direcionados: atualizam somente a Maestria ou o Emblema,
    // sem reconstruir o jogo inteiro nem sincronizar a lista de conquistas.
    if (body.action === "final-mastery") {
      const raw = body.finalBadge && typeof body.finalBadge === "object" && !Array.isArray(body.finalBadge)
        ? (body.finalBadge as Record<string, unknown>)
        : {};
      const finalBadge = {
        title: normalizeDisplayText(raw.title, "Maestria Final") || "Maestria Final",
        icon: normalizeDisplayText(raw.icon, "💎") || "💎",
        image: normalizeDisplayText(raw.image),
        description: normalizeDisplayText(raw.description),
      };

      const { data: achievementRows, error: achievementQueryError } = await client
        .from("achievements")
        .select("id, title, description")
        .eq("game_slug", slug);
      if (achievementQueryError) throw achievementQueryError;

      const duplicateIds = (achievementRows ?? [])
        .filter((row) =>
          normalizeDisplayText(row.title) === finalBadge.title &&
          normalizeDisplayText(row.description) === finalBadge.description
        )
        .map((row) => String(row.id))
        .filter(Boolean);

      let data: { final_badge: unknown };
      try {
        ({ result: data } = await auditedGameSave({
          rpc, client, slug, actor: session.actor,
          reason: `Maestria Final salva (${slug})`,
          plan: { game: { final_badge: finalBadge }, deleteAchievementIds: duplicateIds },
          write: async () => {
            const { data: saved, error } = await client
              .from("games")
              .update({ final_badge: finalBadge, updated_at: new Date().toISOString() })
              .eq("slug", slug)
              .select("final_badge")
              .maybeSingle();

            if (error) throw error;
            if (!saved) throw new GameNotFoundError();

            if (duplicateIds.length) {
              const { error: progressDeleteError } = await client
                .from("achievement_progress")
                .delete()
                .in("achievement_id", duplicateIds);
              if (progressDeleteError) throw progressDeleteError;

              const { error: achievementDeleteError } = await client
                .from("achievements")
                .delete()
                .in("id", duplicateIds);
              if (achievementDeleteError) throw achievementDeleteError;
            }
            return saved;
          },
        }));
      } catch (error) {
        if (error instanceof GameNotFoundError) {
          return NextResponse.json({ error: `Jogo não encontrado para salvar a Maestria Final (slug: ${slug}).` }, { status: 404 });
        }
        throw error;
      }

      // A página pública e a Início leem do cache: sem isso, a versão antiga fica até 1 minuto.
      revalidateTag(HOME_CATALOG_CACHE_TAG, { expire: 0 });
      return NextResponse.json({
        ok: true,
        finalBadge: data.final_badge ?? finalBadge,
        removedAchievementIds: duplicateIds,
      });
    }

    if (body.action === "emblem") {
      const raw = body.emblem && typeof body.emblem === "object" && !Array.isArray(body.emblem)
        ? (body.emblem as Record<string, unknown>)
        : {};
      const emblem = {
        ...raw,
        title: normalizeDisplayText(raw.title),
        image: normalizeDisplayText(raw.image),
        description: normalizeDisplayText(raw.description),
        tags: Array.isArray(raw.tags)
          ? raw.tags.map((tag) => normalizeDisplayText(tag)).filter(Boolean)
          : [],
        unlockedAt: normalizeDisplayText(raw.unlockedAt),
        unlockAchievement: normalizeDisplayText(raw.unlockAchievement),
        updatedAt: normalizeDisplayText(raw.updatedAt) || new Date().toISOString(),
        configured: true,
      };

      if (!emblem.title || !emblem.image) {
        return NextResponse.json({ error: "Informe o título e a imagem do emblema antes de salvar." }, { status: 400 });
      }

      let data: { emblem: unknown };
      try {
        ({ result: data } = await auditedGameSave({
          rpc, client, slug, actor: session.actor,
          reason: `Emblema salvo (${slug})`,
          plan: { game: { emblem } },
          write: async () => {
            const { data: saved, error } = await client
              .from("games")
              .update({ emblem, updated_at: new Date().toISOString() })
              .eq("slug", slug)
              .select("emblem")
              .maybeSingle();

            if (error) throw error;
            if (!saved) throw new GameNotFoundError();
            return saved;
          },
        }));
      } catch (error) {
        if (error instanceof GameNotFoundError) {
          return NextResponse.json({ error: `Jogo não encontrado para salvar o Emblema (slug: ${slug}).` }, { status: 404 });
        }
        throw error;
      }

      // A página pública e a Início leem do cache: sem isso, a versão antiga fica até 1 minuto.
      revalidateTag(HOME_CATALOG_CACHE_TAG, { expire: 0 });
      return NextResponse.json({ ok: true, emblem: data.emblem ?? emblem });
    }

    // Edição exclusiva da review: não reescreve dados do jogo nem sincroniza
    // conquistas. Isso mantém o salvamento de texto/nota independente do
    // tamanho e do estado da lista de conquistas.
    if (body.action === "review") {
      const reviewOwnerSlug = normalizeSlug(body.reviewOwnerSlug);
      if (reviewOwnerSlug && reviewOwnerSlug !== slug) {
        return NextResponse.json(
          { error: "A review pertence a outro jogo. O salvamento foi bloqueado." },
          { status: 409 }
        );
      }

      if (
        !body.review ||
        typeof body.review !== "object" ||
        Array.isArray(body.review)
      ) {
        return NextResponse.json(
          { error: "O conteúdo da review está vazio ou inválido." },
          { status: 400 }
        );
      }

      const { data: existingGame, error: existingGameError } = await client
        .from("games")
        .select("review")
        .eq("slug", slug)
        .maybeSingle();

      if (existingGameError) throw existingGameError;
      if (!existingGame) {
        return NextResponse.json(
          { error: "Jogo não encontrado para salvar a review." },
          { status: 404 }
        );
      }

      const currentReview =
        existingGame.review &&
        typeof existingGame.review === "object" &&
        !Array.isArray(existingGame.review)
          ? (existingGame.review as Record<string, unknown>)
          : {};
      const incomingReview = body.review as Record<string, unknown>;
      const mergedReview = { ...currentReview, ...incomingReview };

      const reviewGameUpdate: Record<string, unknown> = {
        review: mergedReview,
        updated_at: new Date().toISOString(),
      };

      // Persist the date of first publication so the Activity > Reviews
      // history doesn't mistake later game edits for the review's publish date.
      const normalizedReviewStatus = normalizeText(mergedReview.status);
      const isPublishedReview = [
        "liberada",
        "publicada",
        "liberada / publicada",
      ].includes(normalizedReviewStatus);
      const previousReviewStatus = normalizeText(currentReview.status);
      const wasPublishedReview = [
        "liberada",
        "publicada",
        "liberada / publicada",
      ].includes(previousReviewStatus);
      const hasStoredPublicationDate =
        typeof mergedReview.__reviewPublishedAt === "string" &&
        mergedReview.__reviewPublishedAt.trim().length > 0;
      if (isPublishedReview && !wasPublishedReview && !hasStoredPublicationDate) {
        mergedReview.__reviewPublishedAt = new Date().toISOString();
      }
      if (isPublishedReview) {
        reviewGameUpdate.status = "completed";
      } else if (typeof body.status === "string" && body.status.trim()) {
        reviewGameUpdate.status = normalizeText(body.status);
      }

      const { result: savedGame } = await auditedGameSave({
        rpc, client, slug, actor: session.actor,
        reason: `review salva (${slug})`,
        plan: { game: { review: mergedReview } },
        write: async () => {
          const { data: saved, error: saveReviewError } = await client
            .from("games")
            .update(reviewGameUpdate)
            .eq("slug", slug)
            .select("slug, status")
            .maybeSingle();

          if (saveReviewError) throw saveReviewError;
          return saved;
        },
      });
      if (!savedGame) {
        return NextResponse.json(
          { error: "O banco não confirmou o salvamento da review." },
          { status: 500 }
        );
      }

      // Publicar a review finaliza o jogo e pode tirá-lo da fila.
      revalidateTag(HOME_CATALOG_CACHE_TAG, { expire: 0 });

      return NextResponse.json({
        ok: true,
        slug,
        status: savedGame.status,
        review: mergedReview,
      });
    }

    // A Jornada de Estreia fica armazenada dentro de review para preservar o
    // schema atual. Quando outro módulo salva o jogo sem enviar firstJourney,
    // nunca devemos apagar esse estado por acidente.
    let existingReview: unknown = undefined;

    // Sempre lê o review atual: o Planejamento de Maestria (salvo à parte) não pode se perder.
    {
      const { data: existingGame, error: existingGameError } = await client
        .from("games")
        .select("review")
        .eq("slug", slug)
        .maybeSingle();

      if (existingGameError) throw existingGameError;
      existingReview = existingGame?.review;
    }

    const reviewForSave = withPreservedMasteryPlan(
      withAchievementsListClearState(
        body.review !== undefined ? body.review : existingReview,
        body.achievementsList
      ),
      existingReview
    );

    const game = buildGameData({
      ...body,
      review: reviewForSave,
    });

    const backlogPosition = body.backlogPosition !== undefined ? readBacklogPosition(body.backlogPosition) : undefined;
    if (backlogPosition !== undefined && (backlogPosition === null || game.status !== "planned")) {
      return NextResponse.json(
        { error: "A posição na fila vale somente para Próxima Maestria e deve ser um número inteiro positivo." },
        { status: 400 }
      );
    }

    const preparedAchievements = await prepareAchievements(client, slug, body.achievementsList);
    await auditedGameSave({
      rpc, client, slug, actor: session.actor,
      reason: `jogo salvo pelo editor (${slug})`,
      plan: { game: gameImageColumns(game), ...achievementsWritePlan(preparedAchievements) },
      write: async () => {
        if (backlogPosition !== undefined && backlogPosition !== null) {
          await saveGameWithBacklogPosition(client, game, backlogPosition);
        } else {
          const { error: gameError } = await client
            .from("games")
            .upsert(game, { onConflict: "slug" });

          if (gameError) throw gameError;
        }

        await syncAchievements(client, preparedAchievements);
      },
    });
    revalidateTag(HOME_CATALOG_CACHE_TAG, { expire: 0 });

    const enrichedGame = await fetchEnrichedGame(
      client,
      slug
    );

    return NextResponse.json({
      ok: true,
      game: enrichedGame,
    });
  } catch (error) {
    // Ciclo de vida: pendência, conflito ou referência inválida, com o que fazer.
    const lifecycle = lifecycleErrorResponse(error);
    if (lifecycle) return NextResponse.json(lifecycle.body, { status: lifecycle.status });
    console.error("Erro criando/salvando jogo:", error);

    return NextResponse.json(
      {
        error: describeSaveError(error, "Não foi possível salvar o jogo."),
      },
      { status: 500 }
    );
  }
}

/**
 * PUT
 *
 * Atualiza o jogo e, quando achievementsList estiver presente,
 * sincroniza também as definições e o progresso das conquistas.
 */
export async function PUT(request: NextRequest) {
  const session = await requireAdminActor(request);
  if (session.denied) return session.denied;

  try {
    const body = (await request.json()) as GamePayload;
    const slug = normalizeSlug(body.slug);

    if (!slug) {
      return NextResponse.json(
        { error: "O slug do jogo é obrigatório." },
        { status: 400 }
      );
    }

    const client = createAdminSupabaseClient();

    let existingReview: unknown = undefined;

    // Sempre lê o review atual: o Planejamento de Maestria (salvo à parte) não pode se perder.
    {
      const { data: existingGame, error: existingGameError } = await client
        .from("games")
        .select("review")
        .eq("slug", slug)
        .maybeSingle();

      if (existingGameError) throw existingGameError;
      existingReview = existingGame?.review;
    }

    const reviewForSave = withPreservedMasteryPlan(
      withAchievementsListClearState(
        body.review !== undefined ? body.review : existingReview,
        body.achievementsList
      ),
      existingReview
    );

    const updateData = buildGameData({
      ...body,
      review: reviewForSave,
    });

    delete (updateData as Partial<typeof updateData>).slug;

    const preparedAchievements = await prepareAchievements(client, slug, body.achievementsList);
    await auditedGameSave({
      rpc: supabaseLifecycleRpc(client), client, slug, actor: session.actor,
      reason: `jogo atualizado (${slug})`,
      // update num jogo inexistente não grava a linha: o plano só inclui o jogo se ele existe.
      plan: (before) => ({
        ...(before.game ? { game: gameImageColumns(updateData) } : {}),
        ...achievementsWritePlan(preparedAchievements),
      }),
      write: async () => {
        const { error: gameError } = await client
          .from("games")
          .update(updateData)
          .eq("slug", slug);

        if (gameError) throw gameError;

        await syncAchievements(client, preparedAchievements);
      },
    });
    revalidateTag(HOME_CATALOG_CACHE_TAG, { expire: 0 });

    const enrichedGame = await fetchEnrichedGame(
      client,
      slug
    );

    return NextResponse.json({
      ok: true,
      game: enrichedGame,
    });
  } catch (error) {
    const lifecycle = lifecycleErrorResponse(error);
    if (lifecycle) return NextResponse.json(lifecycle.body, { status: lifecycle.status });
    console.error("Erro atualizando jogo:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Não foi possível atualizar o jogo.",
      },
      { status: 500 }
    );
  }
}

/**
 * DELETE
 *
 * Não apaga fisicamente o jogo.
 *
 * action:
 * - hide     → oculta
 * - delete   → marca como excluído
 * - restore  → restaura
 */
export async function DELETE(request: NextRequest) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;

  try {
    const body = (await request.json()) as {
      slug?: string;
      action?: "hide" | "delete" | "restore" | "purge";
    };

    const slug = normalizeSlug(body.slug);

    if (!slug) {
      return NextResponse.json(
        { error: "O slug do jogo é obrigatório." },
        { status: 400 }
      );
    }

    const action = body.action ?? "delete";
    const client = createAdminSupabaseClient();

    // "Remover jogo do site": apaga de vez o jogo, as conquistas e o progresso delas
    // (o progresso e os dias de jogo saem em cascata). Emblema e Maestria ficam no próprio jogo.
    // Os caches públicos são limpos: contagens da página inicial e dos Emblemas se refazem.
    if (action === "purge") {
      const { data: existing, error: existingError } = await client.from("games").select("slug").eq("slug", slug).maybeSingle();
      if (existingError) throw existingError;
      if (!existing) return NextResponse.json({ error: `Jogo não encontrado (slug: ${slug}).` }, { status: 404 });
      const { data: achievementRows, error: listError } = await client.from("achievements").select("id").eq("game_slug", slug);
      if (listError) throw listError;
      const ids = ((achievementRows ?? []) as { id: string }[]).map((row) => row.id);
      if (ids.length > 0) {
        const { error: progressError } = await client.from("achievement_progress").delete().in("achievement_id", ids);
        if (progressError) throw progressError;
      }
      const { error: achievementsError } = await client.from("achievements").delete().eq("game_slug", slug);
      if (achievementsError) throw achievementsError;
      const { error: deleteError } = await client.from("games").delete().eq("slug", slug);
      if (deleteError) throw deleteError;
      revalidateTag(HOME_CATALOG_CACHE_TAG, { expire: 0 });
      return NextResponse.json({ ok: true, removed: slug, achievements: ids.length });
    }

    let updateData: {
      is_hidden: boolean;
      is_deleted: boolean;
      updated_at: string;
    };

    switch (action) {
      case "hide":
        updateData = {
          is_hidden: true,
          is_deleted: false,
          updated_at: new Date().toISOString(),
        };
        break;

      case "restore":
        updateData = {
          is_hidden: false,
          is_deleted: false,
          updated_at: new Date().toISOString(),
        };
        break;

      case "delete":
      default:
        updateData = {
          is_hidden: false,
          is_deleted: true,
          updated_at: new Date().toISOString(),
        };
        break;
    }

    const { error: gameError } = await client
      .from("games")
      .update(updateData)
      .eq("slug", slug);

    if (gameError) throw gameError;

    revalidateTag(HOME_CATALOG_CACHE_TAG, { expire: 0 });

    const enrichedGame = await fetchEnrichedGame(
      client,
      slug
    );

    return NextResponse.json({
      ok: true,
      game: enrichedGame,
    });
  } catch (error) {
    console.error("Erro alterando estado do jogo:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Não foi possível alterar o jogo.",
      },
      { status: 500 }
    );
  }
}
