// Limite para releituras provocadas só pela volta do foco à janela (troca de aba, alt-tab).
//
// O catálogo público fica 60 s no cache do servidor (lib/publicCatalogCache.ts): reler antes disso
// devolve os mesmos dados (~142 KB). As demais atualizações (jogos/conquistas alterados, storage)
// não passam por aqui e continuam imediatas.

export const FOCUS_REFRESH_MIN_MS = 60_000;

export function createFocusRefreshGate(now: () => number, minIntervalMs = FOCUS_REFRESH_MIN_MS) {
  let lastSuccessAt = -Infinity;
  let loading = 0;

  return {
    /** Dados já conhecidos (ex.: catálogo vindo do servidor) contam como leitura bem-sucedida. */
    markSuccess(at: number) {
      if (Number.isFinite(at) && at > lastSuccessAt) lastSuccessAt = at;
    },
    begin() {
      loading += 1;
    },
    end(success: boolean) {
      loading = Math.max(0, loading - 1);
      if (success) lastSuccessAt = now();
    },
    /** Relê no foco só sem leitura em andamento e se a última leitura boa tiver 60 s ou mais. */
    shouldRefreshOnFocus() {
      return loading === 0 && now() - lastSuccessAt >= minIntervalMs;
    },
  };
}

export type FocusRefreshGate = ReturnType<typeof createFocusRefreshGate>;
