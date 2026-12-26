import { test } from "node:test";
import assert from "node:assert/strict";
import { liveEpisodeFor } from "../../lib/achievements/progressEpisodes.ts";
import { gameEpisodeNumber, gameLives, liveEpisodeNumber, liveForDate, liveIsFromGame } from "../../lib/achievements/liveEpisodes.ts";
import { planJourneyFinish } from "../../lib/journey/finish.ts";

const GAME = "Monster Hunter: World - Iceborne";
const videos = [
  { id: "a36", title: "🏆 MONSTER HUNTER ICEBORNE - DIA 36 | APRENDENDO NOVA ARMA", publishedAt: "2026-08-15T12:40:51Z" },
  { id: "a28b", title: "🏆 MONSTER HUNTER ICEBORNE - DIA 28 | EU NÃO SEI", publishedAt: "2026-07-26T07:00:11Z" },
  { id: "a28", title: "🏆 MONSTER HUNTER ICEBORNE - DIA 28 | EU NÃO SEI", publishedAt: "2026-07-26T06:04:50Z" },
  { id: "a34", title: "🏆 MONSTER HUNTER ICEBORNE - DIA 34 | VAMO TOMAR UMA ?", publishedAt: "2026-08-09T00:31:55Z" },
  { id: "h1", title: "🏆 HOLLOW KNIGHT - DIA 3 | RUMO À CONQUISTA", publishedAt: "2026-08-10T12:00:00Z" },
  { id: "s", title: "Melhores momentos do mês", publishedAt: "2026-08-11T12:00:00Z" },
];

test("número do EP no título: DIA, EP, Episódio", () => {
  assert.equal(liveEpisodeNumber("🏆 MONSTER HUNTER ICEBORNE - DIA 36 | X"), 36);
  assert.equal(liveEpisodeNumber("Hollow Knight EP 07"), 7);
  assert.equal(liveEpisodeNumber("Hollow Knight - Episódio 12"), 12);
  assert.equal(liveEpisodeNumber("Melhores momentos"), null);
});

test("a live é do jogo pelo nome antes do número", () => {
  assert.equal(liveIsFromGame(videos[0].title, GAME), true);
  assert.equal(liveIsFromGame(videos[4].title, GAME), false);
  assert.equal(liveIsFromGame("🏆 MONSTER HUNTER RISE - DIA 2", GAME), false);
});

test("chamada antes do nome do jogo e número só com #", () => {
  const recent = [
    { id: "n38", title: "JÁ CAIU DED BOCA NO PERU ? | MONSTER HUNTER ICEBORNE #38 |", publishedAt: "2026-12-26T13:15:47Z", startedAt: "2026-12-25T21:20:08Z", endedAt: "2026-12-26T00:31:34Z" },
    { id: "n37", title: "VOLTEI, NÃO CONTA PRA NINGUÉM | MONSTER HUNTER ICEBORNE #37 |", publishedAt: "2026-12-25T06:13:17Z", startedAt: "2026-12-24T19:00:31Z", endedAt: "2026-12-24T23:34:35Z" },
  ];
  const lives = gameLives(recent, GAME);
  assert.deepEqual(lives.map((live) => [live.number, live.date]), [[37, "2026-12-24"], [38, "2026-12-25"]], "vale quando a live começou");
  assert.equal(liveEpisodeFor(lives, "2026-12-25")?.episode, "EP 38");
  assert.equal(liveEpisodeFor([lives[0]], "2026-12-25"), null, "a live do dia ainda não apareceu: espera");
  assert.equal(gameEpisodeNumber("VAMO | MOUSE: P.I. FOR HIRE  #EP15", "Mouse - P.I For Hire"), 15);
  assert.equal(gameEpisodeNumber("MEU TOP #1 | HOLLOW KNIGHT #4", GAME), null);
  assert.equal(gameEpisodeNumber("MEU TOP #1 | MONSTER HUNTER ICEBORNE #40", GAME), 40);
});

test("lives do jogo em ordem, EP repetido conta uma vez, data no fuso do site", () => {
  const lives = gameLives(videos, GAME);
  assert.deepEqual(lives.map((live) => [live.number, live.date]), [[28, "2026-07-26"], [34, "2026-08-08"], [36, "2026-08-15"]]);
  assert.equal(lives[0].url, "https://www.youtube.com/watch?v=a28");
  assert.equal(liveForDate(lives, "2026-08-15")?.number, 36);
  assert.equal(liveForDate(lives, "2026-08-09")?.number, 34, "live que passou da meia-noite");
  assert.equal(liveForDate(lives, "2026-08-12"), null);
});

test("prévia: EP da live do dia, link da live e próximo EP = última live + 1", () => {
  const plan = planJourneyFinish({
    review: { __firstJourney: { status: "in_progress", achievementMeta: { m: { episode: "EP 1", date: "2026-12-05" } } } },
    achievements: [
      { key: "x", title: "Na live", status: "completed", earnedAt: "2026-08-15T15:00:00Z" },
      { key: "y", title: "Sem live", status: "completed", earnedAt: "2026-08-12T15:00:00Z" },
      { key: "m", title: "Anotada", status: "locked", earnedAt: null },
    ],
    playDays: ["2026-08-12"],
    lives: gameLives(videos, GAME),
    now: new Date("2026-12-09T12:00:00Z"),
  });
  const byKey = Object.fromEntries(plan.preview.map((item) => [item.key, item]));
  assert.equal(byKey.x.episode, "EP 36");
  assert.equal(byKey.x.source, "live");
  assert.equal(byKey.x.liveUrl, "https://www.youtube.com/watch?v=a36");
  assert.equal(byKey.y.source, "days");
  assert.equal(byKey.m.episode, "EP 1");
  assert.equal(byKey.m.source, "manual");
  assert.equal(plan.nextEpisode, 37);
  assert.equal(plan.episodeSource, "lives");
  assert.equal((plan.firstJourney.achievementMeta as Record<string, Record<string, unknown>>).x.liveUrl, "https://www.youtube.com/watch?v=a36");
});
