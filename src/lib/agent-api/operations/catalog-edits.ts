import "server-only";
import type { DbTransaction } from "../../db";
import { collectionDb } from "../../db-handles";
import { effectivePrimaryVendorId, effectiveVendorsForArea } from "../../area-vendor";
import { readCollectionAreas, type CollectionAreaData } from "../../areas";
import {
  AUTO_CREATE_MAX_STAMPS,
  parseCatalogNumberSpec,
  parseVariantNumberSpec,
  type CatalogNumberSpec,
  type VariantNumberMode,
} from "../../catalog-number";
import { CHECKLIST_ORDER } from "../../checklists";
import { getCollectionTranslationContext } from "../../contacts";
import {
  findCatalogDuplicatesForCandidates,
  findCatalogDuplicatesForStamp,
  type CatalogPrefixContext,
} from "../../duplicate-catalog";
import {
  addStampRangeToIssue,
  addVariantRangeToStamp,
  createIssue,
  updateIssue,
  type AutoCreateStampsInput,
  type JoinedChecklist,
} from "../../issues";
import { STAMP_ATTRIBUTE_KINDS, type StampAttributeInput, type StampAttributeKind } from "../../stamp-attribute-kinds";
import { getStampAttributeLists } from "../../stamp-attributes";
import { getStampSizePresets } from "../../stamp-size-presets";
import { updateStampWithCatalog } from "../../shell/stamp-tree-writes";
import type { TranslationValueMap } from "../../translations";
import { findPricedStampsBecomingUmbrellas } from "../../umbrella-prices";
import type { UmbrellaWithOwnPrices } from "../../umbrella-prices-question";
import { nothingToJoin, parseJoinedPrefixes, resolvedCatalogues, sameResolvedCatalogues } from "../area-reads";
import { checkBatchSize, countStatuses, parseLineFields, parsePairFields, refusalOf, refused, type BatchRefusal } from "../batch";
import {
  ISSUE_ENTRY_EXAMPLE,
  MAX_ISSUES_PER_CALL,
  MAX_STAMP_NUMBER_UPDATES,
  STAMP_ISSUE_FORMAT_UPDATE_EXAMPLE,
  STAMP_NAME_UPDATE_EXAMPLE,
  STAMP_UPDATE_CHANGES,
  STAMP_UPDATE_EXAMPLE,
  STAMP_UPDATE_FIELDS,
  checkDatePart,
  checkTranslationLanguage,
  duplicateCatalogNumbers,
  parseIssuePrefixes,
  parseKeyedEntries,
  parseTranslatedNames,
  prefixCollisions,
  splitCatalogNumberList,
  type DuplicateHolder,
  type PrefixCollision,
} from "../catalog-edits";
import { invalidRequest, isApiError, notFound } from "../errors";
import { NO_ISSUE_FORMAT, resolveIssueFormatWrite } from "../issue-formats";
import { optionalBoolean, optionalInteger, optionalString, parseParameters, requiredString, stringList } from "../params";
import { isUnknownVariantStamp, VARIANT_FLAG_SELECT } from "../../variant-classification";
import { presetVocabularyEntry } from "../size-reads";
import { acceptedNames, resolveVocabularyValue, type VocabularyEntry, type VocabularyName } from "../vocabulary";
import { loadIssueFormatEntries } from "./issue-formats";
import { collectionPath, loadCollectionHeader } from "./reads-shared";
import { readIssue, readStamp } from "./records";
import { loadStampLabels, resolveStampRefsEach, stampNoOf, stampIdFromRef } from "./stamp-refs";
import { compact, type AgentIssueDetail, type AgentStampDetail } from "../collection-reads";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";
import { logError } from "../../platform/server-log";

// Building the catalogue (#1438): create an issue with the stamps its catalogue numbers generate,
// add stamps and variant runs to it, and correct names, translated names, catalogue numbers and
// attributes — so the catalogue an assistant can read off a page is not retyped by the collector.
//
// **Every write is the app's own.** An issue is `createIssue`, a range is `addStampRangeToIssue`, a
// variant run is `addVariantRangeToStamp`, an issue edit is `updateIssue` and a stamp edit is
// `updateStampWithCatalog` — the issue form's, the add-range dialog's, the variant-range dialog's and
// the two edit dialogs' writes. What this module adds is what those dialogs do in their server
// actions before they write: the spec parse, the same-span rule, the dialog's stamp cap, the year
// bounds, and the duplicate check — each read here so its refusal is written for an agent.
//
// **Nothing is deleted and nothing is moved here** (#1438): this module deletes, moves and reorders
// nothing — a new stamp takes the issue's order as the dialogs' generation gives it. The moves and
// deletes later issues allowed live in their own modules — the variant tree in `variant-tree.ts`
// (#2140, #2171), a stamp between issues and an empty issue in `issue-tree.ts` (#2169, #2172) — and
// `tests/unit/agent-api-operation-boundary.test.ts` keeps every other one out of every module.
//
// **An edit restates what it does not change.** `updateIssue` and `updateStampWithCatalog` replace
// the name, the year and — for a stamp — every catalogue number, because that is what an edit dialog
// submits. So each edit reads the record first and sends back whatever the agent left alone: only
// what is sent changes.
//
// **An issue's own prefix per catalogue (#377) is set the same way** (#1606): `prefixes` takes
// `"Mi: GG"` for a prefix of its own and `"Mi"` to follow the area's again, only the catalogues sent
// change, and `updateIssue` is handed the whole set back, since it replaces it. A prefix that would
// give one of the issue's stamps a number the collection already has is refused before anything is
// written — the issue form checks only the stamps it is about to generate, and an agent that
// re-prefixes a whole series has no warning to read. Whether an own prefix joins its numbers with no
// space (#2657, #2658) is `joined_prefixes` beside it — `"Mi: true"` — and a prefix sent without it
// keeps its joining, a new one starting with the space.

// ── The collection's side ──────────────────────────────────────────────────

export interface CatalogueWorld {
  areas: CollectionAreaData[];
  vendors: VocabularyEntry[];
}

export async function loadCatalogueWorld(context: OperationContext): Promise<CatalogueWorld> {
  const [areas, vendors] = await Promise.all([
    readCollectionAreas(context.collectionId),
    collectionDb(context.collectionId).catalogVendor.findMany({
      where: { collectionId: context.collectionId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, abbreviation: true },
    }),
  ]);
  return { areas, vendors };
}

/**
 * The catalogues an area keeps — its own and those it inherits, which is exactly what the issue and
 * stamp forms offer a number field for (`effectiveVendorsForArea`).
 */
function areaCatalogues(world: CatalogueWorld, areaId: string): VocabularyEntry[] {
  const kept = new Set(effectiveVendorsForArea(world.areas, areaId).map((entry) => entry.catalogVendorId));
  return world.vendors.filter((vendor) => kept.has(vendor.id));
}

function catalogueNames(world: CatalogueWorld) {
  return {
    catalogues: new Map(world.vendors.map((vendor) => [vendor.id, vendor.abbreviation ?? vendor.name])),
    books: new Map<string, string>(),
  };
}

function areaName(world: CatalogueWorld, areaId: string): string {
  return world.areas.find((area) => area.id === areaId)?.name ?? areaId;
}

/**
 * The catalogue a key names, among those the area keeps. A catalogue the collection has but this
 * area does not keep is refused in its own words: the collector's forms offer no field for it, so a
 * number there would be one nobody could see or correct on the stamp's own screen.
 */
function resolveAreaCatalogue(
  world: CatalogueWorld,
  areaId: string,
  key: string,
  parameter: string
): string {
  const kept = areaCatalogues(world, areaId);
  if (kept.length === 0) {
    throw invalidRequest(
      `The area "${areaName(world, areaId)}" keeps no catalogue, so it has nowhere to record a number. The collector sets an area's catalogues on the Areas screen.`
    );
  }
  const vendorId = resolveVocabularyValue(key, world.vendors, { vocabulary: "catalog vendor", parameter });
  if (!kept.some((vendor) => vendor.id === vendorId)) {
    throw invalidRequest(
      `The area "${areaName(world, areaId)}" does not keep the catalogue "${key}", so a number in it would have no field on the collector's screens. Use one of the catalogues it keeps.`,
      acceptedNames(kept)
    );
  }
  return vendorId;
}

/** One catalogue's entry parsed in the issue form's own syntax (#452): ranges and single numbers. */
interface CatalogueSpec {
  readonly catalogVendorId: string;
  readonly key: string;
  readonly spec: CatalogNumberSpec;
}

function parseCatalogueSpecs(
  world: CatalogueWorld,
  areaId: string,
  entries: readonly string[],
  parameter: string
): CatalogueSpec[] {
  return parseKeyedEntries(entries, parameter, "catalogue", "Mi: 100-105").map(({ key, value }) => {
    const catalogVendorId = resolveAreaCatalogue(world, areaId, key, parameter);
    const spec = parseCatalogNumberSpec(value);
    if ("error" in spec) {
      throw invalidRequest(`"${parameter}" entry "${key}: ${value}" cannot be read: ${spec.error}`);
    }
    return { catalogVendorId, key, spec };
  });
}

/**
 * The stamps a set of specs generates, matched across catalogues by position — the issue form's and
 * the add-range dialog's rule (#70, #219), so every catalogue generating stamps must span the same
 * number of them, and a run is capped at the dialog's `AUTO_CREATE_MAX_STAMPS`.
 */
function generatedStamps(specs: readonly CatalogueSpec[], parameter: string): AutoCreateStampsInput {
  const counts = new Set(specs.map((entry) => entry.spec.numbers.length));
  if (counts.size > 1) {
    throw invalidRequest(
      `The catalogues in "${parameter}" generate different numbers of stamps (${specs
        .map((entry) => `${entry.key}: ${entry.spec.numbers.length}`)
        .join(", ")}). Stamps are matched across catalogues by position, so every catalogue that generates them must span the same count. Name the ones that do in "stamps_from", or correct the ranges.`
    );
  }
  const count = specs[0].spec.numbers.length;
  if (count > AUTO_CREATE_MAX_STAMPS) {
    throw invalidRequest(
      `"${parameter}" generates ${count} stamps and at most ${AUTO_CREATE_MAX_STAMPS} are created in one call, as in the collector's own dialog. Split the run into several calls.`
    );
  }
  return {
    count,
    vendors: specs.map((entry) => ({ catalogVendorId: entry.catalogVendorId, numbers: entry.spec.numbers })),
  };
}

/**
 * Refuse numbers that already exist in the same catalogue under the same prefix — the catalogue
 * identity duplicate detection compares (#85) and the resolver answers from (#1037). Refused
 * whatever the collection's duplicate setting is: see `duplicateCatalogNumbers`.
 */
async function refuseDuplicates(
  context: OperationContext,
  prefixContext: CatalogPrefixContext,
  candidates: { catalogVendorId: string; number: string }[]
): Promise<void> {
  if (candidates.length === 0) return;
  const groups = await findCatalogDuplicatesForCandidates(
    context.ownerId,
    context.collectionId,
    prefixContext,
    candidates,
    null
  );
  if (groups.length > 0) throw duplicateCatalogNumbers(groups);
}

function candidatesOf(input: AutoCreateStampsInput): { catalogVendorId: string; number: string }[] {
  return input.vendors.flatMap((vendor) =>
    vendor.numbers.map((number) => ({ catalogVendorId: vendor.catalogVendorId, number }))
  );
}

/**
 * The issue-level prefixes sent in `prefixes`, by catalogue id among those the area keeps: a string
 * gives the catalogue a prefix of its own, null hands it back to the area. Null when none was sent.
 */
function prefixWrites(
  world: CatalogueWorld,
  areaId: string,
  params: ParsedParams
): Map<string, string | null> | null {
  const entries = stringList(params, "prefixes");
  if (entries.length === 0) return null;
  const out = new Map<string, string | null>();
  for (const { key, prefix } of parseIssuePrefixes(entries, "prefixes")) {
    const vendorId = resolveAreaCatalogue(world, areaId, key, "prefixes");
    if (out.has(vendorId)) {
      throw invalidRequest(`"prefixes" names the catalogue "${key}" twice. Send one entry per catalogue.`);
    }
    out.set(vendorId, prefix);
  }
  return out;
}

/** One of the issue's own prefixes as it will be written: the text, and its joining — undefined where
 * nothing said, so `updateIssue` keeps the stored one (a new prefix starts with the space). */
interface OwnPrefix {
  prefix: string;
  joined?: boolean;
}

/**
 * Apply `joined_prefixes` (#2658) to the issue's own prefixes as they will be written. A catalogue
 * named must have a prefix of its own on the issue after the write: the joining belongs to the
 * prefix, and an issue that follows its area's follows its joining too.
 */
