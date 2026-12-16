// Dados que o "Zerei o jogo" usa para calcular EP e data de cada conquista da Jornada:
// conquistas com o progresso, dias de jogo e lives do jogo no YouTube. Um carregador só,
// usado pelo Admin (/api/admin/journey/finish) e pelo aplicativo (/api/agent/journey).
import type { createAdminSupabaseClient } from "@/lib/supabase-admin";
import type { FinishAchievement } from "@/lib/journey/finish";
import { gameLives, type GameLive } from "@/lib/achievements/liveEpisodes";
import { loadChannelUploads } from "@/lib/youtubeUploads";
import { countsInVersion } from "@/lib/achievements/version";

const OWNER_KEY = "default";

type ProgressRow = { owner_key: string; status: string | null; earned_at: string | null };
type AchievementRow = {
  id: string;
  legacy_id: string | null;
  title: string | null;
  is_hidden: boolean | null;
  is_online: boolean | null;
  achievement_progress: ProgressRow[] | null;
};

export type JourneyFinishInputs = {
  achievements: FinishAchievement[];
  playDays: string[];
  lives: GameLive[];
  livesError: string | null;
};

export async function loadJourneyFinishInputs(
  client: ReturnType<typeof createAdminSupabaseClient>,
  slug: string,
  gameTitle: string,
  /** Versão do jogo: na não oficial, as online não contam para a Maestria. */
  achievementVersion?: unknown
): Promise<JourneyFinishInputs> {
  const [achievements, playDays, entries] = await Promise.all([
    client
      .from("achievements")
      .select("id, legacy_id, title, is_hidden, is_online, achievement_progress(owner_key, status, earned_at)")
      .eq("game_slug", slug)
      .order("sort_order", { ascending: true }),
    client.from("game_play_days").select("play_date").eq("game_slug", slug),
    // Os dias do mapa de atividade (registros de jogo) também são dias de jogo.
    client.from("journey_entries").select("date").eq("gameSlug", slug).not("date", "is", null),
  ]);
  if (achievements.error) throw achievements.error;
  if (playDays.error) throw playDays.error;
  if (entries.error) throw entries.error;

  const list: FinishAchievement[] = ((achievements.data ?? []) as unknown as AchievementRow[]).map((row) => {
    const progress = (row.achievement_progress ?? []).find((item) => item.owner_key === OWNER_KEY);
    return {
      key: String(row.legacy_id || row.id).trim(),
      title: String(row.title ?? "").trim(),
      status: String(progress?.status ?? "locked"),
      earnedAt: progress?.earned_at ?? null,
      counted: row.is_hidden !== true && countsInVersion({ isOnline: row.is_online === true }, achievementVersion),
    };
  });
  // EP pelas lives do YouTube ("DIA 12", "EP 12" no título). Sem YouTube, vale a contagem de dias.
  let lives: GameLive[] = [];
  let livesError: string | null = null;
  try {
    lives = gameLives(await loadChannelUploads(), gameTitle);
  } catch (error) {
    livesError = error instanceof Error ? error.message : "YouTube indisponível";
    console.warn("[Jornada] lives do YouTube:", livesError);
  }
  return {
    achievements: list,
    playDays: [
      ...(playDays.data ?? []).map((row) => String(row.play_date)),
      ...(entries.data ?? []).map((row) => String(row.date)),
    ],
    lives,
    livesError,
  };
}
