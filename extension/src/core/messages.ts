import type { ExtractedAttributes, ExtractedItem } from "../platform/types";
import type { ColnectVariantFacts } from "../platform/colnect/photo";
import type { ListingFillOutcome, ListingTask } from "../platform/listing";
import type { CapturedLot, CaptureRefusal, PlatformCapture } from "../platform/capture";
import type {
  AttributeProposal,
  BackfillProposal,
  DateProposal,
  MatchResult,
} from "./decisions";
import type { BuyerMessageTask } from "./buyer-message-handoff";
import type { CaptureOutcome, LotReadProposal } from "./capture";
import type { OfferMarkerTarget } from "./offer-marker";
import type { LotMarkerTarget } from "./lot-marker";
import type { OrderSaleTarget } from "./order-marker";
import type { OrderImportSummary } from "./order-dialog";
import type { BuyerRatingDraft, PlatformOrder } from "../platform/orders";
import type { RatingTask } from "./rating-handoff";
import type { SearchAnswer } from "./search";
import type {
  ApplyDirection,
  ApplyHandoffReport,
  ApplyHandoffState,
  ApplyTask,
} from "./colnect-apply-handoff";
import type { ColnectCondQtyStep } from "../platform/colnect/list-write";
import type {
  ExportHandoffReport,
  ExportHandoffState,
  ExportTask,
} from "./colnect-export-handoff";
import type { CloseTask } from "./colnect-close-handoff";
import type { MarketItemRead, MarketRead, MarketTask } from "./colnect-market-handoff";
import type { ColnectSaleItemRead } from "../platform/colnect/market";

// Typed message contracts. The popup asks the content script to extract, and asks the background
// service worker to match/confirm against the active profile's instance (background fetch is exempt
// from CORS under host_permissions, so all instance calls go through the SW).

// popup → content script (in the active tab)
export interface ExtractRequest {
  type: "extract";
}
export type ExtractResponse =
  | { ok: true; items: ExtractedItem[] }
  | { ok: false; error: string };

// background → content script (in the tab it opened on the sale form, #409). The fill runs in the
// page rather than in the worker because it is DOM work, and the module that performs it is the
// same one on both sides — only the document differs.
export interface FillRequest {
  type: "fill";
  task: ListingTask;
  /** The offer's rendered images, travelling **with** the task (#719). They used to be a second
   *  message sent after the fill, so that nothing reached a marketplace until the form was otherwise
   *  complete — a rule Colnect's uploader needs (#402) and the shell used to hold for everybody. It
   *  cannot: Allegro's wizard will not be filled past its picture step without them. So the bytes
   *  cross once, with the task, and each module places them where its own form asks for them.
   *
   *  Base64, because extension messaging is JSON and a `File` does not survive it. The page turns
   *  them back into `File`s, which is also where they belong — the form is there. */
  photos: ListingPhotoPayload[];
}

/** One image on its way to a sale form (#411). */
export interface ListingPhotoPayload {
  photoId: string;
  fileName: string;
  mime: string;
  /** The image's bytes, base64. */
  data: string;
}
export type FillResponse =
  | { ok: true; moduleId: string; moduleName: string; outcome: ListingFillOutcome }
  /** `retry` says the page is not the form **yet** (#419) — the marketplace answered the sale form's
   *  own address with something that reloads itself into it, so the worker waits for the next load
   *  and asks again instead of reporting a fill that never happened. */
  | { ok: false; error: string; retry?: boolean };

// capture window → content script (in the tab holding the auction, #355). The same shape as
// `extract`, for the same reason: reading a page is DOM work and happens where the DOM is. A refusal
// carries its `reason` so the window can say what the page *is* — a fixed-price offer is not an
// error, and telling the collector that is more use than a lot with an invented closing time.
export interface CaptureRequest {
  type: "capture";
}
export type CaptureResponse =
  | {
      ok: true;
      moduleId: string;
      moduleName: string;
      lot: CapturedLot;
      /** Which bids the page can state (#742) — the window shows those fields and no others. */
      figures: PlatformCapture["figures"];
    }
  | ({ ok: false; error: string } & Partial<CaptureRefusal>);

