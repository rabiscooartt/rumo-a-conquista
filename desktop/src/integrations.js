// Testes de integração usados pelas configurações e pelo assistente inicial. Nada aqui altera o
// OBS nem dados do site.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const MIN_SITE_TOKEN = 32;

/**
 * Confere o token do site sem gravar nada: envia um corpo vazio à rota do agente. O site confere o
 * token ANTES dos dados, então 400 (dados inválidos) = token aceito; 401 = token recusado.
 * @returns {Promise<{ ok: boolean, result: "accepted"|"rejected"|"site_not_configured"|"unreachable"|"invalid", message: string }>}
 */
export async function testSiteToken(siteUrl, token, fetchImpl = fetch) {
  const value = String(token ?? "").trim();
  if (value.length < MIN_SITE_TOKEN) return { ok: false, result: "invalid", message: `O token precisa ter pelo menos ${MIN_SITE_TOKEN} caracteres.` };
  try {
    const response = await fetchImpl(`${String(siteUrl).replace(/\/+$/, "")}/api/agent/game-version`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${value}` },
      body: "{}",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 400) return { ok: true, result: "accepted", message: "Token aceito pelo site." };
    if (response.status === 401) return { ok: false, result: "rejected", message: "O site recusou este token." };
    if (response.status === 503) return { ok: false, result: "site_not_configured", message: "O site ainda não tem a sincronização do agente configurada." };
    return { ok: false, result: "unreachable", message: `Resposta inesperada do site (HTTP ${response.status}).` };
  } catch {
    return { ok: false, result: "unreachable", message: "Não foi possível falar com o site agora." };
  }
}

/**
 * Espera a conexão "obs" do agente sair de "conectando" e diz o resultado.
 * @param {() => Promise<any>} readStatus  devolve o /status do agente
 */
export async function waitObsConnection(readStatus, { timeoutMs = 15_000, stepMs = 500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const status = await readStatus();
      last = (status?.connections ?? []).find((c) => c.name === "obs") ?? null;
      if (last?.state === "connected") return { ok: true, state: "connected", message: `Conectado ao OBS ${last.detail?.obsVersion ?? ""}`.trim(), detail: last.detail ?? null };
      if (last?.lastError && last.state !== "connecting") break;
    } catch {
      // agente ainda subindo
    }
    await sleep(stepMs);
  }
  return { ok: false, state: last?.state ?? "unknown", message: last?.lastError ?? "O OBS não respondeu. Confira se ele está aberto e com o WebSocket ligado (Ferramentas → Configurações do servidor WebSocket).", detail: last?.detail ?? null };
}
