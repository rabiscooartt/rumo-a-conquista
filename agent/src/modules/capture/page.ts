/*
 * Aba "Captura automática", servida pelo agente em /modules/capture/. Mesmo visual da aba "Marcar
 * conquistas" (reaproveita o CSS dela). Mesma origem da API local; texto sempre via textContent.
 * Ações pelas rotas de "Meus jogos" (/modules/library/), sem token, só da própria origem.
 */
import { MARKS_CSS } from "../marks/page.ts";

export const CAPTURE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: https:; base-uri 'none'; form-action 'none'";

export const CAPTURE_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rumo à Conquista — Captura automática</title>
<link rel="stylesheet" href="./capture.css">
</head>
<body>
<div class="bg" aria-hidden="true"></div>
<nav class="topbar">
  <div class="wordmark" aria-label="Rumo à Conquista"><span>Rumo à</span><b>Conquista</b></div>
  <button type="button" class="ghost" id="app-settings" hidden>⚙ Configurações</button>
</nav>
<nav class="tabs" aria-label="Abas">
  <a href="/modules/marks/">Marcar conquistas</a>
  <a href="/modules/capture/" aria-current="page">Captura automática</a>
  <a href="/modules/planning/">Planejar Maestria</a>
</nav>

<header class="hero">
  <p class="eyebrow">✣ Programa do PC</p>
  <h1>Captura automática</h1>
  <p class="lead">Veja como cada jogo é captado sozinho, ligue ou desligue a captura e acompanhe o que foi enviado ao site.</p>
</header>

