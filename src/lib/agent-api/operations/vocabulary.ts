import "server-only";
import { collectionDb } from "../../db-handles";
import { notFound } from "../errors";
import { listCollectingGoals } from "../../collecting-goals";
import { listCertificatePresets } from "../../certificate-presets";
import { listConditionPresets } from "../../condition-presets";
import { FACEBOOK_PLATFORM_MODULE } from "../../platform-modules";
import { isTagColor } from "../../tag-colors";
import { goalAlbumsByGoal } from "../album-reads";
import { certificateRequirementSetEntry, collectingGoalEntry, conditionPriorityEntry } from "../goal-reads";
import type {
  CatalogVocabularyEntry,
  CollectionVocabulary,
  IssueFormatVocabularyEntry,
  ConditionVocabularyEntry,
  PlatformVocabularyEntry,
  SubtypeVocabularyEntry,
  TreeVocabularyEntry,
  VocabularyEntry,
} from "../vocabulary";
import type { Operation, OperationContext } from "../types";

// `GET /api/v1/vocabulary` — the collection's whole configurable vocabulary, in one call (#708).
//
// **The shape matters more than the endpoint does.** An agent fetches this once at the start of a
// session and holds it for the whole of it, so every field here is paid for in the agent's context
// window on every subsequent turn — which is the binding constraint on this surface (#706). That is
// why this reads its own narrow columns instead of calling the screen readers beside it.
//
// **On not reusing `getStampConditions` and friends, because that is the decision to argue with.**
// Those functions exist and this could call eight of them. It does not, for two reasons and neither
// is performance alone. They are **screen-shaped**: `getLocations` counts children and copies per
// row, `readCollectionAreas` joins every area's books and vendors and resolves a prefix per pair,
// `getCatalogTree` nests every edition year under every book. An agent needs none of that, and a
// response shaped like a screen's payload is #706's named example of how to spend an agent's context
// on nothing. And each of them re-checks collection ownership, which `resolveAgentApiCaller` has
// already established from the token — `readCollectionAreas` exists in `areas.ts` precisely to skip
// that check for a caller that owns it, so the precedent is already in the tree.
//
// **This is not a second source of truth and could not become one**: it reads the same tables and
// selects a strict subset of the same columns, and it derives nothing whatsoever. Every figure the
// screen readers compute — the counts, the resolved prefixes — is a derivation this file does not
// make. Renaming a condition moves both paths together because both read `stamp_condition.name`.
//
// **This is the only server-side module #708 adds.** The response shape, the resolver and its two
// refusals are all pure, in `../vocabulary.ts`, where `pnpm test:unit` can hold them
// (`agent-api.md`, *The module layout is the Prisma-free split*). The import direction is one-way:
// `registry.ts` imports this, and this imports the types and helpers beside it and never the
// registry (#658).

/**
 * The label to publish beside a canonical name, or `undefined` when there is nothing to say.
 *
 * **Omitted when it is absent or identical to the name**, which is the common case by a wide margin
 * — a collection with no translations pays nothing at all for this field. That is deliberate: an
 * agent holds this response for a session, and a `label` echoing every `name` would double the size
 * of every vocabulary to say nothing.
 */
function labelFor(name: string, ...candidates: readonly (string | null | undefined)[]): string | undefined {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed && trimmed !== name) return trimmed;
  }
  return undefined;
}

/** Drop the `label` key entirely when there is none, rather than sending `"label": null`. */
function entry(
  id: string,
  name: string,
  abbreviation: string | null,
  label: string | undefined
): VocabularyEntry {
  return {
    id,
    name,
    ...(abbreviation && abbreviation.trim() !== "" ? { abbreviation: abbreviation.trim() } : {}),
    ...(label ? { label } : {}),
  };
}

/**
 * Read the collection's vocabulary.
 *
 * Nothing here depends on anything else here, except the collection row itself, which has to come first:
 * it carries the `defaultLanguage` every translation is selected by, and it is where ownership is proved.
 */
