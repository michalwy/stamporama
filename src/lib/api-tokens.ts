import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { DbTransaction } from "./db";
import { collectionDb, credentialDb } from "./db-handles";
import {
  assistantTokenKindOrLegacy,
  assistantTokenScopeOrWidest,
  type AssistantTokenKind,
  type AssistantTokenScope,
} from "./assistant-token-scope";

// Bearer tokens for the Stamporama Assistant browser extension (#253, part of #155). The extension
// calls a collection's Colnect matcher endpoints from colnect.com — cross-site, where the Better
// Auth session cookie is not sent — so it authenticates with a per-collection token instead. A token
// authorizes as the collection's owner for that one collection. Only the SHA-256 hash is stored; the
// raw value is returned once at creation and never again. Tokens are minted either by the one-click
// registration exchange (`assistant-registration.ts`, #252) or by hand from Settings → Assistant & API;
// both land in the same list and revoke the same way.
//
// Since #707 a token also carries a **scope** (`read` / `read_write`) and a **kind**
// (`extension` / `agent`). The vocabulary and the one decision that reads it live in the pure
// `assistant-token-scope.ts`, because Settings → Assistant & API is a `"use client"` panel and this
// module carries `server-only`. Both are required at mint time rather than defaulted: the column's
// default was the migration's backfill and was dropped after it, so nothing here can arrive at
// `read_write` by omission.

const TOKEN_PREFIX = "stmpa_";

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string,
  db: DbTransaction = collectionDb(collectionId)
): Promise<void> {
  const col = await db.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** SHA-256 hex of a raw token — the only form persisted. */
function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export interface AssistantTokenData {
  id: string;
  label: string | null;
  scope: AssistantTokenScope;
  kind: AssistantTokenKind;
  createdAt: string;
  lastUsedAt: string | null;
}

/** What a mint has to state. `label` is the only optional part of it. */
export interface AssistantTokenMint {
  scope: AssistantTokenScope;
  kind: AssistantTokenKind;
  label?: string | null;
}

/**
 * A stored row as the app reads it. `scope` and `kind` go through the pure readers rather than
 * being cast: the columns are TEXT, and a row written by a build that did not know about #707 is
 * exactly the case those readers fall back for.
 */
function toTokenData(row: {
  id: string;
  label: string | null;
  scope: string;
  kind: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}): AssistantTokenData {
  return {
    id: row.id,
    label: row.label,
    scope: assistantTokenScopeOrWidest(row.scope),
    kind: assistantTokenKindOrLegacy(row.kind),
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

/**
 * Mint a new Assistant token for a collection the caller owns. Returns the **raw** token exactly
 * once (prefix `stmpa_` + 32 random bytes, base64url) alongside its stored metadata; only the hash
 * is persisted, so a lost token cannot be recovered — the user regenerates instead.
 *
 * `scope` and `kind` are required rather than defaulted, which is the whole of #707 on this side: a
 * caller that has not thought about how far a token reaches does not compile, where a default would
 * have handed it the widest scope silently.
 *
 * `db` is the transaction to mint in, for a caller whose own write has to land together with the
 * token (`assistant-registration.ts`).
 */
export async function createAssistantToken(
  ownerId: string,
  collectionId: string,
  mint: AssistantTokenMint,
  db: DbTransaction = collectionDb(collectionId)
): Promise<{ token: string; record: AssistantTokenData }> {
  await assertCollectionOwner(ownerId, collectionId, db);
  const rawToken = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const created = await db.assistantToken.create({
    data: {
      collectionId,
      tokenHash: hashToken(rawToken),
      label: mint.label?.trim() || null,
      scope: mint.scope,
      kind: mint.kind,
    },
    select: { id: true, label: true, scope: true, kind: true, createdAt: true, lastUsedAt: true },
  });
  return { token: rawToken, record: toTokenData(created) };
}

/** The tokens issued for a collection (metadata only — never the raw value), newest first. */
export async function listAssistantTokens(
  ownerId: string,
  collectionId: string
): Promise<AssistantTokenData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).assistantToken.findMany({
    where: { collectionId },
    orderBy: { createdAt: "desc" },
    select: { id: true, label: true, scope: true, kind: true, createdAt: true, lastUsedAt: true },
  });
  return rows.map(toTokenData);
}

/** Revoke a token by id, scoped to a collection the caller owns. */
export async function revokeAssistantToken(
  ownerId: string,
  collectionId: string,
  tokenId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).assistantToken.deleteMany({ where: { id: tokenId, collectionId } });
}

