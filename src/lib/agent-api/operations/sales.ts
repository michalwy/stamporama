import "server-only";
import { collectionDb } from "../../db-handles";
import { normalizeFacebookProfileUrl } from "../../facebook-profile-rules";
import {
  SaleActionBlockedError,
  addSaleCopySetThroughApi,
  addSaleFreeExtrasThroughApi,
  getSaleDetail,
  moveSaleLinesThroughApi,
  recordSaleLinesThroughApi,
  setSaleNoteThroughApi,
  cancelSaleThroughApi,
  type ApiSaleTarget,
} from "../../sales/sale-core";
import { countSales, listSalesPaginated } from "../../sales/sale-list";
import { listFreeExtraCandidates, listSellableOffers } from "../../sales/sale-line-pickers";
import type { SaleRecordStatus } from "../../sale-status";
import type { CancelOfferOutcome } from "../../sale-cancel-rules";
import { offerSaleRefusal } from "../../sale-rules";
import { isOfferState } from "../../offer-rules";
import { saleCopiesAddedAction, saleFreeExtrasAddedAction, saleLineAddedAction } from "../../sale-review";
import { isSaleCancelled } from "../../sale-status";
import { formatItemNo } from "../../item-number";
import {
  FACEBOOK_PROFILES_SELECT,
  facebookOfferSaleCurrency,
  findOrCreateBuyer,
  lookupFacebookBuyer,
} from "../../facebook-sales";
import { invalidRequest, notFound } from "../errors";
import { listResponse, parseListWindow } from "../list";
import {
  optionalBoolean,
  optionalInteger,
  optionalString,
  requiredString,
  stringList,
} from "../params";
import { resolveVocabularyValue } from "../vocabulary";
import {
  MAX_SELLER_SUGGESTIONS,
  closeContacts,
  parseIsoDate,
  resolveSeller,
} from "../purchase-reads";
import {
  AGENT_SALE_STATUSES,
  buyerChoiceLink,
  buyer as buyerProjection,
  parseCopyRefs,
  parseSalePrice,
  saleFollowUp,
  saleRecord,
  saleRow,
} from "../sale-reads";
import { parseSaleRef } from "../conversation-log-reads";
import { appBaseUrl } from "../../app-url";
import { clientLinksOrigin } from "../../client-links-setting";
import { readSaleShareLink } from "../../sale-share";
import { COLNECT_PLATFORM_MODULE } from "../../platform-modules";
import {
  OPEN_SALE_STATUSES,
  SENT_SALE_STATUS,
  saleToHandle,
  salesToHandleText,
  salesToHandleView,
  type SaleToHandle,
} from "../sale-view-reads";
import { ViewAnswer } from "../types";
import { viewUri } from "../views";
import { freeExtraProposal, NO_BUDGET, type AgentFreeExtraProposal } from "../free-extra-reads";
import { INCLUDE_SPECIALISED_PARAMETER, includeSpecialisedParam } from "./checklist-type-params";
import { readCollectionVocabulary } from "./vocabulary";
import { collectionPath, loadCollectionHeader } from "./reads-shared";
import type { AgentBuyer, AgentBuyerChoiceLink, AgentSale, AgentSaleRow } from "../sale-reads";
import type { SellerCandidate } from "../purchase-reads";
import type { ListResponse } from "../list";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";

// Sales (#1949) — the agent reads the sales already recorded, finds or adds the buyer, and records
// what sold: the collector's scenario is *list my Facebook offers → find what sold and to whom →
// record it*, where reading Facebook is the agent's own work and recording it is this module's.
//
// ## What it writes, and the boundary
//
// **Two writes, both the app's own.** `find_or_create_buyer` is *Sell*'s buyer lookup on Facebook
// (#1777) — profile link first, then name, a name held by somebody with another link refused as
// somebody else — reached with or without a link. `sell_offer` and `sell_offer_set` are *Sell* and
// *Sell set* (#225, #473): the offer's sets that are left, or one of them, into a sale already there
// or a new one, through `recordSaleLinesThroughApi`, which runs the dialog's guards and writes the
// lines and the *to review* marker (#1948) in one transaction. The sale waits for the collector's
// *Confirm*, which nothing here can reach.
//
// **A third write, since #2204**: `move_sale_sets` moves sold sets to another sale of the same buyer —
// a new one or an open one — through `moveSaleLinesThroughApi`, the sale screen's own move under its
// rules, marking both sales *to review* in the move's transaction.
//
// **A fourth, since #2379**: `set_sale_note` sets or clears the sale's note — the collector's private
// remark, plain text — through `setSaleNoteThroughApi`, which marks the sale *to review* in the same
// transaction. It is the one part of a sale's own record the agent may write.
//
// **A fifth, since #2500**: `cancel_sale` cancels a sale the buyer never paid for — kept as
// *Cancelled*, its copies and supplies released, each offer it closed back to active or withdrawn as
// the agent says — through `cancelSaleThroughApi`, which marks the sale *to review* in the cancel's
// transaction. It is the one status change the agent may make: a buyer who did not pay is something
// an agent reading the conversation learns first.
//
// **A sixth, since #2531**: `sell_copies` sells copies on no offer as one set at one price — the
// sale's *Add copies* (#2021) — into a sale already there or a new one, through
// `addSaleCopySetThroughApi`, which runs *Add copies*' guards and writes the line and the *to review*
// marker in one transaction. No offer is touched: one holding a copy sold this way is flagged by the
// derivation, as for any copy sold elsewhere (ADR-0013).
//
// **A seventh, since #2532**: `add_free_extras` gives copies away with a sale — the sale's *Add free
// extras* (#2408) — onto its one free-extras line at 0, through `addSaleFreeExtrasThroughApi`, which
// runs the dialog's guards (a copy the sale could not propose, a complete set broken, #2422) and writes
// the line and the *to review* marker in one transaction. Only into a sale already recorded, and a sent
// one only with `to_sent_sale`. `find_free_extras` is its read: what the dialog would propose.
//
// **No deleting, and no moving a sale.** No operation removes a sale or a line, moves a sale through
// its fulfilment statuses, changes its header, a line's price or set, or its packing, shipping or share link — those stay in
// the app, where the collector has the parcel in view. `tests/unit/agent-api-operation-boundary.test.ts`
// holds it as a fact about what this module imports.
//
// **Narrower than the dialog in one place**: `sell_offer` never adds to a sale already *Sent*. The
// dialog does it behind *Show sent sales too*, as a correction (#1950); a correction is the
// collector's. `sell_copies` is the exception #2531 decided: it adds to a sent sale when the call says
// so with `to_sent_sale`, as the sale's own *Add copies* does on a sent sale.
//
// ## Contacts
//
// **A buyer is named exactly or not at all** where a sale is recorded or narrowed — the purchase
// operations' rule (#1390), over the contacts that are buyers: an id, or a name equal to the input
// once case and surrounding space are set aside, and an unknown name refused with the close ones.
// Adding a buyer is its own act, `find_or_create_buyer`, which refuses a name close to an existing
// contact unless the agent states it is a different person — the typo that makes a second
// *Kowalski* is exactly what the dialog's lookup lets through, and an agent cannot see the name list.

// ── Loading what a call is about ─────────────────────────────────────────────

