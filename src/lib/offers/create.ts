import "server-only";
import { assertCollectionOwner } from "../collection-owner";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import { allocateOfferNumber } from "../holdings/copies";
import { getHoldingsValuationByGroup } from "../holdings/value-summaries";
import { getOrFetchRate } from "../exchange-rates";
import { hasPrice, isAuctionListing, normalizeListingType } from "../offer-rules";
import { normalizeDescriptionFormat } from "../description-format";
import { hasManualItemOrder } from "../offer-set-order";
import { backfillOfferListingCategories, groupPosts } from "../platform-module-registry";
import type { FacebookOfferResolution } from "../facebook-auctions";
import { facebookDefaultStartingPrice } from "../facebook-post-rules";
import {
  assertOfferOwner,
  seedPhotoConfig,
  assertPlatform,
  resolvePlatformCurrency,
} from "./access";
import { assertNotInAnotherFacebookAuction, assertAddableCopies } from "./copy-guards";
import { OfferActionBlockedError } from "./errors";
import {
  resolveColnectSaleId,
  type NewOfferInput,
  resolveOfferPricing,
  facebookOrRefuse,
  facebookPricingDefaults,
  facebookIncrementFor,
} from "./input";
import { type GeneratedListingTexts, generateListingTexts } from "./listing-texts";
import { placeInOneLotFacebookPost } from "./one-lot-post";
import { OFFER_SETS_ORDER_BY, SET_ITEM_ORDER_SELECT, orderedItemIds } from "./set-rows";
import { syncOfferContextTexts } from "./text-writes";

// Creating an offer, and duplicating one: the checks and reads before the transaction, the rows
// written inside it, and what follows it (texts, category backfills, the Facebook post of one lot).
// Generating offers in bulk (`generation.ts`) goes through the same three steps. Split out of
// `offers.ts` (#3303).

/**
 * Create an offer on a platform (ADR-0013, #188). It starts `preparing`, always (#2322).
 * `opts.seedItemIds` (the quick-start / add-to-offer create path, #189/#241) seeds its first set
 * **atomically** — offer + set commit together, or nothing does. `opts.seedPerCopy`
 * splits that seed into one single-copy set each (#372), the shape a quantity listing needs.
 * Currency is inherited
 * from the platform (#196) — locked to the platform's, or set from `input.currency` on the first
 * offer/sale and snapshotted here. Sets beyond the seed are composed on the detail screen.
 */
export async function createOffer(
  ownerId: string,
  collectionId: string,
  input: NewOfferInput,
  opts: {
    seedItemIds?: string[];
    seedPerCopy?: boolean;
    /** Further writes that must stand or fall with the new offer, run inside its transaction once the
     *  offer and its seed exist. Composing a series out of single offers (#1211) takes the copies'
     *  sets out of their old offers here: no new offer without that, and none of that without it. */
    inTransaction?: (tx: DbTransaction, offerId: string) => Promise<void>;
  } = {}
): Promise<string> {
  const prepared = await prepareOfferCreation(ownerId, collectionId, input, opts);
  const offerId = await collectionDb(collectionId).$transaction(async (tx) => {
    const id = await writeOfferCreation(tx, prepared);
    await opts.inTransaction?.(tx, id);
    return id;
  });
  await finishOfferCreation(ownerId, collectionId, offerId, prepared);
  return offerId;
}

/** A Facebook group's `catalogPercent` opening figure over the copies an offer is created with (#1663),
 *  or null where none of them carries a catalogue value. The share is of **one set's** worth — the
 *  copies' catalogue value averaged over the sets that carry one, in the offer's currency — because a
 *  buyer takes one set: the figure the offer's own suggested price is (#230), and what the offer form
 *  takes its share of. No rate to the offer's currency is no figure, never one in the wrong currency. */
