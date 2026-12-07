import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

// The link in Supabase Auth emails (supabase/templates/magic_link.html) lands
// here with a one-time token_hash. verifyOtp turns it into a login on THIS
// device (the session cookies are set on this response), then we go on to
// `next`, for example /invite/<token>.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const next = safeNext(searchParams.get("next"), request.nextUrl.origin);

  if (tokenHash && type) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    if (!error) return NextResponse.redirect(new URL(next, request.url));
  }
  // Expired or already used link: log in normally instead.
  return NextResponse.redirect(new URL("/login", request.url));
}
