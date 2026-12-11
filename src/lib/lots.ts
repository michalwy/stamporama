import "server-only";
import { catalogNumberTest } from "./catalog-search-scope";
import { COUNTING_CHECKLIST_MEMBER } from "./issue-format-series";
import { settleCopyConditionsTx } from "./item-condition";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { COPY_CONDITION_WHERE } from "./condition-price-only";
import {
  allocateItemNumbers,
  buildItemFilterWhere,
  dispositionFilterWhere,
  getItemListItems,
  readItemListKeys,
  listUnpricedItemIds,
  lotCopyFilterWhere,
  valuateItemsByIds,
  type CopyDispositionFilter,
  type ItemListItem,
  type LotCopyFilter,
  type LotStateFilter,
} from "./items";
import { applyItemTagChanges, hasItemTagChanges } from "./tags";
import { applyItemFaultChanges, hasItemFaultChanges } from "./faults";
import { isFaultReduction, type ValueModifier } from "./valuation";
import { assertValueModifier, valueModifierColumns } from "./value-modifier";
import {
  createLeadingEntriesTx,
  setItemStampsTx,
  validateItemStampEntries,
  type ItemStampEntryInput,
} from "./item-stamps";
import { parseDispositionFilter } from "./intake-filter-params";
import { applyPhotoChangeSet, type PhotoChangeSet } from "./photos";
import { inCollectionForDelivery, isDeliveryState } from "./delivery-state";
import { hasPurchaseArrived } from "./purchase-status";
import type { ArrivingCopy } from "./want-rules";
import {
  computeLotPool,
  computeSupplyBatchCost,
  allocateLot,
  canExpressInBase,
  lotPoolBase,
  purchaseCostsOf,
  LotCloseBlockedError,
  type LotItem,
  type DeliveryState,
} from "./purchase-allocation";
import { resolvePurchaseSpend, type PurchaseSpend } from "./purchase-spend";
import { resolveOpeningValue, type OpeningValue } from "./opening-value";
import { syncTradePurchasePool, tradeLotCarryOverBlocker } from "./trade-intake";
import { CHECKLIST_STAMP_ORDER } from "./checklists";
import { roundAmount } from "./decimal-input";
import { foldLocationRefCounts, type LocationRefInUse } from "./location-ref";
import {
  intakeDocumentName,
  intakeDocumentRef,
  isOpeningBalance,
  type PurchaseKind,
} from "./purchase-kind";
import type { PurchaseExpenseData, PurchaseSupplyLineData } from "./purchases";
import { formatUnitCost } from "./supply-stock";
import { formatItemNo } from "./item-number";
import {
  attachOnPurchase,
  type AttachReadQuery,
  type AttachState,
} from "./attach-picker-filters";
import { areaRailOrder, type AttachCatalogueOrder } from "./attach-picker-sort";
import { planAttachPicker, type AttachPlan, type AttachYearFacet } from "./attach-picker-plan";
import { readCollectionAreas } from "./areas";
import { buildAreaVendorMaps } from "./area-vendor";
import { loadIssuePrefixMap } from "./issue-prefix";
import { catalogMatchKey } from "./catalog-number";
import { flattenMemberTree } from "./issue-member-order";
import { closedLotsMessage, summarizeCopiesMove } from "./copies-move";
import { setMoveSourceTx, type MoveSource } from "./location-moves";

// Server-side domain logic for the lot intake + open/close lifecycle (ADR-0009 §3/§5,
// #121). A `PurchaseLot` is a priced inventory line that resolves into `Item`s over
// time. This module owns:
//   - lot create / edit-price / delete (the purchase CRUD dialog does not manage lines);
//   - lot close (run the pure allocation engine, freeze per-item cost-basis snapshots)
//     and reopen (return items to pending);
//   - the purchase-detail read model that the intake screen renders.
// Item intake itself (`intakeStamps`) bulk-creates the `Item`s linked to a lot, marked
// `ordered` and not yet in the collection (a purchased copy is a holding only once it
// arrives). All access is collection-owner-scoped.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** Resolve the owning collection + purchase of a lot, asserting ownership. */
async function assertLotOwner(
  ownerId: string,
  lotId: string
): Promise<{ collectionId: string; purchaseId: string; purchaseKind: string; status: string }> {
  const lot = await prisma.purchaseLot.findUnique({
    where: { id: lotId },
    select: {
      status: true,
      purchaseId: true,
      purchase: {
        select: { collectionId: true, kind: true, collection: { select: { ownerId: true } } },
      },
    },
  });
  if (!lot || lot.purchase.collection.ownerId !== ownerId) {
    throw new Error("Lot not found or access denied.");
  }
  return {
    collectionId: lot.purchase.collectionId,
    purchaseId: lot.purchaseId,
    purchaseKind: lot.purchase.kind,
    status: lot.status,
  };
}

async function assertPurchaseOwner(
  ownerId: string,
  purchaseId: string
): Promise<{ collectionId: string; kind: string }> {
  const purchase = await prisma.purchase.findUnique({
    where: { id: purchaseId },
    select: { collectionId: true, kind: true, collection: { select: { ownerId: true } } },
  });
  if (!purchase || purchase.collection.ownerId !== ownerId) {
    throw new Error("Purchase not found or access denied.");
  }
  return { collectionId: purchase.collectionId, kind: purchase.kind };
}

function money(n: number): Prisma.Decimal {
  return new Prisma.Decimal(roundAmount(n));
}

function parsePrice(price: number): number {
  if (!Number.isFinite(price) || price < 0) {
    throw new Error("A lot price must be a non-negative number.");
  }
  return Number(roundAmount(price));
}

/**
 * A lot's stored price for the document it is on (#1323). A purchase lot always has one. On an
 * opening balance the price is the **optional opening value**, and `null` stays null — no value is
 * never written as `0`, because a zero is a value and would state that the material cost nothing
 * (#1184).
 */
function lotPriceFor(kind: string, price: number | null): Prisma.Decimal | null {
  if (price == null) {
    if (kind === "opening_balance") return null;
    throw new Error("A lot price is required.");
  }
  return money(parsePrice(price));
}

// ---------------------------------------------------------------------------
// Read model
// ---------------------------------------------------------------------------

/** A lot as shown on the purchase-detail screen: its price, lifecycle status, how many
 * copies have been identified into it, and its resolved cost pool (ADR-0009 §3.2) in
 * both the transaction and base currency. */
export interface LotSummary {
  id: string;
  /** Stored free-text title, or null when the lot has none. The UI derives a label from the
   * lot's copies' catalog numbers when this is null (#121). */
  title: string | null;
  /** The line price — on an opening balance the optional opening value, null when there is none
   *  (#1323). */
  price: string | null;
  status: string;
  itemCount: number;
  /** price + share of shared cost, transaction currency (2 dp); null on a lot with no value, whose
   *  copies have nothing to be split (#1323). */
  poolTx: string | null;
  /** poolTx at the frozen FX rate, base currency (2 dp), or null when no rate is known or the lot
   *  has no value. */
  poolBase: string | null;
  /** What this lot cost, in both currencies, broken into its price and its share of the order's
   *  shipping (#852). The same figures `poolTx`/`poolBase` carry, restated for the values bar
   *  with the breakdown the pool chip has never given: the chip states the sum and its tooltip
   *  states the formula, neither of them the share itself. */
  spend: PurchaseSpend;
  /** On an opening balance, what this lot brings in at value — the lead line of its panel instead of
   *  `spend` (#1325); null on a purchase. */
  openingValue: OpeningValue | null;
}

export interface PurchaseDetail {
  id: string;
  collectionId: string;
  /** Which intake document this is (#1323). An opening balance has no supplier, platform, shipping
   *  or delivery status, and its lots' prices are optional opening values. */
  kind: PurchaseKind;
  /** The opening balance's title; null on a purchase. */
  title: string | null;
  /** The short per-collection number (#432). */
  purchaseNo: number;
  /** Supplier and platform ids beside their names (#752), so the order screen can open the
   *  Purchases list's own header dialog pre-filled — its two contact pickers are addressed by id. */
  contactId: string | null;
  contactName: string | null;
  platformId: string | null;
  platformName: string | null;
  purchasedAt: string;
  currency: string;
  baseCurrency: string;
  fxRateToBase: string | null;
  shippingCost: string | null;
  status: string;
  /** Started on the phone and not yet *Done at the desk* (#2006): when the phone started it, ISO,
   *  else null. */
  toCompleteSince: string | null;
  /** The collector's own remark on the document (#2378), plain multi-line text; null when none. */
  note: string | null;
  lots: LotSummary[];
  expenseCount: number;
  /** The order's non-inventory lines, oldest first (#1390) — the card they are added, restated and
   *  removed on. Empty on an opening balance, which has none. */
  expenses: PurchaseExpenseData[];
  /** The order's packing-supply lines (#1897), oldest first — each a batch in its supply's stock.
   *  On an opening balance too, where the price is the batch's opening value. */
  supplyLines: PurchaseSupplyLineData[];
  /** lots + expenses + packing supplies + shipping, transaction currency (2 dp). */
  total: string;
  /** What the whole order cost, in both currencies, broken into its priced lines and its
   *  shipping (#852) — the one figure the screen held every part of and never added up. */
  spend: PurchaseSpend;
  /** On an opening balance, its lots' opening values summed, and how many lots have none — the lead
   *  line of its panel instead of `spend` (#1325); null on a purchase. */
  openingValue: OpeningValue | null;
  /** The auction sale this purchase was settled from (#28), or null for a hand-entered one. The
   * link is worth carrying because the bidding record is where the lots' figures came from, and it
   * survives this purchase being deleted. */
  auctionSale: { id: string; name: string } | null;
  /** The trade this order is the incoming half of (#644), or null. There is no money on such an
   *  order: its lot prices are the carried-over cost basis of the copies that went the other way, so
   *  the link is not a nicety — it is where the figures came from. */
  trade: { id: string; tradeNo: number; partnerName: string } | null;
  /** Scan tiles on this **order** still waiting to become something (#566, re-parented by #586).
   * What the order header counts and what a lot close warns about — a **warning, never a block**,
   * matching the existing `N to sort`: a tile has no stamp, so no catalogue price, so no weight in
   * any lot's cost split, and closing without it is arithmetically fine. It is the collector's
   * memory that needs the nudge, not the sum. Discarded tiles are not counted: a discarded tile is
   * evidence, not a queue item (#567). */
  unidentifiedTileCount: number;
  /** Scan tiles on this order that are **parked** (#597) — still to be identified, but waiting on
   * something that is not at the desk: a watermark, two shades of one blue, a paper difference.
   * Counted apart from the waiting ones because both are outstanding work and only one of them is
   * work that can be done now; folding them together would put the parked pieces back into the
   * sweep they were parked to leave. */
  parkedTileCount: number;
  /** Scan tiles on this order that were **discarded** (#567) — taken out during identification
   * because the piece was junk, damaged beyond interest or unidentifiable.
   *
   * Not outstanding work, unlike the two above, and it nags about nothing: it exists so the Card
   * scans header can offer the chip that narrows the strip to exactly those pieces (#853), which
   * is the **worklist for the physical card** — every tile it shows is one stamp to pull off the
   * stockbook now that the app's side of the pass is done. Served from here rather than counted
   * off the fetched batches because the chip decides which batches the strip fetches at all. */
  discardedTileCount: number;
  /** Cards on this order cut from their detected boxes with no editor and not reviewed since
   * (#2164) — what the Card scans header's *Cut not reviewed* chip counts and narrows to. */
  unreviewedCutCount: number;
  /** The collection's *Commit detected cuts* switch (#2164), drawn beside *Add card scans*. */
  commitDetectedCuts: boolean;
  /** Retained card scans on this order (#566), so the section can say it has scans before any of
   * them has been cut. */
  scanSheetCount: number;
}

function dateToIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Distinct issue ids across every copy identified into any of a purchase's lots (#172).
 * Lets the intake page load issue headers for the grouped-by-issue view without first
 * loading every copy — the copies themselves now stream in paginated pages. */
export async function getPurchaseIssueIds(purchaseId: string): Promise<string[]> {
  const rows = await prisma.issueMember.findMany({
    where: { stamp: { items: { some: { lot: { purchaseId } } } } },
    select: { issueId: true },
    distinct: ["issueId"],
  });
  return rows.map((r) => r.issueId);
}

/** Full purchase with its lots (each carrying an item count and resolved pool) for the
 * intake screen. Returns null if not found / not owned. */
