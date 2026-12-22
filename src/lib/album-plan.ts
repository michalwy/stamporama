import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import {
  getAlbum,
  getAlbumEntries,
  getAlbumFreePages,
  getAlbumTextBlocks,
  type AlbumData,
  type AlbumEntryData,
  type AlbumFreePageData,
  type AlbumTextBlockData,
} from "./albums";
import { resolveAlbumPictures, type AlbumPictureRef } from "./album-pictures";
import { albumCorrectedStampSize } from "./album-corrections";
import { getHawidStrips, type HawidStripData } from "./hawid-stock";
import {
  albumHawidMargins,
  albumRenderPreset,
  renderAlbumText,
  type AlbumRenderPreset,
} from "./album-template-rules";
import { planHawidBox, type HawidBox } from "./hawid";
import { resolveStampSize, type StampSizeEntry } from "./stamp-size";
import { stampSizeFields, STAMP_SIZE_SELECT } from "./stamp-attributes";
import { compareCatalogSortKeys } from "./catalog-sort-key";
import { buildAreaVendorMaps, type AreaVendorMaps } from "./area-vendor";
import { getCollectionAreas } from "./areas";
import { loadIssuePrefixMap } from "./issue-prefix";
import { joinCatalogPrefix, type ResolvedCatalogPrefix } from "./catalog-number";
import {
  makeTitleCopyMapper,
  TITLE_COPY_STAMP_SELECT,
  type TitleCopyStampRow,
} from "./title-copy";
import {
  templateFallbacks,
  type TitleFallback,
  type TitleTemplateCopy,
} from "./offer-title-template";
import { albumTextMetrics } from "./album-metrics";
import { languageLabel, normalizeLanguage } from "./languages";
import { resolveChecklistName } from "./checklist-name";
import {
  albumEffectivePrintModes,
  albumPrintedWithinIssue,
  type AlbumEffectivePrintMode,
  type AlbumPrintMode,
} from "./album-print-mode";
import { albumNameState, type AlbumNameState } from "./album-name";
import { resolveAlbumFrameOrnament } from "./album-ornament-store";
import type { AlbumOrnamentDrawing } from "./album-ornament-svg";
import { getAlbumPrintedIndex, type AlbumPrintedIndex } from "./album-printed-pages";
import { albumPlanFingerprint, albumYearSheetApart } from "./album-print-rules";
import { albumComparableFreeElements, type AlbumComparablePage } from "./album-divergence";
import { chapterAreaPrefix, chapterTitle, loadAlbumChapters } from "./album-chapters";
import {
  chapterParentMap,
  entriesInChapterOrder,
  entryChapterIds,
  sheetPrefix,
  type AlbumChapterDef,
} from "./album-chapter-rules";
import {
  albumPlacedFooter,
  planAlbumPages,
  type AlbumPlan,
  type AlbumBoxSpec,
  type AlbumBlockSpec,
  type AlbumFreeElementSpec,
  type AlbumPlacedText,
  type AlbumPlannedPage,
} from "./album-layout";

// The album plan's server half (#767): what the pure layout engine (`album-layout.ts`) is fed, and
// what its output is named.
//
// **The geometry is not here and must never arrive here.** Every millimetre is decided in
// `album-layout.ts` over boxes sized by `hawid.ts` (#765), so the PDF (#768) and the editor canvas
// (#769) cannot drift apart. This module reads rows, resolves text in the album's language, and
// gives the page its identity.
//
// ## A page's identity is its catalog range
//
// `PL 303-309`, from `formatCatalogRange` (#400) over the primary-catalog numbers of the stamps that
// actually landed on the page, prefixed by the area's own catalog prefix. Never a page number: a
// number is a position, and a position moves when anything before it moves, so inserting one stamp
// would invalidate the numbering of every card already in the binder. A range is derived from the
// page's own contents, so an insertion disturbs the one card it lands on.
//
// ## A live page is a derivation; a printed one is a record
//
// Nothing about a live page is stored. It is planned from current data every time it is asked for.
// A page the collector marks **printed** is the other thing entirely — a stored result, kept whole
// in `album_printed_page.snapshot` (#778, `album-snapshot.ts`) — and this module never resolves
// anything for one. `AlbumBlockSpec.printedPageIds` is the seam: a block already on paper names the
// sheets it is on, states **no boxes**, and the planner steps over it rather than routing content
// around it.
//
// Three consequences of that seam, all deliberate:
//
// - A stamp on a printed page is not in the live plan at all. It is on the card, not in the
//   derivation.
// - A stamp that *joins* a checklist whose card is in a binder appears **nowhere**. The whole block
//   is skipped, and inventing a home for the stamp on the next live page would hide exactly the
//   thing the collector needs to be told about. That silence is what a **continuation page**
//   answers: `AlbumEntry.continuesPrintedPageId` set, the stamps on no sheet yet are planned as a
//   block of their own with its own catalog range, filed after the sheets that already carry them.
// - A sheet the collector has answered with a **reprint** is not in the printed index at all, so its
//   content is back in the live plan and re-plans in full. Its row survives to say a superseded card
//   is still in the binder.
//
// There is deliberately **nothing here that compares two plans**. A live page reshuffling harms
// nothing — that is what makes it live — so the only comparison with a customer is against paper.
// That report is `album-printing.ts`, over the pure diff in `album-divergence.ts`; what this module
// owes it is {@link albumPlanContext}, so the reference it plans is planned by the same reader.

/** One box of the plan: the piece of hawid, and everything a surface has to be able to say about it
 *  that is not geometry. */
export interface AlbumBoxData extends AlbumBoxSpec {
  stampId: string;
  /** The strip it is cut from, or **null** for an oversize box — a piece no strip in stock is tall
   *  enough for, which goes in a pocket (#765). The cutting list (#770) reads this. */
  strip: HawidStripData | null;
  /** Where the size came from (#763). `inherited` means a checklist neighbour's figure, and anything
   *  drawn from one has to say so — a collector cutting to an inherited number as if it had been
   *  measured is the failure that whole rule is arranged against. Null when nothing on the checklist
   *  states a size at all. */
  sizeSource: "stated" | "inherited" | null;
  /** The stamp the size was taken from — this stamp when `stated`, null when nothing stated one. */
  sizeFromStampId: string | null;
  /** The stamp's primary-catalog number, for the page's range. Null for a stamp with no number,
   *  which contributes nothing to the identity of the page it sits on. */
  catalogNumber: string | null;
  catalogSortKey: string | null;
  /** True when the collector has corrected this box by hand (#769). A fact about **how the figure
   *  was arrived at**, kept for the same reason `sizeSource` is: the editor and the cutting list have
   *  to be able to say that a cut is one somebody typed rather than one the drawer decided. It is
   *  not printed and it is not compared. */
  sizeAdjusted: boolean;
}

/** A page as the plan hands it over: the geometry, its identity, and the footer rendered into the
 *  band the layout reserved for it. */
export interface AlbumPlanPage {
  /** The page's catalog range — `PL 303-309` — or blank for a page whose stamps carry no numbers. */
  range: string;
  layout: AlbumPlannedPage<AlbumBoxData>;
  /** The footer text placed in the reserved band. Null when the template prints none — and always
   *  for a printed sheet, whose footer is in its snapshot with everything else it printed. */
  footer: AlbumPlacedText | null;
}

export interface AlbumPlanResult {
  album: AlbumData;
  entries: AlbumEntryData[];
  pages: AlbumPlanPage[];
  /** What of this album is already on paper (#778) — read once here so nothing downstream reads it
   *  a second time and gets a different answer. */
  printed: AlbumPrintedIndex;
  /** True when the collection has described no hawid stock, which makes **every** box oversize
   *  (#765). Deliberate on the rule's part, and worth saying out loud on the screen rather than
   *  leaving a page of pocket-mounted definitives to be puzzled over. */
  emptyStock: boolean;
  /** The area's name in the album's language, offered in place of the default-language name the
   *  album still carries (#1311). Null when there is nothing to offer. */
  nameSuggestion: string | null;
  /** The corner ornament the album's frame names, resolved (#1427) — what its live sheets print.
   *  Null for a frame without one, or for an upload the collection no longer has. */
  frameOrnament: AlbumOrnamentDrawing | null;
  /** The pages without stamps that are a **chapter's title page** (#3262), by id — what a list of
   *  sheets marks as one. Empty for an album with no chapters. */
  titlePageIds: ReadonlySet<string>;
}

