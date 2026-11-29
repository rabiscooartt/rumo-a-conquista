/*
 * Tela "Preparar sessão" (Parte D), servida pelo agente em /modules/session/ e aberta pelo
 * aplicativo ou pelo dock. Mesma origem da API local; ações sem token. Texto via textContent.
 */
export const SESSION_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

export const SESSION_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rumo à Conquista — Preparar sessão</title>
<link rel="stylesheet" href="./session.css">
</head>
<body>
<header>
  <a class="back" href="/modules/dock/">← Painel</a>
  <h1>Preparar sessão</h1>
</header>
<main>
  <section class="panel">
    <label class="field">Vou jogar
      <select id="game" aria-label="Jogo da sessão"></select>
    </label>
    <p class="small" id="detected"></p>

    <fieldset>
      <legend>Versão do jogo</legend>
      <label class="check"><input type="radio" name="version" value="official"> Oficial</label>
      <label class="check"><input type="radio" name="version" value="unofficial"> Não oficial</label>
      <p class="small" id="v-hint"></p>
    </fieldset>

    <fieldset>
      <legend>Modo sem spoiler</legend>
      <label class="check"><input type="checkbox" id="spoiler"> Neste jogo</label>
      <label class="check"><input type="checkbox" id="spoiler-all"> Em todos os jogos</label>
      <p class="small">O alerta sai sem imagem e sem descrição. Nas conquistas secretas, o nome também fica escondido.</p>
    </fieldset>

    <button type="button" class="action" id="save">Preparar</button>
    <div class="msg" id="msg" role="status"></div>
  </section>
  <section class="panel" id="summary" hidden>
    <h2>Sessão preparada</h2>
    <p id="s-line"></p>
    <p class="small" id="s-sync"></p>
  </section>
</main>
<script src="./session.js"></script>
</body>
</html>
`;

export const SESSION_CSS = `
:root { color-scheme: dark; --accent: #fb2c36; --text: #f4f5f7; --muted: rgba(244,245,247,.6); --line: rgba(255,255,255,.1); --panel: #101218; }
[hidden] { display: none !important; }
* { box-sizing: border-box; }
body { margin: 0; background: #0b0c10; color: var(--text); font: 14px "Segoe UI", system-ui, sans-serif; }
header { padding: 10px 14px; border-bottom: 1px solid var(--line); }
header h1 { margin: 2px 0 4px; font-size: 18px; }
.back { color: var(--muted); text-decoration: none; font-size: 12px; }
main { padding: 12px 14px 30px; max-width: 640px; margin: 0 auto; }
h2 { font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); margin: 0 0 8px; }
.panel { border: 1px solid var(--line); border-radius: 10px; background: var(--panel); padding: 12px; margin-bottom: 12px; display: grid; gap: 10px; }
.field { display: grid; gap: 4px; color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .1em; }
select { padding: 7px 8px; border-radius: 6px; border: 1px solid var(--line); background: #0b0c10; color: var(--text); font: inherit; text-transform: none; letter-spacing: 0; }
fieldset { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin: 0; display: grid; gap: 6px; }
legend { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .1em; padding: 0 4px; }
.check { display: flex; gap: 6px; align-items: center; font-size: 13px; }
.small { color: var(--muted); font-size: 12px; margin: 0; }
button.action { padding: 8px 16px; border-radius: 6px; border: 1px solid rgba(251,44,54,.6); background: rgba(251,44,54,.15); color: var(--text); font: inherit; font-weight: 600; cursor: pointer; justify-self: start; }
.msg { font-size: 12px; min-height: 1em; }
.msg[data-kind="ok"] { color: #34d399; }
.msg[data-kind="error"] { color: #f87171; }
`;

export const SESSION_JS = `"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const say = (kind, text) => { $("msg").setAttribute("data-kind", kind); $("msg").textContent = text; };
  const VERSION = { official: "oficial", unofficial: "não oficial" };
  let loaded = false;
  function radio(value) { document.querySelectorAll('input[name="version"]').forEach((r) => { r.checked = r.value === value; }); }
  function chosenVersion() { const r = document.querySelector('input[name="version"]:checked'); return r ? r.value : null; }
  function render(s) {
    const sel = $("game");
    if (!loaded) {
      const first = document.createElement("option"); first.value = ""; first.textContent = "Escolha o jogo"; first.disabled = true; sel.append(first);
      s.games.forEach((g) => { const o = document.createElement("option"); o.value = g.slug; o.textContent = g.title; sel.append(o); });
      loaded = true;
    }
    const a = s.activeSession;
    $("detected").textContent = a ? "Jogo detectado agora: " + (a.title || a.slug) : "Nenhum jogo aberto agora.";
    $("spoiler-all").checked = s.prep.spoilerAll;
    const g = s.game;
    if (!g) { sel.value = ""; return; }
    sel.value = g.slug;
    radio(g.version);
    $("spoiler").checked = g.spoiler;
    const parts = [];
    if (g.suggested && g.suggested !== g.version) parts.push("Pelo cadastro em Meus jogos, este jogo parece " + VERSION[g.suggested] + ".");
    parts.push(g.online ? g.online + " conquista(s) online: na versão não oficial, ficam fora da Maestria e das sugestões." : "Nenhuma conquista marcada como online no site.");
    if (g.local && !g.local.synced) parts.push("A versão ainda não foi confirmada pelo site; será reenviada.");
    $("v-hint").textContent = parts.join(" ");
  }
  function summary(s, sync) {
    const g = s.game; if (!g) return;
    $("summary").hidden = false;
    $("s-line").textContent = g.title + " · versão " + VERSION[g.version] + " · " + (g.spoiler ? "sem spoiler" : "com spoiler");
    $("s-sync").textContent = sync && !sync.synced ? "Site: " + sync.reason : "Site atualizado.";
  }
  async function load(slug) {
    const r = await fetch("./status" + (slug ? "?slug=" + encodeURIComponent(slug) : ""), { cache: "no-store" });
    const s = await r.json();
    render(s);
    if (s.prep.gameSlug && s.game && s.prep.gameSlug === s.game.slug && !slug) summary(s, null);
  }
  $("game").addEventListener("change", () => { say("ok", ""); load($("game").value); });
  $("save").addEventListener("click", async () => {
    const gameSlug = $("game").value;
    const version = chosenVersion();
    if (!gameSlug) return say("error", "Escolha o jogo.");
    if (!version) return say("error", "Escolha a versão do jogo.");
    try {
      const r = await fetch("./prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ gameSlug, version, spoiler: $("spoiler").checked, spoilerAll: $("spoiler-all").checked }) });
      const s = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(s.error || ("HTTP " + r.status));
      render(s); summary(s, s.sync);
      say("ok", "Pronto. Bom jogo!");
    } catch (e) { say("error", e.message); }
  });
  load(null).catch((e) => say("error", e.message));
})();
`;
