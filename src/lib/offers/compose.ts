import "server-only";
import { COPY_PICKER_BOUND, type CopyPickerServerSearch } from "../copy-picker-search";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import type { OwnOffers } from "../copy-open-offers";
import { listItemsPaginated, type ItemListItem } from "../holdings/copy-list";
import { type OfferState, isOfferState } from "../offer-rules";
import { makeOfferLabeller, STAMP_LABEL_SELECT } from "../offer-labels";
import { composeSetCatalogKeys, composeSetSearchText } from "../offer-compose-search";
import { collidingItemIds } from "./collisions";
import { OFFER_SETS_ORDER_BY } from "./set-rows";

// The composition pickers' reads: the copies that may join an offer set, and the offers copies can
// be added to from the inventory list (#188, #867). Split out of `offers.ts` (#3301).

/** Copies eligible to add to an offer set (composition picker): *For sale*, delivered, not sold,
 * and not already in a set of this offer — up to `COPY_PICKER_BOUND`, **searched here** (#2963) with
 * the Copies list's own search. The picker used to search its read in the browser, and a pool larger
 * than the bound was only ever searched over its oldest copies, as a sale's *Add copies* was (#2960).
 * `truncated` says when the bound still cut something. */
export async function listComposableCopies(
  ownerId: string,
  collectionId: string,
  opts: {
    offerId?: string;
    /** Only the copies not yet offered on this platform (#2299) — what Generate offers would take there. */
    notOfferedPlatformId?: string;
    /** Only the copies on no open offer, on any platform (#2338) — `offerId` and `ownOffers` (a
     *  proposal's or a post's own lots) excepted. */
    notOnOpenOffer?: boolean;
    ownOffers?: OwnOffers;
    areaIds?: string[];
    /** The stamps' issue formats (#2440); empty is every one. */
    issueFormatIds?: string[];
    year?: number | "none";
  } & CopyPickerServerSearch = {}
): Promise<{ items: ItemListItem[]; truncated: boolean }> {
  const { items, nextCursor } = await listItemsPaginated(ownerId, collectionId, {
    forSale: true,
    deliveryStates: ["delivered"],
    excludeGone: true,
    notInOfferId: opts.offerId,
    notOfferedPlatformId: opts.notOfferedPlatformId,
    ...(opts.notOnOpenOffer
      ? {
          notOnOpenOffer: true,
          openOfferExcept: { ...opts.ownOffers, ...(opts.offerId ? { offerId: opts.offerId } : {}) },
        }
      : {}),
    areaIds: opts.areaIds,
    issueFormatIds: opts.issueFormatIds,
    search: opts.search,
    searchExact: opts.searchExact,
    catalogVendorId: opts.catalogVendorId,
    catalogNumber: opts.catalogNumber,
    catalogScope: opts.catalogScope,
    year: opts.year,
    sortDir: "asc",
    pageSize: COPY_PICKER_BOUND,
  });
  return { items, truncated: nextCursor !== null };
}

export interface ComposeTargetSet {
  offerSetId: string;
  label: string;
  itemIds: string[];
  itemLabels: string[];
  /** Which of the copies being added this set already holds. A destination is only *disabled* when
   * it holds every one of them (nothing left to add); holding some is a note, and those copies are
   * dropped from the add — a selection is rarely all-or-nothing (#372/#373). */
  containsItemIds: string[];
  /** What the picker's search matches this set on beyond its own labels (#867): its copies' stamp
   * names, issue names and location refs (#303), lowercased and run together. One string per set
   * rather than a field per copy — the client only ever asks *does this set match*, and a set of
   * forty singles would otherwise send forty objects to answer it. */
  searchText: string;
  /** The same set's copies' catalog numbers as **match keys** — vendor + area prefix + number,
   * normalized (#104) — so `Mi PL 200`, `PL200` and bare `200` all hit. Resolved here rather than
   * on the client because the prefix depends on the stamp's area and its issue's override (#377),
   * which is exactly what the labeller already had to work out to name the set. */
  catalogKeys: string[];
}

