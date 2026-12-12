import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GATHER_MAX_PAGES,
  gatherAllPages,
  offerListSearchParams,
  type ListPage,
} from "../../src/lib/offer-list-gather";
import { SEARCH_FIELDS_PARAM } from "../../src/lib/search-fields";
import { CATALOG_SCOPE_PARAM } from "../../src/lib/catalog-search-scope";

// Fix everything over all filtered offers (#3028): the list's own request, and every page of it.

describe("offerListSearchParams", () => {
  it("asks nothing extra for no filters", () => {
    assert.equal(offerListSearchParams({}).toString(), "");
  });

  it("carries every filter the list endpoint reads, and the offset", () => {
    const p = offerListSearchParams(
      {
        platformId: "pl1",
        needsAction: true,
        states: ["active"],
        bidding: true,
        endedAuction: true,
        platformSale: true,
        listingOutOfDate: true,
        needsRefresh: true,
        search: "Fi PL",
        searchFields: ["title", "catalog"],
        catalogScope: ["fi"],
        post: 7,
      },
      "50"
    );
    assert.equal(p.get("offset"), "50");
    assert.equal(p.get("platformId"), "pl1");
    assert.equal(p.get("needsAction"), "1");
    // Needs action and the state chips are one choice: the overlay wins.
    assert.equal(p.get("state"), null);
    for (const flag of ["bidding", "endedAuction", "platformSale", "listingOutOfDate", "needsRefresh"]) {
      assert.equal(p.get(flag), "1", flag);
    }
    assert.equal(p.get("search"), "Fi PL");
    assert.equal(p.get(SEARCH_FIELDS_PARAM), "title,catalog");
    assert.equal(p.get(CATALOG_SCOPE_PARAM), "fi");
    assert.equal(p.get("post"), "7");
  });

  it("sends the states, or show-closed when no state is picked", () => {
    assert.equal(offerListSearchParams({ states: ["active", "paused"], includeClosed: true }).get("state"), "active,paused");
    assert.equal(offerListSearchParams({ states: ["active"], includeClosed: true }).get("includeClosed"), null);
    assert.equal(offerListSearchParams({ includeClosed: true }).get("includeClosed"), "1");
  });
});

function pagesOf(...pages: string[][]) {
  const asked: (string | undefined)[] = [];
  const fetchPage = async (cursor: string | undefined): Promise<ListPage<{ id: string }>> => {
    asked.push(cursor);
    const i = cursor ? Number(cursor) : 0;
    return {
      items: pages[i].map((id) => ({ id })),
      nextCursor: i + 1 < pages.length ? String(i + 1) : null,
    };
  };
  return { asked, fetchPage };
}

describe("gatherAllPages", () => {
  it("follows the cursor to the end and keeps the order", async () => {
    const { asked, fetchPage } = pagesOf(["a", "b"], ["c", "d"], ["e"]);
    const rows = await gatherAllPages(fetchPage);
    assert.deepEqual(
      rows.map((r) => r.id),
      ["a", "b", "c", "d", "e"]
    );
    assert.deepEqual(asked, [undefined, "1", "2"]);
  });

  it("returns an empty list for an empty first page", async () => {
    const { fetchPage } = pagesOf([]);
    assert.deepEqual(await gatherAllPages(fetchPage), []);
  });

  it("keeps a row met twice once", async () => {
    const { fetchPage } = pagesOf(["a", "b"], ["b", "c"]);
    assert.deepEqual(
      (await gatherAllPages(fetchPage)).map((r) => r.id),
      ["a", "b", "c"]
    );
  });

  it("stops on a cursor that repeats", async () => {
    let calls = 0;
    const rows = await gatherAllPages(async () => {
      calls += 1;
      return { items: [{ id: `r${calls}` }], nextCursor: "same" };
    });
    assert.equal(calls, 2);
    assert.equal(rows.length, 2);
    assert.ok(calls < GATHER_MAX_PAGES);
  });

  it("passes a failed page on to the caller", async () => {
    await assert.rejects(
      gatherAllPages(async () => {
        throw new Error("Failed to fetch offers");
      }),
      /Failed to fetch offers/
    );
  });
});
