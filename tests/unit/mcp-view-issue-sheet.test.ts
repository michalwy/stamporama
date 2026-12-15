import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildViewHtml, externalReferences } from "../../scripts/mcp-views/build";
import { buildIssueSheet, issueSheetGapCount, type IssueSheetInputs } from "../../src/lib/agent-api/issue-sheet";
import {
  checklistMissing,
  fixMessage,
  gapChips,
  gapGroups,
  gapTotal,
  heldText,
  issueTitle,
  priceText,
  readSheet,
} from "../../mcp-views/issue-sheet/sheet";

// **The issue sheet (#3239)**: how the answer is put together from the tools' own answers, how the
// view reads it, the message *Ask Claude to fix* sends, and the built view. The answer against a
// real collection — and its agreement with `find_missing_catalogue_prices` and `find_checklist_gaps`
// — is `tests/integration/agent-api-issue-sheet.test.ts`.

const ISSUE_SHEET_DIRECTORY = path.join(fileURLToPath(new URL("../..", import.meta.url)), "mcp-views", "issue-sheet");

function inputs(over: Partial<IssueSheetInputs> = {}): IssueSheetInputs {
  return {
    issue: {
      issueId: "iss1",
      issueNo: 412,
      name: "Olympic Games Rome",
      year: 1960,
      area: "Poland",
      catalogRanges: ["Fi 1025–27"],
      path: "/c/mine/issues/iss1",
    },
    url: "https://stamps.example/c/mine/issues/iss1",
    edition: { name: "Fischer 2026", currency: "PLN" },
    conditions: [{ name: "Mint never hinged", abbreviation: "**" }, { name: "Hinged", abbreviation: "*" }],
    rows: [
      {
        stampId: "s1",
        stampNo: 1,
        label: "Fi 1025",
        name: "Running",
        depth: 0,
        prices: [
          { condition: "Mint never hinged", amount: "0.80" },
          { condition: "Hinged", mark: "nonexistent" },
          // Not the sheet's cells: a certificate's and a format's.
          { condition: "Mint never hinged", certificate: "Expertised", amount: "2.00" },
          { condition: "Mint never hinged", format: "Pair", amount: "1.60" },
        ],
      },
      { stampId: "s2", stampNo: 2, label: "Fi 1026", name: "Rowing", depth: 0, umbrella: true, prices: [{ condition: "Mint never hinged", amount: "45.00", rolledUp: true }] },
      { stampId: "s2", stampNo: 2, label: "Fi 1026", depth: 0, unsettled: true, prices: [] },
      { stampId: "s3", stampNo: 3, label: "Fi 1026a", name: "Rowing, dot", depth: 1, prices: [] },
      { stampId: "s4", stampNo: 4, label: "st 4", depth: 0, prices: [] },
    ],
    numbers: new Map([
      ["s1", ["Fi 1025", "Mi 1166"]],
      ["s2", ["Fi 1026"]],
      ["s3", ["Fi 1026a"]],
      ["s4", []],
    ]),
    facts: new Map([
      ["s1", { denomination: "10 gr", picture: true }],
      ["s2", { denomination: "20 gr", picture: true }],
      ["s3", { denomination: null, picture: false }],
      ["s4", { denomination: null, picture: false }],
    ]),
    holdings: new Map([
      ["s1", { held: 2, heldConditions: [{ condition: "**", count: 2 }], arriving: 1 }],
      ["s2", { held: 0, heldConditions: [], arriving: 0 }],
    ]),
    missingPrices: [
      { stampId: "s3", missing: [{ condition: "Mint never hinged" }, { condition: "Hinged" }] },
      { stampId: "s4", missing: [{ condition: "Hinged" }, { condition: "Hinged", certificate: "Expertised" }] },
    ],
    checklists: [
      {
        checklistId: "c1",
        name: "Basic set",
        type: "standard",
        required: 3,
        held: 1,
        missing: [
          { stampId: "s2", stampNo: 2 },
          { stampId: "s9", stampNo: 9, catalogNumbers: ["Fi 1099"] },
        ],
      },
    ],
    translations: [
      { language: "de", key: "issue.name.iss1", kind: "issue", text: "Olympic Games Rome", id: "iss1" },
      { language: "de", key: "stamp.name.s2", kind: "stamp", text: "Rowing", id: "s2" },
      { language: "fr", key: "checklist.name.c1", kind: "checklist", text: "Basic set", id: "c1" },
    ],
    ...over,
  };
}

