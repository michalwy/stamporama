import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import { prisma, type Db } from "./owner-db";
import { checkReadiness } from "../../src/lib/platform/health";
import { shippedMigrations } from "../../src/lib/platform/migrations";
import { GET as live } from "../../src/app/api/health/live/route";
import { GET as ready } from "../../src/app/api/health/ready/route";

// The two health addresses (#3447; ADR-0094 decision 3). The suite's database has every migration of
// this tree, so the other answers are asked for by changing what the build ships, never the table
// every other file is using.

describe("health addresses (#3447)", () => {
  after(() => prisma.$disconnect());

  it("is live without asking anything", async () => {
    const response = live();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
    assert.equal(response.headers.get("cache-control"), "no-store");
  });

  it("is ready when the database has every migration the build ships", async () => {
    assert.ok((await shippedMigrations()).length > 100, "the migrations are found in the build");
    const response = await ready();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
  });

  it("is not ready while a migration is missing", async () => {
    const shipped = [...(await shippedMigrations()), "29990101000000_not_applied_yet"];
    const readiness = await checkReadiness({ shipped });
    assert.equal(readiness.ready, false);
    assert.match(readiness.ready ? "" : readiness.reason, /lacks 1 migration\(s\), 29990101000000_not_applied_yet/);
  });

  it("is ready on a database with a migration the build does not know", async () => {
    const shipped = (await shippedMigrations()).slice(0, -1);
    assert.deepEqual(await checkReadiness({ shipped }), { ready: true });
  });

  it("with accounts from an external provider, is ready only as a role the policies bind", async () => {
    const external = { external: true, connection: async () => ({ bound: false }) };
    const readiness = await checkReadiness(external);
    assert.match(readiness.ready ? "" : readiness.reason, /external provider, and the database's policies do not bind/);
    assert.deepEqual(await checkReadiness({ ...external, connection: async () => ({ bound: true }) }), { ready: true });
    assert.deepEqual(await checkReadiness({ ...external, external: false }), { ready: true }, "with its own accounts");
  });

  it("is not ready when the database is away, or does not answer in time", async () => {
    const away = new PrismaClient({
      adapter: new PrismaPg({ connectionString: "postgresql://nobody:nothing@127.0.0.1:1/nowhere" }),
    });
    assert.equal((await checkReadiness({ db: away as unknown as Db })).ready, false);
    await away.$disconnect();

    const silent = { $queryRaw: () => new Promise(() => {}) } as unknown as Db;
    const readiness = await checkReadiness({ db: silent, withinMs: 20 });
    assert.match(readiness.ready ? "" : readiness.reason, /no answer within 20 ms/);
  });
});
