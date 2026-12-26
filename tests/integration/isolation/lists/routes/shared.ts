// The routes outside `/api/collections` (#3461): what a page shared by link asks for, and what the
// app itself, an administrator or another application asks for.
import { form, picture, TYPED } from "../build";
import type { OpenList, RouteList } from "../types";

const VARIANT = { variant: "full" };

/**
 * A link's own secret, with the ids beside it another account's. Whoever holds a link is let in to
 * what that link shares, so the secret is always the caller's own.
 */
export const linkRoutes: RouteList = {
  "GET api/fb/[token]/photos/[photoId]/[variant]": {
    params: ({ id, secret }) => ({ token: secret("post"), photoId: id("photo.post"), ...VARIANT }),
  },
  "GET api/p/[token]/photos/[photoId]/[variant]": {
    params: ({ id, secret }) => ({ token: secret("proposal"), photoId: id("photo.lot"), ...VARIANT }),
  },
  "POST api/p/[token]/picks": {
    params: ({ secret }) => ({ token: secret("proposal") }),
    body: () => ({ lotNo: 1, picked: true }),
  },
  "GET api/s/[token]/photos/[photoId]/[variant]": {
    params: ({ id, secret }) => ({ token: secret("sale"), photoId: id("photo.sold"), ...VARIANT }),
  },
  "POST api/s/[token]/choice": {
    params: ({ secret }) => ({ token: secret("sale") }),
    body: ({ id }) => ({ lineId: id("sale_line.choice"), offerSetId: id("offer_set.swap") }),
  },
  "POST api/s/[token]/confirm": { params: ({ secret }) => ({ token: secret("sale") }) },
  "GET api/spec/[token]/photos/[photoId]": {
    params: ({ id, secret }) => ({ token: secret("specification"), photoId: id("photo.listed") }),
  },
  "GET api/t/[token]/photos/[photoId]/[variant]": {
    params: ({ id, secret }) => ({ token: secret("trade"), photoId: id("photo.trade"), ...VARIANT }),
  },
  "POST api/t/[token]/feedback": {
    params: ({ secret }) => ({ token: secret("trade") }),
    body: ({ id }) => ({ lineId: id("trade_line"), note: TYPED, rejected: true }),
  },
  "POST api/t/[token]/proposal": {
    params: ({ secret }) => ({ token: secret("trade.shared") }),
    body: ({ id }) => ({ lineId: id("trade_line.shared"), itemId: id("item.shared2") }),
  },
};

const OTHER_PHOTO = "the picture belongs to something the link does not share";
const OTHER_LINE = "the line belongs to something the link does not share";

/** The same link asked for what another link of the **same** collection shares. */
export const otherLinkRoutes: RouteList = {
  "GET api/fb/[token]/photos/[photoId]/[variant]": {
    params: ({ id, secret }) => ({ token: secret("post"), photoId: id("photo.lot"), ...VARIANT }),
    refusesOwn: OTHER_PHOTO,
  },
  "GET api/p/[token]/photos/[photoId]/[variant]": {
    params: ({ id, secret }) => ({ token: secret("proposal"), photoId: id("photo.post"), ...VARIANT }),
    refusesOwn: OTHER_PHOTO,
  },
  "GET api/s/[token]/photos/[photoId]/[variant]": {
    params: ({ id, secret }) => ({ token: secret("sale"), photoId: id("photo.trade"), ...VARIANT }),
    refusesOwn: OTHER_PHOTO,
  },
  "POST api/s/[token]/choice": {
    params: ({ secret }) => ({ token: secret("sale") }),
    body: ({ id }) => ({ lineId: id("sale_line.second"), offerSetId: id("offer_set.sold2") }),
    refusesOwn: OTHER_LINE,
  },
  "GET api/spec/[token]/photos/[photoId]": {
    params: ({ id, secret }) => ({ token: secret("specification"), photoId: id("photo.sold") }),
    refusesOwn: OTHER_PHOTO,
  },
  "GET api/t/[token]/photos/[photoId]/[variant]": {
    params: ({ id, secret }) => ({ token: secret("trade"), photoId: id("photo.sold"), ...VARIANT }),
    refusesOwn: OTHER_PHOTO,
  },
  "POST api/t/[token]/feedback": {
    params: ({ secret }) => ({ token: secret("trade") }),
    body: ({ id }) => ({ lineId: id("trade_line.agreed"), note: TYPED, rejected: true }),
    refusesOwn: OTHER_LINE,
  },
  "POST api/t/[token]/proposal": {
    params: ({ secret }) => ({ token: secret("trade.shared") }),
    body: ({ id }) => ({ lineId: id("trade_line"), itemId: id("item.trade2") }),
    refusesOwn: OTHER_LINE,
  },
};

