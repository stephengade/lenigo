/**
 * The origin the browser used for this request. On a community's own domain this is that domain;
 * `request.nextUrl.origin` can be the server's own hostname instead (e.g. in `next dev`).
 */
export function requestOrigin(request: Request): string {
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))?.split(",")[0].trim();
  const url = new URL(request.url);
  if (!host) return url.origin;
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim() || url.protocol.replace(":", "");
  return `${proto === "https" ? "https" : "http"}://${host}`;
}

/**
 * Cross-site request forgery guard, on top of the SameSite=Lax session cookie: a browser always
 * sends Origin on writes, so a write from another site (or a sibling subdomain, which SameSite
 * would let through) is refused. With `requireOrigin`, a request without Origin is refused too.
 */
export function fromThisSite(request: Request, { requireOrigin = false } = {}): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return !requireOrigin;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const own = [new URL(request.url).host, request.headers.get("x-forwarded-host"), request.headers.get("host")];
  return own.some((h) => h && h.split(",")[0].trim() === host);
}
