import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { text } from "node:stream/consumers";
import { GcsStorage } from "../../src/lib/storage/gcs";
import { Bucket } from "../fixtures/outside/bucket";

// The cloud storage binding with the real client, on a bucket the test plays (#3460). What the client
// answers with is not always what its types say, and only a call shows it.

describe("cloud storage", () => {
  let bucket: Bucket;
  const storage = new GcsStorage();
  const environment = { ...process.env };

  before(async () => {
    bucket = await new Bucket().open();
    Object.assign(process.env, bucket.env);
  });

  after(() => {
    process.env = environment;
    bucket.close();
  });

  it("puts, reads, copies and moves an object whole", async () => {
    await storage.put("c/photo/full.webp", Buffer.from("a picture"), "image/webp");
    await storage.copy("c/photo/full.webp", "c/copy/full.webp");
    await storage.move("c/copy/full.webp", "c/moved/full.webp");
    assert.deepEqual([...bucket.objects.keys()].sort(), ["c/moved/full.webp", "c/photo/full.webp"]);
    const read = await storage.get("c/moved/full.webp", "image/webp");
    assert.deepEqual([read.sizeBytes, await text(read.stream)], [9, "a picture"]);
    const md5 = createHash("md5").update("a picture").digest("hex");
    assert.deepEqual(await storage.stat("c/moved/full.webp"), { sizeBytes: 9, md5 });
    await assert.rejects(storage.stat("c/copy/full.webp"), { code: 404 });
  });

  it("measures what a collection stores, and deletes no other's", async () => {
    await storage.put("cc/photo/full.webp", Buffer.from("another's"), "image/webp");
    assert.deepEqual(await storage.usage("c"), { bytes: 18, objects: 2 });
    assert.deepEqual(await storage.usage("nobody"), { bytes: 0, objects: 0 });
    await storage.deletePrefix("c");
    assert.deepEqual([...bucket.objects.keys()], ["cc/photo/full.webp"]);
  });
});
