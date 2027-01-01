import "server-only";
import { collectionDb } from "../../db-handles";
import { reparentStampNode } from "../../shell/issue-tree-writes";
import { deleteStamp, deleteStampsWithoutCopies } from "../../shell/stamp-tree-writes";
import { invalidRequest, notFound } from "../errors";
import { optionalBoolean, optionalString, requiredString } from "../params";
import { baseStampHeldMessage, variantHeldMessage, type VariantHolders } from "../variant-tree";
import { collectionPath, loadCollectionHeader } from "./reads-shared";
import { loadStampLabels, resolveStampRefs, stampIdFromRef, type StampLabel } from "./stamp-refs";
import type { Operation, OperationContext, ParsedParams } from "../types";

// The variant tree (#2140): move a stamp under another stamp of its issue, bring a variant up to
// stand on its own, and delete a variant nothing names — and, since #2171, a base stamp nothing
// names. It lifts #1438's *nothing is deleted or moved* for the variant tree and for those deletes:
// catalogue numbers are still never deleted here, and a stamp moves between issues only through
// `issue-tree.ts` (#2169).
//
// **Each is the stamp screen's own write.** A move is `reparentStampNode`, the tree row's *Move under
// another stamp…*, so its rules are the screen's: the parent is a member of the same issue, no stamp
// goes under its own variant, a stamp arriving under a parent with no subtype takes the collection's
// default, and it lands at the end of its new siblings. Its catalogue numbers, prices, size and
// checklist places are facts about the stamp and stay. A delete is `deleteStamp`, the delete dialog's.
//
// **The delete refuses more than the screen does**, and that is the collector's decision
// (2026-10-24): the screen takes a variant's copies and price observations with it, and an
// agent must never take a record with a stamp it created by mistake. `variant-tree.ts` holds the list
// and the sentence. A base stamp (#2171) is refused on the same list — its own variants on it — so
// `delete_stamp` deletes exactly one stamp, as `delete_stamp_variant` does.

/** A stamp as these answers name it. */
export interface AgentTreeStamp extends StampLabel {
  readonly stampId: string;
}

function treeStamp(labels: ReadonlyMap<string, StampLabel>, stampId: string): AgentTreeStamp {
  const label = labels.get(stampId);
  if (!label) throw new Error(`Stamp ${stampId} was named but not loaded.`);
  return { stampId, ...label };
}

/** How a stamp is named in a sentence: its first catalogue number, else its short number. */
function spoken(stamp: AgentTreeStamp): string {
  return stamp.catalogNumbers[0] ? `${stamp.catalogNumbers[0]} (st ${stamp.stampNo})` : `st ${stamp.stampNo}`;
}

async function loadTreeStamp(context: OperationContext, stampId: string) {
  const stamp = await collectionDb(context.collectionId).stamp.findFirst({
    where: { id: stampId, collectionId: context.collectionId },
    select: {
      id: true,
      parentId: true,
      issueMemberships: { select: { issueId: true }, orderBy: { issueId: "asc" } },
    },
  });
  if (!stamp) {
    throw notFound(
      `No stamp with id "${stampId}" is in this token's collection. Use \`search_collection\` or \`resolve_catalog_numbers\` to find the right id.`
    );
  }
  return stamp;
}

const STAMP_ID_PARAMETER = {
  name: "stamp_id",
  in: "path",
  type: "string",
  required: true,
  description: "The stamp's id, as `search_collection` or `resolve_catalog_numbers` reports it. A stamp may also be named by its short number, `st 123`.",
} as const;

// ── Moving ─────────────────────────────────────────────────────────────────

/**
 * The issue the move is made in. A stamp is moved only within its issue, so a parent must share
 * one with it; when they share exactly one it is that one, and `issue_id` is needed only when they
 * share several.
 */
function moveIssue(
  memberships: readonly string[],
  parentMemberships: readonly string[] | null,
  issueParam: string | null
): string {
  if (memberships.length === 0) {
    throw invalidRequest("The stamp is filed under no issue, and a stamp is moved only within its issue. Add it to an issue on the collector's screen first.");
  }
  const shared = parentMemberships === null ? [...memberships] : memberships.filter((id) => parentMemberships.includes(id));
  if (shared.length === 0) {
    throw invalidRequest(
      "The new parent is not filed under the stamp's issue, and a stamp is moved only within its issue — a parent from another issue is refused, as on the collector's screen. Use a stamp of the same issue.",
      memberships
    );
  }
  if (issueParam !== null) {
    if (!shared.includes(issueParam)) {
      throw invalidRequest(
        parentMemberships === null
          ? `The stamp is not filed under the issue "${issueParam}". Use one of its issues.`
          : `The stamp and its new parent are not both filed under the issue "${issueParam}". Use one they share.`,
        shared
      );
    }
    return issueParam;
  }
  if (shared.length === 1) return shared[0];
  throw invalidRequest(
    parentMemberships === null
      ? 'The stamp is filed under several issues. Name the one whose tree it is brought up in with "issue_id".'
      : 'The stamp and its new parent share several issues. Name the one whose tree it moves in with "issue_id".',
    shared
  );
}

