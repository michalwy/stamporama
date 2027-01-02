import {
  findCaptureModuleForUrl,
  findModuleForUrl,
  findMessageModuleForComposeUrl,
  findOrdersModuleForUrl,
} from "../platform/modules";
import {
  fillListing,
  prepareListing,
  resolveListedUrlInDocument,
} from "../platform/listing-run";
import { linkifyInstanceUrls, registeredOrigins } from "../core/instance-links";
import {
  anchorIsListRow,
  anchorNeedsLink,
  offerAnchors,
  renderInlineOfferLink,
  renderOfferMarker,
  type OfferMarkerTarget,
} from "../core/offer-marker";
import { isAssistantNode } from "../core/marker-shell";
import {
  orderNeedsMark,
  renderOrderMark,
  type OrderSaleTarget,
} from "../core/order-marker";
import { showOrderDialog, type OrderDialogState } from "../core/order-dialog";
import { renderLotMarker, type LotMarkerTarget } from "../core/lot-marker";
import { getProfileStore } from "../core/profile";
import { markIconUrl as iconUrl } from "../core/mark";
import type { BuyerRatingDraft, PlatformOrder } from "../platform/orders";
import type {
  ListingPhotoPayload,
  DetectedNotice,
  CaptureRequest,
  CaptureResponse,
  ExtractRequest,
  ExtractResponse,
  FillRequest,
  FillResponse,
  ListedHereNotice,
  LotLookupRequest,
  LotLookupResponse,
  ListingSubmittedNotice,
  OfferLookupRequest,
  OfferLookupResponse,
  OrderImportRequest,
  OrderImportResponse,
  OrderLookupRequest,
  OrderLookupResponse,
  OrderRatingRequest,
  OrderRatingResponse,
  OrderBuyerUserIdRequest,
  OrderBuyerUserIdResponse,
  RatingFillRequest,
  RatingFillResponse,
  MessageFillRequest,
  MessageFillResponse,
  MessageLinkRequest,
  MessageLinkResponse,
  ColnectWriteRequest,
  ColnectWriteResponse,
  ColnectCondQtyRequest,
  ColnectExportFetchRequest,
  ColnectExportFetchResponse,
  ColnectCloseSaleRequest,
  ColnectCloseSaleResponse,
  ColnectMarketFetchRequest,
  ColnectMarketFetchResponse,
  ColnectPhotoFetchRequest,
  ColnectPhotoFetchResponse,
  ColnectSaleFetchRequest,
  ColnectSaleFetchResponse,
} from "../core/messages";
import { colnectCloseSaleBody, colnectCloseSalePath } from "../platform/colnect/sale-close";
import { renderCopyIdButtons } from "../platform/colnect/copy-id";
import { matchesColnectUrl } from "../platform/colnect/parse";
import {
  COLNECT_CHALLENGE_MESSAGE,
  COLNECT_MARKET_FETCH_TIMEOUT_MS,
  COLNECT_TOO_MANY_REQUESTS_MESSAGE,
  colnectMarketPauseMs,
  isColnectChallengePage,
  COLNECT_MARKET_MAX_PAGES,
  colnectMarketPath,
  colnectSalePath,
  readColnectMarketPage,
  readColnectSalePage,
  type ColnectMarketLotRead,
  type ColnectMarketOfferRead,
} from "../platform/colnect/market";
import {
  colnectStampPath,
  isColnectStampPage,
  readColnectStampPhoto,
  readColnectStampVariants,
} from "../platform/colnect/photo";
import {
  COLNECT_LIST_WRITE_PATH,
  colnectCondQtyBody,
  colnectListWriteBody,
} from "../platform/colnect/list-write";
import {
  colnectExportFileName,
  colnectLangFromPath,
  colnectListExportFields,
  colnectListExportPath,
  readColnectListExportAnswer,
} from "../platform/colnect/list-export";
import type { ListingPhotoFile, ListingTask } from "../platform/listing";

// Content script. It runs two ways, both guarded so only one instance is ever live per page:
//   • declaratively (manifest `content_scripts`) on Colnect — so the toolbar badge can show how many
//     items the page holds before the popup is ever opened — on Allegro's offer pages and the
//     seller's own assortment list, for the links back to the offers those listings are here (#466)
//     and to the auction lots they are being bid on as (#575), and on Delcampe's own sold-items
//     screens, for what each order is here and the button that records one (#612);
//   • injected on demand by the popup (chrome.scripting) — which also covers tabs that were already
//     open when the extension was installed or reloaded, where the declarative script never ran.
//
// The Colnect pattern is a coarse net (all of colnect.com); `findModuleForUrl` does the precise
// check, so a non-catalog Colnect page simply reports zero. The Allegro one is deliberately narrow
// — the offer pages (`/oferta/*`, `/produkt/*`) and the seller's own assortment list — because #355
// scripted none of that site: a capture starts with a toolbar click, which is what grants access to
// the page. An in-page link cannot wait for a click, so the narrowest match that still covers the
// pages the collector reads their own listings on is the trade made for it. Delcampe's is narrower
// still — the seller's own sold-items screens and nothing else — for the same reason: those are the
// only Delcampe pages this extension has anything to say about.
//
// Detection is entirely local — no instance call is made to produce the badge count.

declare global {
  interface Window {
    __stamporamaAssistantLoaded?: boolean;
  }
}

/** Longest edge of a captured thumbnail, in px — enough to compare a stamp, small to message. */
const THUMB_MAX_EDGE = 96;

/** The already-rendered <img> for a URL, so capture never refetches anything. */
function renderedImage(url: string): HTMLImageElement | null {
  for (const img of Array.from(document.images)) {
    if (img.currentSrc === url || img.src === url) return img;
  }
  return null;
}

/**
 * Re-encode a rendered image as a small `data:` URL by drawing it to a canvas.
 *
 * The extension page is a different origin from Colnect, so pointing an <img> there at a Colnect
 * URL is a hotlink the site may refuse. Capturing here sidesteps that: in the page, the thumbnail
 * is same-origin and already decoded. Returns undefined if the image hasn't loaded, or if the
 * canvas is tainted — which happens when the image comes from a CDN without CORS headers, and is a
 * normal outcome, not an error: the row simply shows no Colnect picture.
 */
