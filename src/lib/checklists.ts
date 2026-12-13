import "server-only";
import { COUNTING_CHECKLIST_MEMBER, SERIES_FLAG_SELECT, stampCountsTowardsSeries } from "./issue-format-series";
import { prisma, type DbTransaction } from "./db";
import { DEFAULT_CHECKLIST } from "./checklist-vocabulary";
import {
  asChecklistKind,
  DEFAULT_CHECKLIST_KIND,
  shownChecklistWhere,
  type ChecklistKind,
} from "./checklist-kind";
import type { RunChecklist } from "./issue-run";
import { checklistInIssueOrder, flattenMemberTree } from "./issue-member-order";
import { placeAmongThemselves } from "./checklist-order";
import {
  syncEntityTranslations,
  translationsByLanguage,
  type TranslationValueMap,
} from "./translations";

// Checklists (#531; ADR-0031) — a named list of stamps that counts as one complete unit. The
// storage and read paths; everything about *how complete* one is lives in `issue-completeness.ts`.
//
// An issue-anchored checklist is edited from the issue's own row, the scope rule ADR-0020 §7
// states: the screen it is opened from already answers "which issue", and asking again in a flat
// collection-wide editor is how a goal ends up filed under the wrong publication.
//
// Membership **is** required-ness. A stamp that is an optional extra is an `IssueMember` in no
// checklist, which is exactly what the old `requiredForCompleteness = false` said.
//
// A checklist is *standard* or *specialised* (#1617, `checklist-kind.ts`): every read here that
// lists checklists takes `includeSpecialised` and leaves specialised ones out without it, and a read
// naming one by id answers whatever its kind.
//
// An issue's checklist **follows the issue's stamp order** until it is given an order of its own
// (#2208, `Checklist.ownOrder`). Following is stored, not computed on read: every write that changes
// the issue's tree or such a checklist's stamps ends with {@link syncChecklistsToIssueOrder}, which
// rewrites its `sortOrder` in the issue's order — so album pages, intakes, lots, trades and gaps,
// which all read `sortOrder`, follow the issue without knowing it.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** Resolve a checklist to its collection, so every write can be authorized from the id alone. */
async function resolveChecklistCollection(checklistId: string): Promise<string> {
  const row = await prisma.checklist.findUnique({
    where: { id: checklistId },
    select: { collectionId: true },
  });
  if (!row) throw new Error("Checklist not found.");
  return row.collectionId;
}

/** What every surface that merely *names* a checklist needs. */
export interface ChecklistData {
  id: string;
  issueId: string | null;
  name: string;
  /** Standard or specialised (#1617). */
  kind: ChecklistKind;
  /** The name in other languages, language → name (#1308) — what an album printing `{checklistName}`
   *  in its own language reads. */
  nameByLanguage: Record<string, string>;
  sortOrder: number;
  /** Its stamps read in the issue's order (#2208): an issue's checklist never given an order of its
   *  own. False for one that has one, and always for a checklist spanning issues. */
  followsIssueOrder: boolean;
  /** Every stamp on the checklist, **in the order the set reads** (#764) — the membership its editor
   *  ticks and orders, which an entry that does not count towards the series stays part of (#2470). */
  stampIds: string[];
  /** {@link stampIds} less the entries whose issue format does not count towards the series — the
   *  set completeness, the price total and the range are read against, and what an album prints. */
  countingStampIds: string[];
}

const CHECKLIST_SELECT = {
  id: true,
  issueId: true,
  name: true,
  kind: true,
  ownOrder: true,
  translations: { select: { language: true, name: true } },
  sortOrder: true,
  stamps: { select: { stampId: true, sortOrder: true, stamp: { select: SERIES_FLAG_SELECT } } },
} as const;

/** A checklist's translation rows, written the way every translatable entity writes them (#1308). */
async function syncChecklistTranslations(
  tx: DbTransaction,
  checklistId: string,
  values: TranslationValueMap | undefined
): Promise<void> {
  await syncEntityTranslations(values, {
    upsert: async (language, fields) => {
      const name = fields.name ?? null;
      await tx.checklistTranslation.upsert({
        where: { checklistId_language: { checklistId, language } },
        create: { checklistId, language, name },
        update: { name },
      });
    },
    remove: async (language) => {
      await tx.checklistTranslation.deleteMany({ where: { checklistId, language } });
    },
  });
}

/**
 * The order the set reads in (#764): `sortOrder`, the stamp id behind it so rows written in one
 * `createMany` before the column existed still come out the same way twice.
 *
 * Sorted in the mapper rather than by the query, exactly as the issue list's checklists are: the
 * select above is `as const`, and a readonly `orderBy` tuple is not assignable to Prisma's mutable
 * input type. A checklist is a set of stamps, not a page of them, so this costs nothing.
 */
export function compareChecklistStamps(
  a: { stampId: string; sortOrder: number },
  b: { stampId: string; sortOrder: number }
): number {
  return a.sortOrder - b.sortOrder || a.stampId.localeCompare(b.stampId);
}

/** {@link compareChecklistStamps} applied — a checklist's membership in the order it reads. */
export function orderedChecklistStampIds(
  stamps: readonly { stampId: string; sortOrder: number }[]
): string[] {
  return [...stamps].sort(compareChecklistStamps).map((s) => s.stampId);
}

