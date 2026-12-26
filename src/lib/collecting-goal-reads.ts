import "server-only";
import { assertCollectionOwner } from "./collection-owner";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { anyHeldCopiesWhere } from "./copy-counts";
import { asChecklistKind, type ChecklistKind } from "./checklist-kind";
import { loadVariantChains } from "./checklist-variant-rollup";
import type { VariantChain } from "./checklist-completeness-rules";
import {
  ladderSteps,
  type CertificateRequirement,
  type LadderStep,
} from "./collecting-goal-certificate-rules";
import {
  judgeCopy,
  positionStatus,
  type CopyJudgement,
  type GoalStandard,
  type PositionStatus,
} from "./collecting-goal-judging-rules";
import {
  boardCounts,
  goalMarkReading,
  matchesGoalFilter,
  type GoalBoardCounts,
  type GoalFilter,
  type GoalMarkReading,
} from "./collecting-goal-mark-rules";
import type { CopyPlace } from "./collecting-goal-suggestion-rules";
import {
  formatRowName,
  formatRowOf,
  formatRowShortName,
  lineFormatRows,
  positionKey,
  SINGLE_FORMAT_NAME,
  type FormatId,
  type FormatRowId,
  type GoalFormats,
} from "./collecting-goal-format-rules";
import {
  goalPositions,
  positionsAnswered,
  type CountedChecklist,
} from "./collecting-goal-position-rules";
import {
  checklistKindsFor,
  formatRowsFor,
  lineHolds,
  normalizeChecklistKinds,
  normalizeScopeLine,
  resolveGoalScope,
  scopeAreaIds,
  scopeChecklistKinds,
  stampInScope,
  type GoalScope,
  type ResolvedGoalScope,
  type ScopeStamp,
} from "./collecting-goal-scope-rules";
import { GOAL_SELECT, goalLadderRows, goalScope } from "./collecting-goals";
import type { GapFilter } from "./collecting-goal-gap-rules";
import { goalAlbumStampIds } from "./album-goal";
import { presetRanking } from "./condition-presets";
import { COUNTING_CHECKLIST_MEMBER, COUNTS_TOWARDS_SERIES_STAMP } from "./issue-format-series";
import { pickCatalogCellFor, type RawCatalogPrice } from "./catalog-price";
import { buildDescendantMap, getCollectionBaseCurrency, safeRateMap } from "./pricing";
import { closeMootReplacements } from "./replacements";
import { getBulkQuickCatalogPriceContext } from "./stamps";
import { childIsVariant, VARIANT_FLAG_SELECT } from "./variant-classification";
import { NotFoundError } from "./platform/not-found";

// What the collecting goals say about stamps and copies (#3124; ADR-0087 §5–§8) — the reads. Nothing
// here is stored: every answer is worked out from the goals as they stand, the checklists as they
// stand and the copies as they are held, so an edit to any of them shows on the next read.
//
// **Batched over the stamps asked for, never a query per stamp.** A read costs a fixed handful of
// queries whatever it is asked about: the goals, the area tree, the variant chains (one per level of
// the tree, `loadVariantChains`), the memberships along them, the stamps' areas and years, the
// copies, and the catalogue values.
//
// Three rules hold in every read:
//
// - **A position is counted as Completeness counts it** (#661): a checklist is asked with its whole
//   counting membership (`COUNTING_CHECKLIST_MEMBER`), the nearest member along the copy's variant
//   chain is the one filled (`satisfiedMember`), and only then is the goal asked whether that
//   checklist counts for that stamp.
// - **The per-browser *Show specialised checklists* switch is never read.** A goal counts by the
//   kinds stored on it and on its lines.
// - **A position is a stamp in a format row** (#3173): under *Any format* one position per stamp,
//   read from the copies of every format; with format rows one position per row that applies to
//   the stamp (its lines' choice), read from the copies of that row's formats only. Every reading
//   carries its `rowId` — null under *Any format* — so a goal without rows reads exactly as before.

// ── The goals, as the reads use them ─────────────────────────────────────────

/** A goal with everything the rules read, resolved once for a whole read. */
export interface LoadedGoal {
  id: string;
  name: string;
  paused: boolean;
  /** The preset the goal names, or null for *collected, no condition preference*. */
  preset: { id: string; name: string } | null;
  /** The certificate ladder, lowest threshold first — what a screen writes out. */
  ladder: LadderStep[];
  /** The scope with each line's area expanded to its subtree. */
  scope: ResolvedGoalScope;
  /** What a copy is judged against. */
  standard: GoalStandard;
  /** The goal's formats (#3173): null is *Any format*; otherwise its rows, in order. */
  formats: GoalFormats;
  /** Each row's names — *Horizontal pair or Vertical pair*, and *Pair* for a chip. */
  rowNames: Map<string, { name: string; shortName: string }>;
}

const LOADED_GOAL_SELECT = {
  ...GOAL_SELECT,
  preset: {
    select: {
      id: true,
      name: true,
      goodEnoughRank: true,
      entries: { select: { conditionId: true, rank: true } },
    },
  },
} as const;

interface LoadGoalsOptions {
  goalIds?: readonly string[];
  includePaused?: boolean;
}

/**
 * The collection's goals in their own order, resolved against the area tree. Two queries.
 *
 * **Paused goals are left out unless asked for**: a paused goal says nothing on any screen but its
 * own.
 */
