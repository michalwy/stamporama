import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import {
  COLNECT_LIST_SOURCES,
  COLNECT_STANDARD_LISTS,
  COLNECT_WISH_LIST,
  colnectStandardList,
  isColnectListSource,
  isColnectListSourceOfTruth,
  type ColnectListSource,
  type ColnectListSourceOfTruth,
} from "./colnect-list-sync-rules";

// **Which Colnect list mirrors what** (#684) — the configuration half of the list-sync track, and
// the only half that exists yet. Import (#685), the report (#686) and anything written back to
// Colnect (#689) build on the tables this module writes; none of them is here.
//
// The shape is the condition mapping's (#404) rather than the catalog mapping's (#248), and for the
// same reason: the set of things to configure is **fixed and known** — the Colnect lists this app
// syncs — so the screen lists all of them, mapped or not, and there is nothing to create or delete.
// {@link getColnectListMappings} therefore always answers one entry per list, filling the built-in
// defaults in for a list the collector has never touched, and {@link setColnectListMapping} upserts
// one field of one list. A row appears the first time anything on that list is changed.
//
// **The Wish list is not synced** (#3133, ADR-0088). It mirrored open wants, and the want list is
// retired. Nothing was deleted for it: a mapping row for it, with its snapshot and its decisions,
// may still be stored, and {@link syncedColnectListWhere} is how every read of a mapping leaves it
// out — so no screen lists it, no export is loaded into it and no run acts on it.
//
// Nothing here evaluates a `source`. What `items_for_trade` selects is the report's question, asked
// once against the whole collection rather than per list here (#686).

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/**
 * The mappings this collection **syncs**, as a Prisma filter — optionally narrowed to one list.
 *
 * Three conditions, and every read that acts on a mapping asks all three through here so that none
 * of them can disagree about what a synced list is:
 *   • `enabled` — the collector saying *keep this list in step*;
 *   • not the Wish list, which went with the want list (#3133, ADR-0088) whatever its row says;
 *   • a `source` this build can evaluate. The column is a plain string so that a new predicate needs
 *     no migration, and the other side of that is a stored predicate this build no longer has —
 *     `wants_open`. A report cannot be computed for one, so the list is not synced until Settings
 *     gives it a predicate again.
 */
export function syncedColnectListWhere(
  collectionId: string,
  lt?: number
): Prisma.ColnectListMappingWhereInput {
  return {
    collectionId,
    enabled: true,
    source: { in: COLNECT_LIST_SOURCES.map((s) => s.value) },
    AND: [{ lt: { not: COLNECT_WISH_LIST } }, ...(lt === undefined ? [] : [{ lt }])],
  };
}

/** Raised when a write names a list, predicate or side this build does not know. The action layer
 *  turns it into a user-facing message; it is a programming or a stale-tab error rather than
 *  anything the collector can type, since every control is a fixed picker. */
export class ColnectListMappingValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ColnectListMappingValueError";
  }
}

/** One standard list as Settings shows it: what it is configured to mirror, or what it *would*
 *  mirror if the collector switched it on. */
export interface ColnectListMappingData {
  /** Colnect's list id, and the key every write is addressed by. */
  lt: number;
  label: string;
  source: string;
  sourceOfTruth: string;
  enabled: boolean;
  /** False where no row exists yet and the three values above are the built-in defaults. The screen
   *  says so — a list showing *Copies for trade* because somebody chose it and one showing it
   *  because it is the obvious answer are different states, and only the first survives a change to
   *  the defaults. */
  configured: boolean;
}

/**
 * Every standard list, in Colnect's own order, configured or not. Owner-authorized.
 *
 * A custom list with a mapping row — which the schema allows and no screen yet creates — is
 * deliberately **not** listed: this read is what Settings renders, and Settings offers the lists
 * this app syncs. Nothing is hidden by it, because nothing can create one.
 *
 * A row storing a predicate this build no longer has (`wants_open`, #3133) reads as the list's
 * default predicate, switched off — which is what it is, since {@link syncedColnectListWhere}
 * leaves it out — and the next write to it stores the default ({@link setColnectListMapping}).
 */
export async function getColnectListMappings(
  ownerId: string,
  collectionId: string
): Promise<ColnectListMappingData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).colnectListMapping.findMany({
    where: { collectionId, lt: { in: COLNECT_STANDARD_LISTS.map((l) => l.lt) } },
    select: { lt: true, label: true, source: true, sourceOfTruth: true, enabled: true },
  });
  const byLt = new Map(rows.map((r) => [r.lt, r]));
  return COLNECT_STANDARD_LISTS.map((list) => {
    const row = byLt.get(list.lt);
    return row
      ? {
          lt: list.lt,
          label: row.label,
          source: isColnectListSource(row.source) ? row.source : list.defaultSource,
          sourceOfTruth: row.sourceOfTruth,
          enabled: row.enabled && isColnectListSource(row.source),
          configured: true,
        }
      : {
          lt: list.lt,
          label: list.label,
          source: list.defaultSource,
          sourceOfTruth: list.defaultSourceOfTruth,
          enabled: false,
          configured: false,
        };
  });
}

/** What one write may change. Every field is optional because the panel's controls each write on
 *  their own — there is no draft and no Save, so a change to the predicate must not carry an
 *  opinion about whether the list is switched on. */
export interface ColnectListMappingPatch {
  source?: ColnectListSource;
  sourceOfTruth?: ColnectListSourceOfTruth;
  enabled?: boolean;
}

/**
 * Configure one standard list, creating its row on first touch. Owner-authorized.
 *
 * The row is created with the **built-in defaults** and the patch on top, so a collector who only
 * ticks *enabled* gets the list mirroring what it obviously should rather than an empty predicate,
 * and the `label` a custom list will one day need is seeded from Colnect's own name.
 *
 * A row storing a predicate this build no longer has gets the list's default back on any write that
 * does not name one, so switching such a list on again yields a list that can be compared.
 */
export async function setColnectListMapping(
  ownerId: string,
  collectionId: string,
  lt: number,
  patch: ColnectListMappingPatch
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);

  const list = colnectStandardList(lt);
  if (!list) throw new ColnectListMappingValueError(`Colnect list ${lt} is not one this app syncs.`);
  if (patch.source !== undefined && !isColnectListSource(patch.source)) {
    throw new ColnectListMappingValueError(`"${patch.source}" is not a list source.`);
  }
  if (patch.sourceOfTruth !== undefined && !isColnectListSourceOfTruth(patch.sourceOfTruth)) {
    throw new ColnectListMappingValueError(`"${patch.sourceOfTruth}" is not a source of truth.`);
  }

  const stored = await collectionDb(collectionId).colnectListMapping.findUnique({
    where: { collectionId_lt: { collectionId, lt } },
    select: { source: true },
  });
  const source =
    patch.source ?? (stored && !isColnectListSource(stored.source) ? list.defaultSource : undefined);

  await collectionDb(collectionId).colnectListMapping.upsert({
    where: { collectionId_lt: { collectionId, lt } },
    create: {
      collectionId,
      lt,
      label: list.label,
      source: patch.source ?? list.defaultSource,
      sourceOfTruth: patch.sourceOfTruth ?? list.defaultSourceOfTruth,
      enabled: patch.enabled ?? false,
    },
    update: {
      ...(source !== undefined ? { source } : {}),
      ...(patch.sourceOfTruth !== undefined ? { sourceOfTruth: patch.sourceOfTruth } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    },
  });
}
