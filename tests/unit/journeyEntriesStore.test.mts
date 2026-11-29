import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createJourneyStore,
  FULL_REFRESH_MS,
  POLL_MS,
  REALTIME_SAFETY_MS,
  RESUME_MIN_GAP_MS,
  signatureFrom,
  signatureOf,
  STOP_GRACE_MS,
  type JourneyRow,
  type RealtimeHandlers,
} from "../../lib/journeyEntriesStore.ts";

/** Servidor, relógio, temporizadores e visibilidade simulados. */
function setup(options: { realtime?: boolean; rows?: JourneyRow[] } = {}) {
  let clock = 0;
  let visible = true;
  const timers = new Map<number, { at: number; callback: () => void }>();
  let nextId = 1;
  const visibilityListeners = new Set<() => void>();
  const server = { rows: options.rows ?? [row("a", 1), row("b", 2)], fail: false };
  const calls = { full: 0, signature: 0, realtimeOpened: 0, realtimeClosed: 0 };
  let realtime: RealtimeHandlers | null = null;
  let pending: Array<() => void> = [];
  let holdRequests = false;

  // Como um servidor real: a resposta reflete o estado no momento da consulta, mesmo que chegue depois.
  const respond = <T,>(value: () => T) =>
    new Promise<T>((resolve, reject) => {
      const failed = server.fail;
      const answer = failed ? null : value();
      const run = () => (failed ? reject(new Error("rede")) : resolve(answer as T));
      if (holdRequests) pending.push(run);
      else queueMicrotask(run);
    });

  const store = createJourneyStore<string>({
    fetchRows: () => {
      calls.full += 1;
      return respond(() => server.rows.map((r) => ({ ...r })));
    },
    fetchSignature: () => {
      calls.signature += 1;
      return respond(() => signatureOf(server.rows));
    },
    subscribeRealtime: options.realtime
      ? (handlers) => {
          calls.realtimeOpened += 1;
          realtime = handlers;
          return () => {
            calls.realtimeClosed += 1;
            realtime = null;
          };
        }
      : undefined,
    mapRows: (rows) => rows.map((r) => String(r.id)),
    isVisible: () => visible,
    onVisibilityChange: (listener) => {
      visibilityListeners.add(listener);
      return () => visibilityListeners.delete(listener);
    },
    now: () => clock,
    setTimer: (callback, ms) => {
      const id = nextId++;
      timers.set(id, { at: clock + ms, callback });
      return id;
    },
    clearTimer: (id) => void timers.delete(id as number),
  });

  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };

  return {
    store,
    server,
    calls,
    get realtime() {
      return realtime;
    },
    timerCount: () => timers.size,
    async advance(ms: number) {
      const target = clock + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        clock = due[1].at;
        due[1].callback();
        await flush();
      }
      clock = target;
      await flush();
    },
    async setVisible(next: boolean) {
      visible = next;
      for (const listener of visibilityListeners) listener();
      await flush();
    },
    hold() {
      holdRequests = true;
    },
    /** Entrega as respostas retidas; com keepHolding, as consultas seguintes continuam retidas. */
    async release(keepHolding = false) {
      holdRequests = keepHolding;
      const runs = pending;
      pending = [];
      runs.forEach((run) => run());
      await flush();
    },
    flush,
  };
}

function row(id: string, minute: number): JourneyRow {
  return { id, updatedAt: new Date(Date.UTC(2026, 10, 28, 12, minute)).toISOString() };
}

test("assinatura: igual pelo servidor e pelas linhas; muda com inclusão, edição e exclusão", () => {
  const rows = [row("a", 1), row("b", 5)];
  assert.equal(signatureOf(rows), signatureFrom(2, rows[1].updatedAt));
  assert.notEqual(signatureOf(rows), signatureOf([...rows, row("c", 6)]));
  assert.notEqual(signatureOf(rows), signatureOf([row("a", 9), row("b", 5)]));
  assert.notEqual(signatureOf(rows), signatureOf([row("b", 5)]));
  assert.equal(signatureFrom(0, undefined), signatureOf([]));
});

