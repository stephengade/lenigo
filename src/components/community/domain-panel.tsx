"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Globe, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api, apiError } from "@/lib/api";

export type DomainView = {
  hostname: string;
  status: "PENDING" | "ACTIVE";
  records: { type: string; name: string; value: string }[];
  lastError: string | null;
  lastCheckedAt: string | null;
};

export function DomainPanel({
  communitySlug,
  domain,
  available,
  freeAddress,
}: {
  communitySlug: string;
  domain: DomainView | null;
  available: boolean;
  /** The community's address on Lenigo's own domain, e.g. lenigo.vercel.app/c/gdg-oau. */
  freeAddress: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [hostname, setHostname] = useState("");
  const [confirming, setConfirming] = useState(false);
  const c = api.c({ community: communitySlug });

  const act = (fn: () => Promise<{ error: unknown }>, success?: string) =>
    start(async () => {
      const { error } = await fn();
      if (error) return void toast.error(apiError(error));
      if (success) toast.success(success);
      setConfirming(false);
      router.refresh();
    });

  if (!domain) {
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => c.domain.post({ hostname }), "Domain added. Now add the DNS records below.");
        }}
      >
        <p className="text-sm text-muted-foreground">
          Your community lives at <span className="font-medium text-foreground">{freeAddress}</span>. Link a domain you own and members can use it instead,
          for example <span className="font-medium text-foreground">learn.yourcommunity.org</span>. A subdomain like that is easiest: it takes one DNS record.
        </p>
        {available ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="domain">Domain</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="domain"
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  placeholder="learn.yourcommunity.org"
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
                <Button type="submit" disabled={pending || hostname.trim().length < 3}>
                  {pending ? <Loader2 className="animate-spin" /> : <Globe />} Add domain
                </Button>
              </div>
            </div>
          </>
        ) : (
          <p className="rounded-2xl bg-sun-soft px-4 py-3 text-sm text-sun-foreground">
            Custom domains aren&rsquo;t switched on for this Lenigo yet. A Super Admin needs to connect it to the hosting account first.
          </p>
        )}
      </form>
    );
  }

  const live = domain.status === "ACTIVE";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-base font-semibold break-all">{domain.hostname}</span>
        {live ? <Badge variant="mint">Live</Badge> : <Badge variant="sun">Waiting for DNS</Badge>}
      </div>

      {live ? (
        <p className="text-sm text-muted-foreground">
          Members now use <span className="font-medium text-foreground">https://{domain.hostname}</span>. Links to {freeAddress} send them there. They sign in once on
          the new address; their account and progress are the same.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Add {domain.records.length > 1 ? "these records" : "this record"} where you manage your domain&rsquo;s DNS (your registrar, or a service like Cloudflare).
            Lenigo checks again every day, or press Check now. Until it&rsquo;s live, members keep using {freeAddress}.
          </p>
          <RecordsTable records={domain.records} />
          <p className="text-xs text-muted-foreground">
            Some providers want the full name instead (for example <span className="font-mono">learn.yourcommunity.org</span>), and some add the domain for you. On
            Cloudflare, set the record to &ldquo;DNS only&rdquo; (grey cloud).
          </p>
        </>
      )}

      {domain.lastError && !live ? <p className="text-sm text-muted-foreground">Status: {domain.lastError}</p> : null}
      {domain.lastError && live ? <p className="text-sm text-destructive">The last check failed: {domain.lastError}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={pending} onClick={() => act(() => c.domain.check.post())}>
          {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check now
        </Button>
        {confirming ? (
          <>
            <Button variant="destructive" size="sm" disabled={pending} onClick={() => act(() => c.domain.delete(), "Domain removed")}>
              Yes, remove {domain.hostname}
            </Button>
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => setConfirming(true)}>
            {live ? "Remove or change domain" : "Remove"}
          </Button>
        )}
        {domain.lastCheckedAt ? (
          <span className="text-xs text-muted-foreground">Checked {new Date(domain.lastCheckedAt).toLocaleString()}</span>
        ) : null}
      </div>
      {confirming && live ? (
        <p className="text-sm text-muted-foreground">Members go back to {freeAddress}. To use a different domain, remove this one, then add the new one.</p>
      ) : null}
    </div>
  );
}

function RecordsTable({ records }: { records: DomainView["records"] }) {
  return (
    <div className="overflow-x-auto rounded-2xl bg-card shadow-card ring-1 ring-foreground/5">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">Type</th>
            <th className="px-4 py-2 font-medium">Name</th>
            <th className="px-4 py-2 font-medium">Value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {records.map((r) => (
            <tr key={`${r.type}:${r.name}`}>
              <td className="px-4 py-2.5 font-mono font-semibold">{r.type}</td>
              <td className="px-4 py-2.5">
                <CopyText text={r.name} />
              </td>
              <td className="px-4 py-2.5">
                <CopyText text={r.value} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex max-w-full items-center gap-1.5 rounded-md text-left font-mono break-all hover:text-primary"
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      title="Copy"
    >
      {text} {copied ? <Check className="size-3.5 shrink-0" /> : <Copy className="size-3.5 shrink-0 opacity-50" />}
    </button>
  );
}
