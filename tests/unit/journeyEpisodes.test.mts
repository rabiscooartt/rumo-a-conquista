// Jornada de Estreia, etapas 3 e 4: EP automático por dia de jogo, "Zerei o jogo" e o aviso do dia de jogo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { episodeByDay, episodeLabel, startEpisodeNumber } from "../../lib/achievements/episodes.ts";
import { planJourneyFinish } from "../../lib/journey/finish.ts";
import { handleAgentPlayDay, type PlayDayStore } from "../../lib/agentSync/playDay.ts";
import { createPlayDayHandler, playDate } from "../../agent/src/modules/games/playDay.ts";
import { DeferEventError } from "../../agent/src/events/processor.ts";

const TOKEN = "t".repeat(40);

test("EP de início aceita formatos variados e começa no 1 sem número", () => {
  assert.equal(startEpisodeNumber("EP 05"), 5);
  assert.equal(startEpisodeNumber("12"), 12);
  assert.equal(startEpisodeNumber(""), 1);
  assert.equal(startEpisodeNumber(undefined), 1);
});

test("cada dia de jogo é um EP, contando dias sem conquista e ignorando datas inválidas", () => {
  const map = episodeByDay({
    startEpisode: "3",
    playDays: ["2026-12-01", "2026-12-03"],
    earnedDates: ["2026-12-02", "2026-12-03", null, "lixo"],
  });
  assert.deepEqual([...map.entries()], [["2026-12-01", 3], ["2026-12-02", 4], ["2026-12-03", 5]]);
  assert.equal(episodeLabel(map, "2026-12-03"), "EP 5");
  assert.equal(episodeLabel(map, "2026-12-03T22:00:00Z"), "EP 5");
  assert.equal(episodeLabel(map, null), null);
});

test("Zerei o jogo: conclui, grava EP e data das feitas, mantém o anotado e ignora dias antes da Jornada", () => {
  const review = {
    titulo: "fica",
    __youtubeFirstLiveEpisode: "1",
    __firstJourney: {
      status: "in_progress",
      startedAt: "2026-12-01",
      achievementMeta: { manual: { episode: "EP 9", liveUrl: "https://youtu.be/x" } },
    },
  };
  const plan = planJourneyFinish({
    review,
    achievements: [
      { key: "a", title: "A", status: "completed", earnedAt: "2026-12-02" },
      { key: "manual", title: "M", status: "completed", earnedAt: "2026-12-04" },
      { key: "sem-data", title: "S", status: "completed", earnedAt: null },
      { key: "bloqueada", title: "B", status: "locked", earnedAt: null },
    ],
    playDays: ["2026-11-20", "2026-12-01", "2026-12-03"],
    now: new Date("2026-12-09T12:00:00Z"),
  });
  assert.equal(plan.review.titulo, "fica");
  assert.equal(plan.firstJourney.status, "completed");
  assert.equal(plan.firstJourney.startedAt, "2026-12-01");
  assert.equal(plan.firstJourney.completedAt, "2026-12-09T12:00:00.000Z");
  // Dias: 01 (EP 1), 02 (EP 2), 03 (EP 3), 04 (EP 4); 20/11 é antes da Jornada.
  assert.deepEqual(plan.firstJourney.achievementMeta?.a, { episode: "EP 2", date: "2026-12-02" });
  assert.deepEqual(plan.firstJourney.achievementMeta?.manual, { episode: "EP 9", liveUrl: "https://youtu.be/x", date: "2026-12-04" });
  assert.deepEqual(plan.firstJourney.achievementMeta?.["sem-data"], {});
  assert.deepEqual(plan.firstJourney.achievementIds, ["a", "manual", "sem-data"]);
  assert.equal(plan.playDayCount, 4);
  assert.equal(plan.nextEpisode, 5);
  assert.equal(plan.preview.find((item) => item.key === "manual")?.manual, true);
});

function memoryPlayDays(games = ["mhw"]) {
  const days = new Set<string>();
  const store: PlayDayStore = {
    async gameExists(slug) {
      return games.includes(slug);
    },
    async addPlayDay(slug, date) {
      const key = slug + "|" + date;
      if (days.has(key)) return false;
      days.add(key);
      return true;
    },
  };
  return { store, days };
}

