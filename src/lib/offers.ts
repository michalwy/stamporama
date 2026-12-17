import "server-only";
import { atLeastMinimum } from "./price-floor";
import { Prisma } from "@/generated/prisma/client";
import { prisma, type DbTransaction } from "./db";
import { candidateIdsOf } from "./candidate-set-rules";
import { allocateEntityNumber, allocateOfferNumber } from "./holdings/copies";
import { getHoldingsValuationByGroup } from "./holdings/value-summaries";
import { estimateCopiesByGroup } from "./copy-estimates";
import { describePartialEstimate, estimateSets } from "./offer-price-table";
import { normalizeRole, sortPhotos } from "./photos";
import { loadChecklistSlots } from "./offer-photo-checklists";
import type { PlanChecklistSlot } from "./offer-photo-plan";
import { getOrFetchRate } from "./exchange-rates";
import {
  type OfferState,
  isOfferState,
  canTransition,
  isTerminalState,
  requiresSets,
  requiresPrice,
  hasPrice,
  CLOSED_OFFER_STATES,
  OPEN_OFFER_STATES,
  LIVE_OFFER_STATES,
  isLiveState,
  flagsSoldElsewhere,
  isPreparedState,
  type OfferListingType,
  isAuctionListing,
  normalizeListingType,
  pricingReadyFor,
} from "./offer-rules";
import { sentProposalLotRefusal } from "./proposal-rules";
import { makeOfferLabeller, STAMP_LABEL_SELECT, type OfferLabeller } from "./offer-labels";
import { offerDisplayLabel } from "./offer-set-rules";
import {
  evaluateSoldElsewhereReadiness,
  isSetSoldElsewhere,
  soldElsewhereRemoval,
} from "./offer-needs-action-remedy";
import { headerChangeIsDrift, isListedState } from "./offer-listing-drift";
import {
  clearListingContentChanged,
  markListingContentChanged,
} from "./offer-listing-sync";
import type { AllegroPaymentStatus } from "./allegro-sync-rules";
import { normalizeDescriptionFormat } from "./description-format";
import { offersDueForPriceReview } from "./price-review-store";
import type { PriceReviewReason } from "./price-review";
import { colnectSaleCode } from "./colnect-link";
import { listedVariantKey, loadOfferListedVariants, resolveListingCatalogItemIds } from "./listing-catalog-ids";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "./variant-classification";
import { approvalStamp, countsForRefresh, lastPostedOn } from "./offer-refresh-rules";
import { POSTED_STATES } from "./colnect-offer-collisions";
import { COLNECT_PLATFORM_MODULE, FACEBOOK_PLATFORM_MODULE, usesPlatformCatalogue } from "./platform-modules";
import { backfillAllegroCategory, learnAllegroCategoryFromReadyOffer } from "./allegro-offer-listing";
import { backfillDelcampeCategory, learnDelcampeCategoryFromReadyOffer } from "./delcampe-offer-listing";
import { isPhotoReadinessBlocker } from "./offer-photo-readiness";
import { hasManualItemOrder, nextItemSortOrder } from "./offer-set-order";
import {
  renderTitleTemplate,
  renderTitleTemplateSegments,
  renderListingTemplate,
  offerTitleCopies,
  titleFallbackTokens,
  titleFallbacks,
  listingFallbacks,
  templateUsesOfferContext,
  templateUsesListedAs,
  type TitleSegment,
  type TitleFallback,
  type TemplateSet,
  type ListingTemplateContext,
} from "./offer-title-template";
import { offerScreenUrl } from "./app-url";
import { normalizeLanguage } from "./languages";
import type { OfferPhotoConfigInput } from "./offer-photo-config";
import { deleteOfferPhotoBytes, enqueueOfferPhotoGeneration } from "./offer-photo-generation";
import { offerCommitmentRefusal, readOfferCommitments } from "./trade-reservations";
import { describeCommittedCopies } from "./trade-reservation-rules";
import {
  detachFacebookLot,
  facebookAuctionRefusal,
  facebookLotTypeRefusal,
  freezeFacebookPostText,
  offerItemIds,
  resolveFacebookOffer,
  type FacebookOfferResolution,
} from "./facebook-auctions";
import { facebookDefaultStartingPrice, isFacebookLotPosted } from "./facebook-post-rules";
import { pruneFacebookLotPhotos, syncFacebookPostLotPhotos } from "./facebook-lot-photos";
import type { PlanDrift } from "./offer-generator-rules";
import {
  assertCollectionOwner,
  assertOfferOwner,
  assertOfferSetOwner,
  type PlatformTemplates,
  seedPhotoConfig,
  assertPlatform,
  resolvePlatformCurrency,
} from "./offers/access";
import { OfferActionBlockedError, transitionVerb } from "./offers/errors";
import { type OfferListFilters, endedAuctionWhere, offerListWhere, resolveOfferOverlays } from "./offers/list";
import {
  type OfferTextField,
  effectiveTemplate,
  hasEffectiveTemplate,
  titleCopiesById,
  uniqueGaps,
} from "./offers/listing-texts";
import {
  type NeedsActionRow,
  needsActionRows,
  LISTING_DRIFT_WHERE,
  LISTING_TO_CLOSE_WHERE,
  unrecordedPlatformSales,
} from "./offers/needs-action";
import { readPrepareOffers } from "./offers/prepare";
import { loadColnectEntryPeersOf, readReadyBlockers, readPublishPhotoHold } from "./offers/ready-blockers";
import { OFFER_SETS_ORDER_BY, OFFER_SETS_SELECT, SET_ITEM_ORDER_SELECT, orderedItemIds } from "./offers/set-rows";

// Server-side domain logic for **offer-owned composition** (ADR-0013, supersedes ADR-0012 §1–§2).
// An `Offer` is a listing on one platform that **owns its composition directly**: it holds N
// `OfferSet`s, each an atomic sellable unit (one or more copies that leave together — a series
// never breaks apart). Nothing is shared between offers; the same physical copy listed elsewhere
// is a separate offer with its own sets, and the `Item` is the cross-platform thread.
//
// **This file is being split into `src/lib/offers/`** (#3301 to #3303), one statement at a time and
// word for word. The reads have moved (#3301): the offers list (`offers/list.ts`), the offer's own
// screen (`offers/detail.ts`), the Prepare screen (`offers/prepare.ts`), the ready gate
// (`offers/ready-blockers.ts`), the composition pickers (`offers/compose.ts`) and the smaller reads
// beside them — with what they stand on: the owner checks (`offers/access.ts`), the set selects
// (`offers/set-rows.ts`), the errors (`offers/errors.ts`), the stamp × condition collisions
// (`offers/collisions.ts`) and the needs-action derivation (`offers/needs-action.ts`).
//
// What is still here: listing text generation, the needs-action lists of the bell and the Dashboard,
// the collision lookup, and every write — offer create / edit / delete, the manual lifecycle
// (preparing → ready → (pending →) active ↔ paused → withdrawn; `sold` is set by the sale flow, #166),
// set add / rename / remove, and generating offers in bulk. **Nothing in `offers/` imports this file**:
// it imports them, and that direction is what keeps the split free of a runtime cycle. The pure state
// machine lives in `offer-rules.ts`, the label rules in `offer-set-rules.ts`. All access is owner-scoped.

// ── Title generation (#210) ──────────────────────────────────────────────────

/**
 * Generate a listing / set title from a platform's `template` over the copies `itemIds` (#209/#210),
 * but **only when the platform has an explicitly configured template**. A blank / null template means
 * "fall back to the derived label" (#209 — the offer name defaults to the lot label, a set to its
 * copies), so this returns null and the caller leaves the stored title unset. Loads the copies'
 * fields in one query and preserves the caller's order, so a regenerated title is stable. Returns
 * null when nothing resolves (no copies / all fields empty). Token values resolve in the platform's
 * listing `language` where a translation exists (#293), falling back to the default text.
 */
async function generateConfiguredTitle(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  template: string | null,
  language: string | null = null
): Promise<string | null> {
  if (!template?.trim() || itemIds.length === 0) return null;
  const copies = await titleCopies(ownerId, collectionId, itemIds, language);
  return renderTitleTemplate(template, copies) || null;
}

// ── Listing text generation (#266/#267) ──────────────────────────────────────

/** One set of an offer's composition as the generators see it: its stored title (null when unnamed —
 * `{setTitle}` then renders empty, and a template says `{setTitle|catalog}` to fall back) and the
 * copies it holds, in order. */
interface OfferComposition {
  title: string | null;
  itemIds: readonly string[];
}

/** The listing texts a platform's templates produce for a composition. Each is null when the platform
 * has no template for it, or when nothing resolved. */
export interface GeneratedListingTexts {
  name: string | null;
  description: string | null;
  privateNote: string | null;
}

/**
 * Generate every listing text a platform has a template for (#209/#210, #266, #267) over one
 * composition, in a single copy load. The title renders over all the copies flat; the description and
 * private note render over the **set-grouped** scope, so their `{#set}` / `{#copy}` blocks enumerate
 * the real listing. A field whose template is blank stays null — the offer name then falls back to the
 * derived label and the longer texts stay empty. Token values resolve in the platform's listing
 * `language` where a translation exists (#293), falling back to the default text.
 *
 * `offerId` is the offer these texts belong to, for the tokens that describe the *offer* rather than
 * its copies (#415). Null while an offer is being created — its row does not exist yet — which makes
 * `{offerUrl}` render empty; {@link syncOfferContextTexts} renders it again once the id is real.
 *
 * `platformModule` (#406) decides whether `{listedAs}` (#619) can say anything: the variant a listing
 * stands under is a claim about the platform's own catalogue, so a marketplace listing by category
 * gets an empty token rather than a number read off a catalogue it is not in (#493's rule). The other
 * two unknown-variant additions are facts about the goods and are resolved for every platform.
 */
async function generateListingTexts(
  ownerId: string,
  collectionId: string,
  composition: readonly OfferComposition[],
  templates: PlatformTemplates,
  language: string | null,
  offerId: string | null,
  platformModule: string | null
): Promise<GeneratedListingTexts> {
  const configured = (t: string | null) => (t?.trim() ? t : null);
  const title = configured(templates.titleTemplate);
  const description = configured(templates.descriptionTemplate);
  const privateNote = configured(templates.privateNoteTemplate);
  const copyCount = composition.reduce((n, s) => n + s.itemIds.length, 0);
  if (copyCount === 0 || (!title && !description && !privateNote)) {
    return { name: null, description: null, privateNote: null };
  }
  const [context, listedAs] = await Promise.all([
    listingContext(collectionId, offerId, [description, privateNote]),
    listedAsByItem(collectionId, offerId, composition, platformModule, [description, privateNote]),
  ]);
  const sets = await templateSets(ownerId, collectionId, composition, language, listedAs);
  return {
    name: title ? renderOfferTitle(title, sets) : null,
    description: description ? renderListingTemplate(description, sets, context) || null : null,
    privateNote: privateNote ? renderListingTemplate(privateNote, sets, context) || null : null,
  };
}

/** An offer's title over its sets: every copy in it, whatever the packaging. One function for the
 * creation and for the *New offer* form's prefill (#1794), so the form cannot show a title the
 * created offer would not get. */
function renderOfferTitle(template: string, sets: readonly TemplateSet[]): string | null {
  return renderTitleTemplate(template, offerTitleCopies(sets)) || null;
}

/** Each copy's Estimated value in the base currency, 2-dp (#1829) — what the *New offer* form seeds
 * the price with, where it once took the catalogue value (#230). A copy that cannot be estimated
 * (unpriced, valued at a recorded figure, no longer held) is absent. Writes nothing. */
export async function previewCopyEstimates(
  ownerId: string,
  collectionId: string,
  itemIds: string[]
): Promise<Record<string, string>> {
  await assertCollectionOwner(ownerId, collectionId);
  const byCopy = await estimateCopiesByGroup(
    collectionId,
    itemIds.map((id) => ({ key: id, itemIds: [id] }))
  );
  const out: Record<string, string> = {};
  for (const [id, { copies }] of byCopy) {
    const estimate = estimateSets([copies]);
    if (estimate) out[id] = estimate.averageBase.toFixed(2);
  }
  return out;
}

/** The checklist slots each copy fills (#1869), for the *New offer* dialog's series order — the
 * photo planner's read (#1673), so a copy fills the slot its variant chain reaches. A copy on no
 * checklist is absent. Writes nothing. */
export async function previewCopyChecklistSlots(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  includeSpecialised: boolean
): Promise<Record<string, PlanChecklistSlot[]>> {
  await assertCollectionOwner(ownerId, collectionId);
  const items = await prisma.item.findMany({
    where: { collectionId, id: { in: itemIds } },
    select: { id: true, stampId: true },
  });
  const slots = await loadChecklistSlots(
    collectionId,
    items.map((item) => ({ itemId: item.id, stampId: item.stampId })),
    includeSpecialised
  );
  return Object.fromEntries(slots);
}

/** The title an offer created on `platformId` with `itemIds` would be generated, without writing
 * anything (#1794) — the *New offer* form's prefill. Null where the platform has no title template or
 * there are no copies, which is when a created offer has no title either. */
export async function previewNewOfferTitle(
  ownerId: string,
  collectionId: string,
  platformId: string,
  itemIds: string[]
): Promise<string | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const { titleTemplate, titleLanguage } = await assertPlatform(collectionId, platformId);
  if (!titleTemplate?.trim() || itemIds.length === 0) return null;
  const sets = await templateSets(ownerId, collectionId, [{ title: null, itemIds }], titleLanguage);
  return renderOfferTitle(titleTemplate, sets);
}

/** The offer-level facts a listing text can resolve (#415) — today just the offer's own link, which
 * needs the collection's slug. Resolved only when a template actually asks for it, so the ordinary
 * generation every composition change triggers pays for no extra query. */
async function listingContext(
  collectionId: string,
  offerId: string | null,
  templates: readonly (string | null)[]
): Promise<ListingTemplateContext> {
  if (!offerId || !templates.some((t) => templateUsesOfferContext(t))) return {};
  // The short address (#416) needs both halves of its route: the collection's slug and the offer's
  // own number. Either missing — a collection deleted under us, an id that is not an offer — leaves
  // the token empty rather than producing an address that resolves to nothing.
  const [collection, offer] = await Promise.all([
    prisma.collection.findUnique({ where: { id: collectionId }, select: { slug: true } }),
    prisma.offer.findUnique({ where: { id: offerId }, select: { offerNo: true } }),
  ]);
  return {
    offerUrl: collection && offer ? offerScreenUrl(collection.slug, offer.offerNo) : null,
  };
}

/** Which catalogue entry each copy's listing stands under, for `{listedAs}` (#619) — keyed by copy
 * id, and holding only the copies that resolved to a variant at all.
 *
 * It is #616's own answer, read through the one function that derives it, so a description cannot
 * name a different variant than the form is filled with. Three things make it free for every render
 * that does not ask: a template naming no `{listedAs}` (the guard `{offerUrl}`'s slug lookup uses,
 * #415), a platform listing against no catalogue (#493), and an offer with no copies. Where it *is*
 * asked, the rollup costs one valuation pass over the whole composition — which is why the copies are
 * resolved in one call rather than one per set.
 *
 * The **title** is deliberately not offered the token's value: `{listedAs}` is not a title token, and
 * a title regenerating on every composition change must not pay for a valuation. It renders empty
 * there, `{offerUrl}`'s rule exactly. */
async function listedAsByItem(
  collectionId: string,
  offerId: string | null,
  composition: readonly OfferComposition[],
  platformModule: string | null,
  templates: readonly (string | null)[]
): Promise<Map<string, string>> {
  if (!usesPlatformCatalogue(platformModule) || !templates.some((t) => templateUsesListedAs(t))) {
    return new Map();
  }
  const itemIds = [...new Set(composition.flatMap((s) => [...s.itemIds]))];
  if (itemIds.length === 0) return new Map();
  const [items, labeller, chosen] = await Promise.all([
    prisma.item.findMany({
      where: { id: { in: itemIds }, collectionId },
      select: {
        id: true,
        stampId: true,
        conditionId: true,
        certificateStatusId: true,
        formatId: true,
        asMainType: true,
        stamp: {
          select: { colnectId: true, canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } },
        },
        candidates: { select: { stampId: true } },
      },
    }),
    makeOfferLabeller(collectionId),
    // An offer being **created** has no row yet, so it can hold no choice — the texts render the
    // derivation, and the second pass that already exists for `{offerUrl}` (#415) is what would pick
    // one up. Nothing has to be re-decided here: a choice is recorded on an offer that exists, and
    // recording one re-runs this generation.
    offerId ? loadOfferListedVariants([offerId]) : new Map<string, string>(),
  ]);
  const resolved = await resolveListingCatalogItemIds(
    collectionId,
    items.map((item) => ({
      itemId: item.id,
      stampId: item.stampId,
      conditionId: item.conditionId,
      certificateStatusId: item.certificateStatusId,
      formatId: item.formatId,
      unknownVariant: isUnknownVariantCopy(item.stamp, item.asMainType),
      ownCatalogItemId: item.stamp.colnectId?.trim() || null,
      candidateStampIds: candidateIdsOf(item),
      listedAsStampId: offerId
        ? (chosen.get(listedVariantKey(offerId, item.stampId, item.conditionId)) ?? null)
        : null,
    })),
    labeller
  );
  // `sourceLabel` is non-null exactly where the listing was derived from a variant — an umbrella
  // matched by hand keeps its own entry and has no variant to name, and a tree that could not be
  // resolved (#617) has none either. Both leave the token empty, which the tidy passes already handle.
  return new Map(
    [...resolved].flatMap(([itemId, r]) => (r.sourceLabel ? ([[itemId, r.sourceLabel]] as const) : []))
  );
}

/** Whether a platform's listing templates hold anything that only exists once the offer's row does
 * (#415) — the one reason a freshly created offer has to render its texts a second time. */
function platformTemplatesUseOfferContext(templates: PlatformTemplates): boolean {
  return (
    templateUsesOfferContext(templates.descriptionTemplate) ||
    templateUsesOfferContext(templates.privateNoteTemplate)
  );
}

/** A composition normalised into the engine's `TemplateSet`s — one query for every copy involved,
 * preserving set order and each set's copy order (so a regenerated text is stable). `listedAs`
 * (#619) is folded onto the copies here because that is the last point a copy still has an id: the
 * engine's `TitleTemplateCopy` deliberately carries none. */
async function templateSets(
  ownerId: string,
  collectionId: string,
  composition: readonly OfferComposition[],
  language: string | null,
  listedAs: ReadonlyMap<string, string> = new Map()
): Promise<TemplateSet[]> {
  const itemIds = [...new Set(composition.flatMap((s) => [...s.itemIds]))];
  const byId = await titleCopiesById(ownerId, collectionId, itemIds, language);
  return composition.map((s) => ({
    title: s.title,
    copies: s.itemIds.flatMap((id) => {
      const copy = byId.get(id);
      if (!copy) return [];
      const variant = listedAs.get(id);
      return [variant ? { ...copy, listedAs: variant } : copy];
    }),
  }));
}

/** An offer's present composition, in set order, for regenerating its texts over what it really
 * lists today. */
async function offerComposition(offerId: string): Promise<OfferComposition[]> {
  const sets = await prisma.offerSet.findMany({
    where: { offerId },
    select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } },
    orderBy: OFFER_SETS_ORDER_BY,
  });
  return sets.map((s) => ({ title: s.title, itemIds: orderedItemIds(s.items) }));
}

/** The copies `itemIds` normalised for the title engine, in the caller's order (so a regenerated
 * title is stable) and resolved in `language`. Shared by generation and preview so the two can
 * never drift. */
async function titleCopies(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  language: string | null
) {
  const byId = await titleCopiesById(ownerId, collectionId, itemIds, language);
  return itemIds.map((id) => byId.get(id)).filter((c) => c != null);
}

/** The title a set of `itemIds` would be given on this offer's platform, without writing anything
 * (#297/#298). Returns the title split into segments — the ones resolved from untranslated text are
 * flagged (#298) — the tokens that fell back, for the preview's summary line, and the entity fields
 * behind them, which the dialog offers to fill in place (#299).
 *
 * `language` overrides the platform's listing language, which is how the compose dialog previews a
 * title in another language (#297). Null `segments` means the platform has no template configured:
 * there is nothing to preview and the set keeps its derived label (#209). */