export async function moveStampVariantFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{
  stamp: AgentTreeStamp;
  issueId: string;
  from: AgentTreeStamp | null;
  to: AgentTreeStamp | null;
  moved: boolean;
  path: string;
  ownPricesKept: { priceCount: number; editions: string[]; note: string } | null;
}> {
  const stamp = await loadTreeStamp(context, await stampIdFromRef(context, requiredString(params, "stamp_id"), "stamp_id"));
  const parentRef = optionalString(params, "parent");
  const topLevel = optionalBoolean(params, "top_level") === true;
  if ((parentRef === null) === !topLevel) {
    throw invalidRequest('Send exactly one of "parent" — the stamp to move it under — or "top_level": true, to bring it up to stand on its own.');
  }
  const [parentId] = parentRef === null ? [null] : await resolveStampRefs(context, [parentRef], "parent");
  if (parentId === stamp.id) throw invalidRequest("A stamp cannot be moved under itself. Name another stamp as \"parent\".");
  const parent = parentId === null ? null : await loadTreeStamp(context, parentId);
  const issueId = moveIssue(
    stamp.issueMemberships.map((row) => row.issueId),
    parent ? parent.issueMemberships.map((row) => row.issueId) : null,
    optionalString(params, "issue_id")
  );

  // The collector's screen asks whether a priced stamp gaining its first variant keeps its prices
  // (#1573). This surface does not ask: the prices stay and the answer says so, as
  // `add_stamp_variants` does.
  let umbrellas;
  try {
    umbrellas = await reparentStampNode(context.ownerId, context.collectionId, issueId, stamp.id, parentId, "keep");
  } catch (error) {
    // The cycle guard's refusal names what the agent sent; everything else is not this surface's to relay.
    if (error instanceof Error && /own variant/.test(error.message)) {
      throw invalidRequest(`${error.message} The new parent is one of the stamp's own variants, or below one. Nothing was changed.`);
    }
    throw error;
  }
  const [umbrella] = umbrellas;

  const ids = [stamp.id, ...(stamp.parentId ? [stamp.parentId] : []), ...(parentId ? [parentId] : [])];
  const [labels, header] = await Promise.all([loadStampLabels(context, ids), loadCollectionHeader(context)]);
  return {
    stamp: treeStamp(labels, stamp.id),
    issueId,
    from: stamp.parentId ? treeStamp(labels, stamp.parentId) : null,
    to: parentId ? treeStamp(labels, parentId) : null,
    moved: stamp.parentId !== parentId,
    path: collectionPath(header, `/stamps/${stamp.id}`),
    ownPricesKept: umbrella
      ? {
          priceCount: umbrella.priceCount,
          editions: umbrella.editions,
          note: "The new parent became an umbrella with catalogue prices of its own, and they were kept. A price recorded on an umbrella overrides the value rolled up from its variants, so its value no longer follows them. Ask the collector whether to clear them, and clear them with `clear_catalog_prices` if so.",
        }
      : null,
  };
}

export const moveStampVariantOperation: Operation = {
  name: "move_stamp_variant",
  method: "POST",
  path: "/stamps/{stamp_id}/parent",
  description:
    "Move a stamp under another stamp of the same issue, so it becomes that stamp's variant, or bring a variant up to stand on its own at the top of its issue — the collector's own *Move under another stamp…*. Its own variants come with it. Its catalogue numbers, prices, size, copies and checklist places stay as they are; a stamp arriving with no subtype takes the collection's default, and it goes at the end of its new siblings. A parent from another issue, or one of the stamp's own variants, is refused. Nothing is ever moved between issues.",
  writes: true,
  parameters: [
    STAMP_ID_PARAMETER,
    {
      name: "parent",
      in: "body",
      type: "string",
      required: false,
      description: "The stamp to move it under — an id, a short number (`st 123`) or a catalogue number naming one stamp (`Mi 240`). Send this or `top_level`, not both.",
    },
    {
      name: "top_level",
      in: "body",
      type: "boolean",
      required: false,
      description: "`true` brings the stamp up to stand on its own, under no other stamp. Send this or `parent`, not both.",
    },
    {
      name: "issue_id",
      in: "body",
      type: "string",
      required: false,
      description: "The issue whose tree the move is made in. Needed only when the stamp and its new parent are both filed under more than one.",
    },
  ],
  result: {
    kind: "object",
    description:
      "`stamp`, the stamp moved; `from` and `to`, the parent it had and the one it has now (null for the top level); `moved`, false when it was already there; `issueId`; and the stamp's `path` in the app. `ownPricesKept` is null unless the stamp was the new parent's first variant while that parent carried catalogue prices of its own: then it gives their `priceCount` and `editions`, which were left in place and now override the value rolled up from the variants.",
  },
  handler: async (context, params) => moveStampVariantFromParams(context, params),
};

