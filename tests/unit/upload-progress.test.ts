import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  UploadProgress,
  timeLeftText,
  transferText,
  type Transfer,
} from "../../src/app/c/[collectionSlug]/shared/upload-progress";

// How far a batch of files is, its speed and the time left (#3725).

const MB = 1024 * 1024;

describe("the progress of a batch of files (#3725)", () => {
  let told = 0;
  let progress: UploadProgress;
  beforeEach(() => {
    mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
    told = 0;
    progress = new UploadProgress(() => told++);
  });
  afterEach(() => mock.timers.reset());

  /** Without the last digits of a sum of fractions. */
  const rounded = (transfer: Transfer | null) =>
    transfer && {
      fraction: Number(transfer.fraction.toFixed(6)),
      bytesPerSecond: transfer.bytesPerSecond === null ? null : Math.round(transfer.bytesPerSecond),
      secondsLeft: transfer.secondsLeft === null ? null : Number(transfer.secondsLeft.toFixed(6)),
    };

  /** Let `key` go up at `perSecond` for so many seconds, from where it is. */
  function go(files: { key: string; from: number; bytes: number; perSecond: number }[], seconds: number) {
    for (let half = 1; half <= seconds * 2; half++) {
      for (const f of files) progress.report(f.key, Math.min(1, (f.from + (f.perSecond * half) / 2) / f.bytes));
      mock.timers.tick(500);
    }
  }

  it("says the speed and the time left of each file and of all of them", () => {
    progress.add([
      { key: "a", bytes: 100 * MB },
      { key: "b", bytes: 20 * MB },
      { key: "c", bytes: 30 * MB },
    ]);
    progress.begin("a");
    progress.begin("b");
    assert.equal(progress.file("c"), null, "it waits");
    assert.deepEqual(rounded(progress.file("a")), { fraction: 0, bytesPerSecond: null, secondsLeft: null });
    go(
      [
        { key: "a", from: 0, bytes: 100 * MB, perSecond: 4 * MB },
        { key: "b", from: 0, bytes: 20 * MB, perSecond: 2 * MB },
      ],
      5
    );
    assert.deepEqual(rounded(progress.file("a")), { fraction: 0.2, bytesPerSecond: 4 * MB, secondsLeft: 20 });
    assert.deepEqual(rounded(progress.file("b")), { fraction: 0.5, bytesPerSecond: 2 * MB, secondsLeft: 5 });
    // 30 of 150 MB in five seconds; what waits is part of what is left.
    assert.deepEqual(rounded(progress.whole), { fraction: 0.2, bytesPerSecond: 6 * MB, secondsLeft: 20 });
    assert.deepEqual([progress.whole.files, progress.whole.sent], [3, 0]);
  });

  it("follows a line that gets slower, and says nothing of the time once it stands still", () => {
    progress.add([{ key: "a", bytes: 1000 * MB }]);
    progress.begin("a");
    go([{ key: "a", from: 0, bytes: 1000 * MB, perSecond: 10 * MB }], 20);
    go([{ key: "a", from: 200 * MB, bytes: 1000 * MB, perSecond: MB }], 10);
    assert.equal(rounded(progress.file("a"))!.bytesPerSecond, MB);
    mock.timers.tick(10_000);
    assert.deepEqual(rounded(progress.file("a")), { fraction: 0.21, bytesPerSecond: 0, secondsLeft: null });
  });

  it("does not take what was there before for speed", () => {
    progress.add([{ key: "a", bytes: 100 * MB }]);
    progress.begin("a");
    progress.report("a", 0.8, true);
    go([{ key: "a", from: 80 * MB, bytes: 100 * MB, perSecond: MB }], 4);
    assert.deepEqual(rounded(progress.file("a")), { fraction: 0.84, bytesPerSecond: MB, secondsLeft: 16 });
    assert.equal(rounded(progress.whole)!.bytesPerSecond, MB);
  });

  it("counts the files that are in, takes out one that failed, and begins anew once all is done", () => {
    progress.add([
      { key: "a", bytes: MB },
      { key: "b", bytes: 3 * MB },
      { key: "c", bytes: 6 * MB },
    ]);
    progress.begin("a");
    progress.begin("b");
    progress.finish("a");
    assert.deepEqual([progress.whole.sent, progress.whole.files, progress.whole.fraction], [1, 3, 0.1]);
    progress.leave("c");
    assert.deepEqual([progress.whole.sent, progress.whole.files, progress.whole.fraction], [1, 2, 0.25]);
    progress.add([{ key: "d", bytes: MB }]);
    assert.equal(progress.whole.files, 3, "still the same round");
    progress.begin("d");
    progress.finish("d");
    progress.finish("b");
    assert.equal(progress.open, false);
    progress.add([{ key: "e", bytes: MB }]);
    assert.deepEqual([progress.whole.sent, progress.whole.files], [0, 1]);
  });

  it("tells the screen twice a second while something goes up, and not at all afterwards", () => {
    progress.add([{ key: "a", bytes: MB }]);
    progress.begin("a");
    told = 0;
    for (let i = 0; i < 100; i++) progress.report("a", i / 200);
    assert.equal(told, 0);
    mock.timers.tick(2_000);
    assert.equal(told, 4);
    progress.finish("a");
    told = 0;
    mock.timers.tick(10_000);
    assert.equal(told, 0);
  });

  it("says it in words", () => {
    assert.equal(transferText({ fraction: 0.421, bytesPerSecond: 3.2 * MB, secondsLeft: 11.2 }), "42% · 3.2 MB/s · 15 s left");
    assert.equal(transferText({ fraction: 1, bytesPerSecond: MB, secondsLeft: null }), "100%");
    assert.equal(transferText({ fraction: 0, bytesPerSecond: null, secondsLeft: null }), "0%");
    assert.deepEqual(
      [0.2, 9.1, 41, 58, 61, 3599, 3601, 7200].map(timeLeftText),
      ["1 s left", "10 s left", "45 s left", "1 min left", "2 min left", "1 h left", "1 h 1 min left", "2 h left"]
    );
  });
});
