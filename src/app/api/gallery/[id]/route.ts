import { NextResponse } from "next/server";

import { handleApiError } from "@/utils/server/api-helpers";
import { deleteSharedGalleryItem } from "@/utils/server/galleryStore";
import { withApiAuth } from "@/utils/server/withApiAuth";

export const runtime = "nodejs";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await withApiAuth("gallery-delete");
  if (!auth.ok) return auth.response;

  const { id } = await params;
  try {
    const deleted = await deleteSharedGalleryItem(id);
    if (!deleted) {
      return NextResponse.json({ error: "作品が見つかりませんでした。" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error, "gallery-delete", auth.session.user?.email ?? "unknown");
  }
}
