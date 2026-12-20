import {
  catalogValueEntry,
  catalogValueSubjectKey,
  type IntakeCatalogValue,
} from "./intake-catalog-value";
import type { ChecklistKind } from "./checklist-kind";
import type { FaultEntry } from "./fault-entry";
import { tagEntryKey, type TagEntry } from "./tag-entry";
import { unsettledRowStampId } from "./variant-price-cells";
import type { ValueModifier } from "./valuation";

/**
 * *Identify ticked tiles as the stamps of a checklist, in turn* (#1220, #1225) — the pure half.
 *
 * A card often holds a set: several, or all, of one checklist's stamps. #596 identifies a selection
 * as **one** stamp, which is the wrong answer for a set; walking each tile through the picker is
 * right but says the same thing — *this set, the next value* — once per stamp. So the collector
 * ticks the tiles in the order the set reads, picks the checklist once, and the tiles take its
 * stamps **in turn**. What remains is correcting the ones that skip a value.
 *
 * **The unit is a checklist, not an issue** (#1225). #1220 built the run on an issue's main stamps in
 * catalogue order, and both halves were wrong for how a collection is organised: an issue often has
 * several checklists (imperforate beside perforated, collected and so identified independently), and
 * a checklist's order is set by hand (#764). The checklist is what picks the right set, so there is
 * no *main stamps only* rule left to stand in for it.
 *
 * Everything that decides *which tile gets which stamp* and *which answer a copy is created with*
 * lives here, because both are read by two sides: the dialog draws them while the collector works,
 * and the write reads the very same resolution so the copy is what the screen said it would be.
 */

// ── The checklist ────────────────────────────────────────────────────────────────────────────────

/**
 * The checklist a run is built on, as the run reads it.
 *
 * `stampIds` **is the sequence**: every stamp the checklist holds, variants included, in the order
 * its own screen shows (#764's `sortOrder`, the stamp id behind it) — so a checklist whose order was
 * never dragged into shape reads in the order it was backfilled or appended in, exactly as it is
 * drawn there. There is never a separate order just for the run.
 *
 * `issues` are the issues it covers: its own issue, or — for a checklist that spans issues — every
 * issue one of its stamps is on. A tile can be corrected to any stamp of those.
 */
export interface RunChecklist {
  id: string;
  name: string;
  /** Standard or specialised (#1617) — a run built on a specialised one still works with the switch
   *  off, and its dialog says what it is. */
  kind: ChecklistKind;
  /** Null for a checklist that spans issues. */
  issueId: string | null;
  stampIds: string[];
  issues: { id: string; name: string | null; year: number | null; collectionAreaId: string }[];
}

// ── The choices ──────────────────────────────────────────────────────────────────────────────────

/** An issue member as the run reads it — the fields `StampNodeData` already carries. */
export interface RunMember {
  stampId: string;
  parentId: string | null;
  /** Effective `actsAsVariant` (ADR-0010 §3). */
  actsAsVariant: boolean;
  catalogNumbers: readonly { catalogVendorId: string; number: string }[];
}

/**
 * The members in the order the issue's tree draws them: each root, then its subtree, depth first,
 * keeping the order the members arrived in (the manual order, #549) within every sibling group.
 * A member whose parent is not in the issue is a root, as `buildStampTree` has it.
 */
export function treeOrder<T extends RunMember>(members: readonly T[]): T[] {
  const ids = new Set(members.map((m) => m.stampId));
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const m of members) {
    if (m.parentId && ids.has(m.parentId)) {
      const list = children.get(m.parentId) ?? [];
      list.push(m);
      children.set(m.parentId, list);
    } else {
      roots.push(m);
    }
  }
  const out: T[] = [];
  const walk = (node: T) => {
    out.push(node);
    for (const child of children.get(node.stampId) ?? []) walk(child);
  };
  for (const root of roots) walk(root);
  return out;
}

/** One row of the list a tile picks its stamp from. */
export interface RunRow<T extends RunMember> {
  node: T;
  /** Its ancestors drawn above it in the same part — the indentation the issues list gives it. */
  depth: number;
  /** A stamp drawn in *On the checklist* only because a stamp above it is there (#1584) — marked, so
   * the part never reads as holding more than the checklist does. False throughout *Other stamps*. */
  offChecklist: boolean;
}

/** The stamps a tile can be corrected to, in the order they are offered. */
export interface RunChoices<T extends RunMember> {
  /** The checklist's own stamps, in the sequence's order, each with everything under it (#1584). */
  onChecklist: RunRow<T>[];
  /** Every other stamp of the issues the checklist covers, one group per issue in the order given,
   * as that issue's tree draws them. `depth` counts only the ancestors drawn in the same group, so a
   * variant whose base is on the checklist is not indented under a row that is not there. */
  others: { issueId: string; nodes: RunRow<T>[] }[];
}

/**
 * **Correcting a tile still reaches any stamp** (#1225): a tile that turns out to be the perforated
 * one in an imperforate run must have somewhere to go. The checklist's stamps come first, because
 * they are what the tile most likely is; then the rest of each issue the checklist covers.
 *
 * **Both parts are trees, as everywhere else** (#1584). A checklist stamp heads its whole branch in
 * *On the checklist* — its variants with it, each marked `offChecklist` when the checklist does not
 * hold it itself — so a checklist of main stamps still shows every one's variants where they belong.
 * The branches stand in the sequence's order; a checklist stamp under another one is drawn in its
 * branch rather than again at the top. A variant on the checklist whose base is not stays at the top
 * of the part: the base is not on the checklist, and pulling it in would pull in its other variants.
 *
 * A stamp is offered once — a stamp on two covered issues stays in the first group it appears in —
 * and a sequence id no issue carries (a stamp still being read) is simply not offered yet.
 */
