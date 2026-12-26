// Aplicativo Rumo à Conquista — Parte A do plano de captura híbrida.
// Casca de desktop sobre o agente atual: bandeja, janela principal (o painel servido pelo agente),
// configurações, atalho global "Marcar momento" e início com o Windows.
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, safeStorage, shell, Tray } from "electron";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { iconPng, loadTrophy, trayImage, windowImage } from "./app-icons.js";
import { Indicator } from "./indicator-window.js";
import { GlobalHotkey, momentSoundWav } from "./hotkey.js";
import { AgentSupervisor } from "./supervisor.js";
import { CONFIG_FIELDS, readAgentConfig, validateSettings, writeAgentConfig } from "./settings-store.js";
import { migrateSecretsFromConfig, readSecrets, secretsEnv, secretsStatus, updateSecrets, writeSecrets } from "./secrets.js";
import { BACKUP_EXTENSION, BackupError, collectPayload, inspectBackup, restoreBackup, rollback, writeBackupFile } from "./backup.js";
import { detectObs } from "./obs-detect.js";
import { testSiteToken, waitObsConnection } from "./integrations.js";

const here = dirname(fileURLToPath(import.meta.url));
const APP_NAME = "Rumo à Conquista";
const APP_ID = "br.rumoaconquista.desktop";
const LOGIN_ITEM_NAME = "RumoAConquista";
/** Padrão: a tecla Pause sozinha (qualquer tecla pode ser escolhida nas configurações). */
const DEFAULT_HOTKEY = "Pause";

app.setName(APP_NAME);
app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) {
  // Segunda instância: entrega os argumentos (ex.: --quit do desinstalador) à primeira e sai.
  app.quit();
} else if (process.argv.includes("--quit")) {
  // Pedido para fechar, mas nenhuma outra instância aberta: não há o que fechar — sai sem iniciar nada
  // (sem isso, o próprio --quit viraria o aplicativo e o desinstalador/atualização ficaria esperando).
  app.exit(0);
} else {
  void boot();
}

function dataDir() {
  if (process.env.RUMO_AGENT_DATA_DIR) return process.env.RUMO_AGENT_DATA_DIR;
  const base = process.env.LOCALAPPDATA || join(app.getPath("home"), "AppData", "Local");
  return join(base, "RumoAConquista", "agent");
}
const agentDir = () => (app.isPackaged ? join(process.resourcesPath, "agent") : resolve(here, "..", "..", "agent"));
const desktopSettingsPath = () => join(dataDir(), "desktop.json");

function readDesktopSettings() {
  try {
    return { hotkey: DEFAULT_HOTKEY, ...JSON.parse(readFileSync(desktopSettingsPath(), "utf8")) };
  } catch {
    return { hotkey: DEFAULT_HOTKEY };
  }
}
function writeDesktopSettings(settings) {
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(desktopSettingsPath(), JSON.stringify(settings, null, 2));
}

let tray = null;
let mainWindow = null;
/** A janela principal está mostrando as Configurações (não troca para o painel sozinha). */
let mainShowsSettings = false;
let supervisor = null;
let overall = "idle";
let lastGame = null;
let hotkeyError = null;
let quitting = false;

// Ícone: o troféu de Maestria do site — simplificado na bandeja (legível em 16 px), detalhado nos
// tamanhos grandes. Na bandeja, um ponto no canto mostra o estado (ok = sem ponto).
let trophy = null;
const trophyImage = () => (trophy ??= loadTrophy(join(here, "..", "assets", "maestria.png")));
let windowIcon = null;
const appIcon = () => (windowIcon ??= windowImage(trophyImage()));
const icons = {};
const trayIcon = (state) => (icons[state] ??= trayImage(trophyImage(), state));