function captureThumb(img: HTMLImageElement): string | undefined {
  if (!img.complete || !img.naturalWidth || !img.naturalHeight) return undefined;
  const scale = Math.min(1, THUMB_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  try {
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return undefined; // tainted canvas — cross-origin image without CORS
  }
}

/**
 * Extract the current page with whichever module handles it, or null when none does.
 * `withImages` drives the canvas capture, which is only worth its cost when the window is actually
 * going to display the thumbnails — not on every page view for the badge.
 */
function extractHere(withImages: boolean) {
  const module = findModuleForUrl(location.href);
  if (!module) return null;
  const items = module.extraction.extract(document);
  if (withImages) {
    for (const item of items) {
      if (!item.imageUrl) continue;
      const img = renderedImage(item.imageUrl);
      if (img) item.imageData = captureThumb(img);
    }
  }
  return items;
}

/**
 * Make this page ready and then fill it from `task` (#493).
 *
 * **Prepare first, always.** A marketplace may answer the sale form's address with a page on the way
 * to it, and it may serve the form itself with fields folded away behind its own controls; both are
 * asynchronous and neither is a fill. Running it unconditionally is what makes those one step rather
 * than two rules — and it costs nothing for a module without a `prepare`, which is every module but
 * Allegro's.
 *
 * If preparing ended by navigating, the fill that follows lands on a dying document and reports
 * `retry`; the shell's own answer to that is already **wait for the next load and ask again** (#419),
 * which starts a fresh attempt on the page that arrives.
 *
 * A failing `prepare` replaces the fill's own error, because it is the more specific of the two: "no
 * category, so there is no form to open" says what to do, where "the form has not loaded" does not.
 */
async function fillHere(
  task: ListingTask,
  photos: readonly ListingPhotoFile[]
): Promise<FillResponse> {
  const prepared = await prepareListing(task, document, location.href);
  if (!prepared.ok) return { ok: false, error: prepared.error };
  const result = await fillListing(task, document, location.href, photos);
  if (result.ok) {
    watchForSubmit();
    watchForListedUrl(result.moduleId);
  }
  return result.ok
    ? {
        ok: true,
        moduleId: result.moduleId,
        moduleName: result.moduleName,
        outcome: result.outcome,
      }
    : { ok: false, error: result.error, retry: result.retry };
}

/**
 * Note the moment the collector submits the form the Assistant filled (#412).
 *
 * Filling stops before Save, so what happens afterwards is the collector's own doing — and the two
 * outcomes need telling apart. A submitted listing whose entry page is never recognised is worth
 * reporting, because the listing exists and the offer does not know; a form simply abandoned is worth
 * nothing at all, and reporting it would raise an alarm about an offer nothing happened to.
 *
 * The page is the sale form (the fill refused otherwise), so any submit on it is that listing. **A
 * form the site posts through script raises no `submit` event** and is therefore missed — which is
 * why nothing that matters hangs off this: the listing's own URL is watched for separately (see
 * {@link watchForListedUrl}), and this only decides which of two reports a closed tab produces.
 */
function watchForSubmit(): void {
  document.addEventListener(
    "submit",
    () => {
      void chrome.runtime
        .sendMessage({ type: "listing-submitted" } satisfies ListingSubmittedNotice)
        .catch(() => {});
    },
    { capture: true, once: true }
  );
}

/** How long a filled form is watched for its own confirmation. Long, because it is the collector's
 *  own time being waited on: they review the form, they press the marketplace's button, and only
 *  then does the page have anything to say. */
const CONFIRMATION_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * Watch this page for the confirmation that says **what was listed** (#412/#493).
 *
 * Started the moment the form is filled, and deliberately **not** gated on `submit`: Allegro posts
 * its form through script, so no `submit` event is raised and a watch that waited for one never
 * starts. Nothing is lost by watching early either — a thank-you page can only appear after the form
 * has been posted, so its presence *is* the submission.
 *
 * A `MutationObserver` rather than a poll, because the page only changes once and the wait is long:
 * it costs nothing while nothing happens, and the check it runs is one `getElementById`.
 *
 * The background reads a listed URL off the tab's navigations as well (#412), which is the whole
 * answer on a marketplace that navigates to the new entry. Allegro never navigates — the address bar
 * stays on the form — so without this every Allegro listing ends as "submitted, URL unread", with the
 * listing existing and the offer never learning its address.
 */
function watchForListedUrl(moduleId: string): void {
  const report = (): boolean => {
    const url = resolveListedUrlInDocument(moduleId, document);
    if (!url) return false;
    // Said out loud, unlike anything else this script does: it happens once per listing, it is the
    // moment the offer here goes live, and when it does *not* happen there is otherwise nothing
    // anywhere to look at.
    console.info("[assistant] the listing was posted:", url);
    void chrome.runtime
      .sendMessage({ type: "listed-here", url } satisfies ListedHereNotice)
      .catch(() => {});
    return true;
  };
  // The page may already be showing it — a re-fill on a form that was posted a moment ago.
  if (report()) return;

  const observer = new MutationObserver(() => {
    if (report()) observer.disconnect();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.setTimeout(() => observer.disconnect(), CONFIRMATION_TIMEOUT_MS);
}

/**
 * Turn one messaged image back into a `File` (#411).
 *
 * Built here rather than in the worker because a `File` does not survive extension messaging, and
 * because this is the realm the form lives in: the object a page's uploader receives should have been
 * made by the same window as the page it is handed to.
 */
function toFile(photo: ListingPhotoPayload): ListingPhotoFile {
  const binary = atob(photo.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return {
    photoId: photo.photoId,
    file: new File([bytes], photo.fileName, { type: photo.mime }),
  };
}

/**
 * Make the Stamporama link in a Colnect **private note** clickable (#417).
 *
 * Colnect prints the note as text in one dedicated element on a sale page, so the `{offerUrl}` a
 * listing carries there (#415) cannot be followed without selecting it by hand. The note element is
 * the entire search area — deliberately, rather than the whole page: this rewrites only the field
 * the collector's own text is in, never Colnect's copy.
 *
 * Which URLs become links is decided by `linkifyInstanceUrls` on the registered origins alone, so a
 * page with no note, no profile, or a link to somewhere else is silently untouched.
 */
async function linkifyPrivateNote(): Promise<void> {
  const notes = document.querySelectorAll("._sl-private-note");
  if (notes.length === 0) return;
  const { profiles } = await getProfileStore();
  const origins = registeredOrigins(profiles.map((p) => p.apiBaseUrl));
  for (const note of Array.from(notes)) linkifyInstanceUrls(note, origins, iconUrl);
}

/**
 * Ask the instance which of `platformOfferIds` are offers of this collection (#466).
 *
 * Answers are **remembered for the life of the page**: the assortment table re-renders on every
 * filter, sort and page change, and re-asking about rows we have already asked about would turn one
 * lookup into one per re-render. A miss is remembered too — that is what keeps a page of somebody
 * else's listings from being asked about again and again.
 */
const knownOffers = new Map<string, OfferMarkerTarget | null>();

async function lookupOffers(platformOfferIds: string[]): Promise<void> {
  const unknown = platformOfferIds.filter((id) => !knownOffers.has(id));
  if (unknown.length === 0) return;

  const res = (await chrome.runtime.sendMessage({
    type: "offer-lookup",
    platformOfferIds: unknown,
  } satisfies OfferLookupRequest)) as OfferLookupResponse;
  if (!res?.ok) return;
  for (const id of unknown) knownOffers.set(id, res.matches[id] ?? null);
}

/**
 * The same question of the watchlist: "is this listing a lot I am already bidding on?" (#575).
 *
 * Remembered for the life of the page for the offer lookup's reason, and a miss is remembered too:
 * this is asked on every auction the collector opens, and nearly all of them are auctions nobody
 * here has ever bid on.
 */
const knownLots = new Map<string, LotMarkerTarget | null>();

async function lookupLots(platformOfferIds: string[]): Promise<void> {
  const unknown = platformOfferIds.filter((id) => !knownLots.has(id));
  if (unknown.length === 0) return;

  const res = (await chrome.runtime.sendMessage({
    type: "lot-lookup",
    platformOfferIds: unknown,
  } satisfies LotLookupRequest)) as LotLookupResponse;
  if (!res?.ok) return;
  for (const id of unknown) knownLots.set(id, res.matches[id] ?? null);
}

/** The listing id an anchor points at, through whichever module handles that address — so the shell
 *  never names Allegro, and an anchor pointing anywhere else answers null. */
function anchorListingId(anchor: HTMLAnchorElement): string | null {
  const href = anchor.href;
  if (!href) return null;
  return findCaptureModuleForUrl(href)?.capture.listingId(href) ?? null;
}

/**
 * Draw the link to the offer behind every listing this page links to, and behind the page itself
 * (#466).
 *
 * Two shapes of the same answer. A **listing page** gets the corner chip: the page *is* one offer,
 * and the question was asked before any click. A **list** — Allegro's *Mój asortyment* — gets a small
 * link beside each row's own title, because there the question is asked once per row.
 *
 * The page states which listings it is about — each address read by the module that handles it,
 * exactly as the capture reads the one it is standing on — and the instance states which of those
 * are ours. The page is never asked what it *sells*: a listing the collector is bidding on and one
 * they are selling are the same URL shape and the same markup, and only the collection can tell the
 * two apart.
 *
 * Silent on every listing that is somebody else's, which is nearly all of them, and silent when
 * there is no profile, no instance, or no answer. A marker that appeared on a stranger's auction
 * would be worse than none.
 *
 * Only anchors that are **rows of a list** are answered inline. A page links to listings elsewhere
 * too — the search box above the assortment table suggests them as you type — and those are neither
 * a place the question is being asked nor markup that stays still long enough to answer it.
 */
async function markOwnListings(): Promise<void> {
  const pending: { anchor: HTMLAnchorElement; id: string }[] = [];
  for (const anchor of offerAnchors(document)) {
    if (!anchorIsListRow(anchor)) continue;
    const id = anchorListingId(anchor);
    if (id && anchorNeedsLink(anchor, id)) pending.push({ anchor, id });
  }

  const pageListingId = findCaptureModuleForUrl(location.href)?.capture.listingId(location.href);
  const ids = pending.map((entry) => entry.id);
  if (pageListingId) ids.push(pageListingId);
  if (ids.length === 0) return;

  // Both questions at once, and independently: a listing is one of ours to sell, one of ours to bid
  // on, or — nearly always — neither, and no answer here stands in for another. Only the page's own
  // listing is asked about as a lot: a list of auctions on a marketplace is somebody else's, where
  // the offer side has the collector's own assortment table to answer for.
  await Promise.all([lookupOffers(ids), pageListingId ? lookupLots([pageListingId]) : null]);

  if (pageListingId) {
    const match = knownOffers.get(pageListingId);
    if (match) renderOfferMarker(document, match, iconUrl);
    const lot = knownLots.get(pageListingId);
    if (lot) renderLotMarker(document, lot, iconUrl);
  }
  // A listing that matched nothing is recorded as answered all the same — that is what stops a table
  // of somebody else's offers being re-tested on every re-render for ever.
  for (const { anchor, id } of pending) {
    renderInlineOfferLink(anchor, id, knownOffers.get(id) ?? null, iconUrl);
  }
}

// ── The seller's own sold orders (#612) ─────────────────────────────────────

/** What the instance last said about each order on this page, by the marketplace's own order id.
 *  A miss is remembered too, exactly as the two listing lookups remember theirs: an order that is not
 *  recorded is the ordinary case, and the row showing *Import* is that answer being drawn. */
const knownOrders = new Map<string, OrderSaleTarget | null>();

/**
 * Mark every sold order on this page with what it is here (#612).
 *
 * The page states which orders it holds — read by the module that knows this marketplace, so the
 * shell never names Delcampe — and the **instance** states which of them are already sales. An order
 * it has never heard of gets the *Import* affordance, which is the only mark in the extension that
 * offers an act rather than an answer: it is what the collector came to the screen to do.
 *
 * Silent when the page is not a sold-order screen, when there is no profile, and when the instance
 * says nothing — a marked row that could not actually import would be worse than an unmarked one.
 */
async function markSoldOrders(): Promise<void> {
  const module = findOrdersModuleForUrl(location.href);
  if (!module) return;

  const orders = module.orders.read(document, location.href);
  if (orders.length === 0) return;

  const unknown = orders
    .map((order) => order.orderId)
    .filter((orderId) => !knownOrders.has(orderId));
  if (unknown.length > 0) {
    const res = (await chrome.runtime.sendMessage({
      type: "order-lookup",
      module: module.id,
      orderIds: unknown,
    } satisfies OrderLookupRequest)) as OrderLookupResponse;
    // No answer leaves the page unmarked rather than marked wrongly: nothing is recorded here as far
    // as this page is concerned, and offering to import into an instance that did not reply would
    // promise something the next click cannot deliver.
    if (!res?.ok) return;
    for (const orderId of unknown) knownOrders.set(orderId, res.matches[orderId] ?? null);
  }

  for (const order of orders) {
    if (!orderNeedsMark(order.anchor, order.orderId)) continue;
    drawOrderMark(module.id, order);
  }
}

/**
 * Draw one row's mark from what is currently known about it, and wire its button.
 *
 * A screen that cannot state the whole order (`canImport: false`, #698) says so and offers nothing:
 * the answer — recorded or not — is worth having on a list, and the act belongs on the order's own
 * page, which is the only screen that knows every line.
 */
function drawOrderMark(module: string, order: PlatformOrder, refusal?: string): void {
  const sale = knownOrders.get(order.orderId);
  const state = sale
    ? ({ kind: "recorded", sale } as const)
    : !order.canImport
      ? ({ kind: "not-recorded" } as const)
      : refusal
        ? ({ kind: "refused", message: refusal } as const)
        : ({ kind: "importable" } as const);
  const mark = renderOrderMark(
    order.anchor,
    order.orderId,
    state,
    iconUrl,
    () => {
      void importOrder(module, order);
    },
    order.markPlacement
  );
  if (mark && sale) reportGivenRating(module, order, sale);
  if (mark && sale) reportBuyerUserId(module, order, sale);
}

// ── The buyer's marketplace user id on an order's own page (#2918) ──────────

/** Orders whose buyer id has been sent from this page, so a page that redraws itself reports once. */
const buyerIdsReported = new Set<string>();

/**
 * Beside a recorded order whose buyer has no marketplace user id yet, on a page that states one: send
 * it to the instance once. The backfill for sales imported before the import read the id — reading
 * only, nothing goes to the marketplace. Silent wherever it has nothing to say; a failure is retried
 * on the next visit.
 */
function reportBuyerUserId(module: string, order: PlatformOrder, sale: OrderSaleTarget): void {
  const buyerUserId = order.buyerUserId;
  if (!sale.buyerUserIdWanted || !buyerUserId || buyerIdsReported.has(order.orderId)) return;
  buyerIdsReported.add(order.orderId);
  void (async () => {
    let res: OrderBuyerUserIdResponse;
    try {
      res = (await chrome.runtime.sendMessage({
        type: "order-buyer",
        module,
        orderId: order.orderId,
        buyerUserId,
      } satisfies OrderBuyerUserIdRequest)) as OrderBuyerUserIdResponse;
    } catch {
      return;
    }
    if (res?.ok) knownOrders.set(order.orderId, res.sale);
  })();
}

// ── The buyer rating on an order's own page (#2788) ─────────────────────────

/** Orders whose page-stated rating has been sent to the instance from this page, so a re-scan of a
 *  page that redraws itself reports it once. */
const ratingsReported = new Set<string>();
/**
 * Beside a recorded order, on the order's own page: record a rating the page states as given (#2788).
 *
 * The rating itself is prepared from the sale's own screen in Stamporama (#2792): the Assistant opens
 * this page and fills its form (`rating-fill` below), and the collector presses the marketplace's own
 * button. The page then states the rating, and the next reading of it — this function, on the page
 * that loads after the submit — reports it to the instance. Nothing here submits, clicks or posts.
 *
 * Silent wherever it has nothing to say: a module without the rating part, a list screen
 * (`canImport: false`), a page that states no rating.
 */
function reportGivenRating(module: string, order: PlatformOrder, sale: OrderSaleTarget): void {
  const rating = findOrdersModuleForUrl(location.href)?.orders.rating;
  if (!rating || !order.canImport) return;

  const given = rating.readGiven(document);
  if (given) {
    if (!sale.buyerRating && !ratingsReported.has(order.orderId)) {
      ratingsReported.add(order.orderId);
      void reportRating(module, order, given);
    }
  }
}

/**
 * Fill this page's rating form with the draft the sale's screen handed over (#2792), scroll to it,
 * and **stop** — the collector reviews it and presses the marketplace's own button.
 *
 * A page that states the rating as given is a refusal, not a retry: a rating cannot be given twice.
 * A page without the form is a **retry** — the usual cause is Colnect's anti-bot page, which reloads
 * itself into the real one (#419) — and the worker waits that out, bounded.
 */
function fillRatingHere(draft: BuyerRatingDraft): RatingFillResponse {
  const module = findOrdersModuleForUrl(location.href);
  const rating = module?.orders.rating;
  if (!module || !rating) {
    return { ok: false, error: "This page is not an order page the Assistant can rate from", retry: true };
  }
  if (rating.readGiven(document)) {
    return { ok: false, error: `The buyer is already rated on ${module.name}` };
  }
  const form = rating.findForm(document);
  if (!form) {
    return {
      ok: false,
      error: `${module.name} shows no rating form on this transaction (not signed in, not yet eligible, or a page this Assistant does not recognise)`,
      retry: true,
    };
  }
  if (!rating.fill(form, draft)) {
    return { ok: false, error: `${module.name}'s rating form has changed and could not be filled` };
  }
  // Instant, not smooth: the extension's one motion is the reduced-motion-aware one (#1038).
  form.scrollIntoView({ block: "center" });
  return { ok: true };
}

/**
 * The marketplace's own *message the buyer* address on this order's page (#2919), for the worker to
 * take the tab to. A page that is not the order yet — Colnect's anti-bot page (#419) — is a retry.
 */
function messageLinkHere(): MessageLinkResponse {
  const module = findOrdersModuleForUrl(location.href);
  const writer = module?.orders.message;
  if (!module || !writer) {
    return { ok: false, error: "This page is not an order page the Assistant can write from", retry: true };
  }
  const order = module.orders.read(document, location.href).find((o) => o.canImport);
  if (!order) {
    return { ok: false, error: `${module.name} shows no transaction on this page`, retry: true };
  }
  const url = writer.composeLink(document, location.href, order.orderId);
  return url
    ? { ok: true, url }
    : { ok: false, error: `${module.name} shows no link to message the buyer on this transaction` };
}

/**
 * Write the message into this compose page's form (#2919), scroll to it, and **stop** — the collector
 * reads it and presses the marketplace's own *Submit*. A page without the form is a retry (#419).
 */
function fillMessageHere(body: string): MessageFillResponse {
  const module = findMessageModuleForComposeUrl(location.href);
  const writer = module?.orders.message;
  if (!module || !writer) {
    return { ok: false, error: "This page is not a message form the Assistant can write in", retry: true };
  }
  const form = writer.findForm(document);
  if (!form) {
    return {
      ok: false,
      error: `${module.name} shows no message form (not signed in, or a page this Assistant does not recognise)`,
      retry: true,
    };
  }
  if (!writer.fill(form, body)) {
    return { ok: false, error: `${module.name}'s message form has changed and could not be filled` };
  }
  form.scrollIntoView({ block: "center" });
  return { ok: true };
}

/** Send the page's own rating word to the instance and redraw the mark from its answer. A failure is
 *  silent: the next visit to the page reads it again. */
async function reportRating(module: string, order: PlatformOrder, ratingText: string): Promise<void> {
  let res: OrderRatingResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "order-rating",
      module,
      orderId: order.orderId,
      ratingText,
    } satisfies OrderRatingRequest)) as OrderRatingResponse;
  } catch {
    return;
  }
  if (!res?.ok) return;
  knownOrders.set(order.orderId, res.sale);
  drawOrderMark(module, order);
}

/**
 * Record one order: open the window, ask the instance, and say what happened in both places.
 *
 * **The window opens on the click**, before anything is known, and says it is working. That is the
 * whole of what a mark could not do: pressing *Import* writes to the collection, and what it wrote —
 * or every reason it wrote nothing — is more than a word in somebody else's table cell can carry.
 * The row keeps its own answer beside it (*Importing…*, then the sale or *Not imported*), because
 * the row is where the question was asked and the window is closed as soon as it has been read.
 *
 * Whatever the instance says travels **verbatim** into both: a refusal names a listing and an offer,
 * and rewording it here would put a second vocabulary between the collector and what they have to go
 * and fix.
 */
async function importOrder(module: string, order: PlatformOrder): Promise<void> {
  const say = (state: OrderDialogState) =>
    showOrderDialog(document, order.orderId, state, iconUrl);
  say({ kind: "working" });
  renderOrderMark(
    order.anchor,
    order.orderId,
    { kind: "importing" },
    iconUrl,
    () => {},
    order.markPlacement
  );
  let res: OrderImportResponse;
  try {
    // The element the mark hangs on is not sent: what the instance decides from is what the page
    // printed, and an element is not something a message can carry anyway.
    const { anchor: _anchor, ...reported } = order;
    res = (await chrome.runtime.sendMessage({
      type: "order-import",
      module,
      order: reported,
    } satisfies OrderImportRequest)) as OrderImportResponse;
  } catch (e) {
    res = { ok: false, error: e instanceof Error ? e.message : String(e), problems: [] };
  }
  if (res?.ok) {
    knownOrders.set(order.orderId, res.sale);
    drawOrderMark(module, order);
    say({ kind: "recorded", sale: res.sale, summary: res.summary, created: res.created });
    return;
  }
  const error = res?.error ?? "The import failed.";
  drawOrderMark(module, order, error);
  say({ kind: "refused", message: error, problems: res?.problems ?? [] });
}

/**
 * Put a *Copy ID* button beside every Colnect item-ID the page states (#3058), for the stamps whose
 * item-ID the collector enters by hand in Stamporama. Reads the page only; nothing is sent anywhere.
 */
function markColnectIds(): void {
  if (!matchesColnectUrl(location.href)) return;
  renderCopyIdButtons(document, location.href, async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  });
}