export function runChoices<T extends RunMember>(
  sequence: readonly string[],
  issues: readonly { issueId: string; members: readonly T[] }[]
): RunChoices<T> {
  const byId = new Map<string, T>();
  for (const issue of issues) {
    for (const m of issue.members) if (!byId.has(m.stampId)) byId.set(m.stampId, m);
  }
  const children = new Map<string, T[]>();
  for (const m of byId.values()) {
    if (!m.parentId || !byId.has(m.parentId)) continue;
    const list = children.get(m.parentId) ?? [];
    list.push(m);
    children.set(m.parentId, list);
  }
  const listed = new Set(sequence.filter((id) => byId.has(id)));
  /** True when a stamp above this one is on the checklist — its branch draws it. */
  const underListed = (node: T) => {
    const seen = new Set<string>([node.stampId]);
    let parentId = node.parentId;
    while (parentId && byId.has(parentId) && !seen.has(parentId)) {
      if (listed.has(parentId)) return true;
      seen.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    return false;
  };
  const offered = new Set<string>();
  const onChecklist: RunRow<T>[] = [];
  const walk = (node: T, depth: number) => {
    if (offered.has(node.stampId)) return;
    offered.add(node.stampId);
    onChecklist.push({ node, depth, offChecklist: !listed.has(node.stampId) });
    for (const child of children.get(node.stampId) ?? []) walk(child, depth + 1);
  };
  for (const id of sequence) {
    const node = byId.get(id);
    if (node && !underListed(node)) walk(node, 0);
  }
  const others = issues.map((issue) => {
    const rest = treeOrder(issue.members).filter((m) => !offered.has(m.stampId));
    for (const m of rest) offered.add(m.stampId);
    return { issueId: issue.issueId, nodes: withDepth(rest) };
  });
  return { onChecklist, others };
}

/** Each node with its depth among the nodes drawn beside it — only an ancestor that is itself drawn
 * indents a row. */
function withDepth<T extends RunMember>(drawn: readonly T[]): RunRow<T>[] {
  const shown = new Map(drawn.map((m) => [m.stampId, m]));
  return drawn.map((node) => {
    let depth = 0;
    let parentId = node.parentId;
    const seen = new Set<string>();
    while (parentId && shown.has(parentId) && !seen.has(parentId)) {
      seen.add(parentId);
      depth += 1;
      parentId = shown.get(parentId)?.parentId ?? null;
    }
    return { node, depth, offChecklist: false };
  });
}

/**
 * *Hide assigned* (#1579): the choices without the stamps **other tiles of the run** have taken, so a
 * long checklist assigned by hand shows only what is still left. The marks on taken stamps (#1523)
 * say the same thing while the switch is off, and duplicates stay possible that way.
 *
 * **The tile in hand's own stamp always stays**, even when another tile has it too — its current
 * answer is never hidden from it. **A taken stamp also stays while anything under it is still shown**
 * (#1584), so a variant never appears without its base and no row is re-indented. Both parts of the
 * list are filtered, and a group keeps its place when it is left empty, so the dialog can say *all
 * assigned* rather than drop the heading.
 *
 * `hidden` counts the stamps taken out — the *N* of *Hide assigned (N)* — and is the same whether or
 * not the switch is on, so the count can be read before turning it on.
 */
export function withoutAssigned<T extends RunMember>(
  choices: RunChoices<T>,
  assignments: readonly RunAssignment[],
  tileId: string
): { choices: RunChoices<T>; hidden: number } {
  const own = assignments.find((a) => a.tileId === tileId)?.stampId ?? null;
  const taken = new Set<string>();
  for (const a of assignments) {
    if (a.tileId !== tileId && a.stampId && a.stampId !== own) taken.add(a.stampId);
  }
  let hidden = 0;
  /** Walked bottom up, so a row knows whether anything in its branch is still drawn. */
  const keep = (rows: readonly RunRow<T>[]) => {
    const kept: RunRow<T>[] = [];
    let shownBelow = -1;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const holdsShown = shownBelow > row.depth;
      if (taken.has(row.node.stampId) && !holdsShown) {
        hidden += 1;
        continue;
      }
      kept.unshift(row);
      shownBelow = row.depth;
    }
    return kept;
  };
  const onChecklist = keep(choices.onChecklist);
  const others = choices.others.map((group) => ({
    issueId: group.issueId,
    nodes: keep(group.nodes),
  }));
  return { choices: { onChecklist, others }, hidden };
}

/**
 * The rows a fold leaves drawn (#1584): a folded row stays and everything under it goes. `isFolded`
 * is asked only about a row with something under it, and is handed the stamps of that branch.
 */
export function unfoldedRows<T extends RunMember>(
  rows: readonly RunRow<T>[],
  isFolded: (stampId: string, branch: readonly string[]) => boolean
): { row: RunRow<T>; hasBranch: boolean; folded: boolean }[] {
  const out: { row: RunRow<T>; hasBranch: boolean; folded: boolean }[] = [];
  let foldedAt: number | null = null;
  rows.forEach((row, i) => {
    if (foldedAt !== null && row.depth > foldedAt) return;
    foldedAt = null;
    const branch: string[] = [];
    for (let j = i + 1; j < rows.length && rows[j].depth > row.depth; j++) {
      branch.push(rows[j].node.stampId);
    }
    const folded = branch.length > 0 && isFolded(row.node.stampId, branch);
    if (folded) foldedAt = row.depth;
    out.push({ row, hasBranch: branch.length > 0, folded });
  });
  return out;
}

/**
 * Whether a branch is folded (#1584). Branches start open. A fold is remembered with the stamp the
 * tile in hand had when it was made, and **the branch holding the tile's current stamp opens** — unless
 * it was folded over that very stamp, which is the collector saying so.
 */
export function branchFolded(
  folds: ReadonlyMap<string, string | null>,
  stampId: string,
  branch: readonly string[],
  current: string | null
): boolean {
  if (!folds.has(stampId)) return false;
  return folds.get(stampId) === current || current === null || !branch.includes(current);
}

// ── Assigning ────────────────────────────────────────────────────────────────────────────────────

/** One tile of the run, as the dialog draws it and the write is handed it. */
export interface RunAssignment {
  tileId: string;
  /** Null while the tile has no stamp — the more-tiles-than-stamps case, or a cleared tile (#1523). */
  stampId: string | null;
  /** Whether the collector chose this tile's answer — a stamp, or none by clearing — rather than the
   * tile taking its turn. */
  corrected: boolean;
  /** Set on a run placed by the AI (#3411) for a tile whose stamp is the one its read put first —
   * the tile's start, not the collector's answer. Absent on every other run. */
  placed?: boolean;
}

/**
 * A tile's answer where the collector gave one: a stamp id, or **null for a tile cleared to be
 * assigned by hand** (#1523). Absence is the tile taking its turn.
 */
export type RunCorrections = ReadonlyMap<string, string | null>;

/**
 * Give each tile of the run its stamp: the first tile the first stamp of the sequence, the second
 * the second, and so on — **except where the collector has corrected one**, which keeps its answer.
 *
 * `tileIds` is the run in the order the tiles were **ticked**, with any taken out of it already gone:
 * the tiles still in the run take the stamps in turn, so taking out a stray piece ticked by mistake
 * moves the ones after it up rather than leaving a stamp unused. A correction does not cascade — the
 * tile after a corrected one keeps its own turn, and a slip that lands two tiles on one stamp is
 * shown rather than silently resolved (see {@link repeatedStamps}).
 *
 * **Fewer tiles than stamps** is the ordinary case (*several of the set*): the tiles take the first
 * stamps. **More tiles than stamps** leaves the extra ones with no stamp, and nothing is created
 * until each is given one or taken out ({@link runBlockers}).
 *
 * Re-derived rather than stored, so a stamp added to the checklist in the middle of the pass reaches
 * the tiles still taking their turn.
 */
export function assignInTurn(
  tileIds: readonly string[],
  sequence: readonly string[],
  corrections: RunCorrections = new Map(),
  placed: ReadonlyMap<string, string> | null = null
): RunAssignment[] {
  return tileIds.map((tileId, i) => {
    if (corrections.has(tileId))
      return { tileId, stampId: corrections.get(tileId) ?? null, corrected: true };
    // A run placed by the AI (#3411): a tile starts on the stamp its read put first, or with none —
    // never on its turn, which on a card of several sets is a guess the read has already beaten.
    if (placed) {
      const stampId = placed.get(tileId) ?? null;
      return stampId
        ? { tileId, stampId, corrected: false, placed: true }
        : { tileId, stampId: null, corrected: false };
    }
    return { tileId, stampId: sequence[i] ?? null, corrected: false };
  });
}

