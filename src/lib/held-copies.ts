/**
 * What the collection has of one stamp, broken down by disposition, by condition **and by where
 * each copy is** (#562).
 *
 * Pure, and deliberately not part of `copy-counts.ts`: that module is `server-only` and this shape
 * is drawn by a client component, which is the whole reason the intake step can state it at the
 * moment the stamp is identified rather than after the copies exist.
 *
 * The condition axis is the part that makes the figure actionable — two copies mean nothing until
 * you know what they are — and it is **listed, never ranked**. `StampCondition.sortOrder` is display
 * order, not a quality scale (ADR-0032: `U` and `MNG` are cancellation and gum, not two points on
 * one line), so nothing here derives a "better" or a "worse" copy. The collector reads the
 * conditions and judges.
 *
 * The delivery axis is here because the counting set and the *sentence* are two different questions.
 * Every count of what a collection has includes copies bought and not yet arrived — a copy in the
 * post is bought, and ADR-0032 settled that for the want counts — but **"you hold 1" is the wrong
 * sentence about it**, and it is wrong in exactly the two cases the intake step meets first: a lot
 * won at auction whose only identified copy is still travelling (settlement creates them `ordered`),
 * and the copy entered from this very stockbook ten minutes ago, which would otherwise read as
 * existing stock. So the headline counts **delivered copies only**, and everything else is stated
 * after it in its own clause through `COPY_BUCKETS` — the same four buckets the want list splits by,
 * lifted into `delivery-state.ts` rather than restated here.
 */

import type { FaultSummary } from "./faults";
import type { MeasureFrame } from "./photo-measure-frame";
import type { TagSummary } from "./tags";
import {
  copyDeliveryBucket,
  IN_FLIGHT_COPY_BUCKETS,
  type CopyDeliveryBucket,
  type DeliveryState,
} from "./delivery-state";

/** A condition and how many copies of the clause it accounts for. */
export interface HeldConditionCount {
  conditionId: string;
  count: number;
}

/** One `(condition × delivery state × disposition-combination)` bucket of counted copies, as the
 *  database groups them. The three flags are the combination a copy carries, so a copy that is both
 *  in the collection and for sale is one row with two flags set — never two rows. */
export interface HeldCopyRow {
  conditionId: string;
  /** Where the copy is. A copy that has been bought but has not arrived is counted — it is bought —
   *  but it is **not** part of what you *hold*, which is what {@link summarizeHeldCopies} splits. */
  deliveryState: string;
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  count: number;
}

/** The disposition markers, plus the copies carrying none. `unmarked` is counted rather than
 *  subtracted, for `StampCopyCounts.unmarked`'s reason: the markers overlap, so the total tells you
 *  nothing about how many copies carry no marker at all. */
export const HELD_MARKERS = [
  { key: "inCollection", token: "collection", label: "in collection" },
  { key: "forSale", token: "sale", label: "for sale" },
  { key: "forTrade", token: "trade", label: "for trade" },
  { key: "unmarked", token: null, label: "with no disposition" },
] as const;

export type HeldMarkerKey = (typeof HELD_MARKERS)[number]["key"];

/** The same four markers as the copies **being sorted** were given them at identification (#2685),
 *  worded as an intent — *to collection* — since the copy is not filed under it yet. `short` is the
 *  word a thumbnail sets beside *sorting*. Only the `to_sort` bucket is broken down this way: a copy
 *  in the post or on its way has its disposition unset by auction settlement, and listing markers
 *  there would present a blank as a decision, while a copy being sorted was identified here and its
 *  disposition *was* chosen — the very thing the next piece of the same stamp is decided against. */
export const SORTING_MARKERS = [
  { key: "inCollection", token: "collection", label: "to collection", short: "collection" },
  { key: "forSale", token: "sale", label: "to sale", short: "sale" },
  { key: "forTrade", token: "trade", label: "to trade", short: "trade" },
  { key: "unmarked", token: null, label: "not decided", short: "not decided" },
] as const satisfies readonly {
  key: HeldMarkerKey;
  token: "collection" | "sale" | "trade" | null;
  label: string;
  short: string;
}[];

export type SortingMarker = (typeof SORTING_MARKERS)[number];

