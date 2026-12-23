import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { COLLECTIONS_PATH, allCollectionsHref, deskStartPath } from "@/lib/desk-collection";
import { SIGN_IN_LANDING, isReturnableScreen, landingAfterSignIn } from "@/lib/sign-in-return";

// #2765 — signing in opened the Collections list every time, so the collection used every day had
// to be picked again after each sign-in. What is pinned here is where the desk starts; remembering
// the collection is `tests/integration/desk-collection.test.ts`.

const poland = { id: "col-pl", slug: "polska" };
const topicals = { id: "col-top", slug: "topicals" };

describe("where the desk starts (#2765)", () => {
  it("opens the collection last used at the desk", () => {
    assert.equal(deskStartPath([poland, topicals], topicals.id), "/c/topicals");
    assert.equal(deskStartPath([poland, topicals], poland.id), "/c/polska");
  });

  it("offers the list when nothing is remembered", () => {
    assert.equal(deskStartPath([poland, topicals], null), COLLECTIONS_PATH);
    assert.equal(deskStartPath([], null), COLLECTIONS_PATH);
  });

  it("offers the list when the remembered collection is not among the collector's", () => {
    // Deleted (the column is cleared then too) or someone else's: never an error, never their screen.
    assert.equal(deskStartPath([poland], "col-gone"), COLLECTIONS_PATH);
  });

  it("is where signing in lands with nowhere to return to", () => {
    assert.equal(landingAfterSignIn(null), "/");
    assert.equal(SIGN_IN_LANDING, "/");
  });

  it("returns to the Collections list when that is the screen the collector was dropped from", () => {
    // Until #2765 the list was the landing itself and so never a return address; now it is a screen.
    assert.equal(isReturnableScreen(COLLECTIONS_PATH), true);
    assert.equal(landingAfterSignIn(COLLECTIONS_PATH), COLLECTIONS_PATH);
  });
});

describe("where All collections leads (#3608)", () => {
  it("is the app's own list unless the provider has one of all of them", () => {
    assert.equal(allCollectionsHref(null), COLLECTIONS_PATH);
    assert.equal(allCollectionsHref({ collectionsUrl: null }), COLLECTIONS_PATH);
    assert.equal(allCollectionsHref({ collectionsUrl: "https://account.example.com/all" }), "https://account.example.com/all");
  });
});