/** What a caller may substitute when asking *what would this album look like* — the preset (#795,
 *  #1215) or the name (#1311). Nothing is written; see {@link albumPlanContext}. */
export type AlbumPlanOverride = Partial<AlbumRenderPreset> & { name?: string };

const { color, watermark, paper, printing, issueFormat, variants, ...PLAN_STAMP_NAMING } = TITLE_COPY_STAMP_SELECT;

/** A plan's stamps in two halves: a large album has thousands of them, and Prisma reads the relations
 *  of one select one after another on a transaction's one connection, so two transactions share them. */
const PLAN_STAMP_SELECTS = {
  naming: { ...PLAN_STAMP_NAMING, ...STAMP_SIZE_SELECT, primaryCatalogSortKey: true },
  attributes: { id: true, color, watermark, paper, printing, issueFormat, variants },
} satisfies Record<string, Prisma.StampSelect>;

type PlanStampRow = TitleCopyStampRow & {
  widthMm: Prisma.Decimal | null;
  heightMm: Prisma.Decimal | null;
  primaryCatalogSortKey: string | null;
};

/** The collection's stamps among `stampIds`, by id, with everything a plan prints of one. */
async function readPlanStamps(collectionId: string, stampIds: readonly string[]): Promise<Map<string, PlanStampRow>> {
  if (stampIds.length === 0) return new Map();
  const where = { id: { in: [...stampIds] }, collectionId };
  const { stamp } = collectionDb(collectionId);
  const [named, described] = await Promise.all([
    stamp.findMany({ where, select: PLAN_STAMP_SELECTS.naming }),
    stamp.findMany({ where, select: PLAN_STAMP_SELECTS.attributes }),
  ]);
  const attributes = new Map(described.map((row) => [row.id, row]));
  const rows = new Map<string, PlanStampRow>();
  for (const row of named) {
    const its = attributes.get(row.id);
    if (its) rows.set(row.id, { ...row, ...its });
  }
  return rows;
}

/** The stamp's number in the album's own catalogue — the area's primary vendor — and the prefix the
 *  page range is written under. Both come from the shared area-vendor resolution, so a box label and
 *  a footer cannot disagree about which book the page is in. */
function primaryNumber(
  stamp: PlanStampRow,
  maps: AreaVendorMaps
): { number: string | null; prefix: ResolvedCatalogPrefix | null } {
  const link = stamp.stampAreaLinks.find((a) => a.isPrimary) ?? stamp.stampAreaLinks[0];
  const areaId = link?.collectionAreaId ?? null;
  const issueId = stamp.issueMemberships[0]?.issue.id ?? null;
  const primaryVendorId = areaId ? (maps.primaryVendorByArea.get(areaId) ?? null) : null;
  const vendorMap = maps.vendorMapFor(areaId, issueId);
  const cn =
    stamp.catalogNumbers.find((c) => c.catalogVendorId === primaryVendorId) ??
    stamp.catalogNumbers[0] ??
    null;
  if (!cn) return { number: null, prefix: null };
  const entry = vendorMap.get(cn.catalogVendorId);
  return {
    number: cn.number,
    prefix: entry?.prefix ? { prefix: entry.prefix, joined: entry.prefixJoined } : null,
  };
}

/**
 * Everything an album needs read and resolved before any geometry happens.
 *
 * Split out of {@link planAlbum} because the **divergence report** (#778) has to plan a second time,
 * over one printed card's own entries rather than the whole album, and it must reach the same
 * answers: the same sizes, the same boxes out of the same drawer, the same texts in the same
 * language, the same range under the same prefix. Two readers of that would be two answers to a
 * question with one, and the answer that is wrong is the one that says a card in a binder is fine.
 *
 * The order of operations matters and is stated because each step depends on the one before it:
 * sizes resolve through the checklist (#763), the box comes from the size plus the album's own
 * clearances and the live stock (#765), and the texts render in the album's language (#755). The
 * geometry happens after all of it, once, in `album-layout.ts`.
 *
 * `override` answers *what would this album look like under that preset, or that name* and has three
 * callers: the live preview beside a template or an album's own values (#795, #1215), the count of
 * printed sheets a change to an album's own values would make diverge (#1215), and the same count
 * before an album takes the name it was offered (#1311). Nothing is written and the album keeps the
 * values it holds; see the note where it is substituted for why it has to be substituted there and
 * not later.
 */
export interface AlbumPlanContext {
  album: AlbumData;
  /** The album's entries **in the order it prints them**: chapter by chapter (#3262), and inside a
   *  chapter in the collector's own order. For an album with no chapters that is the order they are
   *  stored in, as it always was. */
  entries: AlbumEntryData[];
  /** The album's chapters by area (#3262), in order. **Empty for an album that is one chapter of its
   *  own area** — every album made before chapters, and nothing about it is planned through them. */
  chapters: AlbumChapterDef[];
  /** Each entry's chapter, by entry id; null for an entry no chapter holds. Empty with no chapters. */
  chapterOfEntry: ReadonlyMap<string, string | null>;
  /** Each chapter's title, by chapter id — its areas' title names in the album's language. */
  chapterTitles: ReadonlyMap<string, string>;
  /** The collector's own text blocks (#769), in the order they are filed. */
  textBlocks: AlbumTextBlockData[];
  /** The album's pages without stamps (#1429), in the order they are filed. */
  freePages: AlbumFreePageData[];
  /** The library pictures those pages place, by id — read once here, for their proportions. */
  pictures: Map<string, AlbumPictureRef>;
  printed: AlbumPrintedIndex;
  emptyStock: boolean;
  /** The corner ornament the frame names, resolved once here for every sheet drawn from this
   *  context (#1427) — under the override, so a preview draws the ornament being chosen. */
  frameOrnament: AlbumOrnamentDrawing | null;
  /** The album's language as texts resolve in it — **null when it is the collection's default**, where
   *  nothing can fall back. */
  language: string | null;
  /** Whether the album's name is still the area's default-language name, and what to do about it
   *  (#1308, #1311). */
  nameState: AlbumNameState;
  /** What the running head fell back on — the area's name, when the album is still named after it in
   *  the default language (#1308). Empty otherwise, and for a name the collector wrote. */
  titleGaps: TitleFallback[];
  /** The boxes of `stampIds`, sized through the whole entry's checklist. */
  boxesFor(entry: AlbumEntryData, stampIds: readonly string[]): AlbumBoxData[];
  /** The entry's checklist heading, rendered in the album's language. */
  checklistHeading(entry: AlbumEntryData): string;
  /** How each entry prints relative to its issue (#1509), by entry id — the collector's own choice or
   *  the default, which reads the whole album. */
  printModes: Map<string, AlbumEffectivePrintMode>;
  /**
   * The heading an issue's checklists print under (#1509): the checklist template rendered with the
   * **issue's** title in the album's language — its translation, as a checklist named after its issue
   * already prints one — over the stamps of every checklist of that issue in the album. Every run of
   * the issue, live or a card's reference, reads the one string.
   */
  issueHeading(entry: AlbumEntryData): string;
  /** The entry's name as its sub-heading prints it (#1509) — the checklist's own name in the album's
   *  language, and nothing else. */
  subheading(entry: AlbumEntryData): string;
  /** What the issue heading and a sub-heading fell back on (#1308's flag, for #1509's texts). */
  issueHeadingGaps(entry: AlbumEntryData): TitleFallback[];
  subheadingGaps(entry: AlbumEntryData): TitleFallback[];
  /** An entry's block as the plan places it, in `mode` — its heading, voice and issue run (#1509). The
   *  one place a mode becomes a block, so the live plan and a card's reference cannot disagree on it. */
  entryBlock(
    entry: AlbumEntryData,
    stampIds: readonly string[],
    mode: AlbumPrintMode,
    printedPageIds: readonly string[] | null,
    sheetsBefore?: number
  ): AlbumBlockSpec<AlbumBoxData>;
  /** The chapter heading a year group of these entries prints. */
  chapterHeading(entries: readonly AlbumEntryData[]): string;
  /**
   * Which entity fields one of the album's texts rendered **untranslated** for these stamps (#298).
   *
   * An album prints in one language of its own (#755) and every token falls back to the entity's
   * default-language value when a translation is missing. On a screen that is a small annoyance; on a
   * card glued into a binder it is permanent, so the editor (#769) flags it before the sheet goes
   * into the printer and offers to fill the gap in place (#299/#300).
   *
   * Asked **per template**, not per stamp, so a missing translation on a field none of the album's
   * four texts names is not reported — `templateFallbacks` walks the template's own placeholders,
   * which is what makes the flag on the page and the gap in the panel the same claim. And no
   * fallback template is passed: a blank album text is a real value (#766) and renders blank, so it
   * can fall back on nothing.
   *
   * `entry` is the checklist a heading is rendered for, whose `{checklistName}` can fall back too
   * (#1308); `{albumName}` reports the running head's gap wherever a text prints it.
   */
  textGaps(
    template: string,
    stampIds: readonly string[],
    entry?: AlbumEntryData | null
  ): TitleFallback[];
  /** Name each page of a laid-out plan and render its footer into the band reserved for it. */
  finish(plan: AlbumPlan<AlbumBoxData>): AlbumPlanPage[];
}

