// Fonte única da Jornada no navegador: uma consulta, um ciclo de vida e, quando disponível,
// um canal Realtime por aba, compartilhados por todos os componentes que usam useJourneyEntries.
//
// Sem dependência de React nem do Supabase: o hook injeta as operações reais e os testes, simuladas.
//
// Como a Jornada se mantém atualizada:
//  - Realtime, se o servidor confirmar a assinatura da tabela: cada mudança dispara uma releitura.
//    Se o servidor recusar (tabela fora da publicação do Realtime), o canal é fechado de imediato.
//  - Sem Realtime confirmado: a cada POLL_MS, com a aba visível, uma consulta mínima de assinatura
//    (quantidade de linhas + updatedAt mais recente). A lista completa só é relida se a assinatura
//    mudar, ou a cada FULL_REFRESH_MS como conferência de segurança.
//  - Com Realtime confirmado, a checagem de assinatura cai para REALTIME_SAFETY_MS.
//  - Aba oculta: nenhuma consulta. Ao voltar, uma única checagem (consultas simultâneas são unidas).

export const POLL_MS = 30_000;
export const REALTIME_SAFETY_MS = 5 * 60_000;
export const FULL_REFRESH_MS = 10 * 60_000;
export const STOP_GRACE_MS = 5_000;
/** Intervalo mínimo entre checagens disparadas pela volta à aba (trocas rápidas de aba). */
export const RESUME_MIN_GAP_MS = 5_000;

export type JourneyRow = Record<string, unknown>;

export type RealtimeHandlers = {
  /** Uma linha mudou no servidor. */
  onChange(): void;
  /** O servidor confirmou a assinatura: as mudanças chegarão pelo canal. */
  onReady(): void;
  /** O canal caiu ou o servidor recusou a assinatura. */
  onUnavailable(): void;
};

