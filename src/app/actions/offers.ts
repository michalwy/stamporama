"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { recordColnectMarketRead, setColnectMarketVerdict } from "@/lib/colnect-market";
import type { MarketVerdict, OfferColnectMarket } from "@/lib/colnect-market-rules";
import { readListingRowColnectMarket } from "@/lib/offers/prepare";
import { createOffer, duplicateOffer } from "@/lib/offers/create";
import {
  updateOffer,
  markOfferListingSynced,
  markOfferListingClosed,
  patchOffer,
  updateOfferPhotoConfig,
} from "@/lib/offers/update";
import {
  setOfferState,
  markOfferReady,
  readOwnOfferState,
  acknowledgeOfferBiddingNotice,
  setOfferInActiveBidding,
  deleteOffer,
} from "@/lib/offers/lifecycle";
import { regenerateOfferText } from "@/lib/offers/text-writes";
import {
  addOfferSet,
  addOfferSetsPerCopy,
  addItemsToOfferSet,
  updateOfferSet,
  removeOfferSet,
  removeOfferSetsSoldElsewhere,
  reorderOfferSets,
  reorderOfferSetItems,
  resetOfferSetItemOrder,
} from "@/lib/offers/sets";
import {
  listColnectMergeGroup,
  mergeOffersInto,
  type ColnectMergeCandidate,
} from "@/lib/offers/merge";
import type { OfferInput, NewOfferInput } from "@/lib/offers/input";
import {
  repostOffer,
  applyEstimatedPrices,
  applyFigurePrices,
  clearOfferPrices,
} from "@/lib/offers/listing-actions";
import {
  previewOfferTitle,
  previewNewOfferTitle,
  previewCopyEstimates,
  previewCopyChecklistSlots,
  offerTranslationGaps,
  type OfferTitlePreview,
} from "@/lib/offers/listing-texts";
import type { OfferTextField } from "@/lib/offers/listing-texts";
import { OfferActionBlockedError } from "@/lib/offers/errors";
import type { TitleFallback } from "@/lib/offer-title-template";
import type { PlanChecklistSlot } from "@/lib/offer-photo-plan";
import { parseOfferPhotoConfigInput, readPhotoConfigFields } from "@/lib/offer-photo-config";
import { enqueueOfferPhotoGeneration } from "@/lib/offer-photo-generation";
import { classOfPressFor } from "@/lib/platform/job-classes";
import {
  createFacebookLot,
  publishOfferOrPost,
  readFacebookApprovalClosing,
  rejectOfferOrPost,
  withdrawOfferOrPost,
  type FacebookLotCreated,
} from "@/lib/facebook-posts";
import { createProposalLot, type ProposalLotCreated } from "@/lib/proposals";
import type { FacebookApprovalClosing } from "@/lib/facebook-post-rules";
import {
  attachOfferCopyPhotos,
  attachOfferItemFrontPhotos,
  attachOfferPhotoCollage,
  attachOfferUploads,
  removeOfferPhotoAttachment,
  renameOfferPhotoAttachment,
  setOfferPhotoPlanOrder,
  setOfferPhotoPublish,
  type BulkCopyPhotoAttachResult,
  type CollageAttachmentInput,
  type CopyPhotoAttachmentInput,
  type UploadAttachmentInput,
} from "@/lib/offer-photo-attachments";
import { kickOfferPhotoWorker } from "@/lib/offer-photo-worker";
import {
  createOfferSpecificationShareToken,
  revokeOfferSpecificationShareToken,
} from "@/lib/offer-specification-share";
import { resolvePlatform } from "@/lib/platforms";
import {
  NO_FACEBOOK_CHOICE,
  parseBidIncrement,
  type FacebookCreateChoice,
} from "@/lib/facebook-post-rules";
import { commitLotProposal, type MissingPinnedCopy } from "@/lib/lot-builder";
import { composeSeriesOffer, type ComposeSeriesResult } from "@/lib/series-recombination";
import {
  parseComposeTargetPlan,
  parseSeriesCombination,
  parseSeriesCriteria,
} from "@/lib/series-recombination-rules";
import { commitOfferGeneration, type OfferGeneratorResult } from "@/lib/offer-generator";
import { followGeneration } from "@/lib/offer-generation-progress";
import { isGenerationRunId } from "@/lib/offer-generation-progress-rules";
import { parseGeneratorRequest, parsePlanFingerprint } from "@/lib/offer-generator-rules";
import { readItemFilters } from "@/app/api/collections/[collectionId]/items/item-filters";
import { readIncludeSpecialised, withCompletenessSwitch } from "@/lib/specialised-checklists-preference";
import {
  parseLotBuilderRequest,
  toLotRecipe,
  type LotRecipe,
} from "@/lib/lot-builder-criteria";
import {
  createLotBuilderPreset,
  deleteLotBuilderPreset,
  getLotBuilderPresets,
  updateLotBuilderPreset,
  type LotBuilderPresetData,
} from "@/lib/lot-builder-presets";
import {
  isOfferState,
  parsePrice,
  parseStartingPrice,
  parseStatedPrice,
  parseOfferDate,
  parseOfferEndsAt,
  normalizeUrl,
  normalizeListingType,
  type OfferState,
} from "@/lib/offer-rules";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";
import { countPublishedUse } from "@/lib/offers/published-use";

// Server actions for offer-owned composition (ADR-0013). Thin wrappers over the `offers` domain
// module; each returns a discriminated `{ status }` union the client dialogs render. Domain guards
// surface as friendly `error` messages. The collision check is a separate read (the
// `offers/collision` endpoint) surfaced as a non-blocking warning, so it lives outside these
// mutations by design.

export type OfferActionState =
  | { status: "success" }
  | { status: "error"; message: string };

/** {@link setOfferStateAction}'s answer: on *Mark ready*, also whether the offer is waiting for its
 *  photos rather than Ready already (#1893). */
export type OfferStateActionState =
  | { status: "success"; awaitingPhotos?: boolean }
  | { status: "error"; message: string };

export type CreateOfferActionState =
  | { status: "success"; id: string }
  | { status: "error"; message: string };

export type DuplicateOfferActionState =
  | { status: "success"; id: string; skippedCopies: number }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function str(formData: FormData, key: string): string {
  return ((formData.get(key) as string | null) ?? "").trim();
}

function fail(e: unknown, fallback: string): { status: "error"; message: string } {
  if (e instanceof OfferActionBlockedError) return { status: "error", message: e.message };
  return { status: "error", message: e instanceof Error ? e.message : fallback };
}

/** Resolve the shared offer form fields (platform picker + url + price + currency), returning
 * a domain `OfferInput` or a validation error. `collectionId` is needed to find-or-create the
 * platform from the typed name (mirrors the purchase platform picker, #120). */
