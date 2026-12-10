import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inAppLeave, type ClickedLink } from "../../src/lib/in-app-leave";

// A click that would take a screen with an unsaved draft away (#2952).

const HERE = "https://app.example/c/mine/offers/pricing?strategy=abc";
const plain = { button: 0, modified: false };
const link = (href: string, over: Partial<ClickedLink> = {}): ClickedLink => ({ href, target: "", download: false, ...over });

describe("inAppLeave", () => {
  it("is the path of another screen of the app, with its query and fragment", () => {
    assert.equal(inAppLeave(HERE, link("https://app.example/c/mine/offers/listing"), plain), "/c/mine/offers/listing");
    assert.equal(
      inAppLeave(HERE, link("https://app.example/c/mine/offers?state=ready#top"), plain),
      "/c/mine/offers?state=ready#top"
    );
    assert.equal(inAppLeave(HERE, link("/c/mine/sales"), plain), "/c/mine/sales");
    assert.equal(inAppLeave(HERE, link("https://app.example/c/mine/offers", { target: "_self" }), plain), "/c/mine/offers");
  });

  it("is nothing for a link that stays on the screen", () => {
    assert.equal(inAppLeave(HERE, link("https://app.example/c/mine/offers/pricing?strategy=other"), plain), null);
    assert.equal(inAppLeave(HERE, link("#rules"), plain), null);
  });

  it("is nothing for a click that opens the link somewhere else", () => {
    const listing = link("https://app.example/c/mine/offers/listing");
    assert.equal(inAppLeave(HERE, listing, { button: 0, modified: true }), null);
    assert.equal(inAppLeave(HERE, listing, { button: 1, modified: false }), null);
    assert.equal(inAppLeave(HERE, { ...listing, target: "_blank" }, plain), null);
    assert.equal(inAppLeave(HERE, { ...listing, download: true }, plain), null);
  });

  it("is nothing for another site, which the browser asks about itself", () => {
    assert.equal(inAppLeave(HERE, link("https://colnect.com/en/stamps"), plain), null);
    assert.equal(inAppLeave(HERE, link("mailto:someone@example.com"), plain), null);
  });

  it("is nothing for an address that cannot be read", () => {
    assert.equal(inAppLeave("not an address", link("/c/mine/sales"), plain), null);
    assert.equal(inAppLeave(HERE, link("https://"), plain), null);
  });
});
