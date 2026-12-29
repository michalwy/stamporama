import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { isStampLetter, toCents } from "../franking-rules";
import {
  letterSentOn,
  STAMP_WARN_WEEKS,
  stampOutlook,
  stampsUsed,
  stampUseSince,
  type StampOutlook,
} from "../postage-stamp-use";
import { listPostageStamps, PostageStampError, type PostageStampData } from "../postage-stamps";
import { SENT_SALE_STATUSES } from "../sale-status";

// The letters sent, as the postage stamps read them (#3747): how fast each stamp goes, and the past letters
// whose stamps are still to be filled in. The rule is the pure `postage-stamp-use.ts`; filling a letter in is
// `sales/franking.ts`.
//
// A letter is a sale sent by a service that takes stamps. What is due on it is what the service costs now,
// so that after a new rate the stock is counted for the letters to come.

const TAKES_STAMPS = {
  OR: [
    { sentAs: { stampLetter: { not: null } } },
    { sentAsServiceId: null, shippingOption: { service: { stampLetter: { not: null } } } },
  ],
} satisfies Prisma.SaleWhereInput;

const SERVICE_SELECT = {
  name: true,
  cost: true,
  currency: true,
  stampLetter: true,
  carrier: { select: { name: true } },
} as const;

const SENT_SELECT = {
  soldAt: true,
  statusEvents: { select: { status: true, changedAt: true } },
} as const;

const LETTER_SELECT = {
  id: true,
  saleNo: true,
  shippingCost: true,
  shippingCurrency: true,
  sentAs: { select: SERVICE_SELECT },
  shippingOption: { select: { service: { select: SERVICE_SELECT } } },
  ...SENT_SELECT,
} as const;

function sentLetters(collectionId: string, where: Prisma.SaleWhereInput) {
  return collectionDb(collectionId).sale.findMany({
    where: {
      collectionId,
      status: { in: [...SENT_SALE_STATUSES] },
      AND: [TAKES_STAMPS, where],
    },
    select: LETTER_SELECT,
  });
}

/** What a kind of stamp comes to, beside what it is. */
export interface PostageStampWithUse extends PostageStampData, StampOutlook {}

export interface PostageStampUse {
  stamps: PostageStampWithUse[];
  /** What `costOnHand` and the batches' costs are in. */
  baseCurrency: string;
  /** A stamp that lasts fewer weeks than this is running low. */
  warnWeeks: number;
  /** The letters of the last weeks by what was due, the most frequent first. */
  letters: { due: string; currency: string; count: number }[];
  /** How many of those have no stamps recorded, and are counted by the others. */
  estimated: number;
}

