// Check Colnect market (#2454) — the half that reads and writes. What a read may contain, what is
// kept and how it is drawn are `colnect-market-rules.ts`'s; this loads what those need and stores the
// result on the offer.

import { collectionDb } from "./db-handles";
import type { Prisma } from "@/generated/prisma/client";
import { getOrFetchRate } from "./exchange-rates";
import { COLNECT_PLATFORM_MODULE } from "./platform-modules";
import { writeColnectOfferColumns } from "./offers/marketplace-writes";
import {
  carryMarketVerdicts,
  colnectMarketGap,
  colnectMarketTargets,
  colnectMarketView,
  DEFAULT_MARKET_PRICE_STEP,
  parseColnectMarketReadInput,
  readStoredColnectMarketRead,
  storeColnectMarketRead,
  withMarketVerdict,
  type MarketItemSource,
  type MarketVerdict,
  type OfferColnectMarket,
} from "./colnect-market-rules";

/** Colnect grade → the names of the collection's conditions mapped to it (#404), in the collection's
 *  order of conditions. */
export async function loadConditionNamesByGrade(collectionId: string): Promise<Map<string, string[]>> {
  const rows = await collectionDb(collectionId).colnectConditionMapping.findMany({
    where: { collectionId },
    select: { colnectValue: true, stampCondition: { select: { name: true, sortOrder: true } } },
    orderBy: { stampCondition: { sortOrder: "asc" } },
  });
  const names = new Map<string, string[]>();
  for (const r of rows) {
    const list = names.get(r.colnectValue) ?? [];
    list.push(r.stampCondition.name);
    names.set(r.colnectValue, list);
  }
  return names;
}

/** What the market card of one offer is built from: its items, its stored read, the step. */
export interface OfferColnectMarketInput {
  platformItems: readonly MarketItemSource[];
  read: Prisma.JsonValue | null;
  readAt: Date | null;
  step: string | null;
  currency: string;
}

/** The last read, when it is in the offer's currency. A read taken in another currency is drawn as no
 *  read: its figures would be in the wrong money. */
function currentRead(input: OfferColnectMarketInput) {
  const stored = readStoredColnectMarketRead(input.read);
  return stored && stored.currency === input.currency ? stored : null;
}

/** Whether drawing this offer's read needs the condition names — what a page of rows asks before
 *  loading them once for all (#2808). */
export function needsConditionNames(input: OfferColnectMarketInput): boolean {
  return currentRead(input) !== null;
}

/** The card's content for an offer on Colnect, over condition names already loaded. */
export function buildOfferColnectMarket(
  input: OfferColnectMarketInput,
  names: ReadonlyMap<string, readonly string[]>
): OfferColnectMarket {
  const targets = colnectMarketTargets(input.platformItems);
  const current = currentRead(input);
  return {
    targets,
    gap: targets.length > 0 ? null : colnectMarketGap(input.platformItems),
    view: colnectMarketView(current, targets, current ? names : new Map()),
    readAt: current ? input.readAt : null,
    step: input.step ?? DEFAULT_MARKET_PRICE_STEP,
    currency: input.currency,
  };
}

/** The card's content for an offer on Colnect: its items, its last read drawn, the step. */
export async function getOfferColnectMarket(
  collectionId: string,
  input: OfferColnectMarketInput
): Promise<OfferColnectMarket> {
  const names = needsConditionNames(input) ? await loadConditionNamesByGrade(collectionId) : new Map<string, string[]>();
  return buildOfferColnectMarket(input, names);
}

export class ColnectMarketReadError extends Error {}

/**
 * Keep a read the Assistant took for an offer on Colnect, replacing the last one.
 *
 * Refused for an offer that is not the owner's, not on the Colnect platform, or a read that is not
 * one — and for a read whose prices are in a currency there is no rate for: kept, it would draw
 * every price in the wrong money.
 */
export async function recordColnectMarketRead(
  ownerId: string,
  collectionId: string,
  offerId: string,
  raw: unknown
): Promise<void> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      collectionId: true,
      currency: true,
      colnectMarketRead: true,
      collection: { select: { ownerId: true } },
      platform: { select: { platformModule: true } },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) throw new ColnectMarketReadError("Offer not found.");
  if (offer.platform.platformModule !== COLNECT_PLATFORM_MODULE) {
    throw new ColnectMarketReadError("Only an offer on Colnect has a Colnect market to check.");
  }
  const input = parseColnectMarketReadInput(raw);
  if (!input) throw new ColnectMarketReadError("The Assistant's read of Colnect's market could not be understood.");

  // Every sale code an offer of this collection records (#696): a listing carrying one is the
  // collector's own, whichever Colnect account the pages were read as.
  const ownSales = await collectionDb(collectionId).offer.findMany({
    where: { collectionId: offer.collectionId, colnectSaleId: { not: null } },
    select: { colnectSaleId: true },
  });

  // The rates the read needs, fetched before the pure step — at most one or two currencies.
  const currencies = [
    ...new Set(input.items.flatMap((i) => i.offers.map((o) => o.currency)).filter((c) => c !== offer.currency)),
  ];
  const rates = new Map<string, number | null>();
  for (const currency of currencies) {
    try {
      rates.set(currency, (await getOrFetchRate(offer.collectionId, currency, offer.currency)).rate);
    } catch {
      rates.set(currency, null);
    }
  }

  const stored = storeColnectMarketRead(input, {
    currency: offer.currency,
    rateTo: (currency) => rates.get(currency) ?? null,
    ownSaleCodes: new Set(ownSales.map((o) => o.colnectSaleId!)),
  });
  if (!stored.ok) throw new ColnectMarketReadError(stored.error);
  // The collector's verdicts on listings (#3085) outlive the read, for every listing still on sale.
  const read = carryMarketVerdicts(readStoredColnectMarketRead(offer.colnectMarketRead), stored.read);

  await writeColnectOfferColumns(offer.collectionId, offerId, {
    colnectMarketRead: read as unknown as Prisma.InputJsonValue,
    colnectMarketReadAt: new Date(),
  });
}

/**
 * The collector's verdict on one Colnect listing of an offer's last read (#3085): leave it out of the
 * figures, keep it (its warning settled), name it the whole offer (`set`, #3087), or — `null` — none
 * of these, as it was read. Kept on the read
 * itself, so it lasts as long as the listing does (`carryMarketVerdicts`). App-only: Colnect is not
 * asked anything.
 */
export async function setColnectMarketVerdict(
  ownerId: string,
  collectionId: string,
  offerId: string,
  saleCode: string,
  verdict: MarketVerdict | null
): Promise<void> {
  if (verdict !== null && verdict !== "out" && verdict !== "keep" && verdict !== "set") {
    throw new ColnectMarketReadError("Unknown verdict on a Colnect listing.");
  }
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { collectionId: true, colnectMarketRead: true, collection: { select: { ownerId: true } } },
  });
  if (!offer || offer.collection.ownerId !== ownerId) throw new ColnectMarketReadError("Offer not found.");
  const stored = readStoredColnectMarketRead(offer.colnectMarketRead);
  const next = stored ? withMarketVerdict(stored, saleCode, verdict) : null;
  if (!next) {
    throw new ColnectMarketReadError("That listing is not in this offer's last Colnect read — read the market again.");
  }
  await writeColnectOfferColumns(offer.collectionId, offerId, {
    colnectMarketRead: next as unknown as Prisma.InputJsonValue,
  });
}
