// Parte C — "Meus jogos": detecção do emulador (só leitura), leitura dos arquivos de conquistas e
// captura automática ponta a ponta. Pastas temporárias imitam a pasta do jogo e as do emulador.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectGame, type DetectionPaths } from "../../agent/src/modules/library/detect.ts";
import { libraryModule } from "../../agent/src/modules/library/index.ts";
import { EmulatorFilesProvider, parseGoldberg, parseIni } from "../../agent/src/modules/achievements/providers/emulatorFiles.ts";
import { achievementsModule } from "../../agent/src/modules/achievements/index.ts";
import { LIBRARY_JS } from "../../agent/src/modules/library/page.ts";
import { loadConfig } from "../../agent/src/config.ts";
import { Agent } from "../../agent/src/core/agent.ts";
import { silentLogger } from "../../agent/src/logger.ts";

const tmp = (t: { after: (fn: () => void) => void }, prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* temporária */ } }, 200).unref());
  return dir;
};
const file = (path: string, text = "") => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const ini = (entries: Array<[string, boolean, number]>) =>
  entries.map(([id, ok, t]) => `[${id}]\nAchieved=${ok ? 1 : 0}\nCurProgress=0\nMaxProgress=0\nUnlockTime=${t}\n`).join("\n") +
  `\n[SteamAchievements]\n${entries.map(([id], i) => `${String(i).padStart(5, "0")}=${id}`).join("\n")}\nCount=${entries.length}\n`;

function fixture(t: { after: (fn: () => void) => void }) {
  const root = tmp(t, "agent-library-");
  const paths: DetectionPaths = { publicSteam: join(root, "Public", "Documents", "Steam"), appData: join(root, "AppData") };
  return { root, paths, games: join(root, "Games") };
}

test("detecção: CODEX/RUNE pelo steam_emu.ini (mesmo em subpastas), Goldberg, Steam oficial, nenhum e .exe inválido", (t) => {
  const f = fixture(t);
  // The Surge: .exe em bin\, steam_emu.ini ao lado; arquivo do CODEX ainda não existe.
  const surge = file(join(f.games, "The Surge", "bin", "TheSurge.exe"));
  file(join(f.games, "The Surge", "bin", "steam_emu.ini"), "[Settings]\nAppId=378540\n");
  let d = detectGame(surge, f.paths);
  assert.deepEqual([d.emulator, d.appId, d.fileExists, d.automatic, d.installDir], ["codex", "378540", false, true, join(f.games, "The Surge")]);
  assert.match(d.summary, /ainda não existe/);

  // Clair Obscur: steam_emu.ini 6 pastas abaixo; o RUNE tem o arquivo mais recente.
  const clair = file(join(f.games, "Clair", "Expedition33_Steam.exe"));
  file(join(f.games, "Clair", "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv157", "Win64", "steam_emu.ini"), "AppId=1903340\n");
  file(join(f.paths.publicSteam, "RUNE", "1903340", "achievements.ini"), ini([["ACH_A", true, 1700000000]]));
  d = detectGame(clair, f.paths);
  assert.deepEqual([d.emulator, d.appId, d.unlockedCount], ["rune", "1903340", 1]);

  // Arquivo vazio de conquistas: aviso de "não registra".
  const mhw = file(join(f.games, "MHW", "MonsterHunterWorld.exe"));
  file(join(f.games, "MHW", "steam_emu.ini"), "AppId=582010\n");
  file(join(f.paths.publicSteam, "CODEX", "582010", "achievements.ini"), "[SteamAchievements]\nCount=0\n");
  d = detectGame(mhw, f.paths);
  assert.equal(d.unlockedCount, 0);
  assert.match(d.summary, /desligue a captura automática/);

  // Goldberg.
  const gb = file(join(f.games, "Gold", "game.exe"));
  file(join(f.games, "Gold", "steam_settings", "steam_appid.txt"), "999\n");
  file(join(f.paths.appData, "GSE Saves", "999", "achievements.json"), JSON.stringify({ A: { earned: true, earned_time: 1 }, B: { earned: false } }));
  d = detectGame(gb, f.paths);
  assert.deepEqual([d.emulator, d.appId, d.unlockedCount], ["goldberg", "999", 1]);

  // Steam oficial e sem emulador.
  assert.equal(detectGame(file(join(f.root, "Steam", "steamapps", "common", "X", "x.exe")), f.paths).emulator, "steam");
  const nunu = detectGame(file(join(f.games, "Nunu", "SongOfNunu.exe")), f.paths);
  assert.deepEqual([nunu.emulator, nunu.automatic], ["none", false]);
  assert.throws(() => detectGame(join(f.games, "nao-existe.exe"), f.paths), /não encontrado/);
  assert.throws(() => detectGame(join(f.games, "Nunu"), f.paths), /\.exe/);
});

test("leitura dos arquivos: achievements.ini (CODEX/RUNE) e achievements.json (Goldberg)", () => {
  assert.deepEqual(parseIni(ini([["A", true, 1700000000], ["B", false, 0]])), [
    { externalId: "A", unlocked: true, unlockedAt: 1700000000_000 },
    { externalId: "B", unlocked: false, unlockedAt: null },
  ]);
  assert.deepEqual(parseIni("﻿[SteamAchievements]\nCount=0\n".replace(/^﻿/, "")), []);
  assert.deepEqual(parseGoldberg(JSON.stringify({ A: { earned: true, earned_time: 5 }, B: { earned: false, earned_time: 0 } })), [
    { externalId: "A", unlocked: true, unlockedAt: 5000 },
    { externalId: "B", unlocked: false, unlockedAt: null },
  ]);
  assert.throws(() => parseGoldberg("{ inválido"), /inválido/);
});

