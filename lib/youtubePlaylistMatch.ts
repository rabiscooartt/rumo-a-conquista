/** Escolhe, entre as playlists do canal, a que tem o nome do jogo (sem acento, pontuação ou caixa). */
export type ChannelPlaylist = { id: string; title: string };

function words(value: string) {
  return value
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

export function findPlaylistForGame(gameTitle: string, playlists: ChannelPlaylist[]) {
  const wanted = words(gameTitle);
  if (wanted.length === 0) return null;
  let best: { playlist: ChannelPlaylist; extra: number } | null = null;
  for (const playlist of playlists) {
    const have = words(playlist.title);
    if (!playlist.id || !wanted.every((word) => have.includes(word))) continue;
    const extra = have.length - wanted.length;
    if (!best || extra < best.extra) best = { playlist, extra };
  }
  return best ? `https://www.youtube.com/playlist?list=${best.playlist.id}` : null;
}