// Diário do aplicativo (diagnóstico): <dados>/logs/desktop-AAAA-MM-DD.log
function log(message) {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(`[desktop] ${line}`);
  try {
    mkdirSync(join(dataDir(), "logs"), { recursive: true });
    appendFileSync(join(dataDir(), "logs", `desktop-${line.slice(0, 10)}.log`), `${line}\n`);
  } catch {
    // diagnóstico é opcional
  }
}

async function boot() {
  await app.whenReady();
  mkdirSync(dataDir(), { recursive: true });
  // Senha do OBS e token do site saem do config.json (texto aberto) para o cofre do Windows.
  try {
    const moved = migrateSecretsFromConfig(dataDir(), safeStorage);
    if (moved.migrated.length) log(`Credenciais movidas para o cofre do Windows: ${moved.migrated.length}`);
    else if (moved.skipped) log(`Credenciais mantidas no config.json: ${moved.skipped}`);
  } catch (error) {
    log(`Migração das credenciais falhou; config.json mantido: ${error.message}`);
  }

  supervisor = new AgentSupervisor({
    agentDir: agentDir(),
    dataDir: dataDir(),
    nodeExecutable: process.execPath,
    log,
    env: () => secretsEnv(dataDir(), safeStorage),
    onChange: () => {
      refreshTray();
      if (mainWindow && !mainWindow.isDestroyed()) loadMain();
    },
  });

  app.on("second-instance", (_event, argv) => {
    if (argv.includes("--quit")) return void quit();
    showMain();
  });
  // Mantém o app vivo na bandeja quando todas as janelas fecham.
  app.on("window-all-closed", () => {});
  app.on("before-quit", () => {
    quitting = true;
  });

  tray = new Tray(trayIcon("idle"));
  tray.setToolTip(APP_NAME);
  tray.on("click", () => showMain());
  refreshTray();

  indicator = new Indicator({
    htmlPath: join(here, "indicator.html"),
    icon: `data:image/png;base64,${iconPng(trophyImage(), 52).toString("base64")}`,
    log,
  });
  applyIndicator();
  void registerHotkey(readDesktopSettings().hotkey);
  registerIpc();

  await supervisor.ensure();
  setInterval(() => void pollState(), 5_000).unref?.();
  void pollState();

  // Primeira abertura sem token do site (instalação nova ou Windows formatado): assistente.
  if (needsSetup()) showSettings({ setup: true });

  // Sempre inicia minimizado na bandeja (a janela abre pelo ícone da bandeja ou abrindo o app de
  // novo). Aberto à mão, avisa onde está; iniciado com o Windows (--hidden), fica em silêncio.
  if (!process.argv.includes("--hidden")) {
    const key = readDesktopSettings().hotkey;
    notify("Rumo à Conquista está na bandeja", key ? `${key.split("+").join(" + ")} marca momentos · clique no troféu para abrir` : "Clique no troféu para abrir");
  }
}

