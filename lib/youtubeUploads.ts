import "server-only";

import type { ChannelVideo } from "@/lib/achievements/liveEpisodes";
import type { ChannelPlaylist } from "@/lib/youtubePlaylistMatch";

// Vídeos e lives do canal do site (playlist automática de uploads), para numerar os EPs da
// Jornada de Estreia pelos títulos das lives. Até MAX_PAGES páginas de 50 (as mais recentes),
// com cache de 1 hora do Next: poucas unidades da cota do YouTube por hora.
const SITE_CHANNEL_HANDLE = "@orabiisco";
const MAX_PAGES = 8;
const CACHE_SECONDS = 3600;

type ChannelsResponse = { items?: Array<{ contentDetails?: { relatedPlaylists?: { uploads?: string } } }> };
type PlaylistItemsResponse = {
  nextPageToken?: string;
  items?: Array<{ snippet?: { title?: string; publishedAt?: string; resourceId?: { videoId?: string } } }>;
};

function apiUrl(resource: string, params: Record<string, string>) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

async function read<T>(url: URL, fresh = false): Promise<T> {
  const response = await fetch(url.toString(), fresh ? { cache: "no-store" } : { next: { revalidate: CACHE_SECONDS } });
  if (!response.ok) throw new Error(`YouTube respondeu ${response.status}`);
  return (await response.json()) as T;
}

type VideosResponse = { items?: Array<{ id?: string; liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string } }> };

/** Uma página de uploads com o horário real das lives (a data de publicação pode ser do dia seguinte). */
async function uploadsPage(uploads: string, key: string, pageToken: string, fresh: boolean) {
  const data = await read<PlaylistItemsResponse>(
    apiUrl("playlistItems", { part: "snippet", playlistId: uploads, maxResults: "50", key, ...(pageToken ? { pageToken } : {}) }),
    fresh
  );
  const videos: ChannelVideo[] = [];
  for (const item of data.items ?? []) {
    const id = item.snippet?.resourceId?.videoId;
    if (id) videos.push({ id, title: item.snippet?.title ?? "", publishedAt: item.snippet?.publishedAt ?? "" });
  }
  if (videos.length) {
    const details = await read<VideosResponse>(
      apiUrl("videos", { part: "liveStreamingDetails", id: videos.map((video) => video.id).join(","), maxResults: "50", key }),
      fresh
    );
    const times = new Map((details.items ?? []).map((item) => [item.id, item.liveStreamingDetails]));
    for (const video of videos) {
      video.startedAt = times.get(video.id)?.actualStartTime;
      video.endedAt = times.get(video.id)?.actualEndTime;
    }
  }
  return { videos, nextPageToken: data.nextPageToken ?? "" };
}

/** Vídeos do canal, do mais novo para o mais antigo. Lança erro se o YouTube não responder. */
export async function loadChannelUploads(): Promise<ChannelVideo[]> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error("YOUTUBE_API_KEY não configurada");
  const channel = await read<ChannelsResponse>(apiUrl("channels", { part: "contentDetails", forHandle: SITE_CHANNEL_HANDLE, key }));
  const uploads = channel.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new Error("Playlist de uploads do canal não encontrada");

  // As mais recentes vêm sempre na hora: a cópia guardada pode não ter a live de ontem.
  const byId = new Map((await uploadsPage(uploads, key, "", true)).videos.map((video) => [video.id, video]));
  let pageToken = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { videos, nextPageToken } = await uploadsPage(uploads, key, pageToken, false);
    for (const video of videos) if (!byId.has(video.id)) byId.set(video.id, video);
    if (!nextPageToken) break;
    pageToken = nextPageToken;
  }
  return [...byId.values()];
}

type PlaylistsResponse = { nextPageToken?: string; items?: Array<{ id?: string; snippet?: { title?: string } }> };

/** Playlists do canal do site (id e título), com o mesmo cache de 1 hora. */
export async function loadChannelPlaylists(): Promise<ChannelPlaylist[]> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error("YOUTUBE_API_KEY não configurada");
  const channel = await read<{ items?: Array<{ id?: string }> }>(apiUrl("channels", { part: "id", forHandle: SITE_CHANNEL_HANDLE, key }));
  const channelId = channel.items?.[0]?.id;
  if (!channelId) throw new Error("Canal não encontrado");

  const playlists: ChannelPlaylist[] = [];
  let pageToken = "";
  for (let page = 0; page < 4; page += 1) {
    const data = await read<PlaylistsResponse>(
      apiUrl("playlists", { part: "snippet", channelId, maxResults: "50", key, ...(pageToken ? { pageToken } : {}) })
    );
    for (const item of data.items ?? []) {
      if (item.id) playlists.push({ id: item.id, title: item.snippet?.title ?? "" });
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return playlists;
}