<main>
  <section class="panel demo" aria-labelledby="t-demo">
    <div class="panel-head">
      <h2 class="panel-title" id="t-demo">Jogo de teste</h2>
      <button type="button" class="primary" id="demo-toggle">▶ Abrir jogo de teste</button>
    </div>
    <p class="small">Um jogo de mentira que imita um emulador RUNE: ao conquistar algo, ele grava o arquivo de conquistas e o programa capta pelo mesmo caminho dos jogos reais, até o alerta do OBS. É só teste: nada vai para o site e nenhum jogo seu é tocado.</p>
    <div id="demo-body" hidden>
      <div class="demo-status" id="demo-running"><span class="live-dot"></span>Jogo de teste rodando</div>
      <canvas id="demo-canvas" tabindex="0" width="640" height="180" aria-label="Jogo de teste: aperte espaço ou clique para pular"></canvas>
      <div class="demo-hud">
        <span>Pulos: <b id="demo-jumps">0</b></span>
        <span>Correndo: <b id="demo-time">0s</b></span>
        <span class="small">Espaço ou clique para pular</span>
        <button type="button" class="secondary" id="demo-unlock">🏆 Pegar conquista agora</button>
      </div>
      <ul class="demo-list" id="demo-list"></ul>
      <dl class="facts-list" id="demo-facts"></dl>
    </div>
  </section>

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
    </div>
    <p class="empty" id="no-game">Escolha um jogo para ver como ele é captado.</p>
  </section>

  <section class="panel" id="cap-panel" aria-labelledby="t-cap" hidden>
    <h2 class="panel-title" id="t-cap">Como este jogo é captado</h2>
    <div class="method" id="method">
      <span class="method-ico" id="method-ico" aria-hidden="true"></span>
      <div>
        <b class="method-title" id="method-title"></b>
        <p class="method-text" id="method-text"></p>
      </div>
    </div>
    <div class="switch-row" id="switch-row" hidden>
      <span>Captura automática</span>
      <button type="button" class="switch" id="switch" role="switch" aria-checked="false"><i></i></button>
    </div>
    <dl class="facts-list" id="facts"></dl>
    <button type="button" class="secondary" id="open-register" hidden>Cadastrar .exe do jogo</button>
    <div class="register" id="register" hidden>
      <p class="small">Escolha o .exe do jogo. O programa só lê a pasta (não altera nada) e descobre se há um emulador que registra conquistas.</p>
      <div class="row">
        <input id="exe" type="search" placeholder="Caminho do .exe (ex.: C:\\Games\\Jogo\\jogo.exe)" autocomplete="off" aria-label="Caminho do .exe">
        <button type="button" class="secondary" id="browse" hidden>Procurar…</button>
        <button type="button" class="secondary" id="detect">Detectar</button>
      </div>
      <div class="detected" id="detected" hidden>
        <p id="detected-text"></p>
        <button type="button" class="primary" id="save">Salvar</button>
      </div>
    </div>
    <div class="msg" id="cap-msg" role="status"></div>
  </section>

  <section class="panel" id="recent-panel" aria-labelledby="t-recent" hidden>
    <div class="panel-head">
      <h2 class="panel-title" id="t-recent">Últimas captadas</h2>
      <button type="button" class="ghost" id="refresh">Atualizar</button>
    </div>
    <ul class="recent" id="recent"></ul>
    <p class="empty" id="recent-empty" hidden>Nenhuma conquista captada automaticamente para este jogo ainda.</p>
  </section>
  <section class="panel help" aria-labelledby="t-help">
    <h2 class="panel-title" id="t-help">Ajuda · como funciona a captura</h2>
    <p class="small">Cada sistema guarda as conquistas de um jeito diferente. Abra o do seu jogo (o do jogo escolhido já vem aberto).</p>

    <details class="help-item" id="help-geral">
      <summary>Antes de tudo: o que vale para todos</summary>
      <ul>
        <li><b>Quando o programa lê:</b> a cada 10 segundos enquanto o jogo está aberto, mais uma vez quando você fecha o jogo, e a cada 30 minutos para os jogos que ele já conhece.</li>
        <li><b>Primeira leitura de um jogo:</b> o programa só anota o que já estava desbloqueado, como ponto de partida, e <b>não envia essas conquistas antigas</b> ao site. A partir daí, cada conquista nova é enviada sozinha. Exceção: as feitas na sessão em que o jogo foi lido pela primeira vez também são enviadas. Para conquistas antigas, use a aba Marcar conquistas.</li>
        <li><b>Vínculo no site:</b> a conquista só é registrada se, no site, ela estiver ligada à Steam com o nome interno da API (ex.: <code>ACH_FALSE_KNIGHT</code>). Isso vale também para os emuladores abaixo, que usam os mesmos nomes. Conquistas criadas por você (Custom) vão pela aba Marcar conquistas.</li>
        <li><b>Repetição:</b> a mesma conquista nunca é enviada duas vezes; ler o arquivo de novo não duplica nada.</li>
        <li><b>Data e EP:</b> o programa envia a data em que a conquista foi feita. Quem decide o episódio é o site.</li>
        <li><b>Nada é alterado:</b> o programa só lê arquivos. Não mexe no jogo, no save nem no emulador.</li>
      </ul>
    </details>

    <details class="help-item" id="help-steam">
      <summary><span class="dot dot-steam"></span>Steam (versão oficial)</summary>
      <dl>
        <dt>Como identificar</dt><dd>O jogo está na sua biblioteca da Steam e instalado dentro de uma pasta <code>steamapps\\common\\</code>.</dd>
        <dt>Onde ficam os arquivos</dt><dd>Na própria Steam: <code>Steam\\appcache\\stats\\</code> — <code>UserGameStatsSchema_&lt;appid&gt;.bin</code> (lista de conquistas) e <code>UserGameStats_&lt;conta&gt;_&lt;appid&gt;.bin</code> (as suas, com o horário).</dd>
        <dt>Configurar</dt><dd>Nada. O programa acha a pasta da Steam pelo Windows e lista os jogos instalados sozinho. Não precisa cadastrar .exe.</dd>
        <dt>Conferir se funciona</dt><dd>Aqui na aba: "Steam · automática", "Instalado pela Steam" e a "Última leitura" com data recente depois de jogar. Em "Últimas captadas" aparece cada conquista com ✓ Enviada.</dd>
        <dt>Limitações</dt><dd>Quem decide quando gravar esse arquivo é a Steam: a conquista pode aparecer alguns minutos depois, ou só ao fechar o jogo. Precisa jogar logado na sua conta da Steam neste PC.</dd>
        <dt>Não captou?</dt><dd>1) Feche o jogo e espere a leitura final. 2) Veja se "Vínculo no site" mostra conquistas ligadas à Steam; se for 0, vincule no Admin do site. 3) Se ainda faltar, marque na aba Marcar conquistas.</dd>
      </dl>
    </details>

    <details class="help-item" id="help-codex">
      <summary><span class="dot dot-emu"></span>CODEX e RUNE</summary>
      <dl>
        <dt>Como identificar</dt><dd>Na pasta do jogo existe o arquivo <code>steam_emu.ini</code> com uma linha <code>AppId=</code>. CODEX e RUNE usam o mesmo formato; o programa vê qual pasta tem o arquivo mais recente.</dd>
        <dt>Onde ficam os arquivos</dt><dd><code>C:\\Users\\Public\\Documents\\Steam\\CODEX\\&lt;appid&gt;\\achievements.ini</code> ou <code>...\\Steam\\RUNE\\&lt;appid&gt;\\achievements.ini</code>. Cada conquista é uma seção com <code>Achieved=1</code> e <code>UnlockTime=</code> (a data).</dd>
        <dt>Configurar</dt><dd>Escolha o jogo acima, clique em <b>Procurar…</b>, selecione o .exe do jogo e depois <b>Detectar</b>. Se aparecer CODEX ou RUNE, clique em <b>Salvar e ligar a captura</b>. O programa procura o <code>steam_emu.ini</code> na pasta do .exe (e sobe de pastas como <code>bin</code> ou <code>Binaries\\Win64</code>).</dd>
        <dt>Conferir se funciona</dt><dd>A detecção diz quantas conquistas o arquivo já tem. Depois de jogar, "Última leitura" atualiza e as novas aparecem em "Últimas captadas".</dd>
        <dt>Limitações</dt><dd>O arquivo só passa a existir quando sai a primeira conquista. Alguns jogos têm o emulador mas não gravam conquistas nele: se você já fez conquistas e o número continua 0, desligue a captura e use a aba Marcar conquistas.</dd>
        <dt>Não captou?</dt><dd>1) Confira se a captura está ligada (chave acima). 2) Rode a detecção de novo para ver se o número mudou. 3) Veja o "Vínculo no site". 4) Se nada mudar, marque à mão.</dd>
      </dl>
    </details>

    <details class="help-item" id="help-goldberg">
      <summary><span class="dot dot-emu"></span>Goldberg / GSE</summary>
      <dl>
        <dt>Como identificar</dt><dd>Na pasta do jogo existe uma pasta <code>steam_settings</code> e um arquivo <code>steam_appid.txt</code> (dentro dela ou ao lado) com o número do jogo.</dd>
        <dt>Onde ficam os arquivos</dt><dd><code>%APPDATA%\\Goldberg SteamEmu Saves\\&lt;appid&gt;\\achievements.json</code> ou, nas versões novas (GSE), <code>%APPDATA%\\GSE Saves\\&lt;appid&gt;\\achievements.json</code>. Cada conquista tem <code>earned</code> e <code>earned_time</code> (a data).</dd>
        <dt>Configurar</dt><dd>Igual ao CODEX: <b>Procurar…</b> → .exe do jogo → <b>Detectar</b> → <b>Salvar e ligar a captura</b>.</dd>
        <dt>Conferir se funciona</dt><dd>A detecção mostra quantas conquistas já estão no arquivo; depois de jogar, confira "Última leitura" e "Últimas captadas".</dd>
        <dt>Limitações</dt><dd>O arquivo só aparece depois da primeira conquista. Se o jogo estiver sendo gravado no momento da leitura, o programa tenta de novo na próxima. Mesmo aviso do CODEX: há jogos que não registram nada no emulador.</dd>
        <dt>Não captou?</dt><dd>Os mesmos passos do CODEX. Se a pasta de saves for outra (versões modificadas do emulador), o programa ainda não lê: use a aba Marcar conquistas.</dd>
      </dl>
    </details>

    <details class="help-item" id="help-none">
      <summary><span class="dot dot-none"></span>Outros sistemas (ainda não suportados)</summary>
      <p>Hoje o programa lê só <b>Steam oficial</b>, <b>CODEX/RUNE</b> e <b>Goldberg/GSE</b>. Outros emuladores, RetroAchievements e consoles ainda não têm captura automática: se a detecção disser "Nenhum registro local de conquistas encontrado", use a aba <b>Marcar conquistas</b> — você marca o que fez, com a data, e publica.</p>
    </details>
  </section>
  <div class="msg" id="msg" role="status"></div>
