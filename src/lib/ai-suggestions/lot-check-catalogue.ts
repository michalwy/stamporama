import "server-only";
import { collectionDb } from "../db-handles";
import {
  MAX_FAMILY_MEMBERS,
  fitsWell,
  prepareCatalogue,
  settledStamp,
  stampsLikeSeen,
  type CatalogueStamp,
  type FamilyFit,
  type PreparedStamp,
  type SeenStamp,
} from "./lot-check-match";
import type { OfferedStamp } from "./lot-check-rules";
import { areaPaths } from "./read-tile";
import { areaIdsAround, areaIdsNamed, type AiAreaPath } from "./shortlist-rules";

// The stamps of a photo looked up in the collector's catalogue (#3815; ADR-0089 §18): the rows of the areas
// the photo names, read in one go, and the pure rules of `lot-check-match.ts` over them. Nothing here asks
// the AI anything.

type CatalogueRow = CatalogueStamp & { areaIds: string[] };

/**
 * The stamps of some areas, variants included, as one JSON text: a country is thousands of them. A variant
 * filed under no area of its own is found by its parent's. `null` is the whole catalogue.
 */
async function readCatalogueStamps(collectionId: string, areaIds: readonly string[] | null): Promise<CatalogueRow[]> {
  if (areaIds?.length === 0) return [];
  const wanted = areaIds === null ? null : [...areaIds];
  const [{ stamps }] = await collectionDb(collectionId).$queryRaw<[{ stamps: CatalogueRow[] }]>`
    SELECT coalesce(json_agg(q), '[]'::json) AS "stamps"
    FROM (
      SELECT s."id", s."stampNo", s."name", s."denomination", s."inscriptions",
        CASE WHEN coalesce(s."actsAsVariantOverride", t."actsAsVariant", false) THEN s."parentId" END AS "variantOf",
        coalesce(s."issuedYear", i."year") AS "year", i."name" AS "issueName",
        (SELECT coalesce(json_agg(json_build_object('vendor', v."abbreviation", 'number', n."number")
            ORDER BY v."abbreviation"), '[]'::json)
          FROM "stamp_catalog_number" n JOIN "catalog_vendor" v ON v."id" = n."catalogVendorId"
          WHERE n."stampId" = s."id") AS "numbers",
        c."name" AS "colour", s."perforation", w."name" AS "watermark", p."name" AS "paper", r."name" AS "printing",
        a."areaIds"
      FROM "stamp" s
      JOIN LATERAL (
        SELECT json_agg(l."collectionAreaId") AS "areaIds", array_agg(l."collectionAreaId") AS "ids"
        FROM "stamp_collection_area" l WHERE l."stampId" IN (s."id", s."parentId")
      ) a ON true
      LEFT JOIN "stamp_subtype" t ON t."id" = s."subtypeId"
      LEFT JOIN "stamp_color" c ON c."id" = s."colorId"
      LEFT JOIN "stamp_watermark" w ON w."id" = s."watermarkId"
      LEFT JOIN "stamp_paper" p ON p."id" = s."paperId"
      LEFT JOIN "stamp_printing" r ON r."id" = s."printingId"
      LEFT JOIN LATERAL (
        SELECT i."name", i."year" FROM "issue_member" m JOIN "issue" i ON i."id" = m."issueId"
        WHERE m."stampId" = s."id" ORDER BY m."issueId" LIMIT 1
      ) i ON true
      WHERE s."collectionId" = ${collectionId} AND (${wanted}::text[] IS NULL OR a."ids" && ${wanted}::text[])
    ) q`;
  return stamps.map((s) => ({ ...s, areaIds: s.areaIds ?? [] }));
}

/** A stamp of the photo with its country, and what of the catalogue it could be. */
export interface FoundStamp {
  /** The collection has no such country, so there is nothing to look among. */
  notCollected: boolean;
  /** The stamp, where the catalogue leaves no doubt which one it is. */
  settled: string | null;
  families: FamilyFit[];
}

/**
 * Look every stamp up in its own country, and where nothing there fits well, in what stands around it: a
 * *General Government* stamp is easily taken for one of the *Second Republic*. A stamp whose country could
 * not be read is looked up in the whole catalogue.
 */
export async function findInCatalogue(
  collectionId: string,
  seen: readonly (SeenStamp & { area: string | null; sure: boolean })[],
  paths?: readonly AiAreaPath[]
): Promise<FoundStamp[]> {
  const all = paths ?? (await areaPaths(collectionId));
  const named = seen.map((s) => (s.area === null ? null : areaIdsNamed(s.area, all)));
  const look = async (groups: readonly (readonly string[] | null)[]) => {
    const catalogue = prepareCatalogue(
      await readCatalogueStamps(collectionId, groups.includes(null) ? null : [...new Set(groups.flatMap((g) => g ?? []))])
    );
    return (stamp: SeenStamp, areas: readonly string[] | null) => stampsLikeSeen(stamp, within(catalogue, areas));
  };
  const near = await look(named);
  const families = seen.map((s, i) => near(s, named[i]));
  const around = seen.map((_, i) => {
    const areas = named[i];
    return areas === null || areas.length === 0 || fitsWell(families[i]) ? [] : areaIdsAround(areas, all);
  });
  if (around.some((areas) => areas.length > 0)) {
    const wider = await look(around);
    seen.forEach((s, i) => {
      if (around[i].length === 0) return;
      const found = wider(s, around[i]);
      if (fitsWell(found) || families[i].length === 0) families[i] = found;
    });
  }
  return seen.map((s, i) => ({
    notCollected: named[i]?.length === 0,
    settled: settledStamp(s, families[i]),
    families: families[i],
  }));
}

function within(catalogue: readonly PreparedStamp[], areas: readonly string[] | null): readonly PreparedStamp[] {
  if (areas === null) return catalogue;
  const wanted = new Set(areas);
  return catalogue.filter((entry) => (entry.stamp as CatalogueRow).areaIds.some((id) => wanted.has(id)));
}

/** The stamps a second look chooses from: of each family its main stamp and the best fitting of the rest. */
export function offeredStamps(families: readonly FamilyFit[]): (OfferedStamp & { id: string })[] {
  const noOf = new Map(families.flatMap((f) => f.members.map((m) => [m.stamp.id, m.stamp.stampNo] as const)));
  return families.flatMap((family) => {
    const root = family.members.filter((m) => m.stamp.id === family.rootId);
    const rest = family.members.filter((m) => m.stamp.id !== family.rootId);
    return [...root, ...rest].slice(0, MAX_FAMILY_MEMBERS).map(({ stamp }) => ({
      id: stamp.id,
      stampNo: stamp.stampNo,
      variantOfNo: stamp.variantOf === null ? null : (noOf.get(stamp.variantOf) ?? null),
      parts: [
        stamp.numbers.map((n) => `${n.vendor} ${n.number}`.trim()).join(", "),
        stamp.year,
        stamp.issueName,
        stamp.name,
        stamp.denomination,
        stamp.colour,
        stamp.perforation,
        stamp.watermark,
        stamp.paper,
        stamp.printing,
      ],
    }));
  });
}
