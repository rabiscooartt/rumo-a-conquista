// "Sincronizar Steam": leitura da página pública de conquistas e junção com a lista do site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeSteamAchievements, parseSteamCommunityAchievements, steamRanks, type SteamAchievement, type SyncableAchievement } from "../../lib/achievements/steamSync.ts";

const entry = (api: string, name: string, description: string, hidden = false, archived = false) =>
  `{\\"internal_key\\":1,\\"api_name\\":\\"${api}\\",\\"name\\":\\"${name}\\",\\"description\\":\\"${description}\\",\\"hidden\\":${hidden},\\"archived\\":${archived},\\"icon_achieved\\":\\"abc.jpg\\",\\"icon_unachieved\\":\\"x.jpg\\",\\"groupid\\":0}`;

test("lê a página da Steam: nome interno, nome, descrição, secreta e ícone; arquivadas ficam de fora", () => {
  const html = `<script>window.x = "[${entry("Achievement24", "Caçador Burguês", "Tenha 1.000.000 de zennys.")},${entry("A1", "Olá, Novo Mundo!", "Serviços de duas estrelas.", true)},${entry("Old", "Velha", "Saiu.", false, true)}]"</script>`;
  const list = parseSteamCommunityAchievements(html, 582010);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], {
    apiName: "Achievement24",
    name: "Caçador Burguês",
    description: "Tenha 1.000.000 de zennys.",
    hidden: false,
    icon: "https://cdn.fastly.steamstatic.com/steamcommunity/public/images/apps/582010/abc.jpg",
  });
  assert.equal(list[1].hidden, true);
});

test("rank pela raridade: ~15% Ouro, ~35% Prata", () => {
  const ranks = steamRanks(Array.from({ length: 20 }, (_, index) => ({ percent: index + 1 })));
  assert.equal(ranks.filter((rank) => rank === "Ouro").length, 3);
  assert.equal(ranks.filter((rank) => rank === "Prata").length, 7);
  assert.equal(ranks[0], "Ouro");
  assert.equal(ranks[19], "Bronze");
});

test("junta com o site: acha pelo nome interno, pelo nome ou pela descrição usada como título; mantém status e data", () => {
  const base = { difficulty: "Bronze" as const, isSecret: false, isExophase: false };
  const current = [
    { ...base, id: "a", title: "Tenha 1.000.000 de Zennys.", description: "", status: "completed", earnedDate: "2026-08-01" },
    { ...base, id: "b", title: "Qualquer", description: "", status: "locked", externalId: "A2", source: "steam" },
    { ...base, id: "c", title: "Só do site", description: "", status: "locked" },
  ];
  const steam: SteamAchievement[] = [
    { apiName: "Achievement24", name: "Caçador Burguês", description: "Tenha 1.000.000 de zennys.", hidden: false, icon: "i24", percent: 50 },
    { apiName: "A2", name: "Segunda", description: "D2", hidden: true, icon: "i2", percent: 1 },
    { apiName: "A3", name: "Nova", description: "D3", hidden: false, icon: "i3", percent: 90 },
  ];
  const result = mergeSteamAchievements<SyncableAchievement & { earnedDate?: string }>(current, steam, (item, rank) => ({ ...base, id: item.apiName, title: item.name, description: item.description, status: "locked", difficulty: rank }));
  assert.equal(result.updated, 2);
  assert.equal(result.added, 1);
  assert.deepEqual(result.notOnSteam.map((item) => item.id), ["c"]);
  const a = result.achievements.find((item) => item.id === "a")!;
  assert.equal(a.title, "Caçador Burguês");
  assert.equal(a.description, "Tenha 1.000.000 de zennys.");
  assert.equal(a.externalId, "Achievement24");
  assert.equal(a.source, "steam");
  assert.equal(a.status, "completed");
  assert.equal((a as { earnedDate?: string }).earnedDate, "2026-08-01");
  const b = result.achievements.find((item) => item.id === "b")!;
  assert.equal(b.difficulty, "Ouro");
  assert.equal(b.isSecret, true);
  assert.equal(result.achievements.length, 4);
});

test("sobras da lista antiga (\"- DLC\") ficam marcadas para apagar; as criadas à mão não", async () => {
  const { looksLikeOldList } = await import("../../lib/achievements/steamSync.ts");
  assert.equal(looksLikeOldList("Capture uma Criatura Que Produz uma Bela Melodia. - DLC Iceborne"), true);
  assert.equal(looksLikeOldList("Caçada Suprema"), false);
  assert.equal(looksLikeOldList("Evolua uma Arma da Árvore de Rathalos Até Seu Estágio Máximo."), false);
});
