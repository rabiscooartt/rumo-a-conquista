// "Marcar conquistas": rascunho local com data, nada vai ao site antes de "Publicar", e a publicação
// usa o mesmo caminho do desbloqueio manual (site falso com o handler real do site).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../../agent/src/config.ts";
import { Agent } from "../../agent/src/core/agent.ts";
import { silentLogger } from "../../agent/src/logger.ts";
import { achievementsModule } from "../../agent/src/modules/achievements/index.ts";
import { checkDate, instantForDay, localDay, marksModule } from "../../agent/src/modules/marks/index.ts";
import { MARKS_HTML, MARKS_JS } from "../../agent/src/modules/marks/page.ts";
import { handleAgentAchievementUnlock } from "../../lib/agentSync/achievementUnlock.ts";
import { memoryStore, sampleDb, TOKEN, type MemoryDb } from "../fixtures/agentSiteMemoryStore.mts";

const tmp = (t: { after: (fn: () => void) => void }) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-marks-"));
  t.after(() => setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* temporária */ } }, 200).unref());
  return dir;
};

function catalogFrom(db: MemoryDb) {
  const achievementsBySlug: Record<string, unknown[]> = {};
  for (const a of db.achievements) {
    const progress = db.progress.get(a.id);
    (achievementsBySlug[a.game_slug] ??= []).push({
      legacy_id: a.legacy_id, id: a.id, title: a.title, is_custom: a.is_custom === true,
      achievement_progress: progress ? [{ status: progress.status }] : [],
    });
  }
  return {
    ok: true,
    games: [
      { slug: "hollow-knight", title: "Hollow Knight", status: "progress", firstJourney: { status: "in_progress", achievementIds: [] } },
      { slug: "hades", title: "Hades", status: "backlog", backlogOrder: 3 },
    ],
    achievementsBySlug,
  };
}