/**
 * How a run starts. **Placed by the AI** (#3411) when the read of at least one ticked tile puts a
 * stamp of this run first (`aiPlacements`, `ai-suggestions/run-placements.ts`); otherwise (#1526) **in turn only when the ticked
 * tiles are as many as the checklist's stamps** — the one case where the tiles are likely the whole set. Fewer or more is almost always
 * *several random stamps of it*, where every in-turn answer is wrong and was cleared by hand each
 * time (#1523), so such a run starts as after *Clear assignments*.
 *
 * `stampCount` is the run's own sequence — every stamp the checklist holds, variants included, as
 * #1225 defines it. Decided **once, on entering the step**: a tile taken out of the run, or a stamp
 * added to the checklist meanwhile, does not revisit it. A checklist with no stamps yet starts in
 * turn — there is nothing to clear, and the stamps added to it then reach the tiles in turn (#1220).
 */
export function runStart(
  tileCount: number,
  stampCount: number,
  aiPlaced = 0
): "ai" | "in-turn" | "unassigned" {
  // The AI's reads first (#3411): one tile its read places on this run is a better start than the
  // count can give — the order a card was ticked in says nothing about which value each tile is.
  if (aiPlaced > 0) return "ai";
  return stampCount === 0 || tileCount === stampCount ? "in-turn" : "unassigned";
}

/**
 * *Clear assignments* (#1523): every tile of the run without a stamp, to be assigned by hand. The
 * in-turn assignment is right for a whole set; for a few random stamps of one, every tile starts on a
 * wrong stamp and nothing shows which ones have been checked. A cleared tile is a correction to
 * *none*, so *Back to its turn* undoes it for one tile and dropping every correction (*Assign in
 * turn*) for the whole run — and a stamp added to the checklist meanwhile does not reach it.
 */
export function clearedAssignments(tileIds: readonly string[]): Map<string, string | null> {
  return new Map(tileIds.map((tileId) => [tileId, null]));
}

/**
 * Where the tile in hand goes after a stamp is picked for it (#1523): **the next tile with no stamp**,
 * after it in the run and then from the start, so assigning by hand is one click per tile. Null —
 * staying on the tile in hand — when every other tile has one. Read over the assignments *after* the
 * pick, so the picked tile is never the answer.
 */
export function nextWithoutStamp(
  assignments: readonly RunAssignment[],
  fromTileId: string
): string | null {
  const from = assignments.findIndex((a) => a.tileId === fromTileId);
  for (let step = 1; step <= assignments.length; step++) {
    const a = assignments[(from + step) % assignments.length];
    if (a.tileId !== fromTileId && !a.stampId) return a.tileId;
  }
  return null;
}

/** The stamps assigned to more than one tile. Allowed — duplicates are real — and shown, so a slip
 * is noticed before it becomes two copies of one value and none of its neighbour. */
export function repeatedStamps(assignments: readonly RunAssignment[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const a of assignments) {
    if (!a.stampId) continue;
    if (seen.has(a.stampId)) repeated.add(a.stampId);
    seen.add(a.stampId);
  }
  return repeated;
}

/**
 * The tiles on an **umbrella** — a stamp with variants of its own, at any depth — rather than on a
 * final variant (#1247). A run built on a checklist lands on umbrellas easily, since checklists hold
 * them, and a row on one looks exactly like a row on a variant.
 *
 * **A signal, never a block**: a copy of an umbrella is a legitimate unknown-variant copy (#130), and
 * sometimes the picture cannot tell the variant. What this changes is that the collector sees the
 * decision before *Identify* makes it. Re-derived from the assignments, so a correction onto a final
 * variant clears the tile at once and one onto an umbrella marks it.
 *
 * `isUmbrella` answers for a stamp id; a stamp not read yet answers false.
 */
export function tilesOnUmbrella(
  assignments: readonly RunAssignment[],
  isUmbrella: (stampId: string) => boolean
): Set<string> {
  return new Set(
    assignments.filter((a) => a.stampId != null && isUmbrella(a.stampId)).map((a) => a.tileId)
  );
}

/** The tiles that stop the pass: still in the run with no stamp. Empty is the only state in which
 * anything is created. */
export function runBlockers(assignments: readonly RunAssignment[]): string[] {
  return assignments.filter((a) => !a.stampId).map((a) => a.tileId);
}

// ── The copy details ─────────────────────────────────────────────────────────────────────────────

/**
 * What the condition step asks, in the shape a run answers it: once for all tiles, and per tile
 * where one differs. `""` is *none* for every optional field — no certificate, a single, no location
 * — exactly as the condition step's own fields read, so an override can say *this one has no
 * certificate* while the rest carry one.
 *
 * The ref rides with the location it is a place in, and the three disposition flags are one answer:
 * overriding either is overriding the whole of it, since half a place or half a disposition is not
 * something the collector decides separately.
 */
export interface RunCopyDetails {
  conditionId: string;
  certificateStatusId: string;
  formatId: string;
  /** Which lot, on an order with several (#586); ignored for a card that belongs to no order. */
  lotId: string;
  location: { locationId: string; locationRef: string };
  disposition: { inCollection: boolean; forSale: boolean; forTrade: boolean };
}

export type RunDetailField = keyof RunCopyDetails;

/** The fields in the order the step draws them. */
export const RUN_DETAIL_FIELDS: readonly RunDetailField[] = [
  "conditionId",
  "certificateStatusId",
  "formatId",
  "lotId",
  "location",
  "disposition",
];

/**
 * The fields that describe the piece itself (#1593). The tile's faults are asked straight after
 * them, as every copy form asks them — before the lot, the location and what the copy is for.
 */
export const RUN_PIECE_FIELDS: readonly RunDetailField[] = [
  "conditionId",
  "certificateStatusId",
  "formatId",
];

/** A tile's own answers: only the fields it overrides are present. */
export type RunCopyOverrides = Partial<RunCopyDetails>;

/**
 * What one tile's copy is created with: **its own value wherever it has one, the shared value
 * everywhere else.**
 *
 * An override is the tile's for good — the shared value changing afterwards does not reach it, which
 * is the whole reason it is stored as a value and not as a difference. Presence decides, never
 * content: an override to *no certificate* is `""`, and reading an empty value as *not overridden*
 * would put the run's certificate back on the one piece that was said to have none.
 */
export function resolveRunCopyDetails(
  shared: RunCopyDetails,
  overrides: RunCopyOverrides | null | undefined
): RunCopyDetails {
  const own = overrides ?? {};
  const pick = <K extends RunDetailField>(field: K): RunCopyDetails[K] =>
    own[field] !== undefined ? (own[field] as RunCopyDetails[K]) : shared[field];
  return {
    conditionId: pick("conditionId"),
    certificateStatusId: pick("certificateStatusId"),
    formatId: pick("formatId"),
    lotId: pick("lotId"),
    location: pick("location"),
    disposition: pick("disposition"),
  };
}

