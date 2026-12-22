import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { candidateIdsOf } from "../candidate-set-rules";
import { collidingItemIdsByOffer, type CollisionCopy, type OfferMemberCopy } from "../offer-collision-rules";
import { loadVariantChains } from "../checklist-variant-rollup";
import { type OfferState, isOfferState, LIVE_OFFER_STATES } from "../offer-rules";
import { makeOfferLabeller } from "../offer-labels";
import { offerDisplayLabel } from "../offer-set-rules";
import {
  listedVariantKey,
  loadOfferListedVariants,
  resolveListedStampIds,
  type ListingCatalogCopy,
} from "../listing-catalog-ids";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "../variant-classification";
import { usesPlatformCatalogue } from "../platform-modules";
import { OFFER_SETS_ORDER_BY, OFFER_SETS_SELECT } from "./set-rows";

// The non-blocking collision warnings: live offers that already list one of the copies being added
// (ADR-0013), and live offers that would list the same stamps in the same conditions twice (#513,
// #732, #1347). Split out of `offers.ts` (#3301, #3303).

// ── Collision lookup (non-blocking warning) ─────────────────────────────────

export interface OfferCollision {
  offerId: string;
  /** What to call the offer the warning is about: the stored listing title, else the label derived
   * from its sets (`offerDisplayLabel`). One string, because the warning is a sentence naming the
   * listings inline rather than a row with two lines to give them — so it makes the fallback rather
   * than handing both fields over. It read the derived label alone until #1024, which is how the
   * selection bar's *Add to #3008 instead* could name a listing by its title while this warning
   * named the same listing by its contents. */
  offerLabel: string;
  platformName: string;
  /** How many of the candidate copies this active offer also lists. */
  sharedCount: number;
}

/**
 * **Live** offers on the same platform whose sets already list one of `itemIds` (ADR-0013 —
 * you normally keep at most one active listing of a copy per platform). Live is `active` or
 * `pending` (#1778): a listing waiting for approval goes up the moment it is approved. A *warning*
 * the compose dialog surfaces; nothing is blocked. `excludeOfferId` skips the offer being composed.
 */
export async function findOfferCollisions(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  platformId: string,
  excludeOfferId?: string
): Promise<OfferCollision[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const targets = new Set(itemIds);
  if (targets.size === 0) return [];

  const offers = await collectionDb(collectionId).offer.findMany({
    where: {
      collectionId,
      platformId,
      state: { in: [...LIVE_OFFER_STATES] },
      ...(excludeOfferId ? { id: { not: excludeOfferId } } : {}),
      sets: { some: { items: { some: { itemId: { in: itemIds } } } } },
    },
    select: {
      id: true,
      // The stored listing title (#1024) — one scalar on a row this read already loads, so the
      // warning names a listing the way every other offer surface names it.
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });

  const labeller = await makeOfferLabeller(collectionId);
  const collisions: OfferCollision[] = [];
  for (const offer of offers) {
    const items = new Set(offer.sets.flatMap((s) => s.items.map((li) => li.itemId)));
    const shared = [...targets].filter((id) => items.has(id)).length;
    if (shared > 0) {
      collisions.push({
        offerId: offer.id,
        offerLabel: offerDisplayLabel(offer.name, offer.sets, labeller),
        platformName: offer.platform.name,
        sharedCount: shared,
      });
    }
  }
  return collisions;
}

// ── Stamp × condition collisions (#513) ─────────────────────────────────────

/** A live offer holding a set of exactly the same stamps in exactly the same conditions as the
 * copies being added (#732) — the marketplace entry a second of these copies would duplicate. The
 * copies it accounts for are the *different* ones, since one it already holds is
 * `containsItemIds`' fact. */
export interface StampConditionCollision {
  offerId: string;
  offerNo: number;
  offerLabel: string;
  platformId: string;
  platformName: string;
  state: OfferState;
  /** Which of the candidate copies this offer would duplicate — the whole selection, bar the copies
   * this offer is already the home of. */
  itemIds: string[];
}

/** The offer states a collision is reported against (#513) — every *live* one, so a duplicate is
 * caught while both listings are still drafts rather than after one is posted. */
export const COLLIDING_STATES = ["preparing", "ready", "pending", "active", "paused"] as const;

/**
 * What a collision read needs of a copy to say what it will be **listed as** (#1347): the axes the
 * listing's own resolution is made at, and whether the stamp is an unmatched umbrella at all.
 */
const COLLISION_COPY_SELECT = {
  id: true,
  stampId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  // Whether the copy is its umbrella's main type (#2873), which makes it no unmatched umbrella.
  asMainType: true,
  stamp: {
    select: { colnectId: true, canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } },
  },
  candidates: { select: { stampId: true } },
} as const;