/** The markers a copy carries, in the given vocabulary's order — `unmarked` when it carries none.
 *  A copy with two dispositions is under both: the markers overlap, they do not partition. */
function carriedMarkers<M extends { key: HeldMarkerKey }>(
  vocabulary: readonly M[],
  flags: { inCollection: boolean; forSale: boolean; forTrade: boolean }
): M[] {
  return vocabulary.filter((m) =>
    m.key === "unmarked"
      ? !flags.inCollection && !flags.forSale && !flags.forTrade
      : flags[m.key as "inCollection" | "forSale" | "forTrade"]
  );
}

/** One marker's figure and the conditions behind it. */
export interface HeldMarker {
  key: HeldMarkerKey;
  /** The disposition colour vocabulary the copy rows use; null for the unmarked copies, which have
   *  no disposition to be coloured by. */
  token: "collection" | "sale" | "trade" | null;
  label: string;
  count: number;
  /** The conditions those copies are in, in the collection's own dictionary order. */
  conditions: HeldConditionCount[];
}

/** One clause about copies that are bought but not yet filed — count and conditions. Copies in the
 *  post or on their way carry deliberately no disposition markers: an in-flight copy's disposition
 *  is unset (auction settlement writes all three flags false) or provisional, so listing markers
 *  there would dress a blank up as a decision. Copies **being sorted** are the exception (#2685) —
 *  identified here, their disposition chosen then — and are broken down in `dispositions`. */
export interface InFlightCopies {
  key: Exclude<CopyDeliveryBucket, "held">;
  state: DeliveryState;
  /** The clause's own wording, from `COPY_BUCKETS` — *being sorted*, *in the post*, *on its way*. */
  label: string;
  count: number;
  conditions: HeldConditionCount[];
  /** For copies **being sorted** only (#2685): the same copies by the disposition each was given at
   *  identification, in {@link SORTING_MARKERS} order and only where something sits. They overlap
   *  as the delivered markers do. Null for the other buckets, whose disposition says nothing yet. */
  dispositions: HeldMarker[] | null;
}

export interface HeldCopiesSummary {
  /** Copies **delivered** — filed, in hand, what "hold" means. The markers overlap and do not sum
   *  to it, so it is counted from the rows rather than added up from them. */
  total: number;
  /** Only the markers something is held under, in {@link HELD_MARKERS} order. Delivered copies
   *  only: the disposition of a copy still in the post says nothing yet. */
  markers: HeldMarker[];
  /** The other buckets, in lifecycle order and only where something sits — each its own clause,
   *  because *you hold 1* is the wrong sentence about a copy that has not arrived. */
  inFlight: InFlightCopies[];
}

export const NO_HELD_COPIES: HeldCopiesSummary = { total: 0, markers: [], inFlight: [] };

/**
 * Roll the buckets up into the line the intake step draws.
 *
 * `conditionOrder` is the collection's condition dictionary, in display order — the caller already
 * holds it (the intake dialog fills its Condition select from it), so the ordering is the one the
 * collector sees everywhere else rather than a second one invented here. A condition missing from
 * it (deleted while copies still reference it) sorts last rather than being dropped: the copy is
 * held whatever became of the dictionary row.
 */
