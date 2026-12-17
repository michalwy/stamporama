import "server-only";
import { prisma } from "../db";
import {
  offerTitleCopies,
  titleFallbacks,
  titleFallbackKey,
  listingFallbacks,
  type TitleFallback,
  type TemplateSet,
  type TitleTemplateCopy,
} from "../offer-title-template";
import { TITLE_COPY_SELECT, makeTitleCopyMapper, type TitleCopyRow } from "../title-copy";
import { assertCollectionOwner, type PlatformTemplates, assertPlatform } from "./access";
import { OFFER_SETS_ORDER_BY, SET_ITEM_ORDER_SELECT, orderedItemIds } from "./set-rows";

// Listing text generation (#209/#210, #266, #267), the part the offer reads call: which template is
// in force for an offer, the copies a title is rendered over, and the translation gaps behind the
// printed texts. Split out of `offers.ts` with those reads (#3301); the generation itself and its
// previews are still in `offers.ts`.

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
    prisma.item.findMany({ where: { id: { in: itemIds }, collectionId }, select: TITLE_COPY_SELECT }),
    makeTitleCopyMapper(ownerId, collectionId, language),
  ]);
  return new Map(rows.map((r: TitleCopyRow) => [r.id, mapCopy(r)]));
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
  const offers = await prisma.offer.findMany({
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
