import {
  ASSISTANT_PRESENT_ATTRIBUTE,
  describeListedReport,
  describeListingReport,
  describeUnreadReport,
  describeUpdatedReport,
  LISTING_ELEMENT_ID,
  LISTING_MESSAGE_ATTRIBUTE,
  LISTING_REPORT_ATTRIBUTE,
  LISTING_REQUEST_ATTRIBUTE,
  LISTING_STATE_ATTRIBUTE,
  parseListingHandoff,
  type ListingHandoffReport,
  type ListingHandoffState,
} from "../core/listing-handoff";
import {
  MATCH_ELEMENT_ID,
  MATCH_MESSAGE_ATTRIBUTE,
  MATCH_REQUEST_ATTRIBUTE,
  MATCH_STATE_ATTRIBUTE,
  MATCHED_ATTRIBUTE,
  parseMatchHandoff,
  type MatchHandoffState,
} from "../core/match-handoff";
import {
  APPLY_ELEMENT_ID,
  APPLY_MESSAGE_ATTRIBUTE,
  APPLY_REPORT_ATTRIBUTE,
  APPLY_REQUEST_ATTRIBUTE,
  APPLY_STATE_ATTRIBUTE,
  parseApplyHandoff,
  type ApplyHandoffState,
} from "../core/colnect-apply-handoff";
import {
  EXPORT_ELEMENT_ID,
  EXPORT_MESSAGE_ATTRIBUTE,
  EXPORT_REPORT_ATTRIBUTE,
  EXPORT_REQUEST_ATTRIBUTE,
  EXPORT_STATE_ATTRIBUTE,
  parseExportHandoff,
  type ExportHandoffState,
} from "../core/colnect-export-handoff";
import {
  CLOSE_ELEMENT_ID,
  CLOSE_MESSAGE_ATTRIBUTE,
  CLOSE_REQUEST_ATTRIBUTE,
  CLOSE_STATE_ATTRIBUTE,
  describeCloseFailure,
  describeClosed,
  parseCloseHandoff,
  type CloseHandoffState,
} from "../core/colnect-close-handoff";
import {
  describeMarketRead,
  MARKET_ELEMENT_ID,
  MARKET_MESSAGE_ATTRIBUTE,
  MARKET_REQUEST_ATTRIBUTE,
  MARKET_RESULT_ATTRIBUTE,
  MARKET_STATE_ATTRIBUTE,
  parseMarketHandoff,
  type MarketHandoffState,
} from "../core/colnect-market-handoff";
import {
  parsePhotoHandoff,
  PHOTO_CAPABLE_ATTRIBUTE,
  PHOTO_ELEMENT_ID,
  PHOTO_MESSAGE_ATTRIBUTE,
  PHOTO_REQUEST_ATTRIBUTE,
  PHOTO_STATE_ATTRIBUTE,
  PHOTO_URL_ATTRIBUTE,
  PHOTO_VARIANTS_ATTRIBUTE,
  type PhotoHandoffState,
} from "../core/colnect-photo-handoff";
import {
  RATING_ELEMENT_ID,
  RATING_MESSAGE_ATTRIBUTE,
  RATING_REQUEST_ATTRIBUTE,
  RATING_STATE_ATTRIBUTE,
  describeRatingFailure,
  describeRatingFilled,
  parseRatingHandoff,
  type RatingHandoffState,
} from "../core/rating-handoff";
import {
  BUYER_MESSAGE_ELEMENT_ID,
  BUYER_MESSAGE_MESSAGE_ATTRIBUTE,
  BUYER_MESSAGE_REQUEST_ATTRIBUTE,
  BUYER_MESSAGE_STATE_ATTRIBUTE,
  describeBuyerMessageFailure,
  describeBuyerMessageFilled,
  parseBuyerMessageHandoff,
  type BuyerMessageHandoffState,
} from "../core/buyer-message-handoff";
import type {
  WriteBuyerRequest,
  WriteBuyerResponse,
  ColnectMarketRequest,
  ColnectMarketResponse,
  ColnectPhotoRequest,
  ColnectPhotoResponse,
  ColnectApplyProgressNotice,
  ColnectCloseRequest,
  ColnectCloseResponse,
  ColnectApplyRequest,
  ColnectApplyResponse,
  ColnectExportProgressNotice,
  ColnectExportRequest,
  ColnectExportResponse,
  ListedNotice,
  ListedResponse,
  ListRequest,
  ListResponse,
  MatchedNotice,
  OpenMatchRequest,
  OpenMatchResponse,
  RateBuyerRequest,
  RateBuyerResponse,
} from "../core/messages";
import type { ColnectVariantFacts } from "../platform/colnect/photo";

