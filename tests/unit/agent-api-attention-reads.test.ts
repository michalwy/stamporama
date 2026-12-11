import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isApiError } from "../../src/lib/agent-api/errors";
import {
  actionItems,
  completenessSummary,
  incompleteChecklist,
  profitAndLoss,
  readCompletenessYear,
  readIsoDay,
} from "../../src/lib/agent-api/attention-reads";

// What needs the collector's attention (#2982) — the projections of the notification centre, the
// profit and loss screen and the Completeness screen, and the two refusals an agent needs that a
// screen does not: a year or a day that the screen would quietly read as *everything*.
//
// Pure and structurally typed; that the screens' own payloads satisfy these shapes is `tsc`'s answer
// where the handlers call them, and `tests/integration/agent-api-attention.test.ts` answers it
// against a real database.

function refusal(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    assert.ok(isApiError(error), `expected an ApiError, got ${String(error)}`);
    return error.message;
  }
  assert.fail("expected a refusal");
}

describe("the action items (#2982)", () => {
  it("names each group and row, turns the screen's links into paths, and drops what the panel keeps for itself", () => {
    // The panel's own payload, with what it keeps for itself (`key`, `collapsed`).
    const screen = {
      total: 4,
      severity: "critical",
      groups: [
        {
          id: "double-sale",
          title: "May sell twice",
          severity: "critical",
          count: 3,
          href: "listing?attention=double",
          collapsed: false,
          items: [
            {
              key: "k1",
              label: "Offer #12",
              detail: "Mi 100 · sold on Allegro",
              at: null,
              href: "offers/o12",
            },
          ],
        },
        {
          id: "lots-closing",
          title: "Lots closing",
          severity: "warning",
          count: 1,
          href: "auctions",
          collapsed: true,
          items: [
            {
              key: "k2",
              label: "Lot 7",
              detail: null,
              at: "2026-12-11T18:00:00.000Z",
              href: "auctions/l7",
            },
          ],
        },
      ],
    };
    const result = actionItems(screen, (href) => `/c/main/${href}`);
    assert.deepEqual(result, {
      total: 4,
      severity: "critical",
      groups: [
        {
          id: "double-sale",
          title: "May sell twice",
          severity: "critical",
          count: 3,
          items: [
            {
              label: "Offer #12",
              detail: "Mi 100 · sold on Allegro",
              at: null,
              path: "/c/main/offers/o12",
            },
          ],
          path: "/c/main/listing?attention=double",
        },
        {
          id: "lots-closing",
          title: "Lots closing",
          severity: "warning",
          count: 1,
          items: [
            {
              label: "Lot 7",
              detail: null,
              at: "2026-12-11T18:00:00.000Z",
              path: "/c/main/auctions/l7",
            },
          ],
          path: "/c/main/auctions",
        },
      ],
    });
  });
});

describe("a day sent to profit and loss (#2982)", () => {
  it("takes a calendar day, and nothing sent as none", () => {
    assert.equal(readIsoDay("2026-02-28", "from"), "2026-02-28");
    assert.equal(readIsoDay(" 2024-02-29 ", "to"), "2024-02-29");
    assert.equal(readIsoDay(null, "from"), null);
  });

  it("refuses what is not a real day, rather than reading it as no bound", () => {
    for (const value of ["2026-02-30", "2025-02-29", "2026-13-01", "2026-1-5", "yesterday", "2026-12"]) {
      assert.match(
        refusal(() => readIsoDay(value, "to")),
        /"to" is .* not a calendar day\. Send it as YYYY-MM-DD/
      );
    }
  });
});

