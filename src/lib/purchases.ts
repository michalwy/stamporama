import "server-only";
import { lotCostInputs } from "./cost-basis";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "./collection-owner";
import { collectionDb } from "./db-handles";
import { getOrFetchRate } from "./exchange-rates";
import { resolvePurchaseContact } from "./contacts";
import { resolvePlatform } from "./platforms";
import { allocateEntityNumber } from "./platform/entity-numbers";
import { realizedProceedsForItems } from "./sales/sale-profit";
import { loadCostEstimates } from "./cost-estimates";
import { summarizePurchaseReturn, type PurchaseReturn, type ReturnBasis } from "./purchase-return";
import {
  collectScanStorageRefs,
  deleteScanStorageRefs,
  OPEN_TILE_STATES,
  UNCUT_SHEET_WHERE,
} from "./scan-sheets";
import { scanUploadsOf, tryRemoveParts } from "./scan-upload-parts";
import { addPurchasePhotos, deletePhotoStorageRefs, purchasePhotoStorageRefs } from "./photos";
import { roundAmount } from "./decimal-input";
import {
  INTAKE_PARTY_NONE,
  intakeDocumentType,
  isOpeningBalance,
  normalizeOpeningBalanceTitle,
  type IntakeDocumentType,
  type PurchaseKind,
} from "./purchase-kind";
import { isPurchaseStatus, statusChangeStamp, type PurchaseStatus } from "./purchase-status";
import { assertLotCheckOpen, giveLotCheckToPurchase } from "./purchase-lot-check";
import { settleSupplies } from "./supply-settlement";
import { normalizePurchaseNote } from "./purchase-note";
import type { PhonePurchaseInput } from "./phone-purchase-rules";
import { logError } from "./platform/server-log";
import { NotFoundError } from "./platform/not-found";
import type { FrankingStamp } from "./franking-rules";
import { takePurchasePostageOutTx } from "./purchase-postage";

// Server-side domain logic for purchase records (ADR-0009, #120). A `Purchase` is one
// acquisition event: an optional supplier (`Contact`), a date, a single transaction
// currency, a shared shipping cost, and a physical delivery status. Its priced lines
// are `PurchaseLot`s (inventory) and `PurchaseExpense`s (non-inventory). This module
// owns CRUD only; lot close / item resolution and cost allocation are #121/#122 and
// live elsewhere (see `purchase-allocation.ts`).
//
// A `Purchase` row is also the **opening balance** (#1323, ADR-0054): the same document with a
// `kind` of `opening_balance`, a required free `title`, and none of a purchase's own fields — no
// supplier, platform or shipping, and no delivery status of its own (stored `arrived`, since its
// copies are in hand from the start, and `completed` once marked finished — #1461). The kind is fixed
// at creation.
//
// All access is collection-owner-scoped; the checks live here, server-side.

/** Assert that a purchase is this collection's, and the collection the caller's. Returns the
 * base currency so mutations can (re)freeze the FX rate, and the document's kind, which decides
 * which header fields it has (#1323). */
