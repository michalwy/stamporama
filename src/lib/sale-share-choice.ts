import "server-only";
import { VisitorError } from "./visitor-error";
import { collectionDb } from "./db-handles";
import { listSaleLineSetOptions } from "./sales/sale-line-pickers";
import { swapSaleLineSet } from "./sales/sale-core";
import {
  makeOfferLabeller,
  STAMP_LABEL_SELECT,
  type CatalogNumberParts,
  type StampLabelRow,
} from "./offer-labels";
import { measureFrameOf, PHOTO_FRAME_SELECT, sortPhotos } from "./photos";
import { photoScaleOf, resolvePhotoScale } from "./photo-scale";
import { getScanningSetup } from "./scanning-profiles";
import type { ScanningProfileView, ScanningSetup } from "./scanning-profile";
import {
  canChooseSaleSet,
  describeSaleChoiceClosed,
  describeSaleChoiceClosedTitle,
  isSaleChoiceOpen,
  saleChoiceOptionLabel,
} from "./sale-share-rules";
import type { SaleShareAccess } from "./sale-share";
import { loadTradeShareNames } from "./trade-share-translation";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "./variant-classification";
import { sortSetItems } from "./offer-set-order";
import { packingMarks } from "./sale-status";

// **Which of these copies would you like?** (#699; ADR-0013 §7) — the question the buyer's link
// asks, and the answer on its way back.
//
// It sits **above** `sales/sale-line-pickers.ts` and reads {@link listSaleLineSetOptions} rather than deriving the
// candidate sets a second time: what the buyer is offered has to be exactly what the seller's own
// *Choose set* dialog offers, or the two ends of one link would be looking at different listings.
// The pick itself is `swapSaleLineSet`, for the sharper version of the same reason — it **is** the
// swap, price and all, and two ways to make that write would be two places for it to differ.
//
// Three properties hold this module together.
//
// **The payload is what is printed, and only what is printed** (`trade-share.ts`'s rule). A
// candidate is a copy the collection knows a great deal about — where it is filed, what it cost,
// what the listing was titled — and none of that is the buyer's business; the surest way to keep it
// out of the page is for it never to be in the payload. What travels per option is an opaque set id,
// the scans, and the copies' own numbers (`#1234`, #2772: the owner wants the buyer able to name a
// copy in a question).
//
// **Every read and write takes the token's own `SaleShareAccess`.** The sale id comes from the
// token's row, never from the request, so the worst a tampered body can name is a line that is not
// on this order — refused here before anything is written.
//
// **The buyer only ever touches lines that are theirs to touch**: one nobody has chosen a set for,
// or one they chose themselves and may still change. A line the seller settled has left the page and
// is refused by the same rule that keeps it off it.

// ── The page ────────────────────────────────────────────────────────────────────────────────────

/** One copy the buyer may choose, reduced to what a picture and a radio need. */
export interface SaleShareOptionView {
  /** The offer set behind it. Opaque — it authorises nothing on its own; the write checks it against
   *  this line's own candidates. */
  offerSetId: string;
  /** Addressed through the token's own photo route, which serves this order's candidates and not one
   *  image further. */
  photoIds: string[];
  /** The set's copy numbers, `#1234` (#2772). */
  label: string;
  /** Each copy of the set as the measuring viewer opens it (#2898): its front and back. A copy with
   *  no picture is left out. */
  copies: SaleShareCopyView[];
  /** Every copy of the set, in the set's own order (#3120): a set of a series shows the whole run,
   *  one column per stamp, rather than the first copy's scans with the rest behind a `+n`. */
  pieces: SaleSharePieceView[];
  /** The buyer's own standing answer. Absent from every option while nobody has chosen: the set the
   *  line happens to name then was **picked, not chosen** (#697), and marking it would present an
   *  automatic pick as a decision the buyer had somehow already taken part in. */
  chosen: boolean;
}

/** One side of a copy, as the viewer takes it (#2898). */
export interface SaleShareSideView {
  side: "front" | "back";
  photoId: string;
  /** The upload's own pixels, the frame a measurement is taken in — and null wherever the picture
   *  cannot be measured: its size was never recorded, or it has no scale (marked *No scale*, or never
   *  given one in a collection without a default). The viewer then offers no measuring tools, rather
   *  than a reading at a resolution nobody stated. */
  frame: { width: number; height: number } | null;
  /** The scale it opens on: an entry of the view's `scanning`. Null with `frame`. */
  scanningProfileId: string | null;
}