/** Every kind of stamp with how fast it goes. The one derivation: the tab, the dashboard and the agent API. */
export async function getPostageStampUse(
  ownerId: string,
  collectionId: string,
  now: Date = new Date()
): Promise<PostageStampUse> {
  await assertCollectionOwner(ownerId, collectionId);
  const db = collectionDb(collectionId);
  const since = stampUseSince(now);
  const [stamps, collection, franked, unknown] = await Promise.all([
    listPostageStamps(ownerId, collectionId),
    db.collection.findUniqueOrThrow({ where: { id: collectionId }, select: { postageStampWarnWeeks: true, baseCurrency: true } }),
    db.saleFranking.findMany({
      where: { kind: { in: ["stock", "past"] }, sale: { collectionId } },
      select: {
        kind: true,
        due: true,
        currency: true,
        createdAt: true,
        lines: { select: { stampId: true, quantity: true } },
        sale: { select: SENT_SELECT },
      },
    }),
    sentLetters(collectionId, {
      AND: [
        { OR: [{ franking: null }, { franking: { kind: "unknown" } }] },
        { OR: [{ soldAt: { gte: since } }, { statusEvents: { some: { changedAt: { gte: since } } } }] },
      ],
    }),
  ]);

  const onLetters = new Set(franked.flatMap((f) => f.lines.map((l) => l.stampId)));
  const fromStock = new Set(franked.filter((f) => f.kind === "stock").flatMap((f) => f.lines.map((l) => l.stampId)));
  const frankedLetters = franked.map((f) => ({
    // Stamps from stock went when they were stuck on, whenever the sale is marked as sent.
    at: f.kind === "stock" ? f.createdAt : letterSentOn(f.sale),
    dueCents: f.due && toCents(f.due.toString()),
    currency: f.currency,
    lines: f.lines,
  }));
  const unknownLetters = unknown.flatMap((sale) => {
    const service = sale.sentAs ?? sale.shippingOption?.service;
    return service
      ? [
          {
            at: letterSentOn(sale),
            dueCents: toCents(service.cost.toString()),
            currency: service.currency,
            to: isStampLetter(service.stampLetter) ? service.stampLetter : null,
          },
        ]
      : [];
  });

  const used = stampsUsed({
    stamps: stamps.map((s) => ({ ...s, kept: s.onHand > 0 || !onLetters.has(s.id) || fromStock.has(s.id) })),
    franked: frankedLetters,
    unknown: unknownLetters,
    since,
  });

  const amounts = new Map<string, { dueCents: number; currency: string; count: number }>();
  for (const letter of [...frankedLetters, ...unknownLetters]) {
    if (letter.at < since || letter.dueCents === null || letter.currency === null) continue;
    const key = `${letter.dueCents} ${letter.currency}`;
    const amount = amounts.get(key) ?? { dueCents: letter.dueCents, currency: letter.currency, count: 0 };
    amounts.set(key, { ...amount, count: amount.count + 1 });
  }

  const warnWeeks = collection.postageStampWarnWeeks;
  return {
    stamps: stamps.map((s) => ({ ...s, ...stampOutlook(s.onHand, used.get(s.id) ?? 0, warnWeeks) })),
    baseCurrency: collection.baseCurrency,
    warnWeeks,
    letters: [...amounts.values()]
      .sort((a, b) => b.count - a.count || b.dueCents - a.dueCents)
      .map(({ dueCents, currency, count }) => ({ due: (dueCents / 100).toFixed(2), currency, count })),
    estimated: unknownLetters.filter((l) => l.at >= since).length,
  };
}

/** From how few weeks on a stamp is running low. */
export async function setPostageStampWarnWeeks(ownerId: string, collectionId: string, weeks: number): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  if (!(STAMP_WARN_WEEKS as readonly number[]).includes(weeks)) {
    throw new PostageStampError(`The warning can be set to ${STAMP_WARN_WEEKS.join(", ")} weeks.`);
  }
  await collectionDb(collectionId).collection.update({
    where: { id: collectionId },
    data: { postageStampWarnWeeks: weeks },
  });
}

/** A sent letter whose stamps are not recorded. */
export interface PastLetter {
  saleId: string;
  saleNo: number;
  sentOn: Date;
  /** The service, with its carrier. */
  service: string;
  due: string;
  currency: string;
  /** The sale's own postage, where one is recorded: it can differ from what the service costs now. */
  postage: string | null;
  postageCurrency: string | null;
}

/** *Past letters*: those still to be filled in, the latest first. One marked *Don't remember* is not here. */
export async function listPastLetters(ownerId: string, collectionId: string): Promise<PastLetter[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const sales = await sentLetters(collectionId, { franking: null });
  return sales
    .flatMap((sale) => {
      const service = sale.sentAs ?? sale.shippingOption?.service;
      return service
        ? [
            {
              saleId: sale.id,
              saleNo: sale.saleNo,
              sentOn: letterSentOn(sale),
              service: `${service.carrier.name} / ${service.name}`,
              due: service.cost.toFixed(2),
              currency: service.currency,
              postage: sale.shippingCost?.toFixed(2) ?? null,
              postageCurrency: sale.shippingCost && sale.shippingCurrency,
            },
          ]
        : [];
    })
    .sort((a, b) => b.sentOn.getTime() - a.sentOn.getTime() || b.saleNo - a.saleNo);
}