async function assertPurchaseOwner(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<{ baseCurrency: string; kind: string; status: string }> {
  const purchase = await collectionDb(collectionId).purchase.findUnique({
    where: { id: purchaseId, collectionId },
    select: {
      kind: true,
      status: true,
      collection: { select: { ownerId: true, baseCurrency: true } },
    },
  });
  if (!purchase || purchase.collection.ownerId !== ownerId) {
    throw new NotFoundError("Purchase not found or access denied.");
  }
  return {
    baseCurrency: purchase.collection.baseCurrency,
    kind: purchase.kind,
    status: purchase.status,
  };
}

/** Physical delivery status of the whole shipment (ADR-0009 §1) — vocabulary in the pure
 * `purchase-status.ts`, re-exported for the callers that always imported it from here. */
export type { PurchaseStatus };

/** `statusChangedAt` (#1810) is the dashboard's order — how long a document has been in its state —
 *  and is offered by no list toolbar or route. */
export type PurchaseSortBy = "purchasedAt" | "createdAt" | "statusChangedAt" | "toCompleteSince";

/** A priced inventory line. Intake `status` is managed by the close flow (#121); the
 * CRUD dialog only reads/writes the price and never opens the lifecycle here. */
export interface PurchaseLotData {
  id: string;
  /** Null only on an opening balance's lot without an opening value (#1323). */
  price: string | null;
  status: string;
}

/** A priced non-inventory line: a label and a price. */
export interface PurchaseExpenseData {
  id: string;
  label: string;
  price: string;
}

/** A packing-supply line of an order (#1897) — one batch in the supply's stock. */
export interface PurchaseSupplyLineData {
  id: string;
  supplyId: string;
  supplyName: string;
  quantity: number;
  /** Line price, transaction currency (2 dp); the opening value on an opening balance. */
  price: string;
  /** The line's share of the order's shipping, transaction currency (2 dp). */
  shippingShare: string;
  /** One unit's cost — (price + share) ÷ quantity — transaction currency, to 4 dp. */
  unitCost: string;
}

/** Postage stamps for franking bought on an order (#3753) — one batch in their kind's stock. */
export interface PurchasePostageLineData {
  id: string;
  /** The kind; null for one that is no longer there. */
  stamp: FrankingStamp | null;
  quantity: number;
  /** For all of them, transaction currency (2 dp); the opening value on an opening balance. */
  price: string;
  shippingShare: string;
  /** What one cost, with its share of the shipping, transaction currency, to 4 dp. */
  unitCost: string;
  /** Of them, on letters. */
  onLetters: number;
  /** Of them, on hand. */
  left: number;
}

/** Full purchase, with its lines, for the edit dialog. */
export interface PurchaseData {
  id: string;
  collectionId: string;
  kind: PurchaseKind;
  /** The opening balance's title (#1323); null on a purchase. */
  title: string | null;
  contactId: string | null;
  contactName: string | null;
  platformId: string | null;
  platformName: string | null;
  purchasedAt: string;
  currency: string;
  fxRateToBase: string | null;
  shippingCost: string | null;
  status: string;
  createdAt: Date;
  lots: PurchaseLotData[];
  expenses: PurchaseExpenseData[];
}

/** A row in the Intake documents list. `total` is lots + expenses + packing supplies + shipping,
 * in the transaction currency (2 dp). */
export interface PurchaseListItem {
  id: string;
  kind: PurchaseKind;
  /** Which of the list's three types the row is filed under (#1323) — a trade order is a purchase
   *  with a trade behind it. */
  type: IntakeDocumentType;
  /** The opening balance's title (#1323); null on a purchase. */
  title: string | null;
  /** The short per-collection purchase number (#432) — what the quick-jump box takes after `p`. */
  purchaseNo: number;
  contactId: string | null;
  contactName: string | null;
  platformId: string | null;
  platformName: string | null;
  purchasedAt: string;
  currency: string;
  status: string;
  shippingCost: string | null;
  lotCount: number;
  /** Every copy filed on the document's lots (#2125), whatever has happened to it since — sold,
   *  traded and written-off ones included, since this is where they came in. A piece with several
   *  stamps is one copy; a scan tile not yet identified is none. */
  copyCount: number;
  expenseCount: number;
  /** On an opening balance, the sum of the lots' opening values, and **null when no lot carries
   *  one** — never `0.00` (#1184). Always set on a purchase. */
  total: string | null;
  /** Lots with no opening value — only ever above zero on an opening balance (#1323). */
  unvaluedLotCount: number;
  /** When {@link status} last changed, ISO (#1810) — the dashboard's *how long in this state*. */
  statusChangedAt: string;
  /** Started on the phone and not yet *Done at the desk* (#2006): when the phone started it, ISO,
   *  else null. The row's mark *started on the phone — to complete*. */
  toCompleteSince: string | null;
  /** The document's note (#2378), else null — the row's note icon, its text the tooltip. */
  note: string | null;
  /** Scan tiles still to be identified (#2582): waiting or parked — a parked tile is set aside, not
   *  decided. Identified and discarded tiles are done. Tiles, not stamps: a block or a cover on one
   *  tile is one. The row's *N to identify*, whatever the filter. */
  tilesToIdentify: number;
  /** Scans nothing has been cut from yet (#2582) — the cards' *Review the cut*, the dashboard's
   *  *Scans to cut*. The row's *N scans to cut*. */
  scansToCut: number;
}

export interface PurchaseListFilters {
  offset?: number;
  /** The document type (#1323). */
  type?: IntakeDocumentType;
  /** Status. A delivery status narrows to purchases (an opening balance has none); *Completed* is
   *  the one an opening balance shares, so it answers for both kinds (#1461). */
  status?: PurchaseStatus;
  /** Several statuses, any of them (#1708) — the list's link from a contact page names *Preparing*
   *  and *In transit* together. ANDed with {@link status} where both are given. */
  statuses?: PurchaseStatus[];
  /** Documents in hand and not yet marked completed, **of both kinds** (#1810): an arrived purchase,
   *  and an opening balance still in progress — both stored `arrived`. Unlike {@link status}
   *  `arrived`, which is a delivery status and so a purchase's own (#1323). The dashboard's filter;
   *  no toolbar offers it. */
  inProgress?: boolean;
  /** Documents with at least one lot still open — cost not yet frozen (#1810). The dashboard's
   *  filter; no toolbar offers it. */
  withOpenLots?: boolean;
  /** Started on the phone and not yet *Done at the desk* (#2006) when true; every other document
   *  when false. The dashboard's filter; no toolbar offers it. */
  toComplete?: boolean;
  /** Documents holding work waiting for identification (#2582): a tile still to identify (parked
   *  ones included) or a scan not yet cut. **Whatever the document's status** — a completed one with
   *  a tile left is listed too, so nothing is forgotten. The list's *To identify*. */
  toIdentify?: boolean;
  contactId?: string;
  /** Platforms (#1392), any of them — {@link INTAKE_PARTY_NONE} for documents recorded without one,
   *  which includes every opening balance. Empty or absent is no filter. */
  platformIds?: string[];
  /** Suppliers (#1392), on the same terms as {@link platformIds}. */
  supplierIds?: string[];
  /** One document kind (#1390) — the agent API reads purchases and never an opening balance. */
  kind?: PurchaseKind;
  /** Inclusive bounds on the purchase date, `yyyy-mm-dd` (#1390). */
  purchasedFrom?: string;
  purchasedTo?: string;
  /** One document by its short number (#432, #1390). */
  purchaseNo?: number;
  sortBy?: PurchaseSortBy;
  sortDir?: "asc" | "desc";
  pageSize?: number;
}

export interface PaginatedPurchasesResult {
  items: PurchaseListItem[];
  nextCursor: string | null;
}

/** A lot line coming from the dialog (id present ⇒ update existing, absent ⇒ create). */
export interface PurchaseLotInput {
  id?: string;
  price: number;
}

/** An expense line from the dialog. */
export interface PurchaseExpenseInput {
  id?: string;
  label: string;
  price: number;
}

export interface PurchaseCreateInput {
  /** Which document to create (#1323); a purchase when omitted. Fixed once created. */
  kind?: PurchaseKind;
  /** The opening balance's title — required there, ignored on a purchase. */
  title?: string | null;
  // Supplier / platform may arrive as a picked id, or as a typed name that is resolved to
  // an existing contact or created on save (#120). When both are present the id wins.
  contactId?: string | null;
  contactName?: string | null;
  platformId?: string | null;
  platformName?: string | null;
  purchasedAt: string;
  currency: string;
  shippingCost?: number | null;
  status?: PurchaseStatus;
  // No line items here. Both inventory lots and non-inventory expenses are the order's
  // line items and are managed during lot intake (#121); the purchase dialog only captures
  // the header and the shared shipping cost.
}

export type PurchaseUpdateInput = PurchaseCreateInput;

function toDate(iso: string): Date {
  // `purchasedAt` is a DATE column; parse the yyyy-mm-dd form at UTC midnight so the
  // stored day matches what the user picked regardless of server timezone.
  const d = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) throw new Error("Invalid purchase date.");
  return d;
}

function dateToIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function normalizeStatus(status: PurchaseStatus | undefined): PurchaseStatus {
  if (isPurchaseStatus(status)) return status;
  return "preparing";
}

/** Freeze the base-currency FX rate for a purchase (ADR-0009 §4). Best-effort: a
 * lookup/network failure with no cached rate yields `null` (stored as unknown) rather
 * than blocking the save — the rate can be backfilled by the close flow later. */
async function freezeFxRate(
  collectionId: string,
  currency: string,
  baseCurrency: string
): Promise<Prisma.Decimal | null> {
  if (currency === baseCurrency) return null;
  try {
    const { rate } = await getOrFetchRate(collectionId, currency, baseCurrency);
    return new Prisma.Decimal(rate);
  } catch {
    return null;
  }
}

function money(n: number): Prisma.Decimal {
  return new Prisma.Decimal(roundAmount(n));
}

/** Paginated purchases for a collection (offset-based, mirroring `listItemsPaginated`).
 * Newest purchase date first by default. */
export async function listPurchasesPaginated(
  ownerId: string,
  collectionId: string,
  filters: PurchaseListFilters = {}
): Promise<PaginatedPurchasesResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;
  const dir = filters.sortDir ?? "desc";
  const sortBy = filters.sortBy ?? "purchasedAt";
  // The `id` comes last in every sort (#3600): purchases equal in the rest have no place of their own,
  // so two pages could both show one, or neither.
  const orderBy: Prisma.PurchaseOrderByWithRelationInput[] =
    sortBy === "createdAt"
      ? [{ createdAt: dir }, { id: dir }]
      : sortBy === "statusChangedAt"
        ? [{ statusChangedAt: dir }, { createdAt: dir }, { id: dir }]
        : sortBy === "toCompleteSince"
          ? [{ toCompleteSince: dir }, { createdAt: dir }, { id: dir }]
          : [{ purchasedAt: dir }, { createdAt: dir }, { id: dir }];

  const rows = await collectionDb(collectionId).purchase.findMany({
    where: buildPurchaseListWhere(collectionId, filters),
    orderBy,
    take: pageSize + 1,
    skip: offset,
    select: {
      id: true,
      kind: true,
      title: true,
      tradeId: true,
      purchaseNo: true,
      contactId: true,
      platformId: true,
      purchasedAt: true,
      currency: true,
      status: true,
      statusChangedAt: true,
      toCompleteSince: true,
      note: true,
      shippingCost: true,
      contact: { select: { name: true } },
      platform: { select: { name: true } },
      lots: { select: { price: true, _count: { select: { items: true } } } },
      expenses: { select: { price: true } },
      supplyLines: { select: { price: true } },
      postageLines: { select: { price: true } },
      _count: {
        select: {
          scanTiles: { where: OPEN_TILE_WHERE },
          scanSheets: { where: UNCUT_SHEET_WHERE },
        },
      },
    },
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;

  const items: PurchaseListItem[] = page.map((row) => {
    // A purchase's packing supplies (#1897) and postage stamps (#3753) were paid for and count in its total; an opening
    // balance's total stays the opening value of its lots, which its own screen leads with.
    const stockLines = isOpeningBalance(row) ? [] : [...row.supplyLines, ...row.postageLines];
    const valued = [...row.lots, ...row.expenses, ...stockLines].flatMap((l) =>
      l.price == null ? [] : [l.price]
    );
    const linesTotal = valued.reduce((sum, price) => sum.add(price), new Prisma.Decimal(0));
    const total = row.shippingCost ? linesTotal.add(row.shippingCost) : linesTotal;
    const kind = row.kind as PurchaseKind;
    return {
      id: row.id,
      kind,
      type: intakeDocumentType(row),
      title: row.title,
      purchaseNo: row.purchaseNo,
      contactId: row.contactId,
      contactName: row.contact?.name ?? null,
      platformId: row.platformId,
      platformName: row.platform?.name ?? null,
      purchasedAt: dateToIso(row.purchasedAt),
      currency: row.currency,
      status: row.status,
      shippingCost: row.shippingCost?.toFixed(2) ?? null,
      lotCount: row.lots.length,
      copyCount: row.lots.reduce((sum, lot) => sum + lot._count.items, 0),
      expenseCount: row.expenses.length,
      // No value at all is said as such rather than summed to nothing (#1184).
      total: isOpeningBalance(row) && valued.length === 0 ? null : total.toFixed(2),
      unvaluedLotCount: row.lots.filter((l) => l.price == null).length,
      statusChangedAt: row.statusChangedAt.toISOString(),
      toCompleteSince: row.toCompleteSince?.toISOString() ?? null,
      note: row.note,
      tilesToIdentify: row._count.scanTiles,
      scansToCut: row._count.scanSheets,
    };
  });

  const nextCursor = hasMore ? String(offset + pageSize) : null;
  return { items, nextCursor };
}

/**
 * The `where` behind the list, shared with {@link countPurchases} so a page and its total cannot
 * narrow differently (#1390 — `countTrades`' reason, #712).
 */
function buildPurchaseListWhere(
  collectionId: string,
  filters: PurchaseListFilters
): Prisma.PurchaseWhereInput {
  const purchasedAt =
    filters.purchasedFrom || filters.purchasedTo
      ? {
          ...(filters.purchasedFrom ? { gte: toDate(filters.purchasedFrom) } : {}),
          ...(filters.purchasedTo ? { lte: toDate(filters.purchasedTo) } : {}),
        }
      : undefined;
  return {
    collectionId,
    AND: [
      filters.type ? documentTypeWhere(filters.type) : {},
      filters.status ? statusWhere(filters.status) : {},
      filters.statuses?.length ? { OR: filters.statuses.map(statusWhere) } : {},
      filters.kind ? { kind: filters.kind } : {},
      filters.inProgress ? { status: "arrived" satisfies PurchaseStatus } : {},
      filters.withOpenLots ? { lots: { some: { status: "open" } } } : {},
      filters.toComplete === undefined
        ? {}
        : { toCompleteSince: filters.toComplete ? { not: null } : null },
      filters.toIdentify ? TO_IDENTIFY_WHERE : {},
      partyWhere("platformId", filters.platformIds),
      partyWhere("contactId", filters.supplierIds),
    ],
    ...(filters.contactId ? { contactId: filters.contactId } : {}),
    ...(purchasedAt ? { purchasedAt } : {}),
    ...(filters.purchaseNo !== undefined ? { purchaseNo: filters.purchaseNo } : {}),
  };
}

/** A tile still to be identified (#2582) — the states identification can still work from. */
const OPEN_TILE_WHERE = { state: { in: [...OPEN_TILE_STATES] } } satisfies Prisma.ScanTileWhereInput;

/**
 * *To identify* (#2582): a tile still to identify, or a scan not yet cut into tiles — the same two
 * readings the row's figures count, so a document is listed exactly when it shows one of them.
 */
const TO_IDENTIFY_WHERE = {
  OR: [{ scanTiles: { some: OPEN_TILE_WHERE } }, { scanSheets: { some: UNCUT_SHEET_WHERE } }],
} satisfies Prisma.PurchaseWhereInput;

/**
 * One platform or supplier filter (#1392): the named ones, or no party at all where
 * {@link INTAKE_PARTY_NONE} is ticked — the two ORed, since `null` is never a member of an `in`
 * (the Copies list's format and certificate filters, #343/#428). Nothing ticked is no filter.
 *
 * An opening balance stores both columns as `null` whatever its form sent (`resolveHeader`), so it
 * answers *none* and never a named party, which is what the issue asks for without a word here
 * about kinds.
 */
/**
 * The status filter. A delivery status is a purchase's own: an opening balance is stored `arrived`
 * and shows no status, so it must not answer the *Arrived* chip (#1323). *Completed* is the
 * exception — an opening balance is marked completed exactly as a purchase is, and the one filter
 * finds every finished document of both kinds (#1461).
 */
function statusWhere(status: PurchaseStatus): Prisma.PurchaseWhereInput {
  return status === "completed" ? { status } : { status, kind: "purchase" };
}

function partyWhere(
  field: "platformId" | "contactId",
  ids: readonly string[] | undefined
): Prisma.PurchaseWhereInput {
  if (!ids || ids.length === 0) return {};
  const named = ids.filter((id) => id !== INTAKE_PARTY_NONE);
  const branches: Prisma.PurchaseWhereInput[] = [];
  if (named.length > 0) branches.push({ [field]: { in: named } });
  if (named.length < ids.length) branches.push({ [field]: null });
  return branches.length === 1 ? branches[0] : { OR: branches };
}

/**
 * The platforms and suppliers that appear on at least one intake document, for the list's two
 * filters (#1392) — off the documents rather than the contacts table, `listAuctionParties`' reason:
 * a contact never bought from would only be noise in a filter that can never narrow anything, and a
 * collection's supplier list grows long enough as it is.
 */
export async function listIntakeParties(
  ownerId: string,
  collectionId: string
): Promise<{ platforms: { id: string; name: string }[]; suppliers: { id: string; name: string }[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).purchase.findMany({
    where: { collectionId, OR: [{ platformId: { not: null } }, { contactId: { not: null } }] },
    select: {
      platform: { select: { id: true, name: true } },
      contact: { select: { id: true, name: true } },
    },
  });
  const platforms = new Map<string, string>();
  const suppliers = new Map<string, string>();
  for (const row of rows) {
    if (row.platform) platforms.set(row.platform.id, row.platform.name);
    if (row.contact) suppliers.set(row.contact.id, row.contact.name);
  }
  const sort = (m: Map<string, string>) =>
    [...m.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  return { platforms: sort(platforms), suppliers: sort(suppliers) };
}

/** How many documents the list's filters match — the full total a page of them is out of. */
export async function countPurchases(
  ownerId: string,
  collectionId: string,
  filters: PurchaseListFilters = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).purchase.count({ where: buildPurchaseListWhere(collectionId, filters) });
}

/** The `where` that files a document under one of the list's types (#1323). */
function documentTypeWhere(type: IntakeDocumentType): Prisma.PurchaseWhereInput {
  switch (type) {
    case "opening_balance":
      return { kind: "opening_balance" };
    case "trade":
      return { kind: "purchase", tradeId: { not: null } };
    case "purchase":
      return { kind: "purchase", tradeId: null };
  }
}

/** One purchase with its lines, for the edit dialog. Returns `null` if not found /
 * not owned. */
export async function getPurchase(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<PurchaseData | null> {
  const row = await collectionDb(collectionId).purchase.findUnique({
    where: { id: purchaseId, collectionId },
    select: {
      id: true,
      collectionId: true,
      kind: true,
      title: true,
      contactId: true,
      platformId: true,
      purchasedAt: true,
      currency: true,
      fxRateToBase: true,
      shippingCost: true,
      status: true,
      createdAt: true,
      collection: { select: { ownerId: true } },
      contact: { select: { name: true } },
      platform: { select: { name: true } },
      lots: { select: { id: true, price: true, status: true }, orderBy: { id: "asc" } },
      expenses: {
        select: { id: true, label: true, price: true },
        orderBy: { id: "asc" },
      },
    },
  });
  if (!row || row.collection.ownerId !== ownerId) return null;

  return {
    id: row.id,
    collectionId: row.collectionId,
    kind: row.kind as PurchaseKind,
    title: row.title,
    contactId: row.contactId,
    contactName: row.contact?.name ?? null,
    platformId: row.platformId,
    platformName: row.platform?.name ?? null,
    purchasedAt: dateToIso(row.purchasedAt),
    currency: row.currency,
    fxRateToBase: row.fxRateToBase?.toString() ?? null,
    shippingCost: row.shippingCost?.toFixed(2) ?? null,
    status: row.status,
    createdAt: row.createdAt,
    lots: row.lots.map((l) => ({ id: l.id, price: l.price?.toFixed(2) ?? null, status: l.status })),
    expenses: row.expenses.map((e) => ({
      id: e.id,
      label: e.label,
      price: e.price.toFixed(2),
    })),
  };
}

/** What a purchase may hold from its first moment: one open lot at what was paid, and the stamps noted on it. */
interface PurchaseStart {
  /** Null while nobody said what was paid: then no lot is opened. */
  price: number | null;
  title: string | null;
  /** In the order they are to be listed, each once. */
  stampIds: readonly string[];
}

/** A lot decided on with its photos (#3817), which the purchase starts out with. */
export interface CheckedLotBought extends PurchaseStart {
  checkId: string;
}

const startRows = ({ price, title, stampIds }: PurchaseStart) => ({
  ...(price === null ? {} : { lots: { create: { title, price: money(price), status: "open" } } }),
  notedStamps: { create: stampIds.map((stampId, position) => ({ stampId, position })) },
});

async function assertStampsOfCollection(collectionId: string, stampIds: readonly string[]): Promise<void> {
  if (stampIds.length === 0) return;
  const found = await collectionDb(collectionId).stamp.count({ where: { id: { in: [...stampIds] }, collectionId } });
  if (found !== stampIds.length) throw new Error("A stamp picked is not in this collection.");
}

/** Create a purchase header. FX rate is frozen at save. Line items (lots and expenses) are added later
 * during intake (#121), so a fresh purchase has none, unless it is a **checked lot bought** (#3817): that
 * one starts with its lot, the stamps recognised noted on it, and the check's photos. */
export async function createPurchase(
  ownerId: string,
  collectionId: string,
  data: PurchaseCreateInput,
  bought?: CheckedLotBought
): Promise<PurchaseData> {
  await assertCollectionOwner(ownerId, collectionId);
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { baseCurrency: true },
  });
  const baseCurrency = col!.baseCurrency;

  const kind: PurchaseKind = data.kind ?? "purchase";
  if (bought) {
    if (kind !== "purchase") throw new Error("A checked lot becomes a purchase, not an opening balance.");
    await assertStampsOfCollection(collectionId, bought.stampIds);
    await assertLotCheckOpen(collectionId, bought.checkId);
  }
  const header = await resolveHeader(collectionId, baseCurrency, kind, data);

  // In a transaction for the number's sake (#432): the counter bump and the row it belongs to have
  // to stand or fall together, or a failed create would burn a number. An opening balance takes the
  // same `p` sequence — it is the same document on the same list, reached by the same quick jump.
  const created = await collectionDb(collectionId).$transaction(async (tx) => {
    const purchase = await tx.purchase.create({
      data: {
        collectionId,
        purchaseNo: await allocateEntityNumber(tx, collectionId, "purchase"),
        kind,
        // An opening balance's copies are in hand from the start (#1323); `resolveHeader` leaves
        // its status out, so the one write that sets it is this one.
        ...(kind === "opening_balance" ? { status: "arrived" satisfies PurchaseStatus } : {}),
        ...header,
        // Without a checked lot no line items here — lots and expenses are created during intake (#121).
        ...(bought ? startRows(bought) : {}),
      },
      select: { id: true },
    });
    if (bought) await giveLotCheckToPurchase(tx, collectionId, bought.checkId, purchase.id);
    return purchase;
  });

  return (await getPurchase(ownerId, collectionId, created.id))!;
}