async function readOfferInput(
  collectionId: string,
  formData: FormData
): Promise<{ ok: true; input: OfferInput } | { ok: false; message: string }> {
  // Price is optional — at creation you rarely know the asking price yet (it follows from the
  // copies you add). A blank price defaults to 0; it is set later on the offer detail screen.
  const rawPrice = str(formData, "price");
  let price = "0.00";
  if (rawPrice) {
    const priced = parsePrice(rawPrice);
    if (!priced.ok) return { ok: false, message: priced.message };
    price = priced.value;
  }

  // How the listing is sold (#449): a quick buy at a stated price, or an auction whose figure moves
  // with the bidding. An **absent** field is *not stated* and is passed on as `undefined`, so the
  // domain can fall back to the platform's own default (#449/#362) — a form that never asked the
  // question (quick offer mode, #537/#589) must not answer it with a `fixed` of its own, which is
  // also what silently denied those offers the platform's default starting price. A value that *is*
  // sent and unrecognised still reads as `fixed`, the reading that claims the least. The starting
  // price is the auction's opening figure and is optional even there (an auction picked up
  // mid-flight may have no recorded opening); the domain drops it on a quick buy rather than
  // storing a figure about a format the listing is not in.
  const rawListingType = str(formData, "listingType");
  const listingType = rawListingType ? normalizeListingType(rawListingType) : undefined;
  const starting = parseStartingPrice(str(formData, "startingPrice"));
  if (!starting.ok) return { ok: false, message: starting.message };

  // Currency is inherited from the platform (#196). The form only sends one as a first-offer
  // fallback (to set the platform's currency when it has none yet); a blank value is fine when the
  // platform already has a currency. The domain resolves and locks it.
  const currency = str(formData, "currency");

  // Listing date (#257): optional; blank means not recorded.
  const listing = parseOfferDate(str(formData, "listingDate"));
  if (!listing.ok) return { ok: false, message: listing.message };

  // When an auction closes (#490): optional, and sent as an ISO instant — the form's
  // `datetime-local` field converts in the browser, the only place the collector's zone is known.
  // The domain drops it on a quick buy, so it is passed on as given.
  const ends = parseOfferEndsAt(str(formData, "endsAt"));
  if (!ends.ok) return { ok: false, message: ends.message };

  const platformId = await resolvePlatform(collectionId, {
    id: str(formData, "platformId") || null,
    name: str(formData, "platformName") || null,
  });
  if (!platformId) return { ok: false, message: "Choose a platform to list on." };

  // A Facebook auction's group and increment (#1544). Sent only by a form showing them; the domain
  // asks for the group on Facebook and ignores both everywhere else.
  const increment = parseBidIncrement(str(formData, "bidIncrement"));
  if (!increment.ok) return { ok: false, message: increment.message };

  return {
    ok: true,
    input: {
      platformId,
      url: normalizeUrl(str(formData, "url")),
      listingType,
      price,
      startingPrice: starting.value,
      endsAt: ends.value,
      currency,
      listingDate: listing.value,
      facebookGroupId: str(formData, "facebookGroupId") || null,
      bidIncrement: increment.value,
      // The *New offer* form's title (#1794), sent only once the collector has edited it: absent,
      // the platform's template titles the offer; blank, the collector cleared it.
      ...(formData.has("name") ? { name: str(formData, "name") } : {}),
    },
  };
}

/** {@link readOfferInput} for a new offer, which states no listing date (#2322): it is not up, and
 *  **Publish** stamps the date. */
async function readNewOfferInput(
  collectionId: string,
  formData: FormData
): Promise<{ ok: true; input: NewOfferInput } | { ok: false; message: string }> {
  const parsed = await readOfferInput(collectionId, formData);
  return parsed.ok ? { ok: true, input: { ...parsed.input, listingDate: null } } : parsed;
}

export type CommitLotActionState =
  | {
      status: "success";
      id: string;
      offerNo: number;
      itemIds: string[];
      copies: number;
      missingPinned: MissingPinnedCopy[];
    }
  | { status: "error"; message: string };

/**
 * Carry an accepted bulk-lot proposal out as a `preparing` offer (#759).
 *
 * Takes the wizard's **query string**, not a list of copies: the commit re-plans from the same five
 * inputs the proposal was drawn from and re-reads the pool while doing it (#717). Between opening
 * the wizard and pressing this a copy may have gone onto another offer or into an agreed trade, and
 * re-reading is what notices; a pinned copy that stopped being listable comes back named
 * (`missingPinned`) rather than silently released (#314).
 *
 * `name` / `description` are the wizard's pre-filled texts. Non-empty, they are stored as the
 * collector's own; blank, the platform's template renders as it does for any other offer.
 */
export async function commitLotBuilderAction(
  collectionId: string,
  search: string,
  name: string,
  description: string,
  facebook: FacebookCreateChoice = NO_FACEBOOK_CHOICE
): Promise<CommitLotActionState> {
  const session = await getSession();
  const parsed = parseLotBuilderRequest(new URLSearchParams(search));
  if (!parsed.criteria.platformId) {
    return { status: "error", message: "Choose a platform to build the lot for." };
  }
  try {
    const result = await commitLotProposal(
      session.user.id,
      collectionId,
      { ...parsed, name, description, facebook },
      await readIncludeSpecialised(collectionId)
    );
    countUse(collectionId, used("offers_created", { how_many: 1 }));
    return {
      status: "success",
      id: result.offerId,
      offerNo: result.offerNo,
      itemIds: result.itemIds,
      copies: result.copies,
      missingPinned: result.missingPinned,
    };
  } catch (e) {
    return fail(e, "Failed to create the lot. Please try again.");
  }
}

export type ComposeSeriesActionState =
  | ({ status: "success" } & ComposeSeriesResult)
  | { status: "error"; message: string };

/**
 * Compose a series listed on *Series from singles* into one `preparing` offer (#1211), or into a
 * further set of the similar offer that already lists it (#1369).
 *
 * Takes the collector's **choice** — which copy fills each slot — with the card it was made on: its
 * combination and the screen's criteria as a query string (#1265) — and where the series goes, with
 * the similar offers the card showed. The domain re-reads both pools under those criteria and the
 * similar offers too, and refuses, by name, a chosen copy that stopped being a candidate or a similar
 * offer that changed (#717).
 */
export async function composeSeriesOfferAction(
  collectionId: string,
  platformId: string,
  checklistId: string,
  combination: unknown,
  criteriaQuery: string,
  picks: Record<string, string>,
  target: unknown,
  facebook: FacebookCreateChoice = NO_FACEBOOK_CHOICE
): Promise<ComposeSeriesActionState> {
  const session = await getSession();
  // A malformed card identity refuses rather than reading as "every axis mixed".
  const parsed = parseSeriesCombination(combination);
  const targetPlan = parseComposeTargetPlan(target);
  if (!parsed || !targetPlan) {
    return { status: "error", message: "This series could not be identified. Open the screen again." };
  }
  try {
    const result = await composeSeriesOffer(session.user.id, collectionId, {
      platformId,
      checklistId,
      combination: parsed,
      criteria: parseSeriesCriteria(new URLSearchParams(criteriaQuery)),
      picks,
      target: targetPlan,
      facebook,
    });
    if (result.addedToOfferNo === null) countUse(collectionId, used("offers_created", { how_many: 1 }));
    return { status: "success", ...result };
  } catch (e) {
    return fail(e, "Failed to compose the series. Please try again.");
  }
}