function applyJoinedPrefixes(
  world: CatalogueWorld,
  areaId: string,
  params: ParsedParams,
  own: Map<string, OwnPrefix>
): boolean {
  const entries = parseJoinedPrefixes(stringList(params, "joined_prefixes"), "joined_prefixes");
  for (const { key, joined } of entries) {
    const vendorId = resolveAreaCatalogue(world, areaId, key, "joined_prefixes");
    const current = own.get(vendorId);
    if (!current) {
      throw nothingToJoin(
        `"${key}" on this issue`,
        "joined_prefixes",
        `Give the issue a prefix of its own there in "prefixes" — "${key}: DR D" — or set the joining on its area with \`update_area\`, whose prefix it follows.`
      );
    }
    own.set(vendorId, { ...current, joined });
  }
  return entries.length > 0;
}

/** The catalogue prefix one of the area's catalogues resolves to under an issue's own set. */
function resolvedPrefix(
  entry: { catalogVendorId: string; prefix: string | null },
  own: ReadonlyMap<string, OwnPrefix>
): string | null {
  return own.get(entry.catalogVendorId)?.prefix || entry.prefix || null;
}

/**
 * Refuse an issue prefix change that would give one of the issue's stamps a catalogue identity —
 * catalogue, prefix, number (#85) — another stamp of the collection already has. Only the catalogues
 * whose resolved prefix actually changes are checked, so a duplicate the collection already carries
 * does not block an unrelated change; the issue's own stamps are never counted against each other,
 * since they all take the new prefix together.
 */
async function refusePrefixCollisions(
  context: OperationContext,
  world: CatalogueWorld,
  issue: { id: string; collectionAreaId: string },
  current: ReadonlyMap<string, OwnPrefix>,
  next: ReadonlyMap<string, OwnPrefix>
): Promise<void> {
  const changed = effectiveVendorsForArea(world.areas, issue.collectionAreaId)
    .filter((entry) => resolvedPrefix(entry, current) !== resolvedPrefix(entry, next))
    .map((entry) => entry.catalogVendorId);
  if (changed.length === 0) return;
  const members = await collectionDb(context.collectionId).stamp.findMany({
    where: { collectionId: context.collectionId, issueMemberships: { some: { issueId: issue.id } } },
    select: {
      id: true,
      stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
      catalogNumbers: { where: { catalogVendorId: { in: changed } }, select: { catalogVendorId: true, number: true } },
    },
  });
  const memberIds = new Set(members.map((stamp) => stamp.id));
  // A stamp's identity resolves through its own primary area, as duplicate detection reads it, so
  // the candidates are checked once per area the issue's stamps sit in — in practice the issue's.
  const byArea = new Map<string | null, typeof members>();
  for (const stamp of members) {
    const areaId = (stamp.stampAreaLinks.find((link) => link.isPrimary) ?? stamp.stampAreaLinks[0])?.collectionAreaId ?? null;
    byArea.set(areaId, [...(byArea.get(areaId) ?? []), stamp]);
  }
  // The joining (#2657) does not enter a catalog identity; it only labels the refusal's numbers.
  const prefixes = Object.fromEntries(
    [...next].map(([vendorId, own]) => [vendorId, { prefix: own.prefix, joined: own.joined ?? false }])
  );
  const collisions: PrefixCollision[] = [];
  for (const [areaId, stamps] of byArea) {
    const candidates = stamps.flatMap((stamp) => stamp.catalogNumbers);
    if (candidates.length === 0) continue;
    const groups = await findCatalogDuplicatesForCandidates(
      context.ownerId,
      context.collectionId,
      { areaId, prefixes },
      candidates,
      null
    );
    for (const group of groups) {
      const holders: DuplicateHolder[] = group.stamps.filter((stamp) => !memberIds.has(stamp.stampId));
      if (holders.length === 0) continue;
      const issueStampIds = stamps
        .filter((stamp) =>
          stamp.catalogNumbers.some((row) => row.catalogVendorId === group.catalogVendorId && row.number.trim() === group.number)
        )
        .map((stamp) => stamp.id);
      collisions.push({ label: group.label, issueStampIds, holders });
    }
  }
  if (collisions.length > 0) throw prefixCollisions(collisions);
}

const PREFIXES_SYNTAX =
  '`"catalogue: prefix"` gives the issue a prefix of its own in that catalogue — `"Mi: GG"` — and the bare catalogue, `"Mi"`, has it follow its area\'s prefix again. An issue cannot state *no prefix*: `"Mi: -"` is refused, and is the area\'s to say with `update_area`.';

/** The size presets of one call's collection, read once a call: a file of issues names one a row (#3110). */
const sizePresetsOfCall = new WeakMap<OperationContext, ReturnType<typeof getStampSizePresets>>();

async function resolveSizePreset(context: OperationContext, ref: string): Promise<string> {
  let known = sizePresetsOfCall.get(context);
  if (!known) {
    known = getStampSizePresets(context.ownerId, context.collectionId);
    sizePresetsOfCall.set(context, known);
  }
  const presets = await known;
  return resolveVocabularyValue(ref, presets.map(presetVocabularyEntry), {
    vocabulary: "size preset",
    parameter: "size_preset",
  });
}

/** A stamp this call created, as the collector reads it. */
export interface AgentCreatedStamp {
  readonly stampId: string;
  readonly stampNo: number;
  readonly catalogNumbers: readonly string[];
}

async function createdStamps(
  context: OperationContext,
  stampIds: readonly string[]
): Promise<AgentCreatedStamp[]> {
  const labels = await loadStampLabels(context, stampIds);
  return stampIds.map((stampId) => ({
    stampId,
    stampNo: stampNoOf(labels, stampId),
    catalogNumbers: labels.get(stampId)?.catalogNumbers ?? [],
  }));
}

/** The languages of one call's collection, read once a call: a file import reads them for every
 *  row that carries translated names (#3109), and a call's context is made anew for each call. */
const languagesOfCall = new WeakMap<OperationContext, Promise<{ languages: string[]; defaultLanguage: string }>>();

export async function translationLanguages(context: OperationContext) {
  let known = languagesOfCall.get(context);
  if (!known) {
    known = getCollectionTranslationContext(context.ownerId, context.collectionId).then(({ titleLanguages, defaultLanguage }) => ({
      languages: titleLanguages,
      defaultLanguage,
    }));
    languagesOfCall.set(context, known);
  }
  return known;
}

/**
 * The translated names an edit or a creation writes: `names` sets, `clear_names` removes. A language
 * named in both is refused rather than decided.
 */
export async function translationWrites(
  context: OperationContext,
  params: ParsedParams
): Promise<TranslationValueMap | undefined> {
  const names = stringList(params, "names");
  const cleared = stringList(params, "clear_names");
  if (names.length === 0 && cleared.length === 0) return undefined;
  const { languages, defaultLanguage } = await translationLanguages(context);
  const set = parseTranslatedNames(names, "names", languages, defaultLanguage);
  const writes: TranslationValueMap = {};
  for (const [language, name] of set) writes[language] = { name };
  for (const raw of cleared) {
    const language = checkTranslationLanguage(raw, "clear_names", languages, defaultLanguage);
    if (set.has(language)) {
      throw invalidRequest(`The language "${language}" is both in "names" and in "clear_names". Send one or the other.`);
    }
    writes[language] = { name: null };
  }
  return writes;
}

export const NAMES_PARAMETER: ParameterSpec = {
  name: "names",
  in: "body",
  type: "string[]",
  required: false,
  description:
    'The name in other languages, one `"language: name"` entry each — `["de: Freimarken"]`. Only the languages this collection lists or prints in are accepted, never its own language, which is `name`.',
};

export const CLEAR_NAMES_PARAMETER: ParameterSpec = {
  name: "clear_names",
  in: "body",
  type: "string[]",
  required: false,
  description: 'Languages whose translated name to take off — `["de"]`. The name then reads in the collection\'s own language there.',
};

function prefixesParameter(description: string): ParameterSpec {
  return { name: "prefixes", in: "body", type: "string[]", required: false, description };
}

function joinedPrefixesParameter(description: string): ParameterSpec {
  return { name: "joined_prefixes", in: "body", type: "string[]", required: false, description };
}

function catalogNumbersParameter(description: string, required = false): ParameterSpec {
  return { name: "catalog_numbers", in: "body", type: "string[]", required, description };
}

const SIZE_PRESET_PARAMETER: ParameterSpec = {
  name: "size_preset",
  in: "body",
  type: "string",
  required: false,
  description:
    "A size preset every stamp created here is given — its id, its name, or its pair as `list_size_presets` labels it. Optional; without it the stamps state no size.",
};

const NUMBERS_SYNTAX =
  'written as the collector\'s issue form reads them: comma-separated ranges or single numbers, `"Mi: 100-105, 107"`, suffixed runs such as `"Mi: 2895A-2897A, 2895B-2897B"` included.';

// ── Creating an issue ──────────────────────────────────────────────────────

/** An issue `create_issue` would make, every rule of the call checked but one: whether a stamp it
 *  generates is one the collection has ({@link refuseDuplicates}, over `candidates`). */
export interface IssueCreationPlan {
  readonly areaId: string;
  readonly areaName: string;
  readonly data: Parameters<typeof createIssue>[3];
  /** Where the generated stamps' numbers get their prefixes: the area, and the prefixes sent. */
  readonly prefixContext: CatalogPrefixContext;
  /** The numbers the generated stamps would take — none when the call generates no stamps. */
  readonly candidates: { catalogVendorId: string; number: string }[];
  /** How many stamps the call generates. */
  readonly stampCount: number;
}

/**
 * `create_issue`'s body read and checked, nothing written: the area, the year, the names, each
 * catalogue's numbers, the stamps they generate and the prefixes they are filed under. What
 * `create_issue` runs before its write, and what a file import's preview runs for each row of
 * issues (#3110) — which finds the duplicates itself, over the whole file at once.
 */
export async function planIssueCreation(
  context: OperationContext,
  world: CatalogueWorld,
  params: ParsedParams
): Promise<IssueCreationPlan> {
  const areaEntries = world.areas.map((area) => ({ id: area.id, name: area.name, label: area.titleName ?? undefined }));
  const areaId = resolveVocabularyValue(requiredString(params, "area"), areaEntries, {
    vocabulary: "area",
    parameter: "area",
  });
  const area = world.areas.find((row) => row.id === areaId)!;
  if (!area.assignable) {
    const children = world.areas.filter((row) => row.parentId === areaId && row.assignable);
    throw invalidRequest(
      `"${area.name}" is a grouping-only area: it organises the areas under it and holds no issues itself. Create the issue in one of the areas under it.`,
      acceptedNames(children)
    );
  }

  const yearValue = optionalInteger(params, "year");
  const year = yearValue === null ? null : checkDatePart(yearValue, "year", "year");
  const name = optionalString(params, "name");
  const translations = await translationWrites(context, params);

  const specs = parseCatalogueSpecs(world, areaId, stringList(params, "catalog_numbers"), "catalog_numbers");
  const generate = optionalBoolean(params, "generate_stamps") ?? true;
  const fromKeys = stringList(params, "stamps_from");
  if (!generate && fromKeys.length > 0) {
    throw invalidRequest('"stamps_from" names catalogues to generate stamps from, and "generate_stamps" is false. Send one or the other.');
  }
  let generating: CatalogueSpec[] = [];
  if (generate && specs.length > 0) {
    if (fromKeys.length === 0) {
      generating = specs;
    } else {
      generating = fromKeys.map((key) => {
        const vendorId = resolveAreaCatalogue(world, areaId, key, "stamps_from");
        const found = specs.find((entry) => entry.catalogVendorId === vendorId);
        if (!found) {
          throw invalidRequest(
            `"stamps_from" names "${key}", which has no entry in "catalog_numbers". Stamps are generated from the numbers given there.`,
            specs.map((entry) => entry.key)
          );
        }
        return found;
      });
    }
  }
  const autoCreateStamps = generating.length > 0 ? generatedStamps(generating, "catalog_numbers") : undefined;
  // On a new issue a bare catalogue in `prefixes` is what it would do anyway: follow the area.
  const own = new Map<string, OwnPrefix>(
    [...(prefixWrites(world, areaId, params) ?? [])].flatMap(([catalogVendorId, prefix]) =>
      prefix === null ? [] : [[catalogVendorId, { prefix }] as const]
    )
  );
  applyJoinedPrefixes(world, areaId, params, own);
  const ownPrefixes = [...own].map(([catalogVendorId, { prefix, joined }]) => ({
    catalogVendorId,
    areaPrefix: prefix,
    prefixJoined: joined ?? false,
  }));

  const presetRef = optionalString(params, "size_preset");
  if (presetRef !== null && !autoCreateStamps) {
    throw invalidRequest('"size_preset" sizes the stamps this call creates, and it creates none. Send "catalog_numbers" to generate stamps, or leave "size_preset" out.');
  }
  const sizePresetId = presetRef !== null ? await resolveSizePreset(context, presetRef) : null;

  return {
    areaId,
    areaName: area.name,
    data: {
      name,
      year,
      catalogNumbers: specs.map((entry) => ({
        catalogVendorId: entry.catalogVendorId,
        firstNumber: entry.spec.declared.firstNumber,
        lastNumber: entry.spec.declared.lastNumber,
      })),
      catalogPrefixes: ownPrefixes,
      translations,
      autoCreateStamps,
      sizePresetId,
    },
    // The prefixes sent decide the generated stamps' identity, as the create form's typed fields do (#377).
    prefixContext: {
      areaId,
      prefixes: Object.fromEntries(
        ownPrefixes.map((row) => [row.catalogVendorId, { prefix: row.areaPrefix, joined: row.prefixJoined }])
      ),
    },
    candidates: autoCreateStamps ? candidatesOf(autoCreateStamps) : [],
    stampCount: autoCreateStamps?.count ?? 0,
  };
}

