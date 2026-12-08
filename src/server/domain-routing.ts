import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { communities, communityDomains } from "@/server/db/schema";

/**
 * Domain lookups for the proxy and for links in emails, cached in memory for a minute so a page
 * view doesn't cost a query. Changes made on this server instance drop their entries at once;
 * other instances catch up within the minute.
 */

export type HostRoute = { slug: string; status: "PENDING" | "ACTIVE" };

const TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;

type Entry<T> = { at: number; value: T };
const byHost = new Map<string, Entry<HostRoute | null>>();
const bySlug = new Map<string, Entry<string | null>>();

function fresh<T>(map: Map<string, Entry<T>>, key: string): Entry<T> | undefined {
  const e = map.get(key);
  return e && Date.now() - e.at < TTL_MS ? e : undefined;
}

function put<T>(map: Map<string, Entry<T>>, key: string, value: T) {
  if (map.size >= MAX_ENTRIES) map.clear(); // bounded: junk Host headers can't grow it forever
  map.set(key, { at: Date.now(), value });
}

/** The community a (clean, lowercase) host belongs to, with its status, or null. */
export async function routeForHost(host: string): Promise<HostRoute | null> {
  const hit = fresh(byHost, host);
  if (hit) return hit.value;
  const [row] = await db
    .select({ slug: communities.slug, status: communityDomains.status })
    .from(communityDomains)
    .innerJoin(communities, eq(communities.id, communityDomains.communityId))
    .where(eq(communityDomains.hostname, host))
    .limit(1);
  const value = row ?? null;
  put(byHost, host, value);
  return value;
}

/**
 * The community's live domain, or null if it has none (or it isn't live yet). Pass `tx` inside a
 * transaction, so the lookup doesn't take a second connection.
 */
export async function activeDomainFor(slug: string, tx: Pick<typeof db, "select"> = db): Promise<string | null> {
  const hit = fresh(bySlug, slug);
  if (hit) return hit.value;
  const [row] = await tx
    .select({ hostname: communityDomains.hostname })
    .from(communityDomains)
    .innerJoin(communities, eq(communities.id, communityDomains.communityId))
    .where(and(eq(communities.slug, slug), eq(communityDomains.status, "ACTIVE")))
    .limit(1);
  const value = row?.hostname ?? null;
  put(bySlug, slug, value);
  return value;
}

export function forgetDomain(hostname: string | null, slug: string) {
  if (hostname) byHost.delete(hostname);
  bySlug.delete(slug);
}

/** Origin for a community's links in emails: its live domain, else Lenigo's. No trailing slash. */
export async function communityOrigin(slug: string, appUrl: string, tx?: Pick<typeof db, "select">) {
  const domain = await activeDomainFor(slug, tx).catch(() => null);
  return domain ? `https://${domain}` : appUrl.replace(/\/$/, "");
}