export interface SaleShareCopyView {
  /** The copy's number, `#1234`, for the viewer's heading. */
  label: string;
  sides: SaleShareSideView[];
}

/** One copy as the page draws it under its own pictures (#3120). */
export interface SaleSharePieceView {
  /** The copy's number, `#1234` (#2772). */
  label: string;
  /** The stamp's main catalogue number, bare (`PL-ON GG 117`), so a column of a set says which stamp
   *  of the series it is; null for a stamp with no number. */
  caption: string | null;
  /** Its scans, the app's order: front, back, then the extras behind a `+n`. */
  photoIds: string[];
  /** The copy is an **unknown variant** (#3120, `isUnknownVariantCopy`): filed under a stamp that has
   *  variants, and not its main type. Said per copy, because copies of one listing can differ. */
  unknownVariant: boolean;
  /** The copy is on this order and was **not found** at the packing table (#3162): the page marks it
   *  wherever it is drawn and names it in a banner at the top. Only a copy on the order can be — a
   *  candidate of another set is not in the parcel to be missed. */
  missing: boolean;
  /** The copy is on this order and was found **damaged** at the packing table (#3718), so it is not
   *  in the parcel: marked and named as a missing one is. */
  damaged: boolean;
  /** The same copy as the measuring viewer opens it; null when it has no front or back. */
  copy: SaleShareCopyView | null;
}

/** A line of the order with **nothing to choose** (#3120): a single copy, a set the seller settled,
 *  a free extra. Off the page by default; the buyer's switch shows them, with pictures and no
 *  prices. */
export interface SaleShareOtherLineView {
  lineId: string;
  stamps: SaleShareLineView["stamps"];
  conditions: SaleShareConditionView[];
  copyCount: number;
  /** A copy put in the parcel for nothing (#2408). */
  freeExtra: boolean;
  pieces: SaleSharePieceView[];
}

/** One line still open to the buyer — what they bought, and what it could be. */
export interface SaleShareLineView {
  lineId: string;
  /** What the line is about, as a buyer would read it: the catalogue numbers with their vendors and
   *  the stamp's name — its own, else its series' (#2770), in the page's language where the
   *  collection has a translation. Enough to tell one line of an order from another, and nothing about where the
   *  copies live. The numbers come in parts, the main one first and marked (#2897), so the page can
   *  set it apart from the others. */
  stamps: { numbers: CatalogNumberParts[]; name: string | null }[];
  /** The copies' condition (#2897), said once for the line: every copy of one listing is in the same
   *  condition (the owner, 2026-12-08), so in practice this holds one; should copies ever differ,
   *  each is listed once. Shown as the app shows a condition (#2915): its short code in its own
   *  colour, the full name on hover — both in the page's language where there is a translation. */
  conditions: SaleShareConditionView[];
  /** How many copies leave on this line — a set can be a series, and choosing between two sets is
   *  then choosing between two runs of stamps. */
  copyCount: number;
  options: SaleShareOptionView[];
  /** True once the buyer has answered this line. The picker stays, so they can change it. */
  answered: boolean;
}

