// Conquistas parecidas: a anotação encontra a conquista que já existe com o mesmo sentido.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSimilarAchievements, similarityScore } from "../../lib/achievements/similarity.ts";

const achievements = [
  { id: "1", title: "Caçador Lendário", description: "Derrote o Nergigante em dificuldade alta" },
  { id: "2", title: "Pescador", description: "Pesque todos os peixes" },
  { id: "3", title: "Ferreiro", description: "Forje uma arma de raridade 8" },
];

test("acha a conquista com o mesmo sentido da anotação", () => {
  const found = findSimilarAchievements("derrotei o nergigante", achievements);
  assert.equal(found[0]?.achievement.id, "1");
});

test("ignora acentos, maiúsculas e plural", () => {
  assert.ok(similarityScore("PESQUEI todos os PEIXES", "Pesque todos os peixe") > 0.35);
});

test("anotação sem relação não sugere nada", () => {
  assert.deepEqual(findSimilarAchievements("terminei a história no modo normal", achievements), []);
  assert.deepEqual(findSimilarAchievements("   ", achievements), []);
});

test("devolve no máximo três, da mais parecida para a menos", () => {
  const many = Array.from({ length: 5 }, (_, index) => ({ title: "Pesque peixes " + index, description: "" }));
  const found = findSimilarAchievements("pesque peixes", many);
  assert.equal(found.length, 3);
  assert.ok(found[0].score >= found[2].score);
});

test("colar concluídas: nome exato, parecido e pela descrição; o resto fica de fora", async () => {
  const { matchCompletedList, parseGuideList } = await import("../../lib/achievements/guideList.ts");
  const list = [
    { title: "Tenha 1.000.000 de Zennys", description: "Junte um milhão de zenny." },
    { title: "Caçador Novato", description: "Complete a primeira missão." },
    { title: "Mestre do Arco", description: "Derrote 50 monstros grandes usando o arco." },
  ];
  const result = matchCompletedList(parseGuideList("1. Tenha 1.000.000 de Zennys\n2. cacador novato\n3. derrotei 50 monstros com arco\n4. Pescador lendário"), list);
  assert.deepEqual(result.matches.map((m) => [m.achievement.title, m.kind]), [
    ["Tenha 1.000.000 de Zennys", "exact"],
    ["Caçador Novato", "exact"],
    ["Mestre do Arco", "similar"],
  ]);
  assert.deepEqual(result.unmatched, ["Pescador lendário"]);
});