/** The fields a tile overrides, in drawing order — what its row says it holds of its own. */
export function overriddenFields(overrides: RunCopyOverrides | null | undefined): RunDetailField[] {
  if (!overrides) return [];
  return RUN_DETAIL_FIELDS.filter((field) => overrides[field] !== undefined);
}

// ── The write's input ─────────────────────────────────────────────────────────────────────────────

/** One tile of a run: the stamp it takes, and the copy details it holds of its own. */
export interface IssueRunTile {
  tileId: string;
  /** Null is a tile left without a stamp — refused, since no copy is created from one. */
  stampId: string | null;
  overrides?: RunCopyOverrides | null;
  /**
   * The copy's faults (#1558) — **always the tile's own**, never a shared answer: a fault belongs to
   * one piece. The copy dialog's chips, so a typed name becomes a fault; opened on the tile's marks.
   */
  faults?: readonly FaultEntry[] | null;
  /**
   * The copy's tags (#1599), **as decided**: the run's shared tags, with the ones the tile dropped
   * taken off and its own added ({@link runTileTags}). The copy dialog's chips, so a typed name
   * becomes a tag.
   */
  tags?: readonly TagEntry[] | null;
  /** A copy already held that this tile's copy replaces (#1937) — each row its own; absent is none. */
  replacesItemId?: string | null;
  /**
   * The copy's value modifier (#3215, the copy dialog's #2357) — **always the tile's own**, as its
   * faults are: a modifier is a catalogue exception read off one piece. Absent or null is none.
   */
  valueModifier?: ValueModifier | null;
}

/**
 * A tile's own tags in a run (#1599): the tags it **adds** to the run's shared ones, and the shared
 * ones it **drops** for itself. Kept as a difference rather than as the tile's whole list, so a shared
 * tag set after the tile was edited still reaches it.
 */
export interface RunTileOwnTags {
  add: readonly TagEntry[];
  drop: readonly string[];
}

/** The tags a run tile's copy is created with: the shared ones it did not drop, then its own. */
export function runTileTags(
  shared: readonly TagEntry[],
  own: RunTileOwnTags | null | undefined
): TagEntry[] {
  const drop = new Set(own?.drop ?? []);
  const out = shared.filter((t) => !drop.has(tagEntryKey(t)));
  for (const t of own?.add ?? []) {
    if (!out.some((o) => tagEntryKey(o) === tagEntryKey(t))) out.push(t);
  }
  return out;
}

/**
 * The difference a tile's tag field makes against the run's shared tags (#1599) — what it adds and
 * which shared ones it drops — when the collector edits the tile's own field, which shows its whole
 * list.
 */
export function ownTagsFrom(
  shared: readonly TagEntry[],
  tileTags: readonly TagEntry[]
): RunTileOwnTags {
  const sharedKeys = new Set(shared.map(tagEntryKey));
  const tileKeys = new Set(tileTags.map(tagEntryKey));
  return {
    add: tileTags.filter((t) => !sharedKeys.has(tagEntryKey(t))),
    drop: [...sharedKeys].filter((k) => !tileKeys.has(k)),
  };
}

/** Whether a tile's own tags still change anything against the shared ones — its row then says
 * *own tags*. A tag it adds that the run has since been given, or drops that the run no longer
 * has, changes nothing. */
export function hasOwnTags(
  shared: readonly TagEntry[],
  own: RunTileOwnTags | null | undefined
): boolean {
  if (!own) return false;
  const sharedKeys = new Set(shared.map(tagEntryKey));
  return (
    own.add.some((t) => !sharedKeys.has(tagEntryKey(t))) || own.drop.some((k) => sharedKeys.has(k))
  );
}

export interface IssueRunIdentification {
  /** The checklist the run is built on (#1225) — null for a run of **one stamp** (#3008). */
  checklistId: string | null;
  /**
   * The one stamp every tile is (#3008): several tiles identified as the same stamp, through the
   * run's own form so each copy can have its own details. Every tile's `stampId` must be it. Absent
   * on a run built on a checklist.
   */
  stampId?: string | null;
  /** The answers given once for every tile. */
  shared: RunCopyDetails;
  /** The run, in the order the tiles were ticked — the order the copies are created and numbered in. */
  tiles: readonly IssueRunTile[];
  /**
   * Whether a stamp of the run takes a tile's picture, and whose (#3212) — #1340's answer, given
   * **per stamp** since a run can hold several. A stamp left out is #149's auto-seed: its first
   * tile's front, and only when the stamp has no photo at all. Absent is every stamp left out.
   */
  stampPhotos?: readonly RunStampPhoto[] | null;
  /**
   * Two or more stamps the tiles **might be** (#1651, ADR-0065) — *Several possible variants…*
   * through the run (#3217). A run of one stamp only, and `stampId` is then the first of them: each
   * copy is given the set once it exists, as the condition step's write gives it. Absent, or fewer
   * than two, is no set.
   */
  candidateStampIds?: readonly string[] | null;
}

/**
 * {@link IssueRunIdentification.candidateStampIds} read off a JSON argument, which is no more trusted
 * than a form field: a list of stamp ids, or null for a value of any other shape.
 */
export function runCandidateStampIdsFrom(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((id) => typeof id === "string" && id !== "")
    ? (value as string[])
    : null;
}

// ── A repeat off the history (#757, #3217) ───────────────────────────────────────────────────────

/**
 * The answers of an identification being **repeated** (#757), as the run's *For all tiles* opens on
 * them (#3217) — the condition step's own `prefill`, field for field.
 */
export interface RunRepeat {
  conditionId: string;
  certificateStatusId: string;
  formatId: string;
  locationId: string;
  locationRef: string;
  disposition: RunCopyDetails["disposition"];
  lotId: string;
}

/** What a repeated answer is checked against: what this collection and this card still offer. */
export interface RunRepeatOffered {
  conditionIds: readonly string[];
  certificateStatusIds: readonly string[];
  /** The loose formats the run offers (#2401) — null while the dictionary is still being read, when a
   *  repeated format stands until it can be checked. */
  formatIds: readonly string[] | null;
  /** The locations a copy can be filed in. */
  locationIds: readonly string[];
  /** The card's open lots — empty where the lot is not asked. */
  lotIds: readonly string[];
}

/**
 * *For all tiles* as a repeat opens it (#757, #3217): the repeated identification's own answers in
 * place of the remembered ones, the way the condition step opens on them.
 *
 * **Every field is the repeat's, an empty one included** — a previous tile with no certificate is an
 * answer, and the remembered default must not put one on a copy asked to be the same as one without.
 * The format is among them, which is no reversal of #573: the collector pressed a row that named it.
 * An answer this collection no longer holds — a condition deleted mid-sitting, a lot since closed —
 * falls back as a remembered one does: to none, and the lot to the first one offered.
 */
