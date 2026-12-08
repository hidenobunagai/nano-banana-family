import { NextResponse } from "next/server";

import { handleApiError } from "@/utils/server/api-helpers";
import { addSharedGalleryItem, listSharedGallery } from "@/utils/server/galleryStore";
import { GallerySaveSchema } from "@/utils/server/validation";
import { withApiAuth } from "@/utils/server/withApiAuth";

export const runtime = "nodejs";
export const maxDuration = 60;

function toClientItem(entry: Awaited<ReturnType<typeof listSharedGallery>>[number]) {
  const { pathname: _pathname, ...meta } = entry;
  return { ...meta, imageUrl: `/api/gallery/${entry.id}/image` };
}

export async function GET() {
  const auth = await withApiAuth("gallery-list");
  if (!auth.ok) return auth.response;

  try {
    const entries = await listSharedGallery();
    return NextResponse.json({ items: entries.map(toClientItem) });
  } catch (error) {
    return handleApiError(error, "gallery-list", auth.session.user?.email ?? "unknown");
  }
}

export async function POST(request: Request) {
  const auth = await withApiAuth("gallery-save");
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "リクエストボディが不正です。" }, { status: 400 });
  }

  const parsed = GallerySaveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "ギャラリーに保存するデータが不正です。" }, { status: 400 });
  }

  const { imageBase64, ...meta } = parsed.data;
  const item = {
    id: meta.id ?? `art_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: meta.createdAt ?? Date.now(),
    mode: meta.mode,
    title: meta.title,
    prompt: meta.prompt,
    mimeType: meta.mimeType,
  };

  try {
    const entry = await addSharedGalleryItem(item, Buffer.from(imageBase64, "base64"));
    return NextResponse.json({ item: toClientItem(entry) }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "gallery-save", auth.session.user?.email ?? "unknown");
  }
}
