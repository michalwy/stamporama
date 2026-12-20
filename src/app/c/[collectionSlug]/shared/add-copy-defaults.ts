"use client";

import { lsGet, lsSet, lsRemove } from "./lot-view-prefs";

// Shared "remember last-used" storage for repeated entry (#121, #234, #342). The condition and
// disposition last chosen are remembered per collection and pre-filled at every add-copy entry
// point — the inventory add dialog (#99), lot intake (#121) and identification — so all of them
// read and write the same keys. The location is remembered per use case instead (#3408, below). Kept under the original `intake` namespace so values already
// remembered from lot intake carry over. Ids are collection-specific, hence the per-collection
// suffix.
export const LS_LAST_CONDITION = "stamporama:intake:conditionId";
export const LS_LAST_CERT = "stamporama:intake:certId";
// The location is the exception (#3408): it is remembered **per use case**, not shared, because the
// places that take one put copies in different places — identification files tiles onto the scan
// pages, Sort mode puts them away into albums and stockbooks, and one shared memory let each undo the
// other. Use `readLastLocation` / `writeLastLocation` with the use case's `LocationMemory`.
export type LocationMemory = "add" | "identify" | "store" | "move";

const LOCATION_MEMORY_KEYS: Record<LocationMemory, string> = {
  // Adding by hand — the Inventory *Add copy* dialog and lot intake on a purchase. Keeps the original
  // shared key, so what was remembered before #3408 carries over here.
  add: "stamporama:intake:locationId",
  // Identifying scan tiles — the *Set condition* step and the identify run.
  identify: "stamporama:identify:locationId",
  // Putting to-sort copies away — Sort mode and the purchase screen's *Store copies*.
  store: "stamporama:store:locationId",
  // *Mark order arrived* and *Move copies to location* on a purchase.
  move: "stamporama:move:locationId",
};

/** The storage key one use case's remembered location lives under, before the collection suffix. */
export function locationMemoryKey(memory: LocationMemory): string {
  return LOCATION_MEMORY_KEYS[memory];
}

/**
 * The location last used by this use case in this collection — `""` when none was remembered, or
 * when the remembered one was deleted or can no longer hold copies.
 */
export function readLastLocation(
  memory: LocationMemory,
  collectionId: string,
  locations: ReadonlyArray<{ id: string; assignable: boolean }>
): string {
  const last = readLast(LOCATION_MEMORY_KEYS[memory], collectionId);
  return locations.some((l) => l.id === last && l.assignable) ? last : "";
}

/** Remember the location this use case just used; an empty one forgets it. */
export function writeLastLocation(
  memory: LocationMemory,
  collectionId: string,
  locationId: string
): void {
  writeLast(LOCATION_MEMORY_KEYS[memory], collectionId, locationId);
}
// Disposition stored as a comma-joined list of the active flag keys.
export const LS_LAST_DISPOSITION = "stamporama:intake:disposition";

// The lot a scan tile was last identified into (#586), remembered **per purchase** rather than per
// collection like everything above. A card scanned into an order can hold pieces belonging to a
// dozen of its lots, so the lot is asked at identification — and it earns its memory for the same
// reason the condition does: a card, or a run of them, is worked through before the next is
// started, so the answer is stable across a long stretch of tiles. Per purchase because a lot id
// means nothing on the next parcel: remembered per collection it would restore an id the write then
// refuses. Suffixed by the caller as `<collectionId>:<purchaseId>`.
export const LS_LAST_SCAN_LOT = "stamporama:intake:scanLotId";

// The format the last **piece** was identified in (#2401), remembered per collection so a run of
// covers opens on *Cover* rather than asking it each time. Only *Identify as a piece* reads or writes
// it, and only formats of a kind are offered there — so it is kept apart from the loose stamp's
// format, which is deliberately not remembered at all (#573): a single is the default state of the
// world, while a run of covers is a run of covers.
export const LS_LAST_PIECE_FORMAT = "stamporama:intake:pieceFormatId";