// capture window → background service worker: write the lot to the active profile's instance (#355).
// It goes through the worker like every other instance call, because a cross-site fetch is only
// exempt from CORS there. `dryRun` asks what *would* happen — which parcel it lands in, whether the
// seller is new here, whether this listing is already watched — and writes nothing.
export interface CaptureSaveRequest {
  type: "capture-save";
  /** The module that read the page (#742). The instance needs it for the one fact the page cannot
   *  state — which of the collection's platforms this marketplace is — and for how that
   *  marketplace's lots are recognised and grouped. */
  module: string;
  lot: CapturedLot;
  dryRun: boolean;
}
export type CaptureSaveResponse =
  | { ok: true; result: CaptureOutcome }
  | { ok: false; error: string };

// capture window → background service worker: **Read lot** (#3266) — the lot just saved, read by the
// AI on the instance from the description and photo addresses the page showed. Answers a proposal and
// writes nothing.
export interface CaptureReadRequest {
  type: "capture-read";
  lotId: string;
  description: string | null;
  photoUrls: string[];
}
export type CaptureReadResponse = { ok: true; proposal: LotReadProposal } | { ok: false; error: string };

// capture window → background service worker: **Save lines** (#3266) — the proposed lines the
// collector kept, written as the lot's lines (replacing any it had).
export interface CaptureLinesRequest {
  type: "capture-lines";
  lotId: string;
  lines: { stampId: string; conditionIds: string[]; quantity: number }[];
}
export type CaptureLinesResponse = { ok: true } | { ok: false; error: string };

// content script (on a marketplace page) → background service worker: "which of these listings are
// offers of mine?" (#466). It goes through the worker for the same reason every other instance call
// does — a cross-site fetch is only exempt from CORS there — and because the profile and its token
// live there, which a script running inside somebody else's page must never hold.
//
// **Many ids at once**, because the seller's own assortment page is a list: asking per row would be
// a request per row. A single listing page is the batch of one.
//
// The answer is what the page needs to draw its links and nothing else: a finished address, the
// offer's number, its title and its state, keyed by the marketplace id each answers for. An id that
// matched nothing is simply absent — most listings are somebody else's, which is not an error.
export interface OfferLookupRequest {
  type: "offer-lookup";
  /** The marketplace's own listing ids, read from the addresses by the page's own module. */
  platformOfferIds: string[];
}
export type OfferLookupResponse =
  | { ok: true; matches: Record<string, OfferMarkerTarget> }
  | { ok: false; error: string };

// content script (on a marketplace page) → background service worker: "am I already tracking this
// listing as an auction lot?" (#575). The same trip as the offer lookup above, through the worker
// for the same reasons, and a separate question rather than a second field on that answer: the two
// are asked of different halves of the collection — the shop and the watchlist — and a page that
// turns out to be neither must be able to hear both misses without either standing in for the other.
export interface LotLookupRequest {
  type: "lot-lookup";
  /** The marketplace's own listing ids, read from the addresses by the page's own module. */
  platformOfferIds: string[];
}
export type LotLookupResponse =
  | { ok: true; matches: Record<string, LotMarkerTarget> }
  | { ok: false; error: string };

// content script (on a marketplace's own sold-order screens) → background service worker: "which of
// these orders are already recorded here?" (#612). The selling-side sibling of the two lookups above
// and the same trip for the same reasons — the worker holds the profile and its token, and a
// cross-site fetch is only exempt from CORS there.
//
// **Many orders at once**, because a phase screen is a list of them. An order that is not recorded
// yet is an absent entry rather than an error: it is the ordinary case, and the one the *Import*
// affordance on that row exists for.
export interface OrderLookupRequest {
  type: "order-lookup";
  /** Which marketplace's orders these are — the id of the module that read the page (#698). Sent
   *  because the instance answers per marketplace: an order id is only unique inside the site that
   *  issued it, and two of them could be the same digits. The shell still never names one. */
  module: string;
  /** The marketplace's own order ids, read from the addresses by the page's own module. */
  orderIds: string[];
}
export type OrderLookupResponse =
  | { ok: true; matches: Record<string, OrderSaleTarget> }
  | { ok: false; error: string };

