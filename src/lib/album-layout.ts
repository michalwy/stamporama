// The album page plan (#767): how an album's checklists fall onto sheets of paper.
//
// **Pure millimetre geometry.** No Prisma, no PDF library, no React — exactly as `collage-layout.ts`
// is pure of `sharp`, and for a sharper reason than that module had. Two surfaces render this plan:
// the PDF (#768) and the editor canvas (#769). Any arithmetic that ends up in either of them is
// arithmetic the other one can get wrong, and the failure mode is a screen that disagrees with the
// paper about where a block broke. So the split is not "so it can be unit-tested" — it is that there
// is exactly one place the geometry happens, and neither renderer is it.
//
// ## What a plan is made of
//
// - A **box** is one checklist slot: a piece of hawid sized by `hawid.ts` (#765) over a stamp size
//   resolved by `stamp-size.ts` (#763), plus the label the album's template renders for it. Every
//   slot gets one whether or not a copy is owned, which is what makes a page a want list too (#755).
// - A **block** is one checklist: its heading, then its boxes laid left to right and wrapped, rows
//   as tall as their tallest box. It is the unit that moves — a block that does not fit moves
//   **whole**, and only a block taller than a whole page is ever split.
// - A **band** is a horizontal slice of the page holding one block, or two or three side by side
//   when they are narrow enough and the template allows it. See {@link measureBand}: this is not a
//   page divided into columns, and the difference matters — see the note there.
// - A **chapter** is one year (#755). Its heading is printed once, at the head of the chapter, and a
//   chapter **starts a page**.
// - An **issue run** is consecutive checklists of one issue printed *within* it (#1509): one heading,
//   the issue's, over all of them, and each checklist's own name at most a sub-heading under it. See
//   {@link AlbumBlockGroup}.
// - A **free page** is a page without stamps (#1429) — a title page, a section divider — filed before
//   or after an entry like a note, and laid out on a sheet of its own with whatever the collector put
//   on it, where he put it. It is never packed among blocks: see {@link placeFreePage}.
//
// The last two are not invented. Both are read off the collector's own ~140 hand-written AlbumEasy
// pages: every `PL-19xx.txt` carries exactly one `HEADER 24 "<year>"` however many `PAGE_START(` it
// holds, and each year opens a fresh page. The running head and the footer come from the same place
// — `PAGE_START_GROUP` prints the album's name at the top of every sheet and
// `PAGE_TEXT_CENTER(FOOTER 8 "PL $$1")` at the foot of it.
//
// ## Why the plan depends on the album's language
//
// Because headings wrap, and where a heading stops fitting decides where a block stops fitting.
// AlbumEasy never had to answer this — it does not wrap at all, and the collector types a literal
// `\n` into a long heading (`"1950, 16 XII. Odbudowa Warszawy\n(do uiszczenia…)."`). We render
// headings from templates in the album's own language (#755), so the wrapping is ours, and the same
// album in two languages does not break onto pages the same way. That is exactly why the language
// sits on the album and not on the render.
//
// ## A block's height does not change when it moves
//
// Every block carries its own lead — the space above its heading, or the row gap when it has no
// heading — so its height is the same wherever it lands. Collapsing that lead at the top of a page
// would look tidier and would make "does not fit, so move it whole" ill-defined: a block that did not
// fit would shrink on the way to the next page and might then have fitted where it was. A plan that
// can oscillate is a plan two renderers can disagree about.
//
// ## Measuring text
//
// See {@link AlbumTextMetrics}. The engine takes a measurer rather than owning one, because the glyph
// advances belong to the faces the PDF embeds (#768).
//
// The obligation that comes with the port is stronger than "there should be one implementation": the
// **client is not allowed to measure at all, because the client is not a planner.** #769's canvas
// draws a plan computed here, on the server, and its corrections are deltas — *this box 2 mm wider*,
// *5 mm more before this block*, *break here*. Dragging shows a geometric offset applied to an
// already-computed plan; the re-plan happens server-side when the drag is released. So the browser's
// own `measureText` never enters the picture, and there is nothing for it to disagree with.
//
// ## The collector's corrections are inputs to this module, not a second pass over its output
//
// #769 lets the collector overrule the packing: extra space before or after a block, a forced break
// and a forced *no* break, a text block of their own, a box a couple of millimetres bigger — and
// #1214 a row of boxes ended early, *a new row starts at this stamp*, and #1421 a series set below
// the one before it rather than beside it. Every one of them arrives on the specs this function is given and is packed **with** the automatic layout
// rather than applied to the plan afterwards. That is what makes a correction survive a content
// change: adding a stamp re-flows the page and the deltas are still the deltas.
//
// The space corrections were counted before they were built. His own six areas hold **480**
// `PAGE_VSPACE` over **198** `PAGE_START(` pages — by a long way the most-made hand correction in the
// corpus, and the reason it is first in the list. **Every negative one of them (18) is in a `_*.txt`
// running-head include**, building the head `printTitle` already models; there is not one in page
// content. So {@link AlbumBlockSpec.spaceBeforeMm} may be negative but floors the block's lead at
// zero: closing a gap is something he does, overlapping two blocks is not.
//
// The forced break has no analogue in the sources to count — AlbumEasy paginates by hand, so his 198
// `PAGE_START(` *are* the breaks and there is no `PAGE_BREAK` anywhere. It is ours.

import type {
  AlbumRenderPreset,
  AlbumVerticalPlacement,
} from "./album-template-rules";
import type { AlbumFreeTextAlign } from "./album-free-page";
import type { AlbumPrintMode } from "./album-print-mode";
import { roundSizeMm } from "./stamp-size";
import {
  albumFooterInFrame,
  albumFrameCentreMm,
  albumFrameInnerEdgeMm,
  albumFrameOuterEdgeMm,
  albumHasRule,
  albumTitleInFrame,
} from "./album-frame";

/**
 * How text is measured. The engine never measures anything itself — it asks.
 *
 * **One implementation, shared by both renderers.** The PDF (#768) draws with embedded faces whose
 * advances are the truth; the editor canvas (#769) must ask the same object rather than the browser,
 * or the screen and the paper will break blocks in different places.
 *
 * Millimetres out, points in: `sizePt` is the unit a template states type in and a PDF is drawn in
 * (#766), millimetres are what the page is measured in, and the conversion happens once, in here.
 */
export interface AlbumTextMetrics {
  /** The advance width of `text` set in `faceId` at `sizePt`, in millimetres. */
  measureMm(text: string, faceId: string, sizePt: number): number;
  /** Baseline to baseline for that face at that size, in millimetres — what a wrapped line costs. */
  lineHeightMm(faceId: string, sizePt: number): number;
}

/** The roles a template sets type for (#766), as this module names them. The sub-heading is #1509's:
 *  a checklist printed within its issue names itself under the issue's heading. */
export type AlbumTextRole =
  "title" | "chapter" | "heading" | "subheading" | "label" | "footer";

/** The face and size a role is set in. One lookup, so the packing code never reaches for a
 *  differently-named pair of columns per role. */
export function albumRoleFace(
  preset: AlbumRenderPreset,
  role: AlbumTextRole,
): { face: string; sizePt: number } {
  switch (role) {
    case "title":
      return { face: preset.titleFace, sizePt: preset.titleSizePt };
    case "chapter":
      return { face: preset.chapterFace, sizePt: preset.chapterSizePt };
    case "heading":
      return { face: preset.headingFace, sizePt: preset.headingSizePt };
    case "subheading":
      return { face: preset.subheadingFace, sizePt: preset.subheadingSizePt };
    case "label":
      return { face: preset.labelFace, sizePt: preset.labelSizePt };
    case "footer":
      return { face: preset.footerFace, sizePt: preset.footerSizePt };
  }
}

/**
 * Greedy word wrap at `widthMm`, breaking on whitespace only.
 *
 * A word wider than the line gets a line of its own and overhangs rather than being broken:
 * hyphenation is language-specific, an album is printed in one language of its own choosing (#755),
 * and a wrong hyphen goes onto a card that is then glued into a binder. An overhang is visible and
 * fixable; a wrong break is neither.
 *
 * Returns an empty list for text that is blank once collapsed — a blank template is a real value
 * (#766), and a role with nothing to say reserves nothing.
 */
export function wrapAlbumText(
  text: string,
  widthMm: number,
  face: string,
  sizePt: number,
  metrics: AlbumTextMetrics,
): string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (!line || metrics.measureMm(candidate, face, sizePt) <= widthMm) {
      line = candidate;
      continue;
    }
    lines.push(line);
    line = word;
  }
  lines.push(line);
  return lines;
}

/**
 * The heading a continuation sheet prints: the block's own heading with its part number after it.
 *
 * The collector's convention, one step on. `PL-1948.txt` repeats the whole checklist heading on the
 * continuation page with `(cd.)` appended, six times over; the album numbers it instead — `[2]`,
 * `[3]` — because `(cd.)` cannot say *which* continuation, and that starts to matter as soon as a
 * checklist runs to three or four cards on a desk. The first sheet of a block carries no mark.
 * Decided with the collector.
 *
 * **It lives here, in the plan, rather than in a renderer.** The module that decides a block
 * continues is the module that must measure what that page will actually print: a marker appended
 * at drawing time would put ink outside the width the layout reserved, and precisely where headings
 * are longest, since a heading that fills its block is the one most likely to be continued. So page
 * one charges the unmarked heading and pages two onward charge the marked one, each measured when
 * its page is made. Nothing is circular — the decision to split at all is taken before any marker
 * exists.
 *
 * Bracketed digits also settle a question a word would have opened: an album is printed in its own
 * language (#755), so `(cd.)` would have needed either a table of canned strings — the first in this
 * codebase — or a fifth template field. A number needs neither.
 */
export function albumContinuationHeading(
  heading: string,
  part: number,
): string {
  if (part < 2 || !heading.trim()) return heading;
  return `${heading} [${part}]`;
}

/** A rectangle in page millimetres, origin at the **top-left of the sheet**, `y` growing downward —
 *  the direction a page is read and laid out in. A PDF's own origin is bottom-left, and flipping it
 *  is the renderer's one line of conversion rather than a second convention in here. */
