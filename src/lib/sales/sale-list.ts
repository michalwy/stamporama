// The Sales list's read model (#3306, split out of `sales.ts`): the list row, its filters and
// search, counts, the sales waiting to be fulfilled, the platforms in use, and the sales the
// collector has yet to review or whose buyer has confirmed a choice. Reads only.

import "server-only";
import { searchTextFilter } from "../search-fields";
import { catalogVendorWhere } from "../catalog-search-scope";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { shipmentGoingBy } from "../sale-rules";
import { buyerPaidCurrencyOf } from "../sale-buyer-paid";
import { buildTrackingUrl } from "../tracking-rules";
import { SALES_WAITING_STATUSES } from "../dashboard-sales-rules";
import type { SaleToDo } from "../phone-sales-rules";
import { FRANKING_COST_SELECT, type FrankingCostRow } from "../sale-franking";
import { SALE_SUPPLY_COST_SELECT, type SaleSupplyCostRow } from "../sale-supplies";
import { readSaleApiReviewMark, type SaleApiReviewMark } from "../sale-review";
import {
  isSaleCancelled,
  isSaleStatus,
  packingCounts,
  packingMarks,
  SALE_CANCELLED,
  type SaleRecordStatus,
} from "../sale-status";
import { SALE_SEARCH_FIELD_KEYS, type SaleSearchField } from "../sale-search-fields";
import {
  PARCEL_IN_FORCE_SELECT,
  myShipping,
  num,
  parcelInForce,
  resolveBuyerHandling,
} from "./sale-core";

// ── List ──────────────────────────────────────────────────────────────────

export interface SaleListItem {
  id: string;
  /** The short per-collection sale number (#432) — what the quick-jump box takes after `s`. */
  saleNo: number;
  platformId: string;
  platformName: string;
  /** The buyer's name, or null when unknown/anonymous. */
  buyerName: string | null;
  /** External system's transaction / order number, or null. */
  externalRef: string | null;
  /** Link to the transaction on the marketplace (#292), or null. */
  transactionUrl: string | null;
  /** Fulfillment status (#191): ordered | paid | packed | sent | received — or `cancelled` (#2500). */
  status: string;
  /** Why the sale was cancelled (#2500), or null. */
  cancelReason: string | null;
  soldAt: Date;
  currency: string;
  /** Sold sets — on a cancelled sale (#2500), the sets it had sold, kept as its record. */
  lineCount: number;
  itemCount: number;
  /** How many of this sale's lines still name a set nobody has chosen (#697). A **flag shown on a
   *  list is shown on the thing's own screen too**, and it is read off the very column the detail's
   *  own per-line flag is, so the two can never disagree. Zero on every hand-recorded sale. */
  pendingSetChoiceCount: number;
  /** The collection base currency — `netProceeds` is expressed in it (#206). */
  baseCurrency: string;
  /** Sum of line sale prices (transaction currency) — on a cancelled sale (#2500), what the order it
   *  recorded was worth. */
  grossProceeds: string;
  /** Base-currency net (#206): (gross + buyer handling − commission) converted to base, minus my
   * shipping (already in base). For a single-currency collection this equals the old transaction-
   * currency net. Zero on a cancelled sale (#2500), which counts nowhere. */
  netProceeds: string;
  /** The *to review* marker (#1948): what the agent API recorded on this sale since the collector
   * last confirmed it, or null when nothing waits. The detail's {@link SaleDetail.apiReview} is read
   * off the same columns — a flag shown on a list is shown on the thing's own screen too. */
  apiReview: SaleApiReviewMark | null;
  /** The collector's note (#2379), or null — the row's note icon, its text the icon's hint. */
  note: string | null;
  /** The parcel's tracking number (#491), or null — the row's tracking chip (#3001). */
  trackingCode: string | null;
  /** The carrier in force's name, or null — named in the tracking chip's hint. */
  carrierName: string | null;
  /** The tracking link (#491), off the same carrier in force the sale's own screen reads
   *  ({@link parcelInForce}), or null when there is no number or no tracking address. */
  trackingUrl: string | null;
  /** Postage stamps stuck on its letter from stock (#3746): what deleting it asks about. */
  stampsStuckOn: number;
  createdAt: Date;
}

