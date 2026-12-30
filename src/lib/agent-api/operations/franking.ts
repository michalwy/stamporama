import "server-only";
import { getCarriers } from "../../carriers";
import { COMMON_CURRENCIES } from "../../currencies";
import { collectionDb } from "../../db-handles";
import {
  isStampLetter,
  MAX_FRANKING_DUE_CENTS,
  mayFrank,
  STAMP_LETTERS,
  suggestFranking,
  toCents,
  type StampLetter,
} from "../../franking-rules";
import { MAX_STAMPS_PER_LETTER, STAMP_WARN_WEEKS } from "../../postage-stamp-use";
import {
  addPostageStamps,
  PostageStampError,
  setPostageStampCount,
  updatePostageStamp,
  type PostageStampAddition,
  type PostageStampWorth,
} from "../../postage-stamps";
import type { PostageKindChoice } from "../../purchase-postage";
import {
  MAX_PAST_LETTERS,
  recordFrankingThroughApi,
  recordPastFrankingThroughApi,
  undoFrankingThroughApi,
} from "../../sales/franking";
import {
  getPostageStampUse,
  listPastLetters,
  setPostageStampWarning,
  type PostageStampWithUse,
} from "../../sales/letters";
import { getSaleDetail, SaleActionBlockedError, type SaleDetail } from "../../sales/sale-core";
import { invalidRequest, notFound } from "../errors";
import {
  AMOUNT,
  agentFranking,
  agentPostageStamp,
  agentSuggestion,
  parseStampsOnLetter,
  parseStampsToAdd,
  stampRows,
  type AgentFranking,
  type AgentFrankingSuggestion,
  type AgentPostageStamp,
} from "../franking-reads";
import { listResponse, parseListWindow, type ListResponse } from "../list";
import { optionalBoolean, optionalInteger, optionalString, requiredInteger, requiredString, stringList } from "../params";
import { parseMoney, resolveNamedRow, serviceRows } from "../shipping-reads";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";

// Postage stamps for franking letters (#3746): what is on hand and how fast it goes (#3747), which to stick on
// a letter, and the stamps on a sale's letter, the past ones included. Every write is the screens' own domain call. **Never a delete**, as for the packing
// supplies (#1910): a kind entered by mistake is deleted in the app, or counted to 0.
//
// Sticking stamps on is a write on a sale, so it marks the sale *to review* as the sale verbs do (#1948).

/** The rules' own refusals as the caller's mistake, in their words. */
export async function refusing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof PostageStampError || error instanceof SaleActionBlockedError) throw invalidRequest(error.message);
    throw error;
  }
}

/** What the token's collection has, and how the answers state each. */
async function load(context: OperationContext) {
  const { stamps, baseCurrency, warnWeeks, mostOnLetter } = await getPostageStampUse(context.ownerId, context.collectionId);
  return {
    stamps,
    baseCurrency,
    warning: { weeks: warnWeeks, mostStampsOnLetter: mostOnLetter },
    answer: (stamp: PostageStampWithUse) => agentPostageStamp(stamp, baseCurrency),
  };
}

async function agentStampById(context: OperationContext, stampId: string): Promise<AgentPostageStamp> {
  return agentPostageStamp(await stampById(context, stampId), await baseCurrencyOf(context));
}

async function stampById(context: OperationContext, stampId: string): Promise<PostageStampWithUse> {
  const stamp = (await load(context)).stamps.find((s) => s.id === stampId);
  if (!stamp) {
    throw notFound(
      `No postage stamp with id "${stampId}" is in this token's collection. \`list_postage_stamps\` lists them with their ids.`
    );
  }
  return stamp;
}

async function baseCurrencyOf(context: OperationContext): Promise<string> {
  const row = await collectionDb(context.collectionId).collection.findUniqueOrThrow({
    where: { id: context.collectionId },
    select: { baseCurrency: true },
  });
  return row.baseCurrency;
}

async function saleOf(context: OperationContext, saleId: string): Promise<SaleDetail> {
  const sale = await getSaleDetail(context.ownerId, context.collectionId, saleId);
  if (!sale) {
    throw notFound(
      `No sale with id "${saleId}" is in this token's collection. Use \`list_sales\` to find the right id.`
    );
  }
  return sale;
}

