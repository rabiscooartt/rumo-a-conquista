import "server-only";

import type { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { gameLives } from "@/lib/achievements/liveEpisodes";
import { pendingLiveEpisodes, withoutEpisode, type EpisodeCandidate } from "@/lib/achievements/progressEpisodes";
import { loadChannelUploads } from "@/lib/youtubeUploads";

const OWNER_KEY = "default";

type Row = {
  id: string;
  legacy_id: string | null;
  title: string | null;
  achievement_progress: Array<{ owner_key: string; status: string | null; earned_at: string | null; episode: string | null }> | null;
};

/**
 * Liga cada conquista feita sem EP (fora da Jornada) à live do dia dela. Olha o jogo todo: a live
 * pode aparecer no canal só depois de a conquista ter sido enviada. Nunca troca um EP já gravado.
 * Retorna o que gravou, por id da conquista. Sem nada pendente, nem consulta o YouTube.
 */
export async function fillLiveEpisodes(client: ReturnType<typeof createAdminSupabaseClient>, slug: string) {
  const saved = new Map<string, { episode: string; liveUrl: string }>();
  const [game, achievements] = await Promise.all([
    client.from("games").select("title, review").eq("slug", slug).maybeSingle(),
    client.from("achievements").select("id, legacy_id, title, achievement_progress(owner_key, status, earned_at, episode)").eq("game_slug", slug),
  ]);
  if (game.error) throw game.error;
  if (achievements.error) throw achievements.error;
  if (!game.data) return saved;

  const candidates: EpisodeCandidate[] = ((achievements.data ?? []) as unknown as Row[]).map((row) => {
    const progress = (row.achievement_progress ?? []).find((item) => item.owner_key === OWNER_KEY);
    return {
      id: row.id,
      legacyId: row.legacy_id ?? "",
      title: row.title ?? "",
      completed: progress?.status === "completed",
      earnedAt: progress?.earned_at ?? null,
      episode: progress?.episode ?? null,
    };
  });
  const waiting = withoutEpisode(candidates, game.data.review);
  if (!waiting.length) return saved;

  const lives = gameLives(await loadChannelUploads(), String(game.data.title ?? ""));
  for (const { id, earnedAt, live } of pendingLiveEpisodes(waiting, lives)) {
    const { data, error } = await client
      .from("achievement_progress")
      .update({ episode: live.episode, live_url: live.liveUrl })
      .eq("owner_key", OWNER_KEY)
      .eq("achievement_id", id)
      .eq("status", "completed")
      .eq("earned_at", earnedAt)
      .is("episode", null)
      .select("achievement_id");
    if (error) throw error;
    if (data?.length) saved.set(id, live);
  }
  return saved;
}
