import "server-only";
import sharp from "sharp";
import { prisma } from "../db";
import { getStampListItem } from "../stamps";
import { makeCatalogLabeller } from "../collection-search";
import { getPhoneGoalMarks } from "../phone-goals";
import { loadPhoneStampThumbs } from "../phone-stamp-thumbs";
import { OPEN_OFFER_STATES } from "../offer-rules";
import type { StampGoalMark } from "../collecting-goal-reads";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, recordAiUsage } from "./access";
import { readTile, type TileRead } from "./read-tile";
import { AI_TILE_EDGE } from "./shortlist-rules";
import { AI_BLOCKED_TEXT } from "./structured-call";
import {
  MAX_PHOTO_READS_KEPT,
  PHOTO_THUMB_EDGE,
  cleanPhotoHint,
  photoReadMessage,
  photoReadStatus,
  type PhotoReadStatus,
} from "./photo-identify-rules";

// **"What stamp is this?"** on the phone (#3267; ADR-0089 §13): a photo the collector takes is read
// by the tile read itself (`readTile`, a *loose* read — a picture, not a card-scan tile) into a
// shortlist to look at, with what the collection says of each stamp beside it: held or not, the
// goals' mark, the catalogue value and open offers — all read here, never sent. The read runs in the
// background and is kept (`ai_photo_read`), so the screen can follow it and a reload shows it again.
// The AI identifies nothing and writes nothing else.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const owned = await prisma.collection.findFirst({ where: { id: collectionId, ownerId }, select: { id: true } });
  if (!owned) throw new Error("Collection not found.");
}

export type StartPhotoReadResult = { ok: true; readId: string } | { ok: false; message: string };

/**
 * Start reading a photo. Refuses — sending nothing — when the switch, the key or the month's limit
 * says no, or the picture cannot be read. Otherwise stores the read as `reading`, answers its id at
 * once, and reads in the background.
 */
export async function startPhotoRead(
  ownerId: string,
  collectionId: string,
  input: { bytes: Buffer; hint?: unknown }
): Promise<StartPhotoReadResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return { ok: false, message: AI_BLOCKED_TEXT[access.reason] };
  let sent: Buffer;
  let thumbnail: Buffer;
  try {
    const image = sharp(input.bytes).rotate();
    sent = await image
      .clone()
      .resize(AI_TILE_EDGE, AI_TILE_EDGE, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    thumbnail = await image
      .clone()
      .resize(PHOTO_THUMB_EDGE, PHOTO_THUMB_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    return { ok: false, message: "The photo could not be read." };
  }
  const hint = cleanPhotoHint(input.hint);
  const row = await prisma.aiPhotoRead.create({
    data: { collectionId, hint, model: access.model, thumbnail: new Uint8Array(thumbnail) },
    select: { id: true },
  });
  await pruneOldReads(collectionId);
  void runPhotoRead(row.id, { ownerId, collectionId }, access, sent.toString("base64"), hint).catch((err) =>
    console.error(`[ai-photo-read] read ${row.id} failed`, err)
  );
  return { ok: true, readId: row.id };
}

/** Keep the collection's latest reads only: a fair's afternoon, not an archive. */
async function pruneOldReads(collectionId: string): Promise<void> {
  const old = await prisma.aiPhotoRead.findMany({
    where: { collectionId },
    orderBy: { createdAt: "desc" },
    skip: MAX_PHOTO_READS_KEPT,
    select: { id: true },
  });
  if (old.length > 0) await prisma.aiPhotoRead.deleteMany({ where: { id: { in: old.map((r) => r.id) } } });
}

/** Read and record. Exported for the tests, which await it instead of the background. */
export async function runPhotoRead(
  readId: string,
  context: { ownerId: string; collectionId: string },
  access: Extract<Awaited<ReturnType<typeof openAiAccess>>, { ok: true }>,
  data: string,
  hint: string | null
): Promise<void> {
  const started = Date.now();
  let read: TileRead;
  try {
    read = await readTile({
      client: access.client,
      model: access.model,
      context,
      picture: { mimeType: "image/jpeg", data },
      ruledOut: new Set(),
      hint,
    });
  } catch (err) {
    console.error(`[ai-photo-read] read ${readId} could not start`, err);
    await prisma.aiPhotoRead.update({
      where: { id: readId },
      data: { status: "failed", message: "The photo could not be read.", finishedAt: new Date() },
    });
    return;
  }
  if (read.turns > 0) {
    await recordAiUsage(context.collectionId, {
      purpose: "phone",
      model: access.model,
      usage: read.usage,
      costMicroUsd: read.costMicroUsd,
      turns: read.turns,
      durationMs: Date.now() - started,
    });
  }
  const result = read.result;
  if (result.kind === "error") {
    const failure = await noteAiFailure(context.collectionId, result.error);
    await prisma.aiPhotoRead.update({
      where: { id: readId },
      data: { status: "failed", message: failure.message, costMicroUsd: read.costMicroUsd, finishedAt: new Date() },
    });
    return;
  }
  await noteAiKeyWorked(context.collectionId);
  if (result.kind === "no_answer") {
    await prisma.aiPhotoRead.update({
      where: { id: readId },
      data: { status: "no_answer", message: photoReadMessage(result.why), costMicroUsd: read.costMicroUsd, finishedAt: new Date() },
    });
    return;
  }
  await prisma.$transaction([
    prisma.aiPhotoReadCandidate.createMany({
      data: result.rows.map((r) => ({ readId, stampId: r.stampId, rank: r.rank, likelihood: r.likelihood, reason: r.reason })),
      skipDuplicates: true,
    }),
    prisma.aiPhotoRead.update({
      where: { id: readId },
      data: {
        status: "done",
        readout: result.readout || null,
        message: result.rows.length === 0 ? "Nothing in your catalogue fits." : null,
        costMicroUsd: read.costMicroUsd,
        finishedAt: new Date(),
      },
    }),
  ]);
}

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
  const read = await prisma.aiPhotoRead.findFirst({
    where: { id: readId, collectionId },
    select: {
      id: true,
      status: true,
      readout: true,
      message: true,
      hint: true,
      createdAt: true,
      candidates: { orderBy: { rank: "asc" }, select: { stampId: true, rank: true, likelihood: true, reason: true } },
    },
  });
  if (!read) return null;
  const status = photoReadStatus(read.status, read.createdAt, now);
  return {
    id: read.id,
    status,
    readout: read.readout,
    message: status === "failed" && read.status === "reading" ? "The read did not finish. Try again." : read.message,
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
  const rows = await prisma.aiPhotoRead.findMany({
    where: { collectionId },
    orderBy: { createdAt: "desc" },
    take: MAX_PHOTO_READS_KEPT,
    select: { id: true, status: true, readout: true, createdAt: true },
  });
  return rows.map((r) => ({
    id: r.id,
    status: photoReadStatus(r.status, r.createdAt, now),
    readout: r.readout,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** The photo's thumbnail, or null. */
export async function getPhotoReadThumbnail(ownerId: string, collectionId: string, readId: string): Promise<Buffer | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await prisma.aiPhotoRead.findFirst({ where: { id: readId, collectionId }, select: { thumbnail: true } });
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
    prisma.catalogVendor.findMany({ where: { collectionId }, select: { id: true, abbreviation: true } }),
    loadPhoneStampThumbs(collectionId, ids),
    getPhoneGoalMarks(ownerId, collectionId, ids),
    prisma.offer.findMany({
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
      stamp = await getStampListItem(ownerId, c.stampId);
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
