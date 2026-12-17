import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeMasteryPlan, parseMasteryPlanAnswer } from "../../lib/achievements/masteryPlan.ts";

const full = {
  jogo: "Jogo", resumo: "Uma run.",
  runs: { obrigatorias: 1, recomendadas: 2, tipo: "run_mais_limpeza", certeza: "confirmado" },
  save: { situacao: "continua", limpeza_depois_do_final: true, certeza: "confirmado" },
  perdiveis: { existe: true, min: 2, max: 4, certeza: "a_confirmar" },
  online: { existe: false, min: 0, max: 0, servidores: "nao_se_aplica", certeza: "confirmado" },
  pos_campanha: { situacao: "opcional", certeza: "confirmado" },
  dlc: { existe: true, quantidade: 1, entra_no_100: false, certeza: "confirmado" },
  verificacao: "verificado", fontes: ["PowerPyx"], observacao: "ok",
};

test("plano completo passa igual", () => {
  assert.deepEqual(normalizeMasteryPlan(full), full);
});

test("valores fora da lista viram incerto/null; texto e listas limitados", () => {
  const plan = normalizeMasteryPlan({ runs: { tipo: "três", obrigatorias: -1, certeza: "talvez" }, online: { servidores: "x", min: "3" }, verificacao: "?", fontes: ["a", 3, ""] });
  assert.ok(plan);
  assert.equal(plan.runs.tipo, "incerto");
  assert.equal(plan.runs.obrigatorias, null);
  assert.equal(plan.runs.certeza, "a_confirmar");
  assert.equal(plan.online.servidores, "incerto");
  assert.equal(plan.online.min, 3);
  assert.equal(plan.verificacao, "pendente");
  assert.deepEqual(plan.fontes, ["a"]);
  assert.equal(normalizeMasteryPlan("x"), null);
  assert.equal(normalizeMasteryPlan([]), null);
});

test("lê resposta colada com cerca json", () => {
  const plan = parseMasteryPlanAnswer("Segue:\n```json\n" + JSON.stringify(full) + "\n```");
  assert.equal(plan?.runs.recomendadas, 2);
  assert.equal(parseMasteryPlanAnswer("sem json"), null);
});

import { handleAgentMasteryPlanGet, handleAgentMasteryPlanPost, type MasteryPlanStore, type StoredMasteryPlan } from "../../lib/agentSync/masteryPlan.ts";

const TOKEN = "t".repeat(40);
function memoryStore() {
  const data = new Map<string, StoredMasteryPlan>();
  const store: MasteryPlanStore = {
    async gameExists(slug) { return slug === "jogo"; },
    async read(slug) { return data.get(slug) ?? null; },
    async write(slug, plan, source) { const saved = { plan, source, updatedAt: "2026-12-17T10:00:00.000Z" }; data.set(slug, saved); return saved; },
  };
  return store;
}
const req = (method: string, url: string, body?: unknown, token = TOKEN) =>
  new Request(url, { method, headers: { authorization: `Bearer ${token}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

test("programa: salva e lê o plano; sem plano devolve null", async () => {
  const store = memoryStore();
  const deps = { store, expectedToken: TOKEN };
  const empty = await (await handleAgentMasteryPlanGet(req("GET", "http://x/api/agent/mastery-plan?gameSlug=jogo"), deps)).json();
  assert.equal(empty.plan, null);
  const saved = await handleAgentMasteryPlanPost(req("POST", "http://x/api/agent/mastery-plan", { gameSlug: "jogo", plan: full }), deps);
  assert.equal(saved.status, 200);
  const read = await (await handleAgentMasteryPlanGet(req("GET", "http://x/api/agent/mastery-plan?gameSlug=jogo"), deps)).json();
  assert.deepEqual(read.plan, full);
  assert.equal(read.source, "agent");
  assert.equal(read.updatedAt, "2026-12-17T10:00:00.000Z");
});

test("programa: token, jogo desconhecido e plano inválido", async () => {
  const deps = { store: memoryStore(), expectedToken: TOKEN };
  assert.equal((await handleAgentMasteryPlanGet(req("GET", "http://x/?gameSlug=jogo", undefined, "x".repeat(40)), deps)).status, 401);
  assert.equal((await handleAgentMasteryPlanGet(req("GET", "http://x/?gameSlug=outro"), deps)).status, 422);
  assert.equal((await handleAgentMasteryPlanPost(req("POST", "http://x/", { gameSlug: "jogo", plan: "texto" }), deps)).status, 400);
  assert.equal((await handleAgentMasteryPlanPost(req("POST", "http://x/", { gameSlug: "outro", plan: full }), deps)).status, 422);
});
