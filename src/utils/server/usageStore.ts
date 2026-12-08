/**
 * Per-user daily generation counts in Vercel Blob (`usage/<date>.json`),
 * kept so the family can see how much the app is being used — the Gemini
 * quota itself is still enforced by Google. Recording is best-effort: a
 * storage failure must never fail a generation, so errors are only logged.
 */

import { get, put } from "@vercel/blob";

import { logger } from "@/utils/server/logger";

/** Today's date in Asia/Tokyo as YYYY-MM-DD (en-CA formats ISO-style). */
export function todayInTokyo(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function pathnameFor(date: string): string {
  return `usage/${date}.json`;
}

async function readCounts(date: string): Promise<Record<string, number>> {
  const result = await get(pathnameFor(date), { access: "private" });
  if (!result || result.statusCode !== 200) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(await new Response(result.stream).text());
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, number>;
    }
  } catch {
    // A corrupt counts file restarts from zero for the day.
  }
  return {};
}

export async function recordGeneration(email: string): Promise<void> {
  try {
    const date = todayInTokyo();
    const counts = await readCounts(date);
    counts[email] = (counts[email] ?? 0) + 1;
    await put(pathnameFor(date), JSON.stringify(counts), {
      access: "private",
      contentType: "application/json",
      allowOverwrite: true,
      addRandomSuffix: false,
    });
  } catch (error) {
    logger.error("usage recording failed", error, { email });
  }
}

export async function getTodayUsage(): Promise<{
  date: string;
  counts: Record<string, number>;
  total: number;
}> {
  const date = todayInTokyo();
  const counts = await readCounts(date);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return { date, counts, total };
}
