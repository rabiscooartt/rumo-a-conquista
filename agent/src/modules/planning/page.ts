/*
 * Aba "Planejar Maestria", servida pelo agente em /modules/planning/. Mesmo visual das outras abas
 * (reaproveita o CSS da aba Marcar conquistas). Texto sempre via textContent; nada vai à rede.
 */
import { MARKS_CSS } from "../marks/page.ts";

export const PLANNING_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

/*
 * Montagem do prompt e leitura do bloco de resposta. JavaScript puro (vai para a página como texto),
 * testado em tests/unit/agentPlanning.test.mts. Regra principal: NENHUM spoiler — nem nomes de
 * conquistas, nem dificuldade, nem história; só a estrutura do caminho até 100%.
 */
export const PLANNING_LOGIC_JS = String.raw`
  const PLAN_FENCE = String.fromCharCode(96).repeat(3);
  const PLAN_ENUMS = {
    tipo: ["uma_run", "run_mais_limpeza", "duas_campanhas", "varias_runs", "incerto"],
    save: ["continua", "continua_com_limite", "nova_campanha", "incerto"],
    pos_campanha: ["nao_ha", "obrigatorio", "opcional", "incerto"],
    verificacao: ["verificado", "em_analise", "pendente"],
    servidores: ["ativos", "desligados", "nao_se_aplica", "incerto"],
  };
  function buildPlanningPrompt(game, platform, note) {
    const name = String(game || "").trim();
    const plat = String(platform || "").trim() || "PC (Steam)";
    const extra = String(note || "").trim();
    return [
      "Quero planejar a Maestria (100% das conquistas) do jogo \"" + name + "\" na plataforma " + plat + ", ANTES de jogar pela primeira vez.",
      "",
      "REGRA MAIS IMPORTANTE: ZERO SPOILER.",
      "- Não escreva o nome de nenhuma conquista ou troféu.",
      "- Não fale da dificuldade do jogo nem das conquistas.",
      "- Não fale de história, finais, personagens, chefes, locais, missões, escolhas, itens ou eventos.",
      "- Não dê dicas de como fazer as conquistas nem em que momento do jogo elas aparecem.",
      "- Se só der para explicar algo contando um detalhe do jogo, não explique: diga apenas que existe.",
      "",
      "Quero só a ESTRUTURA do caminho até 100%:",
      "1. Quantas vezes preciso zerar a campanha. Priorize sempre o MENOR número de runs possível.",
      "   Diferencie: 1 run; 1 run + limpeza das conquistas restantes no mesmo save depois do final; 2 campanhas diferentes; 2 ou mais runs obrigatórias.",
      "   Continuar jogando no mesmo save depois do final NÃO é outra run.",
      "   Separe o que é OBRIGATÓRIO do que é só RECOMENDADO.",
      "2. Depois do final, o save continua (dá para seguir fazendo as conquistas) ou preciso começar uma nova campanha? Existe algum limite que impeça fazer tudo num só save?",
      "3. Existem conquistas perdíveis (que somem se eu avançar sem fazer)? Diga só SE existem e QUANTAS. Nada sobre quais são.",
      "4. Existem conquistas online ou multijogador? Quantas? Os servidores ainda funcionam?",
      "5. Existe conteúdo depois da campanha necessário para os 100%? É obrigatório ou opcional?",
      "6. Se houver DLC com conquistas próprias, diga só quantas e se fazem parte do 100% do jogo base na Steam.",
      extra ? "7. Também tenho estas metas próprias do meu projeto (considere no número de runs): " + extra : "",
      "",
      "Pesquise em guias e roadmaps de conquistas confiáveis (ex.: guias da Steam, TrueAchievements, PowerPyx, PlayStationTrophies) e cite as fontes.",
      "Não invente: quando não tiver certeza, diga \"não confirmado\" e use \"incerto\" no bloco abaixo.",
      "",
      "Responda em português, em no máximo 8 linhas curtas, e TERMINE com este bloco preenchido (sem comentários dentro dele):",
      PLAN_FENCE + "json",
      JSON.stringify({
        jogo: name,
        runs_obrigatorias: 1,
        runs_recomendadas: 1,
        tipo: "uma_run | run_mais_limpeza | duas_campanhas | varias_runs | incerto",
        save: "continua | continua_com_limite | nova_campanha | incerto",
        limpeza_depois_do_final: true,
        perdiveis: { existe: false, quantidade: 0 },
        online: { existe: false, quantidade: 0, servidores: "ativos | desligados | nao_se_aplica | incerto" },
        pos_campanha: "nao_ha | obrigatorio | opcional | incerto",
        verificacao: "verificado | em_analise | pendente",
        fontes: ["link ou nome do guia"],
        observacao: "uma frase curta, sem spoiler",
      }, null, 2),
      PLAN_FENCE,
    ].filter((line, i, all) => line !== "" || all[i - 1] !== "").join("\n");
  }
  /** Lê o último bloco JSON da resposta colada. Só aceita os campos e valores conhecidos. */
  function parsePlan(text) {
    const src = String(text || "");
    // Primeiro os blocos cercados por crases (o último vence); senão, do primeiro "{" ao último "}".
    const fenced = [...src.matchAll(new RegExp(PLAN_FENCE + "(?:json)?\\s*([\\s\\S]*?)" + PLAN_FENCE, "gi"))].map((m) => m[1]);
    const start = src.indexOf("{"), end = src.lastIndexOf("}");
    const blocks = start >= 0 && end > start ? [src.slice(start, end + 1), ...fenced] : fenced;
    let raw = null;
    for (let i = blocks.length - 1; i >= 0 && !raw; i--) {
      try { raw = JSON.parse(blocks[i]); } catch { raw = null; }
    }
    if (!raw || typeof raw !== "object") return null;
    const pick = (key, value) => (PLAN_ENUMS[key].includes(value) ? value : "incerto");
    const count = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : null);
    const yes = (v) => (v === true ? true : v === false ? false : null);
    const perd = raw.perdiveis && typeof raw.perdiveis === "object" ? raw.perdiveis : {};
    const on = raw.online && typeof raw.online === "object" ? raw.online : {};
    const ver = PLAN_ENUMS.verificacao.includes(raw.verificacao) ? raw.verificacao : "pendente";
    return {
      jogo: typeof raw.jogo === "string" ? raw.jogo.slice(0, 120) : "",
      runsObrigatorias: count(raw.runs_obrigatorias),
      runsRecomendadas: count(raw.runs_recomendadas),
      tipo: pick("tipo", raw.tipo),
      save: pick("save", raw.save),
      limpeza: yes(raw.limpeza_depois_do_final),
      perdiveis: { existe: yes(perd.existe), quantidade: count(perd.quantidade) },
      online: { existe: yes(on.existe), quantidade: count(on.quantidade), servidores: pick("servidores", on.servidores) },
      posCampanha: pick("pos_campanha", raw.pos_campanha),
      verificacao: ver,
      fontes: Array.isArray(raw.fontes) ? raw.fontes.filter((f) => typeof f === "string" && f.trim()).map((f) => f.slice(0, 200)).slice(0, 8) : [],
      observacao: typeof raw.observacao === "string" ? raw.observacao.slice(0, 300) : "",
    };
  }
`;

