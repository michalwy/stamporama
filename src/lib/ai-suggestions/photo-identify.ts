import "server-only";
import { Prisma } from "@/generated/prisma/client";
import sharp from "sharp";
import { PictureNeedsTooMuchMemoryError, withDecodeRoomFor } from "../photos/decode-room";
import { assertCollectionOwner } from "../collection-owner";
import type { DbTransaction } from "../db";
import { collectionDb, instanceTaskDb } from "../db-handles";
import { discardStagedUploads, readWorkPicture, stageWorkPicture } from "../photos";
import { kickQueue, type JobOutcome } from "../platform/jobs";
import { PRIORITY_OF } from "../platform/job-classes";
import { sharedQueue, type Asked, type SharedQueueSpec, type Taking } from "../platform/shared-queue";
import { getStampListItem } from "../shell/stamp-reads";
import { makeCatalogLabeller } from "../collection-search";
import { loadStampThumbs } from "../photos/stamp-thumbs";
import { OPEN_OFFER_STATES } from "../offer-rules";
import { getGoalMarks, type StampGoalMark } from "../collecting-goal-reads";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, recordAiUsage } from "./access";
import { readTile, type TileRead } from "./read-tile";
import { AI_TILE_EDGE } from "./shortlist-rules";
import { AI_BLOCKED_TEXT } from "./structured-call";
import { currentAiModelId } from "./models";
import { AI_PHOTO_WORKER } from "./queue";
import {
  MAX_PHOTO_READS_KEPT,
  MAX_PHOTO_READ_ATTEMPTS,
  PHOTO_CUT_OFF_TEXT,
  PHOTO_THUMB_EDGE,
  cleanPhotoHint,
  photoReadMessage,
  photoReadStatus,
  type PhotoReadStatus,
} from "./photo-identify-rules";
import { logError } from "../platform/server-log";

// **"What stamp is this?"** on the phone (#3267; ADR-0089 §13): a photo the collector takes is read
// by the tile read itself (`readTile`, a *loose* read — a picture, not a card-scan tile) into a
// shortlist to look at, with what the collection says of each stamp beside it: held or not, the
// goals' mark, the catalogue value and open offers — all read here, never sent. The read runs in the
// background and is kept (`ai_photo_read`), so the screen can follow it and a reload shows it again.
// The AI identifies nothing and writes nothing else.
//
// **The row is also the queue** (#3452; ADR-0094 §8): a read says `reading` from the press to its end,
// and `startedAt` tells one that waits from one being read. The picture as it is sent waits with it,
// staged like an unsaved upload, and is deleted when the read ends, when the read is deleted, or by the
// sweep of unsaved uploads.

export type StartPhotoReadResult = { ok: true; readId: string } | { ok: false; message: string };

/**
 * Start reading a photo. Refuses — sending nothing — when the switch, the key or the month's limit
 * says no, or the picture cannot be read. Otherwise stores the read as `reading` with its picture, and
 * answers its id at once: the photo worker reads it.
 */
