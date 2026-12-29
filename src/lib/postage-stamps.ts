import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "./collection-owner";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { comparePostageStamps, fromCents, toCents, type FrankingStamp } from "./franking-rules";
import { NotFoundError } from "./platform/not-found";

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
  /** It is on a letter, so it cannot be deleted. */
  used: boolean;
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

/** Every kind the collection has, the highest value first; one that ran out stays listed. */
export async function listPostageStamps(ownerId: string, collectionId: string): Promise<PostageStampData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).postageStamp.findMany({
    where: { collectionId },
    select: { ...POSTAGE_STAMP_SELECT, _count: { select: { lines: true } } },
  });
  return rows
    .map((row) => ({ ...postageStampOf(row), used: row._count.lines > 0 }))
    .sort(comparePostageStamps);
}

/** What a stamp without a printed value is worth: a service's rate, or an amount. */
export type PostageStampWorth = { serviceId: string } | { value: string; currency: string };

/** Stamps to add. A mark already there takes the count alone, and keeps its worth and its switch. */
export type PostageStampAddition =
  | { mark: null; value: string; currency: string; count: number }
  | { mark: string; worth?: PostageStampWorth; abroad?: boolean; count: number };

const MAX_COUNT = 1_000_000;

function countOf(count: number, least: number): number {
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

/** Add stamps to what is on hand, all or none; a kind not there yet is made. Returns their ids, in order. */
export async function addPostageStamps(
  ownerId: string,
  collectionId: string,
  additions: readonly PostageStampAddition[]
): Promise<string[]> {
  await assertCollectionOwner(ownerId, collectionId);
  if (additions.length === 0) throw new PostageStampError("Enter at least one stamp.");
  return collectionDb(collectionId).$transaction(async (tx) => {
    // Two windows adding one new kind at once: the second waits, then finds the first one's.
    await tx.$queryRaw`SELECT "id" FROM "collection" WHERE "id" = ${collectionId} FOR UPDATE`;
    const ids: string[] = [];
    for (const addition of additions) {
      // A stamp made with none on hand is one the collector ran out of, or once stuck on a past letter.
      const count = countOf(addition.count, 0);
      let existing: { id: string } | null;
      let create: () => Promise<Omit<Prisma.PostageStampUncheckedCreateInput, "collectionId">>;
      if (addition.mark === null) {
        const amount = amountOf(addition.value, addition.currency);
        existing = await tx.postageStamp.findFirst({ where: { collectionId, mark: null, ...amount }, select: { id: true } });
        create = async () => ({ mark: null, ...amount });
      } else {
        const mark = markOf(addition.mark);
        const { worth, abroad } = addition;
        existing = await findMark(tx, collectionId, mark);
        create = async () => {
          if (!worth) throw new PostageStampError(`“${mark}” is a new stamp: say what it is worth.`);
          return { mark, abroad: abroad ?? false, ...(await worthData(tx, collectionId, worth)) };
        };
      }
      if (existing) {
        await tx.postageStamp.update({ where: { id: existing.id }, data: { onHand: { increment: count } } });
        ids.push(existing.id);
      } else {
        const made = await tx.postageStamp.create({
          data: { collectionId, onHand: count, ...(await create()) },
          select: { id: true },
        });
        ids.push(made.id);
      }
    }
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

/** What is on hand, as counted. */
export async function setPostageStampCount(
  ownerId: string,
  collectionId: string,
  stampId: string,
  count: number
): Promise<void> {
  await assertStamp(ownerId, collectionId, stampId);
  await collectionDb(collectionId).postageStamp.update({
    where: { id: stampId, collectionId },
    data: { onHand: countOf(count, 0) },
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

/** Delete a kind no letter carries. One that is used up stays, at none on hand. */
export async function deletePostageStamp(ownerId: string, collectionId: string, stampId: string): Promise<void> {
  await assertStamp(ownerId, collectionId, stampId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const letters = await tx.saleFrankingLine.count({ where: { stampId } });
    if (letters > 0) {
      throw new PostageStampError(
        `It is on ${letters} ${letters === 1 ? "letter" : "letters"}, so it stays in the list. Set how many you have to 0 instead.`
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
