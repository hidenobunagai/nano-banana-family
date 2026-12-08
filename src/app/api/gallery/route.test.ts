import { beforeEach, describe, expect, it, vi } from "vitest";

const mockList = vi.hoisted(() => vi.fn());
const mockAdd = vi.hoisted(() => vi.fn());

vi.mock("@/utils/server/withApiAuth", () => ({
  withApiAuth: vi.fn(async () => ({
    ok: true,
    session: { user: { email: "family@example.com" } },
    apiKey: "test-key",
  })),
}));

vi.mock("@/utils/server/galleryStore", () => ({
  listSharedGallery: mockList,
  addSharedGalleryItem: mockAdd,
}));

import { GET, POST } from "./route";

describe("/api/gallery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists items with image URLs and without blob pathnames", async () => {
    mockList.mockResolvedValue([
      {
        id: "art-1",
        createdAt: 200,
        mode: "icon",
        mimeType: "image/png",
        pathname: "gallery/images/art-1.png",
      },
    ]);

    const response = await GET();
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.items).toEqual([
      {
        id: "art-1",
        createdAt: 200,
        mode: "icon",
        mimeType: "image/png",
        imageUrl: "/api/gallery/art-1/image",
      },
    ]);
  });

  it("saves a valid item and returns 201", async () => {
    mockAdd.mockImplementation(async (item: unknown) => ({
      ...(item as object),
      pathname: "gallery/images/art-9.png",
    }));

    const request = new Request("http://localhost/api/gallery", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "art-9",
        createdAt: 123,
        mode: "freestyle",
        prompt: "テスト",
        imageBase64: "QUJD",
        mimeType: "image/png",
      }),
    });
    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(201);
    expect(payload.item.id).toBe("art-9");
    expect(payload.item.imageUrl).toBe("/api/gallery/art-9/image");
    const savedBytes = mockAdd.mock.calls[0][1] as Buffer;
    expect(savedBytes.toString()).toBe("ABC");
  });

  it("rejects an invalid body with 400", async () => {
    const request = new Request("http://localhost/api/gallery", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "freestyle" }),
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(mockAdd).not.toHaveBeenCalled();
  });
});
