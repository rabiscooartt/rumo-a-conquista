/*
 * Tela "Marcar conquistas", servida pelo agente em /modules/marks/ e aberta pelo aplicativo, pela bandeja
 * ou pelo dock. Visual da identidade do site (IDENTIDADE_VISUAL_RUMO_A_CONQUISTA.md): fundo quase preto,
 * painéis grafite #090B0F, vermelho #FB2C36 só no que importa, títulos condensados em caixa-alta e cores
 * de rank nos troféus. Sem fontes externas: Barlow Condensed/Inter se instaladas, senão Bahnschrift
 * condensada e Segoe UI do Windows. Mesma origem da API local; texto sempre via textContent.
 */
export const MARKS_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: https:; base-uri 'none'; form-action 'none'";

export const MARKS_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rumo à Conquista — Marcar conquistas</title>
<link rel="stylesheet" href="./marks.css">
</head>
<body>
<div class="bg" aria-hidden="true"></div>
<nav class="topbar">
  <div class="wordmark" aria-label="Rumo à Conquista"><span>Rumo à</span><b>Conquista</b></div>
  <button type="button" class="ghost" id="app-settings" hidden>⚙ Configurações</button>
</nav>
<nav class="tabs" aria-label="Abas">
  <a href="/modules/marks/" aria-current="page">Marcar conquistas</a>
  <a href="/modules/capture/">Captura automática</a>
  <a href="/modules/planning/">Planejar Maestria</a>
</nav>

<header class="hero">
  <p class="eyebrow">✣ Programa do PC</p>
  <h1>Marcar conquistas</h1>
  <p class="lead">Marque o que você fez, revise e publique. Nada vai para o site antes do seu clique.</p>
  <div class="stats">
    <div class="stat"><span class="stat-ico" aria-hidden="true">${trophy("#FB2C36")}</span><div><b class="stat-value" id="st-site">—</b><span class="stat-label">No site</span></div></div>
    <div class="stat"><span class="stat-ico" aria-hidden="true">✓</span><div><b class="stat-value" id="st-marked">0</b><span class="stat-label">Marcadas aqui</span></div></div>
    <div class="stat"><span class="stat-ico" aria-hidden="true">↑</span><div><b class="stat-value" id="st-pending">0</b><span class="stat-label">Para publicar</span></div></div>
  </div>
</header>

<main>
  <section class="panel" aria-labelledby="t-game">
    <h2 class="panel-title" id="t-game">Jogo</h2>
    <div class="picker">
      <input id="game-search" type="search" placeholder="Buscar jogo do catálogo do site…" autocomplete="off" aria-label="Buscar jogo" aria-controls="game-list" aria-expanded="false">
      <ul class="game-list" id="game-list" role="listbox" hidden></ul>
    </div>
    <div class="current" id="current" hidden>
      <div class="current-head">
        <b class="current-title" id="game-title"></b>
        <span class="tag tag-ghost" id="game-session" hidden>Jogo da sessão</span>
      </div>
      <div class="facts" id="game-tags"></div>
      <div class="progress" aria-hidden="true"><i id="game-bar"></i></div>
      <p class="small" id="game-progress"></p>
    </div>
    <p class="empty" id="no-game">Escolha um jogo para ver as conquistas.</p>
  </section>

  <section class="panel" id="ach-panel" aria-labelledby="t-ach" hidden>
    <div class="panel-head">
      <h2 class="panel-title" id="t-ach">Conquistas</h2>
      <button type="button" class="ghost" id="refresh" title="Buscar de novo no site">Atualizar</button>
    </div>
    <div class="filters" role="group" aria-label="Filtro">
      <button type="button" class="chip" data-filter="todo" aria-pressed="true">Faltando</button>
      <button type="button" class="chip" data-filter="marked" aria-pressed="false">Marcadas</button>
      <button type="button" class="chip" data-filter="done" aria-pressed="false">No site</button>
      <button type="button" class="chip" data-filter="all" aria-pressed="false">Todas</button>
    </div>
    <input id="ach-search" type="search" placeholder="Nome da conquista ou o que aconteceu no jogo…" autocomplete="off" aria-label="Buscar conquista pelo nome ou pelo que aconteceu">
    <p class="search-hint" id="ach-hint" hidden></p>
    <ul class="ach-list" id="ach-list"></ul>
    <p class="empty" id="ach-empty" hidden></p>
  </section>
  <div class="msg" id="msg" role="status"></div>
</main>

<div class="dock-bar" id="bar" hidden>
  <div><b id="bar-count">0</b> <span id="bar-label">para publicar</span></div>
  <button type="button" class="primary" id="open-review">Revisar e publicar →</button>
</div>

<div class="sheet" id="sheet" hidden role="dialog" aria-modal="true" aria-labelledby="t-review">
  <div class="sheet-card">
    <div class="panel-head">
      <h2 class="panel-title" id="t-review">Revisar antes de publicar</h2>
      <button type="button" class="ghost" id="close-review" aria-label="Fechar">✕</button>
    </div>
    <p class="small">Confira as datas. Ao publicar, cada conquista é enviada ao site com a data marcada.</p>
    <div id="review-list"></div>
    <div class="sheet-actions">
      <button type="button" class="secondary" id="cancel-review">Voltar</button>
      <button type="button" class="primary" id="publish">Publicar</button>
    </div>
    <div class="msg" id="review-msg" role="status"></div>
  </div>