const RUN_KEY = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`;
/** Estado real de "Iniciar com o Windows": a entrada no registro (criada pelo app ou pelo instalador). */
function loginItemEnabled() {
  if (!app.isPackaged) return false;
  try {
    execFileSync("reg", ["query", RUN_KEY, "/v", LOGIN_ITEM_NAME], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

/** Só é chamado quando você muda a opção (nunca na abertura, para não desfazer a escolha do instalador). */
function applyLoginItem(enabled) {
  // Só o aplicativo instalado se registra para iniciar com o Windows (nunca o de desenvolvimento).
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: ["--hidden"], name: LOGIN_ITEM_NAME });
}

/** Indicador na tela: padrão só ao marcar (do aperto até o clip salvo), no canto inferior direito. */
let indicator = null;
function applyIndicator() {
  const s = readDesktopSettings();
  indicator?.apply({ mode: s.indicatorMode ?? "on-mark", corner: s.indicatorCorner ?? "bottom-right" });
}

function momentSoundPath() {
  const path = join(dataDir(), "momento.wav");
  try {
    writeFileSync(path, momentSoundWav());
    return path;
  } catch {
    return null;
  }
}

// Registro do Windows (RegisterHotKey) num auxiliar: aceita qualquer tecla, inclusive Pause, e
// funciona com o jogo em tela cheia.
const hotkey = new GlobalHotkey(log);
async function registerHotkey(accelerator) {
  hotkeyError = null;
  hotkey.stop();
  if (!accelerator) return refreshTray();
  // Som de confirmação tocado pelo auxiliar no instante do aperto (padrão: ligado).
  const sound = readDesktopSettings().captureSound === false ? null : momentSoundPath();
  const result = await hotkey.start(accelerator, () => void markMoment("atalho"), { soundPath: sound });
  if (!result.ok) {
    hotkeyError = result.error;
    log(hotkeyError);
    notify("Atalho de captura indisponível", `${hotkeyError}. Troque em Configurações.`);
  } else if (result.warning) {
    // A captura funciona (leitura direta da tecla); só informa que outro programa também a usa.
    hotkeyError = result.warning;
    log(result.warning);
  }
  refreshTray();
}

async function markMoment(source) {
  log(`marcar momento (origem: ${source})`);
  // Sinal imediato na tela, antes da resposta do agente.
  indicator?.show("marking", "Marcando momento…", "", 0);
  let result;
  try {
    result = await supervisor.request("POST", "/modules/moments/mark", { source });
  } catch (error) {
    indicator?.show("error", "Momento NÃO marcado", error.message, 4_000);
    notify("Não foi possível marcar o momento", error.message);
    return;
  }
  const game = result.moment?.gameTitle ?? "jogo não identificado";
  if (!result.created) return void indicator?.show("ok", "Já marcado", "Aperto repetido em menos de 3 s", 2_000);
  void followClip(result.moment, game);
}

/**
 * Indicador do aperto até o fim da gravação: "Gravando momento" com contagem regressiva do trecho
 * posterior, "Salvando clip…", e então "Clip salvo" (some) + notificação. Sem buffer: avisa na hora.
 */
let followToken = 0;
async function followClip(moment, game) {
  const token = ++followToken; // um aperto novo assume o indicador
  const done = (state, title, detail, ms, note) => {
    if (token !== followToken) return;
    indicator?.show(state, title, detail, ms);
    if (note) notify(note.title, note.body);
  };
  const clips = await supervisor.request("GET", "/modules/clips/status").catch(() => null);
  if (!moment.clipId || !clips?.enabled || !clips.bufferActive) {
    const why = !clips?.enabled ? "clips desativados" : !clips?.obs ? "OBS desconectado" : "buffer de replay desligado no OBS";
    return done("error", "Momento marcado, SEM clip", why, 5_000, { title: "Momento marcado sem clip", body: `${game} · ${why}` });
  }
  const limit = Date.now() + 10 * 60_000;
  while (Date.now() < limit) {
    if (token !== followToken) return;
    const clip = await supervisor.request("GET", `/modules/clips/item?id=${encodeURIComponent(moment.clipId)}`).catch(() => null);
    if (!clip) break;
    if (clip.status === "completed") {
      return done("ok", "✓ Clip salvo", game, 2_500, { title: "Clip salvo", body: `${game} · revise em Bandeja > Revisar momentos` });
    }
    if (clip.status === "failed" || clip.status === "expired") {
      return done("error", "Clip NÃO salvo", clip.lastError ?? clip.status, 6_000, { title: "Clip não salvo", body: `${game} · ${clip.lastError ?? clip.status}` });
    }
    const left = Math.max(0, Math.ceil((clip.dueAt - clip.now) / 1000));
    if (clip.status === "pending" && left > 0) {
      indicator?.show("recording", "● Gravando momento", `${game} · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`, 0);
    } else {
      indicator?.show("recording", "● Salvando clip…", game, 0);
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  done("error", "Clip sem confirmação", "Veja em Revisar momentos", 5_000);
}

function notify(title, body) {
  if (Notification.isSupported()) new Notification({ title, body, silent: false, icon: appIcon() }).show();
}

async function pollState() {
  try {
    const state = await supervisor.request("GET", "/modules/dock/state");
    overall = state.overall ?? "idle";
    lastGame = state.game?.title ?? null;
  } catch {
    overall = supervisor.state === "starting" ? "idle" : "error";
  }
  refreshTray();
}

const STATE_LABEL = {
  stopped: "Agente parado",
  starting: "Iniciando o agente…",
  running: "Agente em execução",
  attached: "Conectado ao agente já em execução",
  crashed: "O agente caiu — reiniciando",
};

function refreshTray() {
  if (!tray) return;
  const settings = readDesktopSettings();
  tray.setImage(trayIcon(overall in { ok: 1, warn: 1, error: 1 } ? overall : "idle"));
  tray.setToolTip(`${APP_NAME}\n${STATE_LABEL[supervisor?.state ?? "stopped"]}${lastGame ? `\nJogo: ${lastGame}` : ""}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      // Só as abas "Marcar conquistas", "Captura automática" e "Planejar Maestria". As outras telas ficam guardadas (código e dados), sem link no app.
      { label: "Marcar conquistas", click: () => showMain("/modules/marks/") },
      { label: "Captura automática", click: () => showMain("/modules/capture/") },
      { label: "Planejar Maestria", click: () => showMain("/modules/planning/") },
      { label: `Marcar momento${settings.hotkey ? `  (${settings.hotkey.replace(/\+/g, " + ")})` : ""}`, click: () => void markMoment("bandeja") },
      { label: "Trocar atalho de captura…", click: () => showSettings() },
      { type: "separator" },
      { label: STATE_LABEL[supervisor?.state ?? "stopped"], enabled: false },
      ...(hotkeyError ? [{ label: hotkeyError, enabled: false }] : []),
      { type: "separator" },
      { label: "Configurações…", click: () => showSettings() },
      {
        label: "Iniciar com o Windows",
        type: "checkbox",
        checked: loginItemEnabled(),
        enabled: app.isPackaged,
        click: (item) => {
          applyLoginItem(item.checked);
          refreshTray();
        },
      },
      { label: "Abrir pasta de dados", click: () => void shell.openPath(dataDir()) },
      { type: "separator" },
      { label: "Sair", click: () => void quit() },
    ]),
  );
}

