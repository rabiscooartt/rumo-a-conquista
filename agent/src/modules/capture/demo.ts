import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModuleContext } from "../../core/module.ts";
import { EmulatorFilesProvider, parseIni } from "../achievements/providers/emulatorFiles.ts";
import { AchievementWatcher, unlockDedupeKey } from "../achievements/watcher.ts";

/*
 * "Jogo de teste" da aba Captura automática: um jogo de mentira (bonequinho que corre e pula) que
 * IMITA um emulador RUNE. Ele grava um achievements.ini de verdade, no mesmo formato do RUNE, numa
 * pasta de teste do programa (<pasta do agente>/teste-captura) — nunca na pasta dos jogos/emuladores.
 * O programa lê esse arquivo com o MESMO leitor (EmulatorFilesProvider) e o MESMO observador
 * (AchievementWatcher) dos jogos reais. Os eventos saem marcados como teste: o envio ao site os
 * ignora, os clips também; o alerta do OBS aparece normalmente.
 */
export const DEMO_APP_ID = "999999999";
export const DEMO_SLUG = "jogo-de-teste";
export const DEMO_ACHIEVEMENTS = [
  { id: "TESTE_PRIMEIRO_PULO", name: "Primeiro pulo", description: "Pule uma vez." },
  { id: "TESTE_PULADOR", name: "Pulador", description: "Pule 10 vezes." },
  { id: "TESTE_MARATONISTA", name: "Maratonista", description: "Corra por 30 segundos." },
] as const;
const PROVIDER = "emulator-files";
const READ_EVERY_MS = 2_000;

type Run = { id: string; startedAt: number; sourceKey: string; unlocked: Map<string, number> };

export function registerDemo(ctx: ModuleContext, options: { now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  const root = join(ctx.config.dataDir, "teste-captura");
  const paths = { publicSteam: join(root, "Documents", "Steam"), appData: join(root, "AppData") };
  const file = join(paths.publicSteam, "RUNE", DEMO_APP_ID, "achievements.ini");
  const named = new Map<string, { name: string; description: string }>(DEMO_ACHIEVEMENTS.map((a) => [a.id, a]));
  const provider = new EmulatorFilesProvider({
    lookup: () => null,
    names: (_slug, externalId) => named.get(externalId) ?? null,
    paths: () => paths,
  });
  const watcher = new AchievementWatcher({
    db: ctx.db,
    record: (event) => ctx.events.record({ ...event, isTest: true }),
    log: ctx.log.child("teste-captura"),
    now,
  });
  let run: Run | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastRead: { at: number; error: string | null } | null = null;

  /** Grava o arquivo como o RUNE grava: uma seção por conquista, Achieved e UnlockTime em segundos. */
  const writeFile = (unlocked: Map<string, number>) => {
    mkdirSync(join(paths.publicSteam, "RUNE", DEMO_APP_ID), { recursive: true });
    const lines = ["[SteamAchievements]", `Count=${unlocked.size}`, ""];
    for (const a of DEMO_ACHIEVEMENTS) {
      const at = unlocked.get(a.id);
      lines.push(`[${a.id}]`, `Achieved=${at ? 1 : 0}`, "CurProgress=0", "MaxProgress=0", `UnlockTime=${at ? Math.floor(at / 1000) : 0}`, "");
    }
    writeFileSync(file, lines.join("\r\n"), "utf8");
  };

  const read = async () => {
    if (!run) return;
    try {
      const outcome = await watcher.read(provider, run.sourceKey, {
        live: true,
        sessionId: `teste-${run.id}`,
        sessionStartedAt: run.startedAt,
        gameSlug: DEMO_SLUG,
      });
      lastRead = { at: now(), error: outcome.error ?? null };
    } catch (error) {
      lastRead = { at: now(), error: (error as Error).message };
    }
  };

  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
    run = null;
  };

  ctx.control.route(
    "POST",
    "/demo/start",
    async () => {
      stop();
      // Cada partida é uma fonte nova (o alerta aparece de novo); as partidas anteriores do teste saem do estado.
      ctx.db.prepare("DELETE FROM achievement_states WHERE provider = ? AND source_key LIKE ?").run(PROVIDER, `emu:rune:${DEMO_APP_ID}|%`);
      ctx.db.prepare("DELETE FROM achievement_sources WHERE provider = ? AND source_key LIKE ?").run(PROVIDER, `emu:rune:${DEMO_APP_ID}|%`);
      const id = now().toString(36);
      run = { id, startedAt: now(), sourceKey: `emu:rune:${DEMO_APP_ID}|${DEMO_SLUG}-${id}`, unlocked: new Map() };
      writeFile(run.unlocked);
      await read(); // primeira leitura = linha de base, igual a um jogo recém-cadastrado
      timer = setInterval(() => void read(), READ_EVERY_MS);
      timer.unref?.();
      return { body: { ok: true, file } };
    },
    { requireToken: false },
  );
  ctx.control.route("POST", "/demo/stop", () => (stop(), { body: { ok: true } }), { requireToken: false });
  // O "jogo" conquistou algo: grava no arquivo. Quem percebe é a leitura periódica, não esta rota.
  ctx.control.route(
    "POST",
    "/demo/unlock",
    ({ body }) => {
      if (!run) return { status: 409, body: { error: "Abra o jogo de teste primeiro" } };
      const asked = String((body as { id?: unknown } | undefined)?.id ?? "");
      const next = DEMO_ACHIEVEMENTS.find((a) => (asked ? a.id === asked : !run!.unlocked.has(a.id)));
      if (!next) return { body: { ok: true, already: true } };
      if (!run.unlocked.has(next.id)) {
        run.unlocked.set(next.id, now());
        writeFile(run.unlocked);
      }
      return { body: { ok: true, id: next.id } };
    },
    { requireToken: false },
  );

  ctx.control.route("GET", "/demo/state", () => {
    let inFile = new Map<string, number | null>();
    if (existsSync(file)) {
      try {
        inFile = new Map(parseIni(readFileSync(file, "utf8")).filter((a) => a.unlocked).map((a) => [a.externalId, a.unlockedAt]));
      } catch {
        /* arquivo sendo gravado: na próxima consulta lê */
      }
    }
    const event = ctx.db.prepare("SELECT id, status, is_test, created_at FROM events WHERE dedupe_key = ?");
    const alert = ctx.db.prepare("SELECT status FROM alerts WHERE source_event_id = ? ORDER BY seq DESC LIMIT 1");
    const achievements = DEMO_ACHIEVEMENTS.map((a) => {
      const ev = run ? event.get(unlockDedupeKey(PROVIDER, run.sourceKey, a.id)) : undefined;
      const al = ev ? alert.get(String(ev.id)) : undefined;
      return {
        ...a,
        inFile: inFile.has(a.id),
        fileTime: inFile.get(a.id) ?? null,
        event: ev ? { status: String(ev.status), test: Number(ev.is_test) === 1, at: Number(ev.created_at) } : null,
        alert: al ? String(al.status) : null,
      };
    });
    return { body: { running: run !== null, startedAt: run?.startedAt ?? null, file, lastRead, achievements } };
  });

  return { stop };
}
