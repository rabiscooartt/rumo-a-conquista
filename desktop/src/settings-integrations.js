"use strict";
// Configurações → Integrações (OBS, site) e Backup e restauração.
// Credenciais só seguem da janela para o processo principal; nunca voltam. Campos de senha são
// limpos logo depois do uso.
(() => {
  const $ = (id) => document.getElementById(id);
  const say = (id, kind, text) => {
    const el = $(id);
    if (kind) el.setAttribute("data-kind", kind);
    else el.removeAttribute("data-kind");
    el.textContent = text || "";
  };
  const busy = async (button, fn) => {
    button.disabled = true;
    try {
      await fn();
    } finally {
      button.disabled = false;
    }
  };
  const CONN = { connected: "conectado", connecting: "conectando…", reconnecting: "tentando reconectar", idle: "aguardando", stopped: "parado", disabled: "desativado" };

  async function refresh() {
    const s = await window.rumo.integrationsStatus();
    const obsConn = s.connections?.obs;
    const lines = [s.obs.installed ? `OBS instalado (${s.obs.path})` : "OBS Studio não encontrado neste computador."];
    if (!s.connections) lines.push("Agente fora do ar no momento.");
    else if (obsConn) {
      lines.push(`Conexão: ${CONN[obsConn.state] ?? obsConn.state}${obsConn.detail?.obsVersion ? ` · OBS ${obsConn.detail.obsVersion} · WebSocket ${obsConn.detail.obsWebSocketVersion ?? "?"}` : ""}`);
      if (obsConn.state !== "connected" && obsConn.lastError) lines.push(obsConn.lastError);
    }
    lines.push(s.credentials.obsPassword ? "Senha guardada no cofre do Windows." : "Nenhuma senha guardada.");
    say("obsInfo", obsConn?.state === "connected" ? "ok" : s.obs.installed ? "warn" : "error", lines.join("\n"));

    const site = s.connections?.site;
    say(
      "siteInfo",
      s.credentials.siteAgentToken ? "ok" : "warn",
      [`Site: ${s.siteUrl}`, s.credentials.siteAgentToken ? "Token guardado no cofre do Windows." : "Token não configurado: as conquistas não sincronizam com o site.", site ? `Conexão: ${CONN[site.state] ?? site.state}` : ""].filter(Boolean).join("\n"),
    );
    if (s.credentials.unreadable) say("obsMsg", "warn", "As credenciais guardadas não abrem neste Windows (formatação ou outro usuário). Restaure o backup ou informe de novo.");
    if (!s.encryption) say("obsMsg", "error", "A proteção de credenciais do Windows está indisponível: não é possível guardar senha nem token.");
    return s;
  }

  $("backToMain").addEventListener("click", () => window.rumo.backToMain());

  // Assistente da primeira abertura (instalação nova / Windows formatado).
  if (new URLSearchParams(location.search).get("setup") === "1") $("setupBanner").hidden = false;
  $("setupSkip").addEventListener("click", async () => {
    await window.rumo.finishSetup();
    $("setupBanner").hidden = true;
  });

  $("obsSave").addEventListener("click", (e) =>
    busy(e.target, async () => {
      say("obsMsg", null, "Salvando e reconectando ao OBS…");
      const result = await window.rumo.saveObsPassword($("obsPassword").value);
      $("obsPassword").value = "";
      if (result.ok) say("obsMsg", "ok", result.message);
      else say("obsMsg", "error", result.problems ? result.problems.join("\n") : result.message);
      await refresh();
    }),
  );

  $("siteSave").addEventListener("click", (e) =>
    busy(e.target, async () => {
      say("siteMsg", null, "Testando com o site…");
      const result = await window.rumo.saveSiteToken($("siteToken").value);
      if (result.ok) {
        $("siteToken").value = "";
        say("siteMsg", "ok", `${result.message} Token salvo.`);
      } else say("siteMsg", "error", result.problems.join("\n"));
      await refresh();
    }),
  );

  $("testAll").addEventListener("click", (e) =>
    busy(e.target, async () => {
      say("siteMsg", null, "Testando…");
      say("obsMsg", null, "Testando…");
      const r = await window.rumo.testIntegrations();
      say("siteMsg", r.site.ok ? "ok" : "error", r.site.message);
      say("obsMsg", r.obs.ok ? "ok" : "error", r.obs.message);
      await refresh();
    }),
  );

  // ---- Backup ----
  const fmtSummary = (sum) => [
    `${sum.games} jogo(s) mapeado(s), ${sum.library} em Meus jogos`,
    `${sum.sessions} sessão(ões), ${sum.achievements} conquista(s) registrada(s), ${sum.moments} momento(s)`,
    `${sum.pendingEvents} evento(s) ainda não enviados`,
  ];
  const fmtCreds = (c) => `Credenciais: senha do OBS ${c.obsPassword ? "sim" : "não"} · token do site ${c.siteAgentToken ? "sim" : "não"}`;

  $("bkCreate").addEventListener("click", (e) =>
    busy(e.target, async () => {
      const pass = $("bkPass").value;
      if (pass !== $("bkPass2").value) return say("bkMsg", "error", "As senhas não conferem.");
      if (pass.length < 8) return say("bkMsg", "error", "Use pelo menos 8 caracteres.");
      say("bkMsg", null, "Criando backup…");
      const result = await window.rumo.createBackup(pass);
      if (result.canceled) return say("bkMsg", null, "Cancelado. Nada foi criado.");
      $("bkPass").value = "";
      $("bkPass2").value = "";
      if (!result.ok) return say("bkMsg", "error", result.problems.join("\n"));
      say("bkMsg", "ok", [`Backup criado e conferido: ${result.path}`, ...fmtSummary(result.summary), fmtCreds(result.credentials)].join("\n"));
    }),
  );

  let pendingId = null;
  const closeConfirm = async () => {
    if (pendingId) await window.rumo.cancelRestore(pendingId);
    pendingId = null;
    $("rsConfirm").hidden = true;
  };

  $("rsPick").addEventListener("click", async () => {
    const file = await window.rumo.pickBackup();
    if (file) {
      await closeConfirm();
      $("rsFile").value = file;
    }
  });

  $("rsOpen").addEventListener("click", (e) =>
    busy(e.target, async () => {
      await closeConfirm();
      if (!$("rsFile").value) return say("rsMsg", "error", "Escolha o arquivo do backup.");
      say("rsMsg", null, "Abrindo e conferindo…");
      const result = await window.rumo.inspectBackup($("rsFile").value, $("rsPass").value);
      $("rsPass").value = "";
      if (!result.ok) return say("rsMsg", "error", result.problems.join("\n"));
      pendingId = result.id;
      const info = result.info;
      say("rsInfo", "ok", `Backup íntegro, criado em ${new Date(info.createdAt).toLocaleString("pt-BR")}${info.appVersion ? ` (app ${info.appVersion})` : ""}.`);
      const ul = $("rsSummary");
      ul.replaceChildren(...[...fmtSummary(info.summary), fmtCreds(info.credentials)].map((t) => Object.assign(document.createElement("li"), { textContent: t })));
      say("rsMsg", "warn", "Os dados atuais serão substituídos (uma cópia de segurança é feita antes). Confirme abaixo.");
      $("rsConfirm").hidden = false;
    }),
  );

  $("rsCancel").addEventListener("click", async () => {
    await closeConfirm();
    say("rsMsg", null, "Cancelado. Nada foi alterado.");
  });

  $("rsDo").addEventListener("click", (e) =>
    busy(e.target, async () => {
      say("rsMsg", null, "Restaurando… o agente é parado e reiniciado.");
      const result = await window.rumo.restoreBackup(pendingId);
      pendingId = null;
      $("rsConfirm").hidden = true;
      if (!result.ok) return say("rsMsg", "error", result.problems.join("\n"));
      say("rsMsg", "ok", `Backup restaurado. Cópia dos dados anteriores: ${result.safetyCopy}`);
      $("setupBanner").hidden = true;
      await refresh();
    }),
  );

  void refresh();
  // O agente pode estar subindo ou reconectando: mantém o status em dia.
  setInterval(() => void refresh().catch(() => {}), 5_000);
})();
