import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { healthServer } from "../../src/lib/platform/health-server";

// The health addresses of a process that serves nothing else (#3459). That they answer as the app's do
// is seen side by side in `tests/integration/worker.test.ts`.

describe("the worker's health addresses", () => {
  let ready: () => Promise<boolean> = async () => true;
  const server = healthServer(() => ready());
  let base: string;

  before(async () => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => void server.close());

  const ask = async (path: string, init?: RequestInit) => {
    const response = await fetch(base + path, init);
    return [response.status, await response.text()];
  };

  it("says it is live without asking whether it is ready", async () => {
    ready = () => assert.fail("asked");
    assert.deepEqual(await ask("/api/health/live"), [200, '{"status":"ok"}']);
  });

  it("is ready when it is told so, and not when that cannot be found out", async () => {
    ready = async () => true;
    assert.deepEqual(await ask("/api/health/ready?at=1"), [200, '{"status":"ok"}']);
    ready = async () => false;
    assert.deepEqual(await ask("/api/health/ready"), [503, '{"status":"unavailable"}']);
    ready = () => Promise.reject(new Error("away"));
    assert.deepEqual(await ask("/api/health/ready"), [503, '{"status":"unavailable"}']);
  });

  it("answers a HEAD without a body, and nothing else at all", async () => {
    ready = async () => true;
    assert.deepEqual(await ask("/api/health/ready", { method: "HEAD" }), [200, ""]);
    assert.equal((await ask("/"))[0], 404);
    assert.equal((await ask("/api/health/live", { method: "POST" }))[0], 405);
  });
});