</div>

<template id="ach-tpl">
  <li class="ach">
    <span class="ach-art"><img alt="" loading="lazy" referrerpolicy="no-referrer"><span class="ach-trophy"></span></span>
    <div class="ach-body">
      <div class="ach-top"><b class="ach-title"></b><span class="tags"></span></div>
      <p class="ach-desc"></p>
      <div class="ach-mark" hidden>
        <label>Feita em <input type="date" class="ach-date"></label>
        <span class="ach-sync"></span>
      </div>
    </div>
    <button type="button" class="tick" aria-pressed="false"><span aria-hidden="true">✓</span></button>
  </li>
</template>
<script src="./marks.js"></script>
</body>
</html>
`;

function trophy(color: string) {
  return `<svg viewBox="0 0 32 32" width="22" height="22"><path d="M9 4h14v6.8c0 4.35-2.75 7.2-7 7.2s-7-2.85-7-7.2V4Z" fill="${color}"/><path d="M9 6H5.5v3.1c0 3.15 1.95 5.55 5.15 5.95M23 6h3.5v3.1c0 3.15-1.95 5.55-5.15 5.95M16 18v4M11 25h10" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export const MARKS_CSS = `
:root {
  color-scheme: dark;
  --bg: #020202; --panel: #090B0F; --rail: #050505;
  --red: #FB2C36; --red-hover: #E7242F; --red-soft: #EF4444; --red-400: #FF6467; --red-300: #FFA2A2;
  --text: #F4F5F7; --muted: rgba(255,255,255,.68); --faint: rgba(255,255,255,.47);
  --line: rgba(255,255,255,.10); --line-soft: rgba(255,255,255,.085);
  --green: #00D492; --cyan: #00D3F2;
  --bronze: #CD7F32; --silver: #C7CBD1; --gold: #E0B83D; --emblem: #F3C623;
  --display: "Barlow Condensed", "Bahnschrift", "Arial Narrow", sans-serif;
  --body: "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
}
[hidden] { display: none !important; }
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; min-height: 100vh; color: var(--text); font: 500 14px/1.45 var(--body); padding-bottom: 84px; }
::selection { background: rgba(239,68,68,.45); }
::-webkit-scrollbar { width: 10px; } ::-webkit-scrollbar-track { background: var(--rail); }
::-webkit-scrollbar-thumb { background: rgba(255,255,255,.12); border-radius: 10px; } ::-webkit-scrollbar-thumb:hover { background: rgba(239,68,68,.45); }

/* Textura de fundo: luzes leves, linhas diagonais e grão (sem imagem externa). */
.bg { position: fixed; inset: 0; z-index: -1; pointer-events: none;
  background:
    radial-gradient(ellipse 70% 40% at 50% -5%, rgba(25,39,55,.42), transparent 70%),
    radial-gradient(ellipse 45% 60% at -5% 30%, rgba(145,19,33,.16), transparent 70%),
    radial-gradient(ellipse 40% 35% at 105% 90%, rgba(145,19,33,.08), transparent 70%),
    repeating-linear-gradient(135deg, rgba(255,255,255,.008) 0 1px, transparent 1px 7px),
    radial-gradient(rgba(255,255,255,.025) 1px, transparent 1px) 0 0 / 5px 5px,
    var(--bg); }

.display, h1, h2, .stat-value, .wordmark, .current-title, .ach-title, .dock-bar b {
  font-family: var(--display); font-stretch: condensed; font-variation-settings: "wdth" 75; }

.topbar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; justify-content: space-between;
  margin: 0 12px; padding: 10px 14px; background: rgba(0,0,0,.95); backdrop-filter: blur(10px);
  border: 1px solid var(--line); border-top: 0; border-radius: 0 0 12px 12px; }
.back { color: var(--muted); text-decoration: none; font: 700 12px var(--body); letter-spacing: .02em; transition: color .16s; }
.back:hover { color: var(--red-400); }
.wordmark { display: flex; flex-direction: column; align-items: flex-start; line-height: .9; text-transform: uppercase; }
.wordmark span { font-size: 10px; font-weight: 700; letter-spacing: .18em; color: var(--faint); }
.wordmark b { font-size: 19px; font-weight: 800; letter-spacing: .04em;
  background: linear-gradient(180deg, #fff 10%, #c9ccd2 55%, #8d9097 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  border-bottom: 2px solid var(--red); padding-bottom: 1px; }

.hero { padding: 22px 18px 8px; max-width: 980px; margin: 0 auto; }
.eyebrow { margin: 0 0 6px; color: var(--red); font: 700 11px var(--body); letter-spacing: .14em; text-transform: uppercase; }
h1 { margin: 0; font-size: clamp(38px, 9vw, 52px); font-weight: 800; line-height: .9; letter-spacing: .005em; text-transform: uppercase; }
.lead { margin: 10px 0 16px; color: var(--muted); max-width: 520px; text-shadow: 0 1px 2px rgba(0,0,0,.88); }
.stats { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid var(--line); border-radius: 14px; background: rgba(9,11,15,.75);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.055), 0 22px 44px -30px rgba(0,0,0,.95); }
.stat { display: flex; gap: 10px; align-items: center; padding: 12px; }
.stat + .stat { border-left: 1px solid var(--line-soft); }
.stat-ico { display: grid; place-items: center; width: 34px; height: 34px; flex: none; border-radius: 10px; color: var(--red-soft); font-weight: 800;
  background: rgba(239,68,68,.08); border: 1px solid rgba(239,68,68,.20); }
.stat-value { display: block; font-size: clamp(24px, 6vw, 30px); font-weight: 700; line-height: .95; }
.stat-label { display: block; color: var(--faint); font: 700 10px var(--body); letter-spacing: .1em; text-transform: uppercase; }

main { max-width: 980px; margin: 0 auto; padding: 8px 12px 20px; }
.panel { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin: 12px 0;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.055), 0 22px 44px -30px rgba(0,0,0,.95); }
.panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.panel-title { display: flex; align-items: center; gap: 9px; margin: 0 0 10px; font-size: 21px; font-weight: 700; letter-spacing: .035em; text-transform: uppercase; }
.panel-title::before { content: ""; width: 2px; height: 20px; border-radius: 2px; background: var(--red); box-shadow: 0 0 10px rgba(251,44,54,.6); }
.small { color: var(--faint); font-size: 12px; margin: 6px 0 0; }
.empty { color: var(--faint); font-size: 13px; text-align: center; padding: 14px 6px; margin: 0; }

input[type="search"], input[type="date"] { width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--line); background: rgba(0,0,0,.55);
  color: var(--text); font: 500 14px var(--body); outline: none; transition: border-color .16s, box-shadow .16s; color-scheme: dark; }
input:focus-visible, button:focus-visible { outline: none; border-color: rgba(251,44,54,.7); box-shadow: 0 0 0 3px rgba(251,44,54,.18); }

.picker { position: relative; }
.game-list { position: absolute; z-index: 4; left: 0; right: 0; top: calc(100% + 6px); max-height: 300px; overflow: auto; margin: 0; padding: 6px; list-style: none;
  background: #07080b; border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 24px 50px -20px #000; }
.game-list li { padding: 9px 10px; border-radius: 8px; cursor: pointer; display: flex; justify-content: space-between; gap: 8px; }
.game-list li:hover, .game-list li[aria-selected="true"] { background: rgba(251,44,54,.12); color: #fff; }
.game-list li small { color: var(--faint); font-size: 11px; }
.current { margin-top: 12px; }
.current-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.current-title { font-size: 26px; font-weight: 700; line-height: 1; letter-spacing: .01em; }
.progress { height: 6px; margin-top: 10px; border-radius: 6px; background: #050505; border: 1px solid var(--line-soft); overflow: hidden; }
.progress i { display: block; height: 100%; width: 0; background: var(--red); box-shadow: 0 0 14px rgba(251,44,54,.7); transition: width .4s ease; }
.progress[data-full="1"] i { background: var(--green); box-shadow: 0 0 14px rgba(0,212,146,.7); }

.tag { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font: 700 10px var(--body); letter-spacing: .1em; text-transform: uppercase;
  border: 1px solid var(--line); color: var(--muted); background: rgba(255,255,255,.03); white-space: nowrap; }
.tag-session, .tag-custom { color: var(--red-300); background: rgba(251,44,54,.12); border-color: rgba(251,44,54,.35); }
.tag-done { color: var(--green); background: rgba(0,212,146,.10); border-color: rgba(0,212,146,.30); }
.tag-queue { color: var(--cyan); background: rgba(0,211,242,.10); border-color: rgba(0,211,242,.30); }
.tag-error { color: var(--red-300); background: rgba(251,44,54,.16); border-color: rgba(251,44,54,.45); }
.tag-secret, .tag-ghost { color: var(--faint); }
.tag-progress { color: var(--red-300); background: rgba(251,44,54,.10); border-color: rgba(251,44,54,.30); }
.tag-journey { color: #fff; background: linear-gradient(90deg, rgba(251,44,54,.55), rgba(185,28,28,.35)); border-color: rgba(255,100,103,.6);
  box-shadow: 0 0 14px rgba(251,44,54,.35); }
.facts { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 10px; }
.facts:empty { display: none; }
.fact { display: inline-flex; align-items: center; gap: 7px; }
.fact small { color: var(--faint); font: 700 10px var(--body); letter-spacing: .12em; text-transform: uppercase; }
.filters { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.chip { padding: 6px 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.03); color: var(--muted);
  font: 700 12px var(--body); cursor: pointer; transition: all .16s; }
.chip:hover { color: #fff; border-color: rgba(255,255,255,.25); }
.chip[aria-pressed="true"] { color: #fff; background: rgba(251,44,54,.16); border-color: rgba(251,44,54,.45); }
.chip b { margin-left: 4px; color: var(--faint); font-weight: 700; }
#ach-search { margin-bottom: 10px; }
.search-hint { margin: -2px 0 10px; color: var(--muted); font-size: 12px; }
.search-hint b { color: var(--text); }

.ach-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.ach { --rank: rgba(255,255,255,.18); display: flex; gap: 12px; align-items: center; padding: 10px 10px 10px 12px; border-radius: 12px;
  background: #0b0d12; border: 1px solid var(--line-soft); border-left: 3px solid var(--rank); transition: background .16s, border-color .16s, transform .16s; }
.ach[data-rank="bronze"] { --rank: rgba(255,105,0,.7); background: #150B05; }
.ach[data-rank="prata"] { --rank: rgba(255,255,255,.35); background: #101010; }
.ach[data-rank="ouro"] { --rank: rgba(253,199,0,.7); background: #151105; }
.ach[data-rank="maestria"] { --rank: rgba(255,100,103,.9); background: #150809; }
.ach[data-state="done"] { opacity: .55; }
.ach[data-state="marked"] { border-color: rgba(251,44,54,.40); border-left-color: var(--red); box-shadow: 0 0 0 1px rgba(251,44,54,.15), 0 10px 30px -18px rgba(251,44,54,.6); }
.ach-art { position: relative; width: 52px; height: 52px; flex: none; border-radius: 10px; overflow: hidden; background: #050505; border: 1px solid var(--line-soft);
  display: grid; place-items: center; }
.ach-art img { width: 100%; height: 100%; object-fit: cover; }
.ach-art img[src=""], .ach-art img:not([src]) { display: none; }
.ach-trophy { position: absolute; right: -2px; bottom: -2px; width: 22px; height: 22px; display: grid; place-items: center; border-radius: 8px; background: rgba(0,0,0,.75); }
.ach-trophy svg { width: 16px; height: 16px; }
.ach-trophy:empty { display: none; }
.ach-art:has(img:not([src])) .ach-trophy, .ach-art:has(img[src=""]) .ach-trophy { position: static; width: auto; height: auto; background: none; }
.ach-art:has(img:not([src])) .ach-trophy svg, .ach-art:has(img[src=""]) .ach-trophy svg { width: 28px; height: 28px; }
.ach-body { flex: 1; min-width: 0; }
.ach-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ach-title { font-size: 19px; font-weight: 700; line-height: 1.05; letter-spacing: .01em; }
.tags { display: inline-flex; gap: 4px; flex-wrap: wrap; }
.ach-desc { margin: 3px 0 0; color: var(--muted); font-size: 12.5px; line-height: 1.4; text-shadow: 0 1px 2px rgba(0,0,0,.88); }
.ach-mark { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; font: 700 11px var(--body); color: var(--faint); letter-spacing: .06em; text-transform: uppercase; }
.ach-sync { display: inline-flex; gap: 6px; flex-wrap: wrap; }
.ach-mark label { display: inline-flex; align-items: center; gap: 6px; }
.ach-mark input[type="date"] { width: auto; padding: 5px 8px; font-size: 13px; letter-spacing: 0; text-transform: none; }
.tick { flex: none; width: 40px; height: 40px; border-radius: 12px; cursor: pointer; display: grid; place-items: center; font-size: 20px; font-weight: 900;
  color: transparent; background: rgba(0,0,0,.4); border: 1.5px solid rgba(255,255,255,.18); transition: all .16s; }
.tick:hover:not(:disabled) { border-color: rgba(251,44,54,.6); color: rgba(255,255,255,.35); }
.tick[aria-pressed="true"] { color: #fff; background: var(--red); border-color: rgba(255,100,103,.6); box-shadow: 0 5px 20px rgba(251,44,54,.35); }
.tick:disabled { cursor: default; color: var(--green); border-color: rgba(0,212,146,.35); background: rgba(0,212,146,.08); }

button.primary { padding: 11px 18px; border-radius: 6px; border: 1px solid rgba(255,100,103,.5); background: var(--red); color: #fff; cursor: pointer;
  font: 700 13px var(--body); letter-spacing: .01em; box-shadow: 0 5px 20px rgba(251,44,54,.16); transition: background .16s, transform .16s; }
button.primary:hover:not(:disabled) { background: var(--red-hover); }
button.primary:active:not(:disabled) { transform: translateY(1px); }
button.primary:disabled { opacity: .45; cursor: default; }
button.secondary, button.ghost { padding: 9px 14px; border-radius: 6px; border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.03);
  color: var(--muted); font: 700 13px var(--body); cursor: pointer; transition: all .16s; }
button.ghost { padding: 6px 10px; font-size: 12px; }
button.secondary:hover, button.ghost:hover { color: #fff; border-color: rgba(255,255,255,.28); }

.dock-bar { position: fixed; z-index: 6; left: 12px; right: 12px; bottom: 12px; max-width: 956px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 10px 10px 16px; border-radius: 14px; background: rgba(9,11,15,.96); backdrop-filter: blur(10px);
  border: 1px solid rgba(251,44,54,.35); box-shadow: 0 0 0 1px rgba(0,0,0,.6), 0 18px 40px -14px rgba(251,44,54,.35); animation: rise .2s ease; }
.dock-bar b { font-size: 26px; font-weight: 700; color: #fff; }
.dock-bar span { color: var(--muted); font: 700 11px var(--body); letter-spacing: .1em; text-transform: uppercase; }

.sheet { position: fixed; inset: 0; z-index: 10; display: grid; align-items: end; justify-items: center; background: rgba(0,0,0,.72); backdrop-filter: blur(3px); animation: fade .16s ease; }
.sheet-card { width: min(640px, 100%); max-height: 88vh; overflow: auto; margin: 0; padding: 16px; background: var(--panel); border: 1px solid var(--line);
  border-bottom: 0; border-radius: 16px 16px 0 0; box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 -20px 60px -20px rgba(251,44,54,.25); animation: rise .2s ease; }
.group { margin-top: 14px; }
.group h3 { margin: 0 0 6px; color: var(--red); font: 700 11px var(--body); letter-spacing: .14em; text-transform: uppercase; }
.review-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--line-soft); }
.review-row b { flex: 1; min-width: 0; font-weight: 600; }
.review-row input[type="date"] { width: auto; padding: 5px 8px; font-size: 13px; }
.review-row .ghost { padding: 5px 9px; }
.review-row .tag { flex: none; }
.sheet-actions { position: sticky; bottom: -16px; display: flex; justify-content: flex-end; gap: 8px; margin: 14px -16px -16px; padding: 12px 16px;
  background: linear-gradient(180deg, rgba(9,11,15,0), var(--panel) 30%); }

.msg { min-height: 1.2em; font-size: 13px; margin-top: 8px; }
.msg[data-kind="ok"] { color: var(--green); }
.msg[data-kind="error"] { color: var(--red-300); }

.tabs { display: flex; gap: 6px; max-width: 980px; margin: 10px auto 0; padding: 0 12px; }
.tabs a { flex: 1; text-align: center; padding: 9px 10px; border-radius: 10px; text-decoration: none; color: var(--muted); border: 1px solid var(--line);
  background: rgba(9,11,15,.7); font-family: var(--display); font-stretch: condensed; font-variation-settings: "wdth" 75; font-size: 16px; font-weight: 700;
  letter-spacing: .05em; text-transform: uppercase; transition: all .16s; }
.tabs a:hover { color: #fff; border-color: rgba(255,255,255,.25); }
.tabs a[aria-current="page"] { color: #fff; background: rgba(251,44,54,.16); border-color: rgba(251,44,54,.45); box-shadow: inset 0 -2px 0 var(--red); }
@keyframes rise { from { transform: translateY(12px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
@media (max-width: 420px) {
  .stat { flex-direction: column; align-items: flex-start; gap: 6px; padding: 10px; }
  .ach-art { width: 44px; height: 44px; }
}
`;