</main>
<script src="./capture.js"></script>
</body>
</html>
`;

export const CAPTURE_CSS =
  MARKS_CSS +
  `
body { padding-bottom: 24px; }
.method { display: flex; gap: 12px; align-items: flex-start; padding: 12px; border-radius: 12px; background: #0b0d12; border: 1px solid var(--line-soft); border-left: 3px solid var(--m, rgba(255,255,255,.2)); }
.method[data-kind="steam"] { --m: var(--green); }
.method[data-kind="emulator"] { --m: var(--cyan); }
.method[data-kind="off"] { --m: rgba(255,255,255,.25); }
.method[data-kind="none"] { --m: var(--red); }
.method-ico { width: 38px; height: 38px; flex: none; display: grid; place-items: center; border-radius: 10px; font-size: 18px; font-weight: 900;
  color: var(--m); background: rgba(255,255,255,.03); border: 1px solid var(--line); }
.method-title { display: block; font-family: var(--display); font-stretch: condensed; font-variation-settings: "wdth" 75; font-size: 22px; font-weight: 700; line-height: 1.05; letter-spacing: .01em; }
.method-text { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
.switch-row { display: flex; align-items: center; justify-content: space-between; margin-top: 12px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--line-soft);
  font: 700 12px var(--body); letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
.switch { width: 46px; height: 26px; border-radius: 999px; border: 1px solid rgba(255,255,255,.18); background: rgba(255,255,255,.06); padding: 2px; cursor: pointer; transition: all .16s; }
.switch i { display: block; width: 20px; height: 20px; border-radius: 50%; background: #9aa0a8; transition: transform .16s, background .16s; }
.switch[aria-checked="true"] { background: var(--red); border-color: rgba(255,100,103,.6); box-shadow: 0 0 14px rgba(251,44,54,.35); }
.switch[aria-checked="true"] i { transform: translateX(20px); background: #fff; }
.facts-list { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; margin: 12px 0 0; font-size: 13px; }
.facts-list:empty { display: none; }
.facts-list dt { color: var(--faint); font: 700 10px var(--body); letter-spacing: .12em; text-transform: uppercase; padding-top: 2px; }
.facts-list dd { margin: 0; color: var(--text); word-break: break-word; }
.facts-list dd.warn { color: var(--red-300); }
#open-register { margin-top: 12px; }
.register { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line-soft); }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 8px; }
.row input { flex: 1; min-width: 180px; }
.detected { margin-top: 10px; display: grid; gap: 8px; justify-items: start; }
.detected p { margin: 0; color: var(--muted); font-size: 13px; }
.recent { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.recent li { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 10px; background: #0b0d12; border: 1px solid var(--line-soft); }
.recent li b { flex: 1; min-width: 0; font-weight: 600; }
.recent li small { color: var(--faint); font-size: 12px; white-space: nowrap; }
.help .small { margin: 0 0 10px; }
.help-item { border: 1px solid var(--line-soft); border-radius: 12px; background: #0b0d12; margin-top: 8px; }
.help-item summary { cursor: pointer; padding: 11px 14px; font-weight: 700; list-style: none; display: flex; align-items: center; gap: 10px; }
.help-item summary::-webkit-details-marker { display: none; }
.help-item summary::after { content: "+"; margin-left: auto; color: var(--faint); font-weight: 900; }
.help-item[open] summary::after { content: "−"; }
.help-item[open] summary { border-bottom: 1px solid var(--line-soft); }
.help-item ul, .help-item dl, .help-item > p { margin: 0; padding: 12px 14px 14px; font-size: 13px; color: var(--muted); line-height: 1.5; }
.help-item ul { padding-left: 30px; display: grid; gap: 6px; }
.help-item b { color: var(--text); }
.help-item dl { display: grid; grid-template-columns: 150px 1fr; gap: 8px 14px; }
.help-item dt { color: var(--faint); font: 700 10px var(--body); letter-spacing: .12em; text-transform: uppercase; padding-top: 3px; }
.help-item dd { margin: 0; }
.help-item code { font: 12px Consolas, monospace; color: var(--text); background: rgba(255,255,255,.05); border-radius: 4px; padding: 1px 4px; word-break: break-all; }
.dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.dot-steam { background: var(--green); } .dot-emu { background: var(--cyan); } .dot-none { background: rgba(255,255,255,.3); }
@media (max-width: 560px) { .help-item dl { grid-template-columns: 1fr; gap: 2px; } .help-item dd { margin-bottom: 8px; } }
.demo-status { display: inline-flex; align-items: center; gap: 8px; margin: 4px 0 10px; font: 700 11px var(--body); letter-spacing: .12em; text-transform: uppercase; color: var(--green); }
.live-dot { width: 9px; height: 9px; border-radius: 50%; background: var(--green); box-shadow: 0 0 10px var(--green); animation: pulse 1.2s infinite; }
@keyframes pulse { 50% { opacity: .35; } }
#demo-canvas { display: block; width: 100%; height: auto; border-radius: 12px; border: 1px solid var(--line-soft); background: #07080c; cursor: pointer; touch-action: manipulation; }
.demo-hud { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-top: 10px; font-size: 13px; color: var(--muted); }
.demo-hud b { color: var(--text); }
.demo-hud button { margin-left: auto; }
.demo-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 6px; }
.demo-list li { display: grid; gap: 6px; padding: 10px 12px; border-radius: 10px; background: #0b0d12; border: 1px solid var(--line-soft); }
.demo-list li b { font-weight: 700; }
.demo-list li small { color: var(--faint); }
.steps { display: flex; flex-wrap: wrap; gap: 6px; }
.step { font: 700 10px var(--body); letter-spacing: .08em; text-transform: uppercase; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--line); color: var(--faint); }
.step[data-on="1"] { color: #06140b; background: var(--green); border-color: var(--green); }
.step[data-on="wait"] { color: #f5b942; border-color: rgba(245,185,66,.5); }
.step[data-on="bad"] { color: #fff; background: var(--red); border-color: var(--red); }
`;

export const CAPTURE_JS = `"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const say = (node, kind, text) => { node.setAttribute("data-kind", kind); node.textContent = text; };
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();
  const EMU = { codex: "CODEX", rune: "RUNE", goldberg: "Goldberg", steam: "Steam oficial", none: "Sem emulador" };
  const when = (ms) => { const d = new Date(ms); return d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); };
  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(json.error || ("HTTP " + r.status));
    return json;
  }

  let state = null;
  let slug = new URLSearchParams(location.search).get("slug") || "";
  let detection = null;

  async function load(refresh) {
    const q = new URLSearchParams();
    if (slug) q.set("slug", slug);
    if (refresh) q.set("refresh", "1");
    state = await (await fetch("./state?" + q, { cache: "no-store" })).json();
    slug = state.slug || "";
    render();
  }

  function fact(dl, label, value, warn) {
    dl.append(el("dt", "", label));
    const dd = el("dd", warn ? "warn" : "", value);
    dl.append(dd);
  }

  function render() {
    const game = state.games.find((g) => g.slug === slug);
    $("current").hidden = !game; $("no-game").hidden = !!game;
    $("cap-panel").hidden = !game; $("recent-panel").hidden = !game;
    if (!game) return;
    $("game-title").textContent = game.title;
    $("game-session").hidden = state.sessionSlug !== slug;
    if (!$("game-search").matches(":focus")) $("game-search").value = "";
    const c = state.capture;
    const method = $("method");
    const dl = $("facts");
    dl.replaceChildren();
    const emu = c.emulatorEntry;
    let kind = c.kind;
    if (kind === "emulator" && !emu.autoCapture) kind = "off";
    method.setAttribute("data-kind", kind);
    if (kind === "steam") {
      $("method-ico").textContent = "✓";
      $("method-title").textContent = "Steam · automática";
      $("method-text").textContent = "Quando você joga pela Steam, o programa lê as conquistas que a própria Steam guarda no PC e publica no site sozinho.";
    } else if (kind === "emulator" || kind === "off") {
      $("method-ico").textContent = kind === "off" ? "⏸" : "✓";
      $("method-title").textContent = EMU[emu.emulator] + (kind === "off" ? " · captura desligada" : " · automática");
      $("method-text").textContent = kind === "off"
        ? "A captura está desligada: as conquistas deste jogo vão pela aba Marcar conquistas."
        : "O programa lê o arquivo de conquistas que o emulador grava e publica no site sozinho.";
    } else {
      $("method-ico").textContent = "✕";
      $("method-title").textContent = "Sem captura automática";
      $("method-text").textContent = c.steamLinked
        ? "Se você joga pela Steam, abra o jogo pela Steam uma vez: o programa reconhece sozinho. Se for outro .exe, cadastre abaixo. Enquanto isso, use a aba Marcar conquistas."
        : "Este jogo vai pela aba Marcar conquistas. Se ele tiver um emulador que registra conquistas, cadastre o .exe abaixo.";
    }

    // Detalhes.
    const si = c.steamInstall;
    if (si) {
      fact(dl, "Instalado pela Steam", si.installPath || si.name);
      if (!c.steamKeys.includes("steam:" + si.appId)) fact(dl, "Steam AppId", String(si.appId) + " · achado pelo nome na Steam");
    }
    c.steamKeys.forEach((k) => fact(dl, "Steam AppId", k.replace("steam:", "")));
    if (kind === "steam" && !si) fact(dl, "Instalação", "não encontrada nas pastas da Steam deste PC");
    if (emu) {
      fact(dl, "Executável", emu.exePath);
      if (emu.summary) fact(dl, "Detecção", emu.summary);
    }
    // Vínculo com a Steam só importa para jogo captado pela Steam (ou já com conquistas ligadas).
    if (c.totalOnSite && (kind === "steam" || c.steamLinked > 0)) {
      const all = c.steamLinked === c.totalOnSite;
      const none = kind !== "none" && c.steamLinked === 0;
      fact(dl, "Vínculo no site", none
        ? "nenhuma conquista do site está ligada à Steam: a captura não consegue registrar. Vincule no Admin do site (origem Steam)."
        : c.steamLinked + " de " + c.totalOnSite + " conquistas ligadas à Steam" + (all || !c.steamLinked ? "" : " · as outras vão pela aba Marcar"), none);
    }
    c.sources.forEach((s) => {
      fact(dl, "Última leitura", when(s.lastReadAt) + " · " + s.unlocked + " de " + s.total + " desbloqueadas na fonte");
      if (s.lastError) fact(dl, "Erro", s.lastError, true);
    });
    if (kind !== "none" && !c.sources.length) fact(dl, "Última leitura", "ainda não leu: abra o jogo para o programa começar");

    // Ligar/desligar (só emulador).
    const sw = $("switch");
    $("switch-row").hidden = !(emu && (kind === "emulator" || kind === "off"));
    sw.setAttribute("aria-checked", String(!!(emu && emu.autoCapture)));
    if (kind === "none" && !emu) $("register").hidden = false;
    $("open-register").hidden = kind === "steam" || !$("register").hidden;
    $("open-register").textContent = emu ? "Cadastrar outro .exe" : "Cadastrar .exe do jogo";

    // Ajuda: abre a do sistema deste jogo.
    const helpId = kind === "steam" ? "help-steam" : emu && (emu.emulator === "codex" || emu.emulator === "rune") ? "help-codex" : emu && emu.emulator === "goldberg" ? "help-goldberg" : "help-none";
    document.querySelectorAll(".help-item").forEach((d) => { if (d.id !== "help-geral") d.open = d.id === helpId; });

    // Últimas captadas.
    $("recent").replaceChildren(...c.recent.map((r) => {
      const li = el("li");
      li.append(el("b", "", r.name));
      li.append(el("small", "", r.unlockedAt ? new Date(r.unlockedAt).toLocaleDateString("pt-BR") : when(r.createdAt)));
      let tag;
      if (r.status === "completed") tag = el("span", "tag tag-done", "✓ Enviada");
      else if (r.status === "failed") { tag = el("span", "tag tag-error", "✗ Erro"); if (r.error) tag.title = r.error; }
      else tag = el("span", "tag tag-queue", "Enviando…");
      li.append(tag);
      return li;
    }));
    $("recent-empty").hidden = c.recent.length > 0;
  }

  $("switch").addEventListener("click", async () => {
    const emu = state.capture.emulatorEntry;
    if (!emu) return;
    try { await post("/modules/library/toggle", { id: emu.id, autoCapture: !emu.autoCapture }); say($("cap-msg"), "ok", ""); await load(false); }
    catch (e) { say($("cap-msg"), "error", e.message); }
  });
  $("open-register").addEventListener("click", () => { $("register").hidden = false; $("open-register").hidden = true; $("exe").focus(); });
  async function detect() {
    try {
      const r = await post("/modules/library/detect", { exePath: $("exe").value });
      detection = r.detection;
      $("detected").hidden = false;
      $("detected-text").textContent = EMU[detection.emulator] + " — " + detection.summary;
      $("save").textContent = detection.automatic && detection.emulator !== "steam" ? "Salvar e ligar a captura" : "Salvar";
      say($("cap-msg"), "ok", "");
    } catch (e) { $("detected").hidden = true; detection = null; say($("cap-msg"), "error", e.message); }
  }
  $("detect").addEventListener("click", detect);
  $("exe").addEventListener("keydown", (e) => { if (e.key === "Enter") detect(); });
  $("save").addEventListener("click", async () => {
    if (!detection) return;
    try {
      await post("/modules/library/save", { exePath: detection.exePath, slug, autoCapture: true });
      say($("cap-msg"), "ok", "Cadastrado. O programa já reconhece este jogo pelo .exe.");
      $("register").hidden = true; $("detected").hidden = true; $("exe").value = ""; detection = null;
      await load(false);
    } catch (e) { say($("cap-msg"), "error", e.message); }
  });
  $("refresh").addEventListener("click", () => load(true));

  // Busca de jogo (igual à aba Marcar conquistas).
  const search = $("game-search");
  const gameList = $("game-list");
  let hit = -1;
  function showGames() {
    const term = norm(search.value);
    const games = state ? state.games.filter((g) => !term || norm(g.title).includes(term) || g.slug.includes(term)) : [];
    games.sort((x, y) => (y.slug === state.sessionSlug) - (x.slug === state.sessionSlug) || x.title.localeCompare(y.title, "pt-BR"));
    hit = games.length ? 0 : -1;
    gameList.replaceChildren(...games.slice(0, 60).map((g, i) => {
      const li = el("li"); li.setAttribute("role", "option"); li.setAttribute("aria-selected", String(i === hit)); li.dataset.slug = g.slug;
      li.append(el("span", "", g.title));
      if (g.slug === state.sessionSlug) li.append(el("small", "", "sessão"));
      li.addEventListener("mousedown", (e) => { e.preventDefault(); pick(g.slug); });
      return li;
    }));
    if (!games.length) gameList.append(el("li", "", "Nenhum jogo encontrado"));
    gameList.hidden = false; search.setAttribute("aria-expanded", "true");
  }
  function hideGames() { gameList.hidden = true; search.setAttribute("aria-expanded", "false"); }
  function pick(s) {
    slug = s; hideGames(); search.value = ""; search.blur();
    $("register").hidden = true; $("detected").hidden = true; detection = null; say($("cap-msg"), "ok", "");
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

  // Mantém o jogo ao trocar de aba.
  document.querySelectorAll(".tabs a").forEach((a) => a.addEventListener("click", () => { if (slug) a.href = a.getAttribute("href").split("?")[0] + "?slug=" + encodeURIComponent(slug); }));

  if (window.rumoApp && window.rumoApp.pickExe) {
    $("browse").hidden = false;
    $("browse").addEventListener("click", async () => { const p = await window.rumoApp.pickExe(); if (p) { $("exe").value = p; detect(); } });
  }
  if (window.rumoApp && window.rumoApp.openSettings) {
    $("app-settings").hidden = false;
    $("app-settings").addEventListener("click", () => window.rumoApp.openSettings());
  }
  // ===== Jogo de teste: bonequinho que corre e pula; conquistas gravadas como o RUNE grava =====
  const demo = { open: false, raf: 0, last: 0, y: 0, vy: 0, jumps: 0, runMs: 0, phase: 0, scroll: 0, sent: new Set(), poll: 0 };
  const canvas = $("demo-canvas");
  const g2 = canvas.getContext("2d");
  const GROUND = 150;
  function jump() {
    if (!demo.open || demo.y > 0) return;
    demo.vy = 520; demo.jumps += 1; $("demo-jumps").textContent = String(demo.jumps);
    if (demo.jumps === 1) unlockDemo("TESTE_PRIMEIRO_PULO");
    if (demo.jumps === 10) unlockDemo("TESTE_PULADOR");
  }
  async function unlockDemo(id) {
    if (id && demo.sent.has(id)) return;
    if (id) demo.sent.add(id);
    try { const r = await post("/modules/capture/demo/unlock", id ? { id: id } : {}); if (r.id) demo.sent.add(r.id); }
    catch (e) { say($("cap-msg"), "error", e.message); }
    refreshDemo();
  }
  function drawDemo() {
    const w = canvas.width, h = canvas.height;
    g2.clearRect(0, 0, w, h);
    g2.strokeStyle = "rgba(255,255,255,.18)"; g2.lineWidth = 2;
    g2.beginPath(); g2.moveTo(0, GROUND + 1); g2.lineTo(w, GROUND + 1); g2.stroke();
    g2.fillStyle = "rgba(255,255,255,.12)";
    for (let x = -(demo.scroll % 40); x < w; x += 40) g2.fillRect(x, GROUND + 8, 14, 2);
    const x = 140, feet = GROUND - demo.y, swing = demo.y > 0 ? 0.5 : Math.sin(demo.phase) * 0.7;
    g2.strokeStyle = "#fff"; g2.lineWidth = 3; g2.lineCap = "round";
    const hip = [x, feet - 34], neck = [x, feet - 64];
    const line = (a, b) => { g2.beginPath(); g2.moveTo(a[0], a[1]); g2.lineTo(b[0], b[1]); g2.stroke(); };
    line(hip, [x + Math.sin(swing) * 18, feet]);
    line(hip, [x - Math.sin(swing) * 18, feet]);
    line(hip, neck);
    line([x, feet - 56], [x + Math.sin(-swing) * 16, feet - 40]);
    line([x, feet - 56], [x - Math.sin(-swing) * 16, feet - 40]);
    g2.beginPath(); g2.arc(x, feet - 74, 9, 0, Math.PI * 2); g2.stroke();
    g2.fillStyle = "#fb2c36"; g2.font = "700 13px Segoe UI, sans-serif";
    g2.fillText("RUMO À CONQUISTA · JOGO DE TESTE", 14, 22);
  }
  function tick(ts) {
    if (!demo.open) return;
    const dt = Math.min(50, ts - (demo.last || ts)); demo.last = ts;
    demo.runMs += dt; demo.phase += dt / 90; demo.scroll += dt * 0.25;
    if (demo.y > 0 || demo.vy > 0) { demo.vy -= 1500 * dt / 1000; demo.y = Math.max(0, demo.y + demo.vy * dt / 1000); if (demo.y === 0) demo.vy = 0; }
    $("demo-time").textContent = Math.floor(demo.runMs / 1000) + "s";
    if (demo.runMs >= 30000) unlockDemo("TESTE_MARATONISTA");
    drawDemo();
    demo.raf = requestAnimationFrame(tick);
  }
  const STEP_ALERT = { pending: ["wait", "Alerta na fila: abra o overlay no OBS"], retry_wait: ["wait", "Alerta esperando o OBS"], processing: ["1", "Alerta no OBS agora"], completed: ["1", "Alerta mostrado no OBS"], failed: ["bad", "Alerta falhou"], expired: ["bad", "Alerta expirou (OBS fechado)"] };
  function step(on, text) { const s = el("span", "step", text); s.setAttribute("data-on", on); return s; }
  async function refreshDemo() {
    let st, obs = null;
    try { st = await (await fetch("./demo/state", { cache: "no-store" })).json(); } catch { return; }
    try { obs = await (await fetch("/modules/overlay/status", { cache: "no-store" })).json(); } catch { obs = null; }
    $("demo-list").replaceChildren(...st.achievements.map((a) => {
      const li = el("li");
      const head = el("div"); head.append(el("b", "", a.name + " "), el("small", "", "· " + a.description + " · " + a.id));
      const steps = el("div", "steps");
      steps.append(step(a.inFile ? "1" : "0", a.inFile ? "1 · Gravada no arquivo" : "1 · Ainda não conquistada"));
      steps.append(step(a.event ? "1" : a.inFile ? "wait" : "0", a.event ? "2 · Captada pelo programa" : a.inFile ? "2 · Esperando a leitura…" : "2 · Captada"));
      if (a.event) steps.append(step(a.event.test ? "1" : "bad", a.event.test ? "3 · Teste: não vai ao site" : "3 · ATENÇÃO: não marcada como teste"));
      if (a.event) { const al = STEP_ALERT[a.alert] || ["wait", "Alerta sendo preparado…"]; steps.append(step(al[0], "4 · " + al[1])); }
      li.append(head, steps);
      return li;
    }));
    const dl = $("demo-facts"); dl.replaceChildren();
    fact(dl, "Arquivo", st.file);
    fact(dl, "Última leitura", st.lastRead ? when(st.lastRead.at) + (st.lastRead.error ? " · erro: " + st.lastRead.error : " · ok") : "—", !!(st.lastRead && st.lastRead.error));
    const clients = obs ? obs.clients : 0;
    fact(dl, "OBS", clients > 0 ? "overlay conectado (" + clients + ")" : "overlay não conectado. No OBS: fonte Navegador com " + location.origin + "/modules/overlay/", clients === 0);
  }
  async function openDemo() {
    try { await post("/modules/capture/demo/start", {}); } catch (e) { say($("cap-msg"), "error", e.message); return; }
    Object.assign(demo, { open: true, last: 0, y: 0, vy: 0, jumps: 0, runMs: 0, sent: new Set() });
    $("demo-jumps").textContent = "0"; $("demo-body").hidden = false; $("demo-toggle").textContent = "■ Fechar jogo de teste";
    demo.raf = requestAnimationFrame(tick);
    clearInterval(demo.poll); demo.poll = setInterval(refreshDemo, 1000);
    refreshDemo();
    canvas.focus();
  }
  async function closeDemo() {
    demo.open = false; cancelAnimationFrame(demo.raf); clearInterval(demo.poll);
    $("demo-body").hidden = true; $("demo-toggle").textContent = "▶ Abrir jogo de teste";
    try { await post("/modules/capture/demo/stop", {}); } catch { /* já parado */ }
  }
  $("demo-toggle").addEventListener("click", () => (demo.open ? closeDemo() : openDemo()));
  $("demo-unlock").addEventListener("click", () => unlockDemo(""));
  canvas.addEventListener("pointerdown", jump);
  document.addEventListener("keydown", (e) => {
    if (!demo.open || e.code !== "Space") return;
    const t = e.target; if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "BUTTON")) return;
    e.preventDefault(); jump();
  });
  // Uma partida que ficou aberta ao trocar de aba é encerrada.
  fetch("./demo/state", { cache: "no-store" }).then((r) => r.json()).then((s) => { if (s.running && !demo.open) post("/modules/capture/demo/stop", {}).catch(() => {}); }).catch(() => {});

  load(false).catch((e) => say($("msg"), "error", "Não foi possível carregar: " + e.message));
})();
`;