export async function previewOfferTitle(
  ownerId: string,
  offerId: string,
  itemIds: string[],
  language?: string | null
): Promise<OfferTitlePreview | null> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const { titleTemplate, titleLanguage } = await assertPlatform(ref.collectionId, ref.platformId);
  if (!titleTemplate?.trim() || itemIds.length === 0) return null;
  const effectiveLanguage = language === undefined ? titleLanguage : language;
  const copies = await titleCopies(ownerId, ref.collectionId, itemIds, effectiveLanguage);
  return {
    segments: renderTitleTemplateSegments(titleTemplate, copies),
    fallbackTokens: titleFallbackTokens(titleTemplate, copies),
    language: effectiveLanguage,
    gaps: titleFallbacks(titleTemplate, copies),
  };
}

/** What {@link previewOfferTitle} hands the compose dialog: the flagged title (#298) plus the gaps
 * it can fill in place (#299). */
export interface OfferTitlePreview {
  segments: TitleSegment[];
  fallbackTokens: string[];
  /** The language the preview resolved in — null for the collection's default, where nothing can
   * fall back and `gaps` is therefore always empty. */
  language: string | null;
  gaps: TitleFallback[];
}

/** The entity translations missing behind an offer's **already generated** texts (#299): every gap
 * the platform's title, description and private-note templates surface over the offer's present
 * composition, in the platform's own listing language.
 *
 * That language rather than a per-regeneration override (#297): what the offer is listed in is the
 * platform's language, and a one-off regeneration in another language is exactly that — one-off.
 * Empty for a platform with no templates, an empty offer, or a collection listing only in its own
 * default language. */
export async function offerTranslationGaps(
  ownerId: string,
  offerId: string
): Promise<{ language: string | null; gaps: TitleFallback[] }> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const templates = await assertPlatform(ref.collectionId, ref.platformId);
  const language = templates.titleLanguage;
  const composition = await offerComposition(offerId);
  if (!language || composition.length === 0) return { language, gaps: [] };
  const sets = await templateSets(ownerId, ref.collectionId, composition, language);
  const copies = sets.flatMap((s) => [...s.copies]);
  const gaps: TitleFallback[] = [
    ...(templates.titleTemplate?.trim() ? titleFallbacks(templates.titleTemplate, copies) : []),
    ...listingFallbacks(templates.descriptionTemplate, sets),
    ...listingFallbacks(templates.privateNoteTemplate, sets),
  ];
  // The three templates overlap heavily — a description usually repeats the title's tokens — so the
  // union is deduplicated on the entity row, exactly as each template's own list is.
  return { language, gaps: uniqueGaps(gaps) };
}

/**
 * The titles of `offerIds` as their title template renders them in `language` (#2603), without writing
 * anything — what a proposal shows its buyer in the buyer's language while each lot keeps its own
 * stored title. Only a title that **follows** its template is rendered: one written by hand
 * (`nameEdited`) is the collector's words and is returned as written, and so is one never generated
 * (null) or one whose template ({@link effectiveTemplate} — the offer's own, else its platform's) is
 * gone — and so is one whose platform already lists in `language`, the words it holds being the
 * template's in that language. `language` null is the collection's own default language. One copy
 * read for all of them. Keyed by offer id; an offer not in the collection is absent.
 */
export async function offerTitlesInLanguage(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  language: string | null
): Promise<Map<string, string | null>> {
  await assertCollectionOwner(ownerId, collectionId);
  const out = new Map<string, string | null>();
  if (offerIds.length === 0) return out;
  const { defaultLanguage } = await prisma.collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { defaultLanguage: true },
  });
  const home = normalizeLanguage(defaultLanguage);
  const target = normalizeLanguage(language) ?? home;
  const offers = await prisma.offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: {
      id: true,
      platformId: true,
      name: true,
      nameEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
      sets: { select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } }, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const platforms = new Map<string, PlatformTemplates>();
  for (const platformId of new Set(offers.map((o) => o.platformId))) {
    platforms.set(platformId, await assertPlatform(collectionId, platformId));
  }
  const rendered = offers.flatMap((offer) => {
    const listedIn = normalizeLanguage(platforms.get(offer.platformId)!.titleLanguage) ?? home;
    if (offer.nameEdited || offer.name === null || listedIn === target) {
      out.set(offer.id, offer.name);
      return [];
    }
    const template = effectiveTemplate("name", offer, platforms.get(offer.platformId)!);
    if (!template?.trim()) {
      out.set(offer.id, offer.name);
      return [];
    }
    const composition = offer.sets.map((set) => ({ title: set.title, itemIds: orderedItemIds(set.items) }));
    return [{ offer, template, composition }];
  });
  if (rendered.length === 0) return out;
  const itemIds = [...new Set(rendered.flatMap((r) => r.composition.flatMap((set) => set.itemIds)))];
  const byId = await titleCopiesById(ownerId, collectionId, itemIds, target === home ? null : target);
  for (const { offer, template, composition } of rendered) {
    const sets: TemplateSet[] = composition.map((set) => ({
      title: set.title,
      copies: set.itemIds.flatMap((id) => {
        const copy = byId.get(id);
        return copy ? [copy] : [];
      }),
    }));
    // An offer whose copies render to nothing keeps its words rather than losing its title.
    out.set(offer.id, renderOfferTitle(template, sets) ?? offer.name);
  }
  return out;
}

/** Where an offer's title and description stand against their templates (#1983). */
export interface OfferTextStatus {
  /** The title or the description was written by hand (`*Edited`), so only an explicit regenerate
   *  replaces it. */
  handWritten: boolean;
  /** A text still following its template reads otherwise than the template renders now — a template
   *  changed since, or a translation entered where nothing re-rendered it. A hand-written text is
   *  never out of date: it was never the template's. */
  outOfDate: boolean;
}

/**
 * The title and description of each offer measured against what their templates would render now,
 * writing nothing (#1983) — what a Facebook post's screen marks its lots by before *Regenerate lot
 * texts*. A field counts as out of date exactly when {@link syncGeneratedTexts} would rewrite it:
 * it follows its template (not `*Edited`), there is a template ({@link effectiveTemplate}), the render
 * is not empty, and it differs from what is stored. Terminal offers are never out of date, since
 * nothing rewrites them on its own.
 */
export async function offersTextStatus(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, OfferTextStatus>> {
  await assertCollectionOwner(ownerId, collectionId);
  const out = new Map<string, OfferTextStatus>();
  if (offerIds.length === 0) return out;
  const offers = await prisma.offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: {
      id: true,
      platformId: true,
      state: true,
      name: true,
      nameEdited: true,
      description: true,
      descriptionEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
    },
  });
  const platforms = new Map<string, Awaited<ReturnType<typeof assertPlatform>>>();
  for (const platformId of new Set(offers.map((o) => o.platformId))) {
    platforms.set(platformId, await assertPlatform(collectionId, platformId));
  }
  for (const offer of offers) {
    const handWritten = offer.nameEdited || offer.descriptionEdited;
    const platform = platforms.get(offer.platformId)!;
    const titleTemplate = offer.nameEdited ? null : effectiveTemplate("name", offer, platform);
    const descriptionTemplate = offer.descriptionEdited ? null : effectiveTemplate("description", offer, platform);
    if ((isOfferState(offer.state) && isTerminalState(offer.state)) || (!titleTemplate?.trim() && !descriptionTemplate?.trim())) {
      out.set(offer.id, { handWritten, outOfDate: false });
      continue;
    }
    const texts = await generateListingTexts(
      ownerId,
      collectionId,
      await offerComposition(offer.id),
      { titleTemplate, descriptionTemplate, privateNoteTemplate: null, titleLanguage: platform.titleLanguage },
      platform.titleLanguage,
      offer.id,
      platform.platformModule
    );
    const differs = (rendered: string | null, stored: string | null) => rendered !== null && rendered !== stored;
    out.set(offer.id, {
      handWritten,
      outOfDate: differs(texts.name, offer.name) || differs(texts.description, offer.description),
    });
  }
  return out;
}

// ── "Needs action" derivation (ADR-0013 §4) ──────────────────────────────────

/** Which of the collisions flagged an offer (#367) — see {@link NeedsActionRow}. A copy sold elsewhere
 * is two reasons, told apart by the offer's state (#1876): a live listing selling it, and an offer
 * still being prepared that holds it. */
export type OfferActionReason =
  | "sold-elsewhere"
  | "prepared-sold-elsewhere"
  | "bidding-conflict"
  | "platform-sale-conflict";

/** One flagged offer as the notification centre lists it: what to call it, where it is listed, and
 * how many of its copies this reason accounts for. */
export interface OfferNeedingAction {
  offerId: string;
  /** The stored listing title (#209), or the derived label while it has none — `offerDisplayLabel`,
   * the same fallback every offer surface that prints **one** string for an offer makes.
   *
   * That sentence was false when it was first written here: four surfaces spelled this expression
   * out by hand and three more named an offer by its contents alone. #1024 made it true — the rule
   * is spelled once, in `offer-set-rules.ts`, and the surfaces that name an offer differently say
   * there why. A surface with room for two lines hands `name` and `label` over separately instead
   * and composes them itself (#1023); that is not this fallback being skipped. */
  label: string;
  platformName: string;
  /** Copies affected **by this reason**, not the row's whole dead count. */
  count: number;
}

/** The flagged offers per reason: the full count, and the worst few of them. */
export type OffersNeedingAction = Record<
  OfferActionReason,
  { total: number; offers: OfferNeedingAction[] }
>;

/**
 * The needs-action flag split into the two things it actually reports (#367), for the notification
 * centre.
 *
 * One pass over {@link needsActionRows} feeds both buckets, and the offers named by either are
 * fetched and labelled together: the derived label needs the collection's area tree (#379), and
 * reading it twice for what is one panel would be two reads for one screen.
 *
 * Ordered **worst first** — most affected copies, then offer id so a tie cannot reorder between two
 * refreshes — because the panel shows the head of the list and the head should be the one to deal
 * with first.
 */
export async function offersNeedingAction(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<OffersNeedingAction> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await needsActionRows(collectionId);

  function bucket(countOf: (row: NeedsActionRow) => number) {
    const flagged = rows
      .filter((r) => countOf(r) > 0)
      .sort((a, b) => countOf(b) - countOf(a) || a.offerId.localeCompare(b.offerId));
    return { total: flagged.length, head: flagged.slice(0, limit), countOf };
  }

  // Split by state (#1876): a live listing is selling the copy, a prepared offer is only about to.
  const sold = bucket((r) => (isLiveState(r.state) ? r.soldCount : 0));
  const preparedSold = bucket((r) => (isPreparedState(r.state) ? r.soldCount : 0));
  const bidding = bucket((r) => r.biddingCount);
  const platformSale = bucket((r) => r.platformSaleCount);

  const ids = [
    ...new Set(
      [...sold.head, ...preparedSold.head, ...bidding.head, ...platformSale.head].map(
        (r) => r.offerId
      )
    ),
  ];
  const offers = ids.length
    ? await prisma.offer.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          platform: { select: { name: true } },
          sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
        },
      })
    : [];
  // Only where something is actually unnamed: since #365/#380 a listing is titled on its first
  // composition change, so the tree read is usually not needed at all.
  const labeller = offers.some((o) => !o.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(
    offers.map((o) => [
      o.id,
      { label: offerDisplayLabel(o.name, o.sets, labeller), platformName: o.platform.name },
    ])
  );

  function resolve(b: ReturnType<typeof bucket>) {
    return {
      total: b.total,
      offers: b.head.flatMap((row) => {
        const offer = byId.get(row.offerId);
        return offer
          ? [{ offerId: row.offerId, ...offer, count: b.countOf(row) }]
          : [];
      }),
    };
  }

  return {
    "sold-elsewhere": resolve(sold),
    "prepared-sold-elsewhere": resolve(preparedSold),
    "bidding-conflict": resolve(bidding),
    "platform-sale-conflict": resolve(platformSale),
  };
}

/** One live listing that no longer matches its offer (#542), as the notification centre lists it. */
export interface ChangedListingOffer {
  offerId: string;
  label: string;
  platformName: string;
  /** When it started diverging — the first change since the listing was last in step. */
  changedAt: Date;
  /** `pending`, `active` or `paused`, so the row can say a paused or pending listing is not in front
   * of buyers right now. */
  state: OfferState;
}

/**
 * Live listings changed since they were posted (#542), oldest divergence first.
 *
 * Oldest first, unlike the notice groups beside it: this is not news, it is a backlog, and the one
 * that has been wrong longest is the one that has been costing the longest. It never expires of its
 * own accord either — nothing in the app can observe a marketplace being corrected — so it leaves
 * only when the update is pushed, the offer is republished, or the collector says it is in step.
 */
export async function offersWithChangedListing(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: ChangedListingOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = { collectionId, ...LISTING_DRIFT_WHERE };
  const [total, rows] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.findMany({
      where,
      orderBy: [{ listingContentChangedAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        name: true,
        state: true,
        listingContentChangedAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      // Non-null by the `where`.
      changedAt: row.listingContentChangedAt!,
      state: (isOfferState(row.state) ? row.state : "active") as OfferState,
    })),
  };
}

/** One sold offer whose listing is still up on its own platform (#2343), as the notification centre
 * lists it. */
export interface ListingToCloseOffer {
  offerId: string;
  label: string;
  platformName: string;
  /** When it sold through the sale on another platform. */
  soldAt: Date;
}

/**
 * Sold offers whose listing is still up on their own platform (#2343), oldest first — a backlog, as
 * the changed listings above are, which nothing in the app can see being put right: it leaves only
 * when the collector says the listing is closed.
 */
export async function offersWithListingToClose(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: ListingToCloseOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = { collectionId, ...LISTING_TO_CLOSE_WHERE };
  const [total, rows] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.findMany({
      where,
      orderBy: [{ listingToCloseAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        name: true,
        listingToCloseAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      // Non-null by the `where`.
      soldAt: row.listingToCloseAt!,
    })),
  };
}

/** One auction a connected platform reported on (#481), as the notification centre lists it. */
export interface OfferWithObservedBid {
  offerId: string;
  label: string;
  platformName: string;
  /** How many have bid, as the sync last read it. */
  bidderCount: number;
  /** The standing bid and its currency — the figure the sync wrote. */
  price: string;
  currency: string;
  /** When that figure was last confirmed against the platform. Null where the bid itself could not
   * be written (a listing quoted in another currency), the count having been the only observation. */
  checkedAt: Date | null;
}

/**
 * The two things the notification centre asks about an auction the app flagged itself (#481).
 *
 * - `notice` — **the app just did this**, and the collector has not seen it yet. An event, not a
 *   state: a hundred running auctions with bids on them are a hundred things already known, and a
 *   panel that listed them all until they closed would say nothing at all. The row leaves when the
 *   notice is acknowledged (opening the offer is that), or when the offer stops being live.
 * - `withdrawn` — the flag stands on an auction the platform now reports **no bidders** on, a bid
 *   having been cancelled. This one does not expire, because it is the one case where the flag is
 *   genuinely waiting on a decision: stock is being held out of every other listing for a bid that
 *   no longer exists, and only the collector can clear it (#215).
 *
 * The two never overlap: a fresh notice is raised with a bidder on the listing.
 *
 * Live offers only. A sold or withdrawn listing is not something to be told about again, and the
 * flag on it has already done its work.
 */
export type BiddingNoticeKind = "notice" | "withdrawn";

export async function offersWithObservedBidding(
  ownerId: string,
  collectionId: string,
  kind: BiddingNoticeKind,
  limit: number
): Promise<{ total: number; offers: OfferWithObservedBid[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where = {
    collectionId,
    state: "active",
    inActiveBidding: true,
    ...(kind === "notice"
      ? { biddingNoticeAt: { not: null } }
      : // Only ever a *sync-observed* zero: `bidderCount` is null on everything no sync has read,
        // so an offer flagged by hand on a platform with no connection is never claimed to have
        // lost a bid it was never known to have.
        { bidderCount: 0 }),
  } as const;

  const [total, rows] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.findMany({
      where,
      // Newest first — the notice raised last, or the withdrawal seen last.
      orderBy: [
        kind === "notice" ? { biddingNoticeAt: "desc" } : { priceCheckedAt: "desc" },
        { offerNo: "desc" },
      ],
      take: limit,
      select: {
        id: true,
        name: true,
        price: true,
        currency: true,
        bidderCount: true,
        priceCheckedAt: true,
        biddingNoticeAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      bidderCount: row.bidderCount ?? 0,
      price: row.price.toFixed(2),
      currency: row.currency,
      // The date the row is *about*: when the app raised the notice, or when it last confirmed the
      // bidding on an auction whose bid has gone.
      checkedAt: kind === "notice" ? (row.biddingNoticeAt ?? row.priceCheckedAt) : row.priceCheckedAt,
    })),
  };
}

/** One listing sold on a connected platform, as the notification centre lists it (#499). */
export interface PlatformSaleOffer {
  offerId: string;
  label: string;
  platformName: string;
  orderId: string;
  paymentStatus: Exclude<AllegroPaymentStatus, "cancelled">;
  boughtAt: Date;
}

/**
 * Listings sold on a connected platform with no sale recorded here (#499), for the bell.
 *
 * The same set the offer list's own chip shows — {@link unrecordedPlatformSales} — read
 * **longest-waiting first**: an order from last week with the copies still listed elsewhere is worse
 * than one from this morning, and nothing else will bring it up again on its own.
 */
