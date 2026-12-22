import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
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

  it("lets the browser keep a file (#3582)", async () => {
    await storage.put("c/a", Buffer.from("a"), "image/webp");
    await storage.put("c/b", Readable.from([Buffer.from("b")]), "image/webp");
    await storage.move("c/a", "c/c");
    for (const key of ["c/b", "c/c"]) assert.equal(bucket.objects.get(key)!.cache, "private, max-age=86400", key);
  });

  it("signs the same address for a while, and each works as long as is configured (#3582)", async (t) => {
    // An address is signed here, without asking anybody, with a key made for the purpose.
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const credentials = path.join(mkdtempSync(path.join(tmpdir(), "signing-")), "key.json");
    const private_key = privateKey.export({ type: "pkcs8", format: "pem" });
    writeFileSync(credentials, JSON.stringify({ type: "service_account", client_email: "nobody@example.com", private_key }));
    process.env.GOOGLE_APPLICATION_CREDENTIALS = credentials;
    const signing = new GcsStorage();
    const address = async (at: string) => {
      t.mock.timers.setTime(Date.parse(at));
      const resolved = await signing.resolveUrl("c/photo/full.webp");
      assert.ok(resolved.kind === "redirect");
      return resolved.url;
    };
    try {
      t.mock.timers.enable({ apis: ["Date"] });
      const first = await address("2026-12-22T08:00:00.000Z");
      assert.equal(await address("2026-12-22T11:59:59.999Z"), first);
      const next = await address("2026-12-22T12:00:00.000Z");
      assert.notEqual(next, first);
      assert.equal(new URL(first).searchParams.get("X-Goog-Date"), "20261222T080000Z");
      assert.equal(new URL(first).searchParams.get("X-Goog-Expires"), String(4 * 60 * 60 + 300));
    } finally {
      Object.assign(process.env, bucket.env);
      rmSync(path.dirname(credentials), { recursive: true });
    }
  });
});
