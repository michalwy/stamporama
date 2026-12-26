import "server-only";
import { VisitorError } from "./visitor-error";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { collectionDb, credentialDb, unlessClosed } from "./db-handles";
import { buyerMaterialLanguage, isLanguageCode, languageLabel, normalizeLanguage } from "./languages";
import { getCollectionLanguageChoices, setContactLanguage } from "./contacts";
import { offerTitlesInLanguage } from "./offers/listing-texts";
import { setProposalLotPickedAtTx } from "./offers/sale-writes";
import { readShareAddress, sealShareToken, type ShareAddress } from "./share-address";
import { recordShareLinkMinted, recordShareLinkWithdrawn } from "./share-link-visits";
import { zip, type ZipEntry } from "./zip";
import {
  OfferPhotoGenerationError,
  readOfferUploadPlans,
  readOfferUploadSet,
  type OfferPhotoGenerationStatus,
} from "./offer-photo-generation";
import type { OfferListingType, OfferState } from "./offer-rules";
import { DIRECT_PLATFORM_MODULE } from "./platform-modules";
import { DEFAULT_CURRENCY_STYLE, writtenAmount } from "./template-amount";
import { proposalBuyerPickRefusal, proposalLotPrice, proposalStatusOf, proposalTotal } from "./proposal-rules";
import {
  proposalMessageTemplateFor,
  renderProposalMessage,
  unknownProposalMessagePlaceholders,
} from "./proposal-message-rules";
import {
  isProposalShareTokenShape,
  proposalDocumentMark,
  proposalDocumentStanding,
  proposalLotPhotoFileName,
  proposalPhotoArchiveName,
  PROPOSAL_SHARE_TOKEN_PREFIX,
  type ProposalDocumentMark,
  type ProposalDocumentStanding,
} from "./proposal-document-rules";
import { NotFoundError } from "./platform/not-found";

// **What a proposal's buyer is sent** (#2288) — the database half: the lots' photos (read for the
// screen, and as one archive), the message from the Direct platform's template, and the document with
// the link a buyer opens it by. The pure rules are `proposal-document-rules.ts` and
// `proposal-message-rules.ts`. Making any of these changes nothing about the proposal's state — only
// *Mark sent* (`moveProposal`) marks it Sent (#2329).
//
// **Every one of them numbers the lots alike** — `Offer.proposalLotNo`, the number the proposal's
// screen shows — so the buyer's *I'll take 2, 5 and 7* means the same lots in all three.
//
// The link is a post's preview link (#2212) one table over, and the rule that holds it together is
// the same: **the token names one proposal, and nothing is ever read by any other key.**
// `verifyProposalShareToken` hands back an access value carrying the proposal id it resolved to, and
// the page and the photo route take that value rather than anything from the URL. What leaves this
// module for a buyer carries no ids of the collection's: a lot is keyed by its lot number.
//
// **All three are in the buyer's language** (#2603): the contact's, else the Direct platform's listing
// language, else the collection's — read live, so choosing another language on the proposal's card
// (which saves it on the contact) moves the live link with it. The message comes from Direct's template
// for that language and no other; each lot's title is rendered in it from its title template unless
// the collector wrote it by hand, and the lot's stored title is not touched.

const HASH_ALGO = "sha256";

function sha256(value: string): string {
  return createHash(HASH_ALGO).update(value, "utf8").digest("hex");
}

function hashesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

const LOT_ORDER = [{ proposalLotNo: "asc" as const }, { offerNo: "asc" as const }];

/** The proposal with its lots in lot order and what every hand-out reads of them; null where it is
 *  gone. Unchecked — the callers have resolved the owner. */
