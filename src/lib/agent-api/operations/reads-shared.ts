import "server-only";
import type { DbTransaction } from "../../db";
import { collectionDb } from "../../db-handles";
import { makeCatalogLabeller, type CatalogLabelling } from "../../collection-search";
import { formatIssueCatalogNumber } from "../../catalog-range";
import { buildAreaPrefixNodes, effectivePrefixFor } from "../../area-prefix";
import { loadIssuePrefixMap } from "../../issue-prefix";
import type { IssuePrefixMap } from "../../area-vendor";
import { buildLocationPath, type LocationPathNode } from "../../location-path";
import { notFound } from "../errors";
import type { OperationContext } from "../types";

// What every collection read needs before it can state a row (#710) — the collection it is acting
// on, the catalog labeller, and the location tree.
//
// **Server-side, and only because these are database reads.** The decisions about what a row says
// live in the pure `../collection-reads.ts`; this file fetches the three things those projections
// cannot derive from a row, and nothing else (`agent-api.md`, *The module layout is the Prisma-free
// split*). It imports the types and the helpers beside it and never the registry (#658).

/** The collection a token is pinned to, proved to exist. */
export interface CollectionHeader {
  readonly slug: string;
  readonly baseCurrency: string;
}

/**
 * The token's collection, or a `not_found` the agent can act on.
 *
 * **Scoped by owner as well as by id**, so the ownership check costs nothing extra — the same shape
 * `readCollectionVocabulary` uses (#708). A token is pinned to one collection (#706), so this can
 * only fail when the collection was deleted after the token was minted, which is a `not_found` and
 * never a 500.
 */
export async function loadCollectionHeader(
  context: OperationContext
): Promise<CollectionHeader> {
  const collection = await collectionDb(context.collectionId).collection.findFirst({
    where: { id: context.collectionId, ownerId: context.ownerId },
    select: { slug: true, baseCurrency: true },
  });
  if (!collection) {
    throw notFound(
      "This token's collection no longer exists. Ask the collector for a token on a live collection."
    );
  }
  return collection;
}

/**
 * Where a record lives in the app, relative to this instance.
 *
 * **Relative on purpose** (#706): it says where the record is in the app, and nothing fetches it. A
 * link to bytes is another matter and carries the instance's address (`agentPhotoUrl`, #3498).
 *
 * The slug comes off the **authorized** collection rather than out of anything the caller sent,
 * which is `resolveQuickJump`'s rule: this is an address somebody is about to follow, and the only
 * slug that can be right is the one belonging to the collection the token proved.
 */
export function collectionPath(header: CollectionHeader, suffix: string): string {
  return `/c/${encodeURIComponent(header.slug)}${suffix}`;
}

/** The labeller that turns stored `{vendor, number}` pairs into `Mi·PL 200`, the area's primary
 *  catalog first — `collection-search.ts`'s own, so a number reads the same to an agent as it does
 *  in the window a collector opens at an auction (#181/#357/#377). */
export async function loadCatalogLabelling(
  collectionId: string,
  db: DbTransaction = collectionDb(collectionId)
): Promise<CatalogLabelling> {
  const vendors = await db.catalogVendor.findMany({
    where: { collectionId },
    select: { id: true, abbreviation: true },
  });
  return makeCatalogLabeller(collectionId, vendors, db);
}

/** Each candidate of a copy's candidate set (#1651), labelled as the copy's own numbers are — what a
 *  copy projection's `candidateLabels` takes. Empty for an ordinary copy. */
export function candidateLabelsFor(
  labelling: CatalogLabelling,
  copy: {
    readonly candidates: readonly {
      readonly areaId: string | null;
      readonly issueId: string | null;
      readonly catalogNumbers: readonly { readonly catalogVendorId: string; readonly number: string }[];
    }[];
  }
) {
  return copy.candidates.map((c) => labelling.labelFor(c.areaId, c.issueId, [...c.catalogNumbers]));
}

/** Resolves a copy's `locationId` to the breadcrumb a collector would read. */
export interface LocationPaths {
  readonly pathFor: (locationId: string | null) => string | null;
}

/**
 * The collection's storage locations, as paths.
 *
 * Loaded **whole, once per read** rather than joined per row: these are a handful of rows and a page
 * of twenty-five copies would otherwise be twenty-five joins for a breadcrumb. The derivation is the
 * pure `buildLocationPath` the printable packing list and the Copies list's filing groups already
 * share (#330/#421), so *where a copy is* cannot come to have two spellings.
 */
export async function loadLocationPaths(collectionId: string): Promise<LocationPaths> {
  const locations: LocationPathNode[] = await collectionDb(collectionId).location.findMany({
    where: { collectionId },
    select: { id: true, name: true, parentId: true },
  });
  return { pathFor: (locationId) => buildLocationPath(locations, locationId) };
}

/** What an issue's row needs beyond the Issues list's own read model: its declared ranges spelled,
 *  its area named, and the per-issue prefixes behind both. */
export interface IssueLabelling {
  /** Catalogue abbreviation per vendor id. */
  readonly abbrOf: ReadonlyMap<string, string>;
  readonly issuePrefixes: IssuePrefixMap;
  readonly areaName: (areaId: string) => string | null;
  /** The declared range per catalogue, `Mi·PL 1298–302`. */
  readonly catalogRanges: (issue: {
    readonly id: string;
    readonly collectionAreaId: string;
    readonly catalogNumbers: readonly { readonly catalogVendorId: string; readonly firstNumber: string; readonly lastNumber: string | null }[];
  }) => string[];
}

/**
 * The labelling `get_issue` and `list_issues` (#2167) share, loaded once per read.
 *
 * The declared range is a **span** per vendor rather than a number, so it does not go through the
 * stamp labeller: `formatIssueCatalogNumber` is the app's own spelling of one (`Mi·PL 1298–302`),
 * and the prefix under it is the ordinary three-level walk — the issue's own override, then the
 * nearest area that states one (#675).
 */
export async function loadIssueLabelling(collectionId: string): Promise<IssueLabelling> {
  const [vendors, areas, issuePrefixes] = await Promise.all([
    collectionDb(collectionId).catalogVendor.findMany({ where: { collectionId }, select: { id: true, abbreviation: true } }),
    collectionDb(collectionId).collectionArea.findMany({
      where: { collectionId },
      select: {
        id: true,
        name: true,
        parentId: true,
        catalogPrefix: true,
        catalogPrefixJoined: true,
        collectionAreaVendors: { select: { catalogVendorId: true, areaPrefix: true, prefixJoined: true } },
      },
    }),
    loadIssuePrefixMap(collectionId),
  ]);
  const abbrOf = new Map(vendors.map((vendor) => [vendor.id, vendor.abbreviation]));
  const nodes = buildAreaPrefixNodes(areas);
  const names = new Map(areas.map((area) => [area.id, area.name]));
  return {
    abbrOf,
    issuePrefixes,
    areaName: (areaId) => names.get(areaId) ?? null,
    catalogRanges: (issue) =>
      issue.catalogNumbers.map((range) => {
        const prefix = effectivePrefixFor(
          issue.collectionAreaId,
          range.catalogVendorId,
          nodes,
          issue.id,
          issuePrefixes
        );
        return formatIssueCatalogNumber(
          range.firstNumber,
          range.lastNumber,
          abbrOf.get(range.catalogVendorId) ?? "",
          prefix?.prefix,
          prefix?.joined ?? false
        );
      }),
  };
}
