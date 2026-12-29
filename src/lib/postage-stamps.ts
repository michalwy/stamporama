import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "./collection-owner";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { comparePostageStamps, fromCents, postageStampLabel, toCents, type FrankingStamp } from "./franking-rules";
import { NotFoundError } from "./platform/not-found";
import {
  addLoosePostageTx,
  lockPostageStampsTx,
  POSTAGE_BATCH_SELECT,
  POSTAGE_LINE_COST_SELECT,
  postageLineCost,
  postageStockOf,
  postageUnitCostBase,
  saveBatchesTx,
} from "./postage-batches";
import { costOfOldest, leftOf, lowerStock, stampsCost, stampsCostBase, withoutPurchase } from "./postage-stock";
import { intakeDocumentName, intakeDocumentRef, type PurchaseKind } from "./purchase-kind";
import { formatUnitCost } from "./supply-stock";

// The postage stamps the collector franks letters with (#3746): each kind, what one is worth, and how
// many are on hand. Sticking them on a sale's letter is `sales/franking.ts`; what to stick on is the pure
// `franking-rules.ts`.
//
// A stamp without a printed value follows a carrier service's rate, or has an amount of its own. The rate
// is read live, so a service that costs more tomorrow makes the stamp worth more tomorrow.

/** A stamp as every screen and the agent API read it. */
export interface PostageStampData extends FrankingStamp {
  /** The service whose rate it is worth; null for a printed value and for an amount of its own. */
  service: { id: string; label: string } | null;
  /** It is on a letter or on a purchase, so it cannot be deleted. */
  used: boolean;
  /** Oldest first: what is left of each batch, and those used up on letters. */
  batches: PostageBatchData[];
  /** On hand and in no batch: without a purchase, older than any of them. */
  loose: number;
  /** On hand without a purchase, {@link loose} included: what a purchase line *already counted* takes over. */
  withoutPurchase: number;
  /** What those on hand cost, base currency (2 dp): those without a purchase at face value. Null where a
   *  part of it has no rate into the base currency. */
  costOnHand: string | null;
}

/** Stamps that came together (#3753, ADR-0105). */
export interface PostageBatchData {
  id: string;
  /** Null for stamps added without a purchase. */
  purchase: { id: string; purchaseNo: number; kind: PurchaseKind; name: string | null } | null;
  /** yyyy-mm-dd: the purchase's date, or the day they were added. */
  on: string;
  onLetters: number;
  left: number;
  /** What one cost, base currency, unrounded; null without a purchase, and where it has no rate. */
  unitCostBase: number | null;
}

/** A write the rules refuse; the message is for the person, and for an agent. */
export class PostageStampError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PostageStampError";
  }
}

export const POSTAGE_STAMP_SELECT = {
  id: true,
  mark: true,
  value: true,
  currency: true,
  abroad: true,
  onHand: true,
  service: { select: { id: true, name: true, cost: true, currency: true, carrier: { select: { name: true } } } },
} as const;

type PostageStampRow = Prisma.PostageStampGetPayload<{ select: typeof POSTAGE_STAMP_SELECT }>;

/** What one is worth now: its service's rate, else its own amount. */
export function postageStampOf(row: PostageStampRow): FrankingStamp & Pick<PostageStampData, "service"> {
  const worth = row.service ?? { cost: row.value, currency: row.currency };
  return {
    id: row.id,
    mark: row.mark,
    value: worth.cost.toFixed(2),
    currency: worth.currency,
    abroad: row.abroad,
    onHand: row.onHand,
    service: row.service && { id: row.service.id, label: `${row.service.carrier.name} / ${row.service.name}` },
  };
}

const BATCH_LINE_SELECT = {
  ...POSTAGE_LINE_COST_SELECT,
  purchase: {
    select: {
      ...POSTAGE_LINE_COST_SELECT.purchase.select,
      id: true,
      purchaseNo: true,
      kind: true,
      title: true,
      purchasedAt: true,
      contact: { select: { name: true } },
      platform: { select: { name: true } },
    },
  },
} as const;

