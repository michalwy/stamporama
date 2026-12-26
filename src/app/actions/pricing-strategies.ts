"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  applyPricingStrategy,
  createPricingStrategy,
  deletePricingStrategy,
  findOfferPricingFacts,
  listPricingStrategies,
  listTestOfferPricingFacts,
  PricingStrategyInvalidError,
  PricingStrategyNameTakenError,
  readOfferPricingFacts,
  reviewOfferPrices,
  setDefaultPricingStrategy,
  updatePricingStrategy,
  type OfferPricingFacts,
  type PricingRequest,
  type PricingRunResult,
  type PricingStrategyData,
  type PriceReviewRunResult,
} from "@/lib/pricing-strategies";
import { markOffersPriceReviewed } from "@/lib/price-review-store";
import { PRICE_REVIEW_STATES } from "@/lib/price-review";
import type { ReviewRequest } from "@/lib/price-review-preview";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Server actions for pricing strategies (#2951) — `pricing-strategies.ts` holds the rules. A
// strategy's document travels as the object the editor holds; the domain layer parses it again, so
// nothing a client sends is stored unchecked.

export type PricingStrategyActionState =
  | { status: "success"; id?: string }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** A name clash and an unusable name or document are said in their own words; anything else is a
 *  failed save. */
function failure(err: unknown, fallback: string): PricingStrategyActionState {
  if (err instanceof PricingStrategyNameTakenError || err instanceof PricingStrategyInvalidError) {
    return { status: "error", message: err.message };
  }
  return { status: "error", message: fallback };
}

export async function listPricingStrategiesAction(collectionId: string): Promise<PricingStrategyData[]> {
  const session = await getSession();
  return listPricingStrategies(session.user.id, collectionId);
}

export async function createPricingStrategyAction(
  collectionId: string,
  name: string,
  doc: unknown
): Promise<PricingStrategyActionState> {
  const session = await getSession();
  try {
    const id = await createPricingStrategy(session.user.id, collectionId, { name, doc });
    return { status: "success", id };
  } catch (err) {
    return failure(err, "Failed to save the strategy. Please try again.");
  }
}

export async function updatePricingStrategyAction(
  collectionId: string,
  strategyId: string,
  name: string,
  doc: unknown
): Promise<PricingStrategyActionState> {
  const session = await getSession();
  try {
    await updatePricingStrategy(session.user.id, collectionId, strategyId, { name, doc });
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to save the strategy. Please try again.");
  }
}

export async function setDefaultPricingStrategyAction(
  collectionId: string,
  strategyId: string
): Promise<PricingStrategyActionState> {
  const session = await getSession();
  try {
    await setDefaultPricingStrategy(session.user.id, collectionId, strategyId);
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to change the default strategy. Please try again.");
  }
}

export async function deletePricingStrategyAction(
  collectionId: string,
  strategyId: string
): Promise<PricingStrategyActionState> {
  const session = await getSession();
  try {
    await deletePricingStrategy(session.user.id, collectionId, strategyId);
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to delete the strategy. Please try again.");
  }
}

/** The given offers as a strategy sees them — the preview's and the live test's figures. */
export async function readOfferPricingFactsAction(
  collectionId: string,
  offerIds: string[],
  options: { review?: boolean } = {}
): Promise<OfferPricingFacts[]> {
  const session = await getSession();
  // The Price review tab's offers are live (#3046); every other Listing tab's are being prepared.
  return readOfferPricingFacts(
    session.user.id,
    collectionId,
    offerIds,
    options.review ? { states: PRICE_REVIEW_STATES } : {}
  );
}

/** The offers the editor's *Test on an offer* lists to choose from (#2952). */
export async function listTestOfferPricingFactsAction(collectionId: string): Promise<OfferPricingFacts[]> {
  const session = await getSession();
  return listTestOfferPricingFacts(session.user.id, collectionId);
}

/** The offer of that number for the live test, or null when no such offer is being prepared. */
export async function findOfferPricingFactsAction(
  collectionId: string,
  offerNo: number
): Promise<OfferPricingFacts | null> {
  const session = await getSession();
  return findOfferPricingFacts(session.user.id, collectionId, offerNo);
}

/** *Apply pricing*: the given offers priced by a saved strategy, each evaluated on the server now. A
 *  failure of the whole run names every offer as skipped rather than throwing at the screen. */
export async function applyPricingStrategyAction(
  collectionId: string,
  strategyId: string,
  requests: PricingRequest[],
  options: { onlyUnpriced?: boolean } = {}
): Promise<PricingRunResult> {
  const session = await getSession();
  try {
    const result = await applyPricingStrategy(session.user.id, collectionId, strategyId, requests, options);
    countUse(collectionId, used("pricing_strategy_applied", { how_many: result.succeeded.length }));
    return result;
  } catch (err) {
    const message =
      err instanceof PricingStrategyInvalidError ? err.message : "Failed to set the prices. Please try again.";
    return {
      succeeded: [],
      unchanged: [],
      raised: [],
      skipped: requests.map((r) => ({ offerId: r.offerId, message, needsColnectRead: false })),
    };
  }
}

/** *Review prices* on the Listing screen's Price review tab (#3046): each offer judged again on the
 *  server; a significant change is written, a kept price records the review. A failure of the whole
 *  run names every offer as skipped. */
export async function reviewOfferPricesAction(
  collectionId: string,
  requests: ReviewRequest[]
): Promise<PriceReviewRunResult> {
  const session = await getSession();
  try {
    return await reviewOfferPrices(session.user.id, collectionId, requests);
  } catch {
    return {
      updated: [],
      reviewed: [],
      skipped: requests.map((r) => ({
        offerId: r.offerId,
        message: "Failed to review the price. Please try again.",
        needsColnectRead: false,
      })),
    };
  }
}

/** *Mark reviewed, price kept* (#3046): the offers keep their prices and count as reviewed today. */
export async function markOffersPriceReviewedAction(
  collectionId: string,
  offerIds: string[]
): Promise<{ reviewed: string[]; skipped: { offerId: string; message: string }[] }> {
  const session = await getSession();
  try {
    return await markOffersPriceReviewed(session.user.id, collectionId, offerIds);
  } catch {
    return {
      reviewed: [],
      skipped: offerIds.map((offerId) => ({ offerId, message: "Failed to record the review. Please try again." })),
    };
  }
}
