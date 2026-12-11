import "server-only";
import { getActionItems } from "../../action-items";
import { getProfitAndLoss } from "../../profit-and-loss";
import { PERIOD_GRANULARITIES, isPeriodGranularity } from "../../profit-and-loss-rules";
import { getCompletenessReport } from "../../completeness-screen";
import {
  COMPLETENESS_DISPOSITION_CHIPS,
  completenessPercent,
  type CompletenessDispositionChip,
} from "../../completeness-screen-rules";
import { areaSubtreeIds } from "../../areas";
import { invalidRequest } from "../errors";
import { listResponse, parseListWindow } from "../list";
import type { ListResponse } from "../list";
import { optionalInteger, optionalString, stringList } from "../params";
import { resolveVocabularyValue, resolveVocabularyValues } from "../vocabulary";
import {
  ACTION_ITEMS_DEFAULT_ROWS,
  ACTION_ITEMS_MAX_ROWS,
  actionItems,
  completenessSummary,
  incompleteChecklist,
  profitAndLoss,
  readCompletenessYear,
  readIsoDay,
} from "../attention-reads";
import type {
  AgentActionItems,
  AgentCompletenessSummary,
  AgentIncompleteChecklist,
  AgentProfitAndLoss,
} from "../attention-reads";
import type { Operation, OperationContext, ParsedParams } from "../types";
import { readCollectionVocabulary } from "./vocabulary";
import { collectionPath, loadCollectionHeader } from "./reads-shared";
import { INCLUDE_SPECIALISED_PARAMETER, includeSpecialisedParam } from "./checklist-type-params";

// What needs the collector's attention (#2982) — three reads, each its screen's own:
//
// | operation | the screen's |
// | --- | --- |
// | `get_action_items` | the notification centre's bell and panel (`getActionItems`, #367) |
// | `get_profit_and_loss` | Sales → Profit and loss (`getProfitAndLoss`, #1305) |
// | `get_completeness_report` | the Completeness screen (`getCompletenessReport`, #2266) |
//
// **All three declare `writes: false`** and nothing here computes a figure: the agent and the screen
// read one function each, so they cannot disagree about what is waiting, what a month made or how
// complete an area is. A sale's follow-up state (the buyer's link, packing, shipping) is `get_sale`'s,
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
    "What is waiting on the collector right now — the app's notification bell: auction lots closing within a day or ended with no outcome, lots about to be bought twice, copies sold elsewhere while still listed, marketplace sales and auctions to record, listings changed or to close, undelivered mail, card scans that failed, sales this API recorded that wait for confirmation, and sales whose buyer confirmed the copy choice and are ready to pack. The question to start a day with.",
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

export async function readCompletenessReport(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentIncompleteChecklist> & { summary: AgentCompletenessSummary }> {
  const window = parseListWindow(params);
  const vocabulary = await readCollectionVocabulary(context);
  const area = optionalString(params, "area");
  const conditions = stringList(params, "conditions");
  const chips = stringList(params, "dispositions") as readonly CompletenessDispositionChip[];
  const report = await getCompletenessReport(context.ownerId, context.collectionId, {
    ...(area !== null
      ? {
          areaIds: await areaSubtreeIds(
            context.collectionId,
            resolveVocabularyValue(area, vocabulary.areas, {
              vocabulary: "area",
              parameter: "area",
            })
          ),
        }
      : {}),
    ...readCompletenessYear(optionalString(params, "year")),
    conditionIds: [
      ...resolveVocabularyValues(conditions, vocabulary.conditions, {
        vocabulary: "condition",
        parameter: "conditions",
      }),
    ],
    // The parser has refused anything outside `values`; none sent is every chip, the screen's default.
    dispositions:
      chips.length > 0
        ? COMPLETENESS_DISPOSITION_CHIPS.filter((c) => chips.includes(c))
        : [...COMPLETENESS_DISPOSITION_CHIPS],
    includeSpecialised: includeSpecialisedParam(params),
  });
  const page = report.incomplete.slice(window.offset, window.offset + window.limit);
  return {
    summary: completenessSummary(report.summary, completenessPercent(report.summary.held, report.summary.total)),
    ...listResponse(page.map(incompleteChecklist), report.incomplete.length, window),
  };
}

export const getCompletenessReportOperation: Operation = {
  name: "get_completeness_report",
  method: "GET",
  path: "/completeness",
  description:
    "How complete a part of the collection is, as the Completeness screen shows it: over every checklist of the issues in an area and span of years, how many stamps are held, how many checklists are complete, and the incomplete ones closest to complete first — the sets worth finishing. A copy counts through the variant tree, as everywhere in the app; narrow which copies count by condition and by disposition. What one checklist is missing, stamp by stamp, is `find_checklist_gaps` on its issue.",
  writes: false,
  parameters: [
    {
      name: "area",
      in: "query",
      type: "string",
      required: false,
      description:
        "The collecting area, with every area nested under it, by name from `get_collection_vocabulary` or id. Left out, every area.",
    },
    {
      name: "year",
      in: "query",
      type: "string",
      required: false,
      description:
        "The issues' year: one year (1951), `none` for issues with no year, a decade (1950s) or a span (1950-1955, 1950-, -1918). Left out, every year.",
    },
    {
      name: "conditions",
      in: "query",
      type: "string[]",
      required: false,
      description: "Count only copies in these grades, by name, abbreviation (`MNH`) or id. Left out, every grade.",
    },
    {
      name: "dispositions",
      in: "query",
      type: "string[]",
      required: false,
      values: COMPLETENESS_DISPOSITION_CHIPS,
      description:
        "Count only copies marked with one of these: `in-collection`, `for-sale`, `for-trade`, or `none` for copies with no mark. Left out, every copy held.",
    },
    INCLUDE_SPECIALISED_PARAMETER,
  ],
  result: {
    kind: "list",
    description:
      "`summary`: `held` and `total` — stamps, summed over the checklists, so a stamp on two counts on each — `percent`, rounded down so it never reads complete early (null with nothing to count), `completeChecklists` and `checklists`. `items` are the incomplete checklists, closest to complete first: the checklist and its `type`, its issue, `held`, `required` and `missing`. Only an issue's own checklists are read; one spanning issues has no area or year.",
  },
  handler: async (context, params) => readCompletenessReport(context, params),
};
