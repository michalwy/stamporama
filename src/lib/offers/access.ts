import "server-only";
import { collectionDb } from "../db-handles";
import { type OfferState, isOfferState, type OfferListingType, normalizeListingType } from "../offer-rules";
import { normalizePhotoSides, seedCollagePairing } from "../offer-photo-config";
import { normalizeCollageGridMode, normalizeCollageGridShape } from "../collage-template-rules";
import { OfferActionBlockedError } from "./errors";

// Whose offer it is, and what its platform gives it: the owner checks every offer read and write
// starts with, and the platform's currency, templates and photo defaults as an offer inherits them.
// Split out of `offers.ts` (#3301).

export async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<{ baseCurrency: string }> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true, baseCurrency: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
  return { baseCurrency: col.baseCurrency };
}

interface OfferRef {
  platformId: string;
  state: OfferState;
  /** How the listing is sold (#449) — what decides whether a price write is a *bid refresh* worth
   * dating, or a seller changing their own asking price. */
  listingType: OfferListingType;
  /** The stored price as a 2-dp string, so a write that leaves it where it was is not dated as a
   * fresh observation (#449). */
  price: string;
  /** The Facebook group this auction is in (#1544), or null on every offer not on Facebook — which
   * is what decides whether a copy added to it is asked about the other Facebook auctions. */
  facebookGroupId: string | null;
}

export async function assertOfferOwner(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferRef> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      platformId: true,
      state: true,
      listingType: true,
      price: true,
      facebookGroupId: true,
      collection: { select: { ownerId: true } },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) {
    throw new Error("Offer not found or access denied.");
  }
  return {
    platformId: offer.platformId,
    state: (isOfferState(offer.state) ? offer.state : "active") as OfferState,
    listingType: normalizeListingType(offer.listingType),
    price: offer.price.toFixed(2),
    facebookGroupId: offer.facebookGroupId,
  };
}

interface OfferSetRef {
  offerId: string;
  offerState: OfferState;
  /** As on {@link OfferRef}: whether the offer is a Facebook auction (#1544). */
  facebookGroupId: string | null;
}

export async function assertOfferSetOwner(
  ownerId: string,
  collectionId: string,
  setId: string
): Promise<OfferSetRef> {
  const set = await collectionDb(collectionId).offerSet.findUnique({
    where: { id: setId, offer: { collectionId } },
    select: {
      offerId: true,
      offer: {
        select: {
          state: true,
          facebookGroupId: true,
          collection: { select: { ownerId: true } },
        },
      },
    },
  });
  if (!set || set.offer.collection.ownerId !== ownerId) {
    throw new Error("Offer set not found or access denied.");
  }
  return {
    offerId: set.offerId,
    offerState: (isOfferState(set.offer.state) ? set.offer.state : "active") as OfferState,
    facebookGroupId: set.offer.facebookGroupId,
  };
}

/** The templates a platform generates its listing texts from, plus the language they are written in.
 * A null / blank template means the field is not generated at all: the title then falls back to the
 * derived label (#209), and the description (#266) / private note (#267) simply stay empty — which is
 * also how a platform without a private-note feature is configured. */
export interface PlatformTemplates {
  titleTemplate: string | null;
  descriptionTemplate: string | null;
  privateNoteTemplate: string | null;
  /** Listing language (#293), null when the platform lists in the collection's default language. */
  titleLanguage: string | null;
}

/** What the platform's description field accepts (#319) — seeded onto every offer created on it,
 * exactly as the photo defaults are, so a listing keeps the interpretation it was written for. */
interface PlatformDescriptionFormat {
  descriptionFormat: string;
}

/** The photo defaults a platform seeds onto every offer created on it (#308): which scan sides to
 * include, the per-tile label template (#312), and the collage template (#307) whose render numbers
 * are copied in. The platform's *limits* are deliberately not here — they describe what the platform
 * accepts and are read live at render time (#310). */
export interface PlatformPhotoDefaults {
  photoSides: string;
  /** #521: photograph single-copy sets on their own while this platform's photo limit has room. */
  photoPreferSingles: boolean;
  tileLabelLeftTemplate: string | null;
  tileLabelRightTemplate: string | null;
  defaultCollageTemplateId: string | null;
  /** #1673: group a set's copies by checklist, and the template the groups copy their numbers from. */
  photoGroupByChecklist: boolean;
  defaultGroupCollageTemplateId: string | null;
}

const SEED_TEMPLATE_SELECT = {
  gridMode: true,
  gridShape: true,
  pairSides: true,
  rows: true,
  columns: true,
  gapPercent: true,
  background: true,
  labelPercent: true,
} as const;

/** The offer photo columns a newly created offer starts with (#308) — the platform's sides and label
 * template, plus the collage numbers copied from its default template. A platform with no default
 * template (or one deleted since) leaves the collage numbers null: there is nothing to render until
 * a template is picked on the offer itself. The one-off collage of ticked copies (#2052) starts from
 * the same seed. */
