import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Sent } from "../../src/app/c/[collectionSlug]/shared/send-file";

// A file a page sends to storage by itself (#3579), over lines that drop, behind a proxy that refuses large
// parts and to a bucket that does not allow the page. The server and the storage are one small thing that
// keeps to their rules: it holds parts by number, and an address works only until the next ones are asked.

const KB = 1024;
const MB = 1024 * KB;

type Verdict = "pass" | "drop" | number;

class Server {
  held = new Map<number, number>();
  sent: number[] = [];
  asked = { addresses: 0, otherWay: 0 };
  going = 0;
  most = 0;
  partBytes: number;
  addresses = 0;
  constructor(
    readonly totalBytes: number,
    /** What happens to a part on its way. */
    public line: (part: number, bytes: number) => Verdict = () => "pass",
    readonly otherWay: "smaller" | "app" | "same" = "same",
    partBytes = 4 * MB
  ) {
    this.partBytes = partBytes;
  }

  private plan() {
    const count = Math.ceil(this.totalBytes / this.partBytes);
    const good = ++this.addresses;
    return {
      partBytes: this.partBytes,
      missing: Array.from({ length: count }, (_, i) => i + 1)
        .filter((part) => !this.held.has(part))
        .map((part) => ({ part, url: `https://storage.example/${part}?address=${good}` })),
    };
  }

  fetch = async (url: string | URL | Request): Promise<Response> => {
    if (String(url).endsWith("/addresses")) {
      this.asked.addresses++;
      return Response.json(this.plan());
    }
    assert.ok(String(url).endsWith("/another-way"));
    this.asked.otherWay++;
    if (this.otherWay === "app") return Response.json({ through: "app", scan: null });
    if (this.otherWay === "smaller" && this.held.size === 0) this.partBytes = 512 * KB;
    return Response.json({ plan: this.plan() });
  };

  put(url: string, bytes: number): number {
    const part = Number(new URL(url).pathname.slice(1));
    const verdict = this.line(part, bytes);
    if (verdict !== "pass") return verdict === "drop" ? 0 : verdict;
    assert.equal(bytes, Math.min(this.partBytes, this.totalBytes - (part - 1) * this.partBytes));
    this.sent.push(part);
    this.held.set(part, bytes);
    return 200;
  }
}

/** As much of the browser's as `send-file.ts` uses. */
function requestsTo(server: Server) {
  return class extends EventTarget {
    status = 0;
    upload = new EventTarget();
    private url = "";
    open(method: string, url: string) {
      assert.equal(method, "PUT");
      this.url = url;
    }
    setRequestHeader(name: string, value: string) {
      assert.deepEqual([name, value], ["content-type", "application/octet-stream"]);
    }
    send(body: Blob) {
      server.most = Math.max(server.most, ++server.going);
      setImmediate(() => {
        this.upload.dispatchEvent(Object.assign(new Event("progress"), { loaded: body.size / 2 }));
        server.going--;
        this.status = server.put(this.url, body.size);
        this.dispatchEvent(new Event("loadend"));
      });
    }
    abort() {}
  };
}

