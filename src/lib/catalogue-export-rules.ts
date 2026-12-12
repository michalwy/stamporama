// What a catalogue export is of (#3107): the part of the catalogue it covers and the kinds of row
// it carries. Pure — no Prisma — so the unit suite holds it; the reads are `catalogue-export.ts`.
//
// An export answers *give me this part of the catalogue whole*: an area, a handful of issues or one
// checklist, as rows a program reads — where the list tools answer a page at a time into a model's
// context. It is the same catalogue read the same way; only the size and the carrier differ.

/**
 * The kinds of row, **in the order a file carries them**: an issue before the stamps filed under
 * it, a stamp before the checklists, prices and copy counts that name it — so a reader going
 * through the file once has met everything a row refers to.
 */
export const CATALOGUE_EXPORT_KINDS = ["issues", "stamps", "checklists", "prices", "copies"] as const;

export type CatalogueExportKind = (typeof CATALOGUE_EXPORT_KINDS)[number];

export function isCatalogueExportKind(value: unknown): value is CatalogueExportKind {
  return typeof value === "string" && (CATALOGUE_EXPORT_KINDS as readonly string[]).includes(value);
}

/** The kinds asked for, once each, in the file's order whatever order they were named in. */
export function orderedExportKinds(kinds: Iterable<CatalogueExportKind>): CatalogueExportKind[] {
  const asked = new Set(kinds);
  return CATALOGUE_EXPORT_KINDS.filter((kind) => asked.has(kind));
}

/**
 * The part of the catalogue an export covers — exactly one of:
 *
 * - **areas**, by id (an area with or without the areas under it, resolved by the caller);
 * - **issues**, by id;
 * - **one checklist**.
 */
export type CatalogueExportScope =
  | { readonly kind: "area"; readonly areaIds: readonly string[] }
  | { readonly kind: "issues"; readonly issueIds: readonly string[] }
  | { readonly kind: "checklist"; readonly checklistId: string };

/** Everything that decides which rows an export holds. */
export interface CatalogueExportSelection {
  readonly scope: CatalogueExportScope;
  /** A span of years, both ends included, either open: a stamp is read by its year of issue and an
   *  issue by its own year, as the Stamps and Issues lists read a span. One with no year is outside
   *  every span. */
  readonly yearFrom: number | null;
  readonly yearTo: number | null;
  readonly kinds: readonly CatalogueExportKind[];
  /** The one edition whose prices are exported; null is every edition's. */
  readonly editionId: string | null;
  /** Specialised checklists too (#1617). A checklist named as the scope is exported whatever its type. */
  readonly includeSpecialised: boolean;
}

/** How many rows of each kind an export holds — only the kinds asked for are present. */
export type CatalogueExportCounts = Partial<Record<CatalogueExportKind, number>>;

/** The Prisma `gte`/`lte` of a selection's span, or undefined when it has none. */
export function exportYearSpan(
  selection: Pick<CatalogueExportSelection, "yearFrom" | "yearTo">
): { gte?: number; lte?: number } | undefined {
  if (selection.yearFrom === null && selection.yearTo === null) return undefined;
  return {
    ...(selection.yearFrom !== null ? { gte: selection.yearFrom } : {}),
    ...(selection.yearTo !== null ? { lte: selection.yearTo } : {}),
  };
}

/** Cut `ids` into runs of at most `size`, in order — how a long list is read a batch at a time. */
export function inBatches<T>(ids: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}