async function readProposalHead(collectionId: string, proposalId: string) {
  const row = await collectionDb(collectionId).proposal.findUnique({
    where: { id: proposalId, collectionId },
    select: {
      id: true,
      proposalNo: true,
      collectionId: true,
      status: true,
      contact: { select: { id: true, name: true, language: true } },
      collection: { select: { ownerId: true, defaultLanguage: true, baseCurrency: true } },
      lots: {
        orderBy: LOT_ORDER,
        select: {
          id: true,
          offerNo: true,
          proposalLotNo: true,
          name: true,
          state: true,
          listingType: true,
          price: true,
          startingPrice: true,
          currency: true,
          proposalPickedAt: true,
        },
      },
    },
  });
  if (!row) return null;
  const direct = await collectionDb(collectionId).platform.findFirst({
    where: { collectionId, platformModule: DIRECT_PLATFORM_MODULE },
    select: {
      name: true,
      titleLanguage: true,
      platformCurrency: true,
      proposalMessages: { select: { language: true, template: true } },
    },
  });
  const lots = row.lots.map((lot, index) => {
    const figures = {
      state: lot.state as OfferState,
      listingType: lot.listingType as OfferListingType,
      price: lot.price.toFixed(2),
      startingPrice: lot.startingPrice?.toFixed(2) ?? null,
    };
    return {
      offerId: lot.id,
      lotNo: lot.proposalLotNo ?? index + 1,
      title: lot.name?.trim() ?? "",
      currency: lot.currency,
      ...figures,
      offeredAt: proposalLotPrice(figures),
      pickedAt: lot.proposalPickedAt,
    };
  });
  const defaultLanguage = normalizeLanguage(row.collection.defaultLanguage);
  // The proposal's language (#2603): its buyer's, else its platform's listing language, else the
  // collection's, as a post's is.
  const language = buyerMaterialLanguage(row.contact.language, direct?.titleLanguage, defaultLanguage);
  return {
    proposalId: row.id,
    proposalNo: row.proposalNo,
    collectionId: row.collectionId,
    ownerId: row.collection.ownerId,
    status: proposalStatusOf(row.status),
    contactId: row.contact.id,
    contactLanguage: normalizeLanguage(row.contact.language),
    buyerName: row.contact.name,
    language,
    currency: lots[0]?.currency ?? direct?.platformCurrency ?? row.collection.baseCurrency,
    platformName: direct?.name ?? null,
    templates: direct?.proposalMessages ?? [],
    // The template for the proposal's language and no other (#2603).
    template: proposalMessageTemplateFor(direct?.proposalMessages ?? [], language),
    lots,
  };
}

type ProposalHead = NonNullable<Awaited<ReturnType<typeof readProposalHead>>>;

/** The head read in `language` instead of its own (#2609): that language's template and no other.
 *  Nothing is saved — the contact keeps the language it has. */
function headInLanguage(head: ProposalHead, language: string): ProposalHead {
  return { ...head, language, template: proposalMessageTemplateFor(head.templates, language) };
}

/**
 * The head with each lot's title as the buyer reads it (#2603): rendered in the proposal's language
 * from its title template where its platform lists in another (a post's lots are on Facebook, #2602), a
 * title written by hand kept as written (`offerTitlesInLanguage`). Nothing is stored. Only the message
 * and the document need it — the photos and the link's bookkeeping read the head as it is.
 */
async function withBuyerTitles(head: ProposalHead): Promise<ProposalHead> {
  if (head.lots.length === 0) return head;
  const titles = await offerTitlesInLanguage(
    head.ownerId,
    head.collectionId,
    head.lots.map((lot) => lot.offerId),
    head.language
  );
  return {
    ...head,
    lots: head.lots.map((lot) => (titles.has(lot.offerId) ? { ...lot, title: titles.get(lot.offerId)?.trim() ?? "" } : lot)),
  };
}

/** The proposal is the caller's, and in the collection, or this throws. */
async function assertProposalOwner(ownerId: string, collectionId: string, proposalId: string): Promise<void> {
  const row = await collectionDb(collectionId).proposal.findFirst({
    where: { id: proposalId, collectionId, collection: { ownerId } },
    select: { id: true },
  });
  if (!row) throw new NotFoundError("Proposal not found or access denied.");
}

// ── The photos ──────────────────────────────────────────────────────────────────────────────────

