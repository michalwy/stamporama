import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classOf,
  classOfPressFor,
  HELD_BACK_AT_MOST_MS,
  isOverdue,
  JOB_CLASSES,
  priorityBelow,
  priorityWithin,
  PRIORITY_OF,
} from "../../src/lib/platform/job-classes";

// Who waits for a job, as a name in the code and a number on its row (#3623; ADR-0100).

const isIn = (value: number, { gte = -Infinity, lt = Infinity }: { gte?: number; lt?: number }) => value >= gte && value < lt;

describe("the classes and their numbers (#3623)", () => {
  it("are the ones the AI reads of tiles were stored with before", () => {
    assert.deepEqual([PRIORITY_OF.interactive, PRIORITY_OF.soon, PRIORITY_OF.background], [10, 5, 0]);
  });

  it("go down with the class, and every number is of one class", () => {
    for (let value = -20; value <= 20; value += 1) {
      const of = JOB_CLASSES.filter((jobClass) => isIn(value, priorityWithin(jobClass)));
      assert.deepEqual(of, [classOf(value)], String(value));
    }
    assert.deepEqual(JOB_CLASSES.map((jobClass) => classOf(PRIORITY_OF[jobClass])), [...JOB_CLASSES]);
  });

  it("are raised from below only", () => {
    const raisedTo = (jobClass: (typeof JOB_CLASSES)[number]) =>
      JOB_CLASSES.filter((from) => isIn(PRIORITY_OF[from], priorityBelow(jobClass)));
    assert.deepEqual(raisedTo("interactive"), ["soon", "background", "housekeeping"]);
    assert.deepEqual(raisedTo("background"), ["housekeeping"]);
  });

  it("make a press for one job the screen's, and one for many not", () => {
    assert.deepEqual([1, 2, 200].map(classOfPressFor), ["interactive", "soon", "soon"]);
  });
});

describe("a job that waits too long (#3623)", () => {
  it("is overdue at half of what higher classes may hold it back, and an interactive one never", () => {
    const since = new Date(2026, 11, 24, 10);
    const after = (ms: number) => new Date(since.getTime() + ms);
    for (const jobClass of JOB_CLASSES.slice(1)) {
      const half = HELD_BACK_AT_MOST_MS[jobClass] / 2;
      assert.ok(!isOverdue(jobClass, since, after(half - 1)), jobClass);
      assert.ok(isOverdue(jobClass, since, after(half)), jobClass);
    }
    assert.ok(!isOverdue("interactive", since, after(365 * 24 * 60 * 60_000)));
  });
});