export async function offersWithPlatformSale(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: PlatformSaleOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const sales = [...(await unrecordedPlatformSales(collectionId)).entries()].sort(
    ([, a], [, b]) => a.boughtAt.getTime() - b.boughtAt.getTime()
  );
  if (sales.length === 0) return { total: 0, offers: [] };

  const head = sales.slice(0, limit);
  const rows = await prisma.offer.findMany({
    where: { id: { in: head.map(([offerId]) => offerId) } },
    select: {
      id: true,
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(rows.map((row) => [row.id, row]));

  return {
    total: sales.length,
    offers: head.flatMap(([offerId, sale]) => {
      const row = byId.get(offerId);
      return row
        ? [
            {
              offerId,
              label: offerDisplayLabel(row.name, row.sets, labeller),
              platformName: row.platform.name,
              ...sale,
            },
          ]
        : [];
    }),
  };
}

/** One auction that ended with a bid on it and is still waiting to be resolved (#490). */
export interface EndedAuctionOffer {
  offerId: string;
  /** The offer's own number (#416) — the Dashboard prints it beside the title (#1811). */
  offerNo: number;
  label: string;
  platformName: string;
  /** The standing bid the listing closed at, and its currency. */
  price: string;
  currency: string;
  /** When it closed — what the row is *about*, and what the panel ages ("2 days ago"). */
  endsAt: Date;
}

/**
 * Auctions the notification centre reports as needing resolution (#490).
 *
 * The same set the offer list's own chip shows — {@link endedAuctionWhere}, so "see all" lands on
 * exactly the rows counted here — read **longest closed first**: an auction that ended a week ago
 * with a buyer waiting is worse than one that ended an hour ago, and nothing else on this screen
 * will bring it up again.
 */
export async function offersWithEndedAuction(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: EndedAuctionOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = {
    collectionId,
    AND: endedAuctionWhere(new Date()),
  };

  const [total, rows] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.findMany({
      where,
      orderBy: [{ endsAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        offerNo: true,
        name: true,
        price: true,
        currency: true,
        endsAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      offerNo: row.offerNo,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      price: row.price.toFixed(2),
      currency: row.currency,
      // Non-null by the `where` — an auction with no closing time is never in this set.
      endsAt: row.endsAt!,
    })),
  };
}

/** One offer waiting on the collector, as the Dashboard's *Offers to handle* lists it (#1811). */
export interface WaitingOffer {
  offerId: string;
  offerNo: number;
  label: string;
  platformName: string;
  /** The instant the row is aged from — see {@link WaitingOfferAge} — or null where none is known. */
  since: Date | null;
}

/**
 * What a waiting offer is aged by, and read oldest first by (#1811):
 *
 * - `state` — when it entered the state it is in (`stateChangedAt`): a Ready offer waiting to be
 *   published, a Pending one waiting for its administrator;
 * - `posted` — when it was last put up ({@link lastPostedOn}): a quick buy due for a refresh, whose
 *   state has not changed since it first went live however often it was reposted.
 */
export type WaitingOfferAge = "state" | "posted";

/**
 * The offers a filter of the offers list selects, **oldest first** — the Dashboard's read (#1811).
 *
 * The set is the list's own: the same overlays resolved the same way and handed to the same
 * `offerListWhere` as {@link listOffersPaginated} and {@link countOffers}, so a group's count is the
 * number of rows its *see all* link opens. Only the order is the Dashboard's — work waiting is read
 * longest-waiting first, where the list is read newest first.
 *
 * The ordering instant is read for every match and sorted here rather than in the database: the
 * posting instant is the later of two columns, which `orderBy` cannot say, and these are groups of
 * work waiting rather than the collection. Only the head is labelled.
 */
export async function offersWaiting(
  ownerId: string,
  collectionId: string,
  filters: Pick<OfferListFilters, "states" | "needsRefresh">,
  age: WaitingOfferAge,
  limit: number
): Promise<{ total: number; offers: WaitingOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const overlays = await resolveOfferOverlays(collectionId, filters);
  if (overlays.ids?.length === 0) return { total: 0, offers: [] };

  const matches = await prisma.offer.findMany({
    where: offerListWhere(
      collectionId,
      filters,
      overlays.ids,
      overlays.platformSoldIds,
      overlays.refreshWhere
    ),
    select: { id: true, offerNo: true, stateChangedAt: true, listingDate: true, lastPostedAt: true },
  });
  const sinceOf = (row: (typeof matches)[number]): Date | null =>
    age === "state" ? row.stateChangedAt : lastPostedOn(row.listingDate, row.lastPostedAt);
  const head = matches
    .map((row) => ({ id: row.id, offerNo: row.offerNo, since: sinceOf(row) }))
    // Oldest first; an unknown instant last, and the offer number between two of the same instant
    // so a tie cannot reorder between two refreshes.
    .sort(
      (a, b) =>
        (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity) || a.offerNo - b.offerNo
    )
    .slice(0, limit);

  const labelled = await labelWaitingOffers(collectionId, head);
  return { total: matches.length, offers: labelled.map(({ offer }) => offer) };
}

/**
 * The Dashboard's *Colnect prices to review* (#3046): the live Colnect offers due for a price
 * review, read through {@link offersDueForPriceReview} — the Listing *Price review* tab's own
 * derivation, so the count is the tab's. Longest due first; each row says why it is due. `null`
 * when no Colnect platform states a review period: the review is off, and the group is not shown.
 */
export async function offersDueForPriceReviewForDashboard(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: (WaitingOffer & { reason: PriceReviewReason })[] } | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const enabled = await prisma.platform.count({
    where: { collectionId, platformModule: COLNECT_PLATFORM_MODULE, priceReviewDays: { not: null } },
  });
  if (enabled === 0) return null;
  const due = await offersDueForPriceReview(collectionId);
  const head = [...due.entries()]
    .map(([id, d]) => ({ id, since: d.status.dueSince, reason: d.reason }))
    .sort((a, b) => (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity) || a.id.localeCompare(b.id))
    .slice(0, limit);
  const labelled = await labelWaitingOffers(collectionId, head);
  return { total: due.size, offers: labelled.map(({ offer, row }) => ({ ...offer, reason: row.reason })) };
}

/** Names the head of a waiting group — number, title (or derived label) and platform — in the
 *  head's own order, each beside the row it was made from. */
async function labelWaitingOffers<T extends { id: string; since: Date | null }>(
  collectionId: string,
  head: readonly T[]
): Promise<{ offer: WaitingOffer; row: T }[]> {
  if (head.length === 0) return [];
  const offers = await prisma.offer.findMany({
    where: { id: { in: head.map((row) => row.id) } },
    select: {
      id: true,
      offerNo: true,
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labeller = offers.some((o) => !o.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(offers.map((o) => [o.id, o]));
  return head.flatMap((row) => {
    const offer = byId.get(row.id);
    return offer
      ? [
          {
            offer: {
              offerId: row.id,
              offerNo: offer.offerNo,
              label: offerDisplayLabel(offer.name, offer.sets, labeller),
              platformName: offer.platform.name,
              since: row.since,
            },
            row,
          },
        ]
      : [];
  });
}

/** Why an offer needs action (#1811): one of the bell's collisions (#367, #1876), its listing
 *  having changed since it went up (#542), or a sold offer's listing still up on its own platform
 *  (#2343). */
export type OfferNeedsActionReason = OfferActionReason | "listing-changed" | "listing-to-close";

/** One offer of the *Needs action* set, with the reason it is listed under. */
export interface NeedsActionOffer extends WaitingOffer {
  reason: OfferNeedsActionReason;
}

/**
 * The offers list's *Needs action* set as one group, for the Dashboard (#1811) — the bell's five
 * groups (`offer-sold-elsewhere`, `offer-prepared-sold-elsewhere`, `offer-bidding-conflict`,
 * `offer-platform-sale-conflict`, `offer-listing-changed`) read from the same two derivations and put back together.
 *
 * - **The set** is the union `resolveOfferOverlays` makes for `needsAction=1`: {@link needsActionRows}
 *   and the drift `where`, so the count is the rows the group's link opens and each row is one the
 *   bell reports.
 * - **One row per offer**, under its worst reason: a collision is a double sale waiting to happen
 *   and the bell's red, so **collisions come first**, worst first as the bell reads them (most
 *   affected copies); then the offers still being prepared with a copy sold elsewhere (#1876), the
 *   bell's amber; then the listings changed since they went up, longest wrong first — again the
 *   bell's order.
 * - **The instant** is when a changed listing started diverging. A collision carries none: nothing
 *   records when the copy went elsewhere, and the bell does not age it either.
 */
export async function offersNeedingActionForDashboard(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: NeedsActionOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const [collisions, drifted, toClose] = await Promise.all([
    needsActionRows(collectionId),
    prisma.offer.findMany({
      where: { collectionId, ...LISTING_DRIFT_WHERE },
      orderBy: [{ listingContentChangedAt: "asc" }, { offerNo: "desc" }],
      select: { id: true, listingContentChangedAt: true },
    }),
    prisma.offer.findMany({
      where: { collectionId, ...LISTING_TO_CLOSE_WHERE },
      orderBy: [{ listingToCloseAt: "asc" }, { offerNo: "desc" }],
      select: { id: true, listingToCloseAt: true },
    }),
  ]);

  // The bell's own order of the three, which is also the order of what each one has lost.
  const reasonOf = (row: NeedsActionRow): OfferActionReason =>
    row.soldCount > 0
      ? "sold-elsewhere"
      : row.biddingCount > 0
        ? "bidding-conflict"
        : "platform-sale-conflict";
  const byWorst = (a: NeedsActionRow, b: NeedsActionRow) =>
    b.deadCount - a.deadCount || a.offerId.localeCompare(b.offerId);
  const counted = collisions.filter(
    (row) => row.soldCount + row.biddingCount + row.platformSaleCount > 0
  );
  const flagged = counted
    .filter((row) => isLiveState(row.state))
    .sort(byWorst)
    .map((row) => ({
      id: row.offerId,
      reason: reasonOf(row) as OfferNeedsActionReason,
      since: null as Date | null,
    }));
  // An offer still being prepared is the bell's amber (#1876), so it follows the red collisions and
  // leads the changed listings, as the bell's own groups read.
  const prepared = counted
    .filter((row) => isPreparedState(row.state))
    .sort(byWorst)
    .map((row) => ({
      id: row.offerId,
      reason: "prepared-sold-elsewhere" as OfferNeedsActionReason,
      since: null as Date | null,
    }));
  const collided = new Set([...flagged, ...prepared].map((row) => row.id));
  // A sold offer is never a collision (those read live offers only) nor a changed listing (listed
  // states only), so the listings to close (#2343) need no de-duplication. They follow the red
  // collisions — the bell grades them red too, a listing still offering what has gone — and lead the
  // amber.
  const closing = toClose.map((row) => ({
    id: row.id,
    reason: "listing-to-close" as OfferNeedsActionReason,
    since: row.listingToCloseAt,
  }));
  const ordered = [
    ...flagged,
    ...closing,
    ...prepared,
    ...drifted
      .filter((row) => !collided.has(row.id))
      .map((row) => ({
        id: row.id,
        reason: "listing-changed" as OfferNeedsActionReason,
        since: row.listingContentChangedAt,
      })),
  ];

  const labelled = await labelWaitingOffers(collectionId, ordered.slice(0, limit));
  return {
    total: ordered.length,
    offers: labelled.map(({ offer, row }) => ({ ...offer, reason: row.reason })),
  };
}

// ── Collision lookup (non-blocking warning) ─────────────────────────────────

export interface OfferCollision {
  offerId: string;
  /** What to call the offer the warning is about: the stored listing title, else the label derived
   * from its sets (`offerDisplayLabel`). One string, because the warning is a sentence naming the
   * listings inline rather than a row with two lines to give them — so it makes the fallback rather
   * than handing both fields over. It read the derived label alone until #1024, which is how the
   * selection bar's *Add to #3008 instead* could name a listing by its title while this warning
   * named the same listing by its contents. */
  offerLabel: string;
  platformName: string;
  /** How many of the candidate copies this active offer also lists. */
  sharedCount: number;
}

/**
 * **Live** offers on the same platform whose sets already list one of `itemIds` (ADR-0013 —
 * you normally keep at most one active listing of a copy per platform). Live is `active` or
 * `pending` (#1778): a listing waiting for approval goes up the moment it is approved. A *warning*
 * the compose dialog surfaces; nothing is blocked. `excludeOfferId` skips the offer being composed.
 */
export async function findOfferCollisions(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  platformId: string,
  excludeOfferId?: string
): Promise<OfferCollision[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const targets = new Set(itemIds);
  if (targets.size === 0) return [];

  const offers = await prisma.offer.findMany({
    where: {
      collectionId,
      platformId,
      state: { in: [...LIVE_OFFER_STATES] },
      ...(excludeOfferId ? { id: { not: excludeOfferId } } : {}),
      sets: { some: { items: { some: { itemId: { in: itemIds } } } } },
    },
    select: {
      id: true,
      // The stored listing title (#1024) — one scalar on a row this read already loads, so the
      // warning names a listing the way every other offer surface names it.
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });

  const labeller = await makeOfferLabeller(collectionId);
  const collisions: OfferCollision[] = [];
  for (const offer of offers) {
    const items = new Set(offer.sets.flatMap((s) => s.items.map((li) => li.itemId)));
    const shared = [...targets].filter((id) => items.has(id)).length;
    if (shared > 0) {
      collisions.push({
        offerId: offer.id,
        offerLabel: offerDisplayLabel(offer.name, offer.sets, labeller),
        platformName: offer.platform.name,
        sharedCount: shared,
      });
    }
  }
  return collisions;
}

// ── The Prepare screen's writes: prices and publishing (#1894) ─────────────────────────

/** Which figure a bulk *Use … price* gives an offer: its Estimated value (#1894) or its Cost (#2826). */
export type PriceFigureSource = "estimated" | "cost";

/**
 * *Use estimated price* (#1894) and *Use cost as price* (#2826): each of these offers that has **no
 * stated price yet** takes its Estimated value (#1829) or its Cost (#378) — the figure the price table
 * shows, computed now rather than taken from the screen — **raised to the platform's minimum price**
 * where it falls below it (the owner, 2026-12-06). The stated figure is the asking price of a quick
 * buy and the starting price of an auction (#449), through {@link patchOffer} as a click on the table
 * writes it.
 *
 * An offer that has since been given a price is left as it is and named, as is one with no figure to
 * take; refusals are collected per offer (#323), never thrown for the batch. `raised` names the
 * offers that were given the minimum instead of their figure.
 */
export async function applyFigurePrices(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  source: PriceFigureSource
): Promise<{ succeeded: string[]; skipped: { offerId: string; message: string }[]; raised: string[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const offers = await readPrepareOffers(ownerId, collectionId, offerIds);
  const found = new Map(offers.map((o) => [o.id, o]));
  const succeeded: string[] = [];
  const raised: string[] = [];
  const skipped: { offerId: string; message: string }[] = [];
  for (const offerId of offerIds) {
    const offer = found.get(offerId);
    if (!offer) {
      skipped.push({ offerId, message: "Not being prepared any more." });
      continue;
    }
    const auction = isAuctionListing(offer.listingType);
    if (pricingReadyFor(offer.listingType, "ready", offer.price, offer.startingPrice)) {
      skipped.push({ offerId, message: `Already has ${auction ? "a starting price" : "a price"}.` });
      continue;
    }
    const figure = source === "estimated" ? offer.suggestedPrice : offer.costPrice;
    if (figure === null) {
      skipped.push({
        offerId,
        message:
          source === "estimated"
            ? offer.estimatePartial
              ? `No estimated value to use — only ${describePartialEstimate(offer.estimatePartial)} have a catalogue value.`
              : "No estimated value to use — its copies carry no catalogue value."
            : offer.costUnconvertible
              ? `No cost to use — no exchange rate converts it into ${offer.currency}.`
              : "No cost to use — none of its copies has a known cost.",
      });
      continue;
    }
    const { price, raised: wasRaised } = atLeastMinimum(figure, offer.platformMinimumPrice);
    try {
      await patchOffer(ownerId, offerId, auction ? { startingPrice: price } : { price });
      succeeded.push(offerId);
      if (wasRaised) raised.push(offerId);
    } catch (e) {
      skipped.push({ offerId, message: e instanceof Error ? e.message : "Failed to set the price." });
    }
  }
  return { succeeded, skipped, raised };
}

/**
 * *Clear prices* on the Listing screen (#3041, the owner 2026-12-12): each of these offers being
 * prepared loses its stated price — the asking price of a quick buy, the starting price of an auction
 * (#449) — through {@link patchOffer}, as emptying the row's price field does, so a batch can be priced
 * again from nothing. Only the app's figure changes; nothing is sent anywhere. A Ready offer keeps its
 * price (a ready offer must have one, #336) and is named, as is one with no price to clear; refusals
 * are collected per offer (#323), never thrown for the batch.
 */
export async function clearOfferPrices(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<{ succeeded: string[]; skipped: { offerId: string; message: string }[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const offers = await prisma.offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: { id: true, state: true, listingType: true, price: true, startingPrice: true },
  });
  const found = new Map(offers.map((o) => [o.id, o]));
  const succeeded: string[] = [];
  const skipped: { offerId: string; message: string }[] = [];
  for (const offerId of offerIds) {
    const offer = found.get(offerId);
    if (!offer || (offer.state !== "preparing" && offer.state !== "ready")) {
      skipped.push({ offerId, message: "Not being prepared any more." });
      continue;
    }
    const listingType = offer.listingType as OfferListingType;
    const auction = isAuctionListing(listingType);
    if (!pricingReadyFor(listingType, "ready", offer.price.toFixed(2), offer.startingPrice?.toFixed(2) ?? null)) {
      skipped.push({ offerId, message: `Has no ${auction ? "starting price" : "price"} to clear.` });
      continue;
    }
    if (offer.state === "ready") {
      skipped.push({ offerId, message: "Ready offers keep their price — send it back to Preparing to clear it." });
      continue;
    }
    try {
      await patchOffer(ownerId, offerId, auction ? { startingPrice: null } : { price: "0.00" });
      succeeded.push(offerId);
    } catch (e) {
      skipped.push({ offerId, message: e instanceof Error ? e.message : "Failed to clear the price." });
    }
  }
  return { succeeded, skipped };
}

/** {@link applyFigurePrices} at the Estimated value — *Use estimated price* everywhere it is offered. */
export async function applyEstimatedPrices(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<{ succeeded: string[]; skipped: { offerId: string; message: string }[]; raised: string[] }> {
  return applyFigurePrices(ownerId, collectionId, offerIds, "estimated");
}

/**
 * The Colnect sale code a listing URL states (#696), checked against the collection before it is
 * stored.
 *
 * Derived rather than kept by hand, and derived **wherever the URL is written**, so the two can
 * never come to disagree: the URL is the address a person clicks and the code is the id the app
 * joins on, and a code left behind by a corrected URL would send #462's update to somebody else's
 * listing — the one step in the app that writes to a live marketplace. A URL naming no sale code
 * therefore clears the column rather than leaving the old one standing.
 *
 * A code another offer in this collection already holds is **refused by name**. The unique index is
 * the real guard, but a raw constraint violation says nothing a collector can act on, and the thing
 * that has actually happened — two offers claiming one live listing — is worth naming: one of them
 * has the wrong address recorded on it.
 */
async function resolveColnectSaleId(
  collectionId: string,
  /** The offer the code is about to be written to, excluded from the collision check — null while
   *  it is still being created, which excludes nothing. */
  offerId: string | null,
  url: string | null
): Promise<string | null> {
  const code = colnectSaleCode(url);
  if (!code) return null;
  const claimed = await prisma.offer.findFirst({
    where: {
      collectionId,
      colnectSaleId: code,
      ...(offerId ? { id: { not: offerId } } : {}),
    },
    select: { offerNo: true },
  });
  if (claimed) {
    throw new OfferActionBlockedError(
      "duplicate-listing",
      `Offer #${claimed.offerNo} is already recorded as this Colnect listing — one live listing belongs to one offer.`
    );
  }
  return code;
}

/**
 * Publish a prepared offer (#322): record the listing URL the platform gave back, then move
 * `ready → active`, which stamps the listing date (#320).
 *
 * The same step serves a listing that has to **wait for approval** (#1778), at both ends of the wait:
 * `ready → pending` records the link to the pending post, and `pending → active` — the approval —
 * records the final link in its place. Every one of them is a moment the platform hands over an
 * address, which is why they are one function rather than three.
 *
 * The URL is written **after** the transition so a refused publication — an offer that lost its last
 * set, or its price — leaves nothing behind: a listing URL on an offer that never went live would be
 * a false record of a live listing. `null` clears the field, and a listing may legitimately have no
 * URL yet (the platform hands one out only once the listing is approved); the header stays editable
 * afterwards either way.
 */
export async function publishOffer(
  ownerId: string,
  offerId: string,
  url: string | null,
  to: "active" | "pending" = "active"
): Promise<void> {
  // Asked **before** the transition (#696), even though `patchOffer` asks it again on the way in: a
  // collision refused after the offer had already gone Active would leave a live listing with no
  // address recorded on it, which is the very thing the URL-after-transition order exists to avoid.
  const ref = await assertOfferOwner(ownerId, offerId);
  await resolveColnectSaleId(ref.collectionId, offerId, url);
  const photoHold = await readPublishPhotoHold(offerId);
  if (photoHold) throw new OfferActionBlockedError("photos-generating", photoHold);
  await setOfferState(ownerId, offerId, to);
  await patchOffer(ownerId, offerId, { url });
}

/** What recording a listing did, so the caller can say so rather than guess (#412). */
export type OfferListedOutcome = "activated" | "url-recorded" | "unchanged";

/**
 * Record that this offer has been listed at `url` (#412) — the write-back behind the Assistant's
 * capture of the sale URL, and the one place the platform's own answer reaches the record.
 *
 * It is `publishOffer` with **one** difference: it is idempotent. The URL comes back once but may be
 * delivered twice — the page that handed the offer over publishes it when it is still on screen, and
 * the extension posts it when no page took the answer, both by design — so arriving second must be a
 * no-op and not a refusal.
 *
 *   • `ready` → publish exactly as the workspace does: transition first (which stamps the listing
 *     date, #320), then the URL, so a refused publication leaves no listing URL behind.
 *   • already `active` → the listing is already live. A **blank** URL is filled in, because that is
 *     the field this exists to save from being pasted by hand; one that is already recorded is left
 *     alone, since a URL on the record was either put there by the collector or by this same capture.
 *   • `pending` (#1778) → the same as `active`: a blank link is filled in, and nothing is approved —
 *     an address coming back says the listing was submitted, not that anybody accepted it.
 *   • anything else → refused. A paused, sold or preparing offer is not something a marketplace
 *     submission may quietly take live.
 */
export async function recordOfferListed(
  ownerId: string,
  collectionId: string,
  offerId: string,
  url: string
): Promise<OfferListedOutcome> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new OfferActionBlockedError("no-url", "A listing URL is required.");
  }
  const ref = await assertOfferOwner(ownerId, offerId);
  // The route's caller was authorized for one collection; an offer of another is not reached through
  // it, even the same owner's (#2743).
  if (ref.collectionId !== collectionId) throw new Error("Offer not found or access denied.");

  if (ref.state === "ready") {
    await publishOffer(ownerId, offerId, trimmed);
    return "activated";
  }
  if (ref.state === "active" || ref.state === "pending") {
    const row = await prisma.offer.findUnique({ where: { id: offerId }, select: { url: true } });
    if (row?.url) return "unchanged";
    await patchOffer(ownerId, offerId, { url: trimmed });
    return "url-recorded";
  }
  throw new OfferActionBlockedError(
    "bad-transition",
    `This offer is ${ref.state}, so a listing cannot be recorded against it.`
  );
}

/**
 * Post a quick buy again (#1718): the same offer, a new link. The collector has deleted the stale
 * post and put it up afresh; the offer keeps its number — so `{offer}` (#1694) and what buyers quote
 * still match — and its copies stay where they are. What moves on is the address, recorded as the
 * listing link, and *last posted*, which restarts the refresh count. The link it had, with the dates
 * it was up, goes into the offer's history; the first listing date is left as it was, since time to
 * sale is counted from it.
 *
 * Only an **active quick buy**: an auction ends of its own accord, and a paused listing is in front
 * of nobody. A lot of a Facebook post takes **every active quick-buy lot of that post** with it
 * (decided with the collector, 2026-10-09) — they are one post, so one repost — and an auction lot
 * beside them is left alone.
 *
 * A repost puts the current content in front of buyers, so it clears the changed-since-listed flag
 * (#542) as a first publication does.
 *
 * `to` is `pending` when the new post went to the group's administrator rather than straight up
 * (#1779), as a first post can: each listing goes back to Pending carrying the pending post's link,
 * and *last posted* is left for the approval to write — the refresh count starts when buyers can see
 * the post, not when it was sent. Approving it is the ordinary approval (`setOfferState`), which
 * keeps the first listing date of a listing already listed.
 */
export async function repostOffer(
  ownerId: string,
  offerId: string,
  url: string,
  to: "active" | "pending" = "active"
): Promise<{ reposted: number }> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new OfferActionBlockedError("no-url", "Paste the link of the new post.");
  }
  const ref = await assertOfferOwner(ownerId, offerId);
  if (!countsForRefresh(ref)) {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Only an active quick buy is posted again — an auction ends of its own accord."
    );
  }
  const own = await prisma.offer.findUniqueOrThrow({
    where: { id: offerId },
    select: { facebookPostId: true },
  });
  const listings = await prisma.offer.findMany({
    where: own.facebookPostId
      ? { facebookPostId: own.facebookPostId, state: "active", listingType: "fixed" }
      : { id: offerId },
    select: { id: true, url: true, listingDate: true, lastPostedAt: true },
  });
  // The listing's own id follows its address (#696), as on every URL write. A post of several lots
  // is a Facebook post, whose link names no Colnect sale; one that did would be refused by the
  // unique index rather than written to several offers.
  const colnectSaleId = await resolveColnectSaleId(ref.collectionId, offerId, trimmed);
  const now = new Date();
  await prisma.$transaction([
    prisma.offerPosting.createMany({
      data: listings.map((listing) => ({
        offerId: listing.id,
        url: listing.url,
        postedAt: lastPostedOn(listing.listingDate, listing.lastPostedAt),
        endedAt: now,
      })),
    }),
    prisma.offer.updateMany({
      where: { id: { in: listings.map((listing) => listing.id) } },
      data: {
        url: trimmed,
        colnectSaleId,
        listingContentChangedAt: null,
        ...(to === "pending" ? { state: "pending", stateChangedAt: now } : { lastPostedAt: now }),
      },
    }),
  ]);
  // A repost is a new publication (#1800): what went up again is the current template and figures —
  // the text the repost dialog showed — and that is what is frozen now, in place of the old post's.
  await freezeFacebookPostText(
    listings.map((listing) => listing.id),
    { onlyUnfrozen: false }
  );
  return { reposted: listings.length };
}

// ── Mutations ────────────────────────────────────────────────────────────────

export interface OfferInput {
  platformId: string;
  url: string | null;
  /** How the listing is sold (#449). A property of this listing, not of the platform — a marketplace
   * running both formats carries offers of either kind. Optional, defaulting to `fixed`: a caller
   * that says nothing is describing a quick buy, which is the only thing an offer could be before. */
  listingType?: OfferListingType;
  /** The listing's current figure — the asking price of a quick buy, the standing bid of an auction
   * (#449). Same column, same meaning to everything downstream: the live number. */
  price: string;
  /** First-offer fallback currency (#196): used only to set the platform's currency when it has
   * none yet. Ignored once the platform has a currency — the offer is locked to the platform's. */
  currency: string;
  /** What an auction opened at (#449), or null/absent — on a quick buy, and on an auction whose
   * opening figure was not noted. Storing it on a `fixed` listing would be a figure describing a
   * format this listing is not in, so the domain drops it there rather than keeping a contradiction. */
  startingPrice?: string | null;
  /** When an auction closes (#490), or null. Dropped on a quick buy for the same reason
   * `startingPrice` is: a fixed-price listing does not end of its own accord, and a date saying it
   * does would describe a format this listing is not in. On a connected platform the sync (#481)
   * keeps this current on its own — including through a marketplace's automatic relist. */
  endsAt?: Date | null;
  /** The date the listing went live (#257), or null when not recorded. Edited on the header form
   *  only: a new offer is not up, so it has none until **Publish** stamps it (#2322) —
   *  {@link NewOfferInput} states none. */
  listingDate: Date | null;
  /** The Facebook group the auction is in (#1544; ADR-0061) — required on the Facebook platform and
   * ignored on every other. */
  facebookGroupId?: string | null;
  /** A Facebook auction's bid increment (#1544), or null/absent for the group's default on create. */
  bidIncrement?: string | null;
  /** The title the collector gave the offer on the *New offer* form (#1794), create only. Absent is
   *  *not stated*: the platform's template titles it and keeps following the composition. Stated, it
   *  is the offer's title exactly as one written on the offer's own screen (#380): wording is
   *  `nameEdited`, and blank is no title, back on the template — saved empty, never filled in by the
   *  creation itself. Ignored by {@link updateOffer}, whose form has no title. */
  name?: string | null;
}

/**
 * What a new offer is made from (#2322): an {@link OfferInput} with no listing date — `null` is the
 * only one it may state — and, like the offer input itself, no status. Every offer the app makes starts `preparing` and goes through its
 * ordinary life from there: **Mark ready**, where its photos are made and its checks are asked, then
 * **Publish** / **Activate**, which stamps the listing date. A listing already up elsewhere is recorded
 * the same way. Settled with the collector on 2026-11-01, after a remembered *Active* had made every
 * later offer skip **Mark ready** unnoticed.
 */
export type NewOfferInput = Omit<OfferInput, "listingDate"> & { listingDate?: null };

/**
 * Everything a header form says about how an offer is priced (#449), resolved in one place so the
 * create, duplicate and edit paths cannot disagree about any of it.
 *
 * Three decisions live here:
 *
 * - **The format.** Taken from the form, falling back to the platform's own default (#449, the
 *   `defaultStartingPrice` rule of #362: read at creation and then owned by the offer) and then to
 *   `fixed`. An edit passes no platform defaults — switching platforms must not re-describe a
 *   listing that already exists.
 * - **The opening figure**, on an auction: the form's, else the platform's default starting price.
 *   That default exists only on an auction platform, which is why there is no fallback of any kind
 *   for a quick buy — its price follows from the goods, and the two suggestions that describe the
 *   goods already answer it.
 * - **No live price is invented.** An auction's `price` is an *observation* of the bidding, so a
 *   listing nobody has bid on carries none — the opening figure is never copied into it. That is
 *   what {@link pricingReadyFor} exists for: going live asks an auction for its *starting* price,
 *   not for a bid nobody has placed.
 * - **The auction-only pair.** A `fixed` listing clears both — the opening figure describes a format
 *   this listing is not in, and a quick buy's price is the seller's own, so nothing moves it behind
 *   their back and there is nothing to have last checked. An auction dates its price, the figure on
 *   the form having just been read off the listing; an undated bid is what the auction lot's
 *   `checkedAt` (#351) exists to prevent.
 */
function resolveOfferPricing(
  input: Pick<OfferInput, "listingType" | "startingPrice">,
  price: string,
  platformDefaults?: { defaultListingType: string | null; defaultStartingPrice: string | null }
): {
  listingType: OfferListingType;
  price: string;
  startingPrice: string | null;
  priceCheckedAt: Date | null;
} {
  const listingType = normalizeListingType(
    input.listingType ?? platformDefaults?.defaultListingType
  );
  if (!isAuctionListing(listingType)) {
    return { listingType, price, startingPrice: null, priceCheckedAt: null };
  }
  const submitted = input.startingPrice ?? null;
  const startingPrice =
    submitted && hasPrice(submitted) ? submitted : (platformDefaults?.defaultStartingPrice ?? submitted);
  return {
    listingType,
    price,
    startingPrice,
    priceCheckedAt: hasPrice(price) ? new Date() : null,
  };
}

/** The figure a live-bound offer is missing (#336, #449), or null when its pricing is complete: the
 * asking price on a quick buy, the **starting** price on an auction — whose current price is an
 * observation of the bidding and so is never required. Returned rather than thrown, because each
 * call site says it in its own words and the collector must be sent to the field that fixes it. */
function missingPriceField(
  listingType: OfferListingType,
  to: OfferState,
  price: string,
  startingPrice: string | null
): "asking price" | "starting price" | null {
  if (pricingReadyFor(listingType, to, price, startingPrice)) return null;
  return isAuctionListing(listingType) ? "starting price" : "asking price";
}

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
  const offerId = await prisma.$transaction(async (tx) => {
    const id = await writeOfferCreation(tx, prepared);
    await opts.inTransaction?.(tx, id);
    return id;
  });
  await finishOfferCreation(ownerId, offerId, prepared);
  return offerId;
}

/** The Facebook half of an offer (#1544), or the refusal it resolved to. */
function facebookOrRefuse(
  resolution: FacebookOfferResolution
): Extract<FacebookOfferResolution, { ok: true }> {
  if (!resolution.ok) throw new OfferActionBlockedError("facebook-group", resolution.message);
  return resolution;
}

/** How a Facebook offer is priced (#1544; ADR-0061 §6): sold as its group says where the form says
 *  nothing — an auction or, since #1671, a quick buy — and an auction opening at the group's amount
 *  where the form states none: the platform's own `defaultListingType` and `defaultStartingPrice`
 *  rule (#362, #449), with the group's settings in their place. Anything else is the platform's
 *  ordinary resolution. */
function facebookPricingDefaults(
  platform: { defaultListingType: string | null; defaultStartingPrice: string | null },
  facebook: Extract<FacebookOfferResolution, { ok: true }>
): { defaultListingType: string | null; defaultStartingPrice: string | null } {
  if (!facebook.facebookGroupId) return platform;
  return { defaultListingType: facebook.listingType, defaultStartingPrice: facebook.defaultStartingPrice };
}

/** A Facebook offer's bid increment as it is stored: an auction's, and none on a quick buy (#1671),
 *  which has no bidding for it to step. */
function facebookIncrementFor(
  listingType: OfferListingType,
  facebook: Extract<FacebookOfferResolution, { ok: true }>
): string | null {
  return isAuctionListing(listingType) ? facebook.bidIncrement : null;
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
    prisma.collection.findUniqueOrThrow({ where: { id: collectionId }, select: { baseCurrency: true } }),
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

/** A copy is in one active Facebook auction at a time (ADR-0061 §5), so a Facebook offer refuses a
 *  copy another Facebook auction that is up already holds — by name, the whole add, #639's shape:
 *  that auction may have ended without being closed here, and dropping the copy quietly would hide
 *  it. `offer.id` is null while the offer is still being created. */
async function assertNotInAnotherFacebookAuction(
  collectionId: string,
  offer: { id: string | null; facebookGroupId: string | null },
  itemIds: readonly string[]
): Promise<void> {
  if (!offer.facebookGroupId) return;
  const refusal = await facebookAuctionRefusal(collectionId, offer.id, itemIds);
  if (refusal) throw new OfferActionBlockedError("facebook-auction", refusal);
}

/** Everything {@link createOffer} decides and renders before it writes — split out so a caller making
 *  many offers in **one** transaction (#1287) creates each exactly as `createOffer` does. */
interface PreparedOfferCreation {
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

async function prepareOfferCreation(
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
    await resolveFacebookOffer(
      collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: true }
    )
  );
  const currency =
    facebook.currency ??
    (await resolvePlatformCurrency(input.platformId, platform.platformCurrency, input.currency));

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
  const photoConfig = await seedPhotoConfig(platform);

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
async function writeOfferCreation(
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
async function finishOfferCreation(
  ownerId: string,
  offerId: string,
  prepared: PreparedOfferCreation
): Promise<void> {
  await syncOfferContextTexts(ownerId, offerId, prepared.platform);
  // An offer created **with** copies never passes through `addOfferSet`, so the category backfill
  // (#494) is repeated here for the same reason the texts are: the composition exists from the first
  // moment and the offer would otherwise sit with a blank Allegro card until something was added.
  await backfillAllegroCategory(ownerId, offerId);
  await backfillDelcampeCategory(offerId); // #609, the same question on the marketplace next door
  // A new Facebook offer is in a post from the moment it is made (#2116): its post of one lot, unless
  // the write that made it already put it in a post (Generate offers' *In a new post*, #2030).
  await placeInOneLotFacebookPost(offerId);
}

/**
 * Give a Facebook offer in no post its post of one lot (#2116, amending #1989 and ADR-0061 §2): every
 * Facebook offer is in a post from the moment it is made, so a post of one lot and a post of several
 * differ only in their templates — the same screen, number, title, moves and placeholders. Titled
 * with the offer's own title (#2068) and following it (`syncFollowingPostTitles`) until the post is
 * renamed by hand or gains a second lot. Run on creation, on a move onto Facebook, and on every move
 * up as a safety net. A no-op for an offer already in a post and off Facebook.
 */
export async function placeInOneLotFacebookPost(offerId: string): Promise<void> {
  const titles = await readOfferPostTitles([offerId]);
  await prisma.$transaction(async (tx) => {
    const offer = await tx.offer.findUnique({
      where: { id: offerId },
      select: { collectionId: true, facebookGroupId: true, facebookPostId: true },
    });
    if (!offer?.facebookGroupId || offer.facebookPostId) return;
    await writePostOfOne(tx, { id: offerId, ...offer, facebookGroupId: offer.facebookGroupId }, titles.get(offerId) ?? null);
  });
}

/** Lot 1 of a new post of one in the offer's group, inside the caller's transaction (#2116): numbered
 *  from the collection's counter, titled `title` — the offer's, read by the caller through
 *  `readOfferPostTitles` — and following the offer's title from then on. The offer must be in no post. */
export async function writePostOfOne(
  tx: DbTransaction,
  offer: { id: string; collectionId: string; facebookGroupId: string },
  title: string | null
): Promise<string> {
  const postNo = await allocateEntityNumber(tx, offer.collectionId, "facebookPost");
  const post = await tx.facebookPost.create({
    data: { collectionId: offer.collectionId, postNo, groupId: offer.facebookGroupId, title, titleFollowsOffer: true },
    select: { id: true },
  });
  await tx.offer.update({ where: { id: offer.id }, data: { facebookPostId: post.id, facebookLotNo: 1 } });
  return post.id;
}

/**
 * Bring the title of every post of one that follows its offer's (#2116) back in step with that
 * offer's title — after anything that can change it: its stored title (`patchOffer`), its generated
 * texts (`syncGeneratedTexts`, which every change to its sets runs), and at boot for what changed out
 * of sight (an area renamed under a derived label) and for the posts the migration made. `offerIds`
 * narrows it to those offers' posts; omitted, every following post. An offer with no title leaves its
 * post untitled (#1692). Returns how many titles it changed.
 */
export async function syncFollowingPostTitles(offerIds?: readonly string[]): Promise<number> {
  if (offerIds?.length === 0) return 0;
  const posts = await prisma.facebookPost.findMany({
    where: { titleFollowsOffer: true, ...(offerIds ? { lots: { some: { id: { in: [...offerIds] } } } } : {}) },
    select: { id: true, title: true, lots: { select: { id: true }, take: 2 } },
  });
  const ofOne = posts.filter((p) => p.lots.length === 1);
  if (ofOne.length === 0) return 0;
  const titles = await readOfferPostTitles(ofOne.map((p) => p.lots[0].id));
  let changed = 0;
  for (const post of ofOne) {
    const title = titles.get(post.lots[0].id) ?? null;
    if (title === post.title) continue;
    const { count } = await prisma.facebookPost.updateMany({
      where: { id: post.id, titleFollowsOffer: true },
      data: { title },
    });
    changed += count;
  }
  return changed;
}

/**
 * The title a post of one offer takes from it (#2068): the offer's display title — its stored title,
 * else the label derived from its sets — the reading the post's kit names the lot by. Keyed by offer
 * id; an offer with neither is left out, so its post stays untitled rather than take a stand-in
 * (#1692). The area tree is read only for a collection holding an offer with no stored title.
 */
export async function readOfferPostTitles(offerIds: readonly string[]): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  if (offerIds.length === 0) return titles;
  const rows = await prisma.offer.findMany({
    where: { id: { in: [...offerIds] } },
    select: {
      id: true,
      collectionId: true,
      name: true,
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labellers = new Map<string, OfferLabeller>();
  for (const row of rows) {
    const name = row.name?.trim();
    if (name) {
      titles.set(row.id, name);
      continue;
    }
    if (row.sets.length === 0) continue;
    let labeller = labellers.get(row.collectionId);
    if (!labeller) {
      labeller = await makeOfferLabeller(row.collectionId);
      labellers.set(row.collectionId, labeller);
    }
    const label = labeller.offer(row.sets).trim();
    if (label) titles.set(row.id, label);
  }
  return titles;
}

/** Render the listing texts once more, now that the offer has an id (#415). A no-op for every
 * platform whose templates do not name an offer-level token, which is why it can sit on the creation
 * path at all: the texts were already generated over the same composition a moment ago, and the only
 * thing that changed is that `{offerUrl}` now has an answer. It goes through
 * {@link syncGeneratedTexts} rather than repeating the write, so the edited-flag and terminal-state
 * rules stay in one place. */
async function syncOfferContextTexts(
  ownerId: string,
  offerId: string,
  platform: PlatformTemplates
): Promise<void> {
  if (!platformTemplatesUseOfferContext(platform)) return;
  // Only the texts that can name the offer: a title never does, and re-rendering it here would fill
  // in a title the collector cleared on the form a moment ago (#1794).
  await syncGeneratedTexts(ownerId, offerId, ["description", "privateNote"]);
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
  sourceOfferId: string,
  input: NewOfferInput
): Promise<DuplicateOfferResult> {
  const ref = await assertOfferOwner(ownerId, sourceOfferId);
  const platform = await assertPlatform(ref.collectionId, input.platformId);
  // The clone is a new auction where it lands (#1544): on Facebook it names its own group, from its
  // own form, and starts from that group's defaults exactly as a fresh offer does.
  const facebook = facebookOrRefuse(
    await resolveFacebookOffer(
      ref.collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: true }
    )
  );
  const currency =
    facebook.currency ??
    (await resolvePlatformCurrency(input.platformId, platform.platformCurrency, input.currency));

  // Source composition + which of its copies have sold elsewhere (dropped from the clone).
  const sets = (
    await prisma.offerSet.findMany({
      where: { offerId: sourceOfferId },
      select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } },
      orderBy: OFFER_SETS_ORDER_BY,
    })
    // The clone keeps the source's order at both levels (#306): sets in their explicit order, copies
    // in effective order — carrying the "hand-corrected" flag so a derived set stays derived.
  ).map((s) => ({ title: s.title, itemIds: orderedItemIds(s.items), manualItemOrder: hasManualItemOrder(s.items) }));
  const allItemIds = sets.flatMap((s) => s.itemIds);
  const soldRows = allItemIds.length
    ? await prisma.saleLineItem.findMany({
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
    ref.collectionId,
    { id: null, facebookGroupId: facebook.facebookGroupId },
    cloneSets.flatMap((s) => s.itemIds)
  ); // ADR-0061 §5

  // Generate the clone's listing texts from the *new* platform's configured templates over its kept
  // sets (#209/#210, #266, #267) — the clone is a listing on another platform, so it gets that
  // platform's wording, not the source offer's. Null for every field that platform has no template for.
  const { name, description, privateNote } = await generateListingTexts(
    ownerId,
    ref.collectionId,
    cloneSets,
    platform,
    platform.titleLanguage,
    null, // as in `createOffer` (#415): the clone's own id exists only after the transaction.
    platform.platformModule
  );

  // Photo configuration follows the same rule as the texts (#308): the clone is a listing on another
  // platform, so it is seeded from *that* platform's defaults rather than copied from the source.
  const photoConfig = await seedPhotoConfig(platform);

  // As in `createOffer` (#696). A duplicate carries whatever URL its own form states — which is
  // ordinarily none, the clone being a listing that has not been posted yet — and a clone handed the
  // source's address is refused by name, since one live listing is one offer's.
  const colnectSaleId = await resolveColnectSaleId(ref.collectionId, null, input.url);
  const id = await prisma.$transaction(async (tx) => {
    const offer = await tx.offer.create({
      data: {
        collectionId: ref.collectionId,
        offerNo: await allocateOfferNumber(tx, ref.collectionId), // #416, as in `createOffer`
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

  await syncOfferContextTexts(ownerId, id, platform); // #415, as in `createOffer`
  await placeInOneLotFacebookPost(id); // #2116, as in `createOffer`
  return { id, skippedCopies };
}

/** Edit an offer's platform / URL / price. Terminal offers (sold / withdrawn) are frozen. Currency
 * is not edited here (#196): it is a per-offer snapshot inherited from the platform at creation, so
 * editing an offer never rewrites it. */
/**
 * The offer as a lot of a **sent** proposal (#2307): the refusal an edit of its title, price, format
 * or platform is answered with, and its opening figure for the header form's comparison — or null when
 * it is in no proposal, or in one that is not sent. A sent proposal stays as the buyer saw it, and the
 * offer's own screen is the other way its lots could change.
 */
async function sentProposalLot(offerId: string): Promise<{ refusal: string; startingPrice: string | null } | null> {
  const row = await prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      offerNo: true,
      proposalLotNo: true,
      startingPrice: true,
      proposal: { select: { status: true, proposalNo: true } },
    },
  });
  if (row?.proposal?.status !== "sent") return null;
  return {
    refusal: sentProposalLotRefusal({ offerNo: row.offerNo, proposalNo: row.proposal.proposalNo, lotNo: row.proposalLotNo }),
    startingPrice: row.startingPrice?.toFixed(2) ?? null,
  };
}

export async function updateOffer(
  ownerId: string,
  offerId: string,
  input: OfferInput
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only and cannot be edited.`);
  }
  const platform = await assertPlatform(ref.collectionId, input.platformId);
  // The Facebook half (#1544): the group stays editable — an archived one may be kept, not chosen —
  // and none of its defaults are read again. A lot of a multi-lot post shares its post's group, so
  // it moves to another only by leaving the post first; a post of one not yet up moves with its
  // offer (#2116).
  const facebook = facebookOrRefuse(
    await resolveFacebookOffer(
      ref.collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: false, currentGroupId: ref.facebookGroupId }
    )
  );
  const current = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { facebookPostId: true, facebookLotNo: true },
  });
  const postId = current?.facebookPostId ?? null;
  const regrouped = !!postId && !!facebook.facebookGroupId && facebook.facebookGroupId !== ref.facebookGroupId;
  if (regrouped) {
    const lots = await prisma.offer.findMany({ where: { facebookPostId: postId }, select: { state: true } });
    if (lots.length > 1) {
      throw new OfferActionBlockedError(
        "facebook-group",
        `This auction is lot ${current?.facebookLotNo} of a post — take it out of the post before moving it to another group.`
      );
    }
    if (lots.some((l) => isFacebookLotPosted(l.state))) {
      throw new OfferActionBlockedError("facebook-group", "This offer's post is up in its group, so it stays there.");
    }
  }
  // The same resolution creation uses (#449), minus the platform default: switching platforms on an
  // existing offer must not re-describe a listing that already exists. An auction with no current
  // figure falls back to its opening one here too, so an edit can *give* a live auction its price by
  // stating what it started at. A Facebook offer is an auction or a quick buy like any other (#1671);
  // one edited without saying which stays what it was — it was always an auction until then, and a
  // save that names no type is no reason to make it a quick buy.
  const pricing = resolveOfferPricing(
    facebook.facebookGroupId && !input.listingType ? { ...input, listingType: ref.listingType } : input,
    input.price
  );
  // A lot of a post whose group keeps one type per post (#1671) changes type only by leaving it.
  if (postId && facebook.facebookGroupId && pricing.listingType !== ref.listingType) {
    const refusal = await facebookLotTypeRefusal(postId, offerId, pricing.listingType);
    if (refusal) throw new OfferActionBlockedError("facebook-group", refusal);
  }
  // The invariants the transition guard enforces (#336, #449): a ready or active offer always has a
  // price — and, being an auction, a starting price — so an edit cannot clear either back out from
  // under one.
  const missing = missingPriceField(
    pricing.listingType,
    ref.state,
    pricing.price,
    pricing.startingPrice
  );
  if (missing) {
    throw new OfferActionBlockedError("unpriced", `A ${ref.state} offer must keep an ${missing}.`);
  }
  // A lot of a sent proposal keeps what the buyer was sent (#2307): the rest of the form still saves.
  const sentLot = await sentProposalLot(offerId);
  if (
    sentLot &&
    (input.platformId !== ref.platformId ||
      pricing.price !== ref.price ||
      pricing.listingType !== ref.listingType ||
      pricing.startingPrice !== sentLot.startingPrice)
  ) {
    throw new OfferActionBlockedError("not-eligible", sentLot.refusal);
  }
  // One difference from creation: a header save that leaves the price where it was is not an
  // observation, so it keeps the date the figure was actually last checked instead of pretending it
  // was looked at again.
  const priceMoved = pricing.price !== ref.price;
  // What this save changes about the *live* listing (#542). Read before the write and only while the
  // offer is actually up, so a form saved on a draft costs nothing extra. The platform and the URL
  // are not asked about: moving a listing to another marketplace or correcting its address is a
  // change to the record of where it is, not to what it says.
  const listedBefore = isListedState(ref.state);
  // Read in every state since #3046: whether the stated figure moved also dates the price.
  const before = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { startingPrice: true },
  });
  // The figure the listing states moved (#3046) — the price of a quick buy, the starting price of an
  // auction, across a change of type too — which dates the price for the review and drops the
  // strategy that had set it: the form is the collector's own figure.
  const statedBefore = isAuctionListing(ref.listingType) ? (before?.startingPrice?.toFixed(2) ?? null) : ref.price;
  const statedAfter = isAuctionListing(pricing.listingType) ? pricing.startingPrice : pricing.price;
  const statedPriceChanged = amountOrNull(statedBefore) !== amountOrNull(statedAfter);
  // The listing's own id follows its address (#696), exactly as it does on the in-place edit.
  const colnectSaleId = await resolveColnectSaleId(ref.collectionId, offerId, input.url);
  const endsAt = isAuctionListing(pricing.listingType) ? (input.endsAt ?? null) : null;
  // An offer's own post template (#1780) was written for the type it had — its placeholders are that
  // type's — so a change of type, or a move off Facebook, drops it and the post follows the group's
  // template again. The form warns before saving; nothing is translated between the two types.
  const dropsOwnTemplate = !facebook.facebookGroupId || pricing.listingType !== ref.listingType;
  await prisma.$transaction(async (tx) => {
    // Moved off Facebook: a lot leaves its post, which renumbers or goes (ADR-0061 §2) — a post of
    // one goes with it (#2116).
    if (postId && !facebook.facebookGroupId) await detachFacebookLot(tx, offerId);
    // A post of one not yet up follows its offer into another group (#2116).
    if (regrouped) await tx.facebookPost.update({ where: { id: postId }, data: { groupId: facebook.facebookGroupId! } });
    // The lots of one post close together (ADR-0061 §2), so a closing time written on one is the
    // post's — written to every auction among its lots, which is where everything reading an
    // auction's end looks. A quick buy closes at no time, so it neither writes one nor takes one.
    if (postId && facebook.facebookGroupId && isAuctionListing(pricing.listingType)) {
      await tx.offer.updateMany({
        where: { facebookPostId: postId, id: { not: offerId }, listingType: "auction" },
        data: { endsAt },
      });
    }
    await tx.offer.update({
    where: { id: offerId },
    data: {
      platformId: input.platformId,
      url: input.url,
      colnectSaleId,
      facebookGroupId: facebook.facebookGroupId,
      bidIncrement: facebookIncrementFor(pricing.listingType, facebook),
      ...(dropsOwnTemplate ? { facebookPostTemplate: null } : {}),
      listingType: pricing.listingType,
      price: pricing.price,
      startingPrice: pricing.startingPrice,
      // A quick buy is left with no stamp at all — a "last checked" on a price nothing moves would
      // read as a fact about a format the listing is not in. On an auction the stamp is only renewed
      // when the figure actually moved; the rest of the form is not an observation of the bidding.
      ...(isAuctionListing(pricing.listingType)
        ? priceMoved
          ? { priceCheckedAt: pricing.priceCheckedAt }
          : {}
        : { priceCheckedAt: null }),
      ...(statedPriceChanged ? { priceSetAt: new Date(), pricingStrategyId: null } : {}),
      endsAt,
      // Listing date is editable on the header form (#257); the status is not — an existing offer's
      // lifecycle is driven by its dedicated controls, so `input.state` is ignored here.
      listingDate: input.listingDate,
    },
    });
  });
  // Off Facebook, it is no lot any more: its captioned photo goes, and so does the last lot's of a post
  // it left with one (#1861).
  if (postId && !facebook.facebookGroupId) {
    await pruneFacebookLotPhotos(ref.collectionId);
    await syncFacebookPostLotPhotos(postId);
  }
  // Moved onto Facebook, it is a Facebook offer, so it is in a post (#2116) — one of its own.
  if (!postId && facebook.facebookGroupId) await placeInOneLotFacebookPost(offerId);

  // The header form writes no texts, so the only question is the price — and on an auction, only the
  // *starting* one (#542): the current figure is where the bidding stands, and noting a bid is not a
  // change to the listing. A listing type switched between the two formats counts as well, since the
  // figure the entry states changes with it.
  if (
    listedBefore &&
    headerChangeIsDrift({
      listingType: pricing.listingType,
      priceChanged: priceMoved || pricing.listingType !== ref.listingType,
      startingPriceChanged:
        pricing.startingPrice !== (before?.startingPrice?.toFixed(2) ?? null) ||
        pricing.listingType !== ref.listingType,
      textChanged: false,
    })
  ) {
    await markListingContentChanged(offerId);
  }
}

export interface OfferPatch {
  platformId?: string;
  url?: string | null;
  price?: string;
  /** An auction's opening figure (#449); null clears it. Refused on a quick buy, which has no such
   * figure — a listing changes format on the header form, not by a field appearing beside it. */
  startingPrice?: string | null;
  /** The listing title (#209). Blank clears it back to null (the UI then shows the derived label).
   * Editable in every state for record-keeping, like the URL. */
  name?: string | null;
  /** The listing description (#266) and the seller-only private note (#267). Same contract as the
   * title: blank clears back to null, editable in every state. */
  description?: string | null;
  privateNote?: string | null;
  /** How the description is read (#319). Normalised, so an unknown value falls back to plain text. */
  descriptionFormat?: string;
  /** A Facebook offer's own post template (#1780), for its current type; null follows its group's
   * again. Kept as written — an empty one is the offer's own, not a return to the group's. Refused
   * on an offer that is not on Facebook. Editable in every state, like the listing texts. */
  facebookPostTemplate?: string | null;
}

/** A stated amount as two decimals, or null for none — so `0.3` and `0.30` are one figure. */
function amountOrNull(value: string | null): string | null {
  if (value === null || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : value;
}

/** Patch one or more offer header fields in place (ADR-0013) — the detail screen edits name / price
 * / URL individually. Currency is not patchable (#196): it is inherited and locked from the
 * platform. Terminal offers freeze price and platform, but the listing URL and title stay editable
 * in every state for record-keeping (#213, #209); a changed platform is re-validated. */
export async function patchOffer(
  ownerId: string,
  offerId: string,
  patch: OfferPatch,
  options: {
    /** The pricing strategy that gave this patch's price (#3046) — remembered on the offer, so an
     *  edit of that strategy makes it due for a price review. Any other write of the price clears it. */
    pricedByStrategyId?: string;
  } = {}
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const touchesFrozenField =
    patch.platformId !== undefined || patch.price !== undefined || patch.startingPrice !== undefined;
  if (isTerminalState(ref.state) && touchesFrozenField) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only and cannot be edited.`);
  }
  // A lot of a sent proposal keeps the title and price the buyer was sent (#2307).
  if (touchesFrozenField || patch.name !== undefined) {
    const sentLot = await sentProposalLot(offerId);
    if (sentLot) throw new OfferActionBlockedError("not-eligible", sentLot.refusal);
  }
  // A ready or active offer always keeps the figure its format states (#336, #449) — the asking
  // price of a quick buy, the starting price of an auction — so clearing that one in place is
  // refused for the same reason advancing without it is. An auction's *current* price is not that
  // figure: it is an observation of the bidding, and clearing it back to "no bids yet" is a
  // legitimate correction.
  if (patch.price !== undefined && !isAuctionListing(ref.listingType)) {
    if (requiresPrice(ref.state) && !hasPrice(patch.price)) {
      throw new OfferActionBlockedError("unpriced", `A ${ref.state} offer must keep an asking price.`);
    }
  }
  if (patch.startingPrice !== undefined && isAuctionListing(ref.listingType)) {
    if (requiresPrice(ref.state) && !(patch.startingPrice && hasPrice(patch.startingPrice))) {
      throw new OfferActionBlockedError(
        "unpriced",
        `A ${ref.state} auction must keep a starting price.`
      );
    }
  }
  // An opening figure only exists on an auction (#449): offering it on a quick buy would store a
  // fact about a format the listing is not in. Changing format is the header form's job.
  if (patch.startingPrice !== undefined && !isAuctionListing(ref.listingType)) {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Only an auction listing has a starting price — change the listing type on the offer form first."
    );
  }
  if (patch.facebookPostTemplate !== undefined && ref.facebookGroupId === null) {
    throw new OfferActionBlockedError(
      "facebook-group",
      "Only a Facebook offer has a post template of its own."
    );
  }
  if (patch.platformId !== undefined) {
    const target = await assertPlatform(ref.collectionId, patch.platformId);
    // A Facebook auction names its group, which only the offer form asks for (#1544): moving an
    // offer onto Facebook, or off it, in place would leave it without one or with one it no longer
    // means.
    if (
      patch.platformId !== ref.platformId &&
      (ref.facebookGroupId !== null || target.platformModule === FACEBOOK_PLATFORM_MODULE)
    ) {
      throw new OfferActionBlockedError(
        "facebook-group",
        "Move an offer to or from Facebook on the Edit offer form, where its group is chosen."
      );
    }
  }
  // Writing a *new* price onto an auction dates it (#449): the in-place edit is the bid refresh, and
  // `priceCheckedAt` is the whole answer to what an undated figure is worth (#351). Retyping the same
  // number is deliberately not an observation — the row is unchanged, so nothing was learned. A quick
  // buy never carries the stamp: its price is the seller's own and nothing moves it behind their back.
  const refreshesBid =
    patch.price !== undefined && isAuctionListing(ref.listingType) && patch.price !== ref.price;
  // What this patch changes about the *live* listing (#542). The previous values are read only while
  // the offer is up and only for the fields the patch actually touches, so the common in-place edits
  // — a URL, a description format — pay nothing for the question. `url`, `platformId` and
  // `descriptionFormat` are deliberately absent: the first two record *where* the listing is, and the
  // third is how this app reads the description it already holds, not what goes to the platform.
  const listedBefore = isListedState(ref.state);
  // A Facebook offer's own post template (#1780) is what its live post says, so changing it is a
  // change to the listing as much as its description is.
  const touchesText =
    patch.name !== undefined ||
    patch.description !== undefined ||
    patch.privateNote !== undefined ||
    patch.facebookPostTemplate !== undefined;
  // The starting price is read whatever the state: whether it changed is also what dates the price
  // for the price review (#3046).
  const before =
    (listedBefore && touchesText) || patch.startingPrice !== undefined
      ? await prisma.offer.findUnique({
          where: { id: offerId },
          select: {
            name: true,
            description: true,
            privateNote: true,
            startingPrice: true,
            facebookPostTemplate: true,
          },
        })
      : null;
  const textChanged =
    !!before &&
    ((patch.name !== undefined && patch.name !== before.name) ||
      (patch.description !== undefined && patch.description !== before.description) ||
      (patch.privateNote !== undefined && patch.privateNote !== before.privateNote) ||
      (patch.facebookPostTemplate !== undefined &&
        patch.facebookPostTemplate !== before.facebookPostTemplate));
  // The listing's own id follows its address (#696) — re-derived from whatever URL this patch
  // writes, and cleared by one that names no sale, so the pair can never drift apart.
  const colnectSaleId =
    patch.url !== undefined
      ? await resolveColnectSaleId(ref.collectionId, offerId, patch.url)
      : null;
  // The figure the listing states changed (#3046): a quick buy's price, an auction's starting price
  // — never an auction's current bid, which is an observation. It dates the price for the review
  // and records which strategy, if any, wrote it.
  const statedPriceChanged = isAuctionListing(ref.listingType)
    ? patch.startingPrice !== undefined &&
      amountOrNull(patch.startingPrice) !== amountOrNull(before?.startingPrice?.toFixed(2) ?? null)
    : patch.price !== undefined && amountOrNull(patch.price) !== amountOrNull(ref.price);
  await prisma.offer.update({
    where: { id: offerId },
    data: {
      ...(patch.platformId !== undefined ? { platformId: patch.platformId } : {}),
      ...(patch.url !== undefined ? { url: patch.url, colnectSaleId } : {}),
      ...(patch.price !== undefined ? { price: patch.price } : {}),
      ...(patch.startingPrice !== undefined ? { startingPrice: patch.startingPrice } : {}),
      ...(refreshesBid ? { priceCheckedAt: new Date() } : {}),
      ...(statedPriceChanged
        ? { priceSetAt: new Date(), pricingStrategyId: options.pricedByStrategyId ?? null }
        : {}),
      // Writing a generated text by hand takes it off the template (#380): from here on the field is
      // the collector's, and a composition change re-renders the others around it. **Clearing** it
      // hands it back — the flag protects written wording, and an emptied field holds none; blanking
      // the title is how one asks for the derived label again (#209), which follows the composition
      // by definition. It is the same rule the migration read existing offers by.
      ...(patch.name !== undefined ? { name: patch.name, nameEdited: patch.name !== null } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description, descriptionEdited: patch.description !== null }
        : {}),
      ...(patch.privateNote !== undefined
        ? { privateNote: patch.privateNote, privateNoteEdited: patch.privateNote !== null }
        : {}),
      ...(patch.descriptionFormat !== undefined
        ? { descriptionFormat: normalizeDescriptionFormat(patch.descriptionFormat) }
        : {}),
      ...(patch.facebookPostTemplate !== undefined
        ? { facebookPostTemplate: patch.facebookPostTemplate }
        : {}),
    },
  });
  // A post of one following its offer's title takes the new one (#2116).
  if (patch.name !== undefined) await syncFollowingPostTitles([offerId]);

  if (
    listedBefore &&
    headerChangeIsDrift({
      listingType: ref.listingType,
      priceChanged: patch.price !== undefined && patch.price !== ref.price,
      startingPriceChanged:
        patch.startingPrice !== undefined &&
        patch.startingPrice !== (before?.startingPrice?.toFixed(2) ?? null),
      textChanged,
    })
  ) {
    await markListingContentChanged(offerId);
  }
}

/**
 * Replace an offer's photo configuration (#308) — sides, tile label template and the collage numbers
 * copied from a template. The whole configuration is written at once, mirroring the dialog's single
 * save; a null `collage` clears the numbers back to "none picked yet".
 *
 * Allowed in every state: like the listing texts, this is preparation and record-keeping, never a
 * live claim about the listing. Editing it marks the generated photo plan out of date (#311).
 */
export async function updateOfferPhotoConfig(
  ownerId: string,
  offerId: string,
  config: OfferPhotoConfigInput
): Promise<void> {
  await assertOfferOwner(ownerId, offerId);
  await prisma.offer.update({
    where: { id: offerId },
    data: {
      photoSides: config.photoSides,
      photoPreferSingles: config.preferSingles,
      photoLabelLeftTemplate: config.photoLabelLeftTemplate,
      photoLabelRightTemplate: config.photoLabelRightTemplate,
      collageGridMode: config.collage?.collageGridMode ?? null,
      collageGridShape: config.collage?.collageGridShape ?? null,
      collageRows: config.collage?.collageRows ?? null,
      collageColumns: config.collage?.collageColumns ?? null,
      collageGapPercent: config.collage?.collageGapPercent ?? null,
      collageBackground: config.collage?.collageBackground ?? null,
      collageLabelPercent: config.collage?.collageLabelPercent ?? null,
      coverSymbols: config.coverSymbols,
      // #1673 — each left as it is when the write does not carry it.
      photoGroupByChecklist: config.groupByChecklist,
      ...(config.groupCollage !== undefined
        ? {
            groupCollageGridMode: config.groupCollage?.collageGridMode ?? null,
            groupCollageGridShape: config.groupCollage?.collageGridShape ?? null,
            groupCollageRows: config.groupCollage?.collageRows ?? null,
            groupCollageColumns: config.groupCollage?.collageColumns ?? null,
            groupCollageGapPercent: config.groupCollage?.collageGapPercent ?? null,
            groupCollageBackground: config.groupCollage?.collageBackground ?? null,
            groupCollageLabelPercent: config.groupCollage?.collageLabelPercent ?? null,
          }
        : {}),
    },
  });
}

/** Regenerate **one** of an offer's generated listing texts (#209/#210, #266, #267) — its title,
 * description or private note — from the platform's current template over the offer's present
 * composition, overwriting any manual edit. That is also how a hand-written field is handed **back**
 * to the template (#380): the ↻ clears the field's edited flag, so it follows the composition again.
 * Returns the new value (null when the platform has no
 * template for that field, or the offer lists nothing yet: the title then falls back to the derived
 * label and the longer texts stay empty). Allowed in every state — these are record-keeping, never a
 * live claim.
 *
 * `language` (#297) regenerates in a language other than the platform's own — a one-off override,
 * not remembered: only the resulting text is stored, and it stays editable (#209). */
export async function regenerateOfferText(
  ownerId: string,
  offerId: string,
  field: OfferTextField,
  language?: string | null
): Promise<string | null> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const platform = await assertPlatform(ref.collectionId, ref.platformId);
  const composition = await offerComposition(offerId);
  // The offer's own template wins where it has one (#774), exactly as it does when the composition
  // changes — ↻ is the *explicit* form of the same act, so the two must render the same text.
  const own = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { nameTemplate: true, descriptionTemplate: true },
  });
  // Only the asked-for field's template is handed to the generator, so the others are neither
  // rendered nor written — a regenerated description never disturbs a hand-edited title. Which
  // template that is comes from {@link effectiveTemplate}, the same call `getOfferDetail` enables
  // the control on, so *would ↻ produce something* and *what does ↻ render* cannot part (#1146).
  const template = effectiveTemplate(field, own, platform);
  const only: PlatformTemplates = {
    titleTemplate: null,
    descriptionTemplate: null,
    privateNoteTemplate: null,
    titleLanguage: platform.titleLanguage,
    ...(field === "name"
      ? { titleTemplate: template }
      : field === "description"
        ? { descriptionTemplate: template }
        : { privateNoteTemplate: template }),
  };
  const texts = await generateListingTexts(
    ownerId,
    ref.collectionId,
    composition,
    only,
    language === undefined ? platform.titleLanguage : language,
    offerId,
    platform.platformModule
  );
  const value = texts[field];
  // What the field said before, so a ↻ that reproduces the text already there is not reported as a
  // change to the live listing (#542) — which is exactly what it is on an unedited field following
  // the template. Read only while the offer is up.
  const before = isListedState(ref.state)
    ? await prisma.offer.findUnique({
        where: { id: offerId },
        select: { name: true, description: true, privateNote: true },
      })
    : null;
  await prisma.offer.update({
    where: { id: offerId },
    data: { [field]: value, [EDITED_FLAG[field]]: false },
  });
  if (field === "name") await syncFollowingPostTitles([offerId]); // #2116
  if (before && before[field] !== value) {
    await markListingContentChanged(offerId);
  }
  return value;
}

