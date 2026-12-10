// "Sincronizar Steam": lista oficial de conquistas de um jogo na Steam, sem chave da API.
//
// A página pública de conquistas (steamcommunity.com/stats/<appid>/achievements?l=brazilian) traz,
// num JSON embutido, o nome interno (api_name), o nome e a descrição em português (inclusive das
// secretas) e o ícone. A raridade vem de GetGlobalAchievementPercentagesForApp, que também não
// pede chave. Puro: a rota busca as páginas; o Admin confere e salva.
import { similarityScore } from "./similarity.ts";

export type SteamAchievement = {
  apiName: string;
  name: string;
  description: string;
  hidden: boolean;
  icon: string;
  /** Porcentagem global de jogadores que têm a conquista (null quando a Steam não informa). */
  percent: number | null;
};

export type SteamRank = "Bronze" | "Prata" | "Ouro";

const ENTRY =
  /\{"internal_key":\d+,"api_name":"((?:[^"\\]|\\.)*)","name":"((?:[^"\\]|\\.)*)","description":"((?:[^"\\]|\\.)*)","hidden":(true|false),"archived":(true|false),"icon_achieved":"((?:[^"\\]|\\.)*)"/g;

function unescapeJson(value: string) {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return value;
  }
}

/** Conquistas da página pública da Steam (arquivadas ficam de fora). */
export function parseSteamCommunityAchievements(html: string, appId: string | number): Omit<SteamAchievement, "percent">[] {
  // O JSON vem dentro de uma string: as aspas aparecem como \".
  const text = html.includes('\\"api_name\\"') ? html.replace(/\\\\/g, "\u0000").replace(/\\"/g, '"').replace(/\u0000/g, "\\") : html;
  const list: Omit<SteamAchievement, "percent">[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(ENTRY)) {
    const apiName = unescapeJson(match[1]).trim();
    if (!apiName || seen.has(apiName) || match[5] === "true") continue;
    seen.add(apiName);
    const icon = unescapeJson(match[6]).trim();
    list.push({
      apiName,
      name: unescapeJson(match[2]).trim(),
      description: unescapeJson(match[3]).trim(),
      hidden: match[4] === "true",
      icon: icon ? (/^https?:\/\//.test(icon) ? icon : `https://cdn.fastly.steamstatic.com/steamcommunity/public/images/apps/${appId}/${icon}`) : "",
    });
  }
  return list;
}

/** Ranks do Rumo à Conquista pela raridade dentro do próprio jogo: ~15% Ouro, ~35% Prata, o resto Bronze. */
export function steamRanks(achievements: Array<{ percent: number | null }>): SteamRank[] {
  const total = achievements.length;
  const ranks: SteamRank[] = Array.from({ length: total }, () => "Bronze");
  if (total === 0) return ranks;
  const ordered = achievements
    .map((item, index) => ({ index, percent: typeof item.percent === "number" ? item.percent : Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.percent - b.percent || a.index - b.index);
  const gold = Math.min(total, Math.max(1, Math.round(total * 0.15)));
  const silver = Math.min(total - gold, Math.max(0, Math.round(total * 0.35)));
  ordered.forEach((item, position) => {
    if (position < gold) ranks[item.index] = "Ouro";
    else if (position < gold + silver) ranks[item.index] = "Prata";
  });
  return ranks;
}

/** Tira o sufixo de listas antigas ("... - DLC Iceborne") antes de comparar. */
function clean(value: unknown) {
  // "Rank" e "ranque" são a mesma palavra em traduções diferentes.
  return String(value ?? "").replace(/\s+[-–—]\s*DLC\b.*$/i, "").replace(/\brank\b/gi, "ranque").trim();
}

function key(value: unknown) {
  return clean(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

export type SyncableAchievement = {
  id: string;
  title: string;
  description: string;
  difficulty: SteamRank;
  status: string;
  externalId?: string;
  source?: string;
  officialImage?: string;
  isSecret: boolean;
  isExophase: boolean;
  isCustom?: boolean;
};

/** Sobra de lista antiga do Exophase (ex.: "... - DLC Iceborne"): candidata a apagar após sincronizar. */
export function looksLikeOldList(title: string) {
  return /\s[-–—]\s*DLC\b/i.test(title);
}

export type SteamSyncResult<T> = {
  achievements: T[];
  updated: number;
  added: number;
  /** Conquistas do site que não estão na Steam (ficam como estão; o Admin decide). */
  notOnSteam: T[];
  /** Pares achados só pela semelhança do texto: o Admin confere e pode recusar. */
  similar: Array<{ pairKey: string; before: string; after: string; description: string }>;
};

/** Chave de um par conquista do site × conquista da Steam (para recusar um par parecido). */
export function steamPairKey(itemId: string, apiName: string) {
  return `${itemId}|${apiName}`;
}

/**
 * Junta a lista da Steam com as conquistas do jogo no site. Cada conquista da Steam procura a do
 * site pelo nome interno, depois pelo nome, depois pela descrição (listas antigas usavam a
 * descrição como título) e, por fim, pela semelhança do texto (outra tradução). Achou: atualiza
 * nome, descrição, rank, ícone e o vínculo com a Steam,
 * mantendo status, data, imagem e marcações (online, perdível...). Não achou: entra bloqueada.
 */
export function mergeSteamAchievements<T extends SyncableAchievement>(
  current: T[],
  steam: SteamAchievement[],
  create: (item: SteamAchievement, rank: SteamRank) => T,
  rejected: ReadonlySet<string> = new Set()
): SteamSyncResult<T> {
  const ranks = steamRanks(steam);
  const used = new Set<T>();
  const find = (test: (item: T) => boolean) => current.find((item) => !used.has(item) && test(item));
  const result = new Map<T, T>();
  const added: T[] = [];
  const pending: number[] = [];
  const similar: SteamSyncResult<T>["similar"] = [];

  const apply = (match: T, entry: SteamAchievement, index: number) => {
    used.add(match);
    result.set(match, {
      ...match,
      title: entry.name || match.title,
      // A Steam às vezes corta a descrição (ex.: aspas): curta demais, fica a do site.
      description: entry.description.length >= 12 ? entry.description : match.description || clean(match.title) || entry.description,
      difficulty: ranks[index],
      externalId: entry.apiName,
      source: "steam",
      officialImage: entry.icon || match.officialImage,
      isSecret: entry.hidden || match.isSecret,
      isExophase: true,
      // Veio da Steam: deixa de ser "criada por você".
      isCustom: false,
    });
  };

  steam.forEach((entry, index) => {
    const name = key(entry.name);
    const description = key(entry.description);
    const match =
      find((item) => item.externalId === entry.apiName && (item.source ?? "steam") === "steam") ??
      (name ? find((item) => key(item.title) === name) : undefined) ??
      (description ? find((item) => key(item.title) === description) : undefined) ??
      (description ? find((item) => key(item.description) === description) : undefined);
    if (match) apply(match, entry, index);
    else pending.push(index);
  });

  // Semelhança: os pares mais parecidos primeiro, cada um usado uma vez (nota mínima 0,4).
  const pairs: Array<{ index: number; item: T; score: number }> = [];
  for (const index of pending) {
    const entry = steam[index];
    for (const item of current) {
      if (used.has(item)) continue;
      const site = clean(item.title) + " " + clean(item.description);
      const score = Math.max(similarityScore(entry.description, site), similarityScore(entry.name, site), similarityScore(entry.name + " " + entry.description, site));
      if (score >= 0.4 && !rejected.has(steamPairKey(item.id, entry.apiName))) pairs.push({ index, item, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const done = new Set<number>();
  for (const pair of pairs) {
    if (done.has(pair.index) || used.has(pair.item)) continue;
    done.add(pair.index);
    const entry = steam[pair.index];
    similar.push({ pairKey: steamPairKey(pair.item.id, entry.apiName), before: clean(pair.item.title), after: entry.name, description: entry.description });
    apply(pair.item, entry, pair.index);
  }
  for (const index of pending) if (!done.has(index)) added.push(create(steam[index], ranks[index]));

  return {
    achievements: [...current.map((item) => result.get(item) ?? item), ...added],
    updated: result.size,
    added: added.length,
    notOnSteam: current.filter((item) => !used.has(item)),
    similar,
  };
}
