import { timingSafeEqual, createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/server/env";
import { recheckDomains } from "@/server/services/domains";

/**
 * Re-checks community domains: pending ones (for two weeks after they're added) go live once their
 * DNS is right, and a live one that fails two checks in a row goes back to pending, which stops
 * Lenigo sending people there. Call it daily (or more often) with `Authorization: Bearer <CRON_SECRET>`.
 * Off (404) until CRON_SECRET is set.
 */
export async function GET(request: NextRequest) {
  if (!env.CRON_SECRET) return new NextResponse(null, { status: 404 });
  const given = request.headers.get("authorization") ?? "";
  const digest = (s: string) => createHash("sha256").update(s).digest();
  if (!timingSafeEqual(digest(given), digest(`Bearer ${env.CRON_SECRET}`))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await recheckDomains());
}

export const dynamic = "force-dynamic";
