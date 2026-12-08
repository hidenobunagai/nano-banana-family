import { NextResponse } from "next/server";

import { withApiAuth } from "@/utils/server/withApiAuth";
import { handleApiError, validateFormData } from "@/utils/server/api-helpers";
import { filesToParts } from "@/utils/server/imageProcessing";
import { generateImage, IMAGE_GENERATION_TIMEOUT_MS } from "@/utils/server/imageGeneration";
import { recordGeneration } from "@/utils/server/usageStore";
import { CreateStoryFormSchema } from "@/utils/server/validation";
import { buildStoryPrompt } from "@/utils/server/storyPromptBuilder";
import { readFormData } from "@/utils/server/requestFormData";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Output shape per story type: a book spread, a vertical comic strip, a portrait newspaper page. */
const STORY_TYPE_ASPECT_RATIOS: Record<string, string> = {
  "picture-book": "4:3",
  comic: "9:16",
  newspaper: "3:4",
};

export async function POST(request: Request) {
  const auth = await withApiAuth("create-story");
  if (!auth.ok) return auth.response;
  const { session, apiKey } = auth;

  const formResult = await readFormData(request);
  if (!formResult.ok) return formResult.response;
  const formData = formResult.formData;
  const storyType = (formData.get("storyType") as string | null) || "picture-book";
  const tone = (formData.get("tone") as string | null) || "funny";
  const language = (formData.get("language") as string | null) || "ja";
  const customPrompt = (formData.get("customPrompt") as string | null) || undefined;
  const imageEntries = formData.getAll("images");

  const files: File[] = imageEntries.filter((entry): entry is File => entry instanceof File);

  const parsed = validateFormData(CreateStoryFormSchema, {
    storyType,
    tone,
    language,
    customPrompt,
    images: files,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error, field: "form" }, { status: 400 });
  }

  const {
    storyType: validStoryType,
    tone: validTone,
    language: validLang,
    customPrompt: trimmedCustomPrompt,
    images: validatedFiles,
  } = parsed.data;

  try {
    const partsResult = await filesToParts(validatedFiles);
    if ("error" in partsResult) {
      return NextResponse.json({ error: partsResult.error }, { status: partsResult.status });
    }
    const parts = partsResult.parts;

    parts.push({
      text: buildStoryPrompt({
        storyType: validStoryType,
        tone: validTone,
        language: validLang,
        customPrompt: trimmedCustomPrompt,
      }),
    });

    const generationResult = await generateImage(
      apiKey,
      parts,
      "ストーリー画像の生成に失敗しました。",
      {
        abortSignal: AbortSignal.timeout(IMAGE_GENERATION_TIMEOUT_MS),
        aspectRatio: STORY_TYPE_ASPECT_RATIOS[validStoryType],
      },
    );
    if ("error" in generationResult) {
      return NextResponse.json(
        { error: generationResult.error },
        { status: generationResult.status },
      );
    }

    await recordGeneration(session.user?.email ?? "unknown");
    return NextResponse.json(generationResult);
  } catch (error) {
    return handleApiError(error, "create-story", session.user?.email ?? "unknown");
  }
}