// ── Deleting ───────────────────────────────────────────────────────────────

async function loadVariantHolders(context: OperationContext, stampId: string): Promise<VariantHolders> {
  const { collectionId } = context;
  const [copies, offers, counts, variants] = await Promise.all([
    collectionDb(collectionId).item.findMany({
      where: {
        collectionId,
        OR: [{ stampId }, { stamps: { some: { stampId } } }, { candidates: { some: { stampId } } }],
      },
      select: { itemNo: true },
      orderBy: { itemNo: "asc" },
    }),
    collectionDb(collectionId).offer.findMany({
      where: { collectionId, listedVariants: { some: { OR: [{ stampId }, { variantStampId: stampId }] } } },
      select: { offerNo: true },
      orderBy: { offerNo: "asc" },
    }),
    collectionDb(collectionId).stamp.findUniqueOrThrow({
      where: { id: stampId },
      select: { _count: { select: { auctionLotLines: true, priceObservations: true, tradeLines: true } } },
    }),
    collectionDb(collectionId).stamp.findMany({
      where: { parentId: stampId, collectionId },
      select: { stampNo: true },
      orderBy: { stampNo: "asc" },
    }),
  ]);
  return {
    copyNos: copies.map((row) => row.itemNo),
    offerNos: offers.map((row) => row.offerNo),
    auctionLines: counts._count.auctionLotLines,
    priceObservations: counts._count.priceObservations,
    tradeLines: counts._count.tradeLines,
    variantNos: variants.map((row) => row.stampNo),
  };
}

export async function deleteStampVariantFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{
  deleted: AgentTreeStamp & { parent: AgentTreeStamp; issueIds: string[] };
  removedWithIt: { cataloguePrices: number; translations: number; checklistPlaces: number; photos: number };
}> {
  const stamp = await loadTreeStamp(context, await stampIdFromRef(context, requiredString(params, "stamp_id"), "stamp_id"));
  const labels = await loadStampLabels(context, [stamp.id, ...(stamp.parentId ? [stamp.parentId] : [])]);
  const named = treeStamp(labels, stamp.id);
  if (stamp.parentId === null) {
    throw invalidRequest(
      `${spoken(named)} is a base stamp, not a variant. Delete it with \`delete_stamp\`, which deletes a base stamp nothing names.`
    );
  }
  const message = variantHeldMessage(spoken(named), await loadVariantHolders(context, stamp.id));
  if (message) throw invalidRequest(message);

  const [cataloguePrices, counts] = await Promise.all([
    collectionDb(context.collectionId).stampCatalogPrice.count({ where: { stampId: stamp.id } }),
    collectionDb(context.collectionId).stamp.findUniqueOrThrow({
      where: { id: stamp.id },
      select: { _count: { select: { translations: true, checklistEntries: true, photos: true } } },
    }),
  ]);
  // `reparent` rather than `cascade`: with no variants under it the two delete the same one stamp,
  // and should a variant be added between the check above and this write, `reparent` moves it up
  // instead of deleting it.
  await deleteStamp(context.ownerId, context.collectionId, stamp.id, "reparent");
  return {
    deleted: {
      ...named,
      parent: treeStamp(labels, stamp.parentId),
      issueIds: stamp.issueMemberships.map((row) => row.issueId),
    },
    removedWithIt: {
      cataloguePrices,
      translations: counts._count.translations,
      checklistPlaces: counts._count.checklistEntries,
      photos: counts._count.photos,
    },
  };
}