export async function startPhotoRead(
  ownerId: string,
  collectionId: string,
  input: { bytes: Buffer; hint?: unknown }
): Promise<StartPhotoReadResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return { ok: false, message: AI_BLOCKED_TEXT[access.reason] };
  let sent: { data: Buffer; info: { width: number; height: number } };
  let thumbnail: Buffer;
  try {
    const image = sharp(input.bytes).rotate();
    // One after the other: each is a decode of its own.
    [sent, thumbnail] = await withDecodeRoomFor(input.bytes, async () => [
      await image
        .clone()
        .resize(AI_TILE_EDGE, AI_TILE_EDGE, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer({ resolveWithObject: true }),
      await image
        .clone()
        .resize(PHOTO_THUMB_EDGE, PHOTO_THUMB_EDGE, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer(),
    ]);
  } catch (err) {
    if (err instanceof PictureNeedsTooMuchMemoryError) return { ok: false, message: err.message };
    return { ok: false, message: "The photo could not be read." };
  }
  const hint = cleanPhotoHint(input.hint);
  const { width, height } = sent.info;
  const uploadId = await stageWorkPicture(collectionId, { bytes: sent.data, mime: "image/jpeg", width, height });
  const row = await collectionDb(collectionId).aiPhotoRead.create({
    data: { collectionId, hint, model: access.model, thumbnail: new Uint8Array(thumbnail), uploadId },
    select: { id: true },
  });
  kickQueue(AI_PHOTO_WORKER);
  await pruneOldReads(collectionId);
  return { ok: true, readId: row.id };
}

/** Keep the collection's latest reads only: a fair's afternoon, not an archive. */
async function pruneOldReads(collectionId: string): Promise<void> {
  const old = await collectionDb(collectionId).aiPhotoRead.findMany({
    where: { collectionId },
    orderBy: { createdAt: "desc" },
    skip: MAX_PHOTO_READS_KEPT,
    select: { id: true, uploadId: true },
  });
  if (old.length === 0) return;
  await discardStagedUploads(collectionId, old.flatMap((r) => r.uploadId ?? []));
  await collectionDb(collectionId).aiPhotoRead.deleteMany({ where: { id: { in: old.map((r) => r.id) } } });
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────────────

/** A read this process has claimed. While the row says the same `startedAt`, it is still this one's. */
export interface ClaimedPhotoRead {
  id: string;
  collectionId: string;
  uploadId: string;
  hint: string | null;
  model: string | null;
  attempts: number;
  startedAt: Date;
}

const stillOurs = ({ id, startedAt }: ClaimedPhotoRead) => ({ id, status: "reading", startedAt });

/** Reads that wait: a picture is there and nobody is at it. */
const WAITING = { status: "reading", startedAt: null, uploadId: { not: null } } as const;

/** Reads somebody is at. One begun before the queue (its row has no picture) is left as it is: the screen
 *  shows it failed. */
const UNDER_WAY = { status: "reading", startedAt: { not: null }, uploadId: { not: null } } as const;

/** Take the collection's read that has waited longest. */
async function takeNext(tx: DbTransaction, collectionId: string, { now }: Taking): Promise<(ClaimedPhotoRead & Asked) | null> {
  for (;;) {
    const next = await tx.aiPhotoRead.findFirst({
      where: { ...WAITING, collectionId },
      orderBy: { createdAt: "asc" },
      select: { id: true, collectionId: true, uploadId: true, hint: true, model: true, attempts: true, createdAt: true },
    });
    if (!next?.uploadId) return null;
    const won = await tx.aiPhotoRead.updateMany({
      where: { id: next.id, ...WAITING },
      data: { startedAt: now, attempts: { increment: 1 } },
    });
    if (won.count === 1) {
      const { createdAt: queuedAt, ...read } = next;
      return { ...read, uploadId: next.uploadId, attempts: next.attempts + 1, startedAt: now, queuedAt };
    }
  }
}

/** End a read while it is still this process's, and let its picture go. */
async function endPhotoRead(
  claimed: ClaimedPhotoRead,
  data: { status: "done" | "no_answer" | "failed"; message: string | null; readout?: string | null; costMicroUsd?: number },
  candidates: readonly { stampId: string; rank: number; likelihood: string; reason: string }[] = []
): Promise<void> {
  const ours = await collectionDb(claimed.collectionId).$transaction(async (tx) => {
    const { count } = await tx.aiPhotoRead.updateMany({ where: stillOurs(claimed), data: { ...data, finishedAt: new Date() } });
    if (count === 0) return false;
    await tx.aiPhotoReadCandidate.createMany({
      data: candidates.map((r) => ({ readId: claimed.id, stampId: r.stampId, rank: r.rank, likelihood: r.likelihood, reason: r.reason })),
      skipDuplicates: true,
    });
    return true;
  });
  if (!ours) return;
  await discardStagedUploads(claimed.collectionId, [claimed.uploadId]).catch((err) =>
    logError(`[ai-photo-read] deleting the picture of read ${claimed.id} failed; the sweep does it`, err)
  );
}

/**
 * Read one claimed photo and record what came of it. The switch, the key and the month's limit are
 * asked again: the press was earlier, and perhaps another process's.
 *
 * A read cut off in the middle is read again from the start, as a tile's is (#3450). An answer to a
 * single request goes to the connection that asked and nowhere else, so what a lost one said cannot be
 * looked up; {@link MAX_PHOTO_READ_ATTEMPTS} bounds what that may cost.
 */
export async function runPhotoRead(claimed: ClaimedPhotoRead, held: () => boolean): Promise<JobOutcome> {
  if (claimed.attempts > MAX_PHOTO_READ_ATTEMPTS) {
    await endPhotoRead(claimed, { status: "failed", message: PHOTO_CUT_OFF_TEXT });
    return { failed: "The read was cut off every time." };
  }
  const { collectionId } = claimed;
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return endPhotoRead(claimed, { status: "failed", message: AI_BLOCKED_TEXT[access.reason] });
  const model = currentAiModelId(claimed.model ?? "") ?? access.model;
  const started = Date.now();
  let read: TileRead;
  let takenOver = false;
  try {
    const { ownerId } = await collectionDb(collectionId).collection.findUniqueOrThrow({ where: { id: collectionId }, select: { ownerId: true } });
    const picture = await readWorkPicture(collectionId, claimed.uploadId);
    read = await readTile({
      client: access.client,
      model,
      context: { ownerId, collectionId },
      picture: { mimeType: picture.mime, data: picture.bytes.toString("base64") },
      ruledOut: new Set(),
      hint: claimed.hint,
      // Before every paid request.
      goOn: async () =>
        !(takenOver = !held() || (await collectionDb(collectionId).aiPhotoRead.count({ where: stillOurs(claimed) }).catch(() => 1)) === 0),
    });
  } catch (err) {
    logError(`[ai-photo-read] read ${claimed.id} could not start`, err);
    await endPhotoRead(claimed, { status: "failed", message: "The photo could not be read." });
    return { failed: err instanceof Error ? err.message : String(err) };
  }
  const { result, costMicroUsd } = read;
  if (read.turns > 0) {
    await recordAiUsage(collectionId, {
      purpose: "phone",
      model,
      usage: read.usage,
      costMicroUsd,
      turns: read.turns,
      durationMs: Date.now() - started,
    });
  }
  if (takenOver) return;
  if (result.kind === "error") {
    const failure = await noteAiFailure(collectionId, result.error);
    await endPhotoRead(claimed, { status: "failed", message: failure.message, costMicroUsd });
    return { failed: failure.message };
  }
  await noteAiKeyWorked(collectionId);
  if (result.kind === "no_answer") {
    return endPhotoRead(claimed, { status: "no_answer", message: photoReadMessage(result.why), costMicroUsd });
  }
  await endPhotoRead(
    claimed,
    {
      status: "done",
      readout: result.readout || null,
      message: result.rows.length === 0 ? "Nothing in your catalogue fits." : null,
      costMicroUsd,
    },
    result.rows
  );
}

const POLL_INTERVAL_MS = 3_000;
/** Side by side: somebody stands with the stamp in hand, and a read is mostly waiting on the provider. */
const CONCURRENCY = 4;

/** The worker's queue (ADR-0018). A press wakes it, so the poll is only for a wake that was lost. As many
 *  at a time in one collection, in all processes together, as in one process: its key is never asked more
 *  at once. */
export const photoReadQueue: SharedQueueSpec<ClaimedPhotoRead> = {
  id: AI_PHOTO_WORKER,
  tag: "ai-photo-read",
  pollEveryMs: POLL_INTERVAL_MS,
  classes: ["interactive"],
  slots: { any: CONCURRENCY },
  lane: { any: CONCURRENCY },
  async waiting(only) {
    const rows = await instanceTaskDb("background_work").aiPhotoRead.groupBy({
      by: ["collectionId"],
      where: { ...WAITING, ...only },
      _count: { _all: true },
      _min: { createdAt: true },
    });
    return rows.map(({ collectionId, _count, _min }) => ({
      collectionId,
      class: "interactive",
      jobs: _count._all,
      since: _min.createdAt!,
    }));
  },
  standing: () => Prisma.sql`
    SELECT "collectionId", "id", ${PRIORITY_OF.interactive}::int AS "priority", 0 AS "behind", "createdAt" AS "turn",
           "createdAt" AS "queuedAt", "createdAt" AS "since", "attempts", false AS "later", NULL::timestamp AS "until"
    FROM "ai_photo_read" WHERE "status" = 'reading' AND "startedAt" IS NULL AND "uploadId" IS NOT NULL`,
  take: takeNext,
  idOf: ({ id }) => id,
  goesOn: async (claimed) => (await collectionDb(claimed.collectionId).aiPhotoRead.count({ where: stillOurs(claimed) })) > 0,
  async running(only) {
    const rows = await instanceTaskDb("background_work").aiPhotoRead.findMany({
      where: { ...UNDER_WAY, ...only },
      select: { id: true, collectionId: true },
    });
    return rows.map(({ id, collectionId }) => ({ job: id, collectionId }));
  },
  async putBack(tx, id) {
    const { count } = await tx.aiPhotoRead.updateMany({ where: { id, ...UNDER_WAY }, data: { startedAt: null } });
    return count > 0;
  },
  // The picture stays for the sweep of unsaved uploads.
  async giveUp(tx, id) {
    const { count } = await tx.aiPhotoRead.updateMany({
      where: { id, ...UNDER_WAY },
      data: { status: "failed", message: PHOTO_CUT_OFF_TEXT, finishedAt: new Date() },
    });
    return count > 0;
  },
  async run(claimed, held) {
    try {
      return await runPhotoRead(claimed, held);
    } catch (err) {
      logError(`[ai-photo-read] read ${claimed.id} failed`, err);
      await endPhotoRead(claimed, { status: "failed", message: "The photo could not be read." }).catch(() => {});
      return { failed: err instanceof Error ? err.message : String(err) };
    }
  },
  queueDepth: () => instanceTaskDb("background_work").aiPhotoRead.count({ where: WAITING }),
};

export const photoReadWorker = sharedQueue(photoReadQueue);

// ── What the screen shows ─────────────────────────────────────────────────────────────────────────

export interface PhotoReadOffer {
  offerId: string;
  platform: string;
  price: string;
  currency: string;
  state: string;
}

export interface PhotoReadRow {
  stampId: string;
  rank: number;
  likelihood: string;
  reason: string;
  title: string;
  numbers: string;
  place: string;
  photoId: string | null;
  held: string;
  isHeld: boolean;
  goalMarks: StampGoalMark[];
  /** The main catalogue value as the stamp page shows it, or null. */
  catalogueValue: { amount: string; currency: string } | null;
  offers: PhotoReadOffer[];
}

export interface PhotoReadView {
  id: string;
  status: PhotoReadStatus;
  readout: string | null;
  message: string | null;
  hint: string | null;
  createdAt: string;
  rows: PhotoReadRow[];
}

/** One read as the screen shows it, or null when it is not this collection's. */
export async function getPhotoRead(ownerId: string, collectionId: string, readId: string, now = new Date()): Promise<PhotoReadView | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const read = await collectionDb(collectionId).aiPhotoRead.findFirst({
    where: { id: readId, collectionId },
    select: {
      id: true,
      status: true,
      readout: true,
      message: true,
      hint: true,
      createdAt: true,
      uploadId: true,
      candidates: { orderBy: { rank: "asc" }, select: { stampId: true, rank: true, likelihood: true, reason: true } },
    },
  });
  if (!read) return null;
  const status = photoReadStatus(read, now);
  return {
    id: read.id,
    status,
    readout: read.readout,
    message: status === "failed" && read.status === "reading" ? PHOTO_CUT_OFF_TEXT : read.message,
    hint: read.hint,
    createdAt: read.createdAt.toISOString(),
    rows: await describeCandidates(ownerId, collectionId, read.candidates),
  };
}

/** The collection's latest reads, newest first, for the screen's *Earlier* list. */
export async function listPhotoReads(
  ownerId: string,
  collectionId: string,
  now = new Date()
): Promise<{ id: string; status: PhotoReadStatus; readout: string | null; createdAt: string }[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).aiPhotoRead.findMany({
    where: { collectionId },
    orderBy: { createdAt: "desc" },
    take: MAX_PHOTO_READS_KEPT,
    select: { id: true, status: true, readout: true, createdAt: true, uploadId: true },
  });
  return rows.map((r) => ({
    id: r.id,
    status: photoReadStatus(r, now),
    readout: r.readout,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** The photo's thumbnail, or null. */
export async function getPhotoReadThumbnail(ownerId: string, collectionId: string, readId: string): Promise<Buffer | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await collectionDb(collectionId).aiPhotoRead.findFirst({ where: { id: readId, collectionId }, select: { thumbnail: true } });
  return row?.thumbnail ? Buffer.from(row.thumbnail) : null;
}

/** Each shortlisted stamp with what the collection says of it — the desk's own reads. */
async function describeCandidates(
  ownerId: string,
  collectionId: string,
  candidates: readonly { stampId: string; rank: number; likelihood: string; reason: string }[]
): Promise<PhotoReadRow[]> {
  if (candidates.length === 0) return [];
  const ids = candidates.map((c) => c.stampId);
  const [vendors, thumbs, goals, offers] = await Promise.all([
    collectionDb(collectionId).catalogVendor.findMany({ where: { collectionId }, select: { id: true, abbreviation: true } }),
    loadStampThumbs(collectionId, ids),
    getGoalMarks(ownerId, collectionId, ids).then((marks) => marks.byStamp),
    collectionDb(collectionId).offer.findMany({
      where: {
        collectionId,
        state: { in: [...OPEN_OFFER_STATES] },
        sets: { some: { items: { some: { item: { stampId: { in: ids } } } } } },
      },
      orderBy: { offerNo: "asc" },
      select: {
        id: true,
        price: true,
        currency: true,
        state: true,
        platform: { select: { name: true } },
        sets: { select: { items: { select: { item: { select: { stampId: true } } } } } },
      },
    }),
  ]);
  const labeller = await makeCatalogLabeller(collectionId, vendors);
  const rows: PhotoReadRow[] = [];
  for (const c of candidates) {
    let stamp;
    try {
      stamp = await getStampListItem(ownerId, collectionId, c.stampId);
    } catch {
      continue; // gone since the read
    }
    const issue = stamp.issues[0] ?? null;
    const numbers = labeller.labelFor(stamp.areaId, issue?.issueId ?? null, stamp.catalogNumbers).map((n) => n.label);
    const held: string[] = [stamp.copies.total > 0 ? `${stamp.copies.total} held` : "Not held"];
    if (stamp.variantCopies.total > 0) held.push(`${stamp.variantCopies.total} under its variants`);
    rows.push({
      stampId: c.stampId,
      rank: c.rank,
      likelihood: c.likelihood,
      reason: c.reason,
      title: stamp.name ?? numbers[0] ?? `Stamp #${stamp.stampNo}`,
      numbers: [...numbers, `#${stamp.stampNo}`].join(" · "),
      place: [issue?.issueYear ?? stamp.issuedYear, issue?.issueName].filter(Boolean).join(", "),
      photoId: thumbs.get(c.stampId) ?? null,
      held: held.join(" · "),
      isHeld: stamp.copies.total > 0 || stamp.variantCopies.total > 0,
      goalMarks: goals[c.stampId] ?? [],
      catalogueValue: stamp.mainCatalogPrice
        ? { amount: stamp.mainCatalogPrice.amount, currency: stamp.mainCatalogPrice.currency }
        : null,
      offers: offers
        .filter((o) => o.sets.some((s) => s.items.some((i) => i.item.stampId === c.stampId)))
        .map((o) => ({
          offerId: o.id,
          platform: o.platform.name,
          price: o.price.toFixed(2),
          currency: o.currency,
          state: o.state,
        })),
    });
  }
  return rows;
}
