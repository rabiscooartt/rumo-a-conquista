import { NextRequest, NextResponse } from "next/server";
import { loadCachedPublicCatalog } from "@/lib/publicCatalogCache";
import { MIN_TOKEN_LENGTH, tokensMatch } from "@/lib/agentSync/achievementUnlock";

/** O agente (Bearer AGENT_SYNC_TOKEN) vê os desbloqueios da Jornada em andamento; o público, não. */
function isAgentRequest(request: NextRequest) {
  const expected = process.env.AGENT_SYNC_TOKEN;
  if (!expected || expected.length < MIN_TOKEN_LENGTH) return false;
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return Boolean(token) && tokensMatch(token, expected);
}

export async function GET(request: NextRequest) {
  try {
    const includeAchievements = request.nextUrl.searchParams.get("achievements") === "1";
    const catalog = await loadCachedPublicCatalog(
      includeAchievements,
      includeAchievements && isAgentRequest(request)
    );

    return NextResponse.json(
      { ok: true, ...catalog },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
          // Leitura pública: o painel e a moldura da webcam no OBS rodam como arquivo local.
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  } catch (error) {
    console.error("[Public Game Catalog] Erro:", error);
    return NextResponse.json(
      { error: "Não foi possível carregar o catálogo público." },
      { status: 500, headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
}