async function catalogShareOfSets(
  collectionId: string,
  sets: string[][],
  currency: string,
  percent: number
): Promise<string | null> {
  const valued = sets.filter((itemIds) => itemIds.length > 0);
  if (valued.length === 0) return null;
  const [collection, holdings] = await Promise.all([
    collectionDb(collectionId).collection.findUniqueOrThrow({ where: { id: collectionId }, select: { baseCurrency: true } }),
    getHoldingsValuationByGroup(
      collectionId,
      valued.map((itemIds, index) => ({ key: String(index), itemIds }))
    ),
  ]);
  let sum = 0;
  let count = 0;
  for (const summary of holdings.values()) {
    if (summary.pricedCount === 0) continue;
    sum += Number(summary.totalBaseAmount);
    count++;
  }
  if (count === 0) return null;
  let rate: number;
  try {
    rate = (await getOrFetchRate(collectionId, collection.baseCurrency, currency)).rate;
  } catch {
    return null;
  }
  return facebookDefaultStartingPrice("catalogPercent", percent, ((sum / count) * rate).toFixed(2));
}

/** Everything {@link createOffer} decides and renders before it writes — split out so a caller making
 *  many offers in **one** transaction (#1287) creates each exactly as `createOffer` does. */
export interface PreparedOfferCreation {
  collectionId: string;
  input: NewOfferInput;
  platform: Awaited<ReturnType<typeof assertPlatform>>;
  currency: string;
  pricing: ReturnType<typeof resolveOfferPricing>;
  seedComposition: { title: string | null; itemIds: string[] }[];
  texts: GeneratedListingTexts;
  photoConfig: Awaited<ReturnType<typeof seedPhotoConfig>>;
  colnectSaleId: string | null;
  facebook: Extract<FacebookOfferResolution, { ok: true }>;
}