export const CURRENCY_PARAMETER = {
  name: "currency",
  type: "string",
  required: false,
  values: COMMON_CURRENCIES,
} as const;

// ── What is on hand ──────────────────────────────────────────────────────────

/** When a stamp counts as running low, as the collector set it (#3747, #3770). */
export interface AgentPostageWarning {
  readonly weeks: number;
  readonly mostStampsOnLetter: number;
}

export async function listStamps(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentPostageStamp> & { warning: AgentPostageWarning }> {
  const window = parseListWindow(params);
  const { stamps, warning, answer } = await load(context);
  return {
    warning,
    ...listResponse(stamps.slice(window.offset, window.offset + window.limit).map(answer), stamps.length, window),
  };
}

export const listPostageStampsOperation: Operation = {
  name: "list_postage_stamps",
  method: "GET",
  path: "/postage-stamps",
  description:
    "The postage stamps the collector has for franking letters, each kind with what one pays, how many are on hand, how fast they go and which are running low. These are postage, not the stamps of the collection. A stamp without a printed value (Poland's A, Britain's 1st) is worth an amount, or what one of the collector's carrier services costs.",
  writes: false,
  parameters: [],
  result: {
    kind: "list",
    description:
      "The kinds, highest value first; one that ran out is listed with `onHand` 0. `stamp` is the name the other franking operations take. `usedIn12Weeks` is read from the letters sent; one with no stamps recorded is estimated from the others, so it is never counted as none. `buyFor8Weeks` is how many to buy for the letters expected in the next 8 weeks: they are paid one after another from all the stamps on hand, and a stamp is bought only for a letter that cannot be paid exactly with at most `warning.mostStampsOnLetter` stamps, so one that ran out needs none while others pay its letters. `runningLow` when such a letter comes within `warning.weeks`; `set_postage_stamp_warning` sets both. `lastsWeeks` is how long the stock lasts at the pace of `usedIn12Weeks`, or until such a letter where that is sooner; null for a stamp neither used nor needed. `worthOnHand` is what they pay, `costOnHand` what the collector paid for them, in `costCurrency`: a stamp bought on a purchase costs its price there with its share of the shipping, one without a purchase what it pays. `batches` says which purchase those left came from, oldest first, the order in which letters take them; what is on hand and in no batch is older still.",
  },
  handler: async (context, params) => listStamps(context, params),
};

export const WORTH_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "service",
    in: "body",
    type: "string",
    required: false,
    description:
      "What a stamp without a printed value is worth, as a carrier service from `list_carriers` (its label, name or id): it then pays what that service costs, also after the rate changes. Send this or `worth`.",
  },
  {
    name: "worth",
    in: "body",
    type: "string",
    required: false,
    description: "What a stamp without a printed value is worth, as an amount such as \"4.90\". Send this or `service`.",
  },
  {
    name: "abroad",
    in: "body",
    type: "boolean",
    required: false,
    description:
      "Whether a stamp without a printed value is also suggested on letters abroad. A new one is not unless this is true.",
  },
];

/** The worth a call states, or null where it states none. */
async function worthOf(context: OperationContext, params: ParsedParams, currency: string): Promise<PostageStampWorth | null> {
  const service = optionalString(params, "service");
  const worth = optionalString(params, "worth");
  if (service !== null && worth !== null) throw invalidRequest('Send "service" or "worth", not both.');
  if (worth !== null) return { value: parseMoney(worth, "worth"), currency };
  if (service === null) return null;
  const carriers = await getCarriers(context.ownerId, context.collectionId);
  return {
    serviceId: resolveNamedRow(service, serviceRows(carriers), {
      what: "carrier service",
      parameter: "service",
      listedBy: "list_carriers",
    }),
  };
}

/** The one kind of stamp a purchase line names (#3753), as `add_postage_stamps` names them: a number is a
 *  printed value, else one from the list by name or id, else a new one without a printed value. */
