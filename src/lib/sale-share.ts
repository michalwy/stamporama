import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { collectionDb, credentialDb, unlessClosed } from "./db-handles";
import { readShareAddress, sealShareToken, type ShareAddress } from "./share-address";
import { recordShareLinkMinted, recordShareLinkWithdrawn } from "./share-link-visits";
import {
  isSaleShareExpired,
  isSaleShareTokenShape,
  SALE_SHARE_TOKEN_PREFIX,
  type SaleShareRefusal,
} from "./sale-share-rules";
import type { SaleStatus } from "./sale-status";
import { normalizeLanguage } from "./languages";
import { NotFoundError } from "./platform/not-found";

// **The buyer's link** (#699; ADR-0013 §7). The database half: what mints one, what a raw token
// resolves to, and what a resolved one stands for.
//
// `trade-share.ts`'s shape one table over, and the rule that holds it together is the same one.
//
// **The token names one sale, and nothing is ever read by any other key.** `verifySaleShareToken`
// hands back a `SaleShareAccess` carrying the sale id it resolved to, and every read and write built
// on it (`sale-share-choice.ts`) takes that value rather than anything from a URL, a query string or
// a form. There is no path by which a second sale id, a collection id or a line id supplied by the
// reader reaches a `where` clause on its own. So a leaked link exposes exactly the question the
// seller asked — which of these identical copies would you like — and nothing beside it.
//
// What is deliberately **not** here is any option about what the page shows. A trade's link carries
// `showValues` because a trade list is a column of figures and disclosing them is a real choice; this
// page has no figures at all. The buyer already knows what they paid, and the sale's costs,
// commission and the rest of the collection are not on the page in any setting, so there is no
// setting.

const HASH_ALGO = "sha256";

/** SHA-256 hex of a raw token — what every lookup here runs on. The row also holds the token sealed
 *  (#681), for showing the seller their own address; that value is never a lookup key. */
function hashToken(rawToken: string): string {
  return createHash(HASH_ALGO).update(rawToken, "utf8").digest("hex");
}

/** Constant-time comparison of two hex digests of equal length. */
function hashesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** The sale is the caller's, and in the collection, or this throws. The sales module's own check,
 *  asked the same way from every entry point here rather than folded into each query. */
async function assertSaleOwner(ownerId: string, collectionId: string, saleId: string): Promise<void> {
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: { collection: { select: { ownerId: true } } },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
}

// ── The seller's side ───────────────────────────────────────────────────────────────────────────

/** A sale's buyer link as the seller's dialog reads it — including the address itself (#681): a link
 *  the owner cannot see is a link they cannot send twice, check, or hand to a buyer who lost it. */
export interface SaleShareLinkData {
  address: ShareAddress;
  expiresAt: string | null;
  createdAt: string;
  /** When the buyer last opened it, or null if they never have. The only read receipt there is, and
   *  the one thing that tells a seller whether the question actually reached anybody. */
  lastUsedAt: string | null;
  /** The language the page opens in (#2759), or null for a link made before the choice existed,
   *  which opens in English. The buyer can switch it on the page. */
  language: string | null;
  /** When the seller locked the buyer's choice (#2802), or null while it is open. Also set when the
   *  buyer confirmed (#2910). */
  choiceLockedAt: string | null;
  /** When the buyer marked their choice as final (#2910), or null. */
  choiceConfirmedAt: string | null;
}

export interface SaleShareOptions {
  /** Null is "no expiry", which is the default and the common case — the question closes when the
   *  parcel is packed anyway. Once it passes, the link still opens but the choice is locked (#2886). */
  expiresAt: Date | null;
  /** The language the page opens in (#2759); null leaves it to English. A code is normalised, and
   *  whether the page has words in it is the seller's dialog's warning, not a refusal here. */
  language?: string | null;
}

/** The columns the seller's side reads. One constant, so the reads here cannot come to disagree
 *  about what a link is. */
const LINK_SELECT = {
  tokenSealed: true,
  expiresAt: true,
  createdAt: true,
  lastUsedAt: true,
  language: true,
  choiceLockedAt: true,
  choiceConfirmedAt: true,
} as const;

/** The link on a sale, or null when it has none. */
export async function readSaleShareLink(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<SaleShareLinkData | null> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  const row = await collectionDb(collectionId).saleShareToken.findUnique({
    where: { saleId },
    select: LINK_SELECT,
  });
  return row ? toLinkData(row) : null;
}

function toLinkData(row: {
  tokenSealed: string | null;
  expiresAt: Date | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  language: string | null;
  choiceLockedAt: Date | null;
  choiceConfirmedAt: Date | null;
}): SaleShareLinkData {
  return {
    address: readShareAddress(row.tokenSealed),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    language: row.language,
    choiceLockedAt: row.choiceLockedAt?.toISOString() ?? null,
    choiceConfirmedAt: row.choiceConfirmedAt?.toISOString() ?? null,
  };
}