export type GenerateOffersActionState =
  | ({ status: "success" } & OfferGeneratorResult)
  | { status: "error"; message: string };

/**
 * Confirm a bulk offer pass previewed on the Copies list (#1287).
 *
 * Takes the preview's **query string** and the plan it showed. The domain re-reads the copies and
 * re-plans from the query (#717), and refuses — by name, writing nothing — when the fresh plan is not
 * the one shown.
 */
export async function generateOffersAction(
  collectionId: string,
  query: string,
  shown: unknown,
  /** The dialog's id for this pass (#3394): its progress is kept under it while the pass runs. */
  runId?: unknown
): Promise<GenerateOffersActionState> {
  const session = await getSession();
  const request = parseGeneratorRequest(new URLSearchParams(query));
  const expected = parsePlanFingerprint(shown);
  if (!request || !expected) {
    return { status: "error", message: "The preview could not be read. Close it and generate again." };
  }
  const progress = isGenerationRunId(runId) ? followGeneration(session.user.id, collectionId, runId) : null;
  try {
    const result = await commitOfferGeneration(
      session.user.id,
      collectionId,
      {
        ...request,
        filters: await withCompletenessSwitch(
          collectionId,
          readItemFilters(new URLSearchParams(request.filters))
        ),
      },
      expected,
      await readIncludeSpecialised(collectionId),
      progress?.report
    );
    countUse(collectionId, used("offers_created", { how_many: result.createdOffers }));
    return { status: "success", ...result };
  } catch (e) {
    return fail(e, "Failed to generate the offers. Please try again.");
  } finally {
    await progress?.end();
  }
}

// ── Lot builder presets (#773) ──────────────────────────────────────────────────────────────────

export type LotPresetActionState =
  | { status: "success"; presetId: string }
  | { status: "error"; message: string };

/**
 * A preset is saved from the **query string on screen**, exactly as the commit is (#717): the
 * address is the criteria, so parsing it here is what guarantees a preset holds what the collector
 * was actually looking at rather than a second assembly of the same eleven fields.
 *
 * `toLotRecipe` then keeps only the recipe half — the area and its subtree scope are dropped here,
 * once, rather than by each caller remembering to. The platform, its listing type and its Facebook
 * group are kept (#1688); the screen writes the ones it is showing into the address it sends.
 */
function recipeFromSearch(search: string): LotRecipe {
  return toLotRecipe(parseLotBuilderRequest(new URLSearchParams(search)).criteria);
}

/** A name a preset can be found by. Trimmed, because a trailing space makes two presets that look
 *  identical in the select, and the unique index would let both exist. */
function readPresetName(raw: string): { ok: true; name: string } | { ok: false; message: string } {
  const name = raw.trim();
  if (!name) return { ok: false, message: "Give the preset a name." };
  if (name.length > 80) return { ok: false, message: "That name is too long (80 characters max)." };
  return { ok: true, name };
}

/** The collection's presets, for the builder's select. */
export async function getLotBuilderPresetsAction(
  collectionId: string
): Promise<LotBuilderPresetData[]> {
  const session = await getSession();
  return getLotBuilderPresets(session.user.id, collectionId);
}

export async function createLotBuilderPresetAction(
  collectionId: string,
  name: string,
  search: string
): Promise<LotPresetActionState> {
  const session = await getSession();
  const parsed = readPresetName(name);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const preset = await createLotBuilderPreset(
      session.user.id,
      collectionId,
      parsed.name,
      recipeFromSearch(search)
    );
    return { status: "success", presetId: preset.id };
  } catch (e) {
    // The unique index is what refuses a second "Germany job lots", and the collector meant to
    // overwrite rather than to be told about an index.
    return fail(e, `A preset called "${parsed.name}" already exists. Pick another name, or update that one.`);
  }
}

export async function updateLotBuilderPresetAction(
  collectionId: string,
  presetId: string,
  name: string,
  search: string
): Promise<LotPresetActionState> {
  const session = await getSession();
  const parsed = readPresetName(name);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const preset = await updateLotBuilderPreset(
      session.user.id,
      collectionId,
      presetId,
      parsed.name,
      recipeFromSearch(search)
    );
    return { status: "success", presetId: preset.id };
  } catch (e) {
    return fail(e, "Failed to update the preset. Please try again.");
  }
}

export async function deleteLotBuilderPresetAction(
  collectionId: string,
  presetId: string
): Promise<{ status: "success" } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    await deleteLotBuilderPreset(session.user.id, collectionId, presetId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to delete the preset. Please try again.");
  }
}

/** Create an offer, optionally seeding it with copies. `seedPerCopy` packages that seed as one
 * single-copy set each (#372) rather than one set holding everything. */
export async function createOfferAction(
  collectionId: string,
  formData: FormData,
  seedItemIds?: string[],
  seedPerCopy?: boolean
): Promise<CreateOfferActionState> {
  const session = await getSession();
  const parsed = await readNewOfferInput(collectionId, formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const id = await createOffer(session.user.id, collectionId, parsed.input, {
      seedItemIds,
      seedPerCopy,
    });
    countUse(collectionId, used("offers_created", { how_many: 1 }));
    return { status: "success", id };
  } catch (e) {
    return fail(e, "Failed to create the offer. Please try again.");
  }
}

export type CreateFacebookLotActionState =
  | ({ status: "success" } & FacebookLotCreated)
  | { status: "error"; message: string };

/** Make a new offer as a post's next lot (#2291) — *New lot…* on the post's screen: the offer form's
 *  answers, seeded with the copies picked, on Facebook in the post's group. */
export async function createFacebookLotAction(
  collectionId: string,
  postId: string,
  formData: FormData,
  seedItemIds: string[],
  seedPerCopy: boolean
): Promise<CreateFacebookLotActionState> {
  const session = await getSession();
  const parsed = await readNewOfferInput(collectionId, formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const created = await createFacebookLot(session.user.id, collectionId, postId, parsed.input, { seedItemIds, seedPerCopy });
    kickOfferPhotoWorker(); // a captioned post's new lot had its photo queued (#1861)
    countUse(collectionId, used("offers_created", { how_many: 1 }));
    return { status: "success", ...created };
  } catch (e) {
    return fail(e, "Failed to make the lot. Please try again.");
  }
}

export type CreateProposalLotActionState =
  | ({ status: "success" } & ProposalLotCreated)
  | { status: "error"; message: string };