export async function postageKindParam(context: OperationContext, params: ParsedParams): Promise<PostageKindChoice> {
  const text = requiredString(params, "stamp").trim();
  const currency = optionalString(params, "currency") ?? (await baseCurrencyOf(context));
  const worth = await worthOf(context, params, currency);
  const abroad = optionalBoolean(params, "abroad");
  if (AMOUNT.test(text)) {
    if (worth || abroad !== null) {
      throw invalidRequest('"service", "worth" and "abroad" are about a stamp without a printed value.');
    }
    return { mark: null, value: text, currency };
  }
  const { stamps } = await load(context);
  const name = text.toLowerCase();
  const found = stampRows(stamps).find((s) => s.id === text || s.names.some((n) => n.toLowerCase() === name));
  return found ? { stampId: found.id } : { mark: text, worth: worth ?? undefined, abroad: abroad ?? undefined };
}

export async function addStamps(
  context: OperationContext,
  params: ParsedParams
): Promise<{ stamps: AgentPostageStamp[] }> {
  const entries = parseStampsToAdd(stringList(params, "stamps"));
  if (entries.length === 0) throw invalidRequest('"stamps" names no stamp.');
  const currency = optionalString(params, "currency") ?? (await baseCurrencyOf(context));
  const worth = await worthOf(context, params, currency);
  const abroad = optionalBoolean(params, "abroad");
  const marks = entries.filter((e) => e.kind === "mark").length;
  if ((worth || abroad !== null) && marks !== 1) {
    throw invalidRequest(
      '"service", "worth" and "abroad" are about one stamp without a printed value. Send such a new stamp in a call with no other one like it.'
    );
  }
  const additions = entries.map(
    (e): PostageStampAddition =>
      e.kind === "printed"
        ? { mark: null, value: e.value, currency, count: e.count }
        : { mark: e.mark, worth: worth ?? undefined, abroad: abroad ?? undefined, count: e.count }
  );
  const ids = new Set(await refusing(() => addPostageStamps(context.ownerId, context.collectionId, additions)));
  const { stamps, answer } = await load(context);
  return { stamps: stamps.filter((s) => ids.has(s.id)).map(answer) };
}

export const addPostageStampsOperation: Operation = {
  name: "add_postage_stamps",
  method: "POST",
  path: "/postage-stamps",
  description:
    "Add postage stamps to what is on hand without a purchase, several kinds in one call; a sale is then charged what they pay. Where the collector says what was paid for them, use `add_purchase_postage_line` instead, which also adds them. A kind already there is counted up; a new one is made. Only stamps still valid for postage belong here. To correct a count, use `set_postage_stamp_count`.",
  writes: true,
  parameters: [
    {
      name: "stamps",
      in: "body",
      type: "string[]",
      required: true,
      description:
        "Each kind and how many, as \"stamp: quantity\". A number is a printed value (\"5.00: 20\"); anything else is what is on a stamp without one (\"A: 30\"). A new stamp without a printed value also needs `service` or `worth`.",
    },
    { ...CURRENCY_PARAMETER, in: "body", description: "The currency of the printed values and of `worth`; the collection's own when omitted." },
    ...WORTH_PARAMETERS,
  ],
  result: { kind: "object", description: "`stamps`: the kinds added to, in `list_postage_stamps`' shape, with the new counts." },
  handler: async (context, params) => addStamps(context, params),
};

const STAMP_ID_PARAMETER: ParameterSpec = {
  name: "stampId",
  in: "path",
  type: "string",
  required: true,
  description: "The postage stamp's id, from `list_postage_stamps`.",
};

export async function setStampCount(context: OperationContext, params: ParsedParams): Promise<AgentPostageStamp> {
  const { id } = await stampById(context, requiredString(params, "stampId"));
  await refusing(() =>
    setPostageStampCount(context.ownerId, context.collectionId, id, requiredInteger(params, "count"))
  );
  return agentStampById(context, id);
}

