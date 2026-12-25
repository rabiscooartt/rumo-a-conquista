// Jogo base e DLC na mesma lista de conquistas. Cada conquista guarda o nome da DLC dela
// (achievements.dlc); vazio = jogo base. O jogo continua com um total e uma Maestria só: a
// separação serve para filtrar a lista.

type WithDlc = { dlc?: unknown };

export const BASE_CAMPAIGN = "";
const MAX_NAME = 60;

/** Nome da DLC da conquista; "" quando é do jogo base. */
export function dlcOf(achievement: WithDlc): string {
  return typeof achievement.dlc === "string" ? achievement.dlc.trim().replace(/\s+/g, " ").slice(0, MAX_NAME) : BASE_CAMPAIGN;
}

/** Valor gravado no banco. Sem o campo no payload (outras telas), mantém o que já estava. */
export function dlcToSave(incoming: WithDlc, existing?: WithDlc | null): string | null {
  return (typeof incoming.dlc === "string" ? dlcOf(incoming) : dlcOf(existing ?? {})) || null;
}

export type CampaignGroup = { key: string; label: string; done: number; total: number };

/** Jogo base e cada DLC, com feitas/total. Vazio quando o jogo não tem DLC separada. */
export function campaignGroups<T extends WithDlc>(list: T[], isDone: (item: T) => boolean): CampaignGroup[] {
  const groups = new Map<string, CampaignGroup>([[BASE_CAMPAIGN, { key: BASE_CAMPAIGN, label: "Jogo base", done: 0, total: 0 }]]);
  for (const item of list) {
    const key = dlcOf(item);
    const group = groups.get(key) ?? { key, label: key, done: 0, total: 0 };
    group.total += 1;
    if (isDone(item)) group.done += 1;
    groups.set(key, group);
  }
  return groups.size > 1 ? [...groups.values()].filter((group) => group.total > 0) : [];
}

type SteamOrdered = WithDlc & { id: string; title: string; description?: string; externalId?: string };

/** Conquistas da Steam na ordem dela (a DLC vem depois do jogo base), seja qual for a ordem no site. */
export function steamOrder<T extends SteamOrdered>(list: T[]): T[] {
  const linked = list.filter((item) => item.externalId?.trim());
  const position = (item: T) => Number(/(\d+)$/.exec(item.externalId ?? "")?.[1] ?? Number.NaN);
  const numbers = linked.map(position);
  // Só vale o número do nome interno quando todas têm um e nenhum se repete.
  if (numbers.some(Number.isNaN) || new Set(numbers).size !== numbers.length) return linked;
  return [...linked].sort((a, b) => position(a) - position(b));
}

/** Primeira conquista que cita a DLC pelo nome: palpite de onde ela começa (o Admin confere). */
export function guessFirstDlc<T extends SteamOrdered>(list: T[], name: string): string {
  const wanted = name.trim().toLowerCase();
  if (wanted.length < 3) return "";
  return steamOrder(list).find((item) => `${item.title} ${item.description ?? ""}`.toLowerCase().includes(wanted))?.id ?? "";
}

/** Da conquista escolhida em diante (na ordem da Steam), tudo é da DLC. O resto não muda. */
export function assignDlcFrom<T extends SteamOrdered>(list: T[], firstId: string, name: string): T[] {
  const ordered = steamOrder(list);
  const start = ordered.findIndex((item) => item.id === firstId);
  const dlc = dlcOf({ dlc: name });
  if (start < 0 || !dlc) return list;
  const ids = new Set(ordered.slice(start).map((item) => item.id));
  return list.map((item) => (ids.has(item.id) ? { ...item, dlc } : item));
}
