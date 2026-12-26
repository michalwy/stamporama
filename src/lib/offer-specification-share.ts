import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { collectionDb, credentialDb, unlessClosed } from "./db-handles";
import { readShareAddress, sealShareToken, type ShareAddress } from "./share-address";
import { recordShareLinkMinted, recordShareLinkWithdrawn } from "./share-link-visits";
import { soldItemIds } from "./sales/sale-core";
import {
  checkSpecificationLanguage,
  readOfferSpecification,
  readSpecificationLanguages,
  type OfferSpecification,
} from "./offer-specification";
import { specificationContentsKey } from "./offer-specification-rules";
import { CLOSED_OFFER_STATES } from "./offer-rules";
import {
  isOfferSpecificationShareTokenShape,
  OFFER_SPECIFICATION_SHARE_TOKEN_PREFIX,
} from "./offer-specification-share-rules";
import { NotFoundError } from "./platform/not-found";

// **A buyer's link to an offer's specification** (#1760) — the database half: what mints one, what
// a raw token resolves to, what the page behind it shows, and which thumbnails it may serve.
//
// `sale-share.ts`'s shape one table over, and the rule that holds it together is the same: **the
// token names one offer, and nothing is ever read by any other key.** `verifyOfferSpecificationShareToken`
// hands back an access value carrying the offer id it resolved to, and the page and the photo route
// take that value rather than anything from the URL.
//
// **A link is a promise about one specification**, the one the collector sent. Its contents are
// hashed when the link is made (`contentsHash`), and the page shows the specification only while
// today's read hashes the same and the offer is still open. Once anything a buyer reads has changed —
// a copy sold or added, a condition, the title — or the offer has closed, the address still opens
// and says so in the link's language, rather than showing a buyer something they were not sent. A
// new link records the specification afresh.

const HASH_ALGO = "sha256";

/** SHA-256 hex of a string — a raw token for lookups, a specification's contents for comparison. */
function sha256(value: string): string {
  return createHash(HASH_ALGO).update(value, "utf8").digest("hex");
}

/** Constant-time comparison of two hex digests of equal length. */
function hashesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** The hash a link records of the specification it was made from. */
function contentsHashOf(spec: OfferSpecification): string {
  return sha256(specificationContentsKey(spec));
}

/** The offer is the caller's, and in the collection — or this throws. */
async function assertOfferOwner(ownerId: string, collectionId: string, offerId: string): Promise<void> {
  const offer = await collectionDb(collectionId).offer.findFirst({
    where: { id: offerId, collectionId, collection: { ownerId } },
    select: { id: true },
  });
  if (!offer) throw new NotFoundError("Offer not found or access denied.");
}

// ── The collector's side ────────────────────────────────────────────────────────────────────────

/**
 * Whether the link still shows the specification it was made from.
 *
 * - `current` — it does.
 * - `changed` — something a buyer reads has changed since; they are asked to contact the seller.
 * - `closed` — the offer is sold or withdrawn; they are told the same.
 */
export type OfferSpecificationShareStanding = "current" | "changed" | "closed";

/** An offer's specification link as the collector's dialog reads it — the address included (#681),
 *  since a link the owner cannot see is a link they cannot send twice. */
export interface OfferSpecificationShareLinkData {
  address: ShareAddress;
  createdAt: string;
  /** When a buyer last opened it, or null if nobody has. */
  lastUsedAt: string | null;
  standing: OfferSpecificationShareStanding;
  /** The language the link shows the specification in — the one it was made in (#2605). */
  language: string | null;
}

function standingOf(spec: OfferSpecification, contentsHash: string): OfferSpecificationShareStanding {
  if (spec.closed) return "closed";
  return hashesEqual(contentsHashOf(spec), contentsHash) ? "current" : "changed";
}

/** What the collector's dialog reads: the link, if there is one, the offer's own language — a new
 *  link's default — and the languages a link can be made in (#2605). The dialog warns when the
 *  chosen one is a language the buyer's page has no words in. */
export interface OfferSpecificationShareState {
  link: OfferSpecificationShareLinkData | null;
  offerLanguage: string | null;
  languages: string[];
}

/** The offer's specification link and the languages one can be made in. Throws when the offer is not
 *  the caller's, or not in the collection. */