/**
 * Mint the sale's link, replacing any it already had.
 *
 * **Minting and regenerating are one act**, `createTradeShareToken`'s rule for its reason: a sale has
 * one link, and asking for a new one is asking for the old one to stop working. Written as an upsert
 * on the unique `saleId` so there is never a window in which a sale has two live links.
 *
 * The raw token is **sealed** beside its hash (#681, `share-address.ts`) and returned as well,
 * because the dialog that pressed the button has the address on screen before any refetch lands.
 */
export async function createSaleShareToken(
  ownerId: string,
  collectionId: string,
  saleId: string,
  options: SaleShareOptions
): Promise<{ token: string; record: SaleShareLinkData }> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  const rawToken = SALE_SHARE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const tokenSealed = sealShareToken(rawToken);
  const row = await collectionDb(collectionId).$transaction(async (tx) => {
    // The history (#2557) in the same transaction: the previous link ends as replaced.
    await recordShareLinkMinted(tx, { collectionId, kind: "sale", subjectId: saleId, tokenHash });
    return tx.saleShareToken.upsert({
      where: { saleId },
      create: {
        saleId,
        tokenHash,
        tokenSealed,
        expiresAt: options.expiresAt,
        language: normalizeLanguage(options.language),
      },
      update: {
        tokenHash,
        // Written on every regeneration, null included: a stale seal would show the seller the address
        // of the link they have just replaced.
        tokenSealed,
        expiresAt: options.expiresAt,
        language: normalizeLanguage(options.language),
        // A regenerated link has never been opened. Carrying the old receipt over would have the
        // dialog report that a buyer had read a question they cannot reach.
        lastUsedAt: null,
        // `choiceLockedAt` is left as it was (#2802): the lock is about the sale's question — the
        // seller has started packing — not about which address asks it, and a new address must not
        // quietly reopen a choice the seller closed. `choiceConfirmedAt` (#2910) likewise: the
        // buyer's confirmation is about the same question.
        createdAt: new Date(),
      },
      select: LINK_SELECT,
    });
  });
  return { token: rawToken, record: toLinkData(row) };
}

/**
 * Change when the link runs out, without changing the address.
 *
 * Separate from minting because they are separate decisions: extending a link the buyer is halfway
 * through answering must not also break it. Refused when there is no link, rather than quietly
 * creating one — an option set on nothing is a setting the seller cannot see.
 */
export async function setSaleShareOptions(
  ownerId: string,
  collectionId: string,
  saleId: string,
  options: SaleShareOptions
): Promise<SaleShareLinkData> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  const existing = await collectionDb(collectionId).saleShareToken.findUnique({
    where: { saleId },
    select: { id: true },
  });
  if (!existing) throw new Error("This sale has no buyer link.");
  const row = await collectionDb(collectionId).saleShareToken.update({
    where: { saleId },
    // The language is saved with the expiry and leaves the address alone, which is why it is here
    // and not behind a new link: the buyer reads whichever language they switch to anyway, so a
    // change of default breaks nothing they hold. Left out, it stays as it was.
    data: {
      expiresAt: options.expiresAt,
      ...(options.language === undefined ? {} : { language: normalizeLanguage(options.language) }),
    },
    select: LINK_SELECT,
  });
  return toLinkData(row);
}

/**
 * Lock or unlock the buyer's choice without touching the link (#2802).
 *
 * The owner's case: the link goes out, the buyer picks, and the seller starts packing — from then on
 * the answer must stop moving, but the buyer should still be able to open the page and see what they
 * picked. Expiring or withdrawing the link would take that away, so this is a third setting beside
 * them: the address, the expiry and the language stay as they were. Locking an already locked link
 * keeps its original time. Refused when there is no link, `setSaleShareOptions`'s rule.
 *
 * **Unlocking also clears the buyer's confirmation** (#2910): the buyer's *Confirm my choice* closes
 * the choice by setting this same lock, and the seller's way to reopen it is this same *Open*. Kept,
 * the confirmation would go on telling the buyer they had confirmed a choice they can change again.
 */
export async function setSaleShareChoiceLocked(
  ownerId: string,
  collectionId: string,
  saleId: string,
  locked: boolean
): Promise<SaleShareLinkData> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  const existing = await collectionDb(collectionId).saleShareToken.findUnique({
    where: { saleId },
    select: { choiceLockedAt: true },
  });
  if (!existing) throw new Error("This sale has no buyer link.");
  const row = await collectionDb(collectionId).saleShareToken.update({
    where: { saleId },
    data: locked
      ? { choiceLockedAt: existing.choiceLockedAt ?? new Date() }
      : { choiceLockedAt: null, choiceConfirmedAt: null },
    select: LINK_SELECT,
  });
  return toLinkData(row);
}

