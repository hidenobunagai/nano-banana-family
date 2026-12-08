import { beforeEach, describe, expect, it, vi } from "vitest";

const mockDelete = vi.hoisted(() => vi.fn());

vi.mock("@/utils/server/withApiAuth", () => ({
  withApiAuth: vi.fn(async () => ({
    ok: true,
    session: { user: { email: "family@example.com" } },
    apiKey: "test-key",
  })),
}));

vi.mock("@/utils/server/galleryStore", () => ({
  deleteSharedGalleryItem: mockDelete,
}));

import { DELETE } from "./route";

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("DELETE /api/gallery/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes an existing item", async () => {
    mockDelete.mockResolvedValue(true);
    const response = await DELETE(new Request("http://localhost"), params("art-1"));
    expect(response.status).toBe(200);
    expect(mockDelete).toHaveBeenCalledWith("art-1");
  });

  it("returns 404 for a missing item", async () => {
    mockDelete.mockResolvedValue(false);
    const response = await DELETE(new Request("http://localhost"), params("nope"));
    expect(response.status).toBe(404);
  });
});