function documentOf(
  purchase: Prisma.PurchaseGetPayload<{ select: typeof BATCH_LINE_SELECT.purchase.select }>
): NonNullable<PostageBatchData["purchase"]> {
  return {
    id: purchase.id,
    purchaseNo: purchase.purchaseNo,
    kind: purchase.kind as PurchaseKind,
    name: intakeDocumentName({
      ...purchase,
      contactName: purchase.contact?.name ?? null,
      platformName: purchase.platform?.name ?? null,
    }),
  };
}

/** A purchase of postage stamps, as the register of the Packing supplies screen lists it (#3756). */
export interface PostagePurchase {
  /** The purchase's postage line. */
  id: string;
  /** Null for a kind that has been deleted since. */
  stamp: { id: string; label: string } | null;
  purchase: { id: string; purchaseNo: number; kind: PurchaseKind; name: string | null; purchasedAt: string };
  /** As many as were bought, whatever is left of them. */
  quantity: number;
  recordedAt: string;
  /** With its share of the shipping, base currency: one (4 dp) and all of them (2 dp); null without a rate. */
  unitCostBase: string | null;
  costBase: string | null;
}

/** Every purchase of postage stamps, an opening balance's included. */
export async function listPostagePurchases(ownerId: string, collectionId: string): Promise<PostagePurchase[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const [{ baseCurrency }, lines] = await Promise.all([
    collectionDb(collectionId).collection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { baseCurrency: true },
    }),
    collectionDb(collectionId).purchasePostageLine.findMany({
      where: { purchase: { collectionId } },
      select: { ...BATCH_LINE_SELECT, createdAt: true, stamp: { select: POSTAGE_STAMP_SELECT } },
    }),
  ]);
  return lines.map((line) => {
    const { costBase } = postageLineCost(line, baseCurrency);
    return {
      id: line.id,
      stamp: line.stamp && { id: line.stamp.id, label: postageStampLabel(postageStampOf(line.stamp)) },
      purchase: { ...documentOf(line.purchase), purchasedAt: line.purchase.purchasedAt.toISOString().slice(0, 10) },
      quantity: line.quantity,
      recordedAt: line.createdAt.toISOString(),
      unitCostBase: costBase === null ? null : formatUnitCost(costBase / line.quantity),
      costBase: costBase?.toFixed(2) ?? null,
    };
  });
}

/** Every kind the collection has, the highest value first; one that ran out stays listed. */
export async function listPostageStamps(ownerId: string, collectionId: string): Promise<PostageStampData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const [{ baseCurrency }, rows] = await Promise.all([
    collectionDb(collectionId).collection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { baseCurrency: true },
    }),
    collectionDb(collectionId).postageStamp.findMany({
      where: { collectionId },
      select: {
        ...POSTAGE_STAMP_SELECT,
        batches: { select: { ...POSTAGE_BATCH_SELECT, line: { select: BATCH_LINE_SELECT } } },
        _count: { select: { lines: true, bought: true } },
      },
    }),
  ]);
  return rows
    .map((row) => {
      const stamp = postageStampOf(row);
      const stock = postageStockOf(row);
      const lines = new Map(row.batches.map((b) => [b.id, b.line]));
      const batches = stock.batches.map((b): PostageBatchData => {
        const line = lines.get(b.id);
        return {
          id: b.id,
          purchase: line ? documentOf(line.purchase) : null,
          on: b.boughtOn,
          onLetters: b.used,
          left: leftOf(b),
          unitCostBase: line ? postageUnitCostBase(line, baseCurrency) : null,
        };
      });
      return {
        ...stamp,
        used: row._count.lines > 0 || row._count.bought > 0,
        batches,
        loose: stock.loose,
        withoutPurchase: withoutPurchase(stock),
        costOnHand: stampsCostBase(
          stampsCost([costOfOldest({ value: stamp.value, loose: stock.loose, batches }, stamp.onHand)]),
          stamp.currency === baseCurrency ? 1 : null
        ),
      };
    })
    .sort(comparePostageStamps);
}

/** What a stamp without a printed value is worth: a service's rate, or an amount. */
export type PostageStampWorth = { serviceId: string } | { value: string; currency: string };

