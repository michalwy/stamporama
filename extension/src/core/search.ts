// The instance's answer to a collection search (#529), mirrored by hand exactly as `capture.ts`
// mirrors the capture outcome and `decisions.ts` the matcher's — the extension is a separate build
// with no import path into the app.
//
// Three groups, because the collector's question has three shapes: *is this stamp in my catalog*,
// *which issue is it from*, and *which piece in hand is it*. The stamps group carries the answer the
// context menu was invoked for — `copies` is what "do I already own this" means once a catalog
// number has been resolved to a stamp.
//
// `url` is **finished** by the time the window sees a row: the instance answers a relative path and
// the origin is the one the profile authenticated against (`search-client.ts`), never one the answer
// could name.

/** A stamp's subtype (#340), or null for a base stamp. */
export interface SubtypeLabel {
  name: string;
  isDefault: boolean;
}

/**
 * One value of an axis — a condition, a certificate status, a format — said twice.
 *
 * `abbr` is what the chip reads and `name` what its hover says: an abbreviation is only a handle
 * for someone who already knows the dictionary, and this window is read against a listing written
 * in somebody else's words.
 */
export interface SearchAxisValue {
  abbr: string;
  name: string;
}

/** One catalog number as a chip, the area's primary catalog marked — the number the collector
 *  thinks in leads the row and is drawn louder than the rest (#357/#181). */
export interface SearchCatalogLabel {
  label: string;
  isPrimary: boolean;
}

/**
 * One collecting goal's say about a found stamp (#3131), **worded by the instance**: the status
 * decided there by the goal's own rules, and the sentences written there too — what is held, what
 * would be better, what certificate the goal asks for at the stamp's value. Nothing here judges a
 * copy or reads a threshold; the window lists and draws.
 */
export interface SearchGoal {
  goalName: string;
  /** `missing`, `below_line`, `without_certificate` or `fine`. A word this build does not know is
   *  not listed: a newer instance may say more than this window can place. */
  status: string;
  /** The status in words: *Missing*, *Held, looking for better*, … */
  headline: string;
  /** What is held and what would be better. */
  lines: string[];
  /** The goal's certificate requirement at the stamp's value; empty when it asks for none. */
  certificate: string[];
}

export interface SearchStamp {
  stampId: string;
  name: string | null;
  issuedYear: number | null;
  areaName: string | null;
  issueName: string | null;
  issueYear: number | null;
  catalogNumbers: SearchCatalogLabel[];
  /** The stamp's lead catalog photo (#137), or null. The bytes are fetched with the profile's own
   *  token from the collection-scoped thumb route — an `<img src>` cannot carry that header. */
  photoId: string | null;
  subtype: SubtypeLabel | null;
  hasVariants: boolean;
  isVariant: boolean;
  /** Copies held of this stamp exactly. Zero reads as *not held*, which is an answer. */
  copies: number;
  /** Copies held under its variant descendants — why an umbrella with pieces filed one level down
   *  does not read as *not held*. */
  variantCopies: number;
  /** What the collecting goals say about the stamp (#3131), one entry per goal that covers it.
   *  **Absent from an instance older than the goals**, empty when no goal covers the stamp — both
   *  read as *no goal rows*, and the window is then exactly what it was. */
  goals?: SearchGoal[] | null;
  url: string;
}

export interface SearchIssue {
  issueId: string;
  name: string | null;
  year: number | null;
  url: string;
}

export interface SearchCopy {
  itemId: string;
  itemNo: number;
  stampName: string | null;
  areaName: string | null;
  issueName: string | null;
  issueYear: number | null;
  catalogNumbers: SearchCatalogLabel[];
  /** The copy's own lead photo, or its stamp's catalog photo when it has none. */
  photoId: string | null;
  /** Null for a piece — a cover, a fragment — which has no condition (#2383). */
  condition: SearchAxisValue | null;
  /** Null is "no certificate", which the row leaves unsaid rather than chipping. */
  certificate: SearchAxisValue | null;
  /** Null is *single* — the format nothing is stored for, so there is nothing to draw. */
  format: SearchAxisValue | null;
  locationRef: string | null;
  /** What the copy is *for* (#99/#550): three independent flags, never one state — a duplicate kept
   *  in the collection until it sells is both in the collection and for sale. */
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  url: string;
}

export interface SearchAnswer {
  /** What the instance actually searched for — the window echoes it, so a trimmed query and the
   *  results below can never describe different texts. */
  query: string;
  stamps: SearchStamp[];
  issues: SearchIssue[];
  copies: SearchCopy[];
}