/** One lot's photos as the proposal's screen shows them: its upload set by the offer photo rules,
 *  each under the name the archive gives it, and where its photo run stands. */
export interface ProposalLotPhotos {
  offerId: string;
  lotNo: number;
  status: OfferPhotoGenerationStatus | null;
  images: { photoId: string; fileName: string }[];
}

/** Every lot's photos, in lot order, in a few reads whatever the number of lots (#2222's read) — or,
 *  with `only`, those lots' alone: what the screen refreshes one lot by (#2313). */
export async function readProposalPhotos(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  only?: readonly string[]
): Promise<ProposalLotPhotos[]> {
  await assertProposalOwner(ownerId, collectionId, proposalId);
  const head = await readProposalHead(collectionId, proposalId);
  if (!head) return [];
  const lots = only ? head.lots.filter((lot) => only.includes(lot.offerId)) : head.lots;
  const plans = await readOfferUploadPlans(
    ownerId,
    collectionId,
    lots.map((lot) => lot.offerId)
  );
  return lots.map((lot) => {
    const read = plans.get(lot.offerId);
    const images = !read || "reason" in read.plan ? [] : read.plan.images;
    return {
      offerId: lot.offerId,
      lotNo: lot.lotNo,
      status: read?.status ?? null,
      images: images.map((image) => ({
        photoId: image.photoId,
        fileName: proposalLotPhotoFileName(lot.lotNo, image.fileName),
      })),
    };
  });
}

/**
 * The lots' photos as one ZIP, in lot order: every lot still offered — not withdrawn — with its upload
 * set, each file named for its lot (`lot-02-…`), flat, as a post's archive is (#1544). A lot with
 * nothing to upload is left out; the archive is refused only when no lot has anything.
 *
 * @throws {OfferPhotoGenerationError} when no lot has images to upload.
 */
export async function buildProposalPhotoArchive(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<{ fileName: string; bytes: Buffer }> {
  try {
    await assertProposalOwner(ownerId, collectionId, proposalId);
  } catch {
    throw new OfferPhotoGenerationError("Proposal not found.");
  }
  const head = await readProposalHead(collectionId, proposalId);
  if (!head) throw new OfferPhotoGenerationError("Proposal not found.");
  const offered = head.lots.filter((lot) => lot.state !== "withdrawn");
  const sets = await Promise.all(offered.map((lot) => readOfferUploadSet(ownerId, collectionId, lot.offerId)));
  const entries: ZipEntry[] = [];
  sets.forEach((set, index) => {
    if ("reason" in set) return;
    for (const image of set.images) {
      entries.push({ name: proposalLotPhotoFileName(offered[index].lotNo, image.fileName), contents: image.bytes });
    }
  });
  if (entries.length === 0) {
    throw new OfferPhotoGenerationError("None of this proposal's lots has photos to send — generate them first.");
  }
  return { fileName: proposalPhotoArchiveName(head.proposalNo), bytes: zip(entries) };
}

// ── The message ─────────────────────────────────────────────────────────────────────────────────

/** The message as the proposal's screen shows it: the text, or null where the Direct platform has no
 *  template for the proposal's language — then nothing is generated (#1692) — and the template's
 *  tokens that are not placeholders, which stay as typed. With it, the language choice the card's
 *  selector shows (#2603). */
export interface ProposalMessage {
  text: string | null;
  unknownPlaceholders: string[];
  /** The language the message, the document and the link are in: the contact's, else the Direct
   *  platform's listing language, else the collection's. */
  language: string | null;
  /** The languages the selector offers — the ones the collection uses, the contact's own kept. */
  languages: string[];
}

function messageOf(head: ProposalHead, languages: string[]): ProposalMessage {
  const offered = head.lots.filter((lot) => lot.state !== "withdrawn");
  return {
    language: head.language,
    languages,
    text: renderProposalMessage(head.template, {
      proposalNo: head.proposalNo,
      buyerName: head.buyerName,
      currency: head.currency,
      lots: offered.map((lot) => ({ lotNo: lot.lotNo, title: lot.title, price: lot.offeredAt })),
      total: proposalTotal(head.lots).total,
    }),
    unknownPlaceholders: head.template ? unknownProposalMessagePlaceholders(head.template) : [],
  };
}

/** A message asked for in a language it cannot be read in (#2609): one the collection does not use,
 *  or one the Direct platform has no template for. The message says which and why. */
export class ProposalMessageLanguageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProposalMessageLanguageError";
  }
}

