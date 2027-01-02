import "server-only";
import sharp from "sharp";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { COMMON_CURRENCIES } from "../currencies";
import type { DbTransaction } from "../db";
import { collectionDb, instanceTaskDb } from "../db-handles";
import { PHONE_PURCHASE_STAMP_LIMIT } from "../phone-purchase-rules";
import { addLotCheckPhotos, deletePhotoStorageRefs, readStoredPhoto, type PhotoStorageRef } from "../photos";
import { withDecodeRoomFor } from "../photos/decode-room";
import { getCollectionBaseCurrency } from "../pricing";
import { LoggableError } from "../platform/error-text";
import { PRIORITY_OF } from "../platform/job-classes";
import { kickQueue, type JobOutcome } from "../platform/jobs";
import { NotFoundError } from "../platform/not-found";
import { logError } from "../platform/server-log";
import { sharedQueue, type Asked, type SharedQueueSpec, type Taking } from "../platform/shared-queue";
import type { CheckedLotBought } from "../purchases";
import { openAiAccess } from "./access";
import { assessLot, type LotEntry, type LotEntryAnswer, type LotPriceAnswer, type LotStampLabel } from "./lot-check-assess";
import { findInCatalogue, offeredStamps, type FoundStamp } from "./lot-check-catalogue";
import {
  LOT_CALL_TIMEOUT_MS,
  LOT_PHOTO_CUT_OFF_TEXT,
  LOT_PHOTO_EDGE,
  LOT_PHOTO_NOTHING_TEXT,
  LOT_PHOTO_SCHEMA,
  LOT_PHOTO_STATUSES,
  LOT_PHOTO_SYSTEM_PROMPT,
  LOT_PHOTO_TOO_MANY_TEXT,
  LOT_PICK_MAX_TOKENS,
  LOT_PICK_SCHEMA,
  LOT_PICK_SYSTEM_PROMPT,
  LOT_READ_MAX_TOKENS,
  MAX_LOT_CHECKS_KEPT,
  MAX_LOT_CHECK_PHOTOS,
  MAX_LOT_PHOTO_ATTEMPTS,
  lotCheckProgress,
  lotPhotoRequestText,
  lotPickRequestText,
  parseLotPhoto,
  parseLotPicks,
  readStampText,
  type LotPhotoStatus,
  type PickQuestion,
  type ReadStamp,
} from "./lot-check-rules";
import { POSTMARKS, type LotGroup, type LotReason } from "./lot-check-verdict";
import { boughtLot } from "./lot-check-view";
import { DEFAULT_LOT_PHOTO_MODEL, currentLotPhotoModelId } from "./models";
import { AI_LOT_PHOTO_WORKER } from "./queue";
import { areaPaths } from "./read-tile";
import { areaIdsNamed } from "./shortlist-rules";
import { AI_BLOCKED_TEXT, callStructured } from "./structured-call";

// **"Worth buying?"** (#3815; ADR-0089 §18): the photos of a lot somebody offers, read by the AI into the
// stamps on them, and those held against the goals and the price. A lot may have several photos, added at
// once or one after another, and has one answer.
//
// What is kept is what was **seen**: the photos, the stamps on them, which of the catalogue's each was taken
// for, and the collector's corrections. What the lot is worth and who wants what is worked out on every read
// (`lot-check-assess.ts`). **The photo's row is also the queue**, as a phone photo's is (#3452): `reading`
// without a `startedAt` waits, with one is being read.

export type LotCheckResult<T = object> = ({ ok: true } & T) | { ok: false; message: string };

const refuse = (message: string) => ({ ok: false as const, message });

/** An amount typed or sent, null for none, or a sentence saying why it is not one. */
function cleanAmount(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0 || value >= 1e10) throw new LoggableError("The price must be an amount of 0 or more.");
  return Math.round(value * 100) / 100;
}