export function summarizeHeldCopies(
  rows: readonly HeldCopyRow[],
  conditionOrder: readonly string[]
): HeldCopiesSummary {
  const rank = new Map(conditionOrder.map((id, i) => [id, i]));
  /** Conditions in the collection's own display order; an unknown one (deleted while copies still
   *  reference it) sorts last rather than being dropped, the copy being there all the same. */
  const ordered = (byCondition: Map<string, number>): HeldConditionCount[] =>
    [...byCondition.entries()]
      .map(([conditionId, count]) => ({ conditionId, count }))
      .sort(
        (a, b) =>
          (rank.get(a.conditionId) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(b.conditionId) ?? Number.MAX_SAFE_INTEGER)
      );

  /** Add a row's copies to a condition tally, keyed by whatever the caller groups by. */
  const add = <K>(tallies: Map<K, Map<string, number>>, key: K, row: HeldCopyRow) => {
    let byCondition = tallies.get(key);
    if (!byCondition) {
      byCondition = new Map();
      tallies.set(key, byCondition);
    }
    byCondition.set(row.conditionId, (byCondition.get(row.conditionId) ?? 0) + row.count);
  };
  /** The markers something sits under, in the vocabulary's order, each with its conditions. */
  const markersOf = (
    vocabulary: readonly { key: HeldMarkerKey; token: HeldMarker["token"]; label: string }[],
    tallies: Map<HeldMarkerKey, Map<string, number>>
  ): HeldMarker[] =>
    vocabulary.flatMap((marker) => {
      const byCondition = tallies.get(marker.key);
      if (!byCondition) return [];
      const conditions = ordered(byCondition);
      return [
        {
          key: marker.key,
          token: marker.token,
          label: marker.label,
          count: conditions.reduce((sum, c) => sum + c.count, 0),
          conditions,
        },
      ];
    });

  const perMarker = new Map<HeldMarkerKey, Map<string, number>>();
  const perBucket = new Map<CopyDeliveryBucket, Map<string, number>>();
  const perSortingMarker = new Map<HeldMarkerKey, Map<string, number>>();
  let total = 0;

  for (const row of rows) {
    const bucket = copyDeliveryBucket(row.deliveryState);
    if (bucket !== "held") {
      add(perBucket, bucket, row);
      // A copy being sorted was identified here, and its disposition chosen then (#2685). The
      // other buckets stay count and conditions only: a copy that has not arrived has its
      // disposition unset or provisional, and a marker on it would be a blank dressed up as a
      // decision.
      if (bucket === "toSort") {
        for (const marker of carriedMarkers(SORTING_MARKERS, row)) {
          add(perSortingMarker, marker.key, row);
        }
      }
      continue;
    }

    total += row.count;
    for (const marker of carriedMarkers(HELD_MARKERS, row)) add(perMarker, marker.key, row);
  }

  const markers = markersOf(HELD_MARKERS, perMarker);

  const inFlight: InFlightCopies[] = [];
  for (const bucket of IN_FLIGHT_COPY_BUCKETS) {
    const byCondition = perBucket.get(bucket.key);
    if (!byCondition) continue;
    const conditions = ordered(byCondition);
    inFlight.push({
      key: bucket.key,
      state: bucket.state,
      label: bucket.clause,
      count: conditions.reduce((sum, c) => sum + c.count, 0),
      conditions,
      dispositions: bucket.key === "toSort" ? markersOf(SORTING_MARKERS, perSortingMarker) : null,
    });
  }

  return { total, markers, inFlight };
}

/**
 * One clause's conditions as words — `MNH`, or `3 MNH, 1 U` once the clause spans more than one.
 * Takes any clause on the summary: a disposition marker and an in-flight bucket word their
 * conditions identically, because it is the same question about a different set of copies.
 *
 * The per-condition figures appear **only when there is more than one condition**, not when there
 * is more than one copy. With one condition the clause's own count has already said it — `2 being
 * sorted (2 MNH)` states the same figure twice — while with two, `4 in collection (MNH, U)` leaves
 * the split, which is the thing being asked about, unsaid.
 */
export function heldConditionsText(
  clause: { conditions: readonly HeldConditionCount[] },
  nameFor: (conditionId: string) => string
): string {
  const split = clause.conditions.length > 1;
  return clause.conditions
    .map((c) => (split ? `${c.count} ${nameFor(c.conditionId)}` : nameFor(c.conditionId)))
    .join(", ");
}

/**
 * One held copy **as a picture to look at** (#1207) — the copies #562's line counts, listed, so a
 * *you hold 2* can be answered by looking at the two rather than by reading their conditions.
 *
 * The question is *is the piece in the tweezers better than mine*, and centring, perforations,
 * colour and a clean cancel are judged by eye; a condition code settles none of them. So this
 * carries the facts the line already states about each copy — its condition, its disposition, where
 * it is — and the photos, and nothing that ranks one copy against another.
 */
