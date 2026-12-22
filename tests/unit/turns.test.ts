import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inTurn, loadOf, together, type Hands, type Lane, type Waiting } from "../../src/lib/platform/turns";

// Whose job is next in a queue several processes share (#3534; ADR-0097 decision 4).

const at = (minute: number) => new Date(2026, 11, 22, 10, minute);
const waiting = (collectionId: string, minute: number, asked = false, jobs = 1): Waiting => ({
  collectionId,
  asked,
  jobs,
  since: at(minute),
});
const hands = (collectionId: string, person: string, inHand = 0): Hands => ({ collectionId, person, inHand });
const order = (...input: Parameters<typeof inTurn>) => inTurn(...input).map((row) => row.collectionId);

describe("inTurn (#3534)", () => {
  it("takes the longest wait first when nothing else tells two people apart", () => {
    assert.deepEqual(order([waiting("b1", 5), waiting("a1", 1)], [hands("a1", "a"), hands("b1", "b")], new Map()), ["a1", "b1"]);
  });

  it("puts whoever has fewer jobs in hand first, counting all of a person's collections", () => {
    const all = [hands("a1", "a"), hands("a2", "a", 2), hands("b1", "b", 1)];
    assert.deepEqual(order([waiting("a1", 1), waiting("b1", 5)], all, new Map()), ["b1", "a1"]);
  });

  it("then puts whoever was served least recently first, and whoever never was before all", () => {
    const all = [hands("a1", "a"), hands("b1", "b"), hands("c1", "c")];
    const served = new Map([["a", 7], ["a1", 7], ["b", 4], ["b1", 4]]);
    assert.deepEqual(order([waiting("a1", 1), waiting("b1", 2), waiting("c1", 9)], all, served), ["c1", "b1", "a1"]);
  });

  it("takes a person's collections in turn by the same two rules", () => {
    const all = [hands("a1", "a", 1), hands("a2", "a"), hands("a3", "a")];
    const served = new Map([["a", 3], ["a1", 1], ["a2", 3], ["a3", 2]]);
    assert.deepEqual(order([waiting("a1", 1), waiting("a2", 2), waiting("a3", 3)], all, served), ["a3", "a2", "a1"]);
  });

  it("puts what somebody asked for before everything that waits by itself", () => {
    const all = [hands("a1", "a", 4), hands("b1", "b")];
    assert.deepEqual(order([waiting("b1", 1), waiting("a1", 9, true)], all, new Map([["a", 9]])), ["a1", "b1"]);
  });

  it("leaves out a collection that is gone", () => {
    assert.deepEqual(order([waiting("gone", 1), waiting("a1", 2)], [hands("a1", "a")], new Map()), ["a1"]);
    assert.deepEqual(order([], [hands("a1", "a", 1)], new Map()), []);
  });

  it("serves everybody once before anybody twice, however long one queue is", () => {
    // One place, jobs that end before the next is taken: only whose turn it was tells them apart.
    const left = new Map([["a1", 50], ["a2", 50], ["b1", 1], ["c1", 2]]);
    const person: Record<string, string> = { a1: "a", a2: "a", b1: "b", c1: "c" };
    const served = new Map<string, number>();
    const took: string[] = [];
    for (let turn = 1; turn <= 7; turn += 1) {
      const rows = [...left].filter(([, n]) => n > 0).map(([id], i) => waiting(id, i));
      const [next] = inTurn(rows, rows.map((row) => hands(row.collectionId, person[row.collectionId])), served);
      left.set(next.collectionId, left.get(next.collectionId)! - 1);
      served.set(next.person, turn).set(next.collectionId, turn);
      took.push(next.collectionId);
    }
    assert.deepEqual(took, ["a1", "b1", "c1", "a2", "c1", "a1", "a2"]);
  });
});

describe("loadOf (#3540)", () => {
  // Three collections of two people, with this much in hand.
  const inHand = (a1: number, a2: number, b1: number) => [hands("a1", "a", a1), hands("a2", "a", a2), hands("b1", "b", b1)];
  const load = (rows: Waiting[], held: Hands[], lane: Lane) => {
    const { waiting: jobs, since, inHand: n } = loadOf(rows, held, lane);
    return [jobs, since && since.getMinutes(), n];
  };

  it("counts everything that waits where there are no lanes, and since when", () => {
    const rows = [waiting("a1", 4, false, 7), waiting("b1", 2, false, 3)];
    assert.deepEqual(load(rows, inHand(2, 0, 1), { any: Infinity }), [10, 2, 3]);
    assert.deepEqual(load([], inHand(2, 0, 1), { any: Infinity }), [0, null, 3]);
  });

  it("counts no more of a collection than its lane has room for", () => {
    const rows = [waiting("a1", 1, false, 7), waiting("a2", 5, false, 7), waiting("b1", 8, false, 1)];
    // a1's lane is full, so neither its jobs count nor how long they have waited.
    assert.deepEqual(load(rows, inHand(2, 1, 0), { any: 2 }), [2, 5, 3]);
    assert.deepEqual(load(rows, inHand(2, 2, 2), { any: 2 }), [0, null, 6]);
    // More in hand than there are places now: as when the number was lowered.
    assert.deepEqual(load(rows, inHand(5, 0, 0), { any: 2 }), [3, 5, 5]);
  });

  it("counts what somebody asked for first, and the others in the room that leaves", () => {
    const lane = { any: 2, asked: 1 };
    const rows = [waiting("a1", 1, false, 9), waiting("a1", 6, true, 2)];
    // The two that were asked for would take both places, so the others' wait does not count either.
    assert.deepEqual(load(rows, inHand(0, 0, 0), lane), [2, 6, 0]);
    // Only the place that is kept for them is free.
    assert.deepEqual(load(rows, inHand(2, 0, 0), lane), [1, 6, 2]);
    assert.deepEqual(load(rows, inHand(3, 0, 0), lane), [0, null, 3]);
    assert.deepEqual(load([waiting("a1", 1, false, 9), waiting("a1", 6, true)], inHand(0, 0, 0), lane), [2, 1, 0]);
  });

  it("counts all collections in one lane where it is the installation's", () => {
    const lane: Lane = { any: 1, of: "installation" };
    const rows = [waiting("a1", 7, false, 4), waiting("b1", 3, false, 2)];
    assert.deepEqual(load(rows, inHand(0, 0, 0), lane), [1, 3, 0]);
    assert.deepEqual(load(rows, inHand(0, 1, 0), lane), [0, null, 1]);
  });

  it("leaves out a collection that is gone", () => {
    assert.deepEqual(load([waiting("gone", 1), waiting("a1", 2)], inHand(0, 0, 0), { any: 1 }), [1, 2, 0]);
  });
});

describe("together (#3540)", () => {
  it("makes one row of a collection's groups, and keeps apart what somebody asked for", () => {
    const groups = [waiting("a1", 5, false, 2), waiting("b1", 1), waiting("a1", 3, false, 4), waiting("a1", 9, true)];
    assert.deepEqual(together(groups), [waiting("a1", 3, false, 6), waiting("b1", 1), waiting("a1", 9, true)]);
    assert.deepEqual(groups[0], waiting("a1", 5, false, 2));
  });
});