export interface ComposeTargetOffer {
  offerId: string;
  platformId: string;
  platformName: string;
  /** The stored listing title (#209), or null while the offer has none. The row's **primary**
   * label, spelled `name ?? label` exactly as the offers list and every other offer surface spells
   * it (#1023) — the picker used to read the derived label alone, so a listing could not be found
   * by the title the collector had written on it, while the search box promised *by offer*. */
  name: string | null;
  /** Label derived from the offer's sets. The primary label while `name` is null, and the
   * **secondary** line beneath it once there is one — a collector who recognises a listing by its
   * contents rather than by its title still can. Kept as its own field rather than concatenated
   * onto the title: one joined string truncates worse and gives the search nothing to aim at. */
  label: string;
  price: string;
  currency: string;
  state: OfferState;
  sets: ComposeTargetSet[];
  /** Which of the copies being added are already listed somewhere in this offer (any set) — an
   * offer never lists the same copy twice, so a new set may not hold them either. */
  containsItemIds: string[];
  /** Which of the copies being added this offer would duplicate (#513, narrowed by #732): one of
   * its sets already lists exactly these stamps in exactly these conditions through other copies,
   * which is the entry Colnect refuses a second of. Empty where the overlap is partial — a single
   * out of a listed series duplicates nothing. A warning the picker shows — never a reason to
   * disable the destination. */
  collidingItemIds: string[];
}

export interface ComposeTargets {
  offers: ComposeTargetOffer[];
}

const COMPOSE_TARGET_STATES = ["preparing", "ready", "pending", "active", "paused"] as const;
const COMPOSE_STATE_RANK: Record<string, number> = { preparing: 0, ready: 1, pending: 2, active: 3, paused: 4 };

/**
 * What the picker draws of an offer, and nothing else (#867).
 *
 * `OFFER_SELECT` served this read until the picker's opening cost was measured: the picker prints a
 * title, a derived label, a platform, a price and a state, so the auction pair, the drift and
 * listing dates, the bidder count and the per-set `saleLines` probe were all read and thrown away.
 * What it adds is the two fields the set's own search keys need — the copy's location ref and its
 * stamp's issue *name* — neither of which belongs in the shared select, since no other reader of a
 * set searches it.
 *
 * A superset of `STAMP_LABEL_SELECT`, because the labeller names these sets.
 */
const COMPOSE_TARGET_SELECT = {
  id: true,
  // The stored listing title (#1023). A scalar on a row this read already loads: no join, no
  // enrichment pass, and nothing else here widens — #867 narrowed this select for the picker's
  // opening time and that measurement still stands.
  name: true,
  platformId: true,
  price: true,
  currency: true,
  state: true,
  platform: { select: { name: true } },
  sets: {
    select: {
      id: true,
      title: true,
      items: {
        select: {
          itemId: true,
          sortOrder: true,
          item: {
            select: {
              locationRef: true,
              stamp: {
                select: {
                  ...STAMP_LABEL_SELECT.stamp.select,
                  issueMemberships: { select: { issueId: true, issue: { select: { name: true } } }, take: 1 },
                },
              },
            },
          },
        },
      },
    },
    orderBy: OFFER_SETS_ORDER_BY,
  },
} as const;

/** Offers copies can be added to from the inventory list (#188): the collection's non-terminal
 * offers (preparing / ready / pending / active / paused, all platforms), each with its sets, ordered
 * preparing → ready → pending → active → paused then newest first. When `itemIds` is given, the sets and
 * offers already holding any of those copies report which ones, so the picker can disable a
 * destination that has nothing left to gain and note the rest (an offer never lists a copy twice).
 *
 * **It enriches nothing** (#867). It used to hand back every copy in every set of every one of
 * those offers, run through `listItemsPaginated`, so that a set's *Show contents* had rows ready —
 * details that stay collapsed unless the collector opens one. Measured on a seeded collection that
 * was two thirds of the read's time and **94% of its response**: 4.1 MiB of JSON at 2700 listed
 * copies, for rows almost none of which are ever looked at. The rows now come from
 * {@link listComposeTargetSetCopies} when a set is actually expanded, and what stays behind is the
 * one thing the closed picker genuinely needs them for — the search keys on each set.
 *
 * **It still reads every non-terminal offer, and that is a decision.** Two narrower reads were
 * considered against the same measurement and both rejected, so that neither is proposed again as
 * an easy saving:
 *
 * - *Skip the picker on the known-destination path* — the selection bar's **Add to #3008 instead**
 *   (#513) arrives with the offer already chosen, so the list could be skipped or resolved to that
 *   one offer. But **the picker opening is the confirmation**: the shortcut exists to let the
 *   collector look at the listing that already holds these stamps before adding to it, and a path
 *   that resolves without opening removes the step it was built for. That is worth more than the
 *   latency it would buy. It would also help only that one caller — the plain *Add to offer* is the
 *   same picker paying the same cost with no destination in hand.
 * - *Narrow the list to the platform, or to the colliding offers* — the cheap quarter of the cost
 *   (25% of the time, 6% of the response). The picker's facet panel counts **All / Preparing /
 *   Ready / Active / Paused** off this very list, so a narrowed first read makes all five wrong
 *   until a second one lands, and a count that is briefly a lie is worse than one that is briefly
 *   absent.
 */
