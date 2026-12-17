import "server-only";

import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import type { AchievementRow, AchievementSyncStore, ProgressRow } from "@/lib/agentSync/achievementUnlock";
import type { GameVersionStore } from "@/lib/agentSync/gameVersion";
import type { JourneyStore } from "@/lib/agentSync/journey";
import type { MasteryStore } from "@/lib/agentSync/mastery";
import { loadJourneyFinishInputs } from "@/lib/journey/finishInputs";
import type { PlayDayStore } from "@/lib/agentSync/playDay";
import { normalizeAchievementVersion } from "@/lib/achievements/version";
import { journeyAchievementIds, liveEpisodeFor } from "@/lib/achievements/progressEpisodes";
import { gameLives } from "@/lib/achievements/liveEpisodes";
import { loadChannelUploads } from "@/lib/youtubeUploads";

const OWNER_KEY = "default";
const COLUMNS = "id, legacy_id, title, game_slug";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Implementação real sobre as tabelas existentes (service-role só no servidor). */
export function supabaseAchievementSyncStore(): AchievementSyncStore {
  const client = createAdminSupabaseClient();

  const rows = async (query: PromiseLike<{ data: unknown; error: unknown }>) => {
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as AchievementRow[];
  };

  return {
    async gameExists(slug) {
      const { data, error } = await client.from("games").select("slug, is_deleted").eq("slug", slug).maybeSingle();
      if (error) throw error;
      return Boolean(data) && (data as { is_deleted?: boolean }).is_deleted !== true;
    },
    async findBySiteId(slug, id) {
      const byLegacy = await rows(client.from("achievements").select(COLUMNS).eq("game_slug", slug).eq("legacy_id", id));
      if (byLegacy.length || !UUID.test(id)) return byLegacy;
      return rows(client.from("achievements").select(COLUMNS).eq("game_slug", slug).eq("id", id));
    },
    async findSiteIdElsewhere(id) {
      const byLegacy = await rows(client.from("achievements").select(COLUMNS).eq("legacy_id", id).limit(5));
      if (byLegacy.length || !UUID.test(id)) return byLegacy;
      return rows(client.from("achievements").select(COLUMNS).eq("id", id).limit(5));
    },
    findByExternal(slug, source, externalId) {
      return rows(client.from("achievements").select(COLUMNS).eq("game_slug", slug).eq("source", source).eq("external_id", externalId));
    },
    findExternalElsewhere(source, externalId) {
      return rows(client.from("achievements").select(COLUMNS).eq("source", source).eq("external_id", externalId).limit(5));
    },
    findCustom(slug) {
      return rows(client.from("achievements").select(COLUMNS).eq("game_slug", slug).eq("is_custom", true));
    },
    async getProgress(achievementId) {
      const { data, error } = await client
        .from("achievement_progress")
        .select("status, earned_at")
        .eq("owner_key", OWNER_KEY)
        .eq("achievement_id", achievementId)
        .maybeSingle();
      if (error) throw error;
      return (data as ProgressRow | null) ?? null;
    },
    async completeProgress(achievementId, earnedAt, hadRow) {
      if (hadRow) {
        // Condição no próprio UPDATE: nunca sobrescreve uma conclusão (nem a data) já gravada.
        const { data, error } = await client
          .from("achievement_progress")
          .update({ status: "completed", earned_at: earnedAt })
          .eq("owner_key", OWNER_KEY)
          .eq("achievement_id", achievementId)
          .neq("status", "completed")
          .select("achievement_id");
        if (error) throw error;
        return Boolean(data?.length);
      }
      const { error } = await client
        .from("achievement_progress")
        .insert({ achievement_id: achievementId, owner_key: OWNER_KEY, status: "completed", earned_at: earnedAt });
      if (error) {
        // 23505: outra gravação criou a linha entre a leitura e a inserção.
        if ((error as { code?: string }).code === "23505") return false;
        throw error;
      }
      return true;
    },
    async recordLiveEpisode(achievement, earnedAt) {
      if (!earnedAt) return null;
      const { data, error } = await client.from("games").select("title, review").eq("slug", achievement.game_slug).maybeSingle();
      if (error) throw error;
      const game = data as { title?: string; review?: unknown } | null;
      if (!game) return null;
      // Conquista da Jornada: o EP sai do "Zerei o jogo", com a data do lote. Não mistura.
      const journeyIds = journeyAchievementIds(game.review);
      if (journeyIds.has(String(achievement.legacy_id || "").trim()) || journeyIds.has(String(achievement.id))) return null;
      const live = liveEpisodeFor(gameLives(await loadChannelUploads(), String(game.title ?? "")), earnedAt);
      if (!live) return null;
      // Só preenche quando ainda não há EP (nunca troca o que foi anotado no Admin).
      const { data: saved, error: updateError } = await client
        .from("achievement_progress")
        .update({ episode: live.episode, live_url: live.liveUrl })
        .eq("owner_key", OWNER_KEY)
        .eq("achievement_id", achievement.id)
        .is("episode", null)
        .select("achievement_id");
      if (updateError) throw updateError;
      return saved?.length ? live : null;
    },
  };
}

