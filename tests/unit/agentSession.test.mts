// Parte D — preparação da sessão: versão do jogo (oficial / não oficial), conquistas online fora
// da Maestria e das sugestões na versão não oficial, e modo sem spoiler no overlay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SiteAchievementsCache, type SiteAchievement } from "../../agent/src/modules/achievements/siteAchievements.ts";
import { evaluateMastery } from "../../agent/src/modules/mastery/criteria.ts";
import { SECRET_NAME, spoilerFreePresentation } from "../../agent/src/modules/overlay/index.ts";
import { toPresentation } from "../../agent/src/modules/overlay/hub.ts";
import type { Alert } from "../../agent/src/modules/alerts/alertStore.ts";
import { silentLogger } from "../../agent/src/logger.ts";
import { countsInVersion, normalizeAchievementVersion, suggestsOnline } from "../../lib/achievements/version.ts";
import { handleAgentGameVersion, type GameVersionStore } from "../../lib/agentSync/gameVersion.ts";

const TOKEN = "t".repeat(40);
const ach = (id: string, completed: boolean, extra: Partial<SiteAchievement> = {}): SiteAchievement => ({
  id, title: id.toUpperCase(), description: null, image: null, rank: null, isCustom: false, completed, ...extra,
});

test("site e agente: a regra da versão é a mesma (online só sai na não oficial)", () => {
  assert.equal(countsInVersion({ isOnline: true }, "unofficial"), false);
  assert.equal(countsInVersion({ isOnline: true }, "official"), true);
  assert.equal(countsInVersion({ isOnline: true }, undefined), true);
  assert.equal(countsInVersion({}, "unofficial"), true);
  assert.equal(normalizeAchievementVersion("qualquer"), "official");
  assert.equal(suggestsOnline({ title: "Parceiro", description: "Vença uma partida no modo cooperativo" }), true);
  assert.equal(suggestsOnline({ title: "Multiplayer", description: "" }), true);
  assert.equal(suggestsOnline({ title: "Fim da jornada", description: "Derrote o chefe final" }), false);
});

test("Maestria: na versão não oficial, conquistas online não contam; na oficial, contam", () => {
  const list = [ach("a", true), ach("b", true), ach("online", false, { isOnline: true })];
  const official = evaluateMastery(list, { journeyIds: [], achievementVersion: "official" });
  assert.deepEqual([official.eligible, official.complete], [3, false]);
  const unofficial = evaluateMastery(list, { journeyIds: [], achievementVersion: "unofficial" });
  assert.deepEqual([unofficial.eligible, unofficial.complete], [2, true]);
  // Antes da última conquista (b), ainda não havia Maestria.
  assert.equal(evaluateMastery(list, { journeyIds: [], achievementVersion: "unofficial" }, { assumeLocked: "b" }).complete, false);
});

test("catálogo do agente: lê online/secreta e a versão; a escolha local vale na hora e fica pendente até o site confirmar", async () => {
  const state = new Map<string, unknown>();
  const body = {
    games: [{ slug: "hk", title: "Hollow Knight", achievementVersion: "official" }],
    achievementsBySlug: {
      hk: [
        { legacy_id: "a", title: "A", achievement_progress: [{ status: "completed" }] },
        { legacy_id: "o", title: "Online", is_online: true, achievement_progress: [] },
        { legacy_id: "s", title: "Segredo", is_secret: true, achievement_progress: [] },
      ],
    },
  };
  const cache = new SiteAchievementsCache({
    siteUrl: "http://site",
    state: { get: (k) => state.get(k) as never, set: (k, v) => void state.set(k, v) },
    log: silentLogger,
    fetchImpl: (async () => new Response(JSON.stringify(body))) as typeof fetch,
  });
  await cache.ensureFresh(true);
  assert.equal(cache.byId("hk", "o")?.isOnline, true);
  assert.equal(cache.byId("hk", "s")?.isSecret, true);
  assert.equal(cache.version("hk"), "official");
  assert.deepEqual(cache.counted("hk").map((a) => a.id), ["a", "o", "s"]);

  cache.setLocalVersion("hk", "unofficial", false, 1);
  assert.equal(cache.version("hk"), "unofficial");
  assert.equal(cache.game("hk")?.achievementVersion, "unofficial");
  assert.deepEqual(cache.counted("hk").map((a) => a.id), ["a", "s"]);
  assert.deepEqual(cache.pendingVersions().map((p) => p.slug), ["hk"]);
  cache.setLocalVersion("hk", "unofficial", true, 2);
  assert.deepEqual(cache.pendingVersions(), []);
  assert.deepEqual(state.get("gameVersions"), { hk: { version: "unofficial", synced: true, at: 2 } }, "persistida entre reinícios");
});