describe("sending a file to storage (#3579)", () => {
  let page = 0;
  let sendFile: typeof import("../../src/app/c/[collectionSlug]/shared/send-file").sendFile;
  let send: (server: Server) => Promise<Sent>;
  let progress: number[];

  beforeEach(async () => {
    // A page of its own for each test, since a page remembers.
    ({ sendFile } = (await import(
      `../../src/app/c/[collectionSlug]/shared/send-file.ts?page=${page++}`
    )) as typeof import("../../src/app/c/[collectionSlug]/shared/send-file"));
    const { setTimeout } = globalThis;
    // Nobody waits here between two attempts.
    mock.method(globalThis, "setTimeout", (work: () => void, ms: number) => setTimeout(work, ms < 60_000 ? 0 : ms));
    send = (server) => {
      progress = [];
      mock.method(globalThis, "fetch", server.fetch);
      (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = requestsTo(server);
      const file = new File([new Uint8Array(server.totalBytes)], "photo.jpg");
      return sendFile({ collectionId: "c", uploadId: "u", file, onProgress: (fraction) => progress.push(fraction) });
    };
  });
  afterEach(() => {
    mock.restoreAll();
    delete (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;
  });

  it("sends the first part alone and then three at once, and says how far it is", async () => {
    const server = new Server(39 * MB);
    assert.deepEqual(await send(server), { done: true });
    assert.deepEqual([...server.held.keys()].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(server.sent[0], 1);
    assert.equal(server.most, 3);
    assert.deepEqual([server.asked.addresses, server.asked.otherWay], [1, 0]);
    assert.deepEqual([progress[0], progress.at(-1)], [0, 1]);
    assert.ok(progress.every((fraction, i) => i === 0 || fraction >= progress[i - 1]), "never backwards");
  });

  it("takes no more than five connections for all the files on their way (#3725)", async () => {
    // One storage for the three, told apart by the name of the upload: the connections are counted together.
    const servers = [0, 1, 2].map(() => new Server(39 * MB));
    const serverOf = (url: string) => servers[Number(/upload-(\d)/.exec(url)![1])];
    let going = 0;
    let most = 0;
    mock.method(globalThis, "fetch", async (url: string) => {
      const answer = await serverOf(url).fetch(url);
      const text = (await answer.text()).replaceAll("storage.example/", `storage.example/${/upload-\d/.exec(url)![0]}/`);
      return new Response(text, { headers: { "content-type": "application/json" } });
    });
    (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = class extends EventTarget {
      status = 0;
      upload = new EventTarget();
      private url = "";
      open(_method: string, url: string) {
        this.url = url;
      }
      setRequestHeader() {}
      send(body: Blob) {
        most = Math.max(most, ++going);
        setImmediate(() => {
          going--;
          this.status = serverOf(this.url).put(this.url.replace(/upload-\d\//, ""), body.size);
          this.dispatchEvent(new Event("loadend"));
        });
      }
    };
    const file = new File([new Uint8Array(39 * MB)], "card.jpg");
    const sent = servers.map((_, i) => sendFile({ collectionId: "c", uploadId: `upload-${i}`, file }));
    assert.deepEqual(await Promise.all(sent), [{ done: true }, { done: true }, { done: true }]);
    assert.deepEqual(servers.map((s) => s.held.size), [10, 10, 10]);
    assert.equal(most, 5);
  });

  it("sends a part that failed to a new address, and none that is there", async () => {
    const failed = new Set<number>();
    const server = new Server(39 * MB, (part) => {
      if (part % 3 !== 0 || failed.has(part)) return "pass";
      failed.add(part);
      return part === 3 ? 403 : "drop";
    });
    await send(server);
    assert.equal(server.sent.length, 10, "each part arrived once");
    assert.ok(server.asked.addresses > 1);
  });

  it("does not send again a part whose answer alone was lost", async () => {
    const server = new Server(12 * MB);
    let lost = false;
    const { put } = server;
    server.put = (url, bytes) => {
      const status = put.call(server, url, bytes);
      if (lost || !url.includes("/2?")) return status;
      lost = true;
      return 0;
    };
    await send(server);
    assert.deepEqual([...server.sent].sort(), [1, 2, 3]);
  });

  it("ends with a sentence when the line does not come back, and goes on from there when asked again", async () => {
    let broken = true;
    const server = new Server(39 * MB, (part) => (broken && part > 5 ? "drop" : "pass"));
    await assert.rejects(send(server), /The connection dropped/);
    const there = server.sent.length;
    assert.ok(there >= 5 && there < 10);
    broken = false;
    await send(server);
    assert.equal(server.sent.length, 10, "only what was missing");
    assert.ok(progress[0] >= 0.5);
  });

  for (const otherwise of [413, "drop"] as const) {
    it(`goes on in smaller parts where a proxy ${otherwise === 413 ? "refuses" : "drops"} large ones, as does the next file`, async () => {
      let large = 0;
      const line = (_part: number, bytes: number): Verdict => {
        if (bytes <= MB) return "pass";
        large++;
        return otherwise;
      };
      const first = new Server(5 * MB, line, "smaller");
      assert.deepEqual(await send(first), { done: true });
      assert.equal(first.held.size, 10);
      assert.equal(first.asked.otherWay, 1);
      large = 0;
      const second = new Server(5 * MB, line, "smaller");
      await send(second);
      assert.deepEqual([second.held.size, large], [10, 0]);
    });
  }

  it("says that a file has to go through the app where the storage cannot be reached", async () => {
    let tried = 0;
    const closed = () => (tried++, "drop" as const);
    assert.deepEqual(await send(new Server(20 * MB, closed, "app", 8 * MB)), { done: false, scan: null });
    assert.equal(tried, 3, "not at the first drop");
    assert.deepEqual(await send(new Server(20 * MB, closed, "app", 8 * MB)), { done: false, scan: null });
    assert.equal(tried, 3, "the next file does not try");
  });

  it("does not look for another way once one part got through", async () => {
    const server = new Server(39 * MB, (part) => (part === 1 ? "pass" : "drop"), "app");
    await assert.rejects(send(server), /The connection dropped/);
    assert.equal(server.asked.otherWay, 0);
  });

  it("gives up at once when the upload is no longer there", async () => {
    const server = new Server(20 * MB, (part) => (part === 1 ? "pass" : "drop"));
    const { fetch } = server;
    server.fetch = async (url) =>
      server.held.size > 0 ? Response.json({ error: "This upload is no longer there." }, { status: 404 }) : fetch(url);
    await assert.rejects(send(server), /no longer there/);
  });
});
