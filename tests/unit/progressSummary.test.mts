import { test } from "node:test";
import assert from "node:assert/strict";
import { progressSummary } from "../../lib/achievements/progressSummary.ts";

const list = [
  { id: "a", status: "completed", dlc: "" },
  { id: "b", status: "locked", dlc: "" },
  { id: "c", status: "completed", dlc: "Iceborne" },
  { id: "d", status: "locked", dlc: "Iceborne", isOnline: true },
];
const badge = { title: "Lenda" };

test("resumo do progresso: jogo pirata deixa a online de fora e separa a DLC", () => {
  const pirate = progressSummary("mh", list, { achievementVersion: "unofficial", finalBadge: badge });
  assert.deepEqual([pirate.completed, pirate.total], [2, 4]);
  assert.deepEqual(pirate.parts, [
    { key: "", label: "Jogo base", completed: 1, total: 2 },
    { key: "Iceborne", label: "Iceborne", completed: 1, total: 1 },
  ]);
  const official = progressSummary("mh", list, { finalBadge: null });
  assert.deepEqual([official.completed, official.total], [2, 4]);
});

test("resumo do progresso: sem DLC não há partes; Jornada concluída conta", () => {
  const plain = [{ id: "a", status: "locked" }, { id: "b", status: "locked" }];
  assert.deepEqual(progressSummary("x", plain, {}).parts, []);
  assert.equal(progressSummary("x", plain, { firstJourney: { status: "completed", achievementIds: ["a"] } }).completed, 1);
  assert.equal(progressSummary("x", plain, { firstJourney: { status: "in_progress", achievementIds: ["a"] } }).completed, 0);
});

test("resumo do progresso: a Maestria só conta como feita com tudo feito e a data gravada", () => {
  const all = [{ id: "a", status: "completed" }];
  assert.deepEqual(progressSummary("x", all, { finalBadge: badge }).mastery, { configured: true, unlocked: false });
  const done = progressSummary("x", all, { finalBadge: badge, firstJourney: { status: "completed", achievementMeta: { "x-final-mastery": { date: "2026-12-25" } } } });
  assert.deepEqual([done.completed, done.total, done.mastery.unlocked], [2, 2, true]);
});