test("primeiro consumidor: uma leitura completa; depois só a assinatura a cada 30 s", async () => {
  const h = setup();
  const unsubscribe = h.store.subscribe(() => {});
  await h.flush();
  assert.deepEqual(h.store.getSnapshot(), { entries: ["a", "b"], isLoaded: true });
  assert.equal(h.calls.full, 1);
  assert.equal(h.calls.signature, 0);

  await h.advance(POLL_MS * 4);
  assert.equal(h.calls.signature, 4, "4 checagens leves em 2 minutos");
  assert.equal(h.calls.full, 1, "sem mudança, nenhuma releitura completa");
  unsubscribe();
});

test("mudança no servidor é lida na checagem seguinte e notifica os consumidores", async () => {
  const h = setup();
  let notifications = 0;
  h.store.subscribe(() => (notifications += 1));
  await h.flush();
  const before = notifications;

  h.server.rows = [...h.server.rows, row("c", 10)];
  await h.advance(POLL_MS);
  assert.deepEqual(h.store.getSnapshot().entries, ["a", "b", "c"]);
  assert.equal(h.calls.full, 2);
  assert.equal(notifications, before + 1);

  h.server.rows = h.server.rows.filter((r) => r.id !== "a");
  await h.advance(POLL_MS);
  assert.deepEqual(h.store.getSnapshot().entries, ["b", "c"], "exclusão também é detectada");
});

test("dados iguais não geram nova notificação nem novo objeto", async () => {
  const h = setup();
  let notifications = 0;
  h.store.subscribe(() => (notifications += 1));
  await h.flush();
  const snapshot = h.store.getSnapshot();
  const count = notifications;
  await h.advance(FULL_REFRESH_MS + POLL_MS);
  assert.ok(h.calls.full >= 2, "a conferência completa periódica aconteceu");
  assert.equal(h.store.getSnapshot(), snapshot);
  assert.equal(notifications, count);
});

test("conferência completa a cada 10 min, mesmo com a assinatura igual", async () => {
  const h = setup();
  h.store.subscribe(() => {});
  await h.flush();
  await h.advance(FULL_REFRESH_MS);
  assert.equal(h.calls.full, 2);
});

test("vários consumidores compartilham uma leitura, um temporizador e um canal", async () => {
  const h = setup({ realtime: true });
  const offs = [1, 2, 3, 4].map(() => h.store.subscribe(() => {}));
  await h.flush();
  assert.equal(h.calls.full, 1);
  assert.equal(h.calls.realtimeOpened, 1);
  assert.equal(h.timerCount(), 1);
  await h.advance(POLL_MS);
  assert.equal(h.calls.signature, 1);
  offs.forEach((off) => off());
});

test("aba oculta: nenhuma consulta; ao voltar, uma única checagem", async () => {
  const h = setup();
  h.store.subscribe(() => {});
  await h.flush();
  await h.setVisible(false);
  assert.equal(h.timerCount(), 0, "nenhum temporizador com a aba oculta");
  await h.advance(10 * 60_000);
  assert.equal(h.calls.full + h.calls.signature, 1, "só a leitura inicial");

  await h.setVisible(true);
  assert.equal(h.calls.full + h.calls.signature, 2, "uma checagem ao voltar");
  await h.setVisible(false);
  await h.setVisible(true);
  assert.equal(h.calls.full + h.calls.signature, 2, "troca rápida de aba (< 5 s) não repete a checagem");
  assert.equal(h.timerCount(), 1, "a próxima checagem segue agendada");

  await h.setVisible(false);
  await h.advance(RESUME_MIN_GAP_MS);
  h.hold();
  await h.setVisible(true);
  await h.setVisible(false);
  await h.setVisible(true);
  await h.release();
  assert.equal(h.calls.full + h.calls.signature, 3, "voltas durante uma checagem em andamento não a duplicam");
});

test("consultas simultâneas são unidas", async () => {
  const h = setup();
  h.store.subscribe(() => {});
  await h.flush();
  h.hold();
  const a = h.store.sync();
  const b = h.store.sync();
  const c = h.store.sync();
  await h.release();
  await Promise.all([a, b, c]);
  assert.equal(h.calls.signature, 1);
});

