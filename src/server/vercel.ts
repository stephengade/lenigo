import "server-only";
import { env } from "@/server/env";

/**
 * The few Vercel REST API calls custom domains need. Server-only: VERCEL_TOKEN never leaves here.
 * https://vercel.com/docs/platforms/multi-tenant-platforms/configuring-domains
 */

export const vercelConfigured = () => Boolean(env.VERCEL_TOKEN && env.VERCEL_PROJECT_ID);

type Res<T> = { ok: true; status: number; data: T } | { ok: false; status: number; message: string };

async function call<T>(method: string, path: string, body?: unknown): Promise<Res<T>> {
  if (!vercelConfigured()) return { ok: false, status: 503, message: "Custom domains aren't set up on this Lenigo yet." };
  const url = new URL(path, env.VERCEL_API_URL);
  if (env.VERCEL_TEAM_ID) url.searchParams.set("teamId", env.VERCEL_TEAM_ID);
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 502, message: "Couldn't reach Vercel. Try again in a minute." };
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: { message?: string; code?: string } }) | null;
  if (!res.ok) {
    const message = json?.error?.message ?? `Vercel answered ${res.status}.`;
    if (res.status >= 500 || res.status === 401 || res.status === 403) console.error(`[vercel] ${method} ${url.pathname} → ${res.status}: ${message}`);
    return { ok: false, status: res.status, message };
  }
  return { ok: true, status: res.status, data: json as T };
}

const project = () => encodeURIComponent(env.VERCEL_PROJECT_ID!);
const d = encodeURIComponent;

export type ProjectDomain = {
  name: string;
  apexName: string;
  verified: boolean;
  verification?: { type: string; domain: string; value: string; reason: string }[];
};

export type DomainConfig = {
  misconfigured: boolean | "true" | "false";
  configuredBy: string | null;
  recommendedCNAME?: { rank: number; value: string }[];
  recommendedIPv4?: { rank: number; value: string[] }[];
};

export const addProjectDomain = (name: string) => call<ProjectDomain>("POST", `/v10/projects/${project()}/domains`, { name });
export const getProjectDomain = (name: string) => call<ProjectDomain>("GET", `/v9/projects/${project()}/domains/${d(name)}`);
export const verifyProjectDomain = (name: string) => call<ProjectDomain>("POST", `/v9/projects/${project()}/domains/${d(name)}/verify`);
export const removeProjectDomain = (name: string) => call<unknown>("DELETE", `/v9/projects/${project()}/domains/${d(name)}`);
export const getDomainConfig = (name: string) =>
  call<DomainConfig>("GET", `/v6/domains/${d(name)}/config?projectIdOrName=${project()}`);
