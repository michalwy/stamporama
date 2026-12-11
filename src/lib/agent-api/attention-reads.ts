// What needs the collector's attention, as the agent reads it (#2982): the notification centre's
// action items, the profit and loss screen, and the Completeness screen.
//
// **Pure, and structurally typed on purpose**, as every `*-reads.ts` beside it is and for their
// reason (`agent-api.md`, *The module layout is the Prisma-free split*). Nothing here computes a
// figure: each read is its screen's own (`getActionItems`, `getProfitAndLoss`,
// `getCompletenessReport`) and these functions only name the fields an agent is told, so a field
// added to a screen's payload cannot ride along. Two decisions are worth a test:
//
//  - **A year the screen would read as *every year* is refused here.** The rail reads anything it
//    cannot parse as no narrowing at all, which is right for a stale address and wrong for an agent:
//    a typo would come back as a confident answer about the whole collection.
//  - **A date is a real calendar day or it is refused**, for the same reason — the profit and loss
//    screen drops a malformed end and shows more.

import { readYearSelection } from "../list-area-year-filter";
import { invalidRequest } from "./errors";

// ── Action items ─────────────────────────────────────────────────────────────

export interface AgentActionItem {
  readonly label: string;
  readonly detail: string | null;
  /** The instant the item is about (a closing time), ISO, or null. */
  readonly at: string | null;
  readonly path: string;
}

export interface AgentActionItemGroup {
  readonly id: string;
  readonly title: string;
  /** `critical` — a double sale is possible now; `warning` — a deadline someone else set;
   *  `info` — bookkeeping that never fixes itself. */
  readonly severity: string;
  /** Everything in the group, whatever `items` holds. */
  readonly count: number;
  readonly items: readonly AgentActionItem[];
  /** The app's screen filtered to exactly this group. */
  readonly path: string;
}

export interface AgentActionItems {
  /** The groups' counts added up — the bell's badge. */
  readonly total: number;
  /** The worst severity waiting, or null when nothing is. */
  readonly severity: string | null;
  /** Non-empty groups, most severe first. */
  readonly groups: readonly AgentActionItemGroup[];
}

/** The rows a group shows by default, and the most one call may ask for. */
export const ACTION_ITEMS_DEFAULT_ROWS = 5;
export const ACTION_ITEMS_MAX_ROWS = 25;

/** `getActionItems`' answer projected. `pathOf` turns a collection-relative `href` into a link. */
export function actionItems(
  result: {
    total: number;
    severity: string | null;
    groups: readonly {
      id: string;
      title: string;
      severity: string;
      count: number;
      href: string;
      items: readonly {
        label: string;
        detail: string | null;
        at: string | null;
        href: string;
      }[];
    }[];
  },
  pathOf: (href: string) => string
): AgentActionItems {
  return {
    total: result.total,
    severity: result.severity,
    groups: result.groups.map((group) => ({
      id: group.id,
      title: group.title,
      severity: group.severity,
      count: group.count,
      items: group.items.map((item) => ({
        label: item.label,
        detail: item.detail,
        at: item.at,
        path: pathOf(item.href),
      })),
      path: pathOf(group.href),
    })),
  };
}

