// Detecta, pelo texto (português e inglês), conquistas que exigem jogar online. Um detector só
// para o Admin, o Sincronizar Steam e o Preparar jogo.
//  - "certain": o texto diz com todas as letras (multijogador, sinalizador SOS, PvP...).
//    Conquista NOVA já entra marcada como online.
//  - "maybe": é provável, mas o texto não garante (cooperativo pode ser local). O Admin confirma.
// O texto nem sempre basta: a decisão final é a marca "Online" de cada conquista.

export type OnlineLevel = "certain" | "maybe";
export type OnlineFinding = { level: OnlineLevel; reason: string };

/** Sem acento, caixa ou pontuação ("Co-op" → "co op"). */
function norm(value: unknown) {
  return typeof value === "string"
    ? value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    : "";
}

/** Dá para fazer sem internet: "multijogador local", "tela dividida", "offline". */
const LOCAL_PLAY = /\b(offline|(?:multijogador|multiplayer|co ?op|cooperativ[oa]|cooperative) local|local (?:multiplayer|co ?op)|tela dividida|split ?screen|couch co ?op|online ou (?:offline|local|solo)|online or (?:offline|local|solo))\b/;

const CERTAIN: [RegExp, string][] = [
  [/\b(on ?line)\b/, "fala em jogar online"],
  [/\b(multi ?jogador(?:es)?|multi ?player)\b/, "é do modo multijogador"],
  [/\b(pvp|jogador contra jogador|player versus player|player vs player)\b/, "é de jogador contra jogador"],
  [/\b(matchmaking|partidas? ranqueadas?|ranked match(?:es)?|lobby)\b/, "depende de partida com outros jogadores"],
  [/\b(outros? jogador(?:es)?|outras? jogadoras?|jogador(?:es)? reais|other players?|another player)\b/, "depende de outros jogadores"],
  [/\b(sinalizador(?:es)? (?:de )?sos|sos flares?)\b/, "usa o sinalizador SOS, que chama outros jogadores"],
  [/\b(cart(?:ao|oes) d[ae] guilda|guild cards?)\b/, "cartões de guilda são trocados com outros jogadores"],
];

const MAYBE: [RegExp, string][] = [
  [/\b(co ?op|cooperativ[oa]s?|cooperative)\b/, "é cooperativo (pode ser só online)"],
  [/\b(servidor(?:es)?|servers?|ranked)\b/, "fala em servidor ou ranque"],
  [/\b(guildas?|guilds?|clas|cla|clans?)\b/, "fala em guilda ou clã"],
  [/\b(com (?:um |uma )?amig[oa]s?|with (?:a )?friends?)\b/, "fala em jogar com amigos"],
  [/\b(ajude|auxilie|aid|help) (?:um|uma|outros?|outras?|a|an|another|other) (?:\w+ ){0,5}?(cacador(?:es)?|hunters?|jogador(?:es)?|players?)\b/, "ajuda outro jogador"],
];

/** "Desbloqueie todas as conquistas": só dá para fazer se nenhuma outra for online. */
const UNLOCK_ALL = /\b(desbloque\w+|obten\w+|conquist\w+|consig\w+|ganh\w+|unlock|earn|obtain|get|collect) (?:tod[ao]s|all)(?: (?:as|os|of|the|outr[ao]s|other|demais))* (?:conquistas|trofeus|achievements|trophies)\b/;

export function onlineFinding(achievement: { title?: unknown; description?: unknown }): OnlineFinding | null {
  const text = `${norm(achievement.title)} | ${norm(achievement.description)}`;
  if (LOCAL_PLAY.test(text)) return null;
  for (const [pattern, reason] of CERTAIN) if (pattern.test(text)) return { level: "certain", reason };
  for (const [pattern, reason] of MAYBE) if (pattern.test(text)) return { level: "maybe", reason };
  return null;
}

type Listed = { id: string; title?: unknown; description?: unknown; isOnline?: boolean; status?: unknown };

/**
 * Conquistas da lista que parecem online e ainda não estão marcadas. Concluída nunca entra: se foi
 * feita, dá para fazer. As de "desbloqueie todas" entram quando outra da lista for online.
 */
export function findUnmarkedOnline(list: Listed[]): Map<string, OnlineFinding> {
  const found = new Map<string, OnlineFinding>();
  for (const item of list) {
    if (item.isOnline || item.status === "completed") continue;
    const finding = onlineFinding(item);
    if (finding) found.set(item.id, finding);
  }
  if (found.size === 0 && !list.some((item) => item.isOnline)) return found;
  for (const item of list) {
    if (item.isOnline || item.status === "completed" || found.has(item.id)) continue;
    if (UNLOCK_ALL.test(norm(item.description))) {
      found.set(item.id, { level: "maybe", reason: "pede todas as conquistas, inclusive as online" });
    }
  }
  return found;
}