/**
 * ↻ Regenerate on the title and on the description at once (#1983): each field with a template to
 * render from ({@link hasEffectiveTemplate}, the control's own enablement) is regenerated exactly as
 * {@link regenerateOfferText} does, a hand-written one included; a field with none is left as it is
 * rather than emptied.
 */
export async function regenerateOfferTitleAndDescription(ownerId: string, offerId: string): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const platform = await assertPlatform(ref.collectionId, ref.platformId);
  const own = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { nameTemplate: true, descriptionTemplate: true },
  });
  for (const field of ["name", "description"] as const) {
    if (hasEffectiveTemplate(field, own, platform)) await regenerateOfferText(ownerId, offerId, field);
  }
}

/** The `Offer` column recording that a generated text was written by hand (#380). */
const EDITED_FLAG: Record<OfferTextField, "nameEdited" | "descriptionEdited" | "privateNoteEdited"> = {
  name: "nameEdited",
  description: "descriptionEdited",
  privateNote: "privateNoteEdited",
};

// The two writes behind `Offer.listingContentChangedAt` live in `offer-listing-sync.ts` since #700:
// **selling** part of an offer is the one change that causes drift from outside this module, and
// `sales.ts` has no business importing the offers domain to make that write. Every call below is
// unchanged; what moved is where the rule is written down, so there is one of it rather than two.

