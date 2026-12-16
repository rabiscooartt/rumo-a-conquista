// "Zerei o jogo" libera a Maestria Final na data escolhida (Admin e programa):
// só com todas as conquistas que contam feitas; EP e link da live do dia; data anotada fica.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planJourneyFinish, type FinishAchievement } from "../../lib/journey/finish.ts";
import { finalMasteryDate } from "../../lib/achievements/finalMastery.ts";
import { handleAgentJourney, type JourneyStore } from "../../lib/agentSync/journey.ts";

const NOW = new Date("2026-12-20T03:00:00Z");
const lives = [{ date: "2026-12-19", number: 30, url: "https://youtu.be/fim", title: "DIA 30", publishedAt: "2026-12-19T22:00:00Z" }];
const done = (key: string, extra: Partial<FinishAchievement> = {}): FinishAchievement => ({ key, title: key, status: "completed", earnedAt: "2026-12-19", ...extra });
const review = { __firstJourney: { status: "in_progress", startedAt: "2026-12-01", achievementIds: [] } };

test("tudo feito + data: Maestria liberada com EP e link da live do dia", () => {
  const plan = planJourneyFinish({ review, achievements: [done("a"), done("b")], playDays: [], lives, now: NOW, slug: "jogo", masteryDate: "2026-12-19" });
  assert.deepEqual(plan.mastery, { date: "2026-12-19", episode: "EP 30", liveUrl: "https://youtu.be/fim" });
  assert.equal(plan.masteryPending, 0);
  assert.equal(finalMasteryDate("jogo", plan.firstJourney.achievementMeta as Record<string, { date?: string }>), "2026-12-19");
  assert.ok(!plan.firstJourney.achievementIds?.includes("jogo-final-mastery"), "a Maestria não vira conquista da Jornada");
});

test("faltando conquista que conta: só encerra a Jornada", () => {
  const plan = planJourneyFinish({
    review,
    achievements: [done("a"), { key: "b", title: "b", status: "locked", earnedAt: null }, { key: "online", title: "o", status: "locked", earnedAt: null, counted: false }],
    playDays: [], lives, now: NOW, slug: "jogo", masteryDate: "2026-12-19",
  });
  assert.equal(plan.mastery, null);
  assert.equal(plan.masteryPending, 1, "a que não conta (online/escondida) fica de fora");
  assert.equal(plan.firstJourney.status, "completed");
  assert.equal(finalMasteryDate("jogo", plan.firstJourney.achievementMeta as Record<string, { date?: string }>), "");
});

test("sem data escolhida: Maestria não é liberada; com data, ela substitui a anterior", () => {
  assert.equal(planJourneyFinish({ review, achievements: [done("a")], playDays: [], lives, now: NOW, slug: "jogo" }).mastery, null);
  const annotated = { __firstJourney: { ...review.__firstJourney, achievementMeta: { "jogo-final-mastery": { date: "2026-12-18", episode: "EP 29" } } } };
  const plan = planJourneyFinish({ review: annotated, achievements: [done("a")], playDays: [], lives, now: NOW, slug: "jogo", masteryDate: "2026-12-19" });
  assert.deepEqual(plan.mastery, { date: "2026-12-19", episode: "EP 30", liveUrl: "https://youtu.be/fim" });
});

test("programa: masteryDate libera Maestria e Emblema; formato inválido recusado", async () => {
  const TOKEN = "t".repeat(40);
  const reviews = new Map<string, unknown>([["jogo", review]]);
  const emblemDates: string[] = [];
  const store: JourneyStore = {
    async getReview(slug) { return reviews.has(slug) ? { review: reviews.get(slug) } : undefined; },
    async achievementIds() { return new Set(["a", "b"]); },
    async setReview(slug, value) { reviews.set(slug, value); },
    async finishInputs() { return { achievements: [done("a"), done("b")], playDays: [], lives }; },
    async setEmblemDate(_slug, date) { emblemDates.push(date); },
  };
  const call = (body: unknown) => handleAgentJourney(
    new Request("http://site/api/agent/journey", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body) }),
    { store, expectedToken: TOKEN }
  );
  const firstJourney = { status: "completed", achievementIds: ["a", "b"], achievementMeta: {} };
  assert.equal((await call({ gameSlug: "jogo", firstJourney, masteryDate: "19/12/2026" })).status, 400);
  const response = await call({ gameSlug: "jogo", firstJourney, masteryDate: "2026-12-19" });
  const body = await response.json() as { result: string; mastery?: { date: string; episode: string } };
  assert.equal(body.result, "updated");
  assert.deepEqual(body.mastery, { date: "2026-12-19", episode: "EP 30", liveUrl: "https://youtu.be/fim" });
  assert.deepEqual(emblemDates, ["2026-12-19"]);
  const saved = (reviews.get("jogo") as { __firstJourney: { achievementMeta: Record<string, { date?: string }> } }).__firstJourney;
  assert.equal(finalMasteryDate("jogo", saved.achievementMeta), "2026-12-19");
});