export interface SaleShareView {
  /** Where they bought it and, where the seller recorded one, the marketplace's own order number —
   *  the two things a buyer matches a link against their own inbox by. */
  platformName: string;
  orderRef: string | null;
  soldAt: string;
  lines: SaleShareLineView[];
  /** The order's other lines (#3120), in the seller's order: everything the buyer has nothing to
   *  choose about. Shown only when the buyer asks for them. */
  otherLines: SaleShareOtherLineView[];
  /** The order's copies **not found** at the packing table (#3162), in the order's own order —
   *  the banner at the top of the page names them, so the buyer learns it without opening anything.
   *  Each is also marked where the page draws it. Empty on nearly every order. */
  missing: SaleSharePieceView[];
  /** The order's copies found **damaged** there (#3718), named in a banner of their own. */
  damaged: SaleSharePieceView[];
  /** Whether a pick may still be made — up to the parcel being packed or the seller locking the
   *  choice (#2802), and no further. */
  open: boolean;
  /** Said in place of the picker when it is not open, so a reader is told why rather than left
   *  looking for a control that is not there. */
  closedMessage: string | null;
  /** The closed banner's title (#2828), null while open. */
  closedTitle: string | null;
  /** True when what closed the question is the buyer's own confirmation (#2910), which the banner
   *  draws in the success colours rather than as a lock. */
  confirmed: boolean;
  /** When the choice closes by the link's expiry (#2886), ISO — set only while the choice is open
   *  and the link has an expiry, which is when the page shows its countdown. */
  closesAt: string | null;
  /** The scales the page's pictures were taken at (#2898), and only those — each named plainly
   *  (*Scan*) rather than by the collector's own name for the scanner. `defaultProfileId` is null:
   *  every side already names its own. */
  scanning: ScanningSetup;
  /** When this view was read, ISO: the countdown's first render counts from it, so the server's HTML
   *  and the browser's first render agree before the browser's own clock takes over. */
  readAt: string;
}

/**
 * Assemble the buyer's page, or null when the sale has gone.
 *
 * A line is on it when nobody has chosen its set, or when the **buyer** chose it — that second half
 * is what makes an answer correctable, since the pick clears `setChoicePending` the moment it lands
 * and the line would otherwise vanish under the person who had just answered it. A line the seller
 * settled themselves simply is not here.
 *
 * One read for the order, one per open line for its candidates (there are one or two of those on a
 * real order), and one for every scan on the page.
 */