/**
 * The live listing has been brought back into step with this record (#542).
 *
 * Three callers, and they are the only three things that can honestly claim it: the Assistant's
 * update run reporting a saved edit (#462) — through the offer page, or, when no page took the
 * answer, through `POST …/offers/[offerId]/listing-synced` (#2806) — the publication paths below,
 * and the collector pressing
 * **Mark as up to date** — which exists because most platforms have no update flow at all, and a flag
 * with no way off it is a flag that stops being read.
 *
 * Deliberately *not* called by resuming a paused offer. A resume puts the same live entry back in
 * front of buyers; nothing about it says the entry was rewritten.
 *
 * **Refused on a listed offer with no sets** (#1277, decided with the user on 2026-09-14). No update
 * can put an empty offer's listing back in step — it can only come down — so the flag stays and the
 * offer stays in *Needs action* until the collector withdraws it.
 */
export async function markOfferListingSynced(
  ownerId: string,
  offerId: string,
  /** The collection the caller was authorized for, when a route names one (#2806): an offer of
   *  another collection is not reached through it, even the same owner's — `recordOfferListed`'s
   *  rule (#2743). The offer screen's own action names none, its session reaching every one. */
  collectionId?: string
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (collectionId !== undefined && ref.collectionId !== collectionId) {
    throw new Error("Offer not found or access denied.");
  }
  if (isListedState(ref.state) && (await prisma.offerSet.count({ where: { offerId } })) === 0) {
    throw new OfferActionBlockedError(
      "empty",
      "This offer has no sets left, so its listing cannot match it. Take the listing down on the platform, then withdraw the offer."
    );
  }
  await clearListingContentChanged(offerId);
}

