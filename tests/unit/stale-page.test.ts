import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { redirect } from "next/navigation";
import {
  answerUnlessStale,
  isPageStale,
  leaveStalePage,
  loadedUnlessStale,
  subscribeToStalePage,
} from "@/app/stale-page";

// A page left open across an update (#3458): an action the server does not know is told apart from
// every other failure, and so is a file it no longer has. One page is one module state, so the tests run in the order written: the page
// is current until the last group makes it stale.

/** webpack's error for a part of the script it could not load. */
function chunkError(url: string): Error {
  return Object.assign(new Error("Loading chunk 994 failed."), {
    name: "ChunkLoadError",
    type: "missing",
    request: url,
  });
}
const CHUNK = "/_next/static/chunks/994.js";

function recordedLocation() {
  const calls: string[] = [];
  return {
    calls,
    location: {
      assign: (url: string | URL) => void calls.push(`assign ${url}`),
      replace: (url: string | URL) => void calls.push(`replace ${url}`),
      reload: () => void calls.push("reload"),
    },
  };
}

describe("an action's answer on a current page (#3458)", () => {
  it("is passed on", async () => {
    assert.deepEqual(await answerUnlessStale(Promise.resolve({ error: "Name is taken." })), {
      error: "Name is taken.",
    });
    assert.equal(isPageStale(), false);
  });

  it("is passed on when it is any other failure", async () => {
    const lookalike = new Error('Server Action "00ab" was not found on the server.');
    lookalike.name = "SomethingElse";
    const others: unknown[] = [
      new TypeError("Failed to fetch"),
      new Error("An unexpected response was received from the server."),
      lookalike,
      "text",
      undefined,
    ];
    for (const failure of others) {
      const seen = await answerUnlessStale(Promise.reject(failure)).then(
        () => assert.fail("the failure was swallowed"),
        (error: unknown) => error,
      );
      assert.equal(seen, failure);
    }
    assert.equal(isPageStale(), false);
  });

  it("is passed on when it is Next.js's own redirect", async () => {
    const redirected = Promise.resolve().then(() => redirect("/sign-in"));
    await assert.rejects(answerUnlessStale(redirected), /NEXT_REDIRECT/);
    assert.equal(isPageStale(), false);
  });

  it("is passed on when a part of the page is still there but did not load", async () => {
    const failure = chunkError(CHUNK);
    const asked: string[] = [];
    const statuses: (() => Promise<number>)[] = [
      async () => 200,
      async () => 502,
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ];
    for (const status of statuses) {
      const load = loadedUnlessStale(Promise.reject(failure), (url) => {
        asked.push(url);
        return status();
      });
      await assert.rejects(load, failure);
    }
    assert.deepEqual(asked, [CHUNK, CHUNK, CHUNK]);
    const own = new Error("thrown by the module itself");
    await assert.rejects(
      loadedUnlessStale(Promise.reject(own), () => assert.fail("asked for no file")),
      own,
    );
    assert.equal(await loadedUnlessStale(Promise.resolve("module")), "module");
    assert.equal(isPageStale(), false);
  });

  it("leaves navigation to the router", () => {
    const { calls, location } = recordedLocation();
    leaveStalePage("/c/stamps", "push", location);
    assert.deepEqual(calls, []);
  });
});

describe("an action or a file the server does not know (#3458)", () => {
  it("marks the page once and never answers", async () => {
    let told = 0;
    const unsubscribe = subscribeToStalePage(() => void told++);
    const endings: string[] = [];
    const calls = [
      loadedUnlessStale(Promise.reject(chunkError(CHUNK)), async () => 404),
      answerUnlessStale(Promise.reject(new UnrecognizedActionError("gone"))),
    ];
    for (const call of calls) {
      void call.then(
        () => endings.push("answered"),
        () => endings.push("failed"),
      );
    }
    await new Promise((resolve) => setImmediate(resolve));
    unsubscribe();
    assert.equal(isPageStale(), true);
    assert.equal(told, 1);
    assert.deepEqual(endings, []);
  });

  it("makes the next navigation load the page from the server", () => {
    const { calls, location } = recordedLocation();
    leaveStalePage("/c/stamps", "push", location);
    leaveStalePage("/c/stamps?q=1", "replace", location);
    leaveStalePage("/c/stamps", "traverse", location);
    assert.deepEqual(calls, ["assign /c/stamps", "replace /c/stamps?q=1", "reload"]);
  });
});

// `next.config.mjs` swaps a module inside Next.js. If an update of Next.js moved it, the swap would
// stop without an error and the message with it.
describe("the module the browser's action calls go through (#3458)", () => {
  const dist = path.dirname(createRequire(import.meta.url).resolve("next/package.json"));
  const read = (file: string) => readFileSync(path.join(dist, "dist", file), "utf8");

  it("is still where next.config.mjs replaces it, and still only passes the call on", () => {
    assert.ok(existsSync(path.join(dist, "dist/client/sequential-call-server.js")));
    const source = read("client/app-call-server.js");
    assert.deepEqual(source.match(/require\("[^"]+"\)/g), ['require("./sequential-call-server")']);
  });

  it("is still what a client reference to an action calls", () => {
    assert.match(
      read("build/webpack/loaders/next-flight-loader/action-client-wrapper.js"),
      /require\("next\/dist\/client\/app-call-server"\)/,
    );
  });
});
