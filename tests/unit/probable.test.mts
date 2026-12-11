// "Prováveis por zerar": EP e data estimados pelo ponto da campanha e limpeza da resposta da IA.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanProbableItems, defaultRanges, estimateLive } from "../../lib/achievements/probable.ts";

const lives = [1, 2, 3, 5, 6, 10].map((number) => ({ number, date: `2026-05-${String(number).padStart(2, "0")}`, url: `u${number}` }));

test("faixas padrão: base e DLC dividem as lives; só uma usa todas", () => {
  assert.deepEqual(defaultRanges(lives, true, true), { base: { start: 1, end: 5 }, dlc: { start: 6, end: 10 } });
  assert.deepEqual(defaultRanges(lives, true, false), { base: { start: 1, end: 10 }, dlc: null });
  assert.deepEqual(defaultRanges([], true, true), { base: null, dlc: null });
});

test("EP estimado: ponto da campanha na faixa; sem a live exata, a mais próxima", () => {
  assert.equal(estimateLive(0, { start: 1, end: 10 }, lives)?.number, 1);
  assert.equal(estimateLive(1, { start: 1, end: 10 }, lives)?.number, 10);
  assert.equal(estimateLive(0.4, { start: 1, end: 10 }, lives)?.number, 5, "alvo EP 5");
  assert.equal(estimateLive(0.8, { start: 1, end: 10 }, lives)?.number, 6, "alvo EP 8: empate entre 6 e 10, vale a anterior");
  assert.equal(estimateLive(0.5, { start: 20, end: 30 }, lives), null);
  assert.equal(estimateLive(0.5, null, lives), null);
});

test("resposta da IA: só ids conhecidos, campanhas pedidas, ponto entre 0 e 1, sem repetidos", () => {
  const items = cleanProbableItems(
    { items: [
      { id: "a", campaign: "base", progress: 1.4, reason: "final" },
      { id: "a", campaign: "base", progress: 0.2, reason: "repetida" },
      { id: "x", campaign: "base", progress: 0.5, reason: "não existe" },
      { id: "b", campaign: "dlc", progress: 0.5, reason: "dlc não pedida" },
      { id: "c", campaign: "base", progress: -1, reason: "" },
    ] },
    new Set(["a", "b", "c"]),
    new Set(["base"] as const)
  );
  assert.deepEqual(items.map((item) => [item.id, item.progress]), [["a", 1], ["c", 0]]);
});