type CollisionCopyRow = Prisma.ItemGetPayload<{ select: typeof COLLISION_COPY_SELECT }>;

/** One copy as the listing's resolution takes it, under the caller's own `key`. */
function collisionListingCopy(
  key: string,
  row: CollisionCopyRow,
  listedAsStampId: string | null
): ListingCatalogCopy {
  return {
    itemId: key,
    stampId: row.stampId,
    conditionId: row.conditionId,
    certificateStatusId: row.certificateStatusId,
    formatId: row.formatId,
    unknownVariant: isUnknownVariantCopy(row.stamp, row.asMainType),
    ownCatalogItemId: row.stamp.colnectId?.trim() || null,
    candidateStampIds: candidateIdsOf(row),
    listedAsStampId,
  };
}

/**
 * The copies being added, each carrying the stamp a **new** listing of it would stand under (#1347) —
 * the derivation, no offer's choice, since the offer these copies would create does not exist yet.
 * The candidate side of every collision read, the offer generator's included.
 */
export async function loadCollisionCandidates(
  collectionId: string,
  itemIds: readonly string[]
): Promise<CollisionCopy[]> {
  if (itemIds.length === 0) return [];
  const rows = await collectionDb(collectionId).item.findMany({
    where: { collectionId, id: { in: [...new Set(itemIds)] } },
    select: COLLISION_COPY_SELECT,
  });
  const listed = await resolveListedStampIds(
    collectionId,
    rows.map((row) => collisionListingCopy(row.id, row, null))
  );
  return rows.map((row) => ({
    itemId: row.id,
    stampId: row.stampId,
    conditionId: row.conditionId,
    listedStampId: listed.get(row.id) ?? row.stampId,
  }));
}

/** Every stamp a candidate is recorded on **or** listed under — what {@link loadCollisionMembers}
 *  starts its reach from. */
export function collisionStampIds(candidates: readonly CollisionCopy[]): string[] {
  return [...new Set(candidates.flatMap((c) => [c.stampId, c.listedStampId ?? c.stampId]))];
}

/**
 * The raw read behind every stamp × condition warning: which live offers duplicate which of
 * `itemIds`, keyed by offer id. Shared by {@link findStampConditionCollisions} and
 * {@link listComposeTargets} so the picker's note and the selection bar's chip cannot disagree.
 *
 * Two queries, because the rule compares **whole compositions** (#732) and not single copies: the
 * first narrows to the sets holding one of the candidates' stamps, the second loads every copy in
 * those sets. Reading only the members that share a stamp with the selection — which is what one
 * query gives — would show a listed series 1–3 as `{2}` and match it against a `{2}` selection,
 * reporting exactly the collision the rule exists to stop reporting. The comparison itself is
 * {@link collidingItemIdsByOffer}, which is where the key lives.
 */
export async function collidingItemIds(
  collectionId: string,
  itemIds: string[],
  opts: { platformId?: string; excludeOfferId?: string } = {}
): Promise<Map<string, string[]>> {
  const candidates = await loadCollisionCandidates(collectionId, itemIds);
  if (candidates.length === 0) return new Map();

  const members = await loadCollisionMembers(collectionId, collisionStampIds(candidates), opts);
  if (members.length === 0) return new Map();

  return collidingItemIdsByOffer(candidates, members);
}

