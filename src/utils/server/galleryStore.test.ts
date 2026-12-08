import { beforeEach, describe, expect, it, vi } from "vitest";

const blobStore = vi.hoisted(() => new Map<string, { body: string; contentType: string }>());

vi.mock("@vercel/blob", () => ({
  put: vi.fn(
    async (pathname: string, body: string | Buffer, options?: { contentType?: string }) => {
      blobStore.set(pathname, {
        body: typeof body === "string" ? body : body.toString("base64"),
        contentType: options?.contentType ?? "application/octet-stream",
      });
      return { pathname, url: `https://blob.test/${pathname}` };
    },
  ),
  get: vi.fn(async (pathname: string) => {
    const entry = blobStore.get(pathname);
    if (!entry) return null;
    const bytes =
      pathname.endsWith(".json") || entry.contentType === "application/json"
        ? new TextEncoder().encode(entry.body)
        : Buffer.from(entry.body, "base64");
    return {
      statusCode: 200,
      stream: new Response(bytes).body as ReadableStream<Uint8Array>,
      blob: { contentType: entry.contentType, size: bytes.length },
    };
  }),
  del: vi.fn(async (pathname: string) => {
    blobStore.delete(pathname);
  }),
}));

vi.mock("@/utils/server/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  addSharedGalleryItem,
  deleteSharedGalleryItem,
  getSharedGalleryImage,
  listSharedGallery,
  MAX_SHARED_GALLERY_ITEMS,
} from "./galleryStore";

function meta(id: string, createdAt: number) {
  return { id, createdAt, mode: "freestyle" as const, prompt: `p-${id}`, mimeType: "image/png" };
}

describe("galleryStore", () => {
  beforeEach(() => {
    blobStore.clear();
  });

  it("adds an item and lists it newest first", async () => {
    await addSharedGalleryItem(meta("a", 100), Buffer.from("AAA"));
    await addSharedGalleryItem(meta("b", 200), Buffer.from("BBB"));

    const items = await listSharedGallery();
    expect(items.map((i) => i.id)).toEqual(["b", "a"]);
    expect(items[0].pathname).toBe("gallery/images/b.png");
  });

  it("returns the image bytes for a stored item and null for a missing one", async () => {
    await addSharedGalleryItem(meta("a", 100), Buffer.from("AAA"));

    const found = await getSharedGalleryImage("a");
    expect(found?.contentType).toBe("image/png");
    const text = await new Response(found!.stream).text();
    expect(text).toBe("AAA");

    expect(await getSharedGalleryImage("missing")).toBeNull();
  });

  it("deletes the image and its index entry", async () => {
    await addSharedGalleryItem(meta("a", 100), Buffer.from("AAA"));

    expect(await deleteSharedGalleryItem("a")).toBe(true);
    expect(await listSharedGallery()).toEqual([]);
    expect(await deleteSharedGalleryItem("a")).toBe(false);
  });

  it("prunes the oldest items beyond the shared cap", async () => {
    for (let i = 0; i < MAX_SHARED_GALLERY_ITEMS + 1; i++) {
      await addSharedGalleryItem(meta(`art-${i}`, i + 1), Buffer.from("x"));
    }
    const items = await listSharedGallery();
    expect(items).toHaveLength(MAX_SHARED_GALLERY_ITEMS);
    expect(items.some((i) => i.id === "art-0")).toBe(false);
    expect(items[0].id).toBe(`art-${MAX_SHARED_GALLERY_ITEMS}`);
  });
});
