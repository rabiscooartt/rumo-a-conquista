/*
 * Tela "Jornada de Estreia", servida pelo agente em /modules/journey/ e aberta pelo painel do
 * aplicativo. Mesma origem da API local; ações sem token. Todo texto entra por textContent.
 */
export const JOURNEY_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

export const JOURNEY_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rumo à Conquista — Jornada de Estreia</title>
<link rel="stylesheet" href="./journey.css">
</head>
<body>
<header>
  <a class="back" href="/modules/dock/">← Painel</a>
  <div class="brand"><span class="flag" aria-hidden="true"></span><h1>Jornada de Estreia</h1></div>
  <p class="tag">O caderno da primeira vez: episódios, anotações e conquistas de cada live.</p>
</header>
<main>
  <!-- Lista de Jornadas -->
  <section id="view-list">
    <div class="card new">
      <h2>Nova Jornada</h2>
      <div class="row">
        <select id="new-game" aria-label="Jogo do catálogo do site"></select>
        <button type="button" class="action" id="new-start">Iniciar</button>
      </div>
      <p class="small">O jogo vem do catálogo do site. As conquistas e a curadoria continuam no Admin.</p>
      <div class="msg" id="list-msg" role="status"></div>
    </div>
    <div id="journeys" class="list"></div>
    <p class="empty" id="journeys-empty" hidden>Nenhuma Jornada ainda. Escolha um jogo acima para começar.</p>
  </section>

  <!-- Uma Jornada -->
  <section id="view-journey" hidden>
    <a class="crumb" href="#">← Todas as Jornadas</a>
    <div class="card hero">
      <div class="hero-top">
        <div>
          <span class="badge" id="j-badge"></span>
          <h2 class="game" id="j-title"></h2>
          <p class="small" id="j-dates"></p>
        </div>
      </div>
      <div class="stats">
        <div><b id="j-eps">0</b><span>episódios</span></div>
        <div><b id="j-count">0</b><span>conquistas anotadas</span></div>
        <div><b id="j-total">0</b><span>no catálogo</span></div>
      </div>
      <div class="bar" aria-hidden="true"><i id="j-bar"></i></div>
      <p class="small" id="j-catalog"></p>
      <div class="row end">
        <button type="button" class="action finish" id="j-finish">🏁 Zerei o jogo</button>
        <button type="button" class="ghost" id="j-reopen" hidden>Reabrir Jornada</button>
      </div>
      <div class="confirm" id="finish-confirm" hidden>
        <p>Encerrar a Jornada? Conquistas opcionais que sobraram continuam fora — dá para buscá-las depois, na Maestria.</p>
        <div class="row"><button type="button" class="action" id="finish-yes">Sim, zerei</button><button type="button" class="ghost" id="finish-no">Cancelar</button></div>
      </div>
      <div class="msg" id="j-msg" role="status"></div>
    </div>

    <div class="section-title"><h3>Episódios</h3><button type="button" class="ghost small-btn" id="ep-new-toggle">+ Novo episódio</button></div>
    <form class="card form" id="ep-form" hidden autocomplete="off">
      <div class="grid2">
        <label class="field">Número<input id="ep-number" type="number" min="1" step="1"></label>
        <label class="field">Data<input id="ep-date" type="date"></label>
      </div>
      <label class="field">Título (opcional)<input id="ep-title" maxlength="200" placeholder="Ex.: Chegada ao Novo Mundo"></label>
      <label class="field">Link da live (opcional)<input id="ep-url" maxlength="500" placeholder="https://"></label>
      <label class="field">Anotações<textarea id="ep-notes" rows="3" maxlength="8000" placeholder="O que rolou na live, momentos marcantes…"></textarea></label>
      <div class="row"><button type="submit" class="action" id="ep-save">Salvar episódio</button><button type="button" class="ghost" id="ep-cancel">Cancelar</button></div>
      <div class="msg" id="ep-msg" role="status"></div>
    </form>
    <div id="episodes" class="timeline"></div>
    <p class="empty" id="episodes-empty" hidden>Nenhum episódio ainda. Crie o EP 1 depois da primeira live.</p>
    <div class="card loose" id="loose" hidden>
      <h3>Anotadas sem episódio</h3>
      <div class="chips" id="loose-chips"></div>
    </div>

    <div class="section-title"><h3>Anotações gerais</h3></div>
    <div class="card">
      <textarea id="j-notes" rows="3" maxlength="4000" placeholder="Impressões gerais sobre a Jornada…"></textarea>
      <div class="row"><button type="button" class="ghost" id="j-notes-save">Salvar anotações</button><span class="msg" id="notes-msg" role="status"></span></div>
    </div>

    <div class="section-title"><h3>Site</h3></div>
    <div class="card sync">
      <p id="sync-state"></p>
      <p class="small" id="sync-site"></p>
      <button type="button" class="action" id="sync-review">Revisar e enviar ao site…</button>
      <div class="preview" id="preview" hidden>
        <p><b>Prévia do envio</b> — é isto que vai para a Jornada de Estreia deste jogo no site:</p>
        <ul id="preview-list"></ul>
        <p class="small" id="preview-meta"></p>
        <div class="row"><button type="button" class="action" id="sync-confirm">Confirmar envio</button><button type="button" class="ghost" id="sync-cancel">Cancelar</button></div>
      </div>
      <div class="msg" id="sync-msg" role="status"></div>
    </div>

    <details class="card soon">
      <summary>Em breve nesta tela</summary>
      <ul>
        <li>Captura automática de clips por jogo durante a Jornada</li>
        <li>EP descoberto pelo título da live</li>
        <li>Versão oficial / não oficial da Jornada</li>
        <li>Filtro de conquistas Online</li>
        <li>Marcar conquistas Perdíveis</li>
        <li>Selo da Jornada no OBS</li>
      </ul>
    </details>
  </section>
