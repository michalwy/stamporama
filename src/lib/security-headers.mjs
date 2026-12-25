// Headers every response of the app carries (#2745). Defence in depth: nothing is known to be
// exploitable without them; each one makes a future mistake cheaper. Plain `.mjs` so that
// `next.config.mjs` can import it without a build step, and a unit test can read the same list.
//
// - Framing is refused everywhere — by both headers, because the older one is still the only one
//   some browsers read. No route is meant to be framed (the OAuth consent screen, #2715, least of
//   all: a page that could frame it could put its own picture over everything but Allow).
// - **Only the app's own scripts run** (`script-src`, #3672). A proxy or CDN in front of the app may
//   add scripts to its pages, visit statistics for one, and such a script can send a page's address
//   away: of a page shared by link, that is the key. Inline scripts stay allowed because Next.js
//   starts every page with them; a nonce in their place would be weaker here, since whoever adds to
//   the page can read the nonce and use it.
// - Nothing else is limited, and on purpose. Photos are redirected to the installation's storage,
//   which may be at any address: the browser shows them, reads them to copy a picture, and uploads
//   there (`img-src`, `connect-src`); a listing's description may show pictures from the web.
// - `Strict-Transport-Security` without `includeSubDomains` or `preload`: it pins this host only,
//   and browsers ignore it on plain-HTTP development servers.
// - `nosniff` so a stored file is never re-interpreted as something it was not served as.
// - `strict-origin-when-cross-origin` so a share link's token in the path never leaves the origin
//   in a `Referer`.

/**
 * @param {{ development: boolean }} server The development server runs its modules through `eval`,
 *   which a build never does.
 * @returns {{ key: string; value: string }[]}
 */
export function securityHeaders({ development }) {
  const scripts = `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""}`;
  return [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Content-Security-Policy", value: `frame-ancestors 'none'; ${scripts}` },
    { key: "Strict-Transport-Security", value: "max-age=31536000" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];
}