/*
 * Semelhança entre o que foi digitado (nome ou acontecimento) e uma conquista. Sem IA e sem rede:
 * palavras sem acento, sem as muito comuns, comparadas pelo começo (radical), para "derrotei" achar
 * "Derrote". Nome vale mais que descrição. 0 = não parece. Testada em tests/unit/agentMarks.test.mts.
 */
export const MARKS_SEARCH_JS = String.raw`
  const SEARCH_STOP = new Set("a o as os um uma uns umas de do da dos das no na nos nas em ao aos e ou que com sem por para pra pro se eu me meu minha voce ele ela isso esse essa este esta foi era ser ter tem tinha fiz fez the of to and in on at an is it my i you with for".split(" "));
  function searchWords(text) {
    return String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !SEARCH_STOP.has(w));
  }
  function searchStem(w) {
    if (w.length > 4 && w.endsWith("s")) w = w.slice(0, -1);
    return w.length > 5 ? w.slice(0, 5) : w;
  }
  function searchHit(word, token) {
    if (searchStem(word) === searchStem(token)) return true;
    if (token.length >= 3 && word.startsWith(token)) return true;
    return word.length >= 4 && token.startsWith(word);
  }
  function achievementScore(query, title, description) {
    const tokens = [...new Set(searchWords(query))];
    if (!tokens.length) return 0;
    const t = searchWords(title);
    const d = searchWords(description);
    let score = 0;
    let hits = 0;
    for (const token of tokens) {
      const inTitle = t.some((w) => searchHit(w, token));
      const inDesc = !inTitle && d.some((w) => searchHit(w, token));
      if (inTitle) score += 3;
      else if (inDesc) score += 1;
      if (inTitle || inDesc) hits += 1;
    }
    if (!hits) return 0;
    const whole = searchWords(query).join(" ");
    if (whole && t.join(" ").includes(whole)) score += 6;
    return score + hits / tokens.length;
  }
`;