export async function readSaleShareView(
  access: SaleShareAccess,
  language: string = "en"
): Promise<SaleShareView | null> {
  const { collectionId } = access;
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: access.saleId, collectionId },
    select: {
      soldAt: true,
      externalRef: true,
      platform: { select: { name: true } },
      collection: { select: { defaultLanguage: true } },
      // The seller's order (#2924): a buyer's pick writes to the line, and an unordered read would
      // then move that lot to the end of the page under the buyer's cursor.
      lines: {
        where: { OR: [{ setChoicePending: true }, { setChosenByBuyerAt: { not: null } }] },
        orderBy: { id: "asc" },
        select: { id: true, setChosenByBuyerAt: true },
      },
    },
  });
  if (!sale) return null;
  // Every line of the order (#3120), for the ones with nothing to choose. Their copies in the set's
  // own order where the line names one, else catalogue order (`sortSetItems`).
  const allLines = await collectionDb(collectionId).saleLine.findMany({
    where: { saleId: access.saleId },
    orderBy: { id: "asc" },
    select: {
      id: true,
      freeExtra: true,
      offerSetId: true,
      items: {
        select: {
          itemId: true,
          packed: true,
          missingAt: true,
          damagedAt: true,
          item: {
            select: {
              stamp: { select: { primaryCatalogSortKey: true } },
              offerSetMemberships: { select: { offerSetId: true, sortOrder: true } },
            },
          },
        },
      },
    },
  });

  // Copies found missing (#3162) or damaged (#3718) at the packing table, in the order's own order:
  // each line's copies as the page draws them (the set's order, else catalogue order).
  const sold = allLines.flatMap((line) => line.items.map((li) => ({ itemId: li.itemId, ...packingMarks(li) })));
  const missingIds = new Set(sold.filter((li) => li.missing).map((li) => li.itemId));
  const damagedIds = new Set(sold.filter((li) => li.damaged).map((li) => li.itemId));
  const isLeftOut = (itemId: string) => missingIds.has(itemId) || damagedIds.has(itemId);
  const leftOutOrder = allLines.flatMap((line) =>
    line.items.some((li) => isLeftOut(li.itemId))
      ? sortSetItems(
          line.items.map((li) => ({
            itemId: li.itemId,
            sortOrder:
              li.item.offerSetMemberships.find((m) => m.offerSetId === line.offerSetId)?.sortOrder ?? null,
            catalogSortKey: li.item.stamp?.primaryCatalogSortKey ?? null,
          }))
        )
          .map((row) => row.itemId)
          .filter(isLeftOut)
      : []
  );

  // Closed by the parcel's status, by the seller's lock (#2802) or by the link's expiry (#2886).
  // Either way the lines stay on the page with the buyer's picks marked; only the radios stop
  // answering.
  const open = isSaleChoiceOpen(access.status, access.choiceLocked, access.expired);
  const labeller = await makeOfferLabeller(collectionId);

  const lines: SaleShareLineView[] = [];
  // Each line's stamps as read, named once every line is in: the translations are one read for the
  // whole page.
  const stampsByLine = new Map<string, SetStampRow[]>();
  // Which copies each option is made of, kept from the pass that built the options so the scans can
  // be fetched for the whole page in one query afterwards rather than a query per option.
  const itemsBySet = new Map<string, string[]>();
  for (const line of sale.lines) {
    // The seller's own candidate list, read through the seller's own function — the token acts as
    // the owner for this one sale, exactly as the trade link does for one trade.
    const choice = await listSaleLineSetOptions(access.ownerId, collectionId, line.id, { withCopies: false });
    // A line whose offer is gone has nothing to choose among (`listSaleLineSetOptions` says so by
    // returning null). Left off the page rather than drawn as an empty question.
    if (!choice || choice.sets.length === 0) continue;

    const current = choice.sets.find((set) => set.offerSetId === choice.currentSetId);
    const stampRows = await readSetStamps(collectionId, current?.itemIds ?? []);
    for (const set of choice.sets) itemsBySet.set(set.offerSetId, set.itemIds);

    stampsByLine.set(line.id, stampRows);
    lines.push({
      lineId: line.id,
      stamps: [],
      conditions: [],
      copyCount: current?.itemIds.length ?? 0,
      answered: line.setChosenByBuyerAt !== null,
      options: choice.sets.map((set) => ({
        offerSetId: set.offerSetId,
        photoIds: [],
        label: "",
        copies: [],
        pieces: [],
        // Only ever true where the buyer answered: an automatic pick is not an answer, and marking
        // it as one would ask them to un-choose something they never chose.
        chosen: line.setChosenByBuyerAt !== null && set.offerSetId === choice.currentSetId,
      })),
    });
  }

  // Everything else on the order (#3120): a line not asked about above is a line with nothing to
  // choose — one copy, a set the seller settled, a free extra.
  const asked = new Set(lines.map((line) => line.lineId));
  const otherLines: SaleShareOtherLineView[] = [];
  const itemsByOtherLine = new Map<string, string[]>();
  for (const line of allLines) {
    if (asked.has(line.id) || line.items.length === 0) continue;
    const itemIds = sortSetItems(
      line.items.map((li) => ({
        itemId: li.itemId,
        sortOrder:
          li.item.offerSetMemberships.find((m) => m.offerSetId === line.offerSetId)?.sortOrder ?? null,
        catalogSortKey: li.item.stamp?.primaryCatalogSortKey ?? null,
      }))
    ).map((row) => row.itemId);
    itemsByOtherLine.set(line.id, itemIds);
    stampsByLine.set(line.id, await readSetStamps(collectionId, itemIds));
    otherLines.push({
      lineId: line.id,
      stamps: [],
      conditions: [],
      copyCount: itemIds.length,
      freeExtra: line.freeExtra,
      pieces: [],
    });
  }

  // A stamp's name, else its series' (#2770): most stamps carry no name of their own — the name is
  // the series' — and a line named by its catalogue numbers alone reads as nothing to a buyer. Both
  // in the page's language where the collection has it, the partner page's rule (#2606).
  const allStamps = [...stampsByLine.values()].flat();
  const names = await loadTradeShareNames(collectionId, [], sale.collection.defaultLanguage, language, {
    stampIds: allStamps.map((stamp) => stamp.id),
    issueIds: allStamps.flatMap((stamp) => stamp.issueMemberships.map((m) => m.issueId)),
    conditionIds: allStamps.flatMap((stamp) => (stamp.condition ? [stamp.condition.id] : [])),
    certificateStatusIds: [],
    formatIds: [],
  });
  for (const line of [...lines, ...otherLines]) {
    line.stamps = (stampsByLine.get(line.lineId) ?? []).map((stamp) => {
      const membership = stamp.issueMemberships[0];
      return {
        numbers: labeller.catalogNumberParts(stamp),
        name:
          names.stamp(stamp.id, stamp.name) ??
          (membership ? names.issue(membership.issueId, membership.issue.name) : null),
      };
    });
    const seen = new Set<string>();
    line.conditions = (stampsByLine.get(line.lineId) ?? []).flatMap((stamp) => {
      if (!stamp.condition || seen.has(stamp.condition.id)) return [];
      seen.add(stamp.condition.id);
      const own = { name: stamp.condition.name, abbreviation: stamp.condition.abbreviation };
      const translated = names.condition(stamp.condition.id, own);
      const name = translated.name ?? own.name;
      const label = translated.abbreviation || own.abbreviation || name;
      return label ? [{ label, name, color: stamp.condition.color }] : [];
    });
  }

  // Every scan on the page in one query, never one per option; the copies' numbers likewise.
  const allItemIds = new Set([...itemsBySet.values(), ...itemsByOtherLine.values(), leftOutOrder].flat());
  const photos = await photoIdsFor(collectionId, allItemIds);
  const facts = await pieceFactsFor(collectionId, allItemIds);
  const itemNos = new Map([...facts].map(([itemId, fact]) => [itemId, fact.itemNo]));
  const viewer = await viewerSidesFor(collectionId, allItemIds);
  const pieceOf = (itemId: string): SaleSharePieceView[] => {
    const fact = facts.get(itemId);
    if (!fact) return [];
    const label = `#${fact.itemNo}`;
    const sides = viewer.sides.get(itemId) ?? [];
    return [
      {
        label,
        caption: fact.stamp ? (labeller.catalogNumberParts(fact.stamp)[0]?.number ?? null) : null,
        photoIds: photos.get(itemId) ?? [],
        unknownVariant: fact.stamp ? isUnknownVariantCopy(fact.stamp, fact.asMainType) : false,
        missing: missingIds.has(itemId),
        damaged: damagedIds.has(itemId),
        copy: sides.length === 0 ? null : { label, sides },
      },
    ];
  };
  for (const line of otherLines) {
    line.pieces = (itemsByOtherLine.get(line.lineId) ?? []).flatMap(pieceOf);
  }
  for (const line of lines) {
    for (const option of line.options) {
      option.label = saleChoiceOptionLabel(
        (itemsBySet.get(option.offerSetId) ?? []).flatMap((itemId) => {
          const no = itemNos.get(itemId);
          return no === undefined ? [] : [no];
        })
      );
      option.photoIds = (itemsBySet.get(option.offerSetId) ?? []).flatMap(
        (itemId) => photos.get(itemId) ?? []
      );
      option.copies = (itemsBySet.get(option.offerSetId) ?? []).flatMap((itemId) => {
        const sides = viewer.sides.get(itemId) ?? [];
        const no = itemNos.get(itemId);
        return sides.length === 0 ? [] : [{ label: no === undefined ? "" : `#${no}`, sides }];
      });
      option.pieces = (itemsBySet.get(option.offerSetId) ?? []).flatMap(pieceOf);
    }
  }

  return {
    platformName: sale.platform.name,
    orderRef: sale.externalRef,
    soldAt: sale.soldAt.toISOString(),
    lines,
    otherLines,
    missing: leftOutOrder.filter((id) => missingIds.has(id)).flatMap(pieceOf),
    damaged: leftOutOrder.filter((id) => damagedIds.has(id)).flatMap(pieceOf),
    open,
    closedMessage: open
      ? null
      : describeSaleChoiceClosed(
          access.status,
          language,
          access.choiceLocked,
          access.expired,
          access.choiceConfirmed
        ),
    closedTitle: open
      ? null
      : describeSaleChoiceClosedTitle(
          access.status,
          language,
          access.choiceLocked,
          access.expired,
          access.choiceConfirmed
        ),
    confirmed: !open && access.choiceConfirmed && canChooseSaleSet(access.status),
    closesAt: open && access.expiresAt ? access.expiresAt.toISOString() : null,
    scanning: viewer.scanning,
    readAt: new Date().toISOString(),
  };
}