/** *New offer* with a proposal chosen (#2304): the form's offer, seeded with the copies picked, made
 *  as the proposal's next lot — or nothing, when the proposal would refuse it. */
export async function createProposalLotAction(
  collectionId: string,
  proposalId: string,
  formData: FormData,
  seedItemIds: string[],
  seedPerCopy: boolean
): Promise<CreateProposalLotActionState> {
  const session = await getSession();
  const parsed = await readNewOfferInput(collectionId, formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const created = await createProposalLot(session.user.id, collectionId, proposalId, parsed.input, {
      seedItemIds,
      seedPerCopy,
    });
    return { status: "success", ...created };
  } catch (e) {
    return fail(e, "Failed to create the offer. Please try again.");
  }
}

/** List the same composition on another platform (#200): clone the source offer's sets into a new
 * draft, prompting only for platform / price / currency. `skippedCopies` counts copies dropped from
 * the clone because they had already sold elsewhere. */
export async function duplicateOfferAction(
  collectionId: string,
  sourceOfferId: string,
  formData: FormData
): Promise<DuplicateOfferActionState> {
  const session = await getSession();
  const parsed = await readNewOfferInput(collectionId, formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const result = await duplicateOffer(session.user.id, collectionId, sourceOfferId, parsed.input);
    countUse(collectionId, used("offers_created", { how_many: 1 }));
    return { status: "success", id: result.id, skippedCopies: result.skippedCopies };
  } catch (e) {
    return fail(e, "Failed to duplicate the offer. Please try again.");
  }
}

/** Add one set (one or more copies that sell together) to an offer. `perCopy` splits the copies
 * into one single-copy set each — the fast path for a stock of duplicates. `language` (#297)
 * generates the set titles in a language other than the platform's; omitted, the platform's own
 * listing language applies. */
export async function addOfferSetAction(
  collectionId: string,
  offerId: string,
  itemIds: string[],
  opts: { perCopy?: boolean; title?: string | null; language?: string | null } = {}
): Promise<OfferActionState> {
  const session = await getSession();
  if (itemIds.length === 0) return { status: "error", message: "Pick at least one copy." };
  try {
    if (opts.perCopy) {
      await addOfferSetsPerCopy(session.user.id, collectionId, offerId, itemIds, opts.language);
    } else {
      await addOfferSet(session.user.id, collectionId, offerId, itemIds, opts.title ?? null, opts.language);
    }
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to add the set.");
  }
}

/** The title a new offer on `platformId` with `itemIds` would be generated (#1794), for the *New
 * offer* form's prefill — read-only. Null when there is none to show, an error included: the field
 * then simply starts empty. */
export async function previewNewOfferTitleAction(
  collectionId: string,
  platformId: string,
  itemIds: string[]
): Promise<string | null> {
  const session = await getSession();
  try {
    return await previewNewOfferTitle(session.user.id, collectionId, platformId, itemIds);
  } catch {
    return null;
  }
}

/** Each copy's Estimated value in the base currency (#1829), for the *New offer* form's price
 * prefill — read-only. Empty on any failure: the form then starts with no suggestion, which is what
 * it does for copies that have none. */
export async function previewCopyEstimatesAction(
  collectionId: string,
  itemIds: string[]
): Promise<Record<string, string>> {
  const session = await getSession();
  try {
    return await previewCopyEstimates(session.user.id, collectionId, itemIds);
  } catch {
    return {};
  }
}

/** The checklist slots each copy fills (#1869), for the *New offer* dialog's series order —
 * read-only, following this browser's specialised-checklists switch (#1617). Empty on any failure:
 * the list then reads as if no copy were on a checklist, by catalogue number. */
export async function previewCopyChecklistSlotsAction(
  collectionId: string,
  itemIds: string[]
): Promise<Record<string, PlanChecklistSlot[]>> {
  const session = await getSession();
  try {
    return await previewCopyChecklistSlots(
      session.user.id,
      collectionId,
      itemIds,
      await readIncludeSpecialised(collectionId)
    );
  } catch {
    return {};
  }
}

/** The title `itemIds` would be given on this offer's platform, for the compose dialog's live
 * preview (#297) — read-only, writes nothing. `language` previews another language than the
 * platform's; the segments flagged `fellBack` render untranslated text (#298) and `gaps` names the
 * entity fields behind them, for filling in place (#299). Null when the platform has no title
 * template, i.e. there is no generated title to preview. */
export async function previewOfferTitleAction(
  collectionId: string,
  offerId: string,
  itemIds: string[],
  language?: string | null
): Promise<OfferTitlePreview | null> {
  const session = await getSession();
  try {
    return await previewOfferTitle(session.user.id, collectionId, offerId, itemIds, language);
  } catch {
    // A preview is never worth an error banner — the compose dialog simply shows nothing.
    return null;
  }
}

/** The translations missing behind an offer's generated texts, in the platform's listing language
 * (#299) — what the offer detail screen offers to fill in place. Empty rather than an error when
 * anything goes wrong: this is an assist, never a blocker. */
export async function offerTranslationGapsAction(
  collectionId: string,
  offerId: string
): Promise<{ language: string | null; gaps: TitleFallback[] }> {
  const session = await getSession();
  try {
    return await offerTranslationGaps(session.user.id, collectionId, offerId);
  } catch {
    return { language: null, gaps: [] };
  }
}

/** Add copies to an existing set (turns a single into a series). Used by the inventory "Add to
 * offer" picker when the collector drops a copy — or a whole selection (#373) — into an
 * already-composed set (#188). Copies that have since sold or are already in the offer are dropped
 * rather than failing the add. */
export async function addItemsToOfferSetAction(
  collectionId: string,
  setId: string,
  itemIds: string[]
): Promise<OfferActionState> {
  const session = await getSession();
  if (itemIds.length === 0) return { status: "error", message: "Pick at least one copy." };
  try {
    await addItemsToOfferSet(session.user.id, collectionId, setId, itemIds);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to add the copies to the set.");
  }
}

export async function updateOfferSetAction(
  collectionId: string,
  setId: string,
  title: string | null
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await updateOfferSet(session.user.id, collectionId, setId, title);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to rename the set.");
  }
}

/** Persist a hand-dragged set order for an offer (#306). `setIds` is the full new order. */
export async function reorderOfferSetsAction(
  collectionId: string,
  offerId: string,
  setIds: string[]
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await reorderOfferSets(session.user.id, collectionId, offerId, setIds);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to reorder the sets.");
  }
}

/** Hand-correct the copy order inside one set (#306). `itemIds` is the full new order. */
export async function reorderOfferSetItemsAction(
  collectionId: string,
  setId: string,
  itemIds: string[]
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await reorderOfferSetItems(session.user.id, collectionId, setId, itemIds);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to reorder the copies.");
  }
}