/**
 * `create_issue`'s write: the body checked ({@link planIssueCreation}), its generated stamps
 * refused where the collection has one, and the issue created — answering its id and its stamps'.
 * `alongside` runs in the transaction that creates the issue (#3110): a file import records there
 * that its row was written, so an issue is never created twice. Where it is absent this is
 * `create_issue` without the reading back.
 */
export async function createPlannedIssue(
  context: OperationContext,
  world: CatalogueWorld,
  params: ParsedParams,
  alongside?: (tx: DbTransaction, created: { id: string; stampIds: string[] }) => Promise<void>
): Promise<{ id: string; stampIds: string[] }> {
  const plan = await planIssueCreation(context, world, params);
  await refuseDuplicates(context, plan.prefixContext, plan.candidates);
  return createIssue(context.ownerId, context.collectionId, plan.areaId, plan.data, alongside ? { alongside } : {});
}

export async function createIssueFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentIssueDetail & { createdStamps: AgentCreatedStamp[] }> {
  const created = await createPlannedIssue(context, await loadCatalogueWorld(context), params);
  const issue = await readIssue(context, Object.freeze({ issue_id: created.id }));
  return { ...issue, createdStamps: await createdStamps(context, created.stampIds) };
}

export const createIssueOperation: Operation = {
  name: "create_issue",
  method: "POST",
  path: "/issues",
  description: `Create an issue — a series — in an area, the way the collector's Add issue form does: a year, a name, each catalogue's numbers ${NUMBERS_SYNTAX} and, where a catalogue files this series under another prefix than the rest of its area, the issue's own prefix there. Those numbers declare the issue's range in each catalogue and generate its stamps, one per number, matched across catalogues by position and put on the issue's checklist. A catalogue number this collection already has — the same catalogue and prefix — is refused with the stamp that has it: call \`resolve_catalog_numbers\` first, and never create what it finds. Nothing created here can be deleted through this API.`,
  writes: true,
  parameters: [
    {
      name: "area",
      in: "body",
      type: "string",
      required: true,
      description: "The area the issue belongs to, by name or id from `get_collection_vocabulary`. A grouping-only area (`assignable: false`) holds no issues and is refused.",
    },
    { name: "year", in: "body", type: "integer", required: false, description: "The year of issue, 1840–2100." },
    { name: "name", in: "body", type: "string", required: false, description: "The issue's name in the collection's own language." },
    NAMES_PARAMETER,
    catalogNumbersParameter(
      `One entry per catalogue, \`"catalogue: numbers"\`, the catalogue by name or abbreviation among those the area keeps, the numbers ${NUMBERS_SYNTAX}`
    ),
    {
      name: "stamps_from",
      in: "body",
      type: "string[]",
      required: false,
      description:
        "The catalogues whose numbers generate the stamps. Defaults to every catalogue in `catalog_numbers`; name fewer when a catalogue numbers the series differently and should only declare its range.",
    },
    {
      name: "generate_stamps",
      in: "body",
      type: "boolean",
      required: false,
      description: "Send false to create the issue with its declared ranges and no stamps. Defaults to true.",
    },
    SIZE_PRESET_PARAMETER,
    prefixesParameter(
      `The issue's own prefix in a catalogue its area keeps, one entry per catalogue: ${PREFIXES_SYNTAX} A catalogue not named follows the area. The prefix applies to the stamps generated here.`
    ),
    joinedPrefixesParameter(
      "Whether an own prefix sent in `prefixes` joins its numbers with no space, one entry per catalogue: `\"Mi: true\"` reads `Mi·DR D12`. A prefix not named here keeps the space, `Mi·DR D 12`."
    ),
  ],
  result: {
    kind: "object",
    description:
      "The issue as `get_issue` reads it, and `createdStamps` — each stamp created, with its id and its catalogue numbers, in the order the numbers were given.",
  },
  handler: async (context, params) => createIssueFromParams(context, params),
};

// ── Adding stamps and variants ─────────────────────────────────────────────

const ISSUE_SELECT = {
  id: true,
  name: true,
  year: true,
  collectionAreaId: true,
  catalogNumbers: { select: { catalogVendorId: true, firstNumber: true, lastNumber: true } },
  catalogPrefixes: { select: { catalogVendorId: true, areaPrefix: true, prefixJoined: true } },
} as const;

function unknownIssue(issueId: string) {
  return notFound(
    `No issue with id "${issueId}" is in this token's collection. Use \`search_collection\` or \`get_stamp\` to find the right id.`
  );
}

async function loadIssue(context: OperationContext, issueId: string) {
  const issue = await collectionDb(context.collectionId).issue.findFirst({
    where: { id: issueId, collectionId: context.collectionId },
    select: ISSUE_SELECT,
  });
  if (!issue) throw unknownIssue(issueId);
  return issue;
}

/** The stamp a run of variants hangs under, with what its rules ask of it. */
interface BaseStamp {
  readonly id: string;
  readonly catalogNumbers: readonly { catalogVendorId: string; number: string }[];
  readonly issueMemberships: readonly { issueId: string }[];
  readonly variants: Parameters<typeof isUnknownVariantStamp>[0]["variants"];
}

/**
 * What `add_issue_stamps` and `add_stamp_variants` read of the collection before they write: the
 * issues, each with its own checklists, the base stamps and the subtypes. Loaded at once for
 * everything the caller names — one issue or stamp for a call of the tool, a whole file's for an
 * import's preview (#3789) — so both are judged by the same rules over the same reading.
 */
export interface AddSources {
  readonly issues: ReadonlyMap<string, { readonly id: string; readonly collectionAreaId: string }>;
  readonly checklists: ReadonlyMap<string, readonly { readonly id: string; readonly name: string }[]>;
  readonly stamps: ReadonlyMap<string, BaseStamp>;
  readonly subtypes: readonly { readonly id: string; readonly name: string; readonly isDefault: boolean; readonly actsAsVariant: boolean }[];
}

/** How many ids one statement of {@link loadAddSources} asks about. */
const SOURCE_BATCH = 1_000;

async function inBatches<T>(ids: readonly string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const wanted = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < wanted.length; i += SOURCE_BATCH) out.push(...(await read(wanted.slice(i, i + SOURCE_BATCH))));
  return out;
}

export async function loadAddSources(
  context: OperationContext,
  named: { readonly issueIds?: readonly string[]; readonly stampIds?: readonly string[] }
): Promise<AddSources> {
  const { collectionId } = context;
  const db = collectionDb(collectionId);
  const stamps: BaseStamp[] = await inBatches(named.stampIds ?? [], (chunk) =>
    db.stamp.findMany({
      where: { id: { in: chunk }, collectionId },
      select: {
        id: true,
        catalogNumbers: { select: { catalogVendorId: true, number: true } },
        issueMemberships: { select: { issueId: true }, orderBy: { issueId: "asc" } },
        variants: { select: VARIANT_FLAG_SELECT },
      },
    })
  );
  const issues = await inBatches([...(named.issueIds ?? []), ...stamps.flatMap((stamp) => stamp.issueMemberships.map((row) => row.issueId))], (chunk) =>
    db.issue.findMany({ where: { id: { in: chunk }, collectionId }, select: { id: true, collectionAreaId: true } })
  );
  // Only the stamps added straight to an issue join a checklist, and only variants carry a subtype.
  const checklists = await inBatches(named.issueIds ?? [], (chunk) =>
    db.checklist.findMany({
      where: { collectionId, issueId: { in: chunk } },
      orderBy: [...CHECKLIST_ORDER],
      select: { id: true, name: true, issueId: true },
    })
  );
  const subtypes =
    stamps.length === 0
      ? []
      : await db.stampSubtype.findMany({
          where: { collectionId },
          orderBy: { sortOrder: "asc" },
          select: { id: true, name: true, isDefault: true, actsAsVariant: true },
        });
  const byIssue = new Map<string, { id: string; name: string }[]>();
  for (const { id, name, issueId } of checklists) {
    if (issueId === null) continue;
    byIssue.set(issueId, [...(byIssue.get(issueId) ?? []), { id, name }]);
  }
  return {
    issues: new Map(issues.map((issue) => [issue.id, issue])),
    checklists: byIssue,
    stamps: new Map(stamps.map((stamp) => [stamp.id, stamp])),
    subtypes,
  };
}

/** What `add_issue_stamps`' `checklist` says to put the new stamps on no checklist (#3677). */
const NO_CHECKLIST = "none";

/**
 * The checklist `add_issue_stamps` puts its stamps on (#3677): one of this issue's own, by id —
 * standard or specialised — or `none`. Left out, the write's default, the issue's first standard one.
 * Anything else, a checklist spanning issues included, is refused with the issue's own to choose from.
 */
function resolveAddChecklist(
  own: readonly { readonly id: string; readonly name: string }[],
  ref: string | null
): { checklistId?: string; noChecklist?: boolean } {
  if (ref === null) return {};
  const wanted = ref.trim();
  if (wanted.toLocaleLowerCase() === NO_CHECKLIST) return { noChecklist: true };
  if (own.some((checklist) => checklist.id === wanted)) return { checklistId: wanted };
  const choices =
    own.length === 0
      ? "The issue has no checklist yet"
      : `The issue's checklists are ${own.map((checklist) => `"${checklist.name}" (${checklist.id})`).join(", ")}`;
  throw invalidRequest(
    `"checklist" takes the id of one of this issue's own checklists or \`${NO_CHECKLIST}\`, and "${wanted}" is neither. ${choices}. No stamp was added.`,
    [...own.map((checklist) => checklist.id), NO_CHECKLIST]
  );
}

/** The checklist stamps just added to an issue joined, read back off the first of them. */
async function joinedChecklist(
  context: OperationContext,
  stampId: string
): Promise<{ checklistId: string; name: string } | null> {
  const entry = await collectionDb(context.collectionId).checklistStamp.findFirst({
    where: { stampId },
    select: { checklist: { select: { id: true, name: true } } },
  });
  return entry ? { checklistId: entry.checklist.id, name: entry.checklist.name } : null;
}

/** The stamps `add_issue_stamps` would add, every rule of the call checked but one: whether the
 *  collection already has one of their numbers ({@link refuseDuplicates}, over `candidates`). */
export interface IssueStampsPlan {
  readonly issueId: string;
  readonly input: AutoCreateStampsInput;
  readonly sizePresetId: string | null;
  readonly joins: { checklistId?: string; noChecklist?: boolean };
  readonly prefixContext: CatalogPrefixContext;
  readonly candidates: { catalogVendorId: string; number: string }[];
}

/**
 * `add_issue_stamps`' body read and checked, nothing written — what the tool runs before its write,
 * and what a file import's preview runs for each row (#3789), which finds the duplicates itself, over
 * the whole file at once.
 */
export async function planIssueStamps(
  context: OperationContext,
  world: CatalogueWorld,
  sources: AddSources,
  params: ParsedParams
): Promise<IssueStampsPlan> {
  const issueId = requiredString(params, "issue_id");
  const issue = sources.issues.get(issueId);
  if (!issue) throw unknownIssue(issueId);
  const specs = parseCatalogueSpecs(world, issue.collectionAreaId, stringList(params, "catalog_numbers"), "catalog_numbers");
  const input = generatedStamps(specs, "catalog_numbers");
  const presetRef = optionalString(params, "size_preset");
  return {
    issueId: issue.id,
    input,
    sizePresetId: presetRef !== null ? await resolveSizePreset(context, presetRef) : null,
    joins: resolveAddChecklist(sources.checklists.get(issue.id) ?? [], optionalString(params, "checklist")),
    prefixContext: { areaId: issue.collectionAreaId, issueId: issue.id },
    candidates: candidatesOf(input),
  };
}