export const setPostageStampCountOperation: Operation = {
  name: "set_postage_stamp_count",
  method: "PATCH",
  path: "/postage-stamps/{stampId}/count",
  description:
    "Set how many of one postage stamp are on hand, as the collector counted them; 0 when it ran out. More than before are stamps without a purchase; fewer take those without a purchase first, then the oldest bought. Stamps bought are added with `add_purchase_postage_line` or `add_postage_stamps`, and stamps stuck on a sale's letter leave the stock with `record_franking`.",
  writes: true,
  parameters: [
    STAMP_ID_PARAMETER,
    { name: "count", in: "body", type: "integer", required: true, description: "How many there are now, 0 or more." },
  ],
  result: { kind: "object", description: "The stamp as it now stands, in `list_postage_stamps`' shape." },
  handler: async (context, params) => setStampCount(context, params),
};

export async function editStamp(context: OperationContext, params: ParsedParams): Promise<AgentPostageStamp> {
  const stamp = await stampById(context, requiredString(params, "stampId"));
  const mark = optionalString(params, "mark");
  const abroad = optionalBoolean(params, "abroad");
  const worth = await worthOf(context, params, optionalString(params, "currency") ?? stamp.currency);
  if (mark === null && abroad === null && !worth) {
    throw invalidRequest('Nothing to change: send at least one of "mark", "service", "worth", "abroad".');
  }
  await refusing(() =>
    updatePostageStamp(context.ownerId, context.collectionId, stamp.id, {
      mark: mark ?? undefined,
      abroad: abroad ?? undefined,
      worth: worth ?? undefined,
    })
  );
  return agentStampById(context, stamp.id);
}

export const updatePostageStampOperation: Operation = {
  name: "update_postage_stamp",
  method: "PATCH",
  path: "/postage-stamps/{stampId}",
  description:
    "Change a postage stamp without a printed value: what is on it, what it is worth, or whether it is suggested on letters abroad. Only what is sent changes, and letters already franked keep the value they had. A printed value cannot be changed: add the right one and set the wrong one's count to 0.",
  writes: true,
  parameters: [
    STAMP_ID_PARAMETER,
    { name: "mark", in: "body", type: "string", required: false, description: "What is on the stamp: \"A\", \"1st\"." },
    ...WORTH_PARAMETERS,
    { ...CURRENCY_PARAMETER, in: "body", description: "The currency of `worth`; the stamp's own when omitted." },
  ],
  result: { kind: "object", description: "The stamp as it now stands, in `list_postage_stamps`' shape." },
  handler: async (context, params) => editStamp(context, params),
};

export async function setWarning(context: OperationContext, params: ParsedParams): Promise<AgentPostageWarning> {
  const weeks = optionalInteger(params, "weeks") ?? undefined;
  const mostOnLetter = optionalInteger(params, "most_stamps_on_letter") ?? undefined;
  if (weeks === undefined && mostOnLetter === undefined) {
    throw invalidRequest('Send "weeks", "most_stamps_on_letter", or both.');
  }
  const saved = await refusing(() =>
    setPostageStampWarning(context.ownerId, context.collectionId, { weeks, mostOnLetter })
  );
  return { weeks: saved.weeks, mostStampsOnLetter: saved.mostOnLetter };
}

export const setPostageStampWarningOperation: Operation = {
  name: "set_postage_stamp_warning",
  method: "PATCH",
  path: "/postage-stamp-warning",
  description:
    "Set when a postage stamp counts as running low and is to be bought: how soon a letter needs it (4 weeks unless the collector changed it), and how many stamps may go on one letter before another has to be bought (5 unless changed). Only what is sent changes. The second does not limit what `suggest_franking` answers. `list_postage_stamps` states both under `warning`.",
  writes: true,
  parameters: [
    {
      name: "weeks",
      in: "body",
      type: "integer",
      required: false,
      description: `One of ${STAMP_WARN_WEEKS.join(", ")}.`,
    },
    {
      name: "most_stamps_on_letter",
      in: "body",
      type: "integer",
      required: false,
      description: `From 1 to ${MAX_STAMPS_PER_LETTER}.`,
    },
  ],
  result: { kind: "object", description: "`weeks` and `mostStampsOnLetter`, as they now stand." },
  handler: async (context, params) => setWarning(context, params),
};

// ── What to stick on ─────────────────────────────────────────────────────────