const WAITING_PAGE = (message) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><style>body{margin:0;height:100vh;display:grid;place-items:center;background:#0b0c10;color:#f4f5f7;font:15px Segoe UI,sans-serif}p{opacity:.7}</style><div><h2>${APP_NAME}</h2><p>${message}</p></div>`,
  )}`;

// O app abre em "Marcar conquistas" (foco do programa desde 15/12). O painel segue servido ao dock do OBS.
let mainPath = "/modules/marks/";
function loadMain() {
  if (mainShowsSettings) return;
  const base = supervisor.baseUrl();
  const ready = base && (supervisor.state === "running" || supervisor.state === "attached");
  const target = ready ? `${base}${mainPath}` : WAITING_PAGE(STATE_LABEL[supervisor.state] ?? "Aguardando o agente…");
  if (mainWindow.webContents.getURL() !== target) void mainWindow.loadURL(target);
}

function showMain(path, { keepSettings = false } = {}) {
  if (path) mainPath = path;
  const leaveSettings = mainShowsSettings && !keepSettings;
  if (leaveSettings) mainShowsSettings = false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (path || leaveSettings) loadMain();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  mainWindow = new BrowserWindow({
    width: 480,
    height: 860,
    minWidth: 360,
    title: APP_NAME,
    icon: appIcon(),
    backgroundColor: "#0b0c10",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: join(here, "main-preload.cjs") },
  });
  // Links externos abrem no navegador; a janela só navega no próprio agente.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("data:")) return event.preventDefault();
    mainShowsSettings = false; // link do painel: saiu das Configurações
  });
  // Fechar a janela só esconde: o aplicativo continua na bandeja.
  mainWindow.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  loadMain();
}

function needsSetup() {
  return !readDesktopSettings().setupDone && !secretsStatus(dataDir(), safeStorage).siteAgentToken;
}

/** Configurações abrem dentro da janela principal (botão "Voltar ao painel" no topo). */
function showSettings({ setup = false } = {}) {
  showMain(undefined, { keepSettings: true });
  mainShowsSettings = true;
  void mainWindow.loadFile(join(here, "settings.html"), setup ? { query: { setup: "1" } } : undefined);
}

function registerIpc() {
  // Janela principal: linha "Atalho de captura" com botão para trocar.
  ipcMain.handle("app:hotkey", () => ({ hotkey: readDesktopSettings().hotkey || "", error: hotkeyError }));
  ipcMain.handle("app:open-settings", () => void showSettings());
  ipcMain.handle("app:back-to-main", () => void showMain());
  ipcMain.handle("app:pick-exe", async () => {
    const { dialog } = await import("electron");
    const result = await dialog.showOpenDialog(mainWindow, { title: "Escolha o .exe do jogo", properties: ["openFile"], filters: [{ name: "Jogos (.exe)", extensions: ["exe"] }] });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle("settings:get", () => ({
    agent: readAgentConfig(dataDir()),
    desktop: { ...readDesktopSettings(), startWithWindows: loginItemEnabled() },
    fields: CONFIG_FIELDS,
    packaged: app.isPackaged,
    dataDir: dataDir(),
    hotkeyError,
    defaultHotkey: DEFAULT_HOTKEY,
  }));
  ipcMain.handle("settings:save", async (_event, input) => {
    const problems = validateSettings(input);
    if (problems.length) return { ok: false, problems };
    const desktop = { ...readDesktopSettings(), hotkey: String(input.desktop.hotkey ?? "").trim(), captureSound: input.desktop.captureSound !== false,
      indicatorMode: ["always", "on-mark", "off"].includes(input.desktop.indicatorMode) ? input.desktop.indicatorMode : "on-mark",
      indicatorCorner: ["bottom-right", "bottom-left", "top-right", "top-left"].includes(input.desktop.indicatorCorner) ? input.desktop.indicatorCorner : "bottom-right" };
    delete desktop.startWithWindows;
    writeDesktopSettings(desktop);
    applyIndicator();
    if (Boolean(input.desktop.startWithWindows) !== loginItemEnabled()) applyLoginItem(Boolean(input.desktop.startWithWindows));
    await registerHotkey(desktop.hotkey);
    const changed = writeAgentConfig(dataDir(), input.agent);
    if (changed) {
      const ok = await supervisor.restart();
      if (!ok) return { ok: false, problems: ["O agente não voltou com a nova configuração.", ...supervisor.lastOutput.slice(-5)] };
    }
    return { ok: true, restarted: changed, hotkeyError };
  });
  registerIntegrationsIpc();
  ipcMain.handle("settings:pick-folder", async (_event) => {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(_event.sender), { properties: ["openDirectory", "createDirectory"] });
    return result.canceled ? null : result.filePaths[0];
  });
}

async function quit() {
  if (quitting && !supervisor) return;
  quitting = true;
  hotkey.stop();
  indicator?.close();
  tray?.setToolTip(`${APP_NAME}\nEncerrando…`);
  await supervisor?.stop();
  app.exit(0);
}

app.on("will-quit", () => hotkey.stop());

// ---------------------------------------------------------------------------------------------
// Integrações (OBS, site) e Backup e restauração. Credenciais nunca voltam para a janela.
const DEFAULT_SITE_URL = "https://rumo-a-conquista.vercel.app";
function siteUrl() {
  try {
    return JSON.parse(readFileSync(join(dataDir(), "config.json"), "utf8")).siteUrl || DEFAULT_SITE_URL;
  } catch {
    return DEFAULT_SITE_URL;
  }
}
const agentStatus = () => supervisor.request("GET", "/status");
/** Backups abertos (já conferidos) aguardando confirmação: id → conteúdo. Somem em 10 min. */
const pendingRestores = new Map();
const problem = (error) => ({ ok: false, problems: [error instanceof BackupError ? error.message : `Erro: ${error.message}`] });

/** Versão de banco que este agente entende (backup de versão mais nova é recusado). */
let maxSchemaCache;
function maxSchemaSupported() {
  if (maxSchemaCache !== undefined) return maxSchemaCache;
  try {
    // O agente é TypeScript executado pelo Node do Electron; lê a versão do mesmo jeito.
    const url = pathToFileURL(join(agentDir(), "src", "store", "database.ts")).href;
    const out = execFileSync(process.execPath, ["-e", `import(${JSON.stringify(url)}).then((m) => console.log(m.SCHEMA_VERSION))`], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15_000,
    });
    const n = Number.parseInt(out.trim().split(/\s+/).pop(), 10);
    maxSchemaCache = Number.isInteger(n) ? n : null;
  } catch (error) {
    log(`Versão do banco do agente não lida: ${error.message}`);
    maxSchemaCache = null;
  }
  return maxSchemaCache;
}

function markSetupDone() {
  const d = readDesktopSettings();
  if (!d.setupDone) writeDesktopSettings({ ...d, setupDone: true });
}

function registerIntegrationsIpc() {
  ipcMain.handle("integrations:status", async () => {
    let connections = null;
    try {
      const status = await agentStatus();
      connections = Object.fromEntries(
        (status.connections ?? []).map((c) => [c.name, { state: c.state, lastError: c.lastError ?? null, detail: c.detail ?? null }]),
      );
    } catch {
      // agente fora do ar: a tela mostra isso
    }
    return {
      obs: detectObs(),
      credentials: secretsStatus(dataDir(), safeStorage),
      encryption: safeStorage.isEncryptionAvailable(),
      agent: supervisor.state,
      connections,
      siteUrl: siteUrl(),
      setupDone: Boolean(readDesktopSettings().setupDone),
    };
  });

  ipcMain.handle("integrations:save-obs-password", async (_event, password) => {
    const value = typeof password === "string" ? password : "";
    if (value.length > 512) return { ok: false, problems: ["Senha longa demais."] };
    try {
      updateSecrets(dataDir(), safeStorage, { obsPassword: value });
    } catch (error) {
      return problem(error);
    }
    log("Senha do OBS atualizada no cofre");
    if (!(await supervisor.restart())) return { ok: false, problems: ["O agente não voltou depois da troca da senha."] };
    return waitObsConnection(agentStatus);
  });

  ipcMain.handle("integrations:save-site-token", async (_event, token) => {
    const value = String(token ?? "").trim();
    const test = await testSiteToken(siteUrl(), value);
    if (!test.ok) return { ok: false, problems: [`${test.message} Nada foi salvo.`] };
    try {
      updateSecrets(dataDir(), safeStorage, { siteAgentToken: value });
    } catch (error) {
      return problem(error);
    }
    log("Token do site atualizado no cofre");
    if (!(await supervisor.restart())) return { ok: false, problems: ["O agente não voltou depois da troca do token."] };
    return { ok: true, message: test.message };
  });

  ipcMain.handle("integrations:test", async () => {
    const token = readSecrets(dataDir(), safeStorage).values.siteAgentToken;
    const site = token ? await testSiteToken(siteUrl(), token) : { ok: false, result: "missing", message: "Token do site não configurado." };
    const obs = await waitObsConnection(agentStatus, { timeoutMs: 3_000 });
    return { site, obs };
  });

  ipcMain.handle("setup:finish", () => {
    markSetupDone();
    return { ok: true };
  });

  ipcMain.handle("backup:create", async (_event, password) => {
    const stamp = new Date().toISOString().slice(0, 10);
    const target = await dialog.showSaveDialog(BrowserWindow.fromWebContents(_event.sender), {
      title: "Salvar backup do Rumo à Conquista",
      defaultPath: join(app.getPath("downloads"), `RumoAConquista-backup-${stamp}.${BACKUP_EXTENSION}`),
      filters: [{ name: "Backup do Rumo à Conquista", extensions: [BACKUP_EXTENSION] }],
    });
    if (target.canceled || !target.filePath) return { ok: false, canceled: true };
    try {
      const current = readSecrets(dataDir(), safeStorage);
      const payload = collectPayload({ dataDir: dataDir(), secrets: current.values, appVersion: app.getVersion() });
      const written = writeBackupFile(target.filePath, payload, String(password ?? ""));
      log(`Backup criado (${written.size} bytes)`);
      return { ok: true, path: written.path, size: written.size, summary: payload.manifest.summary, credentials: payload.manifest.credentials };
    } catch (error) {
      return problem(error);
    }
  });

  ipcMain.handle("backup:pick", async (_event) => {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(_event.sender), {
      title: "Escolha o backup do Rumo à Conquista",
      properties: ["openFile"],
      filters: [{ name: "Backup do Rumo à Conquista", extensions: [BACKUP_EXTENSION] }],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle("backup:inspect", (_event, input) => {
    try {
      const { opened, info } = inspectBackup({ file: String(input?.file ?? ""), password: String(input?.password ?? ""), maxSchema: maxSchemaSupported() });
      const id = randomUUID();
      pendingRestores.set(id, opened);
      setTimeout(() => pendingRestores.delete(id), 10 * 60_000).unref?.();
      return { ok: true, id, info };
    } catch (error) {
      return problem(error);
    }
  });

  ipcMain.handle("backup:cancel", (_event, id) => {
    pendingRestores.delete(String(id));
    return { ok: true };
  });

  ipcMain.handle("backup:restore", async (_event, id) => {
    const opened = pendingRestores.get(String(id));
    if (!opened) return { ok: false, problems: ["Abra o backup de novo (a confirmação expirou)."] };
    pendingRestores.delete(String(id));
    log("Restauração de backup: parando o agente");
    await supervisor.stop({ force: true });
    // Espera o processo sair de fato (o banco precisa estar fechado antes da troca).
    for (let i = 0; i < 40 && supervisor.child; i++) await new Promise((r) => setTimeout(r, 250));
    if (supervisor.child) {
      await supervisor.restart();
      return { ok: false, problems: ["O agente não parou a tempo. Nada foi alterado; tente de novo."] };
    }
    let restored;
    try {
      const current = readSecrets(dataDir(), safeStorage);
      restored = restoreBackup({
        dataDir: dataDir(),
        opened,
        currentSecrets: current.unreadable ? {} : current.values,
        writeSecrets: (values) => writeSecrets(dataDir(), safeStorage, values),
      });
    } catch (error) {
      log(`Restauração falhou; dados anteriores mantidos: ${error.message}`);
      await supervisor.restart();
      return problem(error);
    }
    if (!(await supervisor.restart())) {
      log("O agente não iniciou com o backup: voltando aos dados anteriores");
      await supervisor.stop({ force: true });
      rollback(dataDir(), restored.safetyCopy);
      await supervisor.restart();
      return { ok: false, problems: ["O agente não iniciou com os dados do backup. Os dados anteriores foram recolocados."] };
    }
    markSetupDone();
    applyIndicator();
    await registerHotkey(readDesktopSettings().hotkey);
    log("Backup restaurado");
    return { ok: true, safetyCopy: restored.safetyCopy };
  });
}