function toChecklistData(row: {
  id: string;
  issueId: string | null;
  name: string;
  kind: string;
  ownOrder: boolean;
  translations: { language: string; name: string | null }[];
  sortOrder: number;
  stamps: {
    stampId: string;
    sortOrder: number;
    stamp: { issueFormat: { countsTowardsSeries: boolean } | null };
  }[];
}): ChecklistData {
  return {
    id: row.id,
    issueId: row.issueId,
    name: row.name,
    kind: asChecklistKind(row.kind),
    nameByLanguage: translationsByLanguage(row.translations, (t) => t.name),
    sortOrder: row.sortOrder,
    followsIssueOrder: row.issueId !== null && !row.ownOrder,
    stampIds: orderedChecklistStampIds(row.stamps),
    countingStampIds: orderedChecklistStampIds(row.stamps.filter((s) => stampCountsTowardsSeries(s.stamp))),
  };
}

/**
 * Write the order of every checklist of these issues that follows its issue (#2208): its stamps as
 * the issue's tree reads down the page, any stamp the tree does not reach after them
 * ({@link checklistInIssueOrder}). Only the rows whose place changes are written.
 *
 * Called at the end of every write that can change an issue's tree — a reorder, a stamp added, moved
 * in, moved out or reparented — or the stamps on one of its checklists, on the caller's transaction
 * client; not owner-checked, since every caller has authorized the collection. A null id (a checklist
 * spanning issues) is skipped.
 */
export async function syncChecklistsToIssueOrder(
  tx: DbTransaction,
  issueIds: readonly (string | null)[]
): Promise<void> {
  const ids = [...new Set(issueIds.filter((id): id is string => id !== null))];
  if (ids.length === 0) return;
  const checklists = await tx.checklist.findMany({
    where: { issueId: { in: ids }, ownOrder: false },
    select: { id: true, issueId: true, stamps: { select: { stampId: true, sortOrder: true } } },
  });
  if (checklists.length === 0) return;
  const members = await tx.issueMember.findMany({
    where: { issueId: { in: [...new Set(checklists.map((c) => c.issueId as string))] } },
    select: { issueId: true, stampId: true, sortOrder: true, stamp: { select: { parentId: true } } },
  });
  const membersOf = new Map<string, { stampId: string; parentId: string | null; sortOrder: number }[]>();
  for (const m of members) {
    const member = { stampId: m.stampId, parentId: m.stamp.parentId, sortOrder: m.sortOrder };
    const list = membersOf.get(m.issueId);
    if (list) list.push(member);
    else membersOf.set(m.issueId, [member]);
  }
  const readingOf = new Map<string, string[]>();
  for (const checklist of checklists) {
    const issueId = checklist.issueId as string;
    let reading = readingOf.get(issueId);
    if (!reading) {
      reading = flattenMemberTree(membersOf.get(issueId) ?? []).map((r) => r.stampId);
      readingOf.set(issueId, reading);
    }
    const heldAt = new Map(checklist.stamps.map((s) => [s.stampId, s.sortOrder]));
    const ordered = checklistInIssueOrder(reading, orderedChecklistStampIds(checklist.stamps));
    for (const [i, stampId] of ordered.entries()) {
      if (heldAt.get(stampId) === i) continue;
      await tx.checklistStamp.update({
        where: { checklistId_stampId: { checklistId: checklist.id, stampId } },
        data: { sortOrder: i },
      });
    }
  }
}

/**
 * The order a checklist's stamps read in (#764), for the queries that can state it themselves —
 * `CHECKLIST_SELECT` cannot, being `as const`, and sorts in its mapper instead. Spread it
 * (`orderBy: [...CHECKLIST_STAMP_ORDER]`): Prisma's input type is mutable.
 */
export const CHECKLIST_STAMP_ORDER = [{ sortOrder: "asc" }, { stampId: "asc" }] as const;

/** Ordering is `sortOrder` then `createdAt`, everywhere — the first checklist of an issue is the
 *  one a badge falls back to and the one a new stamp joins by default, so it must be stable. */
export const CHECKLIST_ORDER = [{ sortOrder: "asc" }, { createdAt: "asc" }] as const;

/** The checklists anchored to one issue, in display order — the specialised ones only when
 *  `includeSpecialised` (#1617). */
export async function getChecklistsForIssue(
  ownerId: string,
  collectionId: string,
  issueId: string,
  includeSpecialised: boolean
): Promise<ChecklistData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.checklist.findMany({
    where: { collectionId, issueId, ...shownChecklistWhere(includeSpecialised) },
    orderBy: [...CHECKLIST_ORDER],
    select: CHECKLIST_SELECT,
  });
  return rows.map(toChecklistData);
}

/**
 * Checklists for a whole page of issues, keyed by issue id — one query, never one per row. The
 * issues list needs every row's checklists to draw its badge and its per-checklist price total,
 * and a query per row is what makes a list of fifty issues fifty round trips.
 *
 * Not owner-checked: the callers are list builders that have already authorized the collection.
 */