async function cleanTerms(
  collectionId: string,
  input: LotTerms
): Promise<{ amount?: number | null; currency?: string; conditionId?: string | null }> {
  const { amount, currency, conditionId } = input;
  if (currency !== undefined && !(COMMON_CURRENCIES as readonly string[]).includes(currency)) {
    throw new LoggableError("Choose one of the currencies.");
  }
  if (conditionId) {
    const known = await collectionDb(collectionId).stampCondition.count({ where: { id: conditionId, collectionId, priceOnly: false } });
    if (known === 0) throw new NotFoundError("That condition is not one of this collection's.");
  }
  return { ...(amount === undefined ? {} : { amount: cleanAmount(amount) }), currency, conditionId };
}

/** What is asked for the lot, and the condition its stamps are judged in (null: as seen). */
export interface LotTerms {
  amount?: number | null;
  currency?: string;
  conditionId?: string | null;
}

/**
 * Start a check with its first photos, which are staged uploads. Refuses, sending and keeping nothing, when
 * the switch, the key or the month's limit says no. The worker reads each photo on its own.
 */
export async function startLotCheck(
  ownerId: string,
  collectionId: string,
  input: LotTerms & { uploadIds: readonly string[] }
): Promise<LotCheckResult<{ checkId: string }>> {
  await assertCollectionOwner(ownerId, collectionId);
  if (input.uploadIds.length === 0) return refuse("Take or choose a photo of the lot first.");
  if (input.uploadIds.length > MAX_LOT_CHECK_PHOTOS) return refuse(`A lot takes up to ${MAX_LOT_CHECK_PHOTOS} photos.`);
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return refuse(AI_BLOCKED_TEXT[access.reason]);
  const terms = await cleanTerms(collectionId, input);
  const check = await collectionDb(collectionId).lotCheck.create({
    data: {
      collectionId,
      amount: terms.amount ?? null,
      currency: terms.currency ?? (await getCollectionBaseCurrency(collectionId)),
      conditionId: terms.conditionId ?? null,
    },
    select: { id: true },
  });
  try {
    await queuePhotos(ownerId, collectionId, check.id, input.uploadIds);
  } catch (err) {
    await removeChecks(collectionId, [check.id]);
    throw err;
  }
  await pruneOldChecks(collectionId);
  return { ok: true, checkId: check.id };
}

/** Add more photos to a check: another page, the back of the card, a closer look. */
export async function addPhotosToLotCheck(
  ownerId: string,
  collectionId: string,
  checkId: string,
  uploadIds: readonly string[]
): Promise<LotCheckResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const check = await findCheck(collectionId, checkId);
  const held = await collectionDb(collectionId).lotCheckPhoto.count({ where: { checkId } });
  if (check.purchaseId) return refuse("This lot has become a purchase; add the photo there.");
  if (held + uploadIds.length > MAX_LOT_CHECK_PHOTOS) return refuse(`A lot takes up to ${MAX_LOT_CHECK_PHOTOS} photos.`);
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return refuse(AI_BLOCKED_TEXT[access.reason]);
  await queuePhotos(ownerId, collectionId, checkId, uploadIds);
  return { ok: true };
}

/** Store the photos as the check's and put each in line to be read. */
async function queuePhotos(ownerId: string, collectionId: string, checkId: string, uploadIds: readonly string[]): Promise<void> {
  const photoIds = await addLotCheckPhotos(ownerId, collectionId, checkId, uploadIds);
  const model = await chosenModel(collectionId);
  const db = collectionDb(collectionId);
  const last = await db.lotCheckPhoto.aggregate({ where: { checkId }, _max: { position: true } });
  const next = (last._max.position ?? 0) + 1;
  await db.lotCheckPhoto.createMany({
    data: photoIds.map((photoId, i) => ({ collectionId, checkId, photoId, position: next + i, model })),
  });
  kickQueue(AI_LOT_PHOTO_WORKER);
}