/** A kind of stamp as it is typed. A mark already there keeps its worth and its switch. */
export type PostageStampKind =
  | { mark: null; value: string; currency: string }
  | { mark: string; worth?: PostageStampWorth; abroad?: boolean };

/** Stamps to add. */
export type PostageStampAddition = PostageStampKind & { count: number };

const MAX_COUNT = 1_000_000;

export function countOf(count: number, least: number): number {
  if (!Number.isInteger(count) || count < least || count > MAX_COUNT) {
    throw new PostageStampError(`How many must be a whole number of at least ${least}.`);
  }
  return count;
}

function amountOf(value: string, currency: string): { value: string; currency: string } {
  const cents = toCents(value);
  if (!Number.isFinite(cents) || cents <= 0) throw new PostageStampError("A stamp's value must be above zero.");
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new PostageStampError("A currency is a three-letter code.");
  return { value: fromCents(cents), currency: code };
}

function markOf(mark: string): string {
  const trimmed = mark.trim();
  if (!trimmed) throw new PostageStampError("Say what is on the stamp.");
  if (trimmed.length > 40) throw new PostageStampError("What is on the stamp can be 40 characters long.");
  return trimmed;
}

/** The columns of a worth. With a service they keep what it costs now, for when the service goes. */
async function worthData(tx: DbTransaction, collectionId: string, worth: PostageStampWorth) {
  if (!("serviceId" in worth)) return { serviceId: null, ...amountOf(worth.value, worth.currency) };
  const service = await tx.carrierService.findFirst({
    where: { id: worth.serviceId, collectionId },
    select: { id: true, cost: true, currency: true },
  });
  if (!service) throw new NotFoundError("Carrier service not found in this collection.");
  return { serviceId: service.id, ...amountOf(service.cost.toFixed(2), service.currency) };
}

function findMark(tx: DbTransaction, collectionId: string, mark: string) {
  return tx.postageStamp.findFirst({
    where: { collectionId, mark: { equals: mark, mode: "insensitive" } },
    select: { id: true },
  });
}

/** Hold the collection while its kinds are found or made. Two windows adding one new kind at once: the
 *  second waits, then finds the first one's. Before the kinds are locked. */