export function runSharedFromRepeat(repeat: RunRepeat, offered: RunRepeatOffered): RunCopyDetails {
  const locationId = offered.locationIds.includes(repeat.locationId) ? repeat.locationId : "";
  return {
    conditionId: offered.conditionIds.includes(repeat.conditionId) ? repeat.conditionId : "",
    certificateStatusId: offered.certificateStatusIds.includes(repeat.certificateStatusId)
      ? repeat.certificateStatusId
      : "",
    formatId:
      offered.formatIds === null || offered.formatIds.includes(repeat.formatId)
        ? repeat.formatId
        : "",
    lotId:
      offered.lotIds.length === 0
        ? ""
        : offered.lotIds.includes(repeat.lotId)
          ? repeat.lotId
          : offered.lotIds[0],
    // A ref is a place within its location: without the location it names nothing.
    location: { locationId, locationRef: locationId ? repeat.locationRef : "" },
    disposition: { ...repeat.disposition },
  };
}

// ── A correction (#584, #3218) ───────────────────────────────────────────────────────────────────

/**
 * What a correction through the run re-answers on its copy (#584, #3218) — the correction's own
 * write, field for field (`TileReidentification` less a cover's stamps and franking, which a loose
 * stamp has none of). No lot, no faults, no tags, no value modifier and no *Replaces…*: *Identify
 * again* corrects what the copy is, and those are changed on the copy.
 */
export interface RunCorrection {
  stampId: string;
  /** The set the piece might be (#1651), or null — a correction without one drops a set. */
  candidateStampIds: string[] | null;
  /** Null where the row has none; the write refuses a loose stamp without one. */
  conditionId: string | null;
  certificateStatusId: string | null;
  locationId: string | null;
  locationRef: string | null;
  formatId: string | null;
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  /** The stamp's picture (#1340): the corrected tile for *yes*, null for *no*, absent for the
   *  auto-seed — the collector never answered. */
  stampPhotoTileId?: string | null;
}

/**
 * The run's one row as a correction (#584, #3218): the row's answers resolved as the run resolves
 * them — *For all tiles*, and the row's own where it has one — an empty answer being the collector
 * **clearing** it, since the screen opened on what the copy is.
 *
 * Null for anything but a run of one stamp over one tile: a correction re-answers one copy.
 */
export function runCorrectionOf(input: IssueRunIdentification): RunCorrection | null {
  if (input.checklistId !== null || !input.stampId || input.tiles.length !== 1) return null;
  const [tile] = input.tiles;
  if (tile.stampId !== input.stampId) return null;
  const details = resolveRunCopyDetails(input.shared, tile.overrides);
  const photo = (input.stampPhotos ?? []).find((p) => p.stampId === input.stampId);
  const candidates = input.candidateStampIds ?? [];
  return {
    stampId: input.stampId,
    candidateStampIds: candidates.length > 1 ? [...candidates] : null,
    conditionId: details.conditionId || null,
    certificateStatusId: details.certificateStatusId || null,
    locationId: details.location.locationId || null,
    locationRef: details.location.locationRef.trim() || null,
    formatId: details.formatId || null,
    inCollection: details.disposition.inCollection,
    forSale: details.disposition.forSale,
    forTrade: details.disposition.forTrade,
    ...(photo ? { stampPhotoTileId: photo.tileId } : {}),
  };
}

/**
 * {@link RunCorrection} as the fields `reidentifyTileAction` reads — the condition step's own form,
 * so a correction keeps its one write whichever screen gave the answers. A field left out is one the
 * action reads as empty: *no certificate*, *no location*, and for the picture *never answered*.
 */
export function runCorrectionFormFields(correction: RunCorrection): [string, string][] {
  const fields: [string, string][] = [["stampId", correction.stampId]];
  if (correction.candidateStampIds) {
    fields.push(["candidateStampIds", JSON.stringify(correction.candidateStampIds)]);
  }
  for (const key of ["conditionId", "certificateStatusId", "locationId", "locationRef", "formatId"] as const) {
    const value = correction[key];
    if (value) fields.push([key, value]);
  }
  for (const key of ["inCollection", "forSale", "forTrade"] as const) {
    fields.push([key, String(correction[key])]);
  }
  // Absent is the auto-seed, empty is *no*, a tile id is *yes, this tile's* (#1340).
  if (correction.stampPhotoTileId !== undefined) {
    fields.push(["stampPhotoTileId", correction.stampPhotoTileId ?? ""]);
  }
  return fields;
}

// ── The stamp's photo (#3212) ────────────────────────────────────────────────────────────────────

/** One stamp's answer to *use a tile's front as the stamp's photo* in a run (#3212). */
export interface RunStampPhoto {
  stampId: string;
  /**
   * A tile of the run identified as this stamp — its front becomes the stamp's main picture,
   * replacing the one it has — or null, which gives the stamp nothing even when it has no photo.
   */
  tileId: string | null;
}

/**
 * The tiles of a run whose front can become `stampId`'s photo, in the run's order (#3212): the tiles
 * identified as that stamp, as a single in the default format (#346 — a pair's or a block's picture
 * misrepresents the stamp), that have a front. A run tile carries one stamp, so #2370 never arises.
 */
export function runStampPhotoTiles(
  stampId: string,
  assignments: readonly RunAssignment[],
  resolved: readonly RunCopyDetails[],
  hasFront: (tileId: string) => boolean
): string[] {
  return assignments.flatMap((a, i) =>
    a.stampId === stampId && !resolved[i]?.formatId && hasFront(a.tileId) ? [a.tileId] : []
  );
}

/**
 * What the run sends as {@link IssueRunIdentification.stampPhotos} (#3212): the collector's own
 * answers, each for as long as it still stands.
 *
 * A stamp nobody touched is left out — the write's auto-seed *is* that default (`tile-stamp-photo`).
 * *Off* stands while the stamp is in the run. *On* stands while its tile is still one the stamp is
 * offered (`offeredTiles`, {@link runStampPhotoTiles}); a tile since taken out, given another stamp
 * or a format takes the answer with it, and the stamp is back to its default rather than sent to be
 * refused.
 */
export function runStampPhotoAnswers(
  choices: ReadonlyMap<string, { on: boolean; tileId: string }>,
  assignments: readonly RunAssignment[],
  offeredTiles: (stampId: string) => readonly string[]
): RunStampPhoto[] {
  const inRun = new Set(assignments.flatMap((a) => (a.stampId ? [a.stampId] : [])));
  const out: RunStampPhoto[] = [];
  for (const [stampId, choice] of choices) {
    if (!inRun.has(stampId)) continue;
    if (!choice.on) out.push({ stampId, tileId: null });
    else if (offeredTiles(stampId).includes(choice.tileId)) out.push({ stampId, tileId: choice.tileId });
  }
  return out;
}

/**
 * {@link IssueRunIdentification.stampPhotos} read off a JSON argument, which is no more trusted than
 * a form field: the well-formed entries, and nothing for a value of any other shape — a stamp with
 * no answer is the auto-seed, which is what an unreadable answer should fall back to.
 */
export function runStampPhotosFrom(value: unknown): RunStampPhoto[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): RunStampPhoto[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const { stampId, tileId } = entry as { stampId?: unknown; tileId?: unknown };
    if (typeof stampId !== "string" || !stampId) return [];
    if (tileId === null) return [{ stampId, tileId: null }];
    return typeof tileId === "string" && tileId ? [{ stampId, tileId }] : [];
  });
}

