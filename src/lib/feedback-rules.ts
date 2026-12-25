// The pure half of in-app feedback (#2720): what a report is, what is accepted from a browser, how a
// shared page's address is kept without its secret, and how far anonymous sending may go (the
// counting itself is `rate-limit.ts`).
// No Prisma, no `server-only` — `pnpm test:unit` holds it, and the dialog imports it too.

/** What a report is about, chosen by the person sending it. */
export const FEEDBACK_KINDS = ["problem", "idea", "question"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_KIND_LABELS: Record<FeedbackKind, string> = {
  problem: "Problem",
  idea: "Idea",
  question: "Question",
};

/** Where a report stands. `new` until somebody has read it; `triaged` once it has an issue or an
 *  answer; `resolved` when what it asked for is done; `dismissed` when nothing will be done. */
export const FEEDBACK_STATUSES = ["new", "triaged", "resolved", "dismissed"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: "New",
  triaged: "Triaged",
  resolved: "Resolved",
  dismissed: "Dismissed",
};

/** Where it was sent from: inside a collection, signed in; a page shared with a customer; or a
 *  collector's assistant, through the MCP connector (#3638). The server says which, never the sender. */
export const FEEDBACK_SOURCES = ["app", "shared", "mcp"] as const;
export type FeedbackSource = (typeof FEEDBACK_SOURCES)[number];

/** What a report sent through MCP has for a page: there is none, and the column is required (#3638). */
export const MCP_FEEDBACK_ROUTE = "/api/mcp";

/** Where a report stands, in the words its sender is told (#3638). */
export const REPORTER_STATUSES = ["new", "accepted", "done", "closed"] as const;
export type ReporterStatus = (typeof REPORTER_STATUSES)[number];

const REPORTER_STATUS: Record<FeedbackStatus, ReporterStatus> = {
  new: "new",
  triaged: "accepted",
  resolved: "done",
  dismissed: "closed",
};

/** A stored status as its sender is told it. */
export function reporterStatus(status: string): ReporterStatus {
  if (!isFeedbackStatus(status)) throw new Error(`"${status}" is not a status a report can have.`);
  return REPORTER_STATUS[status];
}

/** The pages shared with customers that carry the entry point, by the first segment of their path. */
export const SHARED_PAGE_KINDS = {
  p: "proposal",
  s: "sale",
  t: "trade",
  spec: "specification",
  fb: "facebook_post",
} as const;
export type SharedPageKind = (typeof SHARED_PAGE_KINDS)[keyof typeof SHARED_PAGE_KINDS];

export function isFeedbackKind(value: unknown): value is FeedbackKind {
  return typeof value === "string" && (FEEDBACK_KINDS as readonly string[]).includes(value);
}

export function isFeedbackStatus(value: unknown): value is FeedbackStatus {
  return typeof value === "string" && (FEEDBACK_STATUSES as readonly string[]).includes(value);
}

export const FEEDBACK_MESSAGE_MAX = 4000;
export const FEEDBACK_CONTACT_MAX = 200;
export const FEEDBACK_NOTE_MAX = 4000;
export const FEEDBACK_ISSUE_URL_MAX = 300;
/** How many of the page's recent errors ride along, and how long each may be. */
export const FEEDBACK_ERRORS_MAX = 5;
const ERROR_LINE_MAX = 300;
const ROUTE_MAX = 500;
const SHORT_FIELD_MAX = 300;

/** What the browser sends. Everything but the message is context it gathered itself. */
export interface FeedbackSubmission {
  kind: FeedbackKind;
  message: string;
  /** How to reach the sender, when they chose to say — offered to an anonymous visitor only. */
  contact: string | null;
  /** The collection's slug, when sent from inside one. Resolved and checked on the server. */
  collectionSlug: string | null;
  route: string;
  sharedPage: SharedPageKind | null;
  userAgent: string | null;
  viewport: string | null;
  language: string | null;
  timeZone: string | null;
  theme: string | null;
  recentErrors: string | null;
}

/** What the browser gathers for a report by itself. */
export interface FeedbackContext {
  route: string;
  userAgent: string;
  viewport: string;
  language: string;
  timeZone: string;
  theme: string;
  recentErrors: string[];
}

export type FeedbackParse =
  | {
      ok: true;
      submission: FeedbackSubmission;
      honeypot: boolean;
      /**
       * The share link's token as the page's address carried it, **for the lookup only** (#3342):
       * a signed-out report is accepted only when this names a link that exists. It is never stored
       * — `submission.route` keeps `[token]` in its place — and null when the page is not a shared one.
       */
      shareToken: string | null;
    }
  | { ok: false; message: string };

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/**
 * A page's address as a report keeps it: the path and the query, and **never a share link's secret**.
 *
 * `/p/<token>`, `/s/<token>`, `/t/<token>`, `/spec/<token>` and `/fb/<token>` are opened by whoever
 * holds the token, so the token is a credential and a report is read by more people than the link
 * was sent to — it may be quoted in an issue. It is replaced by `[token]`; which kind of page it was
 * is kept beside it as `sharedPage`. Query strings on a token page are dropped for the same reason.
 */
export function redactRoute(route: string): { route: string; sharedPage: SharedPageKind | null } {
  const raw = route.trim().slice(0, ROUTE_MAX);
  const path = raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
  const [pathname, query] = path.split(/\?(.*)/s, 2);
  const segments = pathname.split("/").filter((segment) => segment.length > 0);
  const first = segments[0] ?? "";
  if (!Object.hasOwn(SHARED_PAGE_KINDS, first)) {
    return { route: query ? `${pathname}?${query}` : pathname, sharedPage: null };
  }
  const sharedPage = SHARED_PAGE_KINDS[first as keyof typeof SHARED_PAGE_KINDS];
  const rest = segments.slice(2);
  return { route: `/${[first, "[token]", ...rest].join("/")}`, sharedPage };
}

/**
 * The token in a shared page's address — the segment after `/p/`, `/s/`, `/t/`, `/spec/` or `/fb/` —
 * or null when the address is not a shared page's or names no token. Read from the address **before**
 * `redactRoute` replaces it, and used only to look the link up (#3342).
 */
export function sharedPageToken(route: string): string | null {
  const raw = route.trim().slice(0, ROUTE_MAX);
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  const [pathname] = raw.split(/[?#]/, 1);
  const segments = pathname.split("/").filter((segment) => segment.length > 0);
  if (!Object.hasOwn(SHARED_PAGE_KINDS, segments[0] ?? "")) return null;
  const token = segments[1] ?? "";
  return token.length > 0 ? token : null;
}

/** What the browser gathered, as a report keeps it. */
type StoredFeedbackContext = Pick<FeedbackSubmission, keyof FeedbackContext | "sharedPage">;

/**
 * What a browser gathered, trimmed, capped and without a share link's secret. The dialog shows what
 * is sent along by this same reading (#3642), so it shows what will be stored.
 */
export function readFeedbackContext(raw: { readonly [Key in keyof FeedbackContext]?: unknown }): StoredFeedbackContext {
  const errors = Array.isArray(raw.recentErrors)
    ? raw.recentErrors
        .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
        .slice(-FEEDBACK_ERRORS_MAX)
        .map((entry) => entry.trim().slice(0, ERROR_LINE_MAX))
    : [];
  return {
    ...redactRoute(typeof raw.route === "string" ? raw.route : "/"),
    userAgent: text(raw.userAgent, SHORT_FIELD_MAX),
    viewport: text(raw.viewport, 40),
    language: text(raw.language, 40),
    timeZone: text(raw.timeZone, 80),
    theme: text(raw.theme, 20),
    recentErrors: errors.length > 0 ? errors.join("\n") : null,
  };
}

/**
 * Read a submission out of whatever the request body was. Refuses with a sentence a person can act
 * on; trims and caps everything else rather than refusing it, because context that is too long is
 * still context. `honeypot` is true when the hidden field a person never sees was filled in — the
 * caller answers such a request as if it had worked and stores nothing.
 */
export function parseFeedbackSubmission(body: unknown): FeedbackParse {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, message: "Send the report as a JSON object." };
  }
  const raw = body as Record<string, unknown>;
  if (!isFeedbackKind(raw.kind)) {
    return { ok: false, message: `Choose what the report is: ${FEEDBACK_KINDS.join(", ")}.` };
  }
  const message = typeof raw.message === "string" ? raw.message.trim() : "";
  if (message.length === 0) return { ok: false, message: "Write what you want to report." };
  if (message.length > FEEDBACK_MESSAGE_MAX) {
    return { ok: false, message: `Keep the report under ${FEEDBACK_MESSAGE_MAX} characters.` };
  }

  const context = readFeedbackContext(raw);
  return {
    ok: true,
    honeypot: typeof raw.website === "string" && raw.website.trim().length > 0,
    shareToken: context.sharedPage && typeof raw.route === "string" ? sharedPageToken(raw.route) : null,
    submission: {
      kind: raw.kind,
      message,
      contact: text(raw.contact, FEEDBACK_CONTACT_MAX),
      collectionSlug: text(raw.collectionSlug, SHORT_FIELD_MAX),
      ...context,
    },
  };
}

/**
 * The GitHub issue a report became, as it may be stored: `https://github.com/<owner>/<repo>/issues/<n>`
 * and nothing else. An empty string clears it. Anything else is refused — the list links to it.
 */
export function parseIssueUrl(value: string): { ok: true; url: string | null } | { ok: false } {
  const trimmed = value.trim();
  if (trimmed.length === 0) return { ok: true, url: null };
  if (trimmed.length > FEEDBACK_ISSUE_URL_MAX) return { ok: false };
  return /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/[1-9][0-9]*$/.test(trimmed)
    ? { ok: true, url: trimmed }
    : { ok: false };
}

/** A report's message cut for a list row. */
export function feedbackExcerpt(message: string, max = 140): string {
  const flat = message.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

// ── Bounding anonymous sending ───────────────────────────────────────────────────────────────

/** An anonymous visitor may send this many reports per window from one address… */
export const ANONYMOUS_PER_ADDRESS = 5;
/** …and all anonymous visitors together this many, so a spread-out flood is bounded too. */
export const ANONYMOUS_TOTAL = 60;
/** The window of every count here, a signed-in sender's included. */
export const FEEDBACK_WINDOW_MS = 60 * 60 * 1000;

/** A signed-in collector's own bound per window: generous for a person, a wall for a loop. One count
 *  for the dialog and for `send_feedback` (#3638). */
export const SIGNED_IN_LIMIT = 30;

/**
 * The request header the shared pages' dialog sends (#2746), so `POST /api/feedback` can tell a
 * visitor of a shared page from any other caller without a session **before it reads the body**:
 * an anonymous request without it is refused unread. It decides nothing alone — the body's own
 * address must still be a shared page — it only lets the refusal come first. Its value is the page's
 * path (#3632), for a proxy that has to know which link a report belongs to; the app does not read it.
 */
export const FEEDBACK_SHARED_PAGE_HEADER = "x-feedback-shared-page";