const SALE_LIST_SELECT = {
  id: true,
  saleNo: true,
  platformId: true,
  externalRef: true,
  transactionUrl: true,
  status: true,
  soldAt: true,
  currency: true,
  fxRateToBase: true,
  buyerHandling: true,
  buyerPaidTotal: true,
  buyerPaidCurrency: true,
  buyerPaidFxRateToBase: true,
  shippingCost: true,
  shippingCurrency: true,
  shippingFxRateToBase: true,
  commission: true,
  apiReviewAt: true,
  apiReviewCreated: true,
  apiReviewActions: true,
  note: true,
  createdAt: true,
  platform: { select: { name: true } },
  buyer: { select: { name: true } },
  lines: {
    select: { price: true, setChoicePending: true, _count: { select: { items: true } } },
  },
  franking: { select: FRANKING_COST_SELECT },
  supplyLines: SALE_SUPPLY_COST_SELECT,
  cancelReason: true,
  cancelledLines: { select: { price: true } },
  trackingCode: true,
  ...PARCEL_IN_FORCE_SELECT,
} as const;

/** A cancelled sale's row (#2500): its record of what it had sold, and no proceeds — it counts
 *  nowhere, so its amounts are not netted into a figure that would read as money made or lost. */
function toCancelledSaleListItem(
  row: Parameters<typeof toSaleListItem>[0],
  baseCurrency: string
): SaleListItem {
  return {
    id: row.id,
    saleNo: row.saleNo,
    platformId: row.platformId,
    platformName: row.platform.name,
    buyerName: row.buyer?.name ?? null,
    externalRef: row.externalRef,
    transactionUrl: row.transactionUrl,
    status: row.status,
    cancelReason: row.cancelReason,
    soldAt: row.soldAt,
    currency: row.currency,
    lineCount: row.cancelledLines.length,
    itemCount: 0,
    pendingSetChoiceCount: 0,
    baseCurrency,
    grossProceeds: row.cancelledLines.reduce((s, l) => s + Number(l.price), 0).toFixed(2),
    netProceeds: "0.00",
    apiReview: readSaleApiReviewMark(row),
    note: row.note,
    ...saleListTracking(row),
    stampsStuckOn: stampsStuckOn(row.franking),
    createdAt: row.createdAt,
  };
}

/** The postage stamps from stock on its letter (#3746). */
function stampsStuckOn(franking: { kind: string; lines: { quantity: number }[] } | null): number {
  return franking?.kind === "stock" ? franking.lines.reduce((sum, l) => sum + l.quantity, 0) : 0;
}

/** The list row's parcel fields (#3001): the number, and the link the sale's own screen draws. */
function saleListTracking(
  row: { trackingCode: string | null } & Parameters<typeof parcelInForce>[0]
): Pick<SaleListItem, "trackingCode" | "carrierName" | "trackingUrl"> {
  const { carrier } = parcelInForce(row);
  return {
    trackingCode: row.trackingCode,
    carrierName: carrier?.name ?? null,
    trackingUrl: buildTrackingUrl(carrier?.trackingUrlTemplate, row.trackingCode),
  };
}

