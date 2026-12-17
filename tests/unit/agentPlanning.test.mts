// Aba "Planejar Maestria": prompt sem spoiler só com o nome do jogo e leitura do bloco da resposta.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLANNING_HTML, PLANNING_JS, PLANNING_LOGIC_JS } from "../../agent/src/modules/planning/page.ts";

type Plan = {
  jogo: string; runsObrigatorias: number | null; runsRecomendadas: number | null; tipo: string; save: string; limpeza: boolean | null;
  perdiveis: { existe: boolean | null; quantidade: number | null };
  online: { existe: boolean | null; quantidade: number | null; servidores: string };
  posCampanha: string; verificacao: string; fontes: string[]; observacao: string;
};
const logic = new Function(`${PLANNING_LOGIC_JS}; return { buildPlanningPrompt, parsePlan };`)() as {
  buildPlanningPrompt: (game: string, platform: string, note: string) => string;
  parsePlan: (text: string) => Plan | null;
};

test("prompt: só o nome do jogo, com as regras de zero spoiler e de menos runs", () => {
  const prompt = logic.buildPlanningPrompt("  Hollow Knight ", "", "");
  assert.match(prompt, /"Hollow Knight" na plataforma PC \(Steam\)/);
  for (const rule of ["ZERO SPOILER", "nome de nenhuma conquista", "dificuldade", "MENOR número de runs", "NÃO é outra run", "OBRIGATÓRIO", "Não invente", "```json"]) {
    assert.ok(prompt.includes(rule), rule);
  }
  assert.doesNotMatch(prompt, /metas próprias/, "sem meta, sem a linha");
  assert.doesNotMatch(prompt, /\n\n\n/);
  assert.match(logic.buildPlanningPrompt("Hades", "PS5", "zerar sem morrer"), /PS5[\s\S]*metas próprias do meu projeto.*zerar sem morrer/);
});

test("resposta: lê o último bloco e descarta valores desconhecidos", () => {
  const answer = `Resumo curto.\n\`\`\`json\n{"jogo":"Hollow Knight","runs_obrigatorias":1,"runs_recomendadas":2,"tipo":"run_mais_limpeza","save":"continua",
"limpeza_depois_do_final":true,"perdiveis":{"existe":true,"quantidade":2},"online":{"existe":false,"quantidade":0,"servidores":"nao_se_aplica"},
"pos_campanha":"obrigatorio","verificacao":"verificado","fontes":["Guia da Steam"],"observacao":"Tudo num save."}\n\`\`\``;
  const plan = logic.parsePlan(answer)!;
  assert.equal(plan.runsObrigatorias, 1);
  assert.equal(plan.runsRecomendadas, 2);
  assert.equal(plan.tipo, "run_mais_limpeza");
  assert.deepEqual(plan.perdiveis, { existe: true, quantidade: 2 });
  assert.equal(plan.posCampanha, "obrigatorio");
  assert.deepEqual(plan.fontes, ["Guia da Steam"]);

  const odd = logic.parsePlan(`{"tipo":"talvez","save":"sim","verificacao":"100%","perdiveis":"muitas","runs_obrigatorias":-3}`)!;
  assert.equal(odd.tipo, "incerto");
  assert.equal(odd.save, "incerto");
  assert.equal(odd.verificacao, "pendente", "sem estado válido = pendente");
  assert.deepEqual(odd.perdiveis, { existe: null, quantidade: null });
  assert.equal(odd.runsObrigatorias, null);
  assert.equal(logic.parsePlan("sem bloco nenhum"), null);
});

test("página: três abas, texto sem innerHTML", () => {
  assert.match(PLANNING_HTML, /Marcar conquistas[\s\S]*Captura automática[\s\S]*Planejar Maestria/);
  assert.doesNotMatch(PLANNING_JS, /innerHTML/);
});
