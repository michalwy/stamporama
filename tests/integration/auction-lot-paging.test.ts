import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import {
  createAuctionSale,
  listAuctionLots,
  type AuctionLotFilters,
} from "../../src/lib/auctions";

// Lots that end at the same moment, read page by page (#3594). An auction house closes a whole session
// at one time, and PostgreSQL promises no order among rows that are equal in what they are ordered by,
// so without a last key of its own a lot may be on two pages or on none.

const PAGE_SIZE = 5;
/** Lots of each kind: several pages of every list below, and no whole number of them. */
const LOTS = 33;

describe("auction lots that end at the same moment, page by page (#3594)", () => {
  let userId: string;
  let collectionId: string;
  let saleId: string;
  const ids = { open: [] as string[], ended: [] as string[], won: [] as string[] };

  before(async () => {
    const ts = Date.now();
    userId = `test-user-auctionpaging-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User auctionpaging-${ts}`,
        email: `test-auctionpaging-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-auctionpaging-${ts}`,
          name: `Collection auctionpaging-${ts}`,
          baseCurrency: "EUR",
          ownerId: userId,
        },
      })
    ).id;
    const sellerId = (
      await prisma.contact.create({ data: { collectionId, name: "Köhler", seller: true } })
    ).id;
    const platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Philasearch" } })
    ).id;
    saleId = await createAuctionSale(userId, collectionId, {
      sellerId,
      platformId,
      name: "Köhler 385",
      url: null,
      endsAt: null,
      currency: "EUR",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });

    // One moment of tracking for every lot too, which is what the mixed list is ordered by.
    const createdAt = new Date(ts - 7 * 24 * 60 * 60 * 1000);
    const inAnHour = new Date(ts + 60 * 60 * 1000);
    const anHourAgo = new Date(ts - 60 * 60 * 1000);
    const kinds = {
      open: { status: "open", endsAt: inAnHour },
      ended: { status: "open", endsAt: anHourAgo },
      won: { status: "closed", endsAt: anHourAgo, myBid: "20.00", finalPrice: "10.00" },
    } as const;
    // The kinds take turns, so that no list is one unbroken run of the table.
    for (let i = 0; i < LOTS; i++) {
      for (const kind of ["open", "ended", "won"] as const) {
        const lot = await prisma.auctionLot.create({
          data: {
            collectionId,
            auctionSaleId: saleId,
            auctionLotNo: ids.open.length + ids.ended.length + ids.won.length + 1,
            lotNo: `${kind}-${i}`,
            createdAt,
            ...kinds[kind],
          },
          select: { id: true },
        });
        ids[kind].push(lot.id);
      }
    }
  });

  /** Every page of the list, in the order the pages are read. */
  const readPages = async (filters: AuctionLotFilters) => {
    const seen: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = await listAuctionLots(userId, collectionId, {
        ...filters,
        offset,
        pageSize: PAGE_SIZE,
      });
      seen.push(...page.items.map((lot) => lot.id));
      offset = page.nextCursor === null ? null : Number(page.nextCursor);
    }
    return seen;
  };

  // Every branch of `lotOrderBy`, with the lots its list holds.
  const lists: {
    name: string;
    filters: () => AuctionLotFilters;
    expected: () => string[];
  }[] = [
    { name: "the default list", filters: () => ({}), expected: () => [...ids.open, ...ids.ended] },
    {
      name: "a closing window still ahead",
      filters: () => ({ closing: "week" }),
      expected: () => ids.open,
    },
    {
      name: "lots that have ended",
      filters: () => ({ closing: "ended", includeClosed: true }),
      expected: () => [...ids.ended, ...ids.won],
    },
    {
      name: "the pending outcome",
      filters: () => ({ outcome: "pending" }),
      expected: () => [...ids.open, ...ids.ended],
    },
    { name: "a closed outcome", filters: () => ({ outcome: "won" }), expected: () => ids.won },
    {
      name: "won and not yet purchased",
      filters: () => ({ notPurchased: true }),
      expected: () => ids.won,
    },
    {
      name: "open and closed together",
      filters: () => ({ includeClosed: true }),
      expected: () => [...ids.open, ...ids.ended, ...ids.won],
    },
    {
      name: "one sale's lots",
      filters: () => ({ saleId }),
      expected: () => [...ids.open, ...ids.ended, ...ids.won],
    },
  ];

  for (const { name, filters, expected } of lists) {
    it(`shows each lot exactly once: ${name}`, async () => {
      const seen = await readPages(filters());
      assert.deepEqual([...seen].sort(), [...expected()].sort());
    });
  }
});