/** Withdraw the link. The row is deleted rather than flagged: a revoked credential kept around is a
 *  credential someone can un-revoke, and there is nothing here worth an audit trail. */
export async function revokeSaleShareToken(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<void> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await recordShareLinkWithdrawn(tx, { collectionId, kind: "sale", subjectId: saleId });
    await tx.saleShareToken.deleteMany({ where: { saleId } });
  });
}

// ── The buyer's side ────────────────────────────────────────────────────────────────────────────

/**
 * What a verified token authorises.
 *
 * The sale id in here is the **only** one any read or write built on it uses. It is resolved from the
 * token's own row, never from anything the reader supplied, which is what makes "nothing outside the
 * named sale is reachable" a property of the code rather than a promise.
 */
export interface SaleShareAccess {
  saleId: string;
  /** The sale's owner. The pick reuses the seller's own `swapSaleLineSet`, which takes one — the
   *  token acts as the owner **for this one sale**, and for nothing else. */
  ownerId: string;
  collectionId: string;
  /** What decides whether the buyer may still answer (`canChooseSaleSet`), read at resolve time so
   *  the page and the write behind it cannot disagree about the parcel. */
  status: SaleStatus;
  /** Whether the seller has locked the choice (#2802) — the second half of `isSaleChoiceOpen`, read
   *  with the status for the same reason. */
  choiceLocked: boolean;
  /** Whether the buyer marked the choice as final (#2910). It closes the choice through the lock
   *  above; this only says the lock is the buyer's own, for the banner. */
  choiceConfirmed: boolean;
  /** When the link's expiry falls, or null for none (#2886) — what the page's countdown counts to. */
  expiresAt: Date | null;
  /** Whether that moment has passed at resolve time — the third half of `isSaleChoiceOpen`. A passed
   *  expiry closes the choice like the seller's lock; it no longer refuses the link (#2886). */
  expired: boolean;
  /** The language stored on the link (#2759), or null. The page's own choice comes first. */
  language: string | null;
}

/**
 * Resolve a raw token, or say why not.
 *
 * The prefix is checked before anything is hashed, so a crawler walking `/s/…` costs a string
 * comparison rather than a query. `lastUsedAt` is bumped on success — the seller's one signal that
 * the question was actually opened — and deliberately not on a refusal, which would turn a revoked
 * link into a way to keep touching the row.
 */
export async function verifySaleShareToken(
  rawToken: string,
  options: { touch?: boolean; now?: Date } = {}
): Promise<{ ok: true; access: SaleShareAccess } | { ok: false; reason: SaleShareRefusal }> {
  const now = options.now ?? new Date();
  // The **page** is the visit; the thumbnails on it and the picks made from it are not. One opened
  // question writes one receipt.
  const touch = options.touch ?? true;
  const token = rawToken.trim();
  if (!isSaleShareTokenShape(token)) return { ok: false, reason: "unknown" };
  const hash = hashToken(token);
  // The link's own row, found by its hash, says which collection to act for from here on.
  const row = await credentialDb(hash).saleShareToken.findUnique({
    where: { tokenHash: hash },
    select: {
      id: true,
      tokenHash: true,
      expiresAt: true,
      language: true,
      choiceLockedAt: true,
      choiceConfirmedAt: true,
      saleId: true,
      collectionId: true,
    },
  });
  if (!row || !hashesEqual(row.tokenHash, hash)) return { ok: false, reason: "unknown" };
  const { collectionId, saleId } = row;

  const sale = await unlessClosed(() => collectionDb(collectionId).$transaction(async (tx) => {
    const found = await tx.sale.findUnique({
      where: { id: saleId, collectionId },
      select: { status: true, collection: { select: { ownerId: true } } },
    });
    if (found && touch) {
      await tx.saleShareToken.updateMany({ where: { id: row.id, tokenHash: hash }, data: { lastUsedAt: now } });
    }
    return found;
  }));
  if (!sale) return { ok: false, reason: "unknown" };

  // A passed expiry is not a refusal (#2886, the owner, 2026-12-08): the page still opens, with the
  // choice locked as if the seller had locked it, and the choice route refuses a pick through
  // `isSaleChoiceOpen`.
  const expired = isSaleShareExpired(row.expiresAt, now);

  return {
    ok: true,
    access: {
      saleId,
      ownerId: sale.collection.ownerId,
      collectionId,
      status: sale.status as SaleStatus,
      choiceLocked: row.choiceLockedAt !== null,
      // Only with the lock: a confirmation the seller has since unlocked is not standing (they are
      // cleared together, so this is belt and braces).
      choiceConfirmed: row.choiceLockedAt !== null && row.choiceConfirmedAt !== null,
      expiresAt: row.expiresAt,
      expired,
      language: row.language,
    },
  };
}
