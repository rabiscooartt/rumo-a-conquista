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
import { SteamLibrary } from "../../agent/src/modules/games/steamLibrary.ts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { ACHIEVEMENT_UNLOCKED } from "../../agent/src/modules/achievements/watcher.ts";

test("captura: Steam, emulador e sem captura por jogo; últimas captadas sem as marcadas à mão", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-capture-"));
  t.after(() => setTimeout(() => { try { rmSync(root, { recursive: true, force: true }); } catch { /* temporária */ } }, 200).unref());
  const games = [{ slug: "hollow-knight", title: "Hollow Knight" }, { slug: "hades", title: "Hades" }, { slug: "nunu", title: "Song of Nunu" }, { slug: "metro-last-light", title: "Metro: Last Light" }];
  const fake = {
    name: "fake",
    start(ctx: ModuleContext) {
      ctx.services.provide("games", {
        activeSession: () => null,
        titleForSlug: (s: string) => games.find((g) => g.slug === s)?.title ?? null,
        catalogGames: () => games,
        slugForKey: (k: string) => (k === "steam:367520" ? "hollow-knight" : null),
        steamInstalled: () => [{ appId: 287390, name: "Metro: Last Light Redux", installPath: "D:\\SteamLibrary\\steamapps\\common\\Metro Last Light Redux" }],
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

  const metro = await state("metro-last-light");
  assert.equal(metro.kind, "steam", "instalado pela Steam conta mesmo sem ter sido aberto");
  assert.equal(metro.steamInstall.appId, 287390);
  assert.match(metro.steamInstall.installPath, /Metro Last Light Redux$/);
  assert.equal(hk.steamInstall, null);

  const page = await fetch(`http://127.0.0.1:${agent.controlPort}/modules/capture/`);
  assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  const html = await page.text();
  assert.match(html, /Captura automática/);
  // Ajuda com os caminhos reais de cada sistema suportado.
  for (const needle of ["appcache", "UserGameStatsSchema_", "steam_emu.ini", "Documents", "CODEX", "Goldberg SteamEmu Saves", "GSE Saves", "steam_settings", "ainda não suportados"]) assert.ok(html.includes(needle), needle);
  assert.doesNotMatch(CAPTURE_JS, /innerHTML/);
});

test("Steam: lista os jogos instalados de todas as bibliotecas", (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-steamlib-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const steam = join(root, "Steam");
  const other = join(root, "Lib2");
  mkdirSync(join(steam, "steamapps"), { recursive: true });
  mkdirSync(join(other, "steamapps"), { recursive: true });
  writeFileSync(join(steam, "steamapps", "libraryfolders.vdf"), `"libraryfolders" { "0" { "path" "${steam.replace(/\\\\/g, "\\\\\\\\")}" } "1" { "path" "${other.replace(/\\\\/g, "\\\\\\\\")}" } }`);
  writeFileSync(join(steam, "steamapps", "appmanifest_367520.acf"), `"AppState" { "appid" "367520" "name" "Hollow Knight" "installdir" "Hollow Knight" }`);
  writeFileSync(join(other, "steamapps", "appmanifest_287390.acf"), `"AppState" { "appid" "287390" "name" "Metro: Last Light Redux" "installdir" "Metro Last Light Redux" }`);
  writeFileSync(join(other, "steamapps", "appmanifest_1.acf"), "lixo");
  const apps = new SteamLibrary(steam).installedApps().sort((a, b) => a.appId - b.appId);
  assert.deepEqual(apps.map((a) => [a.appId, a.name]), [[287390, "Metro: Last Light Redux"], [367520, "Hollow Knight"]]);
  assert.equal(apps[0].installPath, join(other, "steamapps", "common", "Metro Last Light Redux"));
});

test("jogo de teste: grava o arquivo como o RUNE, o observador real capta e o evento sai como teste", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-capture-demo-"));
  t.after(() => setTimeout(() => { try { rmSync(root, { recursive: true, force: true }); } catch { /* temporária */ } }, 200).unref());
  const config = loadConfig({
    dataDir: join(root, "data"),
    env: { RUMO_AGENT_OBS_ENABLED: "false", RUMO_AGENT_GAMES_ENABLED: "false", RUMO_AGENT_ACHIEVEMENTS_ENABLED: "false", RUMO_AGENT_CONTROL_PORT: "0", RUMO_AGENT_SITE_URL: "http://127.0.0.1:9" },
  });
  const agent = new Agent({ config, log: silentLogger, modules: [captureModule()] });
  await agent.start();
  t.after(() => agent.stop("fim"));
  const base = `http://127.0.0.1:${agent.controlPort}/modules/capture`;
  const post = (path: string, body: unknown = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const state = async () => (await (await fetch(base + "/demo/state")).json()) as {
    running: boolean; file: string; achievements: { id: string; inFile: boolean; event: { test: boolean } | null }[];
  };

  assert.equal((await post("/demo/unlock")).status, 409, "sem jogo aberto não conquista");
  assert.equal((await post("/demo/start")).status, 200);
  let s = await state();
  assert.ok(s.running);
  assert.ok(s.file.startsWith(join(root, "data", "teste-captura")), "arquivo fica na pasta de teste do programa");
  assert.match(s.file, /RUNE[\\/]999999999[\\/]achievements\.ini$/);
  assert.match(readFileSync(s.file, "utf8"), /\[TESTE_PRIMEIRO_PULO\]\r\nAchieved=0/);

  assert.equal((await post("/demo/unlock", { id: "TESTE_PRIMEIRO_PULO" })).status, 200);
  assert.match(readFileSync(s.file, "utf8"), /\[TESTE_PRIMEIRO_PULO\]\r\nAchieved=1\r\nCurProgress=0\r\nMaxProgress=0\r\nUnlockTime=[1-9]\d+/);
  // A leitura periódica (a cada 2 s) é quem capta.
  const deadline = Date.now() + 6000;
  do { await new Promise((r) => setTimeout(r, 300)); s = await state(); } while (!s.achievements[0].event && Date.now() < deadline);
  assert.equal(s.achievements[0].inFile, true);
  assert.equal(s.achievements[0].event?.test, true, "captada e marcada como teste");
  assert.equal(s.achievements[1].event, null, "só a conquistada vira evento");

  // Nova partida: começa do zero e a mesma conquista vira evento de novo (o alerta reaparece).
  await post("/demo/start");
  s = await state();
  assert.equal(s.achievements[0].event, null);
  assert.equal(s.achievements[0].inFile, false);
  await post("/demo/stop");
  assert.equal((await state()).running, false);
});