function toSaleListItem(
  row: {
    id: string;
    saleNo: number;
    platformId: string;
    externalRef: string | null;
    transactionUrl: string | null;
    status: string;
    soldAt: Date;
    currency: string;
    fxRateToBase: Prisma.Decimal | null;
    buyerHandling: Prisma.Decimal | null;
    buyerPaidTotal: Prisma.Decimal | null;
    buyerPaidCurrency: string | null;
    buyerPaidFxRateToBase: Prisma.Decimal | null;
    shippingCost: Prisma.Decimal | null;
    shippingCurrency: string | null;
    shippingFxRateToBase: Prisma.Decimal | null;
    commission: Prisma.Decimal | null;
    apiReviewAt: Date | null;
    apiReviewCreated: boolean;
    apiReviewActions: string[];
    note: string | null;
    createdAt: Date;
    platform: { name: string };
    buyer: { name: string } | null;
    lines: { price: Prisma.Decimal; setChoicePending: boolean; _count: { items: number } }[];
    supplyLines: SaleSupplyCostRow[];
    franking: FrankingCostRow | null;
    cancelReason: string | null;
    cancelledLines: { price: Prisma.Decimal }[];
    trackingCode: string | null;
  } & Parameters<typeof parcelInForce>[0],
  baseCurrency: string
): SaleListItem {
  if (isSaleCancelled(row.status)) return toCancelledSaleListItem(row, baseCurrency);
  const gross = row.lines.reduce((s, l) => s + Number(l.price), 0);
  const { handling, shortfall } = resolveBuyerHandling(row, gross, baseCurrency);
  // Buyer-side net (transaction ccy) → base, then my shipping (already base). Rate defaults to 1
  // (base == transaction, or the rare unknown-rate window the detail flags separately).
  const buyerNetTx = gross + handling - shortfall - num(row.commission);
  const rate = row.fxRateToBase == null ? 1 : Number(row.fxRateToBase);
  const netBase = buyerNetTx * rate - myShipping(row, baseCurrency).totalBase;
  return {
    id: row.id,
    saleNo: row.saleNo,
    platformId: row.platformId,
    platformName: row.platform.name,
    buyerName: row.buyer?.name ?? null,
    externalRef: row.externalRef,
    transactionUrl: row.transactionUrl,
    status: row.status,
    cancelReason: null,
    soldAt: row.soldAt,
    currency: row.currency,
    lineCount: row.lines.length,
    itemCount: row.lines.reduce((s, l) => s + l._count.items, 0),
    pendingSetChoiceCount: row.lines.filter((l) => l.setChoicePending).length,
    baseCurrency,
    grossProceeds: gross.toFixed(2),
    netProceeds: netBase.toFixed(2),
    apiReview: readSaleApiReviewMark(row),
    note: row.note,
    ...saleListTracking(row),
    stampsStuckOn: stampsStuckOn(row.franking),
    createdAt: row.createdAt,
  };
}

export interface SaleListFilters {
  platformId?: string;
  /** One buyer (#1708) — what a contact page's sales figures open the list on. */
  buyerId?: string;
  /** Fulfillment statuses (#191) to narrow to, for the list's status chips (#392). OR-matched;
   * empty or absent means every status. The chips became mutually exclusive again in #972
   * (reversing #475), but the filter stays a **set**: a link or a remembered value written while
   * they were multi-select still reads back whole, on #735's reasoning for the offers list. */
  statuses?: SaleRecordStatus[];
  /** Free-text search over buyer name, platform name, external reference, and the stamp name /
   * catalog numbers of the copies sold on the sale (#193). Case-insensitive substring match. */
  search?: string;
  /** The fields `search` matches (#2243) — absent is every field. Only the Sales list's own box sends
   * it; the agent API's `list_sales` keeps searching them all. */
  searchFields?: readonly SaleSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
  /** The catalogues a catalogue number is searched in (#2529) — the collector's one shared choice.
   *  Absent is every one. */
  catalogScope?: readonly string[];
  /** Narrow to sales holding at least one line whose set nobody has chosen yet (#697). A **boolean
   * rather than a chip among the statuses**: it is not a place in the fulfilment lifecycle but a
   * decision outstanding *inside* a sale, and a sale can be waiting on it in any status. Absent is
   * every sale, chosen or not — this never narrows the default view. */
  setChoicePending?: boolean;
  /** Only sales carrying the *to review* marker (#1948) — written through the agent API and not yet
   * confirmed. A boolean on the `setChoicePending` reasoning: a sale can be waiting on it in any
   * status, so it combines with the status chips rather than being one of them. */
  toReview?: boolean;
  /** Sold on or after this day / on or before this day, both inclusive (#1949, the agent API's
   *  `list_sales`). Each is the start of its UTC day; the upper bound covers the whole of it. */
  soldFrom?: Date;
  soldTo?: Date;
  /** One sale by its short number (#432) — what `s12` means in the quick-jump box. */
  saleNo?: number;
  offset?: number;
  pageSize?: number;
}

