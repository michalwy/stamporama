import "server-only";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { makeOfferLabeller } from "../offer-labels";
import { catalogueMarket } from "../platform-module-registry";
import { usesPlatformConditions } from "../platform-modules";
import type { ListingCardBlocker } from "../offer-photo-readiness";
import { evaluateListingTextLimits, type PlatformTextLimits } from "../listing-text-limits";
import type { OfferPhotoGenerationStatus } from "../offer-photo-generation";
import type { OfferAreaYear } from "../listing-groups";
import { attachBasePrices } from "./list";
import { LISTING_SETS_SELECT, resolveSetCatalogItemIds, listingBlockersFor, distinctAreaYears } from "./ready-blockers";
import { OFFER_SETS_ORDER_BY } from "./set-rows";

// The bulk listing workspace's read (#322): every `ready` offer on one platform, with what its
// listing still lacks. Split out of `offers.ts` (#3301).

/** One `ready` offer as the bulk listing workspace lists it: enough for the collapsed line, for
 * grouping, and for the caps the platform will refuse on (#636). The posting kit itself — the texts
 * as they are *rendered*, and the photos — is still read per card through the offer detail
 * (#266/#267) and photo-plan (#311) endpoints when the card is expanded, so opening the screen on a
 * big batch does not pay for a kit nobody has looked at. */
export interface ListingWorkspaceOffer {
  id: string;
  name: string | null;
  label: string;
  price: string;
  currency: string;
  baseCurrency: string;
  priceBase: string | null;
  setCount: number;
  itemCount: number;
  /** How many images the last generation run stored — what there is to upload right now. */
  photoCount: number;
  /** The generation job's state (#311), so a card can say "never generated" or "failed" without
   * loading the whole plan. */
  photoStatus: OfferPhotoGenerationStatus;
  /** The listing URL, when one was already recorded (an offer can be re-listed, and the activate
   * prompt should not start blank on the second pass). */
  url: string | null;
  /** The distinct (area, year) pairs across the offer's copies, for the grouping and the rail
   * (`listing-groups.ts`). One entry when every copy agrees. */
  areaYears: OfferAreaYear[];
  /** Per copy, the issue formats of the stamps it carries (#2440; null an ordinary stamp) — what
   *  the workspace's issue-format filter reads (`listing-groups.ts`). */
  copyIssueFormats: (string | null)[][];
  /** Why this offer cannot be listed as it stands: the Assistant's own preconditions (#406) — the
   * same evaluation the listing-kit endpoint refuses on (#405), so the card and the endpoint can
   * never disagree — and the platform's listing-text caps (#636), which apply on every platform,
   * Assistant or not. The preconditions say nothing about posting the listing **by hand**, and
   * Publish stays open for them, because a collector typing the form in themselves is exactly who
   * fills a gap the Assistant cannot. A text over the cap is not that kind of gap: the platform
   * refuses it whoever types it, and on Delcampe it refuses the whole uploaded batch with it. */
  blockers: ListingCardBlocker[];
}

/**
 * Every `ready` offer on one platform, for the bulk listing workspace (#322). Unpaginated on
 * purpose: this is one posting session's worth of work, the caller groups and filters it client-side
 * for instant facets (as the compose picker does), and a `ready` batch is bounded by how many
 * listings a person is about to type in by hand.
 *
 * A copy's **area** is its stamp's primary area link, falling back to any link when none is marked
 * primary — a stamp can sit in several areas, and the grouping needs the one it is filed under, not
 * a set that would make every such offer Mixed. Its **year** is `stamp.issuedYear`, the same year the
 * inventory list filters on (#142).
 */
export async function listReadyOffersForListing(
  ownerId: string,
  collectionId: string,
  platformId: string
): Promise<ListingWorkspaceOffer[]> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  // Which Assistant module, if any, can post to this platform (#406). It decides whether the listing
  // preconditions are asked at all: they are that module's own rules, and reporting "no Colnect
  // item-ID" on a Delcampe batch is noise about a form nobody is going to fill from here.
  const platform = await collectionDb(collectionId).platform.findFirst({
    where: { id: platformId, collectionId },
    select: {
      platformModule: true,
      // The platform's own listing-text caps (#403), read live like every other surface that counts
      // against them (#310) — which is what makes a cap tightened in Settings reach a batch that was
      // marked ready under the old one (#636).
      maxTitleLength: true,
      maxDescriptionLength: true,
      maxPrivateNoteLength: true,
    },
  });
  const platformModule = platform?.platformModule ?? null;
  const textLimits: PlatformTextLimits = {
    maxTitleLength: platform?.maxTitleLength ?? null,
    maxDescriptionLength: platform?.maxDescriptionLength ?? null,
    maxPrivateNoteLength: platform?.maxPrivateNoteLength ?? null,
  };
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { collectionId, platformId, state: "ready" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      // The two long texts are read for the **batch** (#636) — against the note above, and for its
      // own reason: what the caps refuse has to be known before a file is assembled from forty
      // offers, not when the card carrying one of them is expanded.
      description: true,
      privateNote: true,
      url: true,
      price: true,
      currency: true,
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      photoEntries: { select: { id: true } },
      photoGeneration: { select: { status: true } },
    },
  });

  // Both lookups are loaded **once for the whole batch** (#404): a posting session is dozens of
  // offers over one collection's areas and a handful of conditions. The condition map is not read at
  // all where no module asks for it.
  const catalogue = await catalogueMarket();
  const [labeller, conditionMap] = await Promise.all([
    makeOfferLabeller(collectionId),
    usesPlatformConditions(platformModule)
      ? catalogue.loadConditionMap(collectionId)
      : new Map<string, string>(),
  ]);
  // …and so is the item-ID derivation (#616): one pass over every copy of the batch, rather than one
  // valuation per offer. It needs the labeller, hence the second step.
  const catalogIds = await resolveSetCatalogItemIds(
    collectionId,
    rows.flatMap((row) => row.sets),
    platformModule,
    labeller
  );
  const items: ListingWorkspaceOffer[] = rows.map((row) => ({
    id: row.id,
    // Both names rather than `offerDisplayLabel` (#1024) — `listing-offer-card.tsx` composes
    // `name ?? label` for the card's heading and prints the title again, on its own, in the
    // **Title** field the platform's cap is counted against. One flattened string could not do
    // both: the card would stop being able to say *no title yet*.
    name: row.name,
    label: labeller.offer(row.sets),
    price: row.price.toFixed(2),
    currency: row.currency,
    baseCurrency,
    priceBase: null, // filled below, like every other offer list (#208)
    setCount: row.sets.length,
    itemCount: row.sets.reduce((n, s) => n + s.items.length, 0),
    photoCount: row.photoEntries.length,
    photoStatus: (row.photoGeneration?.status as OfferPhotoGenerationStatus) ?? "none",
    url: row.url,
    areaYears: distinctAreaYears(row.sets),
    copyIssueFormats: row.sets.flatMap((set) =>
      set.items.map(({ item }) => [
        item.stamp.issueFormatId,
        ...item.stamps.map((entry) => entry.stamp.issueFormatId),
      ])
    ),
    blockers: [
      ...listingBlockersFor(row.sets, platformModule, labeller, conditionMap, catalogIds, "ready"),
      ...evaluateListingTextLimits(row, textLimits),
    ],
  }));

  await attachBasePrices(collectionId, baseCurrency, items);
  return items;
}