describe("putting the issue sheet together", () => {
  it("keeps the tree's order and one line per stamp, the main type's for an umbrella", () => {
    const sheet = buildIssueSheet(inputs());
    assert.deepEqual(
      sheet.stamps.map((stamp) => [stamp.stampId, stamp.depth, stamp.umbrella ?? false]),
      [
        ["s1", 0, false],
        ["s2", 0, true],
        ["s3", 1, false],
        ["s4", 0, false],
      ]
    );
    assert.deepEqual(sheet.counts, { stamps: 3, variants: 1, held: 1 });
  });

  it("reads only the single without a certificate, and keeps marks and roll-ups", () => {
    const [s1, s2] = buildIssueSheet(inputs()).stamps;
    assert.deepEqual(s1.prices, [
      { condition: "Mint never hinged", amount: "0.80" },
      { condition: "Hinged", mark: "nonexistent" },
    ]);
    assert.deepEqual(s2.prices, [{ condition: "Mint never hinged", amount: "45.00", rolledUp: true }]);
  });

  it("states the words, the picture and the holdings of each stamp, and nothing it does not have", () => {
    const [s1, , s3] = buildIssueSheet(inputs()).stamps;
    assert.equal(s1.denomination, "10 gr");
    assert.equal(s1.name, "Running");
    assert.deepEqual(s1.numbers, ["Fi 1025", "Mi 1166"]);
    assert.equal(s1.held, 2);
    assert.equal(s1.arriving, 1);
    assert.equal("denomination" in s3, false);
    assert.equal(s3.held, 0);
    assert.equal("arriving" in s3, false);
  });

  it("names the gaps by label: pictures, prices of the sheet's cells, untranslated texts", () => {
    const sheet = buildIssueSheet(inputs());
    assert.deepEqual(sheet.gaps.pictures, [
      { stampId: "s3", label: "Fi 1026a" },
      { stampId: "s4", label: "st 4" },
    ]);
    assert.deepEqual(sheet.gaps.prices, [
      { stampId: "s3", label: "Fi 1026a", conditions: ["Mint never hinged", "Hinged"] },
      { stampId: "s4", label: "st 4", conditions: ["Hinged"] },
    ]);
    assert.deepEqual(
      sheet.gaps.translations.map((gap) => [gap.language, gap.label, gap.key]),
      [
        ["de", "the issue", "issue.name.iss1"],
        ["de", "Fi 1026", "stamp.name.s2"],
        ["fr", "Basic set", "checklist.name.c1"],
      ]
    );
    assert.equal(issueSheetGapCount(sheet.gaps), 7);
  });

  it("labels a checklist's missing stamps, one off the sheet by its own numbers", () => {
    const sheet = buildIssueSheet(inputs());
    assert.deepEqual(sheet.checklists[0].missing, [
      { stampId: "s2", label: "Fi 1026" },
      { stampId: "s9", label: "Fi 1099" },
    ]);
  });

  it("leaves out what it does not know: no edition, no address", () => {
    const sheet = buildIssueSheet(inputs({ edition: null, url: null }));
    assert.equal("edition" in sheet, false);
    assert.equal("url" in sheet, false);
    assert.equal(sheet.path, "/c/mine/issues/iss1");
  });
});

