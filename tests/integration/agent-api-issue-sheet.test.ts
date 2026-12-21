import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { MCP_META, MCP_PROTOCOL_VERSION } from "../../src/lib/agent-api/mcp";
import type { IssueSheet } from "../../src/lib/agent-api/issue-sheet";
import type { AgentChecklistGaps } from "../../src/lib/agent-api/checklist-reads";
import { GET } from "../../src/app/api/v1/[...path]/route";
import { POST as MCP_POST } from "../../src/app/api/mcp/route";
import { fixMessage, gapGroups, readSheet } from "../../mcp-views/issue-sheet/sheet";
import { resetRateLimits } from "../../src/lib/rate-limit-store";

// Counted apart from the other files, which share the database and the caller's address (#3449).
resetRateLimits();

// **`show_issue_sheet` (#3239), through the real route with a real token.** The *Done when*: for a
// fixture issue the answer lists every stamp in tree order with its numbers, prices, holdings and
// gaps, and agrees with `find_missing_catalogue_prices` and `find_checklist_gaps` for that issue —
// asked here of those tools themselves, through the same route. And through `/api/mcp`, the tool
// names its view and answers the sheet as the view's data, which the view's own reader takes.

const ts = Date.now();
const UI_CAPABILITIES = { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } };

async function call(token: string, path: string) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
  const response = await GET(request, {
    params: Promise.resolve({ path: path.split("?")[0].split("/").filter(Boolean) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function mcp(token: string, method: string, params: Record<string, unknown>, name: string | null = null) {
  const response = await MCP_POST(
    new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
        "mcp-protocol-version": MCP_PROTOCOL_VERSION,
        "mcp-method": method,
        ...(name === null ? {} : { "mcp-name": name }),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            [MCP_META.protocolVersion]: MCP_PROTOCOL_VERSION,
            "io.modelcontextprotocol/clientInfo": { name: "test-host", version: "0" },
            [MCP_META.clientCapabilities]: UI_CAPABILITIES,
          },
        },
      }),
    })
  );
  return (await response.json()) as { result?: Record<string, unknown>; error?: unknown };
}

