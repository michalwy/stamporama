import "server-only";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { getActiveStorage, getStorage } from "./storage";
import { PictureNeedsTooMuchMemoryError, withDecodeRoom } from "./photos/decode-room";
import { withoutHiddenData } from "./photos/hidden-data";
import { MAX_UPLOAD_BYTES, THUMB_MAX_EDGE } from "./photos/process";
import {
  MAX_ATTACHMENTS_PER_ENTRY,
  UNSUPPORTED_ATTACHMENT_MESSAGE,
  attachmentExtension,
  attachmentKind,
  attachmentTooLargeMessage,
  cleanAttachmentName,
  sniffAttachment,
  tooManyAttachmentsMessage,
  type ConversationAttachmentKind,
  type ConversationAttachmentType,
} from "./conversation-attachment-rules";
import { logWarning } from "./platform/server-log";

// Attachments on conversation log entries (#2150, ADR-0073 §7): the files a buyer's message came
// with — a payment confirmation, a photo of a damaged stamp, a certificate — kept with the entry.
// One module for every writer: the card's upload route and removal action, and the agent API.
//
// **A PDF is kept as it came, a picture without its hidden data** (#3800): where and when it was
// taken goes, the picture itself is never re-encoded (`photos/hidden-data.ts`). The bytes are under
// `<collectionId>/conversation/<uuid>/`; a picture also gets a WebP thumbnail for the card. What a
// file is comes from its bytes (`sniffAttachment`), never from its name.
//
// **Written before the rows, deleted after them.** The bytes go up first and the rows are created in
// one transaction after, so a row never names a file that is not there; a failure removes what was
// written. A delete drops the rows first and the bytes after, best-effort — a failure leaves an
// orphan file, never a row pointing at nothing. **The cascade from an entry or a contact drops rows
// only**, so every path that deletes an entry reads {@link conversationAttachmentRefs} first and
// hands them to {@link deleteConversationAttachmentBytes} once the delete went through.

/** Thrown for a file or a removal the caller has to change something about. */
export class ConversationAttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversationAttachmentError";
  }
}

/** An attachment as every reader is told it. */
export interface ConversationAttachmentData {
  id: string;
  fileName: string;
  kind: ConversationAttachmentKind;
  contentType: string;
  sizeBytes: number;
  /** Whether a thumbnail was made — a picture's is; a PDF has none. */
  hasThumb: boolean;
  widthPx: number | null;
  heightPx: number | null;
  createdAt: string;
}

export const ATTACHMENT_SELECT = {
  id: true,
  fileName: true,
  contentType: true,
  sizeBytes: true,
  thumbKey: true,
  widthPx: true,
  heightPx: true,
  createdAt: true,
} as const satisfies Prisma.ConversationAttachmentSelect;

/** Oldest first: the order they were attached in. */
export const ATTACHMENT_ORDER: Prisma.ConversationAttachmentOrderByWithRelationInput[] = [
  { createdAt: "asc" },
  { id: "asc" },
];

type AttachmentRow = Prisma.ConversationAttachmentGetPayload<{ select: typeof ATTACHMENT_SELECT }>;

export function toAttachmentData(row: AttachmentRow): ConversationAttachmentData {
  return {
    id: row.id,
    fileName: row.fileName,
    kind: attachmentKind(row.contentType),
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    hasThumb: row.thumbKey !== null,
    widthPx: row.widthPx,
    heightPx: row.heightPx,
    createdAt: row.createdAt.toISOString(),
  };
}

/** One file as a writer hands it over. */
export interface ConversationAttachmentInput {
  name: string;
  bytes: Buffer;
}

/** A file checked and read, ready to store. */
interface PreparedAttachment {
  fileName: string;
  contentType: ConversationAttachmentType;
  bytes: Buffer;
  thumb: Buffer | null;
  widthPx: number | null;
  heightPx: number | null;
}

/**
 * The most pixels a picture attached here may decode to (#3342): 2^26, about 67 megapixels — a
 * 50-megapixel phone photo passes, a picture built to decode to gigabytes does not. These files come
 * from a conversation, a sale, or a report a signed-out visitor sent, so `sharp`'s own default (about
 * 268 megapixels) is too generous for them.
 */
export const ATTACHMENT_MAX_INPUT_PIXELS = 2 ** 26;

