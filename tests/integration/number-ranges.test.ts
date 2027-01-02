import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { GET } from "../../src/app/api/v1/[...path]/route";
import { readItemFilters } from "../../src/app/api/collections/[collectionId]/items/item-filters";
import { createAssistantToken } from "../../src/lib/api-tokens";
import {
  NO_NUMBER_VALUE,
  NUMBER_BLOCK_SIZE,
  NUMBER_PART_SIZE,
  numberRangeValue,
  rangeOf,
  readNumberSelection,
  type NumberFacets,
} from "../../src/lib/catalog-number-ranges";
import { recomputeIssueSortKeys, recomputeStampSortKeys } from "../../src/lib/catalog-sort-key-recompute";
import { createCollectingGoal, setCollectingGoalPaused } from "../../src/lib/collecting-goals";
import { getCollectionStructure } from "../../src/lib/collection-structure";
import { copiesListQueryParams } from "../../src/lib/copies-list-url";
import { createItem } from "../../src/lib/holdings/copies";
import { countItems, listItemNumberFacets } from "../../src/lib/holdings/copy-list";
import { readYearFilter } from "../../src/lib/list-area-year-filter";
import { createOffer } from "../../src/lib/offers/create";
import { listPreparingOffers } from "../../src/lib/offers/prepare";
import { addOfferSet } from "../../src/lib/offers/sets";
import { countIssues, listIssueNumberFacets, listIssueIds } from "../../src/lib/shell/issue-reads";
import { countStamps, listStampNumberFacets } from "../../src/lib/shell/stamp-reads";

// The year rail's other half (#3822): ranges of catalogue numbers. Its promise is the year's — **every
// count is what choosing that row lists** — so each facet tried here is read back the way the list
// reads the rail's value, and counted.

const ts = Date.now();

/** Every row of the facets as the value the rail writes for it, with the count it shows. */
function rowsOf(facets: NumberFacets): [string, number][] {
  const rows: [string, number][] = [];
  for (const { series, start, count, parts } of facets.blocks) {
    const value = (from: number, size: number) => {
      const range = rangeOf(series, from, size);
      return numberRangeValue(range.series, range.from, range.to)!;
    };
    rows.push([value(start, NUMBER_BLOCK_SIZE), count]);
    for (const part of parts) rows.push([value(part.start, NUMBER_PART_SIZE), part.count]);
  }
  if (facets.none) rows.push([NO_NUMBER_VALUE, facets.none.count]);
  return rows;
}