export interface AgentSuggestedFranking extends AgentFrankingSuggestion {
  readonly due: string;
  readonly currency: string;
  /** Whether the letter's service takes stamps at all; null where no service says. */
  readonly takesStamps: boolean | null;
  /** The stamps already recorded on the sale's letter, or null. */
  readonly stampsStuckOn: AgentFranking | null;
}

export async function suggestStamps(context: OperationContext, params: ParsedParams): Promise<AgentSuggestedFranking> {
  const saleId = optionalString(params, "sale_id");
  const amount = optionalString(params, "amount");
  const sentCurrency = optionalString(params, "currency");
  const sentLetter = optionalString(params, "letter");
  const sale = saleId === null ? null : await saleOf(context, saleId);
  const service = sale?.sentAs ?? null;
  if (amount === null && !service) {
    throw invalidRequest(
      sale
        ? 'The sale is not sent by a carrier service, so what is due is not known. Send it as "amount".'
        : 'Send "sale_id", or what is due as "amount".'
    );
  }
  const due = amount !== null ? parseMoney(amount, "amount") : service!.cost;
  const currency = sentCurrency ?? service?.currency ?? (await baseCurrencyOf(context));
  const dueCents = toCents(due);
  if (dueCents <= 0 || dueCents > MAX_FRANKING_DUE_CENTS) throw invalidRequest(`${due} is not an amount of postage.`);
  const to: StampLetter | null = isStampLetter(sentLetter) ? sentLetter : (service?.stampLetter ?? null);
  const takesStamps = service ? service.stampLetter !== null : null;
  const { stamps, baseCurrency } = await load(context);
  const answer =
    takesStamps === false && sentLetter === null
      ? { suggested: null, fewerStamps: null, short: null }
      : agentSuggestion(
          suggestFranking(dueCents, stamps.filter((s) => mayFrank(s, { currency, to }))),
          dueCents,
          stamps,
          baseCurrency
        );
  return { due, currency, takesStamps, ...answer, stampsStuckOn: agentFranking(sale?.franking ?? null, baseCurrency) };
}

export const suggestFrankingOperation: Operation = {
  name: "suggest_franking",
  method: "GET",
  path: "/franking-suggestion",
  description:
    "Which postage stamps to stick on a letter, from what is on hand: never less than is due, the smallest overpayment, then the fewest stamps. Ask for a sale, whose carrier service says what is due, or for a plain amount. Nothing is recorded and no stamp leaves the stock; `record_franking` does that once they are on the letter.",
  writes: false,
  parameters: [
    {
      name: "sale_id",
      in: "query",
      type: "string",
      required: false,
      description: "The sale whose letter is franked, from `list_sales`. What is due is the cost of the service it is sent by.",
    },
    {
      name: "amount",
      in: "query",
      type: "string",
      required: false,
      description: "What is due, such as \"13.50\". Needed without `sale_id`; with it, used instead of the service's cost.",
    },
    { ...CURRENCY_PARAMETER, in: "query", description: "The currency of `amount`; the service's, or else the collection's own, when omitted." },
    {
      name: "letter",
      in: "query",
      type: "string",
      required: false,
      values: STAMP_LETTERS,
      description:
        "Where the letter goes, when no service says it or it says that it takes no stamps. Stamps without a printed value are left out on letters abroad, and where it is not known, unless they are marked for them.",
    },
  ],
  result: {
    kind: "object",
    description:
      "`suggested` with the stamps, their total and the overpayment; `fewerStamps`, a second choice that pays somewhat more, or null, each with what it would `cost` the collector, which decides nothing here; `short` when the stamps on hand do not reach what is due. `takesStamps` false means the letter's service is paid at the counter, and then nothing is suggested. `stampsStuckOn` is what the letter already carries.",
  },
  handler: async (context, params) => suggestStamps(context, params),
};

// ── What is stuck on ─────────────────────────────────────────────────────────

export interface AgentFrankedSale {
  readonly saleId: string;
  readonly saleNo: number;
  readonly stampsStuckOn: AgentFranking | null;
  /** The sale's postage as it now stands. */
  readonly shippingCost: string | null;
  readonly shippingCurrency: string | null;
}