export async function albumPlanContext(
  ownerId: string,
  collectionId: string,
  albumId: string,
  override: AlbumPlanOverride | null = null
): Promise<AlbumPlanContext | null> {
  const row = await getAlbum(ownerId, collectionId, albumId);
  if (!row) return null;
  // The album's own values, unless a caller is asking *what would this album look like under that
  // preset* — the preview (#795, #1215) and the divergence count before a save (#1215) — or under
  // that name, the count before taking the one it was offered (#1311). It is
  // read-only in the strongest sense: the override never reaches a write, the album keeps the values
  // it holds (#308's rule, #766), and the next read of this album is unaffected. It is substituted **here**,
  // before anything is resolved, because the clearances are read once into `margins` below and the
  // texts are read through this object — a caller swapping the preset afterwards would get the new
  // faces with the old box heights, which is precisely the confident wrong answer a preview must
  // never produce.
  const album: AlbumData = override ? { ...row, ...override } : row;
  const [storedEntries, textBlocks, freePages, chapters] = await Promise.all([
    getAlbumEntries(ownerId, collectionId, albumId),
    getAlbumTextBlocks(ownerId, collectionId, albumId),
    getAlbumFreePages(ownerId, collectionId, albumId),
    loadAlbumChapters(collectionId, albumId),
  ]);

  const stampIds = [...new Set(storedEntries.flatMap((e) => e.stampIds))];
  const [byId, stock, areas, issuePrefixes, toCopy, printed, collection, frameOrnament, pictures] = await Promise.all([
    readPlanStamps(collectionId, stampIds),
    getHawidStrips(ownerId, album.collectionId),
    getCollectionAreas(ownerId, album.collectionId),
    loadIssuePrefixMap(album.collectionId),
    makeTitleCopyMapper(ownerId, album.collectionId, album.language),
    getAlbumPrintedIndex(collectionId, albumId),
    collectionDb(collectionId).collection.findUnique({
      where: { id: album.collectionId },
      select: { defaultLanguage: true },
    }),
    resolveAlbumFrameOrnament(album.collectionId, album.frameOrnament),
    resolveAlbumPictures(
      album.collectionId,
      freePages.flatMap((page) => page.elements.flatMap((el) => (el.pictureId ? [el.pictureId] : [])))
    ),
  ]);
  const maps = buildAreaVendorMaps(areas, issuePrefixes);
  // The album's chapters by area (#3262). An entry's chapter is derived from the area its issue is
  // filed in — never stored — and the album prints chapter by chapter, each in the collector's own
  // order. With no chapters both are the identity: the entries as stored, and no entry in a chapter.
  const parentOf = chapterParentMap(areas);
  const chapterOfEntry = entryChapterIds(chapters, storedEntries, parentOf);
  const entries = entriesInChapterOrder(chapters, storedEntries, chapterOfEntry);
  const chapterTitles = new Map(
    chapters.map((chapter) => [chapter.id, chapterTitle(areas, chapter.areaIds, album.language)])
  );
  // The language texts resolve in, normalised exactly as `makeTitleCopyMapper` normalises it: the
  // collection's own default is no language at all, because its words already live in the entities'
  // own columns and nothing written in it can have fallen back (#298).
  const albumLanguage = normalizeLanguage(album.language);
  const language =
    albumLanguage && albumLanguage !== normalizeLanguage(collection?.defaultLanguage)
      ? albumLanguage
      : null;
  const nameState = albumNameState(areas, album, language);
  const checklistNameOf = (entry: AlbumEntryData) => resolveChecklistName(entry, language);
  // The issue's own title in the album's language (#1509): the checklist rule read for a checklist
  // named after its issue, which is exactly what `resolveChecklistName` does for one — the issue's
  // translation, else the default-language title flagged against the issue.
  const issueNameOf = (entry: AlbumEntryData) =>
    resolveChecklistName(
      {
        checklistId: entry.checklistId,
        checklistName: entry.issueName ?? entry.checklistName,
        checklistNameByLanguage: {},
        issueId: entry.issueId,
        issueName: entry.issueName,
        issueNameByLanguage: entry.issueNameByLanguage,
      },
      language
    );
  const printModes = albumEffectivePrintModes(entries);

  // One `TitleTemplateCopy` per stamp, resolved in the album's language through the very mapper an
  // offer title uses — a box label and a listing title must name a stamp the same way.
  const copyById = new Map<string, TitleTemplateCopy>();
  for (const [id, stamp] of byId) {
    copyById.set(
      id,
      toCopy({
        id,
        // An album box is a catalogue slot, not an owned copy: no copy number, no condition, no
        // certificate, no format, no location. That is the whole point of a page that doubles as a
        // want list (#755), and `ALBUM_BOX_LABEL_TOKENS` leaves those tokens out for the same reason.
        itemNo: null,
        stamp,
        condition: null,
        certificateStatus: null,
        format: null,
        location: null,
        locationRef: null,
        // Nor faults (#1559): a slot holds no piece that could be thinned.
        faults: [],
        // A slot is one catalogue position by definition, so there is no carrier to enumerate.
        stampCount: 1,
        stamps: [],
        candidateTrees: 0,
        candidates: [],
      })
    );
  }

  const margins = albumHawidMargins(album);

  /** The boxes of `stampIds`, sized through the whole entry.
   *
   *  The list is passed rather than taken from the entry because a **continuation page** (#778)
   *  prints only the stamps of an entry that are on no sheet yet. The size resolution still runs over
   *  the entry's whole checklist: a neighbour's figure is evidence because the series came off one
   *  sheet, and which of them happens to be on paper already has nothing to do with that. */
  const boxesFor = (entry: AlbumEntryData, stampIds: readonly string[]): AlbumBoxData[] => {
    // Sizes resolve through the checklist **in catalog sort order** — that order is the press run,
    // and a neighbour's size is only evidence because `301` and `302` came off the same sheet
    // (#763). The album's own print order is a display choice and must not move the resolution.
    const sizeEntries: StampSizeEntry[] = entry.stampIds
      .map((id) => ({ id, row: byId.get(id) }))
      .filter((e): e is { id: string; row: PlanStampRow } => !!e.row)
      .sort(
        (a, b) =>
          compareCatalogSortKeys(a.row.primaryCatalogSortKey, b.row.primaryCatalogSortKey) ||
          a.id.localeCompare(b.id)
      )
      .map((e) => ({ stampId: e.id, ...stampSizeFields(e.row) }));

    return stampIds.flatMap((stampId) => {
      const stamp = byId.get(stampId);
      if (!stamp) return [];
      const resolved = resolveStampSize(sizeEntries, stampId);
      const copy = copyById.get(stampId);
      const label = copy
        ? renderAlbumText(album.boxLabelTemplate, [copy], { albumName: album.name })
        : "";
      // A stamp nobody on the checklist has measured still gets a box — a slot missing from a page
      // is a slot the collector never notices is missing, and the page is a want list. It gets a
      // **degenerate** one, the clearances and nothing else, rather than a plausible default: an
      // invented size that looks like a stamp is exactly what #763 exists to prevent, and this box
      // is visibly not one. `sizeSource` is null, the editor (#769) says so, and the cutting list
      // (#770) has nothing to cut.
      const stated = resolved ?? { widthMm: 0, heightMm: 0 };
      // The collector's own correction on **this box** (#769), applied to the stamp's size *before*
      // the box rule runs. Not to the box the rule produced: a hawid box's height is the height of
      // the shortest strip the piece fits into, so correcting the finished box would draw one at a
      // height no strip has — the page-disagrees-with-the-desk failure #765 exists to prevent. So the
      // height moves in strip steps and the width, which is the cut, moves continuously.
      const adjustment = entry.boxAdjustments[stampId] ?? null;
      const size = albumCorrectedStampSize(stated, adjustment);
      const hawid: HawidBox<HawidStripData> = planHawidBox(size, margins, stock);
      const { number } = primaryNumber(stamp, maps);
      return [
        {
          widthMm: hawid.widthMm,
          heightMm: hawid.heightMm,
          label,
          stampId,
          strip: hawid.strip,
          sizeSource: resolved?.source ?? null,
          sizeFromStampId: resolved?.fromStampId ?? null,
          catalogNumber: number,
          catalogSortKey: stamp.primaryCatalogSortKey,
          sizeAdjusted: adjustment !== null,
          // The collector's own row break (#1214). On a continuation block whose first box this is,
          // there is no row to close and the layout ignores it — which is right: the sheet already
          // starts a row there.
          ...(entry.rowBreaks.includes(stampId) ? { rowBreakBefore: true } : {}),
        },
      ];
    });
  };

  // The area's own prefix, for the page range. Taken from the album's area rather than per stamp: an
  // album is scoped to one area and the footer names the binder, so `PL 303-309` is the whole of it.
  const areaPrefix = albumAreaPrefix(album, maps, byId);

  // In an album with chapters (#3262) a sheet's range is written under **its chapter's** prefix —
  // Alsace and Lorraine are both numbered 1-16, and one prefix for the whole album would print two
  // cards called `1-16` — and under the stamps' own where every numbered stamp on the sheet carries
  // the same one (`sheetPrefix`). A chapter whose area states no prefix falls back on its first
  // numbered stamp's, as the album's own does; an entry no chapter holds is under the album's.
  const chapterPrefixes = new Map<string, ResolvedCatalogPrefix | null>();
  const chapterPrefix = (chapterId: string | null): ResolvedCatalogPrefix | null => {
    if (chapterId === null) return areaPrefix;
    if (chapterPrefixes.has(chapterId)) return chapterPrefixes.get(chapterId)!;
    const chapter = chapters.find((c) => c.id === chapterId);
    let prefix = chapter ? chapterAreaPrefix(chapter.areaIds, parentOf, maps) : null;
    if (!prefix) {
      for (const entry of entries) {
        if (chapterOfEntry.get(entry.id) !== chapterId) continue;
        for (const stampId of entry.stampIds) {
          const stamp = byId.get(stampId);
          prefix = stamp ? primaryNumber(stamp, maps).prefix : null;
          if (prefix) break;
        }
        if (prefix) break;
      }
    }
    chapterPrefixes.set(chapterId, prefix);
    return prefix;
  };
  const prefixKey = (prefix: ResolvedCatalogPrefix) => `${prefix.joined ? "+" : " "}${prefix.prefix}`;
  /** The prefix one sheet's range is written under. **The album's own, exactly as before, while it
   *  has no chapters** — the stamps on the sheet are not asked. */
  const sheetRangePrefix = (
    placed: readonly { box: AlbumBoxData; entryId: string }[]
  ): ResolvedCatalogPrefix | null => {
    if (chapters.length === 0) return areaPrefix;
    const numbered = placed.filter((b) => b.box.catalogNumber);
    const [first] = placed;
    return sheetPrefix(
      chapterPrefix(first ? (chapterOfEntry.get(first.entryId) ?? null) : null),
      numbered.map((b) => {
        const stamp = byId.get(b.box.stampId);
        return stamp ? primaryNumber(stamp, maps).prefix : null;
      }),
      prefixKey
    );
  };

  const copiesOf = (entries: readonly AlbumEntryData[]): TitleTemplateCopy[] =>
    entries
      .flatMap((e) => e.stampIds)
      .map((id) => copyById.get(id))
      .filter((c): c is TitleTemplateCopy => !!c);
  const issueEntries = (entry: AlbumEntryData) =>
    entry.issueId ? entries.filter((e) => e.issueId === entry.issueId) : [entry];

  const checklistHeading = (entry: AlbumEntryData) =>
    renderAlbumText(album.checklistTemplate, copiesOf([entry]), {
      albumName: album.name,
      // In the album's language (#1308): the checklist's own translation, else its issue's while it
      // is still named after the issue.
      checklistName: checklistNameOf(entry).value,
    });
  const issueHeading = (entry: AlbumEntryData) =>
    renderAlbumText(album.checklistTemplate, copiesOf(issueEntries(entry)), {
      albumName: album.name,
      checklistName: issueNameOf(entry).value,
    });
  const subheading = (entry: AlbumEntryData) => checklistNameOf(entry).value;

  return {
    album,
    entries,
    chapters,
    chapterOfEntry,
    chapterTitles,
    textBlocks,
    freePages,
    pictures,
    printed,
    emptyStock: stock.length === 0,
    frameOrnament,
    language,
    nameState,
    // The running head is the album's name itself rather than a template, so its gap is the name's.
    titleGaps: album.printTitle && nameState.gap ? [nameState.gap] : [],
    boxesFor,
    checklistHeading,
    printModes,
    issueHeading,
    subheading,
    issueHeadingGaps: (entry) => {
      if (!album.checklistTemplate.trim()) return [];
      const issueName = issueNameOf(entry);
      // `textGaps`' walk, with the issue's title in `{checklistName}`'s place: its translation is
      // the one a gap here asks for.
      return templateFallbacks(
        album.checklistTemplate,
        [{ title: null, copies: copiesOf(issueEntries(entry)) }],
        null,
        {
          albumName: album.name,
          checklistName: issueName.value,
          fallbacks: { albumName: nameState.gap, checklistName: issueName.fallback },
        }
      );
    },
    subheadingGaps: (entry) => {
      const gap = checklistNameOf(entry).fallback;
      return gap ? [gap] : [];
    },
    entryBlock: (entry, stampIds, mode, printedPageIds, sheetsBefore = 0) => {
      const within = albumPrintedWithinIssue(mode) && entry.issueId !== null;
      return {
        entryId: entry.id,
        kind: "entry",
        heading: !within
          ? checklistHeading(entry)
          : mode === "within-subheading"
            ? subheading(entry)
            : "",
        ...(within && mode === "within-subheading" ? { role: "subheading" as const } : {}),
        ...(within
          ? {
              group: {
                key: entry.issueId!,
                heading: issueHeading(entry),
                ...(sheetsBefore > 0 ? { sheetsBefore } : {}),
              },
            }
          : {}),
        printMode: within ? mode : "own",
        // A block already on paper **states no boxes** — see `planAlbumFrom`.
        boxes: printedPageIds?.length ? [] : boxesFor(entry, stampIds),
        printedPageIds: printedPageIds?.length ? printedPageIds : null,
        spaceBeforeMm: entry.spaceBeforeMm,
        spaceAfterMm: entry.spaceAfterMm,
        breakBefore: entry.breakBefore,
        bandBreakBefore: entry.bandBreakBefore,
        pagePlacement: entry.pagePlacement,
      };
    },
    chapterHeading: (forEntries) =>
      renderAlbumText(album.chapterTemplate, copiesOf(forEntries), { albumName: album.name }),
    textGaps: (template, stampIds, entry = null) => {
      if (!template.trim()) return [];
      const copies = stampIds
        .map((id) => copyById.get(id))
        .filter((c): c is TitleTemplateCopy => !!c);
      const checklistName = entry ? checklistNameOf(entry) : null;
      // The values as well as the rows: a container token reports only what it actually rendered, so
      // a walk without them would see `{checklistName}` render empty and flag nothing.
      return templateFallbacks(template, [{ title: null, copies }], null, {
        albumName: album.name,
        checklistName: checklistName?.value ?? null,
        fallbacks: {
          albumName: nameState.gap,
          checklistName: entry ? checklistNameOf(entry).fallback : null,
        },
      });
    },
    finish: (plan) =>
      plan.pages.map((page) => {
        if (page.kind === "printed") {
          // A printed sheet is named by what was printed on it, not by what its stamps would now
          // produce — the range is part of the stored result, like everything else on the card.
          return {
            range: printed.pages.get(page.printedPageId)?.range ?? "",
            layout: page,
            footer: null,
          };
        }
        const range = pageRange(
          page.boxes.map((b) => b.box),
          sheetRangePrefix(page.boxes)
        );
        let footer: AlbumPlacedText | null = null;
        if (page.footer) {
          const text = renderAlbumText(
            album.footerTemplate,
            page.boxes
              .map((b) => copyById.get(b.box.stampId))
              .filter((c): c is TitleTemplateCopy => !!c),
            { albumName: album.name, pageRange: range }
          );
          // One line by construction. The layout reserved exactly one, because a footer allowed to
          // wrap would make the height of the page's content depend on the page's own contents — the
          // plan would be solving for its own output. A footer too long for the sheet overhangs,
          // visibly.
          footer = text ? albumPlacedFooter(album, page.footer, text, albumTextMetrics) : null;
        }
        return { range, layout: page, footer };
      }),
  };
}