async function assertSale(
  context: OperationContext,
  saleId: string
): Promise<{ buyerId: string | null; currency: string; status: string; saleNo: number }> {
  const sale = await collectionDb(context.collectionId).sale.findFirst({
    where: { id: saleId, collectionId: context.collectionId, collection: { ownerId: context.ownerId } },
    select: { buyerId: true, currency: true, status: true, saleNo: true },
  });
  if (!sale) {
    throw notFound(
      `No sale with id "${saleId}" is in this token's collection. Use \`list_sales\` to find the right id.`
    );
  }
  return sale;
}

/** Every contact that is a buyer, reduced to what a buyer is matched against. */
async function loadBuyerCandidates(context: OperationContext): Promise<SellerCandidate[]> {
  return collectionDb(context.collectionId).contact.findMany({
    where: { collectionId: context.collectionId, collection: { ownerId: context.ownerId }, buyer: true },
    select: { id: true, name: true, fullName: true },
    orderBy: { name: "asc" },
  });
}

const BUYER_NEWCOMER = { who: "buyer", operation: "find_or_create_buyer" } as const;

async function resolveBuyerParam(context: OperationContext, value: string): Promise<string> {
  return resolveSeller(value, await loadBuyerCandidates(context), "buyer", BUYER_NEWCOMER);
}

/** A domain refusal as one the agent can act on: the sale module's own sentence, as `invalid_request`
 *  — the offer verbs' arrangement (`agent-api.md`, *Refusals*). */
async function refusingDomainGuards<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SaleActionBlockedError) throw invalidRequest(error.message);
    throw error;
  }
}

// ── list_sales ───────────────────────────────────────────────────────────────

const LIST_SALES_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "platform",
    in: "query",
    type: "string",
    required: false,
    description:
      "Restrict to sales on this marketplace. Takes the platform's name from `get_collection_vocabulary` or its id.",
  },
  {
    name: "buyer",
    in: "query",
    type: "string",
    required: false,
    description:
      "Restrict to sales to this buyer. Takes the contact's name or id; a name that matches no buyer is refused with the buyers close to it.",
  },
  {
    name: "status",
    in: "query",
    type: "string[]",
    required: false,
    description:
      "Restrict to sales in these statuses: the fulfilment statuses `ordered`, `paid`, `packed`, `sent`, `received`, or `cancelled` — a sale the buyer never paid for, kept as a record that counts nowhere. Left out, every status.",
    values: AGENT_SALE_STATUSES,
  },
  {
    name: "sold_from",
    in: "query",
    type: "string",
    required: false,
    description: "Restrict to sales made on or after this day, yyyy-mm-dd.",
  },
  {
    name: "sold_to",
    in: "query",
    type: "string",
    required: false,
    description: "Restrict to sales made on or before this day, yyyy-mm-dd.",
  },
  {
    name: "to_review",
    in: "query",
    type: "boolean",
    required: false,
    description:
      "Send true for only the sales recorded or added to through this API that the collector has not confirmed yet.",
  },
  {
    name: "sale_no",
    in: "query",
    type: "integer",
    required: false,
    description: "One sale by the short number the collector calls it by — what `s12` means in the app's quick-jump box.",
  },
];