/** `add_issue_stamps`' write: the numbers the collection has refused, and the stamps added.
 *  `alongside` runs in the transaction that creates them, as {@link createPlannedIssue}'s does. */
export async function addPlannedIssueStamps(
  context: OperationContext,
  plan: IssueStampsPlan,
  alongside?: (tx: DbTransaction, created: { stampIds: string[]; checklist: JoinedChecklist | null }) => Promise<void>
): Promise<string[]> {
  await refuseDuplicates(context, plan.prefixContext, plan.candidates);
  return addStampRangeToIssue(context.ownerId, context.collectionId, plan.issueId, plan.input, {
    sizePresetId: plan.sizePresetId,
    ...plan.joins,
    alongside,
  });
}

export async function addIssueStampsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{
  issueId: string;
  path: string;
  checklist: { checklistId: string; name: string } | null;
  createdStamps: AgentCreatedStamp[];
}> {
  const sources = await loadAddSources(context, { issueIds: [requiredString(params, "issue_id")] });
  const plan = await planIssueStamps(context, await loadCatalogueWorld(context), sources, params);
  const stampIds = await addPlannedIssueStamps(context, plan);
  const header = await loadCollectionHeader(context);
  return {
    issueId: plan.issueId,
    path: collectionPath(header, `/issues/${plan.issueId}`),
    checklist: await joinedChecklist(context, stampIds[0]),
    createdStamps: await createdStamps(context, stampIds),
  };
}

export const addIssueStampsOperation: Operation = {
  name: "add_issue_stamps",
  method: "POST",
  path: "/issues/{issue_id}/stamps",
  description: `Add stamps to an existing issue, one per catalogue number, the way the issue's Add range dialog does — a single number adds one stamp. Each catalogue's numbers are ${NUMBERS_SYNTAX} — so a dash always reads as a range here; a stamp whose own number is written like one (a se-tenant strip catalogued as \`1022B-1025B\`) is added under another of its numbers and given that one with \`update_stamp\`, which takes a number as written. New stamps go at the end of the issue's order and on its first standard checklist — or on the one named in \`checklist\`, or on none — and take the issue's year. A catalogue number this collection already has is refused with the stamp that has it. The issue's declared range is not widened; correct it with \`update_issue\`. For stamps of more than a few issues, send one file instead: \`create_import\` with \`kind\` \`issue_stamps\`, a row a call of this tool.`,
  writes: true,
  parameters: [
    { name: "issue_id", in: "path", type: "string", required: true, description: "The issue's id, as `search_collection` or `get_stamp` reports it." },
    catalogNumbersParameter(
      "One entry per catalogue, `\"catalogue: numbers\"`, among the catalogues the issue's area keeps. Every catalogue given must span the same number of stamps.",
      true
    ),
    SIZE_PRESET_PARAMETER,
    {
      name: "checklist",
      in: "body",
      type: "string",
      required: false,
      description:
        "The checklist the new stamps join: the id of one of this issue's own, standard or specialised, from `list_checklists` or `get_issue`, or `none` for no checklist. Left out, they join the issue's first standard checklist, created when it has none. A checklist spanning issues is refused; put stamps on one with `add_checklist_stamps`.",
    },
  ],
  result: {
    kind: "object",
    description: "`createdStamps` — each stamp created, with its id and catalogue numbers, in the order the numbers were given — `checklist`, the one they joined, by `checklistId` and `name`, null with `none` — and the issue's `path` in the app.",
  },
  handler: async (context, params) => addIssueStampsFromParams(context, params),
};

/**
 * The subtype a reference names, by id or name, as the variant range dialog and the stamp form
 * offer them — the collection's whole dictionary, in its order, so a refusal lists them as Settings
 * does. `add_stamp_variants` reads the same dictionary through {@link loadAddSources}, so a name one
 * accepts the other accepts too.
 */
async function resolveSubtype(context: OperationContext, ref: string): Promise<string> {
  const subtypes = await collectionDb(context.collectionId).stampSubtype.findMany({
    where: { collectionId: context.collectionId },
    orderBy: { sortOrder: "asc" },
    select: { id: true, name: true },
  });
  return resolveVocabularyValue(ref, subtypes, { vocabulary: "subtype", parameter: "subtype" });
}

/** The parent's own prices an edit left in place when it made the parent an umbrella (#1573). */
export interface AgentOwnPricesKept {
  readonly priceCount: number;
  readonly editions: string[];
  readonly note: string;
}

const OWN_PRICES_KEPT_NOTE =
  "The base stamp became an umbrella with catalogue prices of its own, and they were kept. A price recorded on an umbrella overrides the value rolled up from its variants, so its value no longer follows them. Ask the collector whether to clear them, and clear them with `clear_catalog_prices` if so.";

function ownPricesKept(umbrellas: readonly { priceCount: number; editions: string[] }[]): AgentOwnPricesKept | null {
  const [umbrella] = umbrellas;
  return umbrella ? { priceCount: umbrella.priceCount, editions: umbrella.editions, note: OWN_PRICES_KEPT_NOTE } : null;
}

function unknownStamp(stampId: string) {
  return notFound(
    `No stamp with id "${stampId}" is in this token's collection. Use \`search_collection\` or \`resolve_catalog_numbers\` to find the right id.`
  );
}

async function loadStamp(context: OperationContext, stampId: string) {
  const stamp = await collectionDb(context.collectionId).stamp.findFirst({
    where: { id: stampId, collectionId: context.collectionId },
    select: {
      id: true,
      name: true,
      parentId: true,
      issuedDay: true,
      issuedMonth: true,
      issuedYear: true,
      catalogNumbers: { select: { catalogVendorId: true, number: true } },
      stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
      issueMemberships: { select: { issueId: true }, orderBy: { issueId: "asc" } },
      issueFormatId: true,
    },
  });
  if (!stamp) throw unknownStamp(stampId);
  return stamp;
}

const BASE_NOT_AN_UMBRELLA =
  '"base_can_be_main_type" is an umbrella\'s option, and the base stamp has no variants while these are not variants either — their subtype does not act as a variant. Pick a variant `subtype`, or leave the option out. Nothing was changed.';

/** The refusal of `base_can_be_main_type` on a base stamp the run leaves no umbrella. */
export function baseNotAnUmbrella() {
  return invalidRequest(BASE_NOT_AN_UMBRELLA);
}

/** The variants `add_stamp_variants` would add, every rule of the call checked but two: whether the
 *  collection has one of their numbers, and `needsUmbrella`. */
export interface StampVariantsPlan {
  readonly stampId: string;
  readonly issueId: string;
  readonly catalogVendorId: string;
  readonly numbers: string[];
  /** The subtype named, or null for the collection's default. */
  readonly subtypeId: string | null;
  readonly baseCanBeMainType: boolean | null;
  /** The run gives the base stamp its first variants. */
  readonly makesUmbrella: boolean;
  /** `base_can_be_main_type` was sent for a base stamp that is no umbrella and that this run makes
   *  none: {@link baseNotAnUmbrella}, unless an earlier row of the same file gives it a variant. */
  readonly needsUmbrella: boolean;
  readonly prefixContext: CatalogPrefixContext;
  readonly candidates: { catalogVendorId: string; number: string }[];
}

/**
 * `add_stamp_variants`' body read and checked, nothing written — what the tool runs before its
 * write, and what a file import's preview runs for each row (#3789). `stampId` is the base stamp
 * `stamp_id` names, already found.
 */
export function planStampVariants(world: CatalogueWorld, sources: AddSources, stampId: string, params: ParsedParams): StampVariantsPlan {
  const stamp = sources.stamps.get(stampId);
  if (!stamp) throw unknownStamp(stampId);
  const memberships = stamp.issueMemberships.map((row) => row.issueId);
  const issueParam = optionalString(params, "issue_id");
  let issueId: string;
  if (issueParam !== null) {
    if (!memberships.includes(issueParam)) {
      throw invalidRequest(
        `The stamp is not filed under the issue "${issueParam}", and a variant is filed where its base stamp is. Use one of its issues.`,
        memberships
      );
    }
    issueId = issueParam;
  } else if (memberships.length === 1) {
    issueId = memberships[0];
  } else if (memberships.length === 0) {
    throw invalidRequest("The stamp is filed under no issue, so its variants would have nowhere to be filed. Add it to an issue on the collector's screen first.");
  } else {
    throw invalidRequest('The stamp is filed under several issues. Name the one its variants belong to in "issue_id".', memberships);
  }
  const issue = sources.issues.get(issueId);
  if (!issue) throw unknownIssue(issueId);

  const catalogueRef = optionalString(params, "catalogue");
  let catalogVendorId: string;
  if (catalogueRef !== null) {
    catalogVendorId = resolveAreaCatalogue(world, issue.collectionAreaId, catalogueRef, "catalogue");
  } else {
    const primary = effectivePrimaryVendorId(world.areas, issue.collectionAreaId);
    if (!primary) {
      throw invalidRequest(
        `The area "${areaName(world, issue.collectionAreaId)}" names no leading catalogue, so say which catalogue the numbers are in with "catalogue".`,
        acceptedNames(areaCatalogues(world, issue.collectionAreaId))
      );
    }
    catalogVendorId = primary;
  }

  const raw = requiredString(params, "numbers");
  // The dialog's choice (#2671, #2672): suffixes unless the agent says full numbers, never guessed
  // from the spec — `x2` under `88B` is `88Bx2`, as in the dialog.
  const mode: VariantNumberMode = optionalString(params, "number_mode") === "full" ? "full" : "suffixes";
  const base = stamp.catalogNumbers.find((row) => row.catalogVendorId === catalogVendorId)?.number.trim() ?? "";
  if (mode === "suffixes" && !base) {
    throw invalidRequest(
      'The base stamp has no number in this catalogue, so suffixes have nothing to hang off. Send "number_mode": "full" and write each variant\'s number in full.'
    );
  }
  const parsed = parseVariantNumberSpec(raw, base, { mode });
  if ("error" in parsed) {
    throw invalidRequest(
      mode === "suffixes"
        ? `"numbers" cannot be read as suffixes of ${base}: ${parsed.error} If they are full catalogue numbers, send "number_mode": "full".`
        : `"numbers" cannot be read as full numbers: ${parsed.error} If they are suffixes of ${base || "the base stamp's number"}, leave "number_mode" out or send "suffixes".`
    );
  }
  if (parsed.numbers.length > AUTO_CREATE_MAX_STAMPS) {
    throw invalidRequest(
      `"numbers" generates ${parsed.numbers.length} variants and at most ${AUTO_CREATE_MAX_STAMPS} are created in one call, as in the collector's own dialog. Split the run.`
    );
  }

  const subtypeRef = optionalString(params, "subtype");
  const subtypeId = subtypeRef !== null ? resolveVocabularyValue(subtypeRef, [...sources.subtypes], { vocabulary: "subtype", parameter: "subtype" }) : null;

  // The base stamp's "can also be the main type" option, set with the run (#2877; the owner,
  // 2026-12-08) — the add-variant dialogs' *Parent is also the main type* box. Only an umbrella has
  // it, so yes is refused up front when the base stamp has no variant and these are not variants.
  const baseCanBeMainType = optionalBoolean(params, "base_can_be_main_type");
  const kind = sources.subtypes.find((subtype) => (subtypeId === null ? subtype.isDefault : subtype.id === subtypeId));
  const kindIsVariant = kind?.actsAsVariant ?? false;
  const isUmbrella = isUnknownVariantStamp({ variants: [...stamp.variants] });
  return {
    stampId: stamp.id,
    issueId,
    catalogVendorId,
    numbers: parsed.numbers,
    subtypeId,
    baseCanBeMainType,
    makesUmbrella: kindIsVariant && !isUmbrella,
    needsUmbrella: baseCanBeMainType === true && !kindIsVariant && !isUmbrella,
    prefixContext: { areaId: issue.collectionAreaId, issueId },
    candidates: parsed.numbers.map((number) => ({ catalogVendorId, number })),
  };
}

/** What `add_stamp_variants` wrote: the variants, the base stamp's own prices left in place, and
 *  whether the run changed its main-type option. */
export interface AddedVariants {
  readonly stampIds: string[];
  readonly ownPricesKept: AgentOwnPricesKept | null;
  readonly mainTypeChanged: boolean;
}

