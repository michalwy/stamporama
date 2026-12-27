import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { metricsServer } from "../../src/lib/platform/metrics-server";

// The page of figures of the process that serves the app, on a port of its own (#3695).

describe("the app's page of figures", () => {
  let server: Server | null = null;
  let errors: string[];
  beforeEach(() => {
    errors = [];
    mock.method(console, "log", () => {});
    mock.method(console, "error", (line: string) => void errors.push(line));
  });
  afterEach(() => {
    mock.restoreAll();
    server?.close();
    server = null;
  });

  it("answers /metrics as it stands at that moment, and nothing else", async () => {
    let asked = 0;
    server = await metricsServer(0, () => `calls ${++asked}\n`);
    const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const ask = async (path: string, init?: RequestInit) => {
      const response = await fetch(base + path, init);
      return [response.status, await response.text()];
    };
    const first = await fetch(`${base}/metrics`);
    assert.match(first.headers.get("content-type")!, /^text\/plain; version=0\.0\.4/);
    assert.equal(await first.text(), "calls 1\n");
    assert.deepEqual(await ask("/metrics?at=1"), [200, "calls 2\n"]);
    assert.deepEqual(await ask("/metrics", { method: "HEAD" }), [200, ""]);
    assert.equal((await ask("/"))[0], 404);
    assert.equal((await ask("/api/health/live"))[0], 404);
    assert.equal((await ask("/metrics", { method: "POST" }))[0], 405);
  });

  it("is not there when its port is taken, which the log says and nothing else notices", async () => {
    server = await metricsServer(0, () => "");
    const { port } = server!.address() as AddressInfo;
    assert.equal(await metricsServer(port, () => ""), null);
    assert.equal(errors.length, 1);
    assert.match(errors[0], new RegExp(`\\[metrics\\] port ${port} cannot be used`));
  });
});