export const PLANNING_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rumo à Conquista — Planejar Maestria</title>
<link rel="stylesheet" href="./planning.css">
</head>
<body>
<div class="bg" aria-hidden="true"></div>
<nav class="topbar">
  <div class="wordmark" aria-label="Rumo à Conquista"><span>Rumo à</span><b>Conquista</b></div>
  <button type="button" class="ghost" id="app-settings" hidden>⚙ Configurações</button>
</nav>
<nav class="tabs" aria-label="Abas">
  <a href="/modules/marks/">Marcar conquistas</a>
  <a href="/modules/capture/">Captura automática</a>
  <a href="/modules/planning/" aria-current="page">Planejar Maestria</a>
</nav>

<header class="hero">
  <p class="eyebrow">✣ Programa do PC</p>
  <h1>Planejar Maestria</h1>
  <p class="lead">Antes de jogar: quantas vezes zerar, se o save continua depois do final e o que pede atenção. Sem spoiler — nem nomes de conquistas.</p>
</header>

<main>
  <section class="panel" aria-labelledby="t-game">
    <h2 class="panel-title" id="t-game">1 · Jogo</h2>
    <div class="picker">
      <input id="game-search" type="search" placeholder="Nome do jogo (do catálogo ou qualquer outro)…" autocomplete="off" aria-label="Nome do jogo" aria-controls="game-list" aria-expanded="false">
      <ul class="game-list" id="game-list" role="listbox" hidden></ul>
    </div>
    <div class="row">
      <label class="field"><span>Plataforma</span><input id="platform" type="text" value="PC (Steam)" autocomplete="off"></label>
    </div>
    <label class="field"><span>Metas próprias do projeto (opcional)</span>
      <input id="note" type="text" placeholder="Ex.: zerar sem morrer, terminar no difícil…" autocomplete="off"></label>
    <button type="button" class="primary" id="plan">Planejar</button>
    <div class="msg" id="msg" role="status"></div>
  </section>

  <section class="panel" id="prompt-panel" aria-labelledby="t-prompt" hidden>
    <div class="panel-head">
      <h2 class="panel-title" id="t-prompt">2 · Prompt para o ChatGPT</h2>
      <button type="button" class="primary" id="copy">Copiar prompt</button>
    </div>
    <p class="small">Cole numa conversa nova do ChatGPT (com busca na web ligada). O prompt já proíbe spoiler.</p>
    <textarea id="prompt" readonly rows="10" aria-label="Prompt gerado"></textarea>
  </section>

  <section class="panel" id="answer-panel" aria-labelledby="t-answer" hidden>
    <h2 class="panel-title" id="t-answer">3 · Resposta (opcional)</h2>
    <p class="small">Cole aqui a resposta do ChatGPT para ver o plano organizado. Nada é salvo nem enviado.</p>
    <textarea id="answer" rows="5" placeholder="Cole a resposta inteira, com o bloco no final…" aria-label="Resposta do ChatGPT"></textarea>
    <div class="msg" id="answer-msg" role="status"></div>
  </section>

  <section class="panel" id="plan-panel" aria-labelledby="t-plan" hidden>
    <div class="panel-head">
      <h2 class="panel-title" id="t-plan">Plano</h2>
      <span class="tag" id="verify"></span>
    </div>
    <b class="plan-game" id="plan-game"></b>
    <div class="cards">
      <div class="card" id="c-runs"><small>Zerar</small><b></b><span></span></div>
      <div class="card" id="c-save"><small>Depois do final</small><b></b><span></span></div>
      <div class="card" id="c-miss"><small>Perdíveis</small><b></b><span></span></div>
      <div class="card" id="c-online"><small>Online</small><b></b><span></span></div>
      <div class="card" id="c-post"><small>Pós-campanha</small><b></b><span></span></div>
    </div>
    <p class="plan-note" id="plan-note"></p>
    <dl class="facts-list" id="plan-sources"></dl>
  </section>