export async function prepareOfferCreation(
  ownerId: string,
  collectionId: string,
  input: NewOfferInput,
  opts: {
    seedItemIds?: string[];
    seedPerCopy?: boolean;
    /** The seed as several sets, each sold together (#1287) — the shape a multi-quantity offer of a
     *  series has. Takes precedence over `seedItemIds`. */
    seedSets?: string[][];
  }
): Promise<PreparedOfferCreation> {
  await assertCollectionOwner(ownerId, collectionId);
  const platform = await assertPlatform(collectionId, input.platformId);
  // On Facebook the auction is in a group, which it must name and whose defaults it starts from
  // (#1544; ADR-0061 §6). A group with a currency of its own puts the auction in that currency —
  // settled with the collector on 2026-10-03 — and leaves the platform's lock (#196) untouched.
  const facebook = facebookOrRefuse(
    await (await groupPosts()).resolveOffer(
      collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: true }
    )
  );
  const currency =
    facebook.currency ??
    (await resolvePlatformCurrency(collectionId, input.platformId, platform.platformCurrency, input.currency));

  // Seed copies for the quick-start / add-to-offer create path (#189/#241): validate addability up
  // front, then write the first set inside the transaction. The offer starts `preparing` (#2322), so
  // none of what a live status asks — sets, a price, copies nobody has promised (#639) — is asked here:
  // **Mark ready** and **Publish** ask it.
  const requestedSeed = opts.seedSets ? opts.seedSets.flat() : opts.seedItemIds;
  const seedIds = requestedSeed?.length
    ? await assertAddableCopies(collectionId, requestedSeed)
    : [];
  if (requestedSeed?.length && seedIds.length === 0) {
    throw new OfferActionBlockedError("empty", "That copy can't be listed — it may have already sold.");
  }
  // A Facebook auction refuses copies another one that is up already holds (ADR-0061 §5), at any
  // state: putting them in is what the rule forbids, not only going live with them.
  await assertNotInAnotherFacebookAuction(collectionId, { id: null, facebookGroupId: facebook.facebookGroupId }, seedIds);

  // How the seed is packaged (#372): one set holding everything (a series sold together), or —
  // `seedPerCopy` — one single-copy set each, the quantity listing a stock of duplicates has to be
  // on a platform that refuses a second offer for the same stamp in the same condition.
  const addable = new Set(seedIds);
  const seedComposition = opts.seedSets
    ? opts.seedSets
        .map((set) => ({ title: null, itemIds: set.filter((itemId) => addable.has(itemId)) }))
        .filter((set) => set.itemIds.length > 0)
    : opts.seedPerCopy
      ? seedIds.map((itemId) => ({ title: null, itemIds: [itemId] }))
      : [{ title: null, itemIds: seedIds }];

  // Everything about how this listing is priced (#449): its format, the auction's opening figure and
  // the live price that follows from it — each falling back to the platform's own defaults (#362).
  // Those defaults are the *lowest* priority suggestion: a lot's suggested price (#190) and the
  // copies' catalog value (#230) both reach the form as a filled-in figure, so anything submitted
  // here already outranks them.
  //
  // A Facebook group opening at a share of catalogue value (#1663) has that share worked out here,
  // over the seed, for a creation no form priced — the Lot builder, quick offer mode, a composed
  // series, the generator. The form states its own figure, which outranks this one as above.
  const facebookDefaults =
    facebook.startingPricePercent !== null &&
    isAuctionListing(normalizeListingType(input.listingType ?? facebook.listingType)) &&
    !hasPrice(input.startingPrice ?? "")
      ? {
          ...facebook,
          defaultStartingPrice: await catalogShareOfSets(
            collectionId,
            seedComposition.map((set) => set.itemIds),
            currency,
            facebook.startingPricePercent
          ),
        }
      : facebook;
  const pricing = resolveOfferPricing(input, input.price, facebookPricingDefaults(platform, facebookDefaults));

  // Generate the listing texts (#209/#210, #266, #267) from the platform's configured templates over
  // the seed copies — the seed is the offer's first (and so far only) set. A field with no template
  // configured, or no seed copies yet, stays null: the name falls back to the derived label and the
  // longer texts stay empty until the collector composes and regenerates.
  const texts = await generateListingTexts(
    ownerId,
    collectionId,
    seedComposition,
    platform,
    platform.titleLanguage,
    // No id yet — a template using `{offerUrl}` is rendered again below, once the row exists (#415).
    null,
    platform.platformModule
  );

  // The offer's own photo configuration (#308), copied from the platform's defaults and its default
  // collage template. Held on the offer from here on, so changing a platform setting later never
  // alters this listing's photos.
  const photoConfig = await seedPhotoConfig(collectionId, platform);

  // The listing's own id, where the form already knows the address (#696) — an offer is routinely
  // created for a listing that is already up. Resolved before the transaction so a code another
  // offer holds refuses the creation by name rather than as a constraint violation.
  const colnectSaleId = await resolveColnectSaleId(collectionId, null, input.url);
  return {
    collectionId,
    input,
    platform,
    currency,
    pricing,
    seedComposition,
    texts,
    photoConfig,
    colnectSaleId,
    facebook,
  };
}

/** The offer row and its seed, inside the caller's transaction. */
export async function writeOfferCreation(
  tx: DbTransaction,
  prepared: PreparedOfferCreation
): Promise<string> {
  const {
    collectionId,
    input,
    platform,
    currency,
    pricing,
    seedComposition,
    texts,
    photoConfig,
    colnectSaleId,
    facebook,
  } = prepared;
  const offer = await tx.offer.create({
    data: {
      collectionId,
      // Inside the transaction, so a rolled-back creation returns the number too (#416).
      offerNo: await allocateOfferNumber(tx, collectionId),
      platformId: input.platformId,
      // A title stated on the form (#1794) is the collector's, as `patchOffer` would write it.
      ...(input.name === undefined
        ? { name: texts.name }
        : { name: input.name?.trim() || null, nameEdited: !!input.name?.trim() }),
      description: texts.description,
      privateNote: texts.privateNote,
      // The format the description is written in (#319), seeded from the platform for the same
      // reason the photo configuration is: this listing's text was composed for that field.
      descriptionFormat: normalizeDescriptionFormat(platform.descriptionFormat),
      ...photoConfig,
      url: input.url,
      colnectSaleId,
      // The whole pricing decision, resolved once above (#449): format, live price, and the
      // auction-only opening figure + check date.
      ...pricing,
      // An auction's closing time (#490), dropped on a quick buy exactly as the opening figure is:
      // a fixed-price listing has no ending of its own, so a date here would be about a format
      // this listing is not in.
      endsAt: isAuctionListing(pricing.listingType) ? (input.endsAt ?? null) : null,
      // The group a Facebook offer is in (#1544), and an auction's increment; null everywhere else.
      facebookGroupId: facebook.facebookGroupId,
      bidIncrement: facebookIncrementFor(pricing.listingType, facebook),
      currency,
      // Every new offer starts Preparing (#2322), with no listing date until **Publish** stamps one.
      state: "preparing",
    },
    select: { id: true },
  });
  // The seed is the new offer's first set(s) (#306); their copies start derived (catalog order).
  for (const [index, set] of seedComposition.entries()) {
    if (set.itemIds.length === 0) continue;
    await tx.offerSet.create({
      data: {
        offerId: offer.id,
        sortOrder: index,
        items: { create: set.itemIds.map((itemId) => ({ itemId })) },
      },
    });
  }
  return offer.id;
}

