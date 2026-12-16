// Aba "Captura automática": como cada jogo é captado (Steam, emulador, nenhum) e as últimas captadas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../../agent/src/config.ts";
import { Agent } from "../../agent/src/core/agent.ts";
import type { ModuleContext } from "../../agent/src/core/module.ts";
import { silentLogger } from "../../agent/src/logger.ts";
import { captureModule } from "../../agent/src/modules/capture/index.ts";
import { CAPTURE_JS } from "../../agent/src/modules/capture/page.ts";
import { ACHIEVEMENT_UNLOCKED } from "../../agent/src/modules/achievements/watcher.ts";

test("captura: Steam, emulador e sem captura por jogo; últimas captadas sem as marcadas à mão", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-capture-"));
  t.after(() => setTimeout(() => { try { rmSync(root, { recursive: true, force: true }); } catch { /* temporária */ } }, 200).unref());
  const games = [{ slug: "hollow-knight", title: "Hollow Knight" }, { slug: "hades", title: "Hades" }, { slug: "nunu", title: "Song of Nunu" }];
  const fake = {
    name: "fake",
    start(ctx: ModuleContext) {
      ctx.services.provide("games", {
        activeSession: () => null,
        titleForSlug: (s: string) => games.find((g) => g.slug === s)?.title ?? null,
        catalogGames: () => games,
        slugForKey: (k: string) => (k === "steam:367520" ? "hollow-knight" : null),
      });
      const now = Date.now();
      ctx.db.prepare("INSERT INTO game_mappings (detection_key, slug, title, ignored, origin, created_at, updated_at) VALUES (?, ?, ?, 0, 'auto', ?, ?)")
        .run("steam:367520", "hollow-knight", "Hollow Knight", now, now);
      ctx.db.prepare("INSERT INTO achievement_sources (provider, source_key, baseline_at, last_read_at, last_fingerprint, last_error) VALUES (?, ?, ?, ?, NULL, NULL)")
        .run("steam-local", "steam:367520", now, now);
      ctx.db.prepare(
        `INSERT INTO game_library (id, exe_name, exe_path, install_dir, slug, emulator, app_id, auto_capture, detection, created_at, updated_at)
         VALUES ('e1', 'hades.exe', 'C:\\Games\\Hades\\hades.exe', 'C:\\Games\\Hades', 'hades', 'codex', '1145360', 0, ?, ?, ?)`,
      ).run(JSON.stringify({ automatic: true, summary: "CODEX detectado" }), now, now);
      const unlock = (source: string, externalId: string) => ctx.events.record({
        type: ACHIEVEMENT_UNLOCKED, source, dedupeKey: `t:${source}:${externalId}`,
        payload: { provider: "steam", sourceKey: "steam:367520", externalId, name: `Conquista ${externalId}`, unlockedAt: new Date(now).toISOString(), timestampKind: "source" },
      });
      unlock("steam-local", "FALSE_KNIGHT");
      unlock("operator", "MANUAL");
    },
  };
  const config = loadConfig({
    dataDir: join(root, "data"),
    env: { RUMO_AGENT_OBS_ENABLED: "false", RUMO_AGENT_GAMES_ENABLED: "false", RUMO_AGENT_ACHIEVEMENTS_ENABLED: "false", RUMO_AGENT_CONTROL_PORT: "0", RUMO_AGENT_SITE_URL: "http://127.0.0.1:9" },
  });
  const agent = new Agent({ config, log: silentLogger, modules: [fake as never, captureModule()] });
  await agent.start();
  t.after(() => agent.stop("fim"));
  const state = async (slug: string) => (await (await fetch(`http://127.0.0.1:${agent.controlPort}/modules/capture/state?slug=${slug}`)).json()).capture;

  const hk = await state("hollow-knight");
  assert.equal(hk.kind, "steam");
  assert.deepEqual(hk.steamKeys, ["steam:367520"]);
  assert.equal(hk.sources.length, 1);
  assert.deepEqual(hk.recent.map((r: { name: string }) => r.name), ["Conquista FALSE_KNIGHT"], "a marcada à mão fica fora");

  const hades = await state("hades");
  assert.equal(hades.kind, "emulator");
  assert.equal(hades.emulatorEntry.autoCapture, false);
  assert.equal(hades.emulatorEntry.emulator, "codex");

  const nunu = await state("nunu");
  assert.equal(nunu.kind, "none");
  assert.equal(nunu.recent.length, 0);

  const page = await fetch(`http://127.0.0.1:${agent.controlPort}/modules/capture/`);
  assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  assert.match(await page.text(), /Captura automática/);
  assert.doesNotMatch(CAPTURE_JS, /innerHTML/);
});