// The content script that runs on a **registered instance's own origin** (#409) — registered
// dynamically as profiles are (`background/instance-scripts.ts`), because a self-hosted instance has
// no origin the manifest could declare.
//
// It carries tasks from the instance's own screens to the background worker, and the outcomes back
// onto the page: a listing task from the bulk listing workspace (#322/#407), a stamp to match
// (#423), a Colnect list difference to apply (#689), a request to fetch a Colnect list export (#690)
// and, since #729, a Colnect listing to close. It never touches the instance's data, never reads a token, and runs on no other
// origin.

declare global {
  interface Window {
    __stamporamaAssistantInstanceLoaded?: boolean;
  }
}

/**
 * Handoffs already answered (or being answered), so a re-render of the element — React owns that
 * node — is not read as the collector asking again.
 *
 * A request stays here **however it ended**, failures included. The answer is written back onto that
 * very node, so an id dropped on failure is picked straight back up by the observer the report itself
 * fires, handed over again, and fails again — a run that opens a marketplace tab per turn, for ever.
 * Pressing the button again is not blocked by this: the page mints a fresh `requestId` per press
 * (`assistant-handoff.ts`), which is what a retry *is*.
 */
const handled = new Set<string>();

function handoffElement(): HTMLElement | null {
  return document.getElementById(LISTING_ELEMENT_ID);
}

/** Write the outcome back the way registration does: attributes on the page's own node. The request
 *  id travels with it, so the page can tell an answer to *this* handoff from a leftover one. */
function report(
  requestId: string,
  state: ListingHandoffState,
  message: string,
  detail?: ListingHandoffReport
): void {
  const el = handoffElement();
  if (!el) return; // the collector navigated on; the tab with the form is still there
  el.setAttribute(LISTING_REQUEST_ATTRIBUTE, requestId);
  el.setAttribute(LISTING_STATE_ATTRIBUTE, state);
  el.setAttribute(LISTING_MESSAGE_ATTRIBUTE, message);
  if (detail) el.setAttribute(LISTING_REPORT_ATTRIBUTE, JSON.stringify(detail));
  else el.removeAttribute(LISTING_REPORT_ATTRIBUTE);
}

/**
 * The payload text each pump last looked at.
 *
 * The observer below fires on **every** mutation of a React screen — a tooltip opening, a row
 * re-rendering, a query settling — and the handoff element holds the offer's whole listing kit once
 * one has been handed over. Without this, every one of those mutations re-parses a multi-kilobyte
 * JSON twice, on the main thread, for ever after the first listing: the screen goes sticky exactly
 * where it was fine a moment before, and a click can land while the row under it is being re-rendered.
 *
 * The text is the whole of what a pump reads, so a text that has not changed cannot mean anything new.
 */
let lastListingPayload: string | null = null;
let lastMatchPayload: string | null = null;
let lastApplyPayload: string | null = null;
let lastExportPayload: string | null = null;
let lastClosePayload: string | null = null;

