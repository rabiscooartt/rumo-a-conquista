/*
 * Tela "Meus jogos" (Parte C), servida pelo agente em /modules/library/ e aberta pelo aplicativo
 * ou pelo dock. Mesma origem da API local; ações sem token (só da própria origem). Texto via textContent.
 * No aplicativo de desktop, "Procurar…" abre o seletor de arquivos (ponte window.rumoApp.pickExe).
 */
export const LIBRARY_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

export const LIBRARY_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rumo à Conquista — Meus jogos</title>
<link rel="stylesheet" href="./library.css">
</head>
<body>
<header>
  <a class="back" href="/modules/dock/">← Painel</a>
  <h1>Meus jogos</h1>
</header>
<main>
  <section class="panel">
    <h2>Cadastrar jogo</h2>
    <p class="hint">Escolha o .exe do jogo. O app lê a pasta (sem alterar nada), descobre se há um emulador que registra conquistas e liga a captura automática quando possível.</p>
    <div class="row">
      <input id="exe" placeholder="Caminho do .exe (ex.: C:\\Games\\The Surge\\bin\\TheSurge.exe)" autocomplete="off">
      <button type="button" class="secondary" id="browse" hidden>Procurar…</button>
      <button type="button" class="secondary" id="detect">Detectar</button>
    </div>
    <div class="result" id="result" hidden>
      <div class="badge" id="r-badge"></div>
      <p id="r-summary"></p>
      <p class="small" id="r-file"></p>
      <select id="slug" aria-label="Jogo do site"></select>
      <label class="check"><input type="checkbox" id="auto" checked> Captura automática de conquistas</label>
      <button type="button" class="action" id="save">Salvar</button>
    </div>
    <div class="msg" id="msg" role="status"></div>
  </section>
  <section>
    <h2>Cadastrados</h2>
    <div id="list"></div>
    <p class="empty" id="empty" hidden>Nenhum jogo cadastrado ainda.</p>
  </section>
</main>
<template id="entry-tpl">
  <article class="entry">
    <div class="head"><b class="title"></b><span class="badge"></span></div>
    <p class="small exe"></p>
    <p class="summary"></p>
    <div class="row">
      <label class="check"><input type="checkbox" class="auto"> Captura automática</label>
      <button type="button" class="secondary redetect">Detectar de novo</button>
      <button type="button" class="secondary remove">Remover</button>
    </div>
    <div class="msg" role="status"></div>
  </article>
