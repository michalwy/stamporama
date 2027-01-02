// The phone screens' addresses and where the home-screen icon lands (#2002, ADR-0072).
//
// Pure, so the unit suite holds it: the one decision here is what `/phone` does with the collector's
// collections, and it is the decision a phone screen added later must not have to re-make.

/** What the home-screen icon opens (the manifest's `start_url`). */
export const PHONE_START_PATH = "/phone";

/**
 * The phone's list of the collector's collections (#2574) — where *Other collections* goes. Apart
 * from `/phone`, which goes straight to the remembered collection and so could not offer the list.
 */
export const PHONE_COLLECTIONS_PATH = "/phone/collections";

/**
 * Where *Other collections* leads (#3608): the external provider's list of all of a person's
 * collections when it has one, asked with `view=phone` to open them on their phone screens (ADR-0096
 * decision 8), else the phone's own list.
 */
export function phoneAllCollectionsHref(provider: { readonly collectionsUrl: string | null } | null): string {
  if (!provider?.collectionsUrl) return PHONE_COLLECTIONS_PATH;
  const url = new URL(provider.collectionsUrl);
  url.searchParams.set("view", "phone");
  return url.toString();
}

/** A collection's phone start screen — the full app's link to the phone, and the icon's landing. */
export function phoneHomePath(collectionSlug: string): string {
  return `/c/${collectionSlug}/phone`;
}

/** One stamp's phone screen (#2003) — what a search hit and a browsed stamp open on the phone. */
export function phoneStampPath(collectionSlug: string, stampId: string): string {
  return `${phoneHomePath(collectionSlug)}/stamps/${stampId}`;
}

/** Browsing (#2005): the collection's top-level areas, where area → year → issue → stamp starts. */
export function phoneBrowsePath(collectionSlug: string): string {
  return `${phoneHomePath(collectionSlug)}/browse`;
}

/** One area while browsing: its sub-areas and the years of its own issues. */
export function phoneBrowseAreaPath(collectionSlug: string, areaId: string): string {
  return `${phoneBrowsePath(collectionSlug)}/areas/${areaId}`;
}

/**
 * The address segment of the issues with no year — the desk's issue list says `none` for that bucket
 * (`IssueListFilterOpts.year`), and the phone says the same.
 */
export const PHONE_NO_YEAR = "none";

/** One year of one area's issues; `null` is the issues with no year. */
export function phoneBrowseYearPath(
  collectionSlug: string,
  areaId: string,
  year: number | null
): string {
  return `${phoneBrowseAreaPath(collectionSlug, areaId)}/${year === null ? PHONE_NO_YEAR : year}`;
}

/** What a year segment of the address says: a year, the no-year bucket, or nothing this screen has. */
export function parsePhoneYear(segment: string): number | null | undefined {
  if (segment === PHONE_NO_YEAR) return null;
  if (!/^\d{1,4}$/.test(segment)) return undefined;
  return Number(segment);
}

/** One issue's stamps while browsing — what a stamp on the phone is opened from. */
export function phoneBrowseIssuePath(collectionSlug: string, issueId: string): string {
  return `${phoneBrowsePath(collectionSlug)}/issues/${issueId}`;
}

/** Sales to do (#2007) — where a sale recorded on the phone (#2009) is taken on from. */
export function phoneSalesPath(collectionSlug: string): string {
  return `${phoneHomePath(collectionSlug)}/sales`;
}

/** One offer's phone screen (#2008) — what a post's lot opens on the phone (#2626). */
export function phoneOfferPath(collectionSlug: string, offerId: string): string {
  return `${phoneHomePath(collectionSlug)}/offers/${offerId}`;
}

/** The phone's list of Facebook posts (#2626), newest first. */
export function phonePostsPath(collectionSlug: string): string {
  return `${phoneHomePath(collectionSlug)}/posts`;
}

/** One Facebook post's phone screen (#2626), by its short number as the desk's post screen is. */
export function phonePostPath(collectionSlug: string, postNo: number): string {
  return `${phonePostsPath(collectionSlug)}/${postNo}`;
}

/** One proposal's phone screen (#2625), by its short number as the desk's proposal screen is — what a
 *  post's phone screen links a proposal made from it to (#2626). */
export function phoneProposalPath(collectionSlug: string, proposalNo: number): string {
  return `${phoneProposalsPath(collectionSlug)}/${proposalNo}`;
}

/** Proposals on the phone (#2625): the list, the open ones by default. */
export function phoneProposalsPath(collectionSlug: string): string {
  return `${phoneHomePath(collectionSlug)}/proposals`;
}

/** Starting a purchase on the phone (#2006): the form. */
export function phonePurchaseNewPath(collectionSlug: string, lotCheckId?: string): string {
  const path = `${phoneHomePath(collectionSlug)}/purchases/new`;
  return lotCheckId ? `${path}?lot=${encodeURIComponent(lotCheckId)}` : path;
}

/** *Worth buying?* (#3816): a new check of a lot, or one already made. */
export function phoneLotCheckPath(collectionSlug: string, checkId?: string): string {
  const path = `${phoneHomePath(collectionSlug)}/worth-buying`;
  return checkId ? `${path}?check=${encodeURIComponent(checkId)}` : path;
}

/** A purchase started on the phone — what saving the form opens, and where #2011 adds its photos. */
export function phonePurchasePath(collectionSlug: string, purchaseId: string): string {
  return `${phoneHomePath(collectionSlug)}/purchases/${purchaseId}`;
}

export type PhoneStart =
  /** Straight into a collection: the only one, or the one remembered. */
  | { kind: "collection"; href: string }
  /** Several and none remembered: the phone's own list to choose from. */
  | { kind: "choose" }
  /** None yet: a collection is created at the desk, so the phone says so and links there. */
  | { kind: "none" };

/**
 * Where `/phone` takes the collector (#2002, #2574): the only collection when there is one, else the
 * collection last opened on the phone (`rememberedId`, the account's), else the list.
 *
 * The remembered collection counts only while it is still among the collector's own — a deleted one
 * is cleared by the database, but the list is the authority on what is theirs, so anything not in it
 * falls back to the list rather than to a screen that would not open.
 */
export function phoneStart(
  collections: readonly { id: string; slug: string }[],
  rememberedId: string | null = null
): PhoneStart {
  if (collections.length === 0) return { kind: "none" };
  if (collections.length === 1) return { kind: "collection", href: phoneHomePath(collections[0].slug) };
  const remembered = rememberedId ? collections.find((c) => c.id === rememberedId) : undefined;
  if (remembered) return { kind: "collection", href: phoneHomePath(remembered.slug) };
  return { kind: "choose" };
}