/** The year group an entry falls in, as every surface keys it: its year, blank for none. */
export function albumYearKey(entry: { year: number | null }): string {
  return entry.year === null ? "" : String(entry.year);
}

/**
 * Plan an album's pages from current data.
 *
 * Chapters are **runs** of consecutive entries sharing a year, not a re-sort into year buckets. The
 * album prints in the collector's own entry order (#767), so a reorder that interleaves years
 * produces two chapters headed 1938 rather than silently pulling the entries back together: a layout
 * that quietly re-sorts what the collector arranged is a layout they cannot predict, and this one is
 * printed.
 */
export async function planAlbum(
  ownerId: string,
  collectionId: string,
  albumId: string
): Promise<AlbumPlanResult | null> {
  const context = await albumPlanContext(ownerId, collectionId, albumId);
  return context ? planAlbumFrom(context) : null;
}

/**
 * {@link planAlbum} over a context the caller already has.
 *
 * The editor (#769) needs both the plan and the context it was planned from — the geometry to draw
 * and the entries, notes and corrections to say what is settable on it — and reading the album twice
 * would be two answers to a question with one. That is the same reason `albumPlanContext` was split
 * out for the divergence report in the first place.
 */
export function planAlbumFrom(context: AlbumPlanContext): AlbumPlanResult {
  const { album, entries, printed } = context;

  // The collector's notes (#769), filed by the entry each is anchored to and by which side of it.
  // An **anchor rather than a position**: a note travels with the series it is about when the album
  // is reordered, and a position is exactly the thing this model refuses to store. The side is not
  // tidiness — *after 1949's last checklist* and *before 1950's first* name one gap today and two
  // different ones the moment the album is reordered, and a note that opens a chapter needs the
  // second.
  const notesAt = new Map<string, AlbumTextBlockData[]>();
  const slot = (anchorId: string | null, side: string) => `${anchorId ?? ""}#${side}`;
  for (const note of context.textBlocks) {
    const at = slot(note.anchorAlbumEntryId, note.side);
    notesAt.set(at, [...(notesAt.get(at) ?? []), note]);
  }
  // Anchored to nothing: the head of the album, and the end of it. Both are steadier than naming the
  // first or last checklist, neither of which stays the first or the last.
  // Which sheet a note is on is the **printed index's** answer, not the note's own column: a card
  // being reprinted has its content back in the live plan, and the note beside a checklist on that
  // card has to come back with it.
  const noteBlock = (note: AlbumTextBlockData) =>
    albumNoteBlock(note, printed.byTextBlock.get(note.id) ?? null);

  // The album's pages without stamps (#1429), filed exactly as notes are — an anchor and a side — and
  // sharing a note's slots. Within one slot a free page goes **outside** the notes: a note beside a
  // checklist stays next to the checklist it is about, and the page that is a sheet of its own goes
  // before or after both.
  const freeAt = new Map<string, AlbumFreePageData[]>();
  // A chapter's **title pages** (#3262) are anchored to the chapter rather than to an entry, and are
  // filed at the chapter's head — so they stay there through any reorder of chapters or entries.
  const titlePagesOf = new Map<string, AlbumFreePageData[]>();
  for (const page of context.freePages) {
    if (page.chapterId !== null) {
      titlePagesOf.set(page.chapterId, [...(titlePagesOf.get(page.chapterId) ?? []), page]);
      continue;
    }
    const at = slot(page.anchorAlbumEntryId, page.side);
    freeAt.set(at, [...(freeAt.get(at) ?? []), page]);
  }
  const freeBlock = (page: AlbumFreePageData) =>
    albumFreePageBlock(context, page, printed.byFreePage.get(page.id) ?? null);
  const slotBlocks = (anchorId: string | null, side: "before" | "after"): AlbumBlockSpec<AlbumBoxData>[] => {
    const notes = (notesAt.get(slot(anchorId, side)) ?? []).map(noteBlock);
    const pages = (freeAt.get(slot(anchorId, side)) ?? []).map(freeBlock);
    return side === "before" ? [...pages, ...notes] : [...notes, ...pages];
  };

  const headBlocks = slotBlocks(null, "before");
  const tailBlocks = slotBlocks(null, "after");
  let headNotesFiled = headBlocks.length === 0;

  // The album's chapters by area (#3262). `section` is the entry's chapter, blank for an entry no
  // chapter holds — and **undefined throughout for an album with no chapters**, where nothing below
  // differs from what it was: a year group is a run of entries sharing a year.
  const byArea = context.chapters.length > 0;
  const sectionOf = (entry: AlbumEntryData): string | undefined =>
    byArea ? (context.chapterOfEntry.get(entry.id) ?? "") : undefined;
  // A chapter's title pages, as blocks: the ones its *title page* switch prints, and any already on
  // a card whatever the switch says — a card in the binder never drops out of the plan.
  const titlePageBlocks = (chapterId: string): AlbumBlockSpec<AlbumBoxData>[] => {
    const chapter = context.chapters.find((c) => c.id === chapterId);
    return (titlePagesOf.get(chapterId) ?? [])
      .filter((page) => chapter?.titlePage || printed.byFreePage.has(page.id))
      .map(freeBlock);
  };
  const opened = new Set<string>();

  const chapters: {
    key: string;
    heading: string;
    blocks: AlbumBlockSpec<AlbumBoxData>[];
    section?: string;
  }[] = [];
  for (const entry of entries) {
    const key = albumYearKey(entry);
    const section = sectionOf(entry);
    let chapter = chapters[chapters.length - 1];
    // A year group ends where the year changes — and where the chapter does (#3262), so Alsace 1940
    // and Lorraine 1940 are two headings and, a year group starting a sheet, each chapter starts one.
    if (!chapter || chapter.key !== key || chapter.section !== section) {
      chapter = {
        key,
        heading: context.chapterHeading([entry]),
        blocks: [],
        ...(section === undefined ? {} : { section }),
      };
      chapters.push(chapter);
    }
    if (!headNotesFiled) {
      chapter.blocks.push(...headBlocks);
      headNotesFiled = true;
    }
    // The chapter's title page opens it: after the album's own opening page, before anything of the
    // chapter's first entry — and before the year's first sheet, as any page filed there is.
    if (section && !opened.has(section)) {
      opened.add(section);
      chapter.blocks.push(...titlePageBlocks(section));
    }
    chapter.blocks.push(...slotBlocks(entry.id, "before"));
    // How it prints relative to its issue (#1509): as its own issue, or under the issue's heading
    // with or without a sub-heading. Consecutive entries of one issue printed within it share one
    // heading — the layout reads that off the blocks' group, never off anything reordered here.
    const mode = context.printModes.get(entry.id)?.mode ?? "own";
    const onPaper = printed.byEntry.get(entry.id);

    if (!onPaper) {
      chapter.blocks.push(context.entryBlock(entry, entry.stampIds, mode, null));
      chapter.blocks.push(...slotBlocks(entry.id, "after"));
      continue;
    }

    // A block already on paper **states no boxes**. What is on that card is in its snapshot, and
    // resolving a live figure here — even one nothing draws — is exactly what a printed page must
    // not do: the layout steps over the block whole, and a box computed for it could only ever be a
    // second, quieter answer to a question the snapshot has already answered. It carries the
    // collector's corrections all the same, and they change nothing: the layout steps over it before
    // it ever measures one. They are here because the block is the entry, and an entry that comes
    // back into the plan — a reprint (#778) — must come back with the corrections it had, not with
    // none. Its issue run is here for the same reason, and because a card of a run is one of the
    // run's sheets (#1509): the run's next live sheet is marked as the one after it.
    chapter.blocks.push(context.entryBlock(entry, [], mode, onPaper.printedPageIds));

    // The **continuation page** (#778): the stamps of this entry that are on no sheet yet, filed
    // straight after the sheets that already carry it, with a catalog range of its own. Only when
    // the collector has asked for one — without that the stamps appear nowhere, which is the
    // deliberate silence ADR-0045 describes and the thing they need to be told about.
    if (entry.continuesPrintedPageId) {
      const waiting = entry.stampIds.filter((id) => !onPaper.stampIds.has(id));
      if (waiting.length > 0) {
        chapter.blocks.push(context.entryBlock(entry, waiting, mode, null));
      }
    }
    chapter.blocks.push(...slotBlocks(entry.id, "after"));
  }

  // An album that is nothing but notes — no checklists gathered yet, or every one removed — still
  // has something to lay out. A chapter with no year is what a checklist spanning issues already
  // produces, so this is the shape the planner has rather than a special case.
  if (!headNotesFiled) {
    chapters.push({ key: "", heading: "", blocks: headBlocks });
  }
  // A title page **on a card** whose chapter holds no entry any more is still a card in the binder:
  // filed after everything else, in its chapter, rather than dropped from the plan. A live one waits
  // for the chapter's first entry — a title page in front of nothing is a sheet nobody asked for.
  for (const chapter of context.chapters) {
    if (opened.has(chapter.id)) continue;
    const onPaper = (titlePagesOf.get(chapter.id) ?? [])
      .filter((page) => printed.byFreePage.has(page.id))
      .map(freeBlock);
    if (onPaper.length > 0) chapters.push({ key: "", heading: "", blocks: onPaper, section: chapter.id });
  }
  // The album's closing notes go at the end of its last chapter — or open one of their own when
  // there is nothing else in the album at all.
  if (tailBlocks.length > 0) {
    const last = chapters[chapters.length - 1];
    const into = last ?? { key: "", heading: "", blocks: [] };
    if (!last) chapters.push(into);
    into.blocks.push(...tailBlocks);
  }

  // Whether a printed card carries each chapter's year (#1498, ADR-0047 §4) — asked of the cards, not
  // of the chapter's first block. A card of one of the chapter's own blocks that printed its heading
  // answers it; so does a card carrying the heading and nothing else, which is filed at the head of
  // the chapter. Two runs of one year (an album reordered so years interleave) take such cards in turn.
  const headingCards = new Map(
    [...printed.byChapterHeading].map(([key, ids]) => [key, [...ids]])
  );
  const withHeadings = chapters.map((chapter) => ({
    ...chapter,
    headingOnPaper: chapter.blocks.some((block) =>
      (block.printedPageIds ?? []).some(
        (id) => printed.pages.get(id)?.chapterHeadingKey === chapter.key
      )
    ),
    headingCardId: headingCards.get(chapter.key)?.shift() ?? null,
  }));

  const pages = context.finish(planAlbumPages(withHeadings, album, album.name, albumTextMetrics));
  return {
    album,
    entries,
    pages,
    printed,
    emptyStock: context.emptyStock,
    nameSuggestion: context.nameState.suggestion,
    frameOrnament: context.frameOrnament,
    titlePageIds: new Set(context.freePages.filter((p) => p.chapterId !== null).map((p) => p.id)),
  };
}