/** `add_stamp_variants`' write: what the plan left to check refused, and the variants added.
 *  `alongside` runs in the transaction that creates them, as {@link createPlannedIssue}'s does. */
export async function addPlannedStampVariants(
  context: OperationContext,
  plan: StampVariantsPlan,
  alongside?: (tx: DbTransaction, added: AddedVariants) => Promise<void>
): Promise<Pick<AddedVariants, "stampIds" | "ownPricesKept">> {
  if (plan.needsUmbrella) throw baseNotAnUmbrella();
  await refuseDuplicates(context, plan.prefixContext, plan.candidates);
  // The collector's screens ask whether a priced stamp gaining its first variant keeps its prices
  // (#1573). This surface does not ask: the prices stay, and the answer says so, so the assistant
  // can clear them through `clear_catalog_prices` once the collector has said to. They are kept as
  // the main type's own prices (#2873) when the base stamp is said to be one — nothing to ask then.
  const kept = (umbrellas: readonly UmbrellaWithOwnPrices[]) => (plan.baseCanBeMainType === true ? null : ownPricesKept(umbrellas));
  const { stampIds, umbrellas } = await addVariantRangeToStamp(
    context.ownerId,
    context.collectionId,
    plan.issueId,
    plan.stampId,
    {
      catalogVendorId: plan.catalogVendorId,
      numbers: plan.numbers,
      subtypeId: plan.subtypeId,
      umbrellaPrices: "keep",
      ...(plan.baseCanBeMainType !== null ? { parentCanBeMainType: plan.baseCanBeMainType } : {}),
    },
    alongside
      ? {
          alongside: (tx, created) =>
            alongside(tx, {
              stampIds: created.stampIds,
              ownPricesKept: kept(created.umbrellas),
              mainTypeChanged: created.mainTypeChanged,
            }),
        }
      : {}
  );
  return { stampIds, ownPricesKept: kept(umbrellas) };
}

/** Of `stampIds`, the stamps that have catalogue prices of their own and no variant yet — whose
 *  first variants would leave those prices in place — each with the prices it has: what a file's
 *  preview says before `add_stamp_variants` says it of the write (#3789). */
export async function pricedStampsWithoutVariants(
  context: OperationContext,
  stampIds: readonly string[]
): Promise<Map<string, { priceCount: number; editions: string[] }>> {
  const found = await inBatches(stampIds, (chunk) =>
    findPricedStampsBecomingUmbrellas(collectionDb(context.collectionId), context.collectionId, chunk)
  );
  return new Map(found.map((umbrella) => [umbrella.stampId, { priceCount: umbrella.priceCount, editions: umbrella.editions }]));
}

export async function addStampVariantsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{
  stampId: string;
  issueId: string;
  path: string;
  createdStamps: AgentCreatedStamp[];
  ownPricesKept: AgentOwnPricesKept | null;
}> {
  const stampId = await stampIdFromRef(context, requiredString(params, "stamp_id"), "stamp_id");
  const sources = await loadAddSources(context, { stampIds: [stampId] });
  const plan = planStampVariants(await loadCatalogueWorld(context), sources, stampId, params);
  const added = await addPlannedStampVariants(context, plan);
  const header = await loadCollectionHeader(context);
  return {
    stampId: plan.stampId,
    issueId: plan.issueId,
    path: collectionPath(header, `/stamps/${plan.stampId}`),
    createdStamps: await createdStamps(context, added.stampIds),
    ownPricesKept: added.ownPricesKept,
  };
}

export const addStampVariantsOperation: Operation = {
  name: "add_stamp_variants",
  method: "POST",
  path: "/stamps/{stamp_id}/variants",
  description:
    "Add a run of variants under one stamp, the way the collector's variant range dialog does. `numbers` is read as `number_mode` says, as the dialog's Suffixes / Full numbers choice: by default every piece is a suffix hung off the base stamp's number, digits or not — `a-f` under `240` makes `240a` … `240f`, `I-III` makes Roman-numbered ones, `x2, y3` under `88B` makes `88Bx2` and `88By3`; with `number_mode` `full` every piece is a full number taken as written (`240a-240c`, `309AP`). Every variant carries the same subtype, the base stamp's year, no name and no checklist entry, and goes at the end of the issue's order. A catalogue number this collection already has is refused with the stamp that has it. For variants of more than a few stamps, send one file instead: `create_import` with `kind` `stamp_variants`, a row a call of this tool.",
  writes: true,
  parameters: [
    { name: "stamp_id", in: "path", type: "string", required: true, description: "The base stamp's id, as `search_collection` or `resolve_catalog_numbers` reports it. A stamp may also be named by its short number, `st 123`." },
    {
      name: "numbers",
      in: "body",
      type: "string",
      required: true,
      description:
        "The variants' numbers, several separated by commas. As suffixes (the default): a run hung off the base stamp's number (`a-f`, `A-C`, `I-III`, `x2-x5`) or a lone suffix taken literally (`P` under `309A` is `309AP`, `x2` under `88B` is `88Bx2`). As full numbers: each written in full (`240a-240f`, `309AP`).",
    },
    {
      name: "number_mode",
      in: "body",
      type: "string",
      required: false,
      description:
        "How `numbers` is read, as the dialog's Suffixes / Full numbers choice: `suffixes` hangs every piece off the base stamp's number, digits or not; `full` takes every piece as a full catalogue number. Defaults to `suffixes`. A base stamp with no number in the catalogue needs `full`.",
      values: ["suffixes", "full"],
    },
    {
      name: "catalogue",
      in: "body",
      type: "string",
      required: false,
      description: "The catalogue the numbers are in, by name or abbreviation. Defaults to the area's leading catalogue; a secondary catalogue's lettering is typed per stamp with `update_stamp`.",
    },
    {
      name: "subtype",
      in: "body",
      type: "string",
      required: false,
      description: "What kind of variant these are — a subtype from `get_collection_vocabulary`, by name or id (`Color`, `Perforation`, `Forgery`). Defaults to the collection's default subtype.",
    },
    {
      name: "base_can_be_main_type",
      in: "body",
      type: "boolean",
      required: false,
      description:
        "Sets the base stamp's umbrella option with the run, as the dialog's *Parent is also the main type* box — `update_stamp`'s `can_be_main_type`: true when the catalogue prices the base number as a stamp of its own beside these variants (Fischer 768 and 768a), so its own catalogue prices are the main type's and are kept. Left out, the option is not touched. True is refused when neither the base stamp nor the new stamps make it an umbrella (a non-variant `subtype`). Changes no copy already filed under the base stamp.",
    },
    {
      name: "issue_id",
      in: "body",
      type: "string",
      required: false,
      description: "The issue the variants are filed under. Needed only when the base stamp is filed under more than one.",
    },
  ],
  result: {
    kind: "object",
    description:
      "`createdStamps` — each variant created, with its id and catalogue numbers, in order — and the base stamp's `path` in the app. `ownPricesKept` is null unless these were the base stamp's first variants while it carried catalogue prices of its own: then it gives their `priceCount` and `editions`, which were left in place and now override the value rolled up from the variants. With `base_can_be_main_type` true it is null: those prices are the main type's.",
  },
  handler: async (context, params) => addStampVariantsFromParams(context, params),
};

// ── Editing ────────────────────────────────────────────────────────────────

function clearList(params: ParsedParams): Set<string> {
  return new Set(stringList(params, "clear"));
}

function refuseSentAndCleared(field: string, sent: boolean, cleared: Set<string>): void {
  if (sent && cleared.has(field)) {
    throw invalidRequest(`"${field}" is both sent and named in "clear". Send one or the other.`);
  }
}

/** The issue's resolved catalogues before and after a prefix change, as `move_issue_to_area` states them. */
export interface AgentPrefixChange {
  readonly changed: boolean;
  readonly before: readonly string[];
  readonly after: readonly string[];
  /** The catalogues whose resolved prefix joins its numbers with no space (#2658), before and after;
   * each absent when none. */
  readonly joinedBefore?: readonly string[];
  readonly joinedAfter?: readonly string[];
}

export async function updateIssueFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentIssueDetail & { prefixChange?: AgentPrefixChange }> {
  const issue = await loadIssue(context, requiredString(params, "issue_id"));
  const cleared = clearList(params);
  const name = optionalString(params, "name");
  const yearValue = optionalInteger(params, "year");
  refuseSentAndCleared("name", name !== null, cleared);
  refuseSentAndCleared("year", yearValue !== null, cleared);
  const year = yearValue === null ? null : checkDatePart(yearValue, "year", "year");
  const translations = await translationWrites(context, params);
  const entries = stringList(params, "catalog_numbers");
  const prefixEntries = stringList(params, "prefixes");
  const joinedEntries = stringList(params, "joined_prefixes");
  if (
    name === null &&
    yearValue === null &&
    cleared.size === 0 &&
    !translations &&
    entries.length === 0 &&
    prefixEntries.length === 0 &&
    joinedEntries.length === 0
  ) {
    throw invalidRequest(
      'Nothing to change: send "name", "year", "names", "clear_names", "catalog_numbers", "prefixes", "joined_prefixes" or "clear".'
    );
  }
  const prefixesSent = prefixEntries.length > 0 || joinedEntries.length > 0;
  const world = entries.length > 0 || prefixesSent ? await loadCatalogueWorld(context) : null;

  let catalogPrefixes: { catalogVendorId: string; areaPrefix: string; prefixJoined: boolean }[] | undefined;
  let prefixChange: AgentPrefixChange | undefined;
  if (world && prefixesSent) {
    const current = new Map<string, OwnPrefix>(
      issue.catalogPrefixes.map((row) => [row.catalogVendorId, { prefix: row.areaPrefix, joined: row.prefixJoined }])
    );
    const next = new Map(current);
    for (const [vendorId, prefix] of prefixWrites(world, issue.collectionAreaId, params) ?? []) {
      // A prefix changed without a word on its joining keeps it; a new one starts with the space.
      if (prefix === null) next.delete(vendorId);
      else next.set(vendorId, { prefix, joined: current.get(vendorId)?.joined ?? false });
    }
    applyJoinedPrefixes(world, issue.collectionAreaId, params, next);
    await refusePrefixCollisions(context, world, issue, current, next);
    // `updateIssue` replaces the whole set, so the catalogues not sent are handed back as they are.
    catalogPrefixes = [...next].map(([catalogVendorId, own]) => ({
      catalogVendorId,
      areaPrefix: own.prefix,
      prefixJoined: own.joined ?? false,
    }));
    const names = catalogueNames(world);
    const asResolved = (own: ReadonlyMap<string, OwnPrefix>) =>
      new Map([...own].map(([vendorId, { prefix, joined }]) => [vendorId, { prefix, joined: joined ?? false }]));
    const before = resolvedCatalogues(world.areas, issue.collectionAreaId, names, asResolved(current));
    const after = resolvedCatalogues(world.areas, issue.collectionAreaId, names, asResolved(next));
    prefixChange = compact({
      changed: !sameResolvedCatalogues(before, after),
      before: before.catalogues,
      after: after.catalogues,
      joinedBefore: before.joinedPrefixes,
      joinedAfter: after.joinedPrefixes,
    });
  }

  let catalogNumbers: { catalogVendorId: string; firstNumber: string; lastNumber: string | null }[] | undefined;
  if (world && entries.length > 0) {
    const specs = parseCatalogueSpecs(world, issue.collectionAreaId, entries, "catalog_numbers");
    const byVendor = new Map(issue.catalogNumbers.map((row) => [row.catalogVendorId, row]));
    for (const entry of specs) {
      byVendor.set(entry.catalogVendorId, {
        catalogVendorId: entry.catalogVendorId,
        firstNumber: entry.spec.declared.firstNumber,
        lastNumber: entry.spec.declared.lastNumber,
      });
    }
    catalogNumbers = [...byVendor.values()];
  }

  // `updateIssue` writes the name and the year whatever it is handed, so each is restated.
  await updateIssue(context.ownerId, context.collectionId, issue.id, {
    name: cleared.has("name") ? null : (name ?? issue.name),
    year: cleared.has("year") ? null : (year ?? issue.year),
    catalogNumbers,
    catalogPrefixes,
    translations,
  });
  const updated = await readIssue(context, Object.freeze({ issue_id: issue.id }));
  return prefixChange ? { ...updated, prefixChange } : updated;
}

