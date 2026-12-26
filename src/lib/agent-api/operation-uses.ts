// Which use of a feature each operation is (#3685; ADR-0103), for the two doors that call them: `/api/v1` and
// `/api/mcp`. One list rather than a line in each handler, so that the handlers stay about their work and
// `tests/integration/agent-api-use-events.test.ts` can hold every operation that writes to it: such a one is here,
// or in `tests/fixtures/uncounted-use.json` with the reason.
//
// Pure: no Prisma.

import { used, type UsedFeature } from "../platform/use-events";
import type { ParsedParams } from "./types";

type Use = (result: unknown, params: ParsedParams) => UsedFeature | null | readonly (UsedFeature | null)[];

const field = (result: unknown, name: string): unknown =>
  typeof result === "object" && result !== null ? (result as Record<string, unknown>)[name] : undefined;
/** How many: a figure of the answer, or the length of a list in it. Nothing there is none, and is not counted. */
const count = (result: unknown, name: string): number => {
  const value = field(result, name);
  return Array.isArray(value) ? value.length : typeof value === "number" ? value : 0;
};

const stampsCreated: Use = (result) => used("stamps_created", { how_many: count(result, "createdStamps") });
/** With a sale named, the sold copies go onto that one. */
const saleUnlessNamed: Use = (_result, params) => (params.sale === undefined ? used("sale_created") : null);

export const OPERATION_USES: Readonly<Record<string, Use>> = {
  create_issue: (result, params) => [used("issues_created", { how_many: 1 }), ...[stampsCreated(result, params)].flat()],
  create_issues: (result) => {
    const issues = field(result, "issues");
    const stamps = (Array.isArray(issues) ? issues : []).map((answer) => count(field(answer, "issue"), "createdStamps"));
    return [
      used("issues_created", { how_many: count(result, "created") }),
      used("stamps_created", { how_many: stamps.reduce((sum, one) => sum + one, 0) }),
    ];
  },
  add_issue_stamps: stampsCreated,
  add_stamp_variants: stampsCreated,
  set_catalog_prices: (result) => used("catalogue_prices_set", { how_many: count(result, "written") }),
  // A long one takes several calls; the last of them says that it is complete.
  apply_import: (result) => (field(result, "complete") === true && count(result, "written") > 0 ? used("catalogue_imported") : null),
  export_catalogue: () => used("catalogue_exported"),
  create_checklist: () => used("checklist_created"),
  create_collecting_goal: () => used("goal_created"),
  create_purchase: () => used("purchase_created"),
  add_purchase_lot_copies: (result) => used("copies_added", { how_many: count(result, "added") }),
  draft_offer: () => used("offers_created", { how_many: 1 }),
  apply_pricing_strategy: (result) => used("pricing_strategy_applied", { how_many: count(result, "priced") }),
  create_proposal: () => used("proposal_created"),
  create_proposal_from_post: () => used("proposal_created"),
  convert_proposal_to_sale: () => used("sale_created"),
  sell_offer: saleUnlessNamed,
  sell_offer_set: saleUnlessNamed,
  sell_copies: saleUnlessNamed,
  create_trade: () => used("trade_created"),
  add_auction_lot: () => used("auction_lot_added"),
  add_conversation_entries: (result) => used("conversation_recorded", { how_many: count(result, "recorded") }),
};

/** What a call of an operation that succeeded is counted as. Often nothing. */
export function usesOf(operation: string, result: unknown, params: ParsedParams): UsedFeature[] {
  const counted = Object.hasOwn(OPERATION_USES, operation) ? OPERATION_USES[operation] : undefined;
  return counted ? [counted(result, params)].flat().filter((one): one is UsedFeature => one !== null) : [];
}
