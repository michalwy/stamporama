// `show_issue_sheet` (#3239): one issue as a sheet — its stamps in tree order with their numbers,
// prices and holdings, its checklists' gaps, and what is still missing — and the view that draws it
// (`mcp-views/issue-sheet/`).
//
// Pure: no Prisma. The operation (`operations/issue-sheet.ts`) gathers the pieces **through the
// tools the assistant already has** — `get_issue`, `get_catalog_prices`, `find_missing_catalogue_prices`,
// `find_checklist_gaps` and `find_missing_translations`' own sources — and this module puts them
// together, so the sheet cannot say one thing about a gap and the tool that finds it another. The
// view imports the types from here, as it imports the pictures' from `view-picture-reads.ts`.
//
// **The answer is written to be read by a model too** (ADR-0091 §2): it is the text answer as well
// as the view's data, flat and bounded, and it carries no picture — only whether a stamp has one.

/** A price column: a condition of the collection, as `get_catalog_prices` names it. */
export interface IssueSheetCondition {
  readonly name: string;
  readonly abbreviation?: string;
}

/** One figure on the sheet: the cell of `get_catalog_prices` in the sheet's edition, none, single. */
export interface IssueSheetPrice {
  readonly condition: string;
  readonly amount?: string;
  /** The catalogue gives no price here on purpose: `nonexistent` (—) or `undeterminable` (?). */
  readonly mark?: string;
  /** An umbrella's lowest-variant figure, computed and not recorded. */
  readonly rolledUp?: true;
}

/** How many copies of one condition. */
export interface IssueSheetHeldCondition {
  readonly condition: string;
  readonly count: number;
}

/** One stamp of the issue, in the issue's tree order. */
export interface IssueSheetStamp {
  readonly stampId: string;
  readonly stampNo: number;
  /** 0 for a stamp of the issue, 1 for a variant under it, and so on. */
  readonly depth: number;
  /** Every catalogue's number, the area's primary first, labelled as everywhere (`Mi·PL 200`). */
  readonly numbers: readonly string[];
  readonly denomination?: string;
  readonly name?: string;
  /** Has variants under it: with no price of its own it is worth the lowest of theirs. */
  readonly umbrella?: true;
  /** Whether the stamp has a catalogue picture. The picture itself is the view's to fetch. */
  readonly picture: boolean;
  readonly prices: readonly IssueSheetPrice[];
  /** Copies of this stamp exactly that are in hand, by condition. */
  readonly held: number;
  readonly heldConditions: readonly IssueSheetHeldCondition[];
  /** Copies bought and not yet in hand: in the post, on their way or being sorted. */
  readonly arriving?: number;
}

/** A stamp as a gap names it. */
export interface IssueSheetStampRef {
  readonly stampId: string;
  /** Its leading catalogue number, else `st 123`. */
  readonly label: string;
}

export interface IssueSheetPriceGap extends IssueSheetStampRef {
  /** The conditions without a price, as `find_missing_catalogue_prices` names them. */
  readonly conditions: readonly string[];
}

export interface IssueSheetTranslationGap {
  readonly language: string;
  /** What to send back to `set_translations`. */
  readonly key: string;
  /** `issue`, `stamp` or `checklist`. */
  readonly kind: string;
  /** The text in the collection's own language. */
  readonly text: string;
  /** The stamp's label, the checklist's name, or `the issue`. */
  readonly label: string;
  readonly stampId?: string;
}

export interface IssueSheetGaps {
  readonly pictures: readonly IssueSheetStampRef[];
  readonly prices: readonly IssueSheetPriceGap[];
  readonly translations: readonly IssueSheetTranslationGap[];
}

export interface IssueSheetChecklist {
  readonly checklistId: string;
  readonly name: string;
  readonly type: string;
  readonly required: number;
  readonly held: number;
  readonly missing: readonly IssueSheetStampRef[];
}

