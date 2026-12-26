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
    certeza: ["confirmado", "a_confirmar"],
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
      "   A campanha de uma expansão ou DLC jogada em sequência no MESMO save também NÃO é outra run (jogo base + expansão no mesmo save = 1 run).",
      "   Só conte uma run a mais quando for preciso COMEÇAR DO ZERO (novo save, nova campanha ou New Game+ obrigatório).",
      "   Separe o que é OBRIGATÓRIO do que é só RECOMENDADO. Se o obrigatório não for confirmado, ainda informe o recomendado.",
      "2. Depois do final, o save continua (dá para seguir fazendo as conquistas) ou preciso começar uma nova campanha? Existe algum limite que impeça fazer tudo num só save?",
      "3. Existem conquistas perdíveis (que somem se eu avançar sem fazer)? Diga só SE existem e QUANTAS. Nada sobre quais são.",
      "4. Existem conquistas online ou multijogador? Quantas? Os servidores ainda funcionam?",
      "5. Existe conteúdo depois da campanha necessário para os 100%? É obrigatório ou opcional?",
      "6. Existe DLC com conquistas próprias? Quantas, e elas contam para os 100% do jogo na Steam?",
      extra ? "7. Também tenho estas metas próprias do meu projeto (considere no número de runs): " + extra : "",
      "",
      "Pesquise em guias e roadmaps de conquistas confiáveis (ex.: guias da Steam, TrueAchievements, PowerPyx, PlayStationTrophies) e cite as fontes.",
      "REGRAS DE CERTEZA (obrigatórias):",
      "- Não invente. Sem informação, use null ou \"incerto\".",
      "- Em cada item, \"certeza\" só pode ser \"confirmado\" quando 2 ou mais fontes concordam; senão, \"a_confirmar\".",
      "- Quando as fontes discordarem de um número, informe a FAIXA (\"min\" e \"max\") em vez de escolher um.",
      "- \"verificacao\" só pode ser \"verificado\" se TODOS os itens estiverem \"confirmado\"; com algum \"a_confirmar\", use \"em_analise\"; sem fontes, \"pendente\".",
      "- Não se contradiga: se o save for \"incerto\", a limpeza depois do final também é null.",
      "- \"tipo\" descreve o OBRIGATÓRIO: com runs.obrigatorias = 1, use \"uma_run\" ou \"run_mais_limpeza\"; \"duas_campanhas\" e \"varias_runs\" só com 2 ou mais obrigatórias. O recomendado vai só em runs.recomendadas.",
      "- O \"resumo\" tem que bater com runs.obrigatorias e runs.recomendadas (ex.: \"Zerar 1 vez; 2 recomendadas por segurança\").",
      "",
      "Responda em português, em no máximo 8 linhas curtas, e TERMINE com este bloco preenchido (sem comentários dentro dele):",
      PLAN_FENCE + "json",
      JSON.stringify({
        jogo: name,
        resumo: "frase curta e direta, sem spoiler. Ex.: Zerar 1 vez e continuar no mesmo save",
        runs: { obrigatorias: 1, recomendadas: 1, tipo: "uma_run | run_mais_limpeza | duas_campanhas | varias_runs | incerto", certeza: "confirmado | a_confirmar" },
        save: { situacao: "continua | continua_com_limite | nova_campanha | incerto", limpeza_depois_do_final: true, certeza: "confirmado | a_confirmar" },
        perdiveis: { existe: false, min: 0, max: 0, certeza: "confirmado | a_confirmar" },
        online: { existe: false, min: 0, max: 0, servidores: "ativos | desligados | nao_se_aplica | incerto", certeza: "confirmado | a_confirmar" },
        pos_campanha: { situacao: "nao_ha | obrigatorio | opcional | incerto", certeza: "confirmado | a_confirmar" },
        dlc: { existe: false, quantidade: 0, entra_no_100: false, certeza: "confirmado | a_confirmar" },
        verificacao: "verificado | em_analise | pendente",
        fontes: ["nome do guia ou link"],
        observacao: "uma frase curta, sem spoiler",
      }, null, 2),
      PLAN_FENCE,
    ].filter((line, i, all) => line !== "" || all[i - 1] !== "").join("\n");
  }
  /** Lê o último bloco JSON da resposta colada. Só aceita campos e valores conhecidos e corrige contradições. */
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
    const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
    const pick = (key, value) => (PLAN_ENUMS[key].includes(value) ? value : "incerto");
    const count = (v) => (v !== null && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : null);
    const yes = (v) => (v === true ? true : v === false ? false : null);
    const sure = (v) => (v === "confirmado" ? "confirmado" : "a_confirmar");
    const range = (o) => {
      let min = count(o.min ?? o.quantidade), max = count(o.max ?? o.quantidade);
      if (min === null) min = max;
      if (max === null) max = min;
      if (min !== null && max < min) [min, max] = [max, min];
      return { min, max };
    };
    const str = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
    const r = obj(raw.runs), s = obj(raw.save), p = obj(raw.perdiveis), o = obj(raw.online), q = obj(raw.pos_campanha), d = obj(raw.dlc);
    const plan = {
      jogo: str(raw.jogo, 120),
      resumo: str(raw.resumo, 160),
      runs: { obrigatorias: count(r.obrigatorias), recomendadas: count(r.recomendadas), tipo: pick("tipo", r.tipo), certeza: sure(r.certeza) },
      save: { situacao: pick("save", s.situacao), limpeza: yes(s.limpeza_depois_do_final), certeza: sure(s.certeza) },
      perdiveis: { existe: yes(p.existe), ...range(p), certeza: sure(p.certeza) },
      online: { existe: yes(o.existe), ...range(o), servidores: pick("servidores", o.servidores), certeza: sure(o.certeza) },
      posCampanha: { situacao: pick("pos_campanha", q.situacao), certeza: sure(q.certeza) },
      dlc: { existe: yes(d.existe), quantidade: count(d.quantidade), entra: yes(d.entra_no_100), certeza: sure(d.certeza) },
      verificacao: PLAN_ENUMS.verificacao.includes(raw.verificacao) ? raw.verificacao : "pendente",
      fontes: Array.isArray(raw.fontes) ? raw.fontes.filter((f) => typeof f === "string" && f.trim()).map((f) => f.trim().slice(0, 200)).slice(0, 8) : [],
      observacao: str(raw.observacao, 300),
    };
    // Contradições corrigidas aqui, não na conta da IA.
    if (plan.save.situacao === "incerto" || plan.save.situacao === "nova_campanha") plan.save.limpeza = null;
    if (plan.perdiveis.existe === false) Object.assign(plan.perdiveis, { min: 0, max: 0 });
    if (plan.online.existe === false) Object.assign(plan.online, { min: 0, max: 0 });
    const items = [plan.runs, plan.save, plan.perdiveis, plan.online, plan.posCampanha, plan.dlc];
    // O tipo descreve o obrigatório: 1 obrigatória não pode ser "duas campanhas" (o 2 é só recomendado).
    const multi = plan.runs.tipo === "duas_campanhas" || plan.runs.tipo === "varias_runs";
    if (plan.runs.obrigatorias !== null && plan.runs.obrigatorias <= 1 && multi) {
      plan.runs.tipo = plan.save.limpeza === true ? "run_mais_limpeza" : "uma_run";
      if (plan.runs.recomendadas === null || plan.runs.recomendadas < 2) plan.runs.recomendadas = 2;
    }
    if (plan.runs.obrigatorias !== null && plan.runs.obrigatorias >= 2 && (plan.runs.tipo === "uma_run" || plan.runs.tipo === "run_mais_limpeza")) {
      plan.runs.tipo = plan.runs.obrigatorias === 2 ? "duas_campanhas" : "varias_runs";
    }
    // Valor incerto nunca conta como confirmado.
    if (plan.runs.tipo === "incerto" && plan.runs.obrigatorias === null) plan.runs.certeza = "a_confirmar";
    if (plan.save.situacao === "incerto") plan.save.certeza = "a_confirmar";
    if (plan.perdiveis.existe === null) plan.perdiveis.certeza = "a_confirmar";
    if (plan.online.existe === null) plan.online.certeza = "a_confirmar";
    if (plan.posCampanha.situacao === "incerto") plan.posCampanha.certeza = "a_confirmar";
    if (plan.dlc.existe === null) plan.dlc.certeza = "a_confirmar";
    // "Verificado" só com tudo confirmado e com fontes; a própria IA não se dá o selo.
    if (!plan.fontes.length) plan.verificacao = "pendente";
    else if (plan.verificacao === "verificado" && items.some((i) => i.certeza !== "confirmado")) plan.verificacao = "em_analise";
    return plan;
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
    <div class="actions">
      <button type="button" class="primary" id="plan">Planejar</button>
      <button type="button" class="secondary" id="clear">Limpar tudo</button>
    </div>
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
    <p class="plan-summary" id="plan-summary"></p>
    <div class="cards">
      <div class="card" id="c-runs"><small>Zerar</small><b></b><span></span><em hidden>a confirmar</em></div>
      <div class="card" id="c-save"><small>Depois do final</small><b></b><span></span><em hidden>a confirmar</em></div>
      <div class="card" id="c-miss"><small>Perdíveis</small><b></b><span></span><em hidden>a confirmar</em></div>
      <div class="card" id="c-online"><small>Online</small><b></b><span></span><em hidden>a confirmar</em></div>
      <div class="card" id="c-post"><small>Pós-campanha</small><b></b><span></span><em hidden>a confirmar</em></div>
      <div class="card" id="c-dlc"><small>DLC</small><b></b><span></span><em hidden>a confirmar</em></div>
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
.actions { display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap; }
.plan-summary { margin: -4px 0 12px; padding: 10px 14px; border-radius: 12px; background: rgba(251,44,54,.1); border: 1px solid rgba(251,44,54,.35);
  font-family: var(--display); font-stretch: condensed; font-variation-settings: "wdth" 75; font-size: 22px; font-weight: 700; line-height: 1.15; }
