import { test } from "node:test";
import assert from "node:assert/strict";
import { toPageAchievement } from "../../lib/achievements/pageAchievement.ts";
import { countsInVersion } from "../../lib/achievements/version.ts";
import { campaignGroups } from "../../lib/achievements/campaign.ts";

const row = (extra: Record<string, unknown> = {}) =>
  toPageAchievement({ id: "a", title: "A", description: "d", trophy: "🥇", difficulty: "Ouro", status: "completed", isCustom: false, ...extra }, 0);

test("página do jogo: online e DLC chegam à lista (jogo pirata e filtro dependem disso)", () => {
  assert.equal(countsInVersion(row({ isOnline: true }), "unofficial"), false);
  assert.equal(countsInVersion(row(), "unofficial"), true);
  const groups = campaignGroups([row(), row({ dlc: "Iceborne" })], (item) => item.status === "completed");
  assert.deepEqual(groups.map((group) => [group.label, group.done, group.total]), [["Jogo base", 1, 1], ["Iceborne", 1, 1]]);
});

test("página do jogo: secreta aparece; só a escondida no Admin sai", () => {
  assert.equal(row({ isSecret: true }).isHidden, false);
  assert.equal(row({ isHidden: true }).isHidden, true);
  assert.equal(row({ hidden: "oculta" }).isHidden, true);
});

test("página do jogo: EP e link da live chegam; campos antigos continuam iguais", () => {
  const item = row({ episode: "EP 9", liveUrl: "https://youtu.be/x" });
  assert.deepEqual([item.episode, item.liveUrl], ["EP 9", "https://youtu.be/x"]);
  assert.deepEqual([item.difficulty, item.trophy, item.icon, item.status], ["Difícil", "🥇", "🥇", "completed"]);
  const empty = toPageAchievement({ rank: "Prata" }, 2);
  assert.deepEqual([empty.title, empty.id, empty.trophy, empty.difficulty, empty.status, empty.isCustom], ["Conquista 3", "Conquista 3-2", "🥈", "Média", "locked", true]);
});
