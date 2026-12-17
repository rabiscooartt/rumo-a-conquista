// Aba "Planejar Maestria": prompt sem spoiler só com o nome do jogo e leitura do bloco da resposta.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLANNING_HTML, PLANNING_JS, PLANNING_LOGIC_JS } from "../../agent/src/modules/planning/page.ts";

type Item = { certeza: string };
type Plan = {
  jogo: string; resumo: string; verificacao: string; fontes: string[]; observacao: string;
  runs: Item & { obrigatorias: number | null; recomendadas: number | null; tipo: string };
  save: Item & { situacao: string; limpeza: boolean | null };
  perdiveis: Item & { existe: boolean | null; min: number | null; max: number | null };
  online: Item & { existe: boolean | null; min: number | null; max: number | null; servidores: string };
  posCampanha: Item & { situacao: string };
  dlc: Item & { existe: boolean | null; quantidade: number | null; entra: boolean | null };
};
const logic = new Function(`${PLANNING_LOGIC_JS}; return { buildPlanningPrompt, parsePlan };`)() as {
  buildPlanningPrompt: (game: string, platform: string, note: string) => string;
  parsePlan: (text: string) => Plan | null;
};

test("prompt: só o nome do jogo, com as regras de zero spoiler e de menos runs", () => {
  const prompt = logic.buildPlanningPrompt("  Hollow Knight ", "", "");
  assert.match(prompt, /"Hollow Knight" na plataforma PC \(Steam\)/);
  for (const rule of ["ZERO SPOILER", "nome de nenhuma conquista", "dificuldade", "MENOR número de runs", "NÃO é outra run", "OBRIGATÓRIO", "Não invente", "2 ou mais fontes", "FAIXA", "DLC", "resumo", "```json"]) {
    assert.ok(prompt.includes(rule), rule);
  }
  assert.doesNotMatch(prompt, /metas próprias/, "sem meta, sem a linha");
  assert.doesNotMatch(prompt, /\n\n\n/);
  assert.match(logic.buildPlanningPrompt("Hades", "PS5", "zerar sem morrer"), /PS5[\s\S]*metas próprias do meu projeto.*zerar sem morrer/);
});

test("resposta: lê o último bloco, faixas e DLC", () => {
  const C = "confirmado";
  const answer = "Resumo curto.\n```json\n" + JSON.stringify({
    jogo: "Monster Hunter: World", resumo: "Zerar 1 vez e continuar no mesmo save",
    runs: { obrigatorias: 1, recomendadas: 1, tipo: "run_mais_limpeza", certeza: C },
    save: { situacao: "continua", limpeza_depois_do_final: true, certeza: C },
    perdiveis: { existe: false, min: 0, max: 0, certeza: C },
    online: { existe: true, min: 6, max: 6, servidores: "ativos", certeza: C },
    pos_campanha: { situacao: "obrigatorio", certeza: C },
    dlc: { existe: true, quantidade: 30, entra_no_100: true, certeza: C },
    verificacao: "verificado", fontes: ["Guia da Steam", "TrueAchievements"], observacao: "",
  }) + "\n```";
  const plan = logic.parsePlan(answer)!;
  assert.equal(plan.resumo, "Zerar 1 vez e continuar no mesmo save");
  assert.equal(plan.runs.tipo, "run_mais_limpeza");
  assert.deepEqual([plan.online.min, plan.online.max], [6, 6]);
  assert.deepEqual([plan.dlc.quantidade, plan.dlc.entra], [30, true]);
  assert.equal(plan.verificacao, "verificado", "tudo confirmado e com fontes");
  assert.equal(logic.parsePlan("sem bloco nenhum"), null);
});

test("resposta: corrige contradições e não deixa a IA se dar o selo de verificado", () => {
  // O caso do Crisol: save incerto com limpeza "sim", runs incertas mas 2 recomendadas, perdíveis divergentes.
  const plan = logic.parsePlan(JSON.stringify({
    runs: { obrigatorias: null, recomendadas: 2, tipo: "incerto", certeza: "confirmado" },
    save: { situacao: "incerto", limpeza_depois_do_final: true, certeza: "confirmado" },
    perdiveis: { existe: true, min: 23, max: 20, certeza: "a_confirmar" },
    online: { existe: false, certeza: "confirmado" },
    pos_campanha: { situacao: "nao_ha" },
    dlc: {},
    verificacao: "verificado", fontes: ["Um guia"],
  }))!;
  assert.equal(plan.save.limpeza, null, "save incerto não tem limpeza");
  assert.equal(plan.save.certeza, "a_confirmar");
  assert.equal(plan.runs.certeza, "a_confirmar");
  assert.equal(plan.runs.recomendadas, 2, "o recomendado não se perde");
  assert.deepEqual([plan.perdiveis.min, plan.perdiveis.max], [20, 23], "faixa em ordem");
  assert.equal(plan.posCampanha.certeza, "a_confirmar", "sem certeza = a confirmar");
  assert.equal(plan.dlc.existe, null);
  assert.equal(plan.verificacao, "em_analise", "com item a confirmar não é verificado");
  assert.equal(logic.parsePlan(JSON.stringify({ verificacao: "verificado", fontes: [] }))!.verificacao, "pendente", "sem fontes = pendente");
  const odd = logic.parsePlan(JSON.stringify({ runs: { tipo: "talvez", obrigatorias: -3 }, save: "sim", perdiveis: "muitas" }))!;
  assert.equal(odd.runs.tipo, "incerto");
  assert.equal(odd.runs.obrigatorias, null);
  assert.equal(odd.save.situacao, "incerto");
  assert.equal(odd.perdiveis.existe, null);
});

test("página: três abas, texto sem innerHTML", () => {
  assert.match(PLANNING_HTML, /Marcar conquistas[\s\S]*Captura automática[\s\S]*Planejar Maestria/);
  assert.doesNotMatch(PLANNING_JS, /innerHTML/);
});

test("runs: o tipo descreve o obrigatório e a expansão no mesmo save não é outra run", () => {
  const prompt = logic.buildPlanningPrompt("Monster Hunter: World", "", "");
  assert.match(prompt, /expansão ou DLC jogada em sequência no MESMO save também NÃO é outra run/);
  assert.match(prompt, /"resumo" tem que bater com runs\.obrigatorias/);
  // O caso do Crisol: 1 obrigatória classificada como "duas campanhas".
  const crisol = logic.parsePlan(JSON.stringify({ runs: { obrigatorias: 1, recomendadas: 2, tipo: "duas_campanhas" }, save: { situacao: "continua_com_limite" } }))!;
  assert.equal(crisol.runs.tipo, "uma_run");
  assert.equal(crisol.runs.recomendadas, 2);
  const sem = logic.parsePlan(JSON.stringify({ runs: { obrigatorias: 1, tipo: "varias_runs" }, save: { situacao: "continua", limpeza_depois_do_final: true } }))!;
  assert.equal(sem.runs.tipo, "run_mais_limpeza", "com limpeza no mesmo save");
  assert.equal(sem.runs.recomendadas, 2, "o 2 do tipo vira recomendado");
  const duas = logic.parsePlan(JSON.stringify({ runs: { obrigatorias: 2, tipo: "uma_run" } }))!;
  assert.equal(duas.runs.tipo, "duas_campanhas");
});