/** One order exactly as the page printed it — the module's own reading, minus the element it is to
 *  be marked on. What the instance decides *from*, and deliberately not a decision itself (#409). */
export type ReportedOrder = Omit<PlatformOrder, "anchor">;

// content script → background service worker: "the order's page now states the buyer rating as
// given" (#2788). Sent only after the collector pressed the marketplace's own button — the Assistant
// fills the rating form and stops — and carrying the page's own word, verbatim, for the instance to
// read and record on the sale.
export interface OrderRatingRequest {
  type: "order-rating";
  module: string;
  orderId: string;
  ratingText: string;
}
export type OrderRatingResponse = { ok: true; sale: OrderSaleTarget } | { ok: false; error: string };

// content script → background service worker: "this recorded order's page states the buyer's
// marketplace user id" (#2918). Sent once per page, only when the lookup said the sale's buyer has
// none — the backfill for sales imported before the import read it. Reading only: nothing goes to
// the marketplace.
export interface OrderBuyerUserIdRequest {
  type: "order-buyer";
  module: string;
  orderId: string;
  buyerUserId: string;
}
export type OrderBuyerUserIdResponse = OrderRatingResponse;

// instance content script (on a sale's own screen) → background: "open this sale's transaction and
// fill the buyer rating" (#2792). Answered in this one message once the form is filled or the run
// gave up. `ok: true` means the form on the opened page holds the proposal, and nothing more: the
// collector submits it there with the marketplace's own button.
export interface RateBuyerRequest {
  type: "rate-buyer";
  task: RatingTask;
  /** The handoff this is, echoed back so the page can tell an answer from a leftover. */
  requestId: string;
}
export type RateBuyerResponse = { ok: true; moduleName: string } | { ok: false; error: string };

// instance content script (on a sale's *Ask the buyer*) → background: "open a message to this buyer
// on the marketplace and write this into it" (#2919). Answered once the form is filled or the run gave
// up. `ok: true` means the form holds the message, and nothing more: the collector sends it.
export interface WriteBuyerRequest {
  type: "write-buyer";
  task: BuyerMessageTask;
  requestId: string;
}
export type WriteBuyerResponse = { ok: true; moduleName: string } | { ok: false; error: string };

// background → content script on an order's own page: "which address does this page's own *message
// the buyer* link go to?" (#2919). Read only. `retry` marks a page that is not the order yet (#419).
export interface MessageLinkRequest {
  type: "message-link";
}
export type MessageLinkResponse =
  | { ok: true; url: string }
  | { ok: false; error: string; retry?: boolean };

// background → content script on the marketplace's compose page: "write this message" (#2919). Fill
// and stop — the content script sends nothing.
export interface MessageFillRequest {
  type: "message-fill";
  body: string;
}
export type MessageFillResponse = { ok: true } | { ok: false; error: string; retry?: boolean };

// background → content script on the transaction's own marketplace page: "fill the rating form with
// this" (#2792). Fill and stop — the content script submits nothing. `retry` marks a page that is not
// the form yet (an anti-bot page that reloads itself, #419), which the worker waits out.
export interface RatingFillRequest {
  type: "rating-fill";
  draft: BuyerRatingDraft;
}
export type RatingFillResponse =
  | { ok: true }
  | { ok: false; error: string; retry?: boolean };