/** How long to let a burst of DOM changes settle before re-scanning. A filtered, sorted or paged
 *  table rewrites hundreds of rows in one go, and scanning after each would be a scan per row. */
const RESCAN_DELAY_MS = 300;

/**
 * Keep the links on a page that redraws itself.
 *
 * The assortment table is a client-rendered list: filtering, sorting and paging replace its rows
 * without a navigation, taking our links with them. So the page is watched rather than read once —
 * and because every anchor we have answered for is marked, a re-scan of an untouched table finds
 * nothing to do and costs one `querySelectorAll`.
 *
 * **Our own writing is not a change worth reacting to.** Drawing a link is a DOM change like any
 * other, so a watcher that does not exclude it schedules a scan for every link it draws, and a page
 * that also redraws itself never settles — which is the page moving under the collector's hands.
 */
function watchForNewListings(): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const observer = new MutationObserver((records) => {
    const theirs = records.some((record) => {
      if (isAssistantNode(record.target)) return false;
      const touched = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
      return touched.length === 0 || touched.some((node) => !isAssistantNode(node));
    });
    if (!theirs) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void markOwnListings().catch(() => {});
      void markSoldOrders().catch(() => {});
      try {
        markColnectIds();
      } catch {
        /* a button that cannot be drawn must not break the page */
      }
    }, RESCAN_DELAY_MS);
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

