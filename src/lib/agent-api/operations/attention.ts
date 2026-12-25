import "server-only";
import { getActionItems } from "../../action-items";
import { getProfitAndLoss } from "../../profit-and-loss";
import { PERIOD_GRANULARITIES, isPeriodGranularity } from "../../profit-and-loss-rules";
import { getCompletenessReport } from "../../completeness-screen";
import { completenessPercent } from "../../completeness-screen-rules";
import { invalidRequest } from "../errors";
import { listResponse, parseListWindow } from "../list";
import type { ListResponse } from "../list";
import { optionalInteger, optionalString, requiredString } from "../params";
import {
  ACTION_ITEMS_DEFAULT_ROWS,
  ACTION_ITEMS_MAX_ROWS,
  actionItems,
  completenessSummary,
  incompleteChecklist,
  profitAndLoss,
  readIsoDay,
} from "../attention-reads";
import type {
  AgentActionItems,
  AgentCompletenessSummary,
  AgentIncompleteChecklist,
  AgentProfitAndLoss,
} from "../attention-reads";
import type { Operation, OperationContext, ParsedParams } from "../types";
import { collectionPath, loadCollectionHeader } from "./reads-shared";
import { loadGoalNames, resolveGoal } from "./goals";
import { goalRowName, resolveGoalRow } from "../goal-reads";

// What needs the collector's attention (#2982) — three reads, each its screen's own:
//
// | operation | the screen's |
// | --- | --- |
// | `get_action_items` | the notification centre's bell and panel (`getActionItems`, #367) |
// | `get_profit_and_loss` | Sales → Profit and loss (`getProfitAndLoss`, #1305) |
// | `get_completeness_report` | the Completeness screen — a collecting goal's (`getCompletenessReport`, #3146) |
//
// **All three declare `writes: false`** and nothing here computes a figure: the agent and the screen
// read one function each, so they cannot disagree about what is waiting, what a month made or how
// complete a goal is. A sale's follow-up state (the buyer's link, packing, shipping) is `get_sale`'s,
// not a fourth operation here — it is a fact about one sale, and `get_sale` is where an agent reads one.

// ── get_action_items ─────────────────────────────────────────────────────────

export async function readActionItems(context: OperationContext, params: ParsedParams): Promise<AgentActionItems> {
  const rows = optionalInteger(params, "rows") ?? ACTION_ITEMS_DEFAULT_ROWS;
  if (rows < 1 || rows > ACTION_ITEMS_MAX_ROWS) {
    throw invalidRequest(
      `"rows" must be between 1 and ${ACTION_ITEMS_MAX_ROWS}. Each group's \`count\` says how many there are in all.`
    );
  }
  const [result, header] = await Promise.all([
    getActionItems(context.ownerId, context.collectionId, rows),
    loadCollectionHeader(context),
  ]);
  return actionItems(result, (href) => collectionPath(header, `/${href}`));
}