/** What follows a committed creation: the texts that need the offer's id, the category backfills, and
 *  a Facebook offer's post of one. */
export async function finishOfferCreation(
  ownerId: string,
  collectionId: string,
  offerId: string,
  prepared: PreparedOfferCreation
): Promise<void> {
  await syncOfferContextTexts(ownerId, collectionId, offerId, prepared.platform);
  // An offer created **with** copies never passes through `addOfferSet`, so the category backfill
  // (#494) is repeated here for the same reason the texts are: the composition exists from the first
  // moment and the offer would otherwise sit with a blank Allegro card until something was added.
  // Allegro's (#494), then Delcampe's (#609), the same question on the marketplace next door.
  await backfillOfferListingCategories(ownerId, collectionId, offerId);
  // A new Facebook offer is in a post from the moment it is made (#2116): its post of one lot, unless
  // the write that made it already put it in a post (Generate offers' *In a new post*, #2030).
  await placeInOneLotFacebookPost(collectionId, offerId);
}

export interface DuplicateOfferResult {
  id: string;
  /** Copies dropped from the clone because they had already sold elsewhere (ADR-0013 §4). */
  skippedCopies: number;
}

/** List the same composition on another platform (#200): clone an offer's sets + item membership
 * into a new `preparing` offer, prompting only for platform / price / currency (URL starts blank).
 * The clone is an independent snapshot (ADR-0013 §1) — editing either offer afterwards is
 * independent, since sets are copied rather than shared. Copies that have already sold elsewhere
 * (globally retired) are skipped, and any set left empty by that is dropped; the count of skipped
 * copies is returned so the caller can surface a note. Works from any source state — the clone is
 * always a fresh draft. */