async function frankedSale(context: OperationContext, saleId: string): Promise<AgentFrankedSale> {
  const sale = await saleOf(context, saleId);
  return {
    saleId: sale.id,
    saleNo: sale.saleNo,
    stampsStuckOn: agentFranking(sale.franking, sale.baseCurrency),
    shippingCost: sale.shippingCost,
    shippingCurrency: sale.shippingCurrency,
  };
}

const SALE_ID_PARAMETER: ParameterSpec = {
  name: "saleId",
  in: "path",
  type: "string",
  required: true,
  description: "The sale's id, from `list_sales`.",
};

export async function stickStampsOn(context: OperationContext, params: ParsedParams): Promise<AgentFrankedSale> {
  const { id } = await saleOf(context, requiredString(params, "saleId"));
  const lines = parseStampsOnLetter(stringList(params, "stamps"), (await load(context)).stamps);
  const due = optionalString(params, "due");
  await refusing(() =>
    recordFrankingThroughApi(context.ownerId, context.collectionId, id, {
      lines,
      due: due === null ? null : parseMoney(due, "due"),
    })
  );
  return frankedSale(context, id);
}

export const recordFrankingOperation: Operation = {
  name: "record_franking",
  method: "POST",
  path: "/sales/{saleId}/franking",
  description:
    "Record the postage stamps stuck on a sale's letter. They leave the stock, and what they are worth together, an overpayment included, becomes the sale's postage. The sale's net counts what the stamps cost the collector: the price paid for those bought on a purchase, the oldest used first, and what they pay for the others. Refused when there are not so many on hand, when they pay less than is due, or when the letter has its stamps already. The sale waits for the collector's review. `undo_franking` takes it back.",
  writes: true,
  parameters: [
    SALE_ID_PARAMETER,
    {
      name: "stamps",
      in: "body",
      type: "string[]",
      required: true,
      description:
        "Each stamp and how many are on the letter, as \"stamp: quantity\": \"5.00: 2\", \"A: 1\". The stamp by its name or id from `list_postage_stamps`.",
    },
    {
      name: "due",
      in: "body",
      type: "string",
      required: false,
      description: "What the letter costs to send, when it is not what its carrier service costs. The stamps must pay at least that.",
    },
  ],
  result: { kind: "object", description: "The stamps on the letter with their total, the overpayment and what they cost the collector (`cost`), and the sale's postage as it now stands." },
  handler: async (context, params) => stickStampsOn(context, params),
};

export async function takeStampsOff(context: OperationContext, params: ParsedParams): Promise<AgentFrankedSale> {
  const { id } = await saleOf(context, requiredString(params, "saleId"));
  await refusing(() => undoFrankingThroughApi(context.ownerId, context.collectionId, id));
  return frankedSale(context, id);
}

export const undoFrankingOperation: Operation = {
  name: "undo_franking",
  method: "POST",
  path: "/sales/{saleId}/franking/undo",
  description:
    "Take back the postage stamps recorded on a sale's letter: they return to stock, and the sale's postage is what it was before them, unless it was changed since. The sale waits for the collector's review. What `record_past_franking` recorded is taken back too, *not known* included, and gives nothing to stock.",
  writes: true,
  parameters: [SALE_ID_PARAMETER],
  result: { kind: "object", description: "The sale's postage as it now stands, with `stampsStuckOn` null." },
  handler: async (context, params) => takeStampsOff(context, params),
};

// ── Past letters (#3747) ─────────────────────────────────────────────────────

export interface AgentPastLetter {
  readonly saleId: string;
  readonly saleNo: number;
  readonly sentOn: string;
  readonly service: string;
  readonly due: string;
  readonly currency: string;
  readonly shippingCost: string | null;
  readonly shippingCurrency: string | null;
}

