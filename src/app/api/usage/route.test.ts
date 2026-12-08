import { describe, expect, it, vi } from "vitest";

vi.mock("@/utils/server/withApiAuth", () => ({
  withApiAuth: vi.fn(async () => ({
    ok: true,
    session: { user: { email: "family@example.com" } },
    apiKey: "test-key",
  })),
}));

vi.mock("@/utils/server/usageStore", () => ({
  getTodayUsage: vi.fn(async () => ({
    date: "2026-12-09",
    counts: { "family@example.com": 3, "other@example.com": 2 },
    total: 5,
  })),
}));

import { GET } from "./route";

describe("GET /api/usage", () => {
  it("returns the family total and the caller's own count", async () => {
    const response = await GET();
    const payload = await response.json();
    expect(payload).toEqual({ date: "2026-12-09", total: 5, mine: 3 });
  });
});