/**
 * One of the collector's own notes as a block the packer can place (#769).
 *
 * A block with a **role and no boxes**: the layout measures its text in whichever of the template's
 * five voices the note names, gives it the ordinary lead plus whatever correction it carries, and
 * moves it whole like anything else. There is nothing special about it in `album-layout.ts`, which is
 * the point — a note that needed its own branch in the packer would be a second geometry.
 *
 * A note that is **on a card** names that sheet, exactly as an entry on paper does, so the plan steps
 * over it rather than emitting it again on live paper (ADR-0047 §4).
 */
export function albumNoteBlock(
  note: AlbumTextBlockData,
  printedPageId: string | null
): AlbumBlockSpec<AlbumBoxData> {
  return {
    entryId: note.id,
    kind: "text",
    role: note.role,
    heading: note.text,
    boxes: [],
    printedPageIds: printedPageId ? [printedPageId] : null,
    spaceBeforeMm: note.spaceBeforeMm,
    spaceAfterMm: note.spaceAfterMm,
    breakBefore: note.breakBefore,
    bandBreakBefore: note.bandBreakBefore,
    pagePlacement: note.pagePlacement,
  };
}

/**
 * The chapter a free page is filed in, as its heading reads (#1429) — the chapter of the entry it is
 * anchored to, or of the album's first entry for its opening page and its last for its closing one,
 * which is where the plan puts those. The heading is the one the plan gives that chapter: the heading
 * of the **run** of entries sharing a year that the entry is in, rendered over the run's first entry.
 */