</main>
<script src="./journey.js"></script>
</body>
</html>
`;

export const JOURNEY_CSS = `
:root { color-scheme: dark; --accent: #fb2c36; --gold: #f5c451; --ok: #34d399; --text: #f4f5f7; --muted: rgba(244,245,247,.62); --line: rgba(255,255,255,.1); --panel: #101218; --panel2: #151823; }
[hidden] { display: none !important; }
* { box-sizing: border-box; }
body { margin: 0; background: radial-gradient(1200px 400px at 50% -200px, rgba(251,44,54,.16), transparent 70%), #0b0c10; color: var(--text); font: 14px "Segoe UI", system-ui, sans-serif; }
header { padding: 12px 16px 10px; border-bottom: 1px solid var(--line); }
.back, .crumb { color: var(--muted); text-decoration: none; font-size: 12px; }
.back:hover, .crumb:hover { color: var(--text); }
.brand { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
.flag { width: 4px; height: 20px; border-radius: 2px; background: linear-gradient(var(--accent), var(--gold)); }
h1 { margin: 0; font-size: 19px; letter-spacing: .01em; }
.tag { margin: 4px 0 0; color: var(--muted); font-size: 12px; }
main { padding: 14px 16px 36px; max-width: 680px; margin: 0 auto; }
h2 { font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); margin: 0 0 8px; }
h3 { font-size: 12px; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); margin: 0; }
.card { border: 1px solid var(--line); border-radius: 12px; background: linear-gradient(180deg, var(--panel2), var(--panel)); padding: 14px; margin-bottom: 12px; display: grid; gap: 10px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.row.end { justify-content: flex-start; }
.row select, .row input { flex: 1; min-width: 0; }
select, input, textarea { width: 100%; padding: 8px 9px; border-radius: 8px; border: 1px solid var(--line); background: #0b0c10; color: var(--text); font: inherit; }
textarea { resize: vertical; }
input:focus, select:focus, textarea:focus { outline: 2px solid rgba(251,44,54,.45); outline-offset: 0; }
.field { display: grid; gap: 4px; color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .1em; }
.field input, .field textarea { text-transform: none; letter-spacing: 0; font-size: 14px; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.small { color: var(--muted); font-size: 12px; margin: 0; }
.empty { color: var(--muted); text-align: center; font-size: 13px; padding: 18px 0; }
button { font: inherit; cursor: pointer; }
button:disabled { opacity: .5; cursor: default; }
button.action { padding: 8px 16px; border-radius: 8px; border: 1px solid rgba(251,44,54,.6); background: rgba(251,44,54,.16); color: var(--text); font-weight: 600; }
button.action:hover:not(:disabled) { background: rgba(251,44,54,.28); }
button.finish { border-color: rgba(245,196,81,.6); background: rgba(245,196,81,.14); }
button.finish:hover:not(:disabled) { background: rgba(245,196,81,.26); }
button.ghost { padding: 7px 14px; border-radius: 8px; border: 1px solid var(--line); background: transparent; color: var(--text); }
button.ghost:hover { border-color: rgba(255,255,255,.25); }
.small-btn { padding: 4px 10px; font-size: 12px; }
.msg { font-size: 12px; min-height: 1em; white-space: pre-line; }
.msg[data-kind="ok"] { color: var(--ok); }
.msg[data-kind="error"] { color: #f87171; }
.msg[data-kind="warn"] { color: var(--gold); }
.list { display: grid; gap: 10px; }
.jcard { text-align: left; width: 100%; border: 1px solid var(--line); border-radius: 12px; background: linear-gradient(180deg, var(--panel2), var(--panel)); padding: 12px 14px; color: var(--text); display: grid; gap: 6px; }
.jcard:hover { border-color: rgba(251,44,54,.45); }
.jcard .t { font-weight: 700; font-size: 15px; }
.jcard .m { color: var(--muted); font-size: 12px; }
.badge { display: inline-block; font-size: 10px; letter-spacing: .12em; text-transform: uppercase; padding: 3px 8px; border-radius: 999px; border: 1px solid rgba(251,44,54,.5); color: #fecaca; background: rgba(251,44,54,.12); justify-self: start; }
.badge.done { border-color: rgba(245,196,81,.55); color: var(--gold); background: rgba(245,196,81,.1); }
.badge.pending { border-color: rgba(255,255,255,.2); color: var(--muted); background: transparent; margin-left: 6px; }
.hero .game { font-size: 20px; color: var(--text); letter-spacing: 0; text-transform: none; margin: 6px 0 2px; }
.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.stats div { border: 1px solid var(--line); border-radius: 10px; padding: 8px; text-align: center; background: rgba(0,0,0,.2); }
.stats b { display: block; font-size: 20px; }
.stats span { color: var(--muted); font-size: 11px; }
.bar { height: 6px; border-radius: 999px; background: rgba(255,255,255,.08); overflow: hidden; }
.bar i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, var(--accent), var(--gold)); transition: width .3s ease; }
.confirm, .preview { border: 1px dashed rgba(245,196,81,.45); border-radius: 10px; padding: 10px; display: grid; gap: 8px; }
.confirm p, .preview p { margin: 0; font-size: 13px; }
.preview ul { margin: 0; padding-left: 18px; max-height: 220px; overflow: auto; font-size: 12px; color: var(--muted); }
.section-title { display: flex; align-items: center; justify-content: space-between; margin: 18px 2px 8px; }
.timeline { display: grid; gap: 10px; position: relative; }
.ep { border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 12px; background: var(--panel); padding: 12px 14px; display: grid; gap: 8px; }
.ep-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.ep-num { font-weight: 800; color: var(--accent); letter-spacing: .04em; }
.ep-title { font-weight: 600; }
.ep-date { color: var(--muted); font-size: 12px; margin-left: auto; }
.ep-notes { margin: 0; color: rgba(244,245,247,.85); font-size: 13px; white-space: pre-line; }
.ep a.live { color: var(--muted); font-size: 12px; }
.ep-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 6px 4px 10px; border-radius: 999px; background: rgba(245,196,81,.1); border: 1px solid rgba(245,196,81,.35); font-size: 12px; }
.chip button { border: 0; background: transparent; color: var(--muted); padding: 0 4px; font-size: 14px; line-height: 1; }
.chip button:hover { color: #f87171; }
.adder { display: grid; gap: 6px; }
.results { display: grid; gap: 4px; }
.result { text-align: left; border: 1px solid var(--line); border-radius: 8px; background: #0b0c10; color: var(--text); padding: 7px 9px; display: grid; gap: 2px; }
.result:hover { border-color: rgba(245,196,81,.5); }
.result .d { color: var(--muted); font-size: 11px; }
.result.noted { opacity: .7; }
.sync p { margin: 0; }
.soon summary { cursor: pointer; color: var(--muted); font-size: 12px; letter-spacing: .1em; text-transform: uppercase; }
.soon ul { margin: 4px 0 0; padding-left: 18px; color: var(--muted); font-size: 12px; }
`;

export const JOURNEY_JS = `"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const say = (id, kind, text) => { const m = $(id); m.setAttribute("data-kind", kind || ""); m.textContent = text || ""; };
  const fmtDay = (iso) => { const [y, m, d] = String(iso).split("-"); return d + "/" + m + "/" + y; };
  const fmtTime = (ms) => new Date(ms).toLocaleDateString("pt-BR");
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  async function api(path, body) {
    const r = await fetch(path, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
    return data;
  }

  let current = null; // detalhe da Jornada aberta
  let gamesLoaded = false;
  const titleOf = (id) => { const a = current && current.catalog.find((c) => c.id === id); return a ? a.title : id; };

  // ---------- Lista ----------
  async function showList() {
    current = null;
    $("view-journey").hidden = true; $("view-list").hidden = false;
    const s = await api("./status");
    if (!gamesLoaded) {
      const sel = $("new-game");
      const first = el("option", "", "Escolha o jogo"); first.value = ""; first.disabled = true; first.selected = true; sel.append(first);
      s.games.forEach((g) => { const o = el("option", "", g.title); o.value = g.slug; sel.append(o); });
      gamesLoaded = true;
    }
    const box = $("journeys"); box.replaceChildren();
    $("journeys-empty").hidden = s.journeys.length > 0;
    for (const j of s.journeys) {
      const b = el("button", "jcard"); b.type = "button";
      const top = el("div");
      top.append(el("span", "badge" + (j.status === "completed" ? " done" : ""), j.status === "completed" ? "Zerado" : "Em andamento"));
      if (j.pendingSend && (j.episodes || j.achievements)) top.append(el("span", "badge pending", "não enviado"));
      b.append(top, el("div", "t", j.gameTitle));
      b.append(el("div", "m", j.episodes + " episódio(s) · " + j.achievements + (j.total ? " de " + j.total : "") + " conquista(s) anotada(s) · desde " + fmtTime(j.startedAt)));
      const bar = el("div", "bar"); const fill = el("i"); fill.style.width = (j.total ? Math.min(100, Math.round(j.achievements / j.total * 100)) : 0) + "%"; bar.append(fill); b.append(bar);
      b.addEventListener("click", () => { location.hash = "j=" + j.id; });
      box.append(b);
    }
  }
  $("new-start").addEventListener("click", async () => {
    const gameSlug = $("new-game").value;
    if (!gameSlug) return say("list-msg", "error", "Escolha o jogo.");
    try { const d = await api("./start", { gameSlug }); location.hash = "j=" + d.journey.id; }
    catch (e) { say("list-msg", "error", e.message); }
  });

  // ---------- Uma Jornada ----------
  async function showJourney(id) {
    $("view-list").hidden = true; $("view-journey").hidden = false;
    render(await api("./journey?id=" + id));
    window.scrollTo(0, 0);
  }
  function render(d) {
    current = d;
    const j = d.journey;
    const count = j.episodes.reduce((n, e) => n + e.achievementIds.length, 0) + j.looseAchievementIds.length;
    const done = j.status === "completed";
    $("j-badge").className = "badge" + (done ? " done" : "");
    $("j-badge").textContent = done ? "Zerado" : "Em andamento";
    $("j-title").textContent = j.gameTitle;
    $("j-dates").textContent = "Começou em " + fmtTime(j.startedAt) + (done ? " · zerado em " + fmtTime(j.completedAt) : "");
    $("j-eps").textContent = j.episodes.length;
    $("j-count").textContent = count;
    $("j-total").textContent = d.catalog.length || "—";
    $("j-bar").style.width = (d.catalog.length ? Math.min(100, Math.round(count / d.catalog.length * 100)) : 0) + "%";
    $("j-catalog").textContent = d.catalogLoaded ? "" : "O catálogo de conquistas do site ainda não carregou: confira a conexão com o site para anotar conquistas.";
    $("j-finish").hidden = done; $("j-reopen").hidden = !done; $("finish-confirm").hidden = true;
    if (document.activeElement !== $("j-notes")) $("j-notes").value = j.notes;
    renderEpisodes(j);
    renderSync(d);
  }

  function chip(id, onRemove) {
    const c = el("span", "chip"); c.append(el("span", "", titleOf(id)));
    const x = el("button", "", "×"); x.type = "button"; x.title = "Tirar da Jornada"; x.setAttribute("aria-label", "Tirar " + titleOf(id) + " da Jornada");
    x.addEventListener("click", onRemove); c.append(x); return c;
  }
  const removeAch = (id) => async () => {
    try { render(await api("./achievements/remove", { journeyId: current.journey.id, achievementId: id })); } catch (e) { say("j-msg", "error", e.message); }
  };

  function renderEpisodes(j) {
    const box = $("episodes"); box.replaceChildren();
    $("episodes-empty").hidden = j.episodes.length > 0;
    for (const ep of [...j.episodes].reverse()) box.append(episodeCard(ep));
    $("loose").hidden = !j.looseAchievementIds.length;
    $("loose-chips").replaceChildren(...j.looseAchievementIds.map((id) => chip(id, removeAch(id))));
  }

  function episodeCard(ep) {
    const card = el("article", "ep");
    const head = el("div", "ep-head");
    head.append(el("span", "ep-num", "EP " + ep.number));
    if (ep.title) head.append(el("span", "ep-title", ep.title));
    head.append(el("span", "ep-date", fmtDay(ep.date)));
    card.append(head);
    if (ep.notes) card.append(el("p", "ep-notes", ep.notes));
    if (ep.liveUrl) { const a = el("a", "live", "Abrir a live ↗"); a.href = ep.liveUrl; a.target = "_blank"; a.rel = "noopener noreferrer"; card.append(a); }
    const chips = el("div", "chips");
    ep.achievementIds.forEach((id) => chips.append(chip(id, removeAch(id))));
    if (!ep.achievementIds.length) chips.append(el("span", "small", "Nenhuma conquista anotada neste episódio."));
    card.append(chips);

    const adder = el("div", "adder"); adder.hidden = true;
    const input = el("input"); input.placeholder = "Digite o nome que você anotou no papel…"; input.setAttribute("aria-label", "Buscar conquista");
    const results = el("div", "results"); const msg = el("div", "msg");
    adder.append(input, results, msg);
    let timer = null;
    input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => search(input.value, results, ep, msg, input), 180); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); const first = results.querySelector("button"); if (first) first.click(); } });

    const actions = el("div", "ep-actions");
    const add = el("button", "ghost small-btn", "+ Conquistas"); add.type = "button";
    add.addEventListener("click", () => { adder.hidden = !adder.hidden; if (!adder.hidden) input.focus(); });
    const edit = el("button", "ghost small-btn", "Editar"); edit.type = "button";
    edit.addEventListener("click", () => openForm(ep));
    const del = el("button", "ghost small-btn", "Apagar"); del.type = "button";
    del.addEventListener("click", async () => {
      if (!confirm("Apagar o EP " + ep.number + "? As conquistas dele continuam anotadas, sem episódio.")) return;
      try { render(await api("./episode/delete", { id: ep.id })); } catch (e) { say("j-msg", "error", e.message); }
    });
    actions.append(add, edit, del);
    card.append(actions, adder);
    return card;
  }

  async function search(q, results, ep, msg, input) {
    results.replaceChildren();
    if (!q.trim()) return;
    try {
      const r = await api("./search?id=" + current.journey.id + "&q=" + encodeURIComponent(q));
      if (!r.results.length) { results.append(el("span", "small", "Nada encontrado no catálogo do site com esse nome.")); return; }
      for (const a of r.results) {
        const b = el("button", "result" + (a.noted ? " noted" : "")); b.type = "button";
        b.append(el("span", "", a.title + (a.noted ? "  · já anotada" : "")));
        if (a.description) b.append(el("span", "d", a.description));
        b.addEventListener("click", async () => {
          try {
            const d = await api("./achievements", { journeyId: current.journey.id, episodeId: ep.id, ids: [a.id] });
            render(d);
            say("j-msg", "ok", d.moved.length ? a.title + " foi movida para o EP " + ep.number + "." : a.title + " anotada no EP " + ep.number + ".");
          } catch (e) { msg.setAttribute("data-kind", "error"); msg.textContent = e.message; }
        });
        results.append(b);
      }
    } catch (e) { msg.setAttribute("data-kind", "error"); msg.textContent = e.message; }
  }

  // Formulário de episódio (novo ou edição)
  let editing = null;
  function openForm(ep) {
    editing = ep || null;
    const j = current.journey;
    $("ep-number").value = ep ? ep.number : j.episodes.reduce((m, e) => Math.max(m, e.number), 0) + 1;
    $("ep-date").value = ep ? ep.date : today();
    $("ep-title").value = ep ? ep.title : "";
    $("ep-url").value = ep ? ep.liveUrl : "";
    $("ep-notes").value = ep ? ep.notes : "";
    $("ep-save").textContent = ep ? "Salvar alterações" : "Salvar episódio";
    say("ep-msg", "", "");
    $("ep-form").hidden = false;
    $("ep-form").scrollIntoView({ behavior: "smooth", block: "center" });
    $("ep-title").focus();
  }
  $("ep-new-toggle").addEventListener("click", () => ($("ep-form").hidden && !editing ? openForm(null) : ($("ep-form").hidden = !$("ep-form").hidden, (editing = null))));
  $("ep-cancel").addEventListener("click", () => { $("ep-form").hidden = true; editing = null; });
  $("ep-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = { number: Number($("ep-number").value), date: $("ep-date").value, title: $("ep-title").value, liveUrl: $("ep-url").value, notes: $("ep-notes").value };
    try {
      const d = editing ? await api("./episode/update", { id: editing.id, ...input }) : await api("./episode", { journeyId: current.journey.id, ...input });
      $("ep-form").hidden = true; editing = null;
      render(d);
      say("j-msg", "ok", "Episódio salvo.");
    } catch (err) { say("ep-msg", "error", err.message); }
  });

  // Zerei o jogo / reabrir
  $("j-finish").addEventListener("click", () => { $("finish-confirm").hidden = false; });
  $("finish-no").addEventListener("click", () => { $("finish-confirm").hidden = true; });
  $("finish-yes").addEventListener("click", async () => {
    try { render(await api("./complete", { id: current.journey.id })); say("j-msg", "ok", "Jornada concluída. Parabéns por zerar!"); } catch (e) { say("j-msg", "error", e.message); }
  });
  $("j-reopen").addEventListener("click", async () => {
    try { render(await api("./reopen", { id: current.journey.id })); say("j-msg", "ok", "Jornada reaberta."); } catch (e) { say("j-msg", "error", e.message); }
  });

  // Anotações gerais
  $("j-notes-save").addEventListener("click", async () => {
    try { render(await api("./notes", { id: current.journey.id, notes: $("j-notes").value })); say("notes-msg", "ok", "Salvo."); } catch (e) { say("notes-msg", "error", e.message); }
  });

  // Envio ao site (com prévia e confirmação)
  function renderSync(d) {
    const j = d.journey;
    $("sync-state").textContent = j.sentAt
      ? (j.pendingSend ? "Há mudanças desde o último envio (" + fmtTime(j.sentAt) + ")." : "Tudo enviado ao site em " + fmtTime(j.sentAt) + ".")
      : "Ainda não enviado ao site. Os registros estão salvos só no aplicativo.";
    const s = d.site;
    $("sync-site").textContent = (s ? "No site hoje: " + ({ not_started: "Jornada não iniciada", in_progress: "Jornada em andamento", completed: "Jornada concluída" }[s.status] || s.status) + " · " + s.achievements + " conquista(s)." : "Não foi possível ler a Jornada no site agora.")
      + (j.lastSendError ? "\\nÚltima tentativa: " + j.lastSendError : "");
    $("preview").hidden = true;
  }
  $("sync-review").addEventListener("click", async () => {
    const d = await api("./journey?id=" + current.journey.id);
    render(d);
    const p = d.preview.payload;
    const list = $("preview-list"); list.replaceChildren();
    if (!p.achievementIds.length) list.append(el("li", "", "Nenhuma conquista anotada."));
    p.achievementIds.forEach((id) => { const m = p.achievementMeta[id]; list.append(el("li", "", titleOf(id) + (m ? " — " + m.episode + ", " + fmtDay(m.date) : " — sem episódio"))); });
    $("preview-meta").textContent = "Situação: " + (p.status === "completed" ? "zerado" : "em andamento") + " · " + p.achievementIds.length + " conquista(s). A Jornada deste jogo no site será substituída por esta.";
    $("preview").hidden = false;
    say("sync-msg", "", "");
  });
  $("sync-cancel").addEventListener("click", () => { $("preview").hidden = true; say("sync-msg", "", "Envio cancelado. Nada foi enviado."); });
  $("sync-confirm").addEventListener("click", async () => {
    $("sync-confirm").disabled = true;
    try {
      const d = await api("./send", { id: current.journey.id, confirm: true, hash: current.preview.hash });
      render(d);
      say("sync-msg", d.ok ? "ok" : "warn", d.message);
    } catch (e) { say("sync-msg", "error", e.message); }
    finally { $("sync-confirm").disabled = false; }
  });

  // ---------- Navegação ----------
  function route() {
    const m = /^#j=(\\d+)$/.exec(location.hash);
    (m ? showJourney(Number(m[1])) : showList()).catch((e) => say(m ? "j-msg" : "list-msg", "error", e.message));
  }
  $("view-journey").querySelector(".crumb").addEventListener("click", (e) => { e.preventDefault(); location.hash = ""; });
  window.addEventListener("hashchange", route);
  route();
})();
`;