/** What the line is about, in the buyer's terms. The copies of the set the line names today — every
 *  set of one quantity listing holds the same stamps, which is why it is one listing. */
export interface SaleShareConditionView {
  /** The abbreviation, *MNH*; the name when there is none. */
  label: string;
  /** The full name, *Mint never hinged*. */
  name: string;
  /** The condition's chip colour (#728), read as `ConditionChip` reads it. */
  color: string | null;
}

type SetStampRow = StampLabelRow & {
  id: string;
  issueMemberships: { issueId: string; issue: { name: string | null } }[];
  /** The copy's own condition (#2897) — a fact about the copy, carried beside its stamp. */
  condition: { id: string; name: string; abbreviation: string; color: string | null } | null;
};

async function readSetStamps(collectionId: string, itemIds: string[]): Promise<SetStampRow[]> {
  if (itemIds.length === 0) return [];
  const rows = await collectionDb(collectionId).item.findMany({
    where: { id: { in: itemIds }, collectionId },
    select: {
      id: true,
      condition: { select: { id: true, name: true, abbreviation: true, color: true } },
      stamp: {
        select: {
          ...STAMP_LABEL_SELECT.stamp.select,
          id: true,
          // The series, for the name a stamp without its own is known by (#2770).
          issueMemberships: { select: { issueId: true, issue: { select: { name: true } } }, take: 1 },
        },
      },
    },
  });
  // Back into the set's own order (#306), which the candidate read already resolved: a series listed
  // as one set reads as a series or it reads as a bag.
  const byItem = new Map(rows.map((row) => [row.id, row]));
  return itemIds.flatMap((itemId) => {
    const row = byItem.get(itemId);
    return row?.stamp ? [{ ...row.stamp, condition: row.condition }] : [];
  });
}