async function chosenModel(collectionId: string): Promise<string> {
  const row = await collectionDb(collectionId).aiSuggestionSettings.findUnique({ where: { collectionId }, select: { lotPhotoModel: true } });
  return currentLotPhotoModelId(row?.lotPhotoModel ?? "") ?? DEFAULT_LOT_PHOTO_MODEL;
}

async function findCheck(collectionId: string, checkId: string) {
  const check = await collectionDb(collectionId).lotCheck.findFirst({ where: { id: checkId, collectionId } });
  if (!check) throw new NotFoundError("This lot check no longer exists.");
  return check;
}

/** Delete checks with the photos they still own; one that moved to a purchase is the purchase's. */
async function removeChecks(collectionId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const where = { lotCheckId: { in: [...ids] } };
  const files = await collectionDb(collectionId).$transaction(async (tx) => {
    const refs: PhotoStorageRef[] = await tx.photo.findMany({ where, select: { storageBackend: true, storageKey: true, mime: true } });
    await tx.lotCheck.deleteMany({ where: { id: { in: [...ids] }, collectionId } });
    return refs;
  });
  await deletePhotoStorageRefs(files);
}

/** Keep the collection's latest checks only: a fair's afternoon, not an archive. */
async function pruneOldChecks(collectionId: string): Promise<void> {
  const old = await collectionDb(collectionId).lotCheck.findMany({
    where: { collectionId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: MAX_LOT_CHECKS_KEPT,
    select: { id: true },
  });
  await removeChecks(collectionId, old.map((c) => c.id));
}

export async function deleteLotCheck(ownerId: string, collectionId: string, checkId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await removeChecks(collectionId, [(await findCheck(collectionId, checkId)).id]);
}

// ── Corrections ───────────────────────────────────────────────────────────────────────────────────

export async function updateLotCheck(ownerId: string, collectionId: string, checkId: string, input: LotTerms): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await findCheck(collectionId, checkId);
  await collectionDb(collectionId).lotCheck.update({ where: { id: checkId }, data: await cleanTerms(collectionId, input) });
}

/** Put a stamp of the lot right: which stamp it is (null: none of the catalogue's), whether it counts, and
 *  whether it is another copy than the one on the other photo. */
export async function updateLotCheckStamp(
  ownerId: string,
  collectionId: string,
  entryId: string,
  input: { stampId?: string | null; leftOut?: boolean; countedApart?: boolean }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const db = collectionDb(collectionId);
  if (input.stampId && (await db.stamp.count({ where: { id: input.stampId, collectionId } })) === 0) {
    throw new NotFoundError("That stamp is not in this collection.");
  }
  const { count } = await db.lotCheckStamp.updateMany({
    where: { id: entryId, collectionId },
    data: {
      ...(input.stampId === undefined ? {} : { stampId: input.stampId, chosenByHand: true }),
      leftOut: input.leftOut,
      countedApart: input.countedApart,
    },
  });
  if (count === 0) throw new NotFoundError("This stamp is no longer on the lot's photo.");
}

/** Read one photo again from the start, its stamps and their corrections given up. */
export async function readLotPhotoAgain(ownerId: string, collectionId: string, checkPhotoId: string): Promise<LotCheckResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return refuse(AI_BLOCKED_TEXT[access.reason]);
  const model = await chosenModel(collectionId);
  const queued = await collectionDb(collectionId).$transaction(async (tx) => {
    const { count } = await tx.lotCheckPhoto.updateMany({
      where: { id: checkPhotoId, collectionId, status: { not: "reading" }, photoId: { not: null } },
      data: { status: "reading", message: null, model, startedAt: null, finishedAt: null, attempts: 0 },
    });
    if (count > 0) await tx.lotCheckStamp.deleteMany({ where: { checkPhotoId } });
    return count > 0;
  });
  if (!queued) return refuse("This photo is being read already, or is gone.");
  kickQueue(AI_LOT_PHOTO_WORKER);
  return { ok: true };
}

