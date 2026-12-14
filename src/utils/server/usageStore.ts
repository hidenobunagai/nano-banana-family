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

/**
 * Keys that must never be copied into a plain object built from parsed JSON:
 * assigning `counts["__proto__"]` invokes the prototype setter instead of
 * creating an own property, so such a key would silently vanish (or, with an
 * object value, mutate the prototype). Generation counts are keyed by the
 * caller's email, so these names can never be legitimate keys.
 */
const UNSAFE_COUNT_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Validate the parsed counts file. The file is a single JSON blob rewritten
 * on every generation, so one malformed entry (an interrupted or hand-edited
 * write, or an entry written by an older build) must not poison the totals:
 * a string value makes `recordGeneration` concatenate instead of adding
 * (`"2" + 1 === "21"`) and makes the total a string, a negative or fractional
 * value produces counts no real generation sequence can produce, and a
 * non-finite or non-numeric value turns the total into `NaN`. Keep only
 * entries whose value is a finite, non-negative integer; drop the rest.
 */
function sanitizeCounts(parsed: unknown): Record<string, number> {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const counts: Record<string, number> = {};
  let dropped = 0;
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (
      key.length === 0 ||
      UNSAFE_COUNT_KEYS.has(key) ||
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      !Number.isInteger(value) ||
      value < 0
    ) {
      dropped += 1;
      continue;
    }
    counts[key] = value;
  }
  if (dropped > 0) {
    logger.warn("usage counts dropped invalid entries", { dropped });
  }
  return counts;
}

async function readCounts(date: string): Promise<Record<string, number>> {
  const result = await get(pathnameFor(date), { access: "private" });
  if (!result || result.statusCode !== 200) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(await new Response(result.stream).text());
    return sanitizeCounts(parsed);
  } catch {
    // A corrupt counts file restarts from zero for the day.
    return {};
  }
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
