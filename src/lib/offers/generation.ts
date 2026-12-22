import "server-only";
import { assertCollectionOwner } from "../collection-owner";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import { type OfferState, CLOSED_OFFER_STATES } from "../offer-rules";
import { markListingContentChanged } from "../offer-listing-sync";
import { backfillOfferListingCategories, groupPosts } from "../platform-module-registry";
import { FACEBOOK_PLATFORM_MODULE } from "../platform-modules";
import type { PlanDrift } from "../offer-generator-rules";
import type { GenerationStepReport } from "../offer-generation-progress-rules";
import { assertOfferOwner, assertPlatform } from "./access";
import { assertNotInAnotherFacebookAuction, assertAddableCopies, assertNotCommittedElsewhere } from "./copy-guards";
import { type PreparedOfferCreation, prepareOfferCreation, writeOfferCreation, finishOfferCreation } from "./create";
import { OfferActionBlockedError } from "./errors";
import { generateConfiguredTitle } from "./listing-texts";
import { syncGeneratedTexts } from "./text-writes";

// Generating offers in bulk (#1287): what blocks quick offer creation, and the one transaction that
// writes a whole pass — new offers through the steps of `create.ts`, and sets added to offers that
// already list the series (#1369). Split out of `offers.ts` (#3303).

/**
 * Why an offer on `platformId` could not be created the way quick offer mode creates one — no price,
 * no URL (#537) — or null when it could. The refusals `createOffer` raises before writing anything,
 * asked ahead so a bulk pass says so in its preview rather than on confirming. The offers start
 * Preparing (#2322), so a price is not one of them.
 */
export async function quickOfferCreationBlock(
  ownerId: string,
  collectionId: string,
  platformId: string,
  facebookGroupId: string | null = null
): Promise<string | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const platform = await assertPlatform(collectionId, platformId);
  // On Facebook the offers are in the group picked beside the button (#1663), sold as it says (#1671)
  // and priced from it.
  const facebook = await (await groupPosts()).resolveOffer(
    collectionId,
    { id: platformId, platformModule: platform.platformModule },
    { facebookGroupId },
    { create: true }
  );
  if (!facebook.ok) return facebook.message;
  if (!platform.platformCurrency && !facebook.currency) {
    return "This platform has no currency yet. List one offer on it through the ordinary form first — that is where its currency is set.";
  }
  return null;
}

/** A generated pass refused because a copy or an offer is no longer where its plan put it (#717). The
 *  caller names it; this module only knows which. */
export class GenerationChangedError extends OfferActionBlockedError {
  readonly drift: PlanDrift;
  constructor(drift: PlanDrift) {
    super("not-eligible", "The copies or offers changed since the preview.");
    this.drift = drift;
  }
}

export interface GeneratedOffersInput {
  platformId: string;
  /** On Facebook, the group every new offer is an auction in and when it closes (#1663). */
  facebookGroupId: string | null;
  endsAt: Date | null;
  /** One entry per new offer: its sets, each a list of copies sold together. */
  newOffers: string[][][];
  /** Sets added to existing offers, one entry per offer, with the offer as the plan read it. */
  additions: { offerId: string; state: OfferState; setCount: number; sets: string[][] }[];
}

/**
 * Write a generated pass (#1287) — **all of it or none of it**, in one transaction.
 *
 * Every new offer is created exactly as quick offer mode creates one (`createOfferAction` with a
 * platform and nothing else, Preparing): no price, no URL, texts generated from the platform's
 * templates. Every added set is added exactly as `addOfferSet` adds one — its title from the platform's
 * template, at the end of the offer's order — and a listed offer receiving sets is flagged as changed
 * after listing (#542).
 *
 * The plan was checked against a fresh read before this is called; inside the transaction it is asked
 * once more — no copy sold or gone onto an offer on the platform or under bid, no receiving offer
 * changed state, set count or bidding — so a change landing between the read and the write rolls the
 * whole pass back. A copy that cannot be listed at all refuses rather than leaving a hole.
 */