/** Take one photo out of the lot, with the stamps read off it. */
export async function removeLotPhoto(ownerId: string, collectionId: string, checkPhotoId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const files = await collectionDb(collectionId).$transaction(async (tx) => {
    const row = await tx.lotCheckPhoto.findFirst({ where: { id: checkPhotoId, collectionId }, select: { photoId: true } });
    if (!row) throw new NotFoundError("This photo is no longer in the lot.");
    await tx.lotCheckPhoto.delete({ where: { id: checkPhotoId } });
    // A photo that went to a purchase with the lot stays there.
    const where = { id: row.photoId ?? "", lotCheckId: { not: null } };
    const refs = await tx.photo.findMany({ where, select: { storageBackend: true, storageKey: true, mime: true } });
    await tx.photo.deleteMany({ where });
    return refs;
  });
  await deletePhotoStorageRefs(files);
}

// ── Reading a photo ───────────────────────────────────────────────────────────────────────────────

/** A photo this process has claimed. While the row says the same `startedAt`, it is still this one's. */
export interface ClaimedLotPhoto {
  id: string;
  collectionId: string;
  photoId: string;
  model: string | null;
  attempts: number;
  startedAt: Date;
}

const stillOurs = ({ id, startedAt }: ClaimedLotPhoto) => ({ id, status: "reading", startedAt });
const WAITING = { status: "reading", startedAt: null, photoId: { not: null } } as const;
const UNDER_WAY = { status: "reading", startedAt: { not: null } } as const;

/** Take the collection's photo that has waited longest. */
async function takeNext(tx: DbTransaction, collectionId: string, { now }: Taking): Promise<(ClaimedLotPhoto & Asked) | null> {
  for (;;) {
    const next = await tx.lotCheckPhoto.findFirst({
      where: { ...WAITING, collectionId },
      orderBy: [{ createdAt: "asc" }, { position: "asc" }],
      select: { id: true, collectionId: true, photoId: true, model: true, attempts: true, createdAt: true },
    });
    if (!next?.photoId) return null;
    const won = await tx.lotCheckPhoto.updateMany({ where: { id: next.id, ...WAITING }, data: { startedAt: now, attempts: { increment: 1 } } });
    if (won.count === 1) {
      const { createdAt: queuedAt, ...photo } = next;
      return { ...photo, photoId: next.photoId, attempts: next.attempts + 1, startedAt: now, queuedAt };
    }
  }
}

/** What one stamp of the photo is stored with beside what was read: the stamp it is taken for, the others it may
 *  be, and how sure that is. */
interface Placed {
  stampId: string | null;
  candidateIds: string[];
  sure: boolean;
  doubt: string | null;
}

/** End a read while it is still this process's, with the stamps it found. */
async function endRead(
  claimed: ClaimedLotPhoto,
  data: { status: Exclude<LotPhotoStatus, "reading">; message: string | null; costMicroUsd?: number },
  stamps: readonly (ReadStamp & Placed)[] = []
): Promise<void> {
  const { id, collectionId } = claimed;
  await collectionDb(collectionId).$transaction(async (tx) => {
    const { costMicroUsd = 0, ...rest } = data;
    const { count } = await tx.lotCheckPhoto.updateMany({
      where: stillOurs(claimed),
      data: { ...rest, costMicroUsd: { increment: costMicroUsd }, finishedAt: new Date() },
    });
    if (count === 0 || stamps.length === 0) return;
    // The reads took minutes, and a stamp deleted meanwhile must not cost the whole answer.
    const named = [...new Set(stamps.flatMap((s) => [...(s.stampId === null ? [] : [s.stampId]), ...s.candidateIds]))];
    const there = new Set((await tx.stamp.findMany({ where: { id: { in: named } }, select: { id: true } })).map((s) => s.id));
    const rows = await tx.lotCheckStamp.createManyAndReturn({
      data: stamps.map(({ candidateIds: _candidateIds, stampId, ...stamp }, i) => {
        void _candidateIds;
        return {
          ...stamp,
          stampId: stampId !== null && there.has(stampId) ? stampId : null,
          collectionId,
          checkPhotoId: id,
          position: i + 1,
        };
      }),
      select: { id: true, position: true },
    });
    await tx.lotCheckCandidate.createMany({
      data: rows.flatMap(({ id: entryId, position }) =>
        stamps[position - 1].candidateIds
          .filter((stampId) => there.has(stampId))
          .map((stampId, i) => ({ entryId, stampId, position: i + 1 }))
      ),
    });
  });
}

