"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  getVariantPriceGrid,
  setVariantCatalogPrice,
  listUnpricedVariantTrees,
  type VariantPriceGridData,
  type VariantPriceScope,
  type VariantPriceWrite,
  type UnpricedVariantWorklist,
} from "@/lib/variant-prices";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Server actions for the variant price grid (#618). Thin over `variant-prices.ts`: the grid reads
// one payload per opening and writes one cell at a time, so there is no form to parse and no draft
// to reconcile.

export type VariantPriceActionState =
  | { status: "success" }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

export async function getVariantPriceGridAction(
  collectionId: string,
  scope: VariantPriceScope
): Promise<
  { status: "success"; grid: VariantPriceGridData } | { status: "error"; message: string }
> {
  const session = await getSession();
  try {
    return { status: "success", grid: await getVariantPriceGrid(session.user.id, collectionId, scope) };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load the price grid.",
    };
  }
}

/** One cell. A null amount clears it — see {@link setVariantCatalogPrice}. */
export async function setVariantCatalogPriceAction(
  collectionId: string,
  write: VariantPriceWrite
): Promise<VariantPriceActionState> {
  const session = await getSession();
  try {
    await setVariantCatalogPrice(session.user.id, collectionId, write);
    // Null empties the cell.
    if (write.amount !== null) countUse(collectionId, used("catalogue_prices_set", { how_many: 1 }));
    return { status: "success" };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to save the price.",
    };
  }
}

export async function listUnpricedVariantTreesAction(
  collectionId: string
): Promise<UnpricedVariantWorklist> {
  const session = await getSession();
  return listUnpricedVariantTrees(session.user.id, collectionId);
}
