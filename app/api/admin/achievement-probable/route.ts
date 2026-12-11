import { NextResponse } from "next/server";
import { rejectUnlessAdmin } from "@/lib/admin-guard";
import { cleanProbableItems, type EpisodeLive, type ProbableCampaign } from "@/lib/achievements/probable";
import { gameLives } from "@/lib/achievements/liveEpisodes";
import { loadChannelUploads } from "@/lib/youtubeUploads";

export const maxDuration = 120;

// "Prováveis por zerar" no Admin: POST { gameTitle, base, dlc, dlcName, achievements: [{id,title,description}] }
// → as conquistas que quase certamente saem ao terminar a campanha (pela IA), com o ponto da
// campanha em que saem, e as lives do jogo para estimar EP e data. Não grava nada.
type Input = { id?: unknown; title?: unknown; description?: unknown };

function extractOutputText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const record = payload as { output_text?: string; output?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
  if (typeof record.output_text === "string" && record.output_text.trim()) return record.output_text.trim();
  for (const item of record.output ?? []) {
    for (const part of item.content ?? []) {
      if (part.type === "output_text" && typeof part.text === "string" && part.text.trim()) return part.text.trim();
    }
  }
  return "";
}

export async function POST(request: Request) {
  const denied = await rejectUnlessAdmin(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const gameTitle = String(body.gameTitle ?? "").trim().slice(0, 200);
  const dlcName = String(body.dlcName ?? "").trim().slice(0, 120);
  const campaigns = new Set<ProbableCampaign>([...(body.base ? ["base" as const] : []), ...(body.dlc ? ["dlc" as const] : [])]);
  const achievements = (Array.isArray(body.achievements) ? (body.achievements as Input[]) : [])
    .slice(0, 400)
    .map((item) => ({ id: String(item.id ?? "").trim(), title: String(item.title ?? "").trim().slice(0, 160), description: String(item.description ?? "").trim().slice(0, 300) }))
    .filter((item) => item.id && item.title);
  if (!gameTitle || campaigns.size === 0 || achievements.length === 0) {
    return NextResponse.json({ error: "Escolha o que você zerou e tenha conquistas no jogo." }, { status: 400 });
  }

  // Lives do jogo (EP no título): base para estimar EP e data. Sem YouTube, só a lista da IA.
  let lives: EpisodeLive[] = [];
  try {
    lives = gameLives(await loadChannelUploads(), gameTitle).map((live) => ({ number: live.number, date: live.date, url: live.url }));
  } catch (error) {
    console.warn("[Prováveis] lives:", error);
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return NextResponse.json({ error: "A IA não está configurada no servidor." }, { status: 500 });

  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string" },
            campaign: { type: "string", enum: ["base", "dlc"] },
            progress: { type: "number" },
            reason: { type: "string" },
          },
          required: ["id", "campaign", "progress", "reason"],
        },
      },
    },
    required: ["items"],
  };

  const zerou = [
    campaigns.has("base") ? "a campanha principal do jogo base" : null,
    campaigns.has("dlc") ? `a campanha da DLC${dlcName ? ` (${dlcName})` : ""}` : null,
  ].filter(Boolean).join(" e ");

  const requestBody = (model: string) => ({
    model,
    store: false,
    max_output_tokens: 12000,
    reasoning: { effort: "low" },
    text: { format: { type: "json_schema", name: "probable_achievements", strict: true, schema } },
    input: [
      {
        role: "system",
        content: [{
          type: "input_text",
          text: [
            "Você conhece bem videogames e suas conquistas. O jogador terminou a campanha indicada de um jogo.",
            "Da lista de conquistas fornecida, devolva SOMENTE as que quase certamente foram obtidas só por terminar essa campanha: marcos obrigatórios da história (capítulos, chefes obrigatórios, ranks de missão que a história exige) e coisas que o jogo obriga a fazer no caminho (tutoriais obrigatórios).",
            "NÃO inclua: colecionáveis, farm, contagens altas, coroas, pesquisa completa, missões opcionais, arena, desafios, 100%, conquistas de pós-jogo ou de 'todas as conquistas'.",
            "Na dúvida, deixe de fora. Use o id exatamente como veio.",
            "campaign: 'base' se a conquista é do jogo base; 'dlc' se é da DLC. Só use campanhas que o jogador terminou.",
            "progress: ponto aproximado da campanha em que a conquista sai, de 0 (início) a 1 (final da campanha).",
            "reason: uma frase curta em português dizendo por que sai na história (ex.: 'chefe obrigatório do meio da campanha').",
          ].join("\n"),
        }],
      },
      {
        role: "user",
        content: [{ type: "input_text", text: JSON.stringify({ jogo: gameTitle, terminou: zerou, conquistas: achievements }) }],
      },
    ],
  });

  try {
    const endpoint = "https://api.openai.com/v1/responses";
    const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
    const configured = process.env.OPENAI_ACHIEVEMENT_MODEL?.trim() || "gpt-5-mini";
    let response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(requestBody(configured)), cache: "no-store" });
    if (!response.ok && configured !== "gpt-5-mini" && [400, 404].includes(response.status)) {
      response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(requestBody("gpt-5-mini")), cache: "no-store" });
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("[Prováveis] OpenAI:", response.status, detail.slice(0, 600));
      const noCredits = response.status === 429 && /insufficient_quota|credit|no credits/i.test(detail);
      return NextResponse.json({ error: noCredits ? "A API da OpenAI está sem créditos." : "A IA não respondeu. Tente de novo." }, { status: 502 });
    }
    const raw = extractOutputText(await response.json());
    const items = cleanProbableItems(raw ? JSON.parse(raw) : null, new Set(achievements.map((item) => item.id)), campaigns);
    return NextResponse.json({ ok: true, items, lives }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[Prováveis]", error);
    return NextResponse.json({ error: "Não foi possível calcular agora. Tente de novo." }, { status: 502 });
  }
}