export const updateIssueOperation: Operation = {
  name: "update_issue",
  method: "PATCH",
  path: "/issues/{issue_id}",
  description: `Correct an issue: its name, its year, its translated names, the range it declares in a catalogue, or its own prefix in a catalogue — only what is sent changes. A range is written ${NUMBERS_SYNTAX} It restates the declared range only; it creates, renames and renumbers no stamp. A prefix changes how every one of its stamps' numbers in that catalogue reads, so one that would give a stamp a number the collection already has — the same catalogue and prefix — is refused, naming both stamps, and nothing is written. Nothing here deletes an issue or moves it to another area.`,
  writes: true,
  parameters: [
    { name: "issue_id", in: "path", type: "string", required: true, description: "The issue's id, as `search_collection` or `get_stamp` reports it." },
    { name: "name", in: "body", type: "string", required: false, description: "The issue's name in the collection's own language." },
    { name: "year", in: "body", type: "integer", required: false, description: "The year of issue, 1840–2100." },
    NAMES_PARAMETER,
    CLEAR_NAMES_PARAMETER,
    catalogNumbersParameter(
      "The declared range in each catalogue named, `\"catalogue: numbers\"`, among the catalogues the issue's area keeps. A catalogue not named keeps its range."
    ),
    prefixesParameter(
      `The issue's own prefix in each catalogue named, among those its area keeps: ${PREFIXES_SYNTAX} A catalogue not named keeps what it has, and a prefix changed here keeps its joining. \`get_issue\` states the current ones in \`catalogues.own\`.`
    ),
    joinedPrefixesParameter(
      "Whether the issue's own prefix in a catalogue joins its numbers with no space, one entry per catalogue: `\"Mi: true\"` reads `Mi·DR D12`, `\"Mi: false\"` puts the space back, `Mi·DR D 12`. Only the catalogues named change. The catalogue needs a prefix of its own on the issue, already or in `prefixes`; one that follows its area's prefix follows its joining too, set with `update_area`. `get_issue` states the current ones in `catalogues.ownJoinedPrefixes`."
    ),
    {
      name: "clear",
      in: "body",
      type: "string[]",
      required: false,
      description: 'Fields to empty: `["name"]`, `["year"]` or both.',
      values: ["name", "year"],
    },
  ],
  result: {
    kind: "object",
    description:
      "The issue as `get_issue` now reads it. When `prefixes` or `joined_prefixes` was sent, `prefixChange` states the issue's resolved catalogues with their prefixes `before` and `after`, the catalogues whose prefix joins its numbers `joinedBefore` and `joinedAfter`, and whether any of it `changed`.",
  },
  handler: async (context, params) => updateIssueFromParams(context, params),
};

const STAMP_CLEARABLE = [
  "name",
  "issued_year",
  "issued_month",
  "issued_day",
  "denomination",
  "perforation",
  ...STAMP_ATTRIBUTE_KINDS,
  "subtype",
  "issue_format",
] as const;

const ATTRIBUTE_FIELD: Record<StampAttributeKind, "colorId" | "watermarkId" | "paperId" | "printingId"> = {
  color: "colorId",
  watermark: "watermarkId",
  paper: "paperId",
  printing: "printingId",
};

type LoadedStamp = Awaited<ReturnType<typeof loadStamp>>;

/** What of a stamp its catalogue numbers are read against: the numbers it has and the area it is in. */
export interface StampNumberSource {
  readonly catalogNumbers: readonly { readonly catalogVendorId: string; readonly number: string }[];
  readonly stampAreaLinks: readonly { readonly collectionAreaId: string; readonly isPrimary: boolean }[];
}

/**
 * A stamp's `catalog_numbers` entries read on `update_stamp`'s rules, before the duplicate check: a
 * number only in a catalogue the stamp's area keeps, one number per catalogue taken as written —
 * never expanded as a run (#2875) — and a catalogue not named keeping its number. `sent` is each
 * catalogue named with its number, `numbers` every catalogue's number afterwards, and `changed` is
 * false when every number sent is the one the stamp already has.
 *
 * `parameter` is the field's name in the refusals — `catalog_numbers` for the tools, and the file
 * import's own spelling for a row of a file (#3108), which is read by this and nothing else.
 */
export function readStampCatalogNumbers(
  world: CatalogueWorld,
  stamp: StampNumberSource,
  entries: readonly string[],
  parameter = "catalog_numbers"
): { numbers: Map<string, string>; sent: { catalogVendorId: string; number: string }[]; changed: boolean } {
  const numbers = new Map(stamp.catalogNumbers.map((row) => [row.catalogVendorId, row.number]));
  const areaId = (stamp.stampAreaLinks.find((link) => link.isPrimary) ?? stamp.stampAreaLinks[0])?.collectionAreaId;
  if (!areaId) {
    throw invalidRequest("The stamp belongs to no area, so it has no catalogues to hold a number. The collector files it under an area first.");
  }
  const sent: { catalogVendorId: string; number: string }[] = [];
  let changed = false;
  for (const { key, value } of parseKeyedEntries(entries, parameter, "catalogue", "Mi: 123a")) {
    const catalogVendorId = resolveAreaCatalogue(world, areaId, key, parameter);
    // One stamp's number is taken as written (#2875), as the collector's stamp form takes it: a
    // se-tenant strip or a block catalogued as `1022B-1025B` is one number, not a run to expand —
    // only the writes that create stamps read the issue form's range syntax. A comma still means a
    // list, which no single stamp's number is.
    if (value.includes(",")) {
      throw invalidRequest(
        `"${parameter}" entry "${key}: ${value}" is a list of numbers, and a stamp has one number in each catalogue. Send its own number; new stamps are added with \`add_issue_stamps\`.`
      );
    }
    if (numbers.get(catalogVendorId)?.trim() !== value) changed = true;
    sent.push({ catalogVendorId, number: value });
    numbers.set(catalogVendorId, value);
  }
  return { numbers, sent, changed };
}

/**
 * The stamp's catalogue numbers after `catalog_numbers` is applied — `update_stamp`'s rules, which
 * `update_stamps` (#2174) applies to each of its stamps: {@link readStampCatalogNumbers}' reading,
 * and a number another stamp has refused naming it, whatever the duplicate setting — checked for
 * every number sent, a number the stamp already has included, as the single call always has.
 * `changed` is false when every number sent is the one the stamp already has.
 */
async function stampCatalogNumberWrites(
  context: OperationContext,
  world: CatalogueWorld,
  stamp: LoadedStamp,
  entries: readonly string[],
  parameter = "catalog_numbers"
): Promise<{ numbers: Map<string, string>; changed: boolean }> {
  const { numbers, sent, changed } = readStampCatalogNumbers(world, stamp, entries, parameter);
  const groups = await findCatalogDuplicatesForStamp(context.ownerId, context.collectionId, stamp.id, sent);
  if (groups.length > 0) throw duplicateCatalogNumbers(groups);
  return { numbers, changed };
}

/**
 * One stamp's catalogue numbers written on `update_stamps`' rules and nothing else of it — the
 * write a row of a file import makes (#3108). The stamp is read afresh, its entries are read and
 * checked for duplicates by {@link stampCatalogNumberWrites} exactly as an `update_stamps` item is,
 * and the stamp form's write restates what the row does not change. Refusals are thrown as the
 * tool's own.
 */
export async function writeStampCatalogNumbers(
  context: OperationContext,
  world: CatalogueWorld,
  stampId: string,
  entries: readonly string[],
  parameter = "catalog_numbers"
): Promise<"written" | "unchanged"> {
  const stamp = await loadStamp(context, stampId);
  const { numbers, changed } = await stampCatalogNumberWrites(context, world, stamp, entries, parameter);
  if (!changed) return "unchanged";
  await updateStampWithCatalog(context.ownerId, context.collectionId, stamp.id, {
    name: stamp.name,
    issuedYear: stamp.issuedYear,
    issuedMonth: stamp.issuedMonth,
    issuedDay: stamp.issuedDay,
    catalogNumbers: [...numbers].map(([catalogVendorId, number]) => ({ catalogVendorId, number })),
  });
  return "written";
}

/**
 * A stamp's catalogue numbers put back as a file import's revert finds them recorded (#3111): each
 * catalogue the row wrote gets the number it had before, and one that had none loses the number the
 * row gave it. The stamp form's write, as {@link writeStampCatalogNumbers} makes it, and a number
 * another stamp has taken meanwhile refused naming it, as `update_stamps` refuses it. `unchanged`
 * when the stamp already holds every number put back.
 */
export async function restoreStampCatalogNumbers(
  context: OperationContext,
  stampId: string,
  restore: readonly { readonly catalogVendorId: string; readonly number: string | null }[]
): Promise<"written" | "unchanged"> {
  const stamp = await loadStamp(context, stampId);
  const numbers = new Map(stamp.catalogNumbers.map((row) => [row.catalogVendorId, row.number]));
  let changed = false;
  for (const { catalogVendorId, number } of restore) {
    if (number === null) {
      if (numbers.delete(catalogVendorId)) changed = true;
    } else if (numbers.get(catalogVendorId)?.trim() !== number) {
      numbers.set(catalogVendorId, number);
      changed = true;
    }
  }
  const back = restore.flatMap(({ catalogVendorId, number }) => (number !== null ? [{ catalogVendorId, number }] : []));
  if (back.length > 0) {
    const groups = await findCatalogDuplicatesForStamp(context.ownerId, context.collectionId, stamp.id, back);
    if (groups.length > 0) throw duplicateCatalogNumbers(groups);
  }
  if (!changed) return "unchanged";
  await updateStampWithCatalog(context.ownerId, context.collectionId, stamp.id, {
    name: stamp.name,
    issuedYear: stamp.issuedYear,
    issuedMonth: stamp.issuedMonth,
    issuedDay: stamp.issuedDay,
    catalogNumbers: [...numbers].map(([catalogVendorId, number]) => ({ catalogVendorId, number })),
  });
  return "written";
}

/**
 * One stamp's name and translated names written on `update_stamp`'s rules and nothing else of it —
 * a row of the file import of stamp names (#3193) and its revert. The stamp form's write restates
 * the date and every catalogue number, as `update_stamps` does; `name` undefined keeps the name,
 * null takes it off; a translation's name null takes that language's off.
 */
export async function writeStampNames(
  context: OperationContext,
  stampId: string,
  write: { readonly name?: string | null; readonly translations?: TranslationValueMap }
): Promise<void> {
  const stamp = await loadStamp(context, stampId);
  await updateStampWithCatalog(context.ownerId, context.collectionId, stamp.id, {
    name: write.name !== undefined ? write.name : stamp.name,
    issuedYear: stamp.issuedYear,
    issuedMonth: stamp.issuedMonth,
    issuedDay: stamp.issuedDay,
    catalogNumbers: stamp.catalogNumbers.map((row) => ({ catalogVendorId: row.catalogVendorId, number: row.number })),
    ...(write.translations ? { translations: write.translations } : {}),
  });
}

/**
 * One stamp's issue format written on `update_stamps`' rules and nothing else of it — a row of the
 * file import of issue formats (#3728) and its revert. The stamp form's write restates the name, the
 * date and every catalogue number, as `update_stamps` does; null makes it an ordinary stamp.
 */
export async function writeStampIssueFormat(context: OperationContext, stampId: string, issueFormatId: string | null): Promise<void> {
  const stamp = await loadStamp(context, stampId);
  await updateStampWithCatalog(context.ownerId, context.collectionId, stamp.id, {
    name: stamp.name,
    issuedYear: stamp.issuedYear,
    issuedMonth: stamp.issuedMonth,
    issuedDay: stamp.issuedDay,
    catalogNumbers: stamp.catalogNumbers.map((row) => ({ catalogVendorId: row.catalogVendorId, number: row.number })),
    issueFormatId,
  });
}

/**
 * A base stamp's "can also be the main type" option put back as a file import's revert finds it
 * recorded (#3789), and nothing else of the stamp. The stamp form's write, as
 * {@link writeStampIssueFormat} makes it.
 */
export async function restoreBaseMainType(context: OperationContext, stampId: string, canBeMainType: boolean): Promise<void> {
  const stamp = await loadStamp(context, stampId);
  await updateStampWithCatalog(context.ownerId, context.collectionId, stamp.id, {
    name: stamp.name,
    issuedYear: stamp.issuedYear,
    issuedMonth: stamp.issuedMonth,
    issuedDay: stamp.issuedDay,
    catalogNumbers: stamp.catalogNumbers.map((row) => ({ catalogVendorId: row.catalogVendorId, number: row.number })),
    canBeMainType,
  });
}

