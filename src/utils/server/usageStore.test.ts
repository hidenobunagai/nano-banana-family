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

  it("drops invalid count values instead of poisoning the total", async () => {
    blobStore.set(
      `usage/${todayInTokyo()}.json`,
      JSON.stringify({
        "good@example.com": 3,
        "zero@example.com": 0,
        "string@example.com": "2",
        "negative@example.com": -1,
        "fractional@example.com": 1.5,
        "null@example.com": null,
        "object@example.com": { count: 2 },
        "array@example.com": [2],
        "bool@example.com": true,
      }),
    );

    const usage = await getTodayUsage();
    expect(usage.counts).toEqual({ "good@example.com": 3, "zero@example.com": 0 });
    expect(usage.total).toBe(3);
  });

  it("drops a __proto__ key instead of losing it to the prototype setter", async () => {
    blobStore.set(`usage/${todayInTokyo()}.json`, '{"__proto__": 5, "a@example.com": 2}');

    const usage = await getTodayUsage();
    expect(usage.counts).toEqual({ "a@example.com": 2 });
    expect(usage.total).toBe(2);
    expect(Object.prototype).not.toHaveProperty("a@example.com");
  });

  it("records a generation on top of a corrupt counts file without concatenating", async () => {
    blobStore.set(
      `usage/${todayInTokyo()}.json`,
      JSON.stringify({ "a@example.com": "2", "b@example.com": -4 }),
    );

    await recordGeneration("a@example.com");

    const usage = await getTodayUsage();
    expect(usage.counts).toEqual({ "a@example.com": 1 });
    expect(usage.total).toBe(1);
  });

  it("restarts from zero when the counts file is not an object", async () => {
    blobStore.set(`usage/${todayInTokyo()}.json`, JSON.stringify([1, 2, 3]));

    const usage = await getTodayUsage();
    expect(usage.counts).toEqual({});
    expect(usage.total).toBe(0);
  });
});