/**
 * Read one claimed photo: what is on it, where in the catalogue each stamp is, and — for those the catalogue
 * leaves open — which of a short list. The switch, the key and the month's limit are asked before each of the
 * two requests. A read cut off in the middle is read again from the start, {@link MAX_LOT_PHOTO_ATTEMPTS}
 * times at most.
 */
export async function runLotPhotoRead(claimed: ClaimedLotPhoto, held: () => boolean): Promise<JobOutcome> {
  const { collectionId } = claimed;
  if (claimed.attempts > MAX_LOT_PHOTO_ATTEMPTS) {
    await endRead(claimed, { status: "failed", message: LOT_PHOTO_CUT_OFF_TEXT });
    return { failedBy: new LoggableError("The read was cut off every time.") };
  }
  const model = currentLotPhotoModelId(claimed.model ?? "") ?? DEFAULT_LOT_PHOTO_MODEL;
  const stored = await readStoredPhoto(collectionId, claimed.photoId);
  const { data, info: picture } = await withDecodeRoomFor(stored, () =>
    sharp(stored)
      .rotate()
      .resize(LOT_PHOTO_EDGE, LOT_PHOTO_EDGE, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer({ resolveWithObject: true })
  );
  const ask = <T>(system: string, text: string, schema: Record<string, unknown>, more: { maxTokens: number; effort: "low" | "medium" }) =>
    callStructured<T>({
      collectionId,
      purpose: "lot_photo",
      system,
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: data.toString("base64") } },
        { type: "text", text },
      ],
      schema,
      model,
      timeoutMs: LOT_CALL_TIMEOUT_MS,
      ...more,
    });
  // Before every paid request.
  const ours = async () => held() && (await collectionDb(collectionId).lotCheckPhoto.count({ where: stillOurs(claimed) })) > 0;

  const paths = await areaPaths(collectionId);
  if (!(await ours())) return;
  const read = await ask(LOT_PHOTO_SYSTEM_PROMPT, lotPhotoRequestText(picture, paths.map((p) => p.path)), LOT_PHOTO_SCHEMA, {
    maxTokens: LOT_READ_MAX_TOKENS,
    effort: "medium",
  });
  if (!read.ok) {
    await endRead(claimed, { status: "failed", message: read.cutShort ? LOT_PHOTO_TOO_MANY_TEXT : read.message, costMicroUsd: read.costMicroUsd });
    return read.reason === "failed" && !read.cutShort ? { failedBy: new LoggableError(read.message) } : undefined;
  }
  const seen = parseLotPhoto(read.value, picture);
  if (seen.length === 0) return endRead(claimed, { status: "no_answer", message: LOT_PHOTO_NOTHING_TEXT, costMicroUsd: read.costMicroUsd });

  const found = await findInCatalogue(collectionId, seen, paths);
  const open = found.flatMap((f, i) => (f.settled === null && f.families.length > 0 ? [{ i, offered: offeredStamps(f.families) }] : []));
  const questions: PickQuestion[] = open.map(({ i, offered }) => ({ place: seen[i], seen: readStampText(seen[i]), offered }));
  let costMicroUsd = read.costMicroUsd;
  let picks: ReturnType<typeof parseLotPicks> | null = null;
  if (questions.length > 0 && (await ours())) {
    const second = await ask(LOT_PICK_SYSTEM_PROMPT, lotPickRequestText(picture, questions), LOT_PICK_SCHEMA, {
      maxTokens: LOT_PICK_MAX_TOKENS,
      effort: "low",
    });
    costMicroUsd += second.costMicroUsd ?? 0;
    // Without it the stamps the catalogue settled are still an answer, and the rest say what they could be.
    if (second.ok) picks = parseLotPicks(second.value, questions);
  }
  const placed = found.map((f, i): Placed => {
    if (f.settled !== null) return { stampId: f.settled, candidateIds: [], sure: true, doubt: null };
    const at = open.findIndex((o) => o.i === i);
    return at < 0 ? { stampId: null, candidateIds: [], sure: false, doubt: seen[i].doubt } : placePicked(f, open[at].offered, picks?.get(at), seen[i]);
  });
  await endRead(claimed, { status: "done", message: null, costMicroUsd }, seen.map((s, i) => ({ ...s, ...placed[i] })));
}

