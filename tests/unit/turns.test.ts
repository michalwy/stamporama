import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { JobClass } from "../../src/lib/platform/job-classes";
import {
  firstInLine,
  hasRoom,
  inTurn,
  loadOf,
  NOTHING_RAISED,
  together,
  type Hands,
  type InLine,
  type Lane,
  type Raising,
  type Served,
  type Waiting,
} from "../../src/lib/platform/turns";

// Whose job is next in a queue several processes share (#3534; ADR-0097 decision 4).

const at = (minute: number) => new Date(2026, 11, 22, 10, minute);
const waiting = (collectionId: string, minute: number, jobClass: JobClass = "soon", jobs = 1): Waiting => ({
  collectionId,
  class: jobClass,
  jobs,
  since: at(minute),
});
const hands = (collectionId: string, person: string, inHand = 0): Hands => ({ collectionId, person, inHand });
/** At a moment when nothing has waited for long, unless a test says otherwise. */
const order = (rows: Waiting[], all: Hands[], served: Served, raising: Raising = NOTHING_RAISED, now = at(1)) =>
  inTurn(rows, all, served, raising, now).map((row) => row.collectionId);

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

  it("puts a higher class before everything that is of a lower one", () => {
    const all = [hands("a1", "a", 4), hands("b1", "b")];
    assert.deepEqual(order([waiting("b1", 1), waiting("a1", 9, "interactive")], all, new Map([["a", 9]])), ["a1", "b1"]);
    const classes = [waiting("a1", 1, "housekeeping"), waiting("a1", 2, "soon"), waiting("a1", 0, "background")];
    const rows = inTurn(classes, all, new Map(), NOTHING_RAISED, at(3));
    assert.deepEqual(rows.map((row) => row.class), ["soon", "background", "housekeeping"]);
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
      const [next] = inTurn(rows, rows.map((row) => hands(row.collectionId, person[row.collectionId])), served, NOTHING_RAISED, at(4));
      left.set(next.collectionId, left.get(next.collectionId)! - 1);
      served.set(next.person, turn).set(next.collectionId, turn);
      took.push(next.collectionId);
    }
    assert.deepEqual(took, ["a1", "b1", "c1", "a2", "c1", "a1", "a2"]);
  });
});

describe("a job that higher classes hold back (#3623)", () => {
  const all = [hands("a1", "a"), hands("b1", "b"), hands("c1", "c")];
  const stream = waiting("a1", 59, "interactive");

  it("goes first once it has waited for half of what it may, and only then", () => {
    const rows = [stream, waiting("b1", 0, "soon")];
    assert.deepEqual(order(rows, all, new Map(), NOTHING_RAISED, at(4)), ["a1", "b1"]);
    assert.deepEqual(order(rows, all, new Map(), NOTHING_RAISED, at(5)), ["b1", "a1"]);
    const background = [stream, waiting("b1", 0, "background")];
    assert.deepEqual(order(background, all, new Map(), NOTHING_RAISED, at(29)), ["a1", "b1"]);
    assert.deepEqual(order(background, all, new Map(), NOTHING_RAISED, at(30)), ["b1", "a1"]);
  });

  it("goes first every other time at most", () => {
    const rows = [stream, waiting("b1", 0, "soon")];
    assert.deepEqual(order(rows, all, new Map(), { justDid: true, last: new Map() }, at(50)), ["a1", "b1"]);
  });

  it("takes turns with the other classes that were raised", () => {
    const rows = [stream, waiting("b1", 0, "soon"), waiting("c1", 0, "background")];
    const last = new Map<JobClass, number>([["soon", 3]]);
    assert.deepEqual(order(rows, all, new Map(), { justDid: false, last }, at(50)), ["c1", "b1", "a1"]);
    last.set("background", 5);
    assert.deepEqual(order(rows, all, new Map(), { justDid: false, last }, at(50)), ["b1", "c1", "a1"]);
  });

  it("is not raised where nothing holds it back", () => {
    const rows = inTurn([waiting("b1", 0, "soon"), waiting("c1", 0, "background")], all, new Map(), NOTHING_RAISED, at(20));
    assert.deepEqual(rows.map((row) => [row.class, row.raised]), [["soon", false], ["background", false]]);
  });

  it("waits no longer than its class allows, however much is above it, and never holds up a person by two", () => {
    // One place, a job a minute, and in every class more than can be done.
    const classes: JobClass[] = ["interactive", "soon", "background", "housekeeping"];
    const limits = { interactive: Infinity, soon: 10, background: 60, housekeeping: 24 * 60 };
    // When the next job of each class came to the head of its line.
    const headSince = new Map(classes.map((jobClass) => [jobClass, 0]));
    const last = new Map<JobClass, number>();
    let justDid = false;
    let inARow = 0;
    const longest = new Map(classes.map((jobClass) => [jobClass, 0]));
    for (let minute = 0; minute < 3 * 24 * 60; minute += 1) {
      const rows = classes.map((jobClass) => waiting("a1", headSince.get(jobClass)!, jobClass, 99));
      const [next]: InLine[] = inTurn(rows, all, new Map(), { justDid, last }, at(minute));
      longest.set(next.class, Math.max(longest.get(next.class)!, minute - headSince.get(next.class)!));
      headSince.set(next.class, minute);
      justDid = next.raised;
      if (next.raised) last.set(next.class, minute + 1);
      inARow = next.class === "interactive" ? 0 : inARow + 1;
      assert.ok(inARow <= 1, `minute ${minute}`);
    }
    for (const jobClass of classes.slice(1)) {
      assert.ok(longest.get(jobClass)! > 0, jobClass);
      assert.ok(longest.get(jobClass)! <= limits[jobClass], `${jobClass}: ${longest.get(jobClass)}`);
    }
  });
});