/**
 * **Listing closed** (#2343): the collector has ended, on its own platform, the listing of an offer
 * that sold here through a sale on another platform. Clears `listingToCloseAt` and nothing else — the
 * offer stays `sold`. A no-op on an offer carrying no such flag.
 */
export async function markOfferListingClosed(ownerId: string, offerId: string): Promise<void> {
  await assertOfferOwner(ownerId, offerId);
  await prisma.offer.updateMany({
    where: { id: offerId, listingToCloseAt: { not: null } },
    data: { listingToCloseAt: null },
  });
}

/**
 * Bring the offer's generated listing texts back in step with what it actually lists (#380).
 *
 * Called after **every** mutation that changes what {@link offerComposition} returns — a set added or
 * removed, copies added to one, a set renamed, either order rearranged. Each field is re-rendered
 * from the platform's template, and written only when:
 *
 * - the collector has **not** written that field themselves (`*Edited`, set by {@link patchOffer} and
 *   cleared by {@link regenerateOfferText}). A hand-written listing is the author's, and a listing
 *   growing by one copy is no reason to throw their wording away; and
 * - the platform actually configures a template for it. A template since cleared leaves the last
 *   generated text standing rather than emptying a live listing's description as a side effect of a
 *   settings change elsewhere.
 *
 * Terminal offers are left alone entirely: what a sold listing said is history.
 *
 * This subsumes the old title backfill (#365): an offer created empty rendered its title over no
 * copies at all, so nothing was written — composing it now writes the title, for the same reason it
 * refreshes it later.
 */
export async function syncGeneratedTexts(
  ownerId: string,
  offerId: string,
  /** The fields to bring back in step — all three unless a caller knows only some can have moved. */
  fields: readonly OfferTextField[] = ["name", "description", "privateNote"]
): Promise<void> {
  await writeGeneratedTexts(ownerId, offerId, fields);
  // The offer's title may have moved — its generated one, or the label its sets give it when it has
  // none — and a post of one following it moves with it (#2116).
  if (fields.includes("name")) await syncFollowingPostTitles([offerId]);
}

async function writeGeneratedTexts(
  ownerId: string,
  offerId: string,
  fields: readonly OfferTextField[]
): Promise<void> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      collectionId: true,
      platformId: true,
      state: true,
      nameEdited: true,
      descriptionEdited: true,
      privateNoteEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
    },
  });
  if (!offer) return;
  // A sold or withdrawn listing is a *record* of what was listed, so nothing rewrites its wording
  // behind the collector's back — ↻ Regenerate still works there, deliberately, because that is an
  // explicit act. (The only composition change a terminal offer allows is removing a set.)
  if (isOfferState(offer.state) && isTerminalState(offer.state)) return;
  const platform = await assertPlatform(offer.collectionId, offer.platformId);
  // Only the fields still following the template are rendered at all — the generator is handed
  // nothing for the others, so an edited field costs neither a render nor a write.
  // **The offer's own template wins where it has one** (#774). A listing that carries one is saying
  // that the platform's is not the right wording *for this listing* — which is the whole of what a
  // bulk lot is: a hundred unrelated stamps whose title cannot be an enumeration. Null everywhere
  // else, which is what every offer written before this says, so nothing else changes.
  const templates: PlatformTemplates = {
    titleTemplate:
      offer.nameEdited || !fields.includes("name") ? null : (offer.nameTemplate ?? platform.titleTemplate),
    descriptionTemplate:
      offer.descriptionEdited || !fields.includes("description")
        ? null
        : (offer.descriptionTemplate ?? platform.descriptionTemplate),
    privateNoteTemplate:
      offer.privateNoteEdited || !fields.includes("privateNote") ? null : platform.privateNoteTemplate,
    titleLanguage: platform.titleLanguage,
  };
  if (!templates.titleTemplate?.trim() && !templates.descriptionTemplate?.trim() && !templates.privateNoteTemplate?.trim()) {
    return;
  }
  const composition = await offerComposition(offerId);
  const texts = await generateListingTexts(
    ownerId,
    offer.collectionId,
    composition,
    templates,
    platform.titleLanguage,
    offerId,
    platform.platformModule
  );
  // A field whose template rendered nothing at all (an empty offer, every token blank) keeps what it
  // has: the derived label already stands in for a missing title, and blanking a description because
  // one render came out empty would lose more than it fixed.
  const data = Object.fromEntries(
    (Object.keys(texts) as OfferTextField[])
      .filter((field) => texts[field] !== null)
      .map((field) => [field, texts[field]])
  );
  if (Object.keys(data).length > 0) {
    await prisma.offer.update({ where: { id: offerId }, data });
  }
}

/** Move an offer through its manual lifecycle (preparing → ready → (pending →) active ↔ paused →
 * withdrawn, reversible; #246, #1778). `sold` is owned by the sale flow (#166) and rejected here.
 *
 * Publishing — `ready → active`, or the approval `pending → active` — also stamps the listing date
 * (#320); see the note at the update. Rejection — `pending → ready` — clears the pending link. */
export async function setOfferState(ownerId: string, offerId: string, to: OfferState): Promise<void> {
  await transitionOffer(ownerId, offerId, to, false);
}

/**
 * Withdraw the open offers among `offerIds` inside the caller's transaction (#2289) — the write
 * {@link transitionOffer} makes for `→ withdrawn`, which every open state may take and which asks
 * nothing and runs no hook. For a proposal converted into a sale, whose lots not taken must be
 * withdrawn in the sale's own transaction. An offer no longer open is left as it is.
 */
export async function withdrawOpenOffersTx(tx: DbTransaction, offerIds: readonly string[]): Promise<void> {
  if (offerIds.length === 0) return;
  const now = new Date();
  await tx.offer.updateMany({
    where: { id: { in: [...offerIds] }, state: { in: [...OPEN_OFFER_STATES] } },
    data: {
      state: "withdrawn",
      stateChangedAt: now,
      closedAt: now,
      readyAfterPhotosAt: null,
      readyAfterPhotosRefusal: null,
    },
  });
}

/**
 * Take a Facebook offer that is up back to Ready (#1998): `active | paused → ready`, a move no manual
 * transition offers, since on every other platform a listing that went up stays a listing. On Facebook
 * the collector posts by hand, so a Publish can be a mistake, and a post can vanish from the group —
 * either way the offer is to be as if it had never been published: no listing link, its post text
 * following the template again, no listing date or repost to count days up from, and an auction's
 * recorded bids cleared. Its closing time stays, as on any Ready offer. The post it is a lot of is
 * `facebook-posts.ts`'s to move as one (`takeFacebookPostBackToReady`).
 */
export async function takeFacebookOfferBackToReady(ownerId: string, offerId: string): Promise<void> {
  await transitionOffer(ownerId, offerId, "ready", false, true);
}

/** The state an offer is in, for a caller that routes on it — the owner's offer only. */
export async function readOwnOfferState(ownerId: string, offerId: string): Promise<OfferState> {
  return (await assertOfferOwner(ownerId, offerId)).state;
}

/** What {@link markOfferReady} did: the offer is Ready now, or it waits for its photos (#1893). */
export type MarkReadyOutcome = "ready" | "awaiting-photos";

/**
 * **Mark ready** on a Preparing offer (#1893): `preparing → ready`, except that listing photos which
 * are missing, out of date, failed or still rendering are not a refusal but an errand — the
 * generation is queued and the offer turns Ready by itself once the run succeeds
 * ({@link settleReadyAfterPhotos}).
 *
 * Only when the photos are **all** that stands in the way. Everything else the move would be refused
 * on — no set, no price, a set sold elsewhere, a listing precondition, an over-long text, photos not
 * yet checked for symbols — is refused at once, exactly as before, and nothing is generated: a run
 * that could only end in the same refusal is a wait for nothing.
 *
 * Only from Preparing. `pending → ready` is the rejection of a post (#1778), which is a different act
 * with its own path, and it is never what a bulk *Mark ready* means.
 */
export async function markOfferReady(ownerId: string, offerId: string): Promise<MarkReadyOutcome> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (ref.state !== "preparing") {
    throw new OfferActionBlockedError(
      "bad-transition",
      ref.state === "ready"
        ? "This offer is already ready."
        : `Only a Preparing offer can be marked ready — this one is ${ref.state}.`
    );
  }
  return transitionOffer(ownerId, offerId, "ready", true);
}

/**
 * The end of a wait {@link markOfferReady} started (#1893), called by the photo worker when a run on
 * this offer ends — `failure` is the run's error, null when it succeeded. A no-op for an offer that
 * is not waiting.
 *
 * The wait is claimed first, so it ends once whatever calls this. A succeeded run then asks the
 * **whole** gate again through {@link setOfferState}, never only the photos: anything changed while
 * the images were rendering — a price cleared, a set sold elsewhere, a set added that put the new
 * images out of date at once — refuses the move, and the refusal is kept on the offer in its own
 * words. An offer that left Preparing meanwhile is left alone; leaving it cleared the wait already.
 */
export async function settleReadyAfterPhotos(offerId: string, failure: string | null): Promise<void> {
  const { count } = await prisma.offer.updateMany({
    where: { id: offerId, readyAfterPhotosAt: { not: null } },
    data: { readyAfterPhotosAt: null },
  });
  if (count === 0) return;
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { state: true, collection: { select: { ownerId: true } } },
  });
  if (!offer || offer.state !== "preparing") return;
  let refusal: string | null = null;
  if (failure !== null) {
    refusal = `The listing photos could not be generated: ${failure}`;
  } else {
    try {
      await setOfferState(offer.collection.ownerId, offerId, "ready");
    } catch (e) {
      refusal = e instanceof Error ? e.message : "The offer could not be marked ready.";
    }
  }
  if (refusal !== null) {
    await prisma.offer.updateMany({
      where: { id: offerId, state: "preparing" },
      data: { readyAfterPhotosRefusal: refusal.slice(0, 1000) },
    });
  }
}

/**
 * The one lifecycle move, with the gate (#418/#311) and every other refusal in one place.
 * `generatePhotos` is {@link markOfferReady}'s: a ready gate that fails on the photos alone is not
 * thrown but turned into a queued generation, and every check after the gate still runs first, so a
 * missing price is refused before anything is queued. `takeDown` is
 * {@link takeFacebookOfferBackToReady}'s: the one way from a Facebook offer that is up to Ready.
 */
