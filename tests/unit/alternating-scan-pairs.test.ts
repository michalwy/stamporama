import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addableCards,
  arrangeCards,
  confirmCard,
  fileAfterFront,
  readsBackFirst,
  removeFiles,
  sayFront,
  sortByFileName,
  startPairing,
  swapCard,
  toggleNoBack,
  type ArrangedCard,
  type PairingState,
} from "../../src/lib/alternating-scan-pairs";
import type { RecognisedSide } from "../../src/lib/scan-side-recognition";

type Recognised = ReadonlyMap<string, RecognisedSide>;

/** `front/back`, `-` for a side that is not there, and the mark of a card to check after it. */
const names = (cards: ArrangedCard<string>[]) =>
  cards.map((c) => `${c.front ?? "-"}/${c.back ?? "-"}${c.check ? ` ${c.check}` : ""}`);
/** The same without the marks, for the order alone: nothing recognised means everything is marked. */
const pairs = (state: PairingState<string>, recognised?: Recognised) =>
  arrangeCards(state, recognised).map((c) => `${c.front ?? "-"}/${c.back ?? "-"}`);

/** Scans named for what they show: `f1`, `b1`, and `u1` for one the app is not sure of. */
const read = (order: readonly string[]): Recognised =>
  new Map(
    order.map((name) => [name, name[0] === "f" ? "front" : name[0] === "b" ? "back" : "unsure"])
  );
const cardOf = (state: PairingState<string>, recognised: Recognised | undefined, front: string) => {
  const card = arrangeCards(state, recognised).find((c) => c.front === front);
  assert.ok(card, `no card with the front ${front}`);
  return card;
};

describe("sortByFileName (#2163)", () => {
  it("sorts the way a person reads the names, so scan 10 comes after scan 2", () => {
    const files = ["scan 10.jpg", "scan 2.jpg", "scan 1.jpg", "Scan 3.jpg"].map((name) => ({ name }));
    assert.deepEqual(
      sortByFileName(files).map((f) => f.name),
      ["scan 1.jpg", "scan 2.jpg", "Scan 3.jpg", "scan 10.jpg"]
    );
  });
});

describe("arrangeCards with nothing recognised — the order alone (#2163)", () => {
  it("pairs each front with the file after it", () => {
    assert.deepEqual(pairs(startPairing(["f1", "b1", "f2", "b2"])), ["f1/b1", "f2/b2"]);
  });

  it("leaves the last front without a back on an odd count", () => {
    assert.deepEqual(pairs(startPairing(["f1", "b1", "f2"])), ["f1/b1", "f2/-"]);
  });

  it("shifts every pair after a front said to have no back", () => {
    // The back of f2 was never scanned: f3 stood where it should have.
    const state = startPairing(["f1", "b1", "f2", "f3", "b3"]);
    assert.deepEqual(pairs(state), ["f1/b1", "f2/f3", "b3/-"]);
    const said = toggleNoBack(state, cardOf(state, undefined, "f2"));
    assert.deepEqual(pairs(said), ["f1/b1", "f2/-", "f3/b3"]);
  });

  it("never makes a front said to have no back the back of another", () => {
    const state = { ...startPairing(["f1", "f2", "b2"]), noBack: new Set(["f2"]) };
    assert.deepEqual(pairs(state), ["f1/-", "f2/-", "b2/-"]);
  });

  it("makes nothing of no files", () => {
    assert.deepEqual(arrangeCards(startPairing<string>([])), []);
  });

  it("marks every card, since nothing is known of any", () => {
    assert.deepEqual(names(arrangeCards(startPairing(["a", "b", "c"]))), ["a/b unsure", "c/- unsure"]);
  });
});

