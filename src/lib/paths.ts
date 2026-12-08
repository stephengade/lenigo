/**
 * Links into a community. `home` is the community whose own domain served the page (custom-domains.ts),
 * or null on lenigo's domain. There, that community's pages have no `/c/<community>` prefix.
 */

/** Prefix for a community's pages: "" on its own domain, else "/c/<community>". Append "/members" etc. */
export function communityBase(home: string | null, community: string) {
  return home === community ? "" : `/c/${community}`;
}

/** The community's home page. */
export function communityHref(home: string | null, community: string) {
  return communityBase(home, community) || "/";
}

/** Prefix for a space's pages, e.g. "/web-development" or "/c/gdg-oau/web-development". */
export function spaceBase(home: string | null, community: string, space: string) {
  return `${communityBase(home, community)}/${space}`;
}

/** The list of the signed-in user's communities (on a community's own domain, just its home). */
export function communitiesHref(home: string | null) {
  return home ? "/" : "/c";
}
