import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prepareReadinessChips } from "../../src/lib/prepare-readiness-chips";
import type { ReadyBlocker } from "../../src/lib/offer-photo-readiness";

// A Prepare row's reasons as chips (#2810): short labels, the full sentence in the hover.

const unlinked = {
  code: "missing-catalog-id",
  title: "2 stamps have no catalog item-ID on this platform",
  message: "2 stamps have no catalog item-ID on this platform: 7, 8. Match them…",
  subjects: ["7", "8"],
  stampIds: ["s7", "s8"],
} as unknown as ReadyBlocker;
const covers = {
  code: "photo-covers-unchecked",
  title: "3 photos not checked for symbols",
  message: "…",
  subjects: [],
  stampIds: [],
  count: 3,
} as unknown as ReadyBlocker;
const photos = { code: "photos-missing", title: "No listing photos", message: "…", subjects: [], stampIds: [] } as unknown as ReadyBlocker;
const tooLong = { code: "title-too-long", title: "Title too long", message: "The title is 90 characters; the platform takes 80.", subjects: [], stampIds: [] } as unknown as ReadyBlocker;

const chips = (over: Partial<Parameters<typeof prepareReadinessChips>[0]> = {}) =>
  prepareReadinessChips({ priced: true, auction: false, readyBlockers: [], readyAfterPhotos: false, ...over });

describe("prepareReadinessChips (#2810)", () => {
  it("says a row with nothing in the way can be marked ready", () => {
    assert.deepEqual(chips().map((c) => [c.kind, c.label, c.tone]), [["ready", "Ready to mark", "success"]]);
  });

  it("names the missing price, the auction's as a starting price", () => {
    assert.equal(chips({ priced: false })[0].label, "No price");
    assert.equal(chips({ priced: false, auction: true })[0].label, "No starting price");
    assert.ok(!chips({ priced: false }).some((c) => c.kind === "ready"));
  });

  it("counts the unlinked stamps, the sentence in the hover", () => {
    const [chip] = chips({ readyBlockers: [unlinked] });
    assert.deepEqual([chip.kind, chip.label, chip.count], ["unlinked", "2 unlinked", 2]);
    assert.match(chip.hint, /7, 8/);
  });

  it("says a stamp without a catalogue price in the owner's words, the stamps in the hover (#3052)", () => {
    const noPrice = (subjects: string[]) =>
      ({ code: "missing-catalogue-price", title: "…", message: `No catalogue price: ${subjects.join(", ")}`, subjects, stampIds: subjects } as unknown as ReadyBlocker);
    const [one] = chips({ readyBlockers: [noPrice(["Fi·PL 187"])] });
    assert.deepEqual([one.kind, one.label, one.tone], ["blocker", "No catalogue price", "warning"]);
    assert.match(one.hint, /Fi·PL 187/);
    assert.equal(chips({ readyBlockers: [noPrice(["1", "2"])] })[0].label, "2 without catalogue price");
    assert.ok(!chips({ readyBlockers: [noPrice(["1"])] }).some((c) => c.kind === "ready"));
  });

  it("counts the covers left, and keeps every other blocker's short title", () => {
    const out = chips({ readyBlockers: [covers, tooLong] });
    assert.deepEqual(out.map((c) => c.label), ["Covers 3", "Title too long"]);
    assert.equal(out[1].hint, "The title is 90 characters; the platform takes 80.");
  });

  it("states the photo half as a grey note rather than a reason, and not while waiting for them", () => {
    const out = chips({ readyBlockers: [photos] });
    assert.deepEqual(out.map((c) => [c.kind, c.tone]), [["photos", "muted"], ["ready", "success"]]);
    assert.deepEqual(chips({ readyBlockers: [photos], readyAfterPhotos: true }), []);
  });

  it("orders them price, links, covers, the rest, photos", () => {
    const out = chips({ priced: false, readyBlockers: [tooLong, photos, covers, unlinked] });
    assert.deepEqual(out.map((c) => c.kind), ["no-price", "unlinked", "covers", "blocker", "photos"]);
  });

  it("says a Ready offer can be listed, its photos made by the listing step (#2811)", () => {
    assert.deepEqual(chips({ ready: true }).map((c) => c.label), ["Ready to list"]);
    assert.deepEqual(chips({ ready: true, readyBlockers: [photos] }).map((c) => c.label), ["Photos on listing", "Ready to list"]);
  });

  it("draws Colnect ID taken by #N as its own kind, carrying the offer to join (#3055)", () => {
    const taken = {
      code: "colnect-id-taken",
      title: "Colnect ID taken by #5120",
      message: "Offer #5120 already holds…",
      subjects: ["#5120"],
      stampIds: [],
      takenBy: { offerId: "o5120", offerNo: 5120 },
    } as unknown as ReadyBlocker;
    const chip = chips({ readyBlockers: [taken] }).find((c) => c.kind === "taken");
    assert.ok(chip);
    assert.equal(chip.label, "Colnect ID taken by #5120");
    assert.deepEqual(chip.takenBy, { offerId: "o5120", offerNo: 5120 });
    assert.ok(!chips({ readyBlockers: [taken] }).some((c) => c.kind === "ready"));
  });
});