/**
 * The members {@link collidingItemIdsByOffer} compares a composition against: **every** copy of every
 * set of a live offer that holds one of `stampIds` (#732 — a set is compared whole, never through the
 * members it happens to share). Exported for the offer generator (#1287), which asks the same question
 * of hundreds of compositions at once and must ask it of the same members.
 *
 * `stampIds` are the stamps the candidates are recorded on and listed under
 * ({@link collisionStampIds}), and the reach is widened **up each one's variant chain** (#1347): on a
 * platform that lists an umbrella under its cheapest variant, a set holding the umbrella `523` is the
 * listing of `523I` whenever that is what it resolves to, so a `523I` candidate has to reach it. Each
 * member of an offer on such a platform then carries the stamp **its own offer** lists it under —
 * the derivation, or the variant chosen on that offer by hand — so the comparison reads exactly what
 * each listing would.
 */
export async function loadCollisionMembers(
  collectionId: string,
  stampIds: readonly string[],
  opts: { platformId?: string; excludeOfferId?: string } = {}
): Promise<OfferMemberCopy[]> {
  if (stampIds.length === 0) return [];
  const chains = await loadVariantChains(collectionId, stampIds);
  const reach = [...new Set([...chains.values()].flat())];
  const candidateSets = await collectionDb(collectionId).offerSetItem.findMany({
    where: {
      item: { stampId: { in: reach } },
      offerSet: {
        offer: {
          collectionId,
          state: { in: [...COLLIDING_STATES] },
          ...(opts.platformId ? { platformId: opts.platformId } : {}),
          ...(opts.excludeOfferId ? { id: { not: opts.excludeOfferId } } : {}),
        },
      },
    },
    select: { offerSetId: true },
    distinct: ["offerSetId"],
  });
  if (candidateSets.length === 0) return [];

  const memberships = await collectionDb(collectionId).offerSetItem.findMany({
    where: { offerSetId: { in: candidateSets.map((s) => s.offerSetId) } },
    select: {
      itemId: true,
      offerSetId: true,
      offerSet: { select: { offerId: true, offer: { select: { platform: { select: { platformModule: true } } } } } },
      item: { select: COLLISION_COPY_SELECT },
    },
  });

  // Only an offer on a platform that lists umbrellas as a variant is compared by listed stamps, and
  // only its members are resolved — through its own choices, one query for all of them.
  const resolving = memberships.filter((m) => usesPlatformCatalogue(m.offerSet.offer.platform.platformModule));
  const memberKey = (m: (typeof memberships)[number]) => `${m.offerSetId}|${m.itemId}`;
  const chosen = await loadOfferListedVariants(collectionId, resolving.map((m) => m.offerSet.offerId));
  const listed = await resolveListedStampIds(
    collectionId,
    resolving.map((m) =>
      collisionListingCopy(
        memberKey(m),
        m.item,
        chosen.get(listedVariantKey(m.offerSet.offerId, m.item.stampId, m.item.conditionId)) ?? null
      )
    )
  );

  return memberships.map((m) => ({
    offerId: m.offerSet.offerId,
    offerSetId: m.offerSetId,
    itemId: m.itemId,
    stampId: m.item.stampId,
    conditionId: m.item.conditionId,
    listedStampId: listed.get(memberKey(m)) ?? m.item.stampId,
    listsResolved: usesPlatformCatalogue(m.offerSet.offer.platform.platformModule),
  }));
}

/**
 * Live offers that would end up listing the **same thing** twice (#513, narrowed by #732) — an
 * offer already holding a set of exactly these stamps in exactly these conditions, which is the
 * entry Colnect refuses a second of. Selecting one stamp out of a listed series is not that and
 * reports nothing. A **warning**: nothing is blocked, and a collector listing deliberately on two
 * platforms passes `platformId` to ask about only the one that matters.
 */