/** Read the element; hand a task the extension has not seen before to the worker. */
async function pump(): Promise<void> {
  const el = handoffElement();
  if (!el) return;
  const raw = el.textContent;
  if (raw === lastListingPayload) return;
  lastListingPayload = raw;
  const handoff = parseListingHandoff(raw);
  if (!handoff || handled.has(handoff.requestId)) return;
  handled.add(handoff.requestId);

  // Said before anything is opened: resolving the module and loading a marketplace form takes long
  // enough that a card with no acknowledgement reads as a dead button.
  report(handoff.requestId, "running", "Opening the listing form…");

  let res: ListResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "list",
      task: handoff.task,
      requestId: handoff.requestId,
    } satisfies ListRequest)) as ListResponse;
  } catch (e) {
    // The worker is gone or the extension was reloaded mid-handoff. Reported and left alone — see
    // {@link handled} for why this must not be retried from here.
    report(handoff.requestId, "error", e instanceof Error ? e.message : String(e));
    return;
  }

  if (!res.ok) {
    report(handoff.requestId, "error", res.error);
    return;
  }

  const detail: ListingHandoffReport = {
    moduleId: res.moduleId,
    moduleName: res.moduleName,
    formUrl: res.formUrl,
    filled: res.outcome.filled,
    skipped: res.outcome.skipped,
  };
  report(handoff.requestId, "filled", describeListingReport(detail), detail);
}

// ── The match handoff ────────────────────────────────────────────────────────
// The same two motions on a second node: read a task the extension has not seen, answer on the node
// it came in on. Its own `handled` set, since the two handoffs mint ids independently.

const matchesHandled = new Set<string>();

function matchElement(): HTMLElement | null {
  return document.getElementById(MATCH_ELEMENT_ID);
}

function reportMatch(requestId: string, state: MatchHandoffState, message: string): void {
  const el = matchElement();
  if (!el) return; // the collector navigated on; the search tab is open regardless
  el.setAttribute(MATCH_REQUEST_ATTRIBUTE, requestId);
  el.setAttribute(MATCH_STATE_ATTRIBUTE, state);
  el.setAttribute(MATCH_MESSAGE_ATTRIBUTE, message);
}

async function pumpMatch(): Promise<void> {
  const el = matchElement();
  if (!el) return;
  const raw = el.textContent;
  if (raw === lastMatchPayload) return;
  lastMatchPayload = raw;
  const handoff = parseMatchHandoff(raw);
  if (!handoff || matchesHandled.has(handoff.requestId)) return;
  matchesHandled.add(handoff.requestId);

  // Said before anything opens: loading a marketplace search and matching it against the collection
  // takes long enough that a button with no acknowledgement reads as a dead one.
  reportMatch(handoff.requestId, "running", "Opening the search…");

  let res: OpenMatchResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "open-match",
      url: handoff.task.url,
      requestId: handoff.requestId,
      ...(handoff.task.stampId ? { stampId: handoff.task.stampId } : {}),
    } satisfies OpenMatchRequest)) as OpenMatchResponse;
  } catch (e) {
    // Reported and left alone, for the listing pump's reason exactly: the answer is written onto the
    // node the request came in on, so a request forgotten on failure is re-read from the mutation the
    // failure itself caused. A press of the button mints a new id.
    reportMatch(handoff.requestId, "error", e instanceof Error ? e.message : String(e));
    return;
  }

  if (!res.ok) {
    reportMatch(handoff.requestId, "error", res.error);
    return;
  }
  reportMatch(
    handoff.requestId,
    "opened",
    handoff.task.label
      ? `Searching for ${handoff.task.label} — match it in the Assistant window.`
      : "Match it in the Assistant window."
  );
}

// ── The Colnect apply handoff (#689) ─────────────────────────────────────────
// The same two motions on a fourth node, and its own `handled` set. What is different is the far
// end: this is the one handoff that leads to a **write on somebody else's site** (ADR-0042), and one
// that runs for an hour and a half — so the answer is not one report but a stream of them, arriving
// on the notice below long after the request was answered.

const appliesHandled = new Set<string>();

function applyElement(): HTMLElement | null {
  return document.getElementById(APPLY_ELEMENT_ID);
}

function reportApply(
  requestId: string,
  state: ApplyHandoffState,
  message: string,
  report?: unknown
): void {
  const el = applyElement();
  if (!el) return; // the collector navigated on; the run carries on regardless
  el.setAttribute(APPLY_REQUEST_ATTRIBUTE, requestId);
  el.setAttribute(APPLY_STATE_ATTRIBUTE, state);
  el.setAttribute(APPLY_MESSAGE_ATTRIBUTE, message);
  if (report) el.setAttribute(APPLY_REPORT_ATTRIBUTE, JSON.stringify(report));
}