/** What the page says under each copy (#3120): its own number (#2772), its stamp's main catalogue
 *  number and whether it is an unknown variant. One query for the whole page. */
async function pieceFactsFor(collectionId: string, itemIds: Set<string>) {
  if (itemIds.size === 0) return new Map<string, never>();
  const rows = await collectionDb(collectionId).item.findMany({
    where: { id: { in: [...itemIds] }, collectionId },
    select: {
      id: true,
      itemNo: true,
      asMainType: true,
      stamp: {
        select: {
          ...STAMP_LABEL_SELECT.stamp.select,
          canBeMainType: true,
          variants: { select: VARIANT_FLAG_SELECT },
        },
      },
    },
  });
  return new Map(rows.map((row) => [row.id, row]));
}

/** The scans of a set of copies, in the app's own order — front, back, then the extras. One query
 *  for the whole page. `trade-proposals.ts`'s own reader, kept here rather than shared because the
 *  two pages are the only callers and neither is the other's abstraction. */
async function photoIdsFor(
  collectionId: string,
  itemIds: Set<string>
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (itemIds.size === 0) return out;
  const rows = await collectionDb(collectionId).photo.findMany({
    where: { itemId: { in: [...itemIds] } },
    select: { id: true, itemId: true, role: true, title: true, sortOrder: true },
  });
  const byItem = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!row.itemId) continue;
    const existing = byItem.get(row.itemId);
    if (existing) existing.push(row);
    else byItem.set(row.itemId, [row]);
  }
  for (const [itemId, group] of byItem) {
    out.set(
      itemId,
      group
        .map((p) => ({
          id: p.id,
          role: (p.role === "front" || p.role === "back" ? p.role : null) as
            | "front"
            | "back"
            | null,
          title: p.title,
          sortOrder: p.sortOrder,
        }))
        .sort(sortPhotos)
        .map((p) => p.id)
    );
  }
  return out;
}

/**
 * The copies' front and back as the measuring viewer opens them (#2898), with the scales they were
 * taken at. Read beside `photoIdsFor` rather than folded into it because the trade page shares that
 * reader's shape and has no viewer.
 *
 * A picture's scale is the collector's own statement (`photo-scale.ts`): the profile it was given, a
 * resolution typed for it, or the collection's default for one never given a scale. The profiles go
 * out **under a plain name** (*Scan*), with their resolution and calibration — the buyer needs the scale,
 * not the name the collector gave the scanner. A typed resolution goes out as a profile of its own so
 * the viewer has one kind of thing to open on.
 */