export async function readOfferSpecificationShareState(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferSpecificationShareState> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const [row, choices] = await Promise.all([
    collectionDb(collectionId).offerSpecificationShareToken.findUnique({
      where: { offerId },
      select: { tokenSealed: true, createdAt: true, lastUsedAt: true, contentsHash: true, language: true },
    }),
    readSpecificationLanguages(ownerId, collectionId, offerId),
  ]);
  if (!choices) throw new NotFoundError("Offer not found or access denied.");
  // The link is compared with today's specification in the language it was made in.
  const spec = row ? await readOfferSpecification(ownerId, collectionId, offerId, row.language) : null;
  if (row && !spec) throw new NotFoundError("Offer not found or access denied.");
  return {
    offerLanguage: choices.offerLanguage,
    // A link's own language stays among the choices, so its selector can show it.
    languages:
      spec?.language && !choices.languages.includes(spec.language)
        ? [...choices.languages, spec.language]
        : choices.languages,
    link:
      row && spec
        ? {
            address: readShareAddress(row.tokenSealed),
            createdAt: row.createdAt.toISOString(),
            lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
            standing: standingOf(spec, row.contentsHash),
            language: spec.language,
          }
        : null,
  };
}

/**
 * Mint the offer's specification link, replacing any it already had, and record the specification
 * it is a link to.
 *
 * **Minting and regenerating are one act**, the trade and sale links' rule: an offer has one link,
 * and asking for a new one is asking for the old one to stop working — which is also how a collector
 * re-sends a specification that has changed. An upsert on the unique `offerId`, so there is never a
 * window with two live links. The raw token is returned as well as sealed, because the dialog that
 * pressed the button shows the address before any refetch lands.
 *
 * **The link is made in `language`** (#2605) — one of the specification's choices, or null for the
 * offer's own — and keeps it: the language is recorded with the link, so a buyer's page stays in it
 * whatever the platform lists in later. Another language is another link.
 */
export async function createOfferSpecificationShareToken(
  ownerId: string,
  collectionId: string,
  offerId: string,
  language: string | null = null
): Promise<{ token: string }> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const chosen = await checkSpecificationLanguage(ownerId, collectionId, offerId, language);
  const spec = await readOfferSpecification(ownerId, collectionId, offerId, chosen);
  if (!spec) throw new NotFoundError("Offer not found or access denied.");
  const rawToken = OFFER_SPECIFICATION_SHARE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const tokenHash = sha256(rawToken);
  const tokenSealed = sealShareToken(rawToken);
  const contentsHash = contentsHashOf(spec);
  await collectionDb(collectionId).$transaction(async (tx) => {
    // The history (#2557) in the same transaction: the previous link ends as replaced.
    await recordShareLinkMinted(tx, { collectionId, kind: "offer_specification", subjectId: offerId, tokenHash });
    await tx.offerSpecificationShareToken.upsert({
      where: { offerId },
      create: { offerId, tokenHash, tokenSealed, contentsHash, language: spec.language },
      update: {
        tokenHash,
        language: spec.language,
        // Written on every regeneration, null included: a stale seal would show the address of the
        // link just replaced.
        tokenSealed,
        contentsHash,
        // A new link has never been opened.
        lastUsedAt: null,
        createdAt: new Date(),
      },
    });
  });
  return { token: rawToken };
}

/** Withdraw the link. The row is deleted rather than flagged: a revoked credential kept around is a
 *  credential someone can un-revoke. */
export async function revokeOfferSpecificationShareToken(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await recordShareLinkWithdrawn(tx, { collectionId, kind: "offer_specification", subjectId: offerId });
    await tx.offerSpecificationShareToken.deleteMany({ where: { offerId } });
  });
}

// ── The buyer's side ────────────────────────────────────────────────────────────────────────────

/**
 * What a verified token authorises: one offer's specification, as it was when the link was made.
 *
 * The offer id here is the **only** one the page and the photo route use, resolved from the token's
 * own row and never from anything the reader supplied. `ownerId` is there because the specification
 * read takes one — the token reads as the owner **for this one offer's specification**, and for
 * nothing else.
 */
export interface OfferSpecificationShareAccess {
  offerId: string;
  ownerId: string;
  collectionId: string;
  /** The specification's contents when the link was made. */
  contentsHash: string;
  /** The language it was made in (#2605); null on a link older than the choice — the offer's own. */
  language: string | null;
}

