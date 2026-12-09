import "server-only";

import { unstable_cache } from "next/cache";
import { HOME_CATALOG_CACHE_TAG } from "@/lib/homeInitialData";
import { loadPublicCatalog } from "@/lib/publicCatalog";

// Mesma etiqueta da Início: salvar um jogo no Admin limpa este cache na hora.
// revealJourneyProgress entra na chave: a cópia do agente nunca é servida ao público.
export const loadCachedPublicCatalog = unstable_cache(
  (includeAchievements: boolean, revealJourneyProgress = false) =>
    loadPublicCatalog({ includeAchievements, revealJourneyProgress }),
  ["public-catalog-route"],
  { revalidate: 60, tags: [HOME_CATALOG_CACHE_TAG] }
);