// content script → background service worker: "record this order as a sale" (#612). The one message
// from a marketplace page that **writes**, and it writes nothing itself: it reports what the row
// printed and the instance decides which offers those items are, whether the order can be recorded
// whole, and what the sale then says.
//
// A refusal comes back as a sentence naming the item that stopped it, because the way through is
// that offer's own screen and then the same button again.
export interface OrderImportRequest {
  type: "order-import";
  /** The module that read the order, as on the lookup above (#698). */
  module: string;
  order: ReportedOrder;
}
export type OrderImportResponse =
  | {
      ok: true;
      sale: OrderSaleTarget;
      /** What the sale says, for the window the click opened (#698's follow-up). Null where the
       *  instance answered without one — an older build, whose window then shows the link alone. */
      summary: OrderImportSummary | null;
      /** False where the order was already recorded, so nothing was written just now. */
      created: boolean;
    }
  | {
      ok: false;
      error: string;
      /** One sentence per reason, as the instance worded them. The window lists them; the mark still
       *  carries the run-on in its tooltip, a mark having room for a line and not for a list. */
      problems: string[];
    };

// search window → background service worker: "what does the collection hold matching this text?"
// (#529). Through the worker like every other instance call — a cross-site fetch is only exempt from
// CORS there, and the profile's token must never reach a page that is not ours.
//
// The query is **the collector's**, not the page's: it arrives as whatever they selected and is
// re-sent whenever they edit it, so a selection that caught a stray word is fixed in the window
// rather than by selecting again on the page.
export interface SearchRequest {
  type: "search";
  query: string;
}
export type SearchResponse = { ok: true; answer: SearchAnswer } | { ok: false; error: string };

// popup → background service worker
export interface MatchRequest {
  type: "match";
  items: ExtractedItem[];
  dryRun: boolean;
  /** The page these items were read off (#1380): a write from a tab the Assistant opened for a Link
   *  may be the one that finishes it, and the worker closes that tab. Absent means "no tab to close". */
  sourceTabId?: number;
}
export type MatchResponse =
  | { ok: true; results: MatchResult[] }
  | { ok: false; error: string };

export interface ConfirmRequest {
  type: "confirm";
  colnectId: string;
  stampId: string;
  allowOverwrite?: boolean;
  /** What the page printed for this item, so the chosen stamp can be backfilled in the same call
   *  (#280). Whether the backfill actually runs is the extension setting, applied by the worker. */
  catalogRefs?: { catalog: string; number: string }[];
  /** The page's printed date of issue, travelling with the confirmation for the same reason the
   *  numbers do (#655). Whether it is used is the extension setting, applied by the worker. */
  issuedOn?: string;
  /** What the page states about the stamp (#739), travelling for the same reason again. */
  attributes?: ExtractedAttributes;
  /** The page the item was read off — {@link MatchRequest.sourceTabId}'s reason (#1380). */
  sourceTabId?: number;
}
export type ConfirmResponse =
  | {
      ok: true;
      backfill: BackfillProposal[];
      date: DateProposal | null;
      attributes: AttributeProposal[];
      /** The page this window was reading was a Link's, and this match finished it: the tab has been
       *  closed and the collector sent back to Stamporama (#1380), so the window goes too. */
      finished?: boolean;
    }
  | { ok: false; error: string; conflict?: boolean; existingColnectId?: string };

// popup → background: "Colnect is right about this number" (#433). One field of one stamp, taken
// deliberately and on its own — confirming a match links an item, while this rewrites something we
// already hold, and the two are not the same claim. The number travels already resolved to what we
// would store (the matcher stripped the area prefix against the stamp's own area), so the window and
// the instance cannot disagree about the value.
export interface OverwriteNumberRequest {
  type: "overwrite-number";
  stampId: string;
  catalogVendorId: string;
  number: string;
}
export type OverwriteNumberResponse =
  | { ok: true; label: string; duplicateStampNames?: string[] }
  | { ok: false; error: string };

// popup → background: "Colnect is right about when this was issued" (#655). The date the two sides
// disagree about, settled one stamp at a time — the number overwrite's shape, on the one field a
// stamp has for it. The value travels as the page printed it, so the instance reads exactly what
// the matcher read when it reported the disagreement.
export interface OverwriteDateRequest {
  type: "overwrite-date";
  stampId: string;
  issuedOn: string;
}
export type OverwriteDateResponse =
  | { ok: true; label: string }
  | { ok: false; error: string };

