import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { ChunkedSheetUpload } from "../../src/app/c/[collectionSlug]/shared/upload-sheet-chunks";

// A card scan behind a proxy that will not pass a part of 4 MB (#3592). The server here is the smallest
// one that keeps to the rules of the real one; the proxy in front of it is what each test is about.

const KB = 1024;
const MB = 1024 * KB;

/** What happens to a request with a body of this size on its way: passed, or what the browser sees. */
type Proxy = (bytes: number) => "pass" | "drop" | number;

class Installation {
  parts: number[] = [];
  asked = 0;
  received = 0;
  chunkBytes = 4 * MB;
  constructor(
    readonly totalBytes: number,
    public proxy: Proxy,
    readonly mayShrink = true
  ) {}

  get upload(): ChunkedSheetUpload {
    return { id: "u", chunkBytes: this.chunkBytes, chunks: Math.ceil(this.totalBytes / this.chunkBytes) };
  }

  fetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const size = init?.body instanceof Blob ? init.body.size : 0;
    const verdict = this.proxy(size);
    if (verdict === "drop") throw new TypeError("Failed to fetch");
    if (verdict !== "pass") return new Response("<html>", { status: verdict });
    if (String(url).endsWith("/smaller-parts")) {
      this.asked++;
      if (this.mayShrink && this.received === 0) this.chunkBytes = 512 * KB;
      return Response.json(this.upload);
    }
    const index = Number(new URL(String(url), "http://x").searchParams.get("index"));
    if (index === this.received) {
      const expected = Math.min(this.chunkBytes, this.totalBytes - index * this.chunkBytes);
      if (size !== expected) return Response.json({ error: "Wrong size." }, { status: 400 });
      this.parts.push(size);
      this.received++;
    }
    return Response.json({ received: this.received, chunks: this.upload.chunks });
  };
}

const UPTO = (limit: number, otherwise: "drop" | number): Proxy => (bytes) => (bytes <= limit ? "pass" : otherwise);

describe("sending a card scan in parts (#3592)", () => {
  let send: (at: Installation, upload?: ChunkedSheetUpload) => Promise<ChunkedSheetUpload>;
  let page = 0;

  beforeEach(async () => {
    // A page of its own for each test, since a page remembers.
    const { sendSheetChunks } = (await import(
      `../../src/app/c/[collectionSlug]/shared/upload-sheet-chunks.ts?page=${page++}`
    )) as typeof import("../../src/app/c/[collectionSlug]/shared/upload-sheet-chunks");
    send = async (at, upload = at.upload) => {
      mock.method(globalThis, "fetch", at.fetch);
      const file = new File([new Uint8Array(at.totalBytes)], "card.jpg", { type: "image/jpeg" });
      let last = upload;
      await sendSheetChunks({
        collectionId: "c",
        upload,
        file,
        onProgress: () => {},
        onResized: (resized) => "chunks" in resized && (last = resized),
      });
      return last;
    };
  });
  afterEach(() => mock.restoreAll());

  it("sends 4 MB at a time where nothing is in the way", async () => {
    const at = new Installation(20 * MB, () => "pass");
    await send(at);
    assert.deepEqual(at.parts, Array(5).fill(4 * MB));
    assert.equal(at.asked, 0);
  });

  for (const [how, otherwise] of [["refuses it", 413], ["closes the connection", "drop"]] as const) {
    it(`goes on in 512 KB when the proxy ${how}, and keeps to that`, async () => {
      const first = new Installation(5 * MB, UPTO(MB, otherwise));
      const resized = await send(first);
      assert.deepEqual(first.parts, Array(10).fill(512 * KB));
      assert.equal(resized.chunkBytes, 512 * KB, "sending again must use the new size");

      let large = 0;
      const second = new Installation(5 * MB, (bytes) => {
        if (bytes > MB) large++;
        return bytes <= MB ? "pass" : otherwise;
      });
      await send(second);
      assert.equal(second.received, 10);
      assert.equal(large, 0, "the second file does not try the large size");
    });
  }

  it("ends with the refusal when the size is the operator's", async () => {
    const at = new Installation(5 * MB, UPTO(MB, 413), false);
    await assert.rejects(send(at), /Failed to upload the scan/);
    assert.equal(at.asked, 1);
  });

  it("does not take one dropped connection for a proxy", async () => {
    let dropped = 0;
    const at = new Installation(20 * MB, () => (dropped++ === 0 ? "drop" : "pass"));
    await send(at);
    assert.deepEqual(at.parts, Array(5).fill(4 * MB));
    assert.equal(at.asked, 0);
  });

  it("goes on in the large size when a part did arrive and only its answer was lost", async () => {
    const at = new Installation(20 * MB, () => "pass");
    const { fetch } = at;
    let lost = 0;
    at.fetch = async (url, init) => {
      const answer = await fetch(url, init);
      if (init?.body && lost++ < 2) throw new TypeError("Failed to fetch");
      return answer;
    };
    await send(at);
    assert.equal(at.asked, 1);
    assert.deepEqual(at.parts, Array(5).fill(4 * MB));
  });

  it("does not ask for a smaller size for a file that is small already", async () => {
    const at = new Installation(300 * KB, () => 413);
    await assert.rejects(send(at));
    assert.equal(at.asked, 0);
  });
});