async function loadGoals(
  collectionId: string,
  opts: LoadGoalsOptions = {},
  db?: DbTransaction
): Promise<LoadedGoal[]> {
  if (!db) return collectionDb(collectionId).$transaction((tx) => loadGoals(collectionId, opts, tx));
  const rows = await db.collectingGoal.findMany({
    where: {
      collectionId,
      ...(opts.goalIds ? { id: { in: [...opts.goalIds] } } : {}),
      ...(opts.includePaused ? {} : { paused: false }),
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: LOADED_GOAL_SELECT,
  });
  if (rows.length === 0) return [];
  const areas = await db.collectionArea.findMany({
    where: { collectionId },
    select: { id: true, parentId: true },
  });
  const formatNames = rows.some((row) => row.byFormat)
    ? await db.stampFormat.findMany({ where: { collectionId }, select: { id: true, name: true } })
    : [];
  const nameOf = formatNameOf(formatNames);
  return rows.map((row) => {
    const ladderRows = goalLadderRows(row);
    const scope = resolveGoalScope(goalScope(row), areas);
    return {
      id: row.id,
      name: row.name,
      paused: row.paused,
      preset: row.preset ? { id: row.preset.id, name: row.preset.name } : null,
      ladder: ladderSteps(ladderRows),
      scope,
      standard: {
        preset: row.preset ? presetRanking(row.preset) : null,
        ladder: ladderRows,
        formats: scope.formats,
      },
      formats: scope.formats,
      rowNames: new Map(
        (scope.formats ?? []).map((r) => [
          r.id,
          { name: formatRowName(r, nameOf), shortName: formatRowShortName(r, nameOf) },
        ])
      ),
    };
  });
}

/** {@link loadGoals} for whoever asks: that the collection is theirs is read with it. */
async function loadGoalsOf(
  ownerId: string,
  collectionId: string,
  opts: LoadGoalsOptions = {}
): Promise<LoadedGoal[]> {
  return collectionDb(collectionId).$transaction(async (tx) => {
    await assertCollectionOwner(ownerId, collectionId, tx);
    return loadGoals(collectionId, opts, tx);
  });
}

/** A format by its name, the single as *Single* (ADR-0020). */
function formatNameOf(formats: readonly { id: string; name: string }[]): (id: FormatId) => string {
  const names = new Map(formats.map((f) => [f.id, f.name]));
  return (id) => (id === null ? SINGLE_FORMAT_NAME : (names.get(id) ?? "…"));
}

// ── Which positions a copy of a stamp answers ────────────────────────────────

/** A stamp's place for the scope rules: every area it is linked to, and its own issued year. */
async function loadScopeStamps(
  collectionId: string,
  stampIds: Iterable<string>,
  db: DbTransaction = collectionDb(collectionId)
): Promise<Map<string, ScopeStamp>> {
  const ids = [...new Set(stampIds)];
  if (ids.length === 0) return new Map();
  const rows = await db.stamp.findMany({
    where: { collectionId, id: { in: ids } },
    select: {
      id: true,
      issuedYear: true,
      stampAreaLinks: { select: { collectionAreaId: true } },
    },
  });
  return new Map(
    rows.map((r) => [
      r.id,
      { areaIds: r.stampAreaLinks.map((l) => l.collectionAreaId), issuedYear: r.issuedYear },
    ])
  );
}

const NOWHERE: ScopeStamp = { areaIds: [], issuedYear: null };

/** The kinds of checklists that apply to each stamp in one goal, worked out once per stamp. */
function kindsOfIn(scope: ResolvedGoalScope, stamps: ReadonlyMap<string, ScopeStamp>) {
  const memo = new Map<string, ChecklistKind[]>();
  return (stampId: string): ChecklistKind[] => {
    let kinds = memo.get(stampId);
    if (!kinds) {
      kinds = checklistKindsFor(scope, stamps.get(stampId) ?? NOWHERE);
      memo.set(stampId, kinds);
    }
    return kinds;
  };
}

/** The format rows that apply to each stamp in one goal (#3173), worked out once per stamp. */
function rowsOfIn(scope: ResolvedGoalScope, stamps: ReadonlyMap<string, ScopeStamp>) {
  const memo = new Map<string, FormatRowId[]>();
  return (stampId: string): FormatRowId[] => {
    let rows = memo.get(stampId);
    if (!rows) {
      rows = formatRowsFor(scope, stamps.get(stampId) ?? NOWHERE);
      memo.set(stampId, rows);
    }
    return rows;
  };
}

/** All the positions read of a goal: which one it is, and its scope — a saved goal, or the scope an
 *  editor is still holding (#3125). */
type ScopedGoal = Pick<LoadedGoal, "id" | "scope">;

/** What the goals answer about the stamps asked: where a copy of each would count. */
interface GoalAnswers {
  /** The positions a copy on `stampId` answers in the goal, finest first; empty for none. */
  positions(goalId: string, stampId: string): string[];
  /** Whether the stamp itself is inside the goal's scope — whether or not anything names it. */
  inScope(goalId: string, stampId: string): boolean;
  /** The counted checklists that make `positionId` a position of the goal. */
  checklistIds(goalId: string, positionId: string): string[];
  /** The format rows that apply to a stamp in the goal (#3173) — `[null]` under *Any format*, empty
   *  outside the scope. Asked of a position's stamp: that is where its lines are. */
  rows(goalId: string, stampId: string): FormatRowId[];
}

const NO_ANSWERS: GoalAnswers = {
  positions: () => [],
  inScope: () => false,
  checklistIds: () => [],
  rows: () => [],
};

/**
 * For every stamp asked and every goal given: the positions a copy of that stamp answers.
 *
 * The variant chains (one query per level), then two queries: the counting memberships of every
 * stamp along the chains — **whole, not narrowed to the goal**, because which member a copy fills is
 * the checklist's question before it is the goal's — and the areas and years of the stamps the
 * scope has to be asked about.
 */
async function loadAnswers(
  collectionId: string,
  goals: readonly ScopedGoal[],
  stampIds: Iterable<string>
): Promise<GoalAnswers> {
  const asked = [...new Set(stampIds)];
  if (goals.length === 0 || asked.length === 0) return NO_ANSWERS;

  const kinds = new Set<ChecklistKind>();
  for (const goal of goals) for (const kind of scopeChecklistKinds(goal.scope)) kinds.add(kind);

  const { chains, memberships, stamps } = await collectionDb(collectionId).$transaction(async (tx) => {
    const chains = await loadVariantChains(collectionId, asked, tx);
    const chainIds = new Set<string>();
    for (const chain of chains.values()) for (const id of chain) chainIds.add(id);
    const memberships =
      kinds.size === 0
        ? []
        : await tx.checklistStamp.findMany({
            where: {
              stampId: { in: [...chainIds] },
              checklist: { collectionId, kind: { in: [...kinds] } },
              ...COUNTING_CHECKLIST_MEMBER,
            },
            select: { checklistId: true, stampId: true, checklist: { select: { kind: true } } },
          });
    return { chains, memberships, stamps: await loadScopeStamps(collectionId, chainIds, tx) };
  });

  // Each checklist with the members it has along the chains — all `satisfiedMember` can reach —
  // and, per stamp, the checklists naming it, so a chain is asked only the checklists that could
  // answer it rather than every checklist of the collection.
  const checklists = new Map<string, { id: string; kind: ChecklistKind; members: Set<string> }>();
  const naming = new Map<string, Set<string>>();
  for (const m of memberships) {
    let checklist = checklists.get(m.checklistId);
    if (!checklist) {
      checklist = { id: m.checklistId, kind: asChecklistKind(m.checklist.kind), members: new Set() };
      checklists.set(m.checklistId, checklist);
    }
    checklist.members.add(m.stampId);
    const of = naming.get(m.stampId);
    if (of) of.add(m.checklistId);
    else naming.set(m.stampId, new Set([m.checklistId]));
  }

  /** The checklists naming any stamp of a chain. */
  const checklistsAlong = (chain: VariantChain): CountedChecklist[] => {
    const ids = new Set<string>();
    for (const stampId of chain) for (const id of naming.get(stampId) ?? []) ids.add(id);
    return [...ids].map((id) => checklists.get(id)!);
  };

  const perGoal = new Map(
    goals.map((goal) => [
      goal.id,
      {
        kindsOf: kindsOfIn(goal.scope, stamps),
        rowsOf: rowsOfIn(goal.scope, stamps),
        positions: new Map<string, string[]>(),
      },
    ])
  );

  return {
    positions(goalId, stampId) {
      const goal = perGoal.get(goalId);
      if (!goal) return [];
      let answered = goal.positions.get(stampId);
      if (!answered) {
        const chain = chains.get(stampId) ?? [stampId];
        answered = positionsAnswered(chain, checklistsAlong(chain), goal.kindsOf);
        goal.positions.set(stampId, answered);
      }
      return answered;
    },
    inScope(goalId, stampId) {
      return (perGoal.get(goalId)?.kindsOf(stampId).length ?? 0) > 0;
    },
    checklistIds(goalId, positionId) {
      const goal = perGoal.get(goalId);
      if (!goal) return [];
      const kindsHere = goal.kindsOf(positionId);
      return [...(naming.get(positionId) ?? [])].filter((id) =>
        kindsHere.includes(checklists.get(id)!.kind)
      );
    },
    rows(goalId, stampId) {
      return perGoal.get(goalId)?.rowsOf(stampId) ?? [];
    },
  };
}

// ── The value a threshold is compared with ───────────────────────────────────

/** One stamp in one condition — what a threshold value is asked for. */
export interface ThresholdSubject {
  stampId: string;
  conditionId: string;
}

/** The key a {@link getGoalThresholdValues} answer is filed under. */
export function thresholdKey(stampId: string, conditionId: string): string {
  return `${stampId}|${conditionId}`;
}

/**
 * **The value a certificate threshold is compared with** (ADR-0087 §6), for many stamp × condition
 * pairs at once: the catalogue value of the stamp in that condition, **without a certificate, as a
 * single**, on the primary catalogue of the stamp's area, converted to the collection's base
 * currency.
 *
 * **The edition** is the latest one that records anything at that key — a price or a mark (the
 * owner, 2026-12-13, #3207). A new edition added before its figures are typed in leaves the older
 * edition's figure answering, as copy valuation's `pickCatalogCellFor` has it, and the year of that
 * older edition is said beside the value ({@link getGoalThresholdReadings}); a mark on the newest
 * edition that records anything still means *no value*.
 *
 * The latest edition is read through `getBulkQuickCatalogPriceContext` — the bulk shape of the
 * reader behind the *Set condition* step's catalogue value field (#593) — and is **not a second
 * implementation**: where the latest edition has a figure, it is the figure that field shows for the
 * same stamp and condition with no certificate chosen, in base currency. Value modifiers, the format and a copy's fault discount do not move it.
 *
 * **An umbrella with no price of its own** in the condition — a stamp whose variants are what the
 * catalogue prices (ADR-0010 §3) — takes the **lowest** of its variants' values in that condition,
 * each read the same way, as an unsettled copy under an umbrella takes the lowest of the main type
 * and its variants (#2873; the owner, 2026-12-13, #3145).
 *
 * Null is *no value*: no primary catalogue, nothing recorded in that condition (nor on any variant
 * of an umbrella), a mark saying the catalogue gives no price (#1615), or a rate that could not be
 * had. It reads *requirement not checked* and is never taken for zero.
 */
export async function getGoalThresholdValues(
  ownerId: string,
  collectionId: string,
  subjects: readonly ThresholdSubject[]
): Promise<Map<string, number | null>> {
  return (await loadThresholdValues(ownerId, collectionId, subjects)).values;
}

/** {@link getGoalThresholdValues} with the edition each value was read on, where that is not the
 *  catalogue's latest one. */
export interface GoalThresholdReadings {
  values: Map<string, number | null>;
  /** By {@link thresholdKey}: the year of the **older** edition a value came from (#3207). A key
   *  read on the latest edition, or with no value, is absent. */
  olderEditions: Map<string, number>;
}

/** {@link getGoalThresholdValues}, saying which values are older-edition prices (#3207). */
export async function getGoalThresholdReadings(
  ownerId: string,
  collectionId: string,
  subjects: readonly ThresholdSubject[]
): Promise<GoalThresholdReadings> {
  const { values, olderEditions } = await loadThresholdValues(ownerId, collectionId, subjects);
  return { values, olderEditions };
}

/** The catalogue a stamp's threshold value is read from: its currency, and what one unit of it is
 *  in the collection's base currency — null when the rate could not be had. */
interface ThresholdCatalogue {
  currency: string;
  rate: number | null;
}

/** {@link getGoalThresholdValues}, with the catalogue each stamp's figures came from — what turns a
 *  figure typed in the *Set condition* step into the same base-currency value before it is saved. */
async function loadThresholdValues(
  ownerId: string,
  collectionId: string,
  subjects: readonly ThresholdSubject[]
): Promise<OwnThresholdValues> {
  const own = await loadOwnThresholdValues(ownerId, collectionId, subjects);
  const unpriced = new Set(
    [...own.values].filter(([, value]) => value === null).map(([key]) => key)
  );
  if (unpriced.size === 0) return own;
  const fromVariants = await umbrellaVariantValues(
    ownerId,
    collectionId,
    subjects.filter((s) => unpriced.has(thresholdKey(s.stampId, s.conditionId)))
  );
  for (const [key, { value, olderEdition }] of fromVariants) {
    own.values.set(key, value);
    if (olderEdition !== null) own.olderEditions.set(key, olderEdition);
  }
  return own;
}

/** What {@link loadOwnThresholdValues} answers. */
interface OwnThresholdValues {
  values: Map<string, number | null>;
  /** The year of the older edition a value was read on (#3207); absent on the latest edition. */
  olderEditions: Map<string, number>;
  catalogues: Map<string, ThresholdCatalogue>;
}

/**
 * For the stamps asked that are **umbrellas** — with variant children, at any depth along variant
 * edges (ADR-0010 §3; a distinct entry below is its own thing and is not walked) — the lowest value
 * of their variants in each condition asked, each read by {@link loadOwnThresholdValues}. A stamp
 * with no variant, or whose variants have no value in that condition, is absent. Three queries:
 * the subtrees, their variant flags, and the variants' values.
 */
async function umbrellaVariantValues(
  ownerId: string,
  collectionId: string,
  subjects: readonly ThresholdSubject[]
): Promise<Map<string, { value: number; olderEdition: number | null }>> {
  const out = new Map<string, { value: number; olderEdition: number | null }>();
  if (subjects.length === 0) return out;
  const roots = new Set(subjects.map((s) => s.stampId));
  const descendants = await buildDescendantMap(collectionId, roots);
  if (descendants.size === 0) return out;

  const ids = new Set(roots);
  for (const set of descendants.values()) for (const id of set) ids.add(id);
  const rows = await collectionDb(collectionId).stamp.findMany({
    where: { collectionId, id: { in: [...ids] } },
    select: { id: true, parentId: true, ...VARIANT_FLAG_SELECT },
  });
  const parentOf = new Map(rows.map((r) => [r.id, r.parentId]));
  const isVariant = new Map(rows.map((r) => [r.id, childIsVariant(r)]));

  /** Whether `id` hangs under `root` by variant edges only. */
  const variantOf = (id: string, root: string): boolean => {
    let cursor: string | null = id;
    for (let depth = 0; cursor !== null && cursor !== root && depth < 16; depth += 1) {
      if (isVariant.get(cursor) !== true) return false;
      cursor = parentOf.get(cursor) ?? null;
    }
    return cursor === root;
  };
  const variantsOf = new Map<string, string[]>();
  for (const [root, set] of descendants) {
    const variants = [...set].filter((id) => variantOf(id, root));
    if (variants.length > 0) variantsOf.set(root, variants);
  }
  if (variantsOf.size === 0) return out;

  const asked: ThresholdSubject[] = [];
  for (const s of subjects) {
    for (const variantId of variantsOf.get(s.stampId) ?? []) {
      asked.push({ stampId: variantId, conditionId: s.conditionId });
    }
  }
  const { values, olderEditions } = await loadOwnThresholdValues(ownerId, collectionId, asked);
  for (const s of subjects) {
    let lowest: { value: number; olderEdition: number | null } | null = null;
    for (const variantId of variantsOf.get(s.stampId) ?? []) {
      const key = thresholdKey(variantId, s.conditionId);
      const value = values.get(key) ?? null;
      if (value !== null && (lowest === null || value < lowest.value)) {
        lowest = { value, olderEdition: olderEditions.get(key) ?? null };
      }
    }
    if (lowest !== null) out.set(thresholdKey(s.stampId, s.conditionId), lowest);
  }
  return out;
}

/** The stamps' own catalogue values — no umbrella fallback. */
async function loadOwnThresholdValues(
  ownerId: string,
  collectionId: string,
  subjects: readonly ThresholdSubject[]
): Promise<OwnThresholdValues> {
  const values = new Map<string, number | null>();
  const olderEditions = new Map<string, number>();
  const catalogues = new Map<string, ThresholdCatalogue>();
  const unique = new Map<string, ThresholdSubject>();
  for (const s of subjects) unique.set(thresholdKey(s.stampId, s.conditionId), s);
  if (unique.size === 0) return { values, olderEditions, catalogues };

  const { catalogs, rows } = await getBulkQuickCatalogPriceContext(
    ownerId,
    collectionId,
    [...unique.values()].map((s) => ({ ...s, certificateStatusId: null }))
  );
  const currencyOf = new Map(catalogs.map((c) => [c.catalogNameId, c.currency]));
  const baseCurrency = await getCollectionBaseCurrency(collectionId);
  const rates = await safeRateMap(collectionId, baseCurrency, [...currencyOf.values()]);

  /** Keys the latest edition records nothing at, with the catalogue to look further back in. */
  const unrecorded: { key: string; stampId: string; conditionId: string; catalogNameId: string }[] = [];
  for (const key of unique.keys()) values.set(key, null);
  for (const row of rows) {
    const catalogNameId = row.primaryCatalogNameId;
    const recorded = catalogNameId ? row.amounts[catalogNameId] : undefined;
    const currency = catalogNameId ? currencyOf.get(catalogNameId) : undefined;
    if (!catalogNameId || !currency) continue;
    const rate = currency === baseCurrency ? 1 : (rates.get(currency) ?? null);
    catalogues.set(row.stampId, { currency, rate });
    const key = thresholdKey(row.stampId, row.conditionId);
    if (recorded === undefined) {
      unrecorded.push({ key, stampId: row.stampId, conditionId: row.conditionId, catalogNameId });
      continue;
    }
    // A mark (`-`, `?`) is the catalogue saying it gives no price: no value.
    if (!/^\d+(\.\d+)?$/.test(recorded)) continue;
    if (rate === null) continue;
    values.set(key, Math.round(Number(recorded) * rate * 100) / 100);
  }
  await readOlderEditions(collectionId, baseCurrency, unrecorded, values, olderEditions);
  return { values, olderEditions, catalogues };
}

/**
 * **The older-edition fallback** (the owner, 2026-12-13, #3207): for each key the primary
 * catalogue's latest edition records nothing at, the newest older edition that records anything
 * there — single, no certificate — answers, by `pickCatalogCellFor`, the rule copy valuation reads a
 * copy's figure by. A mark there is *no value*, as on the latest edition. One query for them all.
 */
async function readOlderEditions(
  collectionId: string,
  baseCurrency: string,
  unrecorded: readonly { key: string; stampId: string; conditionId: string; catalogNameId: string }[],
  values: Map<string, number | null>,
  olderEditions: Map<string, number>
): Promise<void> {
  if (unrecorded.length === 0) return;
  const rows = await collectionDb(collectionId).stampCatalogPrice.findMany({
    where: {
      stampId: { in: [...new Set(unrecorded.map((u) => u.stampId))] },
      conditionId: { in: [...new Set(unrecorded.map((u) => u.conditionId))] },
      certificateStatusId: null,
      formatId: null,
      catalogEdition: { catalogNameId: { in: [...new Set(unrecorded.map((u) => u.catalogNameId))] } },
    },
    select: {
      stampId: true,
      price: true,
      mark: true,
      currency: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      catalogEdition: { select: { year: true, catalogNameId: true } },
    },
  });
  if (rows.length === 0) return;
  const byStamp = new Map<string, RawCatalogPrice[]>();
  for (const { stampId, ...price } of rows) {
    const list = byStamp.get(stampId);
    if (list) list.push(price);
    else byStamp.set(stampId, [price]);
  }
  const picks = unrecorded.flatMap((u) => {
    const { picked } = pickCatalogCellFor(byStamp.get(u.stampId) ?? [], u.catalogNameId, u.conditionId, null, null);
    return picked ? [{ key: u.key, picked }] : [];
  });
  if (picks.length === 0) return;
  const rates = await safeRateMap(collectionId, baseCurrency, [
    ...new Set(picks.map((p) => p.picked.currency).filter((c) => c !== baseCurrency)),
  ]);
  for (const { key, picked } of picks) {
    const rate = picked.currency === baseCurrency ? 1 : (rates.get(picked.currency) ?? null);
    if (rate === null) continue;
    values.set(key, Math.round(picked.amount * rate * 100) / 100);
    olderEditions.set(key, picked.editionYear);
  }
}

// ── The copies held for a position ───────────────────────────────────────────

/** One copy held in the collection, as a goal judges it. */
export interface GoalHeldCopy {
  itemId: string;
  itemNo: number;
  /** The copy's own stamp — the position itself, or a variant under it. */
  stampId: string;
  conditionId: string | null;
  certificateStatusId: string | null;
  formatId: string | null;
  /** `delivered`, or `to_sort` with *to collection* chosen. */
  deliveryState: string;
  keepThisOne: boolean;
  /** An undecided one of several stamps of one variant tree (#1651): counted, never compared. */
  candidateSet: boolean;
  /** What a threshold is compared with for this copy; null is no value — or a goal with no ladder,
   *  which asks for none. */
  value: number | null;
  /** The year of the older edition {@link value} was read on, where the primary catalogue's latest
   *  edition has nothing for it (#3207); null on the latest edition and with no value. */
  valueEdition: number | null;
  /** How the copy stands in this goal. */
  judgement: CopyJudgement;
  /** The goal's format row the copy's format is in (#3173): null under *Any format*, undefined when
   *  the goal collects that format in no row. */
  rowId: FormatRowId | undefined;
}

const HELD_COPY_SELECT = {
  id: true,
  itemNo: true,
  stampId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  deliveryState: true,
  keepThisOne: true,
  candidateTrees: true,
} as const;

interface HeldCopyRow {
  id: string;
  itemNo: number;
  stampId: string;
  conditionId: string | null;
  certificateStatusId: string | null;
  formatId: string | null;
  deliveryState: string;
  keepThisOne: boolean;
  candidateTrees: number;
}

/**
 * The copies a goal reads as **held in the collection** (ADR-0087 §8): counted copies only — the
 * exclusions of `heldCopiesWhere`, so no piece, no copy sold, traded away or disposed of, none whose
 * candidates span several variant trees — marked *In collection*, delivered or being sorted with
 * *to collection* chosen, and **not already the old side of an open replacement pair**. A copy on
 * its way is not here: it is listed by the *You hold* line and judged when it arrives.
 *
 * Oldest first (`itemNo`), which is the order a tie between copies of equal standing is broken in.
 */
async function loadHeldCopies(
  collectionId: string,
  stampIds: readonly string[] | null
): Promise<HeldCopyRow[]> {
  if (stampIds !== null && stampIds.length === 0) return [];
  // A pair one of whose copies has left is closed before it is read — `replacements.ts`'s own
  // convention — so a copy is not kept out by a pair that is already moot.
  await closeMootReplacements(collectionDb(collectionId), collectionId);
  return collectionDb(collectionId).item.findMany({
    where: {
      ...anyHeldCopiesWhere(collectionId),
      ...(stampIds !== null ? { stampId: { in: [...stampIds] } } : {}),
      inCollection: true,
      deliveryState: { in: ["delivered", "to_sort"] },
      replacedBy: { none: { status: "open" } },
    },
    orderBy: [{ itemNo: "asc" }],
    select: HELD_COPY_SELECT,
  });
}

/** One position of a goal with what is held for it. */
export interface GoalPositionReading {
  /** The position: a stamp a counted checklist names. */
  stampId: string;
  /** In which format row (#3173): null is the one position of an *Any format* goal. */
  rowId: FormatRowId;
  /** The counted checklists naming it — one position however many. */
  checklistIds: string[];
  /** *Missing*, *without the required certificate*, *below the line* or *fine*. */
  status: PositionStatus;
  /**
   * Every held copy that answers the position, oldest first — those that do not count included (a
   * condition off the preset's list), so a screen can say *not on this goal's list* rather than
   * show nothing. With format rows, the copies of this row's formats only.
   */
  copies: GoalHeldCopy[];
}

/**
 * The held copies filed under the positions they answer in each goal, judged against that goal.
 * One catalogue-value read for all of them — and none when no goal has a ladder.
 */
async function fileCopies(
  ownerId: string,
  collectionId: string,
  goals: readonly LoadedGoal[],
  copies: readonly HeldCopyRow[],
  answers: GoalAnswers,
  /** Per goal, the positions wanted; null is every position the copies answer. */
  wanted: ReadonlyMap<string, ReadonlySet<string>> | null
): Promise<Map<string, Map<string, GoalHeldCopy[]>>> {
  // Which copies any goal with a ladder will judge: only those need a value.
  const subjects: ThresholdSubject[] = [];
  for (const copy of copies) {
    if (copy.conditionId === null) continue;
    const judged = goals.some(
      (goal) => goal.standard.ladder.length > 0 && answers.positions(goal.id, copy.stampId).length > 0
    );
    if (judged) subjects.push({ stampId: copy.stampId, conditionId: copy.conditionId });
  }
  const { values, olderEditions } = await getGoalThresholdReadings(ownerId, collectionId, subjects);

  const filed = new Map<string, Map<string, GoalHeldCopy[]>>();
  for (const goal of goals) {
    const byPosition = new Map<string, GoalHeldCopy[]>();
    const wantedHere = wanted?.get(goal.id) ?? null;
    for (const copy of copies) {
      const positions = answers.positions(goal.id, copy.stampId);
      if (positions.length === 0) continue;
      const key =
        goal.standard.ladder.length > 0 && copy.conditionId !== null
          ? thresholdKey(copy.stampId, copy.conditionId)
          : null;
      const value = key === null ? null : (values.get(key) ?? null);
      const valueEdition = key === null || value === null ? null : (olderEditions.get(key) ?? null);
      const candidateSet = copy.candidateTrees > 0;
      const held: GoalHeldCopy = {
        itemId: copy.id,
        itemNo: copy.itemNo,
        stampId: copy.stampId,
        conditionId: copy.conditionId,
        certificateStatusId: copy.certificateStatusId,
        formatId: copy.formatId,
        deliveryState: copy.deliveryState,
        keepThisOne: copy.keepThisOne,
        candidateSet,
        value,
        valueEdition,
        judgement: judgeCopy(goal.standard, { ...copy, value, candidateSet }),
        rowId: formatRowOf(goal.formats, copy.formatId),
      };
      for (const positionId of positions) {
        if (wantedHere && !wantedHere.has(positionId)) continue;
        const list = byPosition.get(positionId);
        if (list) list.push(held);
        else byPosition.set(positionId, [held]);
      }
    }
    filed.set(goal.id, byPosition);
  }
  return filed;
}

/**
 * A position read in each format row that applies to it (#3173): one reading per row, from the
 * copies of that row's formats — under *Any format* the one row `null`, from every copy. Copies in
 * a format no applying row holds are in no reading.
 */
function readPositionRows(
  positionId: string,
  rows: readonly FormatRowId[],
  checklistIds: string[],
  copies: GoalHeldCopy[] | undefined
): GoalPositionReading[] {
  return rows.map((rowId) => {
    const held = (copies ?? []).filter((c) => c.rowId === rowId);
    return {
      stampId: positionId,
      rowId,
      checklistIds,
      status: positionStatus(held.map((c) => c.judgement)),
      copies: held,
    };
  });
}

// ── The goals that cover a stamp ─────────────────────────────────────────────

/** How one goal covers one stamp. */
export interface StampGoalCoverage {
  goalId: string;
  /** The stamp itself is inside the goal's scope. It may still have no position — a stamp no
   *  counted checklist names is not *missing* (ADR-0031 §3). */
  inScope: boolean;
  /**
   * The positions a copy of this stamp answers in the goal, **finest first** — the stamp itself
   * where a counted checklist names it, and the stamp above it a variant fills. Empty when it
   * answers none: the goal has nothing to say about a copy of it.
   */
  positionIds: string[];
}

/** The goals of a read, in their own order, and what each says of each stamp asked. */
export interface GoalsCoveringStamps {
  goals: LoadedGoal[];
  /** Per stamp asked, the goals with something to say — the stamp is in scope, or a copy of it
   *  answers a position. A stamp no goal reaches has an empty list. */
  byStamp: Map<string, StampGoalCoverage[]>;
}

function coverageOf(
  goals: readonly LoadedGoal[],
  answers: GoalAnswers,
  stampIds: readonly string[]
): Map<string, StampGoalCoverage[]> {
  const byStamp = new Map<string, StampGoalCoverage[]>();
  for (const stampId of stampIds) {
    const coverage: StampGoalCoverage[] = [];
    for (const goal of goals) {
      const positionIds = answers.positions(goal.id, stampId);
      const inScope = answers.inScope(goal.id, stampId);
      if (inScope || positionIds.length > 0) coverage.push({ goalId: goal.id, inScope, positionIds });
    }
    byStamp.set(stampId, coverage);
  }
  return byStamp;
}

/**
 * **The goals that cover each of the stamps asked** — batched: the same handful of queries for one
 * stamp or five hundred. Paused goals are left out unless asked for.
 *
 * With no goal defined this is one query and an empty answer, which is how a collection without
 * goals stays exactly as it was.
 */
export async function getGoalsCoveringStamps(
  ownerId: string,
  collectionId: string,
  stampIds: readonly string[],
  opts: { includePaused?: boolean } = {}
): Promise<GoalsCoveringStamps> {
  const asked = [...new Set(stampIds)];
  const goals = await loadGoalsOf(ownerId, collectionId, opts);
  const answers = await loadAnswers(collectionId, goals, asked);
  return { goals, byStamp: coverageOf(goals, answers, asked) };
}

/** {@link GoalsCoveringStamps} with what is held for every position named in it. */
export interface GoalStampReadings extends GoalsCoveringStamps {
  /** Per goal, each position some stamp asked answers, read in every format row that applies to it
   *  (#3173) — one reading under *Any format* — with its status and held copies. */
  positions: Map<string, Map<string, GoalPositionReading[]>>;
  /** Per goal collecting by format, the copies filed under a position in a format none of the rows
   *  applying there holds (#3173) — held, and counted by no reading of that goal. A position with
   *  none is absent, and so is every goal of *Any format*. */
  outside: Map<string, Map<string, GoalHeldCopy[]>>;
}

/**
 * The goals that cover each stamp asked **and what is held for each position a copy of it would
 * answer** — the whole of what a hint, a mark or a list row needs, for many stamps in one read.
 *
 * The copies read are those on the positions and on every stamp under them, since a copy of a
 * variant fills the position above it; each is filed under the positions it answers — which is the
 * goal's question, asked of the copy's own chain — and judged against that goal.
 */
export async function readGoalsForStamps(
  ownerId: string,
  collectionId: string,
  stampIds: readonly string[],
  opts: { includePaused?: boolean } = {}
): Promise<GoalStampReadings> {
  const asked = [...new Set(stampIds)];
  const goals = await loadGoalsOf(ownerId, collectionId, opts);
  const answers = await loadAnswers(collectionId, goals, asked);
  const byStamp = coverageOf(goals, answers, asked);

  const wanted = new Map<string, Set<string>>(goals.map((g) => [g.id, new Set<string>()]));
  const allPositions = new Set<string>();
  for (const coverage of byStamp.values()) {
    for (const c of coverage) {
      for (const positionId of c.positionIds) {
        wanted.get(c.goalId)!.add(positionId);
        allPositions.add(positionId);
      }
    }
  }
  const positions = new Map<string, Map<string, GoalPositionReading[]>>();
  const outside = new Map<string, Map<string, GoalHeldCopy[]>>();
  if (allPositions.size === 0) {
    for (const goal of goals) positions.set(goal.id, new Map());
    return { goals, byStamp, positions, outside };
  }

  const descendants = await buildDescendantMap(collectionId, allPositions);
  const copyStampIds = new Set(allPositions);
  for (const set of descendants.values()) for (const id of set) copyStampIds.add(id);
  const copies = await loadHeldCopies(collectionId, [...copyStampIds]);
  const copyAnswers = await loadAnswers(
    collectionId,
    goals,
    copies.map((c) => c.stampId)
  );
  const filed = await fileCopies(ownerId, collectionId, goals, copies, copyAnswers, wanted);

  for (const goal of goals) {
    const readings = new Map<string, GoalPositionReading[]>();
    const elsewhere = new Map<string, GoalHeldCopy[]>();
    for (const positionId of wanted.get(goal.id)!) {
      const rows = answers.rows(goal.id, positionId);
      const copies = filed.get(goal.id)?.get(positionId);
      readings.set(
        positionId,
        readPositionRows(positionId, rows, answers.checklistIds(goal.id, positionId), copies)
      );
      if (goal.formats === null) continue;
      const other = (copies ?? []).filter((c) => c.rowId === undefined || !rows.includes(c.rowId));
      if (other.length > 0) elsewhere.set(positionId, other);
    }
    positions.set(goal.id, readings);
    if (elsewhere.size > 0) outside.set(goal.id, elsewhere);
  }
  return { goals, byStamp, positions, outside };
}

// ── The stock against the goals ──────────────────────────────────────────────

/** A copy in hand filed for a goal, with where it stands (#3127). */
export interface GoalStockCopy extends GoalHeldCopy {
  place: CopyPlace;
}

/** Every copy in hand read against the collection's goals. */
export interface GoalsStockReading {
  /** The goals that speak — paused ones left out — in their own order. */
  goals: LoadedGoal[];
  /** Per goal, each position some copy in hand answers, with those copies oldest first — in the
   *  collection, outside it, or on their way out of it. A position nothing is held for is absent.
   *  Keyed by `positionKey` (#3173): the stamp under *Any format*, the stamp in one format row
   *  otherwise — each row's copies apart, and a copy in a format no applying row holds in none. */
  positions: Map<string, Map<string, GoalStockCopy[]>>;
}

/**
 * **The collection's copies in hand, filed under the positions they answer in every goal** — what
 * the stock work lists are derived from (#3127). It starts from the copies, as `readGoal` does, and
 * reads those **outside the collection** too: held as `anyHeldCopiesWhere` counts them, delivered
 * or being sorted. A copy that is the old side of an open pair is filed as *being replaced*.
 *
 * A fixed handful of queries whatever the collection holds; empty after one when it has no goal.
 */
export async function readGoalsStock(ownerId: string, collectionId: string): Promise<GoalsStockReading> {
  const goals = await loadGoalsOf(ownerId, collectionId);
  if (goals.length === 0) return { goals, positions: new Map() };

  await closeMootReplacements(collectionDb(collectionId), collectionId);
  const rows = await collectionDb(collectionId).item.findMany({
    where: { ...anyHeldCopiesWhere(collectionId), deliveryState: { in: ["delivered", "to_sort"] } },
    orderBy: [{ itemNo: "asc" }],
    select: {
      ...HELD_COPY_SELECT,
      inCollection: true,
      replacedBy: { where: { status: "open" }, select: { id: true }, take: 1 },
    },
  });
  const placeOf = new Map<string, CopyPlace>(
    rows.map((row) => [
      row.id,
      !row.inCollection ? "stock" : row.replacedBy.length > 0 ? "being_replaced" : "collection",
    ])
  );
  const answers = await loadAnswers(
    collectionId,
    goals,
    rows.map((row) => row.stampId)
  );
  const filed = await fileCopies(ownerId, collectionId, goals, rows, answers, null);
  const positions = new Map<string, Map<string, GoalStockCopy[]>>();
  for (const [goalId, byPosition] of filed) {
    const placed = new Map<string, GoalStockCopy[]>();
    for (const [positionId, copies] of byPosition) {
      for (const rowId of answers.rows(goalId, positionId)) {
        const inRow = copies.filter((copy) => copy.rowId === rowId);
        if (inRow.length === 0) continue;
        placed.set(
          positionKey(positionId, rowId),
          inRow.map((copy) => ({ ...copy, place: placeOf.get(copy.itemId) ?? "stock" }))
        );
      }
    }
    positions.set(goalId, placed);
  }
  return { goals, positions };
}

/**
 * How many copies marked *In collection* **belong to no goal** — their stamp is inside no goal's
 * scope and answers no goal's position, paused goals included (a paused goal still says what is
 * collected). They point at a goal that is missing, or at a copy that belongs in stock. Null while
 * the collection has no goal: there is nothing to belong to.
 *
 * A goal collecting by format (#3173) holds a copy only in a format one of its rows applying there
 * collects: a block in a goal of singles and pairs belongs to that goal no more than a stamp
 * outside its scope does.
 */
export async function countCollectionCopiesOutsideGoals(
  ownerId: string,
  collectionId: string
): Promise<number | null> {
  const goals = await loadGoalsOf(ownerId, collectionId, { includePaused: true });
  if (goals.length === 0) return null;
  const copies = await collectionDb(collectionId).item.findMany({
    where: {
      ...anyHeldCopiesWhere(collectionId),
      inCollection: true,
      deliveryState: { in: ["delivered", "to_sort"] },
    },
    select: { stampId: true, formatId: true },
  });
  const answers = await loadAnswers(
    collectionId,
    goals,
    copies.map((c) => c.stampId)
  );
  const belongs = new Map<string, boolean>();
  let outside = 0;
  for (const { stampId, formatId } of copies) {
    const key = `${stampId}|${formatId ?? ""}`;
    let known = belongs.get(key);
    if (known === undefined) {
      known = goals.some((goal) => goalHoldsCopy(goal, answers, stampId, formatId));
      belongs.set(key, known);
    }
    if (!known) outside += 1;
  }
  return outside;
}

/** Whether a copy of a stamp, in a format, is one the goal collects: the stamp is in its scope or
 *  answers a position, in a format one of the rows applying there holds (#3173). */
function goalHoldsCopy(goal: LoadedGoal, answers: GoalAnswers, stampId: string, formatId: FormatId): boolean {
  const positions = answers.positions(goal.id, stampId);
  const inScope = answers.inScope(goal.id, stampId);
  if (!inScope && positions.length === 0) return false;
  if (goal.formats === null) return true;
  const rowId = formatRowOf(goal.formats, formatId);
  if (rowId === undefined) return false;
  if (inScope && answers.rows(goal.id, stampId).includes(rowId)) return true;
  return positions.some((positionId) => answers.rows(goal.id, positionId).includes(rowId));
}

// ── A goal's positions ───────────────────────────────────────────────────────

async function loadOwnedGoal(ownerId: string, collectionId: string, goalId: string): Promise<LoadedGoal> {
  const [goal] = await loadGoalsOf(ownerId, collectionId, { goalIds: [goalId], includePaused: true });
  if (!goal) throw new NotFoundError("Collecting goal not found.");
  return goal;
}

/** A stamp that is a position of a goal: the checklists naming it, and the format rows it is a
 *  position in (#3173) — `[null]` under *Any format*. */
interface PositionEntry {
  checklistIds: string[];
  rows: FormatRowId[];
}

/**
 * The positions of one goal: every stamp inside its scope that a checklist of a kind applying to it
 * names — each once, with the checklists naming it and the format rows applying to it.
 */
async function loadGoalPositions(
  collectionId: string,
  scope: ResolvedGoalScope
): Promise<Map<string, PositionEntry>> {
  const [positions] = await loadPositionsOfScopes(collectionId, [scope]);
  return positions;
}

/**
 * {@link loadGoalPositions} for several scopes at once, in the order given. **One query for all of
 * them** (#3634), narrowed in the database to the areas and the kinds any of their lines reach —
 * goals of one collection reach much the same stamps, and each reading them for itself was most of
 * what a board of goals cost. A scope then keeps the memberships of its own areas and kinds; the
 * years and the *except* lines are the rules' to apply.
 */
async function loadPositionsOfScopes(
  collectionId: string,
  scopes: readonly ResolvedGoalScope[]
): Promise<Map<string, PositionEntry>[]> {
  const reaches = scopes.map((scope) => ({
    scope,
    kinds: new Set<string>(scopeChecklistKinds(scope)),
    areaIds: new Set(scopeAreaIds(scope)),
  }));
  const asked = reaches.filter((reach) => reach.kinds.size > 0 && reach.areaIds.size > 0);
  if (asked.length === 0) return scopes.map(() => new Map());

  const kinds = [...new Set(asked.flatMap((reach) => [...reach.kinds]))];
  const areaIds = [...new Set(asked.flatMap((reach) => [...reach.areaIds]))];
  const memberships = await collectionDb(collectionId).checklistStamp.findMany({
    where: {
      checklist: { collectionId, kind: { in: kinds } },
      stamp: {
        AND: [
          COUNTS_TOWARDS_SERIES_STAMP,
          { collectionId, stampAreaLinks: { some: { collectionAreaId: { in: areaIds } } } },
        ],
      },
    },
    select: {
      checklistId: true,
      stampId: true,
      checklist: { select: { kind: true } },
      stamp: {
        select: { issuedYear: true, stampAreaLinks: { select: { collectionAreaId: true } } },
      },
    },
    orderBy: [{ checklistId: "asc" }, { sortOrder: "asc" }, { stampId: "asc" }],
  });
  return reaches.map(({ scope, kinds, areaIds }) =>
    positionsOfScope(
      scope,
      memberships.filter(
        (m) =>
          kinds.has(m.checklist.kind) &&
          m.stamp.stampAreaLinks.some((link) => areaIds.has(link.collectionAreaId))
      )
    )
  );
}

/** One checklist naming one stamp, with what a goal's scope reads of both. */
interface ScopeMembership {
  checklistId: string;
  stampId: string;
  checklist: { kind: string };
  stamp: { issuedYear: number | null; stampAreaLinks: { collectionAreaId: string }[] };
}

/** The positions of one scope, out of the memberships its areas and kinds reach. */
function positionsOfScope(
  scope: ResolvedGoalScope,
  memberships: readonly ScopeMembership[]
): Map<string, PositionEntry> {
  const stamps = new Map<string, ScopeStamp>();
  const checklists = new Map<string, { id: string; kind: ChecklistKind; members: Set<string> }>();
  for (const m of memberships) {
    if (!stamps.has(m.stampId)) {
      stamps.set(m.stampId, {
        areaIds: m.stamp.stampAreaLinks.map((l) => l.collectionAreaId),
        issuedYear: m.stamp.issuedYear,
      });
    }
    let checklist = checklists.get(m.checklistId);
    if (!checklist) {
      checklist = { id: m.checklistId, kind: asChecklistKind(m.checklist.kind), members: new Set() };
      checklists.set(m.checklistId, checklist);
    }
    checklist.members.add(m.stampId);
  }
  const rowsOf = rowsOfIn(scope, stamps);
  const out = new Map<string, PositionEntry>();
  for (const [stampId, checklistIds] of goalPositions([...checklists.values()], kindsOfIn(scope, stamps))) {
    out.set(stampId, { checklistIds, rows: rowsOf(stampId) });
  }
  return out;
}

/** One position of a goal: the stamp, and the counted checklists that name it. */
export interface GoalPosition {
  stampId: string;
  checklistIds: string[];
}

/**
 * **A goal's positions** — what it consists of: each stamp once, however many format rows it is a
 * position in (#3173). A paused goal answers too: its own screen shows it.
 */
export async function getGoalPositions(
  ownerId: string,
  collectionId: string,
  goalId: string
): Promise<GoalPosition[]> {
  const goal = await loadOwnedGoal(ownerId, collectionId, goalId);
  const positions = await loadGoalPositions(collectionId, goal.scope);
  return [...positions].map(([stampId, { checklistIds }]) => ({ stampId, checklistIds }));
}

/** A goal with every one of its positions read — a stamp once per format row it is a position in
 *  (#3173). */
export interface GoalReading {
  goal: LoadedGoal;
  positions: GoalPositionReading[];
}

/**
 * **A whole goal read**: every position with its status and the copies held for it.
 *
 * It starts from the copies rather than from the positions — every copy held in the collection is
 * asked which positions it answers — because the copies are bounded by what the collector holds
 * while a goal may name tens of thousands of stamps, nearly all of them simply missing.
 */
export async function readGoal(
  ownerId: string,
  collectionId: string,
  goalId: string
): Promise<GoalReading> {
  const goal = await loadOwnedGoal(ownerId, collectionId, goalId);
  const read = await readGoalsWhole(ownerId, collectionId, [goal]);
  return { goal, positions: read.get(goal.id) ?? [] };
}

/**
 * **Every position of each goal given, read at once** — the positions and the copies held in the
 * collection are each read once for all of them, so a board of ten goals costs little more than one
 * goal does.
 */
async function readGoalsWhole(
  ownerId: string,
  collectionId: string,
  goals: readonly LoadedGoal[]
): Promise<Map<string, GoalPositionReading[]>> {
  const byGoal = await loadPositionsOfScopes(
    collectionId,
    goals.map((goal) => goal.scope)
  );
  const positions = new Map(goals.map((goal, index) => [goal.id, byGoal[index]]));
  const out = new Map<string, GoalPositionReading[]>();
  const read = goals.filter((goal) => positions.get(goal.id)!.size > 0);
  if (read.length > 0) {
    const copies = await loadHeldCopies(collectionId, null);
    const answers = await loadAnswers(
      collectionId,
      read,
      copies.map((c) => c.stampId)
    );
    const filed = await fileCopies(ownerId, collectionId, read, copies, answers, null);
    for (const goal of read) {
      const byPosition = filed.get(goal.id) ?? new Map<string, GoalHeldCopy[]>();
      out.set(
        goal.id,
        [...positions.get(goal.id)!].flatMap(([stampId, { checklistIds, rows }]) =>
          readPositionRows(stampId, rows, checklistIds, byPosition.get(stampId))
        )
      );
    }
  }
  for (const goal of goals) if (!out.has(goal.id)) out.set(goal.id, []);
  return out;
}

/** A goal read whole for its completeness (#3146): every position with its status, narrowed to one
 *  of its lines when one is asked. */
export interface GoalCompletenessReading {
  goal: LoadedGoal;
  /** The line asked, resolved; null for the whole goal. */
  line: ResolvedGoalScope["lines"][number] | null;
  positions: GoalPositionReading[];
}

/**
 * **A goal of this collection read whole, optionally within one of its lines** — what the
 * Completeness screen and `get_completeness_report` count (#3146). The reading is `readGoal`'s, so
 * the figures are the board's and the Goal filter's by construction; a line keeps the positions
 * whose stamp it holds (`lineHolds`, the scope's own predicate), which are all already in the
 * goal's scope.
 *
 * Null when the goal is not one of this collection's, or the line is not one of the goal's own
 * (an *except* line is not a part of the goal to count). A paused goal answers: it is its own screen.
 *
 * A goal collecting by format (#3173) is read per row: `rowId` keeps one row's positions; a line
 * with its own formats keeps only the rows it ticks. Under *Any format* there is the one row, null.
 */
export async function readGoalCompleteness(
  ownerId: string,
  collectionId: string,
  goalId: string,
  lineId: string | null = null,
  rowId?: string
): Promise<GoalCompletenessReading | null> {
  const [goal] = await loadGoalsOf(ownerId, collectionId, { goalIds: [goalId], includePaused: true });
  if (!goal) return null;
  const line = lineId === null ? null : (goal.scope.lines.find((l) => l.id === lineId && !l.except) ?? null);
  if (lineId !== null && line === null) return null;
  if (rowId !== undefined && !(goal.formats ?? []).some((row) => row.id === rowId)) return null;
  const all = (await readGoalsWhole(ownerId, collectionId, [goal])).get(goal.id) ?? [];
  const positions = rowId === undefined ? all : all.filter((p) => p.rowId === rowId);
  if (!line) return { goal, line, positions };
  const stamps = await loadScopeStamps(
    collectionId,
    positions.map((p) => p.stampId)
  );
  const lineRows = lineFormatRows(goal.formats, line.formatRowIds ?? null);
  return {
    goal,
    line,
    positions: positions.filter(
      (p) => lineRows.includes(p.rowId) && lineHolds(line, stamps.get(p.stampId) ?? NOWHERE)
    ),
  };
}

/**
 * **The copies held for the positions asked**, in one goal: each position's status and its copies,
 * judged — read in every format row applying to it (#3173), one reading under *Any format*. A stamp
 * asked that is not a position of the goal is left out of the answer.
 */
export async function getHeldCopiesForPositions(
  ownerId: string,
  collectionId: string,
  goalId: string,
  positionIds: readonly string[]
): Promise<Map<string, GoalPositionReading[]>> {
  const goal = await loadOwnedGoal(ownerId, collectionId, goalId);
  return heldCopiesForPositions(ownerId, collectionId, goal, positionIds);
}

async function heldCopiesForPositions(
  ownerId: string,
  collectionId: string,
  goal: LoadedGoal,
  positionIds: readonly string[]
): Promise<Map<string, GoalPositionReading[]>> {
  const asked = [...new Set(positionIds)];
  const readings = new Map<string, GoalPositionReading[]>();
  if (asked.length === 0) return readings;

  // A position is a stamp that answers for itself: a copy on it fills it through a counted
  // checklist naming it.
  const own = await loadAnswers(collectionId, [goal], asked);
  const positions = asked.filter((id) => own.positions(goal.id, id)[0] === id);
  if (positions.length === 0) return readings;

  const descendants = await buildDescendantMap(collectionId, new Set(positions));
  const copyStampIds = new Set(positions);
  for (const set of descendants.values()) for (const id of set) copyStampIds.add(id);
  const copies = await loadHeldCopies(collectionId, [...copyStampIds]);
  const answers = await loadAnswers(
    collectionId,
    [goal],
    copies.map((c) => c.stampId)
  );
  const wanted = new Map([[goal.id, new Set(positions)]]);
  const filed = await fileCopies(ownerId, collectionId, [goal], copies, answers, wanted);
  for (const positionId of positions) {
    readings.set(
      positionId,
      readPositionRows(
        positionId,
        own.rows(goal.id, positionId),
        own.checklistIds(goal.id, positionId),
        filed.get(goal.id)?.get(positionId)
      )
    );
  }
  return readings;
}

/** One position of a goal with what its mark reads off the copies held for it (#3132). */
export interface GoalPositionMark {
  reading: GoalPositionReading;
  mark: GoalMarkReading<GoalHeldCopy>;
}

/** The positions asked of one goal, each with its mark. */
export interface GoalPositionMarks {
  goal: LoadedGoal;
  /** The currency the thresholds and values are in. */
  baseCurrency: string;
  /** By position, one per format row applying to it (#3173); a stamp asked that is not a position
   *  of the goal is absent. */
  marks: Map<string, GoalPositionMark[]>;
}

/**
 * **The positions asked of one goal, each with its mark** (#3132): what
 * {@link getHeldCopiesForPositions} reads, and over the very same copies the desk's mark
 * (`goalMarkReading`) — the copy serving, what would be better, the certificate requirement. A
 * paused goal answers too, as its own lists do.
 */
export async function getGoalPositionMarks(
  ownerId: string,
  collectionId: string,
  goalId: string,
  positionIds: readonly string[]
): Promise<GoalPositionMarks> {
  const goal = await loadOwnedGoal(ownerId, collectionId, goalId);
  const [readings, baseCurrency] = await Promise.all([
    heldCopiesForPositions(ownerId, collectionId, goal, positionIds),
    getCollectionBaseCurrency(collectionId),
  ]);
  const marks = new Map<string, GoalPositionMark[]>();
  for (const [positionId, rows] of readings) {
    marks.set(
      positionId,
      rows.map((reading) => ({ reading, mark: goalMarkReading(goal.standard, reading.copies) }))
    );
  }
  return { goal, baseCurrency, marks };
}

// ── What an editor is told about a scope (#3125) ─────────────────────────────

/** What one scope line is told: in the order of the lines handed in. */
export interface GoalScopeLineCounters {
  /**
   * The stamps this line brings into the goal that **answer no position** — neither they nor a
   * stamp they are a variant of is named on a checklist of a kind the goal counts there. Zero for
   * an *except* line, which brings nothing in.
   */
  uncounted: number;
  /**
   * For a line with years: the stamps of its area with **no year**, which fall outside it whatever
   * the span says. Null for a line that names no years, where a stamp without a year is inside.
   */
  noYear: number | null;
}

/** What the goal editor is told about the scope it is holding. */
export interface GoalScopeCounters {
  /** How many positions the goal has: a stamp once in each format row that applies to it (#3173),
   *  once under *Any format* — what the board counts. */
  positions: number;
  /** How many stamps those positions are of — `positions` under *Any format*. */
  stamps: number;
  /** The stamps in scope that answer no position, each once whatever lines hold it. */
  uncounted: number;
  lines: GoalScopeLineCounters[];
}

/** Ids a query is asked about at once — well inside the database's limit on bound values. */
const ASKED_AT_ONCE = 5000;

/** The areas a scope is resolved against. */
function areaTreeRows(collectionId: string) {
  return collectionDb(collectionId).collectionArea.findMany({
    where: { collectionId },
    select: { id: true, parentId: true },
  });
}

/**
 * **The gap of a scope**: every stamp any of its lines reaches (*except* lines too, for their *no
 * year* figure) and, of those, the **uncounted** — inside the scope, counting towards a series
 * (#2470), and answering no position. The counters count it and the Stamps list opened from them
 * lists it (#3619), so the figure and the list are one reading.
 */
async function readScopeGap(
  collectionId: string,
  resolved: ResolvedGoalScope
): Promise<{ stamps: Map<string, ScopeStamp>; uncounted: Set<string> }> {
  const uncounted = new Set<string>();
  const reached = new Set<string>();
  for (const line of resolved.lines) for (const id of line.subtree) reached.add(id);
  if (reached.size === 0) return { stamps: new Map(), uncounted };

  const rows = await collectionDb(collectionId).stamp.findMany({
    where: {
      AND: [
        COUNTS_TOWARDS_SERIES_STAMP,
        { collectionId, stampAreaLinks: { some: { collectionAreaId: { in: [...reached] } } } },
      ],
    },
    select: {
      id: true,
      issuedYear: true,
      stampAreaLinks: { select: { collectionAreaId: true } },
    },
  });
  const stamps = new Map<string, ScopeStamp>(
    rows.map((r) => [
      r.id,
      { areaIds: r.stampAreaLinks.map((l) => l.collectionAreaId), issuedYear: r.issuedYear },
    ])
  );

  const inScope = [...stamps].filter(([, stamp]) => stampInScope(resolved, stamp)).map(([id]) => id);
  const goal: ScopedGoal = { id: "scope", scope: resolved };
  for (let at = 0; at < inScope.length; at += ASKED_AT_ONCE) {
    const asked = inScope.slice(at, at + ASKED_AT_ONCE);
    const answers = await loadAnswers(collectionId, [goal], asked);
    for (const id of asked) if (answers.positions(goal.id, id).length === 0) uncounted.add(id);
  }
  return { stamps, uncounted };
}

/** Whether an uncounted stamp is one of this line's — an *except* line has none of its own. */
function inLineGap(line: ResolvedGoalScope["lines"][number], stamp: ScopeStamp): boolean {
  return !line.except && lineHolds(line, stamp);
}

/**
 * **The stamps a gap filter keeps** (#3619): the uncounted of the scope it carries, or of its one
 * line — as many as {@link getGoalScopeCounters} says of the same scope. Ownership is the caller's to
 * assert, as with the Goal filter; an area of another collection reaches nothing.
 */
export async function scopeGapStampIds(collectionId: string, filter: GapFilter): Promise<string[]> {
  const scope: GoalScope = {
    checklistKinds: normalizeChecklistKinds(filter.checklistKinds),
    lines: filter.lines.map((line) => normalizeScopeLine(line)),
    formats: null,
  };
  const resolved = resolveGoalScope(scope, await areaTreeRows(collectionId));
  const { stamps, uncounted } = await readScopeGap(collectionId, resolved);
  if (filter.line === null) return [...uncounted];
  const line = resolved.lines[filter.line];
  return line ? [...uncounted].filter((id) => inLineGap(line, stamps.get(id)!)) : [];
}

/**
 * **The counters of a scope** — saved or not: the editor asks about the lines it is holding, so the
 * figures move as a line is typed and say what *Save* would make.
 *
 * - **positions** are the goal's own (`loadGoalPositions`);
 * - a stamp is **uncounted** when it is inside the scope — by its own areas and its own year — and
 *   counts towards a series (#2470), yet answers no position: a copy of it would not show on the
 *   goal at all. That is the gap in the checklists the counter is there to show. A variant under a
 *   listed stamp is *not* one: its copy fills the listed stamp's position (#661);
 * - **no year** is counted over the line's area alone, *except* lines included — an *except* line
 *   with years does not remove a stamp that has none.
 *
 * The scope is normalised first, so what cannot be saved (no kind of checklist chosen) is refused
 * here in the same words.
 */
export async function getGoalScopeCounters(
  ownerId: string,
  collectionId: string,
  input: {
    checklistKinds: readonly string[];
    lines: readonly {
      areaId: string;
      yearFrom: number | null;
      yearTo: number | null;
      except: boolean;
      checklistKinds: readonly string[] | null;
      /** The line's own format rows, by index into `formats` (#3173); null or absent is the goal's. */
      formatRows?: readonly number[] | null;
    }[];
    /** The goal's format rows as the editor holds them; null or absent is *Any format*. Only how
     *  many there are and which a line ticks count here. */
    formats?: readonly unknown[] | null;
  }
): Promise<GoalScopeCounters> {
  await assertCollectionOwner(ownerId, collectionId);
  const formats: GoalFormats = input.formats
    ? input.formats.map((_, i) => ({ id: `row-${i}`, formatIds: [] }))
    : null;
  const scope: GoalScope = {
    checklistKinds: normalizeChecklistKinds(input.checklistKinds),
    lines: input.lines.map((line) =>
      normalizeScopeLine({
        ...line,
        formatRowIds:
          formats === null || line.formatRows == null
            ? null
            : line.formatRows.filter((i) => i >= 0 && i < formats.length).map((i) => `row-${i}`),
      })
    ),
    formats,
  };
  const resolved = resolveGoalScope(scope, await areaTreeRows(collectionId));

  const [positions, { stamps, uncounted }] = await Promise.all([
    loadGoalPositions(collectionId, resolved),
    readScopeGap(collectionId, resolved),
  ]);

  let positionCount = 0;
  for (const { rows: positionRows } of positions.values()) positionCount += positionRows.length;
  return {
    positions: positionCount,
    stamps: positions.size,
    uncounted: uncounted.size,
    lines: resolved.lines.map((line) => {
      let lineUncounted = 0;
      let noYear = 0;
      const everyYear = { ...line, yearFrom: null, yearTo: null };
      for (const [id, stamp] of stamps) {
        if (uncounted.has(id) && inLineGap(line, stamp)) lineUncounted += 1;
        if (stamp.issuedYear === null && lineHolds(everyYear, stamp)) noYear += 1;
      }
      return {
        uncounted: lineUncounted,
        noYear: line.yearFrom === null && line.yearTo === null ? null : noYear,
      };
    }),
  };
}

// ── What the intake hint reads (#3126) ───────────────────────────────────────

/** A copy held for a position, as the intake hint compares the copy in hand with it. */
export interface IntakeHintCopy {
  itemId: string;
  itemNo: number;
  stampId: string;
  conditionId: string | null;
  certificateStatusId: string | null;
  formatId: string | null;
  keepThisOne: boolean;
  candidateSet: boolean;
  /** The value its own certificate requirement was read at; null is *not checked*. */
  value: number | null;
  hasFaults: boolean;
}

/** One stamp asked about, for the hints of every goal that has a position for it. */
export interface IntakeHintStamp {
  /** The stamp's threshold value by condition, in base currency; null is no price. Every condition
   *  a copy can be in is here, so the hint follows the condition as it is picked. */
  values: Record<string, number | null>;
  /** The catalogue those values come from: its currency and one unit of it in base currency — so a
   *  figure typed in the step counts before it is saved. Null with no primary catalogue. */
  catalogue: { currency: string; rate: number | null } | null;
  /** One entry per goal with a position a copy of this stamp answers, in the goals' own order. */
  goals: {
    goalId: string;
    /** The finest position a copy of the stamp answers — where the hint is worked out. */
    positionId: string;
    /** The goal's format rows that apply there (#3173) — `[null]` under *Any format*. */
    rows: FormatRowId[];
    /** The copies held for that position, oldest first — of every row that applies; the hint
     *  compares a piece with those of its own row. A copy being replaced is not among them. */
    copies: IntakeHintCopy[];
  }[];
}

/** Everything the intake hint needs for the stamps of a step or a run, in one answer. */
export interface IntakeGoalHints {
  /** The currency the thresholds and values are in; empty while no goal speaks. */
  baseCurrency: string;
  /** The goals that speak about at least one stamp asked, with what a copy is judged against —
   *  its format rows included (`standard.formats`, #3173) — and each row's short name: `Pair`. */
  goals: { id: string; name: string; standard: GoalStandard; rowNames: Record<string, string> }[];
  /** The collection's formats by name, for the words of a hint — empty while no goal collects by
   *  format. A single is *Single*. */
  formatNames: Record<string, string>;
  /** By stamp id; a stamp no goal has a position for is absent. */
  stamps: Record<string, IntakeHintStamp>;
}

/**
 * **What the goal hint at intake reads** — batched over the stamps of a step or a whole run, never
 * per row. Paused goals say nothing. The hint itself is worked out in the browser, live, by
 * `goalHint` (`collecting-goal-hint-rules.ts`) from this and from what the form holds.
 *
 * With no goal defined the answer is empty after one query, and intake stays exactly as it was.
 * Reading it writes nothing.
 */
export async function getIntakeGoalHints(
  ownerId: string,
  collectionId: string,
  stampIds: readonly string[]
): Promise<IntakeGoalHints> {
  const readings = await readGoalsForStamps(ownerId, collectionId, stampIds);
  const empty: IntakeGoalHints = { baseCurrency: "", goals: [], formatNames: {}, stamps: {} };
  if (readings.goals.length === 0) return empty;

  const stamps: Record<string, IntakeHintStamp> = {};
  const speaking = new Set<string>();
  const copyIds = new Set<string>();
  for (const [stampId, coverage] of readings.byStamp) {
    const goals: IntakeHintStamp["goals"] = [];
    for (const c of coverage) {
      const positionId = c.positionIds[0];
      if (!positionId) continue;
      const rowReadings = readings.positions.get(c.goalId)?.get(positionId) ?? [];
      const copies = rowReadings.flatMap((reading) => reading.copies);
      for (const copy of copies) copyIds.add(copy.itemId);
      speaking.add(c.goalId);
      goals.push({
        goalId: c.goalId,
        positionId,
        rows: rowReadings.map((reading) => reading.rowId),
        copies: copies.map((copy) => ({
          itemId: copy.itemId,
          itemNo: copy.itemNo,
          stampId: copy.stampId,
          conditionId: copy.conditionId,
          certificateStatusId: copy.certificateStatusId,
          formatId: copy.formatId,
          keepThisOne: copy.keepThisOne,
          candidateSet: copy.candidateSet,
          value: copy.value,
          hasFaults: false,
        })),
      });
    }
    if (goals.length > 0) stamps[stampId] = { values: {}, catalogue: null, goals };
  }
  const covered = Object.keys(stamps);
  if (covered.length === 0) return empty;

  const byFormat = readings.goals.some((g) => speaking.has(g.id) && g.formats !== null);
  const [conditions, faulty, formats] = await Promise.all([
    collectionDb(collectionId).stampCondition.findMany({
      where: { collectionId, priceOnly: false },
      select: { id: true },
    }),
    copyIds.size === 0
      ? []
      : collectionDb(collectionId).itemFault.findMany({
          where: { itemId: { in: [...copyIds] } },
          select: { itemId: true },
          distinct: ["itemId"],
        }),
    byFormat
      ? collectionDb(collectionId).stampFormat.findMany({ where: { collectionId }, select: { id: true, name: true } })
      : [],
  ]);
  const { values, catalogues } = await loadThresholdValues(
    ownerId,
    collectionId,
    covered.flatMap((stampId) => conditions.map((c) => ({ stampId, conditionId: c.id })))
  );
  const withFaults = new Set(faulty.map((f) => f.itemId));
  for (const stampId of covered) {
    const stamp = stamps[stampId];
    for (const c of conditions) stamp.values[c.id] = values.get(thresholdKey(stampId, c.id)) ?? null;
    stamp.catalogue = catalogues.get(stampId) ?? null;
    for (const goal of stamp.goals) {
      for (const copy of goal.copies) copy.hasFaults = withFaults.has(copy.itemId);
    }
  }
  return {
    baseCurrency: await getCollectionBaseCurrency(collectionId),
    goals: readings.goals
      .filter((g) => speaking.has(g.id))
      .map((g) => ({
        id: g.id,
        name: g.name,
        standard: g.standard,
        rowNames: Object.fromEntries([...g.rowNames].map(([id, n]) => [id, n.shortName])),
      })),
    formatNames: Object.fromEntries(formats.map((f) => [f.id, f.name])),
    stamps,
  };
}

// ── The board, the Goal filter and the goal mark (#3128) ─────────────────────
//
// One reading three ways. The board counts a goal's positions by status; the Goal filter narrows a
// list to the positions reading a status; the mark says the status of the position a row's stamp
// answers. All three are `positionStatus` over the same copies filed by the same rule, so a figure
// on the board and the list it opens agree by construction.

/** One goal on the board: how many positions it has, and how many read each status. */
export interface GoalBoardRow {
  goalId: string;
  positions: number;
  /** The stamps those positions are of: as many as positions under *Any format*, fewer once a stamp
   *  is collected in two format rows (#3173). */
  stamps: number;
  counts: GoalBoardCounts;
  /** A goal collecting by format (#3173): each of its rows with its own figures, in the goal's
   *  order; empty under *Any format*. */
  rows: { rowId: string; positions: number; counts: GoalBoardCounts }[];
}

/**
 * **The goal board**: every goal of the collection — paused ones too, the Goals screen being their
 * own — with its four figures. The copies are read once for all the goals.
 */
export async function getGoalBoard(ownerId: string, collectionId: string): Promise<GoalBoardRow[]> {
  const goals = await loadGoalsOf(ownerId, collectionId, { includePaused: true });
  if (goals.length === 0) return [];
  const read = await readGoalsWhole(ownerId, collectionId, goals);
  return goals.map((goal) => {
    const positions = read.get(goal.id) ?? [];
    return {
      goalId: goal.id,
      positions: positions.length,
      stamps: new Set(positions.map((p) => p.stampId)).size,
      counts: boardCounts(positions.map((p) => p.status)),
      rows: (goal.formats ?? []).map((row) => {
        const inRow = positions.filter((p) => p.rowId === row.id);
        return { rowId: row.id, positions: inRow.length, counts: boardCounts(inRow.map((p) => p.status)) };
      }),
    };
  });
}

/** One of a goal's own lines with its figures (#3259): the goal's positions whose stamp the line
 *  holds, in the format rows the line applies to. */
export interface GoalLineBoardRow {
  lineId: string;
  positions: number;
  counts: GoalBoardCounts;
}

/**
 * **A goal's figures per scope line** (#3259, the owner 2026-12-15): for each of the goal's own lines
 * (not an *except* line), in the goal's order, the positions it holds by status. The reading is
 * `readGoalCompleteness`'s for a line, done for every line over one read of the goal, so a line's
 * figures are the Completeness screen's for that line. Lines may overlap: a position held by two
 * lines counts in both. Null when the goal is not one of this collection's.
 */
export async function getGoalLineBoard(
  ownerId: string,
  collectionId: string,
  goalId: string
): Promise<GoalLineBoardRow[] | null> {
  const [goal] = await loadGoalsOf(ownerId, collectionId, { goalIds: [goalId], includePaused: true });
  if (!goal) return null;
  const own = goal.scope.lines.filter((l) => !l.except);
  if (own.length === 0) return [];
  const positions = (await readGoalsWhole(ownerId, collectionId, [goal])).get(goal.id) ?? [];
  const stamps = await loadScopeStamps(
    collectionId,
    [...new Set(positions.map((p) => p.stampId))]
  );
  return own.flatMap((line) => {
    if (line.id === undefined) return [];
    const lineRows = lineFormatRows(goal.formats, line.formatRowIds ?? null);
    const held = positions.filter(
      (p) => lineRows.includes(p.rowId) && lineHolds(line, stamps.get(p.stampId) ?? NOWHERE)
    );
    return [{ lineId: line.id, positions: held.length, counts: boardCounts(held.map((p) => p.status)) }];
  });
}

/** A position a Goal filter keeps, in the format row it keeps it in (#3173; null under *Any
 *  format*). A stamp kept in two rows is here twice. */
export interface GoalFilterPosition extends GoalPosition {
  rowId: FormatRowId;
}

/**
 * **The positions a Goal filter keeps**: the goal's positions reading the chosen status, each with
 * the counted checklists naming it — or all of them under *any*, which needs no copy read. A goal
 * collecting by format reads each row apart (#3173): the filter's `row` keeps that row's positions
 * only; without one, a stamp is kept in each row that reads the status. `noAlbum` (#3263) keeps, of
 * those, the positions no album made from the goal names.
 *
 * Ownership is the caller's to assert, as it is on the lists' own `where` builders: this is called
 * from inside them. A goal of another collection — or one deleted since the link was made — keeps
 * nothing, and so does a row the goal no longer has. A paused goal still answers: its figures on
 * the Goals screen open these lists.
 */
export async function goalFilterPositions(
  collectionId: string,
  filter: GoalFilter
): Promise<GoalFilterPosition[]> {
  const [goal] = await loadGoals(collectionId, { goalIds: [filter.goalId], includePaused: true });
  if (!goal) return [];
  return filterPositionsOf(collectionId, goal, filter);
}

async function filterPositionsOf(
  collectionId: string,
  goal: LoadedGoal,
  filter: GoalFilter
): Promise<GoalFilterPosition[]> {
  const kept = await statusPositionsOf(collectionId, goal, filter);
  if (!filter.noAlbum || kept.length === 0) return kept;
  // Only the positions no album made from the goal names (#3263).
  const inAlbum = await goalAlbumStampIds(collectionId, goal.id);
  return kept.filter((p) => !inAlbum.has(p.stampId));
}

/** The positions reading the filter's status, in its row — before the albums are asked. */
async function statusPositionsOf(
  collectionId: string,
  goal: LoadedGoal,
  filter: GoalFilter
): Promise<GoalFilterPosition[]> {
  const row = filter.row;
  if (row !== undefined && !(goal.formats ?? []).some((r) => r.id === row)) return [];
  const inRow = (rowId: FormatRowId) => row === undefined || rowId === row;
  if (filter.status === "any") {
    const positions = await loadGoalPositions(collectionId, goal.scope);
    return [...positions].flatMap(([stampId, { checklistIds, rows }]) =>
      rows.filter(inRow).map((rowId) => ({ stampId, checklistIds, rowId }))
    );
  }
  const collection = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!collection) return [];
  const read = await readGoalsWhole(collection.ownerId, collectionId, [goal]);
  return (read.get(goal.id) ?? [])
    .filter((p) => inRow(p.rowId) && matchesGoalFilter(filter.status, p.status))
    .map((p) => ({ stampId: p.stampId, checklistIds: p.checklistIds, rowId: p.rowId }));
}

