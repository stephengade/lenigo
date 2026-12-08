import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { TopBar } from "@/components/shell/top-bar";
import { PageHeader, Panel } from "@/components/page-header";
import { ButtonLink } from "@/components/button-link";
import { DomainPanel } from "@/components/community/domain-panel";
import { pageCommunity, titleNames } from "@/server/auth/guards";
import { domainSettings } from "@/server/services/domains";
import { getHome } from "@/server/home";
import { env } from "@/server/env";
import { communityHref } from "@/lib/paths";
import { community as rules, global } from "@/lib/permissions";

export async function generateMetadata({ params }: { params: Promise<{ community: string }> }) {
  const n = await titleNames((await params).community);
  return { title: n ? `Settings · ${n.community}` : "Settings" };
}

/** Community settings. For now: its own domain (Community Lead, community Admins, Super Admins). */
export default async function CommunitySettingsPage({ params }: { params: Promise<{ community: string }> }) {
  const { community: slug } = await params;
  const access = await pageCommunity(slug);
  const home = await getHome();
  if (!rules.canManageDomain(access.role) && !global.overridesCommunities(access.user.globalRole)) redirect(communityHref(home, slug));
  const { domain, available } = await domainSettings(access);
  const freeAddress = `${env.NEXT_PUBLIC_APP_URL.replace(/^https?:\/\//, "").replace(/\/$/, "")}/c/${slug}`;

  return (
    <div className="min-h-dvh">
      <TopBar user={access.user}>
        <span className="truncate text-sm font-semibold">{access.community.name}</span>
      </TopBar>
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <ButtonLink href={communityHref(home, slug)} variant="ghost" size="sm" className="mb-4 -ml-2">
          <ChevronLeft /> {access.community.name}
        </ButtonLink>
        <PageHeader title="Settings" description="Only the Community Lead, community Admins and Super Admins can see this page." />
        <Panel>
          <section className="rounded-2xl bg-card p-5 shadow-card sm:p-6">
            <h2 className="mb-3 font-display text-lg font-bold">Custom domain</h2>
            <DomainPanel
              communitySlug={slug}
              available={available}
              freeAddress={freeAddress}
              domain={
                domain
                  ? {
                      hostname: domain.hostname,
                      status: domain.status,
                      records: domain.records,
                      lastError: domain.lastError,
                      lastCheckedAt: domain.lastCheckedAt?.toISOString() ?? null,
                    }
                  : null
              }
            />
          </section>
        </Panel>
      </main>
    </div>
  );
}