export async function getPurchaseDetail(
  ownerId: string,
  purchaseId: string
): Promise<PurchaseDetail | null> {
  const row = await prisma.purchase.findUnique({
    where: { id: purchaseId },
    select: {
      id: true,
      collectionId: true,
      kind: true,
      title: true,
      purchaseNo: true,
      purchasedAt: true,
      currency: true,
      fxRateToBase: true,
      shippingCost: true,
      status: true,
      toCompleteSince: true,
      note: true,
      collection: { select: { ownerId: true, baseCurrency: true, commitDetectedCuts: true } },
      contact: { select: { id: true, name: true } },
      platform: { select: { id: true, name: true } },
      // The auction settlement this purchase was transcribed from (#28), when it came from one.
      auctionSale: { select: { id: true, name: true } },
      trade: { select: { id: true, tradeNo: true, partner: { select: { name: true } } } },
      // The card scans and what is still waiting on them (#586). Counted through filtered
      // relations rather than by loading the tiles: a carton is fifty cards, and the header has no
      // other use for the rows.
      _count: { select: { scanSheets: true } },
      lots: {
        select: {
          id: true,
          title: true,
          price: true,
          status: true,
          _count: { select: { items: true } },
        },
        orderBy: { id: "asc" },
      },
      expenses: { select: { id: true, label: true, price: true }, orderBy: { id: "asc" } },
      supplyLines: {
        select: {
          id: true,
          quantity: true,
          price: true,
          supply: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  });
  if (!row || row.collection.ownerId !== ownerId) return null;

  // The tile states the header draws a chip for, in one pass (#597, #853), rather than a filtered
  // relation count each: Prisma's `_count` cannot carry the same relation twice under two `where`s,
  // and the header wants them apart — *N unidentified* is the sweep, *N to check* is the trip to
  // the colour key, and *N discarded* is the trip back to the stockbook on the desk.
  const tileStates = await prisma.scanTile.groupBy({
    by: ["state"],
    where: { purchaseId, state: { in: ["unidentified", "parked", "discarded"] } },
    _count: { _all: true },
  });
  const tilesInState = (state: string) =>
    tileStates.find((g) => g.state === state)?._count._all ?? 0;
  // Cards cut from their detected boxes and not looked at since (#2164) — counted by batch, since
  // either sheet of a card can carry the mark and the chip names cards.
  const unreviewedCuts = await prisma.scanSheet.findMany({
    where: { purchaseId, cutUnreviewed: true },
    distinct: ["batchNo"],
    select: { batchNo: true },
  });

  // The same pool and rate rule the copy's own page reads its estimate by (#1696), from the shared
  // helpers, so the order and the copy can never state two different estimates.
  const costs = purchaseCostsOf(row);
  const fxRateToBase = costs.fxRateToBase;
  const canExpressBase = canExpressInBase(fxRateToBase, row.currency, row.collection.baseCurrency);

  const opening = isOpeningBalance(row);
  const openingValueOf = (scope: "order" | "lot", lotPrices: (number | null)[]) =>
    opening
      ? resolveOpeningValue({
          scope,
          lotPrices,
          currency: row.currency,
          baseCurrency: row.collection.baseCurrency,
          fxRateToBase,
        })
      : null;

  const lots: LotSummary[] = row.lots.map((l) => {
    const pool = computeLotPool(costs, l.id);
    const valued = l.price != null;
    return {
      id: l.id,
      title: l.title,
      price: l.price?.toFixed(2) ?? null,
      status: l.status,
      itemCount: l._count.items,
      poolTx: valued ? pool.poolTx.toFixed(2) : null,
      poolBase: lotPoolBase(costs, l.id, { valued, canExpressBase })?.toFixed(2) ?? null,
      // The lot's own two halves, straight off the engine (#852): its line price and the share
      // of the order's shipping the apportionment gave it. Named as a share, with the whole
      // charge beside it, because the lot did not incur it — ADR-0009 §3.1 spread it by price.
      spend: resolvePurchaseSpend({
        scope: "lot",
        priceTx: pool.price,
        shippingTx: pool.sharedCost,
        currency: row.currency,
        baseCurrency: row.collection.baseCurrency,
        fxRateToBase,
        shippingShareOf: costs.shippingCost,
      }),
      openingValue: openingValueOf("lot", [l.price == null ? null : Number(l.price)]),
    };
  });

  const linesTotal = [...row.lots, ...row.expenses, ...row.supplyLines].reduce(
    (sum, l) => (l.price == null ? sum : sum.add(l.price)),
    new Prisma.Decimal(0)
  );
  const total = row.shippingCost ? linesTotal.add(row.shippingCost) : linesTotal;
  // The order's own total, from the very numbers the pool split is made of, so what the screen
  // says the parcel cost and what the copies are costed against cannot disagree (#852).
  const spend = resolvePurchaseSpend({
    scope: "order",
    priceTx: Number(linesTotal),
    shippingTx: costs.shippingCost,
    currency: row.currency,
    baseCurrency: row.collection.baseCurrency,
    fxRateToBase,
    lines: {
      lots: row.lots.length,
      expenses: row.expenses.length,
      supplies: row.supplyLines.length,
    },
  });

  return {
    id: row.id,
    collectionId: row.collectionId,
    kind: row.kind as PurchaseKind,
    title: row.title,
    purchaseNo: row.purchaseNo,
    contactId: row.contact?.id ?? null,
    contactName: row.contact?.name ?? null,
    platformId: row.platform?.id ?? null,
    platformName: row.platform?.name ?? null,
    purchasedAt: dateToIso(row.purchasedAt),
    currency: row.currency,
    baseCurrency: row.collection.baseCurrency,
    fxRateToBase: row.fxRateToBase?.toString() ?? null,
    shippingCost: row.shippingCost?.toFixed(2) ?? null,
    status: row.status,
    toCompleteSince: row.toCompleteSince?.toISOString() ?? null,
    note: row.note,
    lots,
    expenseCount: row.expenses.length,
    expenses: row.expenses.map((e) => ({ id: e.id, label: e.label, price: e.price.toFixed(2) })),
    supplyLines: row.supplyLines.map((l) => {
      const cost = computeSupplyBatchCost(costs, l.id, canExpressBase);
      return {
        id: l.id,
        supplyId: l.supply.id,
        supplyName: l.supply.name,
        quantity: l.quantity,
        price: l.price.toFixed(2),
        shippingShare: cost.sharedCost.toFixed(2),
        unitCost: formatUnitCost(cost.costTx / l.quantity),
      };
    }),
    total: total.toFixed(2),
    spend,
    openingValue: openingValueOf(
      "order",
      row.lots.map((l) => (l.price == null ? null : Number(l.price)))
    ),
    auctionSale: row.auctionSale ? { id: row.auctionSale.id, name: row.auctionSale.name } : null,
    trade: row.trade
      ? { id: row.trade.id, tradeNo: row.trade.tradeNo, partnerName: row.trade.partner.name }
      : null,
    unidentifiedTileCount: tilesInState("unidentified"),
    parkedTileCount: tilesInState("parked"),
    discardedTileCount: tilesInState("discarded"),
    unreviewedCutCount: unreviewedCuts.length,
    commitDetectedCuts: row.collection.commitDetectedCuts,
    scanSheetCount: row._count.scanSheets,
  };
}

/** What a write on the order screen says it touched (#1409) — see {@link resolveTouchedLots}. */
export interface IntakeWriteTouched {
  /** Lots written to directly: closed, reopened, re-priced, taken a copy. */
  lotIds?: string[];
  /** Copies written to; the lots they sit in are touched. */
  itemIds?: string[];
  /** Stamps whose catalogue record was written — a price, a number, a name. */
  stampIds?: string[];
}

/**
 * **Which lots of this order a write touched** (#1409): the lots whose own figures — the header
 * counts, the value, the label — can have changed, so the order screen re-reads those and no
 * others. Before, every write re-read every lot, and an operation on one lot of a two-hundred-lot
 * order paid for two hundred.
 *
 * A written lot or copy touches its own lot, and nothing else: a lot's figures are made of its own
 * copies. A written **stamp** is wider, because a lot's value is made of catalogue prices, and a
 * price is read by more copies than the stamp's own (ADR-0010 §3): an unknown-variant copy is
 * valued at the lowest of its variants, so a price set on a variant moves every copy of the stamps
 * above it. And the intake step prices the variants *below* the stamp being identified (#1337), so
 * the stamp's whole subtree counts too. The lots holding a copy of any of those are touched.
 *
 * Only this order's lots are answered: the screen asking holds no other.
 */
export async function resolveTouchedLots(
  ownerId: string,
  purchaseId: string,
  touched: IntakeWriteTouched
): Promise<string[]> {
  const { collectionId } = await assertPurchaseOwner(ownerId, purchaseId);
  const lotIds = new Set<string>();

  if (touched.lotIds?.length) {
    const own = await prisma.purchaseLot.findMany({
      where: { purchaseId, id: { in: touched.lotIds } },
      select: { id: true },
    });
    for (const l of own) lotIds.add(l.id);
  }

  const stampIds = touched.stampIds?.length
    ? await stampLineage(collectionId, touched.stampIds)
    : [];
  const itemIds = touched.itemIds ?? [];
  if (itemIds.length > 0 || stampIds.length > 0) {
    const rows = await prisma.item.findMany({
      where: {
        collectionId,
        lot: { purchaseId },
        OR: [
          ...(itemIds.length > 0 ? [{ id: { in: itemIds } }] : []),
          ...(stampIds.length > 0 ? [{ stampId: { in: stampIds } }] : []),
        ],
      },
      select: { lotId: true },
      distinct: ["lotId"],
    });
    for (const id of distinctLotIds(rows)) lotIds.add(id);
  }
  return [...lotIds];
}

/** The stamps whose copies a catalogue write on these stamps can revalue: each stamp, every stamp
 *  above it, and every stamp below it. Walked a generation at a time — a variant tree is a few
 *  levels deep. */
async function stampLineage(collectionId: string, stampIds: string[]): Promise<string[]> {
  const seen = new Set(stampIds);

  let frontier = [...seen];
  while (frontier.length > 0) {
    const parents = await prisma.stamp.findMany({
      where: { collectionId, id: { in: frontier }, parentId: { not: null } },
      select: { parentId: true },
    });
    frontier = parents.map((p) => p.parentId!).filter((id) => !seen.has(id));
    for (const id of frontier) seen.add(id);
  }

  frontier = [...stampIds];
  while (frontier.length > 0) {
    const children = await prisma.stamp.findMany({
      where: { collectionId, parentId: { in: frontier } },
      select: { id: true },
    });
    frontier = children.map((c) => c.id).filter((id) => !seen.has(id));
    for (const id of frontier) seen.add(id);
  }
  return [...seen];
}

// The enriched per-copy rows for a lot come from `listLotCopies` (items.ts), which reuses
// the same valuation pipeline as the Copies screen so lot rows render identically.

// ---------------------------------------------------------------------------
// Lot mutations
// ---------------------------------------------------------------------------

/** Add a new open lot to a purchase. Lines are managed here (during intake), not in the
 * purchase header dialog (ADR-0009, #120/#121). `price` may be null only on an opening balance,
 * where it is the lot's optional opening value (#1323). */
export async function createLot(
  ownerId: string,
  purchaseId: string,
  price: number | null,
  title?: string | null
): Promise<string> {
  const { kind } = await assertPurchaseOwner(ownerId, purchaseId);
  const lot = await prisma.purchaseLot.create({
    data: {
      purchaseId,
      title: title?.trim() || null,
      price: lotPriceFor(kind, price),
      status: "open",
    },
    select: { id: true },
  });
  return lot.id;
}

/** Create a new open lot and immediately identify stamps into it (the "add lot with stamps"
 * intake flow, #121) — the inverse of creating an empty lot and filling it later. Reuses
 * `createLot` + `intakeStamps`; if the intake fails (e.g. a bad condition or an issue with no
 * required members) the just-created lot is removed so no empty lot is left behind. Returns
 * the new lot id and how many copies were created. */
export async function createLotWithStamps(
  ownerId: string,
  purchaseId: string,
  input: {
    price: number | null;
    title?: string | null;
    stampId?: string | null;
    checklistId?: string | null;
    conditionId: string;
    certificateStatusId?: string | null;
    locationId?: string | null;
    locationRef?: string | null;
    photoChangeSet?: PhotoChangeSet | null;
    // Physical format of the copy (#573); single-stamp only, see `intakeStamps`.
    formatId?: string | null;
    // Disposition flags chosen during intake (#160); default off when omitted.
    inCollection?: boolean;
    forSale?: boolean;
    forTrade?: boolean;
  }
): Promise<{ lotId: string; count: number; copies: ArrivingCopy[] }> {
  const lotId = await createLot(ownerId, purchaseId, input.price, input.title);
  try {
    const copies = await intakeStamps(ownerId, { lotId }, {
      stampId: input.stampId,
      checklistId: input.checklistId,
      conditionId: input.conditionId,
      certificateStatusId: input.certificateStatusId,
      locationId: input.locationId,
      locationRef: input.locationRef,
      photoChangeSet: input.photoChangeSet,
      formatId: input.formatId,
      inCollection: input.inCollection,
      forSale: input.forSale,
      forTrade: input.forTrade,
    });
    return { lotId, count: copies.length, copies };
  } catch (err) {
    // Compensate: drop the empty lot we created so a failed intake doesn't strand it.
    await prisma.purchaseLot.delete({ where: { id: lotId } }).catch(() => {});
    throw err;
  }
}

/** Edit a lot's price while it is still open. A closed lot's price is frozen into the
 * cost-basis snapshots, which are never recomputed in place (ADR-0009 §3.5, #122), so a
 * price change on a closed lot is rejected here — reopen the lot first, then close again. */
export async function updateLot(
  ownerId: string,
  lotId: string,
  data: { price: number | null; title?: string | null }
): Promise<void> {
  const { status, purchaseKind } = await assertLotOwner(ownerId, lotId);
  if (status !== "open") {
    throw new Error("Reopen the lot before changing its price.");
  }
  await prisma.purchaseLot.update({
    where: { id: lotId },
    data: { title: data.title?.trim() || null, price: lotPriceFor(purchaseKind, data.price) },
  });
}

/** Delete a lot **and all of its copies** (#121). A lot's copies exist only to populate it
 * (they are created `ordered`, not in the collection — see `intakeStamps` / `removeLotItem`),
 * so deleting the lot deletes them too rather than stranding them; `Item.lotId onDelete:
 * Restrict` would otherwise block the delete. Done in one transaction. */
export async function deleteLot(ownerId: string, lotId: string): Promise<void> {
  const { collectionId } = await assertLotOwner(ownerId, lotId);
  // **Nothing scan-shaped is touched** (#586). Card scans and their tiles belong to the *purchase*
  // now, and a lot line being removed is not the card being thrown away — the parcel it was cut
  // from is still here, and so is every other lot the same card holds pieces of. A tile that had
  // already become a copy on this lot keeps its record and its `itemId` goes null through #567's
  // `SetNull`, which is the case the strip already draws in words as *copy deleted*.
  await prisma.$transaction(async (tx) => {
    await tx.item.deleteMany({ where: { lotId, collectionId } });
    await tx.purchaseLot.delete({ where: { id: lotId } });
  });
}

/**
 * Delete a lot **only if it holds no copies** (#1390), and say whether it did.
 *
 * `deleteLot` takes the lot's copies with it, which is right for the collector confirming a dialog
 * that names how many, and wrong for the agent API, which never touches copies. The emptiness is
 * part of the delete's own `where`, so a copy identified into the lot between a caller's check and
 * this call leaves the lot standing rather than being deleted with it.
 */
export async function deleteEmptyLot(ownerId: string, lotId: string): Promise<boolean> {
  await assertLotOwner(ownerId, lotId);
  const { count } = await prisma.purchaseLot.deleteMany({
    where: { id: lotId, items: { none: {} } },
  });
  return count === 1;
}

/** Remove a copy from its lot. Copies are created by intake purely to populate the lot
 * (ADR-0009 §5, #121), so removing one from the lot **deletes** the underlying `Item`
 * rather than orphaning an `ordered` copy that was never really in the collection. */
export async function removeLotItem(ownerId: string, itemId: string): Promise<void> {
  const item = await prisma.item.findUnique({
    where: { id: itemId },
    select: { collectionId: true },
  });
  if (!item) throw new Error("Copy not found.");
  await assertCollectionOwner(ownerId, item.collectionId);
  await prisma.item.delete({ where: { id: itemId } });
}

/**
 * Remove several copies from their lots at once (#3010) — the selection bar's *Remove from lot…*,
 * {@link removeLotItem} for many: each copy is **deleted**, for the same reason.
 *
 * Bounded to one purchase: a scope is resolved with the purchase's own id, never the client's, and
 * an id the client names that is not on this purchase is refused. A copy a sale or a trade line
 * still holds cannot be deleted (the database restricts it), so it is refused and named rather than
 * failing the whole removal; the rest go. Returns how many were removed, the refusals, and the lots
 * the removed copies left, for the screen to re-read (#1409).
 */
export async function removeLotItems(
  ownerId: string,
  purchaseId: string,
  copies: { itemIds: string[] } | { scope: LotBulkScope }
): Promise<{ removed: number; refused: MoveRefusal[]; lotIds: string[] }> {
  const { collectionId } = await assertPurchaseOwner(ownerId, purchaseId);

  let ids: string[];
  if ("itemIds" in copies) {
    ids = [...new Set(copies.itemIds.filter(Boolean))];
  } else {
    const where = await resolveLotBulkScope(collectionId, { ...copies.scope, purchaseId });
    ids = (await prisma.item.findMany({ where, select: { id: true } })).map((i) => i.id);
  }
  if (ids.length === 0) throw new Error("Nothing selected to remove.");

  return prisma.$transaction(async (tx) => {
    const items = await tx.item.findMany({
      where: { id: { in: ids }, collectionId },
      select: {
        id: true,
        itemNo: true,
        lotId: true,
        stamp: { select: { name: true } },
        lot: { select: { purchaseId: true } },
        _count: { select: { saleLineItems: true, tradeLines: true } },
      },
    });
    const found = new Set(items.map((i) => i.id));
    const refused: MoveRefusal[] = ids
      .filter((id) => !found.has(id))
      .map((id) => ({ itemId: id, copy: "A copy", reason: "Copy not found in this collection." }));

    const toRemove: string[] = [];
    const lots = new Set<string>();
    for (const item of items) {
      const copy = `${item.stamp.name || "(unnamed stamp)"} (${formatItemNo(item.itemNo)})`;
      if (!item.lot || item.lot.purchaseId !== purchaseId) {
        refused.push({ itemId: item.id, copy, reason: "It is not on this purchase." });
      } else if (item._count.saleLineItems > 0) {
        refused.push({
          itemId: item.id,
          copy,
          reason: "It is on a sale. Take it off the sale before removing it.",
        });
      } else if (item._count.tradeLines > 0) {
        refused.push({
          itemId: item.id,
          copy,
          reason: "It is on a trade. Take it off the trade before removing it.",
        });
      } else {
        toRemove.push(item.id);
        if (item.lotId) lots.add(item.lotId);
      }
    }

    if (toRemove.length > 0) {
      await tx.item.deleteMany({ where: { id: { in: toRemove }, collectionId } });
    }
    return { removed: toRemove.length, refused, lotIds: [...lots] };
  });
}

/** The sale a copy went out on (#2120), named the way the sale's own screen is: its number. */
export interface AttachableSoldOn {
  saleId: string;
  saleNo: number;
}

/** A copy the attach picker offers: a Copies-list row, plus the sale it went out on if it was sold
 *  (#2120) — the row's *Sold* chip says that it left, and this says on which sale — and where its
 *  stamp stands in the catalogue, which the picker's catalogue-number sort reads (#2147). */
export type AttachableCopy = ItemListItem & {
  soldOn: AttachableSoldOn | null;
  catalogueOrder: AttachCatalogueOrder;
};

/**
 * Where each copy's stamp stands in the catalogue (#2147), keyed by copy id: its issue's sort key
 * and its place in that issue's tree, read down the page as the issue's own page draws it. The
 * row's `issueId` and `stampId` already follow a multi-stamp piece's leading stamp, so the piece
 * sorts by it. Three reads over the issues and stamps of the copies, whatever their number.
 */
async function readCatalogueOrder(
  items: readonly { id: string; issueId: string | null; stampId: string }[]
): Promise<Map<string, AttachCatalogueOrder>> {
  const issueIds = [...new Set(items.flatMap((i) => (i.issueId ? [i.issueId] : [])))];
  const stampIds = [...new Set(items.map((i) => i.stampId))];
  const [issues, members, stamps] = await Promise.all([
    issueIds.length === 0
      ? []
      : prisma.issue.findMany({
          where: { id: { in: issueIds } },
          select: { id: true, primaryCatalogSortKey: true },
        }),
    issueIds.length === 0
      ? []
      : prisma.issueMember.findMany({
          where: { issueId: { in: issueIds } },
          select: {
            issueId: true,
            stampId: true,
            sortOrder: true,
            stamp: { select: { parentId: true } },
          },
        }),
    stampIds.length === 0
      ? []
      : prisma.stamp.findMany({
          where: { id: { in: stampIds } },
          select: { id: true, primaryCatalogSortKey: true },
        }),
  ]);
  const issueKey = new Map(issues.map((i) => [i.id, i.primaryCatalogSortKey]));
  const stampKey = new Map(stamps.map((s) => [s.id, s.primaryCatalogSortKey]));
  const membersByIssue = new Map<
    string,
    { stampId: string; parentId: string | null; sortOrder: number }[]
  >();
  for (const m of members) {
    const list = membersByIssue.get(m.issueId) ?? [];
    list.push({ stampId: m.stampId, parentId: m.stamp.parentId, sortOrder: m.sortOrder });
    membersByIssue.set(m.issueId, list);
  }
  const rankInIssue = new Map<string, Map<string, number>>();
  for (const [issueId, list] of membersByIssue) {
    rankInIssue.set(issueId, new Map(flattenMemberTree(list).map((m, i) => [m.stampId, i])));
  }
  return new Map(
    items.map((item) => [
      item.id,
      {
        issueSortKey: item.issueId ? (issueKey.get(item.issueId) ?? null) : null,
        memberRank: item.issueId
          ? (rankInIssue.get(item.issueId)?.get(item.stampId) ?? null)
          : null,
        stampSortKey: stampKey.get(item.stampId) ?? null,
      },
    ])
  );
}

const NO_CATALOGUE_ORDER: AttachCatalogueOrder = {
  issueSortKey: null,
  memberRank: null,
  stampSortKey: null,
};

/** How many copies one page of the attach picker carries (#2179). */
export const ATTACHABLE_PAGE_SIZE = 50;

/** What the attach picker asks of its list: the area rail and the state chips, and every other
 * filter, the year, the search and the sort (#2179). Anything left out is no narrowing — the held
 * copies in catalogue order. */
export interface AttachableCopiesQuery extends Partial<AttachReadQuery> {
  areaIds?: string[] | null;
  states?: readonly AttachState[];
}

/** One page of the attach picker's list (#2179), with what the whole list holds: how many copies,
 *  and how many per issued year over every filter but the year. */
export interface AttachableCopiesPage {
  items: AttachableCopy[];
  nextCursor: string | null;
  total: number;
  yearFacets: AttachYearFacet[];
}

/**
 * The copies the filters hold, in the chosen order, as ids (#2179). Every filter a `where` can say
 * narrows the read itself; the search, the year and the order are applied to what it returns by
 * `planAttachPicker`, over a narrow read of the keys they need, and nothing is enriched here.
 * `onlyIds` restricts the read to those copies — the hidden-ticks count's question.
 */
async function planAttachableCopies(
  ownerId: string,
  lotId: string,
  query: AttachableCopiesQuery,
  onlyIds?: readonly string[]
): Promise<AttachPlan & { collectionId: string; catalogueOrder: Map<string, AttachCatalogueOrder> | null }> {
  const { collectionId } = await assertLotOwner(ownerId, lotId);
  const where = await buildItemFilterWhere(collectionId, {
    attachableToLotId: lotId,
    holdingStates: query.states && query.states.length > 0 ? query.states : ["held"],
    areaIds: query.areaIds ?? undefined,
    // Each ticked mark is its own `AND`ed term, as on the Copies list (#2180, #846).
    ...(query.dispositions?.includes("inCollection") ? { inCollection: true } : {}),
    ...(query.dispositions?.includes("forSale") ? { forSale: true } : {}),
    ...(query.dispositions?.includes("forTrade") ? { forTrade: true } : {}),
    conditionIds: query.conditionIds,
    certificateStatusIds: query.certificateStatusIds,
    formatIds: query.formatIds,
    issueFormatIds: query.issueFormatIds,
    // The Copies list's location filter (#2209): the subtree unless `locationExact`, and
    // `NO_LOCATION` the copies filed nowhere — resolved by the same `buildItemFilterWhere`.
    ...(query.locationId
      ? { locationId: query.locationId, locationExact: query.locationExact || undefined }
      : {}),
    notOnOpenOffer: query.notOnOpenOffer || undefined,
    ...(onlyIds ? { ids: [...onlyIds] } : {}),
  });
  // A lot always belongs to a purchase, so *on a purchase* is *on a lot*.
  const onPurchase = attachOnPurchase(query.purchase ?? []);
  const keys = await readItemListKeys(
    onPurchase === null ? where : { AND: [where, { lotId: onPurchase ? { not: null } : null }] }
  );
  const sortBy = query.sortBy ?? "catalogue";
  const search = query.search ?? "";
  // Each extra read only when its answer is asked for: the tree for the catalogue order and the
  // search's catalogue keys, the issues for the catalogue order, the valuation for the value order.
  const needsAreas = sortBy === "catalogue" || search.trim() !== "";
  const [areas, prefixes, catalogueOrder, values] = await Promise.all([
    needsAreas ? readCollectionAreas(collectionId) : [],
    search.trim() ? loadIssuePrefixMap(collectionId) : undefined,
    sortBy === "catalogue" ? readCatalogueOrder(keys) : null,
    sortBy === "value" ? valuateItemsByIds(collectionId, keys.map((k) => k.id)) : null,
  ]);
  const { vendorMapFor } = buildAreaVendorMaps(areas, prefixes);
  // The catalogues a number is searched in (#2529), a typed prefix winning — read off the areas'
  // catalogues, the vendors the picker's own control offers.
  const searched = catalogNumberTest(
    search,
    areas.flatMap((a) =>
      a.catalogEntries.map((e) => ({ id: e.catalogVendorId, abbreviation: e.vendorAbbreviation }))
    ),
    query.catalogScope
  );
  const candidates = keys.map((k) => ({
    ...k,
    value: { baseAmount: values?.get(k.id)?.baseAmount ?? null },
    catalogueOrder: catalogueOrder?.get(k.id) ?? NO_CATALOGUE_ORDER,
  }));
  const plan = planAttachPicker(
    candidates,
    { year: query.year ?? null, search, sortBy, sortDir: query.sortDir ?? "asc" },
    areaRailOrder(areas),
    (c) => {
      const vm = vendorMapFor(c.areaId, c.issueId);
      // Only numbers in the catalogues the search reads (#2529).
      return c.catalogNumbers.filter((cn) => searched(cn.catalogVendorId)).map((cn) => {
        const v = vm.get(cn.catalogVendorId);
        return catalogMatchKey(v?.vendorAbbreviation ?? "", v?.prefix, cn.number);
      });
    }
  );
  return { ...plan, collectionId, catalogueOrder };
}

/** The copies an open lot could take on (#388): every copy in the collection that is not already
 * on it and not frozen into a closed lot's cost split — **one page of them** (#2179), narrowed and
 * ordered by everything the picker asks, with the list's total and its year facet.
 *
 * `states` picks which copies are read at all (#2121): the held ones by default, which is what
 * #388 offered, and the sold, traded and written-off ones on request — a copy that left before
 * its receipt was recorded still needs a cost, or its sale's profit stays incomplete (#2120,
 * #1875).
 *
 * The whole matching set is ordered before it is cut — a narrow read of the keys the search, the
 * year and the sort need — and only the page is enriched into rows. The dialog once read every
 * copy in the area and narrowed them itself; a single capped read of that lost copies (#2156), and
 * reading it all grew with the collection at every opening. */
export async function listAttachableCopies(
  ownerId: string,
  lotId: string,
  query: AttachableCopiesQuery = {},
  page: { offset?: number; pageSize?: number } = {}
): Promise<AttachableCopiesPage> {
  const plan = await planAttachableCopies(ownerId, lotId, query);
  const offset = page.offset ?? 0;
  const pageSize = page.pageSize ?? ATTACHABLE_PAGE_SIZE;
  const pageIds = plan.ids.slice(offset, offset + pageSize);
  const items = await getItemListItems(ownerId, plan.collectionId, pageIds);
  const soldIds = items.filter((i) => i.sold).map((i) => i.id);
  const [sales, catalogueOrder] = await Promise.all([
    soldIds.length === 0
      ? []
      : prisma.saleLineItem.findMany({
          where: { itemId: { in: soldIds } },
          select: { itemId: true, saleLine: { select: { sale: { select: { id: true, saleNo: true } } } } },
        }),
    plan.catalogueOrder ?? readCatalogueOrder(items),
  ]);
  const saleByItem = new Map(
    sales.map((s) => [s.itemId, { saleId: s.saleLine.sale.id, saleNo: s.saleLine.sale.saleNo }])
  );
  return {
    items: items.map((item) => ({
      ...item,
      soldOn: saleByItem.get(item.id) ?? null,
      catalogueOrder: catalogueOrder.get(item.id) ?? NO_CATALOGUE_ORDER,
    })),
    nextCursor: offset + pageSize < plan.ids.length ? String(offset + pageSize) : null,
    total: plan.ids.length,
    yearFacets: plan.yearFacets,
  };
}

/** How many of these ticked copies the picker's filters hold (#2179) — the rest are the ones the
 * Attach button says are hidden (#1046). Asked of the server because a tick can be on a copy no
 * page has loaded yet, and that copy is not hidden; read over the ticked copies alone. */
export async function countAttachableAmong(
  ownerId: string,
  lotId: string,
  query: AttachableCopiesQuery,
  itemIds: readonly string[]
): Promise<number> {
  if (itemIds.length === 0) return 0;
  // The order is not asked, so the cheapest key is sorted by.
  const plan = await planAttachableCopies(ownerId, lotId, { ...query, sortBy: "copyNo" }, itemIds);
  return plan.ids.length;
}

/** A copy that cannot be attached, with the reason a person can act on (#388). */
export interface AttachRefusal {
  itemId: string;
  reason: string;
}

/** Attach copies that already exist to an open lot (#388) — the third verb beside `intakeStamps`
 * (which *creates* copies) and `removeLotItem` (which deletes them). What it is for: a copy
 * entered by hand before the order was recorded, or one filed under the wrong purchase.
 *
 * Only `lotId` changes. Delivery state, dispositions, location, `itemNo` and photos all stay as
 * they are — a copy already in hand does not go back to `ordered` because its cost was recorded
 * late, and its internal number is written on the physical piece (#268).
 *
 * Both ends must be **open**, because a cost basis is frozen at close (ADR-0009 §3):
 *  - a closed *target* would not include the copy in the split it has already made;
 *  - a closed *source* has already distributed its pool over a set this would silently shrink,
 *    leaving the copies that stayed under-costed. Reopening it is the honest way through, and it
 *    is what the refusal says.
 *
 * Moving a copy off another **open** lot is allowed but never silent: the caller has to pass
 * `allowRelink`, which the dialog only sets once the collector has confirmed a warning naming the
 * purchase being left. Copies already on this lot are a no-op, not an error — re-confirming a
 * selection should not fail.
 *
 * Refusals are **collected, not thrown**: one copy stuck on a closed lot is no reason to abandon
 * the other nineteen. Returns what was attached and what was not, with the reason for each.
 */
export async function attachItemsToLot(
  ownerId: string,
  lotId: string,
  itemIds: string[],
  opts: { allowRelink?: boolean } = {}
): Promise<{ attached: number; refused: AttachRefusal[] }> {
  const { collectionId, status } = await assertLotOwner(ownerId, lotId);
  if (status !== "open") {
    throw new Error("This lot is closed. Reopen it before attaching copies.");
  }
  const ids = [...new Set(itemIds.filter(Boolean))];
  if (ids.length === 0) throw new Error("Nothing selected to attach.");

  const items = await prisma.item.findMany({
    where: { id: { in: ids }, collectionId },
    select: {
      id: true,
      lotId: true,
      lot: {
        select: {
          status: true,
          purchase: {
            select: {
              id: true,
              kind: true,
              title: true,
              purchasedAt: true,
              contact: { select: { name: true } },
            },
          },
        },
      },
    },
  });
  const found = new Set(items.map((i) => i.id));
  const refused: AttachRefusal[] = ids
    .filter((id) => !found.has(id))
    .map((id) => ({ itemId: id, reason: "Copy not found in this collection." }));

  const toAttach: string[] = [];
  for (const item of items) {
    if (item.lotId === lotId) continue; // already here — nothing to do
    if (item.lot && item.lot.status !== "open") {
      const { purchase } = item.lot;
      const label =
        intakeDocumentName({
          kind: purchase.kind,
          title: purchase.title,
          contactName: purchase.contact?.name ?? null,
        }) ?? "another purchase";
      refused.push({
        itemId: item.id,
        reason: `This copy belongs to a closed lot (${label}). Reopen that lot before moving it.`,
      });
      continue;
    }
    if (item.lot && !opts.allowRelink) {
      refused.push({
        itemId: item.id,
        reason: "This copy already belongs to another purchase. Confirm the move to continue.",
      });
      continue;
    }
    toAttach.push(item.id);
  }

  if (toAttach.length > 0) {
    await prisma.item.updateMany({
      where: { id: { in: toAttach }, collectionId },
      // The cost basis is written when the lot closes, so a copy joining an open lot has a
      // pending one. A copy coming off another *open* lot has one already pending; setting it
      // explicitly keeps the invariant true whichever way the copy arrived.
      data: { lotId, costBasis: null },
    });
  }
  return { attached: toAttach.length, refused };
}

/** A copy a move did not take, named as the collector would find it on the screen (#1918). */
export interface MoveRefusal {
  itemId: string;
  /** The copy's stamp and internal number, e.g. `Chopin 1949 (#00042)`. */
  copy: string;
  reason: string;
}

/**
 * Move copies to another lot **of the same purchase** (#1918) — the correction for a copy
 * identified into the wrong lot, started from the copies themselves rather than from the target's
 * *Attach existing copies…* picker (#388).
 *
 * It is that attach, narrowed to one purchase, so its rules hold unchanged: only `lotId` changes
 * (delivery state, dispositions, condition, location, `itemNo` and photos stay), and both ends must
 * be **open**, because a cost basis is frozen at close (ADR-0009 §3). A closed target refuses the
 * whole move; a copy on a closed lot is refused **by itself**, named, and the rest are moved. There
 * is no re-link warning — nothing leaves the order. A copy on another purchase, or on none, is
 * refused rather than pulled in: crossing purchases stays *Attach existing copies…*, with its own
 * confirmation (#1770).
 *
 * The copies are named either as ids (a row's `⋮`, or a handful of ticks) or as the selection
 * bar's server-resolved scope (#571), which is bounded to the target's purchase whatever it says.
 * A scan tile that became one of these copies points at the copy, not at a lot, so it follows the
 * move with nothing written here.
 *
 * Returns how many were moved, the refusals, and every lot touched — the target and each lot a
 * copy left — for the screen to re-read (#1409).
 */
export async function moveItemsToLot(
  ownerId: string,
  lotId: string,
  copies: { itemIds: string[] } | { scope: LotBulkScope }
): Promise<{ moved: number; refused: MoveRefusal[]; lotIds: string[] }> {
  const { collectionId, purchaseId, status } = await assertLotOwner(ownerId, lotId);
  if (status !== "open") {
    throw new Error("This lot is closed. Reopen it before moving copies into it.");
  }

  let ids: string[];
  if ("itemIds" in copies) {
    ids = [...new Set(copies.itemIds.filter(Boolean))];
  } else {
    // The purchase is the target's own, never the client's: a scope can only name copies of the
    // order the move is within.
    const where = await resolveLotBulkScope(collectionId, { ...copies.scope, purchaseId });
    ids = (await prisma.item.findMany({ where, select: { id: true } })).map((i) => i.id);
  }
  if (ids.length === 0) throw new Error("Nothing selected to move.");

  const items = await prisma.item.findMany({
    where: { id: { in: ids }, collectionId },
    select: {
      id: true,
      itemNo: true,
      lotId: true,
      stamp: { select: { name: true } },
      lot: { select: { purchaseId: true, status: true, title: true } },
    },
  });
  const found = new Set(items.map((i) => i.id));
  const refused: MoveRefusal[] = ids
    .filter((id) => !found.has(id))
    .map((id) => ({ itemId: id, copy: "A copy", reason: "Copy not found in this collection." }));

  const toMove: string[] = [];
  const sourceLots = new Set<string>();
  for (const item of items) {
    if (item.lotId === lotId) continue; // already here — nothing to do
    const copy = `${item.stamp.name || "(unnamed stamp)"} (${formatItemNo(item.itemNo)})`;
    if (!item.lot || item.lot.purchaseId !== purchaseId) {
      refused.push({
        itemId: item.id,
        copy,
        reason:
          "It is not on this purchase. Use Attach existing copies… on the lot to bring it here.",
      });
      continue;
    }
    if (item.lot.status !== "open") {
      const from = item.lot.title ? `Its lot, ${item.lot.title},` : "Its lot";
      refused.push({
        itemId: item.id,
        copy,
        reason: `${from} is closed, so its cost is already split. Reopen that lot before moving it.`,
      });
      continue;
    }
    toMove.push(item.id);
    if (item.lotId) sourceLots.add(item.lotId);
  }

  if (toMove.length > 0) {
    await prisma.item.updateMany({
      where: { id: { in: toMove }, collectionId },
      // Both ends are open, so the basis was pending and stays so — set explicitly for
      // `attachItemsToLot`'s reason: the invariant holds whichever way the copy arrived.
      data: { lotId, costBasis: null },
    });
  }
  return {
    moved: toMove.length,
    refused,
    lotIds: toMove.length > 0 ? [lotId, ...sourceLots] : [],
  };
}

/** A lot of another intake document, as *Move copies to…* offers it (#2123). */
export interface CopiesMoveTargetLot {
  id: string;
  /** The lot's title, or null — the dialog names an untitled one by its place, as the lot cards do. */
  title: string | null;
  status: string;
  itemCount: number;
}

/** Another purchase or opening balance the copies could move to (#2123), with its lots. */
export interface CopiesMoveTarget {
  id: string;
  kind: PurchaseKind;
  /** `Order #12` / `Opening balance #3`. */
  ref: string;
  /** The supplier or title the Intake documents list leads with; null when it has neither. */
  name: string | null;
  /** `yyyy-mm-dd`. */
  purchasedAt: string;
  lots: CopiesMoveTargetLot[];
}

/** Every other intake document of the collection, newest first, with its lots in screen order —
 * what *Move copies to…* (#2123) chooses among. Unpaginated: the dialog searches it client-side, and
 * a document whose lots are all closed is still a target, since the move can open a new lot there. */
export async function listCopiesMoveTargets(
  ownerId: string,
  purchaseId: string
): Promise<CopiesMoveTarget[]> {
  const { collectionId } = await assertPurchaseOwner(ownerId, purchaseId);
  const rows = await prisma.purchase.findMany({
    where: { collectionId, id: { not: purchaseId } },
    orderBy: [{ purchasedAt: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      kind: true,
      title: true,
      purchaseNo: true,
      purchasedAt: true,
      contact: { select: { name: true } },
      platform: { select: { name: true } },
      lots: {
        orderBy: { id: "asc" },
        select: { id: true, title: true, status: true, _count: { select: { items: true } } },
      },
    },
  });
  return rows.map((p) => ({
    id: p.id,
    kind: p.kind as PurchaseKind,
    ref: intakeDocumentRef(p),
    name: intakeDocumentName({
      kind: p.kind,
      title: p.title,
      contactName: p.contact?.name ?? null,
      platformName: p.platform?.name ?? null,
    }),
    purchasedAt: p.purchasedAt.toISOString().slice(0, 10),
    lots: p.lots.map((l) => ({
      id: l.id,
      title: l.title,
      status: l.status,
      itemCount: l._count.items,
    })),
  }));
}

/** Where *Move copies to…* puts the copies (#2123): an open lot of another document, or a new lot
 * opened on one — titled and priced as *Add lot* would be, the price optional on an opening
 * balance only. */
export type CopiesMoveDestination =
  | { lotId: string }
  | { purchaseId: string; title: string | null; price: number | null };

/**
 * Move **every** copy of a purchase, or of one of its lots, to a lot of another purchase or opening
 * balance (#2123) — the correction for copies filed against the wrong document, which otherwise
 * meant *Attach existing copies…* on the target, lot by lot, unticking every other purchase.
 *
 * It is #388's attach over a whole source, so its rules hold unchanged. **Every copy moves**: held,
 * on its way, being sorted, sold, traded or written off — the reach attaching has had since #2120.
 * **Only the purchase link changes**: condition, location, dispositions, delivery state, photos,
 * `itemNo` and any sale stay. **Both ends must be open**, because a cost basis is frozen at close
 * (ADR-0009 §3) — and here that is a precondition of the whole move, not a per-copy refusal as in
 * `attachItemsToLot`: the promise is *every copy*, so a closed source lot holding copies refuses
 * the move, naming each lot to reopen, and nothing moves. The copies take their cost when the target
 * lot is closed. The source keeps its lots, now empty, with their prices — the purchase's expenses
 * and shipping are not touched either.
 *
 * The target is never the source's own document: moving between one purchase's lots is
 * *Move to lot…* (#1918). A new lot is created in the same transaction as the move, so a refused
 * move leaves no empty lot behind. Scan tiles point at their copies, not at a lot (#586), and follow
 * with nothing written.
 *
 * Returns how many copies moved, and from which lots, and the lot they went to.
 */
export async function moveCopiesToDocument(
  ownerId: string,
  source: { purchaseId: string } | { lotId: string },
  destination: CopiesMoveDestination
): Promise<{ moved: number; fromLotIds: string[]; lotId: string; purchaseId: string }> {
  const from =
    "lotId" in source
      ? await assertLotOwner(ownerId, source.lotId)
      : await assertPurchaseOwner(ownerId, source.purchaseId).then((p) => ({
          ...p,
          purchaseId: source.purchaseId,
        }));
  const sourcePurchaseId = from.purchaseId;
  const collectionId = from.collectionId;

  // Every lot of the source document, for its place: an untitled lot is named `Lot N` by it, as the
  // lot cards name it (the screen orders them by id).
  const documentLots = await prisma.purchaseLot.findMany({
    where: { purchaseId: sourcePurchaseId },
    orderBy: { id: "asc" },
    select: { id: true, title: true, status: true, _count: { select: { items: true } } },
  });
  const sourceLots = documentLots
    .map((l, i) => ({
      id: l.id,
      label: l.title ?? `Lot ${i + 1}`,
      status: l.status,
      itemCount: l._count.items,
    }))
    .filter((l) => !("lotId" in source) || l.id === source.lotId);
  const summary = summarizeCopiesMove(sourceLots);
  if (summary.total === 0) throw new Error("There are no copies to move.");
  if (summary.closed.length > 0) throw new Error(closedLotsMessage(summary.closed));
  const fromLotIds = sourceLots.filter((l) => l.itemCount > 0).map((l) => l.id);

  let target: { lotId: string } | { purchaseId: string; kind: string };
  if ("lotId" in destination) {
    const to = await assertLotOwner(ownerId, destination.lotId);
    if (to.collectionId !== collectionId) throw new Error("Lot not found or access denied.");
    if (to.purchaseId === sourcePurchaseId) {
      throw new Error("That lot is on this purchase. Use Move to lot… to move copies between its lots.");
    }
    if (to.status !== "open") {
      throw new Error("That lot is closed. Reopen it before moving copies into it.");
    }
    target = { lotId: destination.lotId };
  } else {
    const to = await assertPurchaseOwner(ownerId, destination.purchaseId);
    if (to.collectionId !== collectionId) throw new Error("Purchase not found or access denied.");
    if (destination.purchaseId === sourcePurchaseId) {
      throw new Error("Choose another purchase or opening balance to move the copies to.");
    }
    target = { purchaseId: destination.purchaseId, kind: to.kind };
  }

  return prisma.$transaction(async (tx) => {
    let lotId: string;
    let purchaseId: string;
    if ("lotId" in target) {
      lotId = target.lotId;
      purchaseId = (
        await tx.purchaseLot.findUniqueOrThrow({ where: { id: lotId }, select: { purchaseId: true } })
      ).purchaseId;
    } else {
      const d = destination as { purchaseId: string; title: string | null; price: number | null };
      const lot = await tx.purchaseLot.create({
        data: {
          purchaseId: target.purchaseId,
          title: d.title?.trim() || null,
          price: lotPriceFor(target.kind, d.price),
          status: "open",
        },
        select: { id: true },
      });
      lotId = lot.id;
      purchaseId = target.purchaseId;
    }
    // Re-read under the transaction: the lots were open a moment ago, and a close landing in
    // between must not have its frozen split shrunk underneath it.
    const stillOpen = await tx.purchaseLot.count({
      where: { id: { in: fromLotIds }, status: "open" },
    });
    if (stillOpen !== fromLotIds.length) {
      throw new Error("A lot was closed meanwhile. Reopen it before moving its copies.");
    }
    const { count } = await tx.item.updateMany({
      where: { lotId: { in: fromLotIds }, collectionId },
      // Both ends are open, so the basis was pending and stays so — set explicitly for
      // `attachItemsToLot`'s reason: the invariant holds whichever way the copy arrived.
      data: { lotId, costBasis: null },
    });
    return { moved: count, fromLotIds, lotId, purchaseId };
  });
}

/** Identify stamps into an open lot (intake, ADR-0009 §5, #121). Accepts either a single
 * `stampId` or a `checklistId` (which fans out to every stamp on that checklist, #531 — an issue
 * may carry several, so the caller names the goal rather than the publication). Every created copy
 * shares the given condition, certificate, and storage
 * location, is linked to the lot, and is **not** in the collection — a purchased copy is not a
 * holding until it is sorted. New copies enter as `ordered`, or `to_sort` when the order has
 * already arrived (they were identified during the sort pass).
 *
 * A single-stamp intake may also name a **format** (#573) — the piece in the tweezers is a pair or
 * a block as often as it is a single, and this is the moment it is known.
 *
 * It may also ask for **several copies of that one stamp** (`copies`, #596), which is what a card
 * holding a run of one definitive comes to: one answer, N pieces. It is the same intake and not a
 * loop over it, so the copies take one consecutive range of internal numbers
 * (`allocateItemNumbers`) in the order the pieces were laid out.
 *
 * Returns the copies it created, not a count (#532): taking a copy in is the moment the want list
 * is consulted (ADR-0032 §7), and the review that follows has to name each copy and read its
 * condition. The count callers used to get is the array's length. */
export async function intakeStamps(
  ownerId: string,
  /** Where the copies land: the lot on a purchase or an opening balance. #725's lot-less target, for
   * cards scanned outside any order, went with Card scans (#1326). */
  target: { lotId: string },
  input: {
    stampId?: string | null;
    checklistId?: string | null;
    /**
     * How many copies of `stampId` to create (#596), defaulting to one. Single-stamp intake only —
     * a whole-checklist intake already fans out across its stamps, and multiplying that would give
     * one number two meanings.
     *
     * It exists for the scan-tile pass, where the collector ticks N tiles of the same stamp and
     * answers once. Each created copy is handed **its own tile's** images afterwards, so this is N
     * pieces of paper rather than N records of one.
     */
    copies?: number;
    /** Required of a loose stamp; absent or null for a **piece** — several stamps, or one on a format
     *  with a kind — which has none (#2383). One given to a piece is dropped. */
    conditionId?: string | null;
    certificateStatusId?: string | null;
    locationId?: string | null;
    locationRef?: string | null;
    // Only honoured for a single-stamp intake (#148); a whole-checklist intake creates several
    // distinct copies, so the client never sends photos for it.
    photoChangeSet?: PhotoChangeSet | null;
    // The physical format of the copy (#573), null/omitted meaning *single* (`StampFormat`,
    // ADR-0020). Honoured for a single-stamp intake only, on the photo rule's reasoning and a
    // stronger version of it: a whole-checklist intake fans out across many stamps and one format
    // could not be true of all of them.
    formatId?: string | null;
    // Disposition flags chosen during intake (#160). Copies are still created not-yet-sorted
    // (ordered / to_sort); these only preset where the copy will land once sorted. Default off.
    inCollection?: boolean;
    forSale?: boolean;
    forTrade?: boolean;
    /**
     * **Every** stamp the piece carries, the leading one first (#750, ADR-0044) — for a piece that is
     * identified as a cover, a fragment or an FDC rather than a loose stamp. Absent is the ordinary
     * copy, which gets its one entry exactly as before.
     *
     * Single-stamp intake only, and the first entry must be `stampId`: the list *describes* the
     * piece, and the stamp it is identified as is the one it is filed under (`Item.stampId`, the
     * denormalised pointer at the first entry). With `copies` above one — a run of tiles ticked as
     * the same cover — every copy gets the same list, because that is what ticking them asserted.
     */
    stamps?: readonly ItemStampEntryInput[] | null;
    /**
     * Set when the agent API adds the copies (#2551): they are written already carrying the *to
     * review* marker (`copy-review.ts`), in the same write that creates them, so no copy the
     * assistant added is ever visible unmarked. Only `lot-copies-api.ts` passes it.
     */
    apiReviewAt?: Date | null;
  }
): Promise<ArrivingCopy[]> {
  const { lotId } = target;
  const lot = await assertLotOwner(ownerId, lotId);
  if (lot.status !== "open") {
    throw new Error("This lot is closed. Reopen it before identifying more copies.");
  }
  const collectionId = lot.collectionId;
  // Once the order has arrived, copies identified during the sort pass skip `ordered` and
  // land straight in `to_sort` — they are already in hand, just not filed yet (#121). A completed
  // order has arrived too (#1449): a piece left for later still comes off the desk.
  const purchase = await prisma.purchase.findUniqueOrThrow({
    where: { id: lot.purchaseId },
    select: { status: true },
  });
  const deliveryState = hasPurchaseArrived(purchase.status) ? "to_sort" : "ordered";

  // Whether the copies take a condition is settled once their stamps are written (#2383): a piece
  // has none, and a loose stamp without one is refused there.
  const conditionId = input.conditionId?.trim() || null;
  if (conditionId) {
    const condition = await prisma.stampCondition.findFirst({
      where: { id: conditionId, collectionId, ...COPY_CONDITION_WHERE },
      select: { id: true },
    });
    if (!condition) throw new Error("Condition not found in this collection.");
  }

  const certificateStatusId = input.certificateStatusId?.trim() || null;
  if (certificateStatusId) {
    const cert = await prisma.certificateStatus.findFirst({
      where: { id: certificateStatusId, collectionId },
      select: { id: true },
    });
    if (!cert) throw new Error("Certificate status not found in this collection.");
  }

  // The format, when one was named (#573). Null is *single* and needs no row, exactly as a null
  // certificate is "no certificate" — so only a named one is checked against the collection.
  const formatId = input.formatId?.trim() || null;
  if (formatId) {
    const format = await prisma.stampFormat.findFirst({
      where: { id: formatId, collectionId },
      select: { id: true },
    });
    if (!format) throw new Error("Format not found in this collection.");
  }

  // Storage location is optional at intake; when set it must be an assignable node of this
  // collection (grouping-only nodes cannot hold copies, #56).
  const locationId = input.locationId?.trim() || null;
  if (locationId) {
    const location = await prisma.location.findFirst({
      where: { id: locationId, collectionId },
      select: { assignable: true },
    });
    if (!location) throw new Error("Location not found in this collection.");
    if (!location.assignable) {
      throw new Error("This location cannot hold copies. Pick an assignable location.");
    }
  }

  // Resolve the target stamp ids: a whole checklist expands to the stamps on it.
  let stampIds: string[];
  if (input.checklistId) {
    const checklist = await prisma.checklist.findFirst({
      where: { id: input.checklistId, collectionId },
      select: {
        name: true,
        // The copies come out in the order the set reads (#764).
        stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true }, orderBy: [...CHECKLIST_STAMP_ORDER] },
      },
    });
    if (!checklist) throw new Error("Checklist not found in this collection.");
    stampIds = checklist.stamps.map((cs) => cs.stampId);
    if (stampIds.length === 0) {
      throw new Error(`"${checklist.name}" has no stamps on it yet.`);
    }
  } else if (input.stampId) {
    const stamp = await prisma.stamp.findFirst({
      where: { id: input.stampId, collectionId },
      select: { id: true },
    });
    if (!stamp) throw new Error("Stamp not found in this collection.");
    // Several copies of the one stamp (#596), which is what a card holding a run of one definitive
    // asks for. The list is the stamp repeated rather than a count carried separately, so
    // everything below — the number range, the `createMany`, the copies handed back to the want
    // review — keeps working on one list without learning a second shape.
    const count = Math.max(1, Math.floor(input.copies ?? 1));
    stampIds = Array.from({ length: count }, () => input.stampId as string);
  } else {
    throw new Error("Nothing selected to add.");
  }

  // A ref is meaningless without a location, so drop it unless a location is set (mirrors the
  // inventory copy form).
  const locationRef = locationId ? input.locationRef?.trim() || null : null;
  const singleStamp = !!input.stampId && !input.checklistId;

  // The stamps on the piece (#750) — checked before a number is allocated or a row exists, because
  // every check is a read and a refusal has to reach the collector as a sentence rather than as a
  // rolled-back intake. `item-stamps.ts` owns the rules; this only states the one that is intake's.
  const stamps = input.stamps && input.stamps.length > 0 ? input.stamps : null;
  if (stamps) {
    if (!singleStamp) {
      throw new Error("Only a single stamp can be identified as a piece carrying several.");
    }
    if (stamps[0].stampId !== input.stampId) {
      throw new Error("The first stamp on the piece has to be the one it is identified as.");
    }
    await validateItemStampEntries(collectionId, stamps);
  }
  // The format applies to the one copy a single-stamp intake makes, and to nothing a
  // whole-checklist intake makes: those are several distinct stamps, and "block of four" cannot be
  // true of all of them. Dropped here rather than refused, exactly as a checklist intake's photos
  // are (#148) — the client offers neither, so a value arriving is a stale form and not a mistake
  // worth failing the whole intake over.
  const copyFormatId = singleStamp ? formatId : null;
  const copyData = (stampId: string, itemNo: number) => ({
    collectionId,
    itemNo,
    stampId,
    conditionId,
    certificateStatusId,
    formatId: copyFormatId,
    locationId,
    locationRef,
    inCollection: input.inCollection ?? false,
    forSale: input.forSale ?? false,
    forTrade: input.forTrade ?? false,
    lotId,
    deliveryState,
    ...(input.apiReviewAt ? { apiReviewAt: input.apiReviewAt, apiReviewCreated: true } : {}),
  });

  // A single-stamp intake may carry photos for the one created copy (#148). Create that copy
  // individually so we have its id to attach the photos to; whole-issue intake fans out into
  // several distinct copies and never carries photos, so it keeps the bulk `createMany`.
  // Internal copy numbers (#268) are reserved as one consecutive range for the whole intake, so a
  // whole-issue expansion numbers its copies in the order the stamps were resolved.
  const itemNos = await allocateItemNumbers(prisma, collectionId, stampIds.length);
  // `createManyAndReturn` rather than `createMany`: the want review that follows needs each copy's
  // id and number, and re-reading the lot to find "the ones just added" would be a guess.
  const created: { id: string; itemNo: number; stampId: string }[] = [];
  // …and only when it is the *one* copy: a run of copies of one stamp (#596) is the scan-tile pass,
  // where every copy takes its own tile's crops afterwards and one shared change-set would be the
  // very thing that flow must not do.
  // Each copy is written together with the `ItemStamp` entry naming its stamp (ADR-0044 §2), in one
  // transaction: a copy with no entry is a copy whose stamps are unknown, not a copy of one stamp.
  // The photos stay outside it — they are stored bytes, and a storage write has no business holding
  // a database transaction open.
  // Every copy's history starts with the purchase it was added on (#2277).
  const move: MoveSource = { source: "purchase", sourceId: lot.purchaseId };
  if (singleStamp && stampIds.length === 1 && input.photoChangeSet) {
    const item = await prisma.$transaction(async (tx) => {
      await setMoveSourceTx(tx, move);
      const row = await tx.item.create({
        data: copyData(stampIds[0], itemNos[0]),
        select: { id: true, itemNo: true, stampId: true },
      });
      // The whole list where the piece carries several (#750), else the one leading entry — either
      // way through `item-stamps.ts`, which settles the condition once the stamps are known (#2383).
      if (stamps) await setItemStampsTx(tx, row.id, stamps);
      else await createLeadingEntriesTx(tx, [row]);
      return row;
    });
    await applyPhotoChangeSet(ownerId, item.id, input.photoChangeSet);
    created.push(item);
  } else {
    const rows = await prisma.$transaction(async (tx) => {
      await setMoveSourceTx(tx, move);
      const made = await tx.item.createManyAndReturn({
        data: stampIds.map((stampId, i) => copyData(stampId, itemNos[i])),
        select: { id: true, itemNo: true, stampId: true },
      });
      // A piece identified as carrying several stamps (#750) is written as one in the same
      // transaction as the copy, through the one module allowed to write the entries — so no copy
      // is ever visible as a loose stamp on its way to becoming a cover, where a want could close
      // or a count could include it. Its whole list replaces the leading entry, and the condition is
      // settled once the stamps are known: a piece keeps none, a loose stamp must have one (#2383).
      if (stamps) for (const row of made) await setItemStampsTx(tx, row.id, stamps);
      else await createLeadingEntriesTx(tx, made);
      return made;
    });
    created.push(...rows);
  }
  // The format the copies were written with, carried out rather than assumed: the want's format
  // axis reads it as a value, where null *is* "single" (`StampFormat`) and never "unknown", so a
  // block reported as null would be judged as satisfying a want for singles.
  // The condition as written — a piece's was dropped (#2383) — so the want review reads the copy.
  const pieceIds = new Set(
    (
      await prisma.item.findMany({
        where: { id: { in: created.map((row) => row.id) }, conditionId: null },
        select: { id: true },
      })
    ).map((row) => row.id)
  );
  return created.map((row) => ({
    itemId: row.id,
    itemNo: row.itemNo,
    stampId: row.stampId,
    conditionId: pieceIds.has(row.id) ? null : conditionId,
    certificateStatusId,
    formatId: copyFormatId,
  }));
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

/** Outcome of a close attempt. On block, `itemIds` names the copies to fix — except for
 * `trade-cost-pending`, whose subject is somebody else's order entirely and which therefore carries
 * its own sentence instead (#644). */
export type CloseLotResult =
  | { ok: true; snapshotCount: number }
  | {
      ok: false;
      reason: "missing-price" | "zero-weight" | "empty" | "trade-cost-pending";
      itemIds: string[];
      /** Set where the block is about something the copies on this lot cannot explain. */
      message?: string;
    };

/** Close a lot: resolve its pool from the whole-purchase costs, distribute it across its
 * copies by catalog-price weight (ADR-0009 §3), and freeze each copy's base-currency
 * cost-basis snapshot — all in one transaction, alongside flipping the lot to `closed`.
 * Not-delivered copies are dropped from the split and keep a null cost-basis. Returns a
 * structured block result instead of throwing when the pool cannot be split. */
export async function closeLot(ownerId: string, lotId: string): Promise<CloseLotResult> {
  const { collectionId, purchaseId, status } = await assertLotOwner(ownerId, lotId);
  if (status !== "open") {
    // Idempotent-ish: closing an already-closed lot is a no-op success.
    return { ok: true, snapshotCount: 0 };
  }

  // A lot that came from a trade (#644) has no price of its own: its pool is the cost basis of the
  // copies that went the other way, and those may still be waiting on lots of their own — a large
  // auction lot is intaken over weeks and its copies are tradeable long before it closes. So the
  // trigger changes and nothing else does: this lot stays open while any source copy is `pending`,
  // its copies report `pending` of their own accord meanwhile, and the refusal names the orders to
  // go and close. Null for every ordinary purchase, which is nearly all of them.
  const carryOver = await tradeLotCarryOverBlocker(lotId);
  if (carryOver) return { ok: false, reason: "trade-cost-pending", itemIds: [], message: carryOver };
  // Past the gate every source basis is frozen, so this is the moment the provisional price written
  // at closing becomes the real one — read just before it is distributed, and never again after.
  await syncTradePurchasePool(purchaseId);

  // Value the lot's copies from reference data (catalog prices, FX rates) — data the close
  // itself never mutates, so it stays outside the write transaction. Copies added or removed
  // between here and the txn are reconciled below: a copy present in the txn but absent from
  // `valuations` resolves to a null weight and blocks the close (never a wrong snapshot).
  const valuationItems = await prisma.item.findMany({
    where: { lotId, collectionId },
    select: { id: true },
  });
  // Empty-lot guard up front, so we can return the friendly `empty` block without opening a
  // transaction (the authoritative re-read inside the txn still guards concurrent emptying).
  if (valuationItems.length === 0) {
    return { ok: false, reason: "empty", itemIds: [] };
  }
  const valuations = await valuateItemsByIds(
    collectionId,
    valuationItems.map((it) => it.id)
  );

  try {
    return await prisma.$transaction(async (tx) => {
      // Re-read the authoritative state inside the transaction so the snapshot we freeze is
      // consistent with the purchase costs, item set, and lifecycle status at write time —
      // and two concurrent closes cannot both write.
      const lot = await tx.purchaseLot.findUnique({
        where: { id: lotId },
        select: { status: true, price: true },
      });
      if (!lot) throw new Error("Lot not found or access denied.");
      if (lot.status !== "open") {
        throw new Error("This lot was already closed. Refresh and try again.");
      }

      const purchase = await tx.purchase.findUniqueOrThrow({
        where: { id: purchaseId },
        select: {
          shippingCost: true,
          fxRateToBase: true,
          lots: { select: { id: true, price: true } },
          expenses: { select: { id: true, price: true } },
          supplyLines: { select: { id: true, price: true } },
        },
      });
      const items = await tx.item.findMany({
        where: { lotId, collectionId },
        select: { id: true, deliveryState: true },
      });
      if (items.length === 0) {
        throw new Error("The lot became empty during close. Refresh and try again.");
      }

      const costs = purchaseCostsOf(purchase);
      // A lot with no opening value (#1323) has nothing to split, and still closes **exactly as a
      // purchase lot does** — including the block on a copy without a primary-catalogue price, which
      // the collector chose over an exemption (cataloguing discipline, #1321). So the engine runs
      // over a zero pool for its refusals, and nothing it returns is frozen: a copy's cost there is
      // *not applicable*, and a snapshot of `0.00` would be the very zero #1184 rules out.
      const unvalued = lot.price == null;
      const poolBase = unvalued ? 0 : computeLotPool(costs, lotId).poolBase;

      const lotItems: LotItem[] = items.map((it) => ({
        id: it.id,
        catalogPrice: valuations.get(it.id)?.baseAmount ?? null,
        deliveryState: it.deliveryState as DeliveryState,
      }));

      // A block throws `LotCloseBlockedError`, which rolls the transaction back (no partial
      // writes) and is converted to a structured result by the catch below.
      const allocation = allocateLot(poolBase, lotItems);

      // Cost-basis is money in cents, so a lot has a bounded number of distinct values.
      // Group by the stored (2-decimal) value and issue one updateMany per value, plus one
      // for the not-delivered set, collapsing thousands of sequential UPDATEs into a handful
      // and shortening how long the transaction holds row locks (#173).
      const idsByBasis = new Map<string, string[]>();
      for (const snap of unvalued ? [] : allocation.snapshots) {
        const key = snap.costBasis.toFixed(2);
        const ids = idsByBasis.get(key);
        if (ids) ids.push(snap.itemId);
        else idsByBasis.set(key, [snap.itemId]);
      }
      for (const [basis, ids] of idsByBasis) {
        await tx.item.updateMany({
          where: { id: { in: ids } },
          data: { costBasis: money(Number(basis)) },
        });
      }
      // Not-delivered copies stay attached but keep a pending (null) cost-basis.
      if (allocation.notDeliveredItemIds.length > 0) {
        await tx.item.updateMany({
          where: { id: { in: allocation.notDeliveredItemIds } },
          data: { costBasis: null },
        });
      }
      await tx.purchaseLot.update({ where: { id: lotId }, data: { status: "closed" } });

      return { ok: true, snapshotCount: unvalued ? 0 : allocation.snapshots.length };
    });
  } catch (err) {
    if (err instanceof LotCloseBlockedError) {
      return { ok: false, reason: err.reason, itemIds: err.itemIds };
    }
    throw err;
  }
}

/** Reopen a closed lot for corrections (ADR-0009 §5): flip it back to `open` and return
 * every copy's cost-basis to pending (null), since the frozen split no longer holds. */
export async function reopenLot(ownerId: string, lotId: string): Promise<void> {
  const { collectionId, status } = await assertLotOwner(ownerId, lotId);
  if (status === "open") return;
  await prisma.$transaction(async (tx) => {
    await tx.item.updateMany({
      where: { lotId, collectionId },
      data: { costBasis: null },
    });
    await tx.purchaseLot.update({ where: { id: lotId }, data: { status: "open" } });
  });
}

// Cost-basis snapshots are frozen for good at close (ADR-0009 §3.5): a later variant
// reassignment, condition change, or catalog-price edit does NOT retroactively recompute a
// closed lot. Auto-recompute was deliberately rejected — a single catalog-price edit would
// have to cascade across every lot holding that stamp (and every catalog re-import), which is
// more cost than benefit. To correct a closed lot, reopen it, fix the copies, and close again.

// ---------------------------------------------------------------------------
// Arrival & sorting (ADR-0009 §5, #121)
// ---------------------------------------------------------------------------

/** A copy is only assignable to a location that lives in this collection and can hold
 * copies (grouping-only nodes are rejected, #56). Shared by arrival + bulk sorting. */
async function assertLocationAssignable(collectionId: string, locationId: string): Promise<void> {
  const location = await prisma.location.findFirst({
    where: { id: locationId, collectionId },
    select: { assignable: true },
  });
  if (!location) throw new Error("Location not found in this collection.");
  if (!location.assignable) {
    throw new Error("This location cannot hold copies. Pick an assignable location.");
  }
}

/** Mark a whole purchase as arrived (#121): flip its status to `arrived`, transition every
 * `ordered` copy across its lots to `to_sort` (arrived, awaiting sorting), and — when a
 * location is given — file every not-yet-sorted order copy (`ordered`/`to_sort`) into it
 * (e.g. an "Incoming box"). One transaction, owner-scoped. Returns how many copies moved. */
export async function markPurchaseArrived(
  ownerId: string,
  purchaseId: string,
  opts: { locationId?: string | null } = {}
): Promise<{ toSortCount: number }> {
  const { collectionId, kind } = await assertPurchaseOwner(ownerId, purchaseId);
  // Its copies are in hand from the start (#1323): nothing is ever `ordered` on it to arrive.
  if (kind === "opening_balance") throw new Error("An opening balance has no delivery status.");

  const locationId = opts.locationId?.trim() || null;
  if (locationId) await assertLocationAssignable(collectionId, locationId);

  return prisma.$transaction(async (tx) => {
    await setMoveSourceTx(tx, { source: "purchase", sourceId: purchaseId });
    // Conditional, so marking an order that is already arrived again leaves the moment it arrived
    // alone — `statusChangedAt` is when the status changed, not when it was last written (#1810).
    await tx.purchase.updateMany({
      where: { id: purchaseId, NOT: { status: "arrived" } },
      data: { status: "arrived", statusChangedAt: new Date() },
    });
    const moved = await tx.item.updateMany({
      where: { collectionId, lot: { purchaseId }, deliveryState: "ordered" },
      data: { deliveryState: "to_sort" },
    });
    if (locationId) {
      await tx.item.updateMany({
        where: {
          collectionId,
          lot: { purchaseId },
          deliveryState: { in: ["ordered", "to_sort"] },
        },
        data: { locationId },
      });
    }
    return { toSortCount: moved.count };
  });
}

export interface LotBulkChanges {
  locationId?: string | null;
  /** The in-location ref written on the filed copies (#565) — the ref card the transport card
   * carries. Only meaningful alongside a `locationId`, since a ref identifies a place *within* a
   * location; sending one without is refused rather than silently dropped. Empty/blank clears it,
   * and clearing the location clears the ref with it (a ref means nothing on an unfiled copy). */
  locationRef?: string | null;
  deliveryState?: string;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
  markSorted?: boolean;
  /** Mark-sorted only (#274): leave every copy's disposition exactly as it is, instead of
   * writing the given flags or falling back to `inCollection`. The location and the
   * `delivered` transition still apply — this is the disposition's "leave as is", mirroring
   * the one the location picker already offers. Ignored when any flag is given. */
  keepDisposition?: boolean;
  /**
   * The grade every targeted copy is re-stated to (#723). No null: a copy is always in some
   * condition (`Item.conditionId` is not nullable), so this axis has a *leave alone* and a value,
   * and never a third "none".
   */
  conditionId?: string;
  /** The certificate status written on the copies (#723). Present-but-`null` is *no certificate* —
   * a value on this axis rather than the absence of an answer (ADR-0006 §2), which is exactly why
   * it is `null` and not `undefined`: absent still means leave it alone. */
  certificateStatusId?: string | null;
  /** The physical format written on the copies (#723). Present-but-`null` is *single* (ADR-0020),
   * the same distinction the certificate above draws. */
  formatId?: string | null;
  /**
   * Tags put **on** every targeted copy (#1181), and tags taken **off** them. Deliberately two
   * lists rather than one set: the tags this pass does not name are left exactly as they are on
   * each copy, which is the *leave as is* rule every other field here already follows. A set would
   * flatten a mixed drawer onto whatever the dialog happened to be showing, and unlike a condition
   * or a location a copy carries any number of these — there is no single value to state.
   *
   * Written through `applyItemTagChanges` in `tags.ts`, inside this module's own transaction, so a
   * bulk edit remains **one** act: a failure half way leaves neither the fields nor the labels
   * written. Ids that are not the collection's own are dropped there rather than refused.
   */
  addTagIds?: string[];
  removeTagIds?: string[];
  /** Faults put on and taken off every targeted copy (#1557) — the tags' two lists exactly, written
   *  through `applyItemFaultChanges` in `faults.ts` inside the same transaction. */
  addFaultIds?: string[];
  removeFaultIds?: string[];
  /** The value reduction for faults written on every targeted copy (#1560): a whole percentage from
   *  1 to 100, or present-but-`null` to clear it — a value on this axis, like the certificate's. */
  faultReductionPercent?: number | null;
  /** The value modifier written on every targeted copy (#2357), or present-but-`null` to clear it —
   *  a value on this axis, like the fault reduction. */
  valueModifier?: ValueModifier | null;
}

/** The three identity axes a bulk change can re-state (#723), as a group: they are validated
 * together, written together, and are together the reason a bulk change can be more than a filing.
 * True when `changes` names any of them. */
function hasVariantChange(changes: LotBulkChanges): boolean {
  return (
    changes.conditionId !== undefined ||
    changes.certificateStatusId !== undefined ||
    changes.formatId !== undefined
  );
}

/** Every dictionary row a bulk change names has to belong to the collection being written (#723).
 * Unlike a location this is not about what the row *can* hold — the axes are plain lookups — but a
 * foreign id would file the copies against another collection's grade, which no read would ever
 * show back. Mirrors the copy form's own assertions (`items.ts`). */
async function assertVariantDictionaries(
  collectionId: string,
  changes: LotBulkChanges
): Promise<void> {
  if (changes.conditionId) {
    const condition = await prisma.stampCondition.findFirst({
      where: { id: changes.conditionId, collectionId, ...COPY_CONDITION_WHERE },
      select: { id: true },
    });
    if (!condition) throw new Error("Condition not found in this collection.");
  }
  if (changes.certificateStatusId) {
    const cert = await prisma.certificateStatus.findFirst({
      where: { id: changes.certificateStatusId, collectionId },
      select: { id: true },
    });
    if (!cert) throw new Error("Certificate status not found in this collection.");
  }
  if (changes.formatId) {
    const format = await prisma.stampFormat.findFirst({
      where: { id: changes.formatId, collectionId },
      select: { id: true },
    });
    if (!format) throw new Error("Format not found in this collection.");
  }
}

/** A ref addresses a place *inside* a location, so one arriving without a location to sit in is a
 * caller mistake and is refused rather than written where nothing can read it back (#565). */
function assertRefHasLocation(changes: LotBulkChanges): void {
  if (changes.locationRef !== undefined && !changes.locationId) {
    throw new Error("A location is needed before copies can be given a ref.");
  }
}

/** True when `changes` would touch nothing (used to short-circuit a no-op bulk update). */
function isNoopBulk(changes: LotBulkChanges): boolean {
  const hasDisposition =
    changes.inCollection !== undefined ||
    changes.forSale !== undefined ||
    changes.forTrade !== undefined;
  return (
    changes.locationId === undefined &&
    !changes.deliveryState &&
    !hasDisposition &&
    !changes.markSorted &&
    !hasVariantChange(changes) &&
    !hasItemTagChanges(changes) &&
    !hasItemFaultChanges(changes) &&
    changes.faultReductionPercent === undefined &&
    changes.valueModifier === undefined
  );
}

/** Apply the bulk `changes` to every copy matching `baseWhere`, in one transaction. The
 * `baseWhere` is trusted to already scope to owner copies in a single collection (the callers
 * assert that). Shared by the id-list and server-scoped bulk entry points (#121/#172). */
async function applyLotBulkChanges(
  collectionId: string,
  baseWhere: Prisma.ItemWhereInput,
  changes: LotBulkChanges,
  move: MoveSource
): Promise<ArrivingCopy[]> {
  const hasDisposition =
    changes.inCollection !== undefined ||
    changes.forSale !== undefined ||
    changes.forTrade !== undefined;
  return prisma.$transaction(async (tx) => {
    // Which copies this change could move **into** `delivered` — read before the write, because
    // afterwards there is no telling a copy that has just arrived from one that was already here.
    // That transition is the moment the want review belongs to (ADR-0032 §7): a copy that is
    // ordered, in transit or waiting to be sorted is not yet in the collector's hands, and asking
    // "does this close a want?" about something still in the post is asking too early.
    const candidateIds = movesToDelivered(changes)
      ? (
          await tx.item.findMany({
            where: { AND: [baseWhere, { deliveryState: { not: "delivered" } }] },
            select: { id: true },
          })
        ).map((r) => r.id)
      : [];

    if (changes.locationId !== undefined) {
      await setMoveSourceTx(tx, move);
      await tx.item.updateMany({
        where: baseWhere,
        data: changes.locationId
          ? {
              locationId: changes.locationId,
              // The ref rides with the location it belongs to, so filing a batch onto one card is
              // a single write (#565). Absent means "leave whatever each copy carries" — the plain
              // move action still has no ref to say anything about.
              ...(changes.locationRef !== undefined
                ? { locationRef: changes.locationRef?.trim() || null }
                : {}),
            }
          : { locationId: null, locationRef: null },
      });
    }
    if (hasVariantChange(changes)) {
      // The three identity axes in **one** write (#723): they are the same act — a batch relabelled
      // as a better grade is routinely the batch whose certificate has just come back — and a
      // separate `updateMany` each would be three passes over the same rows for one decision.
      // A `null` here is a value (no certificate, single), which is why presence and not
      // truthiness decides what is written.
      await tx.item.updateMany({
        where: baseWhere,
        data: {
          ...(changes.conditionId ? { conditionId: changes.conditionId } : {}),
          ...(changes.certificateStatusId !== undefined
            ? { certificateStatusId: changes.certificateStatusId }
            : {}),
          ...(changes.formatId !== undefined ? { formatId: changes.formatId } : {}),
        },
      });
      // A piece keeps no condition the batch was given, and a batch moved off a format with a kind
      // must have been given one in the same change (#2383).
      const touched = await tx.item.findMany({ where: baseWhere, select: { id: true } });
      await settleCopyConditionsTx(
        tx,
        touched.map((row) => row.id)
      );
    }
    if (changes.faultReductionPercent !== undefined) {
      if (changes.faultReductionPercent !== null && !isFaultReduction(changes.faultReductionPercent)) {
        throw new Error("The value reduction must be a whole percentage from 1 to 100.");
      }
      await tx.item.updateMany({
        where: baseWhere,
        data: { faultReductionPercent: changes.faultReductionPercent },
      });
    }
    if (changes.valueModifier !== undefined) {
      assertValueModifier(changes.valueModifier);
      await tx.item.updateMany({
        where: baseWhere,
        data: valueModifierColumns(changes.valueModifier),
      });
    }
    if (hasItemTagChanges(changes) || hasItemFaultChanges(changes)) {
      // The changes here that cannot be an `updateMany`: a tag or a fault is a row in a join table,
      // so the targeted copies have to be named. Resolved **inside** the transaction and only when
      // the pass actually carries tags or faults, so the scoped write (#172) pays for the extra read
      // exactly when it is asked for them and never otherwise.
      const targeted = (
        await tx.item.findMany({ where: baseWhere, select: { id: true } })
      ).map((r) => r.id);
      await applyItemTagChanges(tx, collectionId, targeted, changes);
      await applyItemFaultChanges(tx, collectionId, targeted, changes);
    }
    if (changes.deliveryState) {
      const inCollection = inCollectionForDelivery(changes.deliveryState);
      await tx.item.updateMany({
        where: baseWhere,
        data: {
          deliveryState: changes.deliveryState,
          ...(inCollection !== undefined ? { inCollection } : {}),
        },
      });
    }
    const dispositionData = {
      ...(changes.inCollection !== undefined ? { inCollection: changes.inCollection } : {}),
      ...(changes.forSale !== undefined ? { forSale: changes.forSale } : {}),
      ...(changes.forTrade !== undefined ? { forTrade: changes.forTrade } : {}),
    };
    if (changes.markSorted) {
      // Mark-sorted transitions only the not-yet-sorted copies to `delivered`, and files them
      // with the chosen disposition — or `inCollection` by default when none was given, unless
      // `keepDisposition` asks for each copy's own to be left standing (#274). The disposition
      // rides along here (same filtered set) rather than in the block below.
      const sortedDisposition = hasDisposition
        ? dispositionData
        : changes.keepDisposition
          ? {}
          : { inCollection: true };
      await tx.item.updateMany({
        where: { AND: [baseWhere, { deliveryState: { in: ["ordered", "to_sort", "in_transit"] } }] },
        data: { deliveryState: "delivered", ...sortedDisposition },
      });
    } else if (hasDisposition) {
      await tx.item.updateMany({ where: baseWhere, data: dispositionData });
    }

    if (candidateIds.length === 0) return [];
    const delivered = await tx.item.findMany({
      where: { id: { in: candidateIds }, deliveryState: "delivered" },
      select: {
        id: true,
        itemNo: true,
        stampId: true,
        conditionId: true,
        certificateStatusId: true,
        formatId: true,
      },
    });
    return delivered.map((row) => ({
      itemId: row.id,
      itemNo: row.itemNo,
      stampId: row.stampId,
      conditionId: row.conditionId,
      certificateStatusId: row.certificateStatusId,
      formatId: row.formatId,
    }));
  });
}

/** Whether a bulk change can land a copy in `delivered` — the only transition the want review
 *  hangs off. `markSorted` is that move by definition; an explicit state is only that move when
 *  it names `delivered` itself. */
function movesToDelivered(changes: LotBulkChanges): boolean {
  return !!changes.markSorted || changes.deliveryState === "delivered";
}

/** Apply a bulk change to a set of lot copies during sorting (#121). `itemIds` is assembled
 * by the client — a free selection or one copy. Every id must be an owner copy in a single
 * collection; unknown/foreign ids are rejected. Changes (any combination):
 *  - `locationId` defined → file the copies there (null clears location + ref);
 *  - `deliveryState` → set that exact state (and couple `inCollection`, see above);
 *  - `inCollection` / `forSale` / `forTrade` defined → set that disposition flag (applied
 *    after `deliveryState`, so an explicit flag always wins);
 *  - `markSorted` → move to `delivered` + `inCollection` (or the given flags, or nothing at
 *    all with `keepDisposition`), but only from a not-yet-sorted state (already-sorted /
 *    damaged / not-delivered copies are left untouched);
 *  - `conditionId` / `certificateStatusId` / `formatId` defined → re-state that identity axis on
 *    every targeted copy (#723); `null` on the latter two is *no certificate* / *single*.
 * Returns the number of targeted copies. One transaction. For whole-lot/issue bulk actions
 * over a set too large to enumerate client-side, use {@link bulkUpdateLotItemsScoped}. */
export async function bulkUpdateLotItems(
  ownerId: string,
  itemIds: string[],
  changes: LotBulkChanges,
  // What a move is recorded as (#2277): Bulk edit from the Copies list, the purchase when the
  // purchase's own screen stores its copies.
  move: MoveSource = { source: "bulk_edit" }
): Promise<BulkUpdateResult> {
  const ids = [...new Set(itemIds.filter((id) => id))];
  if (ids.length === 0) return { count: 0, delivered: [], lotIds: [] };
  if (changes.deliveryState && !isDeliveryState(changes.deliveryState)) {
    throw new Error("Unknown delivery state.");
  }
  assertRefHasLocation(changes);
  if (isNoopBulk(changes)) return { count: 0, delivered: [], lotIds: [] };

  const rows = await prisma.item.findMany({
    where: { id: { in: ids } },
    select: { collectionId: true, lotId: true, collection: { select: { ownerId: true } } },
  });
  if (rows.length !== ids.length || rows.some((r) => r.collection.ownerId !== ownerId)) {
    throw new Error("One or more copies were not found or access denied.");
  }
  const collectionIds = new Set(rows.map((r) => r.collectionId));
  if (collectionIds.size !== 1) {
    throw new Error("Copies must belong to a single collection.");
  }
  const collectionId = [...collectionIds][0];

  if (changes.locationId) await assertLocationAssignable(collectionId, changes.locationId);
  await assertVariantDictionaries(collectionId, changes);

  const delivered = await applyLotBulkChanges(
    collectionId,
    { id: { in: ids } },
    changes,
    await ownMoveSource(collectionId, move)
  );
  return { count: ids.length, delivered, lotIds: distinctLotIds(rows) };
}

/** The fields of a copy's intake row that its own row edits write (#2262): the disposition flags,
 *  the delivery state, and where it is filed. */
export interface LotCopyRowFields {
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  deliveryState: string;
  locationId: string | null;
  locationRef: string | null;
}

/** One copy's row edit on the intake screen (#2262) — {@link bulkUpdateLotItems} over that copy,
 *  handing back the fields its row draws as they now stand, so the screen sets that one row
 *  rather than reading its lot again. */
export async function updateLotCopy(
  ownerId: string,
  itemId: string,
  changes: LotBulkChanges
): Promise<BulkUpdateResult & { copy: LotCopyRowFields }> {
  // A row of the intake screen is its purchase's: a move from it names the purchase (#2277).
  const lot = await prisma.item.findUnique({
    where: { id: itemId },
    select: { lot: { select: { purchaseId: true } } },
  });
  const result = await bulkUpdateLotItems(
    ownerId,
    [itemId],
    changes,
    lot?.lot ? { source: "purchase", sourceId: lot.lot.purchaseId } : { source: "bulk_edit" }
  );
  const copy = await prisma.item.findUniqueOrThrow({
    where: { id: itemId },
    select: {
      inCollection: true,
      forSale: true,
      forTrade: true,
      deliveryState: true,
      locationId: true,
      locationRef: true,
    },
  });
  return { ...result, copy };
}

/** A move source naming a purchase names one of this collection's, or none — the id comes from the
 *  client, and an entry must not name another collection's order. */
async function ownMoveSource(collectionId: string, move: MoveSource): Promise<MoveSource> {
  if (move.source !== "purchase" || !move.sourceId) return move;
  const purchase = await prisma.purchase.findFirst({
    where: { id: move.sourceId, collectionId },
    select: { id: true },
  });
  return purchase ? move : { source: "purchase" };
}

/** The lots a set of copies sits in, each once — what a bulk change reports it touched (#1409). */
function distinctLotIds(rows: { lotId: string | null }[]): string[] {
  return [...new Set(rows.map((r) => r.lotId).filter((id): id is string => id != null))];
}

/** A server-resolved bulk target — every copy matching the scope is updated, so "mark all
 * copies sorted" / "move all copies to a location" cover an entire lot (or an issue group
 * within it, or an issue across a purchase's open lots) without the client enumerating ids.
 * This is what makes bulk actions correct for lots larger than one loaded page (#172). */
/** What a bulk change did: how many copies it targeted, and which of them **became delivered** —
 *  the transition the want review hangs off (ADR-0032 §7). */
export interface BulkUpdateResult {
  count: number;
  delivered: ArrivingCopy[];
  /** The lots the targeted copies sit in (#1409), so the order screen re-reads those and leaves
   *  every other lot alone. A scoped change reaches copies the client never enumerated, so only
   *  the server can say which lots they were in. */
  lotIds: string[];
}

/**
 * One ticked container of the intake screen's selection (#571): a lot, an issue group, a lot's
 * issue group, or — with every field absent — everything the target holds. `filter` is the list's
 * chip at the moment it was ticked, so "all 40 to sort" is written as those 40 and never as all
 * 900 (#565).
 */
export interface LotBulkSelector {
  lotId?: string;
  /** An issue id, or `"__none__"` for copies belonging to no issue. */
  issueKey?: string;
  filter?: LotCopyFilter;
  /** The disposition axis the container was ticked under (#622), narrowing it the same way
   * `filter` does — the two are independent, and a container may carry both. */
  disposition?: CopyDispositionFilter;
  /** The *Lot state* chip the container was ticked under (#2936): only copies of open, or of
   * closed, lots. Absent is both. */
  lotState?: LotStateFilter;
}

export interface LotBulkScope {
  /** All copies identified into this purchase lot. */
  lotId?: string;
  /** All copies identified into any lot of this purchase (order-level view). */
  purchaseId?: string;
  /**
   * The ticked containers, **unioned** (#571). A list because a selection is one act however many
   * lots and issue groups it spans — a batch on the desk does not respect lot boundaries, and
   * splitting it into a write per container would leave the act half-done on a failure.
   */
  selectors?: LotBulkSelector[];
  /**
   * Copies ticked one by one, taken **in addition to** {@link selectors}. A selection routinely
   * mixes the two — a whole group plus a handful from the next one.
   */
  itemIds?: string[];
  /** Containers lifted back out of a broader tick. */
  excludeSelectors?: LotBulkSelector[];
  /** Copies lifted back out of a container above them. The container's other copies run past the
   *  loaded page, so unticking one is an exclusion and not a shorter list. */
  excludeItemIds?: string[];
  /** Only copies whose owning lot is still open (skips already-closed lots). */
  onlyOpenLots?: boolean;
}

const LOT_COPY_FILTERS = new Set<string>(["unpriced", "to-sort", "no-photos"]);

/** One selector off the wire, keeping only the fields it is allowed to carry. */
function parseSelector(raw: unknown): LotBulkSelector | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const sel: LotBulkSelector = {};
  if (typeof o.lotId === "string" && o.lotId) sel.lotId = o.lotId;
  if (typeof o.issueKey === "string" && o.issueKey) sel.issueKey = o.issueKey;
  // An unknown chip is dropped rather than refused — it can only ever narrow the target.
  if (typeof o.filter === "string" && LOT_COPY_FILTERS.has(o.filter)) {
    sel.filter = o.filter as LotCopyFilter;
  }
  if (typeof o.disposition === "string") {
    const disposition = parseDispositionFilter(o.disposition);
    if (disposition) sel.disposition = disposition;
  }
  if (o.lotState === "open" || o.lotState === "closed") sel.lotState = o.lotState;
  return sel;
}

function parseSelectors(raw: string | null | undefined): LotBulkSelector[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map(parseSelector).filter((s): s is LotBulkSelector => s !== null);
}

/**
 * Read a {@link LotBulkScope} out of a request, whatever carries it: `lotId` or `purchaseId` for
 * the target, `onlyOpenLots=true`, the ticked containers as JSON (`selectors`,
 * `excludeSelectors`), and the ticked copies as comma-separated ids (`itemIds`,
 * `excludeItemIds`).
 *
 * Takes a getter rather than a `FormData` so the scoped write (a form) and the selection count (a
 * query string) read the *same* definition — the bar's number and the write it precedes must not
 * be able to disagree about what was selected (#571).
 */
export function readLotBulkScope(get: (name: string) => string | null): LotBulkScope {
  const scope: LotBulkScope = {};
  const one = (name: string) => get(name)?.trim() || undefined;
  const list = (name: string) =>
    (get(name) ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  scope.lotId = one("lotId");
  scope.purchaseId = one("purchaseId");
  const selectors = parseSelectors(get("selectors"));
  if (selectors.length > 0) scope.selectors = selectors;
  const excludeSelectors = parseSelectors(get("excludeSelectors"));
  if (excludeSelectors.length > 0) scope.excludeSelectors = excludeSelectors;
  const itemIds = list("itemIds");
  if (itemIds.length > 0) scope.itemIds = itemIds;
  const excludeItemIds = list("excludeItemIds");
  if (excludeItemIds.length > 0) scope.excludeItemIds = excludeItemIds;
  if (get("onlyOpenLots") === "true") scope.onlyOpenLots = true;
  return scope;
}

/** One issue group as a `where`: an issue id, or `"__none__"` for copies belonging to none. */
function issueKeyWhere(issueKey: string): Prisma.ItemWhereInput {
  return issueKey === "__none__"
    ? { stamp: { issueMemberships: { none: {} } } }
    : { stamp: { issueMemberships: { some: { issueId: issueKey } } } };
}

/** One container as a `where`, minus the `unpriced` chip, which no column carries and which is
 *  resolved separately (see {@link resolveLotBulkScope}). */
function selectorWhere(sel: LotBulkSelector): Prisma.ItemWhereInput {
  const where: Prisma.ItemWhereInput = {
    ...(sel.lotId ? { lotId: sel.lotId } : {}),
    ...(sel.issueKey ? issueKeyWhere(sel.issueKey) : {}),
    ...lotCopyFilterWhere(sel.filter),
    ...dispositionFilterWhere(sel.disposition),
  };
  // Beside the rest rather than spread into them: a second `lot` key would replace one a filter
  // already set instead of narrowing it (the trap #1394's own read fell into).
  return sel.lotState ? { AND: [where, { lot: { status: sel.lotState } }] } : where;
}

/**
 * Build the collection-scoped Prisma `where` for a {@link LotBulkScope}.
 *
 * Three layers (#571). The **target** is what the screen is about — a lot, or a purchase's lots —
 * and every other layer sits inside it, so an id or a container the client names can only ever
 * reach a copy already in view. Inside it, the **union** of the ticked containers and the ticked
 * copies; a scope naming neither is the whole target, which is how a single-copy row action and
 * the old whole-lot buttons still resolve. Then the **exclusions**, which is how unticking
 * something under a container works at all — the container's other copies run past the loaded
 * page, so there is no shorter list to fall back to.
 */
function lotBulkScopeWhere(
  collectionId: string,
  scope: LotBulkScope,
  /** Per-selector id lists standing in for the `unpriced` chip, which no column carries. */
  unpriced?: { selectors: (string[] | null)[]; excludeSelectors: (string[] | null)[] }
): Prisma.ItemWhereInput {
  const lotRelation: Prisma.PurchaseLotWhereInput = {};
  if (scope.purchaseId) lotRelation.purchaseId = scope.purchaseId;
  if (scope.onlyOpenLots) lotRelation.status = "open";
  const and: Prisma.ItemWhereInput[] = [
    {
      collectionId,
      ...(scope.lotId ? { lotId: scope.lotId } : {}),
      ...(Object.keys(lotRelation).length > 0 ? { lot: lotRelation } : {}),
    },
  ];

  const withUnpriced = (
    sel: LotBulkSelector,
    ids: string[] | null | undefined
  ): Prisma.ItemWhereInput =>
    ids ? { AND: [selectorWhere(sel), { id: { in: ids } }] } : selectorWhere(sel);

  const named: Prisma.ItemWhereInput[] = [
    ...(scope.selectors ?? []).map((sel, i) => withUnpriced(sel, unpriced?.selectors[i])),
    ...(scope.itemIds?.length ? [{ id: { in: scope.itemIds } }] : []),
  ];
  if (named.length === 1) and.push(named[0]);
  else if (named.length > 1) and.push({ OR: named });

  if (scope.excludeSelectors?.length) {
    and.push({
      NOT: {
        OR: scope.excludeSelectors.map((sel, i) =>
          withUnpriced(sel, unpriced?.excludeSelectors[i])
        ),
      },
    });
  }
  if (scope.excludeItemIds?.length) and.push({ NOT: { id: { in: scope.excludeItemIds } } });
  return { AND: and };
}

/** Apply a bulk change to every copy matching a server-resolved {@link LotBulkScope} (#172).
 * Mirrors {@link bulkUpdateLotItems}'s change semantics but targets by scope instead of an id
 * list, so it is correct for lots with more copies than a single page. Returns the number of
 * copies in the scope. */
export async function bulkUpdateLotItemsScoped(
  ownerId: string,
  collectionId: string,
  scope: LotBulkScope,
  changes: LotBulkChanges
): Promise<BulkUpdateResult> {
  await assertCollectionOwner(ownerId, collectionId);
  if (!scope.lotId && !scope.purchaseId) {
    throw new Error("A lot or purchase must be given for a scoped bulk update.");
  }
  if (changes.deliveryState && !isDeliveryState(changes.deliveryState)) {
    throw new Error("Unknown delivery state.");
  }
  assertRefHasLocation(changes);
  if (isNoopBulk(changes)) return { count: 0, delivered: [], lotIds: [] };
  if (changes.locationId) await assertLocationAssignable(collectionId, changes.locationId);
  await assertVariantDictionaries(collectionId, changes);

  const where = await resolveLotBulkScope(collectionId, scope);
  // Counted per lot, and **before** the write: a scope ticked under a chip (`to sort`) stops
  // matching the copies the write has just sorted, so afterwards it would name no lot at all.
  const perLot = await prisma.item.groupBy({ by: ["lotId"], where, _count: { _all: true } });
  const count = perLot.reduce((sum, g) => sum + g._count._all, 0);
  if (count === 0) return { count: 0, delivered: [], lotIds: [] };
  // Scoped changes are the purchase screen's, so a move names the purchase (#2277).
  const purchaseId =
    scope.purchaseId ??
    (scope.lotId
      ? (await prisma.purchaseLot.findFirst({
          where: { id: scope.lotId, purchase: { collectionId } },
          select: { purchaseId: true },
        }))?.purchaseId
      : undefined);
  const delivered = await applyLotBulkChanges(
    collectionId,
    where,
    changes,
    await ownMoveSource(collectionId, { source: "purchase", sourceId: purchaseId ?? null })
  );
  return { count, delivered, lotIds: distinctLotIds(perLot) };
}

/** The scope as a fully-resolved `where`, including the one filter no column carries. */
async function resolveLotBulkScope(
  collectionId: string,
  scope: LotBulkScope
): Promise<Prisma.ItemWhereInput> {
  // `unpriced` is the one chip no column answers (#565): it is a derived valuation, so a container
  // carrying it is resolved to the ids that valuation selects — the same fallback the paged read
  // already makes under that chip — bounded by the container it belongs to, never the whole
  // collection.
  const target = lotBulkScopeWhere(collectionId, {
    lotId: scope.lotId,
    purchaseId: scope.purchaseId,
    onlyOpenLots: scope.onlyOpenLots,
  });
  const resolveOne = async (sel: LotBulkSelector): Promise<string[] | null> =>
    sel.filter === "unpriced"
      ? listUnpricedItemIds(collectionId, { AND: [target, selectorWhere(sel)] })
      : null;
  const unpriced = {
    selectors: await Promise.all((scope.selectors ?? []).map(resolveOne)),
    excludeSelectors: await Promise.all((scope.excludeSelectors ?? []).map(resolveOne)),
  };
  return lotBulkScopeWhere(collectionId, scope, unpriced);
}

/** How many copies a {@link LotBulkScope} holds (#571) — what the selection bar says it is about.
 *
 * The bar cannot count its own selection: a ticked issue group under a filter chip has no
 * client-side figure (the summaries count whole groups), and `unpriced` is a valuation rather than
 * a column. So the number shown and the number written are read from the same place, and cannot
 * drift apart. */
export async function countLotBulkScope(
  ownerId: string,
  collectionId: string,
  scope: LotBulkScope
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  if (!scope.lotId && !scope.purchaseId) return 0;
  return prisma.item.count({ where: await resolveLotBulkScope(collectionId, scope) });
}

/**
 * The copies a {@link LotBulkScope} names that already sit in `locationId`, tallied by the ref they
 * carry there (#1535) — what lets the Store dialog leave a copy already on the card out of what it
 * is *adding*, rather than counting it onto the card a second time.
 *
 * Read once per location, not per ref, for the reason the location's own ref usage is: the
 * selection holds as many refs as it has cards, so the whole tally is small and the dialog answers
 * any typed ref from it without a round trip per keystroke.
 *
 * A scope naming only `itemIds` — the single copy a row's own menu stores — is read by id inside
 * the collection, since it has no lot or order around it; everything else goes through the same
 * {@link resolveLotBulkScope} the write uses, so the copies counted are the copies written.
 */
export async function listLotBulkScopeRefs(
  ownerId: string,
  collectionId: string,
  scope: LotBulkScope,
  locationId: string
): Promise<LocationRefInUse[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const where: Prisma.ItemWhereInput | null =
    scope.lotId || scope.purchaseId
      ? await resolveLotBulkScope(collectionId, scope)
      : scope.itemIds?.length
        ? { collectionId, id: { in: scope.itemIds } }
        : null;
  if (!where) return [];
  const grouped = await prisma.item.groupBy({
    by: ["locationRef"],
    where: { AND: [where, { locationId, NOT: { locationRef: null } }] },
    _count: { id: true },
  });
  return foldLocationRefCounts(grouped.map((g) => ({ ref: g.locationRef, count: g._count.id })));
}
