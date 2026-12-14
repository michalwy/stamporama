import type { CatalogChipLabel, CatalogLabelSubject } from "./area-vendor";
import type { ScanBatchData, ScanTileData } from "./scan-sheets";
import { describesMoreThanTheStamp } from "./item-stamp-entries";

/**
 * The identifications already made on a scans screen (#757) — the last few **distinct** ones,
 * newest first, so the tile in hand can be identified the way one of them was in a press.
 *
 * Pure, and derived from the batches the screen already holds rather than fetched: a consumed tile
 * carries the whole of what it became (`ScanTileData.item`), so a second read would be a second
 * answer to a question already on the client. It is also what makes the history survive a reload —
 * #595's one-deep memory was screen state and died with the screen, which is precisely the sitting
 * a collector returns to.
 */

/** How many *distinct* identifications back the dialog offers. Ten is "the last stretch of the
 * card" — far enough to cover a run of duplicates interleaved with other stamps, short enough that
 * the column beside the piece stays a list to glance down rather than one to search. */
export const IDENTIFY_HISTORY_LIMIT = 10;

/** Everything the chain needs to open the condition step on a previous identification's answers.
 *
 * The same set of fields #595's `TileIdentification` carried in screen state, rebuilt from the copy
 * the tile became. The catalogue value is deliberately absent for the same reason it always was: it
 * is a fact about the stamp that prefills itself from what was recorded for this stamp × condition
 * × certificate × format (#593). */
export interface IdentifyHistoryAnswers {
  stampId: string;
  /** The pick as the condition step's summary box words it. Built where the vendor maps are — the
   * label a stamp is named by is prefix-formatted (#377), and this module is the pure half. */
  label: string;
  /** …and its numbers as the chips that box draws (#1525), the main catalogue's first, with the
   * stamp's name beside them. Built in the same place as the label, for the same reason. */
  chips?: CatalogChipLabel[];
  name?: string | null;
  conditionId: string;
  certificateStatusId: string;
  formatId: string;
  locationId: string;
  locationRef: string;
  disposition: { inCollection: boolean; forSale: boolean; forTrade: boolean };
  lotId: string;
  /**
   * Every stamp the piece carries, the leading one first (#750) — or **empty** for a piece that is
   * simply the stamp, which is nearly all of them.
   *
   * Empty rather than a list of one, because one entry of quantity 1 with no format is not something
   * the collector described: it is what every ordinary copy carries. So a repeat of a loose stamp
   * stays exactly the repeat it was, and only a cover brings its list along.
   */
  stamps: CarriedStampAnswer[];
}

/** One stamp on a piece, as the identification answers it (#750): what the stamp editor holds, plus
 * what names the stamp — the label is built on the client, where the vendor maps are. */
export interface CarriedStampAnswer {
  stampId: string;
  quantity: number;
  /** The component's format, `""` for a single — the form's own blank, as `formatId` above. */
  formatId: string;
  subject: CatalogLabelSubject;
}

/** The stamps a copy carries, as identification answers — empty for a copy that is just its stamp.
 * Shared by the history below and by *Identify again*, which opens on the same answers. */
export function carriedStampAnswers(
  item: Pick<NonNullable<ScanTileData["item"]>, "stamps">
): CarriedStampAnswer[] {
  if (!describesMoreThanTheStamp(item.stamps)) return [];
  return stampAnswers(item);
}

/** Every stamp the copy carries, as answers — a piece's whole list, one stamp alone on a cover
 *  included, which is what *Identify again* on a piece opens on (#2401). */
export function stampAnswers(
  item: Pick<NonNullable<ScanTileData["item"]>, "stamps">
): CarriedStampAnswer[] {
  return item.stamps.map((entry) => ({
    stampId: entry.stampId,
    quantity: entry.quantity,
    formatId: entry.formatId ?? "",
    subject: {
      areaId: entry.collectionAreaId,
      issueId: entry.issueId,
      catalogNumbers: entry.catalogNumbers,
      name: entry.stampName,
    },
  }));
}

/** One row of the history: the picture, what is needed to name the decision, and the decision
 * itself. The **picture is the point** — a number and an abbreviation say what was recorded, and
 * the thumbnail says what the piece looked like, which is what the tile on screen is being compared
 * against. */
export interface IdentifyHistoryEntry {
  /** The tile the identification was made on — the row's key, and the one id that is stable. */
  tileId: string;
  /** The copy's front, which **is** the tile's old front row under its new owner (consuming a tile
   * reassigns its photos). Null only for a copy that has since lost its pictures. */
  photoId: string | null;
  /** The copy's internal number, for the collector who wants to be sure which one this was. */
  itemNo: number;
  /** The condition's abbreviation, as the copy states it — what the row's chip says. Null for a
   *  piece, which has none (#2383). */
  conditionAbbreviation: string | null;
  /** Whether the copy is a **piece** (#2401) — a cover or a fragment, which is listed but not offered
   *  for a one-press repeat: a piece is identified through *Identify as a piece*, and the row is
   *  there to be recognised. Read off the condition, which a piece alone has none of (#2383). */
  piece: boolean;
  /** When the copy was created — the identification's own time, and what this list is ordered by. */
  at: string;
  /** Where the stamp sits and what it is numbered and called, for the prefix-formatted label the
   * row draws and the longer one a press hands the condition step. Resolved on the client, which is
   * the side that holds the area and per-issue prefix maps. */
  subject: CatalogLabelSubject;
  /** The identification, less the label that can only be built where those maps are. */
  answers: Omit<IdentifyHistoryAnswers, "label">;
}