describe("the profit and loss projection (#2982)", () => {
  const figures = (proceeds: string | null, cost: string | null, profit: string | null) => ({
    copyCount: 4,
    countedCount: 3,
    leftOut: {
      costPending: 1,
      noCost: 0,
      noOpeningValue: 0,
      noRate: 0,
      unsplittable: 0,
    },
    proceeds,
    cost,
    profit,
  });
  const row = {
    saleCount: 2,
    sales: figures("40.00", "25.00", "15.00"),
    writeOff: {
      copyCount: 1,
      countedCount: 1,
      costPending: 0,
      noCost: 0,
      noOpeningValue: 0,
      cost: "5.00",
    },
    result: "10.00",
  };

  it("names the figures in the agent's words and drops the zero reasons", () => {
    const report = profitAndLoss({
      baseCurrency: "PLN",
      range: { from: "2026-11-01", to: null },
      granularity: "month",
      total: row,
      periods: [{ ...row, key: "2026-11", label: "November 2026" }],
      platforms: [
        {
          platformName: "Colnect",
          saleCount: 2,
          sales: figures("40.00", "25.00", "15.00"),
        },
      ],
    });
    const salesProfit = {
      copies: 4,
      counted: 3,
      leftOut: { costPending: 1 },
      proceeds: "40.00",
      cost: "25.00",
      profit: "15.00",
    };
    const total = {
      sales: 2,
      salesProfit,
      writeOff: { copies: 1, counted: 1, leftOut: {}, cost: "5.00" },
      result: "10.00",
    };
    assert.deepEqual(report, {
      baseCurrency: "PLN",
      from: "2026-11-01",
      to: null,
      by: "month",
      total,
      periods: [{ period: "2026-11", label: "November 2026", ...total }],
      platforms: [{ platform: "Colnect", sales: 2, salesProfit }],
    });
  });
});

describe("a year sent to the completeness report (#2982)", () => {
  it("reads a year, none, a decade and a span with either end open", () => {
    assert.deepEqual(readCompletenessYear(null), {});
    assert.deepEqual(readCompletenessYear("1951"), { year: 1951 });
    assert.deepEqual(readCompletenessYear("none"), { year: "none" });
    assert.deepEqual(readCompletenessYear("1950s"), {
      yearFrom: 1950,
      yearTo: 1959,
    });
    assert.deepEqual(readCompletenessYear("1950-1955"), {
      yearFrom: 1950,
      yearTo: 1955,
    });
    assert.deepEqual(readCompletenessYear("1950-"), { yearFrom: 1950 });
    assert.deepEqual(readCompletenessYear("-1918"), { yearTo: 1918 });
  });

  it("refuses what the screen would quietly read as every year", () => {
    for (const value of ["all", "nineteen fifty", "1950-55-60", ""]) {
      assert.match(
        refusal(() => readCompletenessYear(value)),
        /"year" is .* which is not a year/
      );
    }
  });
});

describe("the completeness projection (#2982)", () => {
  it("states the summary with its percent, and an incomplete checklist with what it is missing", () => {
    assert.deepEqual(completenessSummary({ held: 7, total: 10, completeChecklists: 1, checklists: 3 }, 70), {
      held: 7,
      total: 10,
      percent: 70,
      completeChecklists: 1,
      checklists: 3,
    });
    assert.deepEqual(
      incompleteChecklist({
        checklistId: "cl1",
        name: "Basic set",
        kind: "standard",
        issueId: "i1",
        issueName: "Olympic Games",
        issueYear: 1952,
        owned: 2,
        requiredCount: 5,
      }),
      {
        checklistId: "cl1",
        checklist: "Basic set",
        type: "standard",
        issueId: "i1",
        issue: "Olympic Games",
        issueYear: 1952,
        held: 2,
        required: 5,
        missing: 3,
      }
    );
  });

  it("leaves out an issue's name and year it does not have", () => {
    const row = incompleteChecklist({
      checklistId: "cl2",
      name: "Set",
      kind: "specialised",
      issueId: "i2",
      issueName: null,
      issueYear: null,
      owned: 0,
      requiredCount: 1,
    });
    assert.ok(!("issue" in row));
    assert.ok(!("issueYear" in row));
  });
});
