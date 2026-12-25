import { test } from "node:test";
import assert from "node:assert/strict";
import { assignDlcFrom, campaignGroups, dlcToSave, guessFirstDlc, steamOrder } from "../../lib/achievements/campaign.ts";

const item = (n: number, description = "") => ({ id: `a${n}`, title: `T${n}`, description, externalId: `Achievement${n}`, dlc: "" });
const list = [item(10, "Desbloqueie todas de Monster Hunter World: Iceborne."), item(2), item(11), item(1), { ...item(0), id: "minha", externalId: "" }];

test("ordem da Steam pelo número; personalizadas ficam de fora", () => {
  assert.deepEqual(steamOrder(list).map((a) => a.id), ["a1", "a2", "a10", "a11"]);
});

test("ordem da Steam: sem número em todas, vale a ordem da lista", () => {
  const named = [{ ...item(1), externalId: "FIM" }, item(2), item(0)];
  assert.deepEqual(steamOrder(named).map((a) => a.id), ["a1", "a2", "a0"]);
});

test("acha onde a DLC começa e marca dali em diante, sem mudar a ordem nem as personalizadas", () => {
  const first = guessFirstDlc(list, "iceborne");
  assert.equal(first, "a10");
  const next = assignDlcFrom(list, first, "  Iceborne ");
  assert.deepEqual(next.map((a) => a.dlc), ["Iceborne", "", "Iceborne", "", ""]);
  assert.equal(assignDlcFrom(list, "a10", "  "), list);
  assert.equal(guessFirstDlc(list, ""), "");
});

test("contagem por parte; jogo sem DLC não mostra nada", () => {
  const done = (a: { id: string }) => a.id === "a1" || a.id === "a10";
  assert.deepEqual(campaignGroups(list, done), []);
  assert.deepEqual(campaignGroups(assignDlcFrom(list, "a10", "Iceborne"), done).map((g) => [g.label, g.done, g.total]), [
    ["Jogo base", 1, 3],
    ["Iceborne", 1, 2],
  ]);
});

test("salvar: tela sem o campo mantém a DLC gravada; vazio volta para o jogo base", () => {
  assert.equal(dlcToSave({}, { dlc: "Iceborne" }), "Iceborne");
  assert.equal(dlcToSave({ dlc: "" }, { dlc: "Iceborne" }), null);
  assert.equal(dlcToSave({ dlc: " Iceborne " }), "Iceborne");
  assert.equal(dlcToSave({}), null);
});
