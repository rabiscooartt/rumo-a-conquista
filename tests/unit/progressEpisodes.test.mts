// EP e link das conquistas feitas depois da Jornada (achievement_progress.episode / live_url):
// ordem de leitura, regra da live do dia e gravação pelo endpoint do agente.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  journeyAchievementIds,
  liveEpisodeFor,
  mergeProgressEpisodes,
  pendingLiveEpisodes,
  withoutEpisode,
  progressEpisodeFields,
} from "../../lib/achievements/progressEpisodes.ts";
import { handleAgentAchievementUnlock } from "../../lib/agentSync/achievementUnlock.ts";
import { memoryStore, sampleDb, TOKEN } from "../fixtures/agentSiteMemoryStore.mts";

const lives = [
  { date: "2026-12-10", number: 20, url: "https://youtu.be/a", title: "DIA 20", publishedAt: "2026-12-10T22:00:00Z" },
  { date: "2026-12-12", number: 21, url: "https://youtu.be/b", title: "DIA 21", publishedAt: "2026-12-12T22:00:00Z" },
];

test("colunas viram episode/liveUrl; vazias não aparecem", () => {
  assert.deepEqual(progressEpisodeFields({ episode: "EP 21", live_url: "https://youtu.be/b" }), { episode: "EP 21", liveUrl: "https://youtu.be/b" });
  assert.deepEqual(progressEpisodeFields({ episode: null, live_url: null }), {});
  assert.deepEqual(progressEpisodeFields(undefined), {});
});

test("ordem de leitura: Jornada no achievementMeta, fora dela as colunas, vazias o antigo", () => {
  const meta = {
    jornada: { episode: "EP 3", date: "2026-12-16", liveUrl: "https://youtu.be/j" },
    antiga: { episode: "EP 9", liveUrl: "https://youtu.be/old" },
    nova: { episode: "EP 1", date: "2026-12-12", liveUrl: "https://youtu.be/old2" },
  };
  const achievements = [
    { id: "jornada", episode: "EP 99" },
    { id: "antiga" },
    { id: "nova", episode: "EP 21" },
  ];
  const merged = mergeProgressEpisodes(meta, achievements, (a) => a.id, (key) => key === "jornada");
  assert.deepEqual(merged.jornada, meta.jornada, "Jornada intocada");
  assert.deepEqual(merged.antiga, meta.antiga, "sem coluna: vale o antigo");
  assert.deepEqual(merged.nova, { episode: "EP 21", date: "2026-12-12" }, "coluna vale; link antigo sai sem link novo");
  assert.notEqual(merged, meta, "não altera o objeto recebido");
  assert.equal(mergeProgressEpisodes(meta, [{ id: "antiga" } as { id: string; episode?: string }], (a) => a.id, () => false), meta);
});

test("EP pela live do dia ou da véspera; sem live, nada", () => {
  assert.deepEqual(liveEpisodeFor(lives, "2026-12-12"), { episode: "EP 21", liveUrl: "https://youtu.be/b" });
  assert.deepEqual(liveEpisodeFor(lives, "2026-12-11"), { episode: "EP 20", liveUrl: "https://youtu.be/a" });
  assert.equal(liveEpisodeFor(lives, "2026-12-15"), null);
  assert.equal(liveEpisodeFor(lives, null), null);
});

test("EP pendente: só feitas, com data, sem EP e fora da Jornada", () => {
  const item = { legacyId: "", title: "", completed: true, earnedAt: "2026-12-12", episode: null };
  const waiting = withoutEpisode(
    [
      { ...item, id: "ok" },
      { ...item, id: "tem", episode: "EP 5" },
      { ...item, id: "falta", completed: false },
      { ...item, id: "semdata", earnedAt: null },
      { ...item, id: "u1", legacyId: "jornada" },
      { ...item, id: "u2", legacyId: "anotada" },
      { ...item, id: "semlive", earnedAt: "2026-12-20" },
    ],
    { __firstJourney: { achievementIds: ["jornada"], achievementMeta: { anotada: { episode: "EP 9" } } } }
  );
  assert.deepEqual(waiting.map((entry) => entry.id), ["ok", "semlive"]);
  assert.deepEqual(pendingLiveEpisodes(waiting, lives), [{ id: "ok", earnedAt: "2026-12-12", live: { episode: "EP 21", liveUrl: "https://youtu.be/b" } }]);
});

test("ids da Jornada lidos do review", () => {
  assert.deepEqual([...journeyAchievementIds({ __firstJourney: { achievementIds: ["a", " b ", ""] } })], ["a", "b"]);
  assert.equal(journeyAchievementIds(null).size, 0);
});

function unlockRequest() {
  return new Request("http://site/api/agent/achievements", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      eventId: randomUUID(), provider: "steam", gameSlug: "hollow-knight", externalId: "FALSE_KNIGHT",
      name: "False Knight", unlockedAt: "2026-11-25T02:00:00Z", timestampKind: "source", detectedLive: true,
    }),
  });
}

test("agente: grava o EP da live e devolve na resposta", async () => {
  const db = sampleDb();
  const calls: Array<string | null> = [];
  const store = {
    ...memoryStore(db),
    async recordLiveEpisode(_achievement: unknown, earnedAt: string | null) {
      calls.push(earnedAt);
      return { episode: "EP 21", liveUrl: "https://youtu.be/b" };
    },
  };
  const response = await handleAgentAchievementUnlock(unlockRequest(), { store, expectedToken: TOKEN, now: () => Date.parse("2026-11-25T02:30:00Z") });
  const body = await response.json() as { result: string; episode?: string; liveUrl?: string };
  assert.equal(body.result, "unlocked");
  assert.equal(body.episode, "EP 21");
  assert.equal(calls.length, 1, "chamado com a data gravada");
});

test("agente: falha ao achar o EP não impede o desbloqueio", async () => {
  const db = sampleDb();
  const store = {
    ...memoryStore(db),
    async recordLiveEpisode(): Promise<null> {
      throw new Error("YouTube fora do ar");
    },
  };
  const response = await handleAgentAchievementUnlock(unlockRequest(), { store, expectedToken: TOKEN, now: () => Date.parse("2026-11-25T02:30:00Z") });
  const body = await response.json() as { result: string; episode?: string };
  assert.equal(response.status, 200);
  assert.equal(body.result, "unlocked");
  assert.equal(body.episode, undefined);
});