function post(body: unknown, token = TOKEN) {
  return new Request("http://site/api/agent/play-day", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("site: registra o dia de jogo uma vez, recusa token, jogo e data inválidos", async () => {
  const { store, days } = memoryPlayDays();
  const now = () => Date.parse("2026-12-09T15:00:00Z");
  const call = async (body: unknown, token?: string) => {
    const response = await handleAgentPlayDay(post(body, token), { store, expectedToken: TOKEN, now });
    return { status: response.status, body: (await response.json()) as { result?: string } };
  };
  assert.deepEqual(await call({ gameSlug: "mhw", date: "2026-12-09" }), { status: 200, body: { ok: true, result: "recorded", gameSlug: "mhw", date: "2026-12-09" } });
  assert.equal((await call({ gameSlug: "mhw", date: "2026-12-09" })).body.result, "already_recorded");
  assert.equal(days.size, 1);
  assert.equal((await call({ gameSlug: "mhw", date: "2026-12-09" }, "x".repeat(40))).status, 401);
  assert.equal((await call({ gameSlug: "outro", date: "2026-12-09" })).status, 422);
  assert.equal((await call({ gameSlug: "mhw", date: "2026-02-30" })).status, 400);
  assert.equal((await call({ gameSlug: "mhw", date: "2027-06-01" })).status, 400, "longe no futuro");
  assert.equal((await call({ gameSlug: "mhw", date: "2024-01-01" })).status, 400, "longe no passado");
});

test("agente: a sessão iniciada avisa o dia (fuso do site), sem token adia, sem jogo do catálogo ignora", async () => {
  assert.equal(playDate("2026-12-10T02:30:00Z"), "2026-12-09", "23h30 em Brasília ainda é dia 9");
  const sent: unknown[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ ok: true, result: "recorded" }));
  }) as typeof fetch;
  const ctx = { signal: new AbortController().signal, log: { info() {}, warn() {}, error() {}, debug() {} }, attempt: 1 } as never;
  const event = (payload: unknown) => ({ id: "e1", type: "game.session.started", occurredAt: Date.parse("2026-12-09T20:00:00Z"), isTest: false, payload }) as never;

  const handler = createPlayDayHandler({ siteUrl: "http://site", token: () => TOKEN, fetchImpl });
  assert.equal((await handler(event({ slug: "mhw", startedAt: "2026-12-09T20:00:00Z" }), ctx)).result, "recorded");
  assert.deepEqual(sent, [{ gameSlug: "mhw", date: "2026-12-09" }]);
  assert.equal((await handler(event({ slug: null }), ctx)).result, "no_slug");

  const noToken = createPlayDayHandler({ siteUrl: "http://site", token: () => "", fetchImpl });
  await assert.rejects(noToken(event({ slug: "mhw" }), ctx), DeferEventError);
});

test("conquista anotada na Jornada (caderno) conta como feita e mantém EP e data; os dias do mapa entram na contagem", () => {
  const plan = planJourneyFinish({
    review: {
      __firstJourney: {
        status: "in_progress",
        achievementIds: ["caderno"],
        achievementMeta: { caderno: { date: "2026-12-05", episode: "EP 1" } },
      },
    },
    achievements: [
      { key: "caderno", title: "Do caderno", status: "locked", earnedAt: null },
      { key: "nada", title: "Nada", status: "locked", earnedAt: null },
    ],
    // Dias do mapa de atividade (journey_entries) chegam junto com os avisados pelo agente.
    playDays: ["2026-05-10", "2026-05-11", "2026-05-10"],
    now: new Date("2026-12-09T12:00:00Z"),
  });
  assert.deepEqual(plan.preview, [{ key: "caderno", title: "Do caderno", earnedDate: "2026-12-05", episode: "EP 1", manual: true, source: "manual", liveUrl: null }]);
  assert.equal(plan.playDayCount, 3, "10/05, 11/05 e 05/12");
  assert.equal(plan.nextEpisode, 4);
  assert.deepEqual(plan.firstJourney.achievementIds, ["caderno"]);
});
