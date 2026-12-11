import { NextResponse } from "next/server";
import { rejectUnlessAdmin } from "@/lib/admin-guard";
import type { EpisodeLive } from "@/lib/achievements/probable";
import { gameLives } from "@/lib/achievements/liveEpisodes";
import { loadChannelUploads } from "@/lib/youtubeUploads";

// "Prováveis por zerar" no Admin: GET ?title= → as lives do jogo no YouTube (EP no título),
// para estimar EP e data das conquistas que o ChatGPT apontar. Sem IA paga; não grava nada.
export async function GET(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;

  const gameTitle = (new URL(request.url).searchParams.get("title") ?? "").trim().slice(0, 200);
  if (!gameTitle) return NextResponse.json({ error: "Falta o nome do jogo." }, { status: 400 });

  try {
    const lives: EpisodeLive[] = gameLives(await loadChannelUploads(), gameTitle).map((live) => ({ number: live.number, date: live.date, url: live.url }));
    return NextResponse.json({ ok: true, lives }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.warn("[Prováveis] lives:", error);
    return NextResponse.json({ ok: true, lives: [], livesError: "Não foi possível ler as lives do YouTube agora." }, { headers: { "Cache-Control": "no-store" } });
  }
}
