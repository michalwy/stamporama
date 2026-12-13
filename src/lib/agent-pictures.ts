import "server-only";
import sharp from "sharp";
import { getStorage, variantKey } from "./storage";

// A stored photo handed to the assistant **as a picture** (#3158) — the scan-tile reads, so a model
// in a chat can look at a tile and at the stamps it could be. The agent API otherwise answers photos
// as URLs (#706); a chat client cannot fetch the app's photo route with the collection's credential,
// so for these reads the bytes travel, reduced to the edge the call asks for.

/** What a picture handed to an agent is: its bytes, its type and size, and whether it was reduced. */
export interface AgentPicture {
  readonly mimeType: string;
  readonly bytes: Buffer;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly reduced: boolean;
}

/** A stored photo, as the `Photo` row addresses its bytes. */
export interface StoredPhotoRef {
  readonly storageBackend: string;
  readonly storageKey: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
}

/**
 * The photo's `full` variant fitted inside `maxEdge` pixels on its longest edge. A picture already
 * that small goes as it is stored; a larger one is re-encoded as WebP, which is what keeps a 2500-pixel
 * crop from costing the agent's context several times what it needs to read a stamp.
 */
export async function readPhotoForAgent(photo: StoredPhotoRef, maxEdge: number): Promise<AgentPicture> {
  const object = await getStorage(photo.storageBackend).get(
    variantKey(photo.storageKey, "full", photo.mime),
    photo.mime,
    "delivery"
  );
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  const original = Buffer.concat(chunks);
  if (Math.max(photo.width, photo.height) <= maxEdge) {
    return { mimeType: photo.mime, bytes: original, widthPx: photo.width, heightPx: photo.height, reduced: false };
  }
  const { data, info } = await sharp(original)
    .resize(maxEdge, maxEdge, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
  return { mimeType: "image/webp", bytes: data, widthPx: info.width, heightPx: info.height, reduced: true };
}
