import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-admin-restore-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;
delete process.env.STAMPORAMA_STORAGE_BACKEND;
delete process.env.STAMPORAMA_GCS_BUCKET;

import { prisma } from "./owner-db";
import {
  AdminError,
  deleteAccountAsAdmin,
  deleteCollectionAsAdmin,
  getAdminOverview,
  restoreAccountAsAdmin,
  restoreCollectionAsAdmin,
} from "../../src/lib/admin";
import { archiveCollection, deleteAccount, requestCollectionDeletion } from "../../src/lib/shell/closing";
import { createCollection } from "../../src/lib/shell/collection-setup";

// What the administrator's panel says of what is closed, and *Restore* (#3485, ADR-0098). The panel's own
// deletion is `admin.test.ts`'s; here only that it is at once for a closed collection too. The database is
// shared, so this file looks at its own people only.

const RUN = `admin-restore-${Date.now()}`;
const DAY_MS = 24 * 60 * 60 * 1000;
let admin: string;
let owner: string;

async function person(label: string): Promise<string> {
  const now = new Date();
  const id = `test-user-${RUN}-${label}`;
  await prisma.user.create({ data: { id, name: label, email: `${id}@example.com`, emailVerified: false, createdAt: now, updatedAt: now } });
  return id;
}

const refusal = (code: string) => (error: unknown) => error instanceof AdminError && error.code === code;

/** What the panel says of this person: their own closing, and each collection's. */
async function shown(userId = owner) {
  const account = (await getAdminOverview(admin)).accounts.find(({ id }) => id === userId);
  return account && { account: account.closing, collections: account.collections.map(({ closing }) => closing) };
}

before(async () => {
  admin = await person("admin");
  process.env.ADMIN_EMAILS = `${admin}@example.com`;
  owner = await person("owner");
});

after(async () => {
  await prisma.user.deleteMany({ where: { id: { contains: RUN } } });
  await prisma.$disconnect();
  await rm(DATA_DIR, { recursive: true, force: true });
});

describe("the panel and what is closed", () => {
  it("shows an archived collection with the day it is deleted, and restores it", async () => {
    const { id } = await createCollection(owner, "Archived", "EUR");
    assert.deepEqual(await shown(), { account: null, collections: [null] });
    await archiveCollection(owner, id);
    const { archivedAt } = await prisma.collection.findUniqueOrThrow({ where: { id } });
    const deletedFrom = new Date(archivedAt!.getTime() + 30 * DAY_MS);
    assert.deepEqual(await shown(), { account: null, collections: [{ state: "archived", deletedFrom, restorable: true }] });

    await assert.rejects(restoreCollectionAsAdmin(owner, id), refusal("forbidden"));
    await restoreCollectionAsAdmin(admin, id);
    assert.deepEqual(await shown(), { account: null, collections: [null] });
    await assert.rejects(restoreCollectionAsAdmin(admin, id), refusal("refused"));
  });

  it("shows a deleted account, and restores it with its collections", async () => {
    await deleteAccount(owner);
    const { deletedAt } = await prisma.user.findUniqueOrThrow({ where: { id: owner } });
    const deletedFrom = new Date(deletedAt!.getTime() + 30 * DAY_MS);
    // The collection says nothing of its own: the panel writes that it is closed with its account.
    assert.deepEqual(await shown(), { account: { state: "deleted", deletedFrom, restorable: true }, collections: [null] });

    await assert.rejects(restoreAccountAsAdmin(owner, owner), refusal("forbidden"));
    await restoreAccountAsAdmin(admin, owner);
    assert.deepEqual(await shown(), { account: null, collections: [null] });
    await assert.rejects(restoreAccountAsAdmin(admin, owner), refusal("refused"));
  });

  it("shows what is being deleted, and does not restore it", async () => {
    const { id } = await createCollection(owner, "Asked for", "EUR");
    await requestCollectionDeletion(owner, id);
    const [, closing] = (await shown())!.collections;
    assert.deepEqual([closing?.state, closing?.restorable], ["deleting", false]);
    await assert.rejects(restoreCollectionAsAdmin(admin, id), refusal("refused"));

    const begun = await person("begun");
    await deleteAccount(begun);
    await prisma.user.update({ where: { id: begun }, data: { deletionStartedAt: new Date() } });
    assert.equal((await shown(begun))?.account?.restorable, false);
    await assert.rejects(restoreAccountAsAdmin(admin, begun), refusal("refused"));
  });

  it("says so when it is gone", async () => {
    await assert.rejects(restoreCollectionAsAdmin(admin, "no-such-collection"), refusal("not_found"));
    await assert.rejects(restoreAccountAsAdmin(admin, "no-such-account"), refusal("not_found"));
  });

  it("deletes a closed collection and a deleted account at once, as any other", async () => {
    const { id } = await createCollection(owner, "Closed", "EUR");
    await archiveCollection(owner, id);
    assert.deepEqual(await deleteCollectionAsAdmin(admin, id), { collections: 1, bytesDeleted: true });
    assert.equal(await prisma.collection.count({ where: { id } }), 0);

    await deleteAccount(owner);
    assert.deepEqual(await deleteAccountAsAdmin(admin, owner), { collections: 2, bytesDeleted: true });
    assert.equal(await prisma.user.count({ where: { id: owner } }), 0);
  });
});