export const getActionItemsOperation: Operation = {
  name: "get_action_items",
  method: "GET",
  path: "/action-items",
  description:
    "What is waiting on the collector right now — the app's notification bell: auction lots closing within a day or ended with no outcome, lots about to be bought twice, copies sold elsewhere while still listed, marketplace sales and auctions to record, listings changed or to close, undelivered mail, card scans that failed, sales this API recorded that wait for confirmation, sales whose buyer confirmed the copy choice and are ready to pack, and questions asked about the feedback the collector sent. The question to start a day with.",
  writes: false,
  parameters: [
    {
      name: "rows",
      in: "query",
      type: "integer",
      required: false,
      description: `How many rows each group lists, ${ACTION_ITEMS_DEFAULT_ROWS} by default and at most ${ACTION_ITEMS_MAX_ROWS}. A group's \`count\` is always all of it.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "`total` — every row waiting, the bell's figure — `severity`, the worst waiting, and `groups`, the non-empty ones, most severe first: `critical` is a double sale possible now, `warning` a deadline someone else set that can still be met, `info` bookkeeping that never fixes itself. Each group has its `title`, `count`, its first `items` (`label`, `detail`, `at` — the instant it is about, ISO — and `path`, the screen to act on it) and `path`, the screen filtered to exactly that group.",
  },
  handler: async (context, params) => readActionItems(context, params),
};

// ── get_profit_and_loss ──────────────────────────────────────────────────────

export async function readProfitAndLoss(context: OperationContext, params: ParsedParams): Promise<AgentProfitAndLoss> {
  const from = readIsoDay(optionalString(params, "from"), "from");
  const to = readIsoDay(optionalString(params, "to"), "to");
  if (from !== null && to !== null && from > to) {
    throw invalidRequest(`"from" (${from}) is after "to" (${to}). Send the earlier day as "from".`);
  }
  const by = optionalString(params, "by");
  const report = await getProfitAndLoss(
    context.ownerId,
    context.collectionId,
    { from, to },
    by !== null && isPeriodGranularity(by) ? by : "month"
  );
  return profitAndLoss(report);
}

export const getProfitAndLossOperation: Operation = {
  name: "get_profit_and_loss",
  method: "GET",
  path: "/profit-and-loss",
  description:
    "How sales went over a span of days, as Sales → Profit and loss shows it: the profit on what was sold against what it cost, less the cost of copies written off as lost or damaged — in total, by month or year, and by marketplace. Each figure says how many copies it could count and why it left the others out, so a figure built on half the copies is never read as the whole.",
  writes: false,
  parameters: [
    {
      name: "from",
      in: "query",
      type: "string",
      required: false,
      description: "The first day, YYYY-MM-DD. Left out, from the first sale.",
    },
    {
      name: "to",
      in: "query",
      type: "string",
      required: false,
      description: "The last day, included, YYYY-MM-DD. Left out, up to today.",
    },
    {
      name: "by",
      in: "query",
      type: "string",
      required: false,
      values: PERIOD_GRANULARITIES,
      description: "`month` (the default) or `year` — what `periods` is split by.",
    },
  ],
  result: {
    kind: "object",
    description:
      "Every amount is in `baseCurrency`, two decimals. `total`, each of `periods` (oldest first, with its `period` key and `label`) and each of `platforms` carry `sales` — how many — and `salesProfit`: `proceeds`, `cost` and `profit` over the `counted` copies of all `copies`, with `leftOut` naming the rest by why (cost still pending, no cost recorded, an opening balance with no value, no exchange rate, a unit that could not be split). `writeOff` is the cost of copies disposed of as lost, damaged or other — a loss, stated positive — and `result` is the sales profit less it, null only when nothing at all could be counted. A sale's own figures are `get_sale`'s; the sales themselves are `list_sales`.",
  },
  handler: async (context, params) => readProfitAndLoss(context, params),
};

// ── get_completeness_report ──────────────────────────────────────────────────

/** The answer: the goal (and line) counted, its figures, and its incomplete checklists. */
export interface AgentCompletenessResponse extends ListResponse<AgentIncompleteChecklist> {
  /** Absent only in a collection with no goals, whose answer is an empty list. */
  readonly goalId?: string;
  readonly goal?: string;
  readonly paused?: true;
  /** The line counted; absent for the whole goal. */
  readonly line?: { readonly lineId: string; readonly areaId: string; readonly yearFrom?: number; readonly yearTo?: number };
  /** The format row counted, by name (#3173); absent for every row. */
  readonly format?: string;
  readonly summary?: AgentCompletenessSummary;
}

export async function readCompletenessReport(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentCompletenessResponse> {
  const window = parseListWindow(params);
  const goal = await resolveGoal(context, requiredString(params, "goal"));
  // No goals at all: nothing is counted, which is the true answer rather than a refusal (#3132).
  if (!goal) return listResponse([], 0, window);
  const lineId = optionalString(params, "line");
  // A format row only when one is named: left out, every row is counted (#3173).
  const formatRef = optionalString(params, "format");
  const formats = formatRef === null ? null : (await loadGoalNames(context.collectionId)).formats;
  const row = formatRef === null ? null : resolveGoalRow(goal, formatRef, formats!);
  const report = await getCompletenessReport(context.ownerId, context.collectionId, {
    goalId: goal.id,
    lineId,
    formatRowId: row?.id ?? null,
  });
  if (!report) {
    throw invalidRequest(
      `"line" is "${lineId}", which is not a line of the goal "${goal.name}". Send a \`lineId\` from that goal's \`scope\` in \`get_collection_vocabulary\` (an except line is not counted), or leave it out for the whole goal.`
    );
  }
  const page = report.incomplete.slice(window.offset, window.offset + window.limit);
  return {
    goalId: report.goal.id,
    goal: report.goal.name,
    ...(report.goal.paused ? { paused: true as const } : {}),
    ...(report.line
      ? {
          line: {
            lineId: report.line.id,
            areaId: report.line.areaId,
            ...(report.line.yearFrom !== null ? { yearFrom: report.line.yearFrom } : {}),
            ...(report.line.yearTo !== null ? { yearTo: report.line.yearTo } : {}),
          },
        }
      : {}),
    ...(row ? { format: goalRowName(row, formats!) } : {}),
    summary: completenessSummary(report.summary, completenessPercent(report.summary.held, report.summary.positions)),
    ...listResponse(page.map(incompleteChecklist), report.incomplete.length, window),
  };
}