/** Drop a set's hand-corrected copy order back to derived catalog order (#306). */
export async function resetOfferSetItemOrderAction(
  collectionId: string,
  setId: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await resetOfferSetItemOrder(session.user.id, collectionId, setId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to reset the copy order.");
  }
}

/** The offers on the same Colnect entry as this one, for the Merge window (#3073). */
export async function getColnectMergeGroupAction(
  collectionId: string,
  offerId: string
): Promise<{ status: "success"; offers: ColnectMergeCandidate[] } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return { status: "success", offers: await listColnectMergeGroup(session.user.id, collectionId, offerId) };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "Could not read the offers." };
  }
}

/** Merge (#3073): move the other offers' sets into the one the owner kept; the emptied ones go. */
export async function mergeOffersIntoAction(
  collectionId: string,
  keepId: string,
  otherIds: string[]
): Promise<{ status: "success"; merged: number; skippedPosted: number[] } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return { status: "success", ...(await mergeOffersInto(session.user.id, collectionId, keepId, otherIds)) };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "Failed to merge the offers." };
  }
}

export async function removeOfferSetAction(
  collectionId: string,
  setId: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await removeOfferSet(session.user.id, collectionId, setId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to remove the set.");
  }
}

/** Remove every set sold elsewhere (#1805) — of the `setIds` the confirmation listed, those still so. */
export async function removeOfferSetsSoldElsewhereAction(
  collectionId: string,
  offerId: string,
  setIds: string[]
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await removeOfferSetsSoldElsewhere(session.user.id, collectionId, offerId, setIds);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to remove the sets.");
  }
}

/** In-place edit of a single offer header field from the detail screen. `price` accepts blank
 * (clears to 0); `url` blank clears the listing link; `name` blank clears the title back to the
 * derived label (#209), and `description` / `privateNote` blank clear those texts (#266/#267).
 * `descriptionFormat` (#319) says how the description is read; an unknown value normalises to plain
 * text. Currency is not editable here (#196) — it is inherited and locked from the platform. */
export async function patchOfferAction(
  collectionId: string,
  offerId: string,
  field: "price" | "startingPrice" | "url" | "descriptionFormat" | OfferTextField,
  rawValue: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    if (field === "descriptionFormat") {
      await patchOffer(session.user.id, collectionId, offerId, { descriptionFormat: rawValue });
    } else if (field === "startingPrice" || field === "price") {
      // The stored figure is the one the offer's screen already shows (#2413). An auction's opening
      // figure (#449) clears on blank, unlike the price, because an auction whose opening was never
      // noted is an ordinary case rather than a gap to insist on.
      const stated = parseStatedPrice(field, rawValue);
      if (!stated.ok) return { status: "error", message: stated.message };
      await patchOffer(
        session.user.id,
        collectionId,
        offerId,
        field === "price" ? { price: stated.value ?? "0.00" } : { startingPrice: stated.value }
      );
    } else if (field === "url") {
      await patchOffer(session.user.id, collectionId, offerId, { url: normalizeUrl(rawValue) });
    } else {
      // The three generated texts share one contract: trimmed, blank clears back to null.
      await patchOffer(session.user.id, collectionId, offerId, { [field]: rawValue.trim() || null });
    }
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to save the change.");
  }
}

/** Save the offer's photo configuration (#308) from its photo-settings dialog: sides, tile label
 * template and the collage numbers copied from a template. One dialog, one save — the whole
 * configuration is replaced, and an all-blank collage group clears the numbers. */
export async function updateOfferPhotoConfigAction(
  collectionId: string,
  offerId: string,
  formData: FormData
): Promise<OfferActionState> {
  const session = await getSession();
  const parsed = parseOfferPhotoConfigInput(readPhotoConfigFields((name) => str(formData, name)));
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await updateOfferPhotoConfig(session.user.id, collectionId, offerId, parsed.value);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to save the photo settings.");
  }
}

/**
 * Queue this offer's photo generation (#311). Generation is explicit and never implicit, and it does
 * **not** happen in this request: the action validates and enqueues, the background worker renders, and
 * the panel polls the resulting state. Pressing it again while a run is queued or in flight starts no
 * other, so a double click renders once; one that is queued with many others goes ahead of them (#3623).
 */
export async function generateOfferPhotosAction(
  collectionId: string,
  offerId: string,
  /** Made ahead of the offer's turn in a queue (#2832): nobody looks at the screen for these, so they go
   *  behind the photos somebody does wait for (#3681). The turn asks again, which raises them. */
  ahead = false
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await enqueueOfferPhotoGeneration(session.user.id, collectionId, offerId, ahead ? "soon" : "interactive");
    // Best-effort nudge so rendering starts now rather than on the worker's next poll.
    kickOfferPhotoWorker();
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to start photo generation.");
  }
}

/** What a bulk regeneration did: how many runs were queued, and every offer that refused one. */
export interface BulkPhotoGenerationState {
  queued: number;
  skipped: { offerId: string; message: string }[];
}

export type BulkPhotoGenerationActionState =
  | { status: "success"; result: BulkPhotoGenerationState }
  | { status: "error"; message: string; result?: BulkPhotoGenerationState };

/**
 * Queue photo generation for a whole batch (#323) — the listing workspace regenerating everything it
 * is currently showing, so a session's images are brought up to date in one motion instead of thirty
 * trips to thirty offer screens.
 *
 * Per-offer refusals are **collected, not thrown**: an offer with no collage numbers, or one whose
 * sets have all sold (#315), is a fact about that offer and no reason to abandon the other
 * twenty-nine. The same queue rules apply as for a single offer, so an offer already rendering is
 * left alone rather than stacked, and the worker is nudged once for the whole batch.
 */
export async function generateOffersPhotosAction(
  collectionId: string,
  offerIds: string[]
): Promise<BulkPhotoGenerationActionState> {
  const session = await getSession();
  const skipped: { offerId: string; message: string }[] = [];
  let queued = 0;

  // Sequentially: a run is a database round trip per offer and this is a background nudge, not a
  // latency-critical path — a fan-out over a forty-offer batch would only crowd the pool.
  for (const offerId of offerIds) {
    try {
      await enqueueOfferPhotoGeneration(session.user.id, collectionId, offerId, classOfPressFor(offerIds.length));
      queued += 1;
    } catch (e) {
      const outcome = fail(e, "Failed to start photo generation.");
      skipped.push({ offerId, message: outcome.message });
    }
  }

  if (queued > 0) kickOfferPhotoWorker();
  if (queued === 0 && skipped.length > 0) {
    return {
      status: "error",
      message:
        skipped.length === 1
          ? skipped[0].message
          : `None of these ${skipped.length} offers could be regenerated.`,
      result: { queued, skipped },
    };
  }
  return { status: "success", result: { queued, skipped } };
}

// ── Manual photo attachments (#313) ─────────────────────────────────────────
// Adding, moving or removing an attachment changes the **plan**, never the stored images: the files
// already generated stay exactly as they are (a buyer may be looking at them) and the plan simply
// reads as out of date until the collector regenerates.

