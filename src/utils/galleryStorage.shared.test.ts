import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The shared (server) layer of galleryStorage: saves go to /api/gallery,
 * local artworks migrate on first load, and failures fall back to the
 * local store. Each test imports a fresh module so the one-time migration
 * state starts clean; IndexedDB is absent in this environment, so the
 * local fallback is the in-memory store.
 */
describe("galleryStorage shared layer", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  function jsonResponse(body: unknown, status = 200) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response;
  }

  it("saves through the API and returns the shared item", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          item: {
            id: "art-shared",
            createdAt: 42,
            mode: "freestyle",
            mimeType: "image/png",
            imageUrl: "/api/gallery/art-shared/image",
          },
        },
        201,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { saveToGallery } = await import("./galleryStorage");

    const saved = await saveToGallery({
      mode: "freestyle",
      prompt: "テスト",
      imageBase64: "QUJD",
      mimeType: "image/png",
    });

    expect(saved?.id).toBe("art-shared");
    expect(saved?.imageUrl).toBe("/api/gallery/art-shared/image");
    expect(saved?.imageBase64).toBe("QUJD");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      mode: "freestyle",
      imageBase64: "QUJD",
    });
  });

  it("falls back to the local store when the API is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    const { saveToGallery, loadFromGallery } = await import("./galleryStorage");

    const saved = await saveToGallery({
      mode: "icon",
      imageBase64: "QUJD",
      mimeType: "image/png",
    });
    expect(saved).not.toBeNull();

    const items = await loadFromGallery();
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe(saved!.id);
  });

  it("migrates local artworks to the shared gallery on first load", async () => {
    // Phase 1: API down, so the artwork lands in the local store.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    const storage = await import("./galleryStorage");
    const local = await storage.saveToGallery({
      mode: "story",
      imageBase64: "QUJD",
      mimeType: "image/png",
    });
    expect(local).not.toBeNull();

    // Phase 2: API up. The load migrates the local item, then lists shared items.
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (init?.method === "POST") {
          const body = JSON.parse(init.body as string) as { id: string };
          return jsonResponse(
            {
              item: {
                id: body.id,
                createdAt: 1,
                mode: "story",
                mimeType: "image/png",
                imageUrl: `/api/gallery/${body.id}/image`,
              },
            },
            201,
          );
        }
        return jsonResponse({
          items: [
            {
              id: local!.id,
              createdAt: 1,
              mode: "story",
              mimeType: "image/png",
              imageUrl: `/api/gallery/${local!.id}/image`,
            },
          ],
        });
      }),
    );

    const items = await storage.loadFromGallery();
    expect(items).toHaveLength(1);
    expect(items[0].imageUrl).toBe(`/api/gallery/${local!.id}/image`);
    expect(calls[0]).toBe("POST /api/gallery");
    expect(calls).toContain("GET /api/gallery");
    expect(window.localStorage.getItem("nb-gallery-migrated-v1")).toBe("1");
  });

  it("deletes through the API", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const { deleteFromGallery } = await import("./galleryStorage");

    await expect(deleteFromGallery("art-1")).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("/api/gallery/art-1", { method: "DELETE" });
  });
});
