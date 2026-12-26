import "server-only";

import { after } from "next/server";
import { fillLiveEpisodes } from "@/lib/achievements/fillLiveEpisodes";
import { invalidatePublicGameData } from "@/lib/publicDataCache";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";

function warn(error: unknown) {
  console.warn("[EP das lives] não completado:", error instanceof Error ? error.message : error);
}

/** Completa o EP depois da resposta. Nada aqui pode atrasar nem derrubar a gravação que chamou. */
export function scheduleLiveEpisodes(slug: string) {
  try {
    after(async () => {
      try {
        if ((await fillLiveEpisodes(createAdminSupabaseClient(), slug)).size) invalidatePublicGameData();
      } catch (error) {
        warn(error);
      }
    });
  } catch (error) {
    warn(error);
  }
}