export interface HeldCopyPicture {
  id: string;
  itemNo: number;
  conditionId: string;
  certificateStatusId: string | null;
  deliveryState: string;
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  /** The format's name, null for a single (#3012). */
  format: string | null;
  /** Its faults and tags, in the dictionaries' own order (#3012). */
  faults: FaultSummary[];
  tags: TagSummary[];
  /** Where it is filed: the location's path and its ref, or null (#3012, {@link compareLocation}). */
  location: string | null;
  /** The copy's attached photos, front and back first. Empty for a copy with no picture — which is
   *  still listed, because leaving it out would read as *not held*. */
  photos: HeldCopyPhoto[];
}

/**
 * What the comparison shows of either side, **line by line** (#3012): the piece as the
 * identification has answered it so far, and the held copy in the viewer as it is filed. Both sides
 * carry the same lines in the same order — a line with nothing on it says so rather than going — so
 * the two read across. Nothing here ranks one against the other; which is better is the collector's
 * call (#1207).
 */
export interface CompareCopyDetails {
  conditionId: string | null;
  certificateStatusId: string | null;
  /** The format's name, null for a single. */
  format: string | null;
  faults: FaultSummary[];
  tags: TagSummary[];
  /** Where it is, or where the identification files it: {@link compareLocation}. */
  location: string | null;
}

/** The lines of a held copy as the comparison reads them (#3012). */
export function heldCopyDetails(copy: HeldCopyPicture): CompareCopyDetails {
  return {
    conditionId: copy.conditionId,
    certificateStatusId: copy.certificateStatusId,
    format: copy.format,
    faults: copy.faults,
    tags: copy.tags,
    location: copy.location,
  };
}

/** A location line (#3012): the path, then the ref after a dot — `Stockbook 3 · A-12-4` — or null
 * when there is no location. A ref with no location is not a place, so it says nothing alone. */
export function compareLocation(path: string | null, ref: string | null | undefined): string | null {
  if (!path) return null;
  const r = ref?.trim();
  return r ? `${path} · ${r}` : path;
}

/** The comparison's lines that differ between the two sides (#3012) — tinted, never ranked. The
 * location is left out: a held copy is always somewhere else than the piece, so it would always
 * differ and the tint would say nothing. */
export type CompareLine = "condition" | "certificate" | "format" | "faults" | "tags" | "location";

export function differingCompareLines(
  a: CompareCopyDetails,
  b: CompareCopyDetails
): Set<CompareLine> {
  const names = (xs: { name: string }[]) =>
    xs
      .map((x) => x.name.toLocaleLowerCase())
      .sort()
      .join("\u0000");
  const out = new Set<CompareLine>();
  if ((a.conditionId ?? null) !== (b.conditionId ?? null)) out.add("condition");
  if ((a.certificateStatusId ?? null) !== (b.certificateStatusId ?? null)) out.add("certificate");
  if ((a.format ?? null) !== (b.format ?? null)) out.add("format");
  if (names(a.faults) !== names(b.faults)) out.add("faults");
  if (names(a.tags) !== names(b.tags)) out.add("tags");
  return out;
}

/** One of a held copy's photos, with what the comparison (#1641) needs to draw it at a known scale. */
export interface HeldCopyPhoto {
  id: string;
  role: "front" | "back" | null;
  title: string | null;
  sortOrder: number;
  /** The upload's own pixels (`photo-measure-frame.ts`), or null when they cannot be known. */
  frame: MeasureFrame | null;
  /** The scan the picture was cut from, when it is still that crop ({@link tracePhotoScan}) — and
   * the profile the card was scanned with, null where the sheet does not say. Null for a picture
   * that was not traced to a scan, whose resolution nothing records. */
  scan: { scanningProfileId: string | null } | null;
}

/** One side of a scan tile a copy was made from (#567), as tracing its picture back needs it: the
 * side's box on the card **turned** as its crop was cut, and the card's profile. */
export interface ConsumedTileSide {
  role: "front" | "back";
  width: number;
  height: number;
  scanningProfileId: string | null;
}