export async function listChecklistsForIssues(
  collectionId: string,
  issueIds: string[],
  includeSpecialised: boolean
): Promise<Map<string, ChecklistData[]>> {
  const byIssue = new Map<string, ChecklistData[]>();
  if (issueIds.length === 0) return byIssue;
  const rows = await prisma.checklist.findMany({
    where: { collectionId, issueId: { in: issueIds }, ...shownChecklistWhere(includeSpecialised) },
    orderBy: [...CHECKLIST_ORDER],
    select: CHECKLIST_SELECT,
  });
  for (const row of rows) {
    if (!row.issueId) continue;
    const list = byIssue.get(row.issueId);
    if (list) list.push(toChecklistData(row));
    else byIssue.set(row.issueId, [toChecklistData(row)]);
  }
  return byIssue;
}

/** One checklist by id, collection-scoped. Null when it does not exist or belongs elsewhere. */
export async function getChecklist(
  ownerId: string,
  collectionId: string,
  checklistId: string
): Promise<ChecklistData | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await prisma.checklist.findFirst({
    where: { id: checklistId, collectionId },
    select: CHECKLIST_SELECT,
  });
  return row ? toChecklistData(row) : null;
}

/**
 * One checklist as a run of scan tiles is built on it (#1225): its stamps in the order its own screen
 * shows, and the issues a tile of the run can be corrected into.
 *
 * **The issues it covers** are its own issue first, then — for a stamp on it that is a member of none
 * of those yet — that stamp's issues. For an issue's own checklist that is normally the issue alone;
 * for a checklist that spans issues it is every issue its stamps come from. Ordered by year (unknown
 * last) and then by issue number, the order the Issues list reads in.
 */
export async function getRunChecklist(
  ownerId: string,
  collectionId: string,
  checklistId: string
): Promise<RunChecklist | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await prisma.checklist.findFirst({
    where: { id: checklistId, collectionId },
    select: CHECKLIST_SELECT,
  });
  if (!row) return null;
  const data = toChecklistData(row);
  const memberships = await prisma.issueMember.findMany({
    where: {
      stampId: { in: data.stampIds },
      issue: { collectionId },
      ...(data.issueId ? { issueId: { not: data.issueId } } : {}),
    },
    select: { stampId: true, issueId: true },
  });
  const onOwnIssue = data.issueId
    ? new Set(
        (
          await prisma.issueMember.findMany({
            where: { issueId: data.issueId, stampId: { in: data.stampIds } },
            select: { stampId: true },
          })
        ).map((m) => m.stampId)
      )
    : new Set<string>();
  const issueIds = new Set(
    memberships.filter((m) => !onOwnIssue.has(m.stampId)).map((m) => m.issueId)
  );
  const issues = await prisma.issue.findMany({
    where: { collectionId, id: { in: [...issueIds, ...(data.issueId ? [data.issueId] : [])] } },
    select: { id: true, name: true, year: true, collectionAreaId: true, issueNo: true },
  });
  issues.sort(
    (a, b) =>
      Number(b.id === data.issueId) - Number(a.id === data.issueId) ||
      (a.year ?? Number.MAX_SAFE_INTEGER) - (b.year ?? Number.MAX_SAFE_INTEGER) ||
      a.issueNo - b.issueNo
  );
  return {
    id: data.id,
    name: data.name,
    kind: data.kind,
    issueId: data.issueId,
    stampIds: data.countingStampIds,
    issues: issues.map(({ id, name, year, collectionAreaId }) => ({
      id,
      name,
      year,
      collectionAreaId,
    })),
  };
}

/**
 * A run of **one stamp** (#3008), read the way a checklist's run is: several tiles identified as the
 * same stamp go through the run's form, so each copy can have its own details. The stamp is the whole
 * sequence and the issues it is on are the ones its tree is read from. Null for a stamp that is not
 * this collection's.
 */
export async function getOneStampRun(
  ownerId: string,
  collectionId: string,
  stampId: string
): Promise<RunChecklist | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await prisma.stamp.findFirst({
    where: { id: stampId, collectionId },
    select: { id: true, name: true },
  });
  if (!stamp) return null;
  const memberships = await prisma.issueMember.findMany({
    where: { stampId, issue: { collectionId } },
    select: {
      issue: { select: { id: true, name: true, year: true, collectionAreaId: true, issueNo: true } },
    },
  });
  const issues = memberships
    .map((m) => m.issue)
    .sort(
      (a, b) =>
        (a.year ?? Number.MAX_SAFE_INTEGER) - (b.year ?? Number.MAX_SAFE_INTEGER) ||
        a.issueNo - b.issueNo
    );
  return {
    id: "",
    name: stamp.name ?? "",
    kind: "standard",
    issueId: issues[0]?.id ?? null,
    stampIds: [stamp.id],
    issues: issues.map(({ id, name, year, collectionAreaId }) => ({ id, name, year, collectionAreaId })),
  };
}

/** A checklist that spans issues, as a picker offers it on the rows of the issues it covers. */
export interface SpanningChecklistSummary {
  id: string;
  name: string;
  kind: ChecklistKind;
  stampIds: string[];
  /** Every issue one of its stamps is on. */
  issueIds: string[];
}

/**
 * The collection's checklists that span issues (`issueId` null), each with the issues it covers —
 * so the run picker can offer one on the row of every issue it reaches (#1225), one query for the
 * whole picker rather than one per row. They are made on the Checklists screen (#1416).
 */
