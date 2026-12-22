import "server-only";
import { collectionDb } from "../../db-handles";
import { appBaseUrl } from "../../app-url";
import { countHeldCopyRowsByStamp } from "../../copy-counts";
import { copyDeliveryBucket } from "../../delivery-state";
import { buildEffectivePrimaryCatalogMap } from "../../pricing";
import { agentEdition } from "../catalog-prices";
import { notFound } from "../errors";
import {
  buildIssueSheet,
  type IssueSheet,
  type IssueSheetHeldCondition,
  type MissingPriceStamp,
  type PriceGridRow,
} from "../issue-sheet";
import { MAX_LIST_LIMIT } from "../list";
import { requiredString } from "../params";
import type { Operation, OperationContext, ParsedParams } from "../types";
import { viewUri } from "../views";
import { getCatalogPricesOperation, loadAxes, loadEditions } from "./catalog-prices";
import { includeSpecialisedParam, INCLUDE_SPECIALISED_PARAMETER } from "./checklist-type-params";
import { readChecklistGaps } from "./checklists";
import { findMissingCataloguePricesOperation } from "./missing-catalog-prices";
import { readIssue } from "./records";
import { loadStampLabels } from "./stamp-refs";
import { findIssueTranslationGaps } from "./translations";

// `GET /api/v1/issues/{issue_id}/sheet` — one issue as a sheet (#3239), drawn by the issue sheet view
// in a host that shows views (`mcp-views/issue-sheet/`, ADR-0091).
//
// **A bundle of reads the assistant already has, and nothing new about the collection.** Each part is
// the tool that answers it on its own, called here as that tool: the header is `get_issue`'s, the
// tree and its prices `get_catalog_prices`', the price gaps `find_missing_catalogue_prices`', the
// checklists `find_checklist_gaps`', the untranslated names `find_missing_translations`' own sources
// narrowed to the issue. So the sheet and the tool the assistant then fixes a gap with cannot
// disagree about the gap. What it adds is the copies held of each stamp, read by the intake step's
// own count (`countHeldCopyRowsByStamp`), and whether a stamp has a picture.
//
// It reads and writes nothing. The view writes nothing either: *Ask Claude to fix* puts a message in
// the conversation and the assistant fixes the gaps with the tools it has (the owner, 2026-12-15).

/** Every page of a list operation, followed by its cursor. */
async function allPages<T>(
  operation: Operation,
  context: OperationContext,
  params: ParsedParams,
  read: (page: { items: unknown[] }) => T[] = (page) => page.items as T[]
): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const page = (await operation.handler(context, {
      ...params,
      limit: MAX_LIST_LIMIT,
      ...(cursor !== null ? { cursor } : {}),
    })) as { items: unknown[]; nextCursor: string | null };
    out.push(...read(page));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return out;
}

/** The edition the sheet's prices are read in: the area's primary catalogue in its newest edition —
 *  the one `find_missing_catalogue_prices` looks in when it is sent none. */
async function sheetEdition(context: OperationContext, areaId: string | null) {
  if (areaId === null) return null;
  const book = (await buildEffectivePrimaryCatalogMap(context.collectionId)).get(areaId);
  if (!book) return null;
  const newest = await collectionDb(context.collectionId).catalogEdition.findFirst({
    where: { catalogNameId: book },
    orderBy: { year: "desc" },
    select: { id: true },
  });
  if (!newest) return null;
  const source = (await loadEditions(context)).find((edition) => edition.id === newest.id);
  return source ? agentEdition(source) : null;
}

/** Copies of each stamp exactly: in hand by condition, and the rest still on their way. */
async function loadHoldings(context: OperationContext, stampIds: readonly string[]) {
  const [rows, axes] = await Promise.all([
    countHeldCopyRowsByStamp(context.collectionId, [...stampIds]),
    loadAxes(context),
  ]);
  const rank = new Map(axes.conditions.map((entry, i) => [entry.id, i]));
  const short = new Map(axes.conditions.map((entry) => [entry.id, entry.abbreviation ?? entry.name]));
  const out = new Map<string, { held: number; heldConditions: IssueSheetHeldCondition[]; arriving: number }>();
  for (const [stampId, stampRows] of rows) {
    const byCondition = new Map<string, number>();
    let held = 0;
    let arriving = 0;
    for (const row of stampRows) {
      if (copyDeliveryBucket(row.deliveryState) !== "held") {
        arriving += row.count;
        continue;
      }
      held += row.count;
      byCondition.set(row.conditionId, (byCondition.get(row.conditionId) ?? 0) + row.count);
    }
    const heldConditions = [...byCondition.entries()]
      .sort(([a], [b]) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER))
      .map(([conditionId, count]) => ({ condition: short.get(conditionId) ?? conditionId, count }));
    out.set(stampId, { held, heldConditions, arriving });
  }
  return out;
}