/** Versão do jogo (Parte D). Não toca em updated_at, que ordena os Jogos Recentes. */
export function supabaseGameVersionStore(): GameVersionStore {
  const client = createAdminSupabaseClient();
  return {
    async getVersion(slug) {
      const { data, error } = await client
        .from("games")
        .select("slug, is_deleted, achievement_version")
        .eq("slug", slug)
        .maybeSingle();
      if (error) throw error;
      const row = data as { is_deleted?: boolean; achievement_version?: string } | null;
      if (!row || row.is_deleted === true) return null;
      return normalizeAchievementVersion(row.achievement_version);
    },
    async setVersion(slug, version) {
      const { error } = await client.from("games").update({ achievement_version: version }).eq("slug", slug);
      if (error) throw error;
    },
  };
}

/** Jornada de Estreia enviada pelo aplicativo: lê e grava games.review.__firstJourney (juntando). */
export function supabaseJourneyStore(): JourneyStore {
  const client = createAdminSupabaseClient();
  return {
    async getReview(slug) {
      const { data, error } = await client.from("games").select("slug, is_deleted, review").eq("slug", slug).maybeSingle();
      if (error) throw error;
      const row = data as { is_deleted?: boolean; review?: unknown } | null;
      if (!row || row.is_deleted === true) return undefined;
      return { review: row.review ?? null };
    },
    async achievementIds(slug) {
      const { data, error } = await client.from("achievements").select("id, legacy_id").eq("game_slug", slug);
      if (error) throw error;
      const ids = new Set<string>();
      for (const row of (data ?? []) as { id: string; legacy_id?: string | null }[]) {
        ids.add(String(row.id));
        if (row.legacy_id) ids.add(String(row.legacy_id));
      }
      return ids;
    },
    async setReview(slug, review) {
      const { error } = await client.from("games").update({ review }).eq("slug", slug);
      if (error) throw error;
    },
    async finishInputs(slug) {
      const { data, error } = await client.from("games").select("title, achievement_version").eq("slug", slug).maybeSingle();
      if (error) throw error;
      const game = data as { title?: string; achievement_version?: string } | null;
      const { achievements, playDays, lives } = await loadJourneyFinishInputs(client, slug, String(game?.title ?? ""), game?.achievement_version);
      return { achievements, playDays, lives };
    },
  };
}

/** "Zerei o jogo" (Maestria Final): lê o jogo e as conquistas; grava review e emblema juntos. */
export function supabaseMasteryStore(): MasteryStore {
  const client = createAdminSupabaseClient();
  return {
    async getGame(slug) {
      const { data, error } = await client.from("games").select("slug, review, emblem, is_deleted").eq("slug", slug).maybeSingle();
      if (error) throw error;
      const row = data as { is_deleted?: boolean; review?: unknown; emblem?: unknown } | null;
      if (!row || row.is_deleted === true) return undefined;
      return { review: row.review ?? null, emblem: row.emblem ?? null };
    },
    async inputs(slug) {
      const { data, error } = await client.from("games").select("title, achievement_version").eq("slug", slug).maybeSingle();
      if (error) throw error;
      const game = data as { title?: string; achievement_version?: string } | null;
      const { achievements, playDays, lives } = await loadJourneyFinishInputs(client, slug, String(game?.title ?? ""), game?.achievement_version);
      return { achievements, playDays, lives };
    },
    async save(slug, update) {
      const { error } = await client
        .from("games")
        // Zerei o jogo = jogo concluído: sai da fila ("Aguardando sua vez") e fica em 100%.
        .update({ review: update.review, status: "completed", progress: 100, ...(update.emblem !== undefined ? { emblem: update.emblem } : {}) })
        .eq("slug", slug);
      if (error) throw error;
    },
  };
}

/** Dias de jogo (Jornada, etapa 3). Insere sem sobrescrever: repetir o mesmo dia não muda nada. */
export function supabasePlayDayStore(): PlayDayStore {
  const client = createAdminSupabaseClient();
  return {
    async gameExists(slug) {
      const { data, error } = await client.from("games").select("slug, is_deleted").eq("slug", slug).maybeSingle();
      if (error) throw error;
      const row = data as { is_deleted?: boolean } | null;
      return Boolean(row) && row?.is_deleted !== true;
    },
    async addPlayDay(slug, date) {
      const { data, error } = await client
        .from("game_play_days")
        .upsert({ game_slug: slug, play_date: date, source: "agent" }, { onConflict: "game_slug,play_date", ignoreDuplicates: true })
        .select("play_date");
      if (error) throw error;
      return (data ?? []).length > 0;
    },
  };
}
