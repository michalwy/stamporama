import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { listPreparingOffers, patchOffer, PREPARE_LIST_STATES, readPrepareOffers, type PrepareOffer } from "./offers";
import { isAuctionListing, OPEN_OFFER_STATES, type OfferState } from "./offer-rules";
import { colnectMarketHeadline, type MarketHeadlineItem } from "./colnect-market-rules";
import { COLNECT_PLATFORM_MODULE } from "./platform-modules";
import { pricingFactsOf, type ColnectPricingFacts } from "./pricing-facts";
import { PRICE_REVIEW_STATES } from "./price-review";
import { reviewPreviewRows, type ReviewRequest } from "./price-review-preview";
import {
  describePricingSkip,
  evaluatePricingStrategy,
  parsePricingStrategy,
  skipNeedsColnectRead,
  type PricingFacts,
  type PricingStrategyDoc,
} from "./pricing-strategy";

// Pricing strategies (#2950, #2951; ADR-0085) — the database half. What a strategy is and how it
// prices is `pricing-strategy.ts`, what it prices *from* is `pricing-facts.ts`; this module keeps the
// collection's named strategies and is the only writer of a price a strategy gave.
//
// **Above `offers.ts`**: it reads Listing rows through `readPrepareOffers` and writes through
// `patchOffer`, exactly as a typed price does. `offers.ts` imports nothing from here.
//
// **Nothing here reads Colnect or sends anything to it.** A strategy prices from the Colnect read an
// offer already holds (#2454, #2808); taking one stays the collector's click on the Listing screen.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await prisma.collection.findUnique({ where: { id: collectionId }, select: { ownerId: true } });
  if (!col || col.ownerId !== ownerId) throw new Error("Collection not found or access denied.");
}

/** The strategy's collection, when the caller owns it. */
async function ownedStrategy(ownerId: string, strategyId: string) {
  const strategy = await prisma.pricingStrategy.findUnique({
    where: { id: strategyId },
    select: { id: true, collectionId: true, isDefault: true, collection: { select: { ownerId: true } } },
  });
  if (!strategy || strategy.collection.ownerId !== ownerId) {
    throw new Error("Pricing strategy not found or access denied.");
  }
  return strategy;
}

/** Raised on `@@unique([collectionId, name])`: a strategy is picked by its name. */
export class PricingStrategyNameTakenError extends Error {
  constructor(name: string) {
    super(`A pricing strategy called "${name}" already exists.`);
    this.name = "PricingStrategyNameTakenError";
  }
}

/** Raised for a name or a document that cannot be saved; the message is for the collector. */
export class PricingStrategyInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingStrategyInvalidError";
  }
}

const MAX_NAME_LENGTH = 80;

export interface PricingStrategyInput {
  name: string;
  /** The document as the editor holds it; checked again here, whoever sent it. */
  doc: unknown;
}

export interface PricingStrategyData {
  id: string;
  name: string;
  isDefault: boolean;
  /** Null for a row this build cannot read — listed, so it can be deleted, never edited or run. */
  doc: PricingStrategyDoc | null;
  updatedAt: string;
}

function check(input: PricingStrategyInput): { name: string; doc: PricingStrategyDoc } {
  const name = input.name.trim();
  if (!name) throw new PricingStrategyInvalidError("A strategy needs a name.");
  if (name.length > MAX_NAME_LENGTH) {
    throw new PricingStrategyInvalidError(`A strategy's name is at most ${MAX_NAME_LENGTH} characters.`);
  }
  const parsed = parsePricingStrategy(input.doc);
  if (!parsed.ok) throw new PricingStrategyInvalidError(parsed.error);
  return { name, doc: parsed.doc };
}

function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new PricingStrategyNameTakenError(name);
  }
  throw err;
}

/** The document as a `Json` column's value: `parsePricingStrategy` built it from plain values only. */
function asJson(doc: PricingStrategyDoc): Prisma.InputJsonValue {
  return doc as unknown as Prisma.InputJsonValue;
}