export async function listLetters(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentPastLetter>> {
  const window = parseListWindow(params);
  const due = optionalString(params, "due");
  const cents = due === null ? null : toCents(parseMoney(due, "due"));
  const letters = (await listPastLetters(context.ownerId, context.collectionId)).filter(
    (l) => cents === null || toCents(l.due) === cents
  );
  return listResponse(
    letters.slice(window.offset, window.offset + window.limit).map((l) => ({
      saleId: l.saleId,
      saleNo: l.saleNo,
      sentOn: l.sentOn.toISOString().slice(0, 10),
      service: l.service,
      due: l.due,
      currency: l.currency,
      shippingCost: l.postage,
      shippingCurrency: l.postageCurrency,
    })),
    letters.length,
    window
  );
}

export const listPastLettersOperation: Operation = {
  name: "list_past_letters",
  method: "GET",
  path: "/past-letters",
  description:
    "Sales already sent by a service that takes postage stamps, whose stamps are not recorded. The collector can fill them in with `record_past_franking`, which makes what `list_postage_stamps` says of use more exact. They need not: a letter left here is estimated.",
  writes: false,
  parameters: [
    {
      name: "due",
      in: "query",
      type: "string",
      required: false,
      description: "Only letters this much is due on, such as \"15.00\".",
    },
  ],
  result: {
    kind: "list",
    description:
      "The letters, latest first. `due` is what the service costs now, `shippingCost` the postage recorded on the sale. One marked as not known is not listed.",
  },
  handler: async (context, params) => listLetters(context, params),
};

export async function fillLetters(
  context: OperationContext,
  params: ParsedParams
): Promise<{ letters: number; recorded: AgentFranking["recorded"] }> {
  const saleIds = [...new Set(stringList(params, "sale_ids"))];
  const stamps = stringList(params, "stamps");
  const notKnown = optionalBoolean(params, "not_known") ?? false;
  const setPostage = optionalBoolean(params, "set_postage") ?? false;
  if (notKnown === stamps.length > 0) {
    throw invalidRequest('Send "stamps" with what was on each letter, or "not_known" as true, and not both.');
  }
  if (notKnown && setPostage) throw invalidRequest('"set_postage" needs "stamps".');
  const lines = notKnown ? null : parseStampsOnLetter(stamps, (await load(context)).stamps);
  await refusing(() =>
    recordPastFrankingThroughApi(context.ownerId, context.collectionId, saleIds, { lines, setPostage })
  );
  return { letters: saleIds.length, recorded: notKnown ? "not known" : "filled in afterwards" };
}

export const recordPastFrankingOperation: Operation = {
  name: "record_past_franking",
  method: "POST",
  path: "/past-letters",
  description:
    "Fill in which postage stamps past letters were sent with, the same on every sale named: \"all my letters at 15.00 had three fives\" is one call. A record for how fast the stamps go: nothing leaves the stock, and no sale's postage changes unless `set_postage` is true. Only record what the collector said; what they do not remember is `not_known`, never a guess. All sales or none. For a letter being sent now use `record_franking`. `undo_franking` takes one back.",
  writes: true,
  parameters: [
    {
      name: "sale_ids",
      in: "body",
      type: "string[]",
      required: true,
      description: `The sales, from \`list_past_letters\`, at most ${MAX_PAST_LETTERS}.`,
    },
    {
      name: "stamps",
      in: "body",
      type: "string[]",
      required: false,
      description:
        "Each stamp and how many were on each letter, as \"stamp: quantity\": \"5.00: 3\". The stamp by its name or id from `list_postage_stamps`.",
    },
    {
      name: "not_known",
      in: "body",
      type: "boolean",
      required: false,
      description: "True when the collector does not remember: the letters are not listed again, and stay estimated. Send it instead of `stamps`.",
    },
    {
      name: "set_postage",
      in: "body",
      type: "boolean",
      required: false,
      description:
        "True to also make each sale's postage what the stamps are worth, when the collector asked for that. Those sales then wait for their review.",
    },
  ],
  result: { kind: "object", description: "`letters`: how many were recorded, and `recorded`: how." },
  handler: async (context, params) => fillLetters(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const frankingOperations: readonly Operation[] = [
  listPostageStampsOperation,
  addPostageStampsOperation,
  setPostageStampCountOperation,
  updatePostageStampOperation,
  setPostageStampWarningOperation,
  suggestFrankingOperation,
  recordFrankingOperation,
  undoFrankingOperation,
  listPastLettersOperation,
  recordPastFrankingOperation,
];
