import "server-only";
import { headers } from "next/headers";
import { HOME_HEADER } from "@/lib/custom-domains";
import { SLUG_PATTERN } from "@/lib/permissions";

/**
 * The community whose own domain served this request, or null on lenigo's domain. Set by the proxy,
 * which drops any copy the browser sends. It only shapes links; access checks never read it.
 */
export async function getHome(): Promise<string | null> {
  const v = (await headers()).get(HOME_HEADER);
  return v && SLUG_PATTERN.test(v) ? v : null;
}
