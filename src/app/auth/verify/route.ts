import { fromThisSite } from "@/lib/request-origin";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { syncUserFromAuth } from "@/server/auth/session";
import { NotInvitedError } from "@/server/auth/eligibility";
import { safeNext } from "@/lib/safe-next";
import { redeemInvite } from "@/server/services/invites";

const Body = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  // Supabase codes are 6 digits by default (configurable up to 10).
  code: z.string().trim().regex(/^\d{6,10}$/),
  next: z.string().max(2048).optional(),
  /** Invite token from /invite/<token>: accepted as soon as the code checks out. */
  invite: z.string().min(16).max(128).optional(),
});

/**
 * Checks the emailed sign-in code on the server, sets the session cookies, and syncs the
 * user row (super-admin promotion + LOGIN log), like /auth/confirm does for links.
 * Supabase rate-limits and expires codes; wrong codes are refused there.
 */
export async function POST(request: NextRequest) {
  // Same-origin only: a cross-site form must not be able to drive a sign-in.
  if (!fromThisSite(request, { requireOrigin: true })) {
    return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter the code from your email." }, { status: 400 });
  }
  const { email, code } = parsed.data;
  const next = safeNext(parsed.data.next, "/c");

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "email" });
  if (error || !data.user) {
    // Same message for wrong and expired codes; don't help anyone guess.
    return NextResponse.json({ error: "That code is wrong or has expired. Check it, or send a new one." }, { status: 401 });
  }

  let row;
  try {
    row = await syncUserFromAuth(data.user, { logLogin: true, invite: parsed.data.invite });
  } catch (e) {
    if (!(e instanceof NotInvitedError)) throw e;
    await supabase.auth.signOut();
    return NextResponse.json(
      { error: "There's no Lenigo account for this email yet. Open the invite link your community sent you, or ask them for one." },
      { status: 403 },
    );
  }
  if (row.deactivatedAt) {
    await supabase.auth.signOut();
    return NextResponse.json({ error: "This account has been deactivated. Contact your community lead or the Lenigo team." }, { status: 403 });
  }
  if (parsed.data.invite) {
    // Signed in either way; if accepting fails, the invite page shows why (wrong address, used up…).
    try {
      const { redirectTo } = await redeemInvite(row, parsed.data.invite);
      return NextResponse.json({ next: redirectTo });
    } catch {
      return NextResponse.json({ next: `/invite/${encodeURIComponent(parsed.data.invite)}` });
    }
  }
  return NextResponse.json({ next });
}