/**
 * The message for the buyer — in the proposal's own language, or, with `language`, in that one
 * instead (#2609, the Agent API's read). Asking for a language **saves nothing**: unlike the card's
 * selector (`setProposalLanguage`), the contact keeps the language it has, as reading the message does
 * not mark the proposal sent. A language asked for must be one the selector would offer, and the
 * Direct platform must have a template for it — else `ProposalMessageLanguageError`, since a message
 * asked for by name is not silently empty.
 */
export async function readProposalMessage(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  language?: string
): Promise<ProposalMessage> {
  await assertProposalOwner(ownerId, collectionId, proposalId);
  const own = await readProposalHead(collectionId, proposalId);
  if (!own) throw new NotFoundError("Proposal not found.");
  const languages = await getCollectionLanguageChoices(ownerId, collectionId, [own.language]);
  let head = own;
  if (language !== undefined) {
    const code = normalizeLanguage(language);
    if (!isLanguageCode(code) || !languages.includes(code)) {
      throw new ProposalMessageLanguageError(
        `${code ? languageLabel(code) : "That"} is not a language this collection uses — it uses ${
          languages.map(languageLabel).join(", ") || "none yet"
        }. Add it to a platform or an album first.`
      );
    }
    head = headInLanguage(own, code);
    if (!head.template) {
      throw new ProposalMessageLanguageError(
        `${own.platformName ?? "The Direct platform"} has no proposal message template in ${languageLabel(code)}, so there is no message in it. The collector writes one in the platform's settings.`
      );
    }
  }
  return messageOf(await withBuyerTitles(head), languages);
}

/**
 * Put the proposal in another language (#2603) — the message, the document and the live link the buyer
 * already holds, all three read live. The choice is **saved on the contact**, so the next proposal for
 * them opens in it; there is no column on the proposal. Only a language the collection uses (or the one
 * the contact already has) is taken. Returns the language now in force.
 */
export async function setProposalLanguage(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  language: string
): Promise<string> {
  await assertProposalOwner(ownerId, collectionId, proposalId);
  const head = await readProposalHead(collectionId, proposalId);
  if (!head) throw new NotFoundError("Proposal not found.");
  const code = normalizeLanguage(language);
  const choices = await getCollectionLanguageChoices(ownerId, collectionId, [head.contactLanguage]);
  if (!code || !choices.includes(code)) {
    throw new Error("That language is not one this collection uses. Add it to a platform or an album first.");
  }
  return (await setContactLanguage(ownerId, collectionId, head.contactId, code)) ?? code;
}

// ── The document ────────────────────────────────────────────────────────────────────────────────

/** One lot as the document shows it. */
export interface ProposalDocumentLot {
  /** What it goes by on the page, in place of its offer's id. */
  key: string;
  lotNo: number;
  /** The offer's title; empty where it has none, and the lot's number names it alone. */
  title: string;
  /** What it is offered at, written with its currency; null while it has no price. */
  price: string | null;
  mark: ProposalDocumentMark;
  /** Its upload set, in order. */
  photoIds: string[];
  /** What it is offered at as a plain amount, null while it has no price — what the buyer's ticks are
   *  summed from (#2601). */
  amount: string | null;
  /** Whether the buyer may tick it: still offered, neither sold nor withdrawn (#2601). */
  pickable: boolean;
  /** Whether the buyer has ticked it — only ever on a lot they may tick. */
  picked: boolean;
}

