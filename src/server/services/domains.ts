import "server-only";
import { and, eq, gt, or } from "drizzle-orm";
import { db } from "@/server/db";
import { communities, communityDomains } from "@/server/db/schema";
import { env } from "@/server/env";
import { logActivity } from "@/server/activity";
import { fail, type CommunityAccess } from "@/server/auth/access";
import { community as communityRules, global } from "@/lib/permissions";
import { parseDomainInput } from "@/lib/hostnames";
import { forgetDomain } from "@/server/domain-routing";
import {
  addProjectDomain,
  getDomainConfig,
  getProjectDomain,
  removeProjectDomain,
  vercelConfigured,
  verifyProjectDomain,
  type DomainConfig,
  type ProjectDomain,
} from "@/server/vercel";

/**
 * A community's own domain. Its Owner or an Admin (or a Super Admin, through the override) links it;
 * Lenigo attaches it to the Vercel project and shows the DNS records to add at the registrar.
 *
 * It goes live (ACTIVE) only when all three hold:
 *   1. Vercel says the project owns it (`verified`),
 *   2. Vercel says DNS points at us and it can issue a certificate (`misconfigured: false`),
 *   3. https://<domain>/api/domain-check answers with this row's id, so it really serves Lenigo.
 * Until then nothing routes to it or redirects to it. A live domain that fails two checks in a
 * row goes back to PENDING, which stops the redirect.
 */

export type DomainRecord = { type: string; name: string; value: string };
export type CommunityDomain = typeof communityDomains.$inferSelect;

const CHECK_COOLDOWN_MS = 10_000;
/** The daily re-check keeps trying a pending domain for this long after it was added. */
const PENDING_RETRY_MS = 14 * 86_400_000;

function assertCanManage(access: CommunityAccess) {
  if (!communityRules.canManageDomain(access.role) && !global.overridesCommunities(access.user.globalRole)) throw fail.forbidden("Only the Community Lead, its Admins or a Super Admin can change the domain.");
}

export async function getCommunityDomain(communityId: string): Promise<CommunityDomain | null> {
  const [row] = await db.select().from(communityDomains).where(eq(communityDomains.communityId, communityId)).limit(1);
  return row ?? null;
}

/** What the settings page shows. */
export async function domainSettings(access: CommunityAccess) {
  assertCanManage(access);
  return { domain: await getCommunityDomain(access.community.id), available: vercelConfigured() };
}

export async function addDomain(access: CommunityAccess, input: string) {
  assertCanManage(access);
  if (!vercelConfigured()) throw fail.badRequest("Custom domains aren't set up on this Lenigo yet. Ask a Super Admin.");
  const parsed = parseDomainInput(input);
  if ("error" in parsed) throw fail.badRequest(parsed.error);
  const { hostname } = parsed;

  if (await getCommunityDomain(access.community.id)) throw fail.conflict("This community already has a domain. Remove it first to use another.");
  const [taken] = await db.select({ id: communityDomains.id }).from(communityDomains).where(eq(communityDomains.hostname, hostname)).limit(1);
  if (taken) throw fail.conflict("That domain is already linked to a Lenigo community.");

  // Claim it in our table first (the unique indexes settle any race), then attach it on Vercel.
  let row: CommunityDomain;
  try {
    [row] = await db
      .insert(communityDomains)
      .values({ communityId: access.community.id, hostname, createdById: access.user.id })
      .returning();
  } catch {
    throw fail.conflict("That domain, or a domain for this community, was just added. Refresh the page.");
  }

  const added = await addProjectDomain(hostname);
  if (!added.ok) {
    await db.delete(communityDomains).where(eq(communityDomains.id, row.id));
    throw fail.badRequest(
      added.status === 409
        ? "That domain is already connected to another Vercel project. Remove it there first."
        : `Vercel couldn't add that domain: ${added.message}`,
    );
  }

  await logActivity({
    actorUserId: access.user.id,
    actionType: "DOMAIN_ADDED",
    communityId: access.community.id,
    entityType: "community_domain",
    entityId: row.id,
    metadata: { hostname },
  });
  return checkDomain(row, added.data);
}

