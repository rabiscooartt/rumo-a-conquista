import { BASE_CAMPAIGN, campaignGroups, type CampaignGroup } from "./campaign.ts";
import { finalMasteryDate } from "./finalMastery.ts";
import { countsInVersion } from "./version.ts";

// A conta do progresso, pronta para quem lê o site de fora (painel "Jogo da live" e plaquinha do
// OBS): a mesma da página do jogo, para ninguém refazer a regra por conta própria.

type Listed = { id?: string; status?: string; isOnline?: boolean; dlc?: string };
type Journey = { status?: unknown; achievementIds?: unknown; achievementMeta?: unknown } | null | undefined;

export type ProgressSummary = {
  completed: number;
  total: number;
  /** A Maestria entra no total quando está configurada. */
  mastery: { configured: boolean; unlocked: boolean };
  /** Jogo base e cada DLC, sem a Maestria. Vazio quando o jogo não tem DLC separada. */
  parts: Array<Pick<CampaignGroup, "key" | "label"> & { completed: number; total: number }>;
};

function isConfigured(badge: unknown) {
  if (!badge || typeof badge !== "object") return false;
  const { title, image, description } = badge as Record<string, unknown>;
  return Boolean(title || image || description);
}

export function progressSummary(
  slug: string,
  achievements: Listed[],
  options: { achievementVersion?: unknown; finalBadge?: unknown; firstJourney?: Journey }
): ProgressSummary {
  const journey = options.firstJourney;
  const journeyIds = new Set(
    journey?.status === "completed" && Array.isArray(journey.achievementIds) ? journey.achievementIds.map((id) => String(id).trim()) : []
  );
  const counted = achievements.filter((item) => countsInVersion(item, options.achievementVersion));
  const isDone = (item: Listed) => item.status === "completed" || Boolean(item.id && journeyIds.has(item.id));
  const done = counted.filter(isDone).length;
  const configured = isConfigured(options.finalBadge);
  const unlocked =
    configured &&
    counted.length > 0 &&
    done === counted.length &&
    Boolean(finalMasteryDate(slug, journey?.achievementMeta as Record<string, { date?: unknown }> | undefined));

  return {
    completed: done + (unlocked ? 1 : 0),
    total: counted.length + (configured ? 1 : 0),
    mastery: { configured, unlocked },
    parts: campaignGroups(counted, isDone).map((group) => ({ key: group.key || BASE_CAMPAIGN, label: group.label, completed: group.done, total: group.total })),
  };
}