export interface IssueSheet {
  readonly issueId: string;
  readonly issueNo: number;
  readonly name?: string;
  readonly year?: number;
  readonly area?: string;
  /** The declared range per catalogue, as `get_issue` states it. */
  readonly catalogRanges: readonly string[];
  /** The edition the prices are read in — the area's primary catalogue, newest — and its currency. */
  readonly edition?: { readonly name: string; readonly currency: string };
  readonly conditions: readonly IssueSheetCondition[];
  readonly counts: {
    /** Stamps of the issue that are no one's variant here. */
    readonly stamps: number;
    readonly variants: number;
    /** Stamps of the sheet with a copy in hand. */
    readonly held: number;
  };
  readonly stamps: readonly IssueSheetStamp[];
  readonly checklists: readonly IssueSheetChecklist[];
  readonly gaps: IssueSheetGaps;
  /** The issue in the app: the path, and the whole address when the instance knows its own. */
  readonly path: string;
  readonly url?: string;
}

// -- Putting it together ----------------------------------------------------------------

/** A row of `get_catalog_prices`, as much of it as the sheet reads. */
export interface PriceGridRow {
  readonly stampId: string;
  readonly stampNo: number;
  readonly label: string;
  readonly name?: string;
  readonly depth: number;
  readonly umbrella?: true;
  readonly unsettled?: true;
  readonly prices: readonly {
    readonly condition: string;
    readonly certificate?: string;
    readonly format?: string;
    readonly amount?: string;
    readonly mark?: string;
    readonly rolledUp?: true;
  }[];
}

/** A stamp of `find_missing_catalogue_prices`, as much of it as the sheet reads. */
export interface MissingPriceStamp {
  readonly stampId: string;
  readonly missing: readonly { readonly condition: string; readonly certificate?: string; readonly format?: string }[];
}

export interface IssueSheetInputs {
  readonly issue: {
    readonly issueId: string;
    readonly issueNo: number;
    readonly name?: string;
    readonly year?: number;
    readonly area?: string;
    readonly catalogRanges: readonly string[];
    readonly path: string;
  };
  readonly url: string | null;
  readonly edition: { readonly name: string; readonly currency: string } | null;
  readonly conditions: readonly IssueSheetCondition[];
  /** `get_catalog_prices` for the issue, in the sheet's edition: the tree, in order. */
  readonly rows: readonly PriceGridRow[];
  /** Each stamp's numbers, labelled, the primary first. */
  readonly numbers: ReadonlyMap<string, readonly string[]>;
  readonly facts: ReadonlyMap<string, { readonly denomination: string | null; readonly picture: boolean }>;
  readonly holdings: ReadonlyMap<
    string,
    { readonly held: number; readonly heldConditions: readonly IssueSheetHeldCondition[]; readonly arriving: number }
  >;
  /** `find_missing_catalogue_prices` for the issue, every page. */
  readonly missingPrices: readonly MissingPriceStamp[];
  /** `find_checklist_gaps` for the issue. */
  readonly checklists: readonly {
    readonly checklistId: string;
    readonly name: string;
    readonly type: string;
    readonly required: number;
    readonly held: number;
    readonly missing: readonly { readonly stampId: string; readonly stampNo: number; readonly catalogNumbers?: readonly string[] }[];
  }[];
  /** `find_missing_translations`' gaps narrowed to the issue, per language. */
  readonly translations: readonly { readonly language: string; readonly key: string; readonly kind: string; readonly text: string; readonly id: string }[];
}

/** A stamp's short name on the sheet: its leading number, else its short number. */
export function stampLabel(numbers: readonly string[] | undefined, stampNo: number): string {
  return numbers?.[0] ?? `st ${stampNo}`;
}