/** What a Goal filter keeps on the Copies list, one entry per format row (#3173): the copies of
 *  these stamps in these formats — every format (null) under *Any format*. */
export interface GoalFilterCopies {
  stampIds: string[];
  /** The formats of the row; a single is null inside the list. Null is every format. */
  formatIds: (string | null)[] | null;
}

/**
 * **The copies a Goal filter keeps** on the Copies list: those of the positions kept and of every
 * stamp under them whose copy answers one of those positions — a copy of a variant fills the
 * position above it, unless a nearer member of the checklist takes it (`positionsAnswered`). A goal
 * collecting by format keeps, per row, only the copies in that row's formats (#3173): a block is
 * not a copy of a goal of singles and pairs.
 */
export async function goalFilterCopyStampIds(
  collectionId: string,
  filter: GoalFilter
): Promise<GoalFilterCopies[]> {
  const [goal] = await loadGoals(collectionId, { goalIds: [filter.goalId], includePaused: true });
  if (!goal) return [];
  const positions = await filterPositionsOf(collectionId, goal, filter);
  if (positions.length === 0) return [];
  const keptByRow = new Map<FormatRowId, Set<string>>();
  for (const p of positions) {
    const kept = keptByRow.get(p.rowId);
    if (kept) kept.add(p.stampId);
    else keptByRow.set(p.rowId, new Set([p.stampId]));
  }
  const all = new Set(positions.map((p) => p.stampId));
  const descendants = await buildDescendantMap(collectionId, all);
  const candidates = new Set(all);
  for (const set of descendants.values()) for (const id of set) candidates.add(id);
  const answers = await loadAnswers(collectionId, [goal], candidates);
  const out: GoalFilterCopies[] = [];
  for (const [rowId, kept] of keptByRow) {
    const row = rowId === null ? null : (goal.formats ?? []).find((r) => r.id === rowId);
    out.push({
      stampIds: [...candidates].filter((id) =>
        answers.positions(goal.id, id).some((positionId) => kept.has(positionId))
      ),
      formatIds: row ? [...row.formatIds] : null,
    });
  }
  return out;
}

