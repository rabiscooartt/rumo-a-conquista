// Limita tentativas repetidas da mesma tarefa (por chave) dentro de um intervalo.
// Usado no enriquecimento de gêneros disparado pelo GET público: sem isso, um jogo cujo gênero
// não é encontrado nas fontes externas geraria novas consultas a cada visita à Biblioteca.

export function createAttemptThrottle(intervalMs: number, now: () => number = () => Date.now(), maxKeys = 500) {
  const lastAttempt = new Map<string, number>();

  return {
    /** true e registra a tentativa se a chave não foi tentada no intervalo; senão, false. */
    tryAcquire(key: string) {
      const current = now();
      const previous = lastAttempt.get(key);
      if (previous !== undefined && current - previous < intervalMs) return false;
      lastAttempt.delete(key);
      lastAttempt.set(key, current);
      // Mantém a memória limitada: descarta as chaves mais antigas.
      while (lastAttempt.size > maxKeys) {
        const oldest = lastAttempt.keys().next().value;
        if (oldest === undefined) break;
        lastAttempt.delete(oldest);
      }
      return true;
    },
  };
}