</main>
<script src="./planning.js"></script>
</body>
</html>
`;

export const PLANNING_CSS =
  MARKS_CSS +
  `
body { padding-bottom: 24px; }
.row { display: flex; gap: 8px; flex-wrap: wrap; }
.field { display: grid; gap: 4px; margin-top: 10px; flex: 1; }
.field span { color: var(--faint); font: 700 10px var(--body); letter-spacing: .12em; text-transform: uppercase; }
#plan { margin-top: 14px; }
textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--line); background: #0b0d12; color: var(--text);
  font: 12px/1.5 Consolas, monospace; }
textarea:focus { outline: none; border-color: rgba(251,44,54,.55); }
#prompt-panel .small, #answer-panel .small { margin: 0 0 10px; }
.plan-game { display: block; font-family: var(--display); font-stretch: condensed; font-variation-settings: "wdth" 75; font-size: 26px; font-weight: 700; margin-bottom: 10px; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px; }
.card { padding: 12px; border-radius: 12px; background: #0b0d12; border: 1px solid var(--line-soft); border-top: 3px solid var(--c, rgba(255,255,255,.2)); display: grid; gap: 3px; }
.card small { color: var(--faint); font: 700 10px var(--body); letter-spacing: .12em; text-transform: uppercase; }
.card b { font-family: var(--display); font-stretch: condensed; font-variation-settings: "wdth" 75; font-size: 22px; font-weight: 700; line-height: 1.05; }
.card span { color: var(--muted); font-size: 12px; }
.card[data-tone="good"] { --c: var(--green); }
.card[data-tone="warn"] { --c: #f5b942; }
.card[data-tone="bad"] { --c: var(--red); }
.card[data-tone="unknown"] { --c: rgba(255,255,255,.25); }
.plan-note { margin: 12px 0 0; color: var(--muted); font-size: 13px; }
.plan-note:empty { display: none; }
.facts-list { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; margin: 12px 0 0; font-size: 12px; }
.facts-list:empty { display: none; }
.facts-list dt { color: var(--faint); font: 700 10px var(--body); letter-spacing: .12em; text-transform: uppercase; }
.facts-list dd { margin: 0; color: var(--muted); word-break: break-word; }
`;

export const PLANNING_JS = `"use strict";
(() => {
${PLANNING_LOGIC_JS}
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const say = (node, kind, text) => { node.setAttribute("data-kind", kind); node.textContent = text; };
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();
  let state = { games: [], sessionSlug: null };

  // Busca de jogo: sugere do catálogo, mas aceita qualquer nome.
  const search = $("game-search");
  const list = $("game-list");
  let hit = -1;
  function showGames() {
    const term = norm(search.value);
    const games = state.games.filter((g) => !term || norm(g.title).includes(term)).sort((x, y) => x.title.localeCompare(y.title, "pt-BR")).slice(0, 40);
    hit = -1;
    list.replaceChildren(...games.map((g) => {
      const li = el("li"); li.setAttribute("role", "option"); li.dataset.title = g.title;
      li.append(el("span", "", g.title));
      li.addEventListener("mousedown", (e) => { e.preventDefault(); search.value = g.title; hideGames(); });
      return li;
    }));
    list.hidden = games.length === 0; search.setAttribute("aria-expanded", String(!list.hidden));
  }
  function hideGames() { list.hidden = true; search.setAttribute("aria-expanded", "false"); }
  search.addEventListener("focus", showGames);
  search.addEventListener("input", showGames);
  search.addEventListener("blur", () => setTimeout(hideGames, 120));
  search.addEventListener("keydown", (e) => {
    const items = [...list.querySelectorAll("li")];
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
      e.preventDefault();
      hit = Math.max(0, Math.min(items.length - 1, hit + (e.key === "ArrowDown" ? 1 : -1)));
      items.forEach((li, i) => li.setAttribute("aria-selected", String(i === hit)));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!list.hidden && items[hit]) search.value = items[hit].dataset.title;
      hideGames(); plan();
    } else if (e.key === "Escape") hideGames();
  });

  function plan() {
    const game = search.value.trim();
    if (!game) { say($("msg"), "error", "Digite o nome do jogo."); search.focus(); return; }
    say($("msg"), "ok", "");
    $("prompt").value = buildPlanningPrompt(game, $("platform").value, $("note").value);
    $("prompt-panel").hidden = false; $("answer-panel").hidden = false;
    $("prompt-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  $("plan").addEventListener("click", plan);
  $("copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("prompt").value); $("copy").textContent = "✓ Copiado"; }
    catch { $("prompt").select(); document.execCommand("copy"); $("copy").textContent = "✓ Copiado"; }
    setTimeout(() => { $("copy").textContent = "Copiar prompt"; }, 1800);
  });

  // Resposta colada → cartões.
  const VERIFY = { verificado: ["tag-done", "✓ Verificado"], em_analise: ["tag-queue", "Em análise"], pendente: ["tag-ghost", "Pendente de verificação"] };
  function card(id, tone, title, text) {
    const c = $(id); c.setAttribute("data-tone", tone);
    c.querySelector("b").textContent = title; c.querySelector("span").textContent = text || "";
  }
  const n = (v, one, many) => (v === 1 ? "1 " + one : v + " " + many);
  function renderPlan(p) {
    $("plan-panel").hidden = !p;
    if (!p) return;
    $("plan-game").textContent = p.jogo || search.value.trim();
    const v = VERIFY[p.verificacao]; $("verify").className = "tag " + v[0]; $("verify").textContent = v[1];

    const req = p.runsObrigatorias, rec = p.runsRecomendadas;
    const TIPO = { uma_run: "Uma run basta.", run_mais_limpeza: "Uma run e depois limpeza no mesmo save.", duas_campanhas: "Duas campanhas diferentes.", varias_runs: "Mais de uma run obrigatória.", incerto: "Não confirmado." };
    if (p.tipo === "incerto" || req === null) card("c-runs", "unknown", "Não confirmado", TIPO[p.tipo]);
    else card("c-runs", req <= 1 ? "good" : "warn", n(req, "vez", "vezes") + (p.tipo === "run_mais_limpeza" ? " + limpeza" : ""),
      TIPO[p.tipo] + (rec !== null && rec > req ? " Recomendado: " + n(rec, "run", "runs") + " (não obrigatório)." : ""));

    const SAVE = { continua: ["good", "Save continua", "Dá para seguir fazendo as conquistas depois do final."], continua_com_limite: ["warn", "Continua, com limite", "Algumas conquistas pedem outro caminho ou outra campanha."], nova_campanha: ["bad", "Nova campanha", "Depois do final, precisa começar de novo."], incerto: ["unknown", "Não confirmado", ""] };
    const s = SAVE[p.save]; card("c-save", s[0], s[1], s[2] + (p.limpeza === true && p.save !== "nova_campanha" ? " Limpeza depois do final: sim." : ""));

    const m = p.perdiveis;
    if (m.existe === true) card("c-miss", "warn", m.quantidade ? n(m.quantidade, "perdível", "perdíveis") : "Existem", "Algumas exigem atenção durante a campanha.");
    else if (m.existe === false) card("c-miss", "good", "Nenhuma", "Nada se perde ao avançar.");
    else card("c-miss", "unknown", "Não confirmado", "");

    const o = p.online;
    const SERV = { ativos: "Servidores ativos.", desligados: "Servidores desligados: podem ser impossíveis.", nao_se_aplica: "", incerto: "Servidores: não confirmado." };
    if (o.existe === true) card("c-online", o.servidores === "desligados" ? "bad" : "warn", o.quantidade ? n(o.quantidade, "online", "online") : "Existem", SERV[o.servidores]);
    else if (o.existe === false) card("c-online", "good", "Nenhuma", "Tudo dá para fazer sozinho.");
    else card("c-online", "unknown", "Não confirmado", "");

    const POST = { nao_ha: ["good", "Não precisa", "Tudo sai durante a campanha."], obrigatorio: ["warn", "Obrigatório", "Há conteúdo depois do final necessário para os 100%."], opcional: ["good", "Opcional", "Existe, mas não é necessário para os 100%."], incerto: ["unknown", "Não confirmado", ""] };
    const q = POST[p.posCampanha]; card("c-post", q[0], q[1], q[2]);

    $("plan-note").textContent = p.observacao;
    const dl = $("plan-sources"); dl.replaceChildren();
    p.fontes.forEach((f, i) => { dl.append(el("dt", "", i ? "" : "Fontes")); dl.append(el("dd", "", f)); });
  }
  $("answer").addEventListener("input", () => {
    const text = $("answer").value.trim();
    if (!text) { renderPlan(null); say($("answer-msg"), "ok", ""); return; }
    const p = parsePlan(text);
    renderPlan(p);
    say($("answer-msg"), p ? "ok" : "error", p ? "" : "Não achei o bloco no final da resposta. Copie a resposta inteira do ChatGPT.");
  });

  if (window.rumoApp && window.rumoApp.openSettings) {
    $("app-settings").hidden = false;
    $("app-settings").addEventListener("click", () => window.rumoApp.openSettings());
  }
  fetch("./state", { cache: "no-store" }).then((r) => r.json()).then((s) => {
    state = s;
    const hint = new URLSearchParams(location.search).get("slug") || s.sessionSlug;
    const g = s.games.find((x) => x.slug === hint);
    if (g && !search.value) search.value = g.title;
  }).catch(() => { /* sem catálogo: o nome livre continua funcionando */ });
})();
`;