export async function readSales(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentSaleRow>> {
  const platform = optionalString(params, "platform");
  const buyerValue = optionalString(params, "buyer");
  const statuses = stringList(params, "status");
  const from = optionalString(params, "sold_from");
  const to = optionalString(params, "sold_to");
  const saleNo = optionalInteger(params, "sale_no");

  const filters = {
    ...(platform !== null
      ? {
          platformId: resolveVocabularyValue(platform, (await readCollectionVocabulary(context)).platforms, {
            vocabulary: "platform",
            parameter: "platform",
          }),
        }
      : {}),
    ...(buyerValue !== null ? { buyerId: await resolveBuyerParam(context, buyerValue) } : {}),
    ...(statuses.length > 0 ? { statuses: [...statuses] as SaleRecordStatus[] } : {}),
    ...(from !== null ? { soldFrom: new Date(`${parseIsoDate(from, "sold_from")}T00:00:00.000Z`) } : {}),
    ...(to !== null ? { soldTo: new Date(`${parseIsoDate(to, "sold_to")}T00:00:00.000Z`) } : {}),
    ...(optionalBoolean(params, "to_review") === true ? { toReview: true } : {}),
    ...(saleNo !== null ? { saleNo } : {}),
  };

  const window = parseListWindow(params);
  const [page, total, header] = await Promise.all([
    listSalesPaginated(context.ownerId, context.collectionId, {
      ...filters,
      offset: window.offset,
      pageSize: window.limit,
    }),
    // The match count and never `items.length` (#706).
    countSales(context.ownerId, context.collectionId, filters),
    loadCollectionHeader(context),
  ]);

  return listResponse(
    page.items.map((row) => saleRow(row, collectionPath(header, `/sales/${encodeURIComponent(row.id)}`))),
    total,
    window
  );
}

export const listSalesOperation: Operation = {
  name: "list_sales",
  method: "GET",
  path: "/sales",
  description:
    "The sales in this collection, newest first — narrowed to a marketplace, a buyer, fulfilment statuses, a span of days, the ones waiting for the collector's review, or one sale number. This is how a sale id is found, and how to check that a sale is not already recorded before recording it again.",
  writes: false,
  parameters: LIST_SALES_PARAMETERS,
  result: {
    kind: "list",
    description:
      "The sales. `gross` is what the sold sets fetched, in the sale's own `currency`; `net` is what the sale brought in after the buyer's handling, the commission and my shipping, in the collection's `baseCurrency`. `sets` and `copies` count what left on it. `toReview` is present while a sale recorded or added to through this API waits for the collector's confirmation, naming what was done.",
  },
  handler: async (context, params) => readSales(context, params),
};

// ── get_sale ─────────────────────────────────────────────────────────────────

const SALE_ID_PARAMETER: ParameterSpec = {
  name: "saleId",
  in: "path",
  type: "string",
  required: true,
  description: "The sale's id, from `list_sales`, `sell_offer` or `sell_offer_set`.",
};

/** The sale in `get_sale`'s shape, read fresh — every write answers with what it left, and so does
 *  `convert_proposal_to_sale` (#2303). */
export async function readSaleById(context: OperationContext, saleId: string): Promise<AgentSale> {
  const [detail, header] = await Promise.all([
    getSaleDetail(context.ownerId, context.collectionId, saleId),
    loadCollectionHeader(context),
  ]);
  if (!detail || detail.collectionId !== context.collectionId) {
    throw notFound(
      `No sale with id "${saleId}" is in this token's collection. Use \`list_sales\` to find the right id.`
    );
  }
  const offerIds = [...new Set(detail.lines.flatMap((line) => (line.offerId ? [line.offerId] : [])))];
  const offers = await collectionDb(context.collectionId).offer.findMany({
    where: { id: { in: offerIds } },
    select: { id: true, offerNo: true },
  });
  return {
    ...saleRecord(
      detail,
      new Map(offers.map((offer) => [offer.id, offer.offerNo])),
      collectionPath(header, `/sales/${encodeURIComponent(saleId)}`)
    ),
    // What the sale waits on (#2982) — a read, and never the buyer link's address.
    followUp: saleFollowUp(detail, new Date()),
  };
}

export async function readSale(context: OperationContext, params: ParsedParams): Promise<AgentSale> {
  const saleId = requiredString(params, "saleId");
  await assertSale(context, saleId);
  return readSaleById(context, saleId);
}

export const getSaleOperation: Operation = {
  name: "get_sale",
  method: "GET",
  path: "/sales/{saleId}",
  description:
    "One sale in full: its buyer, its marketplace, when it was made, its status, every sold set with the offer it came from and its price, and what the sale fetched and brought in.",
  writes: false,
  parameters: [SALE_ID_PARAMETER],
  result: {
    kind: "object",
    description:
      "The sale. Each line is one sold set: `offerNo` is the offer it sold from — null, with `offerId` and `setId`, on a set of copies sold on no offer — `fromPlatform` the marketplace that offer is listed on where it is not the sale's own, `set` how the set reads, `price` what it sold for in the sale's `currency`, and `copies` the copies that left with it; `setChoicePending` says the line names one of the offer's interchangeable sets that nobody has chosen yet, and `freeExtra` marks the sale's free extras — copies given away at 0, all on one line. `gross` is the lines added up; `buyerHandling` and `commission` are in the sale's currency, `buyerPaidTotal` in `buyerPaidCurrency` — the sale's own unless the buyer paid in another, when `buyerHandling` is derived through the exchange rates and only approximate — `shippingCost` in `shippingCurrency`, and `net` in `baseCurrency`. `stampsStuckOn` is the postage stamps recorded on its letter by `record_franking` or in the app, or null when none are recorded, which does not mean that none were used; `recorded` says whether they came from stock, were filled in afterwards or are not known. Its `cost` is what the collector paid for those stamps, in `costCurrency`, and where it differs from `shippingCost`, `net` counts it instead; null where the postage is not theirs. `note` is the collector's own private remark, or null. `toReview` is present while what this API recorded waits for the collector's confirmation. Each line's `chosenByBuyerAt` says when the buyer picked that set through the copy-choice link. `followUp` is what the sale waits on: `buyerLink` — the buyer's copy-choice link, null when there is none, its `state` `open`, `locked` (by the collector), `confirmed` (the buyer marked the choice final) or `expired`, `choiceOpen` — whether the buyer can still pick, which a packed or sent sale also closes — with when it was made, expires and was last opened, and its language; the link itself is not given here, only by `get_buyer_choice_link` when the collector asks for it — `setChoicesPending`, `packing` (every copy ticked packed, and how many are not), `shipping` (the option the buyer chose, the service and carrier in force, the tracking number and its link), `buyerRating`, the rating the collector gave the buyer on the marketplace, and `ratingDue`, true while a paid Colnect sale with its transaction page waits for that rating. Nothing on this surface changes any of these.",
  },
  handler: async (context, params) => readSale(context, params),
};

// ── get_buyer_choice_link ────────────────────────────────────────────────────

/**
 * The address of the sale's copy-choice link (#3678; the owner, 2026-12-26, narrowing #2982). A tool
 * of its own rather than a field of `get_sale`, so the address appears only when it is asked for. It
 * reads what the *Ask the buyer* dialog reads and changes nothing: not the link, and not when the
 * buyer last opened it. A link sent to a client starts with the installation's address for client
 * links where it has one (#3632), as the dialog's does.
 */
export async function readBuyerChoiceLink(
  context: OperationContext,
  params: ParsedParams,
  now: Date = new Date()
): Promise<AgentBuyerChoiceLink> {
  const saleId = requiredString(params, "saleId");
  const { status, saleNo } = await assertSale(context, saleId);
  const share = await readSaleShareLink(context.ownerId, context.collectionId, saleId);
  return buyerChoiceLink({ id: saleId, saleNo, status }, share, clientLinksOrigin() ?? appBaseUrl(), now);
}

export const getBuyerChoiceLinkOperation: Operation = {
  name: "get_buyer_choice_link",
  method: "GET",
  path: "/sales/{saleId}/buyer-choice-link",
  description:
    "The address of the page where a sale's buyer chooses which copies they get. Call it only when the collector asks for the link, or for a message to the buyer that carries it — never on your own, and never to look at the page. The address is the buyer's key: whoever has it can choose copies in the buyer's place, so put it nowhere but the answer or the message asked for. It is given only while the buyer can still choose; making, changing, locking and withdrawing the link, and sending it, stay with the collector in Stamporama. `get_sale` says how the link stands without giving it.",
  writes: false,
  needsWriteScope:
    "gives the address of the buyer's link, and whoever has that address can choose copies in the buyer's place",
  parameters: [SALE_ID_PARAMETER],
  result: {
    kind: "object",
    description:
      "`url`, the full address to send to the buyer, with `saleId` and `saleNo`, `expiresAt` — when it stops taking a choice, null when it does not expire — and `language`, the one the page opens in, null for English. A link never made, locked, confirmed, expired or unreadable, and one whose sale is packed, sent or cancelled, is refused with the reason and what the collector can do.",
  },
  handler: async (context, params) => readBuyerChoiceLink(context, params),
};

// ── show_sales_to_handle ─────────────────────────────────────────────────────

/** The view `show_sales_to_handle` opens in (#3240). */
export const SALES_TO_HANDLE_VIEW = "sales-to-handle";

/** The most open sales one answer reads in full — the oldest. */
export const MAX_SALES_TO_HANDLE = 50;

/**
 * The open sales and the next step of each (#3240), oldest first. A sale is open while it is
 * ordered, paid or packed — the Dashboard's *Sales* groups (#1809) — or sent with its buyer still to
 * be rated on Colnect (#2788). Each is read as `get_sale` reads it and its step decided from that
 * answer by `saleNextStep`, so the two cannot disagree.
 */
export async function readSalesToHandle(context: OperationContext, now: Date = new Date()): Promise<ViewAnswer> {
  const where = {
    collectionId: context.collectionId,
    collection: { ownerId: context.ownerId },
    OR: [
      { status: { in: [...OPEN_SALE_STATUSES] } },
      {
        status: SENT_SALE_STATUS,
        buyerRating: null,
        transactionUrl: { not: null },
        platform: { platformModule: COLNECT_PLATFORM_MODULE },
      },
    ],
  };
  const [rows, candidates] = await Promise.all([
    collectionDb(context.collectionId).sale.findMany({
      where,
      orderBy: [{ soldAt: "asc" }, { createdAt: "asc" }],
      take: MAX_SALES_TO_HANDLE,
      select: { id: true },
    }),
    collectionDb(context.collectionId).sale.count({ where }),
  ]);
  const baseUrl = appBaseUrl();
  const sales: SaleToHandle[] = [];
  let notDue = 0;
  for (const row of rows) {
    const sale = saleToHandle(await readSaleById(context, row.id), now, baseUrl);
    if (sale === null) notDue += 1;
    else sales.push(sale);
  }
  const view = salesToHandleView(sales, candidates - notDue);
  return new ViewAnswer({ ...view }, salesToHandleText(view, now));
}

export const showSalesToHandleOperation: Operation = {
  name: "show_sales_to_handle",
  method: "GET",
  path: "/sales/to-handle",
  description:
    "Show the collector the open sales and what each waits for — where Claude draws views, as a list with tabs Waiting on buyer / Waiting on you — oldest first: awaiting payment, the buyer choosing copies on the copy-choice link and until when, copies to choose, ready to pack, packed and to ship, shipped with the buyer to rate on Colnect. Read-only: every step is taken in Stamporama, and each sale opens there.",
  writes: false,
  view: { resourceUri: viewUri(SALES_TO_HANDLE_VIEW) },
  parameters: [],
  result: {
    kind: "object",
    description: `\`total\` counts the open sales — ordered, paid or packed, or sent with the buyer still to rate — and \`sales\` holds the oldest ${MAX_SALES_TO_HANDLE}, oldest first, each with its buyer, marketplace, \`sets\`, \`total\` — what the buyer pays, in \`currency\` — \`ageDays\` since it was sold, \`url\` to open it in Stamporama and \`nextStep\`: \`step\` (\`buyer_choosing\`, \`awaiting_payment\`, \`choose_copies\`, \`ready_to_pack\`, \`ship\`, \`rate_buyer\`), \`waitingOn\` (\`buyer\` or \`you\`), \`label\` and \`deadline\` — when the copy-choice link runs out. \`get_sale\`'s \`followUp\` is what each step is read from. The text states the same, a line a sale.`,
  },
  handler: async (context) => readSalesToHandle(context),
};

// ── find_or_create_buyer ─────────────────────────────────────────────────────

const FIND_OR_CREATE_BUYER_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "name",
    in: "body",
    type: "string",
    required: false,
    description:
      "The buyer's name, as the marketplace shows it — on Facebook, as their profile does. Needed to create a buyer; a buyer already known by their profile link is found without it.",
  },
  {
    name: "facebook_profile",
    in: "body",
    type: "string",
    required: false,
    description:
      "The link to the buyer's Facebook profile, as copied from Facebook. Names repeat on Facebook, so the link is what a buyer there is recognised by: it is looked up first, then the name, and it is kept on the contact. A name held by a contact with a different profile link is refused as somebody else.",
  },
  {
    name: "different_person",
    in: "body",
    type: "boolean",
    required: false,
    description:
      "Send true only when a first attempt was refused for being close to an existing contact and that contact is **not** this buyer. Never send it on a first attempt.",
  },
];