// ── Catalogue values ─────────────────────────────────────────────────────────────────────────────

/** One catalogue price a run can record: a stamp at a condition × certificate (#593's subject). */
export interface RunPriceSubject {
  /** `catalogValueSubjectKey` — what a typed value is kept under. */
  key: string;
  stampId: string;
  conditionId: string;
  certificateStatusId: string | null;
}

/**
 * One stamp under an umbrella, as the run prices it (#2161): every row of the umbrella's tree below
 * it, in tree order. `identified` is the grid's own — no variant children of its own, a row the
 * catalogue prices directly — and only those take a field; an umbrella further down is read for its
 * own recorded figure and otherwise rolls up.
 */
export interface RunUmbrellaVariant {
  stampId: string;
  identified: boolean;
}

/**
 * The tree under a stamp, or null when the stamp is not an umbrella. An umbrella whose tree is still
 * being read answers an empty list: no field yet, and not the umbrella's own field meanwhile.
 */
export type RunVariantsOf = (stampId: string) => readonly RunUmbrellaVariant[] | null;

/**
 * The rows of an umbrella's tree the run asks a price for (#2161), off the tree as the variant grid
 * reads it: every stamp below the umbrella, in tree order. The umbrella's own row is not one of them
 * — its figure follows from theirs — **unless it can also be the main type** (#3202): then its row is
 * the main type's price, asked first, and the *unsettled* row under it (#3214) is asked as well.
 */
export function runUmbrellaVariants(
  rows: readonly { stampId: string; identified: boolean; mainType?: boolean }[],
  umbrellaId: string
): RunUmbrellaVariant[] {
  return rows
    .filter((r) => r.stampId !== umbrellaId || r.mainType === true)
    .map((r) => ({ stampId: r.stampId, identified: r.identified }));
}

/**
 * Whether a variant slot is an umbrella's **unsettled** row (#3214). Its field is typed and saved
 * like a variant's, but an empty one is an answer — such a copy is worth the lowest of the others —
 * so it is never counted as a value still missing.
 */
export function isUnsettledSlot(slot: Pick<RunVariantSlot, "stampId">): boolean {
  return unsettledRowStampId(slot.stampId) !== null;
}

const noVariants: RunVariantsOf = () => null;

/**
 * The prices a run can record, once each, in the order of the run.
 *
 * **Keyed on stamp × condition × certificate, never on the tile** — a catalogue price is a fact about
 * the stamp in that condition, so two tiles of one stamp in one condition are one figure, typed on
 * either. A tile with no stamp yet, or no condition to record against, has nothing to price. The
 * format is deliberately not in the key: the figure is the single's, as in #593.
 *
 * **A tile on an umbrella prices its variants** (#2161): after the umbrella's own subject — read for
 * a figure recorded on it directly, never typed — comes every stamp of its tree in the same condition
 * and certificate, so the run's one read and one write reach them as they reach any other row.
 */
export function runPriceSubjects(
  assignments: readonly RunAssignment[],
  resolved: readonly RunCopyDetails[],
  variantsOf: RunVariantsOf = noVariants
): RunPriceSubject[] {
  const seen = new Set<string>();
  const out: RunPriceSubject[] = [];
  const add = (stampId: string, d: RunCopyDetails) => {
    const key = catalogValueSubjectKey(stampId, d.conditionId, d.certificateStatusId);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      key,
      stampId,
      conditionId: d.conditionId,
      certificateStatusId: d.certificateStatusId || null,
    });
  };
  for (const [i, a] of assignments.entries()) {
    const d = resolved[i];
    if (!a.stampId || !d?.conditionId) continue;
    add(a.stampId, d);
    for (const v of variantsOf(a.stampId) ?? []) add(v.stampId, d);
  }
  return out;
}

// ── Values on the run's rows ─────────────────────────────────────────────────────────────────────

/** Where one tile of the run records its catalogue value (#1229). */
export interface RunValueSlot {
  /** The subject — `catalogValueSubjectKey` — or null for a tile with no stamp or no condition yet,
   * which has nothing to record. */
  key: string | null;
  /** The index, in the run, of the tile whose row carries the editable field for `key`: this tile's
   * own index where it carries it, the first earlier tile sharing the subject where it does not. */
  entryIndex: number | null;
  /**
   * For the row an umbrella's values are typed on (#2161): one entry per stamp of its tree, in tree
   * order. Null on any other row — a stamp that is no umbrella, and a row sharing an earlier row's
   * umbrella, which is asked nothing twice.
   */
  variants: RunVariantSlot[] | null;
}

/** One stamp of an umbrella's tree on the umbrella's row (#2161). */
export interface RunVariantSlot {
  stampId: string;
  /** The variant's subject in the row's condition and certificate. */
  key: string;
  /** The index, in the run, of the row whose field this variant's price is typed in — this row's own
   * where it is the first to ask for it — or null for an umbrella further down the tree, which is
   * never typed into: it rolls up. */
  entryIndex: number | null;
}

/**
 * The run's catalogue values **on the run's own rows** (#1229), where #1223 had put them in a second
 * list of the same stamps above the run.
 *
 * A value is a fact about stamp × condition × certificate, never about a tile (#593), so of several
 * tiles sharing one **only the first in run order carries the field**; the others show its figure and
 * name the row it is typed on, and Tab never visits a figure twice. Rows follow the run, which is the
 * order the values are read in (#1225).
 *
 * Re-derived from the resolved details on every render, so **the field follows the combination**: a
 * tile whose condition or certificate is changed away from the tile above it gets a field of its own,
 * and one changed onto a subject an earlier tile already carries loses it.
 *
 * **A row on an umbrella asks for its variants' prices instead** (#2161), the single tile's rule
 * (#1337): its entry row carries a field per variant down the tree. The variants' subjects take part
 * in the same *first in run order* rule as the rows', so a variant is asked once however it comes up —
 * under two umbrellas of one tree, or under an umbrella and on a row of its own.
 */
export function runValueSlots(
  assignments: readonly RunAssignment[],
  resolved: readonly RunCopyDetails[],
  variantsOf: RunVariantsOf = noVariants
): RunValueSlot[] {
  const entries = new Map<string, number>();
  const entryOf = (key: string, i: number) => {
    const entryIndex = entries.get(key) ?? i;
    entries.set(key, entryIndex);
    return entryIndex;
  };
  return assignments.map((a, i) => {
    const d = resolved[i];
    if (!a.stampId || !d?.conditionId) return { key: null, entryIndex: null, variants: null };
    const key = catalogValueSubjectKey(a.stampId, d.conditionId, d.certificateStatusId);
    const entryIndex = entryOf(key, i);
    const tree = variantsOf(a.stampId);
    const variants =
      tree && entryIndex === i
        ? tree.map((v) => {
            const vkey = catalogValueSubjectKey(v.stampId, d.conditionId, d.certificateStatusId);
            return { stampId: v.stampId, key: vkey, entryIndex: v.identified ? entryOf(vkey, i) : null };
          })
        : null;
    return { key, entryIndex, variants };
  });
}

