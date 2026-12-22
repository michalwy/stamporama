import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../../src/lib/db";
import { deleteStamp } from "../../src/lib/shell/stamp-tree-writes";
import { deleteIssue } from "../../src/lib/issues";
import { applyPhotoChangeSet, applyStampPhotoChangeSet, stageUpload } from "../../src/lib/photos";
import { getStorage, variantKey } from "../../src/lib/storage";

// The filesystem backend under a throwaway directory, as the other photo tests do.
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-stamp-delete-photos-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// Deleting a stamp or an issue deletes the photo files of the stamps and copies it deletes (#3347):
// the cascade drops their `Photo` rows, and the files are deleted once the delete has committed —
// never when it is refused, and never those of a stamp or copy that stays.

type StoredPhoto = { storageBackend: string; storageKey: string; mime: string };

async function bytesExist(photo: StoredPhoto): Promise<boolean> {
  const storage = getStorage(photo.storageBackend);
  try {
    for (const variant of ["full", "thumb"] as const) {
      await storage.get(variantKey(photo.storageKey, variant, photo.mime), photo.mime, "delivery");
    }
    return true;
  } catch {
    return false;
  }
}

describe("photo files of stamps and copies deleted with a stamp or an issue (#3347)", () => {
  let userId: string;
  let collectionId: string;
  let conditionId: string;
  let areaId: string;
  let nextItemNo = 1;
  let nextIssueNo = 9001;
  let red = 10;

  async function upload(): Promise<string> {
    const bytes = await sharp({
      create: { width: 160, height: 120, channels: 3, background: { r: red++, g: 120, b: 60 } },
    })
      .jpeg()
      .toBuffer();
    return (await stageUpload(userId, collectionId, { bytes, mime: "image/jpeg" })).id;
  }

  async function stored(where: { stampId: string } | { itemId: string }): Promise<StoredPhoto> {
    const photo = await prisma.photo.findFirstOrThrow({
      where,
      select: { storageBackend: true, storageKey: true, mime: true },
    });
    assert.ok(await bytesExist(photo), "the photo's files are stored before the delete");
    return photo;
  }

  /** A stamp with one photo of its own; returns the stamp and where its files are. */
  async function stampWithPhoto(parentId: string | null = null) {
    const stampId = (
      await prisma.stamp.create({ data: { collectionId, name: `Stamp ${red}`, parentId } })
    ).id;
    await applyStampPhotoChangeSet(userId, collectionId, stampId, {
      add: [{ uploadId: await upload(), role: "main", title: null, sortOrder: 0 }],
      update: [],
      remove: [],
    });
    return { stampId, photo: await stored({ stampId }) };
  }

  /** A copy of the stamp with one front photo; returns the copy and where its files are. */
  async function copyWithPhoto(stampId: string) {
    const itemId = (
      await prisma.item.create({
        data: { collectionId, itemNo: nextItemNo++, stampId, conditionId, inCollection: true },
        select: { id: true },
      })
    ).id;
    await applyPhotoChangeSet(userId, collectionId, itemId, {
      add: [{ uploadId: await upload(), role: "front", title: null, sortOrder: 0 }],
      update: [],
      remove: [],
    });
    return { itemId, photo: await stored({ itemId }) };
  }

  before(async () => {
    const ts = Date.now();
    userId = `test-user-stamp-delete-photos-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User stamp-delete-photos-${ts}`,
        email: `test-stamp-delete-photos-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-stamp-delete-photos-${ts}`,
          name: `Collection stamp-delete-photos-${ts}`,
          baseCurrency: "EUR",
          ownerId: userId,
        },
      })
    ).id;
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    areaId = (await prisma.collectionArea.create({ data: { collectionId, name: "Germany" } })).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("deletes a whole subtree's files and its copies', and no other stamp's or copy's", async () => {
    const parent = await stampWithPhoto();
    const child = await stampWithPhoto(parent.stampId);
    const parentCopy = await copyWithPhoto(parent.stampId);
    const childCopy = await copyWithPhoto(child.stampId);
    const other = await stampWithPhoto();
    const otherCopy = await copyWithPhoto(other.stampId);

    await deleteStamp(userId, collectionId, parent.stampId, "cascade");

    for (const gone of [parent, child, parentCopy, childCopy]) {
      assert.equal(await bytesExist(gone.photo), false);
    }
    assert.equal(await bytesExist(other.photo), true);
    assert.equal(await bytesExist(otherCopy.photo), true);
  });

  it("deletes only the target's files when its children are moved up", async () => {
    const target = await stampWithPhoto();
    const child = await stampWithPhoto(target.stampId);
    const targetCopy = await copyWithPhoto(target.stampId);
    const childCopy = await copyWithPhoto(child.stampId);

    await deleteStamp(userId, collectionId, target.stampId, "reparent");

    assert.equal(await bytesExist(target.photo), false);
    assert.equal(await bytesExist(targetCopy.photo), false);
    assert.equal(await prisma.stamp.count({ where: { id: child.stampId } }), 1);
    assert.equal(await bytesExist(child.photo), true);
    assert.equal(await bytesExist(childCopy.photo), true);
  });

  it("keeps every file when the delete is refused", async () => {
    const refused = await stampWithPhoto();
    const refusedCopy = await copyWithPhoto(refused.stampId);
    // Another piece carries the stamp (ADR-0044 §3): the delete is refused and rolled back.
    const carrier = await stampWithPhoto();
    const piece = await copyWithPhoto(carrier.stampId);
    await prisma.itemStamp.create({
      data: { itemId: piece.itemId, stampId: refused.stampId, sortOrder: 1 },
    });

    await assert.rejects(() => deleteStamp(userId, collectionId, refused.stampId), /stamps on copy/);

    assert.equal(await prisma.stamp.count({ where: { id: refused.stampId } }), 1);
    assert.equal(await prisma.item.count({ where: { id: refusedCopy.itemId } }), 1);
    assert.equal(await bytesExist(refused.photo), true);
    assert.equal(await bytesExist(refusedCopy.photo), true);
  });

  it("deletes the files of an issue's own stamps and their copies, not of a shared stamp", async () => {
    const issue = await prisma.issue.create({
      data: { collectionId, issueNo: nextIssueNo++, collectionAreaId: areaId, name: "Doomed" },
    });
    const otherIssue = await prisma.issue.create({
      data: { collectionId, issueNo: nextIssueNo++, collectionAreaId: areaId, name: "Kept" },
    });
    const own = await stampWithPhoto();
    const ownCopy = await copyWithPhoto(own.stampId);
    const shared = await stampWithPhoto();
    const sharedCopy = await copyWithPhoto(shared.stampId);
    await prisma.issueMember.createMany({
      data: [
        { issueId: issue.id, stampId: own.stampId },
        { issueId: issue.id, stampId: shared.stampId },
        { issueId: otherIssue.id, stampId: shared.stampId },
      ],
    });

    await deleteIssue(userId, collectionId, issue.id);

    assert.equal(await bytesExist(own.photo), false);
    assert.equal(await bytesExist(ownCopy.photo), false);
    assert.equal(await bytesExist(shared.photo), true);
    assert.equal(await bytesExist(sharedCopy.photo), true);
  });
});