// popup → background: "Colnect is right about what this stamp is" (#739). The date overwrite five
// fields wider, and the same rule: only the attributes **sent** are touched, so an unticked
// disagreement is expressed by leaving it out. The values travel as the page printed them and are
// compared on the instance, which is what keeps a word the mapping cannot place from being written
// by a path that could not read it either.
export interface OverwriteAttributesRequest {
  type: "overwrite-attributes";
  stampId: string;
  attributes: ExtractedAttributes;
}
export type OverwriteAttributesResponse =
  | { ok: true; attributes: AttributeProposal[] }
  | { ok: false; error: string };

// instance content script (on the Colnect report screen) → background: "carry this list difference
// out on Colnect" (#689). The **first message in this extension that leads to a write on somebody
// else's site** — see ADR-0042.
//
// It goes through the worker for the reason every long job does: the page that asked may be closed
// or navigated away from long before an hour-and-a-half run finishes, and the worklist has to
// outlive it. The worker answers as soon as the run is under way; the progress comes back on
// {@link ColnectApplyProgressNotice}, and what landed is marked done on the instance as it lands.
export interface ColnectApplyRequest {
  type: "colnect-apply";
  task: ApplyTask;
  /** The handoff this is, echoed back so the page can tell an answer from a leftover. */
  requestId: string;
}
export type ColnectApplyResponse = { ok: true } | { ok: false; error: string };

// background → instance content script: how the run is going (#689), carried back onto the node the
// worklist came in on. Fire-and-forget: a run must never wait on a page that may be closed.
export interface ColnectApplyProgressNotice {
  type: "colnect-apply-progress";
  requestId: string;
  state: ApplyHandoffState;
  message: string;
  report: ApplyHandoffReport;
}

// background → content script on a **colnect.com** page: write one item's list membership (#689).
//
// It happens in the page rather than in the worker because the auth is Colnect's own session cookie
// and nothing else — no CSRF token, no header — so the request has to be same-origin, from a
// document the collector is signed in on. The worker owns the pace, the worklist and the reporting;
// the page owns exactly one `fetch`.
export interface ColnectWriteRequest {
  type: "colnect-write";
  colnectId: string;
  lt: number;
  direction: ApplyDirection;
}
export type ColnectWriteResponse =
  /** The HTTP status and the answer's body, classified by the worker through
   *  `platform/colnect/list-write.ts` — the page reports what happened and never decides what it
   *  means. The body matters since #704: Colnect answers `act=check&val=+` with the entry it made,
   *  as quantities indexed by condition id, which is what the correction is planned against. */
  | { ok: true; status: number; retryAfter: string | null; body: string }
  | { ok: false; error: string };

// background → content script on a **colnect.com** page: correct one condition row of a list entry
// (#704). The membership call's sibling, and deliberately a message of its own: `act` and `val` are
// a different shape, and one request type meaning four acts is how a body comes to be built in two
// places. The step is decided in the worker (`planColnectCondQty`) and the body built in the page
// from the same pure module, so `list-write.ts` stays the only place either is spelled.
export interface ColnectCondQtyRequest {
  type: "colnect-cond-qty";
  colnectId: string;
  lt: number;
  step: ColnectCondQtyStep;
}

// instance content script (on the Colnect report screen) → background: "fetch this list from Colnect
// and load it here" (#690). The manual export — open Colnect, press the button, find the file,
// upload it — is the only step of the loop the collector was still doing by hand.
//
// It goes through the worker because the file has two ends that the page has neither of: a
// colnect.com tab to ask from, and the instance's own bearer token to post the result on. The page
// gets back a sentence and a count; the bytes never touch it.
export interface ColnectExportRequest {
  type: "colnect-export";
  task: ExportTask;
  /** The handoff this is, echoed back so the page can tell an answer from a leftover. */
  requestId: string;
}
export type ColnectExportResponse = { ok: true } | { ok: false; error: string };

