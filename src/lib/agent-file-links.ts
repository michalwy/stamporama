import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { DbTransaction } from "./db";
import { collectionDb, credentialDb, isOpen } from "./db-handles";
import {
  AGENT_FILE_LINK_KEY_BYTES,
  agentFileLinkExpiry,
  agentFileLinkRefusal,
  isAgentFileLinkKey,
  isAgentFileLinkPurpose,
  type AgentFileLinkPurpose,
  type AgentFileLinkRefusal,
} from "./agent-file-link-rules";

// One-time file links, written and claimed (#3107). The rules — purposes, lifetime, the key's
// shape — are the pure `agent-file-link-rules.ts`; this module is the rows.
//
// **Only the key's SHA-256 is stored**, the Assistant token's own rule (`api-tokens.ts`): the raw
// key is in the answer that minted it and nowhere else, so nothing read out of the database opens
// a file.
//
// **A link is claimed in one statement** — `usedAt` is set only where it is still null and the
// link has not expired — so two requests following one address cannot both be served: the
// database lets exactly one of them change the row.
//
// **A link is not tied to the credential that asked for it.** It is the collection's, for a
// quarter of an hour: a token revoked in that time takes its links' minting away and not the links
// already made. Tying them would mean carrying a credential's identity into every operation, for a
// window this short on a link that works once.

/** SHA-256 hex of a raw key — the only form persisted. */
function hashKey(rawKey: string): string {
  return createHash("sha256").update(rawKey, "utf8").digest("hex");
}

export interface MintedAgentFileLink {
  /** The raw key — returned here once and never readable again. */
  readonly key: string;
  readonly expiresAt: Date;
}

/**
 * Make a link for one collection and one purpose. `spec` is what following it serves, and is
 * stored as JSON text read back by the purpose's own reader.
 *
 * The collection's links past their time are deleted on the way, as a person's expired authorization
 * codes are (`oauth-server.ts`): a link is dead after a quarter of an hour whether or not it was
 * followed, so a collection keeps what was asked for lately and nothing else, with no job to run.
 */
export async function mintAgentFileLink(
  input: { readonly collectionId: string; readonly purpose: AgentFileLinkPurpose; readonly spec: unknown },
  now: Date = new Date()
): Promise<MintedAgentFileLink> {
  const key = randomBytes(AGENT_FILE_LINK_KEY_BYTES).toString("base64url");
  const expiresAt = agentFileLinkExpiry(now);
  await collectionDb(input.collectionId).$transaction(async (tx) => {
    await tx.agentFileLink.deleteMany({ where: { collectionId: input.collectionId, expiresAt: { lt: now } } });
    await tx.agentFileLink.create({
      data: {
        collectionId: input.collectionId,
        keyHash: hashKey(key),
        purpose: input.purpose,
        spec: JSON.stringify(input.spec),
        expiresAt,
      },
    });
  });
  return { key, expiresAt };
}

export type ClaimedAgentFileLink =
  | {
      readonly ok: true;
      readonly collectionId: string;
      readonly purpose: AgentFileLinkPurpose;
      /** The stored spec, parsed; the purpose's reader checks its shape. */
      readonly spec: unknown;
    }
  | { readonly ok: false; readonly reason: AgentFileLinkRefusal };

const LINK_SELECT = { collectionId: true, purpose: true, spec: true, usedAt: true, expiresAt: true } as const;

interface LinkRow {
  readonly collectionId: string;
  readonly purpose: string;
  readonly spec: string;
  readonly usedAt: Date | null;
  readonly expiresAt: Date;
}

/** What a link's row serves, once it is known to be this request's to follow. */
function served(link: LinkRow): ClaimedAgentFileLink {
  // A purpose this build does not know is a row written by another build: nothing here can serve it.
  if (!isAgentFileLinkPurpose(link.purpose)) return { ok: false, reason: "unknown" };
  let spec: unknown;
  try {
    spec = JSON.parse(link.spec);
  } catch {
    return { ok: false, reason: "unknown" };
  }
  return { ok: true, collectionId: link.collectionId, purpose: link.purpose, spec };
}

/** The collection a link belongs to, found by its key alone; null for a key nobody was given, and while the
 *  collection is closed (#3485), which leaves the link as it was. */
export async function agentFileLinkCollection(rawKey: string): Promise<string | null> {
  if (!isAgentFileLinkKey(rawKey)) return null;
  const keyHash = hashKey(rawKey);
  const link = await credentialDb(keyHash).agentFileLink.findUnique({ where: { keyHash }, select: { collectionId: true } });
  return link && (await isOpen(link.collectionId)) ? link.collectionId : null;
}

/**
 * Follow a link: mark it used and say what it serves — or say why it serves nothing.
 *
 * The claim is the `updateMany`: it changes the row only while the link is unused and unexpired,
 * and the count it returns is the answer. Everything after it is reading what was claimed.
 *
 * `db` is the transaction to claim in, acting for the link's collection
 * ({@link agentFileLinkCollection}), where the claim must stand or fall with something else: an
 * upload's rows (#3108).
 */
export async function claimAgentFileLink(
  rawKey: string,
  now: Date = new Date(),
  db?: Pick<DbTransaction, "agentFileLink">
): Promise<ClaimedAgentFileLink> {
  if (!db) {
    const collectionId = await agentFileLinkCollection(rawKey);
    if (!collectionId) return { ok: false, reason: "unknown" };
    db = collectionDb(collectionId);
  }
  const keyHash = hashKey(rawKey);
  const claimed = await db.agentFileLink.updateMany({
    where: { keyHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  const link = await db.agentFileLink.findUnique({ where: { keyHash }, select: LINK_SELECT });
  if (claimed.count !== 1 || !link) return { ok: false, reason: agentFileLinkRefusal(link) };
  return served(link);
}

/**
 * What a link would serve, **without following it** (#3108): the same answer `claimAgentFileLink`
 * gives, and the link left as it was. It is how the route tells a request made the wrong way round
 * (a file sent to a download link) and an upload it is about to refuse (too large, not a file of
 * rows) before anything is spent — so the same link still takes the corrected request.
 *
 * It decides nothing: a link seen live here may be claimed by another request a moment later, and
 * only the claim says whose it was.
 */
export async function peekAgentFileLink(rawKey: string, now: Date = new Date()): Promise<ClaimedAgentFileLink> {
  if (!isAgentFileLinkKey(rawKey)) return { ok: false, reason: "unknown" };
  const keyHash = hashKey(rawKey);
  const link = await credentialDb(keyHash).agentFileLink.findUnique({ where: { keyHash }, select: LINK_SELECT });
  if (!link || !(await isOpen(link.collectionId))) return { ok: false, reason: "unknown" };
  if (link.usedAt !== null || link.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: agentFileLinkRefusal(link) };
  }
  return served(link);
}
