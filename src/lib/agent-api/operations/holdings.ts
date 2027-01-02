import "server-only";
import { collectionDb } from "../../db-handles";
import { areaSubtreeIds } from "../../areas";
import { countItems, countItemsByCondition, listItemsPaginated } from "../../holdings/copy-list";
import { getHoldingsValuation } from "../../holdings/value-summaries";
import type { NumberSelection } from "../../catalog-number-ranges";
import { conditionCounts, holding, valuationSummary } from "../collection-reads";
import { notFound } from "../errors";
import { listResponse, parseListWindow } from "../list";
import { issueFormatFilterParameter, resolveIssueFormatFilter } from "../issue-formats";
import { numberRangeParam, numberRangeParameters } from "../number-range";
import { optionalBoolean, optionalInteger, optionalString, stringList } from "../params";
import { loadIssueFormatEntries } from "./issue-formats";
import { resolveVocabularyValue } from "../vocabulary";
import { readCollectionVocabulary } from "./vocabulary";
import { candidateLabelsFor, loadCatalogLabelling, loadLocationPaths } from "./reads-shared";
import type { AgentConditionCount, AgentHolding, AgentValuationSummary } from "../collection-reads";
import type { ListResponse } from "../list";
import type { CollectionVocabulary } from "../vocabulary";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";
import { stampIdFromRef } from "./stamp-refs";
import { goalNamesOf, loadGoalSayings } from "./goals";

// What the collection holds, and what it is worth (#710).
//
// **Two operations over one scope, and that is the reason they share a file.** `list_holdings` pages
// the copies a scope matches and `summarize_valuation` values the same scope; they resolve the same
// parameters through the same code, and the domain functions behind them — `listItemsPaginated`,
// `countItems`, `countItemsByCondition`, `getHoldingsValuation` — already narrow through one private
// `buildItemWhere` in `holdings/copy-list.ts` for exactly this reason: *a count that disagrees with the rows under
// it is worse than no count.* Resolving the scope twice, in two files, is how that guarantee would be
// lost one refactor later.
//
// **Nothing here computes a figure.** The valuation is `getHoldingsValuation`'s, which is the Copies
// screen's own summary bar (#134/#458), and the projection in `../collection-reads.ts` narrows it.
// `valuation.md`'s standing rule survives the narrowing unchanged: a total never travels without the
// counts saying how much of the collection is behind it.

// ── The scope ────────────────────────────────────────────────────────────────

/**
 * The scoping parameters, declared once and shared by both operations.
 *
 * **Six named scopes and not a filter surface**, which is #710's first decision — and a seventh since
 * #1651, *variant to settle*, which names the collector's own worklist of copies still to identify, and an eighth since #2445,
 * *issue format* — *my souvenir sheets* — and since #3822 a range of catalogue numbers. Each names something
 * a collector would say out loud — *what have I got from this series, from this country, from this
 * year, of this stamp, in this drawer, in this grade* — and they compose with AND. What is
 * deliberately **not** here is the rest of the Copies list's two dozen filters: an agent resolves a
 * wide parameter surface by guessing, and every knob added is one more thing for it to guess wrong.
 *
 * **There is no *where is this copy* verb**, and this is where it went. #710's fifth bullet asks for
 * *where a copy is, by location*; every row below already states its own `location` and
 * `locationRef`, which answers *where is it* without a second call — and that is what lets the
 * issue's *Done when* pair happen in one call rather than three. The other half of the bullet, *what
 * is in this drawer*, is the `location` scope here. A separate operation would have been a third way
 * of asking one question.
 */