/** A stamp the second look was asked about. What it was not answered for could be any family's main stamp. */
function placePicked(
  found: FoundStamp,
  offered: readonly { id: string; stampNo: number }[],
  picked: { pick: number | null; alike: number[]; sure: boolean; doubt: string | null } | undefined,
  seen: ReadStamp
): Placed {
  if (!picked) return { stampId: null, candidateIds: found.families.map((f) => f.rootId), sure: false, doubt: seen.doubt };
  const idOf = new Map(offered.map((o) => [o.stampNo, o.id]));
  return {
    stampId: picked.pick === null ? null : (idOf.get(picked.pick) ?? null),
    candidateIds: picked.alike.flatMap((no) => idOf.get(no) ?? []),
    sure: picked.sure,
    doubt: picked.doubt ?? seen.doubt,
  };
}

/** The worker's queue (ADR-0018). A press wakes it, so the poll is only for a wake that was lost. */
export const lotPhotoQueue: SharedQueueSpec<ClaimedLotPhoto> = {
  id: AI_LOT_PHOTO_WORKER,
  tag: "ai-lot-photo",
  pollEveryMs: 3_000,
  classes: ["interactive"],
  // Side by side: somebody stands at a table with the lot, and a read is mostly waiting on the provider.
  slots: { any: 4 },
  async waiting(only) {
    const rows = await instanceTaskDb("background_work").lotCheckPhoto.groupBy({
      by: ["collectionId"],
      where: { ...WAITING, ...only },
      _count: { _all: true },
      _min: { createdAt: true },
    });
    return rows.map(({ collectionId, _count, _min }) => ({ collectionId, class: "interactive", jobs: _count._all, since: _min.createdAt! }));
  },
  standing: () => Prisma.sql`
    SELECT "collectionId", "id", ${PRIORITY_OF.interactive}::int AS "priority", 0 AS "behind", "createdAt" AS "turn",
           "createdAt" AS "queuedAt", "createdAt" AS "since", "attempts", false AS "later", NULL::timestamp AS "until"
    FROM "lot_check_photo" WHERE "status" = 'reading' AND "startedAt" IS NULL AND "photoId" IS NOT NULL`,
  take: takeNext,
  idOf: ({ id }) => id,
  goesOn: async (claimed) => (await collectionDb(claimed.collectionId).lotCheckPhoto.count({ where: stillOurs(claimed) })) > 0,
  async running(only) {
    const rows = await instanceTaskDb("background_work").lotCheckPhoto.findMany({
      where: { ...UNDER_WAY, ...only },
      select: { id: true, collectionId: true },
    });
    return rows.map(({ id, collectionId }) => ({ job: id, collectionId }));
  },
  async putBack(tx, id) {
    const { count } = await tx.lotCheckPhoto.updateMany({ where: { id, ...UNDER_WAY }, data: { startedAt: null } });
    return count > 0;
  },
  async giveUp(tx, id) {
    const { count } = await tx.lotCheckPhoto.updateMany({
      where: { id, ...UNDER_WAY },
      data: { status: "failed", message: LOT_PHOTO_CUT_OFF_TEXT, finishedAt: new Date() },
    });
    return count > 0;
  },
  async run(claimed, held) {
    try {
      return await runLotPhotoRead(claimed, held);
    } catch (err) {
      logError(`[ai-lot-photo] read ${claimed.id} failed`, err);
      await endRead(claimed, { status: "failed", message: "The photo could not be read." }).catch(() => {});
      return { failedBy: err };
    }
  },
  queueDepth: () => instanceTaskDb("background_work").lotCheckPhoto.count({ where: WAITING }),
};