export interface PaginatedSalesResult {
  items: SaleListItem[];
  nextCursor: string | null;
}

/** The `where` fragment for the sales-list free-text search (#193): buyer name, platform name, the
 * external reference, or any sold copy's stamp name / catalog number. Case-insensitive substring.
 * `fields` narrows it to the branches ticked beside the box (#2243); absent is every one. */
function saleSearchWhere(
  search: string,
  fields: readonly SaleSearchField[] = SALE_SEARCH_FIELD_KEYS,
  catalogScope?: readonly string[],
  exact?: boolean
): Prisma.SaleWhereInput {
  const s = search.trim();
  const ticked = new Set(fields);
  // Contained in a field, or — typed in double quotes (#2545) — equal to it.
  const contains = searchTextFilter(s, exact);
  const stampMatch: Prisma.StampWhereInput[] = [
    ...(ticked.has("stampName") ? [{ name: contains }] : []),
    // In the ticked catalogues only (#2529).
    ...(ticked.has("catalogNumber")
      ? [{ catalogNumbers: { some: { number: contains, ...catalogVendorWhere(null, catalogScope) } } }]
      : []),
  ];
  return {
    OR: [
      ...(ticked.has("orderNumber") ? [{ externalRef: contains }] : []),
      ...(ticked.has("platform") ? [{ platform: { name: contains } }] : []),
      ...(ticked.has("buyer") ? [{ buyer: { name: contains } }] : []),
      ...(stampMatch.length
        ? [{ lines: { some: { items: { some: { item: { stamp: { OR: stampMatch } } } } } } }]
        : []),
    ],
  };
}

/** The Sales list's filters as a `where` — one place, so a read that names a set of sales the way the
 * list does (the Dashboard's status groups, #1809) is that list's set and cannot drift from it. */
function saleListWhere(collectionId: string, filters: SaleListFilters): Prisma.SaleWhereInput {
  return {
    collectionId,
    ...(filters.platformId ? { platformId: filters.platformId } : {}),
    ...(filters.buyerId ? { buyerId: filters.buyerId } : {}),
    ...(filters.statuses?.length ? { status: { in: filters.statuses } } : {}),
    ...(filters.search ? saleSearchWhere(filters.search, filters.searchFields, filters.catalogScope, filters.searchExact)
      : {}),
    // One line is enough to put the sale on the list (#697): the collector is looking for parcels
    // that cannot be packed yet, and one undecided line stops the parcel.
    ...(filters.setChoicePending ? { lines: { some: { setChoicePending: true } } } : {}),
    // `apiReviewAt` is null exactly when there is no marker (#1948).
    ...(filters.toReview ? { apiReviewAt: { not: null } } : {}),
    ...(filters.soldFrom || filters.soldTo
      ? {
          soldAt: {
            ...(filters.soldFrom ? { gte: filters.soldFrom } : {}),
            ...(filters.soldTo ? { lt: new Date(filters.soldTo.getTime() + 24 * 60 * 60 * 1000) } : {}),
          },
        }
      : {}),
    ...(filters.saleNo !== undefined ? { saleNo: filters.saleNo } : {}),
  };
}

/** How many sales match the Sales list's filters — the agent API's `total` (#1949), counted over
 *  `saleListWhere` so it cannot disagree with the page it describes. */
export async function countSales(
  ownerId: string,
  collectionId: string,
  filters: SaleListFilters = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).sale.count({ where: saleListWhere(collectionId, filters) });
}

/**
 * Every sale still waiting on the collector — awaiting payment, to pack, to send — for the
 * Dashboard's Sales section (#1809; grouped by `dashboard-sales-rules.ts`) and the phone's sales to
 * do (#2007), which also reads what each sale's next step asks about: its parcel and its unpacked
 * copies, worked out as the sale screen works them out (`parcelInForce`, `shipmentGoingBy`).
 *
 * The set is the Sales list's own status filter (`saleListWhere`), so each group is exactly what its
 * link opens. Read whole rather than paged: these are the sales in flight, not the history, and a
 * group is sorted by how long each has sat in its status, which only the timeline knows.
 *
 * **When a sale entered its status** is the latest event *of that status* on its timeline (#191) —
 * every change appends one and a new sale starts with `ordered`'s — with the sale's creation as the
 * fallback for a timeline that has none.
 */