const SCOPE_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "issue_id",
    in: "query",
    type: "string",
    required: false,
    description:
      "Restrict to copies of stamps in this series. Get the id from `search_collection` or `get_issue`.",
  },
  {
    name: "stamp_id",
    in: "query",
    type: "string",
    required: false,
    description: "Restrict to copies of this one catalogue entry exactly. Variants are not rolled in — a variant's copies are its own. A stamp may also be named by its short number, `st 123`.",
  },
  {
    name: "area",
    in: "query",
    type: "string",
    required: false,
    description:
      "Restrict to copies whose stamp sits in this collecting area, and in every area nested under it. Takes the area's name from `get_collection_vocabulary` or its id.",
  },
  {
    name: "year",
    in: "query",
    type: "integer",
    required: false,
    description: "Restrict to copies whose stamp was issued in this year.",
  },
  ...numberRangeParameters("copies of stamps"),
  {
    name: "location",
    in: "query",
    type: "string",
    required: false,
    description:
      "Restrict to copies filed in this storage location, and in every location nested under it. Takes the location's name from `get_collection_vocabulary` or its id.",
  },
  {
    name: "condition",
    in: "query",
    type: "string",
    required: false,
    description:
      "Restrict to copies in this grade. Takes the condition's name or abbreviation from `get_collection_vocabulary` (`MNH` works) or its id.",
  },
  {
    name: "variant_to_settle",
    in: "query",
    type: "boolean",
    required: false,
    description:
      "`true` restricts to copies whose variant is still to be settled — filed on a stamp that has variants, or identified as one of several candidate stamps (`candidates` on the row); `false` to the rest. Leave it out for both.",
  },
  // The eighth (#2445): the issue format of the copy's stamp — the Copies list's own filter (#2440),
  // which a copy carrying several stamps matches when any of them is in a format named.
  issueFormatFilterParameter("copies whose stamp — or any stamp the copy carries — is"),
];

/** The scope as `holdings/copy-list.ts` takes it. */
interface HoldingScope {
  readonly issueId?: string;
  readonly stampId?: string;
  readonly areaIds?: string[];
  readonly year?: number;
  readonly numbers?: NumberSelection;
  readonly locationId?: string;
  readonly conditionIds?: string[];
  readonly variantToSettle?: boolean;
  readonly issueFormatIds?: string[];
}

/**
 * Turn what the agent sent into what `holdings/copy-list.ts` takes.
 *
 * **A named scope that matches nothing is a refusal rather than an empty answer**, which is the one
 * judgement in this function. An agent handed `[]` cannot tell *you hold none of these* from *that id
 * was wrong*, and the first is an answer while the second is a mistake it could fix — so an
 * `issue_id` or `stamp_id` naming nothing in this collection is `not_found`, and a bad area,
 * location or condition is `resolveVocabularyValue`'s own refusal, which hands back the accepted
 * names (#708). Both are the same convention: an agent told what would have worked corrects itself
 * in one turn.
 *
 * **The vocabulary is read only when a vocabulary value was sent**, and it is read through
 * `readCollectionVocabulary` — the very endpoint the agent took those names from. Resolving against a
 * narrower query would be a second place for a dictionary row to be spelled, and the failure would be
 * a name the agent was told to send being refused.
 */
async function resolveScope(
  context: OperationContext,
  params: ParsedParams
): Promise<HoldingScope> {
  const issueId = optionalString(params, "issue_id");
  const stampIdRef = optionalString(params, "stamp_id");
  const stampId = stampIdRef === null ? null : await stampIdFromRef(context, stampIdRef, "stamp_id");
  const area = optionalString(params, "area");
  const year = optionalInteger(params, "year");
  const numbers = numberRangeParam(params);
  const location = optionalString(params, "location");
  const condition = optionalString(params, "condition");
  const variantToSettle = optionalBoolean(params, "variant_to_settle");
  const issueFormatRefs = stringList(params, "issue_format");

  const vocabulary: CollectionVocabulary | null =
    area !== null || location !== null || condition !== null
      ? await readCollectionVocabulary(context)
      : null;

  const scope: HoldingScope = {
    ...(issueId !== null ? { issueId } : {}),
    ...(stampId !== null ? { stampId } : {}),
    ...(year !== null ? { year } : {}),
    ...(numbers ? { numbers } : {}),
    ...(variantToSettle !== null ? { variantToSettle } : {}),
    ...(issueFormatRefs.length > 0
      ? {
          issueFormatIds: resolveIssueFormatFilter(
            issueFormatRefs,
            await loadIssueFormatEntries(context),
            "issue_format"
          ),
        }
      : {}),
    ...(condition !== null && vocabulary
      ? {
          conditionIds: [
            resolveVocabularyValue(condition, vocabulary.conditions, {
              vocabulary: "condition",
              parameter: "condition",
            }),
          ],
        }
      : {}),
    ...(location !== null && vocabulary
      ? {
          locationId: resolveVocabularyValue(location, vocabulary.locations, {
            vocabulary: "location",
            parameter: "location",
          }),
        }
      : {}),
  };

  if (issueId !== null) await assertIssue(issueId, context.collectionId);
  if (stampId !== null) await assertStamp(stampId, context.collectionId);

  if (area !== null && vocabulary) {
    const areaId = resolveVocabularyValue(area, vocabulary.areas, {
      vocabulary: "area",
      parameter: "area",
    });
    // The area **plus every area nested under it**, which is what a collector means by "Poland":
    // `areaIds` is documented as the resolved subtree and `holdings/copy-list.ts` does not walk the tree itself.
    // `areaSubtreeIds` keeps the root, exactly as the bulk-lot builder needs it to (#759).
    return { ...scope, areaIds: await areaSubtreeIds(context.collectionId, areaId) };
  }
  return scope;
}

