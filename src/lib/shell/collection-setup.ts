import "server-only";
import { randomUUID } from "node:crypto";
import type { DbTransaction } from "../db";
import { CLOSED_TOO, collectionDb, personDb } from "../db-handles";
import { nameToSlugBase } from "../slug";
import { createFirstScanningProfile } from "../scanning-profiles";
import { seedDemoData } from "../demo";
import { modulePlatformRows } from "../platforms";
import {
  recomputeIssueSortKeys,
  recomputeStampSortKeys,
} from "../catalog-sort-key-recompute";
import { seedDefaultConditions } from "../conditions";
import { seedDefaultFormats } from "../stamp-formats";
import { seedDefaultIssueFormats } from "../stamp-issue-formats";
import { seedDefaultSubtypes } from "../subtypes";
import { seedDefaultFaults } from "../faults";

// **Collection setup** (#3300): creating a collection and seeding its defaults (conditions,
// formats, subtypes, faults, the first scanning profile, the module platforms, demo data on
// request). Split out of `collections.ts` because it reaches most of the catalogue and the demo
// seed; a route that only reads its collection uses `collection-access.ts` instead.

/** Populate the denormalized catalog sort key (#181) for a whole collection after demo data is
 * seeded. Runs post-commit (the recompute reads through the plain client), which is fine for
 * seeding: nothing reads the collection's lists until the create call returns. */
async function recomputeCollectionSortKeys(collectionId: string): Promise<void> {
  await recomputeIssueSortKeys(collectionId);
  await recomputeStampSortKeys(collectionId);
}

export async function generateUniqueSlug(
  ownerId: string,
  name: string
): Promise<string> {
  const base = nameToSlugBase(name) || "collection";

  // The closed ones too: they keep their addresses (#3485).
  const existing = await personDb(ownerId, CLOSED_TOO).collection.findMany({
    where: { ownerId, slug: { startsWith: base } },
    select: { slug: true },
  });
  const existingSet = new Set(existing.map((c) => c.slug));

  if (!existingSet.has(base)) return base;
  let n = 2;
  while (existingSet.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export interface CreateCollectionResult {
  id: string;
  slug: string;
  name: string;
}

export async function createCollection(
  ownerId: string,
  name: string,
  baseCurrency: string,
  options?: {
    seedDemo?: boolean;
    /** The address, when it is not to be made of the name (#3480). Taken already, it fails. */
    slug?: string;
    /** What has to be written with the collection or not at all; runs first. */
    before?: (tx: DbTransaction) => Promise<unknown>;
  }
): Promise<CreateCollectionResult> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Collection name is required.");

  const slug = options?.slug ?? (await generateUniqueSlug(ownerId, trimmed));

  // The id comes first, because the collection is created acting for it (#3462; ADR-0095 decision 3).
  const id = randomUUID();
  const created = await collectionDb(id).$transaction(
    async (tx) => {
      await options?.before?.(tx);
      const created = await tx.collection.create({
        data: { id, ownerId, name: trimmed, slug, baseCurrency },
        select: { id: true, slug: true, name: true },
      });
      await seedDefaultConditions(created.id, tx as never);
      await seedDefaultFormats(created.id, tx as never);
      await seedDefaultIssueFormats(created.id, tx as never);
      await seedDefaultSubtypes(created.id, tx as never);
      await seedDefaultFaults(created.id, tx as never);
      await createFirstScanningProfile(tx as never, created.id);
      // The six module platforms, one of each, switched off until their pages turn them on (#1955) —
      // all but Direct (#2287).
      await tx.platform.createMany({ data: modulePlatformRows(created.id, baseCurrency) });
      if (options?.seedDemo) {
        await seedDemoData(created.id, tx as never);
      }
      return created;
    },
    // Demo seeding writes the full catalog plus a large inventory; the default
    // 5s interactive-transaction timeout is not enough.
    { timeout: 120_000, maxWait: 10_000 }
  );
  if (options?.seedDemo) await recomputeCollectionSortKeys(created.id);
  return created;
}