export async function findStampConditionCollisions(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  opts: { platformId?: string; excludeOfferId?: string } = {}
): Promise<StampConditionCollision[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const byOffer = await collidingItemIds(collectionId, itemIds, opts);
  if (byOffer.size === 0) return [];

  const rows = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: [...byOffer.keys()] }, collectionId },
    select: {
      id: true,
      offerNo: true,
      name: true,
      platformId: true,
      state: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labeller = rows.some((r) => !r.name) ? await makeOfferLabeller(collectionId) : null;

  return rows
    .map((r) => ({
      offerId: r.id,
      offerNo: r.offerNo,
      offerLabel: offerDisplayLabel(r.name, r.sets, labeller),
      platformId: r.platformId,
      platformName: r.platform.name,
      state: (isOfferState(r.state) ? r.state : "active") as OfferState,
      itemIds: byOffer.get(r.id) ?? [],
    }))
    .sort((a, b) => b.itemIds.length - a.itemIds.length || a.offerNo - b.offerNo);
}

/** Another live offer on the same platform that one of this offer's sets would share a marketplace
 *  entry with (#1347) — the pair the collision warnings exist to stop, found after the fact. */
export interface OfferListingDuplicate {
  offerId: string;
  offerNo: number;
  offerLabel: string;
  state: OfferState;
}

/**
 * The live offers that already list what this one lists (#1347): on the same platform, a set of
 * exactly the same stamps in exactly the same conditions — read by what each will be **listed as**,
 * so a `523` offer resolving to `523I` finds the `523I` offer beside it.
 *
 * #732's rule asked from the other end. The warnings catch a duplicate while copies are being added;
 * this finds the pairs made before the check could see them — umbrellas that only coincide once
 * resolved (#616), and any pair created despite the warning — so they can be merged. One rule for
 * both, {@link collidingItemIdsByOffer} over {@link loadCollisionMembers}, each set of this offer
 * standing as the candidate and resolved through **this offer's** own choices, which is how it will
 * be listed. A copy both offers hold is #167's fact and is not reported here, the picker's rule.
 * Nothing for an offer that is no longer live: a closed listing duplicates nothing.
 */
export async function findOfferListingDuplicates(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferListingDuplicate[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const offer = await collectionDb(collectionId).offer.findFirst({
    where: { id: offerId, collectionId, state: { in: [...COLLIDING_STATES] } },
    select: {
      platformId: true,
      platform: { select: { platformModule: true } },
      sets: { select: { id: true, items: { select: { item: { select: COLLISION_COPY_SELECT } } } } },
    },
  });
  if (!offer) return [];
  const rows = offer.sets.flatMap((set) => set.items.map(({ item }) => item));
  if (rows.length === 0) return [];

  // What this offer lists each copy as — its own choices included, since that is the listing.
  let listed = new Map<string, string>();
  if (usesPlatformCatalogue(offer.platform.platformModule)) {
    const chosen = await loadOfferListedVariants(collectionId, [offerId]);
    listed = await resolveListedStampIds(
      collectionId,
      rows.map((row) =>
        collisionListingCopy(
          row.id,
          row,
          chosen.get(listedVariantKey(offerId, row.stampId, row.conditionId)) ?? null
        )
      )
    );
  }
  const candidateOf = (row: CollisionCopyRow): CollisionCopy => ({
    itemId: row.id,
    stampId: row.stampId,
    conditionId: row.conditionId,
    listedStampId: listed.get(row.id) ?? row.stampId,
  });

  const members = await loadCollisionMembers(collectionId, collisionStampIds(rows.map(candidateOf)), {
    platformId: offer.platformId,
    excludeOfferId: offerId,
  });
  if (members.length === 0) return [];
  // Each set is its own composition on the marketplace (#732), so each is asked in turn.
  const duplicateIds = new Set(
    offer.sets.flatMap((set) => [
      ...collidingItemIdsByOffer(
        set.items.map(({ item }) => candidateOf(item)),
        members
      ).keys(),
    ])
  );
  if (duplicateIds.size === 0) return [];

  const others = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: [...duplicateIds] }, collectionId },
    select: {
      id: true,
      offerNo: true,
      name: true,
      state: true,
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
    orderBy: { offerNo: "asc" },
  });
  const labeller = others.some((r) => !r.name) ? await makeOfferLabeller(collectionId) : null;
  return others.map((r) => ({
    offerId: r.id,
    offerNo: r.offerNo,
    offerLabel: offerDisplayLabel(r.name, r.sets, labeller),
    state: (isOfferState(r.state) ? r.state : "active") as OfferState,
  }));
}
