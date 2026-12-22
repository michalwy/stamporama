import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "../db-handles";
import { candidateIdsOf } from "../candidate-set-rules";
import { copiesWithoutCataloguePrice } from "../copy-estimates";
import type { OfferState } from "../offer-rules";
import { makeOfferLabeller, STAMP_LABEL_SELECT, type OfferLabeller } from "../offer-labels";
import {
  listedVariantKey,
  loadOfferListedVariants,
  resolveListingCatalogItemIds,
  type ResolvedCatalogItemId,
} from "../listing-catalog-ids";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "../variant-classification";
import {
  colnectIdSharedBlocker,
  evaluateListingPreconditions,
  type ListingBlocker,
  type ListingMode,
} from "../listing-preconditions";
import type { ColnectEntryPeer } from "../colnect-offer-collisions";
import { catalogueMarket } from "../platform-module-registry";
import {
  COLNECT_PLATFORM_MODULE,
  hasListingModule,
  usesPlatformCatalogue,
  usesPlatformConditions,
} from "../platform-modules";
import {
  evaluateCoverReadiness,
  evaluatePhotoReadiness,
  evaluatePublishPhotoHold,
  type CoverReadinessBlocker,
  type PhotoReadinessBlocker,
  type ReadyBlocker,
} from "../offer-photo-readiness";
import { evaluateListingTextLimits } from "../listing-text-limits";
import {
  readOfferPhotoReadiness,
  type OfferPhotoReadiness,
  type OfferPhotoCoverState,
  type OfferPhotoGenerationStatus,
} from "../offer-photo-generation";
import type { OfferAreaYear } from "../listing-groups";
import { OFFER_SETS_ORDER_BY, orderedItems } from "./set-rows";

// What stands between an offer and Ready, read: the listing preconditions of its sets (#406, #616),
// the offers already holding its Colnect entry (#3055), and the photo half of the gate (#311, #2114).
// One read for the Prepare rows, the bulk listing workspace, the offer's own screen and the move to
// Ready itself. Split out of `offers.ts` (#3301).

/** The offer's sets as the workspace reads them: the label select every offer list uses, plus each
 * copy's area links and issued year for the area/year grouping, and the two values the listing
 * preconditions are judged on (#406) — the stamp's Colnect item-ID and the copy's condition. */
export const LISTING_SETS_SELECT = {
  id: true,
  title: true,
  // Whose offer the set belongs to, for the **hand-picked listing variant** an offer may record
  // (`OfferListedVariant`): the derivation is asked over as many offers' sets as the caller holds at
  // once, so each set has to say which offer's choices apply to it.
  offerId: true,
  items: {
    select: {
      itemId: true,
      sortOrder: true,
      item: {
        select: {
          stampId: true,
          conditionId: true,
          // The rest of the valuation key (#616): an unknown-variant umbrella is listed under the
          // variant that is cheapest at *this* copy's condition, certificate and format.
          certificateStatusId: true,
          formatId: true,
          // The abbreviation rides along for the Items card's condition chip: the chip resolves its
          // colour from the dictionary but is handed its own text, and a row says it in the short
          // form the rest of the app's row chips use.
          condition: { select: { name: true, abbreviation: true } },
          // Whether the copy is its umbrella's main type (#2873), which takes the derivation away.
          asMainType: true,
          stamp: {
            select: {
              // The label select already carries the area links the grouping needs (#379).
              ...STAMP_LABEL_SELECT.stamp.select,
              issuedYear: true,
              issueFormatId: true,
              colnectId: true,
              // Whether the stamp is an umbrella at all, which is what makes the derivation apply.
              canBeMainType: true,
              variants: { select: VARIANT_FLAG_SELECT },
            },
          },
          // …or whether the copy is one of several candidates (#1651), which always does.
          candidates: { select: { stampId: true } },
          // Every stamp the copy carries, for the issue-format filter (#2440): a several-stamp piece
          // matches on any of them. An ordinary copy has its one entry.
          stamps: { select: { stamp: { select: { issueFormatId: true } } } },
        },
      },
    },
  },
  saleLines: { select: { id: true }, take: 1 },
} as const;

