import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { UploadRun, firstError, type Uploaded } from "../../src/app/c/[collectionSlug]/shared/use-uploads";
import { turns } from "../../src/app/c/[collectionSlug]/shared/upload-limits";

// Several files sent at once from a screen or a dialog (#3725).

const settle = () => new Promise((resolve) => setImmediate(resolve));
const filesNamed = (...names: string[]) => names.map((name) => new File(["bytes"], name));

/** An upload each file of which ends when it is told to. */
function byHand() {
  const going = new Map<string, { in: () => void; fails: (why: string) => void }>();
  const begun: string[] = [];
  const upload = (file: File) =>
    new Promise<string>((resolve, reject) => {
      begun.push(file.name);
      going.set(file.name, { in: () => resolve(`id of ${file.name}`), fails: (why) => reject(new Error(why)) });
    });
  return { going, begun, upload };
}

describe("sending several files at once (#3725)", () => {
  it("has three on their way, and answers in the order chosen whichever comes in first", async () => {
    const run = new UploadRun();
    const { going, begun, upload } = byHand();
    const ended: string[] = [];
    const done = run.send(filesNamed("a", "b", "c", "d", "e"), upload, { onEach: (r) => ended.push(r.file.name) });
    await settle();
    assert.deepEqual(begun, ["a", "b", "c"]);
    assert.deepEqual(run.read()!.files.map((f) => f.name), ["a", "b", "c"]);
    going.get("c")!.in();
    await settle();
    assert.deepEqual(begun, ["a", "b", "c", "d"]);
    assert.deepEqual([run.read()!.whole.sent, run.read()!.whole.files], [1, 5]);
    going.get("a")!.fails("It is no picture.");
    await settle();
    for (const name of ["e", "d", "b"]) going.get(name)!.in();
    const results = await done;
    assert.deepEqual(ended, ["c", "a", "e", "d", "b"]);
    assert.deepEqual(
      results.map((r) => ("value" in r ? r.value : r.error)),
      ["It is no picture.", "id of b", "id of c", "id of d", "id of e"]
    );
    assert.equal(firstError(results), "It is no picture.");
    assert.equal(run.read(), null);
  });

  it("does not send a file dropped while it waits", async () => {
    const run = new UploadRun();
    const { going, begun, upload } = byHand();
    const done: Promise<Uploaded<string>[]> = run.send(filesNamed("a", "b", "c", "d"), upload, { keys: ["1", "2", "3", "4"] });
    await settle();
    run.drop("4");
    assert.equal(run.read()!.whole.files, 3);
    for (const name of ["a", "b", "c"]) going.get(name)!.in();
    await done;
    assert.deepEqual(begun, ["a", "b", "c"]);
    assert.equal(run.read(), null);
  });

  it("gives a turn that is free to who waited longest, also after a failure", async () => {
    const turn = turns(1);
    const order: string[] = [];
    const work = (name: string, fails = false) =>
      turn(async () => {
        order.push(name);
        await settle();
        if (fails) throw new Error(name);
      });
    const all = [work("a", true), work("b"), work("c")];
    await assert.rejects(all[0]);
    all.push(work("d"));
    await Promise.all(all.slice(1));
    assert.deepEqual(order, ["a", "b", "c", "d"]);
  });
});
