// The instance's own absolute URLs (#415). Everything the app shows a collector is reached through
// Next's routing, so an absolute URL is only ever needed for the one case routing cannot serve: a
// link that leaves the instance and has to point back at it — the `{offerUrl}` token a listing text
// carries onto a marketplace page.
//
// The base is `BETTER_AUTH_URL`, which a deployment already has to set correctly (Better Auth
// redirects through it), rather than a second setting that could disagree with it. Unset — a
// misconfigured install — yields null and the token simply renders empty: a relative path is worse
// than nothing once the text is sitting on someone else's site.

/** This instance's base URL without a trailing slash, or null when it is not configured. */
export function appBaseUrl(): string | null {
  const raw = process.env.BETTER_AUTH_URL?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

/** The absolute short URL of one offer, or null when {@link appBaseUrl} is unset. Mirrors the route
 * `/o/[collectionSlug]/[offerNo]`, which redirects to the offer's canonical screen.
 *
 * The **short** form, built from `Offer.offerNo` (#416), because this URL's whole job is to fit
 * inside a marketplace field: Colnect's private note allows 100 characters (#402), and the
 * canonical `/c/<slug>/offers/<cuid>` address is 69 of them before the collector writes a word —
 * with an over-long text posted not truncated but not at all (#405). This one is about forty. */
export function offerScreenUrl(collectionSlug: string, offerNo: number): string | null {
  const base = appBaseUrl();
  if (!base) return null;
  return `${base}/o/${encodeURIComponent(collectionSlug)}/${offerNo}`;
}

/** The absolute address of one auction lot, or null when {@link appBaseUrl} is unset: its sale's
 * screen with the lot open, the address the quick-jump box sends `lot 12` to. Used by the morning
 * auction reminder (#1373), a link that leaves the instance in an email. */
export function auctionLotScreenUrl(
  collectionSlug: string,
  auctionSaleId: string,
  auctionLotId: string
): string | null {
  const base = appBaseUrl();
  if (!base) return null;
  return (
    `${base}/c/${encodeURIComponent(collectionSlug)}/auctions/sales/` +
    `${encodeURIComponent(auctionSaleId)}?lot=${encodeURIComponent(auctionLotId)}`
  );
}

/** The absolute address of *My feedback*, or null when {@link appBaseUrl} is unset: what the mail about one's
 * reports links to (#3643). */
export function myFeedbackUrl(collectionSlug: string): string | null {
  const base = appBaseUrl();
  return base && `${base}/c/${encodeURIComponent(collectionSlug)}/feedback`;
}

/** The absolute address of one report's page in *My feedback*, or null when {@link appBaseUrl} is unset (#3687).
 * It opens for the report's own sender alone, in any collection of theirs. */
export function myFeedbackReportUrl(collectionSlug: string, reportId: string): string | null {
  const list = myFeedbackUrl(collectionSlug);
  return list && `${list}/${encodeURIComponent(reportId)}`;
}