export async function listSalesAwaitingFulfilment(
  ownerId: string,
  collectionId: string
): Promise<SaleToDo[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).sale.findMany({
    where: saleListWhere(collectionId, { statuses: [...SALES_WAITING_STATUSES] }),
    select: {
      id: true,
      saleNo: true,
      status: true,
      currency: true,
      buyerHandling: true,
      buyerPaidTotal: true,
      buyerPaidCurrency: true,
      buyerPaidFxRateToBase: true,
      createdAt: true,
      platform: { select: { name: true } },
      buyer: { select: { name: true } },
      lines: { select: { price: true, items: { select: { packed: true, missingAt: true, damagedAt: true } } } },
      trackingCode: true,
      shippingOptionName: true,
      ...PARCEL_IN_FORCE_SELECT,
      // Only the waiting statuses' events: a sale in flight has a handful, and its own status's
      // latest is picked below — "the latest event of all" is ambiguous when two share an instant.
      statusEvents: {
        where: { status: { in: [...SALES_WAITING_STATUSES] } },
        select: { status: true, changedAt: true },
      },
    },
  });
  return rows.flatMap((row) => {
    if (!isSaleStatus(row.status)) return [];
    const gross = row.lines.reduce((s, l) => s + Number(l.price), 0);
    // What the buyer pays: the total where that is the anchor (#205), else the lines plus handling.
    const buyerTotal =
      row.buyerPaidTotal != null ? Number(row.buyerPaidTotal) : gross + num(row.buyerHandling);
    const entered = row.statusEvents
      .filter((e) => e.status === row.status)
      .reduce<Date | null>((max, e) => (max && max > e.changedAt ? max : e.changedAt), null);
    const parcel = parcelInForce(row);
    return [
      {
        id: row.id,
        saleNo: row.saleNo,
        status: row.status,
        buyerName: row.buyer?.name ?? null,
        platformName: row.platform.name,
        buyerTotal: buyerTotal.toFixed(2),
        // A total paid in another currency (#2888) is shown as it was paid.
        currency: row.buyerPaidTotal != null ? buyerPaidCurrencyOf(row) : row.currency,
        since: entered ?? row.createdAt,
        trackingCode: row.trackingCode,
        carrierId: parcel.carrier?.id ?? null,
        goingBy: shipmentGoingBy({
          sentAsDiffers: parcel.sentAsDiffers,
          sentAsServiceName: parcel.sentAs?.name ?? null,
          shippingOptionName: row.shippingOptionName,
        }),
        // A copy found missing (#3162) or damaged (#3718) is not one left to pack.
        unpackedItemCount: packingCounts(
          row.lines.flatMap((l) => l.items).map(packingMarks)
        ).unpacked,
      },
    ];
  });
}

/** Paginated sales list for the Sales screen (ADR-0013). Newest sale first; filters by platform.
 * Offset-paginated to feed the shared infinite scroll. */