/** What a verified token authorizes: whose it is, which collection, and how far it reaches. */
export interface VerifiedAssistantToken {
  collectionId: string;
  ownerId: string;
  scope: AssistantTokenScope;
  kind: AssistantTokenKind;
}

/** Constant-time comparison of two hex digests of equal length. */
function hashesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/**
 * Verify a raw bearer token and resolve who/what it authorizes: the collection it belongs to, that
 * collection's owner (tokens act as the owner), and **how far the token reaches** (#707). Returns
 * `null` for any malformed, unknown, or revoked token. Bumps `lastUsedAt` on success. The lookup is
 * by hash; the constant-time compare is a belt-and-braces guard once the row is found.
 *
 * The scope is returned rather than checked here, because what it has to be checked against is the
 * *operation*, which this module knows nothing about. `route-auth.ts` is where the two meet.
 */
export async function verifyAssistantToken(
  rawToken: string
): Promise<VerifiedAssistantToken | null> {
  const token = rawToken.trim();
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const hash = hashToken(token);
  const row = await credentialDb(hash).assistantToken.findUnique({
    where: { tokenHash: hash },
    select: { id: true, tokenHash: true, scope: true, kind: true, collectionId: true },
  });
  if (!row || !hashesEqual(row.tokenHash, hash)) return null;
  const { collection } = await collectionDb(row.collectionId).assistantToken.update({
    where: { id: row.id },
    data: { lastUsedAt: new Date() },
    select: { collection: { select: { ownerId: true } } },
  });
  return {
    collectionId: row.collectionId,
    ownerId: collection.ownerId,
    scope: assistantTokenScopeOrWidest(row.scope),
    kind: assistantTokenKindOrLegacy(row.kind),
  };
}

/**
 * The shortest gap between two writes of `lastUsedAt` by {@link recordAssistantTokenUse}. Settings
 * shows the date only, and the extension fetches a thumbnail per row on the same token, so a write
 * per request would be a write per picture for nothing anyone can see.
 */
export const TOKEN_USE_WRITE_INTERVAL_MS = 60_000;

/**
 * Record that a request presented this Assistant token **for this collection**, when something else
 * — the collector's session — authorized it (#3104). Authorizes nothing and returns nothing.
 *
 * Why it exists: `authorizeCollectionCaller` lets a session decide alone (#2742), and the extension's
 * worker sends the instance's session cookie alongside its bearer whenever the collector is signed
 * in in that browser. So {@link verifyAssistantToken}, the only other writer of `lastUsedAt`, was
 * never reached, and Settings → Assistant & API showed the token the collector uses daily as unused.
 *
 * Only a token issued for `collectionId` is touched: one sent to a collection it does not belong to
 * is not "used", and the match is by hash alone, so an unknown or revoked token writes nothing. The
 * throttle is in the `where`, so concurrent requests cannot write it twice.
 */
export async function recordAssistantTokenUse(rawToken: string, collectionId: string): Promise<void> {
  const token = rawToken.trim();
  if (!token.startsWith(TOKEN_PREFIX)) return;
  const now = new Date();
  await collectionDb(collectionId).assistantToken.updateMany({
    where: {
      tokenHash: hashToken(token),
      collectionId,
      OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - TOKEN_USE_WRITE_INTERVAL_MS) } }],
    },
    data: { lastUsedAt: now },
  });
}
