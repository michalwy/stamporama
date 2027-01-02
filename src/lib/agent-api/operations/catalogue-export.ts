import "server-only";
import { collectionDb } from "../../db-handles";
import { appBaseUrl } from "../../app-url";
import { agentFileLinkUrl } from "../../agent-file-link-rules";
import { mintAgentFileLink } from "../../agent-file-links";
import { areaSubtreeIds } from "../../areas";
import {
  CATALOGUE_EXPORT_BATCH,
  countCatalogueExport,
  loadCatalogueExportNames,
  planCatalogueExport,
  readExportChecklists,
  readExportCopies,
  readExportIssues,
  readExportPrices,
  readExportStamps,
} from "../../catalogue-export";
import {
  CATALOGUE_EXPORT_KINDS,
  inBatches,
  type CatalogueExportCounts,
  type CatalogueExportKind,
  type CatalogueExportScope,
} from "../../catalogue-export-rules";
import {
  CATALOGUE_EXPORT_FORMATS,
  MAX_EXPORT_ISSUE_IDS,
  checkExportEdition,
  checkExportYears,
  compareExportPrices,
  csvHeader,
  csvLine,
  exportChecklistRow,
  exportCopiesRow,
  exportFormat,
  exportIssueRow,
  exportKinds,
  exportPriceRow,
  exportScopeRequest,
  exportStampRow,
  jsonlLine,
  type CatalogueExportFormat,
  type CatalogueExportRow,
  type CatalogueExportSpec,
  type ExportPriceSource,
  type ExportScopeRequest,
} from "../catalogue-export";
import { resolveEdition } from "../catalog-prices";
import { catalogLabels } from "../collection-reads";
import { notFound } from "../errors";
import { ownJoinedPrefixes, ownPrefixes } from "../issue-list-reads";
import { optionalBoolean, optionalInteger, optionalString, stringList } from "../params";
import { resolveVocabularyValue } from "../vocabulary";
import { areaEntries, loadEditions } from "./catalog-prices";
import { loadCatalogLabelling, loadCollectionHeader, loadIssueLabelling } from "./reads-shared";
import type { Operation, OperationContext, ParsedParams } from "../types";

// `POST /api/v1/catalogue-exports` — a part of the catalogue as a file (#3107).
//
// **The answer is an address, never the rows.** Linking an area to Colnect, or checking a
// catalogue against a printed one, starts with *every stamp of the area*: thousands of rows that a
// list tool would page through a model's context twenty-five at a time. This writes them to a file
// instead and answers with a one-time link to it (`agent-file-links.ts`) and how many rows of each
// kind it holds — so the model reads four numbers and a program reads the file.
//
// **A read, although it is a POST.** It changes nothing in the collection — what it writes is the
// link's own row — so it declares `writes: false` and a `read` token may call it (the owner,
// 2026-12-12). It is a POST because each call makes a new link: a GET that mints a credential is a
// GET a cache or a retry may repeat.
//
// **Nothing is stored but the question.** The link's row holds the selection, resolved to ids; the
// file is written from the database when the link is followed. So the counts in the answer are of
// the moment the link was made, and a catalogue edited in the quarter of an hour between shows in
// the file, not in the counts.

/** What `export_catalogue` answers. */
export interface AgentCatalogueExport {
  /** Where the file is, once: absolute where the instance knows its address, else a path. */
  readonly url: string;
  /** When the link stops working, ISO 8601. */
  readonly expiresAt: string;
  readonly format: CatalogueExportFormat;
  /** How many rows of each kind asked for the file holds. */
  readonly rows: CatalogueExportCounts;
}