export async function writeGeneratedOffers(
  ownerId: string,
  collectionId: string,
  input: GeneratedOffersInput,
  opts: {
    /** Further writes that must stand or fall with the pass, run inside its transaction once every
     *  offer exists, given the new offers in the pass's order: putting them into one new post (#2030). */
    inTransaction?: (tx: DbTransaction, createdOfferIds: string[]) => Promise<void>;
    /** How far the pass has got (#3394), once per offer in each of its three counted steps. */
    onProgress?: (report: GenerationStepReport) => void;
  } = {}
): Promise<{ createdOfferIds: string[]; changedOfferIds: string[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  // Every step goes once over every offer the pass touches: the new ones and the ones receiving sets.
  const total = input.newOffers.length + input.additions.length;
  const report = (step: GenerationStepReport["step"], done: number) => opts.onProgress?.({ step, done, total });
  const itemIds = [...input.newOffers.flat(2), ...input.additions.flatMap((addition) => addition.sets.flat())];
  const addable = new Set(await assertAddableCopies(collectionId, itemIds));
  const lost = itemIds.find((itemId) => !addable.has(itemId));
  if (lost) throw new GenerationChangedError({ kind: "copy", itemId: lost });

  const platform = await assertPlatform(collectionId, input.platformId);
  const additions: (GeneratedOffersInput["additions"][number] & { titles: (string | null)[] })[] = [];
  report("preparing", 0);
  for (const addition of input.additions) {
    const ref = await assertOfferOwner(ownerId, collectionId, addition.offerId);
    if (
      ref.platformId !== input.platformId ||
      ref.state !== addition.state ||
      // On Facebook a pass grows only the auctions in its own group (#1663).
      (platform.platformModule === FACEBOOK_PLATFORM_MODULE && ref.facebookGroupId !== input.facebookGroupId)
    ) {
      throw new GenerationChangedError({ kind: "offer", offerId: addition.offerId });
    }
    await assertNotCommittedElsewhere(collectionId, ref.state, addition.sets.flat()); // #639
    await assertNotInAnotherFacebookAuction(collectionId, { id: addition.offerId, facebookGroupId: ref.facebookGroupId }, addition.sets.flat()); // ADR-0061 §5
    const titles: (string | null)[] = [];
    for (const set of addition.sets) {
      titles.push(await generateConfiguredTitle(ownerId, collectionId, set, platform.titleTemplate, platform.titleLanguage));
    }
    additions.push({ ...addition, titles });
    report("preparing", additions.length);
  }

  const prepared: PreparedOfferCreation[] = [];
  for (const sets of input.newOffers) {
    prepared.push(
      await prepareOfferCreation(
        ownerId,
        collectionId,
        // What `readOfferInput` makes of quick offer mode's form: a platform and — on Facebook — the
        // group and its closing time (#1663), nothing else.
        {
          platformId: input.platformId,
          url: null,
          price: "0.00",
          startingPrice: null,
          endsAt: input.endsAt,
          currency: "",
          facebookGroupId: input.facebookGroupId,
        },
        { seedSets: sets }
      )
    );
    report("preparing", additions.length + prepared.length);
  }

  const createdOfferIds = await collectionDb(collectionId).$transaction(
    async (tx) => {
      if (additions.length > 0) {
        const rows = await tx.offer.findMany({
          where: { id: { in: additions.map((addition) => addition.offerId) }, collectionId },
          select: { id: true, state: true, inActiveBidding: true, _count: { select: { sets: true } } },
        });
        for (const addition of additions) {
          const row = rows.find((r) => r.id === addition.offerId);
          if (
            !row ||
            row.state !== addition.state ||
            row._count.sets !== addition.setCount ||
            (row.state === "active" && row.inActiveBidding)
          ) {
            throw new GenerationChangedError({ kind: "offer", offerId: addition.offerId });
          }
        }
      }
      const taken = await tx.offerSetItem.findFirst({
        where: {
          itemId: { in: itemIds },
          offerSet: {
            offer: {
              OR: [
                { platformId: input.platformId, state: { notIn: [...CLOSED_OFFER_STATES] } },
                { state: "active", inActiveBidding: true },
              ],
            },
          },
        },
        select: { itemId: true },
      });
      const sold = taken ?? (await tx.saleLineItem.findFirst({ where: { itemId: { in: itemIds } }, select: { itemId: true } }));
      if (sold) throw new GenerationChangedError({ kind: "copy", itemId: sold.itemId });

      const created: string[] = [];
      report("writing", 0);
      for (const offer of prepared) {
        created.push(await writeOfferCreation(tx, offer));
        report("writing", created.length);
      }
      for (const [added, addition] of additions.entries()) {
        const last = await tx.offerSet.aggregate({ where: { offerId: addition.offerId }, _max: { sortOrder: true } });
        const first = (last._max.sortOrder ?? -1) + 1;
        for (const [index, set] of addition.sets.entries()) {
          await tx.offerSet.create({
            data: {
              offerId: addition.offerId,
              title: addition.titles[index],
              sortOrder: first + index,
              items: { create: set.map((itemId) => ({ itemId })) },
            },
          });
        }
        report("writing", created.length + added + 1);
      }
      await markListingContentChanged(collectionId, additions.map((addition) => addition.offerId), tx); // #542
      await opts.inTransaction?.(tx, created);
      return created;
    },
    // A pass over a large intake is hundreds of offers; the default five seconds is not a bound on it.
    { timeout: 120_000, maxWait: 10_000 }
  );

  report("finishing", 0);
  for (const [index, offerId] of createdOfferIds.entries()) {
    await finishOfferCreation(ownerId, collectionId, offerId, prepared[index]);
    report("finishing", index + 1);
  }
  for (const [index, { offerId }] of additions.entries()) {
    await syncGeneratedTexts(ownerId, collectionId, offerId); // #380/#365, as in addOfferSet
    await backfillOfferListingCategories(ownerId, collectionId, offerId); // #494 and #609, as in addOfferSet
    report("finishing", createdOfferIds.length + index + 1);
  }
  return { createdOfferIds, changedOfferIds: additions.map((addition) => addition.offerId) };
}

/**
 * Add one set to an existing offer **as part of a larger write** (#1369: a composed series going to
 * the offer that already lists it, as a further set). The set is added exactly as `addOfferSet` adds
 * one — its title from the platform's template, at the end of the offer's order, the texts and the
 * category backfills after — and a listed offer is flagged as changed after listing (#542).
 *
 * The offer is asked again inside the transaction, **before** `beforeAdd` runs: still in the state and
 * holding the number of sets it was read with, and not in active bidding (#334). After `beforeAdd` —
 * which is where the caller takes the copies out of wherever they were — no copy may sit in an open
 * offer on the platform, under a bid, or in a sale. Either refusal is a {@link GenerationChangedError}
 * naming the offer or the copy, and rolls everything back.
 */
export async function addSetToOfferInTransaction(
  ownerId: string,
  collectionId: string,
  input: { offerId: string; platformId: string; itemIds: string[]; expected: { state: OfferState; setCount: number } },
  opts: { beforeAdd?: (tx: DbTransaction) => Promise<void> } = {}
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const offerChanged = () => new GenerationChangedError({ kind: "offer", offerId: input.offerId });
  const ref = await assertOfferOwner(ownerId, collectionId, input.offerId);
  if (ref.platformId !== input.platformId || ref.state !== input.expected.state) {
    throw offerChanged();
  }
  const addable = new Set(await assertAddableCopies(collectionId, input.itemIds));
  const lost = input.itemIds.find((itemId) => !addable.has(itemId));
  if (lost) throw new GenerationChangedError({ kind: "copy", itemId: lost });
  await assertNotCommittedElsewhere(collectionId, ref.state, input.itemIds); // #639
  await assertNotInAnotherFacebookAuction(collectionId, { id: input.offerId, facebookGroupId: ref.facebookGroupId }, input.itemIds); // ADR-0061 §5
  const platform = await assertPlatform(collectionId, input.platformId);
  const title = await generateConfiguredTitle(ownerId, collectionId, input.itemIds, platform.titleTemplate, platform.titleLanguage);

  await collectionDb(collectionId).$transaction(async (tx) => {
    const row = await tx.offer.findUnique({
      where: { id: input.offerId, collectionId },
      select: { state: true, inActiveBidding: true, _count: { select: { sets: true } } },
    });
    if (
      !row ||
      row.state !== input.expected.state ||
      row._count.sets !== input.expected.setCount ||
      (row.state === "active" && row.inActiveBidding)
    ) {
      throw offerChanged();
    }
    await opts.beforeAdd?.(tx);
    const taken = await tx.offerSetItem.findFirst({
      where: {
        itemId: { in: input.itemIds },
        offerSet: {
          offer: {
            OR: [
              { platformId: input.platformId, state: { notIn: [...CLOSED_OFFER_STATES] } },
              { state: "active", inActiveBidding: true },
            ],
          },
        },
      },
      select: { itemId: true },
    });
    const sold = taken ?? (await tx.saleLineItem.findFirst({ where: { itemId: { in: input.itemIds } }, select: { itemId: true } }));
    if (sold) throw new GenerationChangedError({ kind: "copy", itemId: sold.itemId });

    const last = await tx.offerSet.aggregate({ where: { offerId: input.offerId }, _max: { sortOrder: true } });
    await tx.offerSet.create({
      data: {
        offerId: input.offerId,
        title,
        sortOrder: (last._max.sortOrder ?? -1) + 1,
        items: { create: input.itemIds.map((itemId) => ({ itemId })) },
      },
    });
    await markListingContentChanged(collectionId, input.offerId, tx); // #542
  });

  await syncGeneratedTexts(ownerId, collectionId, input.offerId); // #380/#365, as in addOfferSet
  await backfillOfferListingCategories(ownerId, collectionId, input.offerId); // #494 and #609, as in addOfferSet
}
