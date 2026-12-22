import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import { prisma } from "./owner-db";
import { OWNER_VARIABLE } from "./isolation/owner-variable";

// One account row per person of a provider, and a table for spent grants (#3478; ADR-0096 decisions 3,
// 6 and 10): what the key refuses, that a password signs people up and in as before, and the migration
// on a database of the release before it.

const RUN = `account-key-${Date.now()}`;
const PASSWORD = "correct horse battery staple";

function authOver(client: Parameters<typeof prismaAdapter>[0]) {
  return betterAuth({
    database: prismaAdapter(client, { provider: "postgresql" }),
    emailAndPassword: { enabled: true },
    baseURL: "https://stamps.example.com",
    secret: "integration-test-secret-integration-test-secret",
    logger: { disabled: true },
  });
}

/** The status a sign-in with this password is answered with, and whose session it made. */
async function signIn(auth: ReturnType<typeof authOver>, email: string, password: string) {
  const response = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const body = (await response.json()) as { user?: { id: string } };
  return { status: response.status, userId: body.user?.id ?? null };
}

const isEqualRow = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "P2002";

describe("one account row per person of a provider (#3478)", () => {
  const userIds = [`test-user-${RUN}-1`, `test-user-${RUN}-2`];
  let made = 0;

  const account = (userId: string, providerId: string, accountId: string) =>
    prisma.account.create({
      data: {
        id: `test-${RUN}-${++made}`,
        userId,
        providerId,
        accountId,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

  before(async () => {
    await prisma.user.createMany({
      data: userIds.map((id) => ({
        id,
        name: id,
        email: `${id}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    });
  });

  after(async () => {
    await prisma.user.deleteMany({ where: { email: { contains: RUN } } });
    await prisma.spentGrant.deleteMany({ where: { jti: { startsWith: RUN } } });
    await prisma.$disconnect();
  });

  it("refuses a second equal row, for the same person and for another", async () => {
    const key = `https://id.example.com ${RUN}`;
    await account(userIds[0], "oidc", key);
    await assert.rejects(account(userIds[0], "oidc", key), isEqualRow);
    await assert.rejects(account(userIds[1], "oidc", key), isEqualRow);
    assert.equal(await prisma.account.count({ where: { providerId: "oidc", accountId: key } }), 1);
  });

  it("takes the same id from another provider, and another id from the same one", async () => {
    await account(userIds[0], "oidc", `${RUN}-shared`);
    await account(userIds[1], "another", `${RUN}-shared`);
    await account(userIds[1], "oidc", `${RUN}-own`);
  });

  it("lets one of two first arrivals at once through", async () => {
    const arrivals = await Promise.allSettled(
      userIds.map((userId) => account(userId, "oidc", `${RUN}-at-once`)),
    );
    assert.deepEqual(arrivals.map((arrival) => arrival.status).sort(), ["fulfilled", "rejected"]);
  });

  it("signs up and signs in with a password as before", async () => {
    const auth = authOver(prisma);
    const email = `test-${RUN}-new@example.com`;
    const signUp = () =>
      auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "New" }, asResponse: true });

    assert.equal((await signUp()).status, 200);
    const { id } = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    const rows = () =>
      prisma.account.findMany({ where: { userId: id }, select: { providerId: true, accountId: true } });
    assert.deepEqual(await rows(), [{ providerId: "credential", accountId: id }]);

    assert.deepEqual(await signIn(auth, email, PASSWORD), { status: 200, userId: id });
    assert.equal((await signIn(auth, email, `${PASSWORD}!`)).status, 401);

    assert.equal((await signUp()).status, 422, "the address is taken");
    assert.equal((await rows()).length, 1);
  });

  it("keeps a spent grant once", async () => {
    const spend = () =>
      prisma.spentGrant.create({ data: { jti: `${RUN}-grant`, endsAt: new Date(Date.now() + 600_000) } });
    await spend();
    await assert.rejects(spend(), isEqualRow);
  });
});

// `prisma migrate deploy` runs the migration against a fresh database, where there is no account, so the
// ordinary suite never meets the rows it is about. As `proposals-migration.test.ts` does, this builds a
// database of its own: every earlier migration off disk, the rows an installation has, this migration's
// bytes. Every later one follows, so that Better Auth then finds the schema the client was made for.
const MIGRATIONS_DIR = path.join(process.cwd(), "prisma/migrations");
const THIS_MIGRATION = "20261222060000_account_key_and_spent_grants";

describe(`${THIS_MIGRATION} (#3478)`, () => {
  const dbName = `stamporama_mig3478_${process.pid}_${Date.now()}`;
  const url = new URL(process.env[OWNER_VARIABLE] ?? process.env.DATABASE_URL!);
  url.pathname = `/${dbName}`;
  let db: PrismaClient;

  const sqlOf = (name: string) => readFileSync(path.join(MIGRATIONS_DIR, name, "migration.sql"), "utf8");
  const run = (name: string) => db.$executeRawUnsafe(sqlOf(name));
  const names = readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d{14}_/.test(name))
    .sort();

  const accounts = () => db.$queryRawUnsafe<{ id: string }[]>(`SELECT * FROM "account" ORDER BY "id"`);
  /** What this migration adds, as far as the database has it. */
  const added = async () => {
    const [row] = await db.$queryRawUnsafe<{ key: boolean; table: boolean }[]>(`
      SELECT to_regclass('"account_providerId_accountId_key"') IS NOT NULL AS "key",
             to_regclass('"spent_grant"') IS NOT NULL AS "table"`);
    return row;
  };

  before(async () => {
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
    for (const name of names.filter((name) => name < THIS_MIGRATION)) await run(name);

    // Two people as the release before has them, each with a password under their own id.
    for (const id of ["anna", "piotr"]) {
      await db.$executeRaw`
        INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
        VALUES (${id}, ${id}, ${`${id}@example.com`}, false, now(), now())`;
      await db.$executeRaw`
        INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
        VALUES (${`${id}-row`}, ${id}, 'credential', ${id}, ${await hashPassword(`${PASSWORD} ${id}`)}, now(), now())`;
    }
  });

  after(async () => {
    await db?.$disconnect();
    await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await prisma.$disconnect();
  });

  it("names equal rows and stops, with nothing changed", async () => {
    await db.$executeRaw`
      INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
      VALUES ('anna-second', 'anna', 'credential', 'anna', 'another', now() + interval '1 second', now())`;
    const before = await accounts();
    assert.equal(before.length, 3);

    // Straight through the driver: Prisma's client leaves out the detail and the hint, which
    // `prisma migrate deploy` prints.
    const client = new Client({ connectionString: url.toString() });
    await client.connect();
    try {
      await assert.rejects(client.query(sqlOf(THIS_MIGRATION)), {
        message:
          'The table "account" has more than one row for the same person of the same provider (1 found), so this migration stopped and changed nothing.',
        detail: "providerId credential, accountId anna: rows anna-row, anna-second",
        hint: new RegExp(`migrate resolve --rolled-back ${THIS_MIGRATION}"`),
      });
    } finally {
      await client.end();
    }

    assert.deepEqual(await accounts(), before);
    assert.deepEqual(await added(), { key: false, table: false });
  });

  it("goes through once the rows differ, keeps every one, and their people sign in", async () => {
    await db.$executeRaw`DELETE FROM "account" WHERE "id" = 'anna-second'`;
    const before = await accounts();

    await run(THIS_MIGRATION);
    assert.deepEqual(await accounts(), before);
    assert.deepEqual(await added(), { key: true, table: true });

    for (const name of names.filter((name) => name > THIS_MIGRATION)) await run(name);
    const auth = authOver(db);
    for (const id of ["anna", "piotr"]) {
      assert.deepEqual(await signIn(auth, `${id}@example.com`, `${PASSWORD} ${id}`), { status: 200, userId: id });
    }
  });
});