describe("the view's reading of the sheet", () => {
  const sheet = buildIssueSheet(inputs());
  const read = readSheet(JSON.parse(JSON.stringify(sheet)) as Record<string, unknown>)!;

  it("reads a sheet back, and refuses what is not one", () => {
    assert.deepEqual(read, sheet);
    assert.equal(readSheet({}), null);
    assert.equal(readSheet({ issueId: "x", stamps: [] }), null);
  });

  it("titles the issue by name, else by year, else by number", () => {
    assert.equal(issueTitle(read), "Olympic Games Rome");
    assert.equal(issueTitle({ ...read, name: undefined }), "Issue of 1960");
    assert.equal(issueTitle({ ...read, name: undefined, year: undefined }), "Issue 412");
  });

  it("groups the gaps as the panel lists them, prices per condition in the columns' order", () => {
    assert.deepEqual(
      gapGroups(read).map((group) => [group.title, group.items]),
      [
        ["No picture", ["Fi 1026a", "st 4"]],
        ["No price, Fischer 2026 **", ["Fi 1026a"]],
        ["No price, Fischer 2026 *", ["Fi 1026a", "st 4"]],
        ["No German name", ["the issue", "Fi 1026"]],
        ["No French name", ["Basic set"]],
      ]
    );
    assert.equal(gapTotal(read), 8);
    assert.deepEqual(gapChips(read), [
      "2 stamps without a picture",
      "3 prices missing",
      "2 German names missing",
      "1 French name missing",
    ]);
  });

  it("draws a cell's figure, a mark, and what is held", () => {
    const [s1, s2, s3] = read.stamps;
    assert.equal(priceText(s1, "Mint never hinged"), "0.80");
    assert.equal(priceText(s1, "Hinged"), "—");
    assert.equal(priceText(s2, "Hinged"), "");
    assert.equal(heldText(s1), "** ×2 · 1 arriving");
    assert.equal(heldText(s3), "");
    assert.deepEqual([...checklistMissing(read)], ["s2", "s9"]);
  });

  it("asks Claude to fix every gap in one message, naming the issue and how each is fixed", () => {
    const message = fixMessage(read);
    assert.match(message, /"Olympic Games Rome" \(issue_id iss1\)/);
    assert.match(message, /in Fischer 2026 \(single, no certificate\): Fi 1026a \(Mint never hinged, Hinged\); st 4 \(Hinged\)\./);
    assert.match(message, /No German \(de\) name: the issue "Olympic Games Rome" \[issue\.name\.iss1\]; Fi 1026 "Rowing" \[stamp\.name\.s2\]\./);
    assert.match(message, /No French \(fr\) name: Basic set "Basic set" \[checklist\.name\.c1\]\./);
    assert.match(message, /No picture: Fi 1026a, st 4\. Pictures are added in Stamporama/);
  });
});

describe("the built issue sheet view", () => {
  let html: string;

  before(async () => {
    html = await buildViewHtml(ISSUE_SHEET_DIRECTORY);
  });

  it("is one document that loads nothing from outside", () => {
    assert.match(html, /^<!doctype html>/i);
    assert.deepEqual(externalReferences(html), []);
  });

  it("has the card, the sheet and its two panels, and the buttons the issue names", () => {
    for (const part of ['id="card"', 'id="full"', 'id="to-fix"', 'id="checklists"']) assert.ok(html.includes(part), part);
    for (const label of ["Open sheet", "Ask Claude to fix", "Open in Stamporama"]) assert.ok(html.includes(label), label);
  });

  it("asks the host for the conversation and the full screen, and calls only the pictures tool", () => {
    // The protocol's own method names, bundled from the library: a message, a display mode, a link.
    for (const method of ["ui/message", "ui/request-display-mode", "ui/open-link"]) assert.ok(html.includes(method), method);
    assert.ok(html.includes("get_view_pictures"));
    // No write tool's name is in the view.
    for (const write of ["set_catalog_prices", "set_translations", "update_stamp"]) {
      assert.ok(!html.includes(`"${write}"`), write);
    }
  });
});