async function assertIssue(issueId: string, collectionId: string): Promise<void> {
  const issue = await collectionDb(collectionId).issue.findFirst({
    where: { id: issueId, collectionId },
    select: { id: true },
  });
  if (!issue) {
    throw notFound(
      `No series with id "${issueId}" is in this token's collection. Use \`search_collection\` to find the right id.`
    );
  }
}

async function assertStamp(stampId: string, collectionId: string): Promise<void> {
  const stamp = await collectionDb(collectionId).stamp.findFirst({
    where: { id: stampId, collectionId },
    select: { id: true },
  });
  if (!stamp) {
    throw notFound(
      `No stamp with id "${stampId}" is in this token's collection. Use \`search_collection\` to find the right id.`
    );
  }
}

/**
 * What *held* means, and it is the Copies screen's own answer rather than a new one.
 *
 * `excludeGone` drops the copies that have **left** — sold on a sale line, or given away on a closed
 * trade's give line (#644) — and leaving `includeDisposed` off drops the ones written off after
 * delivery (#394). What is left is what the collector still has, in-flight copies included: a copy in
 * the post is bought (ADR-0032 §7), which is why each row states its own `deliveryState` rather than
 * this filter pretending it has arrived.
 */
const HELD = { excludeGone: true } as const;

// ── list_holdings ────────────────────────────────────────────────────────────

export interface AgentHoldingsResponse extends ListResponse<AgentHolding> {
  /** The condition breakdown over the **whole** match, not over this page. */
  readonly byCondition: AgentConditionCount[];
}

