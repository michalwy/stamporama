import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";

// The card scans a tab sends (#1568), several at once (#3725). The server is the smallest one that keeps to
// the rules of the real one, for scans that go through the app; a part is answered when a test says so.

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

class Server {
  opened: number[] = [];
  opening = 0;
  mostOpening = 0;
  finalized: string[] = [];
  /** Parts that wait for their answer, by upload. */
  parts = new Map<string, (answer: Response) => void>();
  refuse = new Set<number>();

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.endsWith("/purchases/p/scan-sheets/uploads")) {
      this.mostOpening = Math.max(this.mostOpening, ++this.opening);
      await new Promise((resolve) => setImmediate(resolve));
      this.opening--;
      const { totalBytes } = JSON.parse(String(init!.body)) as { totalBytes: number };
      this.opened.push(totalBytes);
      if (this.refuse.has(totalBytes)) return Response.json({ error: "Too large." }, { status: 400 });
      return Response.json({ id: `u${totalBytes}`, chunkBytes: 1024, chunks: 1 });
    }
    const id = /uploads\/(u\d+)/.exec(url)![1];
    if (url.endsWith("/finalize")) {
      this.finalized.push(id);
      return Response.json({ status: "queued" });
    }
    assert.match(url, /index=0$/);
    return new Promise((resolve) => this.parts.set(id, resolve));
  };

  get going() {
    return [...this.parts.keys()];
  }
  answer(id: string, answer = Response.json({ received: 1, chunks: 1 })) {
    this.parts.get(id)!(answer);
    this.parts.delete(id);
  }
}

/** A picture by its first bytes, told apart by its size. */
const scan = (bytes: number) => {
  const data = new Uint8Array(bytes);
  data.set([0xff, 0xd8, 0xff, 0xe0]);
  return new File([data], `${bytes}.jpg`, { type: "image/jpeg" });
};

describe("sending several card scans at once (#3725)", () => {
  let queue: typeof import("../../src/app/c/[collectionSlug]/shared/scan-upload-queue");
  let page = 0;
  let server: Server;
  const add = (...sizes: number[]) =>
    queue.enqueueScans({
      collectionId: "c",
      purchaseId: "p",
      documentName: "Order #1",
      files: sizes.map(scan),
      labels: sizes.map(() => null),
      side: "front",
      scanningProfileId: null,
      turnover: null,
    });

  beforeEach(async () => {
    // A page of its own for each test: the queue lives as long as the page.
    queue = await import(`../../src/app/c/[collectionSlug]/shared/scan-upload-queue.ts?page=${page++}`);
    server = new Server();
    mock.method(globalThis, "fetch", server.fetch);
  });
  afterEach(() => mock.restoreAll());

  it("has three files on their way and begins the next as one is in", async () => {
    const sent: string[] = [];
    queue.onScanSent(({ uploadId }) => sent.push(uploadId));
    add(101, 102, 103, 104, 105);
    await settle();
    assert.deepEqual(server.going, ["u101", "u102", "u103"]);
    server.answer("u103");
    await settle();
    assert.deepEqual(server.going, ["u101", "u102", "u104"]);
    for (const id of ["u104", "u102", "u101"]) server.answer(id);
    await settle();
    server.answer("u105");
    await settle();
    assert.deepEqual(sent, ["u103", "u104", "u102", "u101", "u105"]);
    assert.deepEqual(server.finalized, sent);
  });

  it("opens every file one after another in the order chosen, also those of a second batch", async () => {
    add(101, 102, 103);
    add(104, 105);
    await settle();
    await settle();
    // The order the cards are numbered in, whichever file arrives first.
    assert.deepEqual(server.opened, [101, 102, 103, 104, 105]);
    assert.equal(server.mostOpening, 1);
    for (const id of server.going) server.answer(id);
    await settle();
    for (const id of server.going) server.answer(id);
    await settle();
  });

  it("lets the others go ahead of one that is refused or fails", async () => {
    server.refuse.add(102);
    const sent: string[] = [];
    queue.onScanSent(({ uploadId }) => sent.push(uploadId));
    add(101, 102, 103, 104);
    await settle();
    assert.deepEqual(server.going, ["u101", "u103", "u104"]);
    server.answer("u101", Response.json({ error: "Gone." }, { status: 404 }));
    server.answer("u103");
    server.answer("u104");
    await settle();
    assert.deepEqual(sent, ["u103", "u104"]);
  });
});
