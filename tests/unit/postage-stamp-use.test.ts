import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  lastsText,
  letterSentOn,
  stampOutlook,
  stampsUsed,
  stampUseSince,
  type FrankedLetter,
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

describe("what the stock comes to", () => {
  // The four stamps of the picture the owner agreed to: on hand, used in 12 weeks, lasts, to buy.
  for (const [onHand, went, lasts, low, buy] of [
    [14, 38, "4 weeks", false, 12],
    [4, 14, "3 weeks", true, 6],
    [22, 16, "16 weeks", false, 0],
    [9, 9, "12 weeks", false, 0],
  ] as const) {
    it(`${onHand} on hand and ${went} used`, () => {
      const outlook = stampOutlook(onHand, went, 4);
      assert.deepEqual([outlook.went, lastsText(outlook), outlook.runningLow, outlook.toBuy], [went, lasts, low, buy]);
    });
  }

  it("is low at none left, and never for a stamp that is not used", () => {
    assert.deepEqual(stampOutlook(0, 6, 4), { went: 6, lastsWeeks: 0, runningLow: true, toBuy: 4 });
    assert.equal(lastsText(stampOutlook(0, 6, 4)), "none left");
    assert.deepEqual(stampOutlook(0, 0, 4), { went: 0, lastsWeeks: null, runningLow: false, toBuy: 0 });
    assert.equal(lastsText(stampOutlook(3, 0, 4)), "not used");
  });

  it("follows the warning, which is not reached at exactly so many weeks", () => {
    assert.equal(stampOutlook(4, 12, 4).runningLow, false);
    assert.equal(stampOutlook(4, 12, 6).runningLow, true);
    // Thirds added up: still four weeks, and nothing more to buy than a whole number says.
    const thirds = Array.from({ length: 36 }, () => 1 / 3).reduce((a, b) => a + b, 0);
    assert.deepEqual([stampOutlook(4, thirds, 4).runningLow, stampOutlook(4, thirds, 4).toBuy], [false, 4]);
  });

  it("says short and long times in words", () => {
    assert.equal(lastsText({ lastsWeeks: 0.5 }), "less than a week");
    assert.equal(lastsText({ lastsWeeks: 1.2 }), "1 week");
    assert.equal(lastsText({ lastsWeeks: 80 }), "over a year");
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