</template>
<script src="./library.js"></script>
</body>
</html>
`;

export const LIBRARY_CSS = `
:root { color-scheme: dark; --accent: #fb2c36; --text: #f4f5f7; --muted: rgba(244,245,247,.6); --line: rgba(255,255,255,.1); --panel: #101218; }
[hidden] { display: none !important; }
* { box-sizing: border-box; }
body { margin: 0; background: #0b0c10; color: var(--text); font: 14px "Segoe UI", system-ui, sans-serif; }
header { padding: 10px 14px; border-bottom: 1px solid var(--line); }
header h1 { margin: 2px 0 4px; font-size: 18px; }
.back { color: var(--muted); text-decoration: none; font-size: 12px; }
main { padding: 12px 14px 30px; max-width: 760px; margin: 0 auto; }
h2 { font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); margin: 14px 0 8px; }
.panel, .entry { border: 1px solid var(--line); border-radius: 10px; background: var(--panel); padding: 12px; margin-bottom: 12px; }
.hint, .empty, .small { color: var(--muted); font-size: 12px; }
.small { word-break: break-all; margin: 4px 0; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.row input { flex: 1; min-width: 200px; }
input, select { padding: 7px 8px; border-radius: 6px; border: 1px solid var(--line); background: #0b0c10; color: var(--text); font: inherit; }
select { width: 100%; margin: 6px 0; }
.result { margin-top: 10px; display: grid; gap: 4px; }
.check { display: flex; gap: 6px; align-items: center; color: var(--muted); font-size: 13px; }
button.action { padding: 7px 14px; border-radius: 6px; border: 1px solid rgba(251,44,54,.6); background: rgba(251,44,54,.15); color: var(--text); font: inherit; font-weight: 600; cursor: pointer; justify-self: start; }
button.secondary { padding: 6px 10px; border-radius: 6px; border: 1px solid var(--line); background: transparent; color: var(--text); font: inherit; cursor: pointer; }
.badge { display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; padding: 2px 8px; border-radius: 10px; background: rgba(255,255,255,.1); }
.badge[data-kind="auto"] { background: rgba(52,211,153,.18); color: #34d399; }
.badge[data-kind="manual"] { background: rgba(245,158,11,.18); color: #f59e0b; }
.head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.summary { margin: 6px 0; }
.msg { font-size: 12px; min-height: 1em; }
.msg[data-kind="ok"] { color: #34d399; }
.msg[data-kind="error"] { color: #f87171; }
`;

export const LIBRARY_JS = `"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const say = (el, kind, text) => { el.setAttribute("data-kind", kind); el.textContent = text; };
  const option = (v, t, d) => { const o = document.createElement("option"); o.value = v; o.textContent = t; if (d) o.disabled = true; return o; };
  const LABEL = { codex: "CODEX", rune: "RUNE", goldberg: "Goldberg", steam: "Steam oficial", none: "Sem emulador" };
  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(json.error || ("HTTP " + r.status));
    return json;
  }
  let games = [];
  let detection = null;
  function badge(el, d, auto) {
    const automatic = d.emulator === "steam" || (d.automatic && auto);
    el.setAttribute("data-kind", automatic ? "auto" : "manual");
    el.textContent = LABEL[d.emulator] + " · " + (automatic ? "captura automática" : "atalho / revisão");
  }
  function guessSlug(exeName) {
    const n = exeName.toLowerCase().replace(/\\.exe$/, "").replace(/[^a-z0-9]/g, "");
    const hit = games.find((g) => { const s = g.slug.replace(/-/g, ""); const t = g.title.toLowerCase().replace(/[^a-z0-9]/g, ""); return n && (s.includes(n) || n.includes(s) || t.includes(n) || n.includes(t)); });
    return hit ? hit.slug : "";
  }
  async function detect() {
    try {
      const r = await post("./detect", { exePath: $("exe").value });
      detection = r.detection;
      $("result").hidden = false;
      badge($("r-badge"), detection, true);
      $("r-summary").textContent = detection.summary;
      $("r-file").textContent = detection.achievementsFile ? "Arquivo de conquistas: " + detection.achievementsFile : "";
      $("auto").disabled = !detection.automatic || detection.emulator === "steam";
      $("auto").checked = detection.automatic;
      const s = $("slug");
      s.replaceChildren(option("", "Qual jogo do site é este?", true));
      games.forEach((g) => s.append(option(g.slug, g.title)));
      s.value = guessSlug(detection.exeName);
      say($("msg"), "ok", "");
    } catch (e) { $("result").hidden = true; say($("msg"), "error", e.message); }
  }
  function renderEntry(entry) {
    const node = $("entry-tpl").content.firstElementChild.cloneNode(true);
    const q = (s) => node.querySelector(s);
    q(".title").textContent = entry.title || entry.slug;
    badge(q(".badge"), entry.detection, entry.autoCapture);
    q(".exe").textContent = entry.exePath;
    q(".summary").textContent = entry.detection.summary;
    const auto = q(".auto");
    auto.checked = entry.autoCapture;
    auto.disabled = !entry.detection.automatic || entry.emulator === "steam";
    const msg = q(".msg");
    auto.addEventListener("change", async () => {
      try { await post("./toggle", { id: entry.id, autoCapture: auto.checked }); load(); }
      catch (e) { auto.checked = !auto.checked; say(msg, "error", e.message); }
    });
    q(".redetect").addEventListener("click", async () => { try { await post("./redetect", { id: entry.id }); load(); } catch (e) { say(msg, "error", e.message); } });
    q(".remove").addEventListener("click", async (ev) => {
      const b = ev.currentTarget;
      if (b.getAttribute("data-confirm") !== "1") { b.setAttribute("data-confirm", "1"); b.textContent = "Confirmar?"; setTimeout(() => { b.removeAttribute("data-confirm"); b.textContent = "Remover"; }, 4000); return; }
      try { await post("./remove", { id: entry.id }); load(); } catch (e) { say(msg, "error", e.message); }
    });
    return node;
  }
  async function load() {
    const r = await (await fetch("./entries", { cache: "no-store" })).json();
    games = r.games || [];
    $("list").replaceChildren(...r.entries.map(renderEntry));
    $("empty").hidden = r.entries.length > 0;
  }
  $("detect").addEventListener("click", detect);
  $("exe").addEventListener("keydown", (e) => { if (e.key === "Enter") detect(); });
  $("save").addEventListener("click", async () => {
    if (!detection) return;
    if (!$("slug").value) return say($("msg"), "error", "Escolha o jogo do site.");
    try {
      await post("./save", { exePath: detection.exePath, slug: $("slug").value, autoCapture: $("auto").checked });
      say($("msg"), "ok", "Cadastrado. O app já reconhece este jogo pelo .exe.");
      $("result").hidden = true; $("exe").value = ""; detection = null;
      load();
    } catch (e) { say($("msg"), "error", e.message); }
  });
  // No aplicativo de desktop: seletor de arquivos.
  if (window.rumoApp && window.rumoApp.pickExe) {
    $("browse").hidden = false;
    $("browse").addEventListener("click", async () => { const p = await window.rumoApp.pickExe(); if (p) { $("exe").value = p; detect(); } });
  }
  load();
})();
`;
