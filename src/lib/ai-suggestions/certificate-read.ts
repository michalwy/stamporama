import "server-only";
import sharp from "sharp";
import { PictureNeedsTooMuchMemoryError, withDecodeRoomFor } from "../photos/decode-room";
import { collectionDb } from "../db-handles";
import { updateItem } from "../holdings/copies";
import {
  CERTIFICATE_PHOTO_EDGE,
  CERTIFICATE_SCHEMA,
  CERTIFICATE_SYSTEM_PROMPT,
  MAX_CERTIFICATE_BYTES,
  acceptedChanges,
  certificateFileKind,
  imageRequestText,
  pdfRequestText,
  proposalIsEmpty,
  proposalOf,
  readCitedAnswer,
  type CertificateField,
  type CertificateProposal,
  type CertificateStatusOption,
  type RawCertificateAnswer,
} from "./certificate-read-rules";
import { callCited, callStructured } from "./structured-call";
import { NotFoundError } from "../platform/not-found";

// **Read certificate** (#3270; ADR-0089 §14). The file the collector picks is read once and thrown
// away: a photo goes as one scaled image with a schema-forced answer, a PDF as a document with
// citations and a five-line answer, and the certificate dictionary's names go with either. What
// comes back is a proposal only; {@link acceptCertificateRead} writes the fields the collector
// ticked, through the ordinary copy update.

export type CertificateReadResult =
  | { ok: true; proposal: CertificateProposal; costMicroUsd: number }
  | { ok: false; message: string };

/** The copy's collection: the copy must be in `collectionId`, and that collection the owner's. */
async function copyCollection(ownerId: string, collectionId: string, itemId: string): Promise<string> {
  const item = await collectionDb(collectionId).item.findFirst({
    where: { id: itemId, collectionId, collection: { ownerId } },
    select: { collectionId: true },
  });
  if (!item) throw new NotFoundError("Copy not found.");
  return item.collectionId;
}

async function statusesOf(collectionId: string): Promise<CertificateStatusOption[]> {
  return collectionDb(collectionId).certificateStatus.findMany({
    where: { collectionId },
    orderBy: { sortOrder: "asc" },
    select: { id: true, name: true, abbreviation: true },
  });
}

/** Read a certificate file for one copy into a proposal. Writes nothing but the ledger row. */
export async function readCertificate(
  ownerId: string,
  collectionId: string,
  itemId: string,
  file: { mimeType: string; bytes: Buffer }
): Promise<CertificateReadResult> {
  await copyCollection(ownerId, collectionId, itemId);
  const kind = certificateFileKind(file.mimeType);
  if (!kind) return { ok: false, message: "Choose a photo (JPEG, PNG, WebP) or a PDF of the certificate." };
  if (file.bytes.length === 0) return { ok: false, message: "The file is empty." };
  if (file.bytes.length > MAX_CERTIFICATE_BYTES) {
    return { ok: false, message: "The file is larger than 10 MB." };
  }
  const statuses = await statusesOf(collectionId);

  if (kind === "image") {
    let jpeg: Buffer;
    try {
      jpeg = await withDecodeRoomFor(file.bytes, () =>
        sharp(file.bytes)
          .rotate()
          .resize({ width: CERTIFICATE_PHOTO_EDGE, height: CERTIFICATE_PHOTO_EDGE, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 85 })
          .toBuffer()
      );
    } catch (err) {
      if (err instanceof PictureNeedsTooMuchMemoryError) return { ok: false, message: err.message };
      return { ok: false, message: "The picture could not be read." };
    }
    const answer = await callStructured<RawCertificateAnswer>({
      collectionId,
      purpose: "certificate",
      system: CERTIFICATE_SYSTEM_PROMPT,
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } },
        { type: "text", text: imageRequestText(statuses) },
      ],
      schema: CERTIFICATE_SCHEMA as unknown as Record<string, unknown>,
      effort: "medium",
      maxTokens: 2_000,
    });
    if (!answer.ok) return { ok: false, message: answer.message };
    return finish(proposalOf(answer.value, statuses), answer.costMicroUsd);
  }

  const answer = await callCited({
    collectionId,
    purpose: "certificate",
    system: CERTIFICATE_SYSTEM_PROMPT,
    content: [
      {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: file.bytes.toString("base64") },
        title: "Certificate",
        citations: { enabled: true },
      },
      { type: "text", text: pdfRequestText(statuses) },
    ],
    effort: "medium",
    maxTokens: 2_000,
  });
  if (!answer.ok) return { ok: false, message: answer.message };
  return finish(readCitedAnswer(answer.value, statuses), answer.costMicroUsd);
}

function finish(proposal: CertificateProposal, costMicroUsd: number): CertificateReadResult {
  if (proposalIsEmpty(proposal)) {
    return { ok: false, message: "No certificate details could be read from this file." };
  }
  return { ok: true, proposal, costMicroUsd };
}

/**
 * Write the ticked fields of a proposal into the copy. The proposal comes back from the browser, so
 * every value is checked again on the way in: the status must be the collection's, the details go
 * through the copy update's own cleaning. Nothing ticked writes nothing.
 */
export async function acceptCertificateRead(
  ownerId: string,
  collectionId: string,
  itemId: string,
  proposal: CertificateProposal,
  ticked: readonly CertificateField[]
): Promise<void> {
  await copyCollection(ownerId, collectionId, itemId);
  const changes = acceptedChanges(proposal, ticked);
  if (changes.certificateStatusId === undefined && Object.keys(changes.certificate).length === 0) return;
  await updateItem(ownerId, collectionId, itemId, {
    ...(changes.certificateStatusId !== undefined ? { certificateStatusId: changes.certificateStatusId } : {}),
    certificate: changes.certificate,
  });
}
