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
  setDefaultPricingStrategy,
  updatePricingStrategy,
  type OfferPricingFacts,
  type PricingRequest,
  type PricingRunResult,
  type PricingStrategyData,
} from "@/lib/pricing-strategies";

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
  strategyId: string,
  name: string,
  doc: unknown
): Promise<PricingStrategyActionState> {
  const session = await getSession();
  try {
    await updatePricingStrategy(session.user.id, strategyId, { name, doc });
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to save the strategy. Please try again.");
  }
}

export async function setDefaultPricingStrategyAction(strategyId: string): Promise<PricingStrategyActionState> {
  const session = await getSession();
  try {
    await setDefaultPricingStrategy(session.user.id, strategyId);
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to change the default strategy. Please try again.");
  }
}

export async function deletePricingStrategyAction(strategyId: string): Promise<PricingStrategyActionState> {
  const session = await getSession();
  try {
    await deletePricingStrategy(session.user.id, strategyId);
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to delete the strategy. Please try again.");
  }
}

/** The given offers as a strategy sees them — the preview's and the live test's figures. */
export async function readOfferPricingFactsAction(
  collectionId: string,
  offerIds: string[]
): Promise<OfferPricingFacts[]> {
  const session = await getSession();
  return readOfferPricingFacts(session.user.id, collectionId, offerIds);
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
    return await applyPricingStrategy(session.user.id, collectionId, strategyId, requests, options);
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
