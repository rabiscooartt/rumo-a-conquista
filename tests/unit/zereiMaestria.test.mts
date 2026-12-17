// "Zerei o jogo" (platina) libera a Maestria Final e o Emblema na data escolhida, separado da
// Jornada de Estreia: só com todas as conquistas que contam feitas; EP e link da live do dia.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planMasteryUnlock, type MasteryAchievement } from "../../lib/achievements/masteryUnlock.ts";
import { finalMasteryDate } from "../../lib/achievements/finalMastery.ts";
import { planJourneyFinish } from "../../lib/journey/finish.ts";
import { handleAgentMastery, type MasteryStore } from "../../lib/agentSync/mastery.ts";

const lives = [{ date: "2026-12-19", number: 30, url: "https://youtu.be/fim", title: "DIA 30", publishedAt: "2026-12-19T22:00:00Z" }];
const done = (key: string, extra: Partial<MasteryAchievement> = {}): MasteryAchievement => ({ key, status: "completed", earnedAt: "2026-12-10", ...extra });
const base = { slug: "jogo", playDays: [], lives };

test("tudo feito + data: Maestria liberada com EP e link da live do dia", () => {
  const plan = planMasteryUnlock({ ...base, review: { __firstJourney: { status: "completed" } }, date: "2026-12-19", achievements: [done("a"), done("b")] });
  assert.ok(plan.ok);
  assert.deepEqual(plan.mastery, { date: "2026-12-19", episode: "EP 30", liveUrl: "https://youtu.be/fim" });
  assert.equal(finalMasteryDate("jogo", (plan.review.__firstJourney as { achievementMeta: Record<string, { date?: unknown }> }).achievementMeta), "2026-12-19");
  assert.equal((plan.review.__firstJourney as { status: string }).status, "completed", "a Jornada não muda");
});

test("falta conquista que conta: não libera; online/escondida não contam", () => {
  const plan = planMasteryUnlock({ ...base, review: {}, date: "2026-12-19", achievements: [done("a"), done("b", { status: "locked" }), done("c", { status: "locked", counted: false })] });
  assert.deepEqual(plan, { ok: false, reason: "pending", pending: 1 });
  assert.equal(planMasteryUnlock({ ...base, review: {}, date: "2026-12-19", achievements: [done("a"), done("c", { status: "locked", counted: false })] }).ok, true);
});

test("sem Jornada: grava com status not_started; data inválida e jogo sem conquista recusam", () => {
  const plan = planMasteryUnlock({ ...base, review: { outro: 1 }, date: "2026-12-19", achievements: [done("a")] });
  assert.ok(plan.ok);
  assert.equal((plan.review.__firstJourney as { status: string }).status, "not_started");
  assert.equal(plan.review.outro, 1);
  assert.equal(planMasteryUnlock({ ...base, review: {}, date: "19/12/2026", achievements: [done("a")] }).ok, false);
  assert.equal(planMasteryUnlock({ ...base, review: {}, date: "2026-12-19", achievements: [] }).ok, false);
});

test("a data nova substitui a anterior", () => {
  const review = { __firstJourney: { status: "completed", achievementMeta: { "jogo-final-mastery": { date: "2026-12-18", episode: "EP 29" }, x: { episode: "EP 1" } } } };
  const plan = planMasteryUnlock({ ...base, review, date: "2026-12-19", achievements: [done("a")] });
  assert.ok(plan.ok);
  const meta = (plan.review.__firstJourney as { achievementMeta: Record<string, Record<string, unknown>> }).achievementMeta;
  assert.equal(meta["jogo-final-mastery"].date, "2026-12-19");
  assert.equal(meta["jogo-final-mastery"].episode, "EP 30");
  assert.deepEqual(meta.x, { episode: "EP 1" }, "outras anotações ficam");
});

test("publicar a Jornada não mexe na Maestria", () => {
  const review = { __firstJourney: { status: "in_progress", startedAt: "2026-12-01", achievementIds: [] } };
  const plan = planJourneyFinish({ review, achievements: [{ key: "a", title: "a", status: "completed", earnedAt: "2026-12-19" }], playDays: [], lives, now: new Date("2026-12-20T03:00:00Z") });
  assert.equal(finalMasteryDate("jogo", plan.firstJourney.achievementMeta as Record<string, { date?: unknown }>), "");
});

function store(achievements: MasteryAchievement[], emblem: unknown = { title: "E" }) {
  const saved: Array<{ review: unknown; emblem?: unknown }> = [];
  const s: MasteryStore = {
    async getGame(slug) { return slug === "jogo" ? { review: {}, emblem } : undefined; },
    async inputs() { return { achievements, playDays: [], lives }; },
    async save(_slug, update) { saved.push(update); },
  };
  return { s, saved };
}
const TOKEN = "t".repeat(40);
const post = (body: unknown, token = TOKEN) =>
  new Request("http://x/api/agent/mastery", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

test("programa: libera Maestria e grava o Emblema com a mesma data", async () => {
  const { s, saved } = store([done("a")]);
  let invalidated = 0;
  const response = await handleAgentMastery(post({ gameSlug: "jogo", date: "2026-12-19" }), { store: s, expectedToken: TOKEN, invalidate: () => invalidated++ });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.mastery.episode, "EP 30");
  assert.deepEqual(saved[0].emblem, { title: "E", unlockedAt: "2026-12-19" });
  assert.equal(invalidated, 1);
});

test("programa: faltando conquista 409, sem token 401, jogo desconhecido 422", async () => {
  const pending = store([done("a", { status: "locked" })]);
  const r1 = await handleAgentMastery(post({ gameSlug: "jogo", date: "2026-12-19" }), { store: pending.s, expectedToken: TOKEN });
  assert.equal(r1.status, 409);
  assert.equal((await r1.json()).pending, 1);
  assert.equal(pending.saved.length, 0);
  assert.equal((await handleAgentMastery(post({ gameSlug: "jogo", date: "2026-12-19" }, "x".repeat(40)), { store: pending.s, expectedToken: TOKEN })).status, 401);
  assert.equal((await handleAgentMastery(post({ gameSlug: "outro", date: "2026-12-19" }), { store: pending.s, expectedToken: TOKEN })).status, 422);
  const noEmblem = store([done("a")], null);
  await handleAgentMastery(post({ gameSlug: "jogo", date: "2026-12-19" }), { store: noEmblem.s, expectedToken: TOKEN });
  assert.equal("emblem" in noEmblem.saved[0], false, "sem emblema, não cria um");
});