export const getCompletenessReportOperation: Operation = {
  name: "get_completeness_report",
  method: "GET",
  path: "/completeness",
  description:
    "How complete a collecting goal is, as the Completeness screen shows it — completeness exists only for the collector's goals, or one line of a goal; an area no goal covers has none. Counted by the goal's own rules, the same reading as the goal board and `list_goal_positions`: how many of the goal's positions are held (anything but `missing`), the four statuses, how many of the checklists it counts are complete, and the incomplete ones closest to complete first — the sets worth finishing. The goal's condition priorities and certificate ladder decide what fills a position; which stamps are missing is `list_goal_positions` with `status=missing`.",
  writes: false,
  parameters: [
    {
      name: "goal",
      in: "query",
      type: "string",
      required: true,
      description:
        "The goal to count — its name or id from `collectingGoals` in `get_collection_vocabulary`. A paused goal answers too.",
    },
    {
      name: "line",
      in: "query",
      type: "string",
      required: false,
      description:
        "One line of the goal to count alone — a `lineId` from the goal's `scope` in `get_collection_vocabulary` (not an except line). Left out, the whole goal.",
    },
    {
      name: "format",
      in: "query",
      type: "string",
      required: false,
      description:
        "For a goal that collects by format (`formats` on the goal in `get_collection_vocabulary`): one format row to count alone — its name there, or any format in it (`(single)` is the single). Left out, every row: each stamp counts once in every row it is collected in. Refused on a goal that collects any format.",
    },
  ],
  result: {
    kind: "list",
    description:
      "`goal` and `goalId` (absent, with an empty list, in a collection with no goals), `paused: true` for a paused goal, `line` when one line was counted, `format` when one format row was. `summary`: `positions` — the goal's stamps, each once (once in each format row, on a goal that collects by format) — `held`, `percent` (rounded down so it never reads complete early; null with nothing to count), `statuses` (`fine`, `below_line`, `without_certificate`, `missing`), `completeChecklists` and `checklists`. `items` are the incomplete checklists the goal counts, closest to complete first: the checklist and its `type`, its issue (absent for a checklist spanning issues), and the goal's positions on it — `held`, `required`, `missing`.",
  },
  handler: async (context, params) => readCompletenessReport(context, params),
};

/**
 * What is waiting on the collector (#2982): second in the registry, after the vocabulary.
 *
 * This module's operations sit in more than one place in the registry's order, so it exports one
 * list per place (#3304).
 */
export const actionItemsOperations: readonly Operation[] = [
  getActionItemsOperation,
];

/**
 * How sales went (#2982): after the sales and their attachments.
 *
 * This module's operations sit in more than one place in the registry's order, so it exports one
 * list per place (#3304).
 */
export const profitAndLossOperations: readonly Operation[] = [
  getProfitAndLossOperation,
];

/**
 * How complete an area is (#2982): after the checklist gap, in the exchange workflow.
 *
 * This module's operations sit in more than one place in the registry's order, so it exports one
 * list per place (#3304).
 */
export const completenessReportOperations: readonly Operation[] = [
  getCompletenessReportOperation,
];