function freePageChapterHeading(
  context: Pick<AlbumPlanContext, "entries" | "chapterHeading" | "chapterOfEntry">,
  page: AlbumFreePageData
): string {
  const { entries } = context;
  if (entries.length === 0) return "";
  const section = (e: AlbumEntryData) => context.chapterOfEntry.get(e.id) ?? null;
  let at: number;
  if (page.chapterId !== null) {
    // A chapter's title page (#3262) is filed in the year group of its chapter's first entry.
    at = entries.findIndex((e) => section(e) === page.chapterId);
    if (at < 0) return "";
  } else {
    at = page.anchorAlbumEntryId
      ? entries.findIndex((e) => e.id === page.anchorAlbumEntryId)
      : page.side === "before"
        ? 0
        : entries.length - 1;
    if (at < 0) at = page.side === "before" ? 0 : entries.length - 1;
  }
  // The year group is the run sharing a year **within one chapter**, as the plan makes them.
  const same = (a: AlbumEntryData, b: AlbumEntryData) =>
    albumYearKey(a) === albumYearKey(b) && section(a) === section(b);
  while (at > 0 && same(entries[at - 1], entries[at])) at -= 1;
  return context.chapterHeading([entries[at]]);
}

/**
 * One of the album's pages without stamps as a block the plan can place (#1429).
 *
 * A `page` block: `album-layout.ts` lays it out on a sheet of its own, with its elements where the
 * collector put them. What this adds is only what the layout cannot know — each picture's proportions
 * from the library, and the heading of the chapter the page is filed in, printed only if the page's
 * own switch says so.
 *
 * A free page **on a card** names that sheet, exactly as a note on paper does, so the plan steps
 * over it (ADR-0047 §4).
 */
