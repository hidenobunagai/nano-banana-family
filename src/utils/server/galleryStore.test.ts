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
  isPlausibleCreatedAt,
  listSharedGallery,
  MAX_CREATED_AT_FUTURE_MS,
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

  function seedIndex(entries: unknown) {
    blobStore.set("gallery/index.json", {
      body: JSON.stringify(entries),
      contentType: "application/json",
    });
  }

  function validEntry(id: string, createdAt: number) {
    return {
      id,
      createdAt,
      mode: "freestyle",
      prompt: `p-${id}`,
      mimeType: "image/png",
      pathname: `gallery/images/${id}.png`,
    };
  }

  it("drops malformed index entries instead of letting them break the gallery", async () => {
    seedIndex([
      validEntry("good", 100),
      { id: "no-pathname", createdAt: 300, mode: "freestyle", mimeType: "image/png" },
      {
        id: "bad-date",
        createdAt: "yesterday",
        mode: "freestyle",
        mimeType: "image/png",
        pathname: "gallery/images/bad-date.png",
      },
      {
        id: "bad-mode",
        createdAt: 200,
        mode: "video",
        mimeType: "image/png",
        pathname: "gallery/images/bad-mode.png",
      },
      {
        id: "bad-mime",
        createdAt: 200,
        mode: "icon",
        mimeType: "text/html",
        pathname: "gallery/images/bad-mime.png",
      },
      {
        id: "",
        createdAt: 200,
        mode: "icon",
        mimeType: "image/png",
        pathname: "gallery/images/empty.png",
      },
      null,
      "not-an-object",
      42,
    ]);

    const items = await listSharedGallery();
    expect(items.map((i) => i.id)).toEqual(["good"]);
  });

  it("isPlausibleCreatedAt accepts past and slightly-future times only", () => {
    const now = 1_700_000_000_000;
    expect(isPlausibleCreatedAt(1, now)).toBe(true);
    expect(isPlausibleCreatedAt(now, now)).toBe(true);
    expect(isPlausibleCreatedAt(now + MAX_CREATED_AT_FUTURE_MS, now)).toBe(true);
    expect(isPlausibleCreatedAt(now + MAX_CREATED_AT_FUTURE_MS + 1, now)).toBe(false);
    expect(isPlausibleCreatedAt(0, now)).toBe(false);
    expect(isPlausibleCreatedAt(-1, now)).toBe(false);
    expect(isPlausibleCreatedAt(Number.NaN, now)).toBe(false);
    expect(isPlausibleCreatedAt(Number.POSITIVE_INFINITY, now)).toBe(false);
    expect(isPlausibleCreatedAt("100", now)).toBe(false);
    expect(isPlausibleCreatedAt(undefined, now)).toBe(false);
  });

  it("drops entries whose createdAt is not a plausible save time", async () => {
    seedIndex([
      validEntry("good", 100),
      validEntry("zero", 0),
      validEntry("negative", -100),
      // A year ahead of the real clock: would pin itself to the top forever.
      validEntry("far-future", Date.now() + 365 * 24 * 60 * 60 * 1000),
    ]);

    const items = await listSharedGallery();
    expect(items.map((i) => i.id)).toEqual(["good"]);
  });

  it("keeps an entry whose createdAt is only slightly ahead of the server clock", async () => {
    seedIndex([validEntry("skewed", Date.now() + 60 * 60 * 1000)]);

    const items = await listSharedGallery();
    expect(items.map((i) => i.id)).toEqual(["skewed"]);
  });

  it("drops entries whose pathname is not the artwork's own image path", async () => {
    seedIndex([
      validEntry("good", 100),
      { ...validEntry("points-at-index", 200), pathname: "gallery/index.json" },
      { ...validEntry("points-at-usage", 200), pathname: "usage/2026-01-01.json" },
      { ...validEntry("traversal", 200), pathname: "gallery/images/../index.json" },
      { ...validEntry("wrong-id", 200), pathname: "gallery/images/other.png" },
      { ...validEntry("wrong-ext", 200), pathname: "gallery/images/wrong-ext.jpg" },
      { ...validEntry("other-prefix", 200), pathname: "other/images/other-prefix.png" },
    ]);

    const items = await listSharedGallery();
    expect(items.map((i) => i.id)).toEqual(["good"]);
  });

  it("drops entries whose id cannot be a gallery id", async () => {
    seedIndex([
      validEntry("good", 100),
      { ...validEntry("has/slash", 200), pathname: "gallery/images/has/slash.png" },
      { ...validEntry("has space", 200), pathname: "gallery/images/has space.png" },
      { ...validEntry("x".repeat(65), 200), pathname: `gallery/images/${"x".repeat(65)}.png` },
    ]);

    const items = await listSharedGallery();
    expect(items.map((i) => i.id)).toEqual(["good"]);
  });

  it("never fetches or deletes a non-image blob through a poisoned pathname", async () => {
    blobStore.set("usage/2026-01-01.json", {
      body: JSON.stringify({ "family@example.com": 3 }),
      contentType: "application/json",
    });
    seedIndex([{ ...validEntry("evil", 100), pathname: "usage/2026-01-01.json" }]);

    expect(await getSharedGalleryImage("evil")).toBeNull();
    expect(await deleteSharedGalleryItem("evil")).toBe(false);
    expect(blobStore.has("usage/2026-01-01.json")).toBe(true);
  });

  it("keeps only the newest entry when the index contains a duplicate id", async () => {
    seedIndex([validEntry("dup", 100), { ...validEntry("dup", 300), prompt: "newest" }]);

    const items = await listSharedGallery();
    expect(items).toHaveLength(1);
    expect(items[0].createdAt).toBe(300);
    expect(items[0].prompt).toBe("newest");
  });

  it("strips non-string optional fields instead of dropping the entry", async () => {
    seedIndex([{ ...validEntry("a", 100), title: 42, prompt: { text: "x" } }]);

    const items = await listSharedGallery();
    expect(items).toHaveLength(1);
    expect(items[0].title).toBeUndefined();
    expect(items[0].prompt).toBeUndefined();
  });

  it("treats ids from dropped entries as missing for fetch and delete", async () => {
    seedIndex([{ id: "broken", createdAt: 100, mode: "freestyle", mimeType: "image/png" }]);

    expect(await getSharedGalleryImage("broken")).toBeNull();
    expect(await deleteSharedGalleryItem("broken")).toBe(false);
  });

  it("rewrites a clean index when adding after corruption", async () => {
    seedIndex([validEntry("good", 100), { id: "broken", createdAt: 999 }]);

    await addSharedGalleryItem(meta("fresh", 200), Buffer.from("FFF"));

    const items = await listSharedGallery();
    expect(items.map((i) => i.id)).toEqual(["fresh", "good"]);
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