// background → instance content script: how the refresh went (#690), carried back onto the node the
// task came in on. Fire-and-forget, as the apply run's progress is: the collector may have navigated
// away, and the snapshot on the instance is the real record either way.
export interface ColnectExportProgressNotice {
  type: "colnect-export-progress";
  requestId: string;
  state: ExportHandoffState;
  message: string;
  report: ExportHandoffReport | null;
}

// background → content script on a **colnect.com** page: ask Colnect for one list's export and read
// the file back (#690).
//
// It happens in the page rather than in the worker for the write's reason (`ColnectWriteRequest`):
// the call is authenticated by the collector's session cookie and nothing else, so it has to be
// same-origin from a document they are signed in on. The file itself is fetched from the same
// document, since the URL Colnect answers with is authenticated the same way.
export interface ColnectExportFetchRequest {
  type: "colnect-export-fetch";
  lt: number;
}
export type ColnectExportFetchResponse =
  | { ok: true; fileName: string; text: string }
  | { ok: false; error: string };

// instance content script (on an offer's own screen) → background: "close this listing on Colnect"
// (#729). Through the worker for the export's reason — the page has no colnect.com tab to ask from —
// but answered **in one message** rather than by progress notices: it is one request, over in seconds,
// and what the page does next (withdraw the offer) waits on exactly that answer. `ok: true` means
// Colnect confirmed the close, and nothing else does.
export interface ColnectCloseRequest {
  type: "colnect-close";
  task: CloseTask;
  /** The handoff this is, echoed back so the page can tell an answer from a leftover. */
  requestId: string;
}
export type ColnectCloseResponse = { ok: true } | { ok: false; error: string };

// background → content script on a **colnect.com** page: post one close (#729). In the page for the
// write's reason (`ColnectWriteRequest`): Colnect authenticates it by session cookie alone. The page
// reports the status and body as they came; `platform/colnect/sale-close.ts` says what they mean, in
// the worker.
export interface ColnectCloseSaleRequest {
  type: "colnect-close-sale";
  saleId: string;
}
export type ColnectCloseSaleResponse =
  | { ok: true; status: number; body: string }
  | { ok: false; error: string };

// instance content script (on an offer's own screen) → background: "read Colnect's market for this
// offer's stamps" (#2454). Through the worker for the close's reason — the page has no colnect.com tab
// to ask from — and answered in one message: a read of a few pages, over in seconds, which the page
// then records.
export interface ColnectMarketRequest {
  type: "colnect-market";
  task: MarketTask;
  /** The handoff this is, echoed back so the page can tell an answer from a leftover. */
  requestId: string;
}
export type ColnectMarketResponse = { ok: true; read: MarketRead } | { ok: false; error: string };

// background → content script on a **colnect.com** page: read one item's market list, every page of
// it (#2454). In the page because Colnect's anti-bot interstitial answers anything that is not the
// collector's own browser session (#419); the pages are parsed there too, a service worker having no
// DOM to parse them with.
export interface ColnectMarketFetchRequest {
  type: "colnect-market-fetch";
  colnectId: string;
}
export type ColnectMarketFetchResponse =
  | { ok: true; signedInAs: string | null; item: MarketItemRead }
  /** `challenged`: Colnect answered with its Human Challenge page or a `429` (#3247) — the read stops. */
  | { ok: false; error: string; challenged?: true };

// background → content script on a **colnect.com** page: read one lot's own sale page (#3087) — which
// items it holds, in which condition. Reads only, for the market list's reason.
export interface ColnectSaleFetchRequest {
  type: "colnect-sale-fetch";
  saleCode: string;
}
export type ColnectSaleFetchResponse =
  | { ok: true; items: ColnectSaleItemRead[] }
  /** `challenged`: as {@link ColnectMarketFetchResponse}'s — a lot page that meets it ends the read (#3247). */
  | { ok: false; error: string; challenged?: true };