if (!window.__stamporamaAssistantLoaded) {
  window.__stamporamaAssistantLoaded = true;

  // The listing form's own half (#409): the background worker opened this tab at the sale form and
  // asks the page to fill it in. The fill is DOM work through the task's own module, so it happens
  // here; the module stops before submit, so nothing is posted.
  chrome.runtime.onMessage.addListener(
    (msg: FillRequest, _sender, sendResponse: (r: FillResponse) => void) => {
      if (msg?.type !== "fill") return;
      void fillHere(msg.task, msg.photos.map(toFile)).then(sendResponse);
      // Answered asynchronously: a marketplace whose form is reached through its own entry pages is
      // walked there first (#493), it may be filled a step at a time (#719), and both are waits on
      // the site rather than DOM passes.
      return true;
    }
  );

  // The buyer rating, started from the sale's screen in Stamporama (#2792): the worker opened this
  // transaction page and asks it to fill the rating form. Fill and stop — nothing is submitted.
  chrome.runtime.onMessage.addListener(
    (msg: RatingFillRequest, _sender, sendResponse: (r: RatingFillResponse) => void) => {
      if (msg?.type !== "rating-fill") return;
      try {
        sendResponse(fillRatingHere(msg.draft));
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
  );

  // A message to an order's buyer, started from *Ask the buyer* in Stamporama (#2919). On the order's
  // own page the worker asks for the marketplace's own *message the buyer* link; on the compose page it
  // asks for the message to be written. Fill and stop — nothing is sent.
  chrome.runtime.onMessage.addListener(
    (msg: MessageLinkRequest, _sender, sendResponse: (r: MessageLinkResponse) => void) => {
      if (msg?.type !== "message-link") return;
      try {
        sendResponse(messageLinkHere());
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
  );
  chrome.runtime.onMessage.addListener(
    (msg: MessageFillRequest, _sender, sendResponse: (r: MessageFillResponse) => void) => {
      if (msg?.type !== "message-fill") return;
      try {
        sendResponse(fillMessageHere(msg.body));
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
  );

  // One auction, read for the watchlist (#355). Same shape as `extract` and for the same reason —
  // reading a page is DOM work — but a different question, so a different module half answers it.
  chrome.runtime.onMessage.addListener(
    (msg: CaptureRequest, _sender, sendResponse: (r: CaptureResponse) => void) => {
      if (msg?.type !== "capture") return;
      try {
        const module = findCaptureModuleForUrl(location.href);
        if (!module) {
          sendResponse({ ok: false, error: "No Assistant module captures lots from this page." });
          return;
        }
        const result = module.capture.capture(document, location.href);
        sendResponse(
          result.ok
            ? {
                ok: true,
                moduleId: module.id,
                moduleName: module.name,
                lot: result.lot,
                figures: module.capture.figures,
              }
            : { ok: false, error: result.message, reason: result.reason, message: result.message }
        );
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
  );

  // Putting one item on a Colnect list, or taking it off (#689, ADR-0042). **The one message this
  // extension handles that changes something on somebody else's site.**
  //
  // It happens here rather than in the service worker because Colnect authenticates the call by
  // session cookie alone — no CSRF token, no header — so it has to be same-origin, from a document
  // the collector is signed in on. It is exactly the request clicking the row's own checkbox makes.
  //
  // The page **reports** and never decides: the status and `Retry-After` go back as they came, and
  // what they mean is `platform/colnect/list-write.ts`'s answer, given in the worker that owns the
  // pace and the worklist.
  chrome.runtime.onMessage.addListener(
    (msg: ColnectWriteRequest, _sender, sendResponse: (r: ColnectWriteResponse) => void) => {
      if (msg?.type !== "colnect-write") return;
      void postToColnect(
        colnectListWriteBody({
          colnectId: msg.colnectId,
          lt: msg.lt,
          direction: msg.direction,
        })
      ).then(sendResponse);
      return true;
    }
  );

  // Correcting one condition row of a list entry (#704) — the quantity and the grade an addition
  // should have landed with. Here rather than in the worker for the membership call's reason
  // exactly, and answered the same way: the status and the body as they came, never a judgement.
  chrome.runtime.onMessage.addListener(
    (msg: ColnectCondQtyRequest, _sender, sendResponse: (r: ColnectWriteResponse) => void) => {
      if (msg?.type !== "colnect-cond-qty") return;
      void postToColnect(
        colnectCondQtyBody({ colnectId: msg.colnectId, lt: msg.lt, step: msg.step })
      ).then(sendResponse);
      return true;
    }
  );

  // Asking Colnect for one list's export, and reading the file back (#690). **This one reads**: it
  // is the request Colnect's own *Export list* button makes, and nothing in the account changes.
  //
  // It happens here for the write's reason all the same — the call is authenticated by session
  // cookie and nothing else, so it has to be same-origin from a document the collector is signed in
  // on — and the file is fetched from this same document, because the URL Colnect answers with is
  // authenticated the same way. A cross-origin file this page is not allowed to read is a refusal
  // with a sentence, not a silent empty snapshot: the manual upload is still there, which is
  // precisely why it was kept (#690).
  chrome.runtime.onMessage.addListener(
    (msg: ColnectExportFetchRequest, _sender, sendResponse: (r: ColnectExportFetchResponse) => void) => {
      if (msg?.type !== "colnect-export-fetch") return;
      void fetchColnectExport(msg.lt).then(sendResponse, (e: unknown) =>
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) })
      );
      return true;
    }
  );

  // Closing one of the collector's own sales (#729, ADR-0042). A write, and here rather than in the
  // worker for the list write's reason: Colnect authenticates it by session cookie alone. The page
  // reports the status and body as they came; the worker reads them through `sale-close.ts`.
  chrome.runtime.onMessage.addListener(
    (msg: ColnectCloseSaleRequest, _sender, sendResponse: (r: ColnectCloseSaleResponse) => void) => {
      if (msg?.type !== "colnect-close-sale") return;
      void closeColnectSale(msg.saleId).then(sendResponse);
      return true;
    }
  );

  // Reading one item's market list (#2454). **This one only reads** — the pages Colnect shows anyone
  // browsing its marketplace — and it happens here because Colnect's anti-bot interstitial answers
  // everything that is not this browser's own session (#419). Parsed here too: the worker has no DOM.
  chrome.runtime.onMessage.addListener(
    (msg: ColnectMarketFetchRequest, _sender, sendResponse: (r: ColnectMarketFetchResponse) => void) => {
      if (msg?.type !== "colnect-market-fetch") return;
      void readColnectMarket(msg.colnectId).then(sendResponse, (e: unknown) =>
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) })
      );
      return true;
    }
  );

  // Reading one lot's own sale page (#3087) — which items it holds. Reads only, as above.
  chrome.runtime.onMessage.addListener(
    (msg: ColnectSaleFetchRequest, _sender, sendResponse: (r: ColnectSaleFetchResponse) => void) => {
      if (msg?.type !== "colnect-sale-fetch") return;
      void readColnectSale(msg.saleCode).then(sendResponse, (e: unknown) =>
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) })
      );
      return true;
    }
  );

  // Reading which picture Colnect shows for a stamp (#3788) — one page, for the identify dialog's
  // *It could be* list. Only reads, for the market list's reason.
  chrome.runtime.onMessage.addListener(
    (msg: ColnectPhotoFetchRequest, _sender, sendResponse: (r: ColnectPhotoFetchResponse) => void) => {
      if (msg?.type !== "colnect-photo-fetch") return;
      void readColnectPhoto(msg.colnectId).then(sendResponse, (e: unknown) =>
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) })
      );
      return true;
    }
  );

  chrome.runtime.onMessage.addListener(
    (msg: ExtractRequest, _sender, sendResponse: (r: ExtractResponse) => void) => {
      if (msg?.type !== "extract") return;
      try {
        const items = extractHere(true);
        if (!items) {
          sendResponse({ ok: false, error: "No Assistant module matches this page." });
          return;
        }
        sendResponse({ ok: true, items });
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
  );

  // Report what this page holds, for the toolbar badge — and, when match-on-load is enabled, for
  // the background to dry-run it so the badge counts work to do rather than page contents. Refs
  // only: no names, no image bytes, since this is sent on every supported page view. Best-effort
  // and fire-and-forget (the service worker may be asleep on a page we don't handle).
  try {
    const items = extractHere(false) ?? [];
    const notice: DetectedNotice = {
      type: "detected",
      count: items.length,
      refs: items.map((i) => ({
        platformItemId: i.platformItemId,
        catalogRefs: i.catalogRefs,
        // The printed date rides along (#655), so the load-time match — which the window reuses as
        // its preview — decides the same thing the window's own request would. The stated
        // attributes ride along for the same reason (#739).
        ...(i.issuedOn ? { issuedOn: i.issuedOn } : {}),
        ...(i.attributes ? { attributes: i.attributes } : {}),
      })),
    };
    void chrome.runtime.sendMessage(notice).catch(() => {});
  } catch {
    /* detection must never break the page */
  }

  // Best-effort and last, for the same reason detection is guarded: a note that fails to linkify
  // must cost the collector nothing but the click they were already making. The same goes for the
  // listing marker, which additionally asks the instance a question — one it may not be there to
  // answer, on a page that must not notice either way.
  void linkifyPrivateNote().catch(() => {});
  try {
    markColnectIds();
  } catch {
    /* a button that cannot be drawn must not break the page */
  }
  void markSoldOrders().catch(() => {});
  void markOwnListings()
    .catch(() => {})
    .finally(() => watchForNewListings());
}

/**
 * Ask Colnect to build one list's export and read the CSV back (#690).
 *
 * Two calls, both the collector's own: the request Colnect's button makes, and the file it answers
 * with. Every failure is a sentence rather than a partial result — the instance replaces a snapshot
 * with what comes back, so "some of the file" is the one outcome that must never reach it.
 */
async function fetchColnectExport(lt: number): Promise<ColnectExportFetchResponse> {
  const body = new FormData();
  for (const [name, value] of colnectListExportFields(lt)) body.append(name, value);

  const asked = await fetch(colnectListExportPath(colnectLangFromPath(location.pathname)), {
    method: "POST",
    body,
    // The collector's own session, which is the only authority this ever runs under.
    credentials: "include",
  });
  if (!asked.ok) {
    return { ok: false, error: `Colnect answered HTTP ${asked.status} to the export request.` };
  }

  let payload: unknown;
  try {
    payload = await asked.json();
  } catch {
    // Colnect's own handler parses this as JSON too; anything else is a sign-in page or an outage.
    return { ok: false, error: "Colnect did not answer the export request with an export." };
  }
  const answer = readColnectListExportAnswer(payload);
  if (!answer.ok) return { ok: false, error: answer.message };

  const file = await fetch(answer.url, { credentials: "include" });
  if (!file.ok) {
    return { ok: false, error: `The export file could not be read (HTTP ${file.status}).` };
  }
  const text = await file.text();
  if (!text.trim()) return { ok: false, error: "Colnect answered with an empty export file." };
  return { ok: true, fileName: colnectExportFileName(answer.url, lt), text };
}

/**
 * One form post to Colnect's inventory endpoint, on the collector's own session (#689, #704).
 *
 * The body is always built by `platform/colnect/list-write.ts` — this only carries it — and what
 * comes back is passed on as it came: the status, `Retry-After`, and the body, which since #704
 * carries the entry Colnect made of an addition. The page reports; the worker decides.
 */
async function postToColnect(body: string): Promise<ColnectWriteResponse> {
  try {
    const res = await fetch(COLNECT_LIST_WRITE_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      // The collector's own session, which is the only authority this ever runs under.
      credentials: "include",
    });
    // Read before answering: a body left unread is the one thing the worker cannot ask for again.
    const text = await res.text().catch(() => "");
    return { ok: true, status: res.status, retryAfter: res.headers.get("retry-after"), body: text };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Close one of the collector's own Colnect sales (#729), on their own session.
 *
 * The body and the path come from `platform/colnect/sale-close.ts` — this only carries them — and the
 * answer goes back as it came. The page reports; the worker decides.
 */
async function closeColnectSale(saleId: string): Promise<ColnectCloseSaleResponse> {
  try {
    const res = await fetch(colnectCloseSalePath(colnectLangFromPath(location.pathname)), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: colnectCloseSaleBody(saleId),
      // The collector's own session, which is the only authority this ever runs under.
      credentials: "include",
    });
    const text = await res.text().catch(() => "");
    return { ok: true, status: res.status, body: text };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Read one item's market list (#2454), every page of it up to `COLNECT_MARKET_MAX_PAGES`, on the
 * collector's own session. What a page *says* is `platform/colnect/market.ts`'s answer; this only
 * fetches, pages and adds up.
 */
async function readColnectMarket(colnectId: string): Promise<ColnectMarketFetchResponse> {
  const offers: ColnectMarketOfferRead[] = [];
  const seen = new Set<string>();
  const lotListings: ColnectMarketLotRead[] = [];
  let lots = 0;
  let unreadable = 0;
  let signedInAs: string | null = null;
  let lastPage = 1;
  let page = 1;
  for (; page <= Math.min(lastPage, COLNECT_MARKET_MAX_PAGES); page++) {
    if (page > 1) await new Promise((resolve) => setTimeout(resolve, colnectMarketPauseMs()));
    let res: Response;
    try {
      res = await fetch(colnectMarketPath(colnectId, page), {
        credentials: "include",
        signal: AbortSignal.timeout(COLNECT_MARKET_FETCH_TIMEOUT_MS),
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "TimeoutError") {
        return { ok: false, error: `Colnect did not answer within ${COLNECT_MARKET_FETCH_TIMEOUT_MS / 1000} seconds` };
      }
      throw e;
    }
    const answer = await readColnectAnswer(res);
    if ("error" in answer) return answer;
    const read = readColnectMarketPage(answer.doc);
    signedInAs ??= read.signedInAs;
    lastPage = Math.max(lastPage, read.lastPage);
    lots += read.lots;
    for (const lot of read.lotListings) {
      if (lot.saleCode && lotListings.some((l) => l.saleCode === lot.saleCode)) continue;
      lotListings.push(lot);
    }
    unreadable += read.unreadable;
    for (const offer of read.offers) {
      // Paging a list sorted by price can repeat a listing at a page boundary.
      if (offer.saleCode && seen.has(offer.saleCode)) continue;
      if (offer.saleCode) seen.add(offer.saleCode);
      offers.push(offer);
    }
  }
  return {
    ok: true,
    signedInAs,
    item: {
      colnectId,
      offers,
      lots,
      lotListings,
      unreadable,
      pages: page - 1,
      truncated: lastPage > COLNECT_MARKET_MAX_PAGES,
    },
  };
}

/** Read one lot's own sale page (#3087): the items it holds. What the page *says* is
 *  `platform/colnect/market.ts`'s answer. */
async function readColnectSale(saleCode: string): Promise<ColnectSaleFetchResponse> {
  let res: Response;
  try {
    res = await fetch(colnectSalePath(saleCode), {
      credentials: "include",
      signal: AbortSignal.timeout(COLNECT_MARKET_FETCH_TIMEOUT_MS),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "TimeoutError") {
      return { ok: false, error: `Colnect did not answer within ${COLNECT_MARKET_FETCH_TIMEOUT_MS / 1000} seconds` };
    }
    throw e;
  }
  const answer = await readColnectAnswer(res);
  if ("error" in answer) return answer;
  return { ok: true, items: readColnectSalePage(answer.doc) };
}

/** Read the address of a stamp's picture (#3788) and what is said of its variants (#3812) off its own
 *  page, one request for both. What the page *says* is
 *  `platform/colnect/photo.ts`'s answer. */
async function readColnectPhoto(colnectId: string): Promise<ColnectPhotoFetchResponse> {
  const res = await fetch(colnectStampPath(colnectId), {
    credentials: "include",
    signal: AbortSignal.timeout(COLNECT_MARKET_FETCH_TIMEOUT_MS),
  });
  const answer = await readColnectAnswer(res, isColnectStampPage);
  if ("error" in answer) return answer;
  return {
    ok: true,
    imageUrl: readColnectStampPhoto(answer.doc),
    variants: readColnectStampVariants(answer.doc),
  };
}

/**
 * The page one market request came back with, or why it is not one to read (#3247). **Colnect's Human
 * Challenge, or a `429`, is a stop** (`challenged`): the worker ends the read there rather than ask
 * again. Checked before the status, since a challenge may come with any; only recognised, never touched.
 * `isAskedFor` says a page is the one asked for, whatever else it carries (#3788) — the market's own two
 * kinds of page `isColnectChallengePage` knows by itself.
 */
async function readColnectAnswer(
  res: Response,
  isAskedFor: (doc: Document) => boolean = () => false
): Promise<{ doc: Document } | { ok: false; error: string; challenged?: true }> {
  if (res.status === 429) return { ok: false, error: COLNECT_TOO_MANY_REQUESTS_MESSAGE, challenged: true };
  const doc = new DOMParser().parseFromString(await res.text().catch(() => ""), "text/html");
  if (!isAskedFor(doc) && isColnectChallengePage(doc)) return { ok: false, error: COLNECT_CHALLENGE_MESSAGE, challenged: true };
  if (!res.ok) return { ok: false, error: `Colnect answered HTTP ${res.status}` };
  return { doc };
}
