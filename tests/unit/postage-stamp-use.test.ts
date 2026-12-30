import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  lastsText,
  letterSentOn,
  stampOutlook,
  stampsToBuy,
  stampsUsed,
  stampUseSince,
  type FrankedLetter,
  type KeptStamp,
  type RecentLetters,
  type UnknownLetter,
} from "../../src/lib/postage-stamp-use";

// How fast postage stamps go, and which to buy (#3747). Expected values are worked by hand.

const NOW = new Date("2026-12-29T12:00:00Z");
const SINCE = stampUseSince(NOW);
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

const stamp = (id: string, value: string, more: object = {}) => ({
  id,
  mark: null,
  value,
  currency: "PLN",
  abroad: false,
  onHand: 0,
  kept: true,
  ...more,
});
const FIVE = stamp("five", "5.00");
const THREE = stamp("three", "3.00");
const TWO = stamp("two", "2.00");

const franked = (dueCents: number, lines: Record<string, number>, days = 7): FrankedLetter => ({
  at: daysAgo(days),
  dueCents,
  currency: "PLN",
  lines: Object.entries(lines).map(([stampId, quantity]) => ({ stampId, quantity })),
});
const unknown = (dueCents: number, days = 7, more: Partial<UnknownLetter> = {}): UnknownLetter => ({
  at: daysAgo(days),
  dueCents,
  currency: "PLN",
  to: "abroad",
  ...more,
});
const used = (input: { stamps?: object[]; franked?: FrankedLetter[]; unknown?: UnknownLetter[] }) =>
  Object.fromEntries(
    stampsUsed({
      stamps: (input.stamps ?? [FIVE, THREE, TWO]) as Parameters<typeof stampsUsed>[0]["stamps"],
      franked: input.franked ?? [],
      unknown: input.unknown ?? [],
      since: SINCE,
    })
  );

describe("how many stamps went", () => {
  it("adds up the letters of the last twelve weeks", () => {
    assert.deepEqual(
      used({ franked: [franked(1500, { five: 3 }), franked(1000, { five: 2 }, 83), franked(1500, { five: 3 }, 85)] }),
      { five: 5 }
    );
  });

  it("counts a letter with nothing recorded by the others of its amount", () => {
    // Two letters at 15.00: three fives, and five threes. Two more unknown: each a half of both.
    assert.deepEqual(
      used({ franked: [franked(1500, { five: 3 }), franked(1500, { three: 5 })], unknown: [unknown(1500), unknown(1500)] }),
      { five: 6, three: 10 }
    );
  });

  it("averages letters older than twelve weeks too, and only the latest ten", () => {
    assert.deepEqual(used({ franked: [franked(1500, { five: 3 }, 200)], unknown: [unknown(1500)] }), { five: 3 });
    const latest = Array.from({ length: 10 }, (_, i) => franked(1500, { five: 3 }, 100 + i));
    const { five, three } = used({ franked: [franked(1500, { three: 5 }, 300), ...latest], unknown: [unknown(1500)] });
    assert.ok(Math.abs(five - 3) < 1e-9);
    assert.equal(three, undefined);
  });

  it("counts by the suggestion over enough of everything where no other letter says", () => {
    // None on hand of any: 13.00 is still two fives and a three.
    assert.deepEqual(used({ unknown: [unknown(1300), unknown(1300)] }), { five: 4, three: 2 });
    // An old value that was only on a letter filled in later is not one to buy again.
    assert.deepEqual(used({ stamps: [FIVE, THREE, stamp("old", "13.00", { kept: false })], unknown: [unknown(1300)] }), {
      five: 2,
      three: 1,
    });
  });

  it("puts a stamp without a printed value on letters abroad only where it may go", () => {
    const letter = stamp("A", "5.00", { mark: "A" });
    assert.deepEqual(used({ stamps: [letter], unknown: [unknown(500)] }), {});
    assert.deepEqual(used({ stamps: [letter], unknown: [unknown(500, 7, { to: "domestic" })] }), { A: 1 });
  });

  it("leaves out unknown letters that are older, or in another currency", () => {
    assert.deepEqual(used({ unknown: [unknown(1500, 90), unknown(500, 7, { currency: "EUR" })] }), {});
  });
});