.plan-summary:empty { display: none; }
.card em { justify-self: start; margin-top: 3px; font: 700 9px var(--body); font-style: normal; letter-spacing: .12em; text-transform: uppercase;
  color: #c9ccd2; border: 1px dashed rgba(255,255,255,.3); border-radius: 999px; padding: 2px 7px; }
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
  /** Cartão; item sem confirmação de 2+ fontes fica cinza com o selo "a confirmar". */
  function card(id, tone, title, text, certeza) {
    const c = $(id);
    const unsure = certeza !== "confirmado";
    c.setAttribute("data-tone", unsure ? "unknown" : tone);
    c.querySelector("b").textContent = title; c.querySelector("span").textContent = text || "";
    c.querySelector("em").hidden = !unsure || title === "Não confirmado";
  }
  const n = (v, one, many) => (v === 1 ? "1 " + one : v + " " + many);
  const faixa = (r, one, many) => (r.min === null ? "Existem" : r.min === r.max ? n(r.min, one, many) : r.min + " a " + r.max + " " + many);
  function renderPlan(p) {
    $("plan-panel").hidden = !p;
    if (!p) return;
    $("plan-game").textContent = p.jogo || search.value.trim();
    const v = VERIFY[p.verificacao]; $("verify").className = "tag " + v[0]; $("verify").textContent = v[1];

    // Resposta direta, no topo: o resumo da IA ou montado a partir dos cartões.
    const r = p.runs;
    const auto = r.obrigatorias !== null
      ? "Zerar " + n(r.obrigatorias, "vez", "vezes") + (p.save.situacao === "continua" || r.tipo === "run_mais_limpeza" ? " e continuar no mesmo save" : "")
      : r.recomendadas !== null ? "Recomendado: zerar " + n(r.recomendadas, "vez", "vezes") + " (obrigatório a confirmar)" : "Quantidade de runs a confirmar";
    $("plan-summary").textContent = p.resumo || auto;

    const TIPO = { uma_run: "Uma run basta.", run_mais_limpeza: "Uma run e depois limpeza no mesmo save.", duas_campanhas: "Duas campanhas diferentes.", varias_runs: "Mais de uma run obrigatória.", incerto: "" };
    if (r.obrigatorias !== null) {
      const extra = r.recomendadas !== null && r.recomendadas > r.obrigatorias;
      card("c-runs", r.obrigatorias <= 1 && !extra ? "good" : "warn",
        n(r.obrigatorias, "vez", "vezes") + (r.tipo === "run_mais_limpeza" ? " + limpeza" : "") + (extra ? " (" + r.recomendadas + " recomendadas)" : ""),
        TIPO[r.tipo] + (extra ? " " + (r.recomendadas === 2 ? "Duas" : r.recomendadas) + " são recomendadas por segurança (não obrigatório)." : ""), r.certeza);
    } else if (r.recomendadas !== null) {
      card("c-runs", "warn", "Recomendado: " + n(r.recomendadas, "vez", "vezes"), "O mínimo obrigatório não foi confirmado. " + TIPO[r.tipo], "a_confirmar");
    } else card("c-runs", "unknown", "Não confirmado", TIPO[r.tipo], "a_confirmar");

    const SAVE = { continua: ["good", "Save continua", "Dá para seguir fazendo as conquistas depois do final."], continua_com_limite: ["warn", "Continua, com limite", "Algumas conquistas pedem outro caminho ou outra campanha."], nova_campanha: ["bad", "Nova campanha", "Depois do final, precisa começar de novo."], incerto: ["unknown", "Não confirmado", ""] };
    const s = SAVE[p.save.situacao];
    card("c-save", s[0], s[1], s[2] + (p.save.limpeza === true ? " Limpeza depois do final: sim." : ""), p.save.certeza);

    const m = p.perdiveis;
    if (m.existe === true) card("c-miss", "warn", faixa(m, "perdível", "perdíveis"), (m.min !== m.max ? "As fontes divergem no número. " : "") + "Algumas exigem atenção durante a campanha.", m.certeza);
    else if (m.existe === false) card("c-miss", "good", "Nenhuma", "Nada se perde ao avançar.", m.certeza);
    else card("c-miss", "unknown", "Não confirmado", "", "a_confirmar");

    const o = p.online;
    const SERV = { ativos: "Servidores ativos.", desligados: "Servidores desligados: podem ser impossíveis.", nao_se_aplica: "", incerto: "Servidores: não confirmado." };
    if (o.existe === true) card("c-online", o.servidores === "desligados" ? "bad" : "warn", faixa(o, "online", "online"), SERV[o.servidores], o.certeza);
    else if (o.existe === false) card("c-online", "good", "Nenhuma", "Tudo dá para fazer sozinho.", o.certeza);
    else card("c-online", "unknown", "Não confirmado", "", "a_confirmar");

    const POST = { nao_ha: ["good", "Não precisa", "Tudo sai durante a campanha."], obrigatorio: ["warn", "Obrigatório", "Há conteúdo depois do final necessário para os 100%."], opcional: ["good", "Opcional", "Existe, mas não é necessário para os 100%."], incerto: ["unknown", "Não confirmado", ""] };
    const q = POST[p.posCampanha.situacao]; card("c-post", q[0], q[1], q[2], p.posCampanha.certeza);

    const d = p.dlc;
    if (d.existe === true) {
      const conta = d.entra === true ? "Entra nos 100%." : d.entra === false ? "Não entra nos 100% do jogo base." : "Se entra nos 100%: a confirmar.";
      card("c-dlc", d.entra === true ? "warn" : "good", d.quantidade !== null ? n(d.quantidade, "conquista", "conquistas") : "Existe", conta, d.certeza);
    } else if (d.existe === false) card("c-dlc", "good", "Nenhuma", "Sem conquistas de DLC.", d.certeza);
    else card("c-dlc", "unknown", "Não confirmado", "", "a_confirmar");

    $("plan-note").textContent = p.observacao;
    const dl = $("plan-sources"); dl.replaceChildren();
    p.fontes.forEach((f, i) => { dl.append(el("dt", "", i ? "" : "Fontes")); dl.append(el("dd", "", f)); });
  }
  // Limpar tudo: volta a aba ao começo para planejar outro jogo.
  $("clear").addEventListener("click", () => {
    search.value = ""; $("note").value = ""; $("platform").value = "PC (Steam)";
    $("prompt").value = ""; $("answer").value = "";
    renderPlan(null);
    $("prompt-panel").hidden = true; $("answer-panel").hidden = true;
    say($("msg"), "ok", ""); say($("answer-msg"), "ok", "");
    history.replaceState(null, "", location.pathname);
    window.scrollTo({ top: 0, behavior: "smooth" });
    search.focus();
  });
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