async function pumpApply(): Promise<void> {
  const el = applyElement();
  if (!el) return;
  const raw = el.textContent;
  if (raw === lastApplyPayload) return;
  lastApplyPayload = raw;
  const handoff = parseApplyHandoff(raw);
  if (!handoff || appliesHandled.has(handoff.requestId)) return;
  appliesHandled.add(handoff.requestId);

  reportApply(handoff.requestId, "running", "Opening Colnect…");

  let res: ColnectApplyResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "colnect-apply",
      task: handoff.task,
      requestId: handoff.requestId,
    } satisfies ColnectApplyRequest)) as ColnectApplyResponse;
  } catch (e) {
    // Reported and left alone, exactly as the two pumps above are: the answer lands on the node the
    // request came in on, so an id forgotten on failure is picked straight back up by the mutation
    // the failure itself caused. A press of the button mints a new id, which is what a retry is.
    reportApply(handoff.requestId, "error", e instanceof Error ? e.message : String(e));
    return;
  }
  if (!res.ok) reportApply(handoff.requestId, "error", res.error);
}

// ── The Colnect export handoff (#690) ────────────────────────────────────────
// The same two motions on a fifth node, and its own `handled` set. It is the one handoff that
// **reads** Colnect rather than writing to it: the file the collector used to download by hand comes
// back through the worker and straight into the instance, and what lands here is a sentence.

const exportsHandled = new Set<string>();

function exportElement(): HTMLElement | null {
  return document.getElementById(EXPORT_ELEMENT_ID);
}

function reportExport(
  requestId: string,
  state: ExportHandoffState,
  message: string,
  report?: unknown
): void {
  const el = exportElement();
  if (!el) return; // the collector navigated on; the import lands on the instance regardless
  el.setAttribute(EXPORT_REQUEST_ATTRIBUTE, requestId);
  el.setAttribute(EXPORT_STATE_ATTRIBUTE, state);
  el.setAttribute(EXPORT_MESSAGE_ATTRIBUTE, message);
  if (report) el.setAttribute(EXPORT_REPORT_ATTRIBUTE, JSON.stringify(report));
  else el.removeAttribute(EXPORT_REPORT_ATTRIBUTE);
}

async function pumpExport(): Promise<void> {
  const el = exportElement();
  if (!el) return;
  const raw = el.textContent;
  if (raw === lastExportPayload) return;
  lastExportPayload = raw;
  const handoff = parseExportHandoff(raw);
  if (!handoff || exportsHandled.has(handoff.requestId)) return;
  exportsHandled.add(handoff.requestId);

  reportExport(handoff.requestId, "running", "Opening Colnect…");

  let res: ColnectExportResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "colnect-export",
      task: handoff.task,
      requestId: handoff.requestId,
    } satisfies ColnectExportRequest)) as ColnectExportResponse;
  } catch (e) {
    // Reported and left alone, exactly as the pumps above are: the answer lands on the node the
    // request came in on, so an id forgotten on failure is picked straight back up by the mutation
    // the failure itself caused. A press of the button mints a new id, which is what a retry is.
    reportExport(handoff.requestId, "error", e instanceof Error ? e.message : String(e));
    return;
  }
  if (!res.ok) reportExport(handoff.requestId, "error", res.error);
}

// ── The Colnect close handoff (#729) ─────────────────────────────────────────
// The same two motions on a sixth node. One request and one answer, so there is no progress to carry
// back — only `running`, and then whether Colnect confirmed the close. The page withdraws the offer on
// `closed`; this script never does.

const closesHandled = new Set<string>();

function closeElement(): HTMLElement | null {
  return document.getElementById(CLOSE_ELEMENT_ID);
}

