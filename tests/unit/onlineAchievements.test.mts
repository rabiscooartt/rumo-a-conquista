import { test } from "node:test";
import assert from "node:assert/strict";
import { findUnmarkedOnline, onlineFinding } from "../../lib/achievements/online.ts";

const level = (description: string, title = "") => onlineFinding({ title, description })?.level ?? null;

test("Monster Hunter: acha as 6 online e as 2 de 'desbloqueie todas', e só elas", () => {
  const item = (id: string, description: string, status = "locked") => ({ id, title: "", description, status });
  const list = [
    item("0", "Desbloqueie todas as conquistas de Monster Hunter: World."),
    item("13", "Conclua 50 missões de arena."),
    item("44", "Dispare um sinalizador SOS pela primeira vez."),
    item("45", "Responda a um sinalizador SOS e ajude a concluir 10 missões."),
    item("46", "Conclua uma missão via multijogador."),
    item("47", "Conclua 100 missões via multijogador."),
    item("48", "Colete mais de 50 Cartões de Guilda."),
    item("50", "Desbloqueie todas as conquistas de Monster Hunter World: Iceborne."),
    item("79", "Encontre todos os tesouros."),
    item("83", "Ajude no Vaporizador 20 vezes."),
    item("89", "Ajude um caçador de ranque baixo ou elevado em 10 missões como caçador de ranque mestre."),
    item("35", "Obtenha uma coroa em miniatura para muitos monstros no registro de caçada."),
  ];
  assert.deepEqual([...findUnmarkedOnline(list).keys()].sort(), ["0", "44", "45", "46", "47", "48", "50", "89"]);
});

test("certo x provável, em português e inglês", () => {
  assert.equal(level("Win an online match"), "certain");
  assert.equal(level("Defeat another player"), "certain");
  assert.equal(level("Vença uma partida PvP"), "certain");
  assert.equal(level("Complete a fase no modo cooperativo"), "maybe");
  assert.equal(level("Entre para a Guilda dos Ladrões"), "maybe");
});

test("o que dá para fazer sem internet não entra", () => {
  assert.equal(level("Vença no multijogador local"), null);
  assert.equal(level("Win a match online or offline"), null);
  assert.equal(level("Derrote o chefe final"), null);
  assert.equal(level("Ajude um fazendeiro"), null);
});

test("concluída não é sugerida; 'todas' só entra se houver online na lista", () => {
  const all = { id: "all", title: "Fim", description: "Desbloqueie todas as conquistas", status: "locked" };
  assert.equal(findUnmarkedOnline([all]).size, 0);
  assert.equal(findUnmarkedOnline([{ id: "x", description: "Jogue online", status: "completed" }]).size, 0);
  assert.deepEqual([...findUnmarkedOnline([all, { id: "x", description: "", isOnline: true, status: "locked" }]).keys()], ["all"]);
});
