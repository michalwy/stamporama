import { after, beforeEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { getActiveStorage, getConfiguredStorages, getStorage } from "../../src/lib/storage";
import { S3Storage } from "../../src/lib/storage/s3";
import { S3Bucket } from "../fixtures/outside/s3-bucket";

// The binding for S3-compatible storage with the real client, on a bucket the test plays (#3580).

const MB = 1024 * 1024;

/** A stream that hands the bytes over in pieces of an odd size, as a network or a disk does. */
function inPieces(bytes: Buffer, end?: Error): Readable {
  return Readable.from(
    (async function* () {
      for (let at = 0; at < bytes.length; at += 700_001) yield bytes.subarray(at, at + 700_001);
      if (end) throw end;
    })()
  );
}

describe("S3-compatible storage", () => {
  let bucket: S3Bucket;
  const storage = new S3Storage();
  const environment = { ...process.env };

  before(async () => {
    bucket = await new S3Bucket().open();
    Object.assign(process.env, bucket.env);
  });

  beforeEach(() => {
    bucket.objects.clear();
    bucket.asked.length = 0;
    bucket.refuse = () => undefined;
    bucket.page = 1000;
    delete process.env.STAMPORAMA_S3_KEY_PREFIX;
    delete process.env.STAMPORAMA_S3_SIGNED_URL_TTL_SECONDS;
  });

  after(() => {
    process.env = environment;
    bucket.close();
  });

  it("puts, reads, copies, moves and deletes an object whole", async () => {
    await storage.put("c/photo/full.webp", Buffer.from("a picture"), "image/webp");
    await storage.copy("c/photo/full.webp", "c/copy/full.webp");
    await storage.move("c/copy/full.webp", "c/moved/a name+ą.webp");
    assert.deepEqual([...bucket.objects.keys()].sort(), ["c/moved/a name+ą.webp", "c/photo/full.webp"]);
    assert.equal(bucket.objects.get("c/moved/a name+ą.webp")!.type, "image/webp");
    const read = await storage.get("c/moved/a name+ą.webp", "image/webp");
    assert.deepEqual([read.sizeBytes, await text(read.stream)], [9, "a picture"]);
    await storage.delete("c/photo/full.webp");
    await storage.delete("c/photo/full.webp");
    assert.equal(bucket.objects.size, 1);
    await assert.rejects(storage.get("c/photo/full.webp", "image/webp"), { name: "NoSuchKey" });
  });

  it("sends a small stream at once and a large one in parts", async () => {
    for (const size of [0, 5, 8 * MB - 1, 8 * MB, 8 * MB + 1, 40 * MB + 3]) {
      const bytes = randomBytes(size);
      bucket.asked.length = 0;
      await storage.put("c/scan/original.png", inPieces(bytes), "image/png");
      const stored = bucket.objects.get("c/scan/original.png")!;
      assert.ok(stored.bytes.equals(bytes), `${size} bytes arrive as they were`);
      assert.equal(stored.type, "image/png");
      const requests = size < 8 * MB ? 1 : 2 + Math.ceil(size / (8 * MB));
      assert.equal(bucket.asked.length, requests, `${size} bytes in ${requests} requests`);
    }
    assert.equal(bucket.uploads.size, 0);
  });

  it("stores nothing of a stream that breaks, and leaves no upload behind", async () => {
    for (const size of [5, 20 * MB]) {
      await assert.rejects(
        storage.put("c/scan/original.png", inPieces(randomBytes(size), new Error("cut off")), "image/png"),
        /cut off/
      );
    }
    assert.deepEqual([bucket.objects.size, bucket.uploads.size], [0, 0]);
  });

  it("gives an upload up when a part is refused", async () => {
    bucket.refuse = (method, _key, url) => (method === "PUT" && url.searchParams.get("partNumber") === "3" ? 403 : undefined);
    await assert.rejects(storage.put("c/scan/original.png", inPieces(randomBytes(50 * MB)), "image/png"));
    assert.deepEqual([bucket.objects.size, bucket.uploads.size], [0, 0]);
  });

  it("measures and deletes what a collection stores, over several pages, and no other's", async () => {
    bucket.page = 3;
    for (let n = 0; n < 10; n++) await storage.put(`c/${n}/full.webp`, Buffer.from("12345"), "image/webp");
    await storage.put("cc/photo/full.webp", Buffer.from("another's"), "image/webp");
    assert.deepEqual(await storage.usage("c"), { bytes: 50, objects: 10 });
    assert.deepEqual(await storage.usage("nobody"), { bytes: 0, objects: 0 });
    await assert.rejects(storage.usage("/"), /must name something/);

    bucket.refuse = (method, key) => (method === "DELETE" && key === "c/4/full.webp" ? 403 : undefined);
    await assert.rejects(storage.deletePrefix("c"), /1 object\(s\) under c/);
    assert.deepEqual([...bucket.objects.keys()].sort(), ["c/4/full.webp", "cc/photo/full.webp"]);
  });

  it("signs an address that opens the object, for as long as is configured", async () => {
    await storage.put("c/photo/full.webp", Buffer.from("a picture"), "image/webp");
    const address = async () => {
      const resolved = await storage.resolveUrl("c/photo/full.webp");
      assert.ok(resolved.kind === "redirect");
      return new URL(resolved.url);
    };
    const signed = await address();
    assert.equal(signed.searchParams.get("X-Amz-Expires"), "300");
    const answer = await fetch(signed);
    assert.deepEqual([answer.headers.get("content-type"), await answer.text()], ["image/webp", "a picture"]);
    process.env.STAMPORAMA_S3_SIGNED_URL_TTL_SECONDS = "999999999";
    assert.equal((await address()).searchParams.get("X-Amz-Expires"), "604800");
  });

  it("keeps to its prefix in a bucket it shares", async () => {
    process.env.STAMPORAMA_S3_KEY_PREFIX = "/home/";
    bucket.objects.set("c/photo/full.webp", { bytes: Buffer.from("not ours"), type: "image/webp" });
    await storage.put("c/photo/full.webp", Buffer.from("ours"), "image/webp");
    await storage.copy("c/photo/full.webp", "c/copy/full.webp");
    assert.deepEqual(await storage.usage("c"), { bytes: 8, objects: 2 });
    await storage.deletePrefix("c");
    assert.deepEqual([...bucket.objects.keys()], ["c/photo/full.webp"]);
  });

  it("is chosen by the settings, behind the local cache, and says in the log what it is", async () => {
    assert.equal(getActiveStorage().backend, "s3");
    assert.equal(getStorage("s3"), getActiveStorage());
    assert.deepEqual(getConfiguredStorages().map(({ backend }) => backend), ["filesystem", "s3"]);
    await storage.healthCheck();
    assert.match(storage.describe(), /^s3 \(endpoint=http:\/\/127\.0\.0\.1:\d+, bucket=stamps, signedUrlTtl=300s\)$/);
    bucket.refuse = () => 403;
    await assert.rejects(storage.healthCheck());
  });

  it("says which setting is missing or wrong", async () => {
    const withSetting = async (name: string, value: string | undefined, expected: RegExp) => {
      const before = process.env[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
      await assert.rejects(new S3Storage().healthCheck(), expected);
      process.env[name] = before;
    };
    await withSetting("STAMPORAMA_S3_BUCKET", undefined, /STAMPORAMA_S3_BUCKET is not set/);
    await withSetting("STAMPORAMA_S3_SECRET_ACCESS_KEY", " ", /STAMPORAMA_S3_SECRET_ACCESS_KEY is not set/);
    await withSetting("STAMPORAMA_S3_ENDPOINT", "storage.example.com", /STAMPORAMA_S3_ENDPOINT must be a whole address/);
  });
});