export async function findOrCreateBuyerFor(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentBuyer> {
  const name = optionalString(params, "name") ?? "";
  const profile = optionalString(params, "facebook_profile") ?? "";
  if (!name && !profile) {
    throw invalidRequest('Send the buyer\'s "name", their "facebook_profile" link, or both. Nobody was found or created.');
  }

  // The dialog's lookup first, so that what is found is found exactly as *Sell* finds it.
  const lookup = await lookupFacebookBuyer(context.collectionId, { name, profileUrl: profile });
  if (lookup.conflict) throw invalidRequest(`${lookup.conflict} Nobody was found or created.`);

  // Nobody found: a new buyer — refused while their name is close to somebody already here, unless
  // the agent says they are a different person (#1390's rule for `create_seller`).
  if (!lookup.contact && name && optionalBoolean(params, "different_person") !== true) {
    const candidates = await collectionDb(context.collectionId).contact.findMany({
      where: { collectionId: context.collectionId },
      select: { id: true, name: true, fullName: true },
      orderBy: { name: "asc" },
    });
    const close = closeContacts([name], candidates);
    if (close.length > 0) {
      const shown = close.slice(0, MAX_SELLER_SUGGESTIONS);
      throw invalidRequest(
        `"${name}" is close to ${close.length === 1 ? "a contact" : `${close.length} contacts`} already in this collection: ${shown
          .map((candidate) => `${candidate.name} (${candidate.id})`)
          .join(", ")}. If one of them is this buyer, send its name or id as "buyer" instead. If none is, call again with "different_person": true.`,
        shown.map((candidate) => candidate.id)
      );
    }
  }

  const resolved = await findOrCreateBuyer(context.collectionId, { name, profileUrl: profile });
  if (!resolved.ok) throw invalidRequest(`${resolved.message} Nobody was found or created.`);
  const contact = await collectionDb(context.collectionId).contact.findUniqueOrThrow({
    where: { id: resolved.buyerId! },
    select: {
      id: true,
      name: true,
      facebookProfiles: FACEBOOK_PROFILES_SELECT,
    },
  });
  const asked = normalizeFacebookProfileUrl(profile);
  return buyerProjection(
    { id: contact.id, name: contact.name, facebookProfileUrls: contact.facebookProfiles.map((p) => p.url) },
    resolved.created ? "created" : (resolved.matchedBy ?? "name"),
    asked.ok ? asked.value : null
  );
}

export const findOrCreateBuyerOperation: Operation = {
  name: "find_or_create_buyer",
  method: "POST",
  path: "/buyers",
  description:
    "Find the contact a buyer is, or add them — before recording a sale to them. On Facebook send their profile link: a buyer is found by it — any of the profiles their contact holds — first and by name second, the way the app's own Sell dialog finds them, and a name held by somebody with other links but not this one is refused as somebody else. A new buyer whose name is close to a contact already here is refused with the candidates until you state it is a different person. A contact found is made a buyer and given the profile link if it had none at all; nothing else about it changes.",
  writes: true,
  parameters: FIND_OR_CREATE_BUYER_PARAMETERS,
  result: {
    kind: "object",
    description:
      "The buyer: its id, to send as `buyer`, the name it is filed under, its Facebook profile link (`facebookProfile` — the one sent when it is theirs, else their first) and all of them (`facebookProfiles`; a buyer may bid from more than one account, and any of them finds the contact), and `found` — `profile` or `name` for a contact already here, `created` for a new one. It cannot be edited or deleted from here.",
  },
  handler: async (context, params) => findOrCreateBuyerFor(context, params),
};

// ── sell_offer / sell_offer_set ──────────────────────────────────────────────

const OFFER_ID_PARAMETER: ParameterSpec = {
  name: "offerId",
  in: "path",
  type: "string",
  required: true,
  description: "The listing's id, from `list_offers`.",
};

const SELL_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "price",
    in: "body",
    type: "string",
    required: true,
    description:
      "What **one set** sold for, with at most two decimal places — on an auction the winning bid, on a quick buy the price paid — in the sale's currency: the offer's own, unless `sale` is on another marketplace. Every set sold by this call is recorded at it.",
  },
  {
    name: "sale",
    in: "body",
    type: "string",
    required: false,
    description:
      "The id of a sale already recorded to add to, from `list_sales` — the buyer's open sale, on this listing's marketplace (and then in its currency) or on any other: a buyer on one marketplace may take a listing from another. A listing in active bidding joins only a sale on its own marketplace. Left out, a new sale is started on the listing's marketplace. A sale already sent is refused: adding to one is a correction the collector makes.",
  },
  {
    name: "buyer",
    in: "body",
    type: "string",
    required: false,
    description:
      "Who bought it: a buyer's name or id, from `find_or_create_buyer`. A name that matches no buyer is refused with the close ones — nothing is created from here. With `sale`, it must be that sale's buyer.",
  },
  {
    name: "sold_at",
    in: "body",
    type: "string",
    required: false,
    description:
      "The day it sold, yyyy-mm-dd — required when a new sale is started, and refused with `sale`, which keeps its own date.",
  },
];