/** What one goal says of one stamp on a list row — {@link GoalMarkReading}, with the names a
 *  screen needs and ids in place of the copy. */
export interface StampGoalMark {
  goalId: string;
  goalName: string;
  /** The goal's preset; null is *collected, no condition preference*. */
  presetName: string | null;
  /** The position the stamp's copy answers: the stamp itself, or the one above a variant. */
  positionId: string;
  /**
   * The goal's format row this mark is read in (#3173): null under *Any format*, where one mark
   * speaks for every format. A goal collecting by format gives one mark per row that applies to the
   * stamp, in the goal's own order — `Missing: pair` beside `Fine: single`.
   */
  rowId: string | null;
  /** The row's name — `Horizontal pair or Vertical pair` — and its short name — `Pair`; null under
   *  *Any format*. */
  rowName: string | null;
  rowShortName: string | null;
  /** The formats the row holds — a copy on a list row reads the mark of its own format's row; null
   *  is every format (*Any format*). A single is null inside the list. */
  rowFormatIds: (string | null)[] | null;
  status: PositionStatus;
  /** The copy serving the goal at this position; null when it is missing. */
  servingItemId: string | null;
  servingItemNo: number | null;
  kept: boolean;
  conditionId: string | null;
  /** 0 is the highest tier. */
  tier: number | null;
  betterConditionIds: string[];
  certificate: CertificateRequirement;
  value: number | null;
  /** The year of the older edition {@link value} was read on (#3207); null on the latest edition. */
  valueEdition: number | null;
}