export const deleteStampVariantOperation: Operation = {
  name: "delete_stamp_variant",
  method: "DELETE",
  path: "/stamps/{stamp_id}",
  description:
    "Delete a variant created by mistake. Only a variant — a stamp filed under another — is deleted, and only when nothing names it: a variant with copies, offers, auction lot lines, price observations, trade lines or variants of its own is refused with what holds it, for the collector to settle first. Its catalogue numbers, catalogue prices, translations, checklist places and photos go with it. A base stamp is deleted with `delete_stamp`, an empty issue with `delete_issue`.",
  writes: true,
  parameters: [STAMP_ID_PARAMETER],
  result: {
    kind: "object",
    description:
      "`deleted`, the variant as it was — its id, short number, name, catalogue numbers, the `parent` it was filed under and its `issueIds` — and `removedWithIt`, how many catalogue prices, translations, checklist places and photos went with it.",
  },
  handler: async (context, params) => deleteStampVariantFromParams(context, params),
};

// ── Deleting a base stamp (#2171) ──────────────────────────────────────────

export async function deleteStampFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{
  deleted: AgentTreeStamp & { issueIds: string[] };
  checklistsLeft: { checklistId: string; name: string; issueId: string | null }[];
  removedWithIt: { cataloguePrices: number; translations: number; checklistPlaces: number; photos: number };
}> {
  const stamp = await loadTreeStamp(context, await stampIdFromRef(context, requiredString(params, "stamp_id"), "stamp_id"));
  const labels = await loadStampLabels(context, [stamp.id]);
  const named = treeStamp(labels, stamp.id);
  if (stamp.parentId !== null) {
    throw invalidRequest(`${spoken(named)} is a variant, filed under another stamp. Delete it with \`delete_stamp_variant\`.`);
  }
  // Its own variants are on the list: a base stamp is deleted only when it stands alone.
  const message = baseStampHeldMessage(spoken(named), await loadVariantHolders(context, stamp.id));
  if (message) throw invalidRequest(message);

  const [cataloguePrices, counts, places] = await Promise.all([
    collectionDb(context.collectionId).stampCatalogPrice.count({ where: { stampId: stamp.id } }),
    collectionDb(context.collectionId).stamp.findUniqueOrThrow({
      where: { id: stamp.id },
      select: { _count: { select: { translations: true, checklistEntries: true, photos: true } } },
    }),
    collectionDb(context.collectionId).checklistStamp.findMany({
      where: { stampId: stamp.id },
      select: { checklist: { select: { id: true, name: true, issueId: true } } },
      orderBy: { checklist: { name: "asc" } },
    }),
  ]);
  // `reparent`, as for a variant: with no variants under it, it deletes this one stamp, and a
  // variant added between the check above and this write is brought up rather than taken.
  await deleteStamp(context.ownerId, context.collectionId, stamp.id, "reparent");
  return {
    deleted: { ...named, issueIds: stamp.issueMemberships.map((row) => row.issueId) },
    checklistsLeft: places.map((place) => ({
      checklistId: place.checklist.id,
      name: place.checklist.name,
      issueId: place.checklist.issueId,
    })),
    removedWithIt: {
      cataloguePrices,
      translations: counts._count.translations,
      checklistPlaces: counts._count.checklistEntries,
      photos: counts._count.photos,
    },
  };
}

export const deleteStampOperation: Operation = {
  name: "delete_stamp",
  method: "DELETE",
  path: "/stamps/{stamp_id}/base",
  description:
    "Delete a base stamp — one filed under no other — created by mistake, and only when nothing names it: a stamp with copies, offers, auction lot lines, price observations, trade lines or variants of its own is refused with what holds it, for the collector to settle first. It leaves its issues and checklists; its catalogue numbers, catalogue prices, translations, photos, size and Colnect ID go with it. A variant is deleted with `delete_stamp_variant`, an empty issue with `delete_issue`.",
  writes: true,
  parameters: [STAMP_ID_PARAMETER],
  result: {
    kind: "object",
    description:
      "`deleted`, the stamp as it was — its id, short number, name, catalogue numbers and the `issueIds` it was filed under; `checklistsLeft`, each checklist it was on, by id, name and issue; and `removedWithIt`, how many catalogue prices, translations, checklist places and photos went with it.",
  },
  handler: async (context, params) => deleteStampFromParams(context, params),
};

// ── Taking back the stamps a file import created (#3111) ──────────────────

/**
 * Why the stamps a file import's row created may not be deleted by the import's revert, or null when
 * they may: each one still here is held on `delete_stamp`'s list — copies, offers, auction
 * lot lines, price observations, trade lines — and so is one with a variant the import did not
 * create. The owner's rule (2026-12-13, #3111): a revert deletes what the import created, never
 * anything that has since gained copies. The sentence names the first stamps held.
 */