/** The collection's strategies, the default first and the rest by name. */
export async function listPricingStrategies(ownerId: string, collectionId: string): Promise<PricingStrategyData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.pricingStrategy.findMany({
    where: { collectionId },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, name: true, isDefault: true, definition: true, updatedAt: true },
  });
  return rows.map((row) => {
    const parsed = parsePricingStrategy(row.definition);
    return {
      id: row.id,
      name: row.name,
      isDefault: row.isDefault,
      doc: parsed.ok ? parsed.doc : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

/** Saves a new strategy and returns its id. The collection's first strategy becomes its default, so
 *  *Apply pricing* has one to run without a visit to the settings. */
export async function createPricingStrategy(
  ownerId: string,
  collectionId: string,
  input: PricingStrategyInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const clean = check(input);
  try {
    return await prisma.$transaction(async (tx) => {
      const hasDefault = await tx.pricingStrategy.count({ where: { collectionId, isDefault: true } });
      const created = await tx.pricingStrategy.create({
        data: { collectionId, name: clean.name, definition: asJson(clean.doc), isDefault: hasDefault === 0 },
        select: { id: true },
      });
      return created.id;
    });
  } catch (err) {
    rethrowNameClash(err, clean.name);
  }
}

/** Renames a strategy and replaces its document, as a whole. */
export async function updatePricingStrategy(
  ownerId: string,
  strategyId: string,
  input: PricingStrategyInput
): Promise<void> {
  await ownedStrategy(ownerId, strategyId);
  const clean = check(input);
  // A change of the rules — not a rename — makes the offers this strategy priced due for a price
  // review (#3046). Compared as parsed documents, so a key order is no change.
  const stored = await prisma.pricingStrategy.findUniqueOrThrow({ where: { id: strategyId }, select: { definition: true } });
  const was = parsePricingStrategy(stored.definition);
  const rulesChanged = !was.ok || JSON.stringify(was.doc) !== JSON.stringify(clean.doc);
  try {
    await prisma.pricingStrategy.update({
      where: { id: strategyId },
      data: {
        name: clean.name,
        definition: asJson(clean.doc),
        ...(rulesChanged ? { definitionChangedAt: new Date() } : {}),
      },
    });
  } catch (err) {
    rethrowNameClash(err, clean.name);
  }
}

/** Makes this the strategy *Apply pricing* runs on a plain click; the previous default stops being it. */
export async function setDefaultPricingStrategy(ownerId: string, strategyId: string): Promise<void> {
  const strategy = await ownedStrategy(ownerId, strategyId);
  await prisma.$transaction([
    prisma.pricingStrategy.updateMany({
      where: { collectionId: strategy.collectionId, isDefault: true, id: { not: strategyId } },
      data: { isDefault: false },
    }),
    prisma.pricingStrategy.update({ where: { id: strategyId }, data: { isDefault: true } }),
  ]);
}

/** Deletes a strategy. The offers it priced forget it (#3046: the reference nulls itself) and keep
 *  their prices; when it was the default, the first of the rest by name takes its place. */
export async function deletePricingStrategy(ownerId: string, strategyId: string): Promise<void> {
  const strategy = await ownedStrategy(ownerId, strategyId);
  await prisma.$transaction(async (tx) => {
    await tx.pricingStrategy.delete({ where: { id: strategyId } });
    if (!strategy.isDefault) return;
    const next = await tx.pricingStrategy.findFirst({
      where: { collectionId: strategy.collectionId },
      orderBy: { name: "asc" },
      select: { id: true },
    });
    if (next) await tx.pricingStrategy.update({ where: { id: next.id }, data: { isDefault: true } });
  });
}

// ── What a strategy prices from ────────────────────────────────────────────────────────────────────

/** One offer as a strategy sees it — what the preview and the editor's live test are drawn from. */
export interface OfferPricingFacts {
  offerId: string;
  offerNo: number;
  /** `preparing` or `ready` on the Listing screen; any open state for the agent API (#2984). */
  state: OfferState;
  /** The listing title, or the label derived from the offer's stamps. */
  title: string;
  currency: string;
  auction: boolean;
  facts: PricingFacts;
  /** How many of the offer's stamps its Colnect figures stand for; null before a clear read. */
  colnectCoverage: ColnectPricingFacts["coverage"];
  /** When the Colnect market was last read, null before the first read or off Colnect. */
  colnectReadAt: string | null;
  /** How the price was set and whether it is due for review (#3046) — the Listing row's own record. */
  pricing: PrepareOffer["pricing"];
}

function factsOfRow(offer: PrepareOffer): OfferPricingFacts {
  const { colnectCoverage, ...facts } = pricingFactsOf(offer);
  return {
    offerId: offer.id,
    offerNo: offer.offerNo,
    state: offer.state,
    title: offer.name ?? offer.label,
    currency: offer.currency,
    auction: isAuctionListing(offer.listingType),
    facts,
    colnectCoverage,
    colnectReadAt: offer.colnectMarket?.readAt ? new Date(offer.colnectMarket.readAt).toISOString() : null,
    pricing: offer.pricing,
  };
}

/**
 * The pricing facts of the given offers, in the order asked — computed now from the same read a
 * Listing row is drawn from. Only offers still being prepared or Ready answer: those are the ones a
 * strategy may price.
 */
export async function readOfferPricingFacts(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  options: { states?: readonly OfferState[] } = {}
): Promise<OfferPricingFacts[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const offers = await readPrepareOffers(ownerId, collectionId, offerIds, options.states ?? PREPARE_LIST_STATES);
  return offers.map(factsOfRow);
}

/**
 * The states the agent API prices in (#2984): every **open** offer — the Listing screen's two, and
 * the live listings too, which the owner opened to the Assistant on 2026-12-11. A price written on a
 * live listing goes through {@link patchOffer}, which marks the listing out of date (#542), so the
 * offer shows under *Needs action* until the collector brings the listing into step.
 */
export const AGENT_PRICING_STATES: readonly OfferState[] = OPEN_OFFER_STATES;

/** One open offer on Colnect as the agent API states its market (#2984): the facts a strategy sees,
 *  and the last read per Colnect item, in the offer's own condition. */
export interface OfferColnectRead {
  pricing: OfferPricingFacts;
  items: MarketHeadlineItem[];
}

/**
 * The Colnect market of the given offers, keyed by offer id — only the **open** offers **on
 * Colnect** answer; the others are absent. Read off the Listing row (`readPrepareOffers`), the very
 * source a strategy prices from, so what the agent is told is what *Apply pricing* would use.
 * Nothing is read from Colnect.
 */
export async function readOfferColnectReads(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, OfferColnectRead>> {
  if (offerIds.length === 0) return new Map();
  await assertCollectionOwner(ownerId, collectionId);
  const onColnect = await prisma.offer.findMany({
    where: {
      id: { in: [...offerIds] },
      collectionId,
      state: { in: [...AGENT_PRICING_STATES] },
      platform: { platformModule: COLNECT_PLATFORM_MODULE },
    },
    select: { id: true },
  });
  if (onColnect.length === 0) return new Map();
  const rows = await readPrepareOffers(
    ownerId,
    collectionId,
    onColnect.map((o) => o.id),
    AGENT_PRICING_STATES
  );
  return new Map(
    rows.map((row) => [
      row.id,
      { pricing: factsOfRow(row), items: row.colnectMarket ? colnectMarketHeadline(row.colnectMarket.view) : [] },
    ])
  );
}

/** How many offers the editor's *Test on an offer* lists to choose from. */
const TEST_OFFERS = 25;

/**
 * The offers the editor's live test offers (#2952): the first of the Listing screen's own order,
 * Preparing and Ready, as a strategy sees them. A handful is enough — the test is for trying a
 * strategy on a real case, and any other offer is reached by its number
 * ({@link findOfferPricingFacts}).
 */
export async function listTestOfferPricingFacts(ownerId: string, collectionId: string): Promise<OfferPricingFacts[]> {
  const page = await listPreparingOffers(ownerId, collectionId, {
    states: [...PREPARE_LIST_STATES],
    pageSize: TEST_OFFERS,
  });
  return page.items.map(factsOfRow);
}

/** The offer of that number as a strategy sees it, or null when the collection has no such offer
 *  being prepared or Ready. */
export async function findOfferPricingFacts(
  ownerId: string,
  collectionId: string,
  offerNo: number
): Promise<OfferPricingFacts | null> {
  await assertCollectionOwner(ownerId, collectionId);
  if (!Number.isInteger(offerNo) || offerNo < 1) return null;
  const offer = await prisma.offer.findFirst({
    where: { collectionId, offerNo, state: { in: [...PREPARE_LIST_STATES] } },
    select: { id: true },
  });
  if (!offer) return null;
  const [row] = await readPrepareOffers(ownerId, collectionId, [offer.id], PREPARE_LIST_STATES);
  return row ? factsOfRow(row) : null;
}

// ── Writing the prices ─────────────────────────────────────────────────────────────────────────────

/** One offer to price. `expected` is the price the collector saw in the preview: where the strategy
 *  now gives another one — a market read or a catalogue value changed meanwhile — the offer is
 *  reported and left alone, so nothing is written that was not shown. */
export interface PricingRequest {
  offerId: string;
  expected?: string;
}

export interface PricingRunResult {
  /** Offers given a new price. */
  succeeded: string[];
  /** Offers whose price already is what the strategy gives. */
  unchanged: string[];
  /** Of {@link succeeded} and {@link unchanged}, those whose figure was raised to the minimum. */
  raised: string[];
  skipped: { offerId: string; message: string; needsColnectRead: boolean }[];
}

/**
 * Prices the given offers by a saved strategy: each one is read again and evaluated **now**, on the
 * server, and the price written through {@link patchOffer} — the asking price of a quick buy, the
 * starting price of an auction (#449) — after the strategy's final steps, by default never under the
 * platform's minimum (#3033). Offers that already have a price are re-priced too, unless `onlyUnpriced` (the owner,
 * 2026-12-10).
 *
 * Refusals are collected per offer (#323), never thrown for the batch: an offer the strategy cannot
 * price says why, one it leaves alone says so, and one no longer being prepared is named.
 */
export async function applyPricingStrategy(
  ownerId: string,
  collectionId: string,
  strategyId: string,
  requests: readonly PricingRequest[],
  options: { onlyUnpriced?: boolean; states?: readonly OfferState[] } = {}
): Promise<PricingRunResult> {
  const states = options.states ?? PREPARE_LIST_STATES;
  const strategy = await ownedStrategy(ownerId, strategyId);
  if (strategy.collectionId !== collectionId) throw new Error("Pricing strategy not found or access denied.");
  const row = await prisma.pricingStrategy.findUniqueOrThrow({ where: { id: strategyId }, select: { definition: true } });
  const parsed = parsePricingStrategy(row.definition);
  if (!parsed.ok) throw new PricingStrategyInvalidError(parsed.error);

  const offers = await readPrepareOffers(
    ownerId,
    collectionId,
    requests.map((r) => r.offerId),
    states
  );
  const found = new Map(offers.map((o) => [o.id, o]));
  // The Listing screen's offers leave it by being posted; the agent's by being sold or withdrawn.
  const gone = states.every((s) => (PREPARE_LIST_STATES as readonly OfferState[]).includes(s))
    ? "Not being prepared any more."
    : "Not open any more — it was sold or withdrawn.";
  const result: PricingRunResult = { succeeded: [], unchanged: [], raised: [], skipped: [] };
  const skip = (offerId: string, message: string, needsColnectRead = false) =>
    result.skipped.push({ offerId, message, needsColnectRead });

  for (const request of requests) {
    const offer = found.get(request.offerId);
    if (!offer) {
      skip(request.offerId, gone);
      continue;
    }
    const { facts } = factsOfRow(offer);
    const auction = isAuctionListing(offer.listingType);
    if (options.onlyUnpriced && facts.figures.current !== null) {
      skip(offer.id, `Already has ${auction ? "a starting price" : "a price"}.`);
      continue;
    }
    const outcome = evaluatePricingStrategy(parsed.doc, facts);
    if (outcome.kind === "skip") {
      skip(offer.id, `${describePricingSkip(outcome.reason)}.`, skipNeedsColnectRead(outcome.reason));
      continue;
    }
    if (outcome.kind === "keep") {
      skip(offer.id, "The strategy leaves this offer as it is.");
      continue;
    }
    if (request.expected !== undefined && Number(request.expected).toFixed(2) !== outcome.price) {
      skip(offer.id, `Its figures changed since the preview — the strategy now gives ${outcome.price}.`);
      continue;
    }
    if (facts.figures.current === outcome.price) {
      result.unchanged.push(offer.id);
      if (outcome.raised) result.raised.push(offer.id);
      continue;
    }
    try {
      await patchOffer(ownerId, offer.id, auction ? { startingPrice: outcome.price } : { price: outcome.price }, {
        pricedByStrategyId: strategyId,
      });
      result.succeeded.push(offer.id);
      if (outcome.raised) result.raised.push(offer.id);
    } catch (e) {
      skip(offer.id, e instanceof Error ? e.message : "Failed to set the price.");
    }
  }
  return result;
}

// ── Reviewing live prices (#3046) ──────────────────────────────────────────────────────────────────

export interface PriceReviewRunResult {
  /** Offers given a new price — on a live listing, now out of date (*Needs action*). */
  updated: string[];
  /** Offers whose price was kept and whose review was recorded. */
  reviewed: string[];
  skipped: { offerId: string; message: string; needsColnectRead: boolean }[];
}

/**
 * *Review prices* on the Listing screen's Price review tab (#3046): each live offer is read again and
 * judged **now**, on the server, by the same pure function the preview drew (`reviewPreviewRows`).
 * A significant change is written through {@link patchOffer} with the strategy remembered — on a live
 * listing that marks it out of date (#542), so it waits under *Needs action* for *Update via
 * Assistant*; nothing is sent to Colnect. A kept price records the review. An offer whose outcome
 * differs from what the preview showed is left alone and named.
 */
export async function reviewOfferPrices(
  ownerId: string,
  collectionId: string,
  requests: readonly ReviewRequest[]
): Promise<PriceReviewRunResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const strategyIds = [...new Set(requests.map((r) => r.strategyId))];
  const rows = await prisma.pricingStrategy.findMany({
    where: { id: { in: strategyIds }, collectionId },
    select: { id: true, definition: true },
  });
  const docs = new Map<string, PricingStrategyDoc>();
  for (const row of rows) {
    const parsed = parsePricingStrategy(row.definition);
    if (parsed.ok) docs.set(row.id, parsed.doc);
  }
  const offers = await readPrepareOffers(
    ownerId,
    collectionId,
    requests.map((r) => r.offerId),
    PRICE_REVIEW_STATES
  );
  const found = new Map(offers.map((o) => [o.id, o]));
  const facts = new Map(offers.map((o) => [o.id, factsOfRow(o)]));
  const result: PriceReviewRunResult = { updated: [], reviewed: [], skipped: [] };
  const skip = (offerId: string, message: string, needsColnectRead = false) =>
    result.skipped.push({ offerId, message, needsColnectRead });
  const now = new Date();

  for (const request of requests) {
    const offer = found.get(request.offerId);
    if (!offer) {
      skip(request.offerId, "Not live any more — only an active or paused listing is reviewed.");
      continue;
    }
    if (!offer.pricing.review) {
      skip(offer.id, "Not under price review — only a Colnect listing whose platform has a review period.");
      continue;
    }
    const [row] = reviewPreviewRows(
      docs,
      [
        {
          offerId: offer.id,
          offerNo: offer.offerNo,
          title: offer.name ?? offer.label,
          strategyId: docs.has(request.strategyId) ? request.strategyId : null,
          readFresh: offer.pricing.review.readFresh,
          thresholdPct: offer.pricing.thresholdPct,
        },
      ],
      facts
    );
    if (row.action === "skip") {
      skip(offer.id, `${row.reason ?? "Skipped"}.`, row.needsColnectRead);
      continue;
    }
    const expected = request.expected;
    if (row.action !== expected.action || (expected.action === "update" && row.price !== Number(expected.price).toFixed(2))) {
      skip(
        offer.id,
        `Its figures changed since the preview — now: ${row.result}${row.action === "update" ? ` at ${row.price}` : ""}.`
      );
      continue;
    }
    try {
      if (row.action === "update") {
        const price = row.price!;
        const auction = isAuctionListing(offer.listingType);
        await patchOffer(ownerId, offer.id, auction ? { startingPrice: price } : { price }, {
          pricedByStrategyId: request.strategyId,
        });
        result.updated.push(offer.id);
      } else {
        await prisma.offer.update({ where: { id: offer.id }, data: { priceReviewedAt: now } });
        result.reviewed.push(offer.id);
      }
    } catch (e) {
      skip(offer.id, e instanceof Error ? e.message : "Failed to review the price.");
    }
  }
  return result;
}