async function viewerSidesFor(
  collectionId: string,
  itemIds: Set<string>
): Promise<{ sides: Map<string, SaleShareSideView[]>; scanning: ScanningSetup }> {
  const sides = new Map<string, SaleShareSideView[]>();
  const scanning: ScanningSetup = { profiles: [], defaultProfileId: null };
  if (itemIds.size === 0) return { sides, scanning };
  const [rows, setup] = await Promise.all([
    collectionDb(collectionId).photo.findMany({
      where: { itemId: { in: [...itemIds] }, role: { in: ["front", "back"] } },
      select: {
        id: true,
        itemId: true,
        role: true,
        scanningProfileId: true,
        scanDpi: true,
        noScale: true,
        ...PHOTO_FRAME_SELECT,
      },
    }),
    getScanningSetup(collectionId),
  ]);
  const used = new Map<string, ScanningProfileView>();
  const profileFor = (row: (typeof rows)[number]): string | null => {
    const { scale } = resolvePhotoScale(photoScaleOf(row), setup.defaultProfileId);
    if (scale.kind === "typed") {
      const id = `dpi:${scale.dpi}`;
      if (!used.has(id)) {
        used.set(id, { id, name: "Stated resolution", nominalDpi: scale.dpi, calibration: null });
      }
      return id;
    }
    if (scale.kind !== "profile") return null;
    const profile = setup.profiles.find((p) => p.id === scale.profileId);
    if (!profile) return null;
    if (!used.has(profile.id)) {
      // The viewer prints the resolution and whether it is calibrated beside the name itself.
      used.set(profile.id, { ...profile, name: "Scan" });
    }
    return profile.id;
  };
  for (const row of rows) {
    if (!row.itemId || (row.role !== "front" && row.role !== "back")) continue;
    const frame = measureFrameOf(row);
    const profileId = frame ? profileFor(row) : null;
    const side: SaleShareSideView = {
      side: row.role,
      photoId: row.id,
      frame: profileId ? frame : null,
      scanningProfileId: profileId,
    };
    const list = sides.get(row.itemId) ?? [];
    // One picture per side: the reserved slots are front and back, as everywhere a copy is listed.
    if (!list.some((s) => s.side === side.side)) list.push(side);
    sides.set(row.itemId, list);
  }
  for (const list of sides.values()) list.sort((a, b) => (a.side === b.side ? 0 : a.side === "front" ? -1 : 1));
  scanning.profiles = [...used.values()];
  return { sides, scanning };
}

// ── The answer ──────────────────────────────────────────────────────────────────────────────────

/**
 * Record which copy the buyer wants.
 *
 * The write is `swapSaleLineSet` (#697) — the seller's own — so the copies move, the price stands,
 * the packing marks of the copies that are no longer going are dropped and `setChoicePending`
 * clears, exactly as when the seller picks. What differs is one flag on the way in: the line is
 * stamped `setChosenByBuyerAt`, which is how the seller sees who chose and how this page knows the
 * line is still the buyer's to change.
 *
 * Refused when the parcel has been packed, the seller has locked the choice (#2802) or the link's
 * expiry has passed (#2886), and refused for a line that is not this order's or is not
 * the buyer's to answer. The candidate set itself is checked by `swapSaleLineSet`, which is where
 * *that* question already lived: another offer's set, or one whose copies have since sold, is
 * refused by name.
 */
export async function saveBuyerSetChoice(
  access: SaleShareAccess,
  lineId: string,
  offerSetId: string
): Promise<{ offerSetId: string }> {
  const { collectionId } = access;
  if (!isSaleChoiceOpen(access.status, access.choiceLocked, access.expired)) {
    throw new VisitorError(
      describeSaleChoiceClosed(
        access.status,
        "en",
        access.choiceLocked,
        access.expired,
        access.choiceConfirmed
      )
    );
  }

  // The one place a reader-supplied id reaches a query, and it is bounded by the token's own sale
  // before it reaches a write.
  const line = await collectionDb(collectionId).saleLine.findFirst({
    where: {
      id: lineId,
      saleId: access.saleId,
      OR: [{ setChoicePending: true }, { setChosenByBuyerAt: { not: null } }],
    },
    select: { id: true },
  });
  if (!line) {
    throw new VisitorError("That copy is not one this order is asking about any more.");
  }

  await swapSaleLineSet(access.ownerId, collectionId, lineId, offerSetId, { byBuyer: true });
  return { offerSetId };
}