/**
 * Resolve a raw token, or null when it is not a live link.
 *
 * The prefix is checked before anything is hashed, so a crawler walking `/spec/…` costs a string
 * comparison rather than a query. `lastUsedAt` is bumped on the page's serve (`touch`), and not on
 * each thumbnail: one opened page writes one receipt.
 */
export async function verifyOfferSpecificationShareToken(
  rawToken: string,
  options: { touch?: boolean; now?: Date } = {}
): Promise<OfferSpecificationShareAccess | null> {
  const token = rawToken.trim();
  if (!isOfferSpecificationShareTokenShape(token)) return null;
  const hash = sha256(token);
  // The link's own row, found by its hash, says which collection to act for from here on.
  const row = await credentialDb(hash).offerSpecificationShareToken.findUnique({
    where: { tokenHash: hash },
    select: { id: true, tokenHash: true, contentsHash: true, language: true, offerId: true, collectionId: true },
  });
  if (!row || !hashesEqual(row.tokenHash, hash)) return null;
  const { collectionId, offerId } = row;

  const ownerId = await unlessClosed(() => collectionDb(collectionId).$transaction(async (tx) => {
    const collection = await tx.collection.findUnique({ where: { id: collectionId }, select: { ownerId: true } });
    if (collection && (options.touch ?? true)) {
      await tx.offerSpecificationShareToken.updateMany({
        where: { id: row.id, tokenHash: hash },
        data: { lastUsedAt: options.now ?? new Date() },
      });
    }
    return collection?.ownerId ?? null;
  }));
  if (ownerId === null) return null;
  return {
    offerId,
    ownerId,
    collectionId,
    contentsHash: row.contentsHash,
    language: row.language,
  };
}

/**
 * What the buyer's page shows for a verified link.
 *
 * `current` carries the specification — the printable page's own read, unchanged since the link was
 * made. Otherwise only what the notice needs: the offer's number, so the buyer can name it to the
 * seller, and its language, so the notice is in it. Nothing of the contents.
 */
export type SharedOfferSpecification =
  | { standing: "current"; spec: OfferSpecification }
  | { standing: "changed" | "closed"; offerNo: number; language: string | null };

export async function readSharedOfferSpecification(
  access: OfferSpecificationShareAccess
): Promise<SharedOfferSpecification | null> {
  const spec = await readOfferSpecification(access.ownerId, access.collectionId, access.offerId, access.language);
  if (!spec) return null;
  const standing = standingOf(spec, access.contentsHash);
  if (standing === "current") return { standing, spec };
  return { standing, offerNo: spec.offerNo, language: spec.language };
}

/**
 * Whether a photo is a thumbnail the shared specification shows — and so one its link may serve.
 *
 * Exactly the page's own choice, asked without rebuilding the page: the photo is the **front** of a
 * copy the specification lists, or its **back** where it has no front; and the copy is listed when
 * it is in one of this offer's sets that did not sell through it, and has not sold anywhere else
 * (`readOfferSpecification`'s two filters). Anything else — another scan of a listed copy, a copy
 * that has gone, a photo of anything else in the collection — is refused the way an invented id is,
 * and so is everything once the offer has closed, when the page shows no specification at all.
 *
 * It does **not** recompute whether the contents have changed — that is a whole specification read
 * per thumbnail — so a link whose offer changed while staying open still serves the thumbnails of
 * copies the offer still lists: pictures that link already showed.
 */
export async function canServeOfferSpecificationPhoto(
  access: OfferSpecificationShareAccess,
  photoId: string
): Promise<boolean> {
  const photo = await collectionDb(access.collectionId).photo.findFirst({
    where: {
      id: photoId,
      role: { in: ["front", "back"] },
      item: {
        collectionId: access.collectionId,
        offerSetMemberships: {
          some: {
            offerSet: {
              offerId: access.offerId,
              saleLines: { none: {} },
              offer: { state: { notIn: [...CLOSED_OFFER_STATES] } },
            },
          },
        },
      },
    },
    select: {
      role: true,
      itemId: true,
      item: { select: { photos: { where: { role: "front" }, select: { id: true }, take: 1 } } },
    },
  });
  if (!photo?.itemId) return false;
  // A back is the thumbnail only where the copy has no front.
  if (photo.role === "back" && photo.item && photo.item.photos.length > 0) return false;
  const sold = await soldItemIds(access.collectionId, [photo.itemId]);
  return !sold.has(photo.itemId);
}
