import { beforeEach, describe, expect, it, vi } from "vitest";

const blobStore = vi.hoisted(() => new Map<string, string>());

vi.mock("@vercel/blob", () => ({
  put: vi.fn(async (pathname: string, body: string) => {
    blobStore.set(pathname, body);
    return { pathname, url: `https://blob.test/${pathname}` };
  }),
  get: vi.fn(async (pathname: string) => {
    const body = blobStore.get(pathname);
    if (body === undefined) return null;
    return {
      statusCode: 200,
      stream: new Response(body).body as ReadableStream<Uint8Array>,
      blob: { contentType: "application/json", size: body.length },
    };
  }),
  del: vi.fn(async () => {}),
}));

vi.mock("@/utils/server/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { getTodayUsage, recordGeneration, todayInTokyo } from "./usageStore";

describe("usageStore", () => {
  beforeEach(() => {
    blobStore.clear();
  });

  it("formats the Tokyo date as YYYY-MM-DD", () => {
    // 2026-12-08 16:30 UTC is 2026-12-09 01:30 in Tokyo.
    expect(todayInTokyo(new Date("2026-12-08T16:30:00Z"))).toBe("2026-12-09");
    expect(todayInTokyo(new Date("2026-12-08T14:59:00Z"))).toBe("2026-12-08");
  });

  it("counts generations per user for the day", async () => {
    await recordGeneration("a@example.com");
    await recordGeneration("a@example.com");
    await recordGeneration("b@example.com");

    const usage = await getTodayUsage();
    expect(usage.total).toBe(3);
    expect(usage.counts).toEqual({ "a@example.com": 2, "b@example.com": 1 });
    expect(usage.date).toBe(todayInTokyo());
  });

  it("starts from zero when nothing was recorded", async () => {
    const usage = await getTodayUsage();
    expect(usage.total).toBe(0);
    expect(usage.counts).toEqual({});
  });
});
