import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isApiError } from "../../src/lib/agent-api/errors";
import { resolveSeller } from "../../src/lib/agent-api/purchase-reads";
import type { ShareAddress, ShareAddressRefusal } from "../../src/lib/share-address";
import {
  AGENT_SALE_STATUSES,
  buyer,
  parseCopyRefs,
  parseSalePrice,
  buyerChoiceLink,
  buyerLinkState,
  saleFollowUp,
  saleRecord,
  saleRow,
} from "../../src/lib/agent-api/sale-reads";

// The sale projections and the price rule (#1949) — what an agent is told about a sale, and what it
// may send as the price of a sold set.
//
// Pure and structurally typed, so this file holds the decisions. That `SaleListItem` and `SaleDetail`
// satisfy the row shapes is `tsc`'s answer where the handlers call these, and
// `tests/integration/agent-api-sales.test.ts` answers it against a real database.

function refusal(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    assert.ok(isApiError(error), `expected an ApiError, got ${String(error)}`);
    return error.message;
  }
  assert.fail("expected a refusal");
}

const REVIEW = { at: "2026-10-16T10:00:00.000Z", created: true, actions: ["added offer #12 at 15.00 PLN"] };

describe("the sale row (#1949)", () => {
  const row = {
    id: "s1",
    saleNo: 7,
    platformName: "Facebook",
    buyerName: "Jan Nowak",
    status: "ordered",
    soldAt: new Date("2026-10-15T00:00:00.000Z"),
    currency: "PLN",
    lineCount: 2,
    itemCount: 5,
    grossProceeds: "30.00",
    netProceeds: "30.00",
    baseCurrency: "PLN",
    externalRef: null,
    transactionUrl: null,
    note: "Promised a free stockcard.\nShip after the 20th.",
    apiReview: REVIEW,
    // What the screen's row carries and an agent is not told.
    pendingSetChoiceCount: 0,
    createdAt: new Date(),
  };

  it("states the sale in the screen's figures, the day as yyyy-mm-dd, and the marker", () => {
    assert.deepEqual(saleRow(row, "/c/x/sales/s1"), {
      id: "s1",
      saleNo: 7,
      platform: "Facebook",
      buyer: "Jan Nowak",
      status: "ordered",
      soldAt: "2026-10-15",
      currency: "PLN",
      sets: 2,
      copies: 5,
      gross: "30.00",
      net: "30.00",
      baseCurrency: "PLN",
      externalRef: null,
      transactionUrl: null,
      note: "Promised a free stockcard.\nShip after the 20th.",
      toReview: REVIEW,
      path: "/c/x/sales/s1",
    });
  });

  it("says nothing waits when there is no marker", () => {
    assert.equal(saleRow({ ...row, apiReview: null }, "/p").toReview, null);
  });
});