export function albumFreePageBlock(
  context: Pick<AlbumPlanContext, "entries" | "pictures" | "chapterHeading" | "chapterOfEntry">,
  page: AlbumFreePageData,
  printedPageId: string | null
): AlbumBlockSpec<AlbumBoxData> {
  return {
    entryId: page.id,
    kind: "page",
    heading: "",
    boxes: [],
    printedPageIds: printedPageId ? [printedPageId] : null,
    free: {
      printTitle: page.printTitle,
      printChapter: page.printChapter,
      printFooter: page.printFooter,
      chapterHeading: page.printChapter
        ? freePageChapterHeading(context, page)
        : "",
      elements: page.elements.flatMap((el): AlbumFreeElementSpec[] => {
        if (el.kind === "text") {
          return [
            {
              kind: "text" as const,
              id: el.id,
              xMm: el.xMm,
              yMm: el.yMm,
              widthMm: el.widthMm,
              text: el.text,
              role: el.role,
              sizePt: el.sizePt,
              align: el.align,
            },
          ];
        }
        if (!el.pictureId) return [];
        return [
          {
            kind: "picture" as const,
            id: el.id,
            xMm: el.xMm,
            yMm: el.yMm,
            widthMm: el.widthMm,
            pictureId: el.pictureId,
            aspect: context.pictures.get(el.pictureId)?.aspect ?? 1,
          },
        ];
      }),
    },
  };
}

/** The separator between a page range's endpoints.
 *
 *  A plain hyphen, and **not** the en dash the collector's own `PAGE_START(303–309)` uses. That was
 *  put to him with the same argument that won the full endpoints below — ~140 cards in the binder
 *  carry the dash — and he went the other way: one separator across the footer, generated offer
 *  titles and lot names is worth more than matching a mark at 8 pt. So `CATALOG_RANGE_SEPARATOR`
 *  stands, and only the *shortening* is the album's own. Asked and answered; not an oversight. */
export const PAGE_RANGE_SEPARATOR = "-";

/**
 * A page's identity: the area's catalog prefix and the span of the primary-catalog numbers on it.
 *
 * The endpoints are the **catalog-lowest and catalog-highest** numbers on the page, not the first and
 * last printed: a page is identified by what it covers, and an album whose entries have been
 * reordered still holds the same span.
 *
 * ## Both endpoints are written out in full
 *
 * `PL 303-309`, not `PL 303-09`. This is the one place the album deliberately does **not** use
 * `formatCatalogRange` (#400), which #767 named for it. That module shortens a same-width span by
 * dropping the digits its endpoints share — `1298-1302` → `1298-302`, `303-309` → `303-09` — and it
 * is right to, everywhere it is read on a screen.
 *
 * A page range is not read on a screen. It is printed onto a card that is filed **beside roughly a
 * hundred and forty cards the collector wrote by hand**, every one of which writes the span out:
 * `PAGE_START(303–309)`, `PAGE_START(310–329)`. A shortened range would make every new sheet
 * announce itself as coming from somewhere else — the same argument that picked Liberation over any
 * other metric-compatible face (`album-fonts.ts`), one layer up. Decided with the collector.
 *
 * Blank for a page whose stamps carry no numbers at all — a page nothing can name, which the screen
 * says rather than inventing a label for.
 */
export function pageRange(
  boxes: readonly AlbumBoxData[],
  areaPrefix: ResolvedCatalogPrefix | null
): string {
  const numbered = boxes
    .filter((b) => b.catalogNumber)
    .sort(
      (a, b) =>
        compareCatalogSortKeys(a.catalogSortKey, b.catalogSortKey) ||
        a.stampId.localeCompare(b.stampId)
    );
  if (numbered.length === 0) return "";
  const from = numbered[0].catalogNumber!;
  const to = numbered[numbered.length - 1].catalogNumber!;
  const span = from === to ? from : `${from}${PAGE_RANGE_SEPARATOR}${to}`;
  // A joined prefix (#2657) meets the span with no space — `DR D12–19`.
  return joinCatalogPrefix(areaPrefix?.prefix, span, areaPrefix?.joined ?? false);
}

/** The catalog prefix a whole album's pages are written under: the album's own area, resolved for
 *  the vendor that leads its numbering. Falls back to the prefix of the first numbered stamp, which
 *  is what an album anchored on a grouping area with no prefix of its own has. */
function albumAreaPrefix(
  album: AlbumData,
  maps: AreaVendorMaps,
  byId: ReadonlyMap<string, PlanStampRow>
): ResolvedCatalogPrefix | null {
  const vendorId = maps.primaryVendorByArea.get(album.collectionAreaId) ?? null;
  const own = vendorId ? maps.vendorMapFor(album.collectionAreaId, null).get(vendorId) : undefined;
  if (own?.prefix) return { prefix: own.prefix, joined: own.prefixJoined };
  for (const stamp of byId.values()) {
    const { prefix } = primaryNumber(stamp, maps);
    if (prefix) return prefix;
  }
  return null;
}

// ── The plan as a screen reads it ────────────────────────────────────────────
//
// The geometry stays on the server until something draws it. The album screen lists sheets — what
// each one is called, what is on it, and what about it needs attention before it is printed — and
// shipping every box's millimetre coordinates to render that would be a lot of bytes for a list.
// The PDF (#768) and the editor canvas (#769) take the full {@link AlbumPlanPage} instead.

/** One page of the plan as the album screen shows it. */
export interface AlbumPlanPageView {
  /** The page's identity — its catalog range. Blank for a page whose stamps carry no numbers. */
  range: string;
  chapterKey: string;
  /** The album's chapter by area the sheet is in (#3262): a chapter's id, blank for a sheet of
   *  entries no chapter holds, and **null for an album with no chapters**. */
  section: string | null;
  /** Set for a sheet that has already been printed (#778); the plan steps over it. */
  printedPageId: string | null;
  /** When it went onto paper, for a printed sheet. */
  printedAt: string | null;
  /** The sheets that must go onto paper **with** this one, as one-based positions including its own.
   *
   *  A checklist too tall for a page runs across two or three sheets, and marking half of it printed
   *  is not a state the album can hold. Rather than refusing the gesture and leaving the collector to
   *  work out which other sheets to pick, the listing says so and the action sends the whole run.
   *  A single-sheet page holds just its own position. */
  runWith: number[];
  /** The checklist headings on the sheet, in reading order — for a free page, its texts. */
  headings: string[];
  /** A page without stamps (#1429), which a list names by what it says rather than by a range. */
  free: boolean;
  /** A chapter's **title page** (#3262) — the page without stamps its chapter opens with. */
  titlePage: boolean;
  /** A sheet carrying **only its chapter's year** (#1498) — live, or a card marked printed on its own —
   *  which a list names by its year rather than by a range it does not have. */
  yearAlone: boolean;
  /** The year's own sheet standing directly ahead of this sheet's run, as a one-based position, which
   *  marking the run printed leaves live (#1498) — so *Mark printed* can say so first. Null when there
   *  is none, and always on a card. */
  yearSheetApart: number | null;
  /** A heading continued from the previous page — a block too tall for one column. The PDF marks
   *  such a sheet `[2]`, `[3]` on the heading itself (#768); this flag is just the chip. */
  continued: boolean;
  boxCount: number;
  /** Boxes no strip in stock can supply, which go in a pocket (#765). */
  oversizeCount: number;
  /** Boxes whose size came from a checklist neighbour rather than from the stamp itself (#763).
   *  Shown, always: a collector cutting to an inherited figure as if it had been measured is what
   *  that rule is arranged against. */
  inheritedSizeCount: number;
  /** Boxes for stamps nothing on the checklist has measured — drawn degenerate, and uncuttable. */
  unmeasuredCount: number;
  footer: string | null;
}