const SET_ID_PARAMETER: ParameterSpec = {
  name: "setId",
  in: "path",
  type: "string",
  required: true,
  description: "The set's id, from `get_offer`'s `sets`.",
};

/** *Sell* and *Sell set*: the offer's sets left — or the one named — sold into a sale. */
async function sell(
  context: OperationContext,
  params: ParsedParams,
  setId: string | null
): Promise<AgentSale> {
  const offerId = requiredString(params, "offerId");
  const offer = await collectionDb(context.collectionId).offer.findFirst({
    where: { id: offerId, collectionId: context.collectionId, collection: { ownerId: context.ownerId } },
    select: {
      offerNo: true,
      platformId: true,
      currency: true,
      state: true,
      facebookPostId: true,
      sets: { select: { id: true } },
    },
  });
  if (!offer) {
    throw notFound(`No offer with id "${offerId}" is in this token's collection. Use \`list_offers\` to find the right id.`);
  }
  if (setId !== null && !offer.sets.some((set) => set.id === setId)) {
    throw notFound(`Offer #${offer.offerNo} has no set with id "${setId}". \`get_offer\` lists its sets.`);
  }
  const price = parseSalePrice(requiredString(params, "price"), "price");

  // What is left to sell is the dialog's own list (`listSellableOffers`), so the two cannot disagree.
  // A lot of a Facebook post not yet up may be sold too (#2560), as the dialog sells it.
  const refusal = offerSaleRefusal(isOfferState(offer.state) ? offer.state : "active", {
    postLot: offer.facebookPostId !== null,
  });
  if (refusal) {
    throw invalidRequest(
      `Offer #${offer.offerNo} ${refusal}. Only a listing that is up — pending, active or paused — or a lot of a Facebook post not yet up is sold; another draft has not been listed and a closed one has already ended.`
    );
  }
  const sellable = (
    await listSellableOffers(context.ownerId, context.collectionId, { platformId: offer.platformId })
  ).find((candidate) => candidate.offerId === offerId);
  const sets = (sellable?.sets ?? []).filter((set) => setId === null || set.offerSetId === setId);
  if (sets.length === 0) {
    throw invalidRequest(
      setId !== null
        ? `That set of offer #${offer.offerNo} has already sold. \`list_sales\` finds the sale it is on.`
        : `Nothing is left to sell on offer #${offer.offerNo} — every set has already sold. \`list_sales\` finds the sales they are on.`
    );
  }

  const saleId = optionalString(params, "sale");
  const buyerValue = optionalString(params, "buyer");
  const soldAtValue = optionalString(params, "sold_at");
  const buyerId = buyerValue !== null ? await resolveBuyerParam(context, buyerValue) : null;

  let target: ApiSaleTarget;
  let currency = offer.currency;
  if (saleId !== null) {
    const sale = await assertSale(context, saleId);
    if (soldAtValue !== null) {
      throw invalidRequest('"sold_at" is refused with "sale": the sale keeps its own date. Drop it, or leave out "sale" to start a new sale.');
    }
    if (buyerId !== null && sale.buyerId !== buyerId) {
      throw invalidRequest(
        `That sale is ${sale.buyerId === null ? "to no named buyer" : "to a different buyer"}. Add to the buyer's own sale — \`list_sales\` with "buyer" finds it — or leave out "sale" to start a new one.`
      );
    }
    target = { saleId };
    currency = sale.currency;
  } else {
    if (soldAtValue === null) {
      throw invalidRequest('"sold_at" is required to start a new sale: send the day it sold, yyyy-mm-dd. To add to a sale already recorded, send its id as "sale".');
    }
    const offerCurrency = await facebookOfferSaleCurrency(context.ownerId, context.collectionId, offerId);
    target = {
      header: {
        platformId: offer.platformId,
        buyerId,
        externalRef: null,
        transactionUrl: null,
        soldAt: new Date(`${parseIsoDate(soldAtValue, "sold_at")}T00:00:00.000Z`),
        // Only consulted on a platform with no currency yet (#196), as the dialog's form sends it.
        currency: offer.currency,
        buyerHandling: null,
        buyerPaidTotal: null,
        commission: null,
      },
      ...(offerCurrency ? { offerCurrency } : {}),
    };
  }

  const named = offer.sets.length > 1;
  const recorded = await refusingDomainGuards(() =>
    recordSaleLinesThroughApi(
      context.ownerId,
      context.collectionId,
      target,
      sets.map((set) => ({ offerId, offerSetId: set.offerSetId, price, itemIds: set.itemIds })),
      sets.map((set) =>
        saleLineAddedAction({ offerNo: offer.offerNo, setLabel: named ? set.label : null, price, currency })
      )
    )
  );
  return readSaleById(context, recorded.saleId);
}

const SELL_RESULT = {
  kind: "object",
  description:
    "The sale as it now stands, in `get_sale`'s shape, marked `toReview` with what was recorded. The offer is `sold` once every set of it has sold.",
} as const;

export const sellOfferOperation: Operation = {
  name: "sell_offer",
  method: "POST",
  path: "/offers/{offerId}/sale",
  description:
    "Record that a listing sold: every set it still has is added to a sale — the buyer's sale already recorded, named by `sale`, or a new one started with `buyer` and `sold_at` — at `price` each, as the app's Sell does and refusing what it refuses. The sale waits for the collector's review. Check `list_sales` first so a sale is not recorded twice; for one set of several, use `sell_offer_set`.",
  writes: true,
  parameters: [OFFER_ID_PARAMETER, ...SELL_PARAMETERS],
  result: SELL_RESULT,
  handler: async (context, params) => sell(context, params, null),
};

export const sellOfferSetOperation: Operation = {
  name: "sell_offer_set",
  method: "POST",
  path: "/offers/{offerId}/sets/{setId}/sale",
  description:
    "Record that one set of a listing sold — on a listing offering the same thing several times over, one buyer's purchase. Otherwise exactly `sell_offer`: into the buyer's sale named by `sale`, or a new one started with `buyer` and `sold_at`, at `price`. The sale waits for the collector's review.",
  writes: true,
  parameters: [OFFER_ID_PARAMETER, SET_ID_PARAMETER, ...SELL_PARAMETERS],
  result: SELL_RESULT,
  handler: async (context, params) => sell(context, params, requiredString(params, "setId")),
};

// ── sell_copies (#2531) ──────────────────────────────────────────────────────