export async function readCollectionVocabulary(
  context: OperationContext
): Promise<CollectionVocabulary> {
  const { collectionId, ownerId } = context;

  // Scoped by owner as well as by id, so the ownership check costs nothing extra. The token is
  // pinned to one collection (#706), so this can only fail if the collection was deleted between
  // the token being minted and now — which is a `not_found`, not a 500.
  const collection = await collectionDb(collectionId).collection.findFirst({
    where: { id: collectionId, ownerId },
    select: { baseCurrency: true, defaultLanguage: true },
  });
  if (!collection) {
    throw notFound(
      "This token's collection no longer exists. Ask the collector for a token on a live collection."
    );
  }
  const language = collection.defaultLanguage;

  const [own, presets, goals, certificatePresets] = await Promise.all([
      // The small dictionaries, one after another in one transaction: each by itself would be a
      // transaction of its own, which takes longer than the reading.
      collectionDb(collectionId).$transaction(async (tx) => ({
        conditions: await tx.stampCondition.findMany({
          where: { collectionId },
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            name: true,
            abbreviation: true,
            symbol: true,
            priceOnly: true,
            translations: { where: { language }, select: { name: true } },
          },
        }),
        formats: await tx.stampFormat.findMany({
          where: { collectionId },
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            name: true,
            abbreviation: true,
            translations: { where: { language }, select: { name: true } },
          },
        }),
        certificateStatuses: await tx.certificateStatus.findMany({
          where: { collectionId },
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            name: true,
            abbreviation: true,
            translations: { where: { language }, select: { name: true } },
          },
        }),
        subtypes: await tx.stampSubtype.findMany({
          where: { collectionId },
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            name: true,
            actsAsVariant: true,
            isDefault: true,
            translations: { where: { language }, select: { name: true } },
          },
        }),
        areas: await tx.collectionArea.findMany({
          where: { collectionId },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: {
            id: true,
            name: true,
            parentId: true,
            assignable: true,
            titleName: true,
            translations: { where: { language }, select: { titleName: true } },
          },
        }),
        locations: await tx.location.findMany({
          where: { collectionId },
          orderBy: { name: "asc" },
          select: { id: true, name: true, parentId: true, assignable: true },
        }),
        vendors: await tx.catalogVendor.findMany({
          where: { collectionId },
          orderBy: { name: "asc" },
          select: { id: true, name: true, abbreviation: true },
        }),
        catalogs: await tx.catalogName.findMany({
          where: { vendor: { collectionId } },
          orderBy: [{ vendor: { name: "asc" } }, { name: "asc" }],
          select: { id: true, name: true, vendorId: true, currency: true },
        }),
        // The platforms (#1955; ADR-0071), every one — a switched-off platform still names the records
        // on it, so a read must be able to filter by it. **Three guards** over what leaves: this
        // `where` decides *whose rows*, the `select` *which columns*, and the mapper below *what reaches
        // the agent*, naming each field rather than spreading the row. The mapper is the one that
        // holds — the row carries the collector's private notes — so do not "simplify" it into a spread.
        platforms: await tx.platform.findMany({
          where: { collectionId },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            platformCurrency: true,
            platformModule: true,
            enabled: true,
            // The groups a Facebook offer may be in (#1663) — in use only, as the offer form offers them.
            facebookGroups: { where: { archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } },
          },
        }),
        // **The same three guards, and here the mapper matters more** (#712). A platform is a
        // marketplace; an exchange partner is a **person** — and `Contact` is the row that carries
        // `email`, `phone`, `fullName` and `notes`. Two fields leave this query and two
        // reach the agent. The role flags are independent and combinable (ADR-0007 §4), so a contact
        // who is both a partner and a seller is returned; their personal columns still are not.
        exchangePartners: await tx.contact.findMany({
          where: { collectionId, exchangePartner: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        }),
        // The four attribute dictionaries (#71), for `update_stamp` (#1438), in the collector's order.
        colors: await tx.stampColor.findMany({
          where: { collectionId },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: { id: true, name: true, translations: { where: { language }, select: { name: true } } },
        }),
        watermarks: await tx.stampWatermark.findMany({
          where: { collectionId },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: { id: true, name: true, translations: { where: { language }, select: { name: true } } },
        }),
        papers: await tx.stampPaper.findMany({
          where: { collectionId },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: { id: true, name: true, translations: { where: { language }, select: { name: true } } },
        }),
        printings: await tx.stampPrinting.findMany({
          where: { collectionId },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: { id: true, name: true, translations: { where: { language }, select: { name: true } } },
        }),
        // The issue formats (#2439), for `update_stamp`, `update_stamps` and the stamp and copy
        // filters (#2445), in the collector's order.
        issueFormats: await tx.stampIssueFormat.findMany({
          where: { collectionId },
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            name: true,
            abbreviation: true,
            color: true,
            countsTowardsSeries: true,
            translations: { where: { language }, select: { name: true } },
          },
        }),
        // The collector's tags (#152, #1181), for `update_copy` and `update_copies` (#2985), in the
        // dictionary's own alphabetical order.
        tags: await tx.tag.findMany({
          where: { collectionId },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        }),
        // The albums made from a goal (#3264), named on the goal: a handful of rows, and none in a
        // collection whose albums all gather from an area.
        goalAlbums: await tx.album.findMany({
          where: { collectionId, goalId: { not: null } },
          select: { id: true, name: true, goalId: true, yearFrom: true, yearTo: true },
        }),
      })),
      // The condition priority presets and the collecting goals (#3124), for the goal reads
      // (#3132). **Through their own readers, unlike the rest of this file**, and for the reason the
      // header gives for the opposite choice: those two derive something — the tiers and the line
      // from ranks, the ladder's steps from rows — and a second derivation here is the second source
      // of truth this file refuses to be. They are narrow already: a handful of rows each.
      listConditionPresets(ownerId, collectionId),
      listCollectingGoals(ownerId, collectionId),
      // The certificate requirement sets (#3171), which goals name and #3177 writes — through their
      // reader for the same reason.
      listCertificatePresets(ownerId, collectionId),
    ]);
  const {
    conditions,
    formats,
    certificateStatuses,
    subtypes,
    areas,
    locations,
    vendors,
    catalogs,
    platforms,
    exchangePartners,
    colors,
    watermarks,
    papers,
    printings,
    issueFormats,
    tags,
    goalAlbums,
  } = own;
  const albumsOfGoal = goalAlbumsByGoal(
    goalAlbums.flatMap((album) => (album.goalId === null ? [] : [{ ...album, goalId: album.goalId }]))
  );
  const attribute = (row: { id: string; name: string; translations: { name: string | null }[] }) =>
    entry(row.id, row.name, null, labelFor(row.name, row.translations[0]?.name));

  return {
    baseCurrency: collection.baseCurrency,
    defaultLanguage: language,
    conditions: conditions.map((row): ConditionVocabularyEntry => {
      const symbol = row.symbol?.trim();
      return {
        ...entry(row.id, row.name, row.abbreviation, labelFor(row.name, row.translations[0]?.name)),
        // The catalogue symbol (#1739), omitted rather than null where none is set — `label`'s rule.
        ...(symbol ? { symbol } : {}),
        // A price column only (#2374), omitted where false — `label`'s rule again.
        ...(row.priceOnly ? { priceOnly: true as const } : {}),
      };
    }),
    formats: formats.map((row) =>
      entry(row.id, row.name, row.abbreviation, labelFor(row.name, row.translations[0]?.name))
    ),
    certificateStatuses: certificateStatuses.map((row) =>
      entry(row.id, row.name, row.abbreviation, labelFor(row.name, row.translations[0]?.name))
    ),
    subtypes: subtypes.map((row): SubtypeVocabularyEntry => ({
      ...entry(row.id, row.name, null, labelFor(row.name, row.translations[0]?.name)),
      actsAsVariant: row.actsAsVariant,
      isDefault: row.isDefault,
    })),
    // An area's public name is `titleName` — the one used in listing titles — and it is genuinely
    // different from `name`, which is an internal grouping label ("Second Republic" against
    // "Poland"). So the label falls back through the translation to it (#210, #293).
    areas: areas.map((row): TreeVocabularyEntry => ({
      ...entry(
        row.id,
        row.name,
        null,
        labelFor(row.name, row.translations[0]?.titleName, row.titleName)
      ),
      parentId: row.parentId,
      assignable: row.assignable,
    })),
    locations: locations.map((row): TreeVocabularyEntry => ({
      ...entry(row.id, row.name, null, undefined),
      parentId: row.parentId,
      assignable: row.assignable,
    })),
    catalogVendors: vendors.map((row) => entry(row.id, row.name, row.abbreviation, undefined)),
    catalogs: catalogs.map((row): CatalogVocabularyEntry => ({
      ...entry(row.id, row.name, null, undefined),
      vendorId: row.vendorId,
      currency: row.currency,
    })),
    platforms: platforms.map((row): PlatformVocabularyEntry => ({
      ...entry(row.id, row.name, null, undefined),
      currency: row.platformCurrency,
      ...(row.enabled ? {} : { enabled: false as const }),
      ...(row.platformModule === FACEBOOK_PLATFORM_MODULE
        ? { facebookGroups: row.facebookGroups.map((g) => entry(g.id, g.name, null, undefined)) }
        : {}),
    })),
    exchangePartners: exchangePartners.map((row) => entry(row.id, row.name, null, undefined)),
    colors: colors.map(attribute),
    watermarks: watermarks.map(attribute),
    papers: papers.map(attribute),
    printings: printings.map(attribute),
    issueFormats: issueFormats.map((row): IssueFormatVocabularyEntry => ({
      ...entry(row.id, row.name, null, labelFor(row.name, row.translations[0]?.name)),
      abbreviation: row.abbreviation,
      ...(isTagColor(row.color) ? { color: row.color } : {}),
      countsTowardsSeries: row.countsTowardsSeries,
    })),
    tags: tags.map((row) => entry(row.id, row.name, null, undefined)),
    conditionPriorities: presets.map((preset) =>
      conditionPriorityEntry(preset, new Map(conditions.map((row) => [row.id, row.name])))
    ),
    collectingGoals: goals.map((goal) =>
      collectingGoalEntry(
        goal,
        {
          presets: new Map(presets.map((preset) => [preset.id, preset.name])),
          areas: new Map(areas.map((row) => [row.id, row.name])),
          certificateStatuses: new Map(certificateStatuses.map((row) => [row.id, row.name])),
          formats: new Map(formats.map((row) => [row.id, row.name])),
        },
        albumsOfGoal.get(goal.id)
      )
    ),
    certificateRequirementSets: certificatePresets.map((set) =>
      certificateRequirementSetEntry(set, new Map(certificateStatuses.map((row) => [row.id, row.name])))
    ),
  };
}