// Whether the identification step's variant-prices section was last left closed (#1337), remembered
// per collection so a run of umbrellas does not cost a click each. Stored only as `closed`: open is
// the default, the section being the step's pricing for an umbrella rather than something to reveal.
export const LS_VARIANT_PRICES_CLOSED = "stamporama:intake:variantPricesClosed";

// The last subtype chosen when adding or editing a child stamp (#342), remembered per collection so
// a run of plate flaws or colour varieties is entered once and repeated. Its own `stamp` namespace
// rather than `intake`: this is a property of the catalog entry, not of a copy being taken in, and
// the two flows are reached from different screens.
export const LS_LAST_SUBTYPE = "stamporama:stamp:subtypeId";

// Whether *Add variant range* last separated its suffixes from the base number with a space
// (#2652), remembered per collection the way the subtype above is: a collector working through a
// catalogue that prints `88B T.I` prints it that way on every page. Stored only as `1`.
export const LS_LAST_VARIANT_SPACE = "stamporama:stamp:variantSpace";

// The ref-card format last printed (#569), remembered per collection so the collector's stationery
// leads the next strip instead of being re-picked every time a box needs cards. Its own `refCards`
// namespace for the reason the two above have one: this is a property of the *paper*, and the sheet
// shares no screen with adding a copy.
export const LS_LAST_REF_CARD_TEMPLATE = "stamporama:refCards:templateId";

export function readLast(key: string, collectionId: string): string {
  return lsGet(`${key}:${collectionId}`) ?? "";
}

export function writeLast(key: string, collectionId: string, value: string): void {
  if (value) lsSet(`${key}:${collectionId}`, value);
  else lsRemove(`${key}:${collectionId}`);
}

export interface AddCopyDisposition {
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
}

const DISPOSITION_KEYS = ["inCollection", "forSale", "forTrade"] as const;

export interface AddCopyDefaults {
  conditionId: string;
  locationId: string;
  /** null when nothing has been remembered yet — callers apply their own cold-start default. */
  disposition: AddCopyDisposition | null;
}

/**
 * Last-used add-copy defaults for this collection, with ids that no longer exist dropped
 * (deleted condition / non-assignable or deleted location fall back to none). `disposition`
 * is null when nothing was ever remembered so callers can pick their own initial state.
 */
export function readAddCopyDefaults(
  collectionId: string,
  conditions: ReadonlyArray<{ id: string }>,
  locations: ReadonlyArray<{ id: string; assignable: boolean }>
): AddCopyDefaults {
  const cond = readLast(LS_LAST_CONDITION, collectionId);
  const raw = readLast(LS_LAST_DISPOSITION, collectionId);
  const active = new Set(raw.split(",").filter(Boolean));
  return {
    conditionId: conditions.some((c) => c.id === cond) ? cond : "",
    locationId: readLastLocation("add", collectionId, locations),
    disposition: raw
      ? {
          inCollection: active.has("inCollection"),
          forSale: active.has("forSale"),
          forTrade: active.has("forTrade"),
        }
      : null,
  };
}

/** Remember the condition and disposition just used (shared across every entry point) and the
 * location (the *adding by hand* memory, #3408). */
export function writeAddCopyDefaults(
  collectionId: string,
  /** `conditionId` null leaves the remembered one alone: a piece has none (#2383), and a cover
   *  added between two loose stamps must not clear the condition the next one takes. */
  values: { conditionId: string | null; locationId: string; disposition: AddCopyDisposition }
): void {
  if (values.conditionId !== null) writeLast(LS_LAST_CONDITION, collectionId, values.conditionId);
  writeLastLocation("add", collectionId, values.locationId);
  writeLast(
    LS_LAST_DISPOSITION,
    collectionId,
    DISPOSITION_KEYS.filter((k) => values.disposition[k]).join(",")
  );
}