export async function duplicateOffer(
  ownerId: string,
  collectionId: string,
  sourceOfferId: string,
  input: NewOfferInput
): Promise<DuplicateOfferResult> {
  await assertOfferOwner(ownerId, collectionId, sourceOfferId);
  const platform = await assertPlatform(collectionId, input.platformId);
  // The clone is a new auction where it lands (#1544): on Facebook it names its own group, from its
  // own form, and starts from that group's defaults exactly as a fresh offer does.
  const facebook = facebookOrRefuse(
    await (await groupPosts()).resolveOffer(
      collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: true }
    )
  );
  const currency =
    facebook.currency ??
    (await resolvePlatformCurrency(collectionId, input.platformId, platform.platformCurrency, input.currency));

  // Source composition + which of its copies have sold elsewhere (dropped from the clone).
  const sets = (
    await collectionDb(collectionId).offerSet.findMany({
      where: { offerId: sourceOfferId },
      select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } },
      orderBy: OFFER_SETS_ORDER_BY,
    })
    // The clone keeps the source's order at both levels (#306): sets in their explicit order, copies
    // in effective order — carrying the "hand-corrected" flag so a derived set stays derived.
  ).map((s) => ({ title: s.title, itemIds: orderedItemIds(s.items), manualItemOrder: hasManualItemOrder(s.items) }));
  const allItemIds = sets.flatMap((s) => s.itemIds);
  const soldRows = allItemIds.length
    ? await collectionDb(collectionId).saleLineItem.findMany({
        where: { itemId: { in: allItemIds } },
        select: { itemId: true },
      })
    : [];
  const soldIds = new Set(soldRows.map((r) => r.itemId));

  let skippedCopies = 0;
  const cloneSets = sets
    .map((s) => {
      const keep = s.itemIds.filter((id) => !soldIds.has(id));
      skippedCopies += s.itemIds.length - keep.length;
      return { title: s.title, itemIds: keep, manualItemOrder: s.manualItemOrder };
    })
    .filter((s) => s.itemIds.length > 0);

  // Same pricing rules as a fresh creation (#449): the clone's format and opening figure are chosen
  // for its own platform. It starts `preparing` like every new offer (#2322), so nothing about it has
  // to be priced yet.
  const pricing = resolveOfferPricing(input, input.price, facebookPricingDefaults(platform, facebook));
  await assertNotInAnotherFacebookAuction(
    collectionId,
    { id: null, facebookGroupId: facebook.facebookGroupId },
    cloneSets.flatMap((s) => s.itemIds)
  ); // ADR-0061 §5

  // Generate the clone's listing texts from the *new* platform's configured templates over its kept
  // sets (#209/#210, #266, #267) — the clone is a listing on another platform, so it gets that
  // platform's wording, not the source offer's. Null for every field that platform has no template for.
  const { name, description, privateNote } = await generateListingTexts(
    ownerId,
    collectionId,
    cloneSets,
    platform,
    platform.titleLanguage,
    null, // as in `createOffer` (#415): the clone's own id exists only after the transaction.
    platform.platformModule
  );

  // Photo configuration follows the same rule as the texts (#308): the clone is a listing on another
  // platform, so it is seeded from *that* platform's defaults rather than copied from the source.
  const photoConfig = await seedPhotoConfig(collectionId, platform);

  // As in `createOffer` (#696). A duplicate carries whatever URL its own form states — which is
  // ordinarily none, the clone being a listing that has not been posted yet — and a clone handed the
  // source's address is refused by name, since one live listing is one offer's.
  const colnectSaleId = await resolveColnectSaleId(collectionId, null, input.url);
  const id = await collectionDb(collectionId).$transaction(async (tx) => {
    const offer = await tx.offer.create({
      data: {
        collectionId,
        offerNo: await allocateOfferNumber(tx, collectionId), // #416, as in `createOffer`
        platformId: input.platformId,
        name,
        description,
        privateNote,
        // The format the description is written in (#319), seeded from the platform for the same
        // reason the photo configuration is: this listing's text was composed for that field.
        descriptionFormat: normalizeDescriptionFormat(platform.descriptionFormat),
        ...photoConfig,
        url: input.url,
        colnectSaleId,
        // The clone is a listing on another platform and is described by its own form (#449): the
        // same composition routinely goes up as a quick buy in one place and an auction in another,
        // so the format comes from that form (or the new platform's default) rather than being
        // carried over from the source.
        ...pricing,
        endsAt: isAuctionListing(pricing.listingType) ? (input.endsAt ?? null) : null,
        facebookGroupId: facebook.facebookGroupId, // #1544, as in `createOffer`
        bidIncrement: facebookIncrementFor(pricing.listingType, facebook),
        currency,
        state: "preparing", // #2322, as in `createOffer`
      },
      select: { id: true },
    });
    for (const [index, s] of cloneSets.entries()) {
      await tx.offerSet.create({
        data: {
          offerId: offer.id,
          title: s.title,
          sortOrder: index,
          items: {
            create: s.itemIds.map((itemId, i) => ({
              itemId,
              // `itemIds` is already in effective order: a hand-corrected set is cloned with
              // explicit positions, a derived one stays derived (#306).
              sortOrder: s.manualItemOrder ? i : null,
            })),
          },
        },
      });
    }
    return offer.id;
  });

  await syncOfferContextTexts(ownerId, collectionId, id, platform); // #415, as in `createOffer`
  await placeInOneLotFacebookPost(collectionId, id); // #2116, as in `createOffer`
  return { id, skippedCopies };
}