describe("which stamps to buy", () => {
  const letters = (dueCents: number, count: number, more: Partial<RecentLetters> = {}): RecentLetters => ({
    dueCents,
    count,
    currency: "PLN",
    to: "abroad",
    ...more,
  });
  const held = (id: string, value: string, onHand: number, more: object = {}) => stamp(id, value, { onHand, ...more });
  const buy = (stamps: object[], recent: RecentLetters[], mostOnLetter = 5) =>
    Object.fromEntries(
      [...stampsToBuy({ stamps: stamps as KeptStamp[], letters: recent, mostOnLetter })].map(([id, need]) => [
        id,
        [need.toBuy, need.fromWeek],
      ])
    );

  it("buys no stamp that others stand in for", () => {
    // Letters at 15.00 and 12.00 used the 4.00 that ran out: now 10 + 2 + 2 + 1, and 10 + 2.
    const stock = [held("ten", "10.00", 10), held("four", "4.00", 0), held("two", "2.00", 16), held("one", "1.00", 22)];
    assert.deepEqual(buy(stock, [letters(1500, 3), letters(1200, 1)]), {});
    // At most three stamps on a letter: 15.00 is 10 + 4 + 1 again, twice in eight weeks.
    assert.deepEqual(buy(stock, [letters(1500, 3), letters(1200, 1)], 3), { four: [2, 0] });
    assert.deepEqual(buy(stock, [letters(1500, 3), letters(1200, 1)], 4), {});
  });

  it("pays the letters from one stock, one after another", () => {
    // Six letters at 4.00 in twelve weeks are four in eight: two from the 2.00, one from the 1.00, and the
    // fourth, in the sixth week, needs one bought.
    const stock = [held("four", "4.00", 0), held("two", "2.00", 4), held("one", "1.00", 4)];
    assert.deepEqual(buy(stock, [letters(400, 6)]), { four: [1, 6] });
    // Two amounts share it: the letters at 2.00 take what the others would have had.
    assert.deepEqual(buy(stock, [letters(400, 3), letters(200, 3)]), {});
    assert.deepEqual(buy(stock.slice(0, 2), [letters(400, 3), letters(200, 3)]), { four: [1, 4] });
  });

  it("rounds up to whole letters, the first of them now", () => {
    assert.deepEqual(buy([held("five", "5.00", 0)], [letters(500, 1)]), { five: [1, 0] });
    assert.deepEqual(buy([held("five", "5.00", 1)], [letters(500, 1)]), {});
    assert.deepEqual(buy([held("five", "5.00", 3)], [letters(500, 12)]), { five: [5, 3] });
  });

  it("buys the fewest, beside the stamps that are there", () => {
    // 9.00 with no odd value on hand: one 5.00 beside two 2.00, not a 5.00 and a 4.00.
    const stock = [held("five", "5.00", 0), held("four", "4.00", 0), held("two", "2.00", 20)];
    assert.deepEqual(buy(stock, [letters(900, 1)]), { five: [1, 0] });
    // Of one 5.00 or one 3.00 bought for 9.00, the one that makes fewer stamps.
    assert.deepEqual(buy([held("five", "5.00", 0), held("three", "3.00", 0), held("two", "2.00", 20)], [letters(900, 1)]), {
      five: [1, 0],
    });
    // Two of one kind, where one does not do.
    assert.deepEqual(buy([held("five", "5.00", 1)], [letters(1500, 1)]), { five: [2, 0] });
  });

  it("asks of an amount only what the kinds kept can do", () => {
    // 13.00 is overpaid by 2.00 with fives alone: three of them pay it, and no more are asked for.
    assert.deepEqual(buy([held("five", "5.00", 6)], [letters(1300, 3)]), {});
    assert.deepEqual(buy([held("five", "5.00", 5)], [letters(1300, 3)]), { five: [1, 4] });
    // 10.00 in ones is ten stamps whatever the setting says.
    assert.deepEqual(buy([held("one", "1.00", 20)], [letters(1000, 3)]), {});
    // A worse overpayment than a kind that ran out would give is not paid.
    assert.deepEqual(buy([held("five", "5.00", 9), held("three", "3.00", 0)], [letters(1300, 1)]), { three: [1, 0] });
    assert.deepEqual(buy([held("five", "5.00", 9)], [letters(500, 3, { currency: "EUR" })]), {});
  });

  it("neither counts on nor buys a stamp that may not go there, or an old value", () => {
    const mark = held("A", "5.00", 9, { mark: "A" });
    assert.deepEqual(buy([mark, held("five", "5.00", 0)], [letters(500, 1)]), { five: [1, 0] });
    assert.deepEqual(buy([mark, held("five", "5.00", 0)], [letters(500, 1, { to: "domestic" })]), {});
    assert.deepEqual(buy([held("old", "13.00", 0, { kept: false }), held("five", "5.00", 0)], [letters(1300, 1)]), {
      five: [3, 0],
    });
  });
});