/**
 * Whether a copy's photo is still the crop of a scan tile it was made from (#1641), and so is in
 * that card's pixels at that card's resolution.
 *
 * Identification hands the tile's own photo rows to the copy (#567) and keeps no link from the photo
 * back to the tile, so the photo is matched to the tile by what the crop recorded: its role, and an
 * upload size that **is** the tile's box — a crop's `originalWidth`/`originalHeight` are written as
 * the turned box (`scan-sheets.ts`). Either way round, because the photo editor turns a photo by a
 * quarter by swapping them. A photo replaced since, or one uploaded straight onto the copy, has
 * another size and comes back null — its resolution is then not known, rather than assumed.
 */
export function tracePhotoScan(
  photo: { role: "front" | "back" | null; frame: MeasureFrame | null },
  sides: readonly ConsumedTileSide[]
): { scanningProfileId: string | null } | null {
  const { role, frame } = photo;
  if (!role || !frame) return null;
  const match = sides.find(
    (s) =>
      s.role === role &&
      ((s.width === frame.width && s.height === frame.height) ||
        (s.width === frame.height && s.height === frame.width))
  );
  return match ? { scanningProfileId: match.scanningProfileId } : null;
}

/**
 * Where a held copy is and what it is held for, worded as #562's line words it — the markers for a
 * copy that has arrived and been filed, the bucket's clause for one that has not.
 *
 * A copy in the post or on its way gets **no disposition**, for the line's own reason: its flags
 * are unset (auction settlement writes all three false) or provisional, and a marker there would be
 * a blank dressed up as a decision. A copy **being sorted** gets the disposition it was given at
 * identification (#2685), worded as an intent — `markers` — and null on the other two.
 */
export function heldCopyPlace(copy: HeldCopyPicture):
  | { kind: "held"; markers: (typeof HELD_MARKERS)[number][] }
  | {
      kind: "inFlight";
      label: string;
      state: DeliveryState;
      markers: SortingMarker[] | null;
    } {
  const bucket = copyDeliveryBucket(copy.deliveryState);
  if (bucket !== "held") {
    const flight = IN_FLIGHT_COPY_BUCKETS.find((b) => b.key === bucket)!;
    return {
      kind: "inFlight",
      label: flight.clause,
      state: flight.state,
      markers: bucket === "toSort" ? carriedMarkers(SORTING_MARKERS, copy) : null,
    };
  }
  return { kind: "held", markers: carriedMarkers(HELD_MARKERS, copy) };
}

/**
 * The order the pictures are offered in (#1207): **the copies in the collection first**, since the
 * question is whether the incoming piece should take one of their places.
 *
 * Then the other filed copies by the first disposition each carries, in {@link HELD_MARKERS} order
 * (for sale, for trade, none); then the copies not yet filed, in the lifecycle order of
 * `COPY_BUCKETS`. Inside a group, the collection's own condition order and then the copy number —
 * a stable order and nothing more: the condition dictionary is display order, not a quality scale
 * (ADR-0032), so the first copy shown is not a claim that it is the best one.
 */
export function orderHeldCopyPictures<T extends HeldCopyPicture>(
  copies: readonly T[],
  conditionOrder: readonly string[]
): T[] {
  const conditionRank = new Map(conditionOrder.map((id, i) => [id, i]));
  const groupRank = (copy: T): number => {
    const place = heldCopyPlace(copy);
    if (place.kind === "held") {
      return HELD_MARKERS.findIndex((m) => m.key === place.markers[0].key);
    }
    return (
      HELD_MARKERS.length +
      IN_FLIGHT_COPY_BUCKETS.findIndex((b) => b.state === place.state)
    );
  };
  return [...copies].sort(
    (a, b) =>
      groupRank(a) - groupRank(b) ||
      (conditionRank.get(a.conditionId) ?? Number.MAX_SAFE_INTEGER) -
        (conditionRank.get(b.conditionId) ?? Number.MAX_SAFE_INTEGER) ||
      a.itemNo - b.itemNo
  );
}

/** Fault or tag entries as a field holds them — a name typed and not saved yet has no id — keyed for
 * the comparison's chips (#3012): the id, or the name a new one will be saved under. */
export function entriesAsSummaries<T extends { id: string | null; name: string }>(
  entries: readonly T[]
): (Omit<T, "id"> & { id: string })[] {
  return entries.map((e) => ({ ...e, id: e.id ?? `new:${e.name}` }));
}