/** One of the batch's sets, exactly as {@link LISTING_SETS_SELECT} returns it. */
export type ListingSetRow = Prisma.OfferSetGetPayload<{ select: typeof LISTING_SETS_SELECT }>;

/**
 * Which catalogue entry each of these copies is listed under (#616) — the stamp's own item-ID where
 * it has one, and otherwise, for an unknown-variant umbrella, the **cheapest variant's**, derived by
 * the same rule that values the copy.
 *
 * Asked over as many sets as the caller holds at once, so a posting session's whole batch is one
 * derivation rather than forty; the workspace passes every offer's sets in, an offer's own screen
 * its own. It is only *derived* where the module lists against a catalogue of its own (#493) — a
 * platform filed by category has no entry for a variant to be an entry of, and the flag being false
 * is what keeps the read from happening at all.
 *
 * `derive` overrides that judgement for the one caller whose question is not about listing: an
 * offer's own screen draws the item list on **every** platform now (#669), and a row there stands
 * under a variant for the same reason it does on a Colnect offer — the Colnect entry is the stamp's,
 * not the marketplace's. Left to the module, an Allegro offer's umbrella rows would carry a
 * **Listed as…** button whose choice the derivation then ignored.
 */
export async function resolveSetCatalogItemIds(
  collectionId: string,
  sets: readonly ListingSetRow[],
  platformModule: string | null,
  labeller: OfferLabeller,
  derive?: boolean
): Promise<Map<string, ResolvedCatalogItemId>> {
  const catalogued = derive ?? usesPlatformCatalogue(platformModule);
  // What the offers themselves say to list under, where the collector has said anything. One query
  // for the whole batch, and none at all for a platform listing against no catalogue — a choice
  // about a catalogue entry has nothing to say where there is no catalogue.
  const [chosen, unpriced] = await Promise.all([
    catalogued ? loadOfferListedVariants(collectionId, sets.map((set) => set.offerId)) : new Map<string, string>(),
    // Copies with no catalogue price (#3052), which the ready gate refuses on — read with the ids,
    // so every surface judging the gate has them without a read of its own.
    copiesWithoutCataloguePrice(
      collectionId,
      sets.flatMap((set) => set.items.map(({ itemId }) => itemId))
    ),
  ]);
  const resolved = await resolveListingCatalogItemIds(
    collectionId,
    sets.flatMap((set) =>
      set.items.map(({ itemId, item }) => ({
        itemId,
        stampId: item.stampId,
        conditionId: item.conditionId,
        certificateStatusId: item.certificateStatusId,
        formatId: item.formatId,
        unknownVariant: catalogued && isUnknownVariantCopy(item.stamp, item.asMainType),
        ownCatalogItemId: item.stamp.colnectId?.trim() || null,
        candidateStampIds: candidateIdsOf(item),
        listedAsStampId:
          chosen.get(listedVariantKey(set.offerId, item.stampId, item.conditionId)) ?? null,
      }))
    ),
    labeller,
    // A parent item (#3053) is a Colnect entry, read where the platform lists against a catalogue.
    { parentItems: catalogued }
  );
  for (const itemId of unpriced) {
    const entry = resolved.get(itemId);
    if (entry) entry.noCataloguePrice = true;
  }
  return resolved;
}