test("falha de rede mantém os dados e recupera na checagem seguinte", async () => {
  const h = setup();
  h.store.subscribe(() => {});
  await h.flush();
  h.server.fail = true;
  await h.advance(POLL_MS);
  assert.deepEqual(h.store.getSnapshot().entries, ["a", "b"], "a tela continua com o último dado bom");
  assert.equal(h.timerCount(), 1, "a próxima checagem continua agendada");

  h.server.fail = false;
  h.server.rows = [row("z", 30)];
  await h.advance(POLL_MS);
  assert.deepEqual(h.store.getSnapshot().entries, ["z"]);
});

test("falha na primeira leitura libera a interface (isLoaded) como antes", async () => {
  const h = setup();
  h.server.fail = true;
  h.store.subscribe(() => {});
  await h.flush();
  assert.deepEqual(h.store.getSnapshot(), { entries: [], isLoaded: true });
});

test("Realtime confirmado: checagem cai para 5 min e cada evento relê a lista", async () => {
  const h = setup({ realtime: true });
  h.store.subscribe(() => {});
  await h.flush();
  h.realtime!.onReady();
  await h.flush();
  const afterReady = h.calls.signature;
  assert.equal(afterReady, 1, "uma checagem ao confirmar o canal");

  await h.advance(REALTIME_SAFETY_MS - 1);
  assert.equal(h.calls.signature, afterReady, "nada de polling de 30 s com o Realtime ativo");
  await h.advance(1);
  assert.equal(h.calls.signature, afterReady + 1);

  h.server.rows = [...h.server.rows, row("c", 40)];
  h.realtime!.onChange();
  await h.flush();
  assert.deepEqual(h.store.getSnapshot().entries, ["a", "b", "c"]);
});

test("Realtime recusado ou derrubado: volta ao polling de 30 s e se recupera", async () => {
  const h = setup({ realtime: true });
  h.store.subscribe(() => {});
  await h.flush();
  h.realtime!.onReady();
  await h.flush();
  h.realtime!.onUnavailable();
  await h.flush();
  const base = h.calls.signature;
  await h.advance(POLL_MS);
  assert.equal(h.calls.signature, base + 1, "polling de contingência reativado");
});

test("evento do Realtime com a aba oculta é lido ao voltar, uma vez", async () => {
  const h = setup({ realtime: true });
  h.store.subscribe(() => {});
  await h.flush();
  h.realtime!.onReady();
  await h.flush();
  await h.setVisible(false);
  const before = h.calls.full;
  h.server.rows = [row("n", 50)];
  h.realtime!.onChange();
  h.realtime!.onChange();
  await h.flush();
  assert.equal(h.calls.full, before, "nada é consultado com a aba oculta");
  await h.setVisible(true);
  assert.equal(h.calls.full, before + 1);
  assert.deepEqual(h.store.getSnapshot().entries, ["n"]);
});

test("último consumidor sai: tudo para após a carência; troca de página não reabre o canal", async () => {
  const h = setup({ realtime: true });
  const off = h.store.subscribe(() => {});
  await h.flush();
  off();
  const again = h.store.subscribe(() => {});
  await h.advance(STOP_GRACE_MS * 2);
  assert.equal(h.calls.realtimeOpened, 1, "remontagem dentro da carência reaproveita o canal");
  again();
  await h.advance(STOP_GRACE_MS);
  assert.equal(h.calls.realtimeClosed, 1);
  assert.equal(h.timerCount(), 0, "nenhum temporizador depois de parar");
  const calls = h.calls.full + h.calls.signature;
  await h.advance(POLL_MS * 10);
  assert.equal(h.calls.full + h.calls.signature, calls, "nenhuma consulta sem consumidores");
});

test("dados do servidor (SSR): sem leitura completa inicial, só a checagem leve", async () => {
  const rows = [row("a", 1), row("b", 2)];
  const h = setup({ rows });
  h.store.seed(rows);
  assert.deepEqual(h.store.getSnapshot(), { entries: ["a", "b"], isLoaded: true });
  h.store.subscribe(() => {});
  await h.flush();
  assert.equal(h.calls.full, 0);
  assert.equal(h.calls.signature, 1);
});

