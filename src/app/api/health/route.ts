import { NextResponse } from "next/server";

import { checkImageModel, getImageModelName } from "@/utils/server/imageGeneration";

export const runtime = "nodejs";

export async function GET() {
  const model = getImageModelName();
  const apiKey = process.env.GEMINI_API_KEY;

  // The model check is cached inside checkImageModel, so this stays cheap
  // while still surfacing a mistyped GEMINI_IMAGE_MODEL before it breaks
  // every generation.
  const modelAvailable = apiKey ? (await checkImageModel(apiKey)).available : null;

  return NextResponse.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    model,
    modelAvailable,
  });
}
