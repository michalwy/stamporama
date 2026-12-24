import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-offer-photos-parallel-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;
process.env.STAMPORAMA_STORAGE_BACKEND = "filesystem";

import { prisma } from "./owner-db";
import { createItem } from "../../src/lib/holdings/copies";
import { enqueueOfferPhotoGeneration, OFFER_PHOTOS_STOPPED_THE_APP_TEXT } from "../../src/lib/offer-photo-generation";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { classOf } from "../../src/lib/platform/job-classes";
import { markOfferReady } from "../../src/lib/offers/lifecycle";
import { updateOfferPhotoConfig } from "../../src/lib/offers/update";
import { applyPhotoChangeSet, stageUpload } from "../../src/lib/photos";
import type { LeaseTimes } from "../../src/lib/platform/lease-keeper";
import { until, wait } from "./fixtures/background-workers";
import { giveCataloguePrice } from "./fixtures/catalogue-price";
import { QueueProcess, SOON_OVER } from "./fixtures/shared-queue-workers";

// The listing photos of offers made by several processes (#3534; ADR-0097): one collection's spread over
// all of them, each offer's once, and one person's single offer not behind another's whole list.

const stamp = `${Date.now()}-${process.pid}`;
const people = ["a", "b"].map((who) => `test-user-offer-photos-parallel-${who}-${stamp}`);

interface Shop {
  owner: string;
  collectionId: string;
  offers: string[];
}