export async function readHoldings(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentHoldingsResponse> {
  const scope = await resolveScope(context, params);
  const window = parseListWindow(params);
  const filters = { ...scope, ...HELD };

  const [page, total, byCondition, vocabulary, labelling, locations] = await Promise.all([
    listItemsPaginated(context.ownerId, context.collectionId, {
      ...filters,
      offset: window.offset,
      pageSize: window.limit,
    }),
    // **The match count, never `items.length`** (#706): a total derived from its own page always
    // claims to be complete, which is the failure the envelope exists to prevent.
    countItems(context.ownerId, context.collectionId, filters),
    countItemsByCondition(context.ownerId, context.collectionId, filters),
    readCollectionVocabulary(context),
    loadCatalogLabelling(context.collectionId),
    loadLocationPaths(context.collectionId),
  ]);

  const conditionNames = new Map(vocabulary.conditions.map((row) => [row.id, row.name]));
  // What the collecting goals say of the page's stamps (#3132): one batched read for the page, and
  // one query when the collection has no active goal.
  const goals = await loadGoalSayings(
    context,
    page.items.map((copy) => copy.stampId),
    goalNamesOf(vocabulary)
  );

  return {
    ...listResponse(
      page.items.map((copy) =>
        holding(copy, {
          catalogNumbers: labelling.labelFor(copy.areaId, copy.issueId, copy.catalogNumbers),
          candidateLabels: candidateLabelsFor(labelling, copy),
          location: locations.pathFor(copy.locationId),
          goals: goals.forCopy(copy),
        })
      ),
      total,
      window
    ),
    byCondition: conditionCounts(byCondition, conditionNames),
  };
}

export const listHoldingsOperation: Operation = {
  name: "list_holdings",
  method: "GET",
  path: "/holdings",
  description:
    "What the collection actually holds, narrowed to a series, a stamp, an area, a year, a range of catalogue numbers, a storage location, a grade or the stamp's issue format — any of them, in combination. Each row says which stamp it is, what condition it is in and where it is filed, so one call answers what is held and where it sits. This is the operation for `what do I have from …` questions; sold copies and ones written off are not in it.",
  writes: false,
  parameters: SCOPE_PARAMETERS,
  result: {
    kind: "list",
    description:
      "The copies held in the scope asked for, in the order they were added to the collection. `byCondition` counts the **whole** match by grade, not just this page, so the question `in what condition` is answered even when the rows were trimmed. A cover or other piece — several stamps, or one on a format of kind on cover or on piece — has no condition: its row carries no `condition` and `byCondition` does not count it. A copy with no `certificate` carries none and one with no `format` is a single; `issueFormat` is its stamp's — the form the stamp was issued in, a souvenir sheet or a booklet pane — and absent for an ordinary stamp. `deliveryState` separates what is in hand (`delivered`, `to_sort`) from what is still on its way (`ordered`, `in_transit`) — both are held. `location` is the full filing path and `locationRef` the mark written on the shelf; a ref only means anything inside its own location. `keepThisOne: true` marks a copy the collector told the collecting goals to keep. `goals` is what each active collecting goal covering the copy's stamp says, as on `get_copy`: the goal, the position's `status` (`missing`, `below_line`, `without_certificate`, `fine`), `serves: true` when this copy is the one the status is read from or `servingCopyId` when another is, `lookingFor` and `certificate`; it is absent when no active goal covers the stamp. With no scope given this is the whole collection.",
  },
  handler: async (context, params) => readHoldings(context, params),
};

// ── summarize_valuation ──────────────────────────────────────────────────────

export async function readValuation(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentValuationSummary> {
  const scope = await resolveScope(context, params);
  const summary = await getHoldingsValuation(context.ownerId, context.collectionId, {
    ...scope,
    ...HELD,
  });
  return valuationSummary(summary);
}

export const summarizeValuationOperation: Operation = {
  name: "summarize_valuation",
  method: "GET",
  path: "/holdings/valuation",
  description:
    "What a part of the collection is worth, four ways at once: the catalogue's list price, what the market has actually paid for copies like these, what the collector paid (with what opening balances were stated to be worth kept apart), and what the copies in the same scope that are gone had cost. Takes the same scope as `list_holdings`, so `what is my Poland 1920s worth` is one call. Every total comes with the counts saying how many copies are behind it — read them: a figure resting on a fifth of the copies is not the collection's worth.",
  writes: false,
  parameters: SCOPE_PARAMETERS,
  result: {
    kind: "object",
    description:
      "Five totals over one scope, every amount in `baseCurrency`. `catalogue` is what a published catalogue lists, with `unpricedCount` (no catalogue row matched the copy), `markedCount` (the catalogue gives no price on purpose — it prints — or ? for the copy's condition — so there is nothing to enter), `unconvertibleCount` (priced in a currency with no rate) and `uncertainCount` (the stamp's variant is unknown, so the figure is the cheapest of its priced variants — an estimate). `catalogue.olderEditionCount` is the priced copies whose figure is read from an older edition of its catalogue than the newest the collection has, so a newer price may need recording. Both `catalogue` and `market` carry `faultReducedCount` and `faultReductionTotal`: copies the collector lowered by a percentage for their faults are counted at the lowered figure, and the total plus `faultReductionTotal` is what they would be without it. `market` is what auction results say, and `noEvidenceCount` is the copies with no results at all, which contribute nothing rather than a catalogue-derived stand-in. `cost` is what was paid, with `pendingCount` for copies in a purchase lot not yet split and `noneCount` for ones never costed. `openingValue` is the same shape over the copies that came in on an opening balance rather than a purchase: what the collector stated they were worth, which counts towards profit on sale but was never spent, so it is never inside `cost` — `noneCount` there is copies whose lot was given no value. `writeOff` is what the copies in scope that are no longer held had cost — so this reads over a wider set than `list_holdings`, whose rows are the held ones only; the two are not meant to agree.",
  },
  handler: async (context, params) => readValuation(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const holdingsOperations: readonly Operation[] = [
  listHoldingsOperation,
  summarizeValuationOperation,
];
