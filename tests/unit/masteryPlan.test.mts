import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeMasteryPlan, parseMasteryPlanAnswer, readMasteryPlan, masteryPlanPrompt } from "../../lib/achievements/masteryPlan.ts";

test("lê a resposta do ChatGPT com texto e cerca json", () => {
  const answer = 'Aqui está:\n```json\n{ "runs": 2, "sameSave": "não", "newCampaign": true, "postCampaign": "Área extra", "missable": ["A"], "sources": [{"label":"Guia","url":"https://x.com/g"}, {"url":"javascript:alert(1)"}] }\n```\nBoa sorte';
  const plan = parseMasteryPlanAnswer(answer, "2026-12-17");
  assert.ok(plan);
  assert.equal(plan.runs, 2);
  assert.equal(plan.sameSave, false);
  assert.equal(plan.newCampaign, true);
  assert.deepEqual(plan.sources, [{ label: "Guia", url: "https://x.com/g" }]);
  assert.deepEqual(plan.missable, ["A"]);
  assert.equal(plan.updatedAt, "2026-12-17");
});

test("resposta sem JSON ou vazia: null", () => {
  assert.equal(parseMasteryPlanAnswer("não sei", "2026-12-17"), null);
  assert.equal(normalizeMasteryPlan({ runs: 0, sources: [] }), null);
});

test("lê do review e limita runs", () => {
  assert.equal(readMasteryPlan({ __masteryPlan: { runs: 99, notes: "x" } })?.runs, null);
  assert.equal(readMasteryPlan({ __masteryPlan: { runs: 3 } })?.runs, 3);
  assert.equal(readMasteryPlan(null), null);
});

test("prompt leva o nome do jogo e as conquistas", () => {
  const prompt = masteryPlanPrompt({ title: "Jogo", achievements: [{ title: "Fim", description: "Termine" }] });
  assert.match(prompt, /"Jogo"/);
  assert.match(prompt, /- Fim: Termine/);
});