function reportClose(requestId: string, state: CloseHandoffState, message: string): void {
  const el = closeElement();
  if (!el) return; // the collector navigated on; the offer stays as it was, and says so on its screen
  el.setAttribute(CLOSE_REQUEST_ATTRIBUTE, requestId);
  el.setAttribute(CLOSE_STATE_ATTRIBUTE, state);
  el.setAttribute(CLOSE_MESSAGE_ATTRIBUTE, message);
}

async function pumpClose(): Promise<void> {
  const el = closeElement();
  if (!el) return;
  const raw = el.textContent;
  if (raw === lastClosePayload) return;
  lastClosePayload = raw;
  const handoff = parseCloseHandoff(raw);
  if (!handoff || closesHandled.has(handoff.requestId)) return;
  closesHandled.add(handoff.requestId);

  reportClose(handoff.requestId, "running", "Closing the listing on Colnect…");

  let res: ColnectCloseResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "colnect-close",
      task: handoff.task,
      requestId: handoff.requestId,
    } satisfies ColnectCloseRequest)) as ColnectCloseResponse;
  } catch (e) {
    // Kept in `closesHandled` for the pumps' reason above: a press mints a new id, which is a retry.
    // Usually an Assistant updated or reloaded since this page was: reloading the page is what helps.
    const why = e instanceof Error ? e.message : String(e);
    reportClose(
      handoff.requestId,
      "error",
      describeCloseFailure(`The Assistant could not be reached from this page (${why}), so nothing was closed. Reload this page first`)
    );
    return;
  }
  if (res.ok) reportClose(handoff.requestId, "closed", describeClosed(handoff.task));
  else reportClose(handoff.requestId, "error", res.error);
}

// ── The buyer-rating handoff (#2792) ─────────────────────────────────────────
// The close's two motions on an eighth node. The worker opens the sale's transaction page and fills
// the marketplace's own rating form there; what lands here is only whether it was filled. Nothing is
// submitted — the collector does that on the marketplace's page.

const ratingsHandled = new Set<string>();
let lastRatingPayload: string | null = null;

function ratingElement(): HTMLElement | null {
  return document.getElementById(RATING_ELEMENT_ID);
}

function reportRating(requestId: string, state: RatingHandoffState, message: string): void {
  const el = ratingElement();
  if (!el) return; // the collector navigated on; the form is filled (or not) on its own tab regardless
  el.setAttribute(RATING_REQUEST_ATTRIBUTE, requestId);
  el.setAttribute(RATING_STATE_ATTRIBUTE, state);
  el.setAttribute(RATING_MESSAGE_ATTRIBUTE, message);
}

async function pumpRating(): Promise<void> {
  const el = ratingElement();
  if (!el) return;
  const raw = el.textContent;
  if (raw === lastRatingPayload) return;
  lastRatingPayload = raw;
  const handoff = parseRatingHandoff(raw);
  if (!handoff || ratingsHandled.has(handoff.requestId)) return;
  ratingsHandled.add(handoff.requestId);

  reportRating(handoff.requestId, "running", "Opening the transaction…");

  let res: RateBuyerResponse | undefined;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "rate-buyer",
      task: handoff.task,
      requestId: handoff.requestId,
    } satisfies RateBuyerRequest)) as RateBuyerResponse | undefined;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    reportRating(
      handoff.requestId,
      "error",
      describeRatingFailure(`The Assistant could not be reached from this page (${why}). Reload this page first`)
    );
    return;
  }
  if (!res) {
    reportRating(handoff.requestId, "error", describeRatingFailure("The Assistant stopped before the form was filled"));
  } else if (res.ok) {
    reportRating(handoff.requestId, "filled", describeRatingFilled(handoff.task, res.moduleName));
  } else {
    reportRating(handoff.requestId, "error", res.error);
  }
}

// ── The buyer-message handoff (#2919) ────────────────────────────────────────
// The rating's two motions on a ninth node. The worker opens the marketplace's message form to the
// buyer and writes the message there; what lands here is only whether it was written. Nothing is
// sent — the collector does that on the marketplace's page.

const messagesHandled = new Set<string>();
let lastMessagePayload: string | null = null;

