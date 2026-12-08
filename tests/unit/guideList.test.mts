// Lista colada de um guia (perdíveis): extração dos nomes e correspondência com as conquistas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchGuideList, parseGuideList } from "../../lib/achievements/guideList.ts";

test("extrai os nomes de uma resposta típica do ChatGPT", () => {
  const text = [
    "Conquistas perdíveis de Monster Hunter World:",
    "",
    "1. **Caçador Lendário** – some se você avançar para o capítulo 5",
    "2) Amigo dos Felynes: fale com todos antes do fim",
    "- “Pesquisador Dedicado” (só antes do final)",
    "• Tenha 1.000.000 de Zennys.",
    "3. caçador lendário",
  ].join("\n");
  assert.deepEqual(parseGuideList(text), [
    "Caçador Lendário",
    "Amigo dos Felynes",
    "Pesquisador Dedicado",
    "Tenha 1.000.000 de Zennys.",
  ]);
});

test("corresponde pelo nome exato, sem acento nem caixa, e por nome parcial único", () => {
  const achievements = [
    { id: "a", title: "Caçador Lendário" },
    { id: "b", title: "Amigo dos Felynes" },
    { id: "c", title: "Pesquisador Dedicado da Guilda" },
    { id: "d", title: "Tenha 1.000.000 de Zennys." },
  ];
  const result = matchGuideList(["cacador lendario", "Pesquisador Dedicado", "Tenha 1000000 de Zennys", "Conquista Inventada"], achievements);
  assert.deepEqual(
    result.matches.map((m) => [m.line, m.achievement.id, m.kind]),
    [
      ["cacador lendario", "a", "exact"],
      ["Pesquisador Dedicado", "c", "partial"],
      ["Tenha 1000000 de Zennys", "d", "exact"],
    ]
  );
  assert.deepEqual(result.unmatched, ["Conquista Inventada"]);
});

test("nome ambíguo ou curto demais não é marcado: vai para a lista de não encontrados", () => {
  const achievements = [
    { id: "a", title: "Mestre da Espada Longa" },
    { id: "b", title: "Mestre da Espada Dupla" },
    { id: "c", title: "Fim" },
  ];
  const result = matchGuideList(["Mestre da Espada", "Fi"], achievements);
  assert.equal(result.matches.length, 0);
  assert.deepEqual(result.unmatched, ["Mestre da Espada", "Fi"]);
});

test("a mesma conquista não é usada duas vezes", () => {
  const achievements = [{ id: "a", title: "Caçador Lendário" }];
  const result = matchGuideList(["Caçador Lendário", "Caçador Lendário de Elite"], achievements);
  assert.equal(result.matches.length, 1);
  assert.deepEqual(result.unmatched, ["Caçador Lendário de Elite"]);
});