/** The ids a call's scope names, each proved to be this collection's. */
async function resolveScope(context: OperationContext, request: ExportScopeRequest): Promise<CatalogueExportScope> {
  if (request.kind === "area") {
    const areaId = resolveVocabularyValue(request.area, await areaEntries(context), {
      vocabulary: "area",
      parameter: "area",
    });
    return {
      kind: "area",
      areaIds: request.subAreas ? await areaSubtreeIds(context.collectionId, areaId) : [areaId],
    };
  }
  if (request.kind === "checklist") {
    const checklist = await collectionDb(context.collectionId).checklist.findFirst({
      where: { id: request.checklistId, collectionId: context.collectionId },
      select: { id: true },
    });
    if (!checklist) {
      throw notFound(
        `No checklist with id "${request.checklistId}" is in this token's collection. Use \`list_checklists\` to find the right id.`
      );
    }
    return { kind: "checklist", checklistId: checklist.id };
  }
  const found = new Set(
    (
      await collectionDb(context.collectionId).issue.findMany({
        where: { id: { in: [...request.issueIds] }, collectionId: context.collectionId },
        select: { id: true },
      })
    ).map((row) => row.id)
  );
  const missing = request.issueIds.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw notFound(
      `No issue with id ${missing.slice(0, 5).map((id) => `"${id}"`).join(", ")}${missing.length > 5 ? ` (and ${missing.length - 5} more)` : ""} is in this token's collection. Use \`list_issues\` to find the right ids.`
    );
  }
  return { kind: "issues", issueIds: request.issueIds };
}

async function exportCatalogue(context: OperationContext, params: ParsedParams): Promise<AgentCatalogueExport> {
  const kinds = exportKinds(stringList(params, "include"));
  const request = exportScopeRequest({
    area: optionalString(params, "area"),
    subAreas: optionalBoolean(params, "sub_areas"),
    issueIds: stringList(params, "issue_ids"),
    checklistId: optionalString(params, "checklist_id"),
  });
  const yearFrom = optionalInteger(params, "year_from");
  const yearTo = optionalInteger(params, "year_to");
  checkExportYears(yearFrom, yearTo);
  const format = exportFormat(optionalString(params, "format"), kinds);
  const edition = optionalString(params, "edition");
  checkExportEdition(edition, kinds);

  await loadCollectionHeader(context);
  const scope = await resolveScope(context, request);
  const editionId = edition === null ? null : resolveEdition(edition, await loadEditions(context), "edition").id;

  const spec: CatalogueExportSpec = {
    scope,
    yearFrom,
    yearTo,
    kinds,
    editionId,
    includeSpecialised: optionalBoolean(params, "include_specialised") ?? false,
    format,
  };
  const plan = await planCatalogueExport(context.collectionId, spec);
  const rows = await countCatalogueExport(context.collectionId, spec, plan);
  const link = await mintAgentFileLink({ collectionId: context.collectionId, purpose: "catalogue_export", spec });
  return {
    url: agentFileLinkUrl(appBaseUrl(), link.key),
    expiresAt: link.expiresAt.toISOString(),
    format,
    rows,
  };
}

/**
 * The file a catalogue export's link serves, a batch of lines at a time, in the order of
 * `CATALOGUE_EXPORT_KINDS`. Read by collection id alone: the link that got a caller here is the
 * authorisation, and it names the collection.
 *
 * Each yielded string is whole lines, so a reader cut off mid-file holds only whole rows — and can
 * tell it was cut off from the counts `export_catalogue` answered with.
 */