/**
 * The listing preconditions for one offer of the batch (#406), or **nothing** where the platform has
 * no Assistant module that can list (#471).
 *
 * Silence rather than the `no-platform-module` blocker the evaluator would return: that is a fact
 * about the platform, not something to fix on the offer, and a *Can't list* chip on every card of
 * every Delcampe batch is exactly the noise this check exists to avoid. The listing-kit endpoint
 * still refuses such a platform (#405) — a caller that asked for a posting payload asked for
 * something impossible, which is a different question from what the collector should go and fix.
 *
 * The state is the caller's, not a constant: the workspace only ever reads `ready` offers, while an
 * offer's own screen (#414) evaluates whatever it is looking at — where `not-ready` returning alone
 * is the honest answer, and the surface simply does not offer the button.
 */
export function listingBlockersFor(
  sets: readonly ListingSetRow[],
  platformModule: string | null,
  labeller: OfferLabeller,
  conditionMap: Map<string, string>,
  /** What each copy is listed under (#616), from {@link resolveSetCatalogItemIds}. Required rather
   *  than defaulted: a caller that forgot it would report every umbrella as unmatched, which is the
   *  refusal this derivation exists to lift. */
  catalogIds: Map<string, ResolvedCatalogItemId>,
  state: OfferState,
  /** Which act is being judged (#462) — posting this offer, or re-filling the listing it is already
   *  live as. Only the leading state check differs; everything about the goods is asked either way. */
  mode: ListingMode = "create",
  listingUrl: string | null = null
): ListingBlocker[] {
  if (!hasListingModule(platformModule)) return [];
  return evaluateListingPreconditions({
    platformModule,
    state,
    mode,
    listingUrl,
    sets: sets.map((set) => ({
      setId: set.id,
      label: labeller.set(set),
      copies: orderedItems(set.items).map(({ itemId, item }) => ({
        itemId,
        label: labeller.copy(item.stamp),
        stampId: item.stampId,
        catalogItemId: catalogIds.get(itemId)?.catalogItemId ?? null,
        // Which of the two catalogue gaps left it null (#617), from the same resolution.
        catalogRollup: catalogIds.get(itemId)?.gap ?? null,
        noCataloguePrice: catalogIds.get(itemId)?.noCataloguePrice ?? false,
        conditionId: item.conditionId,
        conditionName: item.condition?.name ?? null,
        // The rest of the valuation key (#616), carried so a blocker raised on this copy can open
        // the price grid at the very axes it was raised on (#633).
        certificateStatusId: item.certificateStatusId,
        formatId: item.formatId,
        platformCondition: item.conditionId ? (conditionMap.get(item.conditionId) ?? null) : null,
      })),
    })),
  });
}

/** The states in which a Colnect offer holds or heads for an entry on Colnect (#3055). */
const COLNECT_ENTRY_STATES: OfferState[] = ["preparing", "ready", "pending", "active"];

/**
 * For every Colnect offer of the collection not yet on Colnect, the offer that already holds one of
 * its entries — same item, same condition (#3055, `colnect-offer-collisions.ts`).
 *
 * The question is across offers, so it reads them all: every Colnect offer preparing, ready or on
 * Colnect, resolved by the listing's own resolution so the blocker and the listing cannot disagree
 * about what an offer is listed as. One read, asked once per screen or transition.
 */