test("overlay sem spoiler: sem imagem e sem descrição; nome escondido só na secreta; Maestria inalterada", () => {
  const alert = {
    kind: "achievement", title: "Segredo", isTest: false, gameSlug: "hk", subjectId: "s",
    payload: { name: "Segredo", description: "Derrote o Rei", image: "https://cdn/x.png", gameTitle: "Hollow Knight" },
  } as unknown as Alert;
  const base = toPresentation(alert);
  const normal = spoilerFreePresentation(base, false);
  assert.deepEqual([normal.kind === "achievement" && normal.name, normal.image, normal.kind === "achievement" && normal.description], ["Segredo", null, null]);
  const secret = spoilerFreePresentation(base, true);
  assert.equal(secret.kind === "achievement" && secret.name, SECRET_NAME);
  const mastery = toPresentation({ kind: "mastery", title: "HK", isTest: false, payload: { gameTitle: "HK" } } as unknown as Alert);
  assert.deepEqual(spoilerFreePresentation(mastery, true), mastery);
});

function memoryVersions(initial: Record<string, "official" | "unofficial">) {
  const db = { ...initial };
  const store: GameVersionStore = {
    async getVersion(slug) { return db[slug] ?? null; },
    async setVersion(slug, version) { db[slug] = version; },
  };
  return { db, store };
}
const post = (body: unknown, token = TOKEN) =>
  new Request("http://site/api/agent/game-version", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

test("rota do site: token obrigatório, validação, jogo inexistente, alteração e repetição idempotente", async () => {
  const { db, store } = memoryVersions({ hk: "official" });
  let invalidated = 0;
  const deps = { store, expectedToken: TOKEN, invalidate: () => void (invalidated += 1) };

  assert.equal((await handleAgentGameVersion(post({ gameSlug: "hk", version: "unofficial" }), { ...deps, expectedToken: undefined })).status, 503);
  assert.equal((await handleAgentGameVersion(post({ gameSlug: "hk", version: "unofficial" }, "x".repeat(40)), deps)).status, 401);
  assert.equal((await handleAgentGameVersion(post({ gameSlug: "hk", version: "pirata" }), deps)).status, 400);
  assert.equal((await handleAgentGameVersion(post({ gameSlug: "../x", version: "official" }), deps)).status, 400);
  assert.equal((await handleAgentGameVersion(post({ gameSlug: "nao-existe", version: "official" }), deps)).status, 422);

  const updated = await handleAgentGameVersion(post({ gameSlug: "hk", version: "unofficial" }), deps);
  assert.equal(updated.status, 200);
  assert.equal(((await updated.json()) as { result: string }).result, "updated");
  assert.equal(db.hk, "unofficial");
  const again = await handleAgentGameVersion(post({ gameSlug: "hk", version: "unofficial" }), deps);
  assert.equal(((await again.json()) as { result: string }).result, "unchanged");
  assert.equal(invalidated, 1, "o cache público só é invalidado quando algo muda");
});

test("ponta a ponta no agente: preparar sessão grava local, envia a versão ao site, reenvia se o site cair, e o spoiler vale por jogo", async (t) => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { createServer } = await import("node:http");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { loadConfig } = await import("../../agent/src/config.ts");
  const { Agent } = await import("../../agent/src/core/agent.ts");
  const { achievementsModule } = await import("../../agent/src/modules/achievements/index.ts");
  const { libraryModule } = await import("../../agent/src/modules/library/index.ts");
  const { sessionModule } = await import("../../agent/src/modules/session/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "agent-session-"));
  t.after(() => setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* temporária */ } }, 200).unref());

  let siteUp = false;
  const versionCalls: Array<{ auth: string | undefined; body: unknown }> = [];
  let siteVersion = "official";
  const site = createServer((req, res) => {
    if (req.url?.startsWith("/api/games/catalog")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({
        games: [{ slug: "hk", title: "Hollow Knight", achievementVersion: siteVersion }],
        achievementsBySlug: { hk: [
          { legacy_id: "a", title: "A", achievement_progress: [] },
          { legacy_id: "o", title: "Online", is_online: true, achievement_progress: [] },
        ] },
      }));
    }
    if (req.url === "/api/agent/game-version") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (!siteUp) { res.writeHead(503); return res.end("{}"); }
        const body = JSON.parse(raw) as { version: string };
        versionCalls.push({ auth: req.headers.authorization, body });
        siteVersion = body.version;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: "updated" }));
      });
      return;
    }
    res.end();
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  t.after(() => site.close());
  const port = (site.address() as import("node:net").AddressInfo).port;

  const fakeGames = {
    name: "fake-games",
    start(ctx: { services: { provide: (n: string, s: unknown) => void } }) {
      ctx.services.provide("games", {
        activeSession: () => null,
        titleForSlug: (s: string) => (s === "hk" ? "Hollow Knight" : null),
        catalogGames: () => [{ slug: "hk", title: "Hollow Knight" }],
        slugForKey: () => null,
        mapExe: () => "",
      });
    },
  };
  const config = loadConfig({
    dataDir: join(dir, "data"),
    env: { RUMO_AGENT_OBS_ENABLED: "false", RUMO_AGENT_GAMES_ENABLED: "false", RUMO_AGENT_CONTROL_PORT: "0", RUMO_AGENT_SITE_URL: `http://127.0.0.1:${port}`, RUMO_AGENT_SITE_TOKEN: TOKEN },
  });
  const agent = new Agent({ config, log: silentLogger, modules: [fakeGames as never, libraryModule(), achievementsModule({ providers: [] }), sessionModule()] });
  await agent.start();
  t.after(() => agent.stop("fim"));
  const base = `http://127.0.0.1:${agent.controlPort}/modules/session`;
  const prepare = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}/prepare`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  const before = (await (await fetch(`${base}/status?slug=hk`)).json()) as { game: { version: string; online: number } };
  assert.deepEqual([before.game.version, before.game.online], ["official", 1]);

  // Site fora do ar: a versão vale no agente na hora e fica pendente.
  let r = (await (await prepare({ gameSlug: "hk", version: "unofficial", spoiler: true })).json()) as { sync: { synced: boolean }; game: { version: string; spoiler: boolean; local: { synced: boolean } } };
  assert.deepEqual([r.sync.synced, r.game.version, r.game.spoiler, r.game.local.synced], [false, "unofficial", true, false]);

  // Site de volta: preparar de novo reenvia, com o token, e o site confirma.
  siteUp = true;
  r = (await (await prepare({ gameSlug: "hk", version: "unofficial", spoiler: true })).json()) as typeof r;
  assert.deepEqual([r.sync.synced, r.game.local.synced], [true, true]);
  assert.deepEqual(versionCalls, [{ auth: `Bearer ${TOKEN}`, body: { gameSlug: "hk", version: "unofficial" } }]);

  // Spoiler desligado no jogo; validações e mesma origem.
  r = (await (await prepare({ gameSlug: "hk", version: "unofficial", spoiler: false })).json()) as typeof r;
  assert.equal(r.game.spoiler, false);
  assert.equal(versionCalls.length, 1, "versão igual e confirmada: não reenvia");
  assert.equal((await prepare({ gameSlug: "fora", version: "official" })).status, 404);
  assert.equal((await prepare({ gameSlug: "hk", version: "pirata" })).status, 400);
  assert.equal((await prepare({ gameSlug: "hk", version: "official" }, { origin: "https://evil.example" })).status, 403);
  assert.match(await (await fetch(`${base}/`)).text(), /Preparar sessão/);
});
