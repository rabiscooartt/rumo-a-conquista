import { NextResponse } from "next/server";
import { requireAdminActor } from "@/lib/admin-guard";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { ImageValidationError, optimizeUploadedFile } from "@/lib/images/optimizeImage";
import { supabaseLifecycleRpc, uploadTracked, type TrackedBucketApi } from "@/lib/images/lifecycle/tracked";
import { lifecycleErrorResponse } from "@/lib/images/lifecycle/httpErrors";

export const runtime = "nodejs";

const BUCKET = "achievement-art";
const MAX_FILE_SIZE = 4 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

/**
 * Envia a imagem da Maestria Final e devolve o endereço. A referência só entra no jogo
 * quando o Admin salva a Maestria (ação "final-mastery" de /api/admin/games).
 */
export async function POST(request: Request) {
  const session = await requireAdminActor(request);
  if (session.denied) return session.denied;

  try {
    const formData = await request.formData();
    const gameSlug = String(formData.get("gameSlug") ?? "").trim();
    const file = formData.get("file");

    if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(gameSlug)) {
      return NextResponse.json({ error: "Identificador do jogo inválido." }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Selecione a imagem da Maestria." }, { status: 400 });
    }
    if (!ALLOWED_TYPES.has(file.type)) {
      return NextResponse.json({ error: "Use uma imagem PNG, JPG ou WEBP." }, { status: 415 });
    }
    if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "A imagem deve ter até 4 MB." }, { status: 413 });
    }

    const optimized = await optimizeUploadedFile(file, "achievement");
    const client = createAdminSupabaseClient();
    const stored = await uploadTracked({
      rpc: supabaseLifecycleRpc(client),
      bucket: BUCKET,
      api: client.storage.from(BUCKET) as unknown as TrackedBucketApi,
      directory: "games/" + gameSlug + "/achievements",
      baseName: "maestria-final",
      image: optimized,
      actor: session.actor,
      reason: `imagem da Maestria Final (${gameSlug})`,
    });

    return NextResponse.json({ ok: true, image: stored.publicUrl });
  } catch (error) {
    if (error instanceof ImageValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const lifecycle = lifecycleErrorResponse(error);
    if (lifecycle) return NextResponse.json(lifecycle.body, { status: lifecycle.status });
    console.error("[Final Mastery Image Upload]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Não foi possível salvar a imagem da Maestria." },
      { status: 500 }
    );
  }
}
