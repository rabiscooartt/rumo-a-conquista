import { test } from "node:test";
import assert from "node:assert/strict";
import { createFocusRefreshGate, FOCUS_REFRESH_MIN_MS } from "../../lib/focusRefreshGate.ts";

/**
 * Reproduz a lógica de useSiteGames: handleUpdate (jogos, conquistas, storage) sempre relê;
 * handleFocus só relê se o limite permitir.
 */
function setup(initialAt?: number) {
  let clock = 1_000_000;
  const gate = createFocusRefreshGate(() => clock);
  if (initialAt !== undefined) gate.markSuccess(initialAt);
  const server = { fail: false };
  let reads = 0;
  let pending: Array<() => void> = [];
  const runLoad = () => {
    gate.begin();
    reads += 1;
    return new Promise<void>((resolve) => {
      pending.push(() => {
        gate.end(!server.fail);
        resolve();
      });
    });
  };
  const finish = () => {
    const done = pending;
    pending = [];
    done.forEach((run) => run());
  };
  return {
    gate,
    server,
    get reads() {
      return reads;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
    focus: () => {
      if (gate.shouldRefreshOnFocus()) void runLoad();
    },
    update: () => void runLoad(),
    finish,
  };
}

test("carga inicial sem catálogo do servidor: a leitura inicial acontece", () => {
  const h = setup();
  h.update(); // efeito de montagem
  assert.equal(h.reads, 1);
});

test("antes: cada foco relia; agora, foco dentro de 60 s da última leitura não relê", () => {
  const h = setup();
  h.update();
  h.finish();
  h.advance(5_000);
  h.focus();
  h.advance(30_000);
  h.focus();
  h.advance(24_999);
  h.focus();
  assert.equal(h.reads, 1);
});

test("foco depois de 60 s relê uma vez", () => {
  const h = setup();
  h.update();
  h.finish();
  h.advance(FOCUS_REFRESH_MIN_MS);
  h.focus();
  assert.equal(h.reads, 2);
});

test("vários focos seguidos: uma releitura, mesmo enquanto ela ainda está em andamento", () => {
  const h = setup();
  h.update();
  h.finish();
  h.advance(2 * FOCUS_REFRESH_MIN_MS);
  h.focus();
  h.focus();
  h.focus();
  assert.equal(h.reads, 2, "focos durante a leitura não duplicam");
  h.finish();
  h.focus();
  h.focus();
  assert.equal(h.reads, 2, "logo depois da leitura, o limite volta a valer");
});

test("catálogo do servidor recente conta como leitura: foco logo depois não relê", () => {
  const h = setup(1_000_000 - 10_000);
  h.focus();
  assert.equal(h.reads, 0);
  h.advance(50_000);
  h.focus();
  assert.equal(h.reads, 1, "60 s depois da geração do catálogo, relê");
});

test("jogos, conquistas e storage continuam relendo na hora, mesmo dentro dos 60 s", () => {
  const h = setup();
  h.update();
  h.finish();
  h.update(); // GAMES_UPDATED_EVENT
  h.finish();
  h.update(); // ACHIEVEMENTS_UPDATED_EVENT
  h.finish();
  h.update(); // storage
  h.finish();
  assert.equal(h.reads, 4);
});

test("atualização de jogos renova a referência do limite de foco", () => {
  const h = setup();
  h.update();
  h.finish();
  h.advance(55_000);
  h.update();
  h.finish();
  h.advance(10_000);
  h.focus();
  assert.equal(h.reads, 2, "o foco conta a partir da atualização mais recente");
});

test("falha de leitura não renova a referência: o próximo foco tenta de novo", () => {
  const h = setup();
  h.update();
  h.finish();
  h.advance(FOCUS_REFRESH_MIN_MS);
  h.server.fail = true;
  h.focus();
  h.finish();
  h.server.fail = false;
  h.advance(1_000);
  h.focus();
  assert.equal(h.reads, 3, "depois da falha, o foco seguinte relê");
});

test("markSuccess ignora valores inválidos ou mais antigos", () => {
  const h = setup();
  h.gate.markSuccess(Number.NaN);
  h.gate.markSuccess(0);
  h.focus();
  assert.equal(h.reads, 1);
});

// Catálogo vindo do servidor: useSiteGames registra markSuccess(Math.min(generatedAt, Date.now())).
// generatedAt usa o relógio do servidor; Date.now(), o do aparelho do visitante.
function seededWithServerCatalog(localNow: number, serverGeneratedAt: number) {
  let clock = localNow;
  const gate = createFocusRefreshGate(() => clock);
  gate.markSuccess(Math.min(serverGeneratedAt, clock));
  return {
    gate,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

test("relógio local 130 s atrasado: o foco volta a reler 60 s depois da carga, não 190 s", () => {
  const localNow = 1_000_000;
  const serverGeneratedAt = localNow + 130_000; // servidor 130 s à frente (caso medido em Production)
  const h = seededWithServerCatalog(localNow, serverGeneratedAt);
  h.advance(59_999);
  assert.equal(h.gate.shouldRefreshOnFocus(), false, "dentro dos 60 s, não relê");
  h.advance(1);
  assert.equal(h.gate.shouldRefreshOnFocus(), true, "aos 60 s, relê");

  // Sem o limite ao horário local (comportamento anterior), o foco ficaria bloqueado até 190 s.
  let clock = localNow;
  const before = createFocusRefreshGate(() => clock);
  before.markSuccess(serverGeneratedAt);
  clock += 60_000;
  assert.equal(before.shouldRefreshOnFocus(), false);
  clock += 130_000;
  assert.equal(before.shouldRefreshOnFocus(), true);
});

test("relógio local adiantado: o prazo conta a partir do horário do servidor (relê um pouco antes, lado seguro)", () => {
  const localNow = 1_000_000;
  const serverGeneratedAt = localNow - 40_000; // relógio local 40 s à frente do servidor
  const h = seededWithServerCatalog(localNow, serverGeneratedAt);
  h.advance(19_999);
  assert.equal(h.gate.shouldRefreshOnFocus(), false);
  h.advance(1);
  assert.equal(h.gate.shouldRefreshOnFocus(), true, "60 s depois da geração do catálogo");
});

test("relógios sincronizados: o comportamento não muda", () => {
  const h = seededWithServerCatalog(1_000_000, 1_000_000 - 5_000);
  h.advance(54_999);
  assert.equal(h.gate.shouldRefreshOnFocus(), false);
  h.advance(1);
  assert.equal(h.gate.shouldRefreshOnFocus(), true);
});