/**
 * The editable fields in run order — what Tab walks (#1223): a row's own field, or on an umbrella's
 * row its variants' fields down the tree and never the umbrella's (#2161). A field typed on an earlier
 * row is not visited again, and `hasField` leaves out a subject with nothing to record on (no primary
 * catalogue, or its read not in yet).
 */
export function runValueKeys(
  slots: readonly RunValueSlot[],
  hasField: (key: string) => boolean
): string[] {
  return slots.flatMap((slot, i) => runRowValueKeys(slot, i, hasField));
}

/** The editable fields one row of the run carries — `runValueKeys` for the row at `index` alone. */
export function runRowValueKeys(
  slot: RunValueSlot,
  index: number,
  hasField: (key: string) => boolean
): string[] {
  if (!slot.key || slot.entryIndex !== index) return [];
  if (slot.variants) {
    return slot.variants.flatMap((v) =>
      v.entryIndex === index && hasField(v.key) ? [v.key] : []
    );
  }
  return hasField(slot.key) ? [slot.key] : [];
}

/**
 * What Enter in a value field of the run does (#2540): **identify**, as clicking *Identify* would —
 * or first **ask**, when rows still have no value, since Enter can follow the last figure typed
 * where a click is a deliberate choice. With identifying not possible (a blocker, a tile without a
 * condition, a write in flight) **nothing**, as the disabled button does nothing.
 *
 * **A run of one row never asks** (#3216): the question is there so that a row is not overlooked,
 * and with one row the empty field is the one Enter was pressed in — a stamp with no price would
 * otherwise be asked about every time.
 */
export function runValueEnter(
  canConfirm: boolean,
  rowsMissing: number,
  rows: number
): "identify" | "ask" | "nothing" {
  if (!canConfirm) return "nothing";
  return rowsMissing > 0 && rows > 1 ? "ask" : "identify";
}

/**
 * Whether a row of the run has its × (#3216): the last row left has none — there is nothing to take
 * out of a run of one, and *Back* is what leaves it. The rule is the last row's, at any number of
 * tiles ticked: a run of four with three taken out has one row, and that row has no ×.
 */
export function canTakeOutOfRun(rows: number): boolean {
  return rows > 1;
}

/**
 * Whether a stamp picked for the ticked tiles opens the run (#3008, #3216) rather than the condition
 * step — at any number of tiles, one tile being a run with one row, and a correction (*Identify
 * again*, #3218) being that row filled from its copy. Only a piece already described as carrying
 * more than its stamp keeps the condition step, a correction of one included.
 */
export function tileIdentifiesThroughRun(chain: { carriedStamps: number }): boolean {
  return chain.carriedStamps === 0;
}

/**
 * Where *Back* on the run leads (#3236) — the screen the run was entered from.
 *
 * A stamp pressed on the tile dialog's *It could be* shortlist — an AI suggestion included, or the
 * parent offered in a candidate's place — skips the picker, so Back returns to that dialog rather
 * than to a picker the collector never saw. A run of one stamp entered otherwise goes back to the
 * stamp picker (#3008) — a repeat off the history too, which is retired on the way (#595) — and a
 * checklist's run to the checklist picker.
 */
export function runBackTarget(run: {
  oneStampId: string | undefined;
  fromTileDialog: boolean;
}): "tile-dialog" | "picker" | "issue-picker" {
  if (run.oneStampId === undefined) return "issue-picker";
  return run.fromTileDialog ? "tile-dialog" : "picker";
}

/**
 * The run's words that follow its number of rows (#3216) — one tile reads as one tile. `candidateSet`
 * names a set of possible stamps (#1651, #3217) — *Mi 123aI or 123bI* — in place of the one stamp.
 */
export function runWords(
  rows: number,
  stampLabel: string | null,
  candidateSet: string | null = null,
  correction = false
) {
  const one = rows === 1;
  const stamp = candidateSet ? `one of ${candidateSet}` : (stampLabel ?? "this stamp");
  // Which of a set a copy is stays open: it is settled on the copy, with *Identify variant*.
  const settled = candidateSet ? (one ? " Which one is settled later, on the copy." : " Which one is settled later, on each copy.") : "";
  const named = candidateSet ? stamp : (stampLabel ?? "the stamp");
  // A correction (#584, #3218) is one row, and creates nothing: every sentence that would promise a
  // copy says instead that the copy the tile already became is changed.
  if (correction) {
    return {
      oneStampTitle: `Identify the tile again as ${candidateSet ? stamp : (stampLabel ?? "one stamp")}`,
      sharedHeading: "For all tiles",
      oneStampIntro: `The tile is already a copy. Saving changes what that copy is — ${stamp} — and creates no new one.${settled}`,
      conditionMissing: "Choose a condition.",
      oneStampOutcome: `The copy is changed to ${named}. No new copy is created.`,
      checklistOutcome: "The copy is changed. No new copy is created.",
      confirmLabel: "Save the identification",
    };
  }
  return {
    /** The confirm button. */
    confirmLabel: `Identify ${rows} ${one ? "tile" : "tiles"}`,
    /** The dialog's title for a run of one stamp. */
    oneStampTitle: `Identify ${rows} ${one ? "tile" : "tiles"} as ${candidateSet ? stamp : (stampLabel ?? "one stamp")}`,
    /** The heading over the shared answers: no number for one tile. */
    sharedHeading: one ? "For all tiles" : `For all ${rows} tiles`,
    /** A run of one stamp, said above the shared answers. */
    oneStampIntro: one
      ? `The tile is ${stamp}.${settled} Give it its own details on the right where it differs.`
      : `Every tile is ${stamp}.${settled} Give a tile its own details on the right where it differs; a tile that is another stamp is taken out of the run (×) and identified on its own.`,
    /** The footer while a tile has no condition. */
    conditionMissing: one
      ? "Choose a condition."
      : "Choose a condition — for all tiles, or on each tile still without one.",
    /** What *Identify* is about to create, for a run of one stamp and for a checklist's. */
    oneStampOutcome: candidateSet
      ? one
        ? `1 copy will be created as ${stamp}, keeping the tile's pictures.`
        : `${rows} copies will be created, each as ${stamp} — one per tile, each keeping its own pictures.`
      : one
        ? `1 copy of ${stampLabel ?? "the stamp"} will be created, keeping the tile's pictures.`
        : `${rows} copies of ${stampLabel ?? "the stamp"} will be created — one per tile, each keeping its own pictures.`,
    checklistOutcome: one
      ? "1 copy will be created, keeping the tile's pictures."
      : `${rows} copies will be created — one per tile, each of its own stamp and keeping its own pictures.`,
  };
}

/**
 * Where *Go back* from the missing-values question puts the cursor (#2540): the first empty field of
 * the first row counted as missing, in run order — on an umbrella's row, its first empty variant. A
 * row whose fields are all filled is skipped, and null means there is no such field.
 */
