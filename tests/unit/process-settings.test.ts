import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { databasePoolSize, metricsPort, workerPort } from "../../src/lib/platform/process-settings";

// What one process of an installation is set up with (#3459): the default without a word, a usable
// number as it is, and anything else the default with a line in the log.

let warnings: string[];
beforeEach(() => {
  warnings = [];
  mock.method(console, "warn", (line: string) => void warnings.push(line));
});
afterEach(() => mock.restoreAll());

describe("the size of the database connection pool", () => {
  const of = (value?: string) => databasePoolSize({ STAMPORAMA_DATABASE_POOL_SIZE: value });

  it("is the 10 it always was, unless set", () => {
    assert.deepEqual([of(), of(""), of("  ")], [10, 10, 10]);
    assert.deepEqual([of("3"), of(" 40 ")], [3, 40]);
    assert.deepEqual(warnings, []);
  });

  it("is the default for what cannot be used, one connection among it, and says so", () => {
    for (const value of ["0", "1", "-1", "2.5", "ten", "99999"]) assert.equal(of(value), 10, value);
    assert.equal(warnings.length, 6);
    assert.match(warnings[0], /STAMPORAMA_DATABASE_POOL_SIZE=0 is not a whole number from 2 to 1000; using 10/);
  });
});

describe("the worker's port", () => {
  it("is not the server's, unless set", () => {
    assert.equal(workerPort({ PORT: "3000" }), 3001);
    assert.equal(workerPort({ STAMPORAMA_WORKER_PORT: "8080" }), 8080);
    assert.equal(workerPort({ STAMPORAMA_WORKER_PORT: "70000" }), 3001);
    assert.equal(warnings.length, 1);
  });
});

describe("the port of the app's figures", () => {
  it("is none, unless set to one that can be used", () => {
    assert.deepEqual([metricsPort({}), metricsPort({ STAMPORAMA_METRICS_PORT: " " })], [null, null]);
    assert.equal(metricsPort({ PORT: "3000", STAMPORAMA_WORKER_PORT: "3001" }), null);
    assert.equal(metricsPort({ STAMPORAMA_METRICS_PORT: "9464" }), 9464);
    assert.deepEqual(warnings, []);
    assert.equal(metricsPort({ STAMPORAMA_METRICS_PORT: "on" }), null);
    assert.match(warnings[0], /STAMPORAMA_METRICS_PORT=on is not a whole number from 0 to 65535; using none/);
  });
});