export async function updateStampFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentStampDetail & { ownPricesKept: AgentOwnPricesKept | null }> {
  const stamp = await loadStamp(context, await stampIdFromRef(context, requiredString(params, "stamp_id"), "stamp_id"));
  const cleared = clearList(params);

  const name = optionalString(params, "name");
  refuseSentAndCleared("name", name !== null, cleared);
  const date: Record<"issued_year" | "issued_month" | "issued_day", number | null> = {
    issued_year: optionalInteger(params, "issued_year"),
    issued_month: optionalInteger(params, "issued_month"),
    issued_day: optionalInteger(params, "issued_day"),
  };
  for (const field of ["issued_year", "issued_month", "issued_day"] as const) {
    refuseSentAndCleared(field, date[field] !== null, cleared);
    const value = date[field];
    if (value !== null) checkDatePart(value, field, field === "issued_year" ? "year" : field === "issued_month" ? "month" : "day");
  }

  const attributes: StampAttributeInput = {};
  for (const field of ["denomination", "perforation"] as const) {
    const value = optionalString(params, field);
    refuseSentAndCleared(field, value !== null, cleared);
    if (value !== null) attributes[field] = value;
    else if (cleared.has(field)) attributes[field] = null;
  }
  const attributeRefs = STAMP_ATTRIBUTE_KINDS.map((kind) => [kind, optionalString(params, kind)] as const);
  if (attributeRefs.some(([, ref]) => ref !== null)) {
    const lists = await getStampAttributeLists(context.ownerId, context.collectionId);
    for (const [kind, ref] of attributeRefs) {
      if (ref === null) continue;
      refuseSentAndCleared(kind, true, cleared);
      attributes[ATTRIBUTE_FIELD[kind]] = resolveVocabularyValue(ref, lists[kind], {
        vocabulary: kind satisfies VocabularyName,
        parameter: kind,
      });
    }
  }
  for (const kind of STAMP_ATTRIBUTE_KINDS) {
    if (cleared.has(kind)) attributes[ATTRIBUTE_FIELD[kind]] = null;
  }
  // The issue format (#2445) — the stamp form's select, on the form's rules: absent untouched, and
  // cleared (or `none`) an ordinary stamp. It is the stamp's own and nothing inherits it (ADR-0010).
  const issueFormatRef = optionalString(params, "issue_format");
  refuseSentAndCleared("issue_format", issueFormatRef !== null, cleared);
  if (issueFormatRef !== null) {
    attributes.issueFormatId = resolveIssueFormatWrite(issueFormatRef, await loadIssueFormatEntries(context), "issue_format");
  } else if (cleared.has("issue_format")) {
    attributes.issueFormatId = null;
  }

  // The subtype (#2138) is the stamp form's field, on the form's rules: it is offered only for a
  // stamp under another, so a top-level stamp is refused rather than silently left unclassified as
  // `updateStampWithCatalog` would leave it; and the form has no *none*, so clearing it is handing
  // back null, which gives the variant the collection's default subtype — the one reads leave out.
  const subtypeRef = optionalString(params, "subtype");
  refuseSentAndCleared("subtype", subtypeRef !== null, cleared);
  const managesSubtype = subtypeRef !== null || cleared.has("subtype");
  if (managesSubtype && stamp.parentId === null) {
    throw invalidRequest(
      "The stamp stands under no other stamp, and only a variant — a stamp under another — has a subtype, as on the collector's stamp form. Add it as a variant of its base stamp with `add_stamp_variants` instead."
    );
  }
  const subtypeId = subtypeRef !== null ? await resolveSubtype(context, subtypeRef) : null;

  // Whether the umbrella can also be the main type (#2873) — the stamp form's checkbox, offered only on
  // a stamp with variants. Turning it on or off changes no copy already filed under it.
  const canBeMainType = optionalBoolean(params, "can_be_main_type");
  if (canBeMainType === true) {
    const flags = await collectionDb(context.collectionId).stamp.findUniqueOrThrow({
      where: { id: stamp.id },
      select: { variants: { select: VARIANT_FLAG_SELECT } },
    });
    if (!isUnknownVariantStamp(flags)) {
      throw invalidRequest(
        '"can_be_main_type" is an umbrella\'s option, and this stamp has no variants. Add its variants with `add_stamp_variants` first. Nothing was changed.'
      );
    }
  }

  // On Colnect as its parent item (#3053) — the stamp form's checkbox, offered only on a variant.
  const colnectAsParent = optionalBoolean(params, "colnect_as_parent");
  if (colnectAsParent === true && stamp.parentId === null) {
    throw invalidRequest(
      '"colnect_as_parent" is a variant\'s option, and this stamp stands under no other stamp, so it has no parent item to be listed as on Colnect. Nothing was changed.'
    );
  }

  const translations = await translationWrites(context, params);
  const entries = stringList(params, "catalog_numbers");
  const changesDate = Object.values(date).some((value) => value !== null);
  if (name === null && !changesDate && cleared.size === 0 && !translations && entries.length === 0 && Object.keys(attributes).length === 0 && !managesSubtype && canBeMainType === null && colnectAsParent === null) {
    throw invalidRequest(
      'Nothing to change: send a field to set — "name", "names", "issued_year", "catalog_numbers", "denomination", "color", "issue_format", "subtype", "can_be_main_type", "colnect_as_parent" and the rest — or "clear" / "clear_names".'
    );
  }

  const catalogNumbers =
    entries.length > 0
      ? (await stampCatalogNumberWrites(context, await loadCatalogueWorld(context), stamp, entries)).numbers
      : new Map(stamp.catalogNumbers.map((row) => [row.catalogVendorId, row.number]));

  const restated = (field: "issued_year" | "issued_month" | "issued_day", current: number | null) =>
    cleared.has(field) ? null : (date[field] ?? current);
  // `updateStampWithCatalog` is the stamp form's write: the name, the date and every catalogue
  // number are written whatever it is handed, so each is restated; the attributes, the subtype and
  // the translations take only what is sent. A variant this edit turns into one of a variant
  // subtype can make its base stamp an umbrella, and the base stamp's own prices are kept, as
  // `add_stamp_variants` keeps them, and said so.
  const { umbrellas } = await updateStampWithCatalog(context.ownerId, context.collectionId, stamp.id, {
    name: cleared.has("name") ? null : (name ?? stamp.name),
    issuedYear: restated("issued_year", stamp.issuedYear),
    issuedMonth: restated("issued_month", stamp.issuedMonth),
    issuedDay: restated("issued_day", stamp.issuedDay),
    catalogNumbers: [...catalogNumbers].map(([catalogVendorId, number]) => ({ catalogVendorId, number })),
    translations,
    ...attributes,
    ...(managesSubtype ? { subtypeId, umbrellaPrices: "keep" as const } : {}),
    ...(canBeMainType !== null ? { canBeMainType } : {}),
    ...(colnectAsParent !== null ? { colnectAsParent } : {}),
  });
  return {
    ...(await readStamp(context, Object.freeze({ stamp_id: stamp.id }))),
    ownPricesKept: ownPricesKept(umbrellas),
  };
}

export const updateStampOperation: Operation = {
  name: "update_stamp",
  method: "PATCH",
  path: "/stamps/{stamp_id}",
  description:
    "Correct a stamp — or a variant — the way the collector's stamp form does: its name and translated names, its date of issue, its number in any catalogue its area keeps, its catalogue attributes (denomination and perforation as printed; colour, watermark, paper and printing by name from `get_collection_vocabulary` — a new one is added with `add_stamp_attribute_values` first, once the collector agrees), its issue format, and a variant's subtype. Only what is sent changes. A catalogue number another stamp already has is refused with that stamp. Nothing here deletes a stamp, moves it to another issue or parent, or reorders it; its size is `set_stamp_size`'s. The attributes and the date of many stamps go in a file, `create_import` with kind `stamp_attributes`.",
  writes: true,
  parameters: [
    { name: "stamp_id", in: "path", type: "string", required: true, description: "The stamp's id, as `search_collection` or `resolve_catalog_numbers` reports it. A stamp may also be named by its short number, `st 123`." },
    { name: "name", in: "body", type: "string", required: false, description: "The stamp's name in the collection's own language." },
    NAMES_PARAMETER,
    CLEAR_NAMES_PARAMETER,
    { name: "issued_year", in: "body", type: "integer", required: false, description: "The year of issue, 1840–2100." },
    { name: "issued_month", in: "body", type: "integer", required: false, description: "The month of issue, 1–12." },
    { name: "issued_day", in: "body", type: "integer", required: false, description: "The day of issue, 1–31." },
    catalogNumbersParameter(
      "The stamp's number in each catalogue named, `\"catalogue: number\"` — `[\"Mi: 123a\", \"Fi: 456\"]` — among the catalogues its area keeps. A catalogue not named keeps its number. The number is taken as written, as the stamp form takes it: a se-tenant strip or block catalogued as `\"Fi: 1022B-1025B\"` is that one number, never expanded as a range."
    ),
    { name: "denomination", in: "body", type: "string", required: false, description: "The face value as printed — `10 gr`, `1 zł`." },
    { name: "perforation", in: "body", type: "string", required: false, description: "The perforation as the catalogue writes it — `11½`, `11½:12`, `imperf`." },
    { name: "color", in: "body", type: "string", required: false, description: "The colour, by name or id from `colors` in the vocabulary." },
    { name: "watermark", in: "body", type: "string", required: false, description: "The watermark, by name or id from `watermarks` in the vocabulary." },
    { name: "paper", in: "body", type: "string", required: false, description: "The paper, by name or id from `papers` in the vocabulary." },
    { name: "printing", in: "body", type: "string", required: false, description: "The printing, by name or id from `printings` in the vocabulary." },
    {
      name: "issue_format",
      in: "body",
      type: "string",
      required: false,
      description:
        "The form the stamp was issued in — a souvenir sheet, a booklet pane — by name, abbreviation or id from `issueFormats` in the vocabulary. An ordinary stamp has none: clear it, or send `none`. It is the stamp's own — its variants do not take it — and not a copy's `format`, which is how a piece was cut or kept.",
    },
    {
      name: "subtype",
      in: "body",
      type: "string",
      required: false,
      description:
        "What kind of variant this is — a subtype from `subtypes` in the vocabulary, by name or id (`Color`, `Perforation`, `Forgery`). Only a variant, a stamp under another, has one; a subtype the collection does not have is refused with those it has. Clearing it gives the variant the collection's default subtype, which reads leave out.",
    },
    {
      name: "can_be_main_type",
      in: "body",
      type: "boolean",
      required: false,
      description:
        "An umbrella's option — only on a stamp with variants: true when the catalogue prices it as a stamp of its own beside its variants (Fischer 768 and 768a), so its own catalogue prices are the **main type's** and each copy filed under it is either the main type or unsettled (`set_copy_stamp`'s `main_type`). Its unsettled price is `set_catalog_prices` with `unsettled`. Off by default; turning it on or off changes no copy already filed — those stay unsettled.",
    },
    {
      name: "colnect_as_parent",
      in: "body",
      type: "boolean",
      required: false,
      description:
        "A variant's option — only on a stamp under another: true when Colnect has no item for this variant, only the stamp above it. While the variant has no Colnect item-ID of its own, listing on Colnect, the Colnect market read and pricing strategies then use its parent's item (and, where the parent is flagged too, the nearest ancestor's that has one). Its own item-ID always wins. Set by hand, never inferred: an unflagged variant without an item-ID stays unlinked. Off by default.",
    },
    {
      name: "clear",
      in: "body",
      type: "string[]",
      required: false,
      description: "Fields to empty — any of the accepted names.",
      values: STAMP_CLEARABLE,
    },
  ],
  result: {
    kind: "object",
    description:
      "The stamp as `get_stamp` now reads it, and `ownPricesKept`: null unless a changed subtype made this the base stamp's first variant while the base stamp carried catalogue prices of its own — then their `priceCount` and `editions`, which were left in place and now override the value rolled up from the variants.",
  },
  handler: async (context, params) => updateStampFromParams(context, params),
};

// ── Many at once: update_stamps (#2174) and create_issues (#2175) ─────────

// **Each is its single call said many times, in the order sent** (`batch.ts`): an item follows
// `update_stamp`'s or `create_issue`'s rules exactly, is answered on its own, and a refused one stops
// nothing. Because the items are applied one after another, a later one sees what an earlier one
// wrote — a number one stamp takes is refused on the next as a duplicate, naming the first.

/** One stamp of `update_stamps`, answered. */
export type AgentStampNumbersAnswer =
  | {
      readonly index: number;
      readonly entry: string;
      readonly status: "written" | "unchanged";
      readonly stampId: string;
      readonly stampNo: number;
      /** The stamp's catalogue numbers after the call, as the collector reads them. */
      readonly catalogNumbers: readonly string[];
      /** The numbers the write took off — each catalogue's former number — so they can be put back. */
      readonly replaced?: readonly string[];
      /** The stamp's issue format after the call (#2445), by name; absent on an ordinary stamp. */
      readonly issueFormat?: string;
      /** The issue format the write replaced — its name, or `none` for an ordinary stamp — so it can
       *  be put back. Absent when the issue format did not change. */
      readonly replacedIssueFormat?: string;
      /** The stamp's name after the call (#3193); absent when it has none. */
      readonly name?: string;
      /** The name the write replaced — null when the stamp had none — so it can be put back. Absent
       *  when the name did not change. */
      readonly replacedName?: string | null;
    }
  | (BatchRefusal & { readonly entry: string });

