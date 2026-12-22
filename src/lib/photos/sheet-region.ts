import "server-only";
import type { Box } from "../scan-boxes";
import { getStorage, SHEET_PIECE_MIME, sheetPieceKey, sheetVariantKey } from "../storage";
import type { QuarterTurn } from "../tile-turn";
import { extractSheetRegion } from "./sheet";

/** A card scan whose files are still there. */
export interface RetainedSheet {
  storageBackend: string;
  storageKey: string;
  mime: string;
  /** The upright size. */
  width: number;
  height: number;
  /** The EXIF orientation of the frame its pieces were cut in, or null for a scan that has none. */
  piecesOrientation: number | null;
}

/**
 * One region of a stored scan at the size it is looked at (#579): put together from the few pieces it
 * covers (#3578), or read from the whole original for a scan that has no pieces.
 */
export async function readSheetRegion(
  sheet: RetainedSheet,
  box: Box,
  renderWidth: number,
  turn: QuarterTurn = 0
) {
  const { width, height, piecesOrientation: orientation } = sheet;
  const from =
    orientation === null
      ? await read(sheet, sheetVariantKey(sheet.storageKey, "original", sheet.mime), sheet.mime)
      : {
          width,
          height,
          orientation,
          read: (index: number) => read(sheet, sheetPieceKey(sheet.storageKey, index), SHEET_PIECE_MIME),
        };
  return extractSheetRegion(from, box, renderWidth, turn);
}

async function read(sheet: RetainedSheet, key: string, mime: string): Promise<Buffer> {
  // `work`: the server reads these to make something of them, not to hand them to a browser (#591).
  const object = await getStorage(sheet.storageBackend).get(key, mime, "work");
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