// ── Profit and loss ──────────────────────────────────────────────────────────

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` that names a real day, or a refusal saying how to write one. Null when not sent. */
export function readIsoDay(value: string | null, parameter: string): string | null {
  if (value === null) return null;
  const day = value.trim();
  const date = new Date(`${day}T00:00:00.000Z`);
  if (!ISO_DAY.test(day) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    throw invalidRequest(
      `"${parameter}" is "${value}", which is not a calendar day. Send it as YYYY-MM-DD, such as 2026-11-01.`
    );
  }
  return day;
}

interface ProfitFiguresRow {
  copyCount: number;
  countedCount: number;
  leftOut: {
    costPending: number;
    noCost: number;
    noOpeningValue: number;
    noRate: number;
    unsplittable: number;
  };
  proceeds: string | null;
  cost: string | null;
  profit: string | null;
}

interface WriteOffRow {
  copyCount: number;
  countedCount: number;
  costPending: number;
  noCost: number;
  noOpeningValue: number;
  cost: string;
}

interface ResultRow {
  saleCount: number;
  sales: ProfitFiguresRow;
  writeOff: WriteOffRow;
  result: string | null;
}

/** Copies left out of a figure, by why, with the zeros dropped — an agent reads what is there. */
export type AgentLeftOut = Readonly<
  Partial<Record<"costPending" | "noCost" | "noOpeningValue" | "noRate" | "unsplittable", number>>
>;

function leftOut(counts: Readonly<Record<string, number>>): AgentLeftOut {
  return Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0)) as AgentLeftOut;
}

export interface AgentProfitFigures {
  readonly copies: number;
  /** …of which are inside `proceeds`, `cost` and `profit`. */
  readonly counted: number;
  /** The rest, by why: cost still pending, no cost recorded, an opening balance with no value, no
   *  exchange rate, a unit that could not be split. */
  readonly leftOut: AgentLeftOut;
  readonly proceeds: string | null;
  readonly cost: string | null;
  readonly profit: string | null;
}

export interface AgentResultFigures {
  readonly sales: number;
  readonly salesProfit: AgentProfitFigures;
  /** Copies written off as lost, damaged or other: their cost, a loss stated positive. */
  readonly writeOff: {
    readonly copies: number;
    readonly counted: number;
    readonly leftOut: AgentLeftOut;
    readonly cost: string;
  };
  /** Sales profit less the write-off, over what could be counted; null only when nothing could. */
  readonly result: string | null;
}

export interface AgentProfitAndLoss {
  readonly baseCurrency: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly by: string;
  readonly total: AgentResultFigures;
  readonly periods: readonly (AgentResultFigures & {
    readonly period: string;
    readonly label: string;
  })[];
  readonly platforms: readonly {
    readonly platform: string;
    readonly sales: number;
    readonly salesProfit: AgentProfitFigures;
  }[];
}

function profitFigures(row: ProfitFiguresRow): AgentProfitFigures {
  return {
    copies: row.copyCount,
    counted: row.countedCount,
    leftOut: leftOut(row.leftOut),
    proceeds: row.proceeds,
    cost: row.cost,
    profit: row.profit,
  };
}

function resultFigures(row: ResultRow): AgentResultFigures {
  return {
    sales: row.saleCount,
    salesProfit: profitFigures(row.sales),
    writeOff: {
      copies: row.writeOff.copyCount,
      counted: row.writeOff.countedCount,
      leftOut: leftOut({
        costPending: row.writeOff.costPending,
        noCost: row.writeOff.noCost,
        noOpeningValue: row.writeOff.noOpeningValue,
      }),
      cost: row.writeOff.cost,
    },
    result: row.result,
  };
}

/** `getProfitAndLoss`' answer projected. */
export function profitAndLoss(report: {
  baseCurrency: string;
  range: { from: string | null; to: string | null };
  granularity: string;
  total: ResultRow;
  periods: readonly (ResultRow & { key: string; label: string })[];
  platforms: readonly {
    platformName: string;
    saleCount: number;
    sales: ProfitFiguresRow;
  }[];
}): AgentProfitAndLoss {
  return {
    baseCurrency: report.baseCurrency,
    from: report.range.from,
    to: report.range.to,
    by: report.granularity,
    total: resultFigures(report.total),
    periods: report.periods.map((period) => ({
      period: period.key,
      label: period.label,
      ...resultFigures(period),
    })),
    platforms: report.platforms.map((platform) => ({
      platform: platform.platformName,
      sales: platform.saleCount,
      salesProfit: profitFigures(platform.sales),
    })),
  };
}

// ── Completeness ─────────────────────────────────────────────────────────────

/**
 * A `year` as the Completeness screen's rail reads it — one year, `none`, a decade (`1950s`) or a
 * span with either end open (`1945-1960`, `1945-`, `-1918`) — refusing what the rail would quietly
 * read as every year.
 */
export function readCompletenessYear(value: string | null): {
  year?: number | "none";
  yearFrom?: number;
  yearTo?: number;
} {
  if (value === null) return {};
  const selection = readYearSelection(value.trim());
  switch (selection.kind) {
    case "all":
      throw invalidRequest(
        `"year" is "${value}", which is not a year. Send one year (1951), "none" for issues with no year, a decade (1950s) or a span (1950-1955, 1950-, -1918).`
      );
    case "none":
      return { year: "none" };
    case "year":
      return { year: selection.year };
    case "range":
      return {
        ...(selection.from !== null ? { yearFrom: selection.from } : {}),
        ...(selection.to !== null ? { yearTo: selection.to } : {}),
      };
  }
}

export interface AgentCompletenessSummary {
  /** Stamps held, summed over the checklists — a stamp on two counts on each. */
  readonly held: number;
  readonly total: number;
  /** Whole percent, rounded down so it never reads complete early; null with nothing to count. */
  readonly percent: number | null;
  readonly completeChecklists: number;
  readonly checklists: number;
}

export interface AgentIncompleteChecklist {
  readonly checklistId: string;
  readonly checklist: string;
  readonly type: string;
  readonly issueId: string;
  readonly issue?: string;
  readonly issueYear?: number;
  readonly held: number;
  readonly required: number;
  readonly missing: number;
}

export function completenessSummary(
  summary: {
    held: number;
    total: number;
    completeChecklists: number;
    checklists: number;
  },
  percent: number | null
): AgentCompletenessSummary {
  return {
    held: summary.held,
    total: summary.total,
    percent,
    completeChecklists: summary.completeChecklists,
    checklists: summary.checklists,
  };
}

export function incompleteChecklist(row: {
  checklistId: string;
  name: string;
  kind: string;
  issueId: string;
  issueName: string | null;
  issueYear: number | null;
  owned: number;
  requiredCount: number;
}): AgentIncompleteChecklist {
  return {
    checklistId: row.checklistId,
    checklist: row.name,
    type: row.kind,
    issueId: row.issueId,
    ...(row.issueName ? { issue: row.issueName } : {}),
    ...(row.issueYear !== null ? { issueYear: row.issueYear } : {}),
    held: row.owned,
    required: row.requiredCount,
    missing: row.requiredCount - row.owned,
  };
}
