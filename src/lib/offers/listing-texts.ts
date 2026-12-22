import "server-only";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import {
  titleFallbackKey,
  type TitleTemplateCopy,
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
} from "../offer-title-template";
import { TITLE_COPY_SELECT, makeTitleCopyMapper, type TitleCopyRow } from "../title-copy";
import { assertOfferOwner, type PlatformTemplates, assertPlatform } from "./access";
import { OFFER_SETS_ORDER_BY, SET_ITEM_ORDER_SELECT, orderedItemIds } from "./set-rows";
import { candidateIdsOf } from "../candidate-set-rules";
import { estimateCopiesByGroup } from "../copy-estimates";
import { estimateSets } from "../offer-price-table";
import { loadChecklistSlots } from "../offer-photo-checklists";
import type { PlanChecklistSlot } from "../offer-photo-plan";
import { isOfferState, isTerminalState } from "../offer-rules";
import { makeOfferLabeller } from "../offer-labels";
import { listedVariantKey, loadOfferListedVariants, resolveListingCatalogItemIds } from "../listing-catalog-ids";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "../variant-classification";
import { usesPlatformCatalogue } from "../platform-modules";
import { offerScreenUrl } from "../app-url";
import { normalizeLanguage } from "../languages";

// Listing text generation (#209/#210, #266, #267): the title and the texts a platform's templates
// render over an offer's composition, their previews, and the translation gaps and the drift behind
// texts already generated. Reads only; the writes that store a generated text are in
// `text-writes.ts`. Split out of `offers.ts` (#3301, #3302).

/**
 * Generate a listing / set title from a platform's `template` over the copies `itemIds` (#209/#210),
 * but **only when the platform has an explicitly configured template**. A blank / null template means
 * "fall back to the derived label" (#209 — the offer name defaults to the lot label, a set to its
 * copies), so this returns null and the caller leaves the stored title unset. Loads the copies'
 * fields in one query and preserves the caller's order, so a regenerated title is stable. Returns
 * null when nothing resolves (no copies / all fields empty). Token values resolve in the platform's
 * listing `language` where a translation exists (#293), falling back to the default text.
 */
