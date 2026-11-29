import { test } from "node:test";
import assert from "node:assert/strict";
import { createAttemptThrottle } from "../../lib/attemptThrottle.ts";

test("mesma chave: uma tentativa por intervalo; outras chaves não são afetadas", () => {
  let clock = 0;
  const throttle = createAttemptThrottle(30 * 60_000, () => clock);
  assert.equal(throttle.tryAcquire("jogo-a"), true);
  assert.equal(throttle.tryAcquire("jogo-a"), false, "visita seguinte não repete a consulta externa");
  assert.equal(throttle.tryAcquire("jogo-b"), true);
  clock += 30 * 60_000 - 1;
  assert.equal(throttle.tryAcquire("jogo-a"), false);
  clock += 1;
  assert.equal(throttle.tryAcquire("jogo-a"), true, "depois do intervalo, tenta de novo");
});

test("100 visitas seguidas à Biblioteca com um jogo sem gênero: 1 tentativa", () => {
  let clock = 0;
  const throttle = createAttemptThrottle(30 * 60_000, () => clock);
  let attempts = 0;
  for (let i = 0; i < 100; i += 1) {
    if (throttle.tryAcquire("sem-genero")) attempts += 1;
    clock += 5_000;
  }
  assert.equal(attempts, 1);
});

test("memória limitada: descarta as chaves mais antigas", () => {
  const throttle = createAttemptThrottle(60_000, () => 0, 3);
  for (const key of ["a", "b", "c", "d"]) assert.equal(throttle.tryAcquire(key), true);
  assert.equal(throttle.tryAcquire("a"), true, "a chave mais antiga foi descartada");
  assert.equal(throttle.tryAcquire("d"), false);
});
