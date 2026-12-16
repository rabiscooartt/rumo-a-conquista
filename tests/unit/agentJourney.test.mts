// Jornada de Estreia no aplicativo: caderno local de episódios e conquistas anotadas, com envio ao
// site só por confirmação explícita. Tudo em pastas temporárias e com um site falso local.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../../agent/src/store/database.ts";
import { JourneyStore, normalizeName, searchAchievements, toSitePayload } from "../../agent/src/modules/journey/store.ts";
import { journeyModule } from "../../agent/src/modules/journey/index.ts";
import { JOURNEY_JS } from "../../agent/src/modules/journey/page.ts";
import { loadConfig } from "../../agent/src/config.ts";
import { Agent } from "../../agent/src/core/agent.ts";
import { silentLogger } from "../../agent/src/logger.ts";
import { canonicalJson, handleAgentJourney, type JourneyStore as SiteJourneyStore } from "../../lib/agentSync/journey.ts";

const TOKEN = "t".repeat(40);
const CATALOG = [
  { id: "a1", title: "Bem-vindo ao Novo Mundo", description: "Conclua o prólogo", isCustom: false, completed: false, image: null, rank: null },
  { id: "a2", title: "Caçador Destemido", description: "Derrote um Rathalos", isCustom: false, completed: false, image: null, rank: null },
  { id: "a3", title: "Iceborne: Mundo Gélido", description: "Chegue ao Fim do Mundo Gélido", isCustom: false, completed: false, image: null, rank: null },
  { id: "c1", title: "Todas as Armaduras", description: "Conquista criada no Admin", isCustom: true, completed: false, image: null, rank: null },
];

const tmp = (t: { after: (fn: () => void) => void }) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-journey-"));
  t.after(() => setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* temporária */ } }, 200).unref());
  return dir;
};

test("busca pelo nome anotado no papel: ignora acento, caixa e pontuação", () => {
  assert.equal(normalizeName("Iceborne: Mundo GÉLIDO!"), "iceborne mundo gelido");
  assert.deepEqual(searchAchievements(CATALOG, "mundo gelido").map((a) => a.id), ["a3"]);
  assert.deepEqual(searchAchievements(CATALOG, "cacador").map((a) => a.id), ["a2"]);
  assert.deepEqual(searchAchievements(CATALOG, "rathalos").map((a) => a.id), ["a2"], "também procura na descrição");
  assert.deepEqual(searchAchievements(CATALOG, "   "), []);
});

test("caderno: episódios, conquistas por EP, mover entre EPs, apagar EP sem perder anotações e 'Zerei o jogo'", (t) => {
  const db = openDatabase(join(tmp(t), "agent.db"));
  t.after(() => db.close());
  let clock = Date.parse("2026-12-04T22:00:00Z");
  const store = new JourneyStore(db, () => clock);
  const j = store.start("mhw-iceborne", "Monster Hunter World: Iceborne");
  assert.throws(() => store.start("mhw-iceborne", "x"), /em andamento/);

  store.addEpisode(j.id, { date: "2026-12-01", title: "Chegada", notes: "Primeira live" });
  const two = store.addEpisode(j.id, { date: "2026-12-03", liveUrl: "https://twitch.tv/videos/1" });
  assert.deepEqual(two.episodes.map((e) => e.number), [1, 2], "número sugerido = próximo");
  assert.throws(() => store.addEpisode(j.id, { number: 2 }), /já existe/);
  assert.throws(() => store.addEpisode(j.id, { liveUrl: "javascript:alert(1)" }), /https/);
  const [ep1, ep2] = two.episodes;

  store.addAchievements(j.id, ep1.id, ["a1", "a2"]);
  const moved = store.addAchievements(j.id, ep2.id, ["a2", "c1"]);
  assert.deepEqual(moved.moved, ["a2"], "a2 sai do EP 1 e vai para o EP 2, sem duplicar");
  assert.deepEqual(moved.journey.episodes.map((e) => e.achievementIds), [["a1"], ["a2", "c1"]]);

  const payload = toSitePayload(moved.journey);
  assert.deepEqual(payload.achievementIds, ["a1", "a2", "c1"]);
  assert.deepEqual(payload.achievementMeta.a2, { episode: "EP 2", date: "2026-12-03", liveUrl: "https://twitch.tv/videos/1" });
  assert.equal(payload.status, "in_progress");

  const afterDelete = store.deleteEpisode(ep1.id);
  assert.deepEqual(afterDelete.looseAchievementIds, ["a1"], "apagar o EP não apaga a conquista anotada");

  clock += 60_000;
  const done = store.complete(j.id);
  assert.equal(done.status, "completed");
  assert.equal(toSitePayload(done).completedAt, new Date(clock).toISOString());
  assert.ok(done.pendingSend, "nada foi enviado ainda");
  store.markSent(j.id, toSitePayload(done));
  assert.equal(store.get(j.id)!.pendingSend, false);
  store.updateNotes(j.id, "Gostei muito");
  assert.equal(store.get(j.id)!.pendingSend, false, "anotação geral não vai ao site");
  store.reopen(j.id);
  assert.equal(store.get(j.id)!.pendingSend, true, "reabrir muda o que iria ao site");
  // Com a Jornada concluída, dá para começar outra do mesmo jogo só se não houver uma ativa.
  assert.throws(() => store.start("mhw-iceborne", "x"), /em andamento/);
});

