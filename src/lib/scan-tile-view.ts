// What the identification dialog shows for one tile (#585, ADR-0033 §6): which sides there are to
// look at, how large each one is in the scan's own pixels, and whether there is still a retained
// original behind it to look deeper into.
//
// Pure — no DOM, no React, no Prisma. It sits beside `scan-viewport.ts` for the same reason: the
// viewer needs the answer to draw its toolbar, the region URL is built from it, and the one case
// that is hardest to reach on a screen — a scan whose bytes the retention sweep has taken (#578) —
// is a plain function call here and a browser session with a cron job in it anywhere else.

import type { Box } from "./scan-boxes";
import type { QuarterTurn } from "./tile-turn";

export type TileSide = "front" | "back";

/** What this module needs of a batch's sheet: which scan it is, and whether its bytes are still
 * there. Structural rather than `ScanSheetData`, so the module stays free of the server-only read
 * that produces one. */
export interface TileSheetRef {
  id: string;
  /** #578 took the bytes and left the row. Both scan routes answer 404 for such a sheet
   * *deliberately*, so this is not a fetch to try and recover from — it is the absence of a source,
   * known before anything is asked for. */
  purged: boolean;
  /** What the card was scanned with (#1443) — the profile its tiles open the measuring tool on. */
  scanningProfileId?: string | null;
}

/** What this module needs of a tile. `item` is the copy a `consumed` tile became, which owns the
 * tile's old `Photo` rows (#567) — the tile's images did not go anywhere, they changed owner. */
export interface TileViewSource {
  position: number;
  frontPhotoId: string | null;
  backPhotoId: string | null;
  frontBox: Box | null;
  backBox: Box | null;
  /** Each side's quarter-turn (#1006), absent meaning unturned. */
  frontTurn?: QuarterTurn;
  backTurn?: QuarterTurn;
  item: { frontPhotoId: string | null; backPhotoId: string | null } | null;
}

/** One side of a tile, as the viewer draws it. */
export interface TileSideView {
  side: TileSide;
  label: string;
  /** The picture on screen. */
  photoId: string;
  /** Its size and place on the sheet, in the sheet's **own** pixels — the space `1:1` is measured
   * in and the space the region route validates. Null when the tile carries no box for this side,
   * which leaves the picture's own pixels as the only truth about it. */
  box: Box | null;
  /**
   * How far the picture is turned from the box it was cut from (#1006). The photo is already cut
   * turned, so the viewer draws it as it is and needs this only to find its way back to the box: the
   * picture's size in scan pixels is the box's **turned**, and a region of the sheet is asked for in
   * the sheet's frame (`unturnBox`) and served turned.
   */
  turn: QuarterTurn;
  /** The retained scan to escalate to past the photo's own resolution, or null when there is none
   * to ask. */
  sheetId: string | null;
  /** The scanning profile the side's card was scanned with (#1443), which the measuring tool opens
   * on. Carried whether or not the bytes are still there — a swept card was still scanned with it —
   * and null where nothing says, which opens on the collection's default. */
  scanningProfileId: string | null;
}

/**
 * The sides of a tile worth showing, in the order they are read: front, then back.
 *
 * A side with no picture is simply absent — a back-only tile (an unmatched back, #566) is one entry
 * and reads as one, rather than a front slot apologising for itself.
 *
 * **A deep source needs the tile's own photo, its own box and an unswept sheet.**
 *
 * - *Swept* is #578: the bytes are gone by the collector's own choice of retention, so the dialog
 *   falls back to the tile photo alone. That photo is a ~1400 px crop of a 1200 dpi card and is the
 *   picture the whole feature is about; what is lost is the last stop past its own resolution, on a
 *   tile that by definition has already been worked through.
 * - *Its own photo* excludes a `consumed` tile, whose pictures are read through the copy it became.
 *   They are usually the very same rows — but a copy's front can be replaced from the Copies screen,
 *   and there is nothing on the tile that would say so. Painting a crop of the card over a
 *   photograph of something else, sharper than what it covers, is the one failure this escalation
 *   must not have; a consumed tile is also exactly where the deep look is over.
 */
export function tileSideViews(
  tile: TileViewSource,
  sheets: { front: TileSheetRef | null; back: TileSheetRef | null }
): TileSideView[] {
  return (["front", "back"] as const)
    .map((side) => {
      const own = side === "front" ? tile.frontPhotoId : tile.backPhotoId;
      const photoId = own ?? (side === "front" ? tile.item?.frontPhotoId : tile.item?.backPhotoId);
      if (!photoId) return null;
      const box = side === "front" ? tile.frontBox : tile.backBox;
      const sheet = side === "front" ? sheets.front : sheets.back;
      const deep = own != null && box != null && sheet != null && !sheet.purged;
      return {
        side,
        label: side === "front" ? "Front" : "Back",
        photoId,
        box,
        // The tile's turn, whoever owns the picture now. A consumed tile's sides are its copy's
        // photos, which are the rows the tile handed over — cut turned — so the turn still describes
        // them, exactly as the box does.
        turn: (side === "front" ? tile.frontTurn : tile.backTurn) ?? 0,
        sheetId: deep ? sheet.id : null,
        scanningProfileId: sheet?.scanningProfileId ?? null,
      } satisfies TileSideView;
    })
    .filter((v): v is TileSideView => v != null);
}

/** A ticked run's piece as its name needs it: its place on its card, and which card (#3418). */
export interface NamedTilePlace {
  position: number;
  /** The card's batch number; absent where it is not known, which reads as one card. */
  card?: number | null;
}

/** Whether a run's pieces come from more than one card (#3418) — when each must say which. */
export function piecesSpanCards(pieces: readonly NamedTilePlace[]): boolean {
  const cards = new Set<number>();
  for (const p of pieces) if (p.card != null) cards.add(p.card);
  return cards.size > 1;
}

/** A piece's name in a run: *tile 5*, or *Batch 2 · tile 5* when the run spans cards (#3418), since
 * tile numbers start again on every card. */
export function tileName(piece: NamedTilePlace, spansCards: boolean): string {
  const tile = `tile ${piece.position + 1}`;
  return spansCards && piece.card != null ? `Batch ${piece.card} · ${tile}` : tile;
}

/** {@link tileName} at the start of a label: *Tile 5*, *Batch 2 · tile 5*. */
export function tileTitle(piece: NamedTilePlace, spansCards: boolean): string {
  const name = tileName(piece, spansCards);
  return name.charAt(0).toUpperCase() + name.slice(1);
}
