import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { COPY_CONDITION_WHERE } from "./condition-price-only";
import { resolvePurchaseContact } from "./contacts";
import { allocateEntityNumber } from "./platform/entity-numbers";
import {
  agreedAtOnTransition,
  canTransitionTrade,
  isTradeContentEditable,
  isTradeSide,
  isTradeStatus,
  TRADE_STATUS_LABEL,
  type TradeShippingStage,
  type TradeSide,
  type TradeStatus,
} from "./trade-rules";
import { assertContentEditable, assertSectionOwner, assertTradeOwner } from "./trade-access";
import { readShareAddress, type ShareAddress } from "./share-address";
import { tradeListingRefusal } from "./trade-reservations";
import { tradeClosingRefusal } from "./trade-realisation";
import { createTradePurchase } from "./trade-intake";
import {
  freezeTradeRates,
  freezeTradeValuations,
  readTradeGateBlockers,
  releaseTradeValuations,
} from "./trade-valuation";

/** The access guards live one module down (`trade-access.ts`), below both this module and the
 *  balancing engine that also asks them — see that file's header. Re-exported here because
 *  `trade-lines.ts` and the routes have always asked this module for them, and where a guard is
 *  defined is not their business. */
export { assertContentEditable, assertSectionOwner, assertTradeOwner };

// Server-side domain for trades (#646; ADR-0039): exchanges with another collector, their sections,
// and the lifecycle they move through. The vocabulary — statuses, transitions, sides, balance rules
// — lives in the pure `trade-rules.ts`; this module is the database half.
//
// What this module deliberately does **not** own: the lines themselves (#637 edits them), the
// valuations and verdicts (#638), the reservation of committed copies (#639), the partner's link
// (#640) and everything downstream of it. Each ships with the issue that reads it.
//
// All access is collection-owner-scoped and the checks live here, server-side.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** The section a trade is created with, so that `TradeLine.sectionId` always has somewhere to
 * point. Named for what it is rather than for what will go in it — the collector renames it the
 * moment the trade has a shape, and "Mint" pre-filled would be a guess about their material. */
export const DEFAULT_TRADE_SECTION_NAME = "Main";

export type TradeSortBy = "createdAt" | "tradeNo";

/** One section, with its balance override read as the unit it is written as. */
export interface TradeSectionData {
  id: string;
  name: string;
  position: number;
  /** Null on all four = this section inherits the trade's rule whole. See `resolveBalanceRule`. */
  balanceByValue: boolean | null;
  countTolerance: number | null;
  valueTolerancePct: number | null;
  ownValueWarnPct: number | null;
  /** The grade this section's imported rows fall back to (#645), or null where it states none. Not
   *  a default anywhere else: the hand-add dialogs ask, and an answer is what they are for. */
  defaultConditionId: string | null;
  /** Its name, so a screen can say which grade that is without a second lookup. */
  defaultConditionName: string | null;
  giveCount: number;
  receiveCount: number;
  /** Pieces on the receive side, which is not its line count — three lines can be thirty stamps. */
  receiveQuantity: number;
  /** The Colnect lists **this part** of the exchange is about (#645; re-parented in #680), both
   *  sides' — the import targets one `(section, side)`, so the link is filed where the stamps it
   *  produced went. Read with the section rather than behind a second fetch: they are four columns
   *  hanging off a row this query already has, and they are drawn on this very card. */
  colnectLists: TradeColnectListSummary[];
}

/** A trade with its sections, for the header dialog and the trade's own screen. */
export interface TradeData {
  id: string;
  collectionId: string;
  tradeNo: number;
  partnerId: string;
  partnerName: string;
  status: TradeStatus;
  currency: string;
  notes: string | null;
  sentAt: string | null;
  receivedAt: string | null;
  catalogVendorId: string | null;
  catalogVendorName: string | null;
  balanceByValue: boolean;
  countTolerance: number;
  valueTolerancePct: number;
  ownValueWarnPct: number;
  createdAt: Date;
  /** The partner's read-only link (#640), or null when the trade has none. Metadata only — the raw
   *  token exists for the one response that minted it. Here rather than behind a second fetch so the
   *  header can say a list is out there without the collector opening a dialog to find out. */
  share: TradeShareState | null;
  sections: TradeSectionData[];
}

/** One Colnect list as the trade screen and the partner's page draw it. The shape `trade-colnect-lists.ts`
 *  writes; restated here so `TradeData` does not drag a `server-only` module into the client bundle. */
export interface TradeColnectListSummary {
  id: string;
  url: string;
  label: string;
  side: TradeSide;
  position: number;
}