export async function listComposeTargets(
  ownerId: string,
  collectionId: string,
  itemIds: string[] = []
): Promise<ComposeTargets> {
  await assertCollectionOwner(ownerId, collectionId);
  const adding = new Set(itemIds);
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { collectionId, state: { in: [...COMPOSE_TARGET_STATES] } },
    orderBy: { createdAt: "desc" },
    select: COMPOSE_TARGET_SELECT,
  });
  const labeller = await makeOfferLabeller(collectionId);
  // Which offers would list a stamp twice in one condition (#513). Read for every listed offer at
  // once rather than per row, and on the same states this query already narrowed to.
  const colliding = await collidingItemIds(collectionId, itemIds);

  const offers: ComposeTargetOffer[] = rows
    .map((r) => {
      const sets: ComposeTargetSet[] = r.sets.map((s) => ({
        offerSetId: s.id,
        label: labeller.set(s),
        itemIds: s.items.map((li) => li.itemId),
        itemLabels: s.items.map((li) => labeller.copy(li.item.stamp)),
        containsItemIds: s.items.map((li) => li.itemId).filter((id) => adding.has(id)),
        // Built through the same pure pair the client matches with (`offer-compose-search.ts`), so
        // the two halves of one behaviour cannot drift apart unnoticed.
        searchText: composeSetSearchText(
          s.items.flatMap((li) => [
            li.item.stamp.name,
            li.item.stamp.issueMemberships[0]?.issue.name ?? null,
            li.item.locationRef,
          ])
        ),
        catalogKeys: composeSetCatalogKeys(
          s.items.flatMap((li) => labeller.catalogNumbers(li.item.stamp))
        ),
      }));
      return {
        offerId: r.id,
        platformId: r.platformId,
        platformName: r.platform.name,
        name: r.name,
        label: labeller.offer(r.sets),
        price: r.price.toFixed(2),
        currency: r.currency,
        state: (isOfferState(r.state) ? r.state : "active") as OfferState,
        sets,
        containsItemIds: [...new Set(sets.flatMap((s) => s.containsItemIds))],
        collidingItemIds: colliding.get(r.id) ?? [],
      };
    })
    .sort(
      (a, b) => (COMPOSE_STATE_RANK[a.state] ?? 9) - (COMPOSE_STATE_RANK[b.state] ?? 9)
    );

  return { offers };
}

/**
 * The enriched copies of **one** set of the picker's target offers (#867), for the rows behind its
 * *Show contents* toggle.
 *
 * This is what {@link listComposeTargets} used to do for every set of every non-terminal offer in
 * the collection before the picker had drawn anything. Per set and on demand, the same read costs
 * what one opened detail is worth, and React Query keeps it for the rest of the dialog's life.
 *
 * Scoped through the set's own offer, so a set id from another collection reads as absent rather
 * than as somebody else's copies; `null` is that answer, and the route turns it into a 404.
 */
export async function listComposeTargetSetCopies(
  ownerId: string,
  collectionId: string,
  offerSetId: string
): Promise<ItemListItem[] | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const set = await collectionDb(collectionId).offerSet.findFirst({
    where: { id: offerSetId, offer: { collectionId } },
    select: { items: { select: { itemId: true } } },
  });
  if (!set) return null;
  const ids = set.items.map((li) => li.itemId);
  if (ids.length === 0) return [];
  return (await listItemsPaginated(ownerId, collectionId, { ids, pageSize: ids.length })).items;
}