/** Attach one or more specific photos of copies in this offer (#313 mode a) — fronts, backs or
 * extras, so single details can be shown on their own. They land at the end of the plan, in the
 * order picked, and are dragged from there. */
export async function attachOfferCopyPhotosAction(
  collectionId: string,
  offerId: string,
  inputs: CopyPhotoAttachmentInput[]
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await attachOfferCopyPhotos(session.user.id, collectionId, offerId, inputs);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to attach the photos.");
  }
}

export type AttachItemPhotosActionState =
  | { status: "success"; result: BulkCopyPhotoAttachResult }
  | { status: "error"; message: string };

/**
 * Attach every copy's front scan as an image of its own (#434) — one click instead of picking them
 * one by one in the dialog. Copies with no front scan are skipped and named in the result, and one
 * already attached on its own is passed over, so the button tops the plan up rather than doubling it.
 */
export async function attachOfferItemFrontPhotosAction(
  collectionId: string,
  offerId: string
): Promise<AttachItemPhotosActionState> {
  const session = await getSession();
  try {
    const result = await attachOfferItemFrontPhotos(session.user.id, collectionId, offerId);
    return { status: "success", result };
  } catch (e) {
    return fail(e, "Failed to attach the copies' photos.");
  }
}

/** Attach one or more images uploaded straight to the offer (#313 mode b): each staged upload (#112)
 * becomes an offer-owned original, from which the annotated image is rendered. */
export async function attachOfferUploadsAction(
  collectionId: string,
  offerId: string,
  uploads: UploadAttachmentInput[]
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await attachOfferUploads(session.user.id, collectionId, offerId, uploads);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to attach the images.");
  }
}

/**
 * Attach one collage the collector composed by hand (#331): the photos they picked — copy scans and
 * images being uploaded with it, mixed freely — combined into a single image at the width they chose.
 * It lands at the end of the plan and is dragged from there like any other attachment.
 */
export async function attachOfferPhotoCollageAction(
  collectionId: string,
  offerId: string,
  input: CollageAttachmentInput
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await attachOfferPhotoCollage(session.user.id, collectionId, offerId, input);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to build the collage.");
  }
}

/** Rename an attachment — the caption shown in the plan, never text drawn on the image. */
export async function renameOfferPhotoAttachmentAction(
  collectionId: string,
  attachmentId: string,
  title: string | null
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await renameOfferPhotoAttachment(session.user.id, collectionId, attachmentId, title);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to rename the attachment.");
  }
}

/** Remove an attachment from the plan. An uploaded image goes with it; a copy's own scan does not. */
export async function removeOfferPhotoAttachmentAction(
  collectionId: string,
  attachmentId: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await removeOfferPhotoAttachment(session.user.id, collectionId, attachmentId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to remove the attachment.");
  }
}

/** Mark one plan image do-not-publish, or publish it again (#313). It stays generated and stored —
 * it only leaves the upload set, which frees its slot under the platform's photo limit. */
export async function setOfferPhotoPublishAction(
  collectionId: string,
  offerId: string,
  token: string,
  publish: boolean
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await setOfferPhotoPublish(session.user.id, collectionId, offerId, token, publish);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to change whether this image is published.");
  }
}

/** Record the plan order the collector dragged the card into (#313) — collage sides and attachments
 * alike, as the image tokens in their new sequence. An empty list clears the override. Dragging
 * either list (the plan or the stored files) lands here: the stored entries are renumbered to
 * match, so both always show one order. */
export async function setOfferPhotoPlanOrderAction(
  collectionId: string,
  offerId: string,
  tokens: string[]
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await setOfferPhotoPlanOrder(session.user.id, collectionId, offerId, tokens);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to reorder the plan.");
  }
}

/** Regenerate one of the offer's generated listing texts — title (#209/#210), description (#266) or
 * private note (#267) — from the platform's template over its current composition, overwriting any
 * manual edit. `language` (#297) regenerates in another language — a one-off, nothing about the
 * choice is stored. */
export async function regenerateOfferTextAction(
  collectionId: string,
  offerId: string,
  field: OfferTextField,
  language?: string | null
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await regenerateOfferText(session.user.id, collectionId, offerId, field, language);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to regenerate the listing text.");
  }
}

export async function updateOfferAction(
  collectionId: string,
  offerId: string,
  formData: FormData
): Promise<OfferActionState> {
  const session = await getSession();
  const parsed = await readOfferInput(collectionId, formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await updateOffer(session.user.id, collectionId, offerId, parsed.input);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the offer.");
  }
}