export async function loadColnectEntryPeers(
  collectionId: string,
  /** Only the offers holding a copy of one of these stamps — {@link loadColnectEntryPeersOf}'s
   *  narrowing. Absent: every Colnect offer in those states (the Listing screen's one read). */
  stampIds?: readonly string[]
): Promise<Map<string, ColnectEntryPeer[]>> {
  const offers = await collectionDb(collectionId).offer.findMany({
    where: {
      collectionId,
      state: { in: COLNECT_ENTRY_STATES },
      platform: { platformModule: COLNECT_PLATFORM_MODULE },
      ...(stampIds
        ? { sets: { some: { items: { some: { item: { stampId: { in: [...stampIds] } } } } } } }
        : {}),
    },
    select: {
      id: true,
      offerNo: true,
      state: true,
      createdAt: true,
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  if (offers.length < 2) return new Map();
  const catalogue = await catalogueMarket();
  const [labeller, conditionMap] = await Promise.all([
    makeOfferLabeller(collectionId),
    catalogue.loadConditionMap(collectionId),
  ]);
  const catalogIds = await resolveSetCatalogItemIds(
    collectionId,
    offers.flatMap((o) => o.sets),
    COLNECT_PLATFORM_MODULE,
    labeller
  );
  return catalogue.entryPeers(
    offers.map((o) => ({
      offerId: o.id,
      offerNo: o.offerNo,
      state: o.state,
      createdAt: o.createdAt,
      sets: o.sets.map((set) => ({
        copies: set.items.map(({ itemId, item }) => ({
          catalogItemId: catalogIds.get(itemId)?.catalogItemId ?? null,
          platformCondition: item.conditionId ? (conditionMap.get(item.conditionId) ?? null) : null,
          conditionId: item.conditionId,
        })),
      })),
    }))
  );
}

/**
 * The one offer's answer of {@link loadColnectEntryPeers}, read over the offers that could collide
 * with it only (#3058): an offer's screen, its ready gate and its kit asked about every Colnect offer
 * in the collection, which made each save in its Items window wait for hundreds of resolutions.
 *
 * Two offers can only head for the same Colnect item through stamps of one **tree**: a copy resolves
 * to its own stamp's item, a flagged ancestor's (#3053), or a variant of its umbrella (#616/#1651). So
 * the offers read are those holding a copy of any stamp in the trees this offer's stamps — and its
 * copies' candidates — belong to.
 */
export async function loadColnectEntryPeersOf(
  collectionId: string,
  offerId: string
): Promise<ColnectEntryPeer[]> {
  const copies = await collectionDb(collectionId).offerSetItem.findMany({
    where: { offerSet: { offerId } },
    select: { item: { select: { stampId: true, candidates: { select: { stampId: true } } } } },
  });
  const own = [
    ...new Set(copies.flatMap(({ item }) => [item.stampId, ...item.candidates.map((c) => c.stampId)])),
  ];
  if (own.length === 0) return [];
  const family = await stampTreeIds(collectionId, own);
  return (await loadColnectEntryPeers(collectionId, family)).get(offerId) ?? [];
}

/** Past this many stamps the narrowing's own `IN` list stops paying for itself. */
const ENTRY_PEER_FAMILY_LIMIT = 5000;

/**
 * {@link loadColnectEntryPeers} for the offers these sets belong to, read over the offers that could
 * collide with them only (#3397) — {@link loadColnectEntryPeersOf}'s narrowing, for a page of Listing
 * rows. The Listing screen asked about **every** Colnect offer in the collection for each page it
 * read, the live ones included, so every request grew with the number of offers already listed: a
 * few thousand offers read with their sets, and resolved, to say which of twenty-five rows share an
 * entry. The answer for these offers is the same; offers outside their stamps' trees are not in it.
 */
export async function loadColnectEntryPeersForSets(
  collectionId: string,
  sets: readonly ListingSetRow[]
): Promise<Map<string, ColnectEntryPeer[]>> {
  const own = [
    ...new Set(
      sets.flatMap((set) => set.items.flatMap(({ item }) => [item.stampId, ...item.candidates.map((c) => c.stampId)]))
    ),
  ];
  if (own.length === 0) return new Map();
  const family = await stampTreeIds(collectionId, own);
  return loadColnectEntryPeers(collectionId, family.length > ENTRY_PEER_FAMILY_LIMIT ? undefined : family);
}

/** {@link loadColnectEntryPeersOf} as the map `colnectSharedBlockers` reads. */
export async function peersMapOf(collectionId: string, offerId: string): Promise<Map<string, ColnectEntryPeer[]>> {
  return new Map([[offerId, await loadColnectEntryPeersOf(collectionId, offerId)]]);
}

/** Every stamp in the trees the given stamps belong to: up to each root, then all the way down. */
async function stampTreeIds(collectionId: string, stampIds: readonly string[]): Promise<string[]> {
  const seen = new Set(stampIds);
  const roots = new Set<string>();
  let frontier = [...stampIds];
  for (let depth = 0; frontier.length > 0 && depth < 32; depth++) {
    const rows = await collectionDb(collectionId).stamp.findMany({
      where: { id: { in: frontier }, collectionId },
      select: { id: true, parentId: true },
    });
    frontier = [];
    for (const row of rows) {
      if (row.parentId === null) roots.add(row.id);
      else if (!seen.has(row.parentId)) {
        seen.add(row.parentId);
        frontier.push(row.parentId);
      }
    }
  }
  const tree = new Set(roots);
  frontier = [...roots];
  for (let depth = 0; frontier.length > 0 && depth < 32; depth++) {
    const kids = await collectionDb(collectionId).stamp.findMany({
      where: { parentId: { in: frontier }, collectionId },
      select: { id: true },
    });
    frontier = kids.map((k) => k.id).filter((id) => !tree.has(id));
    for (const id of frontier) tree.add(id);
  }
  for (const id of seen) tree.add(id);
  return [...tree];
}

/** The *Same Colnect ID · N offers* blocker for one offer, or none (#3055/#3073) — only on a Colnect
 *  offer, and only where {@link loadColnectEntryPeers} found others on its entry. */
export function colnectSharedBlockers(
  peers: ReadonlyMap<string, readonly ColnectEntryPeer[]>,
  offerId: string,
  platformModule: string | null
): ListingBlocker[] {
  if (platformModule !== COLNECT_PLATFORM_MODULE) return [];
  const mine = peers.get(offerId) ?? [];
  return mine.length > 0 ? [colnectIdSharedBlocker(mine)] : [];
}

/**
 * Everything that stands between one offer and **`ready`** — the state it is about to reach (#418),
 * never the one it is in: the Assistant's listing preconditions (#406) and its listing photos.
 *
 * The gate sits on `preparing → ready` and nowhere else in the lifecycle, because that transition is
 * what the collector means by "this listing is assembled": a fault caught here is fixed while the
 * offer is still being put together, rather than surfacing in the bulk listing workspace at the
 * moment there are thirty of them to post. Later transitions are deliberately left open — an offer
 * already live is a listing that exists, and refusing to pause or withdraw it over a mapping gap or
 * a stale collage would trap the collector.
 *
 * The preconditions are empty for a platform naming no Assistant module, exactly as
 * {@link listingBlockersFor} is: these are one module's rules, and a marketplace listed by hand has
 * nothing to fail. That is also why the condition map is not read for one. The **photo** check has no
 * such exemption — every marketplace is posted with images — but it only applies where there is
 * something to render at all; see {@link evaluatePhotoReadiness}.
 */
export async function readReadyBlockers(collectionId: string, offerId: string): Promise<ReadyBlocker[]> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      name: true,
      description: true,
      privateNote: true,
      platform: {
        select: {
          platformModule: true,
          maxTitleLength: true,
          maxDescriptionLength: true,
          maxPrivateNoteLength: true,
        },
      },
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  if (!offer) return [];
  const platformModule = offer.platform.platformModule;
  // The platform's text caps (#636), read live from the contact rather than from anything seeded on
  // the offer (#310) — so a cap tightened in Settings is asked of this transition immediately.
  const textBlockers = evaluateListingTextLimits(offer, {
    maxTitleLength: offer.platform.maxTitleLength,
    maxDescriptionLength: offer.platform.maxDescriptionLength,
    maxPrivateNoteLength: offer.platform.maxPrivateNoteLength,
  });
  const [preconditions, photos] = await Promise.all([
    (async (): Promise<ListingBlocker[]> => {
      if (!hasListingModule(platformModule)) return [];
      const graded = usesPlatformConditions(platformModule) ? await catalogueMarket() : null;
      const [labeller, conditionMap] = await Promise.all([
        makeOfferLabeller(collectionId),
        graded ? graded.loadConditionMap(collectionId) : new Map<string, string>(),
      ]);
      const catalogIds = await resolveSetCatalogItemIds(
        collectionId,
        offer.sets,
        platformModule,
        labeller
      );
      return [
        ...listingBlockersFor(offer.sets, platformModule, labeller, conditionMap, catalogIds, "ready"),
        // Colnect ID taken by #N (#3055): read across offers, only for a Colnect offer.
        ...(platformModule === COLNECT_PLATFORM_MODULE
          ? colnectSharedBlockers(await peersMapOf(collectionId, offerId), offerId, platformModule)
          : []),
      ];
    })(),
    readOfferPhotoBlockers(collectionId, offerId),
  ]);
  return [...preconditions, ...textBlockers, ...photos];
}

/** The photo half of the ready gate (#311) for one offer: the plan's state, judged by the pure
 *  rules. Empty for an offer that has vanished under the read. */
export async function readOfferPhotoBlockers(
  collectionId: string,
  offerId: string
): Promise<(PhotoReadinessBlocker | CoverReadinessBlocker)[]> {
  return (await readOfferPhotoGate(collectionId, offerId)).blockers;
}

interface OfferPhotoGate {
  blockers: (PhotoReadinessBlocker | CoverReadinessBlocker)[];
  covers: OfferPhotoCoverState;
}

export const NO_COVERS: OfferPhotoCoverState = { needed: false, photoCount: 0, uncheckedCount: 0, otherCount: 0 };

/** {@link readOfferPhotoBlockers} with the covers counted beside them (#2114), from the one read. */
async function readOfferPhotoGate(collectionId: string, offerId: string): Promise<OfferPhotoGate> {
  return photoGateOf(await readOfferPhotoReadiness(collectionId, offerId));
}

export function photoGateOf(readiness: OfferPhotoReadiness | null | undefined): OfferPhotoGate {
  return readiness
    ? {
        blockers: [...evaluatePhotoReadiness(readiness), ...evaluateCoverReadiness(readiness.uncheckedCoverCount)],
        covers: readiness.covers,
      }
    : { blockers: [], covers: NO_COVERS };
}

/**
 * Why publishing this offer waits for its photos (#2114), or null: a **Ready** offer whose images are
 * being made again — covers changed after it was marked ready — waits for the run, so it never goes up
 * with the old set. Asked by every *Publish…* / *Activate* before anything moves; never of an approval
 * or of the Assistant's capture, which record a listing already made.
 */
export async function readPublishPhotoHold(
  collectionId: string,
  offerId: string
): Promise<string | null> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { state: true, photoGeneration: { select: { status: true } } },
  });
  if (offer?.state !== "ready") return null;
  return evaluatePublishPhotoHold((offer.photoGeneration?.status as OfferPhotoGenerationStatus) ?? "none");
}

type AreaLinkedSet = {
  items: {
    item: {
      stamp: {
        issuedYear: number | null;
        stampAreaLinks: { collectionAreaId: string; isPrimary: boolean }[];
      };
    };
  }[];
};

/** The distinct (primary area, issued year) pairs across an offer's copies, in first-seen order. */
export function distinctAreaYears(sets: AreaLinkedSet[]): OfferAreaYear[] {
  const seen = new Map<string, OfferAreaYear>();
  for (const set of sets) {
    for (const { item } of set.items) {
      const links = item.stamp.stampAreaLinks;
      const areaId = (links.find((l) => l.isPrimary) ?? links[0])?.collectionAreaId ?? null;
      const year = item.stamp.issuedYear;
      const key = `${areaId ?? ""}:${year ?? ""}`;
      if (!seen.has(key)) seen.set(key, { areaId, year });
    }
  }
  return [...seen.values()];
}