/**
 * **The buyer marks the choice as final** (#2910; the owner, 2026-12-08): *I am done choosing*, so the
 * seller can pack without waiting for the link's expiry.
 *
 * It closes the choice the way the seller's lock does (#2802) — by setting that same lock — so every
 * reader of the lock (the page, the choice route, the seller's dialog) treats it alike with nothing
 * new to learn, and `choiceConfirmedAt` beside it says the lock is the buyer's: the page's banner
 * names it, the seller's screens show when. The seller's *Open* clears both (`setSaleShareChoiceLocked`).
 *
 * Refused while the choice is already closed — packed or later, locked, or expired — by the same
 * `isSaleChoiceOpen` the pick is refused by, so a confirmation never lands on a question somebody else
 * has closed. The write is conditional on the lock still being clear, so a seller locking in the same
 * moment wins and keeps their own time. Lines the buyer left unanswered stay as they are, for the
 * seller to settle: the confirm step tells the buyer so before they confirm.
 */
export async function confirmBuyerChoice(access: SaleShareAccess): Promise<{ confirmedAt: string }> {
  const { collectionId } = access;
  if (!isSaleChoiceOpen(access.status, access.choiceLocked, access.expired)) {
    throw new VisitorError(
      describeSaleChoiceClosed(
        access.status,
        "en",
        access.choiceLocked,
        access.expired,
        access.choiceConfirmed
      )
    );
  }
  const now = new Date();
  const written = await collectionDb(collectionId).saleShareToken.updateMany({
    where: { saleId: access.saleId, choiceLockedAt: null },
    data: { choiceLockedAt: now, choiceConfirmedAt: now },
  });
  if (written.count === 0) {
    throw new VisitorError(describeSaleChoiceClosed(access.status, "en", true, access.expired));
  }
  return { confirmedAt: now.toISOString() };
}

// ── The scans ───────────────────────────────────────────────────────────────────────────────────

/**
 * Whether a scan may be served through this token.
 *
 * The same scoping rule as everything else: a picture is reachable when it hangs on a copy of one of
 * the **listings this order is still asking about**, and the copy has not left on somebody else's
 * sale. Asked as one query anchored on the photo, so a thumbnail costs a lookup rather than the
 * page's whole derivation.
 *
 * Slightly wider than the page in one direction, and deliberately: a set is atomic, so one copy sold
 * elsewhere retires the whole set from the options while its siblings' scans stay servable. They are
 * copies of the listing this buyer bought from, reachable only by guessing a photo id, and narrowing
 * it further would mean re-deriving the candidate pool on every thumbnail.
 */
export async function canServeSaleSharePhoto(
  access: SaleShareAccess,
  photoId: string
): Promise<boolean> {
  const { collectionId } = access;
  // A copy already on this order — any line of it, the ones with nothing to choose included (#3120).
  if (await isOrderCopyPhoto(access, photoId)) return true;
  const lines = await collectionDb(collectionId).saleLine.findMany({
    where: {
      saleId: access.saleId,
      offerId: { not: null },
      OR: [{ setChoicePending: true }, { setChosenByBuyerAt: { not: null } }],
    },
    select: { id: true, offerId: true },
  });
  if (lines.length === 0) return false;

  const photo = await collectionDb(collectionId).photo.findFirst({
    where: {
      id: photoId,
      item: {
        collectionId,
        offerSetMemberships: {
          some: {
            offerSet: { offerId: { in: lines.flatMap((l) => (l.offerId ? [l.offerId] : [])) } },
          },
        },
        // Free, or already on one of this order's own lines — a copy that left on somebody else's
        // sale is nothing to do with this question.
        OR: [
          { saleLineItems: { none: {} } },
          { saleLineItems: { some: { saleLineId: { in: lines.map((l) => l.id) } } } },
        ],
      },
    },
    select: { id: true },
  });
  return photo !== null;
}

/** Whether a scan is of a copy **on this order** (#3120): the rest of the order the buyer may show
 *  holds copies that are theirs already, whatever line they are on. */
async function isOrderCopyPhoto(access: SaleShareAccess, photoId: string): Promise<boolean> {
  const { collectionId } = access;
  const photo = await collectionDb(collectionId).photo.findFirst({
    where: {
      id: photoId,
      item: {
        collectionId,
        saleLineItems: { some: { saleLine: { saleId: access.saleId } } },
      },
    },
    select: { id: true },
  });
  return photo !== null;
}
