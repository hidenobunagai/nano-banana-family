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

const VALID_MODES: ReadonlySet<string> = new Set(["freestyle", "icon", "story"]);

/** Ids the gallery routes accept and generate (`GallerySaveSchema` / `art_…`). */
const VALID_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * How far ahead of this server's clock a `createdAt` may be and still be
 * plausible: a saving device's clock can run ahead of the server's, but by
 * minutes, not days. Mirrors the client-side check in `galleryStorage.ts`
 * and the save-schema check in `validation.ts`.
 */
export const MAX_CREATED_AT_FUTURE_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a `createdAt` can be a real save time: a positive finite epoch
 * millisecond value that is not far in the future. Zero or negative values
 * are not save times at all, and a far-future value (a device clock set
 * years ahead, or a seconds/microseconds value written by mistake) would
 * sort the entry first forever and keep it at the head of the newest-first
 * list through every prune.
 */
export function isPlausibleCreatedAt(value: unknown, now = Date.now()): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= now + MAX_CREATED_AT_FUTURE_MS
  );
}

function extensionFor(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

/**
 * Validate one raw index entry. The index is a single JSON blob rewritten on
 * every change, so one malformed entry (an interrupted or hand-edited write,
 * or an entry written by an older build) must not poison the whole gallery:
 * an entry with a non-finite, zero/negative or far-future `createdAt`
 * breaks the newest-first sort (a far-future entry would pin itself to
 * the top and survive every prune), a missing `pathname` makes image
 * fetch/delete call Blob with `undefined`,
 * and a duplicate id makes delete remove more than the caller asked for.
 * The `pathname` must also be exactly the path `addSharedGalleryItem`
 * writes for that id and mime type: any other value (the index itself,
 * a `usage/<date>.json` counts file, a traversal spelling, or a path
 * whose extension disagrees with the mime type) would let fetch, delete
 * and prune read or delete a Blob that is not this artwork's image.
 * Returns null for entries that cannot be used safely; non-string optional
 * fields (`title` / `prompt`) are stripped instead of dropping the entry.
 */
function sanitizeEntry(value: unknown): SharedGalleryEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !VALID_ID_PATTERN.test(raw.id)) return null;
  if (!isPlausibleCreatedAt(raw.createdAt)) return null;
  if (typeof raw.mode !== "string" || !VALID_MODES.has(raw.mode)) return null;
  if (typeof raw.mimeType !== "string" || !raw.mimeType.startsWith("image/")) return null;
  if (raw.pathname !== `gallery/images/${raw.id}.${extensionFor(raw.mimeType)}`) return null;

  const entry: SharedGalleryEntry = {
    id: raw.id,
    createdAt: raw.createdAt,
    mode: raw.mode as SharedGalleryEntry["mode"],
    mimeType: raw.mimeType,
    pathname: raw.pathname,
  };
  if (typeof raw.title === "string") entry.title = raw.title;
  if (typeof raw.prompt === "string") entry.prompt = raw.prompt;
  return entry;
}

/**
 * Sanitize a parsed index: drop unusable entries and duplicate ids, keeping
 * the newest entry for each id so listing, fetching, deleting and pruning
 * all operate on exactly one entry per artwork.
 */
function sanitizeIndex(parsed: unknown[]): SharedGalleryEntry[] {
  const valid: SharedGalleryEntry[] = [];
  for (const value of parsed) {
    const entry = sanitizeEntry(value);
    if (entry) valid.push(entry);
  }
  const seen = new Set<string>();
  const deduped = newestFirst(valid).filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
  const dropped = parsed.length - deduped.length;
  if (dropped > 0) {
    logger.warn("shared gallery index dropped invalid or duplicate entries", { dropped });
  }
  return deduped;
}

async function readIndex(): Promise<SharedGalleryEntry[]> {
  const result = await get(INDEX_PATHNAME, { access: "private" });
  if (!result || result.statusCode !== 200) {
    return [];
  }
  const text = await new Response(result.stream).text();
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      logger.error("shared gallery index is not a JSON array");
      return [];
    }
    return sanitizeIndex(parsed);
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