export async function removeDomain(access: CommunityAccess) {
  assertCanManage(access);
  const row = await getCommunityDomain(access.community.id);
  if (!row) throw fail.notFound("This community has no custom domain.");
  // Detach it on Vercel first, so no domain is left pointing at us that we no longer track.
  const res = await removeProjectDomain(row.hostname);
  if (!res.ok && res.status !== 404) throw fail.badRequest(`Vercel couldn't remove the domain: ${res.message}`);
  await db.transaction(async (tx) => {
    await tx.delete(communityDomains).where(eq(communityDomains.id, row.id));
    await logActivity(
      {
        actorUserId: access.user.id,
        actionType: "DOMAIN_REMOVED",
        communityId: access.community.id,
        entityType: "community_domain",
        entityId: row.id,
        metadata: { hostname: row.hostname, wasLive: row.status === "ACTIVE" },
      },
      tx,
    );
  });
  forgetDomain(row.hostname, access.community.slug);
  return { ok: true };
}

/** "Check now" on the settings page. */
export async function checkCommunityDomain(access: CommunityAccess) {
  assertCanManage(access);
  const row = await getCommunityDomain(access.community.id);
  if (!row) throw fail.notFound("This community has no custom domain.");
  if (row.lastCheckedAt && Date.now() - row.lastCheckedAt.getTime() < CHECK_COOLDOWN_MS) return row;
  return checkDomain(row);
}

/** For /cron/domains: live domains, and pending ones added in the last two weeks. */
export async function recheckDomains() {
  if (!vercelConfigured()) return { checked: 0, live: 0 };
  const rows = await db
    .select()
    .from(communityDomains)
    .where(or(eq(communityDomains.status, "ACTIVE"), and(eq(communityDomains.status, "PENDING"), gt(communityDomains.createdAt, new Date(Date.now() - PENDING_RETRY_MS)))));
  let live = 0;
  for (const row of rows) {
    const after = await checkDomain(row).catch((e) => {
      console.error(`[domains] check ${row.hostname} failed`, e);
      return row;
    });
    if (after.status === "ACTIVE") live++;
  }
  return { checked: rows.length, live };
}

/** Asks Vercel and the domain itself, then records the outcome. */
async function checkDomain(row: CommunityDomain, known?: ProjectDomain): Promise<CommunityDomain> {
  const { live, records, problem } = await probe(row, known);
  const now = new Date();
  const [slugRow] = await db.select({ slug: communities.slug }).from(communities).where(eq(communities.id, row.communityId)).limit(1);

  let status = row.status;
  let failedChecks = 0;
  let event: "DOMAIN_VERIFIED" | "DOMAIN_LAPSED" | null = null;
  if (live) {
    if (row.status === "PENDING") event = "DOMAIN_VERIFIED";
    status = "ACTIVE";
  } else if (row.status === "ACTIVE") {
    failedChecks = row.failedChecks + 1;
    if (failedChecks >= 2) {
      status = "PENDING";
      event = "DOMAIN_LAPSED";
      failedChecks = 0;
    }
  }

  const updated = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(communityDomains)
      .set({
        status,
        records: records ?? row.records,
        lastError: live ? null : problem,
        failedChecks,
        lastCheckedAt: now,
        verifiedAt: event === "DOMAIN_VERIFIED" ? now : row.verifiedAt,
        updatedAt: now,
      })
      .where(eq(communityDomains.id, row.id))
      .returning();
    if (event) {
      await logActivity(
        { actorUserId: null, actionType: event, communityId: row.communityId, entityType: "community_domain", entityId: row.id, metadata: { hostname: row.hostname, problem } },
        tx,
      );
    }
    return u;
  });
  if (!updated) return row; // removed meanwhile
  if (status !== row.status && slugRow) forgetDomain(row.hostname, slugRow.slug);
  return updated;
}