/** What the document draws. `lots` only while it is `shown`. */
export interface ProposalDocument {
  proposalNo: number;
  /** The proposal's language — its buyer's (#2603), else the Direct platform's listing language, else
   *  the collection's. */
  language: string | null;
  standing: ProposalDocumentStanding;
  lots: ProposalDocumentLot[];
  /** The lots not withdrawn at their prices, written with the currency (`proposalTotal`). */
  total: string;
  /** How many of those have no price yet, which the total leaves out. */
  unpriced: number;
  /** The currency the total is in — what the buyer's ticks are summed in too (#2601). */
  currency: string;
}

async function buildDocument(ownerId: string, head: ProposalHead): Promise<ProposalDocument> {
  const standing = proposalDocumentStanding(head.status);
  const base = { proposalNo: head.proposalNo, language: head.language, standing, currency: head.currency };
  const { total, unpriced } = proposalTotal(head.lots);
  const written = (amount: string) => writtenAmount(amount, head.currency, DEFAULT_CURRENCY_STYLE);
  if (standing !== "shown") return { ...base, lots: [], total: written(total), unpriced };

  const plans = await readOfferUploadPlans(
    ownerId,
    head.collectionId,
    head.lots.map((lot) => lot.offerId)
  );
  return {
    ...base,
    total: written(total),
    unpriced,
    lots: head.lots.map((lot): ProposalDocumentLot => {
      const plan = plans.get(lot.offerId)?.plan;
      const mark = proposalDocumentMark(lot.state);
      const pickable = mark === null;
      return {
        key: `lot-${lot.lotNo}`,
        lotNo: lot.lotNo,
        title: lot.title,
        price: lot.offeredAt ? writtenAmount(lot.offeredAt, lot.currency, DEFAULT_CURRENCY_STYLE) : null,
        mark,
        // A lot no longer offered shows no photos: there is nothing of it to look at.
        photoIds: mark === "unavailable" || !plan || "reason" in plan ? [] : plan.images.map((image) => image.photoId),
        amount: lot.offeredAt,
        pickable,
        // A lot ticked and then sold elsewhere or withdrawn reads as no longer available, not ticked.
        picked: pickable && lot.pickedAt !== null,
      };
    }),
  };
}

/** The document as the collector's printable page draws it. Null for somebody else's proposal or one
 *  that is gone. */