export async function listSpanningChecklists(
  ownerId: string,
  collectionId: string,
  includeSpecialised: boolean
): Promise<SpanningChecklistSummary[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.checklist.findMany({
    where: { collectionId, issueId: null, ...shownChecklistWhere(includeSpecialised) },
    orderBy: [...CHECKLIST_ORDER],
    select: CHECKLIST_SELECT,
  });
  if (rows.length === 0) return [];
  const stampIds = [...new Set(rows.flatMap((r) => r.stamps.map((s) => s.stampId)))];
  const memberships = await prisma.issueMember.findMany({
    where: { stampId: { in: stampIds }, issue: { collectionId } },
    select: { stampId: true, issueId: true },
  });
  const issuesOf = new Map<string, string[]>();
  for (const m of memberships) issuesOf.set(m.stampId, [...(issuesOf.get(m.stampId) ?? []), m.issueId]);
  return rows.map((row) => {
    const data = toChecklistData(row);
    return {
      id: data.id,
      name: data.name,
      kind: data.kind,
      stampIds: data.stampIds,
      issueIds: [...new Set(data.stampIds.flatMap((id) => issuesOf.get(id) ?? []))],
    };
  });
}

/** The checklist ids each of these stamps is on, keyed by stamp id. Feeds the "in N checklists"
 *  chips on the stamp list and the stamp tree's bolding, in one query for the whole page. */
export async function listChecklistIdsByStamp(
  collectionId: string,
  stampIds: string[],
  includeSpecialised: boolean
): Promise<Map<string, string[]>> {
  const byStamp = new Map<string, string[]>();
  if (stampIds.length === 0) return byStamp;
  const rows = await prisma.checklistStamp.findMany({
    where: {
      stampId: { in: stampIds },
      checklist: { collectionId, ...shownChecklistWhere(includeSpecialised) },
      ...COUNTING_CHECKLIST_MEMBER,
    },
    select: { stampId: true, checklistId: true },
  });
  for (const row of rows) {
    const list = byStamp.get(row.stampId);
    if (list) list.push(row.checklistId);
    else byStamp.set(row.stampId, [row.checklistId]);
  }
  return byStamp;
}

/** The name an issue's first checklist takes when one is created implicitly — by ticking the stamp
 *  form's box on an issue that has none yet. The issue's own name, because that is what the single
 *  target *was* before checklists existed; the migration names the backfilled ones the same way. */
export function defaultChecklistName(issueName: string | null): string {
  const trimmed = issueName?.trim();
  return trimmed ? trimmed : "Complete set";
}

/**
 * Create a checklist. `issueId` null anchors it to nothing — a checklist spanning issues, made on
 * the Checklists screen (#1416). `sortOrder` lands it after the issue's existing checklists, or after
 * the other spanning ones.
 */
export async function createChecklist(
  ownerId: string,
  collectionId: string,
  input: ChecklistCreateInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  return prisma.$transaction((tx) => createChecklistIn(tx, collectionId, input));
}

/** What a new checklist is made of: {@link createChecklist}'s input. */
export interface ChecklistCreateInput {
  issueId: string | null;
  name: string;
  translations?: TranslationValueMap;
  /** Standard unless the collector chose otherwise (#1617). */
  kind?: ChecklistKind;
}

/**
 * {@link createChecklist} on the caller's transaction, for a caller that has authorized the
 * collection and writes several checklists in one transaction — `update_checklists` (#3106).
 */
