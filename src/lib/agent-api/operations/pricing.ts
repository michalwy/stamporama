import "server-only";
import { collectionDb } from "../../db-handles";
import {
  AGENT_PRICING_STATES,
  applyPricingStrategy,
  createPricingStrategy,
  listPricingStrategies,
  PricingStrategyInvalidError,
  PricingStrategyNameTakenError,
  readOfferPricingFacts,
  setDefaultPricingStrategy,
  updatePricingStrategy,
} from "../../pricing-strategies";
import { pricingPreviewRows } from "../../pricing-preview";
import { invalidRequest } from "../errors";
import { checkBatchSize } from "../batch";
import { listResponse, parseListWindow } from "../list";
import { optionalBoolean, optionalString, requiredString, stringList } from "../params";
import {
  agentPricingPreviewRow,
  agentPricingStrategy,
  DEFINITION_SENTENCE,
  parsePricingOfferEntries,
  parseStrategyDefinition,
  pickStrategy,
  type AgentPricingPreviewRow,
  type AgentPricingStrategy,
} from "../pricing-reads";
import type { ListResponse } from "../list";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";

// Pricing strategies on the agent API (#2984): the collection's named strategies (#2950–#2954),
// read, written and run on offers — the same domain calls the Offers → Pricing strategies screen
// and the Listing screen's *Apply pricing* make, so nothing here decides a price.
//
// **Live listings are in** (the owner, 2026-12-11, recorded in #2984): a strategy may re-price an
// active, paused or pending offer, whose new price then reaches its marketplace when the collector
// updates the listing. The write is `patchOffer`'s, which marks such an offer out of date (#542) —
// *Needs action*, reason *listing changed* — so a price the Assistant changed on a live listing is
// never one the collector does not hear about. `apply_pricing_strategy` names those offers.
//
// **Nothing here reads Colnect or sends anything to it.** A strategy prices from the market read an
// offer already holds; taking one stays the collector's click. Deleting a strategy is absent: the
// owner opened creating and changing them.

/** How many offers one preview or apply takes — the Listing screen's page is 25, a bulk sitting more. */
const MAX_OFFERS = 100;

function refusingStrategyErrors<T>(run: () => Promise<T>): Promise<T> {
  return run().catch((error: unknown) => {
    if (error instanceof PricingStrategyNameTakenError || error instanceof PricingStrategyInvalidError) {
      throw invalidRequest(error.message);
    }
    throw error;
  });
}

async function strategies(context: OperationContext) {
  return listPricingStrategies(context.ownerId, context.collectionId);
}

const STRATEGY_PARAMETER: ParameterSpec = {
  name: "strategy",
  in: "query",
  type: "string",
  required: false,
  description:
    "The pricing strategy, by its name or its id from `list_pricing_strategies`. Left out, the collection's default strategy.",
};

// ── list_pricing_strategies ──────────────────────────────────────────────────────────────────────