export function buildIssueSheet(input: IssueSheetInputs): IssueSheet {
  // An umbrella that can also be the main type comes with a second row of the same stamp, its
  // *unsettled* price (#2873); the sheet is one line per stamp and reads the main type's.
  const rows = input.rows.filter((row) => row.unsettled !== true);
  const label = (stampId: string, stampNo: number) => stampLabel(input.numbers.get(stampId), stampNo);
  const stampNoOf = new Map(rows.map((row) => [row.stampId, row.stampNo]));

  const stamps: IssueSheetStamp[] = rows.map((row) => {
    const facts = input.facts.get(row.stampId);
    const holding = input.holdings.get(row.stampId);
    const name = row.name?.trim();
    return {
      stampId: row.stampId,
      stampNo: row.stampNo,
      depth: row.depth,
      numbers: [...(input.numbers.get(row.stampId) ?? [])],
      ...(facts?.denomination ? { denomination: facts.denomination } : {}),
      ...(name ? { name } : {}),
      ...(row.umbrella ? { umbrella: true as const } : {}),
      picture: facts?.picture ?? false,
      prices: row.prices
        .filter((price) => price.certificate === undefined && price.format === undefined)
        .map((price) => ({
          condition: price.condition,
          ...(price.mark !== undefined ? { mark: price.mark } : { amount: price.amount }),
          ...(price.rolledUp ? { rolledUp: true as const } : {}),
        })),
      held: holding?.held ?? 0,
      heldConditions: [...(holding?.heldConditions ?? [])],
      ...(holding && holding.arriving > 0 ? { arriving: holding.arriving } : {}),
    };
  });

  const pictures = stamps
    .filter((stamp) => !stamp.picture)
    .map((stamp) => ({ stampId: stamp.stampId, label: label(stamp.stampId, stamp.stampNo) }));

  const prices = input.missingPrices.flatMap((stamp) => {
    // The sheet's cells are the single without a certificate — `find_missing_catalogue_prices`'
    // own default, which is how the operation asks it.
    const conditions = stamp.missing
      .filter((cell) => cell.certificate === undefined && cell.format === undefined)
      .map((cell) => cell.condition);
    if (conditions.length === 0) return [];
    return [{ stampId: stamp.stampId, label: label(stamp.stampId, stampNoOf.get(stamp.stampId) ?? 0), conditions }];
  });

  const checklistName = new Map(input.checklists.map((checklist) => [checklist.checklistId, checklist.name]));
  const translations = input.translations.map((gap) => ({
    language: gap.language,
    key: gap.key,
    kind: gap.kind,
    text: gap.text,
    label:
      gap.kind === "stamp"
        ? label(gap.id, stampNoOf.get(gap.id) ?? 0)
        : gap.kind === "checklist"
          ? (checklistName.get(gap.id) ?? gap.text)
          : "the issue",
    ...(gap.kind === "stamp" ? { stampId: gap.id } : {}),
  }));

  const checklists = input.checklists.map((checklist) => ({
    checklistId: checklist.checklistId,
    name: checklist.name,
    type: checklist.type,
    required: checklist.required,
    held: checklist.held,
    missing: checklist.missing.map((stamp) => ({
      stampId: stamp.stampId,
      label: input.numbers.has(stamp.stampId)
        ? label(stamp.stampId, stamp.stampNo)
        : stampLabel(stamp.catalogNumbers, stamp.stampNo),
    })),
  }));

  const issue = input.issue;
  return {
    issueId: issue.issueId,
    issueNo: issue.issueNo,
    ...(issue.name ? { name: issue.name } : {}),
    ...(issue.year !== undefined ? { year: issue.year } : {}),
    ...(issue.area ? { area: issue.area } : {}),
    catalogRanges: [...issue.catalogRanges],
    ...(input.edition ? { edition: input.edition } : {}),
    conditions: [...input.conditions],
    counts: {
      stamps: stamps.filter((stamp) => stamp.depth === 0).length,
      variants: stamps.filter((stamp) => stamp.depth > 0).length,
      held: stamps.filter((stamp) => stamp.held > 0).length,
    },
    stamps,
    checklists,
    gaps: { pictures, prices, translations },
    path: issue.path,
    ...(input.url ? { url: input.url } : {}),
  };
}

/** How many gaps the sheet names — a price gap counted per stamp, a translation per text. */
export function issueSheetGapCount(gaps: IssueSheetGaps): number {
  return gaps.pictures.length + gaps.prices.length + gaps.translations.length;
}