export async function createChecklistIn(
  tx: DbTransaction,
  collectionId: string,
  input: ChecklistCreateInput
): Promise<string> {
  const name = input.name.trim();
  if (!name) throw new Error("A checklist needs a name.");
  if (input.issueId) {
    const issue = await tx.issue.findFirst({
      where: { id: input.issueId, collectionId },
      select: { id: true },
    });
    if (!issue) throw new Error("Issue not found.");
  }
  const last = await tx.checklist.findFirst({
    where: { collectionId, issueId: input.issueId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  const created = await tx.checklist.create({
    data: {
      collectionId,
      issueId: input.issueId,
      name,
      kind: input.kind ?? DEFAULT_CHECKLIST_KIND,
      // An issue's checklist follows the issue's order from the start (#2208); one spanning
      // issues has no issue to follow.
      ownOrder: input.issueId === null,
      sortOrder: (last?.sortOrder ?? -1) + 1,
    },
    select: { id: true },
  });
  await syncChecklistTranslations(tx, created.id, input.translations);
  return created.id;
}

/** Rename a checklist, and write its translations when the form carried them (#1308). Languages the
 *  form did not carry are left as they are. */
export async function renameChecklist(
  ownerId: string,
  checklistId: string,
  name: string,
  translations?: TranslationValueMap,
  /** Its type (#1617), when the form carried one; absent leaves it as it is. */
  kind?: ChecklistKind
): Promise<void> {
  const collectionId = await resolveChecklistCollection(checklistId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.$transaction((tx) => renameChecklistIn(tx, checklistId, name, translations, kind));
}

/** {@link renameChecklist} on the caller's transaction, the collection already authorized (#3106). */
export async function renameChecklistIn(
  tx: DbTransaction,
  checklistId: string,
  name: string,
  translations?: TranslationValueMap,
  kind?: ChecklistKind
): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("A checklist needs a name.");
  await tx.checklist.update({
    where: { id: checklistId },
    data: { name: trimmed, ...(kind !== undefined ? { kind } : {}) },
  });
  await syncChecklistTranslations(tx, checklistId, translations);
}

/** Make a checklist standard or specialised (#1617) — its editor, the Checklists screen and the
 *  agent API. Nothing else about it changes: its stamps, its order and every album entry, series
 *  run and want built on it stay as they are. */
export async function setChecklistKind(
  ownerId: string,
  checklistId: string,
  kind: ChecklistKind
): Promise<void> {
  const collectionId = await resolveChecklistCollection(checklistId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.checklist.update({ where: { id: checklistId }, data: { kind } });
}

export async function deleteChecklist(ownerId: string, checklistId: string): Promise<void> {
  const collectionId = await resolveChecklistCollection(checklistId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.checklist.delete({ where: { id: checklistId } });
}

/**
 * Reorder an issue's checklists to exactly `checklistIds`. The order decides which one a
 * single-checklist badge shows and which one a new stamp joins by default, so it is the
 * collector's to set. Ids not belonging to the issue are ignored rather than rejected — a stale
 * client list must not be able to renumber somebody else's rows.
 *
 * **The ids sent take the places they held among themselves** (#1617, `placeAmongThemselves`): an
 * editor with specialised checklists switched off sends only the standard ones, and the hidden ones
 * must keep their places rather than be pushed to whichever end a renumbering of the visible ones
 * leaves them. So the current order is read, the positions the sent ids occupy are refilled in the
 * order sent, and the whole list is renumbered densely. The agent API's `order_checklists` (#2679)
 * is this write too.
 */
export async function reorderChecklists(
  ownerId: string,
  collectionId: string,
  /** Null reorders the checklists that span issues (#1416) among themselves. */
  issueId: string | null,
  checklistIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.checklist.findMany({
    where: { collectionId, issueId },
    orderBy: [...CHECKLIST_ORDER],
    select: { id: true },
  });
  const ordered = placeAmongThemselves(
    rows.map((r) => r.id),
    checklistIds
  );
  await prisma.$transaction(
    ordered.map((id, index) =>
      prisma.checklist.update({ where: { id }, data: { sortOrder: index } })
    )
  );
}

/**
 * Replace a checklist's stamps with exactly `stampIds`. A set operation rather than add/remove,
 * because the editor hands over the ticked boxes of a whole tree and a diff computed here cannot
 * drift from what was on screen. Stamps outside the collection are dropped.
 */
export async function setChecklistStamps(
  ownerId: string,
  checklistId: string,
  stampIds: string[]
): Promise<void> {
  const collectionId = await resolveChecklistCollection(checklistId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.$transaction((tx) => setChecklistStampsIn(tx, collectionId, checklistId, stampIds));
}

/** {@link setChecklistStamps} on the caller's transaction, the collection already authorized (#3106). */
export async function setChecklistStampsIn(
  tx: DbTransaction,
  collectionId: string,
  checklistId: string,
  stampIds: string[]
): Promise<void> {
  const wanted = [...new Set(stampIds)];
  const valid =
    wanted.length === 0
      ? []
      : (
          await tx.stamp.findMany({
            where: { id: { in: wanted }, collectionId },
            select: { id: true },
          })
        ).map((s) => s.id);
  // Membership is replaced; the **order** (#764) is not. A stamp that survives the edit keeps its
  // place, and the ones just ticked are appended in the order the tree offered them — ticking a
  // box is an answer about what the set contains, and it must not silently undo an order the
  // collector dragged into shape.
  //
  // On a checklist following its issue (#2208) the ones just ticked take their places in the issue's
  // order instead, which the sync below writes.
  const before = await tx.checklistStamp.findMany({
    where: { checklistId },
    select: { stampId: true, sortOrder: true },
  });
  const validSet = new Set(valid);
  const held = new Set(before.map((r) => r.stampId));
  const ordered = [
    ...orderedChecklistStampIds(before).filter((id) => validSet.has(id)),
    ...wanted.filter((id) => validSet.has(id) && !held.has(id)),
  ];
  const { issueId } = await tx.checklist.findUniqueOrThrow({
    where: { id: checklistId },
    select: { issueId: true },
  });
  await tx.checklistStamp.deleteMany({ where: { checklistId } });
  if (ordered.length > 0) {
    await tx.checklistStamp.createMany({
      data: ordered.map((stampId, i) => ({ checklistId, stampId, sortOrder: i })),
      skipDuplicates: true,
    });
  }
  await syncChecklistsToIssueOrder(tx, [issueId]);
}

/**
 * Add stamps to a checklist that spans issues (#1416) — what the Issues list's selection bar does
 * with the stamps ticked on its tree (#808). Additive: the stamps already on it keep their place and
 * the new ones are appended in the order given, `setChecklistStamps`' rule for a stamp just ticked.
 * One already on it is left where it is rather than moved to the end.
 *
 * **Spanning checklists only.** An issue's own checklist is edited on its issue (ADR-0020 §7,
 * ADR-0031 §5), where the stamps offered are that issue's; a bulk add from a list of every issue is
 * how a stamp of another publication would end up counted as one of its set. Stamps outside the
 * collection are dropped. Returns how many were added.
 */
export async function addStampsToSpanningChecklist(
  ownerId: string,
  checklistId: string,
  stampIds: string[]
): Promise<number> {
  const checklist = await prisma.checklist.findUnique({
    where: { id: checklistId },
    select: { collectionId: true, issueId: true },
  });
  if (!checklist) throw new Error("Checklist not found.");
  await assertCollectionOwner(ownerId, checklist.collectionId);
  if (checklist.issueId !== null) {
    throw new Error("Stamps are added to an issue's checklist from the issue itself.");
  }
  const valid = new Set(
    (
      await prisma.stamp.findMany({
        where: { id: { in: [...new Set(stampIds)] }, collectionId: checklist.collectionId },
        select: { id: true },
      })
    ).map((s) => s.id)
  );
  return appendChecklistStamps(checklistId, stampIds, valid);
}

/**
 * Add stamps to an issue's own checklist — the agent API's add (#1512), where the editor on the issue
 * saves the whole set with {@link setChecklistStamps}. **Only that issue's stamps are admitted**, the
 * rule the editor applies by offering nothing else (ADR-0020 §7, ADR-0031 §5): a stamp of another
 * publication counted as one of this issue's set is what anchoring a checklist to an issue prevents.
 * Others are dropped, as stamps outside the collection are everywhere here; a caller that wants to
 * say so checks first. Appended in the order given, one already on it left where it is. Returns how
 * many were added.
 */
export async function addStampsToIssueChecklist(
  ownerId: string,
  checklistId: string,
  stampIds: string[]
): Promise<number> {
  const checklist = await prisma.checklist.findUnique({
    where: { id: checklistId },
    select: { collectionId: true, issueId: true },
  });
  if (!checklist) throw new Error("Checklist not found.");
  await assertCollectionOwner(ownerId, checklist.collectionId);
  if (checklist.issueId === null) {
    throw new Error("A checklist spanning issues takes stamps with addStampsToSpanningChecklist.");
  }
  const valid = new Set(
    (
      await prisma.issueMember.findMany({
        where: { issueId: checklist.issueId, stampId: { in: [...new Set(stampIds)] } },
        select: { stampId: true },
      })
    ).map((m) => m.stampId)
  );
  return appendChecklistStamps(checklistId, stampIds, valid);
}

/** The additive half both adds share: `stampIds` in the order given, restricted to `valid`, appended
 *  after the checklist's last stamp; one already on it keeps its place. On an issue's checklist that
 *  follows the issue (#2208) the new ones then take their places in the issue's order. */
async function appendChecklistStamps(
  checklistId: string,
  stampIds: string[],
  valid: ReadonlySet<string>
): Promise<number> {
  if (stampIds.length === 0) return 0;
  return prisma.$transaction((tx) => appendChecklistStampsIn(tx, checklistId, stampIds, valid));
}

async function appendChecklistStampsIn(
  tx: DbTransaction,
  checklistId: string,
  stampIds: string[],
  valid: ReadonlySet<string>
): Promise<number> {
  const wanted = [...new Set(stampIds)];
  if (wanted.length === 0) return 0;
  const before = await tx.checklistStamp.findMany({
    where: { checklistId },
    select: { stampId: true, sortOrder: true },
  });
  const held = new Set(before.map((r) => r.stampId));
  const joining = wanted.filter((id) => valid.has(id) && !held.has(id));
  if (joining.length === 0) return 0;
  const last = before.reduce((max, r) => Math.max(max, r.sortOrder), -1);
  await tx.checklistStamp.createMany({
    data: joining.map((stampId, i) => ({ checklistId, stampId, sortOrder: last + 1 + i })),
    skipDuplicates: true,
  });
  const { issueId } = await tx.checklist.findUniqueOrThrow({
    where: { id: checklistId },
    select: { issueId: true },
  });
  await syncChecklistsToIssueOrder(tx, [issueId]);
  return joining.length;
}

/**
 * The two adds on the caller's transaction, the collection already authorized (#3106): an issue's
 * own checklist admits only that issue's stamps ({@link addStampsToIssueChecklist}), one spanning
 * issues any stamp of the collection ({@link addStampsToSpanningChecklist}). Returns how many joined.
 */
export async function addStampsToChecklistIn(
  tx: DbTransaction,
  collectionId: string,
  checklist: { id: string; issueId: string | null },
  stampIds: string[]
): Promise<number> {
  const wanted = [...new Set(stampIds)];
  if (wanted.length === 0) return 0;
  const valid = new Set(
    checklist.issueId === null
      ? (
          await tx.stamp.findMany({ where: { id: { in: wanted }, collectionId }, select: { id: true } })
        ).map((s) => s.id)
      : (
          await tx.issueMember.findMany({
            where: { issueId: checklist.issueId, stampId: { in: wanted } },
            select: { stampId: true },
          })
        ).map((m) => m.stampId)
  );
  return appendChecklistStampsIn(tx, checklist.id, wanted, valid);
}

/** What would go with a checklist if it were deleted (#1416): the albums it is an entry of, whose
 *  card for it the database cascades away. A run of scan tiles (#1225) holds no reference to the
 *  checklist it was built on, so there is nothing else to name. */
export async function getChecklistUsage(
  ownerId: string,
  checklistId: string
): Promise<{ albums: { id: string; name: string }[] }> {
  const collectionId = await resolveChecklistCollection(checklistId);
  await assertCollectionOwner(ownerId, collectionId);
  const entries = await prisma.albumEntry.findMany({
    where: { checklistId },
    select: { album: { select: { id: true, name: true } } },
    orderBy: { album: { name: "asc" } },
  });
  return { albums: entries.map((e) => e.album) };
}

/**
 * Reorder a checklist's stamps to exactly `stampIds` — the collection-wide answer to "in what order
 * does this set read" (#764), which an album page prints as a row of boxes and may then override
 * locally (#767).
 *
 * A checklist is **flat**, so unlike `IssueMember` (#549) there are no sibling groups to keep
 * apart: the whole list is densely renumbered. Ids that are not on this checklist are ignored
 * rather than rejected, and members the client left out keep their relative order at the end — a
 * stale list must be able to move what it names without dropping what it never saw.
 *
 * **Setting the order gives the checklist an order of its own** (#2208): an issue's checklist that
 * followed the issue stops following it, as a drag of its stamps does on the screen, until
 * {@link followIssueOrder} puts it back.
 */
export async function reorderChecklistStamps(
  ownerId: string,
  checklistId: string,
  stampIds: string[]
): Promise<void> {
  const collectionId = await resolveChecklistCollection(checklistId);
  await assertCollectionOwner(ownerId, collectionId);
  const members = await prisma.checklistStamp.findMany({
    where: { checklistId },
    select: { stampId: true, sortOrder: true },
  });
  const ordered = checklistOrderOf(members, stampIds);
  await prisma.$transaction([
    prisma.checklist.update({ where: { id: checklistId }, data: { ownOrder: true } }),
    ...ordered.map((stampId, i) =>
      prisma.checklistStamp.update({
        where: { checklistId_stampId: { checklistId, stampId } },
        data: { sortOrder: i },
      })
    ),
  ]);
}

/** The stamps named first, in the order given, then the rest in the order they had. */
function checklistOrderOf(members: readonly { stampId: string; sortOrder: number }[], stampIds: readonly string[]): string[] {
  const own = new Set(members.map((m) => m.stampId));
  const named = stampIds.filter((id, i) => own.has(id) && stampIds.indexOf(id) === i);
  const namedSet = new Set(named);
  return [...named, ...orderedChecklistStampIds(members).filter((id) => !namedSet.has(id))];
}

/**
 * {@link reorderChecklistStamps}' write inside a caller's transaction: the stamps named take the
 * first places in the order given, the rest follow in the order they had, and the checklist keeps an
 * order of its own from here on. The many-checklists core uses it to put a file import's checklist
 * back in the order it had (#3111).
 */
export async function reorderChecklistStampsIn(tx: DbTransaction, checklistId: string, stampIds: readonly string[]): Promise<void> {
  const members = await tx.checklistStamp.findMany({
    where: { checklistId },
    select: { stampId: true, sortOrder: true },
  });
  const ordered = checklistOrderOf(members, stampIds);
  await tx.checklist.update({ where: { id: checklistId }, data: { ownOrder: true } });
  for (const [i, stampId] of ordered.entries()) {
    await tx.checklistStamp.update({
      where: { checklistId_stampId: { checklistId, stampId } },
      data: { sortOrder: i },
    });
  }
}

/**
 * Put an issue's checklist back to following the issue's stamp order (#2208) — *Follow the issue's
 * order* in its editor, and the agent API's write for it. Its stamps are rewritten in the issue's
 * order at once. A checklist spanning issues has no issue to follow and is refused.
 */
export async function followIssueOrder(ownerId: string, checklistId: string): Promise<void> {
  const collectionId = await resolveChecklistCollection(checklistId);
  await assertCollectionOwner(ownerId, collectionId);
  const { issueId } = await prisma.checklist.findUniqueOrThrow({
    where: { id: checklistId },
    select: { issueId: true },
  });
  if (issueId === null) {
    throw new Error("A checklist spanning issues has no issue order to follow.");
  }
  await prisma.$transaction(async (tx) => {
    await tx.checklist.update({ where: { id: checklistId }, data: { ownOrder: false } });
    await syncChecklistsToIssueOrder(tx, [issueId]);
  });
}

/**
 * Put one stamp on exactly `checklistIds` of its issue's checklists, leaving every other issue's
 * alone. What the stamp form saves: the dialog shows one issue's checklists, so a stamp that also
 * sits on a checklist of a *different* issue must not lose it. Ids that are not this issue's are
 * dropped — a stale client list must not reach into another issue's goals.
 *
 * Runs on the caller's transaction client; not owner-checked, since every caller authorized the
 * collection before opening its transaction.
 */
export { DEFAULT_CHECKLIST };

export async function putStampOnChecklists(
  tx: DbTransaction,
  collectionId: string,
  issueId: string,
  stampId: string,
  checklistIds: string[],
  /** Whether the form showed the issue's specialised checklists (#1617). Without them, the stamp's
   *  places on those are left exactly as they are: the form could not see them, so its answer is
   *  not about them. */
  includeSpecialised: boolean
): Promise<void> {
  const shown = shownChecklistWhere(includeSpecialised);
  const own = await tx.checklist.findMany({
    where: { collectionId, issueId, ...shown },
    select: { id: true },
  });
  const ownIds = own.map((c) => c.id);
  const wanted = new Set(checklistIds.filter((id) => ownIds.includes(id)));
  if (checklistIds.includes(DEFAULT_CHECKLIST)) {
    wanted.add(await ensureIssueChecklist(tx, collectionId, issueId));
  }
  // Where this stamp already sits on a checklist, it keeps its place (#764): editing a stamp is not
  // a statement about the set's order, and the rows go through a delete/insert only because the
  // membership is written as a set. A checklist with an order of its own that it joins now appends
  // it at the end — the same rule `IssueMember` follows, and the only position that cannot be wrong.
  const [before, ends] = await Promise.all([
    tx.checklistStamp.findMany({
      where: { stampId, checklist: { collectionId, issueId, ...shown } },
      select: { checklistId: true, sortOrder: true },
    }),
    wanted.size > 0
      ? tx.checklistStamp.groupBy({
          by: ["checklistId"],
          where: { checklistId: { in: [...wanted] } },
          _max: { sortOrder: true },
        })
      : Promise.resolve([]),
  ]);
  const heldAt = new Map(before.map((r) => [r.checklistId, r.sortOrder]));
  const lastAt = new Map(ends.map((r) => [r.checklistId, r._max.sortOrder ?? -1]));
  await tx.checklistStamp.deleteMany({
    where: { stampId, checklist: { collectionId, issueId, ...shown } },
  });
  if (wanted.size > 0) {
    await tx.checklistStamp.createMany({
      data: [...wanted].map((checklistId) => ({
        checklistId,
        stampId,
        sortOrder: heldAt.get(checklistId) ?? (lastAt.get(checklistId) ?? -1) + 1,
      })),
      skipDuplicates: true,
    });
  }
  // On a checklist following the issue (#2208), a stamp joining it takes its place in the issue's
  // order rather than the end.
  await syncChecklistsToIssueOrder(tx, [issueId]);
}

/** {@link putStampOnChecklists} for a caller with no transaction of its own. */
export async function setStampChecklistsForIssue(
  ownerId: string,
  collectionId: string,
  issueId: string,
  stampId: string,
  checklistIds: string[],
  includeSpecialised: boolean
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.$transaction((tx) =>
    putStampOnChecklists(tx, collectionId, issueId, stampId, checklistIds, includeSpecialised)
  );
}

/**
 * The issue's first **standard** checklist, creating it from the issue's name when there is none.
 * Runs on the caller's transaction client, since the write paths that need it (auto-created ranges,
 * the stamp form) are already inside one — and **not** owner-checked: every caller has authorized
 * the collection before opening its transaction.
 *
 * Standard whatever the switch says (#1617): the default a stamp joins is the issue's everyday set,
 * and a specialised checklist — every colour variant of one stamp — is never what *the issue's set*
 * means, even when it happens to be the only one the issue has.
 */
export async function ensureIssueChecklist(
  tx: DbTransaction,
  collectionId: string,
  issueId: string
): Promise<string> {
  const existing = await tx.checklist.findFirst({
    where: { collectionId, issueId, kind: "standard" },
    orderBy: [...CHECKLIST_ORDER],
    select: { id: true },
  });
  if (existing) return existing.id;
  const issue = await tx.issue.findFirst({
    where: { id: issueId, collectionId },
    select: { name: true },
  });
  if (!issue) throw new Error("Issue not found.");
  // Ahead of any specialised checklist the issue already has: the everyday set reads first.
  const first = await tx.checklist.findFirst({
    where: { collectionId, issueId },
    orderBy: [...CHECKLIST_ORDER],
    select: { sortOrder: true },
  });
  const created = await tx.checklist.create({
    data: {
      collectionId,
      issueId,
      name: defaultChecklistName(issue.name),
      sortOrder: first ? first.sortOrder - 1 : 0,
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * A checklist the caller named, confirmed to be one of this issue's own — a stamp range added from
 * a checklist's branch on the Issues list joins it (#1520), and a stale or foreign id must fail the
 * add rather than reach into another issue's goals. Runs on the caller's transaction client.
 */
export async function assertIssueChecklist(
  tx: DbTransaction,
  issueId: string,
  checklistId: string
): Promise<string> {
  const found = await tx.checklist.findFirst({
    where: { id: checklistId, issueId },
    select: { id: true },
  });
  if (!found) throw new Error("Checklist not found on this issue.");
  return found.id;
}

/**
 * {@link ensureIssueChecklist} for a caller with no transaction of its own. The stamp form's
 * "required for completeness" box lands here: on an issue that already has checklists the
 * collector picks them explicitly, and on one that has none the box means what it always
 * meant — start this issue's set.
 */
export async function ensureDefaultChecklist(
  ownerId: string,
  collectionId: string,
  issueId: string
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  return ensureIssueChecklist(prisma, collectionId, issueId);
}
