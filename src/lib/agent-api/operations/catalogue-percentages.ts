import "server-only";
import { getCatalogSettingsTree, getCatalogTree, setManualPercent, type ManualPercentTarget } from "../../catalog";
import {
  agentVendorPercentages,
  readPercentParam,
  type AgentVendorPercentages,
} from "../catalogue-percentages";
import { invalidRequest } from "../errors";
import { optionalString, requiredString } from "../params";
import { resolveVocabularyValue } from "../vocabulary";
import type { Operation, OperationContext, ParsedParams } from "../types";

// How far each catalogue overstates (#3776) — the agent API's read and write of the percentages in
// Settings → Catalogs. Both are the pane's own functions, so the two cannot disagree.

export const getCataloguePercentagesOperation: Operation = {
  name: "get_catalogue_percentages",
  method: "GET",
  path: "/catalogue-percentages",
  description:
    "Read what stamps sell for as a percent of the catalogue price, for every catalogue of the collection — what an Estimated value multiplies a catalogue value by. `manualPercent` is the collector's own estimate, `learned` what the results recorded against that catalogue say. An estimate uses results of the stamp's own area first, then the catalogue's `learned` percentage once it has three results (`used: true`), then the catalogue's `manualPercent`, then its vendor's. Use it when an estimate looks too high or too low, and to compare the collector's guess with the results.",
  writes: false,
  parameters: [],
  result: {
    kind: "object",
    description:
      "`vendors`: each with its `manualPercent` — inherited by its catalogues that have none — and its `catalogs`, each with its own `manualPercent` and `learned` (`percent`, `results`, and `used`, whether it is used instead of a manual percentage). A percentage that is not set, and `learned` with no recorded results, is absent. `15` means 15% of the catalogue price.",
  },
  handler: async (context) => ({
    vendors: (await getCatalogSettingsTree(context.ownerId, context.collectionId)).map(agentVendorPercentages),
  }),
};

/** The one vendor or catalogue a write names, by id, name or abbreviation. */
async function resolveTarget(context: OperationContext, params: ParsedParams): Promise<ManualPercentTarget> {
  const catalog = optionalString(params, "catalog");
  const vendor = optionalString(params, "vendor");
  if ((catalog === null) === (vendor === null)) {
    throw invalidRequest(
      `Send exactly one of "catalog" and "vendor": the one whose manual percentage to set. Nothing was changed.`
    );
  }
  const tree = await getCatalogTree(context.ownerId, context.collectionId);
  if (vendor !== null) {
    return { vendorId: resolveVocabularyValue(vendor, tree, { vocabulary: "catalog vendor", parameter: "vendor" }) };
  }
  const books = tree.flatMap((v) =>
    // `Michel / Online` is how an estimate names the catalogue it was read in.
    v.catalogNames.map((book) => ({ id: book.id, name: book.name, abbreviation: `${v.name} / ${book.name}` }))
  );
  return { catalogNameId: resolveVocabularyValue(catalog!, books, { vocabulary: "catalog", parameter: "catalog" }) };
}

export async function setCataloguePercentageFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentVendorPercentages> {
  const percent = readPercentParam(requiredString(params, "percent"));
  const target = await resolveTarget(context, params);
  await setManualPercent(context.ownerId, context.collectionId, target, percent);
  const tree = await getCatalogSettingsTree(context.ownerId, context.collectionId);
  const vendor = tree.find((v) =>
    "vendorId" in target ? v.id === target.vendorId : v.catalogNames.some((book) => book.id === target.catalogNameId)
  );
  if (!vendor) throw new Error("The catalogue whose percentage was set is gone.");
  return agentVendorPercentages(vendor);
}

export const setCataloguePercentageOperation: Operation = {
  name: "set_catalogue_percentage",
  method: "PATCH",
  path: "/catalogue-percentages",
  description:
    "Set the collector's own estimate of what stamps sell for, as a percent of the catalogue price, on one catalogue or on a vendor for all its catalogues that have none. It changes the Estimated value of every stamp read in that catalogue until the catalogue has three recorded results, which are used instead. No offer is repriced: prices already set stay until a pricing strategy is applied again. Set it only to a figure the collector gave.",
  writes: true,
  parameters: [
    {
      name: "catalog",
      in: "body",
      type: "string",
      required: false,
      description:
        "The catalogue, by name, by vendor and name (`Michel / Online`) or by id. Send this or `vendor`, not both.",
    },
    {
      name: "vendor",
      in: "body",
      type: "string",
      required: false,
      description: "The vendor, by name, abbreviation or id. Send this or `catalog`, not both.",
    },
    {
      name: "percent",
      in: "body",
      type: "string",
      required: true,
      description:
        "The percent of the catalogue price, from 0.01 to 10000 with up to two decimal places: `15` for 15%. `none` clears it.",
    },
  ],
  result: {
    kind: "object",
    description: "The vendor with its catalogues, as `get_catalogue_percentages` now reads it.",
  },
  handler: async (context, params) => setCataloguePercentageFromParams(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const cataloguePercentagesOperations: readonly Operation[] = [
  getCataloguePercentagesOperation,
  setCataloguePercentageOperation,
];
