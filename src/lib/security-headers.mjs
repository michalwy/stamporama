// Headers every response of the app carries (#2745). Defence in depth: nothing is known to be
// exploitable without them; each one makes a future mistake cheaper. Plain `.mjs` so that
// `next.config.mjs` can import it without a build step, and a unit test can read the same list.
//
// - Framing is refused everywhere — by both headers, because the older one is still the only one
//   some browsers read. No route is meant to be framed (the OAuth consent screen, #2715, least of
//   all: a page that could frame it could put its own picture over everything but Allow). A full
//   Content-Security-Policy is out of scope; this one carries `frame-ancestors` only.
// - `Strict-Transport-Security` without `includeSubDomains` or `preload`: it pins this host only,
//   and browsers ignore it on plain-HTTP development servers.
// - `nosniff` so a stored file is never re-interpreted as something it was not served as.
// - `strict-origin-when-cross-origin` so a share link's token in the path never leaves the origin
//   in a `Referer`.

/** @type {{ key: string; value: string }[]} */
export const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];