async function transitionOffer(
  ownerId: string,
  offerId: string,
  to: OfferState,
  generatePhotos: boolean,
  takeDown = false
): Promise<MarkReadyOutcome> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (to === "sold") {
    throw new OfferActionBlockedError("bad-transition", "An offer is marked sold by recording a sale, not directly.");
  }
  if (takeDown) {
    if (!ref.facebookGroupId || (ref.state !== "active" && ref.state !== "paused")) {
      throw new OfferActionBlockedError(
        "bad-transition",
        `Only a Facebook offer that is up goes back to Ready this way — this one is ${ref.state}.`
      );
    }
  } else if (!canTransition(ref.state, to)) {
    throw new OfferActionBlockedError("bad-transition", `Cannot move an offer from ${ref.state} to ${to}.`);
  }
  // Marking an offer ready or publishing it (Activate, #188/#246): it must actually list something.
  if (requiresSets(to)) {
    const setCount = await prisma.offerSet.count({ where: { offerId } });
    if (setCount === 0) {
      const verb = transitionVerb(to);
      throw new OfferActionBlockedError("empty", `Add at least one set before ${verb}.`);
    }
  }
  // An offer still being prepared may not move on while it holds a set sold elsewhere (#1876): it
  // would be marked ready, submitted or published offering a copy that has gone. Asked on all three
  // steps out of `preparing` / `ready`, before the ready gate, so the refusal names the one fix.
  // Not on the approval or the rejection of a pending post — that offer is live, flagged red beside
  // the active ones, and refusing either would leave the record claiming what the platform did not.
  const soldElsewhere = await readSoldElsewhereRefusal(offerId, ref.state, to);
  if (soldElsewhere) throw new OfferActionBlockedError("sold-elsewhere", soldElsewhere);
  // Marking it ready is also where the listing preconditions (#418) and the listing photos (#311)
  // are asked — see {@link readReadyBlockers} for why here and nowhere else in the lifecycle. Not on
  // a rejection (`pending → ready`, #1778): the offer was ready when it was submitted, and refusing to
  // record that a post came back would leave it claiming a submission the platform has turned down.
  //
  // Photos alone are what {@link markOfferReady} turns into a queued run (#1893); the moment they
  // share the gate with anything else, the whole refusal stands and nothing is generated.
  //
  // Nor on taking a Facebook post that is up back to Ready (#1998), for the same reason: the offer was
  // ready when it went up, and the post it went up in is a mistake or gone either way.
  let awaitingPhotos = false;
  if (to === "ready" && ref.state !== "pending" && !takeDown) {
    const blockers = await readReadyBlockers(ref.collectionId, offerId);
    awaitingPhotos =
      generatePhotos && blockers.length > 0 && blockers.every(isPhotoReadinessBlocker);
    if (blockers.length > 0 && !awaitingPhotos) {
      throw new OfferActionBlockedError(
        "listing-preconditions",
        `This offer is not ready to be listed yet: ${blockers.map((b) => b.message).join(" ")}`
      );
    }
  }
  // Going live is where the trade reservation is asked (#639), and only there: a copy promised in an
  // agreed trade must not also be sold out from under the promise. `preparing` and `ready` are not
  // gated on it — an offer being assembled competes for nothing, and a collector may perfectly well
  // prepare the listing they will post the day the trade falls through. Submitting a listing for
  // approval is going live (#1778): the administrator can approve it at any moment.
  if (isLiveState(to)) {
    const committed = await readOfferCommitments(ref.collectionId, offerId);
    if (committed.length > 0) {
      throw new OfferActionBlockedError("trade-committed", describeCommittedCopies(committed));
    }
    // …and, on a Facebook auction, whether another one that is up holds any of its copies
    // (ADR-0061 §5). Composition already refuses them; this is the other door — two drafts of the
    // same stamps, the first of which went up after the second was assembled.
    await assertNotInAnotherFacebookAuction(
      ref.collectionId,
      { id: offerId, facebookGroupId: ref.facebookGroupId },
      await offerItemIds(offerId)
    );
  }
  // The same two targets also need an asking price (#336): an offer with no price is not prepared,
  // and publishing one is never intentional. On an auction the figure that has to exist is the
  // **starting** price (#449) — the current one is an observation, and an auction that is up with
  // nobody bidding has none to make — so that is what is asked for, in the auction's own words.
  if (requiresPrice(to)) {
    const verb = transitionVerb(to);
    const row = await prisma.offer.findUnique({
      where: { id: offerId },
      select: { price: true, startingPrice: true },
    });
    const missing = row
      ? missingPriceField(
          ref.listingType,
          to,
          row.price.toFixed(2),
          row.startingPrice?.toFixed(2) ?? null
        )
      : "asking price";
    if (missing) {
      throw new OfferActionBlockedError("unpriced", `Set ${aOrAn(missing)} before ${verb}.`);
    }
  }
  // Publishing (#320): `ready → active` is the moment the listing actually goes live, so it stamps
  // the listing date. It is the one transition that does, with the approval of a pending one beside
  // it — resuming a paused offer is not a first publication, and going back to `preparing` is not one
  // either.
  //
  // An offer *created* directly as `active` (#257) never passes through here, so the date the
  // collector typed in the creation dialog is left exactly as entered. The stamp is a starting
  // value, not a lock: the header form edits it afterwards like any other field.
  //
  // A listing that waited for approval (#1778) goes up when it is **approved**, so that is the
  // moment that stamps the date — submitting it put it in front of an administrator, not of buyers.
  // But the content went out at submission, so *that* is the moment the drift flag clears: a change
  // made while it waited is a change the approval will not carry.
  //
  // A **repost** that waited for approval (#1779) is approved the same way, but it was listed long
  // before: its first listing date stays, and the approval is its last posting instead — the moment
  // a quick buy's refresh count starts again ({@link approvalStamp}).
  if (awaitingPhotos) {
    await awaitPhotosThenReady(ownerId, offerId);
    return "awaiting-photos";
  }
  const publishing = (ref.state === "ready" || ref.state === "pending") && to === "active";
  const submitting = ref.state === "ready" && (to === "active" || to === "pending");
  let stamp: Prisma.OfferUpdateInput = {};
  if (publishing) {
    const listed =
      ref.state === "pending"
        ? ((await prisma.offer.findUnique({ where: { id: offerId }, select: { listingDate: true } }))
            ?.listingDate ?? null)
        : null;
    stamp =
      approvalStamp(listed) === "listingDate" ? { listingDate: todayUtcDate() } : { lastPostedAt: new Date() };
  }
  // A rejection (`pending → ready`) takes the pending link with it: it led to a post the platform
  // turned down, and a Ready offer carrying a listing link would be a false record of a listing.
  // Taking a post that is up back to Ready (#1998) takes the link for the same reason, and with it
  // what the time up was counted from — publishing again is a first Publish — and an auction's
  // recorded bids, which were bids on a post that is a mistake or gone.
  const rejecting = (ref.state === "pending" && to === "ready") || takeDown;
  const takenDown: Prisma.OfferUpdateInput = takeDown
    ? {
        listingDate: null,
        lastPostedAt: null,
        ...(isAuctionListing(ref.listingType)
          ? { price: "0", priceCheckedAt: null, bidderCount: null, inActiveBidding: false, biddingNoticeAt: null }
          : {}),
      }
    : {};
  // An offer back in Ready or Preparing is not up, so its Facebook post text follows the template
  // again until it is published anew (#1800).
  const unpublishing = to === "ready" || to === "preparing";
  await prisma.offer.update({
    where: { id: offerId },
    data: {
      state: to,
      // Every change of state restarts its age (#1811) — `canTransition` admits no move to itself.
      stateChangedAt: new Date(),
      // When the listing closed (#512). Only `withdrawn` is reachable by hand — `sold` is the sale
      // flow's (#166) — and only the sweep that purges a closed offer's generated images reads it.
      ...(isTerminalState(to) ? { closedAt: new Date() } : {}),
      ...stamp,
      // Publication is the live listing and the record agreeing by definition (#542), so an offer
      // goes up unflagged whatever it carried while being prepared. It is the **only** transition
      // that clears the flag: resuming a paused listing puts the same entry back in front of buyers
      // and rewrites nothing, so a change made during the pause is still a change nobody pushed.
      ...(submitting ? { listingContentChangedAt: null } : {}),
      ...(rejecting ? { url: null, colnectSaleId: null } : {}),
      ...takenDown,
      ...(unpublishing ? { facebookPostSnapshot: Prisma.DbNull } : {}),
      // Any move ends a wait for the photos (#1893) and the reason the last one failed: the offer is
      // no longer the Preparing offer either was about.
      readyAfterPhotosAt: null,
      readyAfterPhotosRefusal: null,
    },
  });
  // Going up — Pending or Active, whichever comes first — is publication: its post text is frozen as
  // it reads now (#1800), only where none is frozen yet — approving a pending post or resuming a
  // paused one puts up nothing new. A Facebook offer has had its post since it was made (#2116); the
  // placement is a no-op kept so nothing ever goes up in no post (#1989).
  if (ref.facebookGroupId && isLiveState(to)) {
    await placeInOneLotFacebookPost(offerId);
    await freezeFacebookPostText([offerId], { onlyUnfrozen: true });
  }

  // What the Allegro category register learns from is an offer **finished being prepared** (#494),
  // not one already listed.
  //
  // ADR-0026 §5 originally said "on a successful publish", and #477 read that literally. It is the
  // wrong moment for the way a collection is actually worked: offers are prepared in a run of ten or
  // twenty and published later, sometimes days later, so a register that only learns at publication
  // asks the same question twenty times and answers it the day after it stopped mattering. `ready` is
  // the point the collector has said what these stamps are, which is the only claim a lesson makes.
  //
  // It is still learning from a **decision, never from a draft**: an offer left in `preparing` teaches
  // nothing, and a category corrected on a `ready` offer is re-taught the next time it passes through
  // here — or corrected directly in Settings → Allegro, which exists so that a wrong lesson never
  // needs a wrong listing to fix it.
  //
  // Recorded on the transition rather than in each listing path for the reason that has not changed:
  // the API publish (#477), the Assistant's write-back (#412) and a URL pasted in by hand all reach
  // their state through here, and a lesson recorded per path is one a new path forgets.
  if (to === "ready") {
    await learnAllegroCategoryFromReadyOffer(offerId);
    // The same moment on Delcampe (#609), and the reasoning above applies to it with more force:
    // a Delcampe listing goes up as a CSV uploaded days after the offer was described, so a register
    // that learned at publication would answer the question long after it stopped mattering.
    await learnDelcampeCategoryFromReadyOffer(offerId);
  }
  return "ready";
}

/**
 * Start the wait {@link markOfferReady} asked for (#1893): mark the offer as waiting, then queue the
 * generation — a no-op when a run is already queued or in flight, which the wait simply joins.
 *
 * The mark is written **before** the run is queued, so a run cannot finish unseen between the two.
 * A run that finished between the gate's read and the mark is answered by queueing a fresh one, which
 * ends the wait in its turn; an extra render is the price of never waiting forever. A run that
 * cannot be queued at all takes the mark back and refuses in its own words.
 */
async function awaitPhotosThenReady(ownerId: string, offerId: string): Promise<void> {
  await prisma.offer.update({
    where: { id: offerId },
    data: { readyAfterPhotosAt: new Date(), readyAfterPhotosRefusal: null },
  });
  try {
    await enqueueOfferPhotoGeneration(ownerId, offerId);
  } catch (e) {
    await prisma.offer.update({ where: { id: offerId }, data: { readyAfterPhotosAt: null } });
    throw e;
  }
}

/** "an asking price" / "a starting price" — the article a missing-figure message needs. */
function aOrAn(field: string): string {
  return `${/^[aeiou]/i.test(field) ? "an" : "a"} ${field}`;
}

/** Today at UTC midnight — the shape `Offer.listingDate` (`@db.Date`) stores, matching how
 *  {@link parseOfferDate} normalizes a typed `YYYY-MM-DD`. */
function todayUtcDate(): Date {
  return new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/** Set (or clear) "in active bidding" (#215): an auction-platform offer that has received a bid,
 * committing the collector before the sale is actually recorded. Independent axis from `state` —
 * no transition rules, freely revertible (the auction can still fail to close). Only meaningful on
 * a live (`active`) offer; setting it elsewhere is a no-op guard, not an error, since the collector
 * may toggle it around other lifecycle changes. */
export async function setOfferInActiveBidding(
  ownerId: string,
  offerId: string,
  value: boolean
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (value && ref.state !== "active") {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Only an active offer can be marked in active bidding."
    );
  }
  await prisma.offer.update({
    where: { id: offerId },
    // Clearing the flag clears any unread notice with it (#481): the collector is answering the very
    // thing it was raised to tell them, and a notice outliving its subject is a row about nothing.
    // Marking it by hand raises none — it is not news to the person who just did it.
    data: { inActiveBidding: value, biddingNoticeAt: null },
  });
}

/**
 * Mark the "we flagged this for you" notice as seen (#481).
 *
 * Opening the offer *is* the acknowledgement — the notification points at exactly this screen, and
 * asking for a second click to confirm having read it would be a second click for nothing. Nothing
 * else changes: the flag, the bid and the bidder count stay exactly as the sync left them.
 */
export async function acknowledgeOfferBiddingNotice(
  ownerId: string,
  offerId: string
): Promise<void> {
  await assertOfferOwner(ownerId, offerId);
  await prisma.offer.updateMany({
    // `updateMany` so that acknowledging one that is already read is a no-op rather than a write:
    // the screen fires this on open, and two tabs open on one offer must not be two updates.
    where: { id: offerId, biddingNoticeAt: { not: null } },
    data: { biddingNoticeAt: null },
  });
}

/**
 * Move every set of `fromOfferId` into `intoOfferId` (#3055; used by Merge, #3073), the offer kept
 * by the owner, and delete the offer left empty. Only on the collector's click — the
 * owner's decision of 2026-12-12 is that nothing is merged on its own.
 *
 * Both offers are the collector's, in one collection and on one platform; the one joined is still
 * being prepared (`preparing` or `ready`, nothing sold through it) and the one joined into is not
 * closed. A copy the target already lists is not listed twice: it stays out of the moved set, and a
 * set left with nothing is dropped. The target's generated texts follow its new composition, and a
 * target already on the platform is marked as selling something its listing does not say yet (#542).
 */
export async function joinOfferInto(
  ownerId: string,
  fromOfferId: string,
  intoOfferId: string
): Promise<{ movedSets: number }> {
  if (fromOfferId === intoOfferId) {
    throw new OfferActionBlockedError("not-joinable", "An offer cannot be joined into itself.");
  }
  const from = await assertOfferOwner(ownerId, fromOfferId);
  const into = await assertOfferOwner(ownerId, intoOfferId);
  if (from.collectionId !== into.collectionId || from.platformId !== into.platformId) {
    throw new OfferActionBlockedError("not-joinable", "Only an offer on the same platform can be joined into.");
  }
  if (from.state !== "preparing" && from.state !== "ready") {
    throw new OfferActionBlockedError("not-joinable", "Only an offer still being prepared can be joined into another.");
  }
  if (isTerminalState(into.state)) {
    throw new OfferActionBlockedError("terminal", `A ${into.state} offer is read-only.`);
  }
  if ((await prisma.saleLine.count({ where: { offerSet: { offerId: fromOfferId } } })) > 0) {
    throw new OfferActionBlockedError("sold-set", "This offer has sold sets and cannot be joined into another.");
  }
  const [sets, targetItems] = await Promise.all([
    prisma.offerSet.findMany({
      where: { offerId: fromOfferId },
      orderBy: OFFER_SETS_ORDER_BY,
      select: { id: true, items: { select: { itemId: true } } },
    }),
    prisma.offerSetItem.findMany({ where: { offerSet: { offerId: intoOfferId } }, select: { itemId: true } }),
  ]);
  const already = new Set(targetItems.map((i) => i.itemId));
  const moving = sets.flatMap((set) => set.items.map((i) => i.itemId)).filter((id) => !already.has(id));
  await assertNotCommittedElsewhere(into.collectionId, into.state, moving); // #639
  const firstSortOrder = await nextSetSortOrder(intoOfferId);
  let movedSets = 0;
  await prisma.$transaction(async (tx) => {
    for (const set of sets) {
      const dropped = set.items.filter((i) => already.has(i.itemId)).map((i) => i.itemId);
      if (dropped.length === set.items.length) continue;
      if (dropped.length > 0) {
        await tx.offerSetItem.deleteMany({ where: { offerSetId: set.id, itemId: { in: dropped } } });
      }
      await tx.offerSet.update({
        where: { id: set.id },
        data: { offerId: intoOfferId, sortOrder: firstSortOrder + movedSets },
      });
      movedSets += 1;
    }
  });
  // What is left behind is an offer with no set worth keeping; it goes the way a deleted one does.
  await deleteOffer(ownerId, fromOfferId);
  await syncGeneratedTexts(ownerId, intoOfferId); // #380, as in addOfferSet
  await markListingContentChanged(intoOfferId); // #542, as in addOfferSet
  return { movedSets };
}

/** One offer in the **Merge** window (#3073): what the owner reads to pick the one to keep. */
export interface ColnectMergeCandidate {
  offerId: string;
  offerNo: number;
  /** `name ?? label`, as rows name an offer. */
  title: string;
  state: OfferState;
  /** Already on Colnect (`active`, or `pending` approval): never merged into another, the natural
   *  one to keep. */
  posted: boolean;
  price: string;
  currency: string;
  /** The copies' catalogue labels, in set order. */
  items: string[];
  copyCount: number;
  /** The copies' condition abbreviations, distinct, in order of first use. */
  conditions: string[];
  /** The first copy's first photo, or null. */
  photoId: string | null;
}

/**
 * The group of offers on the same Colnect entry as `offerId` (#3073), this one included, by offer
 * number — empty when it shares its entry with no other offer. Read for the Merge window only.
 */