/** What the trade screen knows about its share link without asking `trade-share.ts` for it. The
 *  address included (#681): the link is a fact about this trade, and the screen that says one is out
 *  there is the screen that should be able to say **which**. */
export interface TradeShareState {
  address: ShareAddress;
  showValues: boolean;
  expiresAt: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/**
 * A row in the trades list.
 *
 * Both sides are counted, and separately, because that difference is the trade: ten cheap ones for
 * two good ones is a normal value trade, and a single total would hide exactly the fact a collector
 * opens this list to see. `receiveQuantity` is counted apart from `receiveCount` for the same
 * reason — three lines can be thirty stamps.
 */
export interface TradeListItem {
  id: string;
  tradeNo: number;
  partnerId: string;
  partnerName: string;
  status: TradeStatus;
  currency: string;
  /** `notes` and `catalogVendorId` are not drawn on the row: they are here because the edit dialog
   *  is opened from this list and would otherwise need a second fetch to fill two fields. */
  notes: string | null;
  sentAt: string | null;
  receivedAt: string | null;
  /** When the trade was agreed (#1813), or null — see `Trade.agreedAt`. */
  agreedAt: string | null;
  catalogVendorId: string | null;
  /** The vendor's abbreviation (`Mi`, `SW`) — what a row has room for and what a collector reads a
   *  catalog by. */
  catalogVendorName: string | null;
  balanceByValue: boolean;
  countTolerance: number;
  valueTolerancePct: number;
  ownValueWarnPct: number;
  sectionCount: number;
  giveCount: number;
  receiveCount: number;
  /** Pieces on the receive side — the sum of the lines' quantities, which is not their count. */
  receiveQuantity: number;
  /** **Partner has responded** — derived from feedback nobody has dealt with yet (#641), never a
   *  status (ADR-0039 §6). A boolean rather than a count: a row has room to say that there is
   *  something to read, and how much there is, is the trade's own screen's business. */
  hasPartnerFeedback: boolean;
  createdAt: Date;
}

export interface TradeListFilters {
  offset?: number;
  status?: TradeStatus;
  /** Any of these (#1710) — how a contact page's *open trades* opens the list. Combines with
   *  `status` by intersection, which nothing asks for; the screen sends one or the other. */
  statuses?: readonly TradeStatus[];
  partnerId?: string;
  /** Where an agreed trade's parcels stand (#1813) — how the dashboard's Trades groups open this
   *  list on exactly their set. Implies `agreed`, intersected with any status filter. */
  shipping?: TradeShippingStage;
  /** Narrows to one trade number, which is what the quick jump and the search box both produce. */
  tradeNo?: number;
  /** Case-insensitive match on the partner's name. */
  partnerSearch?: string;
  sortBy?: TradeSortBy;
  sortDir?: "asc" | "desc";
  pageSize?: number;
}

export interface PaginatedTradesResult {
  items: TradeListItem[];
  nextCursor: string | null;
}

export interface TradeCreateInput {
  // The partner may arrive as a picked id or as a typed name resolved (or created) on save, exactly
  // as a purchase's supplier does. Unlike a supplier it may not end up null: an exchange is with
  // somebody, and a trade with no partner is half a record.
  partnerId?: string | null;
  partnerName?: string | null;
  currency: string;
  notes?: string | null;
  /** The agreed catalog **vendor**, not one of its books — see `Trade.catalogVendorId`. */
  catalogVendorId?: string | null;
  balanceByValue?: boolean;
  countTolerance?: number;
  valueTolerancePct?: number;
  ownValueWarnPct?: number;
}

export type TradeUpdateInput = TradeCreateInput;

/** What a section states, or clears. `balanceByValue: null` clears all four — a section states its
 * own rule whole or inherits the trade's whole. */
export interface TradeSectionInput {
  name: string;
  /** The section's default grade (#645), or null to state none. Written on its own, beside the
   *  balance override rather than inside it — the two answer different questions and clearing one
   *  must not clear the other. */
  defaultConditionId?: string | null;
  balanceByValue?: boolean | null;
  countTolerance?: number | null;
  valueTolerancePct?: number | null;
  ownValueWarnPct?: number | null;
}

function decimal(value: number): Prisma.Decimal {
  return new Prisma.Decimal(value.toFixed(2));
}

function decimalToNumber(value: Prisma.Decimal | null): number | null {
  return value === null ? null : Number(value.toFixed(2));
}

function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function readStatus(value: string): TradeStatus {
  return isTradeStatus(value) ? value : "preparing";
}

/** The balancing terms as Prisma writes them, shared by create and update so the two cannot come to
 * disagree about a default. */
function balanceData(data: TradeCreateInput) {
  return {
    balanceByValue: data.balanceByValue ?? false,
    countTolerance: Math.max(0, Math.trunc(data.countTolerance ?? 0)),
    valueTolerancePct: decimal(Math.max(0, data.valueTolerancePct ?? 0)),
    ownValueWarnPct: decimal(Math.max(0, data.ownValueWarnPct ?? 25)),
  };
}

const SECTION_SELECT = {
  id: true,
  name: true,
  position: true,
  balanceByValue: true,
  countTolerance: true,
  valueTolerancePct: true,
  ownValueWarnPct: true,
  defaultConditionId: true,
  defaultCondition: { select: { name: true } },
  lines: { select: { side: true, quantity: true } },
  colnectLists: {
    select: { id: true, url: true, label: true, side: true, position: true },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  },
} satisfies Prisma.TradeSectionSelect;

function toSectionData(row: {
  id: string;
  name: string;
  position: number;
  balanceByValue: boolean | null;
  countTolerance: number | null;
  valueTolerancePct: Prisma.Decimal | null;
  ownValueWarnPct: Prisma.Decimal | null;
  defaultConditionId: string | null;
  defaultCondition: { name: string } | null;
  lines: { side: string; quantity: number }[];
  colnectLists: { id: string; url: string; label: string; side: string; position: number }[];
}): TradeSectionData {
  return {
    id: row.id,
    name: row.name,
    position: row.position,
    balanceByValue: row.balanceByValue,
    countTolerance: row.countTolerance,
    valueTolerancePct: decimalToNumber(row.valueTolerancePct),
    ownValueWarnPct: decimalToNumber(row.ownValueWarnPct),
    defaultConditionId: row.defaultConditionId,
    defaultConditionName: row.defaultCondition?.name ?? null,
    giveCount: row.lines.filter((l) => l.side === "give").length,
    receiveCount: row.lines.filter((l) => l.side === "receive").length,
    receiveQuantity: row.lines
      .filter((l) => l.side === "receive")
      .reduce((sum, l) => sum + l.quantity, 0),
    colnectLists: row.colnectLists.map((list) => ({
      id: list.id,
      url: list.url,
      label: list.label,
      // A row can only have been written through `trade-colnect-lists.ts`, so the column is always
      // one of the two; the fallback keeps the type honest rather than covering a reachable case.
      side: isTradeSide(list.side) ? list.side : "give",
      position: list.position,
    })),
  };
}

/**
 * The `where` behind the page and behind {@link countTrades}, so a count can never disagree with the
 * rows under it. Extracted for #712 rather than written a second time: `countItems`' own comment
 * says a count that disagrees with its rows is worse than no count, and two spellings of one filter
 * is how that happens.
 */
function buildTradeListWhere(
  collectionId: string,
  filters: TradeListFilters
): Prisma.TradeWhereInput {
  const and: Prisma.TradeWhereInput[] = [];
  if (filters.statuses?.length) and.push({ status: { in: [...filters.statuses] } });
  if (filters.shipping) and.push(shippingStageWhere(filters.shipping));
  return {
    collectionId,
    ...(filters.status ? { status: filters.status } : {}),
    ...(and.length ? { AND: and } : {}),
    ...(filters.partnerId ? { partnerId: filters.partnerId } : {}),
    ...(filters.tradeNo ? { tradeNo: filters.tradeNo } : {}),
    ...(filters.partnerSearch
      ? { partner: { name: { contains: filters.partnerSearch, mode: "insensitive" } } }
      : {}),
  };
}

/** {@link tradeShippingStage} as a `where` — the two must say the same thing, and
 *  `trades.test.ts` holds them to it. */
function shippingStageWhere(stage: TradeShippingStage): Prisma.TradeWhereInput {
  return stage === "to-send"
    ? { status: "agreed", sentAt: null }
    : { status: "agreed", sentAt: { not: null }, receivedAt: null };
}

/**
 * How many trades match, whatever a page holds (#712).
 *
 * Beside the read it belongs with, `countOffers`' move for #711, and over the very same `where`.
 * The screen does not use it — the trades list pages and says *load more* — while `/api/v1` states
 * the full `total` on every list (#706), which is what stops an agent answering about a slice as
 * though it had seen the whole thing.
 */
export async function countTrades(
  ownerId: string,
  collectionId: string,
  filters: TradeListFilters = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).trade.count({ where: buildTradeListWhere(collectionId, filters) });
}