export async function* catalogueExportFile(collectionId: string, spec: CatalogueExportSpec): AsyncGenerator<string> {
  const plan = await planCatalogueExport(collectionId, spec);
  const csv = spec.format === "csv";
  const lines = (kind: CatalogueExportKind, rows: readonly CatalogueExportRow[]): string =>
    rows.map((row) => (csv ? csvLine(kind, row) : jsonlLine(row))).join("");
  // A CSV file carries one kind (`exportFormat`), and says its columns even when it holds no row.
  if (csv) yield csvHeader(spec.kinds[0]);

  const names =
    spec.kinds.includes("prices") || spec.kinds.includes("copies") ? await loadCatalogueExportNames(collectionId) : null;

  for (const kind of spec.kinds) {
    if (kind === "issues") {
      const labelling = await loadIssueLabelling(collectionId);
      for (const batch of inBatches(plan.issueIds, CATALOGUE_EXPORT_BATCH)) {
        const rows = (await readExportIssues(collectionId, batch)).map((issue) =>
          exportIssueRow(issue, {
            area: labelling.areaName(issue.collectionAreaId),
            catalogRanges: labelling.catalogRanges(issue),
            prefixes: ownPrefixes(issue.catalogPrefixes, labelling.abbrOf),
            joinedPrefixes: ownJoinedPrefixes(issue.catalogPrefixes, labelling.abbrOf),
          })
        );
        yield lines(kind, rows);
      }
    } else if (kind === "stamps") {
      const labelling = await loadCatalogLabelling(collectionId);
      for (const batch of inBatches(plan.stampIds, CATALOGUE_EXPORT_BATCH)) {
        const rows = (await readExportStamps(collectionId, batch)).map((stamp) =>
          exportStampRow(stamp, {
            catalogNumbers: catalogLabels(labelling.labelFor(stamp.areaId, stamp.issueId, stamp.catalogNumbers)),
            area: stamp.areaId ? (labelling.areaName.get(stamp.areaId) ?? null) : null,
          })
        );
        yield lines(kind, rows);
      }
    } else if (kind === "checklists") {
      for (const batch of inBatches(plan.checklistIds, CATALOGUE_EXPORT_BATCH)) {
        yield lines(kind, (await readExportChecklists(collectionId, batch)).map(exportChecklistRow));
      }
    } else if (kind === "prices") {
      const compare = compareExportPrices({
        edition: new Map(names!.editionOrder.map((id, i) => [id, i])),
        condition: new Map(names!.conditionOrder.map((id, i) => [id, i])),
      });
      for (const batch of inBatches(plan.stampIds, CATALOGUE_EXPORT_BATCH)) {
        const byStamp = new Map<string, ExportPriceSource[]>();
        for (const price of await readExportPrices(collectionId, batch, spec.editionId)) {
          byStamp.set(price.stampId, [...(byStamp.get(price.stampId) ?? []), price]);
        }
        const rows = batch.flatMap((stampId) =>
          (byStamp.get(stampId) ?? []).sort(compare).map((price) => exportPriceRow(price, names!))
        );
        yield lines(kind, rows);
      }
    } else {
      for (const batch of inBatches(plan.stampIds, CATALOGUE_EXPORT_BATCH)) {
        const rows = (await readExportCopies(collectionId, batch, names!.conditionOrder)).map((row) =>
          exportCopiesRow(row, names!.condition)
        );
        yield lines(kind, rows);
      }
    }
  }
}