describe("listing photos made by several processes (#3534)", () => {
  let processes: QueueProcess[] = [];
  let letGo = () => {};

  before(async () => {
    for (const id of people) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
    }
  });

  afterEach(async () => {
    letGo();
    await Promise.all(processes.map((p) => p.end()));
    processes = [];
  });

  after(async () => {
    await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
    const collections = await prisma.collection.findMany({ where: { ownerId: { in: people } }, select: { id: true } });
    for (const { id } of collections) await prisma.lease.deleteMany({ where: { name: { startsWith: "job/", contains: `/${id}/` } } });
    await prisma.collection.deleteMany({ where: { ownerId: { in: people } } });
    await prisma.user.deleteMany({ where: { id: { in: people } } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** A collection of one of the two with offers of one scanned copy each, whose photos nobody asked for. */
  async function shopOf(owner: string, what: string, count: number): Promise<Shop> {
    const { id: collectionId } = await prisma.collection.create({
      data: { slug: `${what}-${owner}`, name: what, baseCurrency: "EUR", ownerId: owner },
    });
    const { id: conditionId } = await prisma.stampCondition.create({
      data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 },
    });
    const { id: platformId } = await prisma.platform.create({
      data: { collectionId, name: "By hand", platformCurrency: "EUR" },
    });
    const bytes = await sharp({ create: { width: 120, height: 160, channels: 3, background: "#2878c8" } }).png().toBuffer();
    const offers: string[] = [];
    for (let n = 1; n <= count; n += 1) {
      const { id: stampId } = await prisma.stamp.create({ data: { collectionId, name: `Stamp ${n}` } });
      await giveCataloguePrice(collectionId, stampId, conditionId);
      const { id: itemId } = await createItem(owner, collectionId, { stampId, conditionId, forSale: true });
      const upload = await stageUpload(owner, collectionId, { bytes, mime: "image/png" });
      await applyPhotoChangeSet(owner, collectionId, itemId, {
        add: [{ uploadId: upload.id, role: "front", title: null, sortOrder: 0 }],
        update: [],
        remove: [],
      });
      const offerId = await createOffer(owner, collectionId, { platformId, url: null, price: "9.00", currency: "EUR", listingDate: null });
      await updateOfferPhotoConfig(owner, collectionId, offerId, {
        photoSides: "front",
        preferSingles: false,
        photoLabelLeftTemplate: null,
        photoLabelRightTemplate: null,
        collage: {
          collageGridMode: "fixed",
          collageGridShape: "landscape",
          collageRows: 1,
          collageColumns: 1,
          collageGapPercent: 0,
          collageBackground: "#ffffff",
          collageLabelPercent: 0,
        },
      });
      await addOfferSet(owner, collectionId, offerId, [itemId]);
      offers.push(offerId);
    }
    return { owner, collectionId, offers };
  }

  /** What starts a process that makes the photos of these collections. */
  function startFor(what: string, shops: readonly Shop[], times?: LeaseTimes) {
    const options = { lease: `test-offer-photos-${what}-${stamp}`, collectionIds: shops.map((s) => s.collectionId), offerPhotos: true as const };
    return (): QueueProcess => {
      const started = new QueueProcess(options, times);
      processes.push(started);
      return started;
    };
  }

  async function ask({ owner, collectionId }: Shop, offers: readonly string[]): Promise<void> {
    for (const offerId of offers) await enqueueOfferPhotoGeneration(owner, collectionId, offerId);
  }

  /** No photos are stored for these offers until `letGo` is called: a run renders them, and waits there.
   * Nor are any asked for, so that comes before. */
  async function holdPhotosOf(offers: readonly string[]): Promise<void> {
    let open = () => {};
    const kept = new Promise<void>((resolve) => (open = resolve));
    let over: Promise<void>;
    await new Promise<void>((locked) => {
      over = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "offer" WHERE "id" = ANY(${[...offers]}) FOR UPDATE`;
          locked();
          await kept;
        },
        { timeout: 60_000 }
      );
    });
    letGo = open;
    void over!.catch(() => {});
  }

  const runOf = (offerId: string) => prisma.offerPhotoGeneration.findUniqueOrThrow({ where: { offerId } });
  const statuses = async (offers: readonly string[]) => Promise.all(offers.map(async (id) => (await runOf(id)).status));
  const reach = (offers: readonly string[], expected: string[]) =>
    until(`the runs are ${expected.join(", ")}`, async () => (await statuses(offers)).join() === expected.join(), 30_000);
  const claimsOf = ({ collectionId }: Shop) =>
    prisma.lease.findMany({ where: { name: { startsWith: `job/offer-photo-worker/${collectionId}/` }, endsAt: { gt: new Date() } } });

  it("spreads one collection's offers over the processes, and makes each offer's photos once", async () => {
    const shop = await shopOf(people[0], "spread", 5);
    const start = startFor("spread", [shop]);
    await ask(shop, shop.offers);
    await holdPhotosOf(shop.offers);
    start();
    start();
    await until("two are in hand", async () => (await statuses(shop.offers)).filter((s) => s === "running").length === 2, 30_000);
    const holders = (await claimsOf(shop)).map(({ holder }) => holder.split("/")[0]);
    assert.equal(new Set(holders).size, 2, "one in each process");
    await wait(500);
    assert.deepEqual((await statuses(shop.offers)).sort(), ["queued", "queued", "queued", "running", "running"], "a process makes one offer's at a time");

    letGo();
    await reach(shop.offers, Array(5).fill("ready"));
    // Run by run: a second one would have replaced the photo, and left a run more.
    const photos = await prisma.photo.groupBy({ by: ["offerId"], where: { offerId: { in: shop.offers }, kind: "generated" }, _count: true });
    assert.deepEqual(photos.map((p) => p._count), Array(5).fill(1));
    await until("every claim is given up", async () => (await claimsOf(shop)).length === 0);
  });

  it("makes one person's single offer after at most one of another's long list", async () => {
    const [long, single] = [await shopOf(people[0], "long", 5), await shopOf(people[1], "single", 1)];
    const start = startFor("turns", [long, single]);
    await ask(long, long.offers);
    await holdPhotosOf(long.offers);
    start();
    await reach(long.offers, ["running", ...Array(4).fill("queued")]);
    await ask(single, single.offers);
    letGo();
    const all = [...long.offers, ...single.offers];
    await reach(all, Array(6).fill("ready"));
    const finished = await prisma.offerPhotoGeneration.findMany({ where: { offerId: { in: all } }, orderBy: { startedAt: "asc" } });
    assert.deepEqual(finished.slice(0, 3).map((run) => run.offerId), [long.offers[0], single.offers[0], long.offers[1]]);
  });

  it("makes one offer that somebody waits for before the rest of a long list, asked for before or not (#3623)", async () => {
    const shop = await shopOf(people[0], "press", 5);
    const [first, second, third, last, press] = shop.offers;
    const start = startFor("press", [shop]);
    await ask(shop, [first, second, third, last]);
    // Not the pressed one's: asking for it would wait for `letGo` as well.
    await holdPhotosOf([first, second, third, last]);
    start();
    await reach([first], ["running"]);
    await enqueueOfferPhotoGeneration(shop.owner, shop.collectionId, press, "interactive");
    // One of the list, which has waited since, and one under way, which stays as it is.
    await enqueueOfferPhotoGeneration(shop.owner, shop.collectionId, last, "interactive");
    await enqueueOfferPhotoGeneration(shop.owner, shop.collectionId, first, "interactive");
    // A second press for many does not put it back.
    await enqueueOfferPhotoGeneration(shop.owner, shop.collectionId, press, "soon");
    letGo();
    await reach(shop.offers, Array(5).fill("ready"));
    const finished = await prisma.offerPhotoGeneration.findMany({ where: { offerId: { in: shop.offers } }, orderBy: { startedAt: "asc" } });
    assert.deepEqual(finished.map((run) => run.offerId), [first, last, press, second, third]);
    assert.deepEqual(finished.map((run) => classOf(run.priority)), ["soon", "interactive", "interactive", "soon", "soon"]);
  });

  it("makes the photos of a killed process's offer in another, which carries on meanwhile", async () => {
    const shop = await shopOf(people[0], "killed", 2);
    const [first, next] = shop.offers;
    const start = startFor("killed", [shop], SOON_OVER);
    await ask(shop, [first]);
    await holdPhotosOf([first]);
    const killed = start();
    await reach([first], ["running"]);
    // The other one is at work before the first dies: starting takes about as long as a claim lasts, and
    // with that over it would take the dead one's offer first, and be held up by it.
    start();
    const there = { name: { startsWith: `test-offer-photos-killed-${stamp}/process/` } };
    await until("the other process works", async () => (await prisma.lease.count({ where: there })) === 2, 30_000);
    await killed.end();
    await ask(shop, [next]);
    await reach(shop.offers, ["running", "ready"]);
    letGo();
    await reach(shop.offers, ["ready", "ready"]);
    assert.equal(await prisma.photo.count({ where: { offerId: first, kind: "generated" } }), 1);
  });

  it("gives up an offer that stopped three processes, and says so to whoever waits for it to be Ready", async () => {
    const shop = await shopOf(people[0], "deadly", 2);
    const start = startFor("deadly", [shop], SOON_OVER);
    const [deadly, next] = shop.offers;
    assert.equal(await markOfferReady(shop.owner, shop.collectionId, deadly), "awaiting-photos");
    await ask(shop, [next]);
    for (let n = 1; n <= 3; n += 1) {
      await holdPhotosOf([deadly]);
      const worker = start();
      const claim = { name: `job/offer-photo-worker/${shop.collectionId}/${deadly}`, term: n, endsAt: { gt: new Date() } };
      await until(`it is taken for the ${n}. time`, async () => (await prisma.lease.count({ where: claim })) === 1, 30_000);
      await worker.end();
      letGo();
    }
    start();
    await reach(shop.offers, ["failed", "ready"]);
    assert.equal((await runOf(deadly)).error, OFFER_PHOTOS_STOPPED_THE_APP_TEXT);
    const offer = await prisma.offer.findUniqueOrThrow({ where: { id: deadly } });
    assert.equal(offer.state, "preparing");
    assert.equal(offer.readyAfterPhotosAt, null);
    assert.match(offer.readyAfterPhotosRefusal ?? "", /stopped the app more than once/);
  });
});