function buyerMessageElement(): HTMLElement | null {
  return document.getElementById(BUYER_MESSAGE_ELEMENT_ID);
}

function reportBuyerMessage(requestId: string, state: BuyerMessageHandoffState, message: string): void {
  const el = buyerMessageElement();
  if (!el) return; // the dialog was closed; the form is filled (or not) on its own tab regardless
  el.setAttribute(BUYER_MESSAGE_REQUEST_ATTRIBUTE, requestId);
  el.setAttribute(BUYER_MESSAGE_STATE_ATTRIBUTE, state);
  el.setAttribute(BUYER_MESSAGE_MESSAGE_ATTRIBUTE, message);
}

async function pumpBuyerMessage(): Promise<void> {
  const el = buyerMessageElement();
  if (!el) return;
  const raw = el.textContent;
  if (raw === lastMessagePayload) return;
  lastMessagePayload = raw;
  const handoff = parseBuyerMessageHandoff(raw);
  if (!handoff || messagesHandled.has(handoff.requestId)) return;
  messagesHandled.add(handoff.requestId);

  reportBuyerMessage(handoff.requestId, "running", "Opening the message form…");

  let res: WriteBuyerResponse | undefined;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "write-buyer",
      task: handoff.task,
      requestId: handoff.requestId,
    } satisfies WriteBuyerRequest)) as WriteBuyerResponse | undefined;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    reportBuyerMessage(
      handoff.requestId,
      "error",
      describeBuyerMessageFailure(`The Assistant could not be reached from this page (${why}). Reload this page first`)
    );
    return;
  }
  if (!res) {
    reportBuyerMessage(handoff.requestId, "error", describeBuyerMessageFailure("The Assistant stopped before the message was written"));
  } else if (res.ok) {
    reportBuyerMessage(handoff.requestId, "filled", describeBuyerMessageFilled(handoff.task, res.moduleName));
  } else {
    reportBuyerMessage(handoff.requestId, "error", res.error);
  }
}

// ── The Colnect market handoff (#2454) ───────────────────────────────────────
// The close's two motions on a seventh node. A read of a few pages and one answer: `running`, then the
// read itself on `data-market-result` for the page to record — this script records nothing.

const marketsHandled = new Set<string>();
let lastMarketPayload: string | null = null;

function marketElement(): HTMLElement | null {
  return document.getElementById(MARKET_ELEMENT_ID);
}

function reportMarket(requestId: string, state: MarketHandoffState, message: string, result?: string): void {
  const el = marketElement();
  if (!el) return; // the collector navigated on; the card keeps its last read
  // The result goes on before the state, so a page that reacts to `done` finds the read already there.
  if (result !== undefined) el.setAttribute(MARKET_RESULT_ATTRIBUTE, result);
  else el.removeAttribute(MARKET_RESULT_ATTRIBUTE);
  el.setAttribute(MARKET_REQUEST_ATTRIBUTE, requestId);
  el.setAttribute(MARKET_STATE_ATTRIBUTE, state);
  el.setAttribute(MARKET_MESSAGE_ATTRIBUTE, message);
}

async function pumpMarket(): Promise<void> {
  const el = marketElement();
  if (!el) return;
  const raw = el.textContent;
  if (raw === lastMarketPayload) return;
  lastMarketPayload = raw;
  const handoff = parseMarketHandoff(raw);
  if (!handoff || marketsHandled.has(handoff.requestId)) return;
  marketsHandled.add(handoff.requestId);

  reportMarket(handoff.requestId, "running", "Reading Colnect's market…");

  let res: ColnectMarketResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "colnect-market",
      task: handoff.task,
      requestId: handoff.requestId,
    } satisfies ColnectMarketRequest)) as ColnectMarketResponse;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    reportMarket(
      handoff.requestId,
      "error",
      `The Assistant could not be reached from this page (${why}). Reload this page and try again.`
    );
    return;
  }
  // No answer at all (#2786) is a worker that went away mid-read; reported rather than left running.
  if (!res) {
    reportMarket(handoff.requestId, "error", "The Assistant stopped before the read finished. Try again.");
  } else if (res.ok) {
    reportMarket(handoff.requestId, "done", describeMarketRead(res.read), JSON.stringify(res.read));
  } else reportMarket(handoff.requestId, "error", res.error);
}

