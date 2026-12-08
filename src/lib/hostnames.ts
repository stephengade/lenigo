/**
 * Hostname rules for community domains. Pure, so the proxy, the server and forms share them.
 */

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** Domains nobody can link: the hosting platform's own, and anything local. */
const FORBIDDEN_SUFFIXES = ["vercel.app", "vercel.com", "vercel.dev", "vercel.sh", "now.sh", "localhost", "local", "internal", "test", "example", "invalid"];

/** The host part of NEXT_PUBLIC_APP_URL, lowercase (e.g. "lenigo.vercel.app"). */
export function appHost(appUrl = process.env.NEXT_PUBLIC_APP_URL): string | null {
  try {
    return appUrl ? new URL(appUrl).hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** A Host header without port or trailing dot, lowercase; null if it isn't a plausible hostname. */
export function cleanHost(host: string | null | undefined): string | null {
  if (!host) return null;
  const h = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!h || h.length > 253) return null;
  return h.split(".").every((l) => LABEL.test(l)) ? h : null;
}

/**
 * Lenigo's own hosts: its app domain, Vercel preview URLs and local dev. Requests on these never
 * look up a community domain.
 */
export function isPlatformHost(host: string, app = appHost()): boolean {
  return host === app || host === "localhost" || host === "127.0.0.1" || host.endsWith(".vercel.app");
}

/**
 * Turns what an owner typed ("https://Learn.GDGOAU.com/", "learn.gdgoau.com:443") into a hostname,
 * or explains why it can't be used.
 */
export function parseDomainInput(input: string, app = appHost()): { hostname: string } | { error: string } {
  let raw = input.trim().toLowerCase();
  if (!raw) return { error: "Enter a domain, like learn.yourcommunity.org." };
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: "That doesn't look like a domain." };
  }
  if (url.username || url.password) return { error: "That doesn't look like a domain." };
  const hostname = url.hostname.replace(/\.$/, ""); // URL turns non-ASCII names into punycode (xn--…)
  const labels = hostname.split(".");
  if (hostname.length > 253 || labels.length < 2 || !labels.every((l) => LABEL.test(l))) return { error: "That doesn't look like a domain." };
  if (!TLD.test(labels.at(-1)!)) return { error: "Use a domain name, not an IP address." };
  if (hostname.startsWith("*")) return { error: "Wildcard domains aren't supported." };
  const forbidden = [...FORBIDDEN_SUFFIXES, ...(app ? [app] : [])];
  if (forbidden.some((s) => hostname === s || hostname.endsWith(`.${s}`))) return { error: "That domain can't be linked. Use one your community owns." };
  return { hostname };
}