export async function readIssueSheet(context: OperationContext, params: ParsedParams): Promise<IssueSheet> {
  const issueId = requiredString(params, "issue_id").trim();
  const includeSpecialised = includeSpecialisedParam(params);
  const found = await collectionDb(context.collectionId).issue.findFirst({
    where: { id: issueId, collectionId: context.collectionId },
    select: { id: true, collectionAreaId: true },
  });
  if (!found) {
    throw notFound(
      `No issue with id "${issueId}" is in this token's collection. Use \`list_issues\` or \`search_collection\` to find the right id.`
    );
  }
  const specialised = includeSpecialised ? { include_specialised: true } : {};

  const [issue, edition, axes] = await Promise.all([
    readIssue(context, { issue_id: found.id, ...specialised }),
    sheetEdition(context, found.collectionAreaId),
    loadAxes(context, { forPrices: true }),
  ]);

  // The tree and its prices: `get_catalog_prices` for the issue, in the sheet's edition, the single
  // without a certificate. With no edition the tree is still read, with no figures.
  const read = await allPages<PriceGridRow>(getCatalogPricesOperation, context, {
    issue: found.id,
    ...(edition ? { edition: edition.id, certificate: "none", format: "single" } : {}),
  });
  const rows = edition ? read : read.map((row) => ({ ...row, prices: [] }));
  const stampIds = [...new Set(rows.map((row) => row.stampId))];

  const [missingPrices, gaps, translations, labels, facts, holdings] = await Promise.all([
    edition
      ? allPages<MissingPriceStamp>(findMissingCataloguePricesOperation, context, { issue: found.id }, (page) =>
          (page.items as { stamps: MissingPriceStamp[] }[]).flatMap((group) => group.stamps)
        )
      : Promise.resolve([]),
    readChecklistGaps(context, { issueId: found.id, ...specialised }),
    findIssueTranslationGaps(context, found.id, includeSpecialised),
    loadStampLabels(context, stampIds),
    collectionDb(context.collectionId).stamp.findMany({
      where: { id: { in: stampIds }, collectionId: context.collectionId },
      select: { id: true, denomination: true, _count: { select: { photos: true } } },
    }),
    loadHoldings(context, stampIds),
  ]);

  const base = appBaseUrl();
  return buildIssueSheet({
    issue: {
      issueId: issue.issueId,
      issueNo: issue.issueNo,
      name: issue.name,
      year: issue.year,
      area: issue.area,
      catalogRanges: issue.catalogRanges,
      path: issue.path,
    },
    url: base ? `${base}${issue.path}` : null,
    edition: edition ? { name: edition.name, currency: edition.currency } : null,
    conditions: axes.conditions.map((entry) => ({
      name: entry.name,
      ...(entry.abbreviation ? { abbreviation: entry.abbreviation } : {}),
    })),
    rows,
    numbers: new Map([...labels].map(([id, label]) => [id, label.catalogNumbers])),
    facts: new Map(
      facts.map((row) => [row.id, { denomination: row.denomination?.trim() || null, picture: row._count.photos > 0 }])
    ),
    holdings,
    missingPrices,
    checklists: gaps.checklists.map((checklist) => ({
      checklistId: checklist.checklistId,
      name: checklist.name,
      type: checklist.type,
      required: checklist.required,
      held: checklist.held,
      missing: checklist.missing.map((stamp) => ({
        stampId: stamp.stampId,
        stampNo: stamp.stampNo,
        catalogNumbers: stamp.catalogNumbers,
      })),
    })),
    translations,
  });
}

export const showIssueSheetOperation: Operation = {
  name: "show_issue_sheet",
  method: "GET",
  path: "/issues/{issue_id}/sheet",
  description:
    "One issue as a sheet, to show the collector what is recorded and what is still missing — call it after entering or tidying an issue. In one read: the issue's name, area, year and declared ranges; its stamps in tree order (variants under their stamp) with every catalogue's number, denomination and name, whether each has a picture, its catalogue prices in the area's primary catalogue's newest edition per condition, and the copies held of it; its checklists with what each still misses; and the gaps — stamps without a picture, prices not entered (as `find_missing_catalogue_prices` finds them) and names without a translation into a language the collection lists or prints in (as `find_missing_translations` finds them, narrowed to the issue). A host that shows views draws it as a sheet; it changes nothing. Fix the gaps with `set_catalog_prices` and `set_translations`; pictures are added in the app.",
  writes: false,
  view: { resourceUri: viewUri("issue-sheet") },
  parameters: [
    {
      name: "issue_id",
      in: "path",
      type: "string",
      required: true,
      description: "The issue's id, as `list_issues`, `search_collection` or `create_issue` reports it.",
    },
    INCLUDE_SPECIALISED_PARAMETER,
  ],
  result: {
    kind: "object",
    description:
      "`issueId`, `issueNo`, `name`, `year`, `area`, `catalogRanges` (the declared range per catalogue), `edition` (`name`, `currency`; absent when the area has no primary catalogue with an edition, and then no price is read and none is reported missing), `conditions` (the price columns, each `name` and `abbreviation`), `counts` (`stamps`, `variants`, `held` — stamps with a copy in hand). `stamps` in tree order, each `stampId`, `stampNo`, `depth` (0 for a stamp, 1 for a variant under it…), `numbers` (the area's primary catalogue first), `denomination`, `name`, `umbrella` on a stamp with variants, `picture` (whether it has one), `prices` (each `condition` with `amount`, or `mark` — `nonexistent`, `undeterminable` — where the catalogue gives none; `rolledUp` on an umbrella's lowest-variant figure), `held` (copies of it exactly in hand) with `heldConditions`, and `arriving` (copies bought and not yet in hand). `checklists` as `find_checklist_gaps` answers them: `name`, `type`, `required`, `held`, and `missing` (each `stampId`, `label`). `gaps`: `pictures` (stamps without one), `prices` (each stamp with the `conditions` it has no price in) and `translations` (each `language`, `key` — what `set_translations` takes —, `kind`, `text` and `label`). `path` is the issue in the app, `url` the whole address.",
  },
  handler: async (context, params) => readIssueSheet(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const issueSheetOperations: readonly Operation[] = [
  showIssueSheetOperation,
];