/**
 * Start a purchase on the phone (#2006, ADR-0072): a real purchase, never a loose note. Decided with
 * the collector on 2026-10-17 —
 *
 * - stored **`arrived`**: bought at a fair is in hand;
 * - **one open lot** priced at the amount paid and titled by the description, so the order has its
 *   figure from the start; the lot makes no copy and closing it — the cost split — stays at the desk,
 *   where it may be re-priced, split or joined by others as any lot is;
 * - the stamps the phone picked **noted** on the purchase, only the stamp, in the order picked;
 * - marked **started on the phone — to complete** (`toCompleteSince`) until the collector says *Done
 *   at the desk* ({@link markPurchaseDoneAtDesk}); nothing else clears it.
 *
 * The seller is found by name or created as a seller, exactly as the desk's dialog does it. One
 * transaction, so a stamp that is not this collection's leaves no half-made purchase behind.
 */
export async function startPurchaseOnPhone(
  ownerId: string,
  collectionId: string,
  input: PhonePurchaseInput
): Promise<{ id: string; photoError: string | null }> {
  await assertCollectionOwner(ownerId, collectionId);
  const col = await collectionDb(collectionId).collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { baseCurrency: true },
  });

  await assertStampsOfCollection(collectionId, input.stampIds);
  // The photos taken (#2011) are checked before anything is written, so a lost upload refuses the
  // purchase rather than leaving one behind that the collector would start again.
  if (input.photoUploadIds.length > 0) {
    const staged = await collectionDb(collectionId).photoUpload.count({
      where: { id: { in: input.photoUploadIds }, collectionId },
    });
    if (staged !== input.photoUploadIds.length) {
      throw new Error("A photo taken was not received. Take it again.");
    }
  }
  if (input.lotCheckId) await assertLotCheckOpen(collectionId, input.lotCheckId);

  const header = await resolveHeader(collectionId, col.baseCurrency, "purchase", {
    contactId: input.sellerContactId,
    contactName: input.sellerName,
    purchasedAt: input.purchasedAt,
    currency: input.currency,
    status: "arrived",
  });

  const created = await collectionDb(collectionId).$transaction(async (tx) => {
    const purchase = await tx.purchase.create({
      data: {
        collectionId,
        purchaseNo: await allocateEntityNumber(tx, collectionId, "purchase"),
        kind: "purchase",
        ...header,
        toCompleteSince: new Date(),
        ...startRows({ price: input.amount, title: input.description, stampIds: input.stampIds }),
      },
      select: { id: true },
    });
    if (input.lotCheckId) await giveLotCheckToPurchase(tx, collectionId, input.lotCheckId, purchase.id);
    return purchase;
  });
  // After the purchase is written, since moving bytes cannot be rolled back with it. A failure here
  // keeps the purchase — saved once, not twice — and says the photos are to be added again.
  let photoError: string | null = null;
  try {
    await addPurchasePhotos(ownerId, collectionId, created.id, input.photoUploadIds);
  } catch (err) {
    logError("Attaching the phone's photos to a purchase failed", err);
    photoError = "The purchase was saved, but its photos were not — take them again on its screen";
  }
  return { id: created.id, photoError };
}

