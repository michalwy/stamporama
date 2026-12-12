import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { backgroundRunLockName, holdWebLock, runProgressTitle, type LockRequester } from "../../src/lib/background-run";

// Keeping a run going with its tab in the background (#3101): a Web Lock held for the run, and its
// progress in the tab's title.

/** A lock manager that grants at once and says which locks are held. */
function fakeLocks() {
  const held = new Set<string>();
  const locks: LockRequester = {
    request(name, callback) {
      held.add(name);
      return callback(null).finally(() => held.delete(name));
    },
  };
  return { locks, held };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("holdWebLock", () => {
  it("holds the lock until released", async () => {
    const { locks, held } = fakeLocks();
    const release = holdWebLock(locks, "run");
    await settle();
    assert.deepEqual([...held], ["run"]);
    release();
    await settle();
    assert.deepEqual([...held], []);
  });

  it("lets go at once when released before the lock was granted", async () => {
    const { locks, held } = fakeLocks();
    let grant: (() => void) | null = null;
    const late: LockRequester = {
      request(name, callback) {
        return new Promise((resolve) => {
          grant = () => resolve(locks.request(name, callback));
        });
      },
    };
    const release = holdWebLock(late, "run");
    release();
    grant!();
    await settle();
    assert.deepEqual([...held], []);
  });

  it("does nothing without the API, or when the request is refused", async () => {
    assert.doesNotThrow(holdWebLock(undefined, "run"));
    const refusing: LockRequester = { request: () => Promise.reject(new Error("SecurityError")) };
    const release = holdWebLock(refusing, "run");
    await settle();
    assert.doesNotThrow(release);
    const throwing: LockRequester = {
      request: () => {
        throw new Error("no");
      },
    };
    assert.doesNotThrow(holdWebLock(throwing, "run"));
  });
});

describe("backgroundRunLockName", () => {
  it("is the run's own, so two tabs' runs never wait on each other", () => {
    const a = backgroundRunLockName("colnect-market");
    assert.match(a, /^stamporama-colnect-market-/);
    assert.notEqual(a, backgroundRunLockName("colnect-market"));
  });
});

describe("runProgressTitle", () => {
  it("puts the progress first, then what runs, then the page's own title", () => {
    assert.equal(
      runProgressTitle("Listing · Stamps", "Reading Colnect market", 12, 40),
      "(12/40) Reading Colnect market · Listing · Stamps"
    );
  });
});