describe("the sale record (#1949)", () => {
  const detail = {
    id: "s1",
    saleNo: 7,
    platformName: "Facebook",
    buyerId: "c1",
    buyerName: "Jan Nowak",
    status: "paid",
    soldAt: new Date("2026-10-15T00:00:00.000Z"),
    currency: "PLN",
    baseCurrency: "PLN",
    externalRef: null,
    transactionUrl: null,
    note: null,
    lines: [
      {
        id: "l1",
        offerId: "o1",
        offerSetId: "set1",
        fromPlatformName: "Colnect",
        setLabel: "Set 1",
        price: "15.00",
        itemLabels: ["Mi 100", "Mi 101"],
        setChoicePending: false,
        freeExtra: false,
        setChosenByBuyerAt: "2026-10-16T09:00:00.000Z",
        // What the screen's line carries and an agent is not told.
        netBase: "15.00",
      },
      {
        id: "l2",
        offerId: null,
        offerSetId: "set9",
        fromPlatformName: null,
        setLabel: "Set 9",
        price: "5.00",
        itemLabels: [],
        setChoicePending: true,
        freeExtra: true,
      },
    ],
    grossProceeds: "20.00",
    buyerHandling: "3.00",
    buyerPaidTotal: null,
    commission: null,
    shippingCost: "8.50",
    shippingCurrency: "PLN",
    netProceeds: "14.50",
    cancelReason: null as string | null,
    cancelledAt: null as Date | null,
    cancelledLines: [] as {
      offerId: string | null;
      offerNo: number | null;
      title: string;
      numbers: string | null;
      price: string;
      offerOutcome: string | null;
    }[],
    apiReview: null,
  };

  it("names each line's offer by the number the collector calls it, and a line whose offer is gone by none", () => {
    const record = saleRecord(detail, new Map([["o1", 12]]), "/c/x/sales/s1");
    assert.deepEqual(record.lines, [
      {
        id: "l1",
        offerId: "o1",
        offerNo: 12,
        fromPlatform: "Colnect",
        setId: "set1",
        set: "Set 1",
        price: "15.00",
        copies: ["Mi 100", "Mi 101"],
        setChoicePending: false,
        freeExtra: false,
        chosenByBuyerAt: "2026-10-16T09:00:00.000Z",
      },
      {
        id: "l2",
        offerId: null,
        offerNo: null,
        fromPlatform: null,
        setId: "set9",
        set: "Set 9",
        price: "5.00",
        copies: [],
        setChoicePending: true,
        freeExtra: true,
        chosenByBuyerAt: null,
      },
    ]);
    assert.deepEqual(record.buyer, { id: "c1", name: "Jan Nowak" });
    assert.equal(record.net, "14.50");
    assert.equal(record.soldAt, "2026-10-15");
    assert.equal(record.note, null);
  });

  it("states the collector's note as written, line breaks kept (#2379)", () => {
    const note = "Agreed: two parcels.\nBuyer pays the second postage.";
    assert.equal(saleRecord({ ...detail, note }, new Map(), "/p").note, note);
  });

  it("states an anonymous sale's buyer as absent", () => {
    assert.equal(saleRecord({ ...detail, buyerId: null, buyerName: null }, new Map(), "/p").buyer, null);
  });

  it("states a sale that is not cancelled as not cancelled (#2500)", () => {
    assert.equal(saleRecord(detail, new Map(), "/p").cancelled, null);
  });

  it("states a cancelled sale's when, why and what it had sold, with what became of each offer (#2500)", () => {
    const record = saleRecord(
      {
        ...detail,
        status: "cancelled",
        lines: [],
        cancelReason: "Not paid",
        cancelledAt: new Date("2026-11-13T10:00:00.000Z"),
        cancelledLines: [
          { offerId: "o1", offerNo: 12, title: "Polska 1950", numbers: "Fi 500", price: "15.00", offerOutcome: "withdrawn" },
          { offerId: null, offerNo: null, title: "Free extras", numbers: null, price: "0.00", offerOutcome: null },
        ],
      },
      new Map(),
      "/p"
    );
    assert.equal(record.status, "cancelled");
    assert.deepEqual(record.cancelled, {
      at: "2026-11-13T10:00:00.000Z",
      reason: "Not paid",
      lines: [
        { offerId: "o1", offerNo: 12, set: "Polska 1950", numbers: "Fi 500", price: "15.00", offer: "withdrawn" },
        { offerId: null, offerNo: null, set: "Free extras", numbers: null, price: "0.00", offer: null },
      ],
    });
  });
});

describe("the buyer (#1949)", () => {
  it("is who it is, its profiles and how it was found — nothing personal rides along", () => {
    const contact = {
      id: "c1",
      name: "Jan Nowak",
      facebookProfileUrls: ["https://www.facebook.com/jan.nowak"],
      email: "jan@example.com",
      phone: "+48 600 700 800",
    };
    assert.deepEqual(buyer(contact, "profile"), {
      id: "c1",
      name: "Jan Nowak",
      facebookProfile: "https://www.facebook.com/jan.nowak",
      facebookProfiles: ["https://www.facebook.com/jan.nowak"],
      found: "profile",
    });
  });

  it("names the profile it was asked by when the buyer has several, else the first (#2042)", () => {
    const contact = {
      id: "c1",
      name: "Jan Nowak",
      facebookProfileUrls: ["https://www.facebook.com/jan.nowak", "https://www.facebook.com/jan.2"],
    };
    assert.equal(buyer(contact, "profile", "https://www.facebook.com/jan.2").facebookProfile, "https://www.facebook.com/jan.2");
    assert.equal(buyer(contact, "name", "https://www.facebook.com/other").facebookProfile, "https://www.facebook.com/jan.nowak");
    assert.equal(buyer({ ...contact, facebookProfileUrls: [] }, "name").facebookProfile, null);
  });

  it("is refused, when unknown, with the operation that adds a buyer rather than a seller", () => {
    const message = refusal(() =>
      resolveSeller("Zbigniew", [{ id: "c1", name: "Jan Nowak", fullName: null }], "buyer", {
        who: "buyer",
        operation: "find_or_create_buyer",
      })
    );
    assert.match(message, /If the buyer is somebody new, create them with `find_or_create_buyer` first/);
  });
});