export const lotPhotoWorker = sharedQueue(lotPhotoQueue);

// ── What the screens and the assistant are shown ──────────────────────────────────────────────────

export interface LotCheckPhotoView {
  id: string;
  position: number;
  /** The stored picture, null once it was deleted. */
  photoId: string | null;
  /** Its sides in pixels, which the stamps' places are fractions of; 0 without a picture. */
  width: number;
  height: number;
  status: LotPhotoStatus;
  message: string | null;
}

export interface LotCheckStampView extends LotEntryAnswer {
  checkPhotoId: string;
  /** Its number on the photo, from 1. */
  position: number;
  /** Where on the photo, in fractions of its sides. */
  place: { x: number; y: number; width: number; height: number };
  /** What was read off the photo, in one line. */
  seen: string;
  postmark: string;
  stamp: LotStampLabel | null;
  /** The others it may be. */
  candidates: LotStampLabel[];
  /** Where its reason names stamps, those: each can be looked up on Colnect. */
  named: LotStampLabel[];
  chosenByHand: boolean;
  countedApart: boolean;
  leftOut: boolean;
}

export interface LotCheckView {
  id: string;
  createdAt: string;
  conditionId: string | null;
  purchaseId: string | null;
  /** A photo is still being read, so there is more to come. */
  reading: boolean;
  photos: LotCheckPhotoView[];
  stamps: LotCheckStampView[];
  counts: Record<LotGroup, number>;
  price: LotPriceAnswer;
}

const namedBy = (reason: LotReason | null): readonly string[] =>
  reason?.kind === "several" || reason?.kind === "variant" ? reason.stampIds : [];

const statusOf = (status: string): LotPhotoStatus => LOT_PHOTO_STATUSES.find((s) => s === status) ?? "failed";

/** One check as it stands now, or null when it is not this collection's. */
export async function getLotCheck(ownerId: string, collectionId: string, checkId: string): Promise<LotCheckView | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const check = await collectionDb(collectionId).lotCheck.findFirst({
    where: { id: checkId, collectionId },
    include: {
      photos: {
        orderBy: { position: "asc" },
        include: {
          photo: { select: { width: true, height: true } },
          stamps: { orderBy: { position: "asc" }, include: { candidates: { orderBy: { position: "asc" } } } },
        },
      },
    },
  });
  if (!check) return null;
  const rows = check.photos.flatMap((p) => p.stamps);
  const paths = rows.some((r) => r.stampId === null && r.area !== null) ? await areaPaths(collectionId) : [];
  const answer = await assessLot(ownerId, collectionId, {
    amount: check.amount?.toNumber() ?? null,
    currency: check.currency,
    conditionId: check.conditionId,
    entries: rows.map(
      (r): LotEntry => ({
        id: r.id,
        photoId: r.checkPhotoId,
        stampId: r.stampId,
        candidateIds: r.candidates.map((c) => c.stampId),
        postmark: POSTMARKS.find((p) => p === r.postmark) ?? "unclear",
        sure: r.sure,
        doubt: r.doubt,
        chosenByHand: r.chosenByHand,
        countedApart: r.countedApart,
        leftOut: r.leftOut,
        notCollected: r.stampId === null && r.area !== null && areaIdsNamed(r.area, paths).length === 0,
      })
    ),
  });
  return {
    id: check.id,
    createdAt: check.createdAt.toISOString(),
    conditionId: check.conditionId,
    purchaseId: check.purchaseId,
    reading: check.photos.some((p) => p.status === "reading"),
    photos: check.photos.map(({ id, position, photoId, photo, status, message }) => ({
      id,
      position,
      photoId,
      width: photo?.width ?? 0,
      height: photo?.height ?? 0,
      status: statusOf(status),
      message,
    })),
    counts: answer.counts,
    price: answer.price,
    stamps: rows.map((r, i) => ({
      ...answer.entries[i],
      checkPhotoId: r.checkPhotoId,
      position: r.position,
      place: { x: r.x, y: r.y, width: r.width, height: r.height },
      seen: readStampText(r),
      postmark: r.postmark,
      stamp: r.stampId === null ? null : (answer.stamps.get(r.stampId) ?? null),
      candidates: r.candidates.flatMap((c) => answer.stamps.get(c.stampId) ?? []),
      named: namedBy(answer.entries[i].reason).flatMap((id) => answer.stamps.get(id) ?? []),
      chosenByHand: r.chosenByHand,
      countedApart: r.countedApart,
      leftOut: r.leftOut,
    })),
  };
}