const FORM = { "content-type": "application/x-www-form-urlencoded" };

const OWN_REPORTS = "is about the account's own reports to whoever runs the installation, never about a collection";

export const otherRoutes: RouteList = {
  "GET api/admin/feedback-attachments/[attachmentId]": {
    params: ({ id }) => ({ attachmentId: id("feedback_attachment") }),
    refusesOwn: "for an administrator of the installation, which neither account is",
  },
  "POST api/assistant/register": { body: ({ secret }) => ({ regCode: secret("registration") }) },
  "POST api/browser-errors": {
    body: () => JSON.stringify({ type: "TypeError", code: null, places: ["static/chunks/a.js:1:1"], path: "/collections" }),
    refusesOwn: "only there where the installation reports its errors, and it reads nothing but the account",
  },
  "POST api/feedback": {
    headers: () => ({ "content-length": "100000" }),
    body: ({ of }) =>
      form({
        report: JSON.stringify({ kind: "problem", message: TYPED, route: "/", collectionSlug: of("collection", (mark) => `${mark}-slug`) }),
        file: picture(),
      }),
  },
  "GET api/files/[key]": { params: ({ secret }) => ({ key: secret("file") }) },
  "GET api/my-feedback": { reachesClosed: OWN_REPORTS },
  "GET api/my-feedback/[reportId]": { params: ({ id }) => ({ reportId: id("feedback_report") }), reachesClosed: OWN_REPORTS },
  "PUT api/files/[key]": {
    params: ({ secret }) => ({ key: secret("upload") }),
    body: () => new TextEncoder().encode(JSON.stringify({ stamp_id: "typed", name: TYPED })),
  },
  "POST api/files/[key]": {
    params: ({ secret }) => ({ key: secret("upload") }),
    body: () => new TextEncoder().encode(JSON.stringify({ stamp_id: "typed", name: TYPED })),
  },
  "POST api/oauth/revoke": {
    headers: () => FORM,
    body: ({ secret }) => new URLSearchParams({ token: secret("oauth") }),
    reachesClosed: "an app may always give up what it was given",
  },
  "POST api/oauth/token": {
    headers: () => FORM,
    body: ({ secret }) =>
      new URLSearchParams({ grant_type: "refresh_token", refresh_token: secret("refresh"), client_id: "isolation-client" }),
  },
};

const SIGNS_IN = "passes the browser on to the provider that signs people in, and reads nothing of any collection";
const NOTHING_KEPT = "describes the interface, and holds nothing of any collection";
const HEALTH = "answers whether the process serves requests, and reads nothing of any collection";
const EVERY_OPERATION = "asked operation by operation, in the list of operations";

export const openRoutes: OpenList = {
  "GET api/allegro/callback": "answers a sign-in the same session began, and names no collection of its own accord",
  "GET api/auth/[...all]": "the sign-in library's own, which knows accounts and no collection",
  "POST api/auth/[...all]": "the sign-in library's own, which knows accounts and no collection",
  "GET sign-in/start": SIGNS_IN,
  "GET sign-in/switch": SIGNS_IN,
  "HEAD api/files/[key]": "answers that it takes no such request",
  "GET api/mcp": "answers that it takes no such request",
  "DELETE api/mcp": "answers that it takes no such request",
  "POST api/mcp": EVERY_OPERATION,
  "GET api/v1/[...path]": EVERY_OPERATION,
  "POST api/v1/[...path]": EVERY_OPERATION,
  "PATCH api/v1/[...path]": EVERY_OPERATION,
  "DELETE api/v1/[...path]": EVERY_OPERATION,
  "GET api/health/live": HEALTH,
  "GET api/health/ready": HEALTH,
  "GET api/v1/openapi.json": NOTHING_KEPT,
  "POST api/oauth/register": "registers an application, which reaches nothing until an account lets it",
  "GET .well-known/oauth-authorization-server": NOTHING_KEPT,
  "GET .well-known/oauth-protected-resource/[[...path]]": NOTHING_KEPT,
};