export async function setOfferStateAction(
  collectionId: string,
  offerId: string,
  state: OfferState
): Promise<OfferStateActionState> {
  const session = await getSession();
  if (!isOfferState(state)) return { status: "error", message: "Unknown offer state." };
  try {
    // Ready from Preparing is *Mark ready*, which generates the photos when they are all that stands
    // in the way and lets the offer turn Ready once they are done (#1893).
    const before =
      state === "ready" || state === "active" ? await readOwnOfferState(session.user.id, collectionId, offerId) : null;
    if (state === "ready" && before === "preparing") {
      const outcome = await markOfferReady(session.user.id, collectionId, offerId, "interactive");
      if (outcome === "ready") return { status: "success" };
      kickOfferPhotoWorker();
      return { status: "success", awaitingPhotos: true };
    }
    // Back to Ready is a rejection when the offer is pending (#1778), and a rejected Facebook post
    // takes every lot back with it; anywhere else it is the ordinary step.
    if (state === "ready") await rejectOfferOrPost(session.user.id, collectionId, offerId);
    // …and a withdrawn one waiting for approval takes its post's other pending lots with it (#1779).
    else if (state === "withdrawn") await withdrawOfferOrPost(session.user.id, collectionId, offerId);
    else await setOfferState(session.user.id, collectionId, offerId, state);
    // From Ready it goes up; from Paused it only goes on.
    if (state === "active" && before === "ready") countPublishedUse(collectionId, offerId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the offer state.");
  }
}

/**
 * The outcome of an action asked of **several** offers at once (the offers list's bulk withdraw and
 * bulk delete).
 *
 * Per-offer refusals are **collected, not thrown** — `generateOffersPhotosAction`'s rule (#323), and
 * for its reason: whether an offer can be withdrawn or deleted is a fact about that offer (a sold
 * listing has nothing to withdraw, one with a sold set cannot be deleted at all), and abandoning the
 * other twenty-nine over it would turn a selection into a puzzle. The caller names each skip against
 * the row it belongs to, so the collector reads which offers are left and why.
 */
export interface BulkOfferActionState {
  /** Offers the action actually ran on. */
  succeeded: string[];
  skipped: { offerId: string; message: string }[];
}

/** Run `run` over every id, collecting each refusal instead of stopping at the first. Sequential on
 * purpose: these are ordinary writes on a self-hosted database, and a fan-out over a selection of
 * two hundred would only crowd the pool. */
async function runOverOffers(
  offerIds: string[],
  fallback: string,
  run: (offerId: string) => Promise<void>
): Promise<BulkOfferActionState> {
  const succeeded: string[] = [];
  const skipped: { offerId: string; message: string }[] = [];
  for (const offerId of offerIds) {
    try {
      await run(offerId);
      succeeded.push(offerId);
    } catch (e) {
      skipped.push({ offerId, message: fail(e, fallback).message });
    }
  }
  return { succeeded, skipped };
}

/** Withdraw a selection of offers in one motion (the offers list's bulk bar). Each goes through the
 * same path a single row does — `setOfferState`, by way of the pending Facebook post that withdraws
 * as one (#1779) — so the lifecycle rules, and the refusal on an offer that is already closed, are
 * stated in exactly one place. */
export async function withdrawOffersAction(
  collectionId: string,
  offerIds: string[]
): Promise<BulkOfferActionState> {
  const session = await getSession();
  return runOverOffers(offerIds, "Failed to withdraw the offer.", async (offerId) => {
    await withdrawOfferOrPost(session.user.id, collectionId, offerId);
  });
}

/** What a bulk *Mark ready* did (#1893): the ordinary outcome, plus which of the offers it ran on are
 *  waiting for their photos rather than Ready already. */
export interface BulkMarkReadyState extends BulkOfferActionState {
  awaitingPhotos: string[];
}

/** *Remove sets sold elsewhere* over a selection (#2581): each offer through
 * {@link removeOfferSetsSoldElsewhere} with the set ids its row listed, exactly as its own action — so
 * only those still sold elsewhere go, and an offer that would be left with nothing is refused and
 * named rather than emptied. */
export async function removeOffersSetsSoldElsewhereAction(
  collectionId: string,
  entries: { offerId: string; setIds: string[] }[]
): Promise<BulkOfferActionState> {
  const session = await getSession();
  const setIdsOf = new Map(entries.map((e) => [e.offerId, e.setIds]));
  return runOverOffers(
    entries.map((e) => e.offerId),
    "Failed to remove the sets.",
    async (offerId) => {
      await removeOfferSetsSoldElsewhere(session.user.id, collectionId, offerId, setIdsOf.get(offerId) ?? []);
    }
  );
}

/** Mark a selection of Preparing offers ready in one motion (#1893). Each goes through
 * {@link markOfferReady}, as the button on one offer does: missing or out-of-date photos are queued
 * and the offer turns Ready once they are done, anything else is refused per offer and named. The
 * worker is nudged once for the whole batch. */
export async function markOffersReadyAction(
  collectionId: string,
  offerIds: string[]
): Promise<BulkMarkReadyState> {
  const session = await getSession();
  const awaitingPhotos: string[] = [];
  const result = await runOverOffers(offerIds, "Failed to mark the offer ready.", async (offerId) => {
    if ((await markOfferReady(session.user.id, collectionId, offerId, classOfPressFor(offerIds.length))) === "awaiting-photos") {
      awaitingPhotos.push(offerId);
    }
  });
  if (awaitingPhotos.length > 0) kickOfferPhotoWorker();
  return { ...result, awaitingPhotos };
}

/** *Use cost as price* on the Listing screen (#2826): each ticked offer without a stated price takes
 * its Cost, raised to the platform's minimum where it falls below it — as *Use estimated price* below.
 * `raised` names the offers given the minimum instead. */
export async function applyCostPricesAction(
  collectionId: string,
  offerIds: string[]
): Promise<BulkOfferActionState & { raised: string[] }> {
  const session = await getSession();
  try {
    return await applyFigurePrices(session.user.id, collectionId, offerIds, "cost");
  } catch (e) {
    const message = fail(e, "Failed to set the prices.").message;
    return { succeeded: [], skipped: offerIds.map((offerId) => ({ offerId, message })), raised: [] };
  }
}

/** *Clear prices* on the Listing screen (#3041): each offer being prepared loses its stated price;
 *  Ready offers, and offers with no price, are named and left alone. */
export async function clearOfferPricesAction(collectionId: string, offerIds: string[]): Promise<BulkOfferActionState> {
  const session = await getSession();
  try {
    return await clearOfferPrices(session.user.id, collectionId, offerIds);
  } catch (e) {
    const message = fail(e, "Failed to clear the prices.").message;
    return { succeeded: [], skipped: offerIds.map((offerId) => ({ offerId, message })) };
  }
}

/** *Use estimated price* on the Prepare screen (#1894): each ticked offer without a stated price takes
 * its Estimated value, computed on the server now. An offer that has gained a price meanwhile, or has
 * nothing to estimate, is named rather than failing the batch. */
export async function applyEstimatedPricesAction(
  collectionId: string,
  offerIds: string[]
): Promise<BulkOfferActionState & { raised: string[] }> {
  const session = await getSession();
  try {
    return await applyEstimatedPrices(session.user.id, collectionId, offerIds);
  } catch (e) {
    const message = fail(e, "Failed to set the prices.").message;
    return { succeeded: [], skipped: offerIds.map((offerId) => ({ offerId, message })), raised: [] };
  }
}

/** Delete a selection of offers in one motion. Same guard as the single-row delete: an offer with a
 * sold set survives, because the sale record must. */
export async function deleteOffersAction(
  collectionId: string,
  offerIds: string[]
): Promise<BulkOfferActionState> {
  const session = await getSession();
  return runOverOffers(offerIds, "Failed to delete the offer.", (offerId) =>
    deleteOffer(session.user.id, collectionId, offerId)
  );
}

/** Publish a prepared offer from the bulk listing workspace (#322): `ready → active`, stamping the
 * listing date (#320), plus the listing URL the platform gave back. A blank URL is accepted — the
 * listing may not have one to copy yet — and clears whatever was there. A lot of a Facebook post
 * holding several takes the whole post live, the URL being the post's (#1668).
 *
 * `pending` publishes it as **waiting for approval** (#1778), the URL being the pending post's; the
 * approval of a pending offer is this same action with `active`, the URL the final one. */
export async function publishOfferAction(
  collectionId: string,
  offerId: string,
  rawUrl: string,
  to: "active" | "pending" = "active",
  rawEndsAt?: string | null
): Promise<OfferActionState> {
  const session = await getSession();
  if (to !== "active" && to !== "pending") return { status: "error", message: "Unknown offer state." };
  // The closing time an approved Facebook auction is given (#1779) — sent only when the dialog asked
  // for it; absent, the auctions keep theirs.
  let endsAt: Date | null | undefined;
  if (rawEndsAt !== undefined && to === "active") {
    const ends = parseOfferEndsAt(rawEndsAt ?? "");
    if (!ends.ok) return { status: "error", message: ends.message };
    endsAt = ends.value;
  }
  try {
    await publishOfferOrPost(session.user.id, collectionId, offerId, normalizeUrl(rawUrl), to, endsAt);
    // One that waits for approval goes up when it is approved, which comes here again.
    if (to === "active") countPublishedUse(collectionId, offerId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to publish the offer.");
  }
}

/** What approving an offer asks about a Facebook auction's closing time (#1779), or null. */
export async function readFacebookApprovalClosingAction(
  collectionId: string,
  offerId: string
): Promise<FacebookApprovalClosing | null> {
  const session = await getSession();
  return readFacebookApprovalClosing(session.user.id, collectionId, offerId);
}

/** Post a quick buy again (#1718): the same offer, the new post's link, the count restarted — or,
 *  when the new post waits for the group's approval, back to Pending until it is approved (#1779). */
export async function repostOfferAction(
  collectionId: string,
  offerId: string,
  rawUrl: string,
  to: "active" | "pending" = "active"
): Promise<OfferActionState> {
  const session = await getSession();
  if (to !== "active" && to !== "pending") return { status: "error", message: "Unknown offer state." };
  try {
    await repostOffer(session.user.id, collectionId, offerId, normalizeUrl(rawUrl) ?? "", to);
    if (to === "active") countPublishedUse(collectionId, offerId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to record the repost.");
  }
}

/** Set (or clear) "in active bidding" (#215) from the offer list or detail screen. */
export async function setOfferInActiveBiddingAction(
  collectionId: string,
  offerId: string,
  value: boolean
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await setOfferInActiveBidding(session.user.id, collectionId, offerId, value);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the offer's bidding state.");
  }
}

/**
 * Mark the "we marked this in active bidding for you" notice as read (#481).
 *
 * Fired by the offer screen when it opens on an offer carrying one: the notification pointed here,
 * and arriving *is* the acknowledgement. It is idempotent and touches nothing else, so a second tab
 * doing the same is a no-op rather than a conflict.
 */
export async function acknowledgeOfferBiddingNoticeAction(
  collectionId: string,
  offerId: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await acknowledgeOfferBiddingNotice(session.user.id, collectionId, offerId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to acknowledge the bidding notice.");
  }
}

/**
 * The live listing has been brought back into step with this record (#542).
 *
 * Two callers, and they are the same act reached two ways: the Assistant reporting a saved update
 * (#462), which is the flow this signal was added to feed, and the collector pressing **Mark as up
 * to date** — which every platform without an update flow needs, and which is also the answer when
 * the change turns out not to have been worth re-posting.
 *
 * Idempotent: an offer carrying no flag is left alone rather than refused, so the Assistant's report
 * arriving twice, or after the collector has already cleared it by hand, is a no-op.
 */
// Refused on a listed offer with no sets (#1277): the Assistant's report is then answered with an
// error it ignores, and the flag stays — which is the point.
export async function markOfferListingSyncedAction(
  collectionId: string,
  offerId: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await markOfferListingSynced(session.user.id, collectionId, offerId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to mark the listing as up to date.");
  }
}

/** **Check Colnect market** (#2454): keep the read the Assistant took of Colnect's marketplace for
 *  this offer's stamps, replacing the last one. The extension reads; this records (#407's rule). */
export async function recordColnectMarketReadAction(
  collectionId: string,
  offerId: string,
  read: unknown
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await recordColnectMarketRead(session.user.id, collectionId, offerId, read);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to keep the Colnect market read.");
  }
}

/**
 * A Colnect market read taken from a row of the Prepare screen (#2808): kept as the offer's screen
 * keeps one, then that one row's market line read again and handed back, so the screen redraws the
 * row and nothing else — a run of reads down a page would otherwise rebuild every loaded row per read.
 */
export async function recordPrepareColnectMarketReadAction(
  collectionId: string,
  offerId: string,
  read: unknown
): Promise<{ status: "success"; colnectMarket: OfferColnectMarket | null } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    await recordColnectMarketRead(session.user.id, collectionId, offerId, read);
    return { status: "success", colnectMarket: await readListingRowColnectMarket(session.user.id, collectionId, offerId) };
  } catch (e) {
    return fail(e, "Failed to keep the Colnect market read.");
  }
}