export interface AgentStampNumbersBatch {
  readonly written: number;
  readonly unchanged: number;
  readonly refused: number;
  readonly updates: readonly AgentStampNumbersAnswer[];
}

export async function updateStampNumbersFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentStampNumbersBatch> {
  const entries = stringList(params, "updates");
  checkBatchSize(entries, "updates", MAX_STAMP_NUMBER_UPDATES, "update", STAMP_UPDATE_EXAMPLE);
  const parsed = entries.map((entry) => {
    const p = parsePairFields(entry, STAMP_UPDATE_FIELDS, STAMP_UPDATE_EXAMPLE, ["stamp"]);
    if (p.ok && !STAMP_UPDATE_CHANGES.some((field) => p.fields.has(field))) {
      return {
        ok: false as const,
        reason: `The entry names a stamp and nothing to change. Add \`catalog_numbers\`, \`issue_format\`, \`name\` or several: ${STAMP_UPDATE_EXAMPLE}, ${STAMP_ISSUE_FORMAT_UPDATE_EXAMPLE}, ${STAMP_NAME_UPDATE_EXAMPLE}.`,
      };
    }
    return p;
  });
  const [stamps, world, issueFormats] = await Promise.all([
    resolveStampRefsEach(context, parsed.flatMap((p) => (p.ok ? [p.fields.get("stamp")!] : []))),
    loadCatalogueWorld(context),
    loadIssueFormatEntries(context),
  ]);
  const issueFormatName = (id: string | null) => issueFormats.find((row) => row.id === id)?.name ?? null;

  const seen = new Map<string, number>();
  const updates: AgentStampNumbersAnswer[] = [];
  for (const [index, entry] of entries.entries()) {
    const p = parsed[index];
    if (!p.ok) {
      updates.push({ ...refused(index, p.reason), entry });
      continue;
    }
    const resolved = stamps.get(p.fields.get("stamp")!.trim())!;
    if ("reason" in resolved) {
      updates.push({ ...refused(index, resolved.reason, resolved.accepted), entry });
      continue;
    }
    const earlier = seen.get(resolved.stampId);
    if (earlier !== undefined) {
      updates.push({
        ...refused(index, `It names the same stamp as the update at index ${earlier}, which was answered first. Send each stamp once.`, [resolved.stampId]),
        entry,
      });
      continue;
    }
    seen.set(resolved.stampId, index);
    try {
      const stamp = await loadStamp(context, resolved.stampId);
      // The issue format first: a name it does not know refuses the item before anything is checked.
      const issueFormatRef = p.fields.get("issue_format");
      const issueFormatId =
        issueFormatRef === undefined ? undefined : resolveIssueFormatWrite(issueFormatRef, issueFormats, "issue_format");
      const changesIssueFormat = issueFormatId !== undefined && issueFormatId !== stamp.issueFormatId;
      // The name (#3193) as `update_stamp` writes one: the name sent replaces the one there.
      const nameSent = p.fields.get("name");
      const changesName = nameSent !== undefined && nameSent !== stamp.name;
      const numbersSent = p.fields.get("catalog_numbers");
      const before = await loadStampLabels(context, [stamp.id]);
      const numberWrites =
        numbersSent === undefined
          ? null
          : await stampCatalogNumberWrites(context, world, stamp, splitCatalogNumberList(numbersSent));
      const changesNumbers = numberWrites?.changed ?? false;
      if (changesNumbers || changesIssueFormat || changesName) {
        // The stamp form's write, restating what it would otherwise overwrite — the name, the date and
        // every catalogue's number — as `update_stamp` does; the issue format only when it changes,
        // since an attribute absent is an attribute untouched.
        const numbers = numberWrites?.numbers ?? new Map(stamp.catalogNumbers.map((row) => [row.catalogVendorId, row.number]));
        await updateStampWithCatalog(context.ownerId, context.collectionId, stamp.id, {
          name: changesName ? nameSent : stamp.name,
          issuedYear: stamp.issuedYear,
          issuedMonth: stamp.issuedMonth,
          issuedDay: stamp.issuedDay,
          catalogNumbers: [...numbers].map(([catalogVendorId, number]) => ({ catalogVendorId, number })),
          ...(changesIssueFormat ? { issueFormatId } : {}),
        });
      }
      const labels = changesNumbers ? await loadStampLabels(context, [stamp.id]) : before;
      const now = labels.get(stamp.id)?.catalogNumbers ?? [];
      const gone = (before.get(stamp.id)?.catalogNumbers ?? []).filter((label) => !now.includes(label));
      const issueFormatNow = issueFormatName(changesIssueFormat ? issueFormatId! : stamp.issueFormatId);
      const nameNow = changesName ? nameSent : stamp.name;
      updates.push({
        index,
        entry,
        status: changesNumbers || changesIssueFormat || changesName ? "written" : "unchanged",
        stampId: stamp.id,
        stampNo: stampNoOf(labels, stamp.id),
        catalogNumbers: now,
        ...(gone.length > 0 ? { replaced: gone } : {}),
        ...(issueFormatNow ? { issueFormat: issueFormatNow } : {}),
        ...(changesIssueFormat ? { replacedIssueFormat: issueFormatName(stamp.issueFormatId) ?? NO_ISSUE_FORMAT } : {}),
        ...(nameNow ? { name: nameNow } : {}),
        ...(changesName ? { replacedName: stamp.name } : {}),
      });
    } catch (err) {
      if (!isApiError(err)) logError("[api/v1] update_stamps update failed", err);
      updates.push({ ...refusalOf(index, err), entry });
    }
  }
  return { ...countStatuses(updates, ["written", "unchanged", "refused"] as const), updates };
}

export const updateStampsOperation: Operation = {
  name: "update_stamps",
  method: "PATCH",
  path: "/stamps",
  description:
    "Correct the catalogue numbers, set the issue format or correct the name of many stamps in one call — up to 100, as when a catalogue's numbering is checked against the stamps here, or every souvenir sheet found with `list_stamps` is marked as one. Each update names a stamp and its numbers, its issue format, its name or several, and follows `update_stamp`'s rules exactly: only the catalogues named change, each among those the stamp's area keeps, one number per catalogue taken as written (`Fi: 1022B-1025B` is one se-tenant strip's own number, never a range), a number another stamp already has is refused naming that stamp, an issue format is named from `issueFormats` in the vocabulary, or `none` for an ordinary stamp, and a name — in the collection's own language — replaces the one there. More stamps than one call takes go in a file, `create_import`: with kind `issue_formats` for their issue formats, `stamp_names` for their names, `catalog_numbers` for their numbers, and `stamp_attributes` for their denomination, perforation, colour, watermark, paper, printing and date of issue; translated names and taking a name off are `update_stamp`'s. Each stamp is answered on its own — written, unchanged when it already had everything sent, or refused with the reason — and a refused stamp does not stop the others. Updates are applied in the order sent. Anything else about a stamp is `update_stamp`'s.",
  writes: true,
  parameters: [
    {
      name: "updates",
      in: "body",
      type: "string[]",
      required: true,
      description: `One stamp per entry, at most ${MAX_STAMP_NUMBER_UPDATES}, as \`name=value\` pairs separated by \`;\`: ${STAMP_UPDATE_EXAMPLE}, ${STAMP_ISSUE_FORMAT_UPDATE_EXAMPLE}, ${STAMP_NAME_UPDATE_EXAMPLE}. \`stamp\` is the stamp's id, its short number (\`st 123\`) or a catalogue number naming only it; \`catalog_numbers\` its number in each catalogue named, \`catalogue: number\`, separated by commas; \`issue_format\` the form it was issued in, by name, abbreviation or id, or \`${NO_ISSUE_FORMAT}\` to make it an ordinary stamp; \`name\` its name in the collection's own language — one with a \`;\` in it goes through \`update_stamp\`. An entry carries at least one of the three.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "The counts `written`, `unchanged` and `refused`, and `updates` in the order sent — each with its `index` and the `entry` as sent, and then `status` `written` or `unchanged` with the `stampId`, `stampNo`, its `catalogNumbers` as they now read, `replaced` with the numbers a write took off, its `issueFormat` (absent on an ordinary stamp) and `replacedIssueFormat` — the former one, or `none` — where the write changed it, its `name` (absent when it has none) and `replacedName` — the former one, or null — where the write changed it, or `status: refused` with the `reason` and, where it names stamps, their ids in `accepted`.",
  },
  handler: async (context, params) => updateStampNumbersFromParams(context, params),
};

/** One issue of `create_issues`, answered. */
export type AgentIssueCreateAnswer =
  | {
      readonly index: number;
      readonly status: "created";
      readonly issue: AgentIssueDetail & { readonly createdStamps: AgentCreatedStamp[] };
    }
  | BatchRefusal;

export interface AgentIssueBatch {
  readonly created: number;
  readonly refused: number;
  readonly issues: readonly AgentIssueCreateAnswer[];
}

export async function createIssuesFromParams(context: OperationContext, params: ParsedParams): Promise<AgentIssueBatch> {
  const entries = stringList(params, "issues");
  checkBatchSize(entries, "issues", MAX_ISSUES_PER_CALL, "issue", ISSUE_ENTRY_EXAMPLE);
  const issues: AgentIssueCreateAnswer[] = [];
  for (const [index, entry] of entries.entries()) {
    const fields = parseLineFields(entry, createIssueOperation.parameters, ISSUE_ENTRY_EXAMPLE);
    if (!fields.ok) {
      issues.push(refused(index, fields.reason));
      continue;
    }
    try {
      // `create_issue`'s own parser and handler: an issue here is exactly the body that call takes.
      // `createIssue` writes in one transaction, so a refusal anywhere leaves nothing of it behind.
      const one = parseParameters(createIssueOperation.parameters, {
        path: {},
        query: new URLSearchParams(),
        body: fields.body,
      });
      issues.push({ index, status: "created", issue: await createIssueFromParams(context, one) });
    } catch (err) {
      if (!isApiError(err)) logError("[api/v1] create_issues issue failed", err);
      issues.push(refusalOf(index, err));
    }
  }
  return { ...countStatuses(issues, ["created", "refused"] as const), issues };
}

export const createIssuesOperation: Operation = {
  name: "create_issues",
  method: "POST",
  path: "/issues/batch",
  description: `Create up to ${MAX_ISSUES_PER_CALL} issues in one call — a catalogue entered series by series. Each issue is exactly what \`create_issue\` takes, written a field per line, and follows its rules: the area, the year, the name, each catalogue's numbers generating the stamps, the issue's own prefixes. Each issue is created on its own and answered on its own — created, with its record and its stamps, or refused with the reason, leaving nothing of it behind — and a refused issue does not stop the others. Issues are created in the order sent, so a number one issue generates is refused on a later one as a duplicate. Call \`resolve_catalog_numbers\` first, and never create what it finds. Nothing created here can be deleted through this API.`,
  writes: true,
  parameters: [
    {
      name: "issues",
      in: "body",
      type: "string[]",
      required: true,
      description: `One issue per entry, at most ${MAX_ISSUES_PER_CALL}, a field per line as \`name=value\`: ${ISSUE_ENTRY_EXAMPLE}. The fields are \`create_issue\`'s parameters, meaning what they mean there — \`area\`, \`year\`, \`name\`, \`names\`, \`catalog_numbers\`, \`stamps_from\`, \`generate_stamps\`, \`size_preset\`, \`prefixes\`, \`joined_prefixes\` —, a list (\`names\`, \`catalog_numbers\`, \`stamps_from\`, \`prefixes\`, \`joined_prefixes\`) taking one value a line, its line repeated.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "The counts `created` and `refused`, and `issues` in the order sent — each with its `index`, and then `status: created` with the `issue` as `create_issue` answers it (the record as `get_issue` reads it and `createdStamps`), or `status: refused` with the `reason` and, where it names stamps, their ids in `accepted`.",
  },
  handler: async (context, params) => createIssuesFromParams(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const catalogEditsOperations: readonly Operation[] = [
  createIssueOperation,
  createIssuesOperation,
  addIssueStampsOperation,
  addStampVariantsOperation,
  updateIssueOperation,
  updateStampOperation,
  updateStampsOperation,
];