export async function generateConfiguredTitle(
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

/** Which of an offer's generated texts a caller means (#266/#267). Also the `Offer` column name. */
export type OfferTextField = "name" | "description" | "privateNote";

/** The offer's own templates (#774), as every reader of them selects them. */
interface OfferOwnTemplates {
  nameTemplate: string | null;
  descriptionTemplate: string | null;
}

/**
 * **The template one field actually renders from**: the offer's own where it has one, the platform's
 * otherwise (#774). The private note has no offer-own column by decision — a lot has nothing to say
 * in a seller-only note the platform's template does not already say — so it is the platform's or
 * nothing.
 *
 * It exists as one function because *which template applies* and *is there one to apply at all* are
 * the same question, and asking them apart is how they came to disagree: {@link regenerateOfferText}
 * preferred the offer's own while {@link getOfferDetail}'s `regeneratable` read the platform's alone,
 * so an offer carrying its own template on a platform with none showed ↻ **disabled** over wording it
 * would have rendered perfectly (#1146). A bulk lot is the case that meets it, since that is where an
 * offer-own template is normal — and the failure direction is the quiet one, a greyed-out control
 * nobody files a bug about.
 */
export function effectiveTemplate(
  field: OfferTextField,
  own: OfferOwnTemplates | null,
  platform: Pick<PlatformTemplates, "titleTemplate" | "descriptionTemplate" | "privateNoteTemplate">
): string | null {
  switch (field) {
    case "name":
      return own?.nameTemplate ?? platform.titleTemplate;
    case "description":
      return own?.descriptionTemplate ?? platform.descriptionTemplate;
    case "privateNote":
      return platform.privateNoteTemplate;
  }
}

/** Whether ↻ Regenerate on this field would produce anything — the question the control is enabled
 * on, and the one the agent surface refuses on (#711). Blank counts as absent, because that is what
 * {@link generateListingTexts} does with it. */
export function hasEffectiveTemplate(
  field: OfferTextField,
  own: OfferOwnTemplates | null,
  platform: Pick<PlatformTemplates, "titleTemplate" | "descriptionTemplate" | "privateNoteTemplate">
): boolean {
  return !!effectiveTemplate(field, own, platform)?.trim();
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
export async function generateListingTexts(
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
  const items = await collectionDb(collectionId).item.findMany({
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
    collectionDb(collectionId).collection.findUnique({ where: { id: collectionId }, select: { slug: true } }),
    collectionDb(collectionId).offer.findUnique({ where: { id: offerId, collectionId }, select: { offerNo: true } }),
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
    collectionDb(collectionId).item.findMany({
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
    offerId ? loadOfferListedVariants(collectionId, [offerId]) : new Map<string, string>(),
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
export function platformTemplatesUseOfferContext(templates: PlatformTemplates): boolean {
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
export async function offerComposition(
  collectionId: string,
  offerId: string
): Promise<OfferComposition[]> {
  const sets = await collectionDb(collectionId).offerSet.findMany({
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

/** The same load, keyed by copy id — how the set-grouped generators (#266/#267) rebuild their
 * composition without depending on the flat result's ordering. Copies that no longer exist (or are
 * not in the collection) are simply absent. */
export async function titleCopiesById(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  language: string | null
): Promise<Map<string, TitleTemplateCopy>> {
  if (itemIds.length === 0) return new Map();
  const [rows, mapCopy] = await Promise.all([
    collectionDb(collectionId).item.findMany({ where: { id: { in: itemIds }, collectionId }, select: TITLE_COPY_SELECT }),
    makeTitleCopyMapper(ownerId, collectionId, language),
  ]);
  return new Map(rows.map((r: TitleCopyRow) => [r.id, mapCopy(r)]));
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
  collectionId: string,
  offerId: string,
  itemIds: string[],
  language?: string | null
): Promise<OfferTitlePreview | null> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  const { titleTemplate, titleLanguage } = await assertPlatform(collectionId, ref.platformId);
  if (!titleTemplate?.trim() || itemIds.length === 0) return null;
  const effectiveLanguage = language === undefined ? titleLanguage : language;
  const copies = await titleCopies(ownerId, collectionId, itemIds, effectiveLanguage);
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
  collectionId: string,
  offerId: string
): Promise<{ language: string | null; gaps: TitleFallback[] }> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  const templates = await assertPlatform(collectionId, ref.platformId);
  const language = templates.titleLanguage;
  const composition = await offerComposition(collectionId, offerId);
  if (!language || composition.length === 0) return { language, gaps: [] };
  const sets = await templateSets(ownerId, collectionId, composition, language);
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

/** Gaps once each, on the entity row a translation would be written on, in first-seen order. */
export function uniqueGaps(gaps: readonly TitleFallback[]): TitleFallback[] {
  const seen = new Set<string>();
  return gaps.filter((g) => {
    const key = titleFallbackKey(g);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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
  const { defaultLanguage } = await collectionDb(collectionId).collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { defaultLanguage: true },
  });
  const home = normalizeLanguage(defaultLanguage);
  const target = normalizeLanguage(language) ?? home;
  const offers = await collectionDb(collectionId).offer.findMany({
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

/** The two of an offer's texts a buyer reads, and so the two a Facebook post prints (#1889). */
export type OfferPrintedText = "name" | "description";

/**
 * The entity translations missing behind **the words an offer's title and description hold now**
 * (#1889) — what a Facebook post prints of each lot. {@link offerTranslationGaps} reports every gap
 * behind the platform's templates; here a field counts only while it **follows** its template: one
 * written by hand (`*Edited`) holds the collector's words and none of the template's names, and an
 * empty one holds nothing. Each is read off the template it is regenerated from — the offer's own,
 * else the platform's ({@link effectiveTemplate}) — in the platform's listing language, so it names
 * exactly what {@link syncGeneratedTexts} would rewrite once the translation is entered.
 *
 * `wanted` says which fields each offer is asked about; the answer is keyed the same way, an offer
 * listing in the collection's default language reporting no gaps. One copy read per language.
 */
export async function offersPrintedTextGaps(
  ownerId: string,
  collectionId: string,
  wanted: ReadonlyMap<string, readonly OfferPrintedText[]>
): Promise<Map<string, { language: string | null; gaps: TitleFallback[] }>> {
  await assertCollectionOwner(ownerId, collectionId);
  const out = new Map<string, { language: string | null; gaps: TitleFallback[] }>();
  if (wanted.size === 0) return out;
  const offers = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: [...wanted.keys()] }, collectionId },
    select: {
      id: true,
      platformId: true,
      name: true,
      nameEdited: true,
      description: true,
      descriptionEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
      sets: { select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } }, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const platforms = new Map<string, PlatformTemplates>();
  for (const platformId of new Set(offers.map((o) => o.platformId))) {
    platforms.set(platformId, await assertPlatform(collectionId, platformId));
  }

  // Which template each asked-about field follows, and over which composition — before any copy is read.
  const asked = offers.map((offer) => {
    const platform = platforms.get(offer.platformId)!;
    const follows = (field: OfferPrintedText) =>
      field === "name"
        ? !offer.nameEdited && offer.name !== null
        : !offer.descriptionEdited && offer.description !== null;
    const templates = (wanted.get(offer.id) ?? [])
      .filter(follows)
      .map((field) => ({ field, template: effectiveTemplate(field, offer, platform) }))
      .filter((t): t is { field: OfferPrintedText; template: string } => !!t.template?.trim());
    const composition = offer.sets.map((s) => ({ title: s.title, itemIds: orderedItemIds(s.items) }));
    return { offerId: offer.id, language: platform.titleLanguage, templates, composition };
  });

  const byLanguage = new Map<string, Set<string>>();
  for (const a of asked) {
    if (!a.language || a.templates.length === 0) continue;
    const ids = byLanguage.get(a.language) ?? new Set<string>();
    for (const s of a.composition) for (const id of s.itemIds) ids.add(id);
    byLanguage.set(a.language, ids);
  }
  const copies = new Map<string, Map<string, TitleTemplateCopy>>();
  for (const [language, ids] of byLanguage) {
    copies.set(language, await titleCopiesById(ownerId, collectionId, [...ids], language));
  }

  for (const a of asked) {
    const byId = a.language ? copies.get(a.language) : undefined;
    if (!a.language || !byId) {
      out.set(a.offerId, { language: a.language, gaps: [] });
      continue;
    }
    // `templateSets`' shape, over the copies already read.
    const sets: TemplateSet[] = a.composition.map((s) => ({
      title: s.title,
      copies: s.itemIds.flatMap((id) => {
        const copy = byId.get(id);
        return copy ? [copy] : [];
      }),
    }));
    const gaps = a.templates.flatMap(({ field, template }) =>
      field === "name" ? titleFallbacks(template, offerTitleCopies(sets)) : listingFallbacks(template, sets)
    );
    out.set(a.offerId, { language: a.language, gaps: uniqueGaps(gaps) });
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
  const offers = await collectionDb(collectionId).offer.findMany({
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
      await offerComposition(collectionId, offer.id),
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
