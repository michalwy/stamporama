import "server-only";
import { collectionDb } from "./db-handles";
import {
  getBulkQuickCatalogPriceContext,
  priceCellInput,
  type BulkQuickPriceCatalog,
  type BulkQuickPriceRow,
} from "./stamps";
import { getVariantSubtrees, type VariantPriceRow } from "./variant-prices";
import { unsettledRowStampId } from "./variant-price-cells";
import { withUmbrellaVariants, type RunReadSubject } from "./issue-run";

/** What one read of a checklist run's values answers (#2260). */
export interface RunCatalogValues {
  /** Each umbrella asked about, its own subtree — the rows the run prices its variants on (#2161),
   * an umbrella that can also be the main type with its *unsettled* row (#3214). */
  trees: Record<string, VariantPriceRow[]>;
  catalogs: BulkQuickPriceCatalog[];
  /** What is on file for every subject asked and every variant under an umbrella among them — each
   * with its `onFile` summary (#3213): the primary catalogue's previous edition and how many values
   * the stamp has on file, for the line under a row's value field. An unsettled row's is the
   * umbrella's unsettled price, under the row's own id (`unsettledRowId`). */
  rows: BulkQuickPriceRow[];
}

/**
 * A checklist run's catalogue values **in one read** (#2260): the umbrellas' trees first, then the
 * offer grid's bulk context (#720) for every subject asked and, on an umbrella, every stamp of its
 * tree in the same condition and certificate. The run window had read each umbrella's tree on its
 * own and the whole run's prices again as each tree came in; this is one round trip whatever the run
 * holds. The same read says what else is on file beside each field (#3213), so a row can show its
 * previous edition's value without a read of its own.
 *
 * **An umbrella that can also be the main type brings its unsettled price** (#3214): its tree has
 * the *unsettled* row, and that row is answered like any other — the catalogues of the umbrella, and
 * the unsettled price on file on each one's latest edition, at the single.
 *
 * `umbrellaIds` names the stamps the window treats as umbrellas — its own reading of the checklist's
 * members; one not among the subjects is not read.
 */
export async function getRunCatalogValues(
  ownerId: string,
  collectionId: string,
  request: { subjects: RunReadSubject[]; umbrellaIds: string[] }
): Promise<RunCatalogValues> {
  const asked = new Set(request.subjects.map((s) => s.stampId));
  const trees = await getVariantSubtrees(
    ownerId,
    collectionId,
    request.umbrellaIds.filter((id) => asked.has(id)),
    { unsettled: true }
  );
  const subjects = withUmbrellaVariants(request.subjects, trees);
  const { catalogs, rows } = await getBulkQuickCatalogPriceContext(
    ownerId,
    collectionId,
    subjects.filter((s) => unsettledRowStampId(s.stampId) === null),
    { onFile: true }
  );
  const unsettled = await unsettledRows(
    collectionId,
    subjects.filter((s) => unsettledRowStampId(s.stampId) !== null),
    rows,
    catalogs
  );
  return { trees, catalogs, rows: [...rows, ...unsettled] };
}

/**
 * The unsettled rows of a run's read (#3214): each takes its umbrella's own row — the same
 * catalogues, the same primary — and holds the umbrella's unsettled price where that row holds the
 * stamp's. The umbrella's row is always among `rows`: an unsettled row only comes out of a tree, and
 * the tree's stamps are read with it. Authorized by that read.
 */
async function unsettledRows(
  collectionId: string,
  subjects: readonly RunReadSubject[],
  rows: readonly BulkQuickPriceRow[],
  catalogs: readonly BulkQuickPriceCatalog[]
): Promise<BulkQuickPriceRow[]> {
  if (subjects.length === 0) return [];
  const editionOf = new Map(catalogs.map((c) => [c.catalogNameId, c.editionId]));
  const umbrellaOf = (s: RunReadSubject) => unsettledRowStampId(s.stampId) as string;
  const prices = await collectionDb(collectionId).stampUnsettledPrice.findMany({
    where: {
      stampId: { in: [...new Set(subjects.map(umbrellaOf))] },
      catalogEditionId: { in: [...editionOf.values()] },
      formatId: null,
    },
    select: {
      stampId: true,
      catalogEditionId: true,
      conditionId: true,
      certificateStatusId: true,
      price: true,
      mark: true,
    },
  });
  return subjects.flatMap((s) => {
    const umbrellaId = umbrellaOf(s);
    const certificateStatusId = s.certificateStatusId ?? null;
    const base = rows.find(
      (r) =>
        r.stampId === umbrellaId &&
        r.conditionId === s.conditionId &&
        r.certificateStatusId === certificateStatusId
    );
    if (!base) return [];
    const amounts: Record<string, string> = {};
    for (const catalogNameId of base.catalogNameIds) {
      const price = prices.find(
        (p) =>
          p.stampId === umbrellaId &&
          p.catalogEditionId === editionOf.get(catalogNameId) &&
          p.conditionId === s.conditionId &&
          p.certificateStatusId === certificateStatusId
      );
      if (price) amounts[catalogNameId] = priceCellInput(price);
    }
    return [
      {
        stampId: s.stampId,
        conditionId: s.conditionId,
        certificateStatusId,
        catalogNameIds: base.catalogNameIds,
        primaryCatalogNameId: base.primaryCatalogNameId,
        amounts,
        areaName: base.areaName,
      },
    ];
  });
}
