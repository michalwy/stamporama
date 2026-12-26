"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { carriedGrant } from "@/lib/auth-grant";
import { GRANT_COOKIE, GRANT_REFUSALS } from "@/lib/auth-grant-rules";
import { externalProvider } from "@/lib/auth-source";
import { createCollection } from "@/lib/shell/collection-setup";
import { createGrantedCollection } from "@/lib/shell/granted-collection";
import { setCollectionCountUse } from "@/lib/shell/count-use-setting";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";
import { setCollectionBidPercents, type BidPercentPatch } from "@/lib/auctions/bid-percent-settings";
import { setCollectionClosedOfferPhotoTtl } from "@/lib/offers/closed-offer-photo-ttl-setting";
import { setCollectionDefaultLanguage } from "@/lib/catalog/default-language-setting";
import { setCollectionHomeMarket } from "@/lib/valuation/home-market-setting";
import { setCollectionScanSheetTtl } from "@/lib/intake/scan-sheet-ttl-setting";
import { setCollectionDepartedCopyPhotoTtl } from "@/lib/holdings/departed-copy-photo-ttl-setting";
import { clearCollectionStorageCache } from "@/lib/storage-cache";
import { BASE_CURRENCIES, DEFAULT_BASE_CURRENCY } from "@/lib/currencies";

export type CreateCollectionState =
  | { status: "idle" }
  | { status: "error"; message: string };

export async function createCollectionAction(
  _prev: CreateCollectionState,
  formData: FormData
): Promise<CreateCollectionState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  // With an external provider a collection is created with the grant this browser brought, and with
  // nothing else (#3480, ADR-0096 decision 6).
  const provider = externalProvider();
  const grant = provider && carriedGrant(await cookies());
  if (provider && !grant) {
    return { status: "error", message: "A new collection is started from your account." };
  }

  const name = ((formData.get("name") as string | null) ?? "").trim();
  if (!name) {
    return { status: "error", message: "Collection name is required." };
  }
  if (name.length > 100) {
    return {
      status: "error",
      message: "Collection name must be 100 characters or fewer.",
    };
  }

  const rawCurrency = (formData.get("baseCurrency") as string | null) ?? "";
  const baseCurrency = (BASE_CURRENCIES as readonly string[]).includes(rawCurrency)
    ? rawCurrency
    : DEFAULT_BASE_CURRENCY;

  const seedDemo = formData.get("seedDemoData") === "on";

  let made: { id: string; slug: string };
  try {
    if (provider && grant) {
      const created = await createGrantedCollection(provider, session.user.id, grant, { name, baseCurrency, seedDemo });
      if (!created.ok) return { status: "error", message: GRANT_REFUSALS[created.reason] };
      (await cookies()).delete(GRANT_COOKIE);
      made = created.collection;
    } else {
      made = await createCollection(session.user.id, name, baseCurrency, { seedDemo });
    }
  } catch {
    return {
      status: "error",
      message: "Failed to create collection. Please try again.",
    };
  }

  countUse(made.id, used("collection_created"));
  redirect(`/c/${made.slug}`);
}

export type DefaultLanguageState =
  | { status: "idle" }
  | { status: "success"; language: string }
  | { status: "error"; message: string };

/** Set the collection's default language (#293) from the Settings → Collection picker. */
export async function updateCollectionDefaultLanguageAction(
  collectionId: string,
  language: string
): Promise<DefaultLanguageState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setCollectionDefaultLanguage(session.user.id, collectionId, language);
    return { status: "success", language };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the default language.",
    };
  }
}

export type HomeMarketState =
  | { status: "idle" }
  | { status: "success"; market: string }
  | { status: "error"; message: string };

/** Set the collection's home market (#1634) from the Settings → Collection picker. */
export async function updateCollectionHomeMarketAction(
  collectionId: string,
  market: string
): Promise<HomeMarketState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setCollectionHomeMarket(session.user.id, collectionId, market);
    return { status: "success", market };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the home market.",
    };
  }
}

export type CountUseState = { status: "success" } | { status: "error"; message: string };

/** Switch the counting of use on or off for this collection (#3685) from Settings → Collection. */
export async function updateCollectionCountUseAction(collectionId: string, countUse: boolean): Promise<CountUseState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setCollectionCountUse(session.user.id, collectionId, countUse);
    return { status: "success" };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "Failed to save the switch." };
  }
}

export type ClosedOfferPhotoTtlState =
  | { status: "idle" }
  | { status: "success"; setting: string | null }
  | { status: "error"; message: string };

/**
 * Save this collection's closed-offer photo retention (#577) from Settings → Photos & storage.
 *
 * `null` clears the setting, which is not "unset it and take a default" but the collection saying
 * it has no opinion and defers to the instance — the one answer no column default could express.
 */
export async function updateCollectionClosedOfferPhotoTtlAction(
  collectionId: string,
  setting: string | null
): Promise<ClosedOfferPhotoTtlState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setCollectionClosedOfferPhotoTtl(session.user.id, collectionId, setting);
    return { status: "success", setting };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the retention period.",
    };
  }
}

export type ScanSheetTtlState =
  | { status: "idle" }
  | { status: "success"; setting: string | null }
  | { status: "error"; message: string };

/**
 * Save this collection's retained-scan retention (#578) from Settings → Photos & storage.
 *
 * The same three answers as the closed-offer period above — and the same meaning for `null`, the
 * collection saying it has no opinion. What differs is what "no opinion" works out to: keeping a
 * card scan for ever, because it is a source nothing could make again.
 */
export async function updateCollectionScanSheetTtlAction(
  collectionId: string,
  setting: string | null
): Promise<ScanSheetTtlState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setCollectionScanSheetTtl(session.user.id, collectionId, setting);
    return { status: "success", setting };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the retention period.",
    };
  }
}

export type DepartedCopyPhotoTtlState =
  | { status: "idle" }
  | { status: "success"; setting: string | null }
  | { status: "error"; message: string };

/** Save how long this collection's copies that have left keep their full-resolution photos (#2547),
 * from Settings → Photos & storage. `null` is *no opinion*: the instance's period, 90 days unless
 * the operator set another. */
export async function updateCollectionDepartedCopyPhotoTtlAction(
  collectionId: string,
  setting: string | null
): Promise<DepartedCopyPhotoTtlState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setCollectionDepartedCopyPhotoTtl(session.user.id, collectionId, setting);
    return { status: "success", setting };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the retention period.",
    };
  }
}


export type BidPercentsState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

/** Save one of the bid-recommendation percentages (#508) from Settings → Bid recommendation. */
export async function updateCollectionBidPercentsAction(
  collectionId: string,
  patch: BidPercentPatch
): Promise<BidPercentsState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setCollectionBidPercents(session.user.id, collectionId, patch);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the bid settings.",
    };
  }
}

export type ClearStorageCacheState =
  | { status: "idle" }
  | { status: "success"; bytes: number; files: number }
  | { status: "error"; message: string };

/**
 * Empty this collection's share of the local storage cache (#591) from Settings → Photos & storage.
 *
 * No confirmation dialog, unlike everything else on this screen that deletes: every object in the
 * cache is a copy of one that still exists on the remote backend, so the worst this can cost is the
 * next read fetching bytes again. It is offered at all because an operator who needs the disk back
 * now should not have to wait for eviction to arrive at it.
 */
export async function clearCollectionStorageCacheAction(
  collectionId: string
): Promise<ClearStorageCacheState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    const freed = await clearCollectionStorageCache(session.user.id, collectionId);
    return { status: "success", bytes: freed.bytes, files: freed.files };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to clear the cache.",
    };
  }
}