export async function importedStampsHeldMessage(context: OperationContext, stampIds: readonly string[]): Promise<string | null> {
  const stamps = await collectionDb(context.collectionId).stamp.findMany({
    where: { id: { in: [...stampIds] }, collectionId: context.collectionId },
    select: { id: true, stampNo: true, parentId: true },
  });
  const createdNos = new Set(stamps.map((stamp) => stamp.stampNo));
  const labels = await loadStampLabels(context, stamps.map((stamp) => stamp.id));
  const messages: string[] = [];
  for (const stamp of stamps) {
    const holders = await loadVariantHolders(context, stamp.id);
    const own: VariantHolders = { ...holders, variantNos: holders.variantNos.filter((no) => !createdNos.has(no)) };
    const named = spoken(treeStamp(labels, stamp.id));
    const message = stamp.parentId === null ? baseStampHeldMessage(named, own) : variantHeldMessage(named, own);
    if (message) messages.push(message);
    if (messages.length === 3) break;
  }
  return messages.length > 0 ? messages.join(" ") : null;
}

/**
 * Whether a file import's revert may take back stamps a row added to what was already there — to an
 * issue, or as variants under a stamp (#3789): `gone` when none of them is left, `changed` when one is
 * no longer filed where the row filed it, and nowhere else, or has variants of its own, `refused` when
 * one is held ({@link importedStampsHeldMessage}), and `ready` otherwise. All of a row's stamps go or
 * none does.
 */
export async function checkImportedStampsRevert(
  context: OperationContext,
  stampIds: readonly string[],
  filed: { readonly issueId: string; readonly parentId: string | null }
): Promise<{ state: "gone" | "ready" } | { state: "changed" | "refused"; reason: string }> {
  const stamps = await collectionDb(context.collectionId).stamp.findMany({
    where: { id: { in: [...stampIds] }, collectionId: context.collectionId },
    select: {
      id: true,
      parentId: true,
      issueMemberships: { select: { issueId: true } },
      variants: { select: { id: true } },
    },
    orderBy: { stampNo: "asc" },
  });
  if (stamps.length === 0) return { state: "gone" };
  const named = async (stampId: string) => spoken(treeStamp(await loadStampLabels(context, [stampId]), stampId));
  const moved = stamps.find(
    (stamp) => stamp.parentId !== filed.parentId || stamp.issueMemberships.length !== 1 || stamp.issueMemberships[0].issueId !== filed.issueId
  );
  if (moved) {
    return {
      state: "changed",
      reason: `${await named(moved.id)} is no longer filed only where the import filed it, so the row was left alone with all its stamps.`,
    };
  }
  const grown = stamps.find((stamp) => stamp.variants.length > 0);
  if (grown) {
    return {
      state: "changed",
      reason: `${await named(grown.id)} has variants of its own now, so the row was left alone with all its stamps.`,
    };
  }
  const held = await importedStampsHeldMessage(context, stampIds);
  return held ? { state: "refused", reason: held } : { state: "ready" };
}

/**
 * Delete the stamps a file import's row created, for its revert (#3111) — the stamp delete dialog's
 * own write, as `delete_stamp` makes it, a variant before the stamp it is filed under, in one
 * transaction: all of them go or none does (#3789). The caller has checked
 * {@link importedStampsHeldMessage} first; a variant added between that check and this write is
 * brought up rather than taken, and a copy added then refuses the delete.
 */
export async function deleteImportedStamps(context: OperationContext, stampIds: readonly string[]): Promise<void> {
  const stamps = await collectionDb(context.collectionId).stamp.findMany({
    where: { id: { in: [...stampIds] }, collectionId: context.collectionId },
    select: { id: true, parentId: true },
  });
  const parentOf = new Map(stamps.map((stamp) => [stamp.id, stamp.parentId]));
  const depth = (id: string): number => {
    let level = 0;
    for (let parent = parentOf.get(id); parent && parentOf.has(parent); parent = parentOf.get(parent)) level += 1;
    return level;
  };
  const deepestFirst = [...stamps].sort((a, b) => depth(b.id) - depth(a.id));
  await deleteStampsWithoutCopies(context.ownerId, context.collectionId, deepestFirst.map((stamp) => stamp.id));
}

/** This module's operations, in the order the registry lists them (#3304). */
export const variantTreeOperations: readonly Operation[] = [
  moveStampVariantOperation,
  deleteStampVariantOperation,
  deleteStampOperation,
];