/**
 * *Done at the desk* (#2006): the collector has completed what the phone started, so the mark and
 * the Dashboard's row go. Nothing else changes — the status, the lots and the noted stamps stay as
 * they are. Taking the mark off a purchase that has none is a no-op, so two tabs cannot fail it.
 */
export async function markPurchaseDoneAtDesk(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<void> {
  await assertPurchaseOwner(ownerId, collectionId, purchaseId);
  await collectionDb(collectionId).purchase.updateMany({
    where: { id: purchaseId, toCompleteSince: { not: null } },
    data: { toCompleteSince: null },
  });
}

/**
 * The document's note (#2378): written as given, on any kind — a purchase, a trade's intake or an
 * opening balance — and emptied by a blank one, which is stored as null. The text is the collector's
 * own: nothing about the document's state refuses it, a completed one included.
 */
export async function setPurchaseNote(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  note: string | null
): Promise<void> {
  await assertPurchaseOwner(ownerId, collectionId, purchaseId);
  await collectionDb(collectionId).purchase.update({
    where: { id: purchaseId },
    data: { note: normalizePurchaseNote(note) },
  });
}

/**
 * The header columns a create or an edit writes, for the document's kind. A purchase resolves its
 * supplier and platform and keeps its shipping and status; an **opening balance** writes its title
 * and nulls every purchase-only field — whatever the form sent — so the CHECK `purchase_kind_shape`
 * is met by construction rather than by a caller remembering it. **Its status is not a header
 * field**: it is `arrived` from creation ({@link createPurchase}) and moves only through the
 * completion doors below, so an edit leaves a completed opening balance completed (#1461).
 */
async function resolveHeader(
  collectionId: string,
  baseCurrency: string,
  kind: PurchaseKind,
  data: PurchaseCreateInput
) {
  const currency = data.currency.trim();
  if (!currency) throw new Error("A transaction currency is required.");
  const purchasedAt = toDate(data.purchasedAt);
  const fxRateToBase = await freezeFxRate(collectionId, currency, baseCurrency);

  if (kind === "opening_balance") {
    return {
      title: normalizeOpeningBalanceTitle(data.title),
      contactId: null,
      platformId: null,
      purchasedAt,
      currency,
      fxRateToBase,
      shippingCost: null,
    };
  }

  const contactId = await resolvePurchaseContact(collectionId, {
    id: data.contactId,
    name: data.contactName,
    role: "seller",
  });
  const platformId = await resolvePlatform(collectionId, {
    id: data.platformId,
    name: data.platformName,
  });
  return {
    title: null,
    contactId,
    platformId,
    purchasedAt,
    currency,
    fxRateToBase,
    shippingCost: data.shippingCost != null ? money(data.shippingCost) : null,
    status: normalizeStatus(data.status),
  };
}

/** Update a purchase header. The FX rate is re-frozen when the currency or date changes.
 *
 * The order's line items — inventory lots and non-inventory expenses — are deliberately
 * untouched here: they belong to the intake flow (#121), so editing a purchase's header
 * must never add, change, or remove them. */
export async function updatePurchase(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  data: PurchaseUpdateInput
): Promise<PurchaseData> {
  const current = await assertPurchaseOwner(ownerId, collectionId, purchaseId);
  const { baseCurrency, kind } = current;
  if (data.kind && data.kind !== kind) {
    throw new Error("A document's type cannot be changed.");
  }

  const header = await resolveHeader(collectionId, baseCurrency, kind as PurchaseKind, data);
  await collectionDb(collectionId).purchase.update({
    where: { id: purchaseId },
    // The header restates the status on every edit (#1449); only a different one is a change (#1810).
    data: { ...header, ...(header.status ? statusChangeStamp(current.status, header.status) : {}) },
  });

  return (await getPurchase(ownerId, collectionId, purchaseId))!;
}

/** Set only a purchase's delivery status (#141) — a single-field update for the inline
 * control on the detail view, with none of the contact/currency/FX handling of a full edit.
 * Marking a purchase `arrived` has copy side-effects, so that transition goes through
 * `markPurchaseArrived` instead; this path is for `preparing` / `in_transit`. *Completed* has its
 * own two doors below, because it follows arrival and this one would skip it. */
export async function setPurchaseStatus(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  status: PurchaseStatus
): Promise<void> {
  const current = await assertPurchaseOwner(ownerId, collectionId, purchaseId);
  if (current.kind === "opening_balance") {
    throw new Error("An opening balance has no delivery status.");
  }
  const next = normalizeStatus(status);
  await collectionDb(collectionId).purchase.update({
    where: { id: purchaseId },
    data: { status: next, ...statusChangeStamp(current.status, next) },
  });
}

/**
 * Mark an arrived purchase **Completed** (#1449): its sorting is finished. Only from *Arrived* —
 * completing an order that has not arrived would skip what arriving does to its copies. Anything
 * still outstanding (copies to sort, tiles, open lots) is the screen's to state and never a refusal
 * here: the collector may leave a doubtful piece for later on purpose. Nothing is locked by it.
 *
 * An **opening balance** is marked completed through the same door (#1461): it is stored `arrived`
 * from creation, so the one rule — only from *Arrived* — holds for it without a branch. It gains no
 * delivery status; `setPurchaseStatus` and `markPurchaseArrived` still refuse one.
 */
export async function markPurchaseCompleted(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<void> {
  await moveCompletion(
    ownerId,
    collectionId,
    purchaseId,
    "arrived",
    "completed",
    "Only an arrived order can be marked completed."
  );
}

/** Move a completed purchase back to **Arrived** (#1449) — a bare status write: a completed order
 * has already been through arrival, so there are no copies for it to move. On an opening balance
 * this is *back in progress* (#1461). */
export async function reopenCompletedPurchase(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<void> {
  await moveCompletion(
    ownerId,
    collectionId,
    purchaseId,
    "completed",
    "arrived",
    "This order is not completed."
  );
}

async function moveCompletion(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  from: PurchaseStatus,
  to: PurchaseStatus,
  refusal: string
): Promise<void> {
  await assertPurchaseOwner(ownerId, collectionId, purchaseId);
  // Conditional on the status it moves from, so two tabs cannot complete an order that one of
  // them has just sent back in transit.
  const { count } = await collectionDb(collectionId).purchase.updateMany({
    where: { id: purchaseId, status: from },
    data: { status: to, ...statusChangeStamp(from, to) },
  });
  if (count === 0) throw new Error(refusal);
}

/**
 * What one purchase order has cost and earned back so far (#559) — the cost side of #179 read
 * against the sale side of ADR-0012, over the same copies.
 *
 * **Copies that never arrived are left out entirely.** A `not_delivered` copy carries no
 * cost-basis (ADR-0009 §5) and can never sell, so counting it would only make the order look
 * emptier than it is. Everything else that arrived counts, **including copies since disposed**
 * (#394): that money really was spent, and dropping it would flatter what the order achieved —
 * the same call the holdings bar's write-off row makes.
 */
export async function getPurchaseReturn(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<PurchaseReturn> {
  const { baseCurrency, kind } = await assertPurchaseOwner(ownerId, collectionId, purchaseId);
  return returnOverCopies(collectionId, baseCurrency, { lot: { purchaseId } }, returnBasisOf(kind));
}

/**
 * The same figure for **one lot** (#559) — the level a purchase is actually read at, since a lot is
 * what was bought as a unit and what a cost-basis was allocated over (ADR-0009 §3).
 *
 * It is the order's figure narrowed, never a different calculation: the same copies, the same
 * frozen snapshots, the same sale-side attribution. A sale line mixing two *lots of one order* is
 * therefore split exactly as one mixing two orders is — for this scope they are two purchases'
 * worth of copies, and a whole-line shortcut that ignored the boundary would credit one lot with
 * the other's proceeds.
 */
export async function getLotReturn(
  ownerId: string,
  collectionId: string,
  lotId: string
): Promise<PurchaseReturn> {
  const lot = await collectionDb(collectionId).purchaseLot.findUnique({
    where: { id: lotId, purchase: { collectionId } },
    select: {
      purchase: {
        select: {
          kind: true,
          collection: { select: { ownerId: true, baseCurrency: true } },
        },
      },
    },
  });
  if (!lot || lot.purchase.collection.ownerId !== ownerId) {
    throw new NotFoundError("Lot not found or access denied.");
  }
  const { baseCurrency } = lot.purchase.collection;
  return returnOverCopies(collectionId, baseCurrency, { lotId }, returnBasisOf(lot.purchase.kind));
}

/** An opening balance's return is against its opening value, never money spent (#1324). */
function returnBasisOf(kind: string): ReturnBasis {
  return isOpeningBalance({ kind }) ? "opening_value" : "spent";
}

/** Shared body of the two scopes above: cost-basis and realized proceeds over whichever copies the
 * `where` selects, minus the ones that never arrived. */
async function returnOverCopies(
  collectionId: string,
  baseCurrency: string,
  where: Prisma.ItemWhereInput,
  basis: ReturnBasis
): Promise<PurchaseReturn> {
  const rows = await collectionDb(collectionId).item.findMany({
    where: { ...where, collectionId, deliveryState: { not: "not_delivered" } },
    select: {
      id: true,
      costBasis: true,
      lotId: true,
      lot: { select: { status: true, price: true } },
    },
  });
  const copies = rows.map((r) => ({
    id: r.id,
    costBasis: r.costBasis == null ? null : r.costBasis.toFixed(2),
    lotId: r.lotId,
    ...lotCostInputs(r.lot),
  }));
  // A copy on a still-open lot counts at its estimate (#1881), the figure its own page shows.
  const [realized, estimates] = await Promise.all([
    realizedProceedsForItems(
      collectionId,
      rows.map((r) => r.id)
    ),
    loadCostEstimates(collectionId, copies),
  ]);
  return summarizePurchaseReturn(
    copies.map((c) => ({
      ...c,
      estimate: estimates.get(c.id)?.amount ?? null,
      sold: realized.resolved.has(c.id) || realized.unresolved.has(c.id),
      proceedsResolved: realized.resolved.has(c.id),
    })),
    realized.total,
    baseCurrency,
    basis,
    { withEstimates: true }
  );
}

/** Delete a purchase and its lines (cascade). Blocked by the DB if any lot still has
 * `Item`s attached (`onDelete: Restrict`); surfaced as a friendly error. Refused too once a letter has
 * postage stamps bought on it (#3753); otherwise they leave the stock with it. */
export async function deletePurchase(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<void> {
  await assertPurchaseOwner(ownerId, collectionId, purchaseId);
  // The cascade drops the `ScanSheet`/`ScanTile` rows but never the files (#566), and a retained
  // card scan is the largest object the app stores. The addresses are read *before* the delete
  // because afterwards there is nothing left to find them from, and the files are removed *after*
  // it because this delete can be refused — a purchase whose lots still hold copies is blocked
  // below, and destroying the collector's scans on the way to that error would be unforgivable.
  //
  // Read off the purchase itself since #586: the scans hang here rather than on the lots, which is
  // also why deleting a lot no longer reaches for them at all.
  const scanBytes = await collectScanStorageRefs(collectionId, [purchaseId]);
  // Its own photos (#2011) the same way: read now, deleted once the purchase is gone.
  const photoBytes = await purchasePhotoStorageRefs(collectionId, purchaseId);
  // And the parts of the scans still on their way in (#3455).
  const uploads = await scanUploadsOf({ collectionId, purchaseId });
  // Its supply lines are batches; what sales took from them is then short, and the supplies' other
  // batches cover it where they can (#1898).
  const supplyLines = await collectionDb(collectionId).purchaseSupplyLine.findMany({
    where: { purchaseId },
    select: { supplyId: true },
  });
  try {
    await collectionDb(collectionId).$transaction(async (tx) => {
      await takePurchasePostageOutTx(tx, collectionId, purchaseId);
      await tx.purchase.delete({ where: { id: purchaseId } });
      await settleSupplies(
        tx,
        supplyLines.map((l) => l.supplyId)
      );
    });
  } catch (err) {
    if (isRestrictViolation(err)) {
      throw new Error(
        "Cannot delete a purchase whose lots have copies. Detach the copies first."
      );
    }
    throw err;
  }
  await deleteScanStorageRefs(scanBytes);
  await deletePhotoStorageRefs(photoBytes);
  for (const upload of uploads) await tryRemoveParts(upload);
}

/** Prisma FK-restrict violation (P2003) / required-relation guard (P2014). */
function isRestrictViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    ((err as { code?: string }).code === "P2003" ||
      (err as { code?: string }).code === "P2014")
  );
}
