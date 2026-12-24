import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import sharp from "sharp";
import { prisma } from "./owner-db";
import { collectionDb } from "../../src/lib/db-handles";
import { createItem } from "../../src/lib/holdings/copies";
import { createOffer } from "../../src/lib/offers/create";
import { deleteOffer, setOfferState } from "../../src/lib/offers/lifecycle";
import { updateOffer, updateOfferPhotoConfig } from "../../src/lib/offers/update";
import { stageUpload, applyPhotoChangeSet } from "../../src/lib/photos";
import { createFacebookGroup, updateFacebookGroup } from "../../src/lib/facebook-groups";
import { FACEBOOK_GROUP_DEFAULTS, type FacebookGroupValues } from "../../src/lib/facebook-group-rules";
import { getFacebookOfferKit } from "../../src/lib/facebook-auctions";
import {
  createFacebookPost,
  getFacebookPostScreen,
  publishOfferOrPost,
  setFacebookPostLayout,
} from "../../src/lib/facebook-posts";
import {
  facebookPartsText,
  facebookPostSource,
  readFacebookFrozenLot,
  renderFacebookCaptionedPost,
} from "../../src/lib/facebook-post-rules";
import {
  deleteVariants,
  enqueueOfferPhotoGeneration,
  OFFER_PHOTOS_STOPPED_THE_APP_TEXT,
  purgeClosedOfferPhotos,
  readOfferUploadPlan,
  runOfferPhotoGeneration,
} from "../../src/lib/offer-photo-generation";
import {
  buildFacebookPostPhotos,
  facebookLotPhotoJobs,
  FacebookLotPhotosNotReadyError,
  readFacebookPostLotPhotos,
  readFacebookPostPhotos,
  type FacebookPostLotPhoto,
} from "../../src/lib/facebook-lot-photos";
import { removeFacebookLot } from "../../src/lib/facebook-posts";
import { offerPhotoQueue, type OfferPhotoJob } from "../../src/lib/offer-photo-worker";
import { classOf } from "../../src/lib/platform/job-classes";
import { getStorage, variantKey } from "../../src/lib/storage";
import { duringNextPut } from "./fixtures/during-next-put";
import { makeOfferPhotos, putLotPhotoBack, takeLotPhoto, takeNextFor, takeOfferPhotos } from "./fixtures/offer-photos";

// Bytes go through the filesystem backend, pointed at a throwaway directory (the photo tests' rule).
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-fb-captions-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// A post of several lots with each lot's text in its photo's caption (#1841): the group's setting and
// the post's override, the captions and shared text frozen at publication, and the photos — one per
// lot, a lot of front and back joined into one, drawn once in the background and stored (#1861). The pure halves — rendering, gaps, the arrangement —
// are `tests/unit/facebook-post-rules.test.ts` and `tests/unit/facebook-lot-photo-rules.test.ts`.

function groupValues(overrides: Partial<FacebookGroupValues> = {}): FacebookGroupValues {
  return {
    ...FACEBOOK_GROUP_DEFAULTS,
    name: "Znaczki — serie",
    url: "https://www.facebook.com/groups/190000",
    postTemplate: "{lot}. {title}",
    standingNote: "Shipping 5 PLN.",
    multiLotLayout: "captions",
    auctionCaptionTemplate: "{lot}. {title} from {startingPrice}",
    captionPostTemplate: "Series, lots {offer}\n{terms}",
    custom: ["postTemplate", "standingNote", "multiLotLayout", "auctionCaptionTemplate", "captionPostTemplate"],
    ...overrides,
  };
}

/** A ZIP read back by walking its local file headers, in written order (as `offer-photo-generation`'s). */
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
    entries.push({ name, contents: method === 0 ? Buffer.from(payload) : inflateRawSync(payload) });
    offset = start + compressedSize;
  }
  return entries;
}

/** A solid PNG scan, distinct per colour. */
async function scan(width: number, height: number, red: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: red, g: 120, b: 200 } } })
    .png()
    .toBuffer();
}