export async function lockPostageKindsTx(tx: DbTransaction, collectionId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "collection" WHERE "id" = ${collectionId} FOR UPDATE`;
}

/** The kind's id, made with none on hand where it is not there yet. The caller holds the collection. */
export async function postageKindTx(tx: DbTransaction, collectionId: string, kind: PostageStampKind): Promise<string> {
  let existing: { id: string } | null;
  let create: () => Promise<Omit<Prisma.PostageStampUncheckedCreateInput, "collectionId">>;
  if (kind.mark === null) {
    const amount = amountOf(kind.value, kind.currency);
    existing = await tx.postageStamp.findFirst({ where: { collectionId, mark: null, ...amount }, select: { id: true } });
    create = async () => ({ mark: null, ...amount });
  } else {
    const mark = markOf(kind.mark);
    const { worth, abroad } = kind;
    existing = await findMark(tx, collectionId, mark);
    create = async () => {
      if (!worth) throw new PostageStampError(`“${mark}” is a new stamp: say what it is worth.`);
      return { mark, abroad: abroad ?? false, ...(await worthData(tx, collectionId, worth)) };
    };
  }
  if (existing) return existing.id;
  const made = await tx.postageStamp.create({ data: { collectionId, ...(await create()) }, select: { id: true } });
  return made.id;
}

/** Add stamps without a purchase to what is on hand, all or none (those bought are a purchase's postage
 *  line, `purchase-postage.ts`); a kind not there yet is made. Returns their ids, in order. */
export async function addPostageStamps(
  ownerId: string,
  collectionId: string,
  additions: readonly PostageStampAddition[]
): Promise<string[]> {
  await assertCollectionOwner(ownerId, collectionId);
  if (additions.length === 0) throw new PostageStampError("Enter at least one stamp.");
  return collectionDb(collectionId).$transaction(async (tx) => {
    await lockPostageKindsTx(tx, collectionId);
    const ids: string[] = [];
    for (const addition of additions) {
      // A stamp made with none on hand is one the collector ran out of, or once stuck on a past letter.
      countOf(addition.count, 0);
      ids.push(await postageKindTx(tx, collectionId, addition));
    }
    await lockPostageStampsTx(tx, ids);
    for (const [i, { count }] of additions.entries()) await addLoosePostageTx(tx, ids[i], count);
    return ids;
  });
}

async function assertStamp(ownerId: string, collectionId: string, stampId: string): Promise<{ mark: string | null }> {
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await collectionDb(collectionId).postageStamp.findUnique({
    where: { id: stampId, collectionId },
    select: { mark: true },
  });
  if (!stamp) throw new NotFoundError("Postage stamp not found.");
  return stamp;
}

/** What is on hand, as counted. More than there was are stamps without a purchase; fewer take those without
 *  one first, then the oldest bought, and no sale is charged for them (#3753). */
export async function setPostageStampCount(
  ownerId: string,
  collectionId: string,
  stampId: string,
  count: number
): Promise<void> {
  await assertStamp(ownerId, collectionId, stampId);
  countOf(count, 0);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const stamp = (await lockPostageStampsTx(tx, [stampId])).get(stampId);
    if (!stamp) throw new NotFoundError("Postage stamp not found.");
    if (count >= stamp.onHand) return addLoosePostageTx(tx, stampId, count - stamp.onHand);
    await saveBatchesTx(tx, stamp.stock.batches, lowerStock(stamp.stock, stamp.onHand - count));
    await tx.postageStamp.update({ where: { id: stampId }, data: { onHand: count } });
  });
}

/** Change a stamp without a printed value: only what is given. Letters already franked keep the value. */
export async function updatePostageStamp(
  ownerId: string,
  collectionId: string,
  stampId: string,
  input: { mark?: string; worth?: PostageStampWorth; abroad?: boolean }
): Promise<void> {
  const stamp = await assertStamp(ownerId, collectionId, stampId);
  if (stamp.mark === null) {
    throw new PostageStampError("A printed value cannot be changed. Add the right one, and set this one to 0.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    const mark = input.mark === undefined ? undefined : markOf(input.mark);
    if (mark !== undefined) {
      const holder = await findMark(tx, collectionId, mark);
      if (holder && holder.id !== stampId) throw new PostageStampError(`There is already a “${mark}” stamp.`);
    }
    await tx.postageStamp.update({
      where: { id: stampId, collectionId },
      data: {
        mark,
        abroad: input.abroad,
        ...(input.worth ? await worthData(tx, collectionId, input.worth) : {}),
      },
    });
  });
}

/** Delete a kind no letter carries and no purchase bought. One that is used up stays, at none on hand. */
export async function deletePostageStamp(ownerId: string, collectionId: string, stampId: string): Promise<void> {
  await assertStamp(ownerId, collectionId, stampId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await lockPostageStampsTx(tx, [stampId]);
    const letters = await tx.saleFrankingLine.count({ where: { stampId } });
    if (letters > 0) {
      throw new PostageStampError(
        `It is on ${letters} ${letters === 1 ? "letter" : "letters"}, so it stays in the list. Set how many you have to 0 instead.`
      );
    }
    const purchases = await tx.purchase.findMany({
      where: { postageLines: { some: { stampId } } },
      select: { kind: true, purchaseNo: true },
      orderBy: { purchaseNo: "asc" },
    });
    if (purchases.length > 0) {
      throw new PostageStampError(
        `It was bought on: ${purchases.map(intakeDocumentRef).join(", ")}. Delete it there first, or set how many you have to 0 instead.`
      );
    }
    await tx.postageStamp.delete({ where: { id: stampId, collectionId } });
  });
}

/** Before a carrier service goes: the stamps worth its rate keep the amount it was. */
export async function keepPostageStampWorthTx(tx: DbTransaction, serviceId: string): Promise<void> {
  const service = await tx.carrierService.findUnique({ where: { id: serviceId }, select: { cost: true, currency: true } });
  if (!service || Number(service.cost) <= 0) return;
  await tx.postageStamp.updateMany({
    where: { serviceId },
    data: { serviceId: null, value: service.cost, currency: service.currency },
  });
}