// ── The Colnect photo handoff (#3788) ────────────────────────────────────────
// The market's two motions on a tenth node, for one stamp's page: no `running`, since the page that
// asked draws the wait itself, and then the picture's address on `data-photo-url` and what the page says of
// the stamp's variants on `data-photo-variants`.

const photosHandled = new Set<string>();

function reportPhoto(
  requestId: string,
  state: PhotoHandoffState,
  message: string,
  read: { imageUrl: string | null; variants: ColnectVariantFacts | null } | null
): void {
  const el = document.getElementById(PHOTO_ELEMENT_ID);
  // Another stamp's read may have taken the node meanwhile; an answer goes only to its own question.
  if (!el || parsePhotoHandoff(el.textContent)?.requestId !== requestId) return;
  if (read?.imageUrl) el.setAttribute(PHOTO_URL_ATTRIBUTE, read.imageUrl);
  else el.removeAttribute(PHOTO_URL_ATTRIBUTE);
  // Always written for a page that was read, "could not tell" included: its absence is how the page knows
  // an Assistant from before #3812.
  if (read) el.setAttribute(PHOTO_VARIANTS_ATTRIBUTE, JSON.stringify(read.variants ?? null));
  else el.removeAttribute(PHOTO_VARIANTS_ATTRIBUTE);
  el.setAttribute(PHOTO_MESSAGE_ATTRIBUTE, message);
  el.setAttribute(PHOTO_REQUEST_ATTRIBUTE, requestId);
  // The state last: the page reacts to it and finds the rest already there.
  el.setAttribute(PHOTO_STATE_ATTRIBUTE, state);
}

async function pumpPhoto(): Promise<void> {
  const handoff = parsePhotoHandoff(document.getElementById(PHOTO_ELEMENT_ID)?.textContent);
  if (!handoff || photosHandled.has(handoff.requestId)) return;
  photosHandled.add(handoff.requestId);

  let res: ColnectPhotoResponse | undefined;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "colnect-photo",
      colnectId: handoff.task.colnectId,
    } satisfies ColnectPhotoRequest)) as ColnectPhotoResponse | undefined;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    reportPhoto(handoff.requestId, "error", `The Assistant could not be reached from this page (${why}). Reload this page.`, null);
    return;
  }
  if (!res) reportPhoto(handoff.requestId, "error", "The Assistant stopped before the picture was read.", null);
  else if (res.ok) reportPhoto(handoff.requestId, "done", "", res);
  else reportPhoto(handoff.requestId, res.challenged ? "challenged" : "error", res.error, null);
}

/**
 * Whether this page is still following `requestId` — which is what decides who activates the offer
 * (#412).
 *
 * The handoff element's **text** is the page's own half of the contract, so a task still written there
 * under this id means the screen that started the listing is on the other end of the answer and will
 * publish it. Anything else — dismissed, replaced by the next offer's handoff, or a screen that is no
 * longer this one — is the case the background worker posts the URL for instead.
 */
function stillFollowing(requestId: string): boolean {
  return parseListingHandoff(handoffElement()?.textContent)?.requestId === requestId;
}