describe("arrangeCards with the sides recognised (#3778)", () => {
  const arranged = (order: string[]) => names(arrangeCards(startPairing(order), read(order)));

  it("lays out a mixed stack: fronts only first, then front and back in turn", () => {
    assert.deepEqual(arranged(["f1", "f2", "f3", "f4", "b4", "f5", "b5"]), [
      "f1/-",
      "f2/-",
      "f3/-",
      "f4/b4",
      "f5/b5",
    ]);
  });

  it("finds a missing back in the middle without moving the pairs after it", () => {
    assert.deepEqual(arranged(["f1", "b1", "f2", "f3", "b3"]), ["f1/b1", "f2/-", "f3/b3"]);
  });

  it("takes an uncertain scan after a front for its back, and marks the card", () => {
    assert.deepEqual(arranged(["f1", "u1", "f2", "b2"]), ["f1/u1 unsure", "f2/b2"]);
  });

  it("takes an uncertain scan before a back for its front, and marks the card", () => {
    assert.deepEqual(arranged(["f1", "u2", "b2", "f3"]), ["f1/-", "u2/b2 unsure", "f3/-"]);
  });

  it("reads uncertain scans between two known cards as a pair of their own", () => {
    assert.deepEqual(arranged(["f1", "b1", "u1", "u2", "f3", "b3"]), ["f1/b1", "u1/u2 unsure", "f3/b3"]);
  });

  it("leaves the second of two backs in a row without a front", () => {
    assert.deepEqual(arranged(["f1", "b1", "b2", "b3"]), ["f1/b1", "-/b2 no-front", "-/b3 no-front"]);
  });

  it("pairs a whole stack scanned back first, with nothing to check", () => {
    const order = Array.from({ length: 30 }, (_, i) => [`b${i}`, `f${i}`]).flat();
    assert.deepEqual(
      arranged(order),
      Array.from({ length: 30 }, (_, i) => `f${i}/b${i}`)
    );
  });

  it("marks one card scanned back first among others", () => {
    assert.deepEqual(arranged(["f1", "b1", "b2", "f2", "f3", "b3"]), [
      "f1/b1",
      "f2/b2 other-way",
      "f3/b3",
    ]);
  });

  it("says when it read the stack as scanned back first", () => {
    const backFirst = startPairing(["b1", "f1", "b2", "f2"]);
    assert.ok(readsBackFirst(backFirst, arrangeCards(backFirst, read(backFirst.order))));
    const mixed = startPairing(["f1", "b1", "b2", "f2", "f3", "b3"]);
    assert.ok(!readsBackFirst(mixed, arrangeCards(mixed, read(mixed.order))));
  });

  it("places an uncertain scan of a stack scanned back first by that order", () => {
    assert.deepEqual(arranged(["b1", "f1", "u2", "f2", "b3", "u3"]), [
      "f1/b1",
      "f2/u2 unsure",
      "u3/b3 unsure",
    ]);
  });

  it("prefers a front and then its back to a back before its front", () => {
    assert.deepEqual(arranged(["f1", "b1", "f2"]), ["f1/b1", "f2/-"]);
  });

  it("offers only cards with a front for adding", () => {
    const order = ["f1", "b1", "b2"];
    assert.deepEqual(addableCards(arrangeCards(startPairing(order), read(order))), [
      { front: "f1", back: "b1" },
    ]);
  });
});

describe("swapCard (#2163)", () => {
  it("exchanges the pair's two files and leaves the rest in place", () => {
    const state = startPairing(["b1", "f1", "f2", "b2"]);
    const swapped = swapCard(state, cardOf(state, undefined, "b1"));
    assert.deepEqual(swapped.order, ["f1", "b1", "f2", "b2"]);
    assert.deepEqual(pairs(swapped), ["f1/b1", "f2/b2"]);
  });

  it("leaves no no-back mark on either file", () => {
    const state = { ...startPairing(["f1", "b1"]), noBack: new Set(["b1"]) };
    const swapped = swapCard(state, { front: "f1", back: "b1", check: null });
    assert.equal(swapped.noBack.size, 0);
  });

  it("does nothing to a front with no back", () => {
    const state = startPairing(["f1"]);
    assert.deepEqual(swapCard(state, { front: "f1", back: null, check: null }).order, ["f1"]);
  });

  it("beats what was recognised, and is undone by a second swap", () => {
    const order = ["f1", "b1", "f2", "b2"];
    const state = startPairing(order);
    const once = swapCard(state, cardOf(state, read(order), "f1"));
    assert.deepEqual(names(arrangeCards(once, read(order))), ["b1/f1", "f2/b2"]);
    const twice = swapCard(once, cardOf(once, read(order), "b1"));
    assert.deepEqual(names(arrangeCards(twice, read(order))), ["f1/b1", "f2/b2"]);
  });
});