// instance content script (on the tile identify dialog) → background: "which picture does Colnect show
// for this stamp" (#3788). One page read, answered in this message.
export interface ColnectPhotoRequest {
  type: "colnect-photo";
  colnectId: string;
}
/** `imageUrl` null: the stamp's page shows no picture. `variants` null: what it says of them could not be
 *  read (#3812). `challenged`: as {@link ColnectMarketFetchResponse}'s. */
export type ColnectPhotoResponse =
  | { ok: true; imageUrl: string | null; variants: ColnectVariantFacts | null }
  | { ok: false; error: string; challenged?: true };

// background → content script on a **colnect.com** page: read that picture's address off the stamp's own
// page (#3788). There for the market list's reason, and a read for the same one.
export interface ColnectPhotoFetchRequest {
  type: "colnect-photo-fetch";
  colnectId: string;
}
export type ColnectPhotoFetchResponse = ColnectPhotoResponse;

export type BackgroundRequest =
  | MatchRequest
  | ConfirmRequest
  | OverwriteNumberRequest
  | OverwriteDateRequest
  | OverwriteAttributesRequest;

// instance content script → background: "the collector handed this offer over" (#409). The worker
// resolves the module, opens the sale form in a tab of its own and has it filled; the answer is what
// the page renders. It carries no profile: a task is self-contained, and the instance that wrote it
// is the one whose page is asking.
export interface ListRequest {
  type: "list";
  task: ListingTask;
  /** The handoff this is (#409). Remembered with the filled form, so the answer that comes back after
   *  Save (#412) names the request it answers exactly as the fill's own answer does. */
  requestId: string;
}
export type ListResponse =
  | {
      ok: true;
      moduleId: string;
      moduleName: string;
      /** The sale form the task was filled into. */
      formUrl: string;
      outcome: ListingFillOutcome;
    }
  | { ok: false; error: string };

// content script (on the sale form) → background: "the form the Assistant filled has been
// submitted" (#412). It is what separates a listing the collector *posted* from one they abandoned:
// a submission that then lands somewhere the module does not recognise is worth reporting, while an
// abandoned form is worth nothing at all. Fire-and-forget, no response.
export interface ListingSubmittedNotice {
  type: "listing-submitted";
}

// content script (on the sale form) → background: "the listing exists, and **this page says its
// address**" (#412/#493). Fire-and-forget, no response.
//
// The second way a listed URL is found, and the only one on a marketplace that confirms **in place**:
// Allegro answers a submitted form by re-rendering the same document into a thank-you page carrying
// the offer's link, so the address bar never changes and there is no navigation to read. The
// background treats it exactly as it treats one read off a navigation — same pending record, same
// write-back, same "activate this offer" — because it is the same fact arriving by another road.
export interface ListedHereNotice {
  type: "listed-here";
  /** The listing's own URL, already narrowed by the module that filled the form. */
  url: string;
}

// background → instance content script: "the sale was posted" (#412), carried back to the page that
// handed the offer over. The reply says whether the page **took** it: the answer arrives minutes
// after the fill, by which time the collector may have dismissed the strip or handed the next offer
// over, and an answer nobody is following is what the POST fallback exists for.
export interface ListedNotice {
  type: "listed";
  requestId: string;
  offerId: string;
  moduleId: string;
  moduleName: string;
  formUrl: string;
  /** The entry's own URL, or null when the sale was posted and it could not be read. */
  listedUrl: string | null;
  /**
   * Which act was saved (#462). Absent means `create`, the only one there used to be.
   *
   * An `update` is the same event on the same page — Colnect answers a saved edit with the listing's
   * own entry — and a **different fact**: the listing already existed, the offer is already Active,
   * and the URL is the one this run was sent to. So the page reports it and does nothing else, and the
   * worker's POST fallback is never reached: there is nothing to write back.
   */
  mode?: "create" | "update";
}
export interface ListedResponse {
  /** True when the page is still following this handoff, so it is the one activating the offer. */
  taken: boolean;
}

/** The minimum an item needs for matching: no name, no image bytes. Keeps the load-time message
 *  small, since it is sent on every supported page view. */