/** True when the answer holds nothing at all — the one state worth a sentence of its own, since an
 *  empty screen and a screen that has not been asked yet look identical otherwise. */
export function isEmptyAnswer(answer: SearchAnswer): boolean {
  return answer.stamps.length === 0 && answer.issues.length === 0 && answer.copies.length === 0;
}

/**
 * One row of the **goals** section (#3131): a stamp a collecting goal is still looking for — missing
 * from it, held below its line, or held without the certificate it asks for. The section is the
 * first thing in the window, so a goal's say is a row of its own rather than a chip hanging off a
 * stamp, and the stamp travels beside it because the row still has to say what it is about.
 *
 * A stamp in two goals that both look for it is two rows: two goals are two decisions.
 */
export interface GoalRow {
  stamp: SearchStamp;
  goal: SearchGoal;
}

/** The statuses a goal row is drawn for, most urgent first. *Fine* is not among them: a goal that
 *  is content with what is held has nothing to say at an auction. */
const GOAL_ROW_STATUSES = ["missing", "without_certificate", "below_line"] as const;

/** The stamp's goals as an instance may have sent them — none, from an older one. */
function goalsOf(stamp: SearchStamp): SearchGoal[] {
  return Array.isArray(stamp.goals) ? stamp.goals : [];
}

/** Every goal still looking for one of the matched stamps, missing first, each with its stamp. */
export function goalRows(stamps: readonly SearchStamp[]): GoalRow[] {
  const rank = (status: string) => (GOAL_ROW_STATUSES as readonly string[]).indexOf(status);
  return stamps
    .flatMap((stamp) => goalsOf(stamp).map((goal) => ({ stamp, goal })))
    .filter((row) => rank(row.goal.status) >= 0)
    .sort((a, b) => rank(a.goal.status) - rank(b.goal.status));
}

/**
 * The stamps left for the **Stamps** section: those no goal row above already leads with. A stamp
 * in the section above is not repeated under *Stamps*, which would make that section a highlight
 * rather than an answer.
 */
export function plainStamps(stamps: readonly SearchStamp[]): SearchStamp[] {
  const led = new Set(goalRows(stamps).map((row) => row.stamp.stampId));
  return stamps.filter((stamp) => !led.has(stamp.stampId));
}

/** What the goal row's chip says, by status — short; the row's lines spell it out. */
export const GOAL_STATUS_LABEL: Record<(typeof GOAL_ROW_STATUSES)[number], string> = {
  missing: "Missing",
  without_certificate: "No certificate",
  below_line: "Looking for better",
};

/** The chip's word for a row's status. */
export function goalStatusLabel(status: string): string {
  return (GOAL_STATUS_LABEL as Record<string, string>)[status] ?? status;
}

/** One disposition chip: the app's own label, and the token its colour is keyed off. */
export interface CopyDisposition {
  key: "inCollection" | "forSale" | "forTrade";
  label: string;
  token: "collection" | "sale" | "trade";
}

const COPY_DISPOSITIONS: readonly CopyDisposition[] = [
  { key: "inCollection", label: "In collection", token: "collection" },
  { key: "forSale", label: "For sale", token: "sale" },
  { key: "forTrade", label: "For trade", token: "trade" },
];

/**
 * What a copy is *for*, as chips (#550).
 *
 * The inventory row's own three flags, in the app's own order and wording (#99): a copy row here is
 * that row seen from an auction, and a second vocabulary for the same three ticks would make the two
 * screens disagree about what the collector already decided. All three can be true at once — they
 * are independent flags, not a state — so this returns a list rather than picking one.
 *
 * A copy with **none** of them set is silent, exactly as it is in the app. That is a copy whose
 * disposition has not been decided, and inventing a *No disposition* chip here would state something
 * the collector never said.
 */
export function copyDispositions(copy: SearchCopy): CopyDisposition[] {
  return COPY_DISPOSITIONS.filter((d) => copy[d.key]);
}

/**
 * How a stamp's holding reads. Two figures rather than one sum (#528): what is held *of this stamp*
 * and what is held of the variants under it are different facts, and adding them would claim copies
 * of a specific variant as copies of the umbrella.
 */
export function holdingLabel(stamp: SearchStamp): string {
  const own = stamp.copies === 1 ? "1 copy" : `${stamp.copies} copies`;
  if (stamp.variantCopies === 0) return stamp.copies === 0 ? "Not held" : own;
  const variants = `${stamp.variantCopies} under variants`;
  return stamp.copies === 0 ? variants : `${own} · ${variants}`;
}