export async function listColnectMergeGroup(ownerId: string, offerId: string): Promise<ColnectMergeCandidate[]> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const peers = await loadColnectEntryPeersOf(ref.collectionId, offerId);
  if (peers.length === 0) return [];
  const ids = [offerId, ...peers.map((p) => p.offerId)];
  const [rows, labeller] = await Promise.all([
    prisma.offer.findMany({
      where: { id: { in: ids }, collectionId: ref.collectionId },
      select: {
        id: true,
        offerNo: true,
        name: true,
        state: true,
        price: true,
        currency: true,
        sets: {
          orderBy: OFFER_SETS_ORDER_BY,
          select: {
            ...OFFER_SETS_SELECT,
            items: {
              orderBy: { sortOrder: "asc" },
              select: {
                itemId: true,
                sortOrder: true,
                item: {
                  select: {
                    ...STAMP_LABEL_SELECT,
                    condition: { select: { abbreviation: true, name: true } },
                    photos: { select: { id: true, role: true, sortOrder: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    makeOfferLabeller(ref.collectionId),
  ]);
  return rows
    .map((row) => {
      const items = row.sets.flatMap((set) => set.items);
      const photo = items
        .map((li) => li.item.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos)[0])
        .find(Boolean);
      const conditions = [
        ...new Set(
          items.map((li) => li.item.condition?.abbreviation || li.item.condition?.name || "").filter(Boolean)
        ),
      ];
      return {
        offerId: row.id,
        offerNo: row.offerNo,
        title: row.name?.trim() || labeller.offer(row.sets),
        state: row.state as OfferState,
        posted: POSTED_STATES.has(row.state),
        price: row.price.toFixed(2),
        currency: row.currency,
        items: items.map((li) => labeller.copyOf(li.item)),
        copyCount: items.length,
        conditions,
        photoId: photo?.id ?? null,
      };
    })
    .sort((a, b) => a.offerNo - b.offerNo);
}

/**
 * Merge offers into the one the owner kept (#3073): each of `otherIds` is joined into `keepId`
 * ({@link joinOfferInto} — its sets move, copies already there are dropped, the emptied offer goes).
 * An offer already on Colnect is never merged into another; it is skipped and named in the answer.
 */
export async function mergeOffersInto(
  ownerId: string,
  keepId: string,
  otherIds: readonly string[]
): Promise<{ merged: number; skippedPosted: number[] }> {
  let merged = 0;
  const skippedPosted: number[] = [];
  for (const otherId of otherIds) {
    if (otherId === keepId) continue;
    const other = await assertOfferOwner(ownerId, otherId);
    if (POSTED_STATES.has(other.state)) {
      const { offerNo } = await prisma.offer.findUniqueOrThrow({ where: { id: otherId }, select: { offerNo: true } });
      skippedPosted.push(offerNo);
      continue;
    }
    await joinOfferInto(ownerId, otherId, keepId);
    merged += 1;
  }
  return { merged, skippedPosted };
}

/** Delete an offer and all its sets (the underlying copies are untouched). Blocked when any set
 * has sold — the sale record must survive (`sale_line.offerSetId` is `Restrict`). */
export async function deleteOffer(ownerId: string, offerId: string): Promise<void> {
  const { collectionId } = await assertOfferOwner(ownerId, offerId);
  const soldSets = await prisma.saleLine.count({ where: { offerSet: { offerId } } });
  if (soldSets > 0) {
    throw new OfferActionBlockedError(
      "sold-set",
      "This offer has sold sets and cannot be deleted. Withdraw it instead."
    );
  }
  // Generated listing images (#311) hang off the offer. The cascade drops their rows but never the
  // files, so their bytes go first, while the rows can still be read.
  await deleteOfferPhotoBytes(offerId);
  // A lot leaves its post first, so the lots after it move up and a post left with none goes (#1544,
  // #2116) — the key alone would leave a gap in the numbering, or a post of no lot.
  const { facebookPostId: postId } = await prisma.offer.findUniqueOrThrow({
    where: { id: offerId },
    select: { facebookPostId: true },
  });
  await prisma.$transaction(async (tx) => {
    await detachFacebookLot(tx, offerId);
    await tx.offer.delete({ where: { id: offerId } });
  });
  // A post left with one lot is laid out as text, so that lot's captioned photo goes too (#1861).
  if (postId) await syncFacebookPostLotPhotos(postId);
  await pruneFacebookLotPhotos(collectionId);
}

/** Verify copies are addable to a set: they belong to the collection, have not already sold, and —
 * when `excludeOfferId` is given — are not already listed elsewhere in that same offer (an offer
 * never lists the same copy twice). Returns the valid, addable ids **in the order they were asked
 * for**.
 *
 * That order is load-bearing rather than incidental: `addOfferSetsPerCopy` numbers a set per copy
 * from this list, and `sortOrder` on `OfferSet` is canonical — it is what a buyer reads as "the
 * second lot" (#306). Returning the ids in the order `findMany` handed the rows back made that
 * position **whatever Postgres felt like**, so a stock of duplicates ticked in one order could be
 * listed in another, with nothing anywhere saying why. Filtering the caller's own list is also what
 * makes the answer deterministic between two runs on the same data, which is how CI found this. */
async function assertAddableCopies(
  collectionId: string,
  itemIds: string[],
  excludeOfferId?: string
): Promise<string[]> {
  if (itemIds.length === 0) return [];
  const valid = await prisma.item.findMany({
    // A copy the collector no longer holds cannot be listed (#394) — the listing would advertise
    // something they cannot ship. Enforced here rather than at each caller: this is the one
    // chokepoint every composition path goes through.
    where: { id: { in: itemIds }, collectionId, disposedAt: null },
    select: { id: true },
  });
  const validIds = new Set(valid.map((v) => v.id));
  const sold = await prisma.saleLineItem.findMany({
    where: { itemId: { in: [...validIds] } },
    select: { itemId: true },
  });
  const soldIds = new Set(sold.map((r) => r.itemId));
  const inOffer = excludeOfferId ? await itemsInOffer(excludeOfferId, [...validIds]) : new Set<string>();
  // The caller's list leads, deduplicated: a copy named twice is one copy, and one named first is
  // listed first.
  return [...new Set(itemIds)].filter(
    (id) => validIds.has(id) && !soldIds.has(id) && !inOffer.has(id)
  );
}

/** Which of `itemIds` are already held by some set of `offerId` (an offer never lists a copy
 * twice). */
async function itemsInOffer(offerId: string, itemIds: string[]): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await prisma.offerSetItem.findMany({
    where: { itemId: { in: itemIds }, offerSet: { offerId } },
    select: { itemId: true },
  });
  return new Set(rows.map((r) => r.itemId));
}

/** The position a set added to `offerId` takes (#306): the end of the offer's current order. */
async function nextSetSortOrder(offerId: string): Promise<number> {
  const last = await prisma.offerSet.aggregate({
    where: { offerId },
    _max: { sortOrder: true },
  });
  return (last._max.sortOrder ?? -1) + 1;
}

/** Refuse copies promised in an agreed trade from joining a listing that is **already live** (#639).
 *
 * The same collision the going-live gate refuses, arriving through the other door: adding a committed
 * copy to an active offer puts it in front of buyers just as surely as activating the offer around it
 * would. Asked only of a live offer — `active`, or `pending` its approval (#1778) — because those are
 * the only states that compete for anything —
 * composing a `preparing` or `ready` listing out of promised copies is how a collector gets ready for
 * a trade that may yet fall through.
 *
 * Refuses the whole add **by name** rather than dropping the offending copies the way
 * {@link assertAddableCopies} drops sold ones. A copy that has sold is gone and there is nothing to
 * decide; a copy that is promised is a decision the collector has already made and may want to
 * unmake, and silently leaving it out would hide the very fact they need. */
async function assertNotCommittedElsewhere(
  collectionId: string,
  offerState: OfferState,
  itemIds: readonly string[]
): Promise<void> {
  if (!isLiveState(offerState)) return;
  const refusal = await offerCommitmentRefusal(collectionId, itemIds);
  if (refusal) throw new OfferActionBlockedError("trade-committed", refusal);
}

/** Add one set (holding `itemIds`, sold together) to an offer. A single copy makes a single-item
 * set; several copies make a komplet. Returns the new set id. */
export async function addOfferSet(
  ownerId: string,
  offerId: string,
  itemIds: string[],
  title?: string | null,
  language?: string | null
): Promise<string> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const addable = await assertAddableCopies(ref.collectionId, itemIds, offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError("empty", "Add at least one available copy to the set.");
  }
  await assertNotCommittedElsewhere(ref.collectionId, ref.state, addable); // #639
  await assertNotInAnotherFacebookAuction(ref.collectionId, { id: offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Set/lot title (#210): an explicit title wins; otherwise pre-fill from the platform's configured
  // template over this set's copies. Null (no template) leaves the label derived from the copies.
  const explicit = title?.trim() || null;
  const { titleTemplate, titleLanguage } = await assertPlatform(ref.collectionId, ref.platformId);
  // `language` (#297) is the compose dialog's per-add override; without one the platform's own
  // listing language applies. Nothing about the choice is stored — the title it produced is.
  const effectiveLanguage = language === undefined ? titleLanguage : language;
  const setTitle = explicit ?? (await generateConfiguredTitle(ownerId, ref.collectionId, addable, titleTemplate, effectiveLanguage));
  const set = await prisma.offerSet.create({
    data: {
      offerId,
      title: setTitle,
      sortOrder: await nextSetSortOrder(offerId),
      items: { create: addable.map((itemId) => ({ itemId })) },
    },
    select: { id: true },
  });
  // The composition changed — re-render the texts still following the platform's templates (#380),
  // which is also what gives an offer created empty the title it could not be generated with (#365).
  await syncGeneratedTexts(ownerId, offerId);
  // A live listing now sells something its entry does not mention (#542) — this is the case #513 is
  // the trigger for, and the one the flag was added to catch.
  await markListingContentChanged(offerId);
  // …and, on an Allegro offer, work out what it is being listed as (#494). A backfill, never a
  // refresh: it writes only while the offer has no category, so a correction is never undone by
  // adding a set. It cannot fail this mutation — see `backfillAllegroCategory`.
  await backfillAllegroCategory(ownerId, offerId);
  await backfillDelcampeCategory(offerId); // #609, as above — an offer is on one platform, so one of
                                           // the two is always a no-op
  return set.id;
}

/** Add each copy as its **own** single-item set — the fast path for a stock of duplicates (a
 * "quantity" listing of interchangeable singles). Returns the new set ids. */
export async function addOfferSetsPerCopy(
  ownerId: string,
  offerId: string,
  itemIds: string[],
  language?: string | null
): Promise<string[]> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const addable = await assertAddableCopies(ref.collectionId, itemIds, offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError("empty", "Add at least one available copy.");
  }
  await assertNotCommittedElsewhere(ref.collectionId, ref.state, addable); // #639
  await assertNotInAnotherFacebookAuction(ref.collectionId, { id: offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Pre-fill each single-copy set's title from the platform's configured template (#210), computed
  // per copy so each stands alone. Null (no template) leaves each label derived from its copy.
  const { titleTemplate, titleLanguage } = await assertPlatform(ref.collectionId, ref.platformId);
  const effectiveLanguage = language === undefined ? titleLanguage : language; // per-add override (#297)
  const titles = new Map<string, string | null>();
  for (const itemId of addable) {
    titles.set(itemId, await generateConfiguredTitle(ownerId, ref.collectionId, [itemId], titleTemplate, effectiveLanguage));
  }
  const ids: string[] = [];
  const firstSortOrder = await nextSetSortOrder(offerId);
  await prisma.$transaction(async (tx) => {
    for (const [index, itemId] of addable.entries()) {
      const set = await tx.offerSet.create({
        data: {
          offerId,
          title: titles.get(itemId) ?? null,
          sortOrder: firstSortOrder + index,
          items: { create: [{ itemId }] },
        },
        select: { id: true },
      });
      ids.push(set.id);
    }
  });
  await syncGeneratedTexts(ownerId, offerId); // #380/#365, as in addOfferSet
  await markListingContentChanged(offerId); // #542, as in addOfferSet
  await backfillAllegroCategory(ownerId, offerId); // #494, as in addOfferSet
  await backfillDelcampeCategory(offerId); // #609, as in addOfferSet
  return ids;
}

/** Add copies to an **existing** set, turning a single into a series / komplet (#188). The owning
 * offer must be non-terminal; each copy must belong to the collection, be unsold, and not already
 * be listed anywhere in that offer. Copies that fail those checks are dropped rather than rejecting
 * the whole add — the selection may have been made before one of them sold — and the number
 * actually added is returned so the caller can say so. */
export async function addItemsToOfferSet(
  ownerId: string,
  setId: string,
  itemIds: string[]
): Promise<number> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  const addable = await assertAddableCopies(ref.collectionId, itemIds, ref.offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError(
      "empty",
      itemIds.length === 1
        ? "That copy can't be added — it may have sold or already be in this offer."
        : "None of those copies can be added — they may have sold or already be in this offer."
    );
  }
  await assertNotCommittedElsewhere(ref.collectionId, ref.offerState, addable); // #639
  await assertNotInAnotherFacebookAuction(ref.collectionId, { id: ref.offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Where the copies land (#306): a derived set stays derived (they slot into their catalog
  // positions), a hand-corrected one appends them at the end, in the order they were picked.
  const existing = await prisma.offerSetItem.findMany({
    where: { offerSetId: setId },
    select: { sortOrder: true },
  });
  // `null` is a derived set staying derived, so it must be carried, never counted up from.
  const base = nextItemSortOrder(existing);
  await prisma.$transaction(
    addable.map((itemId, i) =>
      prisma.offerSetItem.create({
        data: { offerSetId: setId, itemId, sortOrder: base === null ? null : base + i },
      })
    )
  );
  await syncGeneratedTexts(ownerId, ref.offerId); // #380/#365, as in addOfferSet
  await markListingContentChanged(ref.offerId); // #542, as in addOfferSet
  await backfillAllegroCategory(ownerId, ref.offerId); // #494, as in addOfferSet
  await backfillDelcampeCategory(ref.offerId); // #609, as in addOfferSet
  return addable.length;
}

// ── Generating offers in bulk (#1287) ────────────────────────────────────────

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
  const facebook = await resolveFacebookOffer(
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
  } = {}
): Promise<{ createdOfferIds: string[]; changedOfferIds: string[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const itemIds = [...input.newOffers.flat(2), ...input.additions.flatMap((addition) => addition.sets.flat())];
  const addable = new Set(await assertAddableCopies(collectionId, itemIds));
  const lost = itemIds.find((itemId) => !addable.has(itemId));
  if (lost) throw new GenerationChangedError({ kind: "copy", itemId: lost });

  const platform = await assertPlatform(collectionId, input.platformId);
  const additions: (GeneratedOffersInput["additions"][number] & { titles: (string | null)[] })[] = [];
  for (const addition of input.additions) {
    const ref = await assertOfferOwner(ownerId, addition.offerId);
    if (
      ref.collectionId !== collectionId ||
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
  }

  const createdOfferIds = await prisma.$transaction(
    async (tx) => {
      if (additions.length > 0) {
        const rows = await tx.offer.findMany({
          where: { id: { in: additions.map((addition) => addition.offerId) } },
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
      for (const offer of prepared) created.push(await writeOfferCreation(tx, offer));
      for (const addition of additions) {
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
      }
      await markListingContentChanged(additions.map((addition) => addition.offerId), tx); // #542
      await opts.inTransaction?.(tx, created);
      return created;
    },
    // A pass over a large intake is hundreds of offers; the default five seconds is not a bound on it.
    { timeout: 120_000, maxWait: 10_000 }
  );

  for (const [index, offerId] of createdOfferIds.entries()) {
    await finishOfferCreation(ownerId, offerId, prepared[index]);
  }
  for (const { offerId } of additions) {
    await syncGeneratedTexts(ownerId, offerId); // #380/#365, as in addOfferSet
    await backfillAllegroCategory(ownerId, offerId); // #494, as in addOfferSet
    await backfillDelcampeCategory(offerId); // #609, as in addOfferSet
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
  const ref = await assertOfferOwner(ownerId, input.offerId);
  if (ref.collectionId !== collectionId || ref.platformId !== input.platformId || ref.state !== input.expected.state) {
    throw offerChanged();
  }
  const addable = new Set(await assertAddableCopies(collectionId, input.itemIds));
  const lost = input.itemIds.find((itemId) => !addable.has(itemId));
  if (lost) throw new GenerationChangedError({ kind: "copy", itemId: lost });
  await assertNotCommittedElsewhere(collectionId, ref.state, input.itemIds); // #639
  await assertNotInAnotherFacebookAuction(collectionId, { id: input.offerId, facebookGroupId: ref.facebookGroupId }, input.itemIds); // ADR-0061 §5
  const platform = await assertPlatform(collectionId, input.platformId);
  const title = await generateConfiguredTitle(ownerId, collectionId, input.itemIds, platform.titleTemplate, platform.titleLanguage);

  await prisma.$transaction(async (tx) => {
    const row = await tx.offer.findUnique({
      where: { id: input.offerId },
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
    await markListingContentChanged(input.offerId, tx); // #542
  });

  await syncGeneratedTexts(ownerId, input.offerId); // #380/#365, as in addOfferSet
  await backfillAllegroCategory(ownerId, input.offerId); // #494, as in addOfferSet
  await backfillDelcampeCategory(input.offerId); // #609, as in addOfferSet
}

/** Reorder an offer's sets (#306). `setIds` must be a **full permutation** of the offer's current
 * sets — a partial list is rejected rather than silently applied, so a stale client (a set added or
 * removed in another tab) cannot half-write an order. Positions are rewritten dense and 0-based. */
export async function reorderOfferSets(
  ownerId: string,
  offerId: string,
  setIds: string[]
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const current = await prisma.offerSet.findMany({ where: { offerId }, select: { id: true } });
  assertPermutation(
    current.map((s) => s.id),
    setIds,
    "The offer's sets changed — reload and try reordering again."
  );
  await prisma.$transaction(
    setIds.map((id, index) =>
      prisma.offerSet.update({ where: { id }, data: { sortOrder: index } })
    )
  );
  // Order is part of the composition the texts are rendered over (#380) — a description enumerating
  // the listing lists it in this order.
  await syncGeneratedTexts(ownerId, offerId);
  // …and for the same reason it is drift (#542): the live entry enumerates the old order.
  await markListingContentChanged(offerId);
}

/** Reorder the copies inside one set (#306), hand-correcting it away from derived catalog order.
 * `itemIds` must be a full permutation of the set's current copies; every copy gets an explicit
 * position, so the set becomes hand-corrected as a whole. */
export async function reorderOfferSetItems(
  ownerId: string,
  setId: string,
  itemIds: string[]
): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  const current = await prisma.offerSetItem.findMany({
    where: { offerSetId: setId },
    select: { itemId: true },
  });
  assertPermutation(
    current.map((li) => li.itemId),
    itemIds,
    "The set's copies changed — reload and try reordering again."
  );
  await prisma.$transaction(
    itemIds.map((itemId, index) =>
      prisma.offerSetItem.update({
        where: { offerSetId_itemId: { offerSetId: setId, itemId } },
        data: { sortOrder: index },
      })
    )
  );
  await syncGeneratedTexts(ownerId, ref.offerId); // #380, as in reorderOfferSets
  await markListingContentChanged(ref.offerId); // #542, as in reorderOfferSets
}

/** Drop a set's hand-corrected copy order (#306): every position back to null, so the set derives
 * its order from the catalog sort key again. */
export async function resetOfferSetItemOrder(ownerId: string, setId: string): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  await prisma.offerSetItem.updateMany({ where: { offerSetId: setId }, data: { sortOrder: null } });
  await syncGeneratedTexts(ownerId, ref.offerId); // #380, as in reorderOfferSets
  await markListingContentChanged(ref.offerId); // #542, as in reorderOfferSets
}

/** Guard for the reorder mutations: `next` must contain exactly the ids in `current`, once each. */
function assertPermutation(current: string[], next: string[], message: string): void {
  const have = new Set(current);
  const seen = new Set<string>();
  for (const id of next) {
    if (!have.has(id) || seen.has(id)) throw new OfferActionBlockedError("bad-order", message);
    seen.add(id);
  }
  if (seen.size !== have.size) throw new OfferActionBlockedError("bad-order", message);
}

/** Rename a set (its label falls back to its copies when blank). */
export async function updateOfferSet(ownerId: string, setId: string, title: string | null): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  await prisma.offerSet.update({ where: { id: setId }, data: { title: title?.trim() || null } });
  // A set's title is what `{setTitle}` renders (#266), so it is composition as far as the texts are
  // concerned (#380), and drift as far as the live listing is (#542).
  await syncGeneratedTexts(ownerId, ref.offerId);
  await markListingContentChanged(ref.offerId);
}

/**
 * Each of an offer's sets with whether it sold here and whether it **sold elsewhere** — the question
 * {@link isSetSoldElsewhere} answers, over the sale lines that took its copies. Asked only of an offer
 * in a state that flags it ({@link flagsSoldElsewhere}); for any other, no set is sold elsewhere.
 * Shared by the removal (#1805) and the gate that holds a prepared offer back (#1876), so the sets the
 * one refuses over are the sets the other takes off.
 */
async function readSoldElsewhereSets(
  state: OfferState,
  sets: readonly {
    id: string;
    saleLines: readonly unknown[];
    items: readonly { itemId: string }[];
  }[]
): Promise<{ id: string; sold: boolean; soldElsewhere: boolean }[]> {
  const allIds = sets.flatMap((s) => s.items.map((li) => li.itemId));
  const soldRows =
    flagsSoldElsewhere(state) && allIds.length > 0
      ? await prisma.saleLineItem.findMany({
          where: { itemId: { in: allIds } },
          select: { itemId: true, saleLine: { select: { offerSetId: true } } },
        })
      : [];
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));
  return sets.map((s) => {
    const sold = s.saleLines.length > 0;
    const itemIds = s.items.map((li) => li.itemId);
    return { id: s.id, sold, soldElsewhere: isSetSoldElsewhere({ id: s.id, sold, itemIds }, soldVia) };
  });
}

/**
 * Why moving a prepared offer `from → to` is refused over its sets sold elsewhere (#1876), or null
 * when it is not: the step goes to Ready, Pending or Active out of `preparing` / `ready`, and a set
 * has sold elsewhere. {@link setOfferState} asks it of every such step; a Facebook post asks it of
 * each of its lots **before** moving any, so a post never goes up with half its lots.
 */
export async function readSoldElsewhereRefusal(
  offerId: string,
  from: OfferState,
  to: OfferState
): Promise<string | null> {
  if (!requiresSets(to) || !isPreparedState(from)) return null;
  const count = await countSetsSoldElsewhere(offerId, from);
  return evaluateSoldElsewhereReadiness(count, transitionVerb(to))[0]?.message ?? null;
}

/** The sets of an offer that a {@link readSoldElsewhereSets} would report sold elsewhere, counted. */
async function countSetsSoldElsewhere(offerId: string, state: OfferState): Promise<number> {
  const sets = await prisma.offerSet.findMany({
    where: { offerId },
    select: {
      id: true,
      saleLines: { select: { id: true }, take: 1 },
      items: { select: { itemId: true } },
    },
  });
  return (await readSoldElsewhereSets(state, sets)).filter((s) => s.soldElsewhere).length;
}

/**
 * Remove from an offer every set sold elsewhere (#1805) — the hand-run errand of #700 in one
 * action. A live offer, or one still being prepared (#1876), which may not move on until they go. `setIds` is what the collector confirmed: only those of them **still** sold elsewhere go,
 * so the action removes exactly what the confirmation listed and nothing it did not. A set sold
 * through this offer is never one of them — it is this offer's own sale record. Refused when the
 * removal would leave nothing to sell: that listing can only come down (#1277), and emptying it
 * here would only hide the sets that say why.
 *
 * Afterwards it is any change of sets: the texts follow (#380), the listing is out of step (#542),
 * and the photo fingerprint no longer matches whatever was rendered from the old composition.
 */
export async function removeOfferSetsSoldElsewhere(
  ownerId: string,
  offerId: string,
  setIds: readonly string[]
): Promise<{ removed: number }> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      state: true,
      collection: { select: { ownerId: true } },
      sets: {
        select: {
          id: true,
          saleLines: { select: { id: true }, take: 1 },
          items: { select: { itemId: true } },
        },
      },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) {
    throw new Error("Offer not found or access denied.");
  }
  const state = (isOfferState(offer.state) ? offer.state : "active") as OfferState;
  const sets = await readSoldElsewhereSets(state, offer.sets);
  const { remove, leftToSell } = soldElsewhereRemoval(sets);
  const confirmed = new Set(setIds);
  const ids = remove.filter((s) => confirmed.has(s.id)).map((s) => s.id);
  if (ids.length === 0) {
    throw new OfferActionBlockedError(
      "sold-elsewhere",
      "No set in this offer has sold elsewhere any more — reload the offer."
    );
  }
  if (leftToSell === 0) {
    throw new OfferActionBlockedError(
      "sold-elsewhere",
      isPreparedState(state)
        ? "Nothing would be left to sell — withdraw the offer instead."
        : "Nothing would be left to sell — close the listing instead."
    );
  }
  // `saleLines: none` restates the guard `removeOfferSet` makes: a set with a sale line is a record.
  const { count } = await prisma.offerSet.deleteMany({
    where: { id: { in: ids }, offerId, saleLines: { none: {} } },
  });
  await syncGeneratedTexts(ownerId, offerId);
  await markListingContentChanged(offerId);
  return { removed: count };
}

/** Remove a set from its offer (its copies stay in inventory). This is the coordination action —
 * removing a set whose copy sold elsewhere decrements the listing. Blocked once the set itself has
 * sold (`sale_line.offerSetId` is `Restrict`). */
export async function removeOfferSet(ownerId: string, setId: string): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  const soldLines = await prisma.saleLine.count({ where: { offerSetId: setId } });
  if (soldLines > 0) {
    throw new OfferActionBlockedError(
      "sold-set",
      "This set has sold and cannot be removed — its sale record references it."
    );
  }
  await prisma.offerSet.delete({ where: { id: setId } });
  // The listing lists one set fewer — the texts still following the template say so (#380), and the
  // live entry still offers it until somebody goes and takes it down (#542).
  await syncGeneratedTexts(ownerId, ref.offerId);
  await markListingContentChanged(ref.offerId);
}
