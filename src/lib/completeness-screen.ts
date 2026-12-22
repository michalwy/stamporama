import "server-only";
import { collectionDb } from "./db-handles";
import { readGoalCompleteness } from "./collecting-goal-reads";
import { asChecklistKind, type ChecklistKind } from "./checklist-kind";
import { CHECKLIST_STAMP_ORDER } from "./checklists";
import { readCollectionAreas } from "./areas";
import { buildAreaVendorMaps, catalogLabel } from "./area-vendor";
import { loadIssuePrefixMap } from "./issue-prefix";
import {
  goalCompleteness,
  incompleteClosestFirst,
  positionHeld,
  type GoalCompletenessSummary,
} from "./completeness-screen-rules";

// The Completeness screen — the I/O half. **Completeness is a collecting goal's** (the owner,
// 2026-12-13, #3146): a goal, or one of its lines, read whole by `readGoalCompleteness` — the
// reading behind the goal board and the Goal filter, so the figures agree with them by construction
// — and summed per checklist the goal counts. There is no completeness of an area without a goal.

/** What the screen counts: a goal, and optionally one of its lines. */
export interface CompletenessScope {
  goalId: string;
  /** One of the goal's own (not *except*) lines; null or absent is the whole goal. */
  lineId?: string | null;
  /** One of the goal's format rows (#3173); null or absent is every row. */
  formatRowId?: string | null;
}

/** One incomplete checklist, as the screen lists it. */
export interface IncompleteChecklist {
  checklistId: string;
  name: string;
  kind: ChecklistKind;
  /** Null for a checklist that spans issues (#1416). */
  issueId: string | null;
  issueNo: number | null;
  issueName: string | null;
  issueYear: number | null;
  owned: number;
  requiredCount: number;
}

export interface CompletenessReport {
  goal: { id: string; name: string; paused: boolean };
  /** The line counted, or null for the whole goal. */
  line: { id: string; areaId: string; yearFrom: number | null; yearTo: number | null } | null;
  /** The format row counted (#3173), or null for every row — and for a goal of *Any format*. */
  formatRowId: string | null;
  summary: GoalCompletenessSummary;
  /** The checklists still missing something, closest to complete first. */
  incomplete: IncompleteChecklist[];
}

/**
 * The goal's (or the line's) figures and its incomplete checklists. Null when the goal is not one
 * of this collection's or the line not one of the goal's own.
 */
export async function getCompletenessReport(
  ownerId: string,
  collectionId: string,
  scope: CompletenessScope
): Promise<CompletenessReport | null> {
  const reading = await readGoalCompleteness(
    ownerId,
    collectionId,
    scope.goalId,
    scope.lineId ?? null,
    scope.formatRowId ?? undefined
  );
  if (!reading) return null;
  const { summary, figures } = goalCompleteness(reading.positions);

  const checklists = figures.size
    ? await collectionDb(collectionId).checklist.findMany({
        where: { collectionId, id: { in: [...figures.keys()] } },
        select: {
          id: true,
          name: true,
          kind: true,
          issue: { select: { id: true, issueNo: true, name: true, year: true } },
        },
      })
    : [];
  const rows: IncompleteChecklist[] = checklists.map((c) => ({
    checklistId: c.id,
    name: c.name,
    kind: asChecklistKind(c.kind),
    issueId: c.issue?.id ?? null,
    issueNo: c.issue?.issueNo ?? null,
    issueName: c.issue?.name ?? null,
    issueYear: c.issue?.year ?? null,
    owned: figures.get(c.id)!.owned,
    requiredCount: figures.get(c.id)!.requiredCount,
  }));

  const { goal, line } = reading;
  return {
    goal: { id: goal.id, name: goal.name, paused: goal.paused },
    line:
      line && line.id
        ? { id: line.id, areaId: line.areaId, yearFrom: line.yearFrom, yearTo: line.yearTo }
        : null,
    formatRowId: scope.formatRowId ?? null,
    summary,
    incomplete: incompleteClosestFirst(rows),
  };
}

/**
 * The positions of the goal (in the line, in the format row) that one checklist names and that are
 * **missing** — a stamp missing in any row counted — in the checklist's own order (#764), each named by its catalogue number as the issue's chips number it.
 * Empty when the goal, the line or the checklist is not the collection's.
 */
export async function getChecklistMissingStamps(
  ownerId: string,
  collectionId: string,
  checklistId: string,
  scope: CompletenessScope
): Promise<string[]> {
  const reading = await readGoalCompleteness(
    ownerId,
    collectionId,
    scope.goalId,
    scope.lineId ?? null,
    scope.formatRowId ?? undefined
  );
  if (!reading) return [];
  const missingIds = new Set(
    reading.positions
      .filter((p) => !positionHeld(p.status) && p.checklistIds.includes(checklistId))
      .map((p) => p.stampId)
  );
  if (missingIds.size === 0) return [];

  const checklist = await collectionDb(collectionId).checklist.findFirst({
    where: { id: checklistId, collectionId },
    select: {
      issueId: true,
      issue: { select: { collectionAreaId: true } },
      stamps: {
        where: { stampId: { in: [...missingIds] } },
        select: {
          stampId: true,
          stamp: {
            select: {
              name: true,
              catalogNumbers: { select: { catalogVendorId: true, number: true } },
              stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
            },
          },
        },
        orderBy: [...CHECKLIST_STAMP_ORDER],
      },
    },
  });
  if (!checklist) return [];

  const [areas, prefixByIssue] = await Promise.all([
    readCollectionAreas(collectionId),
    loadIssuePrefixMap(collectionId),
  ]);
  const maps = buildAreaVendorMaps(areas, prefixByIssue);
  return checklist.stamps.map((s) => {
    // A checklist of an issue numbers its stamps in the issue's area; one spanning issues (#1416)
    // in each stamp's own primary area.
    const ownArea =
      s.stamp.stampAreaLinks.find((l) => l.isPrimary)?.collectionAreaId ??
      s.stamp.stampAreaLinks[0]?.collectionAreaId ??
      null;
    return catalogLabel(
      {
        areaId: checklist.issue?.collectionAreaId ?? ownArea,
        issueId: checklist.issueId,
        catalogNumbers: s.stamp.catalogNumbers,
        name: s.stamp.name,
      },
      maps
    );
  });
}
