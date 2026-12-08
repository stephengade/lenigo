/**
 * A community can link its own domain, e.g. learn.gdgoau.com for gdg-oau (stored in
 * community_domains, see services/domains.ts). On it, the community's pages drop the
 * `/c/<community>` prefix: learn.gdgoau.com/web-development is /c/gdg-oau/web-development.
 *
 * The domain only changes how paths look. Every page and API route still checks access as before.
 */

/**
 * Set by the proxy (and only by the proxy: it removes any copy the browser sends) to the community
 * whose domain served this request. Pages read it to build links without `/c/<community>`.
 */
export const HOME_HEADER = "x-lenigo-home";

/**
 * Top-level paths that are Lenigo's own routes, not a space, on a community's domain. Space slugs
 * can't use them (see RESERVED_SPACE_SLUGS).
 */
export const SHARED_ROUTES = ["api", "auth", "login", "invite", "u", "denied"] as const;
/**
 * Lenigo-wide pages that a community's domain sends back to Lenigo's own domain. (Other Lenigo pages,
 * like /bring, aren't reserved: there, a space with that slug wins.)
 */
export const LENIGO_ONLY_ROUTES = ["admin", "cron"] as const;
