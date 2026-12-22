import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { createOffer } from "../../src/lib/offers/create";
import { addOfferSet } from "../../src/lib/offers/sets";
import { deleteOffer } from "../../src/lib/offers/lifecycle";
import { updateOfferPhotoConfig } from "../../src/lib/offers/update";
import { stageUpload, applyPhotoChangeSet } from "../../src/lib/photos";
import { FULL_MAX_EDGE } from "../../src/lib/photos/process";
import {
  attachOfferCopyPhoto,
  removeOfferPhotoAttachment,
} from "../../src/lib/offer-photo-attachments";
import { createSale, addSaleLines } from "../../src/lib/sales/sale-core";
import { inflateRawSync } from "node:zlib";
import {
  buildOfferPhotoArchive,
  buildOffersPhotoArchive,
  claimNextOfferPhotoGeneration,
  deleteOfferPhotoBytes,
  enqueueOfferPhotoGeneration,
  getOfferPhotoPlanState,
  OfferPhotoGenerationError,
  readOfferPhotoReadiness,
  readOfferPhotoReadinessMany,
  readOfferUploadPlan,
  readOfferUploadPlans,
  requeueStalledOfferPhotoGenerations,
  runOfferPhotoGeneration,
} from "../../src/lib/offer-photo-generation";
import { offerPhotoWorker } from "../../src/lib/offer-photo-worker";
import { getStorage, variantKey } from "../../src/lib/storage";
import { catalogSortKeyOf } from "../../src/lib/catalog-sort-key";
import { duringNextPut } from "./fixtures/during-next-put";

// Bytes go through the filesystem backend, so point it at a throwaway directory rather than the repo's
// `.data`. `dataDir()` reads the env var on every call, so setting it here — before any test body runs
// — is enough; nothing touches storage at import time.
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-offer-photos-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// Persisted generated offer images (#311). The plan's grouping rules (#309), the collage geometry
// (#310) and the fingerprint (#311) are all unit-tested; what is exercised here is the wiring that
// needs a database and a storage backend:
//
//   - a queued run is claimed and rendered into `Photo` rows owned by the *offer*, ordered by their
//     plan entries, with real bytes behind both variants;
//   - staleness is reported (never repaired) once the offer changes underneath stored images;
//   - regenerating replaces wholesale — old rows and old files both go;
//   - deleting the offer leaves no orphaned files;
//   - a sold set leaves the plan while manual attachments stay (#315);
//   - enqueuing refuses the two cases that could only produce nothing.

/** One scan's worth of bytes: a solid PNG of the given size, distinct per colour so nothing collapses. */
async function scan(width: number, height: number, red: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: red, g: 120, b: 200 } },
  })
    .png()
    .toBuffer();
}