export interface SlimItem {
  platformItemId: string;
  catalogRefs: ExtractedItem["catalogRefs"];
  /** The printed date of issue (#655). Small enough to carry here, and it must be: the window
   *  reuses this match as its preview, and a preview that omitted the dates would promise less than
   *  the write it leads to. */
  issuedOn?: string;
  /** What the page states about the stamp (#739) — six short strings, carried for the same reason
   *  and at much the same cost. */
  attributes?: ExtractedAttributes;
}

// content script → background: "this tab holds these items", on page load. The background sets the
// toolbar badge from it and — when match-on-load is enabled — runs the dry-run so the badge can
// count work to do rather than raw page contents. Fire-and-forget, no response.
export interface DetectedNotice {
  type: "detected";
  count: number;
  refs: SlimItem[];
}

// popup → background: hand back the load-time match for this tab, if it is still current, so
// opening the window is instant instead of re-running the whole batch.
export interface CachedResultsRequest {
  type: "cached-results";
  tabId: number;
}
export interface CachedResultsResponse {
  results: MatchResult[] | null;
}

// popup → background: "this is what the page's results say now" (#283). The badge is set once, off
// the load-time dry-run, and nothing after that touches it — so a page whose matches have just been
// written kept advertising work that is done, until a navigation cleared it. The window is where the
// writing happens and the only place that knows, so it says so.
//
// It carries the whole result set rather than a new count: the worker caches those results for the
// next opening of the window, and a cache left describing the pre-write page would hand the
// collector back the very rows they just settled. The count is then derived there, by the same
// function the load-time match uses.
//
// Fire-and-forget, no response. The badge is not what the collector is looking at while this window
// is open, and a write must never fail on the strength of it.
export interface ResultsUpdatedNotice {
  type: "results-updated";
  tabId: number;
  /** The address the window scanned. The worker drops the update unless the tab is still on it: a
   *  tab that has navigated had its badge cleared for that navigation, and a late push would
   *  resurrect a count for a page nobody is looking at. */
  url: string;
  results: MatchResult[];
}

// instance content script → background: "the collector asked for this stamp to be matched". The
// worker opens the search beside the page that asked and puts the match window in front of it —
// the two steps the page cannot take itself. It answers as soon as the window is up: what happens in
// it is the collector's own work, reported later by {@link MatchedNotice} and to every instance tab
// rather than to this one handoff.
export interface OpenMatchRequest {
  type: "open-match";
  /** The marketplace search the instance built (#423). */
  url: string;
  /** The handoff this is, echoed straight back so the page can tell an answer from a leftover. */
  requestId: string;
  /** The stamp the search is for, when the page said (#1380) — what makes a match written from the
   *  opened tab the one it was opened for, and the tab done with. */
  stampId?: string;
}
export type OpenMatchResponse = { ok: true } | { ok: false; error: string };

// background → every instance content script: "a match was just written". Fire-and-forget, no
// response, no request id: any confirmed match may be the one a screen is waiting for, and what the
// page does with it is re-read its own data. It is sent for matches started from the toolbar icon
// too, which is the whole point — those have no handoff to answer.
export interface MatchedNotice {
  type: "matched";
}

export type BackgroundMessage =
  | BackgroundRequest
  | SearchRequest
  | CaptureSaveRequest
  | CaptureReadRequest
  | CaptureLinesRequest
  | OfferLookupRequest
  | LotLookupRequest
  | OrderLookupRequest
  | OrderImportRequest
  | OrderRatingRequest
  | OrderBuyerUserIdRequest
  | RateBuyerRequest
  | WriteBuyerRequest
  | ColnectApplyRequest
  | ColnectExportRequest
  | ColnectCloseRequest
  | ColnectMarketRequest
  | ColnectPhotoRequest
  | ListRequest
  | ListingSubmittedNotice
  | ListedHereNotice
  | DetectedNotice
  | OpenMatchRequest
  | CachedResultsRequest
  | ResultsUpdatedNotice;