describe("a sold set's price (#1949)", () => {
  it("takes an amount to the cent and writes it to two decimals", () => {
    assert.equal(parseSalePrice("15", "price"), "15.00");
    assert.equal(parseSalePrice(" 15.5 ", "price"), "15.50");
    assert.equal(parseSalePrice("0", "price"), "0.00");
  });

  it("refuses a third decimal, a comma, a sign or a word, rather than guessing", () => {
    for (const value of ["15.005", "15,50", "-3", "fifteen", "15 PLN"]) {
      assert.match(refusal(() => parseSalePrice(value, "price")), /is not a price for "price"/, value);
    }
  });
});

describe("the sale statuses (#1949)", () => {
  it("are the lifecycle, in order, then cancelled (#2500)", () => {
    assert.deepEqual([...AGENT_SALE_STATUSES], ["ordered", "paid", "packed", "sent", "received", "cancelled"]);
  });
});

describe("the copies sell_copies names (#2531)", () => {
  it("splits ids from copy numbers, written with the # or without, each once", () => {
    assert.deepEqual(parseCopyRefs(["cmabc123", "#12", "12", " 0013 ", "cmabc123"], "copies"), {
      ids: ["cmabc123"],
      numbers: [12, 13],
    });
  });

  it("refuses a blank entry and a # that is no number, rather than skipping them", () => {
    assert.match(refusal(() => parseCopyRefs(["#12", "  "], "copies")), /empty entry/);
    assert.match(refusal(() => parseCopyRefs(["#twelve"], "copies")), /is not a copy number/);
  });
});

describe("a sale's follow-up state (#2982)", () => {
  const NOW = new Date("2026-12-11T12:00:00.000Z");
  const share = {
    createdAt: "2026-12-10T08:00:00.000Z",
    expiresAt: null as string | null,
    lastUsedAt: "2026-12-10T19:30:00.000Z" as string | null,
    language: "de" as string | null,
    choiceLockedAt: null as string | null,
    choiceConfirmedAt: null as string | null,
    // What the screen's share state carries and an agent is never told.
    address: "/s/secret-token",
  };
  const detail = {
    status: "paid",
    share,
    lines: [
      { setChoicePending: true },
      { setChoicePending: false },
      { setChoicePending: true },
    ],
    allItemsPacked: false,
    unpackedItemCount: 3,
    shippingOptionName: "Registered letter",
    sentAs: {
      serviceName: "Priority registered",
      carrierName: "Poczta Polska",
    },
    carrierName: "Poczta Polska",
    trackingCode: "RR123456789PL" as string | null,
    trackingUrl: "https://example.test/track/RR123456789PL" as string | null,
    buyerRating: "positive" as string | null,
    buyerRatedAt: new Date("2026-12-11T10:00:00.000Z") as Date | null,
  };

  it("reads the link's state: confirmed over locked, either over expired, the moment of expiry counting as passed", () => {
    assert.equal(buyerLinkState(share, NOW), "open");
    assert.equal(
      buyerLinkState({ ...share, expiresAt: "2026-12-11T13:00:00.000Z" }, NOW),
      "open",
    );
    assert.equal(
      buyerLinkState({ ...share, expiresAt: NOW.toISOString() }, NOW),
      "expired",
    );
    const locked = {
      ...share,
      expiresAt: "2026-12-11T11:00:00.000Z",
      choiceLockedAt: "2026-12-11T10:00:00.000Z",
    };
    assert.equal(buyerLinkState(locked, NOW), "locked");
    assert.equal(
      buyerLinkState(
        { ...locked, choiceConfirmedAt: "2026-12-11T09:59:00.000Z" },
        NOW,
      ),
      "confirmed",
    );
  });

  it("states the link, packing, shipping and rating, and never the link's address", () => {
    const followUp = saleFollowUp(detail, NOW);
    assert.deepEqual(followUp, {
      buyerLink: {
        state: "open",
        choiceOpen: true,
        createdAt: "2026-12-10T08:00:00.000Z",
        expiresAt: null,
        lastOpenedAt: "2026-12-10T19:30:00.000Z",
        language: "de",
        lockedAt: null,
        confirmedByBuyerAt: null,
      },
      setChoicesPending: 2,
      packing: { allCopiesPacked: false, unpackedCopies: 3 },
      shipping: {
        option: "Registered letter",
        service: "Priority registered",
        carrier: "Poczta Polska",
        trackingCode: "RR123456789PL",
        trackingUrl: "https://example.test/track/RR123456789PL",
      },
      buyerRating: { rating: "positive", at: "2026-12-11T10:00:00.000Z" },
      ratingDue: false,
    });
    assert.ok(!JSON.stringify(followUp).includes("secret-token"));
  });

  it("says the choice is closed once the sale is packed or cancelled, whatever the link's own state", () => {
    assert.equal(
      saleFollowUp({ ...detail, status: "packed" }, NOW).buyerLink?.state,
      "open",
    );
    assert.equal(
      saleFollowUp({ ...detail, status: "packed" }, NOW).buyerLink?.choiceOpen,
      false,
    );
    assert.equal(
      saleFollowUp({ ...detail, status: "cancelled" }, NOW).buyerLink
        ?.choiceOpen,
      false,
    );
    const expired = { ...share, expiresAt: "2026-12-11T11:00:00.000Z" };
    assert.equal(
      saleFollowUp({ ...detail, share: expired }, NOW).buyerLink?.choiceOpen,
      false,
    );
  });

  it("states a sale with no link, no tracking and no rating as such", () => {
    const followUp = saleFollowUp(
      {
        ...detail,
        share: null,
        sentAs: null,
        trackingCode: null,
        trackingUrl: null,
        buyerRating: null,
        buyerRatedAt: null,
      },
      NOW,
    );
    assert.equal(followUp.buyerLink, null);
    assert.equal(followUp.shipping.service, null);
    assert.equal(followUp.shipping.trackingCode, null);
    assert.equal(followUp.buyerRating, null);
  });
});