/**
 * Paginated trades for a collection (offset-based, mirroring `listPurchasesPaginated`).
 *
 * Newest first by default: a trade is worked on for a few weeks and then filed, so the ones being
 * negotiated now are the ones the screen is opened for.
 */
export async function listTradesPaginated(
  ownerId: string,
  collectionId: string,
  filters: TradeListFilters = {}
): Promise<PaginatedTradesResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;
  const dir = filters.sortDir ?? "desc";
  const sortBy = filters.sortBy ?? "createdAt";
  const orderBy: Prisma.TradeOrderByWithRelationInput[] =
    sortBy === "tradeNo" ? [{ tradeNo: dir }] : [{ createdAt: dir }, { tradeNo: dir }];

  const rows = await collectionDb(collectionId).trade.findMany({
    where: buildTradeListWhere(collectionId, filters),
    orderBy,
    take: pageSize + 1,
    skip: offset,
    select: {
      id: true,
      tradeNo: true,
      partnerId: true,
      status: true,
      currency: true,
      notes: true,
      sentAt: true,
      receivedAt: true,
      agreedAt: true,
      catalogVendorId: true,
      balanceByValue: true,
      countTolerance: true,
      valueTolerancePct: true,
      ownValueWarnPct: true,
      createdAt: true,
      partner: { select: { name: true } },
      catalogVendor: { select: { abbreviation: true } },
      // Counted here rather than by five aggregate queries: a trade holds tens of lines, not
      // thousands, and the page is 50 rows — the same call `listPurchasesPaginated` makes for its
      // lot and expense totals.
      lines: { select: { side: true, quantity: true } },
      // One row is enough: the badge says *there is something to read*, and reading it is the trade
      // screen's job.
      feedback: { where: { resolvedAt: null }, select: { id: true }, take: 1 },
      _count: { select: { sections: true } },
    },
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;

  const items: TradeListItem[] = page.map((row) => ({
    id: row.id,
    tradeNo: row.tradeNo,
    partnerId: row.partnerId,
    partnerName: row.partner.name,
    status: readStatus(row.status),
    currency: row.currency,
    notes: row.notes,
    sentAt: isoOrNull(row.sentAt),
    receivedAt: isoOrNull(row.receivedAt),
    agreedAt: isoOrNull(row.agreedAt),
    catalogVendorId: row.catalogVendorId,
    catalogVendorName: row.catalogVendor?.abbreviation ?? null,
    balanceByValue: row.balanceByValue,
    countTolerance: row.countTolerance,
    valueTolerancePct: decimalToNumber(row.valueTolerancePct) ?? 0,
    ownValueWarnPct: decimalToNumber(row.ownValueWarnPct) ?? 0,
    sectionCount: row._count.sections,
    giveCount: row.lines.filter((l) => l.side === "give").length,
    receiveCount: row.lines.filter((l) => l.side === "receive").length,
    receiveQuantity: row.lines
      .filter((l) => l.side === "receive")
      .reduce((sum, l) => sum + l.quantity, 0),
    hasPartnerFeedback: row.feedback.length > 0,
    createdAt: row.createdAt,
  }));

  return { items, nextCursor: hasMore ? String(offset + pageSize) : null };
}

/** One trade with its sections. Returns `null` if not found / not owned. */
export async function getTrade(
  ownerId: string,
  collectionId: string,
  tradeId: string
): Promise<TradeData | null> {
  const row = await collectionDb(collectionId).trade.findUnique({
    where: { id: tradeId, collectionId },
    select: {
      id: true,
      collectionId: true,
      tradeNo: true,
      partnerId: true,
      status: true,
      currency: true,
      notes: true,
      sentAt: true,
      receivedAt: true,
      catalogVendorId: true,
      balanceByValue: true,
      countTolerance: true,
      valueTolerancePct: true,
      ownValueWarnPct: true,
      createdAt: true,
      collection: { select: { ownerId: true } },
      partner: { select: { name: true } },
      catalogVendor: { select: { abbreviation: true } },
      // Read here rather than through `trade-share.ts`: it is one nullable row hanging off the trade
      // this query already has, and importing that module — which reads the lines and values them —
      // for a handful of columns would be the tail wagging the dog. The sealed token comes with them
      // (#681) and is opened by the same pure resolver `trade-share.ts` uses, so the two screens
      // cannot come to disagree about whether an address can be shown.
      shareToken: {
        select: {
          tokenSealed: true,
          showValues: true,
          expiresAt: true,
          createdAt: true,
          lastUsedAt: true,
        },
      },
      sections: { select: SECTION_SELECT, orderBy: [{ position: "asc" }, { name: "asc" }] },
    },
  });
  if (!row || row.collection.ownerId !== ownerId) return null;

  return {
    id: row.id,
    collectionId: row.collectionId,
    tradeNo: row.tradeNo,
    partnerId: row.partnerId,
    partnerName: row.partner.name,
    status: readStatus(row.status),
    currency: row.currency,
    notes: row.notes,
    sentAt: isoOrNull(row.sentAt),
    receivedAt: isoOrNull(row.receivedAt),
    catalogVendorId: row.catalogVendorId,
    catalogVendorName: row.catalogVendor?.abbreviation ?? null,
    balanceByValue: row.balanceByValue,
    countTolerance: row.countTolerance,
    valueTolerancePct: decimalToNumber(row.valueTolerancePct) ?? 0,
    ownValueWarnPct: decimalToNumber(row.ownValueWarnPct) ?? 0,
    createdAt: row.createdAt,
    share: row.shareToken
      ? {
          address: readShareAddress(row.shareToken.tokenSealed),
          showValues: row.shareToken.showValues,
          expiresAt: isoOrNull(row.shareToken.expiresAt),
          createdAt: row.shareToken.createdAt.toISOString(),
          lastUsedAt: isoOrNull(row.shareToken.lastUsedAt),
        }
      : null,
    sections: row.sections.map(toSectionData),
  };
}

/** The agreed catalog vendor, verified to belong to this collection — a tampered or
 * cross-collection id is dropped rather than stored. */
async function resolveCatalogVendor(
  collectionId: string,
  catalogVendorId: string | null | undefined
): Promise<string | null> {
  const id = catalogVendorId?.trim();
  if (!id) return null;
  const found = await collectionDb(collectionId).catalogVendor.findFirst({
    where: { id, collectionId },
    select: { id: true },
  });
  return found?.id ?? null;
}

/**
 * Create a trade against an exchange partner.
 *
 * The partner is resolved (or created on the fly) exactly as a purchase's supplier is, carrying the
 * `exchangePartner` role — the same find-or-create the trading pickers use everywhere else, so a
 * partner typed here and one picked from Contacts are the same row.
 *
 * A trade is created **with one section**, because `TradeLine.sectionId` is required and a trade
 * with no sections is a trade nothing can be put into. One section is also the honest default: most
 * exchanges are one bag of stamps for another, and splitting mint from used is a decision the
 * collector makes when their material asks for it.
 */
export async function createTrade(
  ownerId: string,
  collectionId: string,
  data: TradeCreateInput
): Promise<TradeData> {
  await assertCollectionOwner(ownerId, collectionId);

  const currency = data.currency.trim();
  if (!currency) throw new Error("A trade currency is required.");

  const partnerId = await resolvePurchaseContact(collectionId, {
    id: data.partnerId,
    name: data.partnerName,
    role: "exchangePartner",
  });
  if (!partnerId) throw new Error("An exchange partner is required.");

  const catalogVendorId = await resolveCatalogVendor(collectionId, data.catalogVendorId);

  // In a transaction for the number's sake (#432): the counter bump, the trade and its first section
  // stand or fall together, or a failed create would burn a number or leave a sectionless trade.
  const created = await collectionDb(collectionId).$transaction(async (tx) =>
    tx.trade.create({
      data: {
        collectionId,
        tradeNo: await allocateEntityNumber(tx, collectionId, "trade"),
        partnerId,
        currency,
        notes: data.notes?.trim() || null,
        catalogVendorId,
        ...balanceData(data),
        sections: { create: [{ name: DEFAULT_TRADE_SECTION_NAME, position: 0 }] },
      },
      select: { id: true },
    })
  );

  return (await getTrade(ownerId, collectionId, created.id))!;
}

/**
 * Update a trade's header and its balancing terms.
 *
 * Its sections and lines are deliberately untouched here, and so is its status: a status change is a
 * transition with rules of its own (`setTradeStatus`), not a field on a form that can be typed past
 * a lock.
 */
export async function updateTrade(
  ownerId: string,
  collectionId: string,
  tradeId: string,
  data: TradeUpdateInput
): Promise<TradeData> {
  await assertTradeOwner(ownerId, collectionId, tradeId);

  const currency = data.currency.trim();
  if (!currency) throw new Error("A trade currency is required.");

  const partnerId = await resolvePurchaseContact(collectionId, {
    id: data.partnerId,
    name: data.partnerName,
    role: "exchangePartner",
  });
  if (!partnerId) throw new Error("An exchange partner is required.");

  const catalogVendorId = await resolveCatalogVendor(collectionId, data.catalogVendorId);

  await collectionDb(collectionId).trade.update({
    where: { id: tradeId, collectionId },
    data: {
      partnerId,
      currency,
      notes: data.notes?.trim() || null,
      catalogVendorId,
      ...balanceData(data),
    },
  });

  return (await getTrade(ownerId, collectionId, tradeId))!;
}

/**
 * Move a trade along its lifecycle.
 *
 * The transition table is the authority (`trade-rules.ts`), and an illegal move is refused by name
 * rather than silently ignored: "Cannot move a closed trade back to preparing" is something the
 * collector can act on, where a no-op looks like a broken button.
 *
 * Three of the transitions do more than write a column (#638), and all three are here rather than in
 * the engine because they are things that happen to a *trade* when its status changes:
 *
 *   - **Into `shared` or `agreed`**: the valuation gates. A trade may not be sent to a partner, nor
 *     agreed, while a line on either side has no value at all — a total resting on an unspoken zero
 *     is a total that lies. Re-run on every attempt rather than stamped once, so a line added while
 *     the trade was `shared` cannot slip through on a check that passed last week, and refused
 *     **by name** (#418's shape): "3 lines are unvalued" and nothing more sends the collector
 *     hunting through both sides of every section.
 *   - **Into `shared`**: the rates freeze. From here the trade's figures are read at the rates the
 *     two sides negotiated under, refreshable while the negotiation runs (`refreshTradeRates`).
 *   - **Into `agreed`**: both valuations freeze onto the lines, and back out of it they are
 *     released. One rule: what is editable is not frozen.
 *
 * And one more at `agreed` alone (#639): the give side is committed there, so a copy already live on
 * a marketplace is refused by name. See `trade-reservations.ts` — it is the mirror of the gate the
 * offer's own move to `active` runs, one collision refused from whichever end it is met at.
 *
 * And one at `closed` (#642): every line must have been answered for — sent, arrived, withdrawn or
 * never arrived. `trade-realisation.ts` refuses by name, with the same labeller the valuation gate
 * uses, because the verdicts are what #644 reads to decide what actually left and what arrived.
 *
 * And one thing `closed` *does* (#644): it turns the exchange into inventory. The incoming material
 * becomes a `Purchase` carrying `tradeId`, its lots priced at the cost basis of the copies that went
 * the other way — carried over, not recognised, so no revenue and no profit is invented at a moment
 * when no money moved. The outgoing side needs nothing written: a copy has left because a give line
 * of a closed trade names it. See `trade-intake.ts`.
 */
export async function setTradeStatus(
  ownerId: string,
  collectionId: string,
  tradeId: string,
  status: TradeStatus
): Promise<void> {
  const { status: from } = await assertTradeOwner(ownerId, collectionId, tradeId);
  if (from === status) return;
  if (!canTransitionTrade(from, status)) {
    throw new Error(
      `A ${TRADE_STATUS_LABEL[from].toLowerCase()} trade cannot become ${TRADE_STATUS_LABEL[
        status
      ].toLowerCase()}.`
    );
  }

  if (status === "shared" || status === "agreed") {
    const blockers = await readTradeGateBlockers(collectionId, tradeId);
    if (blockers.length > 0) {
      const verb = status === "shared" ? "shared with your partner" : "agreed";
      throw new Error(
        `This trade cannot be ${verb} yet. ${blockers.map((b) => b.message).join(" ")}`
      );
    }
  }

  // Agreeing is the moment the give side is committed (#639), so it is the moment a copy already up
  // on a marketplace has to be dealt with: promising a partner a stamp a stranger can buy in the
  // next minute is a promise the collector cannot keep. Refused by name, like every other refusal a
  // trade makes, and asked **only** at `agreed` — sharing a list is showing someone what you have,
  // not committing it, and the mirror of this gate on the offer's end refuses at `active` for the
  // same reason. Re-run on every attempt rather than stamped once: a copy listed the day after a
  // failed attempt must not slip through on a check that passed then.
  if (status === "agreed") {
    const refusal = await tradeListingRefusal(collectionId, tradeId);
    if (refusal) throw new Error(`This trade cannot be agreed yet. ${refusal}`);
  }

  // Closing is the moment the agreement stops being a plan and becomes a record (#642), so it is the
  // moment every line has to have been answered for: a trade closed with lines nobody ever said
  // anything about is a record that says nothing about the parcel, and #644 reads exactly these
  // verdicts to decide what actually left and what actually arrived. Named line by line, by the same
  // labeller the valuation gate names its lines with, and re-run on every attempt like the rest.
  if (status === "closed") {
    const refusal = await tradeClosingRefusal(collectionId, tradeId);
    if (refusal) throw new Error(`This trade cannot be closed yet. ${refusal}`);
  }

  // `agreedAt` (#1813) moves with the status in one write, so no read ever sees an agreed trade
  // without the moment it was agreed.
  // `closedAt` (#2547) the same way: `closed` is terminal, so it is stamped once and never cleared.
  const now = new Date();
  const agreedAt = agreedAtOnTransition(status, now);
  await collectionDb(collectionId).trade.update({
    where: { id: tradeId, collectionId },
    data: {
      status,
      ...(agreedAt !== undefined ? { agreedAt } : {}),
      ...(status === "closed" ? { closedAt: now } : {}),
    },
  });

  // After the write, so a trade that failed to move is never left carrying the new state's
  // snapshot. Each of the three is idempotent, and none of them is reached by a transition that
  // does not call for it.
  if (status === "shared") await freezeTradeRates(collectionId, tradeId);
  if (status === "agreed") await freezeTradeValuations(collectionId, tradeId);
  if (isTradeContentEditable(status)) await releaseTradeValuations(collectionId, tradeId);
  // Closing is the moment the material becomes inventory (#644). Idempotent like the three above: a
  // trade that already has its purchase keeps the one it has, so nothing about reaching `closed`
  // twice can grow a second parcel.
  if (status === "closed") await createTradePurchase(collectionId, tradeId);
}

/**
 * Record that a parcel went out, or that one arrived.
 *
 * Two independent timestamps, set in either order and clearable — which is the whole reason they are
 * not statuses. Not gated on the lifecycle either: a parcel that has already been posted is a fact,
 * and an app that refused to write it down would just be wrong.
 */
export async function setTradeShipping(
  ownerId: string,
  collectionId: string,
  tradeId: string,
  shipping: { sentAt?: Date | null; receivedAt?: Date | null }
): Promise<void> {
  await assertTradeOwner(ownerId, collectionId, tradeId);
  await collectionDb(collectionId).trade.update({
    where: { id: tradeId, collectionId },
    data: {
      ...(shipping.sentAt !== undefined ? { sentAt: shipping.sentAt } : {}),
      ...(shipping.receivedAt !== undefined ? { receivedAt: shipping.receivedAt } : {}),
    },
  });
}

/** Delete a trade with its sections and lines (cascade). The copies it named are untouched — a
 * `give` line is a promise about a copy, never a claim on it, and `onDelete: Restrict` runs the
 * other way (a copy cannot be deleted while a trade names it).
 *
 * A **closed** trade that turned into inventory is refused, by name (#644). `Purchase.tradeId` is
 * `Restrict`, and rightly: the order's lot prices are the cost basis of the copies this trade sent,
 * so a trade deleted out from under it would leave figures nothing on the screen could explain. The
 * order is deleted first, or the record is kept. */
export async function deleteTrade(
  ownerId: string,
  collectionId: string,
  tradeId: string
): Promise<void> {
  await assertTradeOwner(ownerId, collectionId, tradeId);
  const purchase = await collectionDb(collectionId).purchase.findUnique({
    where: { tradeId },
    select: { purchaseNo: true },
  });
  if (purchase) {
    throw new Error(
      `Closing this trade created order #${purchase.purchaseNo}, which holds what came in and is priced from what went out. Delete that order first, or keep the record.`
    );
  }
  await collectionDb(collectionId).trade.delete({ where: { id: tradeId, collectionId } });
}

// ── Sections ─────────────────────────────────────────────────────────────────────────────────────
//
// Managed here so the trade screen (#637) is a screen over rules that already exist. A section is a
// name and a balance rule; nothing is ever assigned to one automatically — mint separate from used
// is the motivating case and nothing about it needs a mechanism.

/** The override columns as Prisma writes them. Written and cleared **as a unit**: a section states
 * its own rule whole or inherits the trade's whole, so `balanceByValue: null` nulls all four. */
function sectionOverrideData(data: TradeSectionInput) {
  if (data.balanceByValue === null || data.balanceByValue === undefined) {
    return {
      balanceByValue: null,
      countTolerance: null,
      valueTolerancePct: null,
      ownValueWarnPct: null,
    };
  }
  return {
    balanceByValue: data.balanceByValue,
    countTolerance: Math.max(0, Math.trunc(data.countTolerance ?? 0)),
    valueTolerancePct: decimal(Math.max(0, data.valueTolerancePct ?? 0)),
    ownValueWarnPct:
      data.ownValueWarnPct === null || data.ownValueWarnPct === undefined
        ? null
        : decimal(Math.max(0, data.ownValueWarnPct)),
  };
}

/** The section's default grade, checked against the collection it will be read in — a condition from
 *  somewhere else would be a grade no line on this trade could ever be written in. Undefined leaves
 *  the column alone; null clears it. */
async function sectionConditionData(
  collectionId: string,
  data: TradeSectionInput
): Promise<{ defaultConditionId?: string | null }> {
  if (data.defaultConditionId === undefined) return {};
  const id = data.defaultConditionId?.trim() ?? "";
  if (!id) return { defaultConditionId: null };
  const condition = await collectionDb(collectionId).stampCondition.findFirst({
    where: { id, collectionId, ...COPY_CONDITION_WHERE },
    select: { id: true },
  });
  if (!condition) throw new Error("That condition is not in this collection.");
  return { defaultConditionId: condition.id };
}

/** Add a section, appended after the existing ones. */
export async function createTradeSection(
  ownerId: string,
  collectionId: string,
  tradeId: string,
  data: TradeSectionInput
): Promise<TradeSectionData> {
  const { status } = await assertTradeOwner(ownerId, collectionId, tradeId);
  assertContentEditable(status);

  const name = data.name.trim();
  if (!name) throw new Error("A section name is required.");
  const condition = await sectionConditionData(collectionId, data);

  const last = await collectionDb(collectionId).tradeSection.findFirst({
    where: { tradeId },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  const created = await collectionDb(collectionId).tradeSection.create({
    data: {
      tradeId,
      name,
      position: (last?.position ?? -1) + 1,
      ...sectionOverrideData(data),
      ...condition,
    },
    select: SECTION_SELECT,
  });
  return toSectionData(created);
}

/** Rename a section and/or restate its balance rule. */
export async function updateTradeSection(
  ownerId: string,
  collectionId: string,
  sectionId: string,
  data: TradeSectionInput
): Promise<TradeSectionData> {
  const { status } = await assertSectionOwner(ownerId, collectionId, sectionId);
  assertContentEditable(status);

  const name = data.name.trim();
  if (!name) throw new Error("A section name is required.");
  const condition = await sectionConditionData(collectionId, data);

  const updated = await collectionDb(collectionId).tradeSection.update({
    where: { id: sectionId },
    data: { name, ...sectionOverrideData(data), ...condition },
    select: SECTION_SELECT,
  });
  return toSectionData(updated);
}

/**
 * Rename a section, touching **nothing else** (#637).
 *
 * Separate from `updateTradeSection` because that one writes the balance override as a unit — which
 * is right when the rule is what is being edited, and wrong when a name is being corrected in place:
 * a rename would have to restate all four columns to keep them, and a caller that forgot one would
 * silently drop a section's own rule.
 */
export async function renameTradeSection(
  ownerId: string,
  collectionId: string,
  sectionId: string,
  name: string
): Promise<void> {
  const { status } = await assertSectionOwner(ownerId, collectionId, sectionId);
  assertContentEditable(status);
  const trimmed = name.trim();
  if (!trimmed) throw new Error("A section name is required.");
  await collectionDb(collectionId).tradeSection.update({ where: { id: sectionId }, data: { name: trimmed } });
}

/** Hand-ordered sections, dragged rather than typed. Ids not belonging to the trade are ignored. */
export async function reorderTradeSections(
  ownerId: string,
  collectionId: string,
  tradeId: string,
  orderedIds: string[]
): Promise<void> {
  const { status } = await assertTradeOwner(ownerId, collectionId, tradeId);
  assertContentEditable(status);

  const own = await collectionDb(collectionId).tradeSection.findMany({
    where: { tradeId },
    select: { id: true },
  });
  const ownIds = new Set(own.map((s) => s.id));
  const ordered = orderedIds.filter((id) => ownIds.has(id));

  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [index, id] of ordered.entries()) {
      await tx.tradeSection.update({ where: { id }, data: { position: index } });
    }
  });
}

/**
 * Delete a section.
 *
 * Only when it is empty — moving lines somewhere by implication is exactly the kind of silent
 * reshuffle a trade both sides are reading must never do — and never the last one, because
 * `TradeLine.sectionId` is required and a sectionless trade is a trade nothing can be put into.
 */
export async function deleteTradeSection(
  ownerId: string,
  collectionId: string,
  sectionId: string
): Promise<void> {
  const { tradeId, status } = await assertSectionOwner(ownerId, collectionId, sectionId);
  assertContentEditable(status);

  const lineCount = await collectionDb(collectionId).tradeLine.count({ where: { sectionId } });
  if (lineCount > 0) {
    throw new Error("Only an empty section can be deleted. Move or remove its lines first.");
  }

  const sectionCount = await collectionDb(collectionId).tradeSection.count({ where: { tradeId } });
  if (sectionCount <= 1) {
    throw new Error("A trade keeps at least one section. Rename this one instead.");
  }

  await collectionDb(collectionId).tradeSection.delete({ where: { id: sectionId } });
}
