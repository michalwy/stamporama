import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-admin-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;
delete process.env.STAMPORAMA_STORAGE_BACKEND;
delete process.env.STAMPORAMA_GCS_BUCKET;

import { prisma } from "../../src/lib/db";
import { createCollection } from "../../src/lib/shell/collection-setup";
import { getActiveStorage } from "../../src/lib/storage";
import {
  AdminError,
  collectionStorage,
  deleteAccountAsAdmin,
  deleteCollectionAsAdmin,
  emptyCollectionTableByTable,
  getAdminOverview,
  getAdminStorage,
  isAdmin,
  setRegistrationOpen,
} from "../../src/lib/admin";
import {
  getRegistrationSwitch,
  INSTANCE_SETTINGS_ID,
  isRegistrationOpen,
} from "../../src/lib/registration-server";

// The administrator's panel (#2719), against a real database and a real disk: who may use it, what
// it measures, and that deleting a collection or an account takes the rows **and** the bytes.
//
// The database is shared with every file running beside this one (#2199), so every assertion is
// about this file's own accounts and collections. The one `InstanceSettings` row is instance-wide
// by nature and is handled where it is used. Administrators are named by `ADMIN_EMAILS` (#2729),
// which is this process's own.

const RUN = `admin-${Date.now()}`;

const emailOf = (suffix: string) => `test-${RUN}-${suffix}@example.com`;
// The administrator of this file, named the way an operator names one: by email, here in another
// letter case and with spaces around it, beside an address no account has.
process.env.ADMIN_EMAILS = ` nobody-${RUN}@example.com ,  ${emailOf("admin").toUpperCase()} `;