describe("toggleNoBack (#2163)", () => {
  it("marks a front and unmarks it again", () => {
    const state = startPairing(["f1", "b1", "f2", "b2"]);
    const marked = toggleNoBack(state, cardOf(state, undefined, "f2"));
    assert.ok(marked.noBack.has("f2"));
    const unmarked = toggleNoBack(marked, cardOf(marked, undefined, "f2"));
    assert.equal(unmarked.noBack.size, 0);
    assert.deepEqual(pairs(unmarked), ["f1/b1", "f2/b2"]);
  });

  it("makes the recognised back a card of its own, and moves nothing else (#3778)", () => {
    const order = ["f1", "b1", "f2", "b2", "f3"];
    const state = startPairing(order);
    const marked = toggleNoBack(state, cardOf(state, read(order), "f1"));
    assert.deepEqual(names(arrangeCards(marked, read(order))), ["f1/-", "b1/-", "f2/b2", "f3/-"]);
  });

  it("gives a front standing alone the file after it, whatever was recognised (#3778)", () => {
    const order = ["f1", "f2", "f3", "b3"];
    const state = startPairing(order);
    const card = cardOf(state, read(order), "f1");
    assert.equal(fileAfterFront(state, card), "f2");
    assert.deepEqual(names(arrangeCards(toggleNoBack(state, card), read(order))), ["f1/f2", "f3/b3"]);
  });

  it("does nothing to the last front, which has no file to take", () => {
    const state = startPairing(["f1"]);
    const card = cardOf(state, undefined, "f1");
    assert.equal(fileAfterFront(state, card), null);
    assert.equal(toggleNoBack(state, card), state);
  });
});

describe("answering a mark (#3778)", () => {
  it("takes the mark off a card said to be right, and keeps its two scans together", () => {
    const order = ["f1", "u1", "f2", "b2"];
    const state = startPairing(order);
    const said = confirmCard(state, cardOf(state, read(order), "f1"));
    assert.deepEqual(names(arrangeCards(said, read(order))), ["f1/u1", "f2/b2"]);
  });

  it("takes the mark off a front standing alone", () => {
    const order = ["f1", "b1", "u2"];
    const state = startPairing(order);
    const said = confirmCard(state, cardOf(state, read(order), "u2"));
    assert.deepEqual(names(arrangeCards(said, read(order))), ["f1/b1", "u2/-"]);
  });

  it("puts a card scanned back first the right way round", () => {
    const order = ["f1", "b1", "b2", "f2"];
    const state = startPairing(order);
    const said = confirmCard(state, cardOf(state, read(order), "f2"));
    assert.deepEqual(said.order, ["f1", "b1", "f2", "b2"]);
    assert.deepEqual(names(arrangeCards(said, read(order))), ["f1/b1", "f2/b2"]);
  });

  it("makes a back standing alone a front, which then takes the back after it", () => {
    const order = ["f1", "b1", "b2", "b3"];
    const said = sayFront(startPairing(order), "b2");
    assert.deepEqual(names(arrangeCards(said, read(order))), ["f1/b1", "b2/b3"]);
  });
});

describe("removeFiles (#3059)", () => {
  it("takes a whole card off and leaves the other pairs as they were", () => {
    const removed = removeFiles(startPairing(["f1", "b1", "f2", "b2", "f3", "b3"]), ["f2", "b2"]);
    assert.deepEqual(pairs(removed), ["f1/b1", "f3/b3"]);
  });

  it("re-pairs everything after a single removed file", () => {
    const removed = removeFiles(startPairing(["f1", "b1", "stray", "f2", "b2"]), ["stray"]);
    assert.deepEqual(pairs(removed), ["f1/b1", "f2/b2"]);
  });

  it("drops the no-back mark of a removed front and keeps the others", () => {
    const state = { ...startPairing(["f1", "f2", "f3"]), noBack: new Set(["f1", "f2"]) };
    const removed = removeFiles(state, ["f1"]);
    assert.deepEqual([...removed.noBack], ["f2"]);
    assert.deepEqual(pairs(removed), ["f2/-", "f3/-"]);
  });

  it("takes a lone front with no back off", () => {
    assert.deepEqual(removeFiles(startPairing(["f1", "b1", "f2"]), ["f2"]).order, ["f1", "b1"]);
  });

  it("leaves a back standing alone when its front is taken off (#3778)", () => {
    const order = ["f1", "b1", "f2", "b2"];
    const removed = removeFiles(startPairing(order), ["f2"]);
    assert.deepEqual(names(arrangeCards(removed, read(order))), ["f1/b1", "-/b2 no-front"]);
  });
});