test("rotas: só jogos do catálogo, só conquistas do catálogo, prévia + confirmação antes de enviar; nada vai ao site sozinho", { timeout: 30_000 }, async (t) => {
  const requests: { method: string; url: string; auth?: string; body?: unknown }[] = [];
  let routeExists = false;
  const site = createServer(async (req: IncomingMessage, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    requests.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
    res.setHeader("content-type", "application/json");
    if (req.url?.startsWith("/api/games/journey")) return res.end(JSON.stringify({ ok: true, firstJourney: { status: "in_progress", achievementIds: ["a1"] } }));
    if (req.url === "/api/agent/journey") {
      if (!routeExists) { res.statusCode = 404; return res.end("{}"); }
      return res.end(JSON.stringify({ ok: true }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  t.after(() => site.close());

  const fakeServices = {
    name: "fake-site-data",
    start(ctx: { services: { provide: (n: string, s: unknown) => void } }) {
      ctx.services.provide("games", {
        activeSession: () => null,
        titleForSlug: (s: string) => (s === "mhw-iceborne" ? "Monster Hunter World: Iceborne" : null),
        catalogGames: () => [{ slug: "mhw-iceborne", title: "Monster Hunter World: Iceborne" }],
      });
      ctx.services.provide("siteAchievements", { forGame: (s: string) => (s === "mhw-iceborne" ? CATALOG : []), ensureFresh: async () => undefined });
    },
  };
  const config = loadConfig({
    dataDir: tmp(t),
    env: {
      RUMO_AGENT_OBS_ENABLED: "false", RUMO_AGENT_GAMES_ENABLED: "false", RUMO_AGENT_ACHIEVEMENTS_ENABLED: "false",
      RUMO_AGENT_CONTROL_PORT: "0", RUMO_AGENT_SITE_URL: `http://127.0.0.1:${(site.address() as AddressInfo).port}`, RUMO_AGENT_SITE_TOKEN: TOKEN,
    },
  });
  const agent = new Agent({ config, log: silentLogger, modules: [fakeServices as never, journeyModule()] });
  await agent.start();
  t.after(() => agent.stop("fim"));
  const base = `http://127.0.0.1:${agent.controlPort}/modules/journey`;
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };

  assert.equal((await post("/start", { gameSlug: "fora-do-catalogo" })).status, 404);
  const started = await post("/start", { gameSlug: "mhw-iceborne" });
  assert.equal(started.status, 200);
  const id = started.body.journey.id as number;
  assert.equal(started.body.site.achievements, 1, "lê (só leitura) a Jornada que já está no site");
  assert.equal((await post("/start", { gameSlug: "mhw-iceborne" }, { origin: "https://evil.example" })).status, 403);

  const ep = await post("/episode", { journeyId: id, date: "2026-12-04", notes: "EP de estreia" });
  const epId = ep.body.journey.episodes[0].id as number;
  const search = await (await fetch(`${base}/search?id=${id}&q=gelido`)).json();
  assert.deepEqual(search.results.map((r: { id: string }) => r.id), ["a3"]);
  assert.equal((await post("/achievements", { journeyId: id, episodeId: epId, ids: ["nao-existe"] })).status, 400);
  const added = await post("/achievements", { journeyId: id, episodeId: epId, ids: ["a3", "c1"] });
  assert.deepEqual(added.body.journey.episodes[0].achievementIds, ["a3", "c1"]);

  // Até aqui, nenhum envio: só leituras públicas do estado da Jornada no site.
  assert.equal(requests.filter((r) => r.url.startsWith("/api/agent/")).length, 0, "nada é publicado sem a ação explícita");

  // Envio sem a confirmação da prévia atual é recusado.
  const hash = added.body.preview.hash as string;
  assert.equal((await post("/send", { id, confirm: true, hash: "outro" })).status, 409);
  assert.equal((await post("/send", { id, hash })).status, 409);

  // Site ainda sem a rota: avisa e não marca como enviado.
  const noRoute = await post("/send", { id, confirm: true, hash });
  assert.equal(noRoute.body.ok, false);
  assert.match(noRoute.body.message, /ainda não aceita/);
  assert.equal(noRoute.body.journey.pendingSend, true);

  // Com a rota: envia exatamente a prévia, com o token, e passa a "enviado".
  routeExists = true;
  const sent = await post("/send", { id, confirm: true, hash });
  assert.equal(sent.body.ok, true);
  assert.equal(sent.body.journey.pendingSend, false);
  const push = requests.filter((r) => r.url === "/api/agent/journey").at(-1)!;
  assert.equal(push.auth, `Bearer ${TOKEN}`);
  assert.deepEqual(push.body, { gameSlug: "mhw-iceborne", firstJourney: added.body.preview.payload });

  const done = await post("/complete", { id });
  assert.equal(done.body.journey.status, "completed");
  assert.equal(done.body.journey.pendingSend, true, "zerar muda o que iria ao site, mas não envia sozinho");
  assert.doesNotMatch(JOURNEY_JS, /innerHTML|insertAdjacentHTML|eval\(/);
});

test("site: POST /api/agent/journey — token, jogo existente, só conquistas do jogo, preserva o resto do review", async () => {
  const reviews = new Map<string, unknown>([["mhw", { nota: 9, texto: "ótimo", __firstJourney: { status: "in_progress", achievementIds: [] } }], ["legado", "texto antigo"]]);
  const writes: string[] = [];
  const store: SiteJourneyStore = {
    getReview: async (slug) => (reviews.has(slug) ? { review: reviews.get(slug) } : undefined),
    achievementIds: async (slug) => new Set(slug === "mhw" || slug === "legado" ? ["a1", "a2"] : []),
    setReview: async (slug, review) => { writes.push(slug); reviews.set(slug, review); },
  };
  let invalidated = 0;
  const call = (body: unknown, token = TOKEN) =>
    handleAgentJourney(new Request("http://site/api/agent/journey", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), {
      store, expectedToken: TOKEN, invalidate: () => void invalidated++,
    });
  const fj = { status: "completed", completedAt: "2026-12-04T23:00:00.000Z", achievementIds: ["a1"], achievementMeta: { a1: { episode: "EP 1", date: "2026-12-04", liveUrl: "https://twitch.tv/videos/1" } } };

  assert.equal((await handleAgentJourney(new Request("http://site", { method: "POST", body: "{}" }), { store, expectedToken: undefined })).status, 503);
  assert.equal((await call({ gameSlug: "mhw", firstJourney: fj }, "x".repeat(40))).status, 401);
  assert.equal((await call({ gameSlug: "mhw", firstJourney: { ...fj, status: "talvez" } })).status, 400);
  assert.equal((await call({ gameSlug: "mhw", firstJourney: { ...fj, achievementMeta: { a1: { liveUrl: "javascript:x" } } } })).status, 400);
  assert.equal((await call({ gameSlug: "nao-existe", firstJourney: fj })).status, 422);
  const foreign = await call({ gameSlug: "mhw", firstJourney: { ...fj, achievementIds: ["a1", "de-outro-jogo"] } });
  assert.equal(foreign.status, 422);
  assert.deepEqual(writes, [], "nada gravado nas recusas");

  const ok = await call({ gameSlug: "mhw", firstJourney: fj });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).result, "updated");
  assert.deepEqual(reviews.get("mhw"), { nota: 9, texto: "ótimo", __firstJourney: fj }, "outros campos do review intactos");
  assert.equal(invalidated, 1);
  assert.equal((await (await call({ gameSlug: "mhw", firstJourney: fj })).json()).result, "unchanged");
  assert.deepEqual(writes, ["mhw"]);

  // Como o jsonb do Postgres devolve: chaves reordenadas (tamanho, depois bytes). Reenvio idêntico = "unchanged".
  reviews.set("mhw", { nota: 9, texto: "ótimo", __firstJourney: {
    status: "completed", completedAt: fj.completedAt, achievementIds: ["a1"],
    achievementMeta: { a1: { date: "2026-12-04", episode: "EP 1", liveUrl: "https://twitch.tv/videos/1" } },
  } });
  assert.equal((await (await call({ gameSlug: "mhw", firstJourney: fj })).json()).result, "unchanged");
  assert.deepEqual(writes, ["mhw"], "reenvio idêntico não grava de novo");
  // Ordem das conquistas é conteúdo: mudar a ordem ainda conta como mudança.
  const two = { ...fj, achievementIds: ["a1", "a2"], achievementMeta: {} };
  assert.equal((await (await call({ gameSlug: "mhw", firstJourney: two })).json()).result, "updated");
  assert.equal((await (await call({ gameSlug: "mhw", firstJourney: { ...two, achievementIds: ["a2", "a1"] } })).json()).result, "updated");
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] }), '{"a":[2,{"d":1}],"b":1}');

  await call({ gameSlug: "legado", firstJourney: fj });
  assert.deepEqual(reviews.get("legado"), { __firstJourney: fj, value: "texto antigo" }, "review antigo em texto é preservado em value (regra do Admin)");
});