export const exportCatalogueOperation: Operation = {
  name: "export_catalogue",
  method: "POST",
  path: "/catalogue-exports",
  description:
    "Write a whole part of the catalogue to a file and answer with a one-time link to it — for work over hundreds or thousands of stamps, where paging `list_stamps` or `list_issues` through this conversation would cost far more than it is worth. Name the part with exactly one of `area` (with its sub-areas unless `sub_areas` is false), `issue_ids` or `checklist_id`, narrow it by a span of years if wanted, and say in `include` which rows the file carries: `issues`, `stamps`, `checklists`, `prices` (the catalogue prices recorded on the stamps, in every edition or the one `edition` names) and `copies` (how many copies are held of each stamp per condition — numbers only). The file is not in the answer: hand the `url` to a program (a code tool, a script) that downloads and reads it. The link works once, for 15 minutes, with no token — the address is the whole credential, so do not post it anywhere; ask again for a new one. It changes nothing in the collection, so a read-only connection may call it.",
  writes: false,
  parameters: [
    {
      name: "area",
      in: "body",
      type: "string",
      required: false,
      description: "The area to export — its name from `get_collection_vocabulary` or `list_areas`, or its id.",
    },
    {
      name: "sub_areas",
      in: "body",
      type: "boolean",
      required: false,
      description: "false to export only what is filed directly under `area`. Left out, every area under it is exported too.",
    },
    {
      name: "issue_ids",
      in: "body",
      type: "string[]",
      required: false,
      description: `The issues to export, by id (\`list_issues\` gives them) — up to ${MAX_EXPORT_ISSUE_IDS}: the issues themselves, the stamps filed under them and their checklists.`,
    },
    {
      name: "checklist_id",
      in: "body",
      type: "string",
      required: false,
      description:
        "The one checklist to export, by id (`list_checklists` gives it): the checklist, the stamps on it and the issues those stamps are filed under.",
    },
    {
      name: "year_from",
      in: "body",
      type: "integer",
      required: false,
      description:
        "The earliest year to export, included — a stamp is read by its year of issue, an issue by its own year. One with no year is left out of any span.",
    },
    { name: "year_to", in: "body", type: "integer", required: false, description: "The latest year to export, included." },
    {
      name: "include",
      in: "body",
      type: "string[]",
      required: true,
      values: CATALOGUE_EXPORT_KINDS,
      description:
        "The kinds of row the file carries, one or more. Ask only for what the work needs: every kind adds its rows to the file.",
    },
    {
      name: "edition",
      in: "body",
      type: "string",
      required: false,
      description:
        "With `prices`: only this catalogue edition's prices — named as `list_catalog_editions` names it (`Michel Polen 2024`), or its id. Left out, the prices of every edition are exported, each row saying its edition.",
    },
    {
      name: "format",
      in: "body",
      type: "string",
      required: false,
      values: CATALOGUE_EXPORT_FORMATS,
      description:
        "`jsonl` (the default): one JSON object per line, each saying its `kind`, every kind asked for in one file. `csv`: one table with a header line, so `include` must name one kind; a list is one cell joined with `; ` and `translatedNames` is a JSON object in its cell.",
    },
    {
      name: "include_specialised",
      in: "body",
      type: "boolean",
      required: false,
      description:
        "true to export specialised checklists too — finer goals such as every colour variant of one stamp. Left out, only standard checklists are exported; a checklist named by `checklist_id` is exported whatever its type.",
    },
  ],
  result: {
    kind: "object",
    description:
      "`url` (where to download the file — once, before `expiresAt`), `expiresAt`, `format`, and `rows`: how many rows of each kind asked for the file holds, as counted when the link was made — compare it with what was read to know the file arrived whole. Rows come in this order and carry these fields, a field with nothing to say left out. `issue`: `issueId`, `issueNo`, `name`, `translatedNames` (by language), `year`, `area`, `catalogRanges` (`Mi·PL 1384–1388`), `prefixes` and `joinedPrefixes` (as `update_issue` takes them). `stamp`: `stampId`, `stampNo` (`st 123`), `parentStampId` on a variant, `hasVariants` (an umbrella with variants under it), `name`, `translatedNames` (by language), `issuedYear`, `issuedMonth`, `issuedDay`, `denomination` and `perforation` (as printed), `color`, `watermark`, `paper` and `printing` (by name), `catalogNumbers` (every catalogue, labelled as everywhere, the area's primary first), `colnectId`, `issueFormat`, `issueId` (its first issue) and `area` — the date, the denomination, the perforation and the four named values are written as a `stamp_attributes` file of `create_import` takes them, and in csv all but `issuedYear` are the last columns. `checklist`: `checklistId`, `issueId` (absent on one spanning issues), `name`, `translatedNames`, `type` and `stampIds` — every stamp on it, in its order. `price`: `stampId`, `edition`, `condition`, `certificate` (absent for none), `format` (absent for the single), `amount` with `currency` or else `mark` (`nonexistent` or `undeterminable`), and `unsettled` on the price of a copy not yet settled under an umbrella that is also a main type; only recorded prices, nothing rolled up or derived. `copies`: `stampId`, `condition`, `copies`.",
  },
  handler: async (context, params) => exportCatalogue(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const catalogueExportOperations: readonly Operation[] = [
  exportCatalogueOperation,
];