describe("hasRoom (#3623)", () => {
  const places = { any: 4, interactive: 1 };
  const room = (all: number, low: number, jobClass: JobClass, overdue = false) =>
    hasRoom(places, { all, low }, { class: jobClass, overdue });

  it("keeps the last place for what somebody waits for at the screen", () => {
    assert.ok(room(3, 3, "soon"));
    assert.ok(!room(4, 4, "soon"));
    assert.ok(room(4, 4, "interactive"));
    assert.ok(!room(5, 4, "interactive"));
  });

  it("lets one that has waited too long have it while such jobs fill the others", () => {
    assert.ok(!room(4, 0, "soon"));
    assert.ok(room(4, 0, "soon", true));
    assert.ok(room(4, 3, "background", true));
    // Four low jobs in hand: then the place is the next press's.
    assert.ok(!room(4, 4, "soon", true));
    assert.ok(!room(5, 0, "soon", true));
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
    const rows = [waiting("a1", 4, "soon", 7), waiting("b1", 2, "soon", 3)];
    assert.deepEqual(load(rows, inHand(2, 0, 1), { any: Infinity }), [10, 2, 3]);
    assert.deepEqual(load([], inHand(2, 0, 1), { any: Infinity }), [0, null, 3]);
  });

  it("counts no more of a collection than its lane has room for", () => {
    const rows = [waiting("a1", 1, "soon", 7), waiting("a2", 5, "soon", 7), waiting("b1", 8, "soon", 1)];
    // a1's lane is full, so neither its jobs count nor how long they have waited.
    assert.deepEqual(load(rows, inHand(2, 1, 0), { any: 2 }), [2, 5, 3]);
    assert.deepEqual(load(rows, inHand(2, 2, 2), { any: 2 }), [0, null, 6]);
    // More in hand than there are places now: as when the number was lowered.
    assert.deepEqual(load(rows, inHand(5, 0, 0), { any: 2 }), [3, 5, 5]);
  });

  it("counts what somebody asked for first, and the others in the room that leaves", () => {
    const lane = { any: 2, interactive: 1 };
    const rows = [waiting("a1", 1, "soon", 9), waiting("a1", 6, "interactive", 2)];
    // The two that were asked for would take both places, so the others' wait does not count either.
    assert.deepEqual(load(rows, inHand(0, 0, 0), lane), [2, 6, 0]);
    // Only the place that is kept for them is free.
    assert.deepEqual(load(rows, inHand(2, 0, 0), lane), [1, 6, 2]);
    assert.deepEqual(load(rows, inHand(3, 0, 0), lane), [0, null, 3]);
    assert.deepEqual(load([waiting("a1", 1, "soon", 9), waiting("a1", 6, "interactive")], inHand(0, 0, 0), lane), [2, 1, 0]);
  });

  it("counts all collections in one lane where it is the installation's", () => {
    const lane: Lane = { any: 1, of: "installation" };
    const rows = [waiting("a1", 7, "soon", 4), waiting("b1", 3, "soon", 2)];
    assert.deepEqual(load(rows, inHand(0, 0, 0), lane), [1, 3, 0]);
    assert.deepEqual(load(rows, inHand(0, 1, 0), lane), [0, null, 1]);
  });

  it("leaves out a collection that is gone", () => {
    assert.deepEqual(load([waiting("gone", 1), waiting("a1", 2)], inHand(0, 0, 0), { any: 1 }), [1, 2, 0]);
  });
});

describe("firstInLine (#3636)", () => {
  const job = (collectionId: string, minute: number, jobClass: JobClass = "soon") => ({
    collectionId,
    class: jobClass,
    since: at(minute),
    queuedAt: at(minute),
    attempt: 1,
  });
  const line = (jobs: ReturnType<typeof job>[], all: Hands[], atMost = 10, now = at(1)) =>
    firstInLine(jobs, all, atMost, now).map((one) => `${one.collectionId}${one.queuedAt.getMinutes()}`);

  it("serves people in turn, and a class above another first, as they will be taken", () => {
    const all = [hands("a", "ann"), hands("b", "ben")];
    assert.deepEqual(line([job("a", 10), job("a", 11), job("a", 12), job("b", 13)], all), ["a10", "b13", "a11", "a12"]);
    assert.deepEqual(line([job("a", 10), job("a", 11), job("b", 13, "background")], all), ["a10", "a11", "b13"]);
  });

  it("counts what is in hand now", () => {
    assert.deepEqual(line([job("a", 10), job("b", 13)], [hands("a", "ann", 1), hands("b", "ben")]), ["b13", "a10"]);
  });

  it("puts a job that has waited too long before a higher class, every other time", () => {
    const jobs = [job("a", 10, "interactive"), job("a", 11, "interactive"), job("a", 1), job("a", 2)];
    assert.deepEqual(line(jobs, [hands("a", "ann")], 10, at(12)), ["a1", "a10", "a2", "a11"]);
  });

  it("stops at as many as were asked for, and leaves out a collection that is gone", () => {
    assert.deepEqual(line([job("a", 10), job("a", 11), job("a", 12)], [hands("a", "ann")], 2), ["a10", "a11"]);
    assert.deepEqual(line([job("gone", 10)], []), []);
  });
});

describe("together (#3540)", () => {
  it("makes one row of a collection's groups, for each class", () => {
    const groups = [waiting("a1", 5, "soon", 2), waiting("b1", 1), waiting("a1", 3, "soon", 4), waiting("a1", 9, "interactive")];
    assert.deepEqual(together(groups), [waiting("a1", 3, "soon", 6), waiting("b1", 1), waiting("a1", 9, "interactive")]);
    assert.deepEqual(groups[0], waiting("a1", 5, "soon", 2));
  });
});
