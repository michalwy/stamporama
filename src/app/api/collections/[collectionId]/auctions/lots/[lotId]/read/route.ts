import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { PictureNeedsTooMuchMemoryError, withDecodeRoomFor } from "@/lib/photos/decode-room";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { readAuctionLotWithAi } from "@/lib/ai-suggestions/lot-ai";
import {
  LOT_PHOTO_EDGE,
  MAX_LOT_PHOTOS,
  MAX_LOT_PHOTO_BYTES,
  cleanLotDescription,
  cleanLotPhotoUrls,
  isLotPhotoType,
  type LotPhoto,
} from "@/lib/ai-suggestions/lot-read-rules";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// **Read lot** (#3266; ADR-0089 §11): one lot read by the AI, answered as a proposal of lines. Writes
// nothing but the ledger row. Two callers, told apart by the body:
//
// - the Assistant's capture window sends JSON — the description and the photo **addresses** the
//   marketplace page showed, which the provider fetches itself;
// - the lot's contents dialog in the app sends a form — a description the collector pasted and
//   pictures they picked, scaled down here and sent as bytes.
//
// Session **or** Assistant token, as the capture itself (the window reaches us cross-site). Neither the
// photos nor the description are kept.

async function uploadedPhotos(files: readonly File[]): Promise<LotPhoto[] | string> {
  const out: LotPhoto[] = [];
  for (const file of files.slice(0, MAX_LOT_PHOTOS)) {
    if (!isLotPhotoType(file.type)) return `${file.name || "A file"} is not a JPEG, PNG, WebP or GIF picture.`;
    if (file.size > MAX_LOT_PHOTO_BYTES) return `${file.name || "A picture"} is larger than 5 MB.`;
    let data: Buffer;
    try {
      const bytes = Buffer.from(await file.arrayBuffer());
      data = await withDecodeRoomFor(bytes, () =>
        sharp(bytes)
          .rotate()
          .resize(LOT_PHOTO_EDGE, LOT_PHOTO_EDGE, { fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 85 })
          .toBuffer()
      );
    } catch (err) {
      if (err instanceof PictureNeedsTooMuchMemoryError) return `${file.name || "A picture"}: ${err.message}`;
      return `${file.name || "A picture"} could not be read.`;
    }
    out.push({ kind: "base64", mediaType: "image/jpeg", data: data.toString("base64") });
  }
  return out;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; lotId: string }> }
) {
  const { collectionId, lotId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let description: string;
  let photos: LotPhoto[];
  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "The form could not be read." }, { status: 400 });
    description = cleanLotDescription(form.get("description"));
    const files = form.getAll("photos").filter((v): v is File => typeof v === "object" && v !== null && "arrayBuffer" in v);
    const read = await uploadedPhotos(files);
    if (typeof read === "string") return NextResponse.json({ error: read }, { status: 400 });
    photos = read;
  } else {
    const body = (await request.json().catch(() => ({}))) as { description?: unknown; photoUrls?: unknown };
    description = cleanLotDescription(body.description);
    photos = cleanLotPhotoUrls(body.photoUrls).map((url) => ({ kind: "url" as const, url }));
  }

  const answer = await readAuctionLotWithAi(ownerId, collectionId, lotId, { description, photos });
  if (!answer.ok) return NextResponse.json({ error: answer.message }, { status: 409 });
  countUse(collectionId, used("ai_help_used", { kind: "auction_lot_read" }));
  return NextResponse.json(answer.proposal);
}