describe("ranges of catalogue numbers in place of the years (#3822)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let poland: string;
  let germany: string;
  let goalId: string;
  const stamps: Record<string, string> = {};
  const issues: Record<string, string> = {};
  const copies: Record<string, string> = {};
  const offers: Record<string, string> = {};

  before(async () => {
    userId = `test-user-number-ranges-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Test User number ranges",
        email: `test-number-ranges-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-number-ranges-${ts}`, name: "Number ranges", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const catalogue = async (name: string, abbreviation: string) =>
      (await prisma.catalogVendor.create({ data: { collectionId, name, abbreviation } })).id;
    const fi = await catalogue("Fischer", "Fi");
    const mi = await catalogue("Michel", "Mi");
    const area = async (name: string, primaryCatalogVendorId: string) =>
      (await prisma.collectionArea.create({ data: { collectionId, name, primaryCatalogVendorId } })).id;
    poland = await area("Poland", fi);
    germany = await area("Germany", mi);
    const conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;

    const stamp = async (
      key: string,
      numbers: { fi?: string; mi?: string },
      { areaId = poland, year }: { areaId?: string; year?: number } = {}
    ) => {
      stamps[key] = (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: key,
            issuedYear: year,
            catalogNumbers: {
              create: [
                ...(numbers.fi ? [{ catalogVendorId: fi, number: numbers.fi }] : []),
                ...(numbers.mi ? [{ catalogVendorId: mi, number: numbers.mi }] : []),
              ],
            },
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          },
        })
      ).id;
    };
    await stamp("one", { fi: "1", mi: "501" }, { year: 1950 });
    await stamp("twelve", { fi: "12" }, { year: 1950 });
    await stamp("twelveA", { fi: "12a" }, { year: 1951 });
    await stamp("ninetyNine", { fi: "99" }, { year: 1962 });
    await stamp("hundred", { fi: "100" }, { year: 1962 });
    await stamp("hundredFive", { fi: "105" }, { year: 1963 });
    await stamp("block", { fi: "Bl 3" }, { year: 1963 });
    await stamp("unnumbered", {});
    // Germany's own catalogue is Michel: 250 is its number, whatever Fischer calls it.
    await stamp("german", { fi: "7", mi: "250" }, { areaId: germany, year: 1950 });
    await recomputeStampSortKeys(collectionId);

    let issueNo = 7100;
    const issue = async (key: string, range: [string, string | null] | null, members: string[]) => {
      issues[key] = (
        await prisma.issue.create({
          data: {
            collectionId,
            issueNo: issueNo++,
            collectionAreaId: poland,
            name: key,
            ...(range
              ? {
                  catalogNumbers: {
                    create: [
                      { collectionId, catalogVendorId: fi, firstNumber: range[0], lastNumber: range[1] },
                    ],
                  },
                }
              : {}),
            members: { create: members.map((m, i) => ({ collectionId, stampId: stamps[m], sortOrder: i })) },
          },
        })
      ).id;
    };
    await issue("straddling", ["99", "105"], ["ninetyNine", "hundred"]);
    // Declares nothing below 200 but holds a souvenir sheet.
    await issue("withSheet", ["201", null], ["block"]);
    // A long declared range with no stamp entered.
    await issue("declared", ["301", "520"], []);
    // Only its stamp is numbered.
    await issue("ofStamps", null, ["twelve"]);
    await issue("bare", null, ["unnumbered"]);
    await recomputeIssueSortKeys(collectionId);

    for (const key of Object.keys(stamps)) {
      copies[key] = (await createItem(userId, collectionId, { stampId: stamps[key], conditionId, forSale: true })).id;
    }
    copies.twelveAgain = (await createItem(userId, collectionId, { stampId: stamps.twelve, conditionId })).id;

    const platformId = (await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })).id;
    const offer = async (key: string, sets: string[][]) => {
      offers[key] = await createOffer(userId, collectionId, {
        platformId,
        url: null,
        price: "1.00",
        currency: "EUR",
        listingDate: null,
      });
      for (const set of sets) await addOfferSet(userId, collectionId, offers[key], set.map((s) => copies[s]));
    };
    await offer("low", [["one", "twelve"]]);
    await offer("straddling", [["ninetyNine"], ["hundred"]]);
    await offer("sheet", [["block"]]);

    goalId = await createCollectingGoal(userId, collectionId, {
      name: "Poland of 1950",
      presetId: null,
      checklistKinds: ["standard"],
      lines: [{ areaId: poland, yearFrom: 1950, yearTo: 1951, except: false, checklistKinds: null }],
      ladder: [],
    });

    token = (await createAssistantToken(userId, collectionId, { label: "ranges", scope: "read", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("counts the stamps of each range, every one of them somewhere, as the list finds them", async () => {
    const facets = await listStampNumberFacets(userId, collectionId, {});
    const rows = rowsOf(facets);
    assert.deepEqual(Object.fromEntries(rows), {
      "no.1-99": 4,
      "no.1-9": 1,
      "no.10-19": 2,
      "no.90-99": 1,
      "no.100-199": 2,
      "no.100-109": 2,
      "no.200-299": 1,
      "no.250-259": 1,
      "no.bl1-99": 1,
      "no.bl1-9": 1,
      [NO_NUMBER_VALUE]: 1,
    });
    for (const [value, count] of rows)
      assert.equal(await countStamps(userId, collectionId, readYearFilter(value)), count, value);
    const held = facets.blocks.reduce((n, b) => n + b.count, facets.none?.count ?? 0);
    assert.equal(held, Object.keys(stamps).length);
  });

  it("counts the stamps under the list's other filters", async () => {
    const facets = await listStampNumberFacets(userId, collectionId, { areaIds: [germany] });
    assert.deepEqual(rowsOf(facets), [
      ["no.200-299", 1],
      ["no.250-259", 1],
    ]);
  });

  it("counts an issue in every range it reaches, and lists it in each", async () => {
    const rows = rowsOf(await listIssueNumberFacets(userId, collectionId, {}));
    const counts = Object.fromEntries(rows);
    for (const [value, count] of rows)
      assert.equal(await countIssues(userId, collectionId, readYearFilter(value)), count, value);
    const of = async (value: string) =>
      (await listIssueIds(userId, collectionId, readYearFilter(value))).sort();
    assert.deepEqual(await of("no.1-99"), [issues.straddling, issues.ofStamps].sort());
    assert.deepEqual(await of("no.100-199"), [issues.straddling]);
    // By the sheet it holds, and by its own number.
    assert.deepEqual(await of("no.bl1-99"), [issues.withSheet]);
    assert.deepEqual(await of("no.200-299"), [issues.withSheet]);
    // By the range it declares, though nothing in the middle of it is entered.
    for (const value of ["no.300-399", "no.400-499", "no.500-599", "no.410-419", "no.520-"])
      assert.deepEqual(await of(value), [issues.declared], value);
    assert.deepEqual(await of("no.521-"), []);
    assert.equal(counts["no.520-529"], 1);
    assert.equal(counts["no.530-539"], undefined);
    assert.deepEqual(await of(NO_NUMBER_VALUE), [issues.bare]);
  });

  it("counts the copies of each range, as the list finds them", async () => {
    const rows = rowsOf(await listItemNumberFacets(userId, collectionId, {}));
    for (const [value, count] of rows)
      assert.equal(await countItems(userId, collectionId, readYearFilter(value)), count, value);
    const counts = Object.fromEntries(rows);
    assert.deepEqual([counts["no.1-99"], counts["no.10-19"], counts[NO_NUMBER_VALUE]], [5, 3, 1]);
  });

  it("counts an offer only where all its copies are in the range", async () => {
    const { numberFacets } = await listPreparingOffers(userId, collectionId, {});
    const rows = rowsOf(numberFacets!);
    const ids = async (year: string) =>
      (await listPreparingOffers(userId, collectionId, { year })).items.map((o) => o.id);
    for (const [value, count] of rows) assert.equal((await ids(value)).length, count, value);
    assert.deepEqual(rows, [
      ["no.1-99", 1],
      ["no.bl1-99", 1],
      ["no.bl1-9", 1],
    ]);
    assert.deepEqual(await ids("no.1-99"), [offers.low]);
    // The offer across the hundred is in neither, and is there again once the span takes both.
    assert.deepEqual(await ids("no.100-199"), []);
    assert.deepEqual(await ids("no.90-109"), [offers.straddling]);
  });

  it("says how many of each range lie inside a collecting goal, while one speaks", async () => {
    const goalCounts = async () => {
      const facets = await listStampNumberFacets(userId, collectionId, {});
      return facets.blocks.map((b) => [b.series, b.start, b.goalCount]);
    };
    assert.deepEqual(await goalCounts(), [
      ["", 0, 3],
      ["", 100, 0],
      ["", 200, 0],
      ["bl", 0, 0],
    ]);
    const copyFacets = await listItemNumberFacets(userId, collectionId, {});
    assert.equal(copyFacets.blocks[0].goalCount, 4);
    const issueFacets = await listIssueNumberFacets(userId, collectionId, {});
    assert.ok(issueFacets.blocks.every((b) => b.goalCount !== undefined));
    await setCollectingGoalPaused(userId, collectionId, goalId, true);
    try {
      assert.deepEqual(await goalCounts(), [
        ["", 0, undefined],
        ["", 100, undefined],
        ["", 200, undefined],
        ["bl", 0, undefined],
      ]);
    } finally {
      await setCollectingGoalPaused(userId, collectionId, goalId, false);
    }
  });

  it("keeps the structure screen's counts equal to the lists they open", async () => {
    const base = { year: "no.1-199" };
    for (const url of [base, { ...base, decade: "1950s" }]) {
      const view = await getCollectionStructure(
        userId,
        collectionId,
        { url: new URLSearchParams(url), rows: "year", columns: null, includeSubAreas: true, includeSubLocations: true },
        readItemFilters
      );
      const listed = (params: Record<string, string | null | undefined>) => {
        const address = new URLSearchParams(
          Object.entries({ ...url, ...params }).filter((e): e is [string, string] => typeof e[1] === "string")
        );
        return countItems(
          userId,
          collectionId,
          readItemFilters(
            copiesListQueryParams(address, {
              areas: [],
              includeSubAreas: true,
              includeSubLocations: true,
              catalogVendors: [],
            })
          )
        );
      };
      assert.equal(view.total, await listed({}));
      assert.ok(view.rows.length > 1);
      for (const row of view.rows) assert.equal(row.count, await listed(row.params), `${row.label}`);
    }
  });

  describe("through the connector", () => {
    async function get(path: string, query: Record<string, string>) {
      const request = new NextRequest(`http://localhost/api/v1${path}?${new URLSearchParams(query)}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const response = await GET(request, {
        params: Promise.resolve({ path: path.split("/").filter(Boolean) }),
      });
      const body = (await response.json()) as { total: number; error?: { message: string } };
      return { status: response.status, body };
    }

    it("narrows stamps, issues and copies to the same ranges", async () => {
      for (const [from, to, value] of [
        ["1", "99", "no.1-99"],
        ["Bl 1", "Bl 99", "no.bl1-99"],
        ["100", "", "no.100-"],
        ["", "12", "no.-12"],
      ]) {
        const query = { area: poland, ...(from ? { number_from: from } : {}), ...(to ? { number_to: to } : {}) };
        const narrowed = { numbers: readNumberSelection(value)!, areaIds: [poland] };
        for (const [path, expected] of [
          ["/stamps", await countStamps(userId, collectionId, narrowed)],
          ["/issues", await countIssues(userId, collectionId, narrowed)],
          ["/holdings", await countItems(userId, collectionId, narrowed)],
        ] as const) {
          const { status, body } = await get(path, query);
          assert.equal(status, 200, JSON.stringify(body));
          assert.equal(body.total, expected, `${path} ${value}`);
        }
      }
    });

    it("refuses what is no number, two series, and a range written backwards", async () => {
      const refused: Record<string, string>[] = [
        { number_from: "Bl" },
        { number_from: "1-99" },
        { number_from: "1", number_to: "Bl 3" },
        { number_from: "99", number_to: "1" },
      ];
      for (const query of refused) {
        const { status, body } = await get("/stamps", query);
        assert.equal(status, 400, JSON.stringify(query));
        assert.match(body.error!.message, /number_from/);
      }
    });
  });
});