export async function readProposalDocument(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<ProposalDocument | null> {
  try {
    await assertProposalOwner(ownerId, collectionId, proposalId);
  } catch {
    return null;
  }
  const head = await readProposalHead(collectionId, proposalId);
  return head ? buildDocument(ownerId, await withBuyerTitles(head)) : null;
}

// ── The collector's side of the link ────────────────────────────────────────────────────────────

/** A proposal's link as the collector's dialog reads it — the address included (#681). */
export interface ProposalShareLinkData {
  address: ShareAddress;
  createdAt: string;
  /** When a buyer last opened it, or null if nobody has. */
  lastUsedAt: string | null;
}

/** What the collector's dialog reads: the link, if there is one, what a buyer opening it sees now,
 *  and the proposal's language, which the page speaks. */
export interface ProposalShareState {
  link: ProposalShareLinkData | null;
  standing: ProposalDocumentStanding;
  language: string | null;
}

export async function readProposalShareState(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<ProposalShareState> {
  await assertProposalOwner(ownerId, collectionId, proposalId);
  const [row, head] = await Promise.all([
    collectionDb(collectionId).proposalShareToken.findUnique({
      where: { proposalId },
      select: { tokenSealed: true, createdAt: true, lastUsedAt: true },
    }),
    readProposalHead(collectionId, proposalId),
  ]);
  return {
    standing: proposalDocumentStanding(head?.status ?? null),
    language: head?.language ?? null,
    link: row
      ? {
          address: readShareAddress(row.tokenSealed),
          createdAt: row.createdAt.toISOString(),
          lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
        }
      : null,
  };
}

/**
 * Mint the proposal's link, replacing any it had. **Minting and regenerating are one act**: a
 * proposal has one link, and asking for a new one is asking for the old one to stop working. An
 * upsert on the unique `proposalId`, so there is never a window with two live links. A closed
 * proposal gets none — there is nothing to show the buyer but a notice.
 */
export async function createProposalShareToken(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<{ token: string }> {
  await assertProposalOwner(ownerId, collectionId, proposalId);
  const head = await readProposalHead(collectionId, proposalId);
  if (!head || proposalDocumentStanding(head.status) !== "shown") {
    throw new Error("This proposal is closed — a buyer opening a link would see only that.");
  }
  const rawToken = PROPOSAL_SHARE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const tokenHash = sha256(rawToken);
  const tokenSealed = sealShareToken(rawToken);
  const language = head.language;
  await collectionDb(collectionId).$transaction(async (tx) => {
    // The history (#2557) in the same transaction: the previous link ends as replaced.
    await recordShareLinkMinted(tx, { collectionId, kind: "proposal", subjectId: proposalId, tokenHash });
    await tx.proposalShareToken.upsert({
      where: { proposalId },
      create: { collectionId, proposalId, tokenHash, tokenSealed, language },
      update: {
        tokenHash,
        // Written on every regeneration, null included: a stale seal would show the replaced address.
        tokenSealed,
        language,
        lastUsedAt: null,
        createdAt: new Date(),
      },
    });
  });
  return { token: rawToken };
}

/** Withdraw the link. The row is deleted rather than flagged: a revoked credential kept around is a
 *  credential someone can un-revoke. */
export async function revokeProposalShareToken(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<void> {
  await assertProposalOwner(ownerId, collectionId, proposalId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await recordShareLinkWithdrawn(tx, { collectionId, kind: "proposal", subjectId: proposalId });
    await tx.proposalShareToken.deleteMany({ where: { proposalId } });
  });
}

// ── The buyer's side ────────────────────────────────────────────────────────────────────────────

/**
 * What a verified token authorises: one proposal's document. `proposalId` is null once the proposal is
 * gone — the page then says only that the offer is closed, in `language`. The ids here are the only
 * ones the page and the photo route use, resolved from the token's own row.
 */
export interface ProposalShareAccess {
  proposalId: string | null;
  ownerId: string;
  collectionId: string;
  language: string | null;
}

/**
 * Resolve a raw token, or null when it is not a live link. The prefix is checked before anything is
 * hashed. `touch` — the page's serve, not each photo — records the visit and the proposal's language
 * as it reads now, which is what the notice speaks once the proposal is gone.
 */
export async function verifyProposalShareToken(
  rawToken: string,
  options: { touch?: boolean; now?: Date } = {}
): Promise<ProposalShareAccess | null> {
  const token = rawToken.trim();
  if (!isProposalShareTokenShape(token)) return null;
  const hash = sha256(token);
  // The link's own row, found by its hash, says which collection to act for from here on.
  const row = await credentialDb(hash).proposalShareToken.findUnique({
    where: { tokenHash: hash },
    select: { id: true, tokenHash: true, proposalId: true, language: true, collectionId: true },
  });
  if (!row || !hashesEqual(row.tokenHash, hash)) return null;
  const { collectionId, proposalId } = row;
  const collection = await unlessClosed(() =>
    collectionDb(collectionId).collection.findUnique({ where: { id: collectionId }, select: { ownerId: true } })
  );
  if (!collection) return null;

  let language = row.language;
  if (options.touch ?? true) {
    const head = proposalId ? await readProposalHead(collectionId, proposalId) : null;
    if (head) language = head.language;
    await collectionDb(collectionId).proposalShareToken.updateMany({
      where: { id: row.id, tokenHash: hash },
      data: { lastUsedAt: options.now ?? new Date(), language },
    });
  }
  return { proposalId, ownerId: collection.ownerId, collectionId, language };
}

/** What the buyer's page shows: the document while the proposal is open, else only a notice — that it
 *  is closed once sold or declined, that it is no longer available once deleted (#2641). */
export type SharedProposalDocument =
  | { standing: "shown"; document: ProposalDocument }
  | { standing: "closed"; proposalNo: number; language: string | null }
  | { standing: "gone"; language: string | null };

export async function readSharedProposalDocument(access: ProposalShareAccess): Promise<SharedProposalDocument> {
  const head = access.proposalId ? await readProposalHead(access.collectionId, access.proposalId) : null;
  if (!head) {
    return { standing: "gone", language: access.language };
  }
  const document = await buildDocument(access.ownerId, await withBuyerTitles(head));
  if (document.standing === "shown") return { standing: "shown", document };
  return { standing: "closed", proposalNo: document.proposalNo, language: document.language };
}

/**
 * Whether a photo is one the shared document may serve: while the proposal is open, a generated image
 * of one of its lots still offered — an image of its upload plan. Anything else — a copy's own scan,
 * another offer's image, a photo of anything else in the collection — is refused the way an invented
 * id is, and so is everything once the page shows only the notice.
 *
 * As a post's preview does (#2212), it does not rebuild each lot's upload plan per photo, so an image
 * held back from a lot's upload is served if asked for: a picture of the same stamps the page shows.
 */
export async function canServeProposalSharePhoto(access: ProposalShareAccess, photoId: string): Promise<boolean> {
  const { collectionId, proposalId } = access;
  if (!proposalId) return false;
  const proposal = await collectionDb(collectionId).proposal.findFirst({
    where: { id: proposalId, collectionId },
    select: { status: true },
  });
  if (!proposal || proposalDocumentStanding(proposalStatusOf(proposal.status)) !== "shown") {
    return false;
  }
  const photo = await collectionDb(collectionId).photo.findFirst({
    where: {
      id: photoId,
      offerPhotoEntry: {
        offer: { proposalId, collectionId, state: { not: "withdrawn" } },
      },
    },
    select: { id: true },
  });
  return photo !== null;
}

// ── The buyer's picks (#2601) ───────────────────────────────────────────────────────────────────

const OFFER_CLOSED = "This offer is closed.";

/**
 * The buyer ticks or unticks lot `lotNo` on their page — saved at once, with no submit. The lot is
 * named by its number, the only key the page has; the proposal is the token's. Refused once the
 * proposal is closed, and a tick on a lot no longer offered (`proposalBuyerPickRefusal`). Every change
 * stamps the proposal's `buyerPicksChangedAt`, which the collector's *Buyer picked 3 lots · 2 h ago* is
 * timed from; ticking a lot already ticked keeps when it was first ticked.
 *
 * Returns the lot numbers ticked now, in lot order — what the page shows once the write is back.
 */
export async function saveProposalBuyerPick(
  access: ProposalShareAccess,
  lotNo: number,
  picked: boolean,
  now: Date = new Date()
): Promise<{ picked: number[] }> {
  const { collectionId, proposalId } = access;
  if (!proposalId) throw new VisitorError(OFFER_CLOSED);
  return collectionDb(collectionId).$transaction(async (tx) => {
    const proposal = await tx.proposal.findFirst({
      where: { id: proposalId, collectionId },
      select: { status: true },
    });
    if (!proposal) throw new VisitorError(OFFER_CLOSED);
    const lot = await tx.offer.findFirst({
      where: { proposalId, proposalLotNo: lotNo },
      select: { id: true, state: true, proposalPickedAt: true },
    });
    if (!lot) throw new VisitorError("There is no such lot in this offer.");
    const refusal = proposalBuyerPickRefusal(proposalStatusOf(proposal.status), lot.state as OfferState, picked);
    if (refusal) throw new VisitorError(refusal);
    await setProposalLotPickedAtTx(tx, lot.id, picked ? (lot.proposalPickedAt ?? now) : null);
    await tx.proposal.update({ where: { id: proposalId }, data: { buyerPicksChangedAt: now } });
    const rows = await tx.offer.findMany({
      where: { proposalId, proposalPickedAt: { not: null }, state: { notIn: ["sold", "withdrawn"] } },
      orderBy: LOT_ORDER,
      select: { proposalLotNo: true },
    });
    return { picked: rows.flatMap((row) => (row.proposalLotNo === null ? [] : [row.proposalLotNo])) };
  });
}
