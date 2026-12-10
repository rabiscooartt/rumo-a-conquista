import { NextResponse } from "next/server";
import { rejectUnlessAdmin } from "@/lib/admin-guard";
import { parseSteamCommunityAchievements, type SteamAchievement } from "@/lib/achievements/steamSync";

// "Sincronizar Steam" no Admin: GET ?title=<nome do jogo> ou ?appid=<id> → conquistas oficiais do
// jogo na Steam (nome e descrição em português, ícone, secreta, raridade). Não grava nada: o Admin
// confere e salva pela lista do jogo. Páginas públicas da Steam, sem chave.
const HEADERS = { "user-agent": "Mozilla/5.0 (compatible; Rumo-a-Conquista/1.0)", "accept-language": "pt-BR,pt;q=0.9" };

type AppDetails = Record<string, { success?: boolean; data?: { type?: string; name?: string; fullgame?: { appid?: string | number; name?: string } } }>;

async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: HEADERS, next: { revalidate: 3600 } });
  if (!response.ok) throw new Error(`Steam respondeu ${response.status}`);
  return (await response.json()) as T;
}

async function appDetails(appId: string) {
  const data = await readJson<AppDetails>(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic&l=portuguese`);
  return data[appId]?.success ? data[appId].data ?? null : null;
}

/** Jogo da Steam pelo nome. DLC (ex.: Iceborne) leva ao jogo base, que é onde ficam as conquistas. */
async function findApp(title: string) {
  // A busca da loja não acha nada com pontuação ("Monster Hunter: World - Iceborne"): tenta o nome
  // limpo e, se não achar, só a parte antes do " - " e antes do ":".
  const tidy = (value: string) => value.replace(/[™®©:]/g, " ").replace(/\s+[-–—]\s+/g, " ").replace(/\s+/g, " ").trim();
  const terms = [...new Set([tidy(title), tidy(title.split(/\s+[-–—]\s+/)[0]), tidy(title.split(":")[0])].filter(Boolean))];
  let first: { id: number; name: string; type?: string } | undefined;
  for (const term of terms) {
    const search = await readJson<{ items?: Array<{ id: number; name: string; type?: string }> }>(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&cc=BR&l=portuguese`
    );
    const apps = (search.items ?? []).filter((item) => item.type === "app" || !item.type);
    // Nome igual vale mais que o primeiro da lista ("The Division" x "The Division 2").
    const plain = (value: string) => value.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "");
    first = apps.find((item) => plain(item.name) === plain(term)) ?? apps[0];
    if (first) break;
  }
  if (!first) return null;
  const details = await appDetails(String(first.id));
  if (details?.type === "dlc" && details.fullgame?.appid) {
    return { appId: String(details.fullgame.appid), name: details.fullgame.name || details.name || first.name };
  }
  return { appId: String(first.id), name: details?.name || first.name };
}

export async function GET(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const title = params.get("title")?.trim().slice(0, 200) ?? "";
  const requestedId = params.get("appid")?.trim() ?? "";
  if (requestedId && !/^\d{1,10}$/.test(requestedId)) return NextResponse.json({ error: "ID da Steam inválido." }, { status: 400 });
  if (!requestedId && !title) return NextResponse.json({ error: "Informe o jogo." }, { status: 400 });

  try {
    const app = requestedId ? { appId: requestedId, name: (await appDetails(requestedId))?.name ?? `App ${requestedId}` } : await findApp(title);
    if (!app) return NextResponse.json({ error: "Jogo não encontrado na Steam. Informe o ID da Steam." }, { status: 404 });

    const pageResponse = await fetch(`https://steamcommunity.com/stats/${app.appId}/achievements/?l=brazilian`, {
      headers: HEADERS,
      redirect: "follow",
      next: { revalidate: 3600 },
    });
    if (!pageResponse.ok) throw new Error(`Steam respondeu ${pageResponse.status}`);
    const list = parseSteamCommunityAchievements(await pageResponse.text(), app.appId);
    if (list.length === 0) {
      return NextResponse.json({ error: `${app.name} não tem conquistas na Steam (ou a página não respondeu).`, appId: app.appId, name: app.name }, { status: 404 });
    }

    // Raridade: opcional. Sem ela, todas as conquistas ficam com a mesma chance no rank.
    const percents = new Map<string, number>();
    try {
      const global = await readJson<{ achievementpercentages?: { achievements?: Array<{ name: string; percent: number | string }> } }>(
        `https://api.steampowered.com/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v0002/?gameid=${app.appId}&format=json`
      );
      for (const item of global.achievementpercentages?.achievements ?? []) {
        const percent = Number(item.percent);
        if (Number.isFinite(percent)) percents.set(item.name, percent);
      }
    } catch (error) {
      console.warn("[Steam] raridade:", error);
    }

    const achievements: SteamAchievement[] = list.map((item) => ({ ...item, percent: percents.get(item.apiName) ?? null }));
    return NextResponse.json({ ok: true, appId: app.appId, name: app.name, achievements }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[Steam] conquistas:", error);
    return NextResponse.json({ error: "Não foi possível ler a Steam agora. Tente de novo." }, { status: 502 });
  }
}