/**
 * Whether a row of the history can be pressed for the tiles in hand (#757, #3217).
 *
 * A piece is listed and never repeated (#2401). Every other row repeats onto one tile or several,
 * through the run — except a copy that **carries more than its stamp** (a component format given to
 * it by hand on the copy): the run creates plain loose copies, so that one repeats through the
 * condition step, which takes one tile. With several ticked its row is listed only, rather than
 * repeated as less than it says.
 */
export function historyRowRepeats(
  entry: { piece: boolean; answers: { stamps: readonly unknown[] } },
  tiles: number
): boolean {
  if (entry.piece) return false;
  return entry.answers.stamps.length === 0 || tiles <= 1;
}

/** A consumed tile that still has its copy is an identification; anything else is not.
 *
 * A copy deleted afterwards leaves the tile consumed with `item` null — it has neither a picture to
 * show nor an answer to repeat, so it drops out of the history by itself, which is the whole reason
 * this is derived from the tiles rather than remembered as it happens. */
function entryOf(tile: ScanTileData): IdentifyHistoryEntry | null {
  if (tile.state !== "consumed" || !tile.item) return null;
  const item = tile.item;
  return {
    tileId: tile.id,
    photoId: item.frontPhotoId ?? item.backPhotoId ?? null,
    itemNo: item.itemNo,
    conditionAbbreviation: item.conditionAbbreviation,
    piece: item.conditionId === null,
    at: item.createdAt,
    subject: {
      areaId: item.collectionAreaId,
      issueId: item.issueId,
      catalogNumbers: item.catalogNumbers,
      name: item.stampName,
    },
    answers: {
      stampId: item.stampId,
      // A piece answered none (#2383): repeating it repeats no condition.
      conditionId: item.conditionId ?? "",
      // The condition step reads "not chosen" as the empty string, which is where every one of
      // these lands when the copy answers a field with null.
      certificateStatusId: item.certificateStatusId ?? "",
      formatId: item.formatId ?? "",
      locationId: item.locationId ?? "",
      locationRef: item.locationRef ?? "",
      disposition: {
        inCollection: item.inCollection,
        forSale: item.forSale,
        forTrade: item.forTrade,
      },
      lotId: item.lotId ?? "",
      stamps: carriedStampAnswers(item),
    },
  };
}

/**
 * What makes two identifications **the same offer**: the stamp, the condition and the format.
 *
 * Exactly the three a row draws, and that is the rule rather than a coincidence — two rows that
 * name the same thing are one row the collector has to read twice, and a list of ten identical
 * entries is the depth this panel exists to give, spent on nothing. Ten copies of one stamp taken
 * in at one sitting is the ordinary shape of a card, so without this the list would routinely hold
 * one answer.
 *
 * Deliberately **not** the whole of the answers. A certificate, a location, a ref or a lot that
 * differs between two otherwise identical intakes would split them into rows that look the same;
 * the newest one wins and carries its own values, which is the right guess — it is the one the
 * collector last decided was correct for this card.
 */
function offerKey(entry: IdentifyHistoryEntry): string {
  const { stampId, conditionId, formatId, stamps } = entry.answers;
  // …and the stamps on the piece (#750), which the row also draws: a cover franked with Mi 200 and
  // Mi 201 and a loose Mi 200 lead with the same stamp and are two different things to press.
  const carried = stamps.map((s) => `${s.stampId}:${s.quantity}:${s.formatId}`).join(",");
  return `${stampId}|${conditionId}|${formatId}|${carried}`;
}

/**
 * The screen's last distinct identifications, newest first.
 *
 * Across **every batch** of the owner, not one card's: a card is a unit of scanning and not of
 * sorting, the same stamp arrives on the next sheet of the same lot, and a history that reset at
 * the batch boundary would forget exactly where the collector has not.
 */
export function identifyHistory(
  batches: readonly ScanBatchData[],
  limit: number = IDENTIFY_HISTORY_LIMIT
): IdentifyHistoryEntry[] {
  const entries: IdentifyHistoryEntry[] = [];
  for (const batch of batches) {
    for (const tile of batch.tiles) {
      const entry = entryOf(tile);
      if (entry) entries.push(entry);
    }
  }
  // Ties broken by tile id so the order is total: several tiles identified in one pass (#596) share
  // a copy-creation instant to the millisecond, and a list that reshuffled them between renders
  // would move a row out from under the hand about to press it.
  entries.sort((a, b) => (a.at === b.at ? a.tileId.localeCompare(b.tileId) : a.at < b.at ? 1 : -1));

  // Newest of each offer, taken in order, so the list is ten *different* things to press. The seen
  // set is the whole of it: the sort above already put the survivor first.
  const seen = new Set<string>();
  const distinct: IdentifyHistoryEntry[] = [];
  for (const entry of entries) {
    const key = offerKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    distinct.push(entry);
    if (distinct.length === limit) break;
  }
  return distinct;
}