test("dados do servidor desatualizados são corrigidos na primeira checagem", async () => {
  const h = setup({ rows: [row("a", 1), row("b", 2), row("c", 3)] });
  h.store.seed([row("a", 1)]);
  h.store.subscribe(() => {});
  await h.flush();
  assert.deepEqual(h.store.getSnapshot().entries, ["a", "b", "c"]);
});

test("seed não sobrescreve dados já carregados na aba", async () => {
  const h = setup();
  h.store.subscribe(() => {});
  await h.flush();
  h.store.seed([row("velho", 0)]);
  assert.deepEqual(h.store.getSnapshot().entries, ["a", "b"]);
});

test("edição local do Admin aparece na hora e é confirmada pelo servidor", async () => {
  const h = setup();
  h.store.subscribe(() => {});
  await h.flush();
  h.store.mutate((entries) => ["novo", ...entries]);
  assert.deepEqual(h.store.getSnapshot().entries, ["novo", "a", "b"]);
  h.server.rows = [row("novo", 60), ...h.server.rows];
  await h.advance(POLL_MS);
  assert.deepEqual(h.store.getSnapshot().entries, ["novo", "a", "b"]);
});

test("corrida: releitura iniciada antes de uma edição local não a sobrescreve e converge", async () => {
  const h = setup();
  const seen: string[][] = [];
  h.store.subscribe(() => seen.push([...h.store.getSnapshot().entries]));
  await h.flush();
  assert.deepEqual(h.store.getSnapshot().entries, ["a", "b"]);

  // 1. Releitura completa em andamento: o servidor responde com o estado de agora (sem "novo").
  h.hold();
  const reading = h.store.sync({ full: true });
  const fullBefore = h.calls.full;

  // 2. Enquanto isso, o Admin grava "novo" (o servidor confirma) e aplica a edição na tela.
  h.server.rows = [row("novo", 59), ...h.server.rows];
  h.store.mutate((entries) => ["novo", ...entries]);
  const fromMutation = seen.length;

  // 3. A resposta antiga chega depois da edição.
  await h.release();
  await reading;
  await h.flush();

  // 4. Nenhuma publicação posterior à edição perdeu "novo".
  assert.ok(seen.slice(fromMutation - 1).every((entries) => entries.includes("novo")), JSON.stringify(seen));

  // 5. A resposta obsoleta foi descartada e exatamente uma nova releitura foi feita.
  assert.equal(h.calls.full, fullBefore + 1, "uma releitura depois da resposta obsoleta");

  // 6. Converge para o estado do servidor, sem loop, com um único temporizador e nada em andamento.
  assert.deepEqual(h.store.getSnapshot().entries, ["novo", "a", "b"]);
  assert.equal(h.store.debug().inFlight, false);
  assert.equal(h.timerCount(), 1);
  const callsAfter = h.calls.full + h.calls.signature;
  await h.advance(POLL_MS);
  assert.equal(h.calls.full + h.calls.signature, callsAfter + 1, "depois disso, só a checagem leve normal");
  assert.equal(h.calls.full, fullBefore + 1, "nenhuma releitura completa extra");
});

test("corrida pela checagem leve: leitura disparada por assinatura nova também respeita a edição local", async () => {
  const h = setup();
  h.store.subscribe(() => {});
  await h.flush();
  h.server.rows = [...h.server.rows, row("c", 20)];
  h.hold();
  await h.advance(POLL_MS); // assinatura retida
  const fullBefore = h.calls.full;
  await h.release(true); // assinatura nova -> leitura completa pedida com [a, b, c] e retida
  assert.equal(h.calls.full, fullBefore + 1);
  // Com a leitura em andamento, o Admin grava "novo".
  h.server.rows = [row("novo", 59), ...h.server.rows];
  h.store.mutate((entries) => ["novo", ...entries]);
  await h.release();
  await h.flush();
  assert.deepEqual(h.store.getSnapshot().entries, ["novo", "a", "b", "c"]);
  assert.equal(h.calls.full, fullBefore + 2, "resposta obsoleta descartada e uma releitura");
});