describe("show_issue_sheet (#3239)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let issueId: string;
  let otherIssueId: string;
  const id: Record<string, string> = {};
  let itemNo = 0;

  const sheetOf = async (query = "") => {
    const answer = await call(token, `/issues/${issueId}/sheet${query}`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as IssueSheet;
  };

  before(async () => {
    userId = `test-user-issuesheet-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User issuesheet-${ts}`,
        email: `test-issuesheet-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-issuesheet-${ts}`, name: "Issue sheet", baseCurrency: "PLN", ownerId: userId, defaultLanguage: "en" },
      })
    ).id;
    // A platform listing in German: names without a German translation are gaps.
    await prisma.platform.create({
      data: { collectionId, name: "Briefmarken.de", titleLanguage: "de", titleTemplate: "{name}" },
    });

    const fischer = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    const michel = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const book = await prisma.catalogName.create({ data: { vendorId: fischer.id, name: "Fischer", currency: "PLN" } });
    const current = await prisma.catalogEdition.create({ data: { catalogNameId: book.id, year: 2026 } });
    const older = await prisma.catalogEdition.create({ data: { catalogNameId: book.id, year: 2020 } });
    const poland = await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        primaryCatalogNameId: book.id,
        primaryCatalogVendorId: fischer.id,
        collectionAreaVendors: {
          create: [
            { catalogVendorId: fischer.id, areaPrefix: null },
            { catalogVendorId: michel.id, areaPrefix: null },
          ],
        },
      },
    });
    await prisma.collectionAreaCatalog.create({ data: { collectionAreaId: poland.id, catalogNameId: book.id } });

    const mnh = await prisma.stampCondition.create({ data: { collectionId, name: "Mint never hinged", abbreviation: "**", sortOrder: 0 } });
    const hinged = await prisma.stampCondition.create({ data: { collectionId, name: "Hinged", abbreviation: "*", sortOrder: 1 } });
    const color = await prisma.stampSubtype.create({
      data: { collectionId, name: "Color", actsAsVariant: true, isDefault: true, sortOrder: 0 },
    });

    issueId = (
      await prisma.issue.create({
        data: { collectionId, issueNo: 412, collectionAreaId: poland.id, name: "Olympic Games Rome", year: 1960 },
      })
    ).id;
    otherIssueId = (
      await prisma.issue.create({ data: { collectionId, issueNo: 413, collectionAreaId: poland.id, name: "Other", year: 1961 } })
    ).id;
    await prisma.issueCatalogNumber.create({
      data: { issueId, catalogVendorId: fischer.id, firstNumber: "1025", lastNumber: "1028" },
    });

    // 1025, 1026 with a variant 1026a under it, 1027 (no picture), 1028; and a stamp of another issue.
    // The collector's order puts 1027 before 1026, and the sheet follows it.
    const tree: [string, string | null, string, string | null, number][] = [
      ["1025", null, "10 gr", "Running", 0],
      ["1027", null, "30 gr", "Equestrian", 1],
      ["1026", null, "20 gr", "Rowing", 2],
      ["1026a", "1026", "20 gr", "Rowing, dot", 3],
      ["1028", null, "40 gr", null, 4],
    ];
    for (const [number, parent, denomination, name, sortOrder] of tree) {
      const stamp = await prisma.stamp.create({
        data: {
          collectionId,
          name,
          denomination,
          parentId: parent ? id[parent] : null,
          subtypeId: parent ? color.id : null,
          catalogNumbers: {
            create: [
              { catalogVendorId: fischer.id, number },
              ...(parent ? [] : [{ catalogVendorId: michel.id, number: String(Number(number) + 141) }]),
            ],
          },
          stampAreaLinks: { create: [{ collectionAreaId: poland.id, isPrimary: true }] },
        },
      });
      id[number] = stamp.id;
      await prisma.issueMember.create({ data: { issueId, stampId: stamp.id, sortOrder } });
    }
    id.other = (
      await prisma.stamp.create({
        data: {
          collectionId,
          name: "Elsewhere",
          catalogNumbers: { create: [{ catalogVendorId: fischer.id, number: "1100" }] },
          stampAreaLinks: { create: [{ collectionAreaId: poland.id, isPrimary: true }] },
        },
      })
    ).id;
    await prisma.issueMember.create({ data: { issueId: otherIssueId, stampId: id.other, sortOrder: 0 } });

    // Pictures: every stamp of the issue but 1027.
    for (const number of ["1025", "1026", "1026a", "1028"]) {
      await prisma.photo.create({
        data: {
          stampId: id[number],
          role: "main",
          storageBackend: "local",
          storageKey: `issuesheet-${ts}-${number}`,
          mime: "image/jpeg",
          width: 10,
          height: 10,
          sizeBytes: 1,
        },
      });
    }

    const price = (number: string, conditionId: string, value: number | "-", editionId = current.id) =>
      prisma.stampCatalogPrice.create({
        data: {
          stampId: id[number],
          catalogEditionId: editionId,
          conditionId,
          currency: "PLN",
          price: typeof value === "number" ? value : null,
          mark: value === "-" ? "nonexistent" : null,
        },
      });
    await price("1025", mnh.id, 0.8);
    await price("1025", hinged.id, 0.4);
    await price("1027", mnh.id, 1);
    await price("1027", hinged.id, "-");
    // 1026 has no price of its own: its variant's is the umbrella's.
    await price("1026a", mnh.id, 45);
    await price("1026a", hinged.id, 20);
    // 1028 is priced in the older edition only: missing in the newest.
    await price("1028", mnh.id, 3, older.id);

    // Copies: two of 1025 (** and *), one of 1027 still on its way, none of the rest.
    const copy = (stampId: string, conditionId: string, extra = {}) =>
      prisma.item.create({ data: { collectionId, itemNo: ++itemNo, stampId, conditionId, ...extra } });
    await copy(id["1025"], mnh.id);
    await copy(id["1025"], hinged.id);
    await copy(id["1025"], mnh.id);
    await copy(id["1027"], mnh.id, { deliveryState: "in_transit" });

    await prisma.checklist.create({
      data: {
        collectionId,
        issueId,
        name: "Basic set",
        stamps: { create: ["1025", "1026", "1027", "1028"].map((n, i) => ({ stampId: id[n], sortOrder: i })) },
      },
    });

    // A German name on 1025 only.
    await prisma.stamp.update({
      where: { id: id["1025"] },
      data: { translations: { create: [{ language: "de", name: "Laufen" }] } },
    });

    token = (await createAssistantToken(userId, collectionId, { label: "sheet agent", scope: "read", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.photo.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.checklist.deleteMany({ where: { collectionId } });
    await prisma.stampCatalogPrice.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.stamp.deleteMany({ where: { collectionId, parentId: { not: null } } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stampCondition.deleteMany({ where: { collectionId } });
    await prisma.stampSubtype.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.platform.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("states the issue's header, the edition and the price columns", async () => {
    const sheet = await sheetOf();
    assert.equal(sheet.issueId, issueId);
    assert.equal(sheet.issueNo, 412);
    assert.equal(sheet.name, "Olympic Games Rome");
    assert.equal(sheet.year, 1960);
    assert.equal(sheet.area, "Poland");
    assert.deepEqual(sheet.catalogRanges, ["Fi 1025–28"]);
    assert.deepEqual(sheet.edition, { name: "Fischer 2026", currency: "PLN" });
    assert.deepEqual(sheet.conditions, [
      { name: "Mint never hinged", abbreviation: "**" },
      { name: "Hinged", abbreviation: "*" },
    ]);
    assert.equal(sheet.path, `/c/col-issuesheet-${ts}/issues/${issueId}`);
  });

  it("lists every stamp in the issue's tree order, a variant under its stamp, with its numbers and words", async () => {
    const sheet = await sheetOf();
    assert.deepEqual(
      sheet.stamps.map((stamp) => [stamp.numbers[0], stamp.depth, stamp.denomination, stamp.name ?? null, stamp.umbrella ?? false]),
      [
        ["Fi 1025", 0, "10 gr", "Running", false],
        ["Fi 1027", 0, "30 gr", "Equestrian", false],
        ["Fi 1026", 0, "20 gr", "Rowing", true],
        ["Fi 1026a", 1, "20 gr", "Rowing, dot", false],
        ["Fi 1028", 0, "40 gr", null, false],
      ]
    );
    assert.deepEqual(sheet.stamps[0].numbers, ["Fi 1025", "Mi 1166"]);
    assert.ok(!sheet.stamps.some((stamp) => stamp.stampId === id.other), "a stamp of another issue is not on the sheet");
    assert.deepEqual(sheet.counts, { stamps: 4, variants: 1, held: 1 });
  });

  it("gives each stamp its prices in the newest edition, an umbrella's rolled up from its variant", async () => {
    const sheet = await sheetOf();
    const prices = Object.fromEntries(
      sheet.stamps.map((stamp) => [
        stamp.numbers[0],
        stamp.prices.map((p) => `${p.condition}=${p.amount ?? p.mark}${p.rolledUp ? " (rolled up)" : ""}`),
      ])
    );
    assert.deepEqual(prices["Fi 1025"], ["Mint never hinged=0.80", "Hinged=0.40"]);
    assert.deepEqual(prices["Fi 1027"], ["Mint never hinged=1.00", "Hinged=nonexistent"]);
    assert.deepEqual(prices["Fi 1026"], ["Mint never hinged=45.00 (rolled up)", "Hinged=20.00 (rolled up)"]);
    assert.deepEqual(prices["Fi 1028"], [], "the older edition's price is not the newest edition's");
  });

  it("says what is held of each stamp exactly, in hand by condition and still on its way", async () => {
    const sheet = await sheetOf();
    const byNumber = new Map(sheet.stamps.map((stamp) => [stamp.numbers[0], stamp]));
    assert.equal(byNumber.get("Fi 1025")!.held, 3);
    assert.deepEqual(byNumber.get("Fi 1025")!.heldConditions, [
      { condition: "**", count: 2 },
      { condition: "*", count: 1 },
    ]);
    assert.equal(byNumber.get("Fi 1025")!.arriving, undefined);
    assert.equal(byNumber.get("Fi 1027")!.held, 0);
    assert.equal(byNumber.get("Fi 1027")!.arriving, 1);
    assert.equal(byNumber.get("Fi 1028")!.held, 0);
  });

  it("names the stamps without a picture", async () => {
    const sheet = await sheetOf();
    assert.deepEqual(
      sheet.stamps.filter((stamp) => !stamp.picture).map((stamp) => stamp.numbers[0]),
      ["Fi 1027"]
    );
    assert.deepEqual(sheet.gaps.pictures, [{ stampId: id["1027"], label: "Fi 1027" }]);
  });

  it("agrees with find_missing_catalogue_prices for the issue", async () => {
    const sheet = await sheetOf();
    const missing = await call(token, `/catalog-prices/missing?issue=${issueId}&limit=100`);
    assert.equal(missing.status, 200);
    const told = (missing.body as { items: { stamps: { stampId: string; missing: { condition: string }[] }[] }[] }).items
      .flatMap((group) => group.stamps)
      .map((stamp) => ({ stampId: stamp.stampId, conditions: stamp.missing.map((cell) => cell.condition) }));
    assert.deepEqual(
      sheet.gaps.prices.map((gap) => ({ stampId: gap.stampId, conditions: gap.conditions })),
      told
    );
    // 1028 is missing both; 1025, 1027 and the umbrella over a priced variant miss nothing.
    assert.deepEqual(
      sheet.gaps.prices.map((gap) => [gap.label, gap.conditions]),
      [["Fi 1028", ["Mint never hinged", "Hinged"]]]
    );
  });

  it("agrees with find_checklist_gaps for the issue", async () => {
    const sheet = await sheetOf();
    const gaps = await call(token, `/issues/${issueId}/checklist-gaps`);
    assert.equal(gaps.status, 200);
    const told = (gaps.body as AgentChecklistGaps).checklists;
    assert.deepEqual(
      sheet.checklists.map((checklist) => ({
        checklistId: checklist.checklistId,
        name: checklist.name,
        type: checklist.type,
        required: checklist.required,
        held: checklist.held,
        missing: checklist.missing.map((stamp) => stamp.stampId),
      })),
      told.map((checklist) => ({
        checklistId: checklist.checklistId,
        name: checklist.name,
        type: checklist.type,
        required: checklist.required,
        held: checklist.held,
        missing: checklist.missing.map((stamp) => stamp.stampId),
      }))
    );
    assert.deepEqual(
      sheet.checklists.map((checklist) => [checklist.name, checklist.held, checklist.required, checklist.missing.map((s) => s.label)]),
      // A copy still on its way counts for a checklist, as the completeness card counts it.
      [["Basic set", 2, 4, ["Fi 1026", "Fi 1028"]]]
    );
  });

  it("names the issue's texts without a translation, and nothing outside the issue", async () => {
    const sheet = await sheetOf();
    assert.deepEqual(
      sheet.gaps.translations.map((gap) => [gap.language, gap.kind, gap.label, gap.text]).sort(),
      [
        ["de", "checklist", "Basic set", "Basic set"],
        ["de", "issue", "the issue", "Olympic Games Rome"],
        ["de", "stamp", "Fi 1026", "Rowing"],
        ["de", "stamp", "Fi 1026a", "Rowing, dot"],
        ["de", "stamp", "Fi 1027", "Equestrian"],
      ].sort()
    );
    // The keys are what `set_translations` takes.
    const issueGap = sheet.gaps.translations.find((gap) => gap.kind === "issue")!;
    assert.equal(issueGap.key, `issue.name.${issueId}`);
    // `find_missing_translations` over the whole collection names each of them too.
    const all = await call(token, `/translations/missing?language=de&limit=100`);
    const keys = new Set((all.body as { items: { key: string }[] }).items.map((row) => row.key));
    for (const gap of sheet.gaps.translations) assert.ok(keys.has(gap.key), gap.key);
  });

  it("refuses an issue that is not this collection's", async () => {
    const answer = await call(token, `/issues/no-such-issue/sheet`);
    assert.equal(answer.status, 404);
  });

  it("names its view over MCP, and answers the sheet as the view's data, which the view reads", async () => {
    const list = await mcp(token, "tools/list", {});
    const tool = (list.result?.tools as { name: string; _meta?: { ui?: { resourceUri?: string } } }[]).find(
      (entry) => entry.name === "show_issue_sheet"
    );
    assert.equal(tool?._meta?.ui?.resourceUri, "ui://stamporama/issue-sheet");

    const read = await mcp(token, "resources/read", { uri: "ui://stamporama/issue-sheet" }, "ui://stamporama/issue-sheet");
    const contents = read.result?.contents as { mimeType: string; text: string }[];
    assert.equal(contents[0].mimeType, RESOURCE_MIME_TYPE);
    assert.match(contents[0].text, /^<!doctype html>/i);

    const called = await mcp(
      token,
      "tools/call",
      { name: "show_issue_sheet", arguments: { issue_id: issueId } },
      "show_issue_sheet"
    );
    const structured = called.result?.structuredContent as Record<string, unknown>;
    const sheet = readSheet(structured);
    assert.ok(sheet, JSON.stringify(called));
    assert.equal(sheet.stamps.length, 5);
    // The text a model reads carries the same facts.
    const text = (called.result?.content as { type: string; text: string }[])[0].text;
    assert.deepEqual(JSON.parse(text), structured);

    // *Ask Claude to fix* names the issue and every gap, with the key a missing name is fixed by.
    const message = fixMessage(sheet);
    assert.match(message, new RegExp(`issue_id ${issueId}`));
    assert.match(message, /Fi 1028 \(Mint never hinged, Hinged\)/);
    assert.match(message, new RegExp(`issue\\.name\\.${issueId}`));
    assert.match(message, /No picture: Fi 1027/);
    assert.deepEqual(
      gapGroups(sheet).map((group) => group.key),
      ["pictures", "price:Mint never hinged", "price:Hinged", "name:de"]
    );
  });
});
