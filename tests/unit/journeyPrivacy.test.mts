// Jornada de Estreia em andamento: desbloqueios do agente escondidos do público até o jogo ser zerado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { journeyHidesProgress, publicProgress, publicReview } from "../../lib/achievements/journeyPrivacy.ts";
import { SiteAchievementsCache } from "../../agent/src/modules/achievements/siteAchievements.ts";

test("só a Jornada em andamento esconde o progresso", () => {
  assert.equal(journeyHidesProgress({ __firstJourney: { status: "in_progress" } }), true);
  assert.equal(journeyHidesProgress({ __firstJourney: { status: "completed" } }), false);
  assert.equal(journeyHidesProgress({ __firstJourney: { status: "not_started" } }), false);
  assert.equal(journeyHidesProgress({}), false);
  assert.equal(journeyHidesProgress(null), false);
  assert.equal(journeyHidesProgress([]), false);
});

test("durante a Jornada a conquista aparece bloqueada e sem data; o resto do registro fica", () => {
  const progress = { status: "completed", earned_at: "2026-12-08", rank_override: "Ouro", image_override: "x.png" };
  assert.deepEqual(publicProgress(progress, true), { status: "locked", earned_at: null, rank_override: "Ouro", image_override: "x.png" });
  assert.equal(publicProgress(progress, false), progress);
  assert.equal(publicProgress(undefined, true), undefined);
});

test("o agente lê o catálogo com o token (para ver a Jornada em andamento) e sem ele quando não há token", async () => {
  const seen: Array<string | null> = [];
  const state = new Map<string, unknown>();
  const make = (token?: () => string) =>
    new SiteAchievementsCache({
      siteUrl: "http://site",
      state: { get: (k) => state.get(k) as never, set: (k, v) => void state.set(k, v) },
      log: { info() {}, warn() {}, error() {}, debug() {}, child() { return this; } } as never,
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get("authorization"));
        return new Response(JSON.stringify({ games: [], achievementsBySlug: {} }));
      }) as typeof fetch,
      token,
    });
  await make(() => "segredo-do-agente").ensureFresh(true);
  await make(() => "").ensureFresh(true);
  await make().ensureFresh(true);
  assert.deepEqual(seen, ["Bearer segredo-do-agente", null, null]);
});

test("público: Jornada em andamento sem lista de conquistas nem EP/data; concluída aparece inteira", () => {
  const review = { nota: 9, __youtubePlaylistUrl: "https://x", __firstJourney: { status: "in_progress", startedAt: "2026-12-01", achievementIds: ["a1"], achievementMeta: { a1: { episode: "EP 2" } } } };
  assert.deepEqual(publicReview(review), { nota: 9, __youtubePlaylistUrl: "https://x", __firstJourney: { status: "in_progress", startedAt: "2026-12-01" } });
  assert.deepEqual(review.__firstJourney.achievementIds, ["a1"], "não altera o original (Admin e agente)");
  const done = { __firstJourney: { status: "completed", achievementIds: ["a1"], achievementMeta: { a1: { episode: "EP 2" } } } };
  assert.equal(publicReview(done), done);
  assert.equal(publicReview(null), null);
  assert.equal(publicReview("texto"), "texto");
});
