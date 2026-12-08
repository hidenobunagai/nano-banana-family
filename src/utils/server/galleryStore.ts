/**
 * Shared family gallery backed by Vercel Blob (private store).
 *
 * Layout: one blob per image under `gallery/images/<id>.<ext>`, plus a JSON
 * index at `gallery/index.json` holding the metadata. The index is rewritten
 * on every change; at family scale the read-modify-write race is acceptable
 * (two saves in the same second could drop one index entry, never an image
 * the UI already showed as saved — and the image blob itself stays listed
 * nowhere, which the next prune would not clean up; noted as a known limit).
 */

import { del, get, put } from "@vercel/blob";

import { logger } from "@/utils/server/logger";

export interface SharedGalleryEntry {
  id: string;
  createdAt: number;
  mode: "freestyle" | "icon" | "story";
  title?: string;
  prompt?: string;
  mimeType: string;
  pathname: string;
}

const INDEX_PATHNAME = "gallery/index.json";
export const MAX_SHARED_GALLERY_ITEMS = 100;

function extensionFor(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

async function readIndex(): Promise<SharedGalleryEntry[]> {
  const result = await get(INDEX_PATHNAME, { access: "private" });
  if (!result || result.statusCode !== 200) {
    return [];
  }
  const text = await new Response(result.stream).text();
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed as SharedGalleryEntry[]) : [];
  } catch {
    logger.error("shared gallery index is not valid JSON");
    return [];
  }
}

async function writeIndex(entries: SharedGalleryEntry[]): Promise<void> {
  await put(INDEX_PATHNAME, JSON.stringify(entries), {
    access: "private",
    contentType: "application/json",
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

function newestFirst(entries: SharedGalleryEntry[]): SharedGalleryEntry[] {
  return [...entries].sort((a, b) => b.createdAt - a.createdAt);
}

export async function listSharedGallery(): Promise<SharedGalleryEntry[]> {
  return newestFirst(await readIndex());
}

export async function addSharedGalleryItem(
  meta: Omit<SharedGalleryEntry, "pathname">,
  imageBytes: Buffer,
): Promise<SharedGalleryEntry> {
  const pathname = `gallery/images/${meta.id}.${extensionFor(meta.mimeType)}`;
  await put(pathname, imageBytes, {
    access: "private",
    contentType: meta.mimeType,
    allowOverwrite: true,
    addRandomSuffix: false,
  });

  const entry: SharedGalleryEntry = { ...meta, pathname };
  const kept = newestFirst([entry, ...(await readIndex()).filter((e) => e.id !== entry.id)]);
  const overflow = kept.splice(MAX_SHARED_GALLERY_ITEMS);
  await writeIndex(kept);
  if (overflow.length > 0) {
    await Promise.allSettled(overflow.map((e) => del(e.pathname)));
  }
  return entry;
}

export async function getSharedGalleryImage(
  id: string,
): Promise<{ stream: ReadableStream<Uint8Array>; contentType: string } | null> {
  const entry = (await readIndex()).find((e) => e.id === id);
  if (!entry) return null;

  const result = await get(entry.pathname, { access: "private" });
  if (!result || result.statusCode !== 200) return null;
  return { stream: result.stream, contentType: result.blob.contentType };
}

export async function deleteSharedGalleryItem(id: string): Promise<boolean> {
  const entries = await readIndex();
  const entry = entries.find((e) => e.id === id);
  if (!entry) return false;

  await del(entry.pathname);
  await writeIndex(entries.filter((e) => e.id !== id));
  return true;
}