export type JourneyStoreDeps<T> = {
  fetchRows(): Promise<JourneyRow[]>;
  /** Quantidade de linhas e o updatedAt mais recente, sem baixar a lista. */
  fetchSignature(): Promise<string>;
  /** Abre o canal Realtime e devolve a função que o fecha. Opcional. */
  subscribeRealtime?(handlers: RealtimeHandlers): () => void;
  mapRows(rows: JourneyRow[]): T[];
  isVisible(): boolean;
  onVisibilityChange(listener: () => void): () => void;
  now(): number;
  setTimer(callback: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  onError?(error: unknown): void;
};

export type JourneySnapshot<T> = { entries: T[]; isLoaded: boolean };

/** Assinatura calculada a partir das linhas, no mesmo formato de fetchSignature. */
export function signatureOf(rows: JourneyRow[]) {
  let latest = 0;
  for (const row of rows) {
    const time = Date.parse(String(row.updatedAt ?? ""));
    if (Number.isFinite(time) && time > latest) latest = time;
  }
  return `${rows.length}|${latest}`;
}

export function signatureFrom(count: number, latestUpdatedAt: unknown) {
  const time = Date.parse(String(latestUpdatedAt ?? ""));
  return `${count}|${Number.isFinite(time) ? time : 0}`;
}

export function createJourneyStore<T>(deps: JourneyStoreDeps<T>) {
  let snapshot: JourneySnapshot<T> = { entries: [], isLoaded: false };
  let snapshotKey = "";
  let signature: string | null = null;
  let lastFullAt = -Infinity;
  let lastCheckAt = -Infinity;
  let inFlight: Promise<void> | null = null;
  let pendingFull = false;
  /** Sobe a cada edição local (mutate): respostas iniciadas antes dela ficam obsoletas. */
  let localVersion = 0;
  let realtimeReady = false;
  let running = false;
  let timer: unknown = null;
  let stopTimer: unknown = null;
  let stopRealtime: (() => void) | null = null;
  let stopVisibility: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  function publish(entries: T[], isLoaded: boolean) {
    const key = JSON.stringify(entries);
    if (key === snapshotKey && isLoaded === snapshot.isLoaded) return;
    snapshotKey = key;
    snapshot = { entries, isLoaded };
    notify();
  }

  function applyRows(rows: JourneyRow[]) {
    signature = signatureOf(rows);
    lastFullAt = deps.now();
    publish(deps.mapRows(rows), true);
  }

  function clearScheduled() {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  }

  function scheduleNext() {
    clearScheduled();
    if (!running || !deps.isVisible()) return;
    timer = deps.setTimer(() => {
      timer = null;
      void sync();
    }, realtimeReady ? REALTIME_SAFETY_MS : POLL_MS);
  }

  async function runSync(forceFull: boolean) {
    lastCheckAt = deps.now();
    const versionAtStart = localVersion;
    // Uma edição local feita durante a leitura é mais nova que a resposta: descarta a resposta e
    // relê logo em seguida (o finally de sync dispara a releitura pendente).
    const applyIfCurrent = (rows: JourneyRow[]) => {
      if (localVersion !== versionAtStart) pendingFull = true;
      else applyRows(rows);
    };
    try {
      const needFull =
        forceFull || !snapshot.isLoaded || signature === null || deps.now() - lastFullAt >= FULL_REFRESH_MS;
      if (needFull) {
        applyIfCurrent(await deps.fetchRows());
        return;
      }
      const remote = await deps.fetchSignature();
      if (remote !== signature) applyIfCurrent(await deps.fetchRows());
    } catch (error) {
      deps.onError?.(error);
      // Mantém o que já está na tela; sem nada carregado, libera a interface como antes.
      if (!snapshot.isLoaded) publish(snapshot.entries, true);
    }
  }

  /** Checa o servidor agora. Consultas simultâneas são unidas; com a aba oculta, fica para a volta. */
  function sync(options: { full?: boolean } = {}): Promise<void> {
    if (options.full) pendingFull = true;
    if (!running) return Promise.resolve();
    if (!deps.isVisible()) {
      clearScheduled();
      return Promise.resolve();
    }
    if (inFlight) return inFlight;
    const forceFull = pendingFull;
    pendingFull = false;
    inFlight = runSync(forceFull).finally(() => {
      inFlight = null;
      // Uma mudança avisada durante a consulta ainda precisa ser lida.
      if (pendingFull && running && deps.isVisible()) void sync();
      else scheduleNext();
    });
    return inFlight;
  }

  function start() {
    running = true;
    stopVisibility = deps.onVisibilityChange(() => {
      if (!deps.isVisible()) clearScheduled();
      else if (pendingFull || deps.now() - lastCheckAt >= RESUME_MIN_GAP_MS) void sync();
      else scheduleNext();
    });
    stopRealtime =
      deps.subscribeRealtime?.({
        onChange: () => void sync({ full: true }),
        onReady: () => {
          if (realtimeReady) return;
          realtimeReady = true;
          // Mudanças entre a última leitura e a confirmação do canal não chegariam por ele.
          void sync();
        },
        onUnavailable: () => {
          if (!realtimeReady) return;
          realtimeReady = false;
          void sync();
        },
      }) ?? null;
    void sync();
  }

  function stop() {
    running = false;
    realtimeReady = false;
    clearScheduled();
    stopVisibility?.();
    stopVisibility = null;
    stopRealtime?.();
    stopRealtime = null;
  }

  return {
    getSnapshot: () => snapshot,

    /**
     * Inscreve um consumidor. O primeiro liga a sincronização; quando o último sai, ela para
     * depois de STOP_GRACE_MS (trocas de página não fecham e reabrem tudo).
     */
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (stopTimer !== null) {
        deps.clearTimer(stopTimer);
        stopTimer = null;
      }
      if (!running) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || stopTimer !== null) return;
        stopTimer = deps.setTimer(() => {
          stopTimer = null;
          if (listeners.size === 0) stop();
        }, STOP_GRACE_MS);
      };
    },

    /** Linhas vindas do servidor (SSR). Só valem se ainda não houver dados mais novos na aba. */
    seed(rows: JourneyRow[]) {
      if (snapshot.isLoaded) return;
      signature = signatureOf(rows);
      lastFullAt = deps.now();
      const entries = deps.mapRows(rows);
      snapshotKey = JSON.stringify(entries);
      // Sem notificar: é chamado durante a renderização de quem traz os dados do servidor.
      snapshot = { entries, isLoaded: true };
    },

    /** Edição local feita pelo Admin; a próxima checagem confirma com o servidor. */
    mutate(update: (entries: T[]) => T[]) {
      localVersion += 1;
      publish(update(snapshot.entries), true);
    },

    sync,

    /** Estado interno, só para testes e diagnóstico. */
    debug: () => ({ running, realtimeReady, hasTimer: timer !== null, inFlight: inFlight !== null, listeners: listeners.size }),
  };
}

export type JourneyStore<T> = ReturnType<typeof createJourneyStore<T>>;