export async function listSalesPaginated(
  ownerId: string,
  collectionId: string,
  filters: SaleListFilters = {}
): Promise<PaginatedSalesResult> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const rows = await collectionDb(collectionId).sale.findMany({
    where: saleListWhere(collectionId, filters),
    // The `id` comes last (#3600): sales equal in the rest have no place of their own, so two pages could
    // both show one, or neither.
    orderBy: [{ soldAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: pageSize + 1,
    skip: offset,
    select: SALE_LIST_SELECT,
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  return {
    items: page.map((row) => toSaleListItem(row, baseCurrency)),
    nextCursor: hasMore ? String(offset + pageSize) : null,
  };
}

/** Distinct platforms that currently have at least one sale, for the list-screen filter. Carries
 * each platform's locked currency (#196) as the offers list's own platform read does: the Record a
 * Sale dialog seeds its platform from the active filter (#464), and a pre-filled platform whose
 * currency is unknown falls back to an editable picker defaulting to the base currency. */
export async function listSalePlatforms(
  ownerId: string,
  collectionId: string
): Promise<{ id: string; name: string; platformCurrency: string | null }[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).sale.findMany({
    where: { collectionId },
    select: { platform: { select: { id: true, name: true, platformCurrency: true } } },
    distinct: ["platformId"],
    orderBy: { platform: { name: "asc" } },
  });
  return rows.map((r) => r.platform);
}

/** A sale waiting for review, as the Action items bell lists it (#1948). */
export interface SaleToReview {
  id: string;
  saleNo: number;
  platformName: string;
  buyerName: string | null;
  apiReview: SaleApiReviewMark;
}

/**
 * The sales carrying the *to review* marker, latest API write first, with how many there are — the
 * Action items bell's group (#1948). The set is the Sales list's own `toReview` filter
 * (`saleListWhere`), so the group's "see all" opens exactly the sales it counted.
 */
export async function salesToReview(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; sales: SaleToReview[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = saleListWhere(collectionId, { toReview: true });
  const [total, rows] = await Promise.all([
    collectionDb(collectionId).sale.count({ where }),
    collectionDb(collectionId).sale.findMany({
      where,
      orderBy: [{ apiReviewAt: "desc" }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        saleNo: true,
        apiReviewAt: true,
        apiReviewCreated: true,
        apiReviewActions: true,
        platform: { select: { name: true } },
        buyer: { select: { name: true } },
      },
    }),
  ]);
  return {
    total,
    sales: rows.flatMap((row) => {
      const apiReview = readSaleApiReviewMark(row);
      if (!apiReview) return [];
      return [
        {
          id: row.id,
          saleNo: row.saleNo,
          platformName: row.platform.name,
          buyerName: row.buyer?.name ?? null,
          apiReview,
        },
      ];
    }),
  };
}

/** A sale whose buyer confirmed the copy choice (#2910), as the Action items bell lists it. */
export interface SaleWithConfirmedChoice {
  id: string;
  saleNo: number;
  platformName: string;
  buyerName: string | null;
  confirmedAt: string;
}

/**
 * The sales whose buyer marked the copy choice as final (#2910) and that are not packed yet — the
 * seller's cue that the parcel can be packed without waiting for the link's expiry. Latest first,
 * with how many there are. A sale leaves the set once it is packed (or later, or cancelled) or once
 * the seller reopens the choice, which clears the confirmation.
 */
export async function salesWithConfirmedBuyerChoice(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; sales: SaleWithConfirmedChoice[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = {
    collectionId,
    status: { in: ["ordered", "paid"] },
    shareToken: { is: { choiceConfirmedAt: { not: null }, choiceLockedAt: { not: null } } },
  } satisfies Prisma.SaleWhereInput;
  const [total, rows] = await Promise.all([
    collectionDb(collectionId).sale.count({ where }),
    collectionDb(collectionId).sale.findMany({
      where,
      orderBy: [{ shareToken: { choiceConfirmedAt: "desc" } }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        saleNo: true,
        platform: { select: { name: true } },
        buyer: { select: { name: true } },
        shareToken: { select: { choiceConfirmedAt: true } },
      },
    }),
  ]);
  return {
    total,
    sales: rows.flatMap((row) =>
      row.shareToken?.choiceConfirmedAt
        ? [
            {
              id: row.id,
              saleNo: row.saleNo,
              platformName: row.platform.name,
              buyerName: row.buyer?.name ?? null,
              confirmedAt: row.shareToken.choiceConfirmedAt.toISOString(),
            },
          ]
        : []
    ),
  };
}

/** How many of a buyer's sales were cancelled (#2500) — the warning a new sale to them shows. */
export async function countBuyerCancelledSales(
  ownerId: string,
  collectionId: string,
  buyerId: string
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).sale.count({ where: { collectionId, buyerId, status: SALE_CANCELLED } });
}