const SELL_COPIES_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "copies",
    in: "body",
    type: "string[]",
    required: true,
    description:
      "The copies sold together, each by its id — from `find_unlisted_copies` or `search_collection` — or its copy number, `#123`. Every one must be in stock: in hand and not already sold, given away or traded.",
  },
  {
    name: "price",
    in: "body",
    type: "string",
    required: true,
    description:
      "What the copies sold for **together**, with at most two decimal places, in the sale's currency — the one set they become is recorded at it.",
  },
  {
    name: "sale",
    in: "body",
    type: "string",
    required: false,
    description:
      "The id of a sale already recorded to add the set to, from `list_sales` — the buyer's sale, on any marketplace. Left out, a new sale is started from `platform`, `buyer` and `sold_at`. A cancelled sale is refused, and a sale already sent is refused unless `to_sent_sale` is true.",
  },
  {
    name: "platform",
    in: "body",
    type: "string",
    required: false,
    description:
      "The marketplace a new sale is recorded on — its name from `get_collection_vocabulary`, or its id. Required when a new sale is started, and refused with `sale`.",
  },
  {
    name: "buyer",
    in: "body",
    type: "string",
    required: false,
    description:
      "Who bought them: a buyer's name or id, from `find_or_create_buyer`. A name that matches no buyer is refused with the close ones — nothing is created from here. With `sale`, it must be that sale's buyer.",
  },
  {
    name: "sold_at",
    in: "body",
    type: "string",
    required: false,
    description:
      "The day they sold, yyyy-mm-dd — required when a new sale is started, and refused with `sale`, which keeps its own date.",
  },
  {
    name: "to_sent_sale",
    in: "body",
    type: "boolean",
    required: false,
    description:
      "Send true to add the set to a sale already sent — a correction, such as a stamp that went in the parcel but was not recorded. Never send it otherwise.",
  },
];

/** The copies a call names, found in this collection: ids and their copy numbers, in the order named
 *  by number after id. A name that finds no copy refuses the call, naming it. */
async function resolveCopies(
  context: OperationContext,
  values: readonly string[],
  nothingDone = "Nothing was sold."
): Promise<{ ids: string[]; copyNos: string[] }> {
  const refs = parseCopyRefs(values, "copies");
  const scope = { collectionId: context.collectionId, collection: { ownerId: context.ownerId } };
  const [byId, byNo] = await Promise.all([
    refs.ids.length > 0
      ? collectionDb(context.collectionId).item.findMany({ where: { ...scope, id: { in: [...refs.ids] } }, select: { id: true, itemNo: true } })
      : [],
    refs.numbers.length > 0
      ? collectionDb(context.collectionId).item.findMany({ where: { ...scope, itemNo: { in: [...refs.numbers] } }, select: { id: true, itemNo: true } })
      : [],
  ]);
  const missing = [
    ...refs.ids.filter((id) => !byId.some((copy) => copy.id === id)).map((id) => `"${id}"`),
    ...refs.numbers.filter((no) => !byNo.some((copy) => copy.itemNo === no)).map(formatItemNo),
  ];
  if (missing.length > 0) {
    throw notFound(
      `No copy ${missing.join(", ")} is in this token's collection. \`search_collection\` or \`find_unlisted_copies\` finds the right ones. ${nothingDone}`
    );
  }
  const copies = new Map<string, number>();
  for (const copy of [...byId, ...byNo]) copies.set(copy.id, copy.itemNo);
  return {
    ids: [...copies.keys()],
    copyNos: [...copies.values()].sort((a, b) => a - b).map(formatItemNo),
  };
}

export async function sellCopies(context: OperationContext, params: ParsedParams): Promise<AgentSale> {
  const values = stringList(params, "copies");
  if (values.length === 0) {
    throw invalidRequest('Send the copies sold as "copies" — their ids or copy numbers. Nothing was sold.');
  }
  const price = parseSalePrice(requiredString(params, "price"), "price");
  const copies = await resolveCopies(context, values);

  const saleId = optionalString(params, "sale");
  const platformValue = optionalString(params, "platform");
  const buyerValue = optionalString(params, "buyer");
  const soldAtValue = optionalString(params, "sold_at");
  const buyerId = buyerValue !== null ? await resolveBuyerParam(context, buyerValue) : null;

  let target: ApiSaleTarget;
  let currency: string;
  if (saleId !== null) {
    const sale = await assertSale(context, saleId);
    if (soldAtValue !== null) {
      throw invalidRequest('"sold_at" is refused with "sale": the sale keeps its own date. Drop it, or leave out "sale" to start a new sale.');
    }
    if (platformValue !== null) {
      throw invalidRequest('"platform" is refused with "sale": the sale keeps its own marketplace. Drop it, or leave out "sale" to start a new sale.');
    }
    if (buyerId !== null && sale.buyerId !== buyerId) {
      throw invalidRequest(
        `That sale is ${sale.buyerId === null ? "to no named buyer" : "to a different buyer"}. Add to the buyer's own sale — \`list_sales\` with "buyer" finds it — or leave out "sale" to start a new one.`
      );
    }
    target = { saleId };
    currency = sale.currency;
  } else {
    if (platformValue === null || soldAtValue === null) {
      throw invalidRequest(
        'A new sale needs "platform" — the marketplace it was made on — and "sold_at" — the day, yyyy-mm-dd. To add to a sale already recorded, send its id as "sale". Nothing was sold.'
      );
    }
    const platformId = resolveVocabularyValue(platformValue, (await readCollectionVocabulary(context)).platforms, {
      vocabulary: "platform",
      parameter: "platform",
    });
    const [platform, header] = await Promise.all([
      collectionDb(context.collectionId).platform.findFirstOrThrow({
        where: { id: platformId, collectionId: context.collectionId },
        select: { platformCurrency: true },
      }),
      loadCollectionHeader(context),
    ]);
    // A marketplace with no currency yet takes the collection's own, as the sale form's default does.
    currency = platform.platformCurrency ?? header.baseCurrency;
    target = {
      header: {
        platformId,
        buyerId,
        externalRef: null,
        transactionUrl: null,
        soldAt: new Date(`${parseIsoDate(soldAtValue, "sold_at")}T00:00:00.000Z`),
        currency,
        buyerHandling: null,
        buyerPaidTotal: null,
        commission: null,
      },
    };
  }

  const recorded = await refusingDomainGuards(() =>
    addSaleCopySetThroughApi(
      context.ownerId,
      context.collectionId,
      target,
      { itemIds: copies.ids, price },
      { toSentSale: optionalBoolean(params, "to_sent_sale") === true },
      [saleCopiesAddedAction({ copyNos: copies.copyNos, price, currency })]
    )
  );
  return readSaleById(context, recorded.saleId);
}

export const sellCopiesOperation: Operation = {
  name: "sell_copies",
  method: "POST",
  path: "/copies/sale",
  description:
    "Record copies sold without an offer — a stamp a buyer asked for in a message, sold at a fair or to a friend — as the app's Add copies does: the copies named become **one set** on a sale, at one `price` for all of them, and no offer is made or changed (an offer that also holds one of them is flagged, as for any copy sold elsewhere). Into the buyer's sale named by `sale`, or a new one started with `platform`, `buyer` and `sold_at`. A copy not in stock, a cancelled sale, and a sale already sent (unless `to_sent_sale`) are refused. The sale waits for the collector's review. For a listing that sold, use `sell_offer`.",
  writes: true,
  parameters: SELL_COPIES_PARAMETERS,
  result: {
    kind: "object",
    description:
      "The sale as it now stands, in `get_sale`'s shape, marked `toReview` with what was added. The set is the line with no `offerNo`, carrying the copies and the price.",
  },
  handler: async (context, params) => sellCopies(context, params),
};

// ── find_free_extras / add_free_extras (#2532) ──────────────────────────