/** A copy held for a goal's position in a format the goal does not collect there (#3173): the
 *  mark's panel names it, so a block in a goal of singles and pairs is not simply unaccounted for. */
export interface GoalMarkOtherFormat {
  goalId: string;
  itemId: string;
  itemNo: number;
  formatId: string | null;
}

/** The goal marks of the stamps asked, keyed by stamp. A stamp no active goal has a position for
 *  is left out — no mark. */
export interface GoalMarks {
  baseCurrency: string;
  byStamp: Record<string, StampGoalMark[]>;
  /** Per stamp, the copies held for a goal collecting by format in a format it does not collect
   *  there; a stamp with none is absent. */
  otherFormats: Record<string, GoalMarkOtherFormat[]>;
}

/**
 * **The goal marks of the rows on screen** — batched: the same handful of queries for one stamp or
 * a page of them ({@link readGoalsForStamps}). Per stamp, each active goal in which a copy of it
 * would answer a position, read at the **finest** such position: the stamp itself where a counted
 * checklist names it, else the stamp above it.
 *
 * With no active goal this is one query and an empty answer.
 */
export async function getGoalMarks(
  ownerId: string,
  collectionId: string,
  stampIds: readonly string[]
): Promise<GoalMarks> {
  const read = await readGoalsForStamps(ownerId, collectionId, stampIds);
  const byStamp: Record<string, StampGoalMark[]> = {};
  const otherFormats: Record<string, GoalMarkOtherFormat[]> = {};
  if (read.goals.length === 0) return { baseCurrency: "", byStamp, otherFormats };
  const goals = new Map(read.goals.map((g) => [g.id, g]));
  for (const [stampId, coverage] of read.byStamp) {
    const marks: StampGoalMark[] = [];
    const other: GoalMarkOtherFormat[] = [];
    for (const c of coverage) {
      const goal = goals.get(c.goalId);
      const positionId = c.positionIds[0];
      if (!goal || positionId === undefined) continue;
      for (const reading of read.positions.get(goal.id)?.get(positionId) ?? []) {
        marks.push(stampGoalMark(goal, positionId, reading));
      }
      for (const copy of read.outside.get(goal.id)?.get(positionId) ?? []) {
        other.push({ goalId: goal.id, itemId: copy.itemId, itemNo: copy.itemNo, formatId: copy.formatId });
      }
    }
    if (marks.length > 0) byStamp[stampId] = marks;
    if (other.length > 0) otherFormats[stampId] = other;
  }
  return { baseCurrency: await getCollectionBaseCurrency(collectionId), byStamp, otherFormats };
}

/** One goal's mark of one position in one format row. */
function stampGoalMark(goal: LoadedGoal, positionId: string, reading: GoalPositionReading): StampGoalMark {
  const mark = goalMarkReading(goal.standard, reading.copies);
  const row = reading.rowId === null ? null : (goal.formats ?? []).find((r) => r.id === reading.rowId);
  const names = reading.rowId === null ? undefined : goal.rowNames.get(reading.rowId);
  return {
    goalId: goal.id,
    goalName: goal.name,
    presetName: goal.preset?.name ?? null,
    positionId,
    rowId: reading.rowId,
    rowName: names?.name ?? null,
    rowShortName: names?.shortName ?? null,
    rowFormatIds: row ? [...row.formatIds] : null,
    status: mark.status,
    servingItemId: mark.serving?.itemId ?? null,
    servingItemNo: mark.serving?.itemNo ?? null,
    kept: mark.kept,
    conditionId: mark.conditionId,
    tier: mark.tier,
    betterConditionIds: mark.betterConditionIds,
    certificate: mark.certificate,
    value: mark.value,
    valueEdition: mark.serving?.valueEdition ?? null,
  };
}