export interface AlbumRect {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

/** A run of text placed on the page: the band it occupies and the lines it wrapped to, which the
 *  renderer centres within `widthMm`. The lines are given rather than the raw string precisely so
 *  that the renderer does not re-wrap and reach a different answer. */
export interface AlbumPlacedText extends AlbumRect {
  role: AlbumTextRole;
  lines: string[];
  /** The size the text is set at, when it is not its role's (#1429). A free page's text takes a
   *  template **face** by its role and a size of its own; everything else on a sheet is set at its
   *  role's size and leaves this absent. */
  sizePt?: number;
  /** Where each line sits in {@link widthMm} — absent is centred, which is every text the layout sets
   *  itself. Only a free page's text chooses (#1429). */
  align?: AlbumFreeTextAlign;
}

/** The face and size a placed text is set in: its role's face, at its own size where it has one. */
export function albumPlacedTextFace(
  preset: AlbumRenderPreset,
  text: Pick<AlbumPlacedText, "role" | "sizePt">,
): { face: string; sizePt: number } {
  const own = albumRoleFace(preset, text.role);
  return text.sizePt === undefined ? own : { face: own.face, sizePt: text.sizePt };
}

/** Where a line `lineWidthMm` wide starts inside a text's band, by the text's alignment. The one piece
 *  of horizontal arithmetic both renderers need for a line, so the PDF and the canvas cannot put a
 *  left-aligned line in two places. */
export function albumLineStartMm(
  text: Pick<AlbumPlacedText, "xMm" | "widthMm" | "align">,
  lineWidthMm: number,
): number {
  if (text.align === "left") return text.xMm;
  if (text.align === "right") return text.xMm + text.widthMm - lineWidthMm;
  return text.xMm + (text.widthMm - lineWidthMm) / 2;
}

/** The minimum a box states to be placed: its cut size and the label under it. Callers pass their
 *  own richer row — the strip it came from, the stamp it is for, whether the size was inherited —
 *  and get that same row back on the placement, `planHawidBox`'s idiom. */
export interface AlbumBoxSpec {
  widthMm: number;
  heightMm: number;
  /** The rendered box label. Blank prints nothing and reserves nothing. */
  label: string;
  /** The collector has asked for **a new row to start at this box** (#1214). Absent means the row
   *  wraps only where the width runs out, which is every box before the editor could say otherwise.
   *
   *  It rides on the box rather than on a position in the block, so a stamp added or removed
   *  elsewhere in the checklist leaves it in front of the same stamp. It only ever **adds** a row: on
   *  a block's first box it is a row that has already started, and the row after it still wraps where
   *  the width runs out. */
  rowBreakBefore?: boolean;
}

/**
 * Where a page may break relative to a block (#769).
 *
 * `auto` is the packer's own answer and is what every block starts at. The other two are the
 * collector overruling it, and they are not symmetric: `always` is a statement this module can
 * always honour, while `avoid` is a *preference* — a run of them longer than a sheet cannot be kept
 * together on any page, and the packer then gives up on the run rather than looping.
 *
 * There is nothing in the AlbumEasy sources to measure this against: that program paginates by hand,
 * so the collector's 198 `PAGE_START(` are themselves the breaks and there is no `PAGE_BREAK`
 * directive in the corpus at all. This pair is an invention, and #755 is where it was asked for.
 */
export type AlbumBlockBreak = "auto" | "always" | "avoid";

/**
 * What kind of block this is (#769).
 *
 * `entry` is a checklist and is everything the plan produced before the editor existed; `text` is a
 * block of the collector's own words, set in one of the template's roles and carrying no boxes.
 *
 * Optional, and read as `entry` when absent, so a snapshot stored before text blocks existed reads
 * back as what it is rather than being refused by version (`album-snapshot.ts`).
 */
export type AlbumBlockKind = "entry" | "text" | "page";

/**
 * One element of a free page (#1429), as the plan is given it: placed by the collector, in millimetres
 * from the sheet's top-left corner. Only the width is stated — a text is as tall as its lines and a
 * picture as tall as its proportions make it (`album-free-page.ts`).
 */
export type AlbumFreeElementSpec =
  | {
      kind: "text";
      id: string;
      xMm: number;
      yMm: number;
      widthMm: number;
      text: string;
      /** Which of the template's faces it is set in. */
      role: AlbumTextRole;
      sizePt: number;
      align: AlbumFreeTextAlign;
    }
  | {
      kind: "picture";
      id: string;
      xMm: number;
      yMm: number;
      widthMm: number;
      pictureId: string;
      /** Height over width — the picture's own proportions, resolved by the caller. */
      aspect: number;
    };

/** A free page's own statements (#1429): what it carries, and which of the frame's heads it prints. */
export interface AlbumFreePageSpec {
  printTitle: boolean;
  printChapter: boolean;
  printFooter: boolean;
  /** The heading of the chapter the page is filed in, resolved by the caller — printed only when
   *  {@link printChapter} says so. Carried on the page rather than read off the chapter so that a
   *  printed card's reference (#778) can be planned without the chapter around it. */
  chapterHeading: string;
  elements: readonly AlbumFreeElementSpec[];
}

/** A free page's element as the plan places it. A text carries its wrapped lines, as every other
 *  text the plan places does; a picture its rectangle, with the height its proportions gave it. */
export type AlbumPlacedFreeElement =
  | ({ kind: "text"; id: string } & AlbumPlacedText)
  | ({ kind: "picture"; id: string; pictureId: string } & AlbumRect);

/** What a free page puts on its sheet (#1429). */
export interface AlbumPlacedFreePage {
  /** The free page's own id — the block's `entryId`, and the row it is edited through. */
  id: string;
  /** In drawing order: a later element is drawn over an earlier one. */
  elements: AlbumPlacedFreeElement[];
}

/**
 * The issue a block is printed **within** (#1509): its stamps sit under the issue's heading rather than
 * under a heading of their own, and the block's own `heading` is at most a sub-heading.
 *
 * **Only neighbours share a heading.** Consecutive entry blocks with one `key` are one run and the
 * heading prints once over them; an entry block without the key — another issue, or one of this
 * issue printed as its own — ends the run, and the next block of the issue prints the heading again.
 * Notes and free pages end nothing: they are not issues. Nothing is reordered to bring a run together.
 *
 * The heading is **never alone at the foot of a sheet**: it is measured as part of the band under it
 * and moves with it. And a run that continues on the next sheet — a checklist of it that did not fit,
 * or one too tall for a sheet — **repeats the heading** there, marked `[2]`, `[3]` by the run's sheets,
 * as a split checklist repeats its own (#768). A sub-heading of a split checklist carries its own
 * part, which is a different number (settled with the collector on 2026-09-30).
 */
export interface AlbumBlockGroup {
  /** What makes blocks one run: the issue. Two runs of one issue separated by something else share
   *  the key and are still two runs. */
  key: string;
  /** The issue's heading, rendered in the album's language. Blank prints nothing and reserves nothing,
   *  and the blocks under it are then spaced as if it were there — a blank template is a real value. */
  heading: string;
  /** Sheets of this run already in the binder ahead of what this plan places — so the first sheet it
   *  places is marked as the one after them. The live plan counts the cards it steps over itself and
   *  leaves this at 0; a printed card's reference, planned alone (#778), states it. */
  sheetsBefore?: number;
}

/** One block to place: a checklist's heading and its boxes, in the order the album prints them. */
export interface AlbumBlockSpec<T extends AlbumBoxSpec = AlbumBoxSpec> {
  /** The album entry this block is, carried through so a placement joins back to its rows. For a
   *  `text` block it is that block's own id — the caller's handle on the row, either way. */
  entryId: string;
  /** The rendered checklist heading, already in the album's language. Blank reserves nothing. For a
   *  block printed within its issue ({@link group}) this is its sub-heading, or blank. */
  heading: string;
  boxes: readonly T[];
  /** The issue this block is printed within (#1509), or absent for one printed as its own issue. Read
   *  on an `entry` block only. */
  group?: AlbumBlockGroup | null;
  /** How the entry prints (#1509), carried onto the placement unread, so a card records the mode it
   *  was printed in and its reference can be planned the same way. */
  printMode?: AlbumPrintMode;
  /** A checklist, a block of the collector's own text (#769), or a page without stamps (#1429).
   *  Absent means `entry`. */
  kind?: AlbumBlockKind;
  /** What a `page` block is (#1429). A free page is **a sheet of its own**: it closes the page being
   *  filled and is laid out on paper of its own, never packed among blocks. Absent on every other
   *  kind. */
  free?: AlbumFreePageSpec;
  /** Which of the template's roles this block's text is set in. Absent means `heading`, which is
   *  what a checklist is. A **text block** names another of them, which is the whole of what "from
   *  the template's text roles" (#769) buys: the collector picks the voice the note is printed in
   *  rather than the album growing a sixth type setting nothing else uses. */
  role?: AlbumTextRole;
  /** Extra space the collector has asked for **before** this block, in millimetres (#769).
   *
   *  Part of the block's own lead, so — like the lead — it does not change when the block moves, and
   *  "does not fit, so move it whole" stays well-defined. May be negative to close a gap the
   *  automatic lead opened, but the lead itself floors at zero: his 480 content `PAGE_VSPACE` are
   *  every one of them positive, and two blocks printed over one another is not a correction anyone
   *  asked for. */
  spaceBeforeMm?: number;
  /** Extra space **after** this block. Charged on the block's last sheet only, so splitting one
   *  across three cards does not spend it three times. */
  spaceAfterMm?: number;
  /** Whether the collector has forced, or forbidden, a page break above this block (#769). */
  breakBefore?: AlbumBlockBreak;
  /** The collector has asked for this block to **start a band of its own** rather than sit beside
   *  the block before it (#1421). Absent means it pairs wherever {@link measureBand} lets it.
   *
   *  It only prevents that one pairing. It is not a page break — a block that no longer fits once it
   *  has moved down goes to the next sheet exactly as any block does — and the block after it may
   *  still pair with it. On the block rather than on a position, like every correction here, so it
   *  stays with the series it was set on when the album re-flows. */
  bandBreakBefore?: boolean;
  /** The printed sheets this block is already on (#778), in printing order, or null while it is
   *  live. A block naming any is **not planned**: the sheets exist and the plan steps over them.
   *
   *  A **list**, because a checklist too tall for a page is split across two or three sheets and
   *  every one of them is in the binder — index `n` is the sheet carrying `part` `n + 1`. Ordinarily
   *  it holds one id. It is never partly filled: a block is printed across all of its sheets or
   *  across none, since half a checklist on paper and half in the live plan is not a state anything
   *  could draw. */
  printedPageIds?: readonly string[] | null;
  /** How a sheet **this block opens** places its content (#1419), overriding the album's
   *  `verticalPlacement`; absent or null follows the album.
   *
   *  On the block rather than on a page for ADR-0045 §3's reason, which every correction here
   *  shares: a live page has no row and its identity moves with its contents. Anchored to the block
   *  that opens the sheet, the override follows that content through a re-flow — and a block that
   *  stops opening a sheet stops placing one, rather than the choice landing on whatever content
   *  arrived in its place. A block too tall for a sheet opens each of its continuation sheets too,
   *  so they share its override. */
  pagePlacement?: AlbumVerticalPlacement | null;
}

/** One chapter — a year group (#755). Its heading prints once, and it starts a page. */
export interface AlbumChapterSpec<T extends AlbumBoxSpec = AlbumBoxSpec> {
  /** Stable identity of the year group, carried through to every page it produces. */
  key: string;
  /** The rendered chapter heading. Blank reserves nothing but still starts a page. */
  heading: string;
  blocks: readonly AlbumBlockSpec<T>[];
  /** Whether a **printed card carries this chapter's heading** (#1498, ADR-0047 §4). When it does, the
   *  plan prints no year of its own: the card in the binder has it, and a second one on a live sheet
   *  would be a blank card headed with the year filed in front of the real one.
   *
   *  The caller's answer, because it is a fact about a card — what the collector marked printed — and
   *  not about where a block sits now. *The chapter's first block is on paper* was the old question,
   *  and it was wrong exactly when the year stood alone on a sheet of its own ahead of that block: the
   *  year then reached no card at all. Absent is false. */
  headingOnPaper?: boolean;
  /** A printed card that carries **this chapter's heading and nothing else** (#1498) — the year alone
   *  on its sheet, marked printed on its own. Filed at the head of the chapter, where it was planned,
   *  and it answers {@link headingOnPaper} by itself. */
  headingCardId?: string | null;
  /** The album's **chapter by area** this year group is in (#3262), carried onto every sheet it
   *  produces. Opaque to the layout, which already starts a sheet for every year group — so a
   *  chapter starts one by ending the year group before it. Absent for an album with no chapters,
   *  whose sheets then carry none and are exactly the objects they were. */
  section?: string;
}

/** A box as the plan places it. `box` is the caller's own row, handed straight back. */
export interface AlbumPlacedBox<
  T extends AlbumBoxSpec = AlbumBoxSpec,
> extends AlbumRect {
  box: T;
  /** The album entry the box belongs to, so a placement is attributable without a second lookup. */
  entryId: string;
  /** The label band, above or below per the template, or null when there is no label to print. */
  label: AlbumPlacedText | null;
}

/** What a page says about a block that landed on it. */
export interface AlbumPlacedBlock {
  entryId: string;
  /** A checklist, or a block of the collector's own text (#769). Absent on a placement stored before
   *  text blocks existed, which is exactly the `entry` it was. */
  kind?: AlbumBlockKind;
  /** Which sheet of this block this page is: **1** for an ordinary block, which moves whole, and
   *  2, 3, … for the tails of one too tall for a column and therefore split.
   *
   *  A number rather than a `continued` flag because the collector's own convention needs the
   *  ordinal: a continuation heading is repeated with `[2]`, `[3]` appended (#768), so the second
   *  and third sheets of one checklist can be told apart on a desk. *How* it is marked is the
   *  renderer's question; *which part this is* is the plan's answer, and both renderers have to
   *  agree on it. */
  part: number;
  /** The heading **this sheet printed for this block** — the block's own on its first sheet, the one
   *  marked `[2]`, `[3]` on the sheets after that, and blank for a block with no heading.
   *
   *  The string the plan measured, not the block's raw heading: those differ on a continuation, and a
   *  surface that reads the raw one would say a card carries a heading it does not. `headings` on the
   *  page is the *placed* text and holds nothing for a blank heading, so it cannot be indexed by
   *  block — this is the per-block answer. */
  heading: string;
  /** The issue heading printed **above this block on this sheet** (#1509), as printed — marked `[2]`,
   *  `[3]` on a sheet after the run's first. Absent where none is: a block printed as its own issue,
   *  one following another of its issue on the same sheet, and every placement stored before #1509.
   *  One block per sheet carries it, the first of its run there. */
  groupHeading?: string;
  /** Which sheet of its issue's run this is (#1509), for a block printed within its issue — counting
   *  the run's cards already in the binder. What a card's reference starts its run from. */
  groupPart?: number;
  /** How the entry printed on this sheet (#1509) — the spec's, carried. Absent on a placement stored
   *  before #1509, which printed every entry as its own issue. */
  printMode?: AlbumPrintMode;
  /** Index of the block's first box on this page, into the block's own box list. */
  firstBoxIndex: number;
  boxCount: number;
  /** True when this block was placed **beside** the one before it, sharing its band — what the page
   *  editor offers *start on its own line* on (#1421), so the control is never shown where it would
   *  change nothing. Absent on a block that opens its band, and on a placement stored before it
   *  existed. */
  beside?: boolean;
  /** True when this block asked **not** to be separated from what is above it (#769) and the packer
   *  could not grant it — it opens a sheet, so what it wanted to stay with is on the one before.
   *
   *  Reported rather than resolved, and that is the whole reason the flag exists: `avoid` is a
   *  preference, a run of them taller than a sheet has no arrangement that satisfies it, and a
   *  constraint dropped **silently** here is one the collector discovers with the card in his hand.
   *  A chapter's first block is included on purpose: a chapter starts a sheet, so an `avoid` there is
   *  a request nothing could ever grant, and saying so is better than a setting that quietly does
   *  nothing. A continuation sheet of a split block is not — nothing was separated that anybody asked
   *  to keep together. */
  separated?: boolean;
}

/** A page of the plan.
 *
 *  Two kinds, and the difference is the whole of #778's rule: a **live** page is a derivation and is
 *  re-planned whenever anything it reads changes; a **printed** page is a sheet in a binder, and the
 *  plan does not touch it — it steps over it and resumes on fresh paper. */
export type AlbumPlannedPage<T extends AlbumBoxSpec = AlbumBoxSpec> =
  | {
      kind: "printed";
      printedPageId: string;
      /** The chapter the sheet sits in, so the sequence still reads as chapters. */
      chapterKey: string;
      /** The entries the sheet holds, for the caller's own bookkeeping. */
      entryIds: string[];
      /** The album's chapter by area the sheet is filed in (#3262) — see `AlbumChapterSpec.section`. */
      section?: string;
    }
  | {
      kind: "live";
      chapterKey: string;
      /** The album's chapter by area the sheet is in (#3262) — see `AlbumChapterSpec.section`. */
      section?: string;
      /** The running head — the album's own name, on every page, as the collector's own pages carry
       *  it. Null when the album's name is blank, which nothing else allows. */
      title: AlbumPlacedText | null;
      /** The chapter heading, on the chapter's first page only. */
      chapter: AlbumPlacedText | null;
      /** Checklist headings placed on this page, in reading order. */
      headings: AlbumPlacedText[];
      boxes: AlbumPlacedBox<T>[];
      blocks: AlbumPlacedBlock[];
      /** The band reserved for the footer, **without its text**. A footer names the page's own
       *  catalog range (`{pageRange}`, #766), and the range is a function of the boxes above — which
       *  are not known until the page is closed. The caller renders the text into this rectangle.
       *  Null when the template prints no footer. */
      footer: AlbumRect | null;
      /** The area the blocks were packed into, so a renderer can draw a rule or a debug frame without
       *  re-deriving it. On a chapter's first page it starts below the chapter heading. */
      content: AlbumRect;
      /** How the content was placed in {@link content} (#1419) — the opening block's override, else
       *  the album's, **as it acted**: on a sheet of one band there are no gaps between series, so
       *  `justify` reads as `top` and `center-justify` as `center`. Stated that way so a printed card
       *  is compared on what its placement did rather than on a word that did nothing.
       *
       *  Absent on a sheet stored before placement existed, which was placed at the top. */
      placement?: AlbumVerticalPlacement;
      /** A page without stamps (#1429): the collector's own pictures and texts. Absent on every sheet
       *  the layout packed — and then `headings` and `boxes` are empty on this one. */
      free?: AlbumPlacedFreePage;
    };

/** A whole album's plan. Pages in printing order, and there is deliberately **no page number**
 *  anywhere in this type: a page's identity is its catalog range (#755), a number is a position, and
 *  the only ordering the plan states is the order of this array. */
export interface AlbumPlan<T extends AlbumBoxSpec = AlbumBoxSpec> {
  pages: AlbumPlannedPage<T>[];
}

/** Millimetres are rounded to a tenth before every comparison (`hawid.ts`'s rule), so a fit test
 *  wants a tolerance below that tenth rather than an exact `<=` on binary floats. */
const FIT_EPSILON = 1e-6;

/** The parts of a sheet that are the same on every page: the running head, the footer band, and the
 *  content rectangle left between them. */
interface PageFrame {
  title: AlbumPlacedText | null;
  footer: AlbumRect | null;
  contentX: number;
  contentW: number;
  contentTop: number;
  contentBottom: number;
}

/**
 * The printable area of one sheet, after the running head and the footer have taken theirs.
 *
 * Both bands come off **every** page, not only the ones that use them, because a page's content
 * height has to be the same on every page or whether a block fits would depend on which page it was
 * being tried on.
 *
 * The footer is deliberately **one line and never wrapped**. Its text names the page's own catalog
 * range, so a footer allowed to wrap would make the height of the content depend on the content: the
 * plan would be solving for its own output. The title may wrap — it is the album's name and knows
 * nothing about the page.
 *
 * **A title set into the frame line (#1428) takes no band.** It is centred on the frame's centre line
 * and on the sheet, its rectangle exactly as wide as its widest line — the width `album-frame.ts`
 * breaks the rule around — and the content starts on the top margin, as if there were no title.
 * Unless the title reaches below that: then the content starts the title's space below under it.
 * Decided with the collector on 2026-09-28 as the margin with a guard, and taken as a floor rather
 * than a jump — `max(margin, title bottom + space below)` — so a title a tenth of a millimetre
 * taller moves the content a tenth, never a whole spacing value. The space above has nothing to
 * separate the title from and is not read.
 *
 * **The footer is placed on its own (#1457)**, from the frame rather than as the foot of the content,
 * so where it sits never enlarges the area the content is spread over — before, the only way to print
 * it below the frame was a bottom margin smaller than the frame, and #1419's placement then spread
 * the content down to the frame. Inside the frame its foot is `footerOffsetMm` above the rule's
 * inside; in the frame line it is centred on the bottom rule's centre line, as the title is on the
 * top one; below the frame its head is `footerOffsetMm` under the rule's outside. A sheet with no
 * rule sets its foot on the bottom margin, as every footer was set before. The content then ends on
 * the bottom margin, or on the footer's head if the footer reaches above that — so content never
 * runs into it, and a footer in the margin takes nothing from the content.
 */
function pageFrame(
  preset: AlbumRenderPreset,
  albumTitle: string,
  metrics: AlbumTextMetrics,
): PageFrame {
  const contentX = preset.marginLeftMm;
  const contentW =
    preset.pageWidthMm - preset.marginLeftMm - preset.marginRightMm;

  const titleFace = albumRoleFace(preset, "title");
  // A template that prints no running head gets those millimetres back for content — DA's pages
  // start at 30 mm where PL's start at 20, and the difference is exactly this band.
  const titleLines = preset.printTitle
    ? wrapAlbumText(
        albumTitle,
        contentW,
        titleFace.face,
        titleFace.sizePt,
        metrics,
      )
    : [];
  const titleHeight = roundSizeMm(
    titleLines.length * metrics.lineHeightMm(titleFace.face, titleFace.sizePt),
  );
  // The space around the name (#1426) belongs to the name: a sheet that prints none reserves none
  // of it, as a blank chapter heading reserves none of its own.
  const titleTop = titleLines.length
    ? roundSizeMm(preset.marginTopMm + preset.titleSpaceAboveMm)
    : preset.marginTopMm;
  const titleBandBottom = titleLines.length
    ? roundSizeMm(titleTop + titleHeight + preset.titleSpaceBelowMm)
    : preset.marginTopMm;

  let titleRect: AlbumRect = {
    xMm: contentX,
    yMm: titleTop,
    widthMm: contentW,
    heightMm: titleHeight,
  };
  let contentTop = titleBandBottom;
  if (titleLines.length && albumTitleInFrame(preset)) {
    const widest = Math.max(
      ...titleLines.map((line) => metrics.measureMm(line, titleFace.face, titleFace.sizePt)),
    );
    const widthMm = roundSizeMm(widest);
    const yMm = roundSizeMm(albumFrameCentreMm(preset) - titleHeight / 2);
    titleRect = {
      xMm: roundSizeMm((preset.pageWidthMm - widthMm) / 2),
      yMm,
      widthMm,
      heightMm: titleHeight,
    };
    contentTop = Math.max(
      preset.marginTopMm,
      roundSizeMm(yMm + titleHeight + preset.titleSpaceBelowMm),
    );
  }

  const footerFace = albumRoleFace(preset, "footer");
  const footerHeight = preset.footerTemplate.trim()
    ? roundSizeMm(metrics.lineHeightMm(footerFace.face, footerFace.sizePt))
    : 0;

  const marginBottom = roundSizeMm(preset.pageHeightMm - preset.marginBottomMm);
  const footerTop = footerHeight ? albumFooterTopMm(preset, footerHeight) : marginBottom;
  const contentBottom = Math.min(marginBottom, footerTop);

  return {
    contentX,
    contentW,
    contentTop,
    contentBottom,
    title: titleLines.length ? { role: "title", lines: titleLines, ...titleRect } : null,
    footer: footerHeight
      ? {
          xMm: contentX,
          yMm: footerTop,
          widthMm: contentW,
          heightMm: footerHeight,
        }
      : null,
  };
}

/** Where the footer's line starts, down from the sheet's top edge — see {@link pageFrame}. */
function albumFooterTopMm(preset: AlbumRenderPreset, heightMm: number): number {
  const H = preset.pageHeightMm;
  if (!albumHasRule(preset)) return roundSizeMm(H - preset.marginBottomMm - heightMm);
  switch (preset.footerPlacement) {
    case "inside-frame":
      return roundSizeMm(
        roundSizeMm(H - albumFrameInnerEdgeMm(preset) - preset.footerOffsetMm) - heightMm,
      );
    case "in-frame":
      return roundSizeMm(H - albumFrameCentreMm(preset) - heightMm / 2);
    case "below-frame":
      return roundSizeMm(H - albumFrameOuterEdgeMm(preset) + preset.footerOffsetMm);
  }
}

/**
 * The footer's text in the band the plan placed for it (#1457).
 *
 * The band is the content's width, and the renderers centre the line in it — every footer before
 * #1457 and every one inside or below the frame. **Set into the frame line** the footer is instead
 * exactly as wide as its text and centred on the sheet, as the title is (#1428): that rectangle is
 * what `album-frame.ts` breaks the bottom rule around, so the letters and the gap cannot disagree.
 * Its width is only known here, because the text names the page's own range and is rendered after the
 * page is closed.
 */
export function albumPlacedFooter(
  preset: AlbumRenderPreset,
  band: AlbumRect,
  text: string,
  metrics: AlbumTextMetrics,
): AlbumPlacedText {
  if (!albumFooterInFrame(preset)) return { role: "footer", lines: [text], ...band };
  const face = albumRoleFace(preset, "footer");
  const widthMm = roundSizeMm(metrics.measureMm(text, face.face, face.sizePt));
  return {
    role: "footer",
    lines: [text],
    xMm: roundSizeMm((preset.pageWidthMm - widthMm) / 2),
    yMm: band.yMm,
    widthMm,
    heightMm: band.heightMm,
  };
}

/** The area blocks are packed into on one page, starting `offsetMm` below the content top — which is
 *  how a chapter's first page keeps its blocks clear of the year heading. */
function pageContent(frame: PageFrame, offsetMm: number): AlbumRect {
  const yMm = roundSizeMm(frame.contentTop + offsetMm);
  return {
    xMm: frame.contentX,
    yMm,
    widthMm: frame.contentW,
    heightMm: roundSizeMm(frame.contentBottom - yMm),
  };
}

/** One row of boxes inside a block, already measured. */
interface MeasuredRow<T extends AlbumBoxSpec> {
  boxes: { box: T; labelLines: string[] }[];
  /** The tallest mount in the row — the band the mounts are centred in (`ROW_ALIGN_MIDDLE`). */
  boxHeightMm: number;
  /** The tallest label in the row, so every label in a row shares one baseline. */
  labelHeightMm: number;
  /** The template's space between the mounts and the labels (#1420) — 0 on a row that prints no
   *  label, which reserves nothing for one. */
  labelGapMm: number;
  widthMm: number;
  heightMm: number;
}

/** A heading measured against a width: the lines it wrapped to and what they cost with the space
 *  below them. Its own type because a **continued** block measures a second one — the same heading
 *  with its part number appended — for every sheet after the first. */
interface MeasuredHeading {
  lines: string[];
  /** What the heading costs including the space below it — 0 when there is no heading. */
  costMm: number;
}

/** A block measured against a width. */
interface MeasuredBlock<T extends AlbumBoxSpec> {
  spec: AlbumBlockSpec<T>;
  /** The heading as the block's **first** sheet prints it, unmarked. */
  heading: MeasuredHeading;
  /** The lead before any correction — what band alignment is measured from (#779). */
  autoLeadMm: number;
  /** The space separating this block from whatever is above it, whether or not it has a heading,
   *  plus the collector's own correction (#769). Part of the block, so its height never changes when
   *  it moves. */
  leadMm: number;
  /** The collector's extra space **after** the block, charged on its last sheet only. */
  trailingMm: number;
  /** Space between the heading and the first row that the **band** adds, so blocks sharing it line
   *  their mounts up (#779). Zero for a block alone in its band — see {@link alignBandMounts}. */
  alignMm: number;
  rows: MeasuredRow<T>[];
  /** The total this block occupies: its lead, its heading, its alignment, all of its rows and its
   *  trailing space. */
  heightMm: number;
}

/**
 * The width a block would take if nothing constrained it — its boxes on one line, or on the lines the
 * collector broke them into (#1214).
 *
 * This is what decides whether two blocks may share a band, and it reads only the boxes: a heading
 * always wraps and so constrains nothing, while a one-stamp checklist is genuinely narrow and is
 * exactly the case the collector pairs.
 *
 * **A hand-made row break narrows it to the widest of its rows.** The pairing rule is that a block
 * which would have to *wrap* to be paired is one the pairing has made worse, and a row the collector
 * ended himself is not a wrap. Measuring ten boxes on one line when he has set them five and five
 * would refuse a pairing that changes nothing about how the block reads.
 */
function naturalBlockWidthMm(block: AlbumBlockSpec, gapXMm: number): number {
  let widest = 0;
  let line = 0;
  let count = 0;
  for (const box of block.boxes) {
    if (count > 0 && box.rowBreakBefore) {
      widest = Math.max(widest, roundSizeMm(line + gapXMm * (count - 1)));
      line = 0;
      count = 0;
    }
    line += box.widthMm;
    count += 1;
  }
  if (count > 0) widest = Math.max(widest, roundSizeMm(line + gapXMm * (count - 1)));
  return widest;
}

/**
 * Lay a block's boxes into rows at `widthMm` and measure its heading against the same width.
 *
 * Row packing is `collage-layout.ts`'s, in millimetres instead of pixels and for the same reason: a
 * row is as tall as its tallest mount and the shorter mounts are centred in it, so a definitive next
 * to a souvenir sheet is not stretched to match it.
 *
 * A label wraps to **its own box's width**, and a row's label band is as tall as the tallest label in
 * the row, so one row's labels sit on one baseline however wide their boxes are.
 */
function measureHeading(
  text: string,
  widthMm: number,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
  role: AlbumTextRole = "heading",
): MeasuredHeading {
  const face = albumRoleFace(preset, role);
  const lines = wrapAlbumText(text, widthMm, face.face, face.sizePt, metrics);
  return {
    lines,
    costMm: lines.length
      ? roundSizeMm(
          lines.length * metrics.lineHeightMm(face.face, face.sizePt) +
            roleSpacing(preset, role).belowMm,
        )
      : 0,
  };
}

/** The space above and below a heading set in `role`. A sub-heading has its own (#1509) — the
 *  collector's `STAMP_H2` sits closer to its boxes than a `STAMP_H1` does — and every other role
 *  takes the checklist heading's, as a note in any voice always has. */
function roleSpacing(
  preset: AlbumRenderPreset,
  role: AlbumTextRole,
): { aboveMm: number; belowMm: number } {
  return role === "subheading"
    ? { aboveMm: preset.subheadingSpaceAboveMm, belowMm: preset.subheadingSpaceBelowMm }
    : { aboveMm: preset.headingSpaceAboveMm, belowMm: preset.headingSpaceBelowMm };
}

/**
 * Where a block stands to an issue heading on its sheet (#1509): `none` — no heading over it, the
 * ordinary block; `first` — the first block directly under one, whose own space before went above the
 * heading; `beside` — a block sharing that band, directly under the same heading.
 */
type UnderIssue = "none" | "first" | "beside";

/** The space the layout leaves above a block before any correction: with a heading, the template's
 *  "space above a heading" (a sub-heading's own, #1509); without one, the ordinary row gap, so two
 *  unheaded blocks do not run together. Directly under an issue heading there is none — the issue
 *  heading's space below already separates them, as `STAMP_H1 … 5` does in his sources. */
function automaticLeadMm(
  heading: MeasuredHeading,
  preset: AlbumRenderPreset,
  role: AlbumTextRole,
  under: UnderIssue,
): number {
  if (under !== "none") return 0;
  return heading.lines.length ? roleSpacing(preset, role).aboveMm : preset.boxGapYMm;
}

/**
 * Line up the mounts of the blocks sharing a band (#779): the first rows start under the tallest
 * heading among them, and their mounts are centred on one line, as the mounts inside a row already
 * are.
 *
 * **Counted and looked at before it was built.** The collector's AlbumEasy sources carry ten
 * `PAGE_VSPACE` inside a `PAGE_COLUMN_START` pair, and every one moves a mount down, never up. On
 * the six whose printed PDF exists — `PL-1933` three times, `PL-1947`, `PL-1948`, `PL-1952 PRL` —
 * the result is the same: the two mounts' **centres** are level. `PL-1933.txt:32` is 3 mm beside a
 * mount 6 mm taller, `:51` 1.5 mm beside 3 mm, `:67` 1 mm beside 2 mm. The heading half is
 * `PL-1950.txt:25`: two mounts of one size, 4 mm under the one-line heading beside a heading that
 * wraps. Two pairs match neither half (`PL-1946.txt:93`, `PL-1950.txt:108`) and have no PDF to look
 * at; they are what the block's own *space before* is still for.
 *
 * Measured from the **automatic** lead, not the corrected one, so a correction stays a delta on top
 * of the aligned layout: 5 mm more before one block moves that block 5 mm, rather than dragging its
 * neighbour's mounts down with it.
 *
 * Only blocks with boxes take part. A note beside a checklist has no mount to line up, and pushing
 * the checklist's boxes below the note's text would spend paper on nothing.
 *
 * The space is **part of the block's height**, so the band is measured with it and a band it makes
 * too tall moves whole or unpairs exactly as any other would. A block placed alone — including one
 * a band gave up on — is measured afresh and has none.
 */
function alignBandMounts<T extends AlbumBoxSpec>(
  blocks: MeasuredBlock<T>[],
  preset: AlbumRenderPreset,
): MeasuredBlock<T>[] {
  const above = preset.labelPosition === "above";
  const anchors = blocks.map((block) => {
    const first = block.rows[0];
    if (!first) return null;
    return {
      rowsTopMm: block.autoLeadMm + block.heading.costMm,
      centreMm: (above ? first.labelHeightMm + first.labelGapMm : 0) + first.boxHeightMm / 2,
    };
  });
  const present = anchors.filter((a) => a !== null);
  if (present.length < 2) return blocks;
  const rowsTopMm = Math.max(...present.map((a) => a.rowsTopMm));
  const centreMm = Math.max(...present.map((a) => a.centreMm));
  return blocks.map((block, i) => {
    const anchor = anchors[i];
    if (!anchor) return block;
    const alignMm = roundSizeMm(
      rowsTopMm - anchor.rowsTopMm + (centreMm - anchor.centreMm),
    );
    if (alignMm <= 0) return block;
    return { ...block, alignMm, heightMm: roundSizeMm(block.heightMm + alignMm) };
  });
}

/** The role a block's text is set in — a checklist heading unless the collector said otherwise. */
function blockRole(block: AlbumBlockSpec): AlbumTextRole {
  return block.role ?? "heading";
}

function measureBlock<T extends AlbumBoxSpec>(
  block: AlbumBlockSpec<T>,
  widthMm: number,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
  under: UnderIssue = "none",
): MeasuredBlock<T> {
  const role = blockRole(block);
  const heading = measureHeading(block.heading, widthMm, preset, metrics, role);
  const autoLeadMm = automaticLeadMm(heading, preset, role, under);
  // The correction rides on the automatic lead rather than beside it, and floors at zero:
  // `PAGE_VSPACE` closes gaps in his sources and never overlaps blocks. The first block under an
  // issue heading has spent its correction above that heading (#1509) — *more space before this
  // series* is above where the series visibly starts.
  const leadMm =
    under === "first"
      ? 0
      : Math.max(0, roundSizeMm(autoLeadMm + (block.spaceBeforeMm ?? 0)));
  const trailingMm = Math.max(0, roundSizeMm(block.spaceAfterMm ?? 0));

  const labelFace = albumRoleFace(preset, "label");
  const labelLineMm = metrics.lineHeightMm(labelFace.face, labelFace.sizePt);
  const labelled = preset.labelPosition !== "none";

  const rows: MeasuredRow<T>[] = [];
  for (const box of block.boxes) {
    const labelLines = labelled
      ? wrapAlbumText(
          box.label,
          box.widthMm,
          labelFace.face,
          labelFace.sizePt,
          metrics,
        )
      : [];
    let row = rows[rows.length - 1];
    const wouldBe = row
      ? roundSizeMm(row.widthMm + preset.boxGapXMm + box.widthMm)
      : 0;
    // A row always accepts its first box however wide: a mount wider than the page is an oversize
    // piece (#765), and it belongs on the page overhanging rather than dropped.
    //
    // A **hand-made break** (#1214) closes the row in front of its box. It is a second reason to
    // start a row and never a reason not to: the row it opens is packed by the same width test as
    // any other, so one still wider than the page wraps exactly as it always did. And on a block's
    // first box there is no row to close, so a break there changes nothing.
    if (!row || box.rowBreakBefore || wouldBe > widthMm + FIT_EPSILON) {
      row = {
        boxes: [],
        boxHeightMm: 0,
        labelHeightMm: 0,
        labelGapMm: 0,
        widthMm: box.widthMm,
        heightMm: 0,
      };
      rows.push(row);
    } else {
      row.widthMm = wouldBe;
    }
    row.boxes.push({ box, labelLines });
    row.boxHeightMm = Math.max(row.boxHeightMm, box.heightMm);
    row.labelHeightMm = Math.max(
      row.labelHeightMm,
      roundSizeMm(labelLines.length * labelLineMm),
    );
  }
  for (const row of rows) {
    row.labelGapMm = row.labelHeightMm > 0 ? preset.labelGapMm : 0;
    row.heightMm = roundSizeMm(row.boxHeightMm + row.labelGapMm + row.labelHeightMm);
  }

  return {
    spec: block,
    heading,
    autoLeadMm,
    leadMm,
    trailingMm,
    alignMm: 0,
    rows,
    heightMm: roundSizeMm(
      leadMm +
        heading.costMm +
        rowsHeightMm(rows, preset.boxGapYMm) +
        trailingMm,
    ),
  };
}

/** What a run of rows costs, separated by the vertical box gap. */
function rowsHeightMm(
  rows: readonly { heightMm: number }[],
  gapYMm: number,
): number {
  if (rows.length === 0) return 0;
  const sum = rows.reduce((total, row) => total + row.heightMm, 0);
  return roundSizeMm(sum + gapYMm * (rows.length - 1));
}

/** How many of `rows` fit in `spaceMm` once the lead and the heading have taken theirs. */
function rowsThatFit(
  rows: readonly { heightMm: number }[],
  fixedMm: number,
  spaceMm: number,
  gapYMm: number,
): number {
  let used = fixedMm;
  let count = 0;
  for (const row of rows) {
    const next = roundSizeMm(used + (count ? gapYMm : 0) + row.heightMm);
    if (next > spaceMm + FIT_EPSILON) break;
    used = next;
    count += 1;
  }
  return count;
}

/** One horizontal band: the blocks that share it, each measured at the sub-width it was given. */
interface MeasuredBand<T extends AlbumBoxSpec> {
  blocks: MeasuredBlock<T>[];
  /** What each block in the band was measured at, and is placed at. */
  blockWidthMm: number;
  /** The issue heading over the band (#1509), or null. Set across the full content width, above every
   *  block of the band, and part of its height — which is what keeps it from being left alone at the
   *  foot of a sheet: it moves with the band under it. */
  prefix: IssuePrefix | null;
  /** The sheet of its issue's run this band opens on the page it is measured for (#1509) — set when
   *  the band's first block is a run's first there, whether or not the heading prints anything. */
  groupPart: number | null;
  heightMm: number;
}

/** An issue heading as a band prints it (#1509). */
interface IssuePrefix {
  heading: MeasuredHeading;
  /** Above it: the heading's space above, plus the first block's own correction. */
  leadMm: number;
}

/**
 * What the packer knows about the issue run it is in (#1509) — see {@link AlbumBlockGroup}.
 *
 * `headedOn` is the page carrying the run's heading, while that page is the one being filled: a block
 * of the run landing there needs no heading, and one landing anywhere else does.
 */
interface IssueRun {
  key: string;
  /** Sheets the run has been on so far, its cards in the binder included — the part the next sheet's
   *  heading is marked with, less one. */
  sheets: number;
  /** Printed sheets already counted, so a card holding two of the run's checklists counts once. */
  printed: Set<string>;
  headedOn: object | null;
}

/** The run a measurement is taken against: the run, and whether the page being filled carries its
 *  heading already. A copy, so a unit of several bands can be measured without touching the real one. */
interface RunView {
  key: string;
  sheets: number;
  onPage: boolean;
}

function runView(run: IssueRun | null, page: object): RunView | null {
  return run ? { key: run.key, sheets: run.sheets, onPage: run.headedOn === page } : null;
}

/** Whether a block takes part in issue runs at all: an entry does, a note and a free page do not —
 *  they are not issues, so they neither join a run nor end one. */
function isEntryBlock(block: AlbumBlockSpec): boolean {
  return (block.kind ?? "entry") === "entry";
}

/** The sheet of its run a band opened by `block` would print the issue heading for, or null when it
 *  prints none — the block is its own issue, or the run's heading is already on this page. */
function issuePart(block: AlbumBlockSpec, run: RunView | null): number | null {
  const group = block.group;
  if (!group || !isEntryBlock(block)) return null;
  if (run && run.key === group.key) return run.onPage ? null : run.sheets + 1;
  return (group.sheetsBefore ?? 0) + 1;
}

/** The run after a band opened by `block` is placed. An ungrouped entry ends the run; a note or a free
 *  page leaves it as it was. */
function runAfter(block: AlbumBlockSpec, run: RunView | null, part: number | null): RunView | null {
  if (!isEntryBlock(block)) return run;
  const group = block.group;
  if (!group) return null;
  if (part !== null) return { key: group.key, sheets: part, onPage: true };
  return run;
}

/** The issue heading a band prints for `block` at `part`, measured across the content width — or null
 *  for a heading with nothing to print. */
function measureIssuePrefix(
  block: AlbumBlockSpec,
  part: number,
  contentWidthMm: number,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
): IssuePrefix | null {
  const text = albumContinuationHeading(block.group?.heading ?? "", part);
  const heading = measureHeading(text, contentWidthMm, preset, metrics, "heading");
  if (!heading.lines.length) return null;
  return {
    heading,
    leadMm: Math.max(0, roundSizeMm(preset.headingSpaceAboveMm + (block.spaceBeforeMm ?? 0))),
  };
}

/** What an issue heading adds to the height of what it stands over. */
function prefixMm(prefix: IssuePrefix | null): number {
  return prefix ? roundSizeMm(prefix.leadMm + prefix.heading.costMm) : 0;
}

/**
 * How many of the blocks starting at `from` may share one band, and the band that results.
 *
 * ## This is not a page divided into columns
 *
 * The distinction is the whole reason this function exists, and it is easy to get wrong because
 * AlbumEasy's `PAGE_COLUMN_START` looks exactly like a column mode. It is not one. The collector's
 * sources hold **35** active column regions; every one is closed by exactly one `PAGE_COLUMN_NEXT`
 * and one `PAGE_COLUMN_STOP` — always a pair, never three — and `PL-1933.txt` opens **six of them on
 * a single page**. What he is doing is putting two short checklists side by side, several times down
 * a page, and running full width everywhere else.
 *
 * So a band is local. Blocks pair when they are narrow enough to; a block that is not simply takes
 * the next band on its own. **Nothing ever overflows sideways** and no block continues into a
 * neighbour — which is also why the vertical rule stays as simple as it is.
 *
 * The widest pairing is tried first and the band splits its width evenly, which is what
 * `PAGE_COLUMN_START(50 …)` does. A block only joins if its **natural width** — its boxes on one
 * line — fits the share it would get: a block that would have to wrap to be paired is a block the
 * pairing has made worse.
 *
 * **Blocks pair only within one issue run** (#1509). An issue heading is set across the whole band,
 * so a block of another issue beside a run's checklist would sit under a heading that is not its own
 * — his `DA.txt:987` sets the issue's `STAMP_H1` across the page and pairs its two watermarks under
 * it in a `PAGE_COLUMN_START`, three times over, and never a stranger.
 */
function measureBand<T extends AlbumBoxSpec>(
  blocks: readonly AlbumBlockSpec<T>[],
  from: number,
  preset: AlbumRenderPreset,
  contentWidthMm: number,
  metrics: AlbumTextMetrics,
  run: RunView | null = null,
): MeasuredBand<T> {
  const cap = Math.max(1, Math.round(preset.blocksPerBand));
  const groupKey = (block: AlbumBlockSpec) => (isEntryBlock(block) ? (block.group?.key ?? null) : null);
  // Only an unbroken run of live blocks can share a band: a printed sheet is a page boundary. So is
  // a **forced break** (#769) — a band is one horizontal slice of one page, so pairing a block that
  // has been told to start a sheet of its own with the block above it would quietly overrule the
  // collector rather than the packer. And a block told to **start its own band** (#1421) ends the run
  // the same way, one level down: it opens the next band, where it may pair with what follows it.
  let available = 0;
  while (
    available < cap &&
    from + available < blocks.length &&
    !blocks[from + available].printedPageIds?.length &&
    // A free page (#1429) is a sheet of its own and shares a band with nothing.
    blocks[from + available].kind !== "page" &&
    (available === 0 ||
      (blocks[from + available].breakBefore !== "always" &&
        !blocks[from + available].bandBreakBefore &&
        groupKey(blocks[from + available]) === groupKey(blocks[from])))
  ) {
    available += 1;
  }

  const part = issuePart(blocks[from], run);
  const prefix =
    part === null ? null : measureIssuePrefix(blocks[from], part, contentWidthMm, preset, metrics);

  for (let n = available; n > 1; n -= 1) {
    const widthMm = roundSizeMm(
      (contentWidthMm - preset.blockGapMm * (n - 1)) / n,
    );
    const slice = blocks.slice(from, from + n);
    const fits = slice.every(
      (block) =>
        naturalBlockWidthMm(block, preset.boxGapXMm) <= widthMm + FIT_EPSILON,
    );
    if (!fits) continue;
    const measured = alignBandMounts(
      slice.map((block, i) =>
        measureBlock(block, widthMm, preset, metrics, prefix ? (i === 0 ? "first" : "beside") : "none"),
      ),
      preset,
    );
    return {
      blocks: measured,
      blockWidthMm: widthMm,
      prefix,
      groupPart: part,
      heightMm: roundSizeMm(
        prefixMm(prefix) +
          measured.reduce((tallest, block) => Math.max(tallest, block.heightMm), 0),
      ),
    };
  }

  return soloBand(blocks[from], contentWidthMm, preset, metrics, prefix, part);
}

/** One block on a band of its own, under the issue heading the band prints (#1509), if any. */
function soloBand<T extends AlbumBoxSpec>(
  block: AlbumBlockSpec<T>,
  contentWidthMm: number,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
  prefix: IssuePrefix | null,
  part: number | null,
): MeasuredBand<T> {
  const only = measureBlock(block, contentWidthMm, preset, metrics, prefix ? "first" : "none");
  return {
    blocks: [only],
    blockWidthMm: contentWidthMm,
    prefix,
    groupPart: part,
    heightMm: roundSizeMm(prefixMm(prefix) + only.heightMm),
  };
}

/**
 * The bands that must land on one page together: one band, plus every band after it whose first
 * block asks not to be separated from what is above it (#769).
 *
 * This is what makes *a forced no break* expressible in a single-pass packer at all. The packer
 * decides page by page and never moves what it has already placed, so `avoid` cannot be a rule that
 * pulls the previous block forward after the fact — it has to make the **unit that moves whole**
 * bigger before anything is placed. That is also why it composes with everything else for free: a
 * unit of one band is the ordinary page, and every rule below it — moves whole, unpairs rather than
 * making a page worse, splits only when taller than a sheet — is written against a band and still is.
 *
 * The run stops at a **printed sheet**, which is a page boundary nothing may be kept together across,
 * and at a **forced break**, which is the collector saying the opposite in the same breath.
 *
 * Each band is measured against the issue run as the bands before it in the unit leave it (#1509): the
 * first band of a run on this page carries the run's heading, and the ones after it do not.
 */
function keepTogether<T extends AlbumBoxSpec>(
  blocks: readonly AlbumBlockSpec<T>[],
  from: number,
  preset: AlbumRenderPreset,
  contentWidthMm: number,
  metrics: AlbumTextMetrics,
  run: RunView | null = null,
): MeasuredBand<T>[] {
  const unit: MeasuredBand<T>[] = [];
  let at = from;
  let view = run;
  for (;;) {
    const band = measureBand(blocks, at, preset, contentWidthMm, metrics, view);
    unit.push(band);
    view = runAfter(blocks[at], view, band.groupPart);
    at += band.blocks.length;
    const next = blocks[at];
    if (
      !next ||
      next.kind === "page" ||
      next.breakBefore !== "avoid" ||
      (next.printedPageIds?.length ?? 0) > 0
    ) {
      return unit;
    }
  }
}

/** A page being filled. */
interface OpenPage<T extends AlbumBoxSpec> {
  chapterKey: string;
  content: AlbumRect;
  chapter: AlbumPlacedText | null;
  headings: AlbumPlacedText[];
  boxes: AlbumPlacedBox<T>[];
  blocks: AlbumPlacedBlock[];
  /** How far down the page the pen has reached. */
  penMm: number;
  /** Where each band placed on this page begins in {@link headings} and {@link boxes}, in order —
   *  what the vertical placement moves (#1419). A band is one horizontal slice, so the blocks sharing
   *  it move together and stay lined up (#779). */
  bands: { headingStart: number; boxStart: number }[];
  /** The override of the block that opened the page, once one has; `undefined` until then. */
  opener: AlbumVerticalPlacement | null | undefined;
}

/**
 * What a placement does on a sheet of `bandCount` bands (#1419). With a single band there is no gap
 * between series to share anything into, so `justify` is `top` and `center-justify` is `center` —
 * the space above and below is then the only space, and it is already equal. An empty sheet has
 * nothing to place and reads as `top`.
 */
export function albumEffectivePlacement(
  placement: AlbumVerticalPlacement,
  bandCount: number,
): AlbumVerticalPlacement {
  if (bandCount === 0) return "top";
  if (bandCount > 1) return placement;
  if (placement === "justify") return "top";
  if (placement === "center-justify") return "center";
  return placement;
}

/**
 * How far down each band of a sheet moves, given the space left under the last of them (#1419).
 *
 * **Only the leftover moves.** The sheet was packed first, from the top, exactly as it always was;
 * this spends what was left at its foot. So no placement can push a block onto another sheet, and
 * the four are four drawings of one plan. What each does with `leftoverMm` over `n` bands:
 *
 * - `top` — nothing: the leftover stays at the foot, as on every page before #1419;
 * - `center` — every band moves by half of it;
 * - `justify` — band `k` moves by `k / (n − 1)` of it, so the first stays at the top, the last ends at
 *   the foot, and each gap between two bands grows by the same share;
 * - `center-justify` — band `k` moves by `(k + 1) / (n + 1)` of it, so the space above the first,
 *   each gap between two and the space below the last all grow by the same share.
 *
 * "At the top" means where `top` puts it — a block's own lead is part of its height wherever it lands
 * (ADR-0045 §7) and is not collapsed here either. Offsets are rounded to the tenth the whole plan is
 * rounded to, so two shares can differ by that tenth.
 */
export function albumBandOffsetsMm(
  placement: AlbumVerticalPlacement,
  bandCount: number,
  leftoverMm: number,
): number[] {
  const effective = albumEffectivePlacement(placement, bandCount);
  const spare = Math.max(0, leftoverMm);
  return Array.from({ length: bandCount }, (_, k) => {
    switch (effective) {
      case "top":
        return 0;
      case "center":
        return roundSizeMm(spare / 2);
      case "justify":
        return roundSizeMm((spare * k) / (bandCount - 1));
      case "center-justify":
        return roundSizeMm((spare * (k + 1)) / (bandCount + 1));
    }
  });
}

/**
 * Turn an album's chapters into pages.
 *
 * The whole rule, in order:
 *
 * - A **chapter starts a page** and prints its heading once, across the full content width, at the
 *   head of that page — unless a printed card already carries it (#1498).
 * - Blocks stack down the page in **bands**. Consecutive blocks share a band when they are narrow
 *   enough and the template allows it (see {@link measureBand}); one block per band is the ordinary
 *   case.
 * - A band that does not fit in what is left of the page moves **whole** to the next page. A paired
 *   band that will not fit even an empty page is **unpaired** first and its blocks tried singly, so
 *   pairing never makes a page worse.
 * - Only a single block **taller than an entire empty page** is split, at a row boundary; every page
 *   of it after the first is marked a continuation.
 * - The exception is **a chapter's first page with nothing under its year yet** (#1497): a block that
 *   does not fit there in full starts there anyway, split like one too tall for a page, as long as
 *   its heading and first row fit. Otherwise the year stays alone on its sheet. A keep-together unit
 *   still moves whole off it when a full page can hold it.
 * - A block already on **printed sheets** (#778) is not planned at all. The plan closes whatever page
 *   it was filling, files those sheets in its place, and resumes on fresh paper — it steps over them
 *   rather than routing content around them, because they are in a binder and nothing the planner
 *   decides can change what is on them. Several blocks naming one sheet are one sheet, and a sheet
 *   is filed **once**, where its first block puts it, however the entries have since been reordered.
 *
 * Total and deterministic: an album with no chapters plans no pages.
 */
export function planAlbumPages<T extends AlbumBoxSpec>(
  chapters: readonly AlbumChapterSpec<T>[],
  preset: AlbumRenderPreset,
  albumTitle: string,
  metrics: AlbumTextMetrics,
): AlbumPlan<T> {
  const frame = pageFrame(preset, albumTitle, metrics);
  const pages: AlbumPlannedPage<T>[] = [];
  /** Printed sheets already filed, by id — see the note where they are emitted. */
  const filed = new Map<
    string,
    Extract<AlbumPlannedPage<T>, { kind: "printed" }>
  >();

  /**
   * What an **ordinary empty page** holds — the figure "taller than an entire page" is measured
   * against.
   *
   * Not `page.content.heightMm`, which is the page being filled. On a chapter's first page those
   * two differ by the year heading, and using the wrong one splits a block that would have fitted
   * the next sheet whole: a 252 mm checklist met a chapter page with 235 mm under its heading and
   * was broken across two cards, marked *Continued*, on a template whose ordinary page holds
   * 260 mm. The rule is "a block moves whole; only a block taller than an entire page is split"
   * (ADR-0045 §7), and an entire page is this.
   *
   * #1497 has since reversed the outcome on that one page — the collector wants the series started
   * under the year rather than the year left alone — but as a rule of its own (`underYear` below),
   * not by measuring against the wrong page again: "taller than an entire page" still means this.
   */
  const fullContentHeightMm = pageContent(frame, 0).heightMm;

  const emit = (page: OpenPage<T>): void => {
    // A page nothing landed on is not a page. It happens when a chapter's blocks are all on printed
    // sheets: the chapter opened a page, the sheets were emitted, and nothing was left for it.
    if (page.boxes.length === 0 && page.headings.length === 0 && !page.chapter)
      return;
    const placement = placeContent(page, preset);
    pages.push({
      kind: "live",
      chapterKey: page.chapterKey,
      title: frame.title,
      chapter: page.chapter,
      headings: page.headings,
      boxes: page.boxes,
      blocks: page.blocks,
      footer: frame.footer,
      content: page.content,
      placement,
    });
  };

  const freshPage = (chapterKey: string, offsetMm = 0): OpenPage<T> => {
    const content = pageContent(frame, offsetMm);
    return {
      chapterKey,
      content,
      chapter: null,
      headings: [],
      boxes: [],
      blocks: [],
      penMm: content.yMm,
      bands: [],
      opener: undefined,
    };
  };

  for (const chapter of chapters) {
    const firstPageOfChapter = pages.length;
    // A chapter opens a page and prints its heading at the head of it — unless a **printed card
    // already carries that heading** (#778, #1498), in which case the plan must not print a second
    // one. Emitting the year on a live sheet here would put a blank card headed 1938 in front of the
    // printed card headed 1938, which is what an album with every chapter printed would otherwise be a
    // whole run of.
    //
    // The question is the card, not the block: #778 asked whether the chapter's first block was on
    // paper, and a year standing alone on its sheet ahead of that block (#768's shape) then reached
    // no card at all — the series under it was printed, the year's sheet was dropped from the plan,
    // and nothing in the binder said 1938. Now that sheet stays live until it is itself printed, and
    // once it is, it is filed here, at the head of its chapter, as the card that carries the year.
    const headingOnPaper = !!chapter.headingOnPaper || !!chapter.headingCardId;
    if (chapter.headingCardId && !filed.has(chapter.headingCardId)) {
      const sheet: Extract<AlbumPlannedPage<T>, { kind: "printed" }> = {
        kind: "printed",
        printedPageId: chapter.headingCardId,
        chapterKey: chapter.key,
        entryIds: [],
      };
      pages.push(sheet);
      filed.set(chapter.headingCardId, sheet);
    }
    const chapterFace = albumRoleFace(preset, "chapter");
    const chapterLines = headingOnPaper
      ? []
      : wrapAlbumText(
          chapter.heading,
          frame.contentW,
          chapterFace.face,
          chapterFace.sizePt,
          metrics,
        );
    const chapterTextMm = roundSizeMm(
      chapterLines.length *
        metrics.lineHeightMm(chapterFace.face, chapterFace.sizePt),
    );
    const chapterBandMm = chapterLines.length
      ? roundSizeMm(
          preset.chapterSpaceAboveMm +
            chapterTextMm +
            preset.chapterSpaceBelowMm,
        )
      : 0;

    let page = freshPage(chapter.key, chapterBandMm);
    if (chapterLines.length) {
      page.chapter = {
        role: "chapter",
        lines: chapterLines,
        xMm: frame.contentX,
        yMm: roundSizeMm(frame.contentTop + preset.chapterSpaceAboveMm),
        widthMm: frame.contentW,
        heightMm: chapterTextMm,
      };
    }

    let i = 0;
    // The issue run the chapter is in (#1509). A run is consecutive checklists of one issue, and one
    // issue is one year, so a chapter boundary ends any run.
    const runs: { current: IssueRun | null } = { current: null };
    const nextPage = (finished: OpenPage<T>): OpenPage<T> => {
      emit(finished);
      return freshPage(chapter.key);
    };

    while (i < chapter.blocks.length) {
      const block = chapter.blocks[i];

      // **A free page** (#1429) is a sheet of its own, laid out on paper of its own. It closes the
      // page being filled — but only if something is on it: a chapter's first page whose year heading
      // is still waiting for its first block is kept open, so a free page filed before a chapter's
      // first checklist comes *before* the year's first sheet rather than leaving the year alone on a
      // card in front of it. On paper already, it is stepped over like any printed sheet.
      if (block.kind === "page") {
        if (page.blocks.length > 0) {
          emit(page);
          page = freshPage(chapter.key);
        }
        const printedIds = block.printedPageIds;
        if (printedIds && printedIds.length > 0) {
          for (const id of printedIds) {
            const held = filed.get(id);
            if (held) {
              if (!held.entryIds.includes(block.entryId)) held.entryIds.push(block.entryId);
              continue;
            }
            const sheet: Extract<AlbumPlannedPage<T>, { kind: "printed" }> = {
              kind: "printed",
              printedPageId: id,
              chapterKey: chapter.key,
              entryIds: [block.entryId],
            };
            pages.push(sheet);
            filed.set(id, sheet);
          }
        } else if (block.free) {
          pages.push(placeFreePage<T>(block.entryId, block.free, chapter.key, frame, preset, metrics));
        }
        i += 1;
        continue;
      }

      const printedIds = block.printedPageIds;
      if (printedIds && printedIds.length > 0) {
        let opened = false;
        for (const id of printedIds) {
          // **A sheet is filed exactly once, where its first block puts it.** Two blocks of one card
          // are ordinarily adjacent, but entries can be reordered after printing and then they are
          // not — and a card that appeared twice in the sequence would be listed twice, drawn twice
          // and reprinted twice. There is no arrangement that makes a reordered printed sheet read
          // correctly; there is one that keeps it a single sheet.
          const held = filed.get(id);
          if (held) {
            if (!held.entryIds.includes(block.entryId))
              held.entryIds.push(block.entryId);
            continue;
          }
          if (!opened) {
            emit(page);
            opened = true;
          }
          const sheet: Extract<AlbumPlannedPage<T>, { kind: "printed" }> = {
            kind: "printed",
            printedPageId: id,
            chapterKey: chapter.key,
            entryIds: [block.entryId],
          };
          pages.push(sheet);
          filed.set(id, sheet);
        }
        if (opened) page = freshPage(chapter.key);
        // A checklist of an issue run on a card (#1509): the card is a sheet of the run, so the run's
        // next live sheet is marked as the one after it. An entry printed as its own issue ends the run.
        const group = block.group;
        if (isEntryBlock(block)) {
          if (!group) {
            runs.current = null;
          } else {
            if (runs.current?.key !== group.key) {
              runs.current = {
                key: group.key,
                sheets: group.sheetsBefore ?? 0,
                printed: new Set(),
                headedOn: null,
              };
            }
            for (const id of printedIds) {
              if (runs.current.printed.has(id)) continue;
              runs.current.printed.add(id);
              runs.current.sheets += 1;
            }
          }
        }
        i += 1;
        continue;
      }

      // **A forced break** (#769): this block starts a sheet of its own. Conditioned on the page
      // having a *block* on it rather than on the pen having moved, so a chapter's own year heading
      // does not count — forcing a break under it would leave the year alone on a card, which is
      // something the packer already does when it has to (#768) and never something to do on
      // purpose. It terminates for the same reason: after the break the fresh page holds no blocks,
      // so the condition is false and the loop cannot take this branch twice for one block.
      if (block.breakBefore === "always" && page.blocks.length > 0) {
        emit(page);
        page = freshPage(chapter.key);
        continue;
      }

      // **A forced *no* break** (#769) is the other half, and it is not a mirror image: it makes the
      // thing that moves whole bigger. A block asking not to be separated from what is above it joins
      // the unit the previous band is in, and the unit is placed, moved or given up on together.
      const unit = keepTogether(
        chapter.blocks,
        i,
        preset,
        page.content.widthMm,
        metrics,
        runView(runs.current, page),
      );
      const band = unit[0];
      const unitHeightMm = roundSizeMm(
        unit.reduce((total, b) => total + b.heightMm, 0),
      );
      const spaceMm = roundSizeMm(
        page.content.yMm + page.content.heightMm - page.penMm,
      );
      const atTop = page.penMm <= page.content.yMm + FIT_EPSILON;
      // Whether a fresh page would give this band more room than the one being filled. Two ways it
      // can: the page is partly used, or it is a chapter's first page and is therefore short by the
      // height of the year heading. The second is what makes this a condition rather than `!atTop`.
      //
      // It still terminates, and the reason is worth stating because moving to a fresh page is the
      // one branch that places nothing: a fresh page is full height with the pen at its top, so
      // `roomier` is false there, and every remaining branch places something.
      const roomier =
        !atTop || page.content.heightMm + FIT_EPSILON < fullContentHeightMm;
      // **The chapter's first page, with nothing under its year yet** (#1497). The one page that is
      // short by a heading, and so the one where "does not fit, so move it" costs a card exactly where
      // it is easiest not to: the year was left alone on its sheet and the series went to the next.
      // Here a series that does not fit in full starts under the year anyway and continues on the
      // sheets after it — also one that would have fitted a full page whole. Only when not even its
      // heading and first row fit does the year stay alone. Every other page moves a block whole, as
      // it always has: a page already holding something is not this one.
      const underYear = page.chapter !== null && page.blocks.length === 0;

      // The whole unit fits where the pen is: place every band of it.
      if (unitHeightMm <= spaceMm + FIT_EPSILON) {
        for (const held of unit) {
          placeBand(held, page, preset, metrics, runs);
          i += held.blocks.length;
        }
        continue;
      }
      // It fits an empty page, just not what is left of this one: move it whole. A unit of one band
      // is the ordinary case and this is the rule that has always been here; a longer unit is the
      // collector's *keep these together* being honoured — under the year too, where it outranks
      // #1497's rule (settled with the collector on 2026-09-30): a keep-together is something he
      // asked for on that block, and starting the first series under the year would part it from the
      // one that asked to stay with it.
      if (
        roomier &&
        unitHeightMm <= fullContentHeightMm + FIT_EPSILON &&
        (!underYear || unit.length > 1)
      ) {
        emit(page);
        page = freshPage(chapter.key);
        continue;
      }
      // A unit longer than one band that will not fit any page **cannot be kept together**, so the
      // preference is dropped and its first band is packed on its own — which is what the rest of
      // this loop then does. Giving up rather than looping is the point: `avoid` is a preference and
      // a run of them taller than a sheet has no arrangement that satisfies it.
      if (unit.length > 1) {
        if (band.heightMm <= spaceMm + FIT_EPSILON) {
          placeBand(band, page, preset, metrics, runs);
          i += band.blocks.length;
          continue;
        }
        if (roomier && !underYear) {
          emit(page);
          page = freshPage(chapter.key);
          continue;
        }
      }
      // Under the year, whether the block can **start** there: its lead, its heading and its first row
      // — under the issue heading it opens with, if it prints within its issue (#1509), which is what
      // keeps that heading from being left alone under the year. A block with no rows — a note, a
      // checklist with nothing gathered yet — has nothing to continue with, so it starts there only by
      // fitting whole, which it did not.
      const startsHere = (held: MeasuredBand<T>): boolean => {
        const measured = held.blocks[0];
        return (
          measured.rows.length > 0 &&
          rowsThatFit(
            measured.rows,
            roundSizeMm(
              prefixMm(held.prefix) +
                measured.leadMm +
                measured.heading.costMm +
                measured.alignMm,
            ),
            spaceMm,
            preset.boxGapYMm,
          ) > 0
        );
      };
      // Too tall even for an empty page. If it is a pairing, unpair it — pairing must never make a
      // page worse — and let the loop try the first block on its own, under the same issue heading.
      if (band.blocks.length > 1) {
        const solo = soloBand(
          block,
          page.content.widthMm,
          preset,
          metrics,
          band.prefix,
          band.groupPart,
        );
        if (solo.heightMm <= spaceMm + FIT_EPSILON) {
          placeBand(solo, page, preset, metrics, runs);
          i += 1;
          continue;
        }
        if (underYear ? !startsHere(solo) : roomier) {
          emit(page);
          page = freshPage(chapter.key);
          continue;
        }
        page = splitBlockAcrossPages(solo, page, preset, metrics, nextPage, runs);
        i += 1;
        continue;
      }
      if (underYear ? !startsHere(band) : roomier) {
        emit(page);
        page = freshPage(chapter.key);
        continue;
      }
      // One block, taller than a whole page with the pen at the top of one — or one that starts under
      // its chapter's year (#1497): it splits.
      page = splitBlockAcrossPages(band, page, preset, metrics, nextPage, runs);
      i += 1;
    }
    emit(page);
    // Every sheet this year group produced is in its chapter by area (#3262). A printed sheet is
    // filed once, by the first year group that names it, and so is in that one's.
    if (chapter.section !== undefined) {
      for (let at = firstPageOfChapter; at < pages.length; at += 1) {
        pages[at].section = chapter.section;
      }
    }
  }

  return { pages };
}

/**
 * A free text's lines (#1429): the collector's own line breaks kept, and each paragraph wrapped to the
 * element's width with the measurer every other text on the sheet is wrapped with.
 *
 * An empty paragraph is kept as an empty line — a blank line typed between two is space the collector
 * asked for — and a text that is blank altogether has no lines and reserves nothing, as a blank
 * template does (#766).
 */
export function wrapAlbumFreeText(
  text: string,
  widthMm: number,
  face: string,
  sizePt: number,
  metrics: AlbumTextMetrics,
): string[] {
  if (!text.trim()) return [];
  return text
    .split(/\r?\n/)
    .flatMap((paragraph) => {
      const lines = wrapAlbumText(paragraph, widthMm, face, sizePt, metrics);
      return lines.length ? lines : [""];
    });
}

/**
 * One free page as a sheet (#1429).
 *
 * The frame is the album's, and each of its three heads is the page's own choice: the running head
 * and the footer are the bands every other sheet reserves, placed where they are placed there, and the
 * chapter heading is set under the head exactly as a chapter's first sheet sets it. The **content
 * area** is what those leave — the rectangle an element is centred in — and it is the only thing
 * computed here that the collector did not state.
 *
 * The elements are where the collector put them. What the plan adds is only what he did not state
 * and cannot: a text's wrapped lines and its height, and a picture's height from its proportions.
 */
function placeFreePage<T extends AlbumBoxSpec>(
  id: string,
  spec: AlbumFreePageSpec,
  chapterKey: string,
  frame: PageFrame,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
): Extract<AlbumPlannedPage<T>, { kind: "live" }> {
  const title = spec.printTitle ? frame.title : null;
  let top = title ? frame.contentTop : preset.marginTopMm;

  let chapter: AlbumPlacedText | null = null;
  if (spec.printChapter) {
    const face = albumRoleFace(preset, "chapter");
    const lines = wrapAlbumText(spec.chapterHeading, frame.contentW, face.face, face.sizePt, metrics);
    if (lines.length) {
      const textMm = roundSizeMm(lines.length * metrics.lineHeightMm(face.face, face.sizePt));
      chapter = {
        role: "chapter",
        lines,
        xMm: frame.contentX,
        yMm: roundSizeMm(top + preset.chapterSpaceAboveMm),
        widthMm: frame.contentW,
        heightMm: textMm,
      };
      top = roundSizeMm(top + preset.chapterSpaceAboveMm + textMm + preset.chapterSpaceBelowMm);
    }
  }

  const footer = spec.printFooter ? frame.footer : null;
  const bottom = footer
    ? frame.contentBottom
    : roundSizeMm(preset.pageHeightMm - preset.marginBottomMm);

  const elements: AlbumPlacedFreeElement[] = spec.elements.map((el) => {
    if (el.kind === "picture") {
      return {
        kind: "picture",
        id: el.id,
        pictureId: el.pictureId,
        xMm: el.xMm,
        yMm: el.yMm,
        widthMm: el.widthMm,
        heightMm: roundSizeMm(el.widthMm * el.aspect),
      };
    }
    const face = albumRoleFace(preset, el.role);
    const lines = wrapAlbumFreeText(el.text, el.widthMm, face.face, el.sizePt, metrics);
    return {
      kind: "text",
      id: el.id,
      role: el.role,
      sizePt: el.sizePt,
      align: el.align,
      lines,
      xMm: el.xMm,
      yMm: el.yMm,
      widthMm: el.widthMm,
      heightMm: roundSizeMm(lines.length * metrics.lineHeightMm(face.face, el.sizePt)),
    };
  });

  return {
    kind: "live",
    chapterKey,
    title,
    chapter,
    headings: [],
    boxes: [],
    blocks: [
      {
        entryId: id,
        kind: "page",
        part: 1,
        heading: "",
        firstBoxIndex: 0,
        boxCount: 0,
      },
    ],
    footer,
    content: {
      xMm: frame.contentX,
      yMm: top,
      widthMm: frame.contentW,
      heightMm: roundSizeMm(bottom - top),
    },
    // Nothing on a free page is packed, so there is no leftover for a placement to spend: the
    // collector put everything where it is.
    placement: "top",
    free: { id, elements },
  };
}

/**
 * Place a block too tall for one page, a row at a time, marking every page after the first a
 * continuation.
 *
 * `nextPage` emits the page being filled and opens a fresh one; the caller owns that, because only
 * it knows the chapter. Returns the page the block finished on.
 *
 * If not even one row fits an empty page — a heading taller than the sheet, or one enormous mount —
 * the row is placed anyway and overhangs. Refusing to place it would be a plan that never terminates,
 * and a mount drawn off the paper is at least a visible, fixable mistake.
 *
 * A block printed **within its issue** (#1509) takes the issue heading with it onto every sheet after
 * the first, marked by the run's own sheet count — `[2]` over the run's second sheet — while its
 * sub-heading, if it has one, carries the block's own part. The two numbers differ as soon as the run
 * had a sheet before this block began, and that is the collector's choice (2026-09-30): each says
 * what it is a continuation of.
 */
function splitBlockAcrossPages<T extends AlbumBoxSpec>(
  band: MeasuredBand<T>,
  page: OpenPage<T>,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
  // Takes the page it has just filled. It must, rather than closing over the caller's variable: the
  // caller's `page` is the one this started on, and emitting that one on every turn of the loop
  // would publish the first page N times and lose the rest.
  nextPage: (finished: OpenPage<T>) => OpenPage<T>,
  runs: { current: IssueRun | null },
): OpenPage<T> {
  const measured = band.blocks[0];
  let current = page;
  let rowIndex = 0;
  let part = 1;

  for (;;) {
    // The heading this sheet actually prints, and therefore the heading this sheet is charged for.
    // Page one is the block's own; every page after it carries the part number, which can wrap to a
    // line the unmarked heading did not need. Measured here, when the page is made, so nothing is
    // circular: whether the block splits at all was decided before any marker existed.
    const heading =
      part === 1
        ? measured.heading
        : measureHeading(
            albumContinuationHeading(measured.spec.heading, part),
            current.content.widthMm,
            preset,
            metrics,
            blockRole(measured.spec),
          );
    // The issue heading over this sheet's share (#1509): the band's own on the first, and on every
    // sheet after it the run's next — measured, like the block's own, as the sheet is made.
    const groupPart =
      part === 1 ? band.groupPart : issuePart(measured.spec, runView(runs.current, current));
    const prefix =
      part === 1
        ? band.prefix
        : groupPart === null
          ? null
          : measureIssuePrefix(measured.spec, groupPart, current.content.widthMm, preset, metrics);
    // Under an issue heading a block has no lead of its own: the heading's space below separates
    // them, and its correction went above the heading.
    const leadMm = part === 1 || !prefix ? measured.leadMm : 0;
    const rest = measured.rows.slice(rowIndex);
    const fixedMm = roundSizeMm(prefixMm(prefix) + leadMm + heading.costMm);
    const spaceMm = roundSizeMm(
      current.content.yMm + current.content.heightMm - current.penMm,
    );
    const take = Math.max(
      1,
      rowsThatFit(rest, fixedMm, spaceMm, preset.boxGapYMm),
    );

    // Each sheet's share of a split block is a band of that sheet (#1419).
    openBand(current);
    const issueHeading = placeIssuePrefix(current, prefix, preset, metrics);
    enterRun(runs, measured.spec, groupPart, current);
    placeBlock(
      measured,
      heading,
      leadMm,
      rowIndex,
      Math.min(take, rest.length),
      part,
      current,
      preset,
      metrics,
      {
        xMm: current.content.xMm,
        widthMm: current.content.widthMm,
      },
      issuePlacement(measured.spec, issueHeading, runs),
    );
    rowIndex += Math.max(1, Math.min(take, rest.length));
    part += 1;
    if (rowIndex >= measured.rows.length) return current;
    current = nextPage(current);
  }
}

/**
 * Set an issue heading at the pen, across the content width, and advance the pen past it (#1509).
 * Returns the heading as printed, or null when there is none.
 */
function placeIssuePrefix<T extends AlbumBoxSpec>(
  page: OpenPage<T>,
  prefix: IssuePrefix | null,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
): string | null {
  if (!prefix) return null;
  const face = albumRoleFace(preset, "heading");
  page.penMm = roundSizeMm(page.penMm + prefix.leadMm);
  page.headings.push({
    role: "heading",
    lines: prefix.heading.lines,
    xMm: page.content.xMm,
    yMm: page.penMm,
    widthMm: page.content.widthMm,
    heightMm: roundSizeMm(prefix.heading.lines.length * metrics.lineHeightMm(face.face, face.sizePt)),
  });
  page.penMm = roundSizeMm(page.penMm + prefix.heading.costMm);
  return prefix.heading.lines.join(" ");
}

/** Move the packer's issue run on past a block being placed on `page` (#1509): an ungrouped entry ends
 *  it, a grouped one joins or opens it, and one opening the run's sheet here marks the page as carrying
 *  its heading. A note or a free page leaves it as it was. */
function enterRun<T extends AlbumBoxSpec>(
  runs: { current: IssueRun | null },
  spec: AlbumBlockSpec,
  part: number | null,
  page: OpenPage<T>,
): void {
  if (!isEntryBlock(spec)) return;
  const group = spec.group;
  if (!group) {
    runs.current = null;
    return;
  }
  if (!runs.current || runs.current.key !== group.key) {
    runs.current = {
      key: group.key,
      sheets: group.sheetsBefore ?? 0,
      printed: new Set(),
      headedOn: null,
    };
  }
  if (part !== null) {
    runs.current.sheets = part;
    runs.current.headedOn = page;
  }
}

/** What a placement records of its issue run (#1509). */
function issuePlacement(
  spec: AlbumBlockSpec,
  heading: string | null,
  runs: { current: IssueRun | null },
): { heading: string | null; part: number | null } {
  const grouped = isEntryBlock(spec) && !!spec.group && runs.current !== null;
  return { heading, part: grouped ? runs.current!.sheets : null };
}

/** Note that a band starts here, so the vertical placement can move it as one (#1419). */
function openBand<T extends AlbumBoxSpec>(page: OpenPage<T>): void {
  page.bands.push({
    headingStart: page.headings.length,
    boxStart: page.boxes.length,
  });
}

/**
 * Spend the space left at the foot of a finished sheet as its placement says (#1419), and return the
 * placement as it acted.
 *
 * Moves the checklist headings, the boxes and their labels, band by band. The running head, the
 * chapter heading and the footer are the frame, not the body, and are never touched — and nothing
 * here changes which block is on which sheet, which was settled before this runs.
 */
function placeContent<T extends AlbumBoxSpec>(
  page: OpenPage<T>,
  preset: AlbumRenderPreset,
): AlbumVerticalPlacement {
  const chosen = page.opener ?? preset.verticalPlacement;
  const leftoverMm = roundSizeMm(
    page.content.yMm + page.content.heightMm - page.penMm,
  );
  const offsets = albumBandOffsetsMm(chosen, page.bands.length, leftoverMm);
  page.bands.forEach((band, k) => {
    const offsetMm = offsets[k];
    if (!offsetMm) return;
    const next = page.bands[k + 1];
    const headingEnd = next?.headingStart ?? page.headings.length;
    const boxEnd = next?.boxStart ?? page.boxes.length;
    for (let h = band.headingStart; h < headingEnd; h += 1) {
      const heading = page.headings[h];
      heading.yMm = roundSizeMm(heading.yMm + offsetMm);
    }
    for (let b = band.boxStart; b < boxEnd; b += 1) {
      const box = page.boxes[b];
      box.yMm = roundSizeMm(box.yMm + offsetMm);
      if (box.label) box.label.yMm = roundSizeMm(box.label.yMm + offsetMm);
    }
  });
  return albumEffectivePlacement(chosen, page.bands.length);
}

/** Place a whole band at the pen, side by side, and advance the pen past the tallest of them — under
 *  the issue heading the band opens with, if it prints one (#1509). */
function placeBand<T extends AlbumBoxSpec>(
  band: MeasuredBand<T>,
  page: OpenPage<T>,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
  runs: { current: IssueRun | null },
): void {
  openBand(page);
  const bandTop = page.penMm;
  const issueHeading = placeIssuePrefix(page, band.prefix, preset, metrics);
  enterRun(runs, band.blocks[0].spec, band.groupPart, page);
  const top = page.penMm;
  for (let i = 0; i < band.blocks.length; i += 1) {
    // Every block in a band starts at the band's top, so two paired checklists read as one row of
    // the page rather than as two things that happen to be near each other.
    page.penMm = top;
    placeBlock(
      band.blocks[i],
      band.blocks[i].heading,
      band.blocks[i].leadMm,
      0,
      band.blocks[i].rows.length,
      1,
      page,
      preset,
      metrics,
      {
        xMm: roundSizeMm(
          page.content.xMm + i * (band.blockWidthMm + preset.blockGapMm),
        ),
        widthMm: band.blockWidthMm,
      },
      issuePlacement(band.blocks[i].spec, i === 0 ? issueHeading : null, runs),
    );
    if (i > 0) page.blocks[page.blocks.length - 1].beside = true;
  }
  page.penMm = roundSizeMm(bandTop + band.heightMm);
}

/** Place a block's lead, heading and `count` of its rows at the pen, in the given column of the
 *  page, advancing the pen. */
function placeBlock<T extends AlbumBoxSpec>(
  measured: MeasuredBlock<T>,
  /** The heading **this sheet** prints — the block's own on its first, the marked one after that. */
  heading: MeasuredHeading,
  /** The space above it on this sheet — the block's own, or none directly under an issue heading
   *  (#1509). */
  leadMm: number,
  fromRow: number,
  count: number,
  part: number,
  page: OpenPage<T>,
  preset: AlbumRenderPreset,
  metrics: AlbumTextMetrics,
  at: { xMm: number; widthMm: number },
  /** The issue heading printed over this block here and the run's sheet, or nulls (#1509). */
  issue: { heading: string | null; part: number | null } = { heading: null, part: null },
): void {
  // The block that opens a sheet decides how that sheet is placed (#1419).
  if (page.blocks.length === 0) page.opener = measured.spec.pagePlacement ?? null;
  page.penMm = roundSizeMm(page.penMm + leadMm);

  const role = blockRole(measured.spec);
  if (heading.lines.length) {
    const headingFace = albumRoleFace(preset, role);
    const textMm = roundSizeMm(
      heading.lines.length *
        metrics.lineHeightMm(headingFace.face, headingFace.sizePt),
    );
    page.headings.push({
      role,
      lines: heading.lines,
      xMm: at.xMm,
      yMm: page.penMm,
      widthMm: at.widthMm,
      heightMm: textMm,
    });
    page.penMm = roundSizeMm(page.penMm + heading.costMm);
  }
  // The band's alignment (#779) sits under the heading of the block's first sheet. Only a paired
  // block has any, and a paired block is placed whole.
  if (fromRow === 0) page.penMm = roundSizeMm(page.penMm + measured.alignMm);

  const firstBoxIndex = measured.rows
    .slice(0, fromRow)
    .reduce((total, row) => total + row.boxes.length, 0);
  let placed = 0;

  const labelFace = albumRoleFace(preset, "label");
  const labelLineMm = metrics.lineHeightMm(labelFace.face, labelFace.sizePt);

  for (let i = fromRow; i < fromRow + count; i += 1) {
    const row = measured.rows[i];
    // Rows are centred in the width the block was given, as `collage-layout.ts` centres them against
    // the widest row and as the collector's own pages are set.
    let x = roundSizeMm(at.xMm + (at.widthMm - row.widthMm) / 2);
    const above = preset.labelPosition === "above";
    const boxTop = above
      ? roundSizeMm(page.penMm + row.labelHeightMm + row.labelGapMm)
      : page.penMm;
    const labelTop = above
      ? page.penMm
      : roundSizeMm(page.penMm + row.boxHeightMm + row.labelGapMm);

    for (const { box, labelLines } of row.boxes) {
      page.boxes.push({
        box,
        entryId: measured.spec.entryId,
        xMm: x,
        // Mounts are centred in the row's band, so a definitive beside a souvenir sheet is not
        // stretched and does not sit on the sheet's baseline.
        yMm: roundSizeMm(boxTop + (row.boxHeightMm - box.heightMm) / 2),
        widthMm: box.widthMm,
        heightMm: box.heightMm,
        label: labelLines.length
          ? {
              role: "label",
              lines: labelLines,
              xMm: x,
              yMm: labelTop,
              widthMm: box.widthMm,
              heightMm: roundSizeMm(labelLines.length * labelLineMm),
            }
          : null,
      });
      x = roundSizeMm(x + box.widthMm + preset.boxGapXMm);
      placed += 1;
    }
    page.penMm = roundSizeMm(
      page.penMm +
        row.heightMm +
        (i + 1 < fromRow + count ? preset.boxGapYMm : 0),
    );
  }

  // The collector's extra space **after** the block, on the sheet the block actually ends on. A
  // split block charges it once, at the foot of its last card, rather than three times over — the
  // correction is *after this checklist*, and the gaps inside a split one are page edges.
  if (fromRow + count >= measured.rows.length) {
    page.penMm = roundSizeMm(page.penMm + measured.trailingMm);
  }

  page.blocks.push({
    entryId: measured.spec.entryId,
    kind: measured.spec.kind ?? "entry",
    part,
    heading: heading.lines.join(" "),
    ...(issue.heading !== null ? { groupHeading: issue.heading } : {}),
    ...(issue.part !== null ? { groupPart: issue.part } : {}),
    ...(measured.spec.printMode ? { printMode: measured.spec.printMode } : {}),
    firstBoxIndex,
    boxCount: placed,
    // Read off the page rather than off the packer's own branches: a block that got what it asked
    // for has the block it wanted to stay with above it on this sheet, so the sheet is not empty
    // under it. Every way the preference can be dropped — an unsatisfiable run, a chapter boundary,
    // a band unpaired — arrives here the same way.
    ...(measured.spec.breakBefore === "avoid" &&
    part === 1 &&
    page.blocks.length === 0
      ? { separated: true }
      : {}),
  });
}