test("ponta a ponta: cadastrar o .exe → associa ao jogo → histórico vira linha de base → conquista nova vira evento com nome do site", { timeout: 60_000 }, async (t) => {
  const f = fixture(t);
  const exe = file(join(f.games, "The Surge", "bin", "TheSurge.exe"));
  file(join(f.games, "The Surge", "bin", "steam_emu.ini"), "AppId=378540\n");
  const achFile = file(join(f.paths.publicSteam, "CODEX", "378540", "achievements.ini"), ini([["ACH_OLD", true, 1500000000]]));

  const site = createServer((req, res) => {
    if (req.url?.startsWith("/api/games/catalog")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({
        games: [{ slug: "the-surge", title: "The Surge" }],
        achievementsBySlug: { "the-surge": [{ legacy_id: "ts-1", title: "Vencedor do Laboratório", description: "Derrote o primeiro chefe", source: "steam", external_id: "ACH_NEW", achievement_progress: [] }] },
      }));
    }
    res.end();
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  t.after(() => site.close());

  const mapped: string[] = [];
  const holder: { services?: { get<T>(n: string): T | undefined } } = {};
  const session = { id: "s1", slug: "the-surge", title: "The Surge", detectionKey: "exe:thesurge.exe", startedAt: Date.now() - 60_000 };
  const fakeGames = {
    name: "fake-games",
    start(ctx: { services: { provide: (n: string, s: unknown) => void; get<T>(n: string): T | undefined } }) {
      holder.services = ctx.services;
      ctx.services.provide("games", {
        activeSession: () => session,
        titleForSlug: (s: string) => (s === "the-surge" ? "The Surge" : null),
        catalogGames: () => [{ slug: "the-surge", title: "The Surge" }],
        slugForKey: () => null,
        mapExe: (exeName: string, slug: string) => (mapped.push(`${exeName}→${slug}`), `exe:${exeName.toLowerCase()}`),
      });
    },
  };
  const config = loadConfig({
    dataDir: join(f.root, "data"),
    env: { RUMO_AGENT_OBS_ENABLED: "false", RUMO_AGENT_GAMES_ENABLED: "false", RUMO_AGENT_CONTROL_PORT: "0", RUMO_AGENT_SITE_URL: `http://127.0.0.1:${(site.address() as AddressInfo).port}` },
  });
  Object.assign(config.achievements, { pollMs: 50 });
  Object.assign(config.events, { pollIntervalMs: 20 });
  const provider = new EmulatorFilesProvider({
    lookup: (key) => holder.services?.get<{ forDetectionKey(k: string): never }>("library")?.forDetectionKey(key) ?? null,
    names: (slug, externalId) => (slug === "the-surge" && externalId === "ACH_NEW" ? { name: "Vencedor do Laboratório", description: "Derrote o primeiro chefe" } : null),
    paths: () => f.paths,
  });
  const agent = new Agent({
    config,
    log: silentLogger,
    modules: [fakeGames as never, libraryModule({ paths: () => f.paths }), achievementsModule({ providers: [provider] })],
  });
  await agent.start();
  t.after(() => agent.stop("fim"));
  const base = `http://127.0.0.1:${agent.controlPort}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const wait = async (cond: () => boolean, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error("timeout");
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  // Detectar e cadastrar.
  const det = await (await post("/modules/library/detect", { exePath: exe })).json();
  assert.deepEqual([det.detection.emulator, det.detection.appId], ["codex", "378540"]);
  const saved = await post("/modules/library/save", { exePath: exe, slug: "the-surge", autoCapture: true });
  assert.equal(saved.status, 201);
  assert.deepEqual(mapped, ["TheSurge.exe→the-surge"], "o .exe passa a identificar o jogo");
  assert.equal((await post("/modules/library/save", { exePath: exe, slug: "jogo-fora" })).status, 404);
  assert.equal((await post("/modules/library/detect", { exePath: exe }, { origin: "https://evil.example" })).status, 403);

  // Linha de base: o histórico antigo não vira evento.
  await new Promise((r) => setTimeout(r, 400));
  const unlocks = () => agent.events.list({ type: "achievement.unlocked" });
  assert.equal(unlocks().length, 0, "histórico antigo não dispara");

  // Conquista nova gravada pelo emulador → evento com jogo, código e nome do site.
  writeFileSync(achFile, ini([["ACH_OLD", true, 1500000000], ["ACH_NEW", true, Math.floor(Date.now() / 1000)]]));
  utimesSync(achFile, new Date(), new Date(Date.now() + 1000));
  await wait(() => unlocks().length === 1);
  const p = unlocks()[0].payload as Record<string, unknown>;
  assert.deepEqual([p.provider, p.externalId, p.gameSlug, p.name, p.detectedLive], ["steam", "ACH_NEW", "the-surge", "Vencedor do Laboratório", true]);

  // Desligar a captura automática: novas conquistas deixam de ser lidas.
  const entry = (await (await fetch(`${base}/modules/library/entries`)).json()).entries[0];
  assert.equal((await post("/modules/library/toggle", { id: entry.id, autoCapture: false })).status, 200);
  writeFileSync(achFile, ini([["ACH_OLD", true, 1500000000], ["ACH_NEW", true, 1], ["ACH_3", true, Math.floor(Date.now() / 1000)]]));
  utimesSync(achFile, new Date(), new Date(Date.now() + 2000));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(unlocks().length, 1, "com a captura desligada, nada novo entra");
  assert.doesNotMatch(LIBRARY_JS, /innerHTML|insertAdjacentHTML|eval\(/);
});