export async function readPricingStrategies(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentPricingStrategy>> {
  const window = parseListWindow(params);
  const all = await strategies(context);
  return listResponse(
    all.slice(window.offset, window.offset + window.limit).map(agentPricingStrategy),
    all.length,
    window
  );
}

export const listPricingStrategiesOperation: Operation = {
  name: "list_pricing_strategies",
  method: "GET",
  path: "/pricing-strategies",
  description:
    "The collection's saved pricing strategies — the rules the collector prices offers by (Offers → Pricing strategies), the default first. Each is given in words and as its definition, which `update_pricing_strategy` takes back after an edit.",
  writes: false,
  parameters: [],
  result: {
    kind: "list",
    description:
      "One row per strategy. `rules` says it the way the collector's screen does: a numbered list tried from the top, the first match deciding, or — for a branched strategy — one line per way through it. `definition` is the stored decision tree as JSON. `isDefault` marks the one `preview_offer_pricing` and `apply_pricing_strategy` run when none is named. A row marked `unreadable` was saved by a newer version of the app and cannot be run.",
  },
  handler: async (context, params) => readPricingStrategies(context, params),
};

// ── create_pricing_strategy / update_pricing_strategy ──────────────────────────────────────────

const DEFINITION_PARAMETER: ParameterSpec = {
  name: "definition",
  in: "body",
  type: "string",
  required: true,
  description: DEFINITION_SENTENCE,
};

const MAKE_DEFAULT_PARAMETER: ParameterSpec = {
  name: "make_default",
  in: "body",
  type: "boolean",
  required: false,
  description:
    "Make this the strategy the Listing screen's *Apply pricing* and the two pricing operations run when none is named. Only `true` does anything; the previous default stops being it.",
};

async function strategyAnswer(context: OperationContext, id: string): Promise<AgentPricingStrategy> {
  const saved = (await strategies(context)).find((s) => s.id === id);
  if (!saved) throw invalidRequest("The strategy was saved but could not be read back. List the strategies to see it.");
  return agentPricingStrategy(saved);
}

export async function createStrategy(context: OperationContext, params: ParsedParams): Promise<AgentPricingStrategy> {
  const name = requiredString(params, "name");
  const doc = parseStrategyDefinition(requiredString(params, "definition"));
  const id = await refusingStrategyErrors(() =>
    createPricingStrategy(context.ownerId, context.collectionId, { name, doc })
  );
  if (optionalBoolean(params, "make_default") === true) await setDefaultPricingStrategy(context.ownerId, context.collectionId, id);
  return strategyAnswer(context, id);
}

export const createPricingStrategyOperation: Operation = {
  name: "create_pricing_strategy",
  method: "POST",
  path: "/pricing-strategies",
  description:
    "Save a new pricing strategy under a name — the rules by which offers are priced from their figures (catalogue, estimated, market, cost, Colnect lowest, 2nd lowest and median). The collection's first strategy becomes its default. Try it with `preview_offer_pricing` before applying it.",
  writes: true,
  parameters: [
    {
      name: "name",
      in: "body",
      type: "string",
      required: true,
      description: "The strategy's name, unique in the collection, at most 80 characters.",
    },
    DEFINITION_PARAMETER,
    MAKE_DEFAULT_PARAMETER,
  ],
  result: { kind: "object", description: "The strategy as saved, in `list_pricing_strategies`' shape." },
  handler: async (context, params) => createStrategy(context, params),
};

export async function updateStrategy(context: OperationContext, params: ParsedParams): Promise<AgentPricingStrategy> {
  const strategy = pickStrategy(await strategies(context), requiredString(params, "strategyId"));
  const name = optionalString(params, "name");
  const definition = optionalString(params, "definition");
  const makeDefault = optionalBoolean(params, "make_default") === true;
  if (name === null && definition === null && !makeDefault) {
    throw invalidRequest('Nothing to change: send "name", "definition" or "make_default": true.');
  }
  if (name !== null || definition !== null) {
    if (definition === null && strategy.doc === null) {
      throw invalidRequest("This strategy was saved by a newer version of the app; send a whole new \"definition\" with the name.");
    }
    const doc = definition !== null ? parseStrategyDefinition(definition) : strategy.doc;
    await refusingStrategyErrors(() =>
      updatePricingStrategy(context.ownerId, context.collectionId, strategy.id, { name: name ?? strategy.name, doc })
    );
  }
  if (makeDefault) await setDefaultPricingStrategy(context.ownerId, context.collectionId, strategy.id);
  return strategyAnswer(context, strategy.id);
}

export const updatePricingStrategyOperation: Operation = {
  name: "update_pricing_strategy",
  method: "PATCH",
  path: "/pricing-strategies/{strategyId}",
  description:
    "Change a saved pricing strategy: rename it, replace its rules as a whole, or make it the default. Offers priced by it before keep their prices — a strategy changes nothing until it is applied.",
  writes: true,
  parameters: [
    {
      name: "strategyId",
      in: "path",
      type: "string",
      required: true,
      description: "The strategy's id from `list_pricing_strategies`, or its name.",
    },
    {
      name: "name",
      in: "body",
      type: "string",
      required: false,
      description: "A new name, unique in the collection, at most 80 characters.",
    },
    { ...DEFINITION_PARAMETER, required: false, description: `Replaces the whole strategy. ${DEFINITION_SENTENCE}` },
    MAKE_DEFAULT_PARAMETER,
  ],
  result: { kind: "object", description: "The strategy as it now stands, in `list_pricing_strategies`' shape." },
  handler: async (context, params) => updateStrategy(context, params),
};

// ── preview_offer_pricing ────────────────────────────────────────────────────────────────────────

const OFFER_IDS_PARAMETER: ParameterSpec = {
  name: "offer_ids",
  in: "query",
  type: "string[]",
  required: true,
  description: `The offers to price, by id from \`list_offers\` — open ones: preparing, ready, or live (pending, active, paused). At most ${MAX_OFFERS}.`,
};

const ONLY_UNPRICED_PARAMETER: ParameterSpec = {
  name: "only_unpriced",
  in: "query",
  type: "boolean",
  required: false,
  description: "Leave alone the offers that already have a price. Left out, those are re-priced too.",
};

const GONE = "Not open any more — sold, withdrawn, or not in this collection";

export async function previewPricing(
  context: OperationContext,
  params: ParsedParams
): Promise<{ strategy: string; offers: AgentPricingPreviewRow[] }> {
  const offerIds = stringList(params, "offer_ids");
  checkBatchSize(offerIds, "offer_ids", MAX_OFFERS, "offer id", "an id from `list_offers`");
  const strategy = pickStrategy(await strategies(context), optionalString(params, "strategy"));
  if (!strategy.doc) throw invalidRequest(`"${strategy.name}" was saved by a newer version of the app and cannot be run here.`);
  const facts = await readOfferPricingFacts(context.ownerId, context.collectionId, offerIds, {
    states: AGENT_PRICING_STATES,
  });
  const byId = new Map(facts.map((f) => [f.offerId, f]));
  const rows = pricingPreviewRows(
    strategy.doc,
    offerIds.map((offerId) => {
      const read = byId.get(offerId);
      return { offerId, offerNo: read?.offerNo ?? 0, title: read?.title ?? "" };
    }),
    byId,
    { onlyUnpriced: optionalBoolean(params, "only_unpriced") === true, goneReason: GONE }
  );
  return {
    strategy: strategy.name,
    offers: rows.map((row) => agentPricingPreviewRow(row, byId.get(row.offerId)?.state ?? null)),
  };
}

export const previewOfferPricingOperation: Operation = {
  name: "preview_offer_pricing",
  method: "GET",
  path: "/pricing/preview",
  description:
    "What a pricing strategy would set on each of the given offers — the Listing screen's *Apply pricing* preview, worked out now from each offer's figures and its stored Colnect market read. Writes nothing; `apply_pricing_strategy` sets the prices shown.",
  writes: false,
  parameters: [STRATEGY_PARAMETER, OFFER_IDS_PARAMETER, ONLY_UNPRICED_PARAMETER],
  result: {
    kind: "object",
    description:
      "`strategy` is the one run; `offers` has one row per offer, in the order asked. `status` is `new` (gets its first price), `change`, `same`, `kept` (a rule leaves it as it is), `priced` (already has a price and `only_unpriced` was asked) or `skip` with the `reason` — a market never read, a figure missing, an offer no longer open. `price` is what it would be set to, in the offer's `currency`: the asking price of a quick buy, the starting price of an auction, after the strategy's final steps — by default never under the marketplace's minimum (`notes` says when it was raised to it, when a strategy without that floor leaves it below it, and when a Colnect figure covers only part of a set). `rule` is the rule that decided. `needsColnectRead` marks a skip a Colnect market read would lift — the collector's click on the Listing screen; nothing here reads Colnect. `liveListing` marks a price change on a listing already up: writing it marks the offer *Needs action* until the collector updates the listing on the marketplace.",
  },
  handler: async (context, params) => previewPricing(context, params),
};

// ── apply_pricing_strategy ───────────────────────────────────────────────────────────────────────

interface AgentPricingApplied {
  readonly strategy: string;
  /** Offers given a new price, with it. */
  readonly priced: { offerId: string; offerNo: number; price: string; currency: string }[];
  /** Offers whose price already was what the strategy gives. */
  readonly unchanged: string[];
  /** Of the two, those whose figure was raised to the marketplace's minimum. */
  readonly raisedToMinimum: string[];
  readonly skipped: { offerId: string; reason: string; needsColnectRead?: true }[];
  /** Live listings whose price changed: now under *Needs action* until the collector updates them. */
  readonly needsAction: string[];
}

export async function applyPricing(context: OperationContext, params: ParsedParams): Promise<AgentPricingApplied> {
  const entries = stringList(params, "offers");
  checkBatchSize(entries, "offers", MAX_OFFERS, "offer", "`<offerId>=12.50`");
  const requests = parsePricingOfferEntries(entries);
  const strategy = pickStrategy(await strategies(context), optionalString(params, "strategy"));
  if (!strategy.doc) throw invalidRequest(`"${strategy.name}" was saved by a newer version of the app and cannot be run here.`);
  const result = await refusingStrategyErrors(() =>
    applyPricingStrategy(context.ownerId, context.collectionId, strategy.id, requests, {
      onlyUnpriced: optionalBoolean(params, "only_unpriced") === true,
      states: AGENT_PRICING_STATES,
    })
  );
  const written = await collectionDb(context.collectionId).offer.findMany({
    where: { id: { in: result.succeeded }, collectionId: context.collectionId },
    select: {
      id: true,
      offerNo: true,
      listingType: true,
      price: true,
      startingPrice: true,
      currency: true,
      state: true,
      listingContentChangedAt: true,
    },
  });
  const byId = new Map(written.map((o) => [o.id, o]));
  return {
    strategy: strategy.name,
    priced: result.succeeded.flatMap((id) => {
      const o = byId.get(id);
      if (!o) return [];
      const stated = o.listingType === "auction" ? o.startingPrice : o.price;
      return [{ offerId: id, offerNo: o.offerNo, price: stated?.toFixed(2) ?? "", currency: o.currency }];
    }),
    unchanged: result.unchanged,
    raisedToMinimum: result.raised,
    skipped: result.skipped.map((s) => ({
      offerId: s.offerId,
      reason: s.message,
      ...(s.needsColnectRead ? { needsColnectRead: true as const } : {}),
    })),
    needsAction: result.succeeded.filter((id) => {
      const o = byId.get(id);
      return !!o && ["pending", "active", "paused"].includes(o.state) && o.listingContentChangedAt !== null;
    }),
  };
}

export const applyPricingStrategyOperation: Operation = {
  name: "apply_pricing_strategy",
  method: "POST",
  path: "/pricing/apply",
  description:
    "Price the given offers by a pricing strategy — the Listing screen's *Apply pricing*. Each offer is evaluated again now and its stated price written: the asking price of a quick buy, the starting price of an auction, after the strategy's final steps (by default never under the marketplace's minimum). Live listings (pending, active, paused) are priced too; such an offer is then marked *Needs action* until the collector updates the listing on its marketplace — nothing is sent anywhere from here. Run `preview_offer_pricing` first and send its prices back, so nothing is written that was not shown.",
  writes: true,
  parameters: [
    { ...STRATEGY_PARAMETER, in: "body" },
    {
      name: "offers",
      in: "body",
      type: "string[]",
      required: true,
      description: `The offers to price, one entry each: \`<offerId>=<price>\` with the price \`preview_offer_pricing\` showed — an offer the strategy now prices differently is skipped rather than written — or the offer id alone to take whatever the strategy gives now. At most ${MAX_OFFERS}.`,
    },
    { ...ONLY_UNPRICED_PARAMETER, in: "body" },
  ],
  result: {
    kind: "object",
    description:
      "`priced` lists the offers given a new price, with it; `unchanged` those already at it; `raisedToMinimum` those whose figure the marketplace's minimum lifted; `skipped` the rest, each with its `reason`. `needsAction` names the live listings whose price changed: the collector has to update them on the marketplace, and the offers list shows them under *Needs action* until then.",
  },
  handler: async (context, params) => applyPricing(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const pricingOperations: readonly Operation[] = [
  listPricingStrategiesOperation,
  createPricingStrategyOperation,
  updatePricingStrategyOperation,
  previewOfferPricingOperation,
  applyPricingStrategyOperation,
];
