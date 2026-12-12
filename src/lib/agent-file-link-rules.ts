// The rules of a one-time file link (#3107): what one may be for, how long it lives, what its key
// looks like and where it is followed.
//
// The agent API hands out data as JSON in an answer, and an answer is read by a model: a whole area
// of the catalogue is thousands of rows that have no business in a context window. A file link is
// the way round it — an operation answers with an **address**, and the file behind it moves between
// the instance and the program that follows the address, never through the model.
//
// Such an address has to work where no `Authorization` header can be sent (a download tool is
// handed a URL and nothing else), so **the key in the address is the whole credential**. That is
// why every other property here is tight: a link is for **one collection**, does **one thing**
// (its purpose), works **once**, and stops working a quarter of an hour after it was made.
//
// Pure — no Prisma, no `server-only` — so the unit suite holds these and a client bundle could
// read them; the rows are written and claimed in `agent-file-links.ts`.

/** What following a link does. One value per kind of file; a link never changes its purpose. */
export const AGENT_FILE_LINK_PURPOSES = ["catalogue_export"] as const;

export type AgentFileLinkPurpose = (typeof AGENT_FILE_LINK_PURPOSES)[number];

export function isAgentFileLinkPurpose(value: unknown): value is AgentFileLinkPurpose {
  return typeof value === "string" && (AGENT_FILE_LINK_PURPOSES as readonly string[]).includes(value);
}

/** How long a link works after it is made: a quarter of an hour. Long enough for a program to be
 *  told the address and follow it; short enough that an address left in a log is dead by the time
 *  anybody reads the log. */
export const AGENT_FILE_LINK_TTL_MS = 15 * 60 * 1000;

/** The key's entropy, in bytes: 256 bits, the Assistant token's own figure (`api-tokens.ts`). */
export const AGENT_FILE_LINK_KEY_BYTES = 32;

/** A key as it is minted: 32 random bytes in base64url, which is 43 characters and no padding. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Whether `value` has a key's shape — checked before the database is asked, so a path that could
 *  never be a key costs no query. It proves nothing about the key being a live one. */
export function isAgentFileLinkKey(value: string): boolean {
  return KEY_PATTERN.test(value);
}

/** When a link made at `now` stops working. */
export function agentFileLinkExpiry(now: Date): Date {
  return new Date(now.getTime() + AGENT_FILE_LINK_TTL_MS);
}

/** Where a link is followed, relative to the instance. Outside `/api/v1` on purpose: that prefix
 *  is the token's, and this route takes no token. */
export const AGENT_FILE_LINK_PATH_PREFIX = "/api/files/";

export function agentFileLinkPath(key: string): string {
  return `${AGENT_FILE_LINK_PATH_PREFIX}${key}`;
}

/**
 * The address an answer states: absolute where the instance knows its own address (`appBaseUrl`),
 * because the program that follows it is usually not the one that asked and has no origin to
 * resolve a path against; the bare path otherwise, which is `agentPhotoUrl`'s spelling.
 */
export function agentFileLinkUrl(base: string | null, key: string): string {
  return `${base ?? ""}${agentFileLinkPath(key)}`;
}

/** Why a key opened nothing. `unknown` is a key that was never minted (or whose row is gone). */
export type AgentFileLinkRefusal = "unknown" | "used" | "expired";

/** A link's row as the claim reads it, structurally. */
export interface AgentFileLinkState {
  readonly usedAt: Date | null;
  readonly expiresAt: Date;
}

/**
 * Why a link that could not be claimed could not be: it was followed already, or its time ran out.
 * A link that is both reads as `used` — that is what happened to it first.
 */
export function agentFileLinkRefusal(link: AgentFileLinkState | null): AgentFileLinkRefusal {
  if (!link) return "unknown";
  return link.usedAt !== null ? "used" : "expired";
}

/** What the route answers a refused key with: a status and one sentence saying what to do next. */
export const AGENT_FILE_LINK_REFUSALS: Record<AgentFileLinkRefusal, { status: number; message: string }> = {
  unknown: {
    status: 404,
    message: "This is not a file link of this instance. Ask the tool that hands them out for one.",
  },
  used: {
    status: 410,
    message: "This file link was already used; a link works once. Ask the tool that made it for a new one.",
  },
  expired: {
    status: 410,
    message: "This file link has expired; a link works for 15 minutes. Ask the tool that made it for a new one.",
  },
};
