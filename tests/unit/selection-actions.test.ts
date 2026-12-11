import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildSelectionActions,
  selectionMenuActions,
  type SelectionActionInput,
} from "../../src/app/c/[collectionSlug]/inventory/selection-actions";

const noop = () => {};

function input(overrides: Partial<SelectionActionInput> = {}): SelectionActionInput {
  return {
    inView: 5,
    listable: 5,
    sellable: 5,
    toReview: 0,
    collision: null,
    exclusion: null,
    quickOffer: null,
    isPending: false,
    on: {
      bulkEdit: noop,
      setExclusion: noop,
      newOffer: noop,
      addToOffer: noop,
      addToCollisionOffer: noop,
      sell: noop,
      collage: noop,
      photoScale: noop,
      confirmReview: noop,
    },
    ...overrides,
  };
}

/** The selection bar and the gutter menu on a ticked row are drawn from one array (#991). */
describe("selection actions", () => {
  it("offers nothing while no ticked copy is in view", () => {
    assert.deepEqual(buildSelectionActions(input({ inView: 0, listable: 0 })), []);
  });

  it("gives the menu every action the bar has, in the bar's order", () => {
    const actions = buildSelectionActions(
      input({
        collision: { offerRef: "#12", offerLabel: "Poland 1950", platformName: "Colnect" },
        exclusion: { platformName: "Colnect", excluded: false },
      })
    );
    assert.deepEqual(
      selectionMenuActions(actions).map((a) => a.key),
      actions.map((a) => a.key)
    );
    assert.deepEqual(
      actions.map((a) => a.key),
      [
        "add-to-collision-offer",
        "bulk-edit",
        "platform-exclusion",
        "collage",
        "photo-scale",
        "sell",
        "new-offer-one-set",
        "new-offer-per-copy",
        "add-to-offer",
      ]
    );
  });

  it("names the count on every menu entry", () => {
    const menu = selectionMenuActions(
      buildSelectionActions(
        input({
          inView: 5,
          listable: 3,
          sellable: 4,
          collision: { offerRef: "#12", offerLabel: "Poland 1950", platformName: "Colnect" },
          exclusion: { platformName: "Delcampe", excluded: false },
        })
      )
    );
    assert.deepEqual(
      menu.map((a) => a.label),
      [
        "Add 3 to #12 instead",
        "Bulk edit 5 copies…",
        "Never list 5 on Delcampe",
        "Make a collage of 5 copies…",
        "Give the photos of 5 copies a scale…",
        "Sell 4 copies…",
        "New offer · one set of 3",
        "New offer · 3 sets",
        "Add 3 to offer",
      ]
    );
  });

  it("collapses the new-offer pair into one entry for a single listable copy", () => {
    const menu = selectionMenuActions(
      buildSelectionActions(input({ inView: 1, listable: 1, sellable: 1 }))
    );
    assert.deepEqual(
      menu.map((a) => a.label),
      [
        "Bulk edit 1 copy…",
        "Make a collage of 1 copy…",
        "Give the photos of 1 copy a scale…",
        "Sell 1 copy…",
        "New offer · 1 copy",
        "Add 1 to offer",
      ]
    );
  });

  it("leaves the listing entries out when nothing in view can be listed", () => {
    const actions = buildSelectionActions(input({ inView: 4, listable: 0, sellable: 0 }));
    assert.deepEqual(actions.map((a) => a.key), ["bulk-edit", "collage", "photo-scale"]);
  });

  it("offers Sell… for copies in stock that are not for sale (#2021)", () => {
    const actions = buildSelectionActions(input({ inView: 4, listable: 0, sellable: 4 }));
    assert.deepEqual(actions.map((a) => a.key), ["bulk-edit", "collage", "photo-scale", "sell"]);
    assert.equal(actions[3].barLabel, "Sell…");
  });

  it("offers a collage of every ticked copy in view, listable or not (#2052)", () => {
    const collage = buildSelectionActions(input({ inView: 3, listable: 0, sellable: 0 })).find(
      (a) => a.key === "collage"
    );
    assert.equal(collage?.barLabel, "Make collage…");
    assert.equal(collage?.menuLabel, "Make a collage of 3 copies…");
  });

  it("names how many copies Sell… reaches when only some are in stock (#2021)", () => {
    const sell = buildSelectionActions(input({ inView: 5, sellable: 2 })).find((a) => a.key === "sell");
    assert.equal(sell?.barLabel, "Sell 2…");
    assert.match(sell?.description ?? "", /the 2 of the 5 copies in view that are in stock/);
  });

  it("carries the collision warning as a hint on the listing entries only", () => {
    const actions = buildSelectionActions(
      input({
        collision: { offerRef: "#12", offerLabel: "Poland 1950", platformName: "Colnect" },
        quickOffer: { platformName: "Colnect" },
      })
    );
    const hints = Object.fromEntries(actions.map((a) => [a.key, a.hint]));
    const warning = "Already offered on Colnect in this condition.";
    assert.equal(hints["bulk-edit"], undefined);
    assert.equal(hints["sell"], undefined);
    assert.equal(hints["collage"], undefined);
    assert.equal(hints["photo-scale"], undefined);
    assert.equal(hints["new-offer-one-set"], warning);
    assert.equal(hints["new-offer-per-copy"], warning);
    assert.equal(hints["add-to-offer"], warning);
    assert.ok(
      actions
        .filter(
          (a) =>
            a.tone !== "link" &&
            a.key !== "bulk-edit" &&
            a.key !== "sell" &&
            a.key !== "collage" &&
            a.key !== "photo-scale"
        )
        .every((a) => a.colliding)
    );
  });

  it("says quick offer mode on the new-offer entries when nothing collides", () => {
    const actions = buildSelectionActions(
      input({ quickOffer: { platformName: "Colnect" } })
    );
    const entry = actions.find((a) => a.key === "new-offer-one-set");
    assert.equal(entry?.hint, "Created straight away on Colnect as Preparing, with no dialog.");
  });

  it("routes each entry to its own handler", () => {
    const calls: string[] = [];
    const actions = buildSelectionActions(
      input({
        collision: { offerRef: "#12", offerLabel: "Poland 1950", platformName: "Colnect" },
        exclusion: { platformName: "Colnect", excluded: true },
        toReview: 2,
        on: {
          bulkEdit: () => calls.push("bulkEdit"),
          setExclusion: (excluded) => calls.push(`setExclusion:${excluded}`),
          newOffer: (packaging) => calls.push(`newOffer:${packaging}`),
          addToOffer: () => calls.push("addToOffer"),
          addToCollisionOffer: () => calls.push("addToCollisionOffer"),
          sell: () => calls.push("sell"),
          collage: () => calls.push("collage"),
          photoScale: () => calls.push("photoScale"),
          confirmReview: () => calls.push("confirmReview"),
        },
      })
    );
    for (const entry of selectionMenuActions(actions)) entry.onSelect?.();
    assert.deepEqual(calls, [
      "addToCollisionOffer",
      "bulkEdit",
      "confirmReview",
      "setExclusion:false",
      "collage",
      "photoScale",
      "sell",
      "newOffer:one-set",
      "newOffer:per-copy",
      "addToOffer",
    ]);
  });

  it("offers Confirm review only over ticked copies waiting for review, naming how many (#2985)", () => {
    assert.equal(buildSelectionActions(input()).find((a) => a.key === "confirm-review"), undefined);
    const some = buildSelectionActions(input({ inView: 5, toReview: 2 })).find((a) => a.key === "confirm-review");
    assert.equal(some?.barLabel, "Confirm 2 reviewed");
    assert.equal(some?.menuLabel, "Confirm review of 2 copies");
    const all = buildSelectionActions(input({ inView: 3, toReview: 3, isPending: true })).find(
      (a) => a.key === "confirm-review"
    );
    assert.equal(all?.barLabel, "Confirm reviewed");
    assert.equal(all?.disabled, true);
  });

  it("disables the exclusion entry while a write is under way", () => {
    const menu = selectionMenuActions(
      buildSelectionActions(
        input({ isPending: true, exclusion: { platformName: "Colnect", excluded: false } })
      )
    );
    assert.equal(menu.find((a) => a.key === "platform-exclusion")?.disabled, true);
  });
});