/**
 * The registry entry.
 *
 * **`writes: false`, and it reads a `read` token**: nothing here changes anything, and writing to
 * the vocabulary is out of scope for the whole agent surface — an agent works within the collector's
 * configured terms, and changing them is a settings decision that stays in the UI (#708).
 *
 * **`kind: "object"` rather than `"list"`**, which is the right call and worth saying why: a list
 * gets `limit` and `cursor` appended and states a `total`, and paginating a vocabulary would be
 * exactly wrong — the agent needs all of it or none of it, and a half-fetched vocabulary is a
 * resolver that fails on values the collection really has.
 *
 * **No parameters at all.** The collection comes from the token, never from a path or a query
 * (#706), so there is nothing left to ask for.
 */
export const getCollectionVocabularyOperation: Operation = {
  name: "get_collection_vocabulary",
  method: "GET",
  path: "/vocabulary",
  description:
    "Fetch every configurable vocabulary in this collection — conditions, formats, certificate statuses, subtypes, areas, locations, catalog vendors, catalogs, marketplaces, exchange partners, the stamp attributes (colours, watermarks, papers, printings), the issue formats, the tags, the condition priority presets and the collecting goals — with the id and the collection's own name for each. Call this once at the start of a session and keep the result: every other operation that takes a condition, an area, a location and so on accepts either the id or the name from here.",
  writes: false,
  parameters: [],
  result: {
    kind: "object",
    description:
      "The collection's vocabularies, each as a flat array of `{id, name}` with `abbreviation` and `label` where the collection has them; a condition also carries its catalogue `symbol` (`**`, `*`) where the collector set one, and `priceOnly: true` where it is a price column only — a cover's FP, FW, FM — which the catalogue price tools accept and nothing describing a copy or a line does. `areas` and `locations` are trees, flattened, each row carrying `parentId` and `assignable`. `catalogs` carry `vendorId`, which joins to `catalogVendors`. `platforms` carry the `currency` an offer routed there is locked to, and `enabled: false` where the collector has switched one off — still named by what was recorded on it, no longer offered for anything new. `exchangePartners` are the people this collection trades with, by name and id only — `get_contact` reads a contact in full. `colors`, `watermarks`, `papers` and `printings` are the names `update_stamp` accepts for a stamp's attributes, and any of them may be empty. `issueFormats` are the forms a stamp is issued in — a souvenir sheet, a booklet pane — each with its `abbreviation`, its chip `color` where it has one, and `countsTowardsSeries`, whether its stamps count towards the series — false for a piece a catalogue prices as a whole, such as an FDC, which is never part of a completeness figure, a set price or a complete set; a stamp with none is an ordinary stamp, which has no row and which a filter names `none`. An issue format is the stamp's, and differs from a copy's `format` (a single, a pair, a block), which is how the collector's piece was cut or kept. `tags` are the collector's own labels, the names `update_copy` and `update_copies` put on a copy and take off; the list may be empty. `conditionPriorities` are the collector's rankings of conditions: `tiers`, best first, each the conditions of equal standing by name, and `goodEnoughTiers`, how many tiers from the best are good enough — a copy in a lower tier is held and reads *below the line*, and a condition in no tier is one the preset says nothing about. `collectingGoals` are what the collector is building: `scope` (areas with everything under them, a span of years, `except` lines taken out), `checklistKinds` (whose stamps are the goal's positions), `conditionPriority` (the preset it judges by; absent means any condition will do), `certificateLadder` (from which catalogue value, in the base currency, which certificate is asked for) `certificateRequirements` (the name of the shared set that ladder comes from; absent when the goal keeps its own) and `formats` (the format rows a goal that collects by format counts, each a position of its own per stamp, filled by any of its formats — `(single)` is the single; absent where any format will do — and on a scope line, the rows that line asks for where it differs) and `albums` (the albums made from the goal, volumes in the order of their years, each with its `id`, `name` and its own `yearFrom` / `yearTo` inside the goal — absent on a goal no album is made from; `list_albums` reads them in full); `paused: true` marks a goal that is kept and says nothing. `certificateRequirementSets` are the shared certificate ladders a goal may name instead of keeping its own, each with its `certificateLadder`. The three lists are empty in a collection with no goals; `list_goal_positions`, `list_goal_to_certify` and `match_goals` read them, and `create_collecting_goal`, `update_collecting_goal`, `create_condition_priority`, `update_condition_priority`, `create_certificate_requirements` and `update_certificate_requirements` write them. `baseCurrency` is the currency every collection-level figure is stated in.",
  },
  handler: async (context) => readCollectionVocabulary(context),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const vocabularyOperations: readonly Operation[] = [
  getCollectionVocabularyOperation,
];
