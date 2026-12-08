import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";
import { LENIGO_ONLY_ROUTES, SHARED_ROUTES } from "@/lib/custom-domains";
import { cleanHost, isPlatformHost } from "@/lib/hostnames";
import { SLUG_PATTERN } from "@/lib/permissions";
import { activeDomainFor, routeForHost } from "@/server/domain-routing";

/**
 * Next.js 16 Proxy (formerly middleware). Runs on the Node.js runtime before every
 * matched request: refreshes the Supabase session and sends signed-out visitors to /login.
 *
 * Community domains (services/domains.ts):
 * - On a live one, short paths map onto that community: `/` → /c/<home>,
 *   `/web-development/roadmap` → /c/<home>/web-development/roadmap.
 * - On Lenigo's own domain, /c/<community>/… redirects to the community's live domain, if it has one.
 * - A domain that isn't live yet serves nothing but /api/domain-check.
 */
export async function proxy(request: NextRequest) {
  const host = cleanHost(request.headers.get("host"));
  if (!host || isPlatformHost(host)) return onLenigo(request);

  let route;
  try {
    route = await routeForHost(host);
  } catch (e) {
    console.error("[proxy] domain lookup failed", e);
    return new NextResponse("Lenigo is having trouble right now. Try again in a minute.", { status: 503 });
  }
  if (!route) return onLenigo(request); // another of the project's own aliases

  const { pathname, search } = request.nextUrl;
  if (route.status !== "ACTIVE") {
    if (pathname === "/api/domain-check") return updateSession(request);
    return toLenigo(request, `/c/${route.slug}`);
  }

  const home = route.slug;
  // Redirects stay on this domain. Built from the Host header, which just matched a live domain
  // (nextUrl's origin can be the server's own hostname instead, e.g. in `next dev`).
  const origin = `${request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https" ? "https" : "http"}://${request.headers.get("host")}`;
  const parts = pathname.split("/"); // ["", first, ...]
  const first = parts[1] ?? "";

  // Long-form links (/c/<home>/…) still work here: they go to the short form.
  if (first === "c") {
    if (!parts[2]) return NextResponse.redirect(new URL("/" + search, origin));
    if (parts[2] === home) return NextResponse.redirect(new URL("/" + parts.slice(3).join("/") + search, origin));
    return toLenigo(request); // another community: only on Lenigo's own domain
  }
  if ((LENIGO_ONLY_ROUTES as readonly string[]).includes(first)) return toLenigo(request);
  // Lenigo's own routes, plus framework/static files (`_next/…`, `robots.txt`, `.well-known`): a space
  // slug never starts with `_` or `.`, nor contains a dot.
  if ((SHARED_ROUTES as readonly string[]).includes(first) || /^[_.]|\./.test(first)) return updateSession(request, { home, origin });

  return updateSession(request, { home, origin, rewriteTo: `/c/${home}${pathname === "/" ? "" : pathname}` });
}

/** Lenigo's own domain: as before, except a community with a live domain is sent there. */
async function onLenigo(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const parts = pathname.split("/");
  const slug = parts[2];
  // Settings stays reachable here, so a broken domain can always be fixed or removed.
  if (parts[1] === "c" && slug && SLUG_PATTERN.test(slug) && parts[3] !== "settings" && (request.method === "GET" || request.method === "HEAD")) {
    const domain = await activeDomainFor(slug).catch(() => null);
    if (domain) {
      const target = new URL("/" + parts.slice(3).join("/") + search, `https://${domain}`);
      if (process.env.NODE_ENV !== "production") {
        target.protocol = request.nextUrl.protocol;
        target.port = request.nextUrl.port;
      }
      // Temporary (307), so browsers don't keep sending people there if the domain is removed.
      return NextResponse.redirect(target, 307);
    }
  }
  return updateSession(request);
}

/** The same path (or `path`) on Lenigo's own domain (NEXT_PUBLIC_APP_URL). */
function toLenigo(request: NextRequest, path?: string) {
  const app = process.env.NEXT_PUBLIC_APP_URL;
  let target: URL | null = null;
  try {
    if (app) target = new URL(path ?? request.nextUrl.pathname + request.nextUrl.search, app);
  } catch {}
  const appHost = target && cleanHost(target.host);
  // Misconfigured (or pointing at a community domain, which could loop): just say not found.
  if (!target || !appHost || !isPlatformHost(appHost)) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(target);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