export interface AlbumPlanOverview {
  pages: AlbumPlanPageView[];
  emptyStock: boolean;
  /** The fingerprint of the plan these sheets were listed from (#778).
   *
   *  Marking a sheet printed is chosen by **position** in this listing, exactly as printing one is
   *  — but it is a write, and a position read from a plan that has since moved would freeze the
   *  wrong card. The screen sends this back with the positions and a mark against a plan that no
   *  longer matches is refused. *Reprinting* a card takes the card's own identity instead; it is
   *  never a position. */
  fingerprint: string;
}

/** {@link planAlbum}'s result, reduced to what a list of sheets needs. */
export function albumPlanOverview(result: AlbumPlanResult): AlbumPlanOverview {
  // Live sheets joined by a checklist that runs across them. Transitive, because a split block's
  // last sheet can carry the next checklist too.
  const runOf = new Map<number, number[]>();
  {
    const parent = new Map<number, number>();
    const find = (i: number): number => {
      let root = parent.get(i) ?? i;
      while (root !== (parent.get(root) ?? root)) root = parent.get(root)!;
      parent.set(i, root);
      return root;
    };
    const firstSheetOf = new Map<string, number>();
    result.pages.forEach((page, i) => {
      if (page.layout.kind !== "live") return;
      parent.set(i, find(i));
      for (const block of page.layout.blocks) {
        const held = firstSheetOf.get(block.entryId);
        if (held === undefined) {
          firstSheetOf.set(block.entryId, i);
          continue;
        }
        const a = find(held);
        const b = find(i);
        if (a !== b) parent.set(b, a);
      }
    });
    const groups = new Map<number, number[]>();
    result.pages.forEach((page, i) => {
      if (page.layout.kind !== "live") return;
      const root = find(i);
      const held = groups.get(root) ?? [];
      held.push(i + 1);
      groups.set(root, held);
    });
    result.pages.forEach((page, i) => {
      if (page.layout.kind !== "live") return;
      runOf.set(i, groups.get(find(i)) ?? [i + 1]);
    });
  }

  const freeCards = new Set(result.printed.byFreePage.values());
  const titleCards = new Set(
    [...result.printed.byFreePage].filter(([id]) => result.titlePageIds.has(id)).map(([, card]) => card)
  );
  const yearCards = new Set([...result.printed.byChapterHeading.values()].flat());
  const yearAlone = result.pages.map((page) =>
    page.layout.kind === "printed"
      ? yearCards.has(page.layout.printedPageId)
      : !!page.layout.chapter && page.layout.blocks.length === 0 && !page.layout.free
  );
  const listed = result.pages.map((page, i) => ({
    chapterKey: page.layout.chapterKey,
    live: page.layout.kind === "live",
    yearAlone: yearAlone[i],
  }));
  return {
    emptyStock: result.emptyStock,
    fingerprint: albumPlanFingerprint(albumPlanPrint(result.pages)),
    pages: result.pages.map((page, index) => {
      if (page.layout.kind === "printed") {
        const row = result.printed.pages.get(page.layout.printedPageId);
        return {
          range: page.range,
          chapterKey: page.layout.chapterKey,
          section: page.layout.section ?? null,
          printedPageId: page.layout.printedPageId,
          printedAt: row?.printedAt.toISOString() ?? null,
          runWith: [],
          headings: [],
          free: freeCards.has(page.layout.printedPageId),
          titlePage: titleCards.has(page.layout.printedPageId),
          yearAlone: yearAlone[index],
          yearSheetApart: null,
          continued: false,
          boxCount: 0,
          oversizeCount: 0,
          inheritedSizeCount: 0,
          unmeasuredCount: 0,
          footer: null,
        };
      }
      const boxes = page.layout.boxes.map((b) => b.box);
      return {
        range: page.range,
        chapterKey: page.layout.chapterKey,
        section: page.layout.section ?? null,
        printedPageId: null,
        printedAt: null,
        runWith: runOf.get(index) ?? [index + 1],
        headings: page.layout.free
          ? page.layout.free.elements.flatMap((el) =>
              el.kind === "text" && el.lines.some((l) => l) ? [el.lines.filter((l) => l).join(" ")] : []
            )
          : page.layout.headings.map((h) => h.lines.join(" ")),
        free: !!page.layout.free,
        titlePage:
          !!page.layout.free && page.layout.blocks.some((b) => result.titlePageIds.has(b.entryId)),
        yearAlone: yearAlone[index],
        yearSheetApart: albumYearSheetApart(listed, runOf.get(index) ?? [index + 1]),
        continued: page.layout.blocks.some((b) => b.part > 1),
        boxCount: boxes.length,
        oversizeCount: boxes.filter((b) => b.strip === null).length,
        inheritedSizeCount: boxes.filter((b) => b.sizeSource === "inherited").length,
        unmeasuredCount: boxes.filter((b) => b.sizeSource === null).length,
        footer: page.footer?.lines.join(" ") ?? null,
      };
    }),
  };
}

// -- What the plan is compared and fingerprinted by ---------------------------

/**
 * The plan reduced to the facts a **position** in it depends on: the sheets in order, and which
 * stamps of which block each one carries.
 *
 * Feeds {@link albumPlanFingerprint}. Deliberately no texts, no geometry and no range — none of
 * those changes *which card a position names*. A printed sheet contributes its own id and no blocks:
 * what is on it cannot change, and its identity is the one thing about it that could be reordered.
 */
export function albumPlanPrint(
  pages: readonly AlbumPlanPage[]
): { printedPageId: string | null; blocks: { entryId: string; part: number; stampIds: string[] }[] }[] {
  return pages.map((page) => {
    if (page.layout.kind === "printed") {
      return { printedPageId: page.layout.printedPageId, blocks: [] };
    }
    const layout = page.layout;
    let cursor = 0;
    const blocks = layout.blocks.map((block) => {
      const stampIds = layout.boxes
        .slice(cursor, cursor + block.boxCount)
        .map((b) => b.box.stampId);
      cursor += block.boxCount;
      return { entryId: block.entryId, part: block.part, stampIds };
    });
    return { printedPageId: null, blocks };
  });
}

/**
 * One live sheet as the divergence report compares it (#778): the facts a card can be wrong about,
 * and none of the coordinates that are consequences of them.
 *
 * A **live** sheet, deliberately. This is the *reference* half of the comparison — what the current
 * data would produce — and the printed half is built from a stored snapshot instead. The two shapes
 * meeting in `album-divergence.ts` is what keeps that module free of both Prisma and the plan.
 */
export function albumComparablePage(
  album: AlbumData,
  page: AlbumPlanPage
): AlbumComparablePage {
  if (page.layout.kind === "printed") {
    throw new Error("A printed sheet is compared from its snapshot, not from the plan.");
  }
  const layout = page.layout;
  let cursor = 0;
  const blocks = layout.blocks.map((block) => {
    const boxes = layout.boxes.slice(cursor, cursor + block.boxCount).map((placed) => ({
      stampId: placed.box.stampId,
      widthMm: placed.box.widthMm,
      heightMm: placed.box.heightMm,
      label: placed.box.label,
      stripId: placed.box.strip?.id ?? null,
      stripHeightMm: placed.box.strip?.heightMm ?? null,
      // Resolved by the caller, which is the only half of this that needs a second read. A page
      // compared with every `photoId` null would report every picture as newly arrived.
      photoId: null as string | null,
    }));
    cursor += block.boxCount;
    return {
      entryId: block.entryId,
      part: block.part,
      kind: block.kind ?? "entry",
      heading: block.heading,
      groupHeading: block.groupHeading ?? "",
      boxes,
    };
  });
  return {
    range: page.range,
    title: layout.title?.lines.join(" ") ?? "",
    chapter: layout.chapter?.lines.join(" ") ?? "",
    footer: page.footer?.lines.join(" ") ?? "",
    language: languageLabel(album.language),
    // The **preset**, not the album row. An album is `AlbumRenderPreset` plus an id, a name and a
    // language, and comparing the row would report a renamed album as a changed template value —
    // twice over, since its name is already in the texts it renders.
    preset: albumRenderPreset(album),
    placement: layout.placement ?? "top",
    blocks,
    ...(layout.free ? { free: albumComparableFreeElements(layout.free) } : {}),
  };
}