/**
 * The collector's verdict on one Colnect listing of an offer's last read (#3085): leave it out of the
 * figures, keep it, or clear the verdict. Hands back the offer's market as a Listing row draws it, so
 * the screen redraws that row alone — the offer's own screen refreshes instead.
 */
export async function setColnectMarketVerdictAction(
  collectionId: string,
  offerId: string,
  saleCode: string,
  verdict: MarketVerdict | null
): Promise<{ status: "success"; colnectMarket: OfferColnectMarket | null } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    await setColnectMarketVerdict(session.user.id, collectionId, offerId, saleCode, verdict);
    // Any open offer's row (a Ready, Active or Paused row too), as the read's own refresh does.
    return { status: "success", colnectMarket: await readListingRowColnectMarket(session.user.id, collectionId, offerId) };
  } catch (e) {
    return fail(e, "Failed to keep your word on that Colnect listing.");
  }
}

/** **Listing closed** (#2343): the listing of an offer sold through a sale on another platform has
 *  been ended on its own platform. Idempotent, as the action above is. */
export async function markOfferListingClosedAction(
  collectionId: string,
  offerId: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await markOfferListingClosed(session.user.id, collectionId, offerId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to mark the listing as closed.");
  }
}

export async function deleteOfferAction(
  collectionId: string,
  offerId: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await deleteOffer(session.user.id, collectionId, offerId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to delete the offer.");
  }
}

// ── The buyer's link to the specification (#1760) ────────────────────────────────────────────────

export type OfferSpecificationShareActionState =
  | { status: "success"; token: string }
  | { status: "error"; message: string };

/** Generate the offer's specification link, replacing any it had — an offer has one link, and asking
 *  for a new one is asking for the old one to stop working. Made in `language` (#2605), null for the
 *  offer's own, and kept in it. */
export async function createOfferSpecificationShareLinkAction(
  collectionId: string,
  offerId: string,
  language: string | null = null
): Promise<OfferSpecificationShareActionState> {
  const session = await getSession();
  try {
    const { token } = await createOfferSpecificationShareToken(session.user.id, collectionId, offerId, language);
    countUse(collectionId, used("link_created", { kind: "offer" }));
    return { status: "success", token };
  } catch (e) {
    return fail(e, "Failed to create the link. Please try again.");
  }
}

/** Withdraw the link: from then on its address shows nothing of the offer. */
export async function revokeOfferSpecificationShareLinkAction(
  collectionId: string,
  offerId: string
): Promise<OfferActionState> {
  const session = await getSession();
  try {
    await revokeOfferSpecificationShareToken(session.user.id, collectionId, offerId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to withdraw the link. Please try again.");
  }
}