async function createUser(suffix: string) {
  return prisma.user.create({
    data: {
      id: `test-user-${RUN}-${suffix}`,
      name: `Test ${suffix}`,
      email: emailOf(suffix),
      emailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
}

async function putBytes(collectionId: string, name: string, size: number) {
  await getActiveStorage().put(`${collectionId}/${name}`, Buffer.alloc(size, 1), "image/jpeg", "delivery");
}

async function filesUnder(collectionId: string): Promise<string[]> {
  return readdir(path.join(DATA_DIR, "photos", collectionId), { recursive: true }).catch(() => []);
}

/** A collection with a copy that came in one trade and went out in another (#3551). */
async function createTradedCollection(ownerId: string): Promise<string> {
  const { id: collectionId } = await createCollection(ownerId, "Traded", "EUR");
  const { id: stampId } = await prisma.stamp.create({ data: { collectionId, name: "Traded twice" } });
  const { id: conditionId } = await prisma.stampCondition.findFirstOrThrow({ where: { collectionId } });
  const { id: partnerId } = await prisma.contact.create({ data: { collectionId, name: "Partner" } });
  const trade = (tradeNo: number) =>
    prisma.trade.create({
      data: { collectionId, tradeNo, partnerId, currency: "EUR", sections: { create: { name: "All" } } },
      select: { id: true, sections: { select: { id: true } } },
    });

  const first = await trade(1);
  const received = await prisma.tradeLine.create({
    data: { tradeId: first.id, sectionId: first.sections[0].id, side: "receive", stampId, conditionId },
  });
  const purchase = await prisma.purchase.create({
    data: {
      collectionId,
      purchaseNo: 1,
      currency: "EUR",
      purchasedAt: new Date(),
      contactId: partnerId,
      tradeId: first.id,
      lots: { create: { tradeLineId: received.id } },
    },
    select: { lots: { select: { id: true } } },
  });
  const { id: itemId } = await prisma.item.create({
    data: { collectionId, itemNo: 1, stampId, conditionId, lotId: purchase.lots[0].id },
  });
  const second = await trade(2);
  await prisma.tradeLine.create({
    data: { tradeId: second.id, sectionId: second.sections[0].id, side: "give", itemId },
  });
  return collectionId;
}

function refused(code: AdminError["code"]) {
  return (error: unknown) => error instanceof AdminError && error.code === code;
}

describe("the administrator's panel", () => {
  let adminId: string;
  let collectorId: string;

  before(async () => {
    adminId = (await createUser("admin")).id;
    collectorId = (await createUser("collector")).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { owner: { id: { startsWith: `test-user-${RUN}` } } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: `test-user-${RUN}` } } });
    await prisma.instanceSettings.deleteMany({ where: { id: INSTANCE_SETTINGS_ID } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  describe("who is an administrator", () => {
    it("is an account whose email is in ADMIN_EMAILS, and an unknown account is not one", async () => {
      assert.equal(await isAdmin(adminId), true);
      assert.equal(await isAdmin(collectorId), false);
      assert.equal(await isAdmin("no-such-account"), false);
    });

    it("is nobody while ADMIN_EMAILS is unset or empty, whatever the old flag says", async () => {
      const saved = process.env.ADMIN_EMAILS;
      // The column #2719 added is no longer read: setting it changes nothing.
      await prisma.user.update({ where: { id: collectorId }, data: { isAdmin: true } });
      try {
        assert.equal(await isAdmin(collectorId), false);
        delete process.env.ADMIN_EMAILS;
        assert.equal(await isAdmin(adminId), false);
        await assert.rejects(getAdminOverview(adminId), refused("forbidden"));
        process.env.ADMIN_EMAILS = " , ";
        assert.equal(await isAdmin(adminId), false);
      } finally {
        process.env.ADMIN_EMAILS = saved;
        await prisma.user.update({ where: { id: collectorId }, data: { isAdmin: false } });
      }
      assert.equal(await isAdmin(adminId), true);
    });

    it("refuses every panel function to anyone else", async () => {
      const collection = await createCollection(collectorId, "Refusal", "EUR");
      await assert.rejects(getAdminOverview(collectorId), refused("forbidden"));
      await assert.rejects(setRegistrationOpen(collectorId, true), refused("forbidden"));
      await assert.rejects(deleteCollectionAsAdmin(collectorId, collection.id), refused("forbidden"));
      await assert.rejects(deleteAccountAsAdmin(collectorId, adminId), refused("forbidden"));
      await assert.rejects(getAdminOverview("no-such-account"), refused("forbidden"));
      // Nothing happened: the owner's own collection is still there.
      assert.ok(await prisma.collection.findUnique({ where: { id: collection.id } }));
      assert.ok(await prisma.user.findUnique({ where: { id: adminId } }));
    });

    it("does not make a new account an administrator, first or not", async () => {
      const late = await createUser("late");
      assert.equal(await isAdmin(late.id), false);
    });
  });

  describe("the registration switch", () => {
    it("follows the environment until it is set, then the setting, without a restart", async () => {
      const saved = process.env.STAMPORAMA_ALLOW_REGISTRATION;
      try {
        await prisma.instanceSettings.deleteMany({ where: { id: INSTANCE_SETTINGS_ID } });

        delete process.env.STAMPORAMA_ALLOW_REGISTRATION;
        assert.deepEqual(await getRegistrationSwitch(), { open: false, source: "environment", envDefault: false });
        // Accounts exist (this file's own), so the empty-instance rule does not open it.
        assert.equal(await isRegistrationOpen(), false);

        process.env.STAMPORAMA_ALLOW_REGISTRATION = "true";
        assert.deepEqual(await getRegistrationSwitch(), { open: true, source: "environment", envDefault: true });
        assert.equal(await isRegistrationOpen(), true);

        // The administrator closes it: the environment still says open and no longer decides.
        assert.deepEqual(await setRegistrationOpen(adminId, false), { open: false, source: "admin", envDefault: true });
        assert.equal(await isRegistrationOpen(), false);

        delete process.env.STAMPORAMA_ALLOW_REGISTRATION;
        assert.deepEqual(await setRegistrationOpen(adminId, true), { open: true, source: "admin", envDefault: false });
        assert.equal(await isRegistrationOpen(), true);
      } finally {
        if (saved === undefined) delete process.env.STAMPORAMA_ALLOW_REGISTRATION;
        else process.env.STAMPORAMA_ALLOW_REGISTRATION = saved;
        await prisma.instanceSettings.deleteMany({ where: { id: INSTANCE_SETTINGS_ID } });
      }
    });
  });

  describe("storage", () => {
    it("measures a collection from the disk, and not its neighbour's", async () => {
      const owner = await createUser("storage");
      const one = await createCollection(owner.id, "One", "EUR");
      const two = await createCollection(owner.id, "Two", "EUR");
      await putBytes(one.id, "photo-1/full.jpg", 1000);
      await putBytes(one.id, "photo-1/thumb.jpg", 100);
      await putBytes(one.id, "sheets/sheet-1/original.jpg", 5000);
      await putBytes(two.id, "photo-2/full.jpg", 7);

      assert.deepEqual(await collectionStorage(one.id), { bytes: 6100, objects: 3 });
      assert.deepEqual(await collectionStorage(two.id), { bytes: 7, objects: 1 });
      assert.deepEqual(await collectionStorage("nothing-stored-here"), { bytes: 0, objects: 0 });

      // The overview is the database alone (#2731): it lists the collections, and the figures come
      // from the separate measurement, keyed by collection and account.
      const overview = await getAdminOverview(adminId);
      const account = overview.accounts.find((entry) => entry.id === owner.id);
      assert.ok(account);
      assert.equal(account.email, owner.email);
      assert.deepEqual(
        account.collections.map((entry) => entry.name),
        ["One", "Two"]
      );
      assert.ok(overview.accounts.some((entry) => entry.id === adminId && entry.isAdmin));

      const storage = await getAdminStorage(adminId);
      assert.deepEqual(storage.collections[one.id], { bytes: 6100, objects: 3 });
      assert.deepEqual(storage.collections[two.id], { bytes: 7, objects: 1 });
      assert.deepEqual(storage.accounts[owner.id], { bytes: 6107, objects: 4 });
      assert.ok(storage.total.bytes >= 6107);
      await assert.rejects(getAdminStorage(collectorId), refused("forbidden"));
    });

    it("refuses an empty prefix, which would be every collection at once", async () => {
      await assert.rejects(getActiveStorage().usage(""), /prefix/);
      await assert.rejects(getActiveStorage().deletePrefix(""), /prefix/);
      await assert.rejects(getActiveStorage().deletePrefix("."), /prefix/);
    });
  });

  describe("deleting a collection", () => {
    it("takes every row and every byte of a full collection, and leaves the neighbour alone", async () => {
      const owner = await createUser("delete-collection");
      const doomed = await createCollection(owner.id, "Doomed", "EUR", { seedDemo: true });
      const kept = await createCollection(owner.id, "Kept", "EUR", { seedDemo: true });
      await putBytes(doomed.id, "photo-1/full.jpg", 300);
      await putBytes(kept.id, "photo-1/full.jpg", 300);
      assert.ok((await prisma.stamp.count({ where: { collectionId: doomed.id } })) > 0, "the demo data is there");
      const keptStamps = await prisma.stamp.count({ where: { collectionId: kept.id } });
      const keptItems = await prisma.item.count({ where: { collectionId: kept.id } });

      assert.deepEqual(await deleteCollectionAsAdmin(adminId, doomed.id), { collections: 1, bytesDeleted: true });

      assert.equal(await prisma.collection.findUnique({ where: { id: doomed.id } }), null);
      assert.equal(await prisma.stamp.count({ where: { collectionId: doomed.id } }), 0);
      assert.equal(await prisma.item.count({ where: { collectionId: doomed.id } }), 0);
      assert.equal(await prisma.platform.count({ where: { collectionId: doomed.id } }), 0);
      assert.deepEqual(await filesUnder(doomed.id), []);

      assert.equal(await prisma.stamp.count({ where: { collectionId: kept.id } }), keptStamps);
      assert.equal(await prisma.item.count({ where: { collectionId: kept.id } }), keptItems);
      assert.deepEqual(await collectionStorage(kept.id), { bytes: 300, objects: 1 });
      assert.ok(await prisma.user.findUnique({ where: { id: owner.id } }), "the account stays");
    });

    it("empties a collection table by table when the one statement is refused", async () => {
      // The fallback, driven directly: the tables refer to each other with ON DELETE RESTRICT, so
      // going through them in name order is refused on some and has to come round again.
      const owner = await createUser("table-by-table");
      const doomed = await createCollection(owner.id, "Table by table", "EUR", { seedDemo: true });
      assert.ok((await prisma.item.count({ where: { collectionId: doomed.id } })) > 0);

      const { passes, left } = await prisma.$transaction(
        (tx) => emptyCollectionTableByTable(tx, doomed.id),
        { timeout: 120_000 }
      );

      assert.ok(passes > 1, `a refused table came round again (${passes} passes)`);
      // What the collection's own row points at can only go with the collection.
      assert.deepEqual(left, ["scanning_profile"]);
      assert.equal(await prisma.stamp.count({ where: { collectionId: doomed.id } }), 0);
      assert.equal(await prisma.item.count({ where: { collectionId: doomed.id } }), 0);
      assert.equal(await prisma.issue.count({ where: { collectionId: doomed.id } }), 0);
      assert.equal(await prisma.platform.count({ where: { collectionId: doomed.id } }), 0);
      // The collection's own row is the caller's to delete, and now nothing refuses it.
      await prisma.collection.delete({ where: { id: doomed.id } });
      assert.equal(await prisma.scanningProfile.count({ where: { collectionId: doomed.id } }), 0);
    });

    it("takes a collection whose copy came in one trade and went out in another (#3551)", async () => {
      const owner = await createUser("traded-collection");
      const collectionId = await createTradedCollection(owner.id);
      assert.deepEqual(await deleteCollectionAsAdmin(adminId, collectionId), { collections: 1, bytesDeleted: true });
      assert.equal(await prisma.collection.findUnique({ where: { id: collectionId } }), null);
      assert.equal(await prisma.item.count({ where: { collectionId } }), 0);
      assert.equal(await prisma.trade.count({ where: { collectionId } }), 0);
    });

    it("says so when the collection is already gone", async () => {
      await assert.rejects(deleteCollectionAsAdmin(adminId, "no-such-collection"), refused("not_found"));
    });
  });

  describe("deleting an account", () => {
    it("takes the account, its collections, its sessions and its bytes", async () => {
      const owner = await createUser("delete-account");
      const first = await createCollection(owner.id, "First", "EUR", { seedDemo: true });
      const second = await createCollection(owner.id, "Second", "EUR");
      await putBytes(first.id, "photo-1/full.jpg", 10);
      await putBytes(second.id, "photo-1/full.jpg", 10);
      await prisma.session.create({
        data: {
          id: `session-${RUN}`,
          token: `token-${RUN}`,
          userId: owner.id,
          expiresAt: new Date(Date.now() + 60_000),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });

      assert.deepEqual(await deleteAccountAsAdmin(adminId, owner.id), { collections: 2, bytesDeleted: true });

      assert.equal(await prisma.user.findUnique({ where: { id: owner.id } }), null);
      assert.equal(await prisma.collection.count({ where: { ownerId: owner.id } }), 0);
      assert.equal(await prisma.session.count({ where: { userId: owner.id } }), 0);
      assert.equal(await prisma.stamp.count({ where: { collectionId: first.id } }), 0);
      assert.deepEqual(await filesUnder(first.id), []);
      assert.deepEqual(await filesUnder(second.id), []);
    });

    it("takes the account of such a collection too (#3551)", async () => {
      const owner = await createUser("traded-account");
      const collectionId = await createTradedCollection(owner.id);
      assert.deepEqual(await deleteAccountAsAdmin(adminId, owner.id), { collections: 1, bytesDeleted: true });
      assert.equal(await prisma.user.findUnique({ where: { id: owner.id } }), null);
      assert.equal(await prisma.collection.findUnique({ where: { id: collectionId } }), null);
    });

    it("refuses an administrator's own account, and one that does not exist", async () => {
      await assert.rejects(deleteAccountAsAdmin(adminId, adminId), refused("refused"));
      assert.ok(await prisma.user.findUnique({ where: { id: adminId } }));
      await assert.rejects(deleteAccountAsAdmin(adminId, "no-such-account"), refused("not_found"));
    });
  });
});