async function probe(row: CommunityDomain, known?: ProjectDomain): Promise<{ live: boolean; records: DomainRecord[] | null; problem: string }> {
  let pd: ProjectDomain | undefined = known;
  if (!pd) {
    let got = await getProjectDomain(row.hostname);
    // Someone removed it in the Vercel dashboard: attach it again.
    if (!got.ok && got.status === 404) got = await addProjectDomain(row.hostname);
    if (!got.ok) return { live: false, records: null, problem: got.message };
    pd = got.data;
  }
  if (!pd.verified) {
    const v = await verifyProjectDomain(row.hostname);
    if (v.ok) pd = { ...pd, ...v.data, verification: v.data.verified ? [] : pd.verification };
  }
  const cfg = await getDomainConfig(row.hostname);
  const records = buildRecords(row.hostname, pd, cfg.ok ? cfg.data : null);
  if (!pd.verified) return { live: false, records, problem: "Waiting for the TXT record that proves you own the domain." };
  if (!cfg.ok) return { live: false, records, problem: cfg.message };
  if (String(cfg.data.misconfigured) !== "false") return { live: false, records, problem: "Waiting for the DNS record. Changes can take a few minutes, sometimes up to 48 hours." };
  const served = await servesLenigo(row);
  if (!served) return { live: false, records, problem: "DNS looks right. Waiting for the secure (HTTPS) certificate, which usually takes a few minutes." };
  return { live: true, records, problem: "" };
}

/** The records to paste at the registrar, from what Vercel recommends for this project. */
function buildRecords(hostname: string, pd: ProjectDomain, cfg: DomainConfig | null): DomainRecord[] {
  const apex = pd.apexName || hostname;
  const rel = (name: string) => (name === apex ? "@" : name.endsWith(`.${apex}`) ? name.slice(0, -apex.length - 1) : name);
  const out: DomainRecord[] = [];
  if (hostname === apex) {
    const ip = [...(cfg?.recommendedIPv4 ?? [])].sort((a, b) => a.rank - b.rank)[0]?.value?.[0] ?? "76.76.21.21";
    out.push({ type: "A", name: "@", value: ip });
  } else {
    const cname = [...(cfg?.recommendedCNAME ?? [])].sort((a, b) => a.rank - b.rank)[0]?.value ?? "cname.vercel-dns.com";
    out.push({ type: "CNAME", name: rel(hostname), value: cname.replace(/\.$/, "") });
  }
  if (!pd.verified) {
    for (const v of pd.verification ?? []) if (v.type === "TXT") out.push({ type: "TXT", name: rel(v.domain), value: v.value });
  }
  return out;
}

/** Fetches https://<domain>/api/domain-check and expects this row's id back. */
async function servesLenigo(row: CommunityDomain): Promise<boolean> {
  // Outside production: plain HTTP on the dev port, or a stand-in the scenario tests run.
  const stand = env.NODE_ENV !== "production" ? process.env.DOMAIN_CHECK_BASE_URL : undefined;
  const origin =
    env.NODE_ENV === "production" ? `https://${row.hostname}` : stand ? `${stand}/${row.hostname}` : `http://${row.hostname}:${process.env.PORT ?? 3000}`;
  try {
    const res = await fetch(`${origin}/api/domain-check`, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { id?: string } | null;
    return body?.id === row.id;
  } catch {
    return false;
  }
}

/** For /api/domain-check: the id of the domain row for this Host, so a check can tell it reached us. */
export async function domainIdForHost(host: string): Promise<string | null> {
  const [row] = await db.select({ id: communityDomains.id }).from(communityDomains).where(eq(communityDomains.hostname, host)).limit(1);
  return row?.id ?? null;
}
