import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetImage = vi.hoisted(() => vi.fn());

vi.mock("@/utils/server/withApiAuth", () => ({
  withApiAuth: vi.fn(async () => ({
    ok: true,
    session: { user: { email: "family@example.com" } },
    apiKey: "test-key",
  })),
}));

vi.mock("@/utils/server/galleryStore", () => ({
  getSharedGalleryImage: mockGetImage,
}));

import { GET } from "./route";

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("GET /api/gallery/[id]/image", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("streams the image with its content type", async () => {
    mockGetImage.mockResolvedValue({
      stream: new Response("PNGDATA").body,
      contentType: "image/png",
    });
    const response = await GET(new Request("http://localhost"), params("art-1"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(await response.text()).toBe("PNGDATA");
  });

  it("returns 404 for a missing item", async () => {
    mockGetImage.mockResolvedValue(null);
    const response = await GET(new Request("http://localhost"), params("nope"));
    expect(response.status).toBe(404);
  });
});
