import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { HOME_HEADER } from "@/lib/custom-domains";

type Options = {
  /** On a community's own domain: that community's slug, passed to pages in HOME_HEADER. */
  home?: string | null;
  /** Serve this internal path instead (the custom domain's short paths map onto /c/<community>/…). */
  rewriteTo?: string;
  /** The custom domain's origin, for the sign-in redirect (else the request's own). */
  origin?: string;
};

/** Refreshes the Supabase session cookie on every request. Authorization happens in layouts and the API. */
export async function updateSession(request: NextRequest, { home = null, rewriteTo, origin }: Options = {}) {
  // Rebuilt after every cookie change, so pages see the refreshed session. The browser's own copy of
  // HOME_HEADER is always dropped: only the proxy decides which community a domain belongs to.
  const respond = () => {
    const headers = new Headers(request.headers);
    headers.delete(HOME_HEADER);
    if (home) headers.set(HOME_HEADER, home);
    if (!rewriteTo) return NextResponse.next({ request: { headers } });
    const url = request.nextUrl.clone();
    url.pathname = rewriteTo;
    return NextResponse.rewrite(url, { request: { headers } });
  };
  let response = respond();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          toSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = respond();
          toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;
  const served = rewriteTo ?? path;

  // Signed-out visitors to private areas go to /login and come back afterwards (to the address they typed).
  if (!signedIn && (served.startsWith("/admin") || served.startsWith("/c/") || served === "/c")) {
    const url = new URL("/login", origin ?? request.nextUrl.origin);
    url.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }

  return response;
}