/** A checked lot as a purchase starts with it (#3817): its stamps noted and the price asked; `purchaseId` once it is
 *  one already. Null when it is not this collection's. */
export async function lotCheckToBuy(
  ownerId: string,
  collectionId: string,
  checkId: string
): Promise<{ currency: string; purchaseId: string | null; bought: CheckedLotBought } | null> {
  const check = await getLotCheck(ownerId, collectionId, checkId);
  if (!check) return null;
  const { currency, stamps } = boughtLot(check, PHONE_PURCHASE_STAMP_LIMIT);
  const bought = { checkId, price: check.price.asked, title: null, stampIds: stamps.map((s) => s.stampId) };
  return { currency, purchaseId: check.purchaseId, bought };
}

/** How far each photo of a check is, in one word a screen compares with what it has; null when the check is gone. */
export async function lotCheckProgressOf(ownerId: string, collectionId: string, checkId: string): Promise<string | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const photos = await collectionDb(collectionId).lotCheckPhoto.findMany({
    where: { checkId, collectionId },
    orderBy: { position: "asc" },
    select: { id: true, status: true },
  });
  if (photos.length === 0 && (await collectionDb(collectionId).lotCheck.count({ where: { id: checkId, collectionId } })) === 0) return null;
  return lotCheckProgress(photos.map(({ id, status }) => ({ id, status: statusOf(status) })));
}

export interface LotCheckSummary {
  id: string;
  createdAt: string;
  asked: string | null;
  currency: string;
  purchaseId: string | null;
  reading: boolean;
  photos: number;
  /** The first photo's stored picture. */
  photoId: string | null;
  stamps: number;
}

/** The collection's latest checks, newest first. */
export async function listLotChecks(ownerId: string, collectionId: string): Promise<LotCheckSummary[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const checks = await collectionDb(collectionId).lotCheck.findMany({
    where: { collectionId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_LOT_CHECKS_KEPT,
    include: { photos: { orderBy: { position: "asc" }, select: { photoId: true, status: true, _count: { select: { stamps: true } } } } },
  });
  return checks.map((c) => ({
    id: c.id,
    createdAt: c.createdAt.toISOString(),
    asked: c.amount?.toFixed(2) ?? null,
    currency: c.currency,
    purchaseId: c.purchaseId,
    reading: c.photos.some((p) => p.status === "reading"),
    photos: c.photos.length,
    photoId: c.photos[0]?.photoId ?? null,
    stamps: c.photos.reduce((sum, p) => sum + p._count.stamps, 0),
  }));
}