describe("what the stock comes to", () => {
  it("lasts at the pace it goes, or until a letter needs one", () => {
    assert.deepEqual(stampOutlook(22, 16, undefined, 4), { went: 16, lastsWeeks: 16.5, runningLow: false, toBuy: 0 });
    assert.deepEqual(stampOutlook(4, 12, { toBuy: 6, fromWeek: 3 }, 4), {
      went: 12,
      lastsWeeks: 3,
      runningLow: true,
      toBuy: 6,
    });
    // Not used so far, and a letter is coming that needs it.
    assert.deepEqual(stampOutlook(1, 0, { toBuy: 2, fromWeek: 5 }, 4), { went: 0, lastsWeeks: 5, runningLow: false, toBuy: 2 });
    assert.deepEqual(stampOutlook(0, 0, undefined, 4), { went: 0, lastsWeeks: null, runningLow: false, toBuy: 0 });
  });

  it("is not low for running out, only for a letter that needs it within the warning", () => {
    assert.deepEqual(stampOutlook(0, 3, undefined, 4), { went: 3, lastsWeeks: 0, runningLow: false, toBuy: 0 });
    assert.equal(stampOutlook(4, 12, { toBuy: 1, fromWeek: 4 }, 4).runningLow, false);
    assert.equal(stampOutlook(4, 12, { toBuy: 1, fromWeek: 4 }, 6).runningLow, true);
  });

  it("says how long in words", () => {
    assert.equal(lastsText({ onHand: 0, lastsWeeks: 0 }), "none left");
    assert.equal(lastsText({ onHand: 3, lastsWeeks: null }), "not used");
    // Some are there, and the next letter needs more.
    assert.equal(lastsText({ onHand: 2, lastsWeeks: 0 }), "less than a week");
    assert.equal(lastsText({ onHand: 2, lastsWeeks: 1.2 }), "1 week");
    assert.equal(lastsText({ onHand: 2, lastsWeeks: 4 }), "4 weeks");
    assert.equal(lastsText({ onHand: 2, lastsWeeks: 80 }), "over a year");
  });
});

describe("when a letter went", () => {
  const soldAt = new Date("2026-05-01");
  const event = (status: string, day: string) => ({ status, changedAt: new Date(day) });

  it("is when the sale became Sent", () => {
    const statusEvents = [event("received", "2026-05-20"), event("ordered", "2026-05-01"), event("sent", "2026-05-04")];
    assert.deepEqual(letterSentOn({ soldAt, statusEvents }), new Date("2026-05-04"));
  });

  it("is the date of a sale that was entered already sent", () => {
    assert.deepEqual(letterSentOn({ soldAt, statusEvents: [event("sent", "2026-12-20")] }), soldAt);
    assert.deepEqual(letterSentOn({ soldAt, statusEvents: [] }), soldAt);
  });
});