test("site: envio da Jornada junta com o que está no site e, ao zerar, calcula o EP como o Admin", async () => {
  const reviews = new Map<string, unknown>([["mhw", { nota: 9, __firstJourney: {
    status: "in_progress", startedAt: "2026-12-01", achievementIds: ["a1"],
    achievementMeta: { a1: { episode: "EP 1", date: "2026-12-01" }, "mhw-final-mastery": { date: "2026-12-20" }, extra: { episode: "EP 9" } },
  } }]]);
  const store: SiteJourneyStore = {
    getReview: async (slug) => (reviews.has(slug) ? { review: reviews.get(slug) } : undefined),
    achievementIds: async () => new Set(["a1", "a2", "a3"]),
    setReview: async (slug, review) => { reviews.set(slug, review); },
    finishInputs: async () => ({
      achievements: [
        { key: "a1", title: "A1", status: "completed", earnedAt: "2026-12-01T22:00:00Z" },
        { key: "a2", title: "A2", status: "completed", earnedAt: "2026-12-05T22:00:00Z" },
        { key: "a3", title: "A3", status: "locked", earnedAt: null },
      ],
      playDays: ["2026-12-01", "2026-12-05"],
      lives: [{ date: "2026-12-05", number: 7, url: "https://youtube.com/watch?v=7", title: "MHW DIA 7", publishedAt: "2026-12-05T21:00:00Z" }],
    }),
  };
  const call = (firstJourney: unknown) =>
    handleAgentJourney(new Request("http://site/api/agent/journey", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ gameSlug: "mhw", firstJourney }) }), { store, expectedToken: TOKEN });

  // Em andamento: só a lista do app; o resto do site fica.
  assert.equal((await (await call({ status: "in_progress", achievementIds: ["a1", "a2"], achievementMeta: { a2: { date: "2026-12-05" } } })).json()).result, "updated");
  const mid = (reviews.get("mhw") as { __firstJourney: Record<string, any> }).__firstJourney;
  assert.equal(mid.startedAt, "2026-12-01", "início da Jornada mantido");
  assert.deepEqual(mid.achievementIds, ["a1", "a2"]);
  assert.deepEqual(mid.achievementMeta["mhw-final-mastery"], { date: "2026-12-20" }, "Maestria Final mantida");
  assert.deepEqual(mid.achievementMeta.extra, { episode: "EP 9" }, "anotação do Admin mantida");
  assert.deepEqual(mid.achievementMeta.a1, { episode: "EP 1", date: "2026-12-01" }, "o que não veio fica");

  // Zerou: mesmo cálculo do Admin — EP pela live do dia, o anotado à mão fica.
  assert.equal((await (await call({ status: "completed", achievementIds: ["a1", "a2"], achievementMeta: {} })).json()).result, "updated");
  const done = (reviews.get("mhw") as { nota: number; __firstJourney: Record<string, any> });
  assert.equal(done.nota, 9);
  assert.equal(done.__firstJourney.status, "completed");
  assert.ok(done.__firstJourney.completedAt);
  assert.equal(done.__firstJourney.startedAt, "2026-12-01");
  assert.equal(done.__firstJourney.achievementMeta.a1.episode, "EP 1", "EP anotado à mão mantido");
  assert.equal(done.__firstJourney.achievementMeta.a2.episode, "EP 7", "EP pela live do dia");
  assert.equal(done.__firstJourney.achievementMeta.a2.liveUrl, "https://youtube.com/watch?v=7");
  assert.deepEqual(done.__firstJourney.achievementMeta["mhw-final-mastery"], { date: "2026-12-20" });
  // Reenvio igual depois de zerar não grava de novo.
  assert.equal((await (await call({ status: "completed", achievementIds: ["a1", "a2"], achievementMeta: {} })).json()).result, "unchanged");
});