describe("the address of the buyer's copy-choice link (#3678)", () => {
  const NOW = new Date("2026-12-26T12:00:00.000Z");
  const TOKEN = "stmps_the-buyers-key";
  const share = {
    createdAt: "2026-12-20T08:00:00.000Z",
    expiresAt: "2026-12-28T20:00:00.000Z" as string | null,
    lastUsedAt: null,
    language: "de" as string | null,
    choiceLockedAt: null as string | null,
    choiceConfirmedAt: null as string | null,
    address: { readable: true, token: TOKEN } as ShareAddress,
  };
  const sale = { id: "sale-1", saleNo: 12, status: "paid" };
  const give = (of: Partial<typeof sale>, link: typeof share | null, origin: string | null = "https://stamps.example") =>
    buyerChoiceLink({ ...sale, ...of }, link, origin, NOW);

  it("is given with its expiry and language while the buyer can still choose", () => {
    for (const status of ["ordered", "paid"]) {
      assert.deepEqual(give({ status }, share), {
        saleId: "sale-1",
        saleNo: 12,
        url: `https://stamps.example/s/${TOKEN}`,
        expiresAt: "2026-12-28T20:00:00.000Z",
        language: "de",
      });
    }
    const open = give({}, { ...share, expiresAt: null, language: null });
    assert.deepEqual([open.expiresAt, open.language], [null, null]);
  });

  it("is a bare path where the installation does not know its own address", () => {
    assert.equal(give({}, share, null).url, `/s/${TOKEN}`);
  });

  it("is refused otherwise, each time with its own reason and never with the address", () => {
    const locked = { ...share, choiceLockedAt: "2026-12-25T10:00:00.000Z" };
    const unreadable = (reason: ShareAddressRefusal) => ({ ...share, address: { readable: false, reason } as ShareAddress });
    const cases: [string, () => unknown, RegExp][] = [
      ["never made", () => give({}, null), /has no copy-choice link/],
      ["locked", () => give({}, locked), /collector has locked/],
      ["confirmed", () => give({}, { ...locked, choiceConfirmedAt: "2026-12-25T10:00:00.000Z" }), /buyer has confirmed/],
      ["expired", () => give({}, { ...share, expiresAt: NOW.toISOString() }), /has expired/],
      ["packed", () => give({ status: "packed" }, share), /already packed/],
      ["sent", () => give({ status: "sent" }, share), /already been sent/],
      ["received", () => give({ status: "received" }, share), /already been sent/],
      ["cancelled", () => give({ status: "cancelled" }, share), /is cancelled/],
      ["made before addresses were kept", () => give({}, unreadable("legacy")), /before Stamporama kept a copy/],
      ["sealed with another key", () => give({}, unreadable("unreadable")), /has changed since/],
      ["made without a key", () => give({}, unreadable("unconfigured")), /set the key first/],
    ];
    for (const [name, call, reason] of cases) {
      assert.throws(
        call,
        (error: unknown) => {
          assert.ok(isApiError(error), name);
          assert.equal(error.code, "invalid_request", name);
          assert.match(error.message, reason, name);
          assert.ok(!JSON.stringify(error.toBody()).includes(TOKEN), name);
          return true;
        },
        name
      );
    }
  });
});