/** Does the storage backend still hold both variants of this photo? */
async function bytesExist(photo: {
  storageBackend: string;
  storageKey: string;
  mime: string;
}): Promise<boolean> {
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

/** The offer's short number (#416) — the head of every file name the plan hands out (#1754). */
async function offerNoOf(offerId: string): Promise<number> {
  const { offerNo } = await prisma.offer.findUniqueOrThrow({
    where: { id: offerId },
    select: { offerNo: true },
  });
  return offerNo;
}

/** Read a ZIP back by walking its local file headers, in written order (#314). */
function readZipEntries(archive: Buffer): { name: string; contents: Buffer }[] {
  const entries: { name: string; contents: Buffer }[] = [];
  let offset = 0;
  while (offset + 4 <= archive.length && archive.readUInt32LE(offset) === 0x04034b50) {
    const method = archive.readUInt16LE(offset + 8);
    const compressedSize = archive.readUInt32LE(offset + 18);
    const nameLength = archive.readUInt16LE(offset + 26);
    const extraLength = archive.readUInt16LE(offset + 28);
    const name = archive.subarray(offset + 30, offset + 30 + nameLength).toString("utf8");
    const start = offset + 30 + nameLength + extraLength;
    const payload = archive.subarray(start, start + compressedSize);
    entries.push({
      name,
      contents: method === 0 ? Buffer.from(payload) : inflateRawSync(payload),
    });
    offset = start + compressedSize;
  }
  return entries;
}

describe("offer photo generation (#311)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;
  let barePlatformId: string;
  /** The offer under test: three single-copy sets, front + back scans, a 2×2 collage. */
  let offerId: string;
  let conditionId: string;
  const setIds: string[] = [];

  before(async () => {
    const ts = Date.now();
    userId = `test-user-offer-photos-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User offer-photos-${ts}`,
        email: `test-offer-photos-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-offer-photos-${ts}`,
        name: `Collection offer-photos-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;

    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    // The platform's limits are read live by the renderer; a modest edge keeps the test fast.
    platformId = (
      await prisma.platform.create({
        data: {
          collectionId,
          name: `Delcampe ${ts}`,
          maxPhotos: 6,
          maxPhotoEdge: 900,
        },
      })
    ).id;
    barePlatformId = (
      await prisma.platform.create({
        data: { collectionId, name: `Bare ${ts}` },
      })
    ).id;

    offerId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "10.00",
      currency: "EUR",
      listingDate: null,
    });
    // Sides + collage numbers: without them there is nothing to lay out.
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      photoSides: "both",
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
      collage: {
        collageGridMode: "fixed" as const,
        collageGridShape: "landscape" as const,
        collageRows: 2,
        collageColumns: 2,
        collageGapPercent: 8,
        collageBackground: "#ffffff",
        collageLabelPercent: 16,
      },
    });

    // Three copies, each with a front and a back scan, each its own single-copy set. The plan chunks
    // singles up to the collage's capacity (4), so this is one group → one front + one back image.
    for (const [index, size] of [
      [120, 160],
      [140, 150],
      [100, 180],
    ].entries()) {
      const stamp = await prisma.stamp.create({
        data: { collectionId, name: `Stamp ${index}`, primaryCatalogSortKey: catalogSortKeyOf(String(index)) },
      });
      const item = await createItem(userId, collectionId, {
        stampId: stamp.id,
        conditionId,
        forSale: true,
      });
      for (const [role, red] of [
        ["front", 10 + index * 20],
        ["back", 200 - index * 20],
      ] as const) {
        const upload = await stageUpload(userId, collectionId, {
          bytes: await scan(size[0], size[1], red),
          mime: "image/png",
        });
        await applyPhotoChangeSet(userId, collectionId, item.id, {
          add: [{ uploadId: upload.id, role, title: null, sortOrder: 0 }],
          update: [],
          remove: [],
        });
      }
      setIds.push(await addOfferSet(userId, collectionId, offerId, [item.id]));
    }
  });

  after(async () => {
    // A sale (#315) holds its copies by foreign key; its test cleans up after itself, but a failure
    // partway through must not block the teardown.
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("plans two images (front + back) and reports nothing generated yet", async () => {
    const state = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(state.status, "none");
    assert.equal(state.images.length, 0);
    assert.equal(state.plan.configured, true);
    assert.equal(state.plan.imageCount, 2, "three singles chunk into one group → front + back");
    assert.equal(state.outOfDate, false, "nothing stored, so nothing can be stale");
  });

  it("queues a run, then renders it into offer-owned photos with real bytes", async () => {
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    const queued = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(queued.status, "queued");
    assert.equal(queued.plannedCount, 2);

    // Stand in for the worker: claim the job, then run it.
    const claimed = await claimNextOfferPhotoGeneration({ offerId });
    assert.deepEqual(claimed, { offerId, collectionId });
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).status, "running");
    await runOfferPhotoGeneration(collectionId, offerId);

    const state = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(state.status, "ready");
    assert.equal(state.error, null);
    assert.equal(state.renderedCount, 2);
    assert.equal(state.images.length, 2);
    assert.equal(state.outOfDate, false);

    // Plan metadata: upload order, both sides, one pair, and the sets that fed them.
    assert.deepEqual(
      state.images.map((i) => [i.sortOrder, i.side, i.source]),
      [
        [0, "front", "collage"],
        [1, "back", "collage"],
      ]
    );
    assert.equal(state.images[0].pairKey, state.images[1].pairKey, "front and back are one pair");
    assert.deepEqual([...state.images[0].setIds].sort(), [...setIds].sort());

    const photos = await prisma.photo.findMany({
      where: { id: { in: state.images.map((i) => i.photoId) } },
    });
    assert.equal(photos.length, 2);
    for (const photo of photos) {
      assert.equal(photo.offerId, offerId, "a generated listing image is owned by the offer");
      assert.equal(photo.itemId, null);
      assert.equal(photo.stampId, null);
      assert.equal(photo.kind, "generated");
      assert.equal(photo.role, null, "plan images order via the plan, not a role slot");
      assert.equal(photo.mime, "image/jpeg", "collages are always JPEG");
      assert.ok(photo.width > 0 && photo.height > 0);
      assert.ok(photo.width <= 900 && photo.height <= 900, "the platform's edge limit is obeyed");
      assert.ok(await bytesExist(photo), "both variants are stored");
    }
  });

  it("reports the plan as out of date once the offer changes, without touching the files", async () => {
    const before = await getOfferPhotoPlanState(userId, collectionId, offerId);
    const storedIds = before.images.map((i) => i.photoId);

    // Editing the photo configuration is exactly the case #308 promised would mark the plan stale.
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      photoSides: "front",
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
      collage: {
        collageGridMode: "fixed",
        collageGridShape: "landscape",
        collageRows: 2,
        collageColumns: 2,
        collageGapPercent: 8,
        collageBackground: "#ffffff",
        collageLabelPercent: 16,
      },
    });

    const after = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(after.outOfDate, true);
    assert.equal(after.status, "ready", "staleness is a signal, not a new job");
    assert.deepEqual(after.images.map((i) => i.photoId), storedIds, "stored images are untouched");
    assert.equal(after.plan.imageCount, 1, "front-only now plans a single image");
  });

  it("replaces wholesale on a second run — old rows and old files both go", async () => {
    const before = await getOfferPhotoPlanState(userId, collectionId, offerId);
    const old = await prisma.photo.findMany({
      where: { id: { in: before.images.map((i) => i.photoId) } },
      select: { id: true, storageBackend: true, storageKey: true, mime: true },
    });

    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    await runOfferPhotoGeneration(collectionId, offerId);

    const after = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(after.status, "ready");
    assert.equal(after.images.length, 1, "front-only configuration renders one image");
    assert.equal(after.outOfDate, false, "the fingerprint now matches the offer again");

    const survivors = await prisma.photo.findMany({ where: { id: { in: old.map((p) => p.id) } } });
    assert.equal(survivors.length, 0, "the previous generated rows are gone");
    assert.equal(
      await prisma.offerPhotoEntry.count({ where: { offerId } }),
      1,
      "entries are replaced with the photos they describe"
    );
    for (const photo of old) {
      assert.equal(await bytesExist(photo), false, "the displaced files are deleted");
    }
  });

  it("refuses to queue a run that could only produce nothing", async () => {
    // No collage numbers: nothing can be laid out at all.
    const bare = await createOffer(userId, collectionId, {
      platformId: barePlatformId,
      url: null,
      price: "1.00",
      currency: "EUR",
      listingDate: null,
    });
    await assert.rejects(
      () => enqueueOfferPhotoGeneration(userId, collectionId, bare),
      OfferPhotoGenerationError,
      "an offer without collage numbers cannot be generated"
    );

    // Configured, but its copy has no scans for the chosen side.
    await updateOfferPhotoConfig(userId, collectionId, bare, {
      photoSides: "front",
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
      collage: {
        collageGridMode: "fixed",
        collageGridShape: "landscape",
        collageRows: 1,
        collageColumns: 1,
        collageGapPercent: 4,
        collageBackground: "#ffffff",
        collageLabelPercent: 0,
      },
    });
    const stamp = await prisma.stamp.create({ data: { collectionId, name: "Unscanned" } });
    const item = await createItem(userId, collectionId, {
      stampId: stamp.id,
      conditionId,
      forSale: true,
    });
    await addOfferSet(userId, collectionId, bare, [item.id]);
    await assert.rejects(
      () => enqueueOfferPhotoGeneration(userId, collectionId, bare),
      OfferPhotoGenerationError,
      "no scans for the chosen sides means nothing to render"
    );

    await deleteOffer(userId, collectionId, bare);
  });

  it("is idempotent while a run is already queued", async () => {
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    const first = await prisma.offerPhotoGeneration.findUnique({ where: { offerId } });
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    const second = await prisma.offerPhotoGeneration.findUnique({ where: { offerId } });
    assert.equal(second?.status, "queued");
    assert.deepEqual(second?.queuedAt, first?.queuedAt, "the queued run is left alone, not restacked");
    assert.equal(
      await prisma.offerPhotoGeneration.count({ where: { offerId } }),
      1,
      "one row per offer"
    );
  });

  it("requeues a run left running by a restart", async () => {
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).status, "running");

    // The process went away mid-render; the next boot picks it back up.
    assert.equal(await requeueStalledOfferPhotoGenerations({ offerId }), 1);
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).status, "queued");

    // A process that stops cleanly puts it back itself (#3447).
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    await offerPhotoWorker.giveBack({ kind: "offer", offerId, collectionId });
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).status, "queued");

    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    await runOfferPhotoGeneration(collectionId, offerId);
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).status, "ready");
    await offerPhotoWorker.giveBack({ kind: "offer", offerId, collectionId });
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).status, "ready", "a finished run is left alone");
    assert.equal(await claimNextOfferPhotoGeneration({ offerId }), null, "the queue is drained");
  });

  it("a process that stalled drops its run once another has taken it over (#3450)", async () => {
    const generated = () =>
      prisma.photo.findMany({ where: { offerId, kind: "generated" }, orderBy: { sortOrder: "asc" }, select: { id: true } });
    const kept = await generated();
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);

    // The second process claims it while this one renders its first image.
    const takeOver = async () => {
      assert.equal(await requeueStalledOfferPhotoGenerations({ offerId }), 1);
      await new Promise((resolve) => setTimeout(resolve, 2));
      assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    };
    const files = async () => (await readdir(DATA_DIR, { recursive: true })).length;
    const filesBefore = await files();
    let met = duringNextPut(takeOver);
    assert.equal(await runOfferPhotoGeneration(collectionId, offerId), "superseded");
    assert.ok(met());
    const row = await prisma.offerPhotoGeneration.findUniqueOrThrow({ where: { offerId } });
    assert.equal(row.status, "running", "the other process's run is untouched");
    assert.equal(row.renderedCount, 0);
    assert.deepEqual(await generated(), kept, "the images are left to the other process");
    assert.ok((await files()) <= filesBefore + 2, "what it rendered is deleted, but for its empty folders");

    // Its own failure is not the other run's either.
    met = duringNextPut(async () => {
      await takeOver();
      throw new Error("the disk went away");
    });
    assert.equal(await runOfferPhotoGeneration(collectionId, offerId), "superseded");
    assert.ok(met());
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).status, "running");

    assert.equal(await runOfferPhotoGeneration(collectionId, offerId), "done");
    assert.equal((await generated()).length, kept.length);
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).status, "ready");
  });

  // ── Tile labels (#312) ─────────────────────────────────────────────────────

  it("labels tiles from the offer's templates, and restamps them when a copy's ref changes", async () => {
    const frontOnly = {
      photoSides: "front" as const,
      collage: {
        collageGridMode: "fixed" as const,
        collageGridShape: "landscape" as const,
        collageRows: 2,
        collageColumns: 2,
        collageGapPercent: 8,
        collageBackground: "#ffffff",
        collageLabelPercent: 16,
      },
    };
    const items = await prisma.item.findMany({
      where: { offerSetMemberships: { some: { offerSet: { offerId } } } },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    await prisma.item.updateMany({
      where: { id: { in: items.map((i) => i.id) } },
      data: { locationRef: "A234" },
    });

    // The label template is part of the configuration, so setting it makes the stored images stale.
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      ...frontOnly,
      preferSingles: false,
      photoLabelLeftTemplate: "{ref}",
      photoLabelRightTemplate: "{name}",
    });
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).outOfDate, true);

    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    await runOfferPhotoGeneration(collectionId, offerId);
    const labelled = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(labelled.status, "ready");
    assert.equal(labelled.outOfDate, false);

    // The label is drawn into the pixels, so editing the ref of one copy — no scan replaced, no
    // setting touched — leaves images that no longer say what the inventory says.
    await prisma.item.update({ where: { id: items[0].id }, data: { locationRef: "B999" } });
    assert.equal((await getOfferPhotoPlanState(userId, collectionId, offerId)).outOfDate, true);

    // A copy with nothing to render for the template's tokens is not a change to anything else.
    await prisma.item.updateMany({
      where: { id: { in: items.map((i) => i.id) } },
      data: { locationRef: null },
    });
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      ...frontOnly,
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
    });
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    await runOfferPhotoGeneration(collectionId, offerId);
    const unlabelled = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(unlabelled.status, "ready");
    assert.equal(unlabelled.images.length, 1, "unlabelled tiles still render");
    assert.equal(unlabelled.outOfDate, false);
  });

  // ── The panel (#314) ───────────────────────────────────────────────────────

  it("says what each image was rendered from, and numbers the files for upload", async () => {
    const state = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(state.images.length, 1, "front-only, one group");
    const [image] = state.images;
    const no = await offerNoOf(offerId);

    assert.equal(
      image.fileName,
      `${no}-01.jpg`,
      "the offer's stem (#326, #1754), then plan position, padded, with the stored mime's extension"
    );
    assert.equal(image.itemIds.length, 3, "the three copies the collage actually shows");
    assert.deepEqual(image.copyLabels, ["Stamp 0", "Stamp 1", "Stamp 2"]);
    assert.deepEqual([...image.setLabels].sort(), ["Stamp 0", "Stamp 1", "Stamp 2"]);
  });

  it("hands the whole plan over as one ordered ZIP", async () => {
    const archive = await buildOfferPhotoArchive(userId, collectionId, offerId);
    const no = await offerNoOf(offerId);
    assert.equal(archive.fileName, `${no}-photos.zip`, "an untitled offer is its number alone (#1754)");

    const entries = readZipEntries(archive.bytes);
    assert.deepEqual(
      entries.map((e) => e.name),
      [`${no}-01.jpg`],
      "one file per stored image, numbered in plan order"
    );

    // The archived bytes are the stored bytes — nothing is re-rendered on download (#311).
    const state = await getOfferPhotoPlanState(userId, collectionId, offerId);
    const photo = await prisma.photo.findUniqueOrThrow({
      where: { id: state.images[0].photoId },
      select: { storageBackend: true, storageKey: true, mime: true },
    });
    const stored = await getStorage(photo.storageBackend).get(
      variantKey(photo.storageKey, "full", photo.mime),
      photo.mime,
      "delivery"
    );
    const chunks: Buffer[] = [];
    for await (const chunk of stored.stream) chunks.push(Buffer.from(chunk));
    assert.deepEqual(entries[0].contents, Buffer.concat(chunks));
  });

  it("names every file after the offer, number first, so it stays identifiable outside the app (#326, #1754)", async () => {
    await prisma.offer.update({ where: { id: offerId }, data: { name: "Węgry 1950 — zestaw" } });
    const no = await offerNoOf(offerId);

    const state = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.deepEqual(
      state.images.map((i) => i.fileName),
      [`${no}-wegry-1950-zestaw-01.jpg`],
      "the number, then the title with diacritics folded rather than dropped"
    );

    const archive = await buildOfferPhotoArchive(userId, collectionId, offerId);
    assert.equal(archive.fileName, `${no}-wegry-1950-zestaw-photos.zip`);
    assert.deepEqual(
      readZipEntries(archive.bytes).map((e) => e.name),
      [`${no}-wegry-1950-zestaw-01.jpg`],
      "the archive and its contents carry the same stem"
    );

    // Back to unnamed, which the tests around this one are written against — and which is the
    // offer's number alone, so two unnamed offers still differ.
    await prisma.offer.update({ where: { id: offerId }, data: { name: null } });
    const unnamed = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.deepEqual(unnamed.images.map((i) => i.fileName), [`${no}-01.jpg`]);
  });

  // ── The batch archive (#323) ───────────────────────────────────────────────

  it("packs several offers into one ZIP, a folder each, skipping those with nothing to upload", async () => {
    // A second offer of the same batch: one copy, one front scan, its own generated image.
    const stamp = await prisma.stamp.create({
      data: { collectionId, name: "Stamp bulk", primaryCatalogSortKey: catalogSortKeyOf("99") },
    });
    const item = await createItem(userId, collectionId, {
      stampId: stamp.id,
      conditionId,
      forSale: true,
    });
    const upload = await stageUpload(userId, collectionId, {
      bytes: await scan(110, 150, 60),
      mime: "image/png",
    });
    await applyPhotoChangeSet(userId, collectionId, item.id, {
      add: [{ uploadId: upload.id, role: "front", title: null, sortOrder: 0 }],
      update: [],
      remove: [],
    });
    const secondId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    await updateOfferPhotoConfig(userId, collectionId, secondId, {
      photoSides: "front",
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
      collage: {
        collageGridMode: "fixed",
        collageGridShape: "landscape",
        collageRows: 2,
        collageColumns: 2,
        collageGapPercent: 8,
        collageBackground: "#ffffff",
        collageLabelPercent: 16,
      },
    });
    await addOfferSet(userId, collectionId, secondId, [item.id]);
    await enqueueOfferPhotoGeneration(userId, collectionId, secondId);
    assert.equal((await claimNextOfferPhotoGeneration({ offerId: secondId }))?.offerId, secondId);
    await runOfferPhotoGeneration(collectionId, secondId);

    // A third offer that was never generated: it belongs to the batch, has nothing to upload, and
    // must not deny the other two their archive.
    const emptyId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "3.00",
      currency: "EUR",
      listingDate: null,
    });

    // Both generated offers carry the *same* name, which the generated titles make likely.
    await prisma.offer.updateMany({
      where: { id: { in: [offerId, secondId] } },
      data: { name: "Wegry 1950" },
    });

    const archive = await buildOffersPhotoArchive(userId, collectionId, [offerId, secondId, emptyId]);
    assert.equal(archive.offerCount, 2);
    assert.deepEqual(
      archive.skipped.map((s) => s.offerId),
      [emptyId],
      "the offer with nothing to upload is reported, not thrown"
    );

    const names = readZipEntries(archive.bytes).map((e) => e.name);
    assert.equal(names.length, archive.imageCount);
    assert.ok(
      names.every((n) => n.includes("/")),
      "every file sits in its offer's folder"
    );
    assert.deepEqual(
      [...new Set(names.map((n) => n.split("/")[0]))].sort(),
      [`${await offerNoOf(offerId)}-wegry-1950`, `${await offerNoOf(secondId)}-wegry-1950`].sort(),
      "one folder per offer; namesakes are told apart by their numbers (#1754)"
    );

    // Nothing to upload anywhere is the one case that refuses: an empty archive says nothing.
    await assert.rejects(
      () => buildOffersPhotoArchive(userId, collectionId, [emptyId]),
      OfferPhotoGenerationError
    );

    // Leave the batch as the tests around this one expect it.
    await prisma.offer.update({ where: { id: offerId }, data: { name: null } });
    await deleteOffer(userId, collectionId, secondId);
    await deleteOffer(userId, collectionId, emptyId);
  });

  it("reports a side skipped for want of a complete set of scans", async () => {
    const back = await prisma.photo.findFirstOrThrow({
      where: {
        role: "back",
        item: { offerSetMemberships: { some: { offerSet: { offerId } } } },
      },
      select: { id: true, itemId: true },
    });
    await applyPhotoChangeSet(userId, collectionId, back.itemId!, { add: [], update: [], remove: [back.id] });
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      photoSides: "both",
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
      collage: {
        collageGridMode: "fixed",
        collageGridShape: "landscape",
        collageRows: 2,
        collageColumns: 2,
        collageGapPercent: 8,
        collageBackground: "#ffffff",
        collageLabelPercent: 16,
      },
    });

    const state = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(state.plan.imageCount, 1, "the front collage survives; the back one cannot be made");
    assert.equal(state.plan.skipped.length, 1);
    const [skipped] = state.plan.skipped;
    assert.equal(skipped.side, "back");
    assert.equal(skipped.copyCount, 3);
    assert.equal(skipped.missingCopyLabels.length, 1, "one copy is the reason the group is short");
    assert.ok(skipped.setLabels.length > 0, "the notice names the sets it is about");
  });

  it("refuses to archive an offer that has nothing generated", async () => {
    const empty = await createOffer(userId, collectionId, {
      platformId: barePlatformId,
      url: null,
      price: "1.00",
      currency: "EUR",
      listingDate: null,
    });
    await assert.rejects(
      () => buildOfferPhotoArchive(userId, collectionId, empty),
      OfferPhotoGenerationError,
      "there is no archive to build before a run has produced images"
    );
    await deleteOffer(userId, collectionId, empty);
  });

  // ── Sold sets (#315) ───────────────────────────────────────────────────────

  it("drops a sold set from the plan, keeps attachments, and marks the stored images out of date", async () => {
    // An attachment of a surviving copy: a regeneration must recompute the collages around it and
    // leave it exactly where it is — it is not reproducible from any rule (#313).
    const survivingItem = await prisma.offerSetItem.findFirstOrThrow({
      where: { offerSetId: setIds[1] },
      select: { itemId: true },
    });
    const attachedPhoto = await prisma.photo.findFirstOrThrow({
      where: { itemId: survivingItem.itemId, role: "front" },
      select: { id: true },
    });
    const attachment = await attachOfferCopyPhoto(userId, collectionId, offerId, {
      itemId: survivingItem.itemId,
      photoId: attachedPhoto.id,
      title: "Detail",
    });

    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      photoSides: "front",
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
      collage: {
        collageGridMode: "fixed",
        collageGridShape: "landscape",
        collageRows: 2,
        collageColumns: 2,
        collageGapPercent: 8,
        collageBackground: "#ffffff",
        collageLabelPercent: 16,
      },
    });
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    await runOfferPhotoGeneration(collectionId, offerId);

    const before = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(before.outOfDate, false);
    assert.equal(before.images.length, 2, "one collage of three copies, plus the attachment");
    const soldItem = await prisma.offerSetItem.findFirstOrThrow({
      where: { offerSetId: setIds[0] },
      select: { itemId: true },
    });
    assert.ok(
      before.images.some((i) => i.itemIds.includes(soldItem.itemId)),
      "the copy about to sell is in the images generated so far"
    );

    // One set of this multi-set offer sells; the offer stays live for the rest. A sale only records
    // against a live listing, so the offer goes active first.
    await prisma.offer.update({ where: { id: offerId }, data: { state: "active" } });
    const saleId = await createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date(),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [
      { offerId, offerSetId: setIds[0], price: "9.00", itemIds: [soldItem.itemId] },
    ]);

    const after = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(after.plan.excludedSets.length, 1, "the sold set leaves the plan");
    assert.equal(after.plan.excludedSets[0].setId, setIds[0]);
    assert.equal(after.plan.excludedSets[0].reason, "sold");
    assert.ok(after.plan.excludedSets[0].label.length > 0, "the notice can name the set");
    assert.equal(
      after.outOfDate,
      true,
      "a sale alone marks the stored images out of date — the composition changed"
    );
    assert.deepEqual(
      after.images.map((i) => i.photoId),
      before.images.map((i) => i.photoId),
      "nothing is regenerated behind the collector's back"
    );
    assert.equal(
      after.plan.images.filter((i) => i.source === "collage").length,
      1,
      "the two remaining copies still chunk into one collage"
    );
    assert.equal(
      after.plan.images.filter((i) => i.attachmentId === attachment.id).length,
      1,
      "the attachment is untouched by the sale"
    );

    // Regenerating renders what is still available.
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    await runOfferPhotoGeneration(collectionId, offerId);

    const regenerated = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(regenerated.status, "ready");
    assert.equal(regenerated.outOfDate, false);
    assert.equal(regenerated.images.length, 2, "one collage of the survivors, plus the attachment");
    assert.ok(
      regenerated.images.every((i) => !i.itemIds.includes(soldItem.itemId)),
      "the sold copy is in none of the new images"
    );
    assert.equal(
      regenerated.images.filter((i) => i.source === "copy_photo").length,
      1,
      "the manual attachment is rendered again, not dropped"
    );
    assert.equal(
      await prisma.offerPhotoAttachment.count({ where: { offerId } }),
      1,
      "regeneration recomputes the collages only — the attachment row survives"
    );

    // Undo the sale: an offer holding a sold set cannot be deleted, and the next test deletes this
    // one. The offer goes back to where the previous tests left it.
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offer.update({ where: { id: offerId }, data: { state: "preparing" } });
  });

  it("drops an attachment showing a copy from the sold set, without deleting its row (#461)", async () => {
    // The previous test left one attachment behind, of a copy that survives the sale. This one adds
    // a second, of a copy in the set about to go — the pair is the whole point: an attachment is
    // kept or dropped on *which copy it shows*, not on being manual.
    const soldItem = await prisma.offerSetItem.findFirstOrThrow({
      where: { offerSetId: setIds[0] },
      select: { itemId: true },
    });
    const soldPhoto = await prisma.photo.findFirstOrThrow({
      where: { itemId: soldItem.itemId, role: "front" },
      select: { id: true },
    });
    const doomed = await attachOfferCopyPhoto(userId, collectionId, offerId, {
      itemId: soldItem.itemId,
      photoId: soldPhoto.id,
      title: "Detail of the set that sells",
    });

    const before = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(
      before.plan.images.filter((i) => i.attachmentId === doomed.id).length,
      1,
      "while the set is still for sale, its attachment is planned like any other"
    );

    await prisma.offer.update({ where: { id: offerId }, data: { state: "active" } });
    const saleId = await createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date(),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [
      { offerId, offerSetId: setIds[0], price: "9.00", itemIds: [soldItem.itemId] },
    ]);

    const after = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(
      after.plan.images.filter((i) => i.attachmentId === doomed.id).length,
      0,
      "the attachment leaves the plan with the set whose copy it shows"
    );
    assert.equal(
      after.plan.images.filter((i) => i.source === "copy_photo").length,
      1,
      "the attachment of a surviving copy stays"
    );
    assert.equal(
      await prisma.offerPhotoAttachment.count({ where: { offerId } }),
      2,
      "the plan drops it; the row is kept, so a set held back elsewhere can bring it back"
    );

    // And the regeneration renders what is left, not what went.
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
    assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
    await runOfferPhotoGeneration(collectionId, offerId);
    const regenerated = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.equal(regenerated.status, "ready");
    assert.equal(
      regenerated.images.filter((i) => i.itemIds.includes(soldItem.itemId)).length,
      0,
      "no stored image shows the sold copy any more — collage or attachment"
    );

    // Put the offer back where the previous test left it: the sale undone, the doomed attachment
    // gone, one attachment of a surviving copy, `preparing`.
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offer.update({ where: { id: offerId }, data: { state: "preparing" } });
    await removeOfferPhotoAttachment(userId, collectionId, doomed.id);
  });

  // ── Auto grid (#413) ───────────────────────────────────────────────────────

  it("shapes the collage from its tile count in auto mode", async () => {
    const regenerate = async () => {
      await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
      assert.equal((await claimNextOfferPhotoGeneration({ offerId }))?.offerId, offerId);
      await runOfferPhotoGeneration(collectionId, offerId);
      const state = await getOfferPhotoPlanState(userId, collectionId, offerId);
      assert.equal(state.error, null);
      return state.images[0];
    };
    const collage = {
      collageRows: 3,
      collageColumns: 3,
      collageGapPercent: 8,
      collageBackground: "#ffffff",
      collageLabelPercent: 16,
      collageGridShape: "landscape" as const,
    };
    const config = {
      photoSides: "front" as const,
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
    };

    // Three copies under a 3 × 3 template. The fixed grid fills the row it was given: one row of
    // three, wider than it is tall.
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      ...config,
      collage: { ...collage, collageGridMode: "fixed" },
    });
    const wide = await regenerate();
    assert.ok(wide.width > wide.height, "one row of three is a wide image");

    // The same three scans under a fixed 2-wide grid: 2 + 1, a narrower and taller image, and the
    // shape the auto grid has to be able to decline.
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      ...config,
      collage: { ...collage, collageColumns: 2, collageGridMode: "fixed" },
    });
    const wrapped = await regenerate();
    assert.ok(wrapped.width < wide.width, "wrapping at two is narrower");
    assert.ok(wrapped.height > wide.height, "and taller");

    // Read as bounds, the auto grid solves the width from the scans themselves and picks the wide
    // row — three portrait stamps side by side is a landscape page (#526), where 2 + 1 is a taller
    // canvas with a hole in it. It is a decision, not the template echoed back: the 2-wide grid was
    // available and was not taken.
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      ...config,
      collage: { ...collage, collageGridMode: "auto" },
    });
    const auto = await regenerate();
    assert.equal(auto.width, wide.width, "the auto grid lays the three out in one row");
    assert.equal(auto.height, wide.height, "at exactly the fixed 3-wide geometry");
    assert.ok(auto.width > wrapped.width, "rather than the narrower wrap it could have chosen");

    // Aimed at portrait (#1699), the same bounds answer the 2 + 1 wrap: one row of three is far too
    // wide for 3:4–9:16, and a column of three far too tall, so the upright page with its one hole
    // is the arrangement inside the band.
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      ...config,
      collage: { ...collage, collageGridMode: "auto", collageGridShape: "portrait" },
    });
    const portrait = await regenerate();
    assert.equal(portrait.width, wrapped.width, "the portrait aim lays the three out 2 + 1");
    assert.equal(portrait.height, wrapped.height, "at exactly the fixed 2-wide geometry");
    assert.ok(portrait.height > portrait.width, "an upright image");
  });

  it("leaves no files behind when the offer is deleted", async () => {
    const state = await getOfferPhotoPlanState(userId, collectionId, offerId);
    assert.ok(state.images.length > 0);
    const photos = await prisma.photo.findMany({
      where: { id: { in: state.images.map((i) => i.photoId) } },
      select: { storageBackend: true, storageKey: true, mime: true },
    });

    await deleteOffer(userId, collectionId, offerId);

    assert.equal(await prisma.photo.count({ where: { offerId } }), 0);
    assert.equal(await prisma.offerPhotoEntry.count({ where: { offerId } }), 0);
    assert.equal(await prisma.offerPhotoGeneration.count({ where: { offerId } }), 0);
    for (const photo of photos) {
      assert.equal(await bytesExist(photo), false);
    }
    // Idempotent: cleaning an offer with nothing left is a no-op, not an error.
    await deleteOfferPhotoBytes(collectionId, offerId);
  });

  it("records the pre-downscale dimensions of an oversized scan", async () => {
    // The original bytes are never stored, so this row is the only record of how far the scan was
    // shrunk — and the only thing that lets the renderer put it back beside an unclamped one.
    const upload = await stageUpload(userId, collectionId, {
      bytes: await scan(FULL_MAX_EDGE * 2, FULL_MAX_EDGE, 90),
      mime: "image/png",
    });

    const row = await prisma.photoUpload.findUniqueOrThrow({ where: { id: upload.id } });
    assert.equal(row.width, FULL_MAX_EDGE);
    assert.equal(row.originalWidth, FULL_MAX_EDGE * 2);
    assert.equal(row.originalHeight, FULL_MAX_EDGE);
  });

  it("records an unclamped scan's dimensions as its stored ones", async () => {
    const upload = await stageUpload(userId, collectionId, {
      bytes: await scan(300, 200, 90),
      mime: "image/png",
    });

    const row = await prisma.photoUpload.findUniqueOrThrow({ where: { id: upload.id } });
    assert.equal(row.width, 300);
    assert.equal(row.originalWidth, 300);
    assert.equal(row.originalHeight, 200);
  });

  it("reads several offers at once as it reads each alone, a copy held by bidding elsewhere included (#2222)", async () => {
    // Two copies with a front scan, one offer holding both, each its own set.
    const itemIds: string[] = [];
    for (const red of [60, 120]) {
      const stamp = await prisma.stamp.create({ data: { collectionId, name: `Batched ${red}` } });
      const item = await createItem(userId, collectionId, { stampId: stamp.id, conditionId, forSale: true });
      const upload = await stageUpload(userId, collectionId, { bytes: await scan(120, 160, red), mime: "image/png" });
      await applyPhotoChangeSet(userId, collectionId, item.id, {
        add: [{ uploadId: upload.id, role: "front", title: null, sortOrder: 0 }],
        update: [],
        remove: [],
      });
      itemIds.push(item.id);
    }
    const newOffer = () =>
      createOffer(userId, collectionId, {
        platformId,
        url: null,
        price: "10.00",
        currency: "EUR",
        listingDate: null,
      });
    const selling = await newOffer();
    const sets = [await addOfferSet(userId, collectionId, selling, [itemIds[0]]), await addOfferSet(userId, collectionId, selling, [itemIds[1]])];
    await updateOfferPhotoConfig(userId, collectionId, selling, {
      photoSides: "front",
      preferSingles: false,
      photoLabelLeftTemplate: "{name}",
      photoLabelRightTemplate: null,
      collage: {
        collageGridMode: "fixed" as const,
        collageGridShape: "landscape" as const,
        collageRows: 2,
        collageColumns: 2,
        collageGapPercent: 8,
        collageBackground: "#ffffff",
        collageLabelPercent: 16,
      },
    });
    // Another offer holding the first copy, in active bidding (#215): that copy's set leaves the selling
    // offer's plan, and not the bidding offer's own.
    const bidding = await newOffer();
    await addOfferSet(userId, collectionId, bidding, [itemIds[0]]);
    await prisma.offer.update({ where: { id: bidding }, data: { state: "active", inActiveBidding: true } });
    try {
      const alone = await getOfferPhotoPlanState(userId, collectionId, selling);
      assert.deepEqual(
        alone.plan.excludedSets.map((e) => [e.setId, e.reason]),
        [[sets[0], "bidding"]]
      );
      assert.deepEqual((await getOfferPhotoPlanState(userId, collectionId, bidding)).plan.excludedSets, [], "never its own");

      const readiness = await readOfferPhotoReadinessMany(collectionId, [selling, bidding, offerId]);
      assert.deepEqual(readiness.get(selling), await readOfferPhotoReadiness(collectionId, selling));
      assert.deepEqual(readiness.get(bidding), await readOfferPhotoReadiness(collectionId, bidding));
      assert.equal(readiness.get(selling)?.plannedCount, 1, "the one set left");

      await enqueueOfferPhotoGeneration(userId, collectionId, selling);
      assert.equal((await claimNextOfferPhotoGeneration({ offerId: selling }))?.offerId, selling);
      await runOfferPhotoGeneration(collectionId, selling);
      const plans = await readOfferUploadPlans(userId, collectionId, [selling, bidding]);
      const own = await readOfferUploadPlan(userId, collectionId, selling);
      assert.ok(!("reason" in own), "the selling offer has its image");
      assert.deepEqual(plans.get(selling)?.plan, own);
      assert.equal(plans.get(selling)?.status, "ready");
      assert.deepEqual(plans.get(bidding)?.plan, await readOfferUploadPlan(userId, collectionId, bidding));
      assert.equal((await readOfferUploadPlans(`${userId}-other`, collectionId, [selling])).size, 0, "somebody else's is absent");
    } finally {
      await prisma.offer.update({ where: { id: bidding }, data: { state: "preparing", inActiveBidding: false } });
      await deleteOffer(userId, collectionId, bidding);
      await deleteOffer(userId, collectionId, selling);
    }
  });
});