async function setup(t: { after: (fn: () => void) => void }) {
  const root = tmp(t);
  const db = sampleDb();
  let unlockCalls = 0;
  const site = createServer(async (req, res) => {
    if (req.url?.startsWith("/api/games/catalog")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(catalogFrom(db)));
    }
    if (req.url === "/api/agent/achievements") {
      unlockCalls += 1;
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const response = await handleAgentAchievementUnlock(
        new Request("http://site/api/agent/achievements", { method: "POST", headers: req.headers as Record<string, string>, body: Buffer.concat(chunks) }),
        { store: memoryStore(db), expectedToken: TOKEN },
      );
      res.writeHead(response.status, { "content-type": "application/json" });
      return res.end(await response.text());
    }
    res.end();
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  t.after(() => site.close());
  const fakeGames = {
    name: "fake-games",
    start(ctx: { services: { provide: (n: string, s: unknown) => void } }) {
      ctx.services.provide("games", {
        activeSession: () => ({ id: "s1", slug: "hollow-knight", title: "Hollow Knight", detectionKey: "exe:hk.exe" }),
        titleForSlug: (s: string) => ({ "hollow-knight": "Hollow Knight", hades: "Hades" })[s] ?? null,
        catalogGames: () => [{ slug: "hollow-knight", title: "Hollow Knight" }, { slug: "hades", title: "Hades" }],
        slugForKey: () => null,
      });
    },
  };
  const config = loadConfig({
    dataDir: join(root, "data"),
    env: {
      RUMO_AGENT_OBS_ENABLED: "false", RUMO_AGENT_GAMES_ENABLED: "false", RUMO_AGENT_ACHIEVEMENTS_ENABLED: "false", RUMO_AGENT_CONTROL_PORT: "0",
      RUMO_AGENT_SITE_URL: `http://127.0.0.1:${(site.address() as AddressInfo).port}`, RUMO_AGENT_SITE_TOKEN: TOKEN,
    },
  });
  Object.assign(config.events, { pollIntervalMs: 20 });
  const agent = new Agent({ config, log: silentLogger, modules: [fakeGames as never, achievementsModule({ providers: [] }), marksModule()] });
  await agent.start();
  t.after(() => agent.stop("fim"));
  const base = `http://127.0.0.1:${agent.controlPort}/modules/marks`;
  const wait = async (cond: () => boolean | Promise<boolean>, ms = 10_000) => {
    const deadline = Date.now() + ms;
    while (!(await cond())) {
      if (Date.now() > deadline) throw new Error("timeout");
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  await wait(async () => (await (await fetch(`http://127.0.0.1:${agent.controlPort}/status`)).json()).connections.find((c: { name: string }) => c.name === "site").state === "connected");
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const state = async (slug = "") => (await fetch(`${base}/state${slug ? `?slug=${slug}` : ""}`)).json();
  const progressOf = (legacy: string) => db.progress.get(db.achievements.find((a) => a.legacy_id === legacy)!.id);
  return { db, base, post, state, wait, progressOf, unlocks: () => unlockCalls };
}

test("datas: valida o dia, recusa futuro e antes de 2003; envia meio-dia local sem passar de agora", () => {
  const now = new Date(2026, 11, 15, 9, 30).getTime();
  assert.equal(localDay(now), "2026-12-15");
  assert.equal(checkDate("2026-12-10", now), "2026-12-10");
  assert.throws(() => checkDate("2026-12-16", now), /futuro/);
  assert.throws(() => checkDate("2002-12-31", now), /2003/);
  assert.throws(() => checkDate("2026-02-30", now), /inválida/);
  assert.throws(() => checkDate("15/12/2026", now), /AAAA-MM-DD/);
  assert.equal(instantForDay("2026-12-10", now), new Date(2026, 11, 10, 12).getTime());
  assert.equal(instantForDay("2026-12-15", now), now);
});

test("marcar fica só no PC; publicar envia com a data marcada e não duplica", async (t) => {
  const s = await setup(t);
  let st = await s.state();
  assert.equal(st.slug, "hollow-knight", "abre no jogo da sessão");
  assert.equal(st.achievements.length, 3);
  assert.deepEqual(
    st.games.map((g: { slug: string; status: string; backlogOrder: number | null; journey: string | null }) => [g.slug, g.status, g.backlogOrder, g.journey]),
    [["hollow-knight", "progress", null, "in_progress"], ["hades", "planned", 3, null]],
    "status do jogo, fila e Jornada vêm do site",
  );

  assert.equal((await s.post("/mark", { slug: "hollow-knight", achievementId: "hk-1", date: "2026-03-04" })).status, 201);
  assert.equal((await s.post("/mark", { slug: "hollow-knight", achievementId: "hk-2" })).status, 201);
  assert.equal((await s.post("/mark", { slug: "hollow-knight", achievementId: "nao-existe" })).status, 404);
  assert.equal((await s.post("/mark", { slug: "jogo-fora", achievementId: "hk-1" })).status, 404);
  assert.equal((await s.post("/mark", { slug: "hollow-knight", achievementId: "hk-1", date: "2999-01-01" })).status, 400);
  assert.equal((await s.post("/unmark", { slug: "hollow-knight", achievementId: "hk-2" })).status, 200);

  st = await s.state("hollow-knight");
  assert.deepEqual(st.drafts.map((d: { achievementId: string; date: string; gameTitle: string }) => [d.achievementId, d.date, d.gameTitle]), [["hk-1", "2026-03-04", "Hollow Knight"]]);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(s.unlocks(), 0, "nada vai ao site antes de publicar");

  const published = await (await s.post("/publish", {})).json();
  assert.equal(published.published.length, 1);
  await s.wait(() => s.progressOf("hk-1")?.status === "completed");
  assert.equal(s.progressOf("hk-1")?.earned_at, "2026-03-04");
  await s.wait(async () => (await s.state("hollow-knight")).marks[0].sync.status === "completed");

  st = await s.state("hollow-knight");
  assert.equal(st.drafts.length, 0);
  assert.ok(st.marks[0].publishedAt, "a marcação publicada fica guardada");
  assert.equal((await s.post("/unmark", { slug: "hollow-knight", achievementId: "hk-1" })).status, 409);
  assert.equal((await s.post("/mark", { slug: "hollow-knight", achievementId: "hk-1" })).status, 409);
  assert.equal((await s.post("/publish", {})).status, 400, "nada para publicar");
  assert.equal(s.unlocks(), 1);
});

test("tela: página servida com CSP e texto só via textContent", async (t) => {
  const s = await setup(t);
  const page = await fetch(`${s.base}/`);
  assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  assert.match(await page.text(), /Marcar conquistas/);
  assert.match(MARKS_HTML, /Publicar/);
  assert.doesNotMatch(MARKS_JS, /innerHTML/);
});

test("busca única: acha a conquista pelo nome ou por um acontecimento descrito", async () => {
  const { MARKS_SEARCH_JS } = await import("../../agent/src/modules/marks/page.ts");
  const score = new Function(`${MARKS_SEARCH_JS}; return achievementScore;`)() as (q: string, t: string, d: string | null) => number;
  const list = [
    { title: "Falso Cavaleiro", description: "Derrote o Falso Cavaleiro." },
    { title: "Protetora", description: "Derrote Hornet em Greenpath." },
    { title: "Colecionador", description: "Encontre todas as larvas presas." },
    { title: "Rápido", description: "Termine o jogo em menos de 5 horas." },
  ];
  const best = (q: string) => list.map((a) => ({ a, s: score(q, a.title, a.description) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s).map((x) => x.a.title);
  assert.equal(best("falso cavaleiro")[0], "Falso Cavaleiro", "pelo nome");
  assert.equal(best("Cavaléiro")[0], "Falso Cavaleiro", "sem acento e parcial");
  assert.equal(best("derrotei a hornet lá no greenpath")[0], "Protetora", "acontecimento descrito");
  assert.equal(best("salvei as larvas")[0], "Colecionador", "plural e outra forma da palavra");
  assert.equal(best("zerei em 4 horas")[0], "Rápido");
  assert.deepEqual(best("o de a"), [], "só palavras comuns não acha nada");
  assert.deepEqual(best("pescaria"), [], "sem relação não aparece");
});
