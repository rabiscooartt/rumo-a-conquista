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

test("prompt para o ChatGPT: lista numerada e o formato da resposta", async () => {
  const { buildProbablePrompt } = await import("../../lib/achievements/probable.ts");
  const prompt = buildProbablePrompt("Jogo X", true, true, "Expansão", [
    { id: "a", title: "Começo", description: "Conclua o prólogo." },
    { id: "b", title: "Fim", description: "" },
  ]);
  assert.match(prompt, /campanha principal do jogo base e a campanha da DLC "Expansão" de Jogo X/);
  assert.match(prompt, /PASSO 1 — INVESTIGUE A CAMPANHA/);
  assert.match(prompt, /"confianca":"muito_alta"/);
  assert.match(prompt, /não é a porcentagem de jogadores/);
  assert.match(prompt, /guia\/roadmap de troféus/);
  assert.match(prompt, /PARECEM de coleção/);
  assert.match(prompt, /1\. Começo — Conclua o prólogo\.\n2\. Fim$/);
});

test("resposta colada: acha o JSON no meio do texto e troca o número pelo id", async () => {
  const { parseProbableAnswer } = await import("../../lib/achievements/probable.ts");
  const list = [{ id: "a", title: "A", description: "" }, { id: "b", title: "B", description: "" }, { id: "c", title: "C", description: "" }];
  const text = 'Claro! Aqui está:\n```json\n{"itens":[{"n":3,"campanha":"base","ponto":0.9,"motivo":"final"},{"n":1,"campanha":"dlc","ponto":0.2,"motivo":"dlc"},{"n":9,"campanha":"base","ponto":0.1,"motivo":"fora da lista"}]}\n```';
  assert.deepEqual(parseProbableAnswer(text, list, new Set(["base"] as const))?.map((item) => [item.id, item.progress]), [["c", 0.9]]);
  assert.equal(parseProbableAnswer("sem json aqui", list, new Set(["base"] as const)), null);
});

test("resposta com a progressão em texto antes: vale o bloco json; confiança e evidência lidas", async () => {
  const { parseProbableAnswer } = await import("../../lib/achievements/probable.ts");
  const list = ["a", "b", "c", "d"].map((id) => ({ id, title: id.toUpperCase(), description: "" }));
  const text = [
    "Progressão: prólogo {tutorial} → capítulo 1 → chefe final.",
    "```json",
    '{"itens":[{"n":1,"campanha":"base","ponto":0.1,"confianca":"muito_alta","motivo":"capítulo 1","evidencia":"missão principal"},',
    '{"n":2,"campanha":"base","ponto":0.5,"confianca":"Alta","motivo":"comum","evidencia":"não exigida"},',
    '{"n":3,"campanha":"base","ponto":0.6,"confianca":"talvez","motivo":"?","evidencia":""},',
    '{"n":4,"campanha":"dlc","ponto":1,"confianca":"MUITO ALTA","motivo":"final da DLC","evidencia":"última missão"}]}',
    "```",
  ].join("\n");
  const items = parseProbableAnswer(text, list, new Set(["base", "dlc"] as const)) ?? [];
  assert.deepEqual(items.map((item) => [item.id, item.campaign, item.confidence]), [["a", "base", "muito_alta"], ["b", "base", "alta"], ["c", "base", "incerta"], ["d", "dlc", "muito_alta"]]);
  assert.equal(items[0].evidence, "missão principal");
  // Jogo com DLC narrativa, mas só a DLC zerada: nada do jogo base entra.
  assert.deepEqual(parseProbableAnswer(text, list, new Set(["dlc"] as const))?.map((item) => item.id), ["d"]);
});

test("resposta no formato antigo, sem confiança: entra como incerta (não marcada)", async () => {
  const { parseProbableAnswer } = await import("../../lib/achievements/probable.ts");
  const items = parseProbableAnswer('{"itens":[{"n":1,"campanha":"base","ponto":0.2,"motivo":"x"}]}', [{ id: "a", title: "A", description: "" }], new Set(["base"] as const));
  assert.equal(items?.[0].confidence, "incerta");
});