export async function seedPhotoConfig(collectionId: string, platform: PlatformPhotoDefaults) {
  const [template, groupTemplate] = await Promise.all([
    platform.defaultCollageTemplateId
      ? collectionDb(collectionId).collageTemplate.findUnique({
          where: { id: platform.defaultCollageTemplateId, collectionId },
          select: SEED_TEMPLATE_SELECT,
        })
      : null,
    platform.defaultGroupCollageTemplateId
      ? collectionDb(collectionId).collageTemplate.findUnique({
          where: { id: platform.defaultGroupCollageTemplateId, collectionId },
          select: SEED_TEMPLATE_SELECT,
        })
      : null,
  ]);
  return {
    // The platform says *which* sides; its template says how the two are arranged (#694), so a
    // paired template upgrades a both-sides platform to `paired` and leaves a front-only or
    // back-only one exactly as it is. Seeding **only ever upgrades** (#878): a platform with no
    // default template — or one that does not pair — has stated nothing about arrangement, so a
    // platform already on `paired` stays there rather than being silently downgraded to `both`.
    // That is `seedCollagePairing`, and it is deliberately not the picker's `applyCollagePairing`.
    photoSides: seedCollagePairing(
      normalizePhotoSides(platform.photoSides),
      template?.pairSides ?? false
    ),
    photoPreferSingles: platform.photoPreferSingles,
    photoLabelLeftTemplate: platform.tileLabelLeftTemplate?.trim() || null,
    photoLabelRightTemplate: platform.tileLabelRightTemplate?.trim() || null,
    collageGridMode: template ? normalizeCollageGridMode(template.gridMode) : null,
    collageGridShape: template ? normalizeCollageGridShape(template.gridShape) : null,
    collageRows: template?.rows ?? null,
    collageColumns: template?.columns ?? null,
    collageGapPercent: template?.gapPercent ?? null,
    collageBackground: template?.background ?? null,
    collageLabelPercent: template?.labelPercent ?? null,
    // #1673: the switch, and the group template's numbers copied the same way. Its pairing is not
    // read — which sides are photographed is one answer for the whole offer.
    photoGroupByChecklist: platform.photoGroupByChecklist,
    groupCollageGridMode: groupTemplate ? normalizeCollageGridMode(groupTemplate.gridMode) : null,
    groupCollageGridShape: groupTemplate ? normalizeCollageGridShape(groupTemplate.gridShape) : null,
    groupCollageRows: groupTemplate?.rows ?? null,
    groupCollageColumns: groupTemplate?.columns ?? null,
    groupCollageGapPercent: groupTemplate?.gapPercent ?? null,
    groupCollageBackground: groupTemplate?.background ?? null,
    groupCollageLabelPercent: groupTemplate?.labelPercent ?? null,
  };
}

/** Verify a platform exists in the collection; returns its fixed
 * currency (#196), which may be null when not set yet, alongside its listing templates + language. */
export async function assertPlatform(
  collectionId: string,
  platformId: string
): Promise<
  PlatformTemplates &
    PlatformPhotoDefaults &
    PlatformDescriptionFormat & {
      platformCurrency: string | null;
      /** The platform's fallback **starting price** for a new auction (#362, narrowed in #449),
       * already a 2-dp string, or null. Read at creation only — it outranks the price suggestions
       * read off the goods (#553), and is stored only while the platform's default type is
       * `auction`. */
      defaultStartingPrice: string | null;
      /** How a new offer here is sold by default (#449), or null for "no preference" — read at
       * creation exactly as the price above is, and outranked by anything the form states. */
      defaultListingType: string | null;
      /** The extension's platform module (#406), or null for a marketplace listed by hand. Read here
       * because a generated listing text can name the catalogue entry the piece stands under
       * (`{listedAs}`, #619), which only a platform listing *against* a catalogue has. */
      platformModule: string | null;
    }
> {
  const contact = await collectionDb(collectionId).platform.findFirst({
    where: { id: platformId, collectionId },
    select: {
      platformCurrency: true,
      defaultStartingPrice: true,
      defaultListingType: true,
      platformModule: true,
      titleTemplate: true,
      descriptionTemplate: true,
      privateNoteTemplate: true,
      descriptionFormat: true,
      titleLanguage: true,
      photoSides: true,
      photoPreferSingles: true,
      tileLabelLeftTemplate: true,
      tileLabelRightTemplate: true,
      defaultCollageTemplateId: true,
      photoGroupByChecklist: true,
      defaultGroupCollageTemplateId: true,
    },
  });
  if (!contact) {
    throw new OfferActionBlockedError("no-platform", "Choose a platform to list on.");
  }
  return {
    platformCurrency: contact.platformCurrency,
    defaultStartingPrice: contact.defaultStartingPrice?.toFixed(2) ?? null,
    defaultListingType: contact.defaultListingType,
    platformModule: contact.platformModule,
    titleTemplate: contact.titleTemplate,
    descriptionTemplate: contact.descriptionTemplate,
    privateNoteTemplate: contact.privateNoteTemplate,
    descriptionFormat: contact.descriptionFormat,
    titleLanguage: contact.titleLanguage,
    photoSides: contact.photoSides,
    photoPreferSingles: contact.photoPreferSingles,
    tileLabelLeftTemplate: contact.tileLabelLeftTemplate,
    tileLabelRightTemplate: contact.tileLabelRightTemplate,
    defaultCollageTemplateId: contact.defaultCollageTemplateId,
    photoGroupByChecklist: contact.photoGroupByChecklist,
    defaultGroupCollageTemplateId: contact.defaultGroupCollageTemplateId,
  };
}

/**
 * The platform's fixed currency (#196), inherited and locked by every offer/sale routed to it.
 * When the platform already has a currency it wins (the offer is locked to it). When it has none,
 * this is the first offer/sale on the platform: `fallback` (chosen inline on the offer/sale form)
 * is written to the platform and returned. Throws `no-currency` when unset and no fallback given.
 */
export async function resolvePlatformCurrency(
  collectionId: string,
  platformId: string,
  existing: string | null,
  fallback: string | null
): Promise<string> {
  if (existing) return existing;
  const first = fallback?.trim();
  if (!first) {
    throw new OfferActionBlockedError(
      "no-currency",
      "Set this platform's currency before listing an offer on it."
    );
  }
  await collectionDb(collectionId).platform.update({
    where: { id: platformId, collectionId },
    data: { platformCurrency: first },
  });
  return first;
}