const FIND_FREE_EXTRAS_PARAMETERS: readonly ParameterSpec[] = [
  SALE_ID_PARAMETER,
  {
    name: "count",
    in: "query",
    type: "integer",
    required: false,
    description: "At most this many copies, a series' copies each counting. Left out, no count applies — the sale's terms state none.",
  },
  {
    name: "budget",
    in: "query",
    type: "string",
    required: false,
    description: `At most this much in value, in the sale's currency — in place of the budget the sale's terms give. \`${NO_BUDGET}\` drops the terms' budget, to propose by \`count\` alone. Refused with \`budget_percent\`.`,
  },
  {
    name: "budget_percent",
    in: "query",
    type: "string",
    required: false,
    description: "At most this percentage of the order's value — the sale's paid lines, without shipping and free extras — in place of the budget the sale's terms give. Refused with `budget`.",
  },
  INCLUDE_SPECIALISED_PARAMETER,
];

export async function findFreeExtras(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentFreeExtraProposal> {
  const saleId = requiredString(params, "saleId");
  const sale = await assertSale(context, saleId);
  if (isSaleCancelled(sale.status)) {
    throw invalidRequest("This sale is cancelled and cannot be changed.");
  }
  const source = await refusingDomainGuards(() =>
    listFreeExtraCandidates(context.ownerId, context.collectionId, saleId, includeSpecialisedParam(params))
  );
  return freeExtraProposal(saleId, source, {
    count: optionalInteger(params, "count"),
    budget: optionalString(params, "budget"),
    budgetPercent: optionalString(params, "budget_percent"),
  });
}

export const findFreeExtrasOperation: Operation = {
  name: "find_free_extras",
  method: "GET",
  path: "/sales/{saleId}/free-extras",
  description:
    "What a sale proposes to give away as free extras — copies put into the parcel for nothing on top of what the buyer bought — as the app's Add free extras proposes them: the cheapest copies for sale or trade first, a copy on no offer before a listed one of the same value, whole complete series before loose copies (a complete set is never broken), within a count and a budget. The budget is the one the sale's terms give the order — its marketplace's and its buyer's own, each the better for the buyer — unless the call states `count`, `budget` or `budget_percent`. Nothing is written: `add_free_extras` adds the copies chosen.",
  writes: false,
  parameters: FIND_FREE_EXTRAS_PARAMETERS,
  result: {
    kind: "object",
    description:
      "`series` are complete sets proposed whole and `copies` loose copies, each in the proposal's order, every copy with `copyId`, `copyNo`, what it is, its catalogue `value` in the sale's `currency` and `listed` (on an open offer, which giving it away flags). `count` and `value` total them. `terms` states the marketplace's and the buyer's terms in the sale's currency, whether free extras are `due` on this order (`none` — no terms, `below-minimum`, or `due`), and the `budget` they give it. `limits` is what the proposal was made within — null where none applies (no terms, an order under the minimum, and no limit sent), and then nothing is proposed. `orderValue` is what the budget's percentage is taken of. `unvaluedCount` counts copies that could go but have no value, so are never proposed.",
  },
  handler: async (context, params) => findFreeExtras(context, params),
};

const ADD_FREE_EXTRAS_PARAMETERS: readonly ParameterSpec[] = [
  SALE_ID_PARAMETER,
  {
    name: "copies",
    in: "body",
    type: "string[]",
    required: true,
    description:
      "The copies given away, each by its id or its copy number, `#123` — chosen from `find_free_extras`. Each must be one the sale could propose: in stock, for sale or for trade, on no open trade or proposal, in no listing in active bidding. A series goes whole or not at all.",
  },
  {
    name: "to_sent_sale",
    in: "body",
    type: "boolean",
    required: false,
    description:
      "Send true to add to a sale already sent — a correction, such as an extra that went in the parcel but was not recorded. Never send it otherwise.",
  },
  { ...INCLUDE_SPECIALISED_PARAMETER, in: "body" },
];

export async function addFreeExtras(context: OperationContext, params: ParsedParams): Promise<AgentSale> {
  const saleId = requiredString(params, "saleId");
  await assertSale(context, saleId);
  const values = stringList(params, "copies");
  if (values.length === 0) {
    throw invalidRequest('Send the copies given away as "copies" — their ids or copy numbers. Nothing was added.');
  }
  const copies = await resolveCopies(context, values, "Nothing was added.");
  await refusingDomainGuards(() =>
    addSaleFreeExtrasThroughApi(
      context.ownerId,
      context.collectionId,
      saleId,
      copies.ids,
      {
        toSentSale: optionalBoolean(params, "to_sent_sale") === true,
        includeSpecialised: includeSpecialisedParam(params),
      },
      [saleFreeExtrasAddedAction(copies.copyNos)]
    )
  );
  return readSaleById(context, saleId);
}

export const addFreeExtrasOperation: Operation = {
  name: "add_free_extras",
  method: "POST",
  path: "/sales/{saleId}/free-extras",
  description:
    "Give copies away with a sale already recorded, as the app's Add free extras does: the copies named join the sale's one Free extras line at price 0, opened the first time. They leave the holdings as any sold copy does; an offer that also holds one is flagged. A copy the sale could not propose, copies that would break a complete series, a cancelled sale, and a sale already sent (unless `to_sent_sale`) are refused. Never starts a sale. The sale waits for the collector's review.",
  writes: true,
  parameters: ADD_FREE_EXTRAS_PARAMETERS,
  result: {
    kind: "object",
    description:
      "The sale as it now stands, in `get_sale`'s shape, marked `toReview` with what was added. The free extras are the line with `freeExtra` true, at price 0.",
  },
  handler: async (context, params) => addFreeExtras(context, params),
};

// ── move_sale_sets ───────────────────────────────────────────────────────────

/** The word for *a new sale*, where the target of a move is named. */
const NEW_SALE = "new";

const MOVE_SALE_SETS_PARAMETERS: readonly ParameterSpec[] = [
  { ...SALE_ID_PARAMETER, description: "The id of the sale the sets leave, from `list_sales`." },
  {
    name: "lines",
    in: "body",
    type: "string[]",
    required: true,
    description:
      "The sold sets to move, by their line ids from `get_sale`'s `lines`. At least one, and never every line of the sale — moving everything is not a split.",
  },
  {
    name: "to",
    in: "body",
    type: "string",
    required: true,
    description: `Where they go: \`${NEW_SALE}\` for a new sale for the same buyer, or the number (\`12\` or \`s12\`) or id of an open sale of the same buyer, marketplace and currency.`,
  },
];

/** Both sales after a move: the one the sets left and the one they joined. */
export interface AgentSaleMove {
  from: AgentSale;
  to: AgentSale;
}

export async function moveSaleSets(context: OperationContext, params: ParsedParams): Promise<AgentSaleMove> {
  const saleId = requiredString(params, "saleId");
  await assertSale(context, saleId);
  const lineIds = stringList(params, "lines");
  if (lineIds.length === 0) {
    throw invalidRequest('Send the sets to move as "lines" — their line ids from `get_sale`. Nothing was moved.');
  }

  const toValue = requiredString(params, "to").trim();
  let targetSaleId: string | null = null;
  if (toValue.toLocaleLowerCase() !== NEW_SALE) {
    const ref = parseSaleRef(toValue);
    if (ref.kind === "none") {
      throw invalidRequest(`"to" takes \`${NEW_SALE}\` or a sale's number or id. Nothing was moved.`);
    }
    const target = await collectionDb(context.collectionId).sale.findFirst({
      where: {
        collectionId: context.collectionId,
        collection: { ownerId: context.ownerId },
        ...(ref.kind === "number" ? { saleNo: ref.saleNo } : { id: ref.id }),
      },
      select: { id: true },
    });
    if (!target) {
      throw notFound(
        `No sale ${ref.kind === "number" ? `numbered ${ref.saleNo}` : `with id "${ref.id}"`} is in this token's collection. \`list_sales\` with "buyer" lists the buyer's sales.`
      );
    }
    targetSaleId = target.id;
  }

  const moved = await refusingDomainGuards(() =>
    moveSaleLinesThroughApi(context.ownerId, context.collectionId, {
      sourceSaleId: saleId,
      lineIds,
      target: targetSaleId ? { saleId: targetSaleId } : { newSale: true },
    })
  );
  const [from, to] = await Promise.all([readSaleById(context, moved.sourceSaleId), readSaleById(context, moved.targetSaleId)]);
  return { from, to };
}

export const moveSaleSetsOperation: Operation = {
  name: "move_sale_sets",
  method: "POST",
  path: "/sales/{saleId}/lines/move",
  description:
    "Split a sale: move some of its sold sets to another sale of the same buyer — a new one, or an open one of theirs on the same marketplace and in the same currency — as the app's Move to another sale does. The sets keep their prices, copies and packing; nothing goes back to stock and no offer changes. The sale's own amounts — handling or total paid, commission, postage, shipping option, packing supplies — stay where they are, and a new sale starts with none, with the same buyer, order number and date. A sale already sent, or a move of every set, is refused. Both sales wait for the collector's review.",
  writes: true,
  parameters: MOVE_SALE_SETS_PARAMETERS,
  result: {
    kind: "object",
    description:
      "Both sales as they now stand, in `get_sale`'s shape: `from`, the sale the sets left, and `to`, the sale they joined or started — each marked `toReview` with what moved.",
  },
  handler: async (context, params) => moveSaleSets(context, params),
};

// ── set_sale_note (#2379) ────────────────────────────────────────────────────

export async function setSaleNote(context: OperationContext, params: ParsedParams): Promise<AgentSale> {
  const saleId = requiredString(params, "saleId");
  await assertSale(context, saleId);
  const note = optionalString(params, "note");
  const clear = optionalBoolean(params, "clear") === true;
  if (note !== null && clear) {
    throw invalidRequest('Send "note" to write the note or "clear" to take it off, not both. Nothing was changed.');
  }
  if (!clear && (note === null || note.trim() === "")) {
    throw invalidRequest('Send the note\'s text as "note", or "clear": true to take the note off. Nothing was changed.');
  }
  await setSaleNoteThroughApi(context.ownerId, context.collectionId, saleId, clear ? null : note);
  return readSaleById(context, saleId);
}

export const setSaleNoteOperation: Operation = {
  name: "set_sale_note",
  method: "PATCH",
  path: "/sales/{saleId}/note",
  description:
    "Write, replace or clear a sale's note — the collector's own private remark about it: what was agreed with the buyer, a promised extra, why the parcel waits. Plain text; line breaks are kept and nothing else is formatted. Send `note` to write it (it replaces the whole note — read `get_sale` first to keep what is there), or `clear` to take it off. The note never reaches the buyer. Nothing else about the sale changes; the sale waits for the collector's review.",
  writes: true,
  parameters: [
    SALE_ID_PARAMETER,
    {
      name: "note",
      in: "body",
      type: "string",
      required: false,
      description: "The whole note as it should read, line breaks included. Replaces the note the sale has.",
    },
    {
      name: "clear",
      in: "body",
      type: "boolean",
      required: false,
      description: "True to take the note off. Send it instead of `note`.",
    },
  ],
  result: {
    kind: "object",
    description: "The sale as it now stands, in `get_sale`'s shape, marked `toReview` with whether the note was set or cleared.",
  },
  handler: async (context, params) => setSaleNote(context, params),
};

// ── cancel_sale (#2500) ──────────────────────────────────────────────────────

export async function cancelSaleThroughAgent(context: OperationContext, params: ParsedParams): Promise<AgentSale> {
  const saleId = requiredString(params, "saleId");
  await assertSale(context, saleId);
  // The per-offer choice (#2500): the offers named are withdrawn, every other offer the sale closed
  // goes back to active — the dialog's default.
  const offerOutcomes: Record<string, CancelOfferOutcome> = Object.fromEntries(
    stringList(params, "withdraw").map((offerId) => [offerId, "withdrawn" as const])
  );
  await refusingDomainGuards(() =>
    cancelSaleThroughApi(context.ownerId, context.collectionId, saleId, {
      reason: optionalString(params, "reason"),
      offerOutcomes,
      returnStamps: optionalBoolean(params, "return_postage_stamps") ?? true,
    })
  );
  return readSaleById(context, saleId);
}

export const cancelSaleOperation: Operation = {
  name: "cancel_sale",
  method: "POST",
  path: "/sales/{saleId}/cancel",
  description:
    "Cancel a sale the buyer never paid for, as the app's Cancel sale does. The sale is kept with the status `cancelled` and counts nowhere — not in revenue, profit or sold counts. Its copies become available again and its packing supplies and postage stamps go back to stock. Each offer the sale closed goes back to active (marked out of step with its listing), or is withdrawn when named in `withdraw`. Only a sale not yet sent can be cancelled, and a cancelled sale is never reopened — a buyer who pays after all is a new sale. The sale waits for the collector's review.",
  writes: true,
  parameters: [
    SALE_ID_PARAMETER,
    {
      name: "reason",
      in: "body",
      type: "string",
      required: false,
      description: "Why the sale is cancelled, shown on it — such as `Not paid`. Left out, none.",
    },
    {
      name: "withdraw",
      in: "body",
      type: "string[]",
      required: false,
      description:
        "The offers the sale closed that are to be withdrawn rather than put back on sale, by their ids from `get_sale`'s lines. Every other offer the sale closed goes back to active; an offer the sale did not close only gets its set back. Left out, every offer goes back to active.",
    },
    {
      name: "return_postage_stamps",
      in: "body",
      type: "boolean",
      required: false,
      description:
        "Whether postage stamps stuck on its letter go back to stock. They do when this is left out; send false when they cannot be used again.",
    },
  ],
  result: {
    kind: "object",
    description:
      "The sale as it now stands, in `get_sale`'s shape: status `cancelled`, no lines, and `cancelled` with when, why and what it had sold — each set with what became of its offer. Marked `toReview`.",
  },
  handler: async (context, params) => cancelSaleThroughAgent(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const salesOperations: readonly Operation[] = [
  listSalesOperation,
  getSaleOperation,
  getBuyerChoiceLinkOperation,
  // The sales views (#3240): the open sales and their next steps, and a proposal as a card.
  showSalesToHandleOperation,
  findOrCreateBuyerOperation,
  sellOfferOperation,
  sellOfferSetOperation,
  sellCopiesOperation,
  findFreeExtrasOperation,
  addFreeExtrasOperation,
  moveSaleSetsOperation,
  setSaleNoteOperation,
  cancelSaleOperation,
];