export const MARKS_JS = `"use strict";
${MARKS_SEARCH_JS}
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const say = (node, kind, text) => { node.setAttribute("data-kind", kind); node.textContent = text; };
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();
  const RANK = { bronze: "#CD7F32", prata: "#C7CBD1", ouro: "#E0B83D", emblema: "#F3C623", maestria: "#FB2C36" };
  const SVGNS = "http://www.w3.org/2000/svg";
  function trophy(color) {
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", "0 0 32 32");
    const a = document.createElementNS(SVGNS, "path");
    a.setAttribute("d", "M9 4h14v6.8c0 4.35-2.75 7.2-7 7.2s-7-2.85-7-7.2V4Z"); a.setAttribute("fill", color);
    const b = document.createElementNS(SVGNS, "path");
    b.setAttribute("d", "M9 6H5.5v3.1c0 3.15 1.95 5.55 5.15 5.95M23 6h3.5v3.1c0 3.15-1.95 5.55-5.15 5.95M16 18v4M11 25h10");
    b.setAttribute("fill", "none"); b.setAttribute("stroke", color); b.setAttribute("stroke-width", "2.4"); b.setAttribute("stroke-linecap", "round"); b.setAttribute("stroke-linejoin", "round");
    svg.append(a, b);
    return svg;
  }
  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(json.error || ("HTTP " + r.status));
    return json;
  }
  const fmtDate = (d) => { const [y, m, day] = d.split("-"); return day + "/" + m + "/" + y; };
  function syncTag(mark) {
    if (!mark || !mark.sync) return null;
    const s = mark.sync.status;
    if (s === "completed") return el("span", "tag tag-done", "✓ Publicada");
    if (s === "failed") { const t = el("span", "tag tag-error", "✗ Erro"); if (mark.sync.error) t.title = mark.sync.error; return t; }
    return el("span", "tag tag-queue", "Enviando…");
  }

  // Situação do jogo no site (só leitura): Jornada de Estreia, fila, finalizado ou em progresso.
  // Cada informação com o seu rótulo: "Jogo" (situação no site) e "Jornada de Estreia" (só se o jogo tiver).
  function fact(label, cls, text) {
    const f = el("span", "fact");
    f.append(el("small", "", label), el("span", "tag " + cls, text));
    return f;
  }
  function gameTags(g) {
    const facts = [];
    if (g.status === "planned") facts.push(fact("Jogo", "tag-queue", g.backlogOrder ? "Na fila · nº " + g.backlogOrder : "Na fila"));
    else if (g.status === "completed") facts.push(fact("Jogo", "tag-done", "Finalizado"));
    else if (g.status === "progress") facts.push(fact("Jogo", "tag-progress", "Em progresso"));
    if (g.journey === "in_progress") facts.push(fact("Jornada de Estreia", "tag-journey", "✣ Em andamento"));
    else if (g.journey === "not_started") facts.push(fact("Jornada de Estreia", "tag-ghost", "A iniciar"));
    else if (g.journey === "completed") facts.push(fact("Jornada de Estreia", "tag-done", "✓ Concluída"));
    return facts;
  }

  let state = null;
  let slug = new URLSearchParams(location.search).get("slug") || "";
  let filter = "todo";
  let poll = null;

  async function load(refresh) {
    const q = new URLSearchParams();
    if (slug) q.set("slug", slug);
    if (refresh) q.set("refresh", "1");
    const r = await fetch("./state?" + q, { cache: "no-store" });
    state = await r.json();
    slug = state.slug || "";
    render();
    const sending = state.marks.some((m) => m.sync && m.sync.status !== "completed" && m.sync.status !== "failed");
    clearTimeout(poll);
    if (sending) poll = setTimeout(() => load(false), 2000);
    // O envio terminou: busca o catálogo do site de novo, para o progresso e os números baterem com o site.
    else if (wasSending && !refresh) { wasSending = false; return load(true); }
    wasSending = sending;
  }
  let wasSending = false;

  function markOf(id) { return state.marks.find((m) => m.achievementId === id) || null; }
  function stateOf(a) {
    const m = markOf(a.id);
    if (a.completed || (m && m.sync && m.sync.status === "completed")) return "done";
    if (m) return "marked";
    return "todo";
  }

  function render() {
    const game = state.games.find((g) => g.slug === slug);
    $("current").hidden = !game; $("no-game").hidden = !!game; $("ach-panel").hidden = !game;
    const list = state.achievements || [];
    // Concluídas = as do site mais as que você publicou e o site já confirmou (antes de o catálogo renovar).
    const done = list.filter((a) => stateOf(a) === "done").length;
    $("st-site").textContent = game ? done + "/" + list.length : "—";
    $("st-marked").textContent = String(state.marks.filter((m) => !m.publishedAt).length);
    $("st-pending").textContent = String(state.drafts.length);
    if (game) {
      $("game-title").textContent = game.title;
      $("game-session").hidden = state.sessionSlug !== slug;
      $("game-tags").replaceChildren(...gameTags(game));
      const pct = list.length ? Math.round((done / list.length) * 100) : 0;
      $("game-bar").style.width = pct + "%";
      $("game-bar").parentElement.setAttribute("data-full", list.length && done === list.length ? "1" : "0");
      $("game-progress").textContent = list.length ? done + " de " + list.length + " concluídas no site · " + pct + "%" : "O site ainda não publicou conquistas para este jogo.";
      if (!$("game-search").matches(":focus")) $("game-search").value = "";
    }
    renderList(list);
    const n = state.drafts.length;
    $("bar").hidden = n === 0;
    $("bar-count").textContent = String(n);
    $("bar-label").textContent = n === 1 ? "conquista para publicar" : "conquistas para publicar";
    if (!$("sheet").hidden) renderReview();
  }

  function renderList(list) {
    const counts = { todo: 0, marked: 0, done: 0, all: list.length };
    list.forEach((a) => { counts[stateOf(a)] += 1; });
    document.querySelectorAll(".chip").forEach((c) => {
      const f = c.getAttribute("data-filter");
      c.setAttribute("aria-pressed", String(f === filter));
      let b = c.querySelector("b"); if (!b) { b = el("b"); c.append(b); }
      b.textContent = String(counts[f]);
    });
    const raw = $("ach-search").value.trim();
    const term = norm(raw);
    const order = { marked: 0, todo: 1, done: 2 };
    let shown;
    if (term) {
      // Busca única: pelo nome ou por um acontecimento descrito. Procura em todas (feitas ou não),
      // ordenadas pela semelhança. Só sugere: marcar e publicar continuam com você.
      shown = list.map((a) => ({ a, s: achievementScore(raw, a.title, a.description) })).filter((x) => x.s > 0)
        .sort((x, y) => y.s - x.s || order[stateOf(x.a)] - order[stateOf(y.a)]).map((x) => x.a);
    } else {
      shown = list.filter((a) => filter === "all" || stateOf(a) === filter);
      if (filter === "all") shown.sort((x, y) => order[stateOf(x)] - order[stateOf(y)]);
    }
    const hint = $("ach-hint");
    hint.hidden = !term || shown.length === 0;
    if (term) {
      const b = el("b", "", shown.length === 1 ? "1 possível conquista" : shown.length + " possíveis conquistas");
      hint.replaceChildren(b, " em todas, da mais parecida para a menos. Confira e marque com ✓: nada é publicado sem a sua revisão.");
    }
    document.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(!term && c.getAttribute("data-filter") === filter)));
    $("ach-list").replaceChildren(...shown.map(row));
    const empty = $("ach-empty");
    empty.hidden = shown.length > 0 || list.length === 0;
    empty.textContent = term ? "Nenhuma conquista parecida. Tente outras palavras: o nome do chefe, do lugar, do item ou do personagem." : filter === "todo" ? "Tudo feito por aqui. 🏆" : filter === "marked" ? "Nenhuma marcada ainda. Toque no ✓ de uma conquista." : "Nenhuma conquista neste filtro.";
  }

  function row(a) {
    const node = $("ach-tpl").content.firstElementChild.cloneNode(true);
    const q = (s) => node.querySelector(s);
    const st = stateOf(a);
    const m = markOf(a.id);
    const rank = norm(a.rank);
    node.setAttribute("data-state", st);
    if (RANK[rank]) node.setAttribute("data-rank", rank);
    if (a.image) q("img").src = a.image; else q("img").removeAttribute("src");
    q(".ach-trophy").append(trophy(RANK[rank] || "rgba(255,255,255,.35)"));
    q(".ach-title").textContent = a.title;
    q(".ach-desc").textContent = a.description || "";
    const tags = q(".tags");
    if (a.isCustom) tags.append(el("span", "tag tag-custom", "Custom"));
    if (a.rank) tags.append(el("span", "tag", a.rank));
    if (a.isSecret) tags.append(el("span", "tag tag-secret", "Secreta"));
    const tick = q(".tick");
    const published = !!(m && m.publishedAt);
    // "✓ No site" só para o que não foi publicado por aqui (o publicado já mostra "✓ Publicada").
    if (a.completed && !published) tags.append(el("span", "tag tag-done", "✓ No site"));
    if (a.completed || published) {
      tick.disabled = true; tick.setAttribute("aria-pressed", "true");
      tick.setAttribute("aria-label", a.completed ? "Já concluída no site" : "Publicada");
    } else {
      tick.setAttribute("aria-pressed", String(!!m));
      tick.setAttribute("aria-label", m ? "Desmarcar " + a.title : "Marcar " + a.title + " como feita");
      tick.addEventListener("click", () => toggle(a, m));
    }
    if (m) {
      q(".ach-mark").hidden = false;
      const date = q(".ach-date");
      date.value = m.date; date.max = state.today; date.min = "2003-01-01";
      date.disabled = published;
      date.addEventListener("change", () => setDate(a.id, date.value));
      const tag = syncTag(m);
      if (tag) q(".ach-sync").append(tag);
      else q(".ach-sync").append(el("span", "tag tag-session", "Rascunho"));
      // Publicada durante a Jornada (em andamento) ou listada na Jornada concluída: selo da Jornada.
      const game = state.games.find((g) => g.slug === slug);
      const inJourney = (game && game.journey === "in_progress") || (state.journeyIds || []).includes(a.id);
      if (published && inJourney) q(".ach-sync").append(el("span", "tag tag-journey", "✣ Jornada de Estreia"));
    }
    return node;
  }

  async function toggle(a, m) {
    try {
      if (m) await post("./unmark", { slug, achievementId: a.id });
      else await post("./mark", { slug, achievementId: a.id, date: state.today });
      say($("msg"), "ok", "");
      await load(false);
    } catch (e) { say($("msg"), "error", e.message); }
  }
  async function setDate(id, date, gameSlug) {
    try { await post("./mark", { slug: gameSlug || slug, achievementId: id, date }); await load(false); }
    catch (e) { say($("msg"), "error", e.message); say($("review-msg"), "error", e.message); await load(false); }
  }

  // Busca de jogo.
  const search = $("game-search");
  const gameList = $("game-list");
  let hit = -1;
  function showGames() {
    const term = norm(search.value);
    const games = state ? state.games.filter((g) => !term || norm(g.title).includes(term) || g.slug.includes(term)) : [];
    const pending = new Map();
    (state ? state.drafts : []).forEach((d) => pending.set(d.slug, (pending.get(d.slug) || 0) + 1));
    games.sort((x, y) => (y.slug === state.sessionSlug) - (x.slug === state.sessionSlug) || x.title.localeCompare(y.title, "pt-BR"));
    hit = games.length ? 0 : -1;
    gameList.replaceChildren(...games.slice(0, 60).map((g, i) => {
      const li = el("li"); li.setAttribute("role", "option"); li.setAttribute("aria-selected", String(i === hit)); li.dataset.slug = g.slug;
      // Lista simples: os selos de status aparecem só no cabeçalho do jogo escolhido.
      li.append(el("span", "", g.title));
      const info = g.slug === state.sessionSlug ? "sessão" : pending.get(g.slug) ? pending.get(g.slug) + " p/ publicar" : "";
      if (info) li.append(el("small", "", info));
      li.addEventListener("mousedown", (e) => { e.preventDefault(); pick(g.slug); });
      return li;
    }));
    if (!games.length) gameList.append(el("li", "", "Nenhum jogo encontrado"));
    gameList.hidden = false; search.setAttribute("aria-expanded", "true");
  }
  function hideGames() { gameList.hidden = true; search.setAttribute("aria-expanded", "false"); }
  function pick(s) {
    slug = s; hideGames(); search.value = ""; search.blur(); filter = "todo"; $("ach-search").value = "";
    history.replaceState(null, "", "?slug=" + encodeURIComponent(s));
    load(false);
  }
  search.addEventListener("focus", showGames);
  search.addEventListener("input", showGames);
  search.addEventListener("blur", () => setTimeout(hideGames, 120));
  search.addEventListener("keydown", (e) => {
    const items = [...gameList.querySelectorAll("li[data-slug]")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      hit = Math.max(0, Math.min(items.length - 1, hit + (e.key === "ArrowDown" ? 1 : -1)));
      items.forEach((li, i) => li.setAttribute("aria-selected", String(i === hit)));
      if (items[hit]) items[hit].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && items[hit]) { e.preventDefault(); pick(items[hit].dataset.slug); }
    else if (e.key === "Escape") { hideGames(); search.blur(); }
  });

  document.querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => { filter = c.getAttribute("data-filter"); $("ach-search").value = ""; renderList(state.achievements || []); }));
  $("ach-search").addEventListener("input", () => renderList(state.achievements || []));
  $("refresh").addEventListener("click", async () => { say($("msg"), "ok", "Atualizando com o site…"); await load(true); say($("msg"), "ok", ""); });

  // Revisão e publicação (única ação que envia ao site).
  let confirmTimer = null;
  function resetPublish() {
    clearTimeout(confirmTimer);
    const b = $("publish"); b.removeAttribute("data-confirm"); b.disabled = state.drafts.length === 0;
    const n = state.drafts.length;
    b.textContent = "Publicar " + n + (n === 1 ? " conquista →" : " conquistas →");
  }
  function renderReview() {
    const groups = new Map();
    state.drafts.forEach((d) => { if (!groups.has(d.slug)) groups.set(d.slug, { title: d.gameTitle, items: [] }); groups.get(d.slug).items.push(d); });
    const box = $("review-list");
    box.replaceChildren(...[...groups.entries()].map(([gs, g]) => {
      const sec = el("section", "group");
      sec.append(el("h3", "", "✣ " + g.title + " · " + g.items.length));
      g.items.forEach((d) => {
        const r = el("div", "review-row");
        r.append(el("b", "", d.title));
        const date = el("input"); date.type = "date"; date.value = d.date; date.max = state.today; date.min = "2003-01-01";
        date.setAttribute("aria-label", "Data de " + d.title);
        date.addEventListener("change", () => setDate(d.achievementId, date.value, gs));
        const rm = el("button", "ghost", "Tirar"); rm.type = "button";
        rm.addEventListener("click", async () => { try { await post("./unmark", { slug: gs, achievementId: d.achievementId }); await load(false); } catch (e) { say($("review-msg"), "error", e.message); } });
        r.append(date, rm);
        sec.append(r);
      });
      return sec;
    }));
    if (!state.drafts.length) box.append(el("p", "empty", "Nada para publicar."));
    if (!$("publish").hasAttribute("data-confirm")) resetPublish();
  }
  function openReview() { $("sheet").hidden = false; say($("review-msg"), "ok", ""); renderReview(); $("publish").focus(); }
  function closeReview() { $("sheet").hidden = true; resetPublish(); }
  $("open-review").addEventListener("click", openReview);
  $("close-review").addEventListener("click", closeReview);
  $("cancel-review").addEventListener("click", closeReview);
  $("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) closeReview(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("sheet").hidden) closeReview(); });
  $("publish").addEventListener("click", async () => {
    const b = $("publish");
    if (b.getAttribute("data-confirm") !== "1") {
      b.setAttribute("data-confirm", "1"); b.textContent = "Confirmar envio ao site";
      confirmTimer = setTimeout(resetPublish, 5000);
      return;
    }
    clearTimeout(confirmTimer);
    b.disabled = true; b.textContent = "Publicando…";
    try {
      const r = await post("./publish", {});
      say($("msg"), "ok", r.published.length + (r.published.length === 1 ? " conquista na fila" : " conquistas na fila") + " de envio ao site. Cada uma mostra ✓ Publicada quando o site confirmar.");
      $("sheet").hidden = true;
      wasSending = true; // ao terminar o envio, a tela busca o catálogo do site de novo
      await load(false);
    } catch (e) { say($("review-msg"), "error", e.message); }
    resetPublish();
  });

  // Mantém o jogo ao trocar de aba.
  document.querySelectorAll(".tabs a").forEach((a) => a.addEventListener("click", () => { if (slug) a.href = a.getAttribute("href").split("?")[0] + "?slug=" + encodeURIComponent(slug); }));
  // No aplicativo de desktop: Configurações (token do site, OBS e backup) abrem na mesma janela.
  if (window.rumoApp && window.rumoApp.openSettings) {
    $("app-settings").hidden = false;
    $("app-settings").addEventListener("click", () => window.rumoApp.openSettings());
  }
  load(false).catch((e) => say($("msg"), "error", "Não foi possível carregar: " + e.message));
})();
`;