/**
 * Check one file: its size, what its bytes are, and — for a picture — that it can be read, taking its
 * hidden data out and making its thumbnail. Throws {@link ConversationAttachmentError} with the
 * sentence saying why it is refused. A sale's files and a feedback report's pictures come this way too.
 */
export async function prepareConversationAttachment(input: ConversationAttachmentInput): Promise<PreparedAttachment> {
  const type = sniffAttachment(input.bytes);
  const shownName = input.name.trim() || "The file";
  if (input.bytes.length === 0) throw new ConversationAttachmentError(`"${shownName}" is empty.`);
  if (input.bytes.length > MAX_UPLOAD_BYTES) {
    throw new ConversationAttachmentError(attachmentTooLargeMessage(shownName, input.bytes.length, MAX_UPLOAD_BYTES));
  }
  if (!type) throw new ConversationAttachmentError(`"${shownName}": ${UNSUPPORTED_ATTACHMENT_MESSAGE}`);
  const fileName = cleanAttachmentName(input.name, type);
  if (type === "application/pdf") {
    return { fileName, contentType: type, bytes: input.bytes, thumb: null, widthPx: null, heightPx: null };
  }
  try {
    const meta = await sharp(input.bytes, { limitInputPixels: ATTACHMENT_MAX_INPUT_PIXELS }).metadata();
    const bytes = withoutHiddenData(input.bytes, type, meta.orientation);
    // Made from the bytes that are stored, so a file is only kept once it was read as it will be.
    // `rotate()` with no angle turns by the EXIF orientation, so a phone's photo thumbnails upright;
    // the stored picture keeps that one tag and a browser honours it when it is opened.
    const { data, info } = await withDecodeRoom(meta, () =>
      sharp(bytes, { failOn: "error", limitInputPixels: ATTACHMENT_MAX_INPUT_PIXELS })
        .rotate()
        .resize(THUMB_MAX_EDGE, THUMB_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
        .webp()
        .toBuffer({ resolveWithObject: true })
    );
    const turned = (meta.orientation ?? 1) >= 5;
    const width = meta.width ?? info.width;
    const height = meta.height ?? info.height;
    return {
      fileName,
      contentType: type,
      bytes,
      thumb: data,
      widthPx: turned ? height : width,
      heightPx: turned ? width : height,
    };
  } catch (err) {
    if (err instanceof PictureNeedsTooMuchMemoryError) {
      throw new ConversationAttachmentError(`"${fileName}": ${err.message}`);
    }
    throw new ConversationAttachmentError(`"${fileName}" could not be read as a picture.`);
  }
}

function attachmentPrefix(collectionId: string): string {
  return `${collectionId}/conversation/${randomUUID()}`;
}

/**
 * Attach files to an entry in a collection the caller owns, all or none. Answers the new
 * attachments in the order given. `addedAt` is for files sent beside others (`attachmentChosenAt`); now, without
 * it.
 */
export async function addConversationAttachments(
  ownerId: string,
  collectionId: string,
  entryId: string,
  inputs: readonly ConversationAttachmentInput[],
  addedAt: Date | null = null
): Promise<ConversationAttachmentData[]> {
  if (inputs.length === 0) return [];
  const entry = await collectionDb(collectionId).conversationEntry.findFirst({
    where: { id: entryId, collectionId, collection: { ownerId } },
    select: { _count: { select: { attachments: true } } },
  });
  if (!entry) throw new ConversationAttachmentError("That conversation entry is not in this collection any more.");
  if (entry._count.attachments + inputs.length > MAX_ATTACHMENTS_PER_ENTRY) {
    throw new ConversationAttachmentError(tooManyAttachmentsMessage(entry._count.attachments, inputs.length));
  }
  const prepared: PreparedAttachment[] = [];
  for (const input of inputs) prepared.push(await prepareConversationAttachment(input));

  const storage = getActiveStorage();
  const written: string[] = [];
  try {
    const rows: Prisma.ConversationAttachmentUncheckedCreateInput[] = [];
    for (const file of prepared) {
      const prefix = attachmentPrefix(collectionId);
      const storageKey = `${prefix}/original.${attachmentExtension(file.contentType)}`;
      await storage.put(storageKey, file.bytes, file.contentType, "delivery");
      written.push(storageKey);
      let thumbKey: string | null = null;
      if (file.thumb) {
        thumbKey = `${prefix}/thumb.webp`;
        await storage.put(thumbKey, file.thumb, "image/webp", "delivery");
        written.push(thumbKey);
      }
      rows.push({
        collectionId,
        entryId,
        fileName: file.fileName,
        contentType: file.contentType,
        sizeBytes: file.bytes.length,
        storageBackend: storage.backend,
        storageKey,
        thumbKey,
        widthPx: file.widthPx,
        heightPx: file.heightPx,
        ...(addedAt && { createdAt: new Date(addedAt.getTime() + rows.length) }),
      });
    }
    const created = await collectionDb(collectionId).$transaction(async (tx) => {
      // Counted again with the entry held: files sent side by side (#3725) all pass the count above.
      await tx.$queryRaw`SELECT "id" FROM "conversation_entry" WHERE "id" = ${entryId} FOR UPDATE`;
      const held = await tx.conversationAttachment.count({ where: { collectionId, entryId } });
      if (held + rows.length > MAX_ATTACHMENTS_PER_ENTRY) {
        throw new ConversationAttachmentError(tooManyAttachmentsMessage(held, rows.length));
      }
      const added = [];
      for (const data of rows) added.push(await tx.conversationAttachment.create({ data, select: ATTACHMENT_SELECT }));
      return added;
    });
    return created.map(toAttachmentData);
  } catch (err) {
    await Promise.all(written.map((key) => storage.delete(key).catch(() => undefined)));
    throw err;
  }
}

/** Where an attachment's bytes are — read before its rows go, deleted after. */
export interface ConversationAttachmentRef {
  storageBackend: string;
  storageKey: string;
  thumbKey: string | null;
}

const REF_SELECT = { storageBackend: true, storageKey: true, thumbKey: true } as const;

/** The bytes of every attachment the collection's rows matching `where` hold. */
export async function conversationAttachmentRefs(
  collectionId: string,
  where: Prisma.ConversationAttachmentWhereInput
): Promise<ConversationAttachmentRef[]> {
  return collectionDb(collectionId).conversationAttachment.findMany({
    where: { AND: [{ collectionId }, where] },
    select: REF_SELECT,
  });
}

/** Delete the bytes {@link conversationAttachmentRefs} read, best-effort: a failure is logged and
 *  leaves an orphan file, never a refusal of the delete that already went through. */
export async function deleteConversationAttachmentBytes(refs: readonly ConversationAttachmentRef[]): Promise<void> {
  await Promise.all(
    refs.flatMap((ref) =>
      [ref.storageKey, ref.thumbKey].flatMap((key) =>
        key
          ? [
              getStorage(ref.storageBackend)
                .delete(key)
                .catch((err: unknown) => logWarning(`[conversation-attachments] could not delete ${key}`, err)),
            ]
          : []
      )
    )
  );
}

/** Remove one attachment and its file. Answers the entry it was on. */
export async function removeConversationAttachment(
  ownerId: string,
  collectionId: string,
  attachmentId: string
): Promise<{ entryId: string }> {
  const row = await collectionDb(collectionId).conversationAttachment.findFirst({
    where: { id: attachmentId, collectionId, collection: { ownerId } },
    select: { entryId: true, ...REF_SELECT },
  });
  if (!row) throw new ConversationAttachmentError("That attachment is not in this collection any more.");
  await collectionDb(collectionId).conversationAttachment.delete({ where: { id: attachmentId, collectionId } });
  await deleteConversationAttachmentBytes([row]);
  return { entryId: row.entryId };
}

/** One attachment for serving, scoped by its collection and that collection's owner, so an id cannot
 *  be read through another collection or by another account (#2742). */
export async function getConversationAttachmentForServing(
  ownerId: string,
  collectionId: string,
  attachmentId: string
): Promise<{ fileName: string; contentType: string; storageBackend: string; storageKey: string; thumbKey: string | null } | null> {
  return collectionDb(collectionId).conversationAttachment.findFirst({
    where: { id: attachmentId, collectionId, collection: { ownerId } },
    select: { fileName: true, contentType: true, ...REF_SELECT },
  });
}

/** One attachment of an entry in `collectionId`, or null. */
export async function getConversationAttachment(
  ownerId: string,
  collectionId: string,
  attachmentId: string
): Promise<(ConversationAttachmentData & { entryId: string }) | null> {
  const row = await collectionDb(collectionId).conversationAttachment.findFirst({
    where: { id: attachmentId, collectionId, collection: { ownerId } },
    select: { ...ATTACHMENT_SELECT, entryId: true },
  });
  return row ? { ...toAttachmentData(row), entryId: row.entryId } : null;
}
