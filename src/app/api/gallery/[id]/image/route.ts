import { NextResponse } from "next/server";

import { handleApiError } from "@/utils/server/api-helpers";
import { getSharedGalleryImage } from "@/utils/server/galleryStore";
import { withApiAuth } from "@/utils/server/withApiAuth";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await withApiAuth("gallery-image");
  if (!auth.ok) return auth.response;

  const { id } = await params;
  try {
    const image = await getSharedGalleryImage(id);
    if (!image) {
      return NextResponse.json({ error: "作品が見つかりませんでした。" }, { status: 404 });
    }
    return new Response(image.stream, {
      headers: {
        "Content-Type": image.contentType,
        // The gallery is behind login; let the browser reuse tiles for a day.
        "Cache-Control": "private, max-age=86400, immutable",
      },
    });
  } catch (error) {
    return handleApiError(error, "gallery-image", auth.session.user?.email ?? "unknown");
  }
}