export function firstMissingValueKey(
  slots: readonly RunValueSlot[],
  missingRows: readonly number[],
  hasField: (key: string) => boolean,
  amountOf: (key: string) => string
): string | null {
  for (const i of [...missingRows].sort((a, b) => a - b)) {
    const slot = slots[i];
    if (!slot) continue;
    // An empty unsettled price is not a missing value (#3214): the cursor does not go there.
    const optional = new Set((slot.variants ?? []).filter(isUnsettledSlot).map((v) => v.key));
    const empty = runRowValueKeys(slot, i, hasField).find(
      (key) => !optional.has(key) && amountOf(key).trim() === ""
    );
    if (empty) return empty;
  }
  return null;
}

/**
 * Where Tab goes from a value field of the run (#1223, on the rows since #1229): the next field, or
 * with Shift the previous one — and **off the last value, the confirm action**, never Cancel (#726's
 * bug, met again here because the footer draws Back before Identify). `keys` are the editable fields
 * in run order, so a shared row, which has none, is never stopped on. `null` leaves the key to the
 * browser: Shift+Tab off the first value, and Tab off the last while confirming is not possible and so
 * cannot hold focus.
 */
export function runValueTabTarget(
  keys: readonly string[],
  from: string,
  shift: boolean,
  canConfirm: boolean
): { key: string } | "confirm" | null {
  const index = keys.indexOf(from);
  if (index === -1) return null;
  const next = shift ? index - 1 : index + 1;
  if (next >= keys.length) return canConfirm ? "confirm" : null;
  return next < 0 ? null : { key: keys[next] };
}

/**
 * The prices to write before the copies are created: one row per subject whose field says something
 * new, judged by #593's own `catalogValueEntry` — blank, an untouched prefill (compared as a number),
 * a field still loading and a stamp with no primary catalogue all write nothing.
 *
 * `valueOf` answers what the field for a subject holds, or null where there is no field.
 */
export function changedRunPrices(
  subjects: readonly RunPriceSubject[],
  valueOf: (key: string) => IntakeCatalogValue | null
): Array<{
  stampId: string;
  conditionId: string;
  certificateStatusId: string | null;
  entries: Array<{ catalogNameId: string; amount: string }>;
}> {
  const out = [];
  for (const subject of subjects) {
    const value = valueOf(subject.key);
    const entry = value ? catalogValueEntry(value) : null;
    if (!entry) continue;
    out.push({
      stampId: subject.stampId,
      conditionId: subject.conditionId,
      certificateStatusId: subject.certificateStatusId,
      entries: [entry],
    });
  }
  return out;
}

// ── Reading the run's values (#2260) ─────────────────────────────────────────────────────────────

/** A price subject as the read is asked it — `RunPriceSubject` without its key. */
export interface RunReadSubject {
  stampId: string;
  conditionId: string;
  certificateStatusId: string | null;
}

/**
 * The subjects one read of the run answers: each subject asked, then — for one on an umbrella whose
 * tree is in `trees` — every stamp of that tree below it, in the same condition and certificate, the
 * expansion `runPriceSubjects` makes on the client. Asked once each. The server makes it from the
 * trees it has just read, so a run's umbrellas, their variants and every price field arrive in the
 * same answer rather than one tree after another, each starting a read of the whole run again.
 */
export function withUmbrellaVariants(
  subjects: readonly RunReadSubject[],
  trees: Readonly<Record<string, readonly { stampId: string }[]>>
): RunReadSubject[] {
  const seen = new Set<string>();
  const out: RunReadSubject[] = [];
  const add = (stampId: string, s: RunReadSubject) => {
    const key = catalogValueSubjectKey(stampId, s.conditionId, s.certificateStatusId ?? "");
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ stampId, conditionId: s.conditionId, certificateStatusId: s.certificateStatusId });
  };
  for (const s of subjects) {
    add(s.stampId, s);
    for (const row of trees[s.stampId] ?? []) if (row.stampId !== s.stampId) add(row.stampId, s);
  }
  return out;
}

/**
 * What the run window has read of its values (#2260), kept **across reads**: a change to the run asks
 * only for the subjects nobody has read yet, and every other row keeps its field — and what was
 * typed in it — while that read is out.
 *
 * `fresh` holds the subjects read since `generation` began; `refreshRunValues` starts a new one after
 * a save, so the whole run is read again in one go while the figures already on screen stay there,
 * marked as loading.
 */
export interface RunValuesCache<Tree, Row, Catalog> {
  generation: number;
  /** Each umbrella's tree, by the umbrella's stamp. */
  trees: ReadonlyMap<string, Tree>;
  /** What is on file, by subject key. */
  rows: ReadonlyMap<string, Row>;
  /** The catalogues those rows name, by id. */
  catalogs: ReadonlyMap<string, Catalog>;
  fresh: ReadonlySet<string>;
}

export function emptyRunValues<Tree, Row, Catalog>(): RunValuesCache<Tree, Row, Catalog> {
  return { generation: 0, trees: new Map(), rows: new Map(), catalogs: new Map(), fresh: new Set() };
}

/** The run's own subjects (no variants — the read adds those) not read in this generation. */
export function runSubjectsToRead<S extends { key: string }>(
  subjects: readonly S[],
  cache: RunValuesCache<unknown, unknown, unknown>
): S[] {
  return subjects.filter((s) => !cache.fresh.has(s.key));
}

/** A new generation after a write: everything is read again, nothing on screen is dropped. */
export function refreshRunValues<Tree, Row, Catalog>(
  cache: RunValuesCache<Tree, Row, Catalog>
): RunValuesCache<Tree, Row, Catalog> {
  return { ...cache, generation: cache.generation + 1, fresh: new Set() };
}

/**
 * One read folded in. Every subject it answered for is fresh — the ones asked, and their umbrellas'
 * variants — whether or not a row came back for it (a stamp with no catalogue has none), so nothing
 * is asked for twice. A read started before a refresh still lands its figures but marks nothing
 * fresh: what it says may predate the write the refresh followed.
 */
export function mergeRunValues<Tree extends readonly { stampId: string }[], Row extends RunReadSubject, Catalog>(
  cache: RunValuesCache<Tree, Row, Catalog>,
  generation: number,
  asked: readonly RunReadSubject[],
  read: {
    trees: Readonly<Record<string, Tree>>;
    rows: readonly Row[];
    catalogs: readonly Catalog[];
  },
  catalogIdOf: (catalog: Catalog) => string
): RunValuesCache<Tree, Row, Catalog> {
  const trees = new Map(cache.trees);
  for (const [id, tree] of Object.entries(read.trees)) trees.set(id, tree);
  const rows = new Map(cache.rows);
  for (const row of read.rows) {
    rows.set(catalogValueSubjectKey(row.stampId, row.conditionId, row.certificateStatusId ?? ""), row);
  }
  const catalogs = new Map(cache.catalogs);
  for (const catalog of read.catalogs) catalogs.set(catalogIdOf(catalog), catalog);
  if (generation !== cache.generation) return { ...cache, trees, rows, catalogs };
  const fresh = new Set(cache.fresh);
  for (const s of withUmbrellaVariants(asked, read.trees)) {
    fresh.add(catalogValueSubjectKey(s.stampId, s.conditionId, s.certificateStatusId ?? ""));
  }
  return { ...cache, trees, rows, catalogs, fresh };
}