describe("a captioned Facebook post (#1841)", () => {
  let userId: string;
  let collectionId: string;
  let facebookId: string;
  let stampId: string;
  let conditionId: string;
  let groupId: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-fbcaptions-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User ${userId}`,
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-fbcaptions-${ts}`, name: `fbcaptions-${ts}`, baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    facebookId = (
      await prisma.platform.create({
        data: { collectionId, name: "Facebook", platformCurrency: "PLN", maxPhotoEdge: 2000 },
      })
    ).id;
    await prisma.platform.update({ where: { id: facebookId }, data: { platformModule: "facebook" } });
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Mercury" } })).id;
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    groupId = (await createFacebookGroup(userId, collectionId, groupValues())).id;
  });

  after(async () => {
    await prisma.offer.deleteMany({ where: { collection: { ownerId: userId } } });
    await prisma.facebookPost.deleteMany({ where: { collection: { ownerId: userId } } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** A copy with a front scan, and a back one when asked. */
  async function newItem(withBack: boolean): Promise<string> {
    const item = await createItem(userId, collectionId, { stampId, conditionId, forSale: true });
    for (const [role, red] of withBack ? ([["front", 20], ["back", 220]] as const) : ([["front", 20]] as const)) {
      const upload = await stageUpload(userId, collectionId, { bytes: await scan(120, 160, red), mime: "image/png" });
      await applyPhotoChangeSet(userId, collectionId, item.id, {
        add: [{ uploadId: upload.id, role, title: null, sortOrder: 0 }],
        update: [],
        remove: [],
      });
    }
    return item.id;
  }

  async function offer(): Promise<string> {
    const id = await createOffer(
      userId,
      collectionId,
      {
        platformId: facebookId,
        url: null,
        price: "0.00",
        startingPrice: "3.00",
        currency: "PLN",
        listingDate: null,
        facebookGroupId: groupId,
      },
      { seedItemIds: [await newItem(true)] }
    );
    await setOfferState(userId, collectionId, id, "ready");
    return id;
  }

  /** The post as the offer's card draws it: its shared text, and each caption in lot order. */
  async function captioned(offerId: string) {
    const kit = (await getFacebookOfferKit(collectionId, offerId))!;
    const source = facebookPostSource({ ...kit.group, layout: kit.layout, post: kit.post }, kit.lots, (iso) => iso ?? "");
    const post = renderFacebookCaptionedPost(source.captions, source.standingNote, source.lots, source.post);
    return {
      layout: source.layout,
      post: facebookPartsText(post.post),
      captions: post.captions.map((c) => facebookPartsText(c.parts)),
    };
  }

  /** Set how an offer's images are drawn and queue their run, for whoever claims it. */
  async function queueGeneration(offerId: string, photoSides: "front" | "both") {
    await updateOfferPhotoConfig(userId, collectionId, offerId, {
      photoSides,
      preferSingles: false,
      photoLabelLeftTemplate: null,
      photoLabelRightTemplate: null,
      collage: {
        collageGridMode: "auto",
        collageGridShape: "portrait",
        collageRows: 2,
        collageColumns: 2,
        collageGapPercent: 5,
        collageBackground: "#ffffff",
        collageLabelPercent: 0,
      },
    });
    await enqueueOfferPhotoGeneration(userId, collectionId, offerId);
  }

  async function generate(offerId: string, photoSides: "front" | "both") {
    await queueGeneration(offerId, photoSides);
    await makeOfferPhotos(collectionId, offerId);
  }

  it("lays a post out as its group says, and as the post says once it overrides it", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const { postId } = await createFacebookPost(userId, collectionId, [a, b], "Test post");
    const kit = (await getFacebookOfferKit(collectionId, a))!;
    assert.equal(kit.layout, "captions");
    assert.equal(kit.post?.layout, null);
    const { offerNo: noA } = await prisma.offer.findUniqueOrThrow({ where: { id: a }, select: { offerNo: true } });
    const { offerNo: noB } = await prisma.offer.findUniqueOrThrow({ where: { id: b }, select: { offerNo: true } });
    assert.deepEqual(await captioned(a), {
      layout: "captions",
      post: `Series, lots ${noA}, ${noB}\nShipping 5 PLN.`,
      captions: ["1. Mercury from 3 zł", "2. Mercury from 3 zł"],
    });

    await setFacebookPostLayout(userId, collectionId, postId, "text");
    assert.equal((await getFacebookOfferKit(collectionId, a))!.layout, "text");
    await setFacebookPostLayout(userId, collectionId, postId, null);
    assert.equal((await getFacebookOfferKit(collectionId, a))!.layout, "captions", "null follows the group again");
    await assert.rejects(() => setFacebookPostLayout(`${userId}-other`, collectionId, postId, "text"), /Collection not found/);
  });

  it("freezes the captions and the shared text at publication, and keeps the layout", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const { postId } = await createFacebookPost(userId, collectionId, [a, b], "Test post");
    await publishOfferOrPost(userId, collectionId, a, "https://www.facebook.com/groups/190000/posts/1");
    const asPosted = await captioned(b);
    const frozen = readFacebookFrozenLot(
      (await prisma.offer.findUniqueOrThrow({ where: { id: b }, select: { facebookPostSnapshot: true } }))
        .facebookPostSnapshot
    );
    assert.equal(frozen?.layout, "captions");
    assert.equal(frozen?.template, "{lot}. {title} from {startingPrice}");
    assert.equal(frozen?.postText, "Series, lots {offer}\n{terms}");

    await updateFacebookGroup(
      userId,
      collectionId,
      groupId,
      groupValues({
        multiLotLayout: "text",
        auctionCaptionTemplate: "CHANGED {title}",
        captionPostTemplate: "CHANGED",
        standingNote: "Other note",
      })
    );
    assert.deepEqual(await captioned(b), asPosted, "a published post reads as it was posted");
    await assert.rejects(() => setFacebookPostLayout(userId, collectionId, postId, "text"), /stays laid out as it was posted/);
  });

  /** Draw every queued lot photo of these offers, as the worker would. */
  async function drawLotPhotos(...offerIds: string[]) {
    for (const offerId of offerIds) {
      const run = await takeLotPhoto(collectionId, offerId);
      assert.ok(run, `lot photo of ${offerId} queued`);
      assert.equal(await facebookLotPhotoJobs.run(run, () => true), undefined);
    }
  }

  const byOffer = (lots: FacebookPostLotPhoto[], offerId: string) => lots.find((l) => l.offerId === offerId)!;

  /** The stored bytes of a ready lot photo. */
  async function storedBytes(photoId: string): Promise<Buffer> {
    const photo = await prisma.photo.findUniqueOrThrow({ where: { id: photoId } });
    const object = await getStorage(photo.storageBackend).get(
      variantKey(photo.storageKey, "full", photo.mime),
      photo.mime,
      "delivery"
    );
    const chunks: Buffer[] = [];
    for await (const chunk of object.stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  async function bytesExist(storageKey: string, mime: string): Promise<boolean> {
    return getStorage("filesystem")
      .get(variantKey(storageKey, "full", mime), mime, "delivery")
      .then(() => true, () => false);
  }

  it("draws one photo per lot in the background and serves the stored one — front and back joined", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const { postId } = await createFacebookPost(userId, collectionId, [a, b], "Test post");
    await generate(a, "both");
    await generate(b, "front");

    // Reading the post queues what is missing; nothing is drawn while it waits, and the ZIP waits too.
    const queued = await readFacebookPostLotPhotos(userId, collectionId, postId);
    assert.deepEqual(queued.map((l) => [l.lotNo, l.state.status]), [[1, "generating"], [2, "generating"]]);
    await assert.rejects(() => buildFacebookPostPhotos(userId, collectionId, postId), FacebookLotPhotosNotReadyError);
    assert.equal(await prisma.photo.count({ where: { offerId: a, facebookLotPhoto: { isNot: null } } }), 0);

    await drawLotPhotos(a, b);
    const ready = await readFacebookPostLotPhotos(userId, collectionId, postId);
    const lotA = byOffer(ready, a);
    assert.equal(lotA.state.status, "ready");
    assert.match(lotA.fileName, /^lot-01-\d+\.jpg$/);
    if (lotA.state.status !== "ready") return;

    const joined = await storedBytes(lotA.state.photoId);
    const meta = await sharp(joined).metadata();
    // A 3:4 front and its back, aimed at portrait: stacked would be 3:8, side by side 6:4 — the
    // former comes closer to the band, so the joined image is taller than wide.
    assert.ok(meta.height! > meta.width!, `${meta.width}×${meta.height}`);
    // The separator is drawn: a grey line across the middle of the white gap between the halves.
    const { data, info } = await sharp(joined).raw().toBuffer({ resolveWithObject: true });
    const row = Math.floor(info.height / 2);
    const pixel = (x: number, y: number) => data[(y * info.width + x) * info.channels];
    const middle = [-2, -1, 0, 1, 2].map((d) => pixel(Math.floor(info.width / 2), row + d));
    assert.ok(middle.some((v) => v < 140), `a separator line near the middle: ${middle.join(", ")}`);

    // A stored generated photo of the offer — counted and swept with its images — outside its plan.
    const stored = await prisma.photo.findUniqueOrThrow({ where: { id: lotA.state.photoId } });
    assert.equal(stored.offerId, a);
    assert.equal(stored.kind, "generated");
    assert.equal(await prisma.offerPhotoEntry.count({ where: { photoId: stored.id } }), 0);

    // Reading again draws nothing: the same photo, and no run queued.
    const again = await readFacebookPostLotPhotos(userId, collectionId, postId);
    assert.deepEqual(byOffer(again, a).state, lotA.state);
    assert.equal(await takeLotPhoto(collectionId, a), null);

    const archive = readZipEntries((await buildFacebookPostPhotos(userId, collectionId, postId)).bytes);
    assert.deepEqual(
      archive.map((e) => e.name),
      ready.map((l) => l.fileName)
    );
    assert.match(archive[1].name, /^lot-02-/);
    assert.ok(archive[0].contents.equals(joined), "the ZIP carries the stored photo itself");

    // Laid out in its text, the post downloads every lot's own images as before, and its stored lot
    // photos go — rows and bytes.
    await setFacebookPostLayout(userId, collectionId, postId, "text");
    assert.equal(await prisma.facebookLotPhoto.count({ where: { offerId: { in: [a, b] } } }), 0);
    assert.equal(await prisma.photo.count({ where: { id: stored.id } }), 0);
    assert.equal(await bytesExist(stored.storageKey, stored.mime), false);
    assert.deepEqual(await readFacebookPostLotPhotos(userId, collectionId, postId), []);
    const plain = await buildFacebookPostPhotos(userId, collectionId, postId);
    const plainNames = new Set([...plain.bytes.toString("latin1").matchAll(/lot-\d\d-[\w-]+\.jpg/g)].map((m) => m[0]));
    assert.equal(plainNames.size, 3, [...plainNames].join(", "));
  });

  it("rebuilds a lot photo when the offer's images change, and never serves the stale one", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const { postId } = await createFacebookPost(userId, collectionId, [a, b], "Test post");
    await generate(a, "both");
    await generate(b, "front");
    await readFacebookPostLotPhotos(userId, collectionId, postId);
    await drawLotPhotos(a, b);
    const before = byOffer(await readFacebookPostLotPhotos(userId, collectionId, postId), a).state;
    assert.equal(before.status, "ready");
    if (before.status !== "ready") return;

    // The offer's own run replaces its images but not the lot photo, which is drawn from them.
    await generate(a, "front");
    assert.equal(await prisma.photo.count({ where: { id: before.photoId } }), 1, "the offer's run leaves it alone");
    const stale = await readFacebookPostLotPhotos(userId, collectionId, postId);
    assert.equal(byOffer(stale, a).state.status, "generating", "stale is shown as being generated");
    assert.equal(byOffer(stale, b).state.status, "ready", "the other lot is untouched");

    await drawLotPhotos(a);
    const after = byOffer(await readFacebookPostLotPhotos(userId, collectionId, postId), a).state;
    assert.equal(after.status, "ready");
    if (after.status !== "ready") return;
    assert.notEqual(after.photoId, before.photoId);
    assert.equal(await prisma.photo.count({ where: { id: before.photoId } }), 0, "the old photo is gone");
    // Fronts only now: one image, used as it is.
    const meta = await sharp(await storedBytes(after.photoId)).metadata();
    assert.ok(meta.width! < meta.height!, "the single 3:4 front");

    // The collage shape is part of what it is drawn from.
    await prisma.offer.update({ where: { id: b }, data: { collageBackground: "#000000" } });
    assert.equal(byOffer(await readFacebookPostLotPhotos(userId, collectionId, postId), b).state.status, "generating");
  });

  it("answers for the lots it is asked after alone, and brings only those in line (#2221)", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const { postId } = await createFacebookPost(userId, collectionId, [a, b], "Test post");
    await generate(a, "front");
    await generate(b, "front");

    // The screen's poll asks after the lots still being drawn: lot 1 alone, numbered as in the post.
    const one = await readFacebookPostLotPhotos(userId, collectionId, postId, [a]);
    assert.deepEqual(one.map((l) => [l.offerId, l.lotNo, l.state.status]), [[a, 1, "generating"]]);
    assert.equal(await prisma.facebookLotPhoto.count({ where: { offerId: b } }), 0, "lot 2 is not looked at");

    const second = await readFacebookPostLotPhotos(userId, collectionId, postId, [b]);
    assert.deepEqual(second.map((l) => [l.offerId, l.lotNo]), [[b, 2]]);
    assert.equal(await prisma.facebookLotPhoto.count({ where: { offerId: b } }), 1, "asked after, it is queued");
  });

  it("reads every lot's photos with the post, in either layout, and asks after some lots alone (#2222)", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const c = await offer();
    const { postId } = await createFacebookPost(userId, collectionId, [a, b, c], "Test post");
    await generate(a, "front");
    await generate(b, "both");

    // Captioned: each lot's one photo, as the lot photos read it — c has nothing to be drawn from.
    const screen = (await getFacebookPostScreen(userId, collectionId, postId))!;
    assert.equal(screen.photos.layout, "captions");
    assert.deepEqual(screen.photos.lots, await readFacebookPostLotPhotos(userId, collectionId, postId));
    assert.deepEqual(
      screen.photos.lots.map((l) => ("state" in l ? [l.offerId, l.state.status] : [])),
      [
        [a, "generating"],
        [b, "generating"],
        [c, "none"],
      ]
    );
    await drawLotPhotos(a);
    const one = await readFacebookPostPhotos(userId, collectionId, postId, [a]);
    assert.ok(one.layout === "captions");
    assert.deepEqual(one.lots.map((l) => [l.offerId, l.state.status]), [[a, "ready"]]);

    // Laid out as text: each lot's upload set, the very files its own plan uploads, and its run.
    await setFacebookPostLayout(userId, collectionId, postId, "text");
    await enqueueOfferPhotoGeneration(userId, collectionId, b);
    const text = (await getFacebookPostScreen(userId, collectionId, postId))!.photos;
    assert.ok(text.layout === "text");
    const uploads = async (offerId: string) => {
      const plan = await readOfferUploadPlan(userId, collectionId, offerId);
      return "reason" in plan ? [] : plan.images.map((i) => ({ photoId: i.photoId, fileName: i.fileName }));
    };
    assert.deepEqual(text.lots, [
      { offerId: a, status: "ready", images: await uploads(a) },
      { offerId: b, status: "queued", images: await uploads(b) },
      { offerId: c, status: "none", images: [] },
    ]);
    assert.equal(text.lots[0].images.length, 1);
    assert.equal(text.lots[1].images.length, 2, "front and back, as generated");
    assert.deepEqual(await readFacebookPostPhotos(userId, collectionId, postId, [b]), { layout: "text", lots: [text.lots[1]] });
    await assert.rejects(() => readFacebookPostPhotos(`${userId}-other`, collectionId, postId), /Post not found/);
  });

  it("keeps the photo a published post went up with, and drops a lot's when it leaves its post", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const c = await offer();
    const { postId } = await createFacebookPost(userId, collectionId, [a, b, c], "Test post");
    await generate(a, "both");
    await generate(b, "front");
    await generate(c, "front");
    await readFacebookPostLotPhotos(userId, collectionId, postId);
    await drawLotPhotos(a, b, c);

    // Taken out before the post is up: its photo goes, rows and bytes.
    const lotC = byOffer(await readFacebookPostLotPhotos(userId, collectionId, postId), c).state;
    assert.equal(lotC.status, "ready");
    if (lotC.status !== "ready") return;
    const photoC = await prisma.photo.findUniqueOrThrow({ where: { id: lotC.photoId } });
    await removeFacebookLot(userId, collectionId, c);
    assert.equal(await prisma.facebookLotPhoto.count({ where: { offerId: c } }), 0);
    assert.equal(await prisma.photo.count({ where: { id: photoC.id } }), 0);
    assert.equal(await bytesExist(photoC.storageKey, photoC.mime), false);

    const posted = byOffer(await readFacebookPostLotPhotos(userId, collectionId, postId), a).state;
    await publishOfferOrPost(userId, collectionId, a, "https://www.facebook.com/groups/190000/posts/2");
    await generate(a, "front");
    const kept = await readFacebookPostLotPhotos(userId, collectionId, postId);
    assert.deepEqual(byOffer(kept, a).state, posted, "published, it keeps the photo it went up with");
    assert.equal(await takeLotPhoto(collectionId, a), null, "and nothing is queued");

    // Closed long enough, the offer's generated images go — the lot photo with them.
    if (posted.status !== "ready") return;
    await prisma.offer.update({ where: { id: a }, data: { state: "withdrawn", closedAt: new Date(0) } });
    await purgeClosedOfferPhotos(new Date(), { offerId: a });
    assert.equal(await prisma.photo.count({ where: { id: posted.photoId } }), 0);
  });

  /** The stored photo row of a lot whose photo is ready. */
  async function readyPhoto(postId: string, offerId: string) {
    const state = byOffer(await readFacebookPostLotPhotos(userId, collectionId, postId), offerId).state;
    assert.equal(state.status, "ready");
    if (state.status !== "ready") throw new Error("unreachable");
    return prisma.photo.findUniqueOrThrow({ where: { id: state.photoId } });
  }

  async function assertLotPhotoGone(offerId: string, photo: { id: string; storageKey: string; mime: string }) {
    assert.equal(await prisma.facebookLotPhoto.count({ where: { offerId } }), 0);
    assert.equal(await prisma.photo.count({ where: { id: photo.id } }), 0);
    assert.equal(await bytesExist(photo.storageKey, photo.mime), false);
  }

  it("drops a lot's photo when its offer moves off Facebook or is deleted, and the last lot's of a post left with one (#3311)", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const c = await offer();
    const d = await offer();
    const e = await offer();
    const first = (await createFacebookPost(userId, collectionId, [a, b, c], "Three lots")).postId;
    const second = (await createFacebookPost(userId, collectionId, [d, e], "Two lots")).postId;
    for (const id of [a, b, c, d, e]) await generate(id, "front");
    await readFacebookPostLotPhotos(userId, collectionId, first);
    await readFacebookPostLotPhotos(userId, collectionId, second);
    await drawLotPhotos(a, b, c, d, e);
    const photoA = await readyPhoto(first, a);
    const photoB = await readyPhoto(first, b);
    const photoC = await readyPhoto(first, c);
    const photoD = await readyPhoto(second, d);

    // Moved to another platform by the offer's own form, it is no lot any more: its photo goes, rows
    // and bytes, and the two lots left keep theirs — the post is still captioned.
    const elsewhere = (
      await prisma.platform.create({ data: { collectionId, name: "Elsewhere", platformCurrency: "PLN" } })
    ).id;
    const moved = {
      platformId: elsewhere,
      url: null,
      price: "0.00",
      startingPrice: "3.00",
      currency: "PLN",
      listingDate: null,
      state: "ready",
      listingType: "auction",
    } as const;
    await updateOffer(userId, collectionId, c, moved);
    await assertLotPhotoGone(c, photoC);
    assert.equal((await readyPhoto(first, a)).id, photoA.id, "a lot still in the post keeps its photo");

    // The next one to move leaves a post of one lot, which is laid out as text: the last lot's goes too.
    await updateOffer(userId, collectionId, b, moved);
    await assertLotPhotoGone(b, photoB);
    await assertLotPhotoGone(a, photoA);

    // Deleted, a lot leaves its post the same way.
    await deleteOffer(userId, collectionId, e);
    await assertLotPhotoGone(d, photoD);
    assert.deepEqual(await readFacebookPostLotPhotos(userId, collectionId, second), []);
  });

  it("draws a lot's photo and its offer's images one after the other, whatever process asks (#3534)", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    await generate(a, "both");
    const { postId } = await createFacebookPost(userId, collectionId, [a, await offer()], "Test post");
    await readFacebookPostLotPhotos(userId, collectionId, postId, [a]);
    const statuses = async () => {
      const row = await prisma.offer.findUniqueOrThrow({ where: { id: a }, select: { photoGeneration: true, facebookLotPhoto: true } });
      return [row.photoGeneration?.status, row.facebookLotPhoto?.status];
    };
    const now = async () => {
      const waiting = await offerPhotoQueue.waiting({ collectionId: { in: [collectionId] } });
      return waiting.map((row) => row.since);
    };
    // Whatever else of this collection an earlier test left waiting would hide what is asked here.
    const others = { where: { offerId: { not: a }, offer: { collectionId }, status: "queued" }, data: { status: "failed" } };
    await prisma.facebookLotPhoto.updateMany(others);
    await prisma.offerPhotoGeneration.updateMany(others);

    // Both wait: the images are first, and the lot photo waits for as long as they are on their way.
    await queueGeneration(a, "front");
    assert.deepEqual(await statuses(), ["queued", "queued"]);
    assert.equal(await takeLotPhoto(collectionId, a), null);
    const images = await takeOfferPhotos(collectionId, a);
    assert.ok(images);
    assert.equal(await takeLotPhoto(collectionId, a), null);
    assert.deepEqual(await now(), [], "nothing another process could start");
    assert.equal(await runOfferPhotoGeneration(images), "done");

    // The other way round, the images wait for the lot photo.
    const lot = await takeLotPhoto(collectionId, a);
    assert.ok(lot);
    await queueGeneration(a, "both");
    assert.deepEqual(await statuses(), ["queued", "running"]);
    assert.equal(await takeOfferPhotos(collectionId, a), null);
    assert.deepEqual(await now(), []);
    assert.equal(await facebookLotPhotoJobs.run(lot, () => true), undefined);
    assert.equal((await now()).length, 1);
    assert.ok(await takeOfferPhotos(collectionId, a));
    await prisma.offerPhotoGeneration.update({ where: { offerId: a }, data: { status: "ready" } });
  });

  it("puts a post's lot photos ahead while somebody looks at it, with the images they wait for (#3623)", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const [a, b] = [await offer(), await offer()];
    await generate(a, "both");
    await generate(b, "both");
    // The post is made, and nobody has it open.
    const { postId } = await createFacebookPost(userId, collectionId, [a, b], "Test post");
    const classes = async (offerId: string) => {
      const row = await prisma.offer.findUniqueOrThrow({
        where: { id: offerId },
        select: { photoGeneration: true, facebookLotPhoto: true },
      });
      return [row.facebookLotPhoto, row.photoGeneration].map((job) => job?.status === "queued" && classOf(job.priority));
    };
    assert.deepEqual(await classes(a), ["soon", false]);
    await queueGeneration(a, "front");
    assert.deepEqual(await classes(a), ["soon", "soon"]);

    await readFacebookPostLotPhotos(userId, collectionId, postId, [a]);
    assert.deepEqual(await classes(a), ["interactive", "interactive"]);
    assert.deepEqual(await classes(b), ["soon", false], "not asked for");

    // What follows from images is waited for as they were, and only their own.
    await prisma.facebookLotPhoto.deleteMany({ where: { offerId: { in: [a, b] } } });
    const images = await takeNextFor(collectionId, a);
    assert.deepEqual([images?.kind, images?.class], ["offer", "interactive"]);
    assert.equal(await offerPhotoQueue.run(images!, () => true), undefined);
    assert.deepEqual([await classes(a), await classes(b)], [["interactive", false], ["soon", false]]);
    await drawLotPhotos(a, b);
  });

  it("gives up a lot photo that stops the app every time, until what it is drawn from changes (#3534)", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    await generate(a, "both");
    const { postId } = await createFacebookPost(userId, collectionId, [a, await offer()], "Test post");
    const state = async () => byOffer(await readFacebookPostLotPhotos(userId, collectionId, postId, [a]), a).state;
    assert.equal((await state()).status, "generating");

    const run = (await takeLotPhoto(collectionId, a))!;
    const met = duringNextPut(async () => {
      assert.equal(await collectionDb(collectionId).$transaction((tx) => offerPhotoQueue.giveUp(tx, `lot:${a}`)), true);
    });
    assert.equal(await facebookLotPhotoJobs.run(run, () => true), undefined);
    assert.ok(met());
    // Looking at the post does not queue it again: it would only stop the app again.
    assert.deepEqual(await state(), { status: "failed", error: OFFER_PHOTOS_STOPPED_THE_APP_TEXT });
    assert.equal(await takeLotPhoto(collectionId, a), null);

    await generate(a, "front");
    assert.equal((await state()).status, "generating", "new images are another matter");
  });

  it("drains the lot photos behind the offers' own runs, as the worker does (#3311)", async () => {
    await updateFacebookGroup(userId, collectionId, groupId, groupValues());
    const a = await offer();
    const b = await offer();
    const { postId } = await createFacebookPost(userId, collectionId, [a, b], "Test post");
    const next = () => takeNextFor(collectionId, a);
    const draw = (job: OfferPhotoJob | null) => offerPhotoQueue.run(job!, () => true);
    const isLot = (job: OfferPhotoJob | null) => assert.deepEqual([job?.kind, job?.offerId], ["lot", a]);

    // The offer's own run goes first; done, it brings its post in line, which queues its lot photo.
    await queueGeneration(a, "both");
    const run = await next();
    assert.deepEqual([run?.kind, run?.offerId], ["offer", a]);
    assert.equal(await draw(run), undefined);
    assert.equal((await prisma.facebookLotPhoto.findUniqueOrThrow({ where: { offerId: a } })).status, "queued");

    // Taken by a process that then went away, it is put back in the queue and taken again.
    isLot(await next());
    assert.equal(await next(), null, "nothing else waits for this offer");
    assert.equal(await putLotPhotoBack(collectionId, a), true);
    const lot = await next();
    isLot(lot);
    assert.equal(await draw(lot), undefined);
    const drawn = await readyPhoto(postId, a);

    // A process that stalled and comes back to a lot photo another has taken over drops its own (#3450),
    // whether it was drawn or failed.
    await prisma.facebookLotPhoto.update({ where: { offerId: a }, data: { status: "queued" } });
    for (const failure of [null, new Error("the disk went away")]) {
      const stalled = await next();
      isLot(stalled);
      const met = duringNextPut(async () => {
        assert.equal(await putLotPhotoBack(collectionId, a), true);
        await new Promise((resolve) => setTimeout(resolve, 2));
        isLot(await next());
        if (failure) throw failure;
      });
      assert.equal(await draw(stalled), undefined);
      assert.ok(met());
      const row = await prisma.facebookLotPhoto.findUniqueOrThrow({ where: { offerId: a } });
      assert.equal(row.status, "running", "the other process's drawing is untouched");
      assert.equal(row.photoId, drawn.id);
      await putLotPhotoBack(collectionId, a);
    }
    await prisma.facebookLotPhoto.update({ where: { offerId: a }, data: { status: "ready" } });

    // New images make the photo stale, so it is queued again behind them — and a run that cannot read
    // them is recorded as failed, said to the job's timing, and leaves the photo it had.
    await queueGeneration(a, "front");
    await draw(await next());
    const images = await prisma.photo.findMany({
      where: { offerId: a, kind: "generated", facebookLotPhoto: null },
      select: { storageBackend: true, storageKey: true, mime: true },
    });
    assert.ok(images.length > 0);
    for (const image of images) await deleteVariants(image.storageBackend, image.storageKey, image.mime);
    const again = await next();
    isLot(again);
    const outcome = await draw(again);
    assert.match((outcome as { failed: string }).failed, /^Facebook lot photo: /);
    const failed = await prisma.facebookLotPhoto.findUniqueOrThrow({ where: { offerId: a } });
    assert.equal(failed.status, "failed");
    assert.ok(failed.error);
    assert.equal(failed.photoId, drawn.id, "the photo it had stays");
  });
});
