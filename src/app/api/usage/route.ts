import { NextResponse } from "next/server";

import { handleApiError } from "@/utils/server/api-helpers";
import { getTodayUsage } from "@/utils/server/usageStore";
import { withApiAuth } from "@/utils/server/withApiAuth";

export const runtime = "nodejs";

export async function GET() {
  const auth = await withApiAuth("usage");
  if (!auth.ok) return auth.response;

  try {
    const { date, counts, total } = await getTodayUsage();
    const email = auth.session.user?.email ?? "unknown";
    return NextResponse.json({ date, total, mine: counts[email] ?? 0 });
  } catch (error) {
    return handleApiError(error, "usage", auth.session.user?.email ?? "unknown");
  }
}