if (!window.__stamporamaAssistantInstanceLoaded) {
  window.__stamporamaAssistantInstanceLoaded = true;

  // The listing was posted on the marketplace (#412) — minutes after the fill, in the collector's own
  // time. It comes back onto the same node the fill's report did, and the reply says whether this page
  // took it: an answer nobody is following is the one the worker posts to the instance itself.
  chrome.runtime.onMessage.addListener(
    (msg: ListedNotice, _sender, sendResponse: (r: ListedResponse) => void) => {
      if (msg?.type !== "listed") return;
      const taken = stillFollowing(msg.requestId);
      if (taken) {
        const detail: ListingHandoffReport = {
          moduleId: msg.moduleId,
          moduleName: msg.moduleName,
          formUrl: msg.formUrl,
          filled: [],
          skipped: [],
          ...(msg.listedUrl ? { listedUrl: msg.listedUrl } : {}),
        };
        // An update is one answer rather than two (#462): the listing existed before this run, so
        // whether its URL was read back changes nothing the page would act on.
        if (msg.mode === "update") {
          report(msg.requestId, "updated", describeUpdatedReport(detail), detail);
        } else {
          report(
            msg.requestId,
            msg.listedUrl ? "listed" : "unread",
            msg.listedUrl ? describeListedReport(detail) : describeUnreadReport(detail),
            detail
          );
        }
      }
      sendResponse({ taken });
    }
  );

  // A match was written somewhere — this page's own handoff, or the collector matching a Colnect
  // page from the toolbar icon. Ring the doorbell; what the page does with it is its own business,
  // and every screen showing item-IDs wants the same thing: to re-read them.
  chrome.runtime.onMessage.addListener((msg: MatchedNotice) => {
    if (msg?.type !== "matched") return;
    // The value only has to differ from the last one for the page's observer to fire.
    document.documentElement.setAttribute(MATCHED_ATTRIBUTE, String(Date.now()));
  });

  // Tell the page the Assistant is here and scripting this origin, so **List via Assistant** can be
  // offered by a page that has no other way to find out — and stays honest on a browser without the
  // extension, where the attribute simply never appears.
  document.documentElement.setAttribute(
    ASSISTANT_PRESENT_ATTRIBUTE,
    chrome.runtime.getManifest().version
  );
  // And that this build reads a stamp's Colnect picture (#3788): asked on a hover, where waiting out a
  // build that ignores the node would be a dead panel on every link.
  document.documentElement.setAttribute(PHOTO_CAPABLE_ATTRIBUTE, "1");

  // How a Colnect run is going (#689), arriving over the whole length of it — minutes to hours. It
  // comes back onto the same node the worklist went out on, and is dropped where the screen has been
  // replaced: the run is recorded on the instance as it goes, so nobody is depending on this.
  chrome.runtime.onMessage.addListener((msg: ColnectApplyProgressNotice) => {
    if (msg?.type !== "colnect-apply-progress") return;
    reportApply(msg.requestId, msg.state, msg.message, msg.report);
  });

  // How a refresh went (#690), on its own node. Minutes rather than hours — Colnect builds the file
  // and the instance replaces the snapshot — but the same rule: dropped where the screen has moved
  // on, because the snapshot on the instance is the record, not this attribute.
  chrome.runtime.onMessage.addListener((msg: ColnectExportProgressNotice) => {
    if (msg?.type !== "colnect-export-progress") return;
    reportExport(msg.requestId, msg.state, msg.message, msg.report);
  });

  void pump();
  void pumpMatch();
  void pumpApply();
  void pumpExport();
  void pumpClose();
  void pumpMarket();
  void pumpPhoto();
  void pumpRating();
  void pumpBuyerMessage();

  // The elements are written by a click inside a client-rendered screen, so they appear (and are
  // rewritten for the next offer) long after load. Watching the whole document is the cheap, obvious
  // thing — but only because both pumps stop at a payload they have already read (`lastListingPayload`)
  // and because a burst of mutations is **coalesced into one pass**.
  //
  // Both matter on the screen this runs on. React re-renders a row, opens a tooltip and settles a
  // query in tens of mutations at a time, and a listing workspace holds forty of those rows; a pump
  // per mutation is a JSON parse per mutation, which is how a screen that was fine before the first
  // listing turns sticky after it.
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    // A microtask, not a frame: the answer should still be immediate to the collector, and this only
    // has to outlast the burst that React is in the middle of.
    void Promise.resolve().then(() => {
      scheduled = false;
      void pump();
      void pumpMatch();
      void pumpApply();
      void pumpExport();
      void pumpClose();
      void pumpMarket();
      void pumpPhoto();
      void pumpRating();
      void pumpBuyerMessage();
    });
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}
