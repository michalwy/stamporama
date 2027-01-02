// The operation registry (#706) — the single list every wrapper reads.
//
// **It carries the vocabulary read, the collection reads, the offer verbs, the trade verbs, the
// auction reads and the bid recommendation.** #706 built the foundation and shipped none; #708 added
// `get_collection_vocabulary`, which is the operation every later one leans on — it is what lets an
// agent send `"MNH"` instead of a cuid; #710 added the six reads over the collection; #711 added the
// six offer verbs, the **first three writes on this surface**; #712 added the two want reads, the
// checklist gap and the nine trade verbs — twelve operations, five of which write — taking the array
// to twenty-five (the want operations left with the want list, #3133); #1168 added `recommend_bid`, taking it to twenty-six; #1037 added
// `resolve_catalog_numbers`, taking it to twenty-seven; #1036 added the three auction reads, taking
// it to thirty; #1390 added the eleven purchase operations, nine of which write, taking it to
// forty-one; #1415 added the seven size operations, four of which write, taking it to forty-eight;
// #1438 added the five catalogue writes, taking it to fifty-three; #1445 added
// `set_stamp_colnect_id`, taking it to fifty-four; #1452 added the two translation operations,
// taking it to fifty-six; #1512 added the eight checklist operations, six of which write, taking it
// to sixty-four; #1540 added the four catalogue-price operations, two of which write, taking it to
// sixty-eight; #1539 added the six area operations, five of which write, taking it to
// seventy-four; #1627 added the five auction writes, taking it to seventy-nine; #1628 added
// `record_auction_lot_outcome`, taking it to eighty; #1635 added the four price-observation
// operations, three of which write, taking it to eighty-four; #1651 added `set_copy_stamp`, taking it
// to eighty-five; #1910 added the fifteen shipping and packing operations, eleven of which write,
// taking it to one hundred; #1949 added the five sale operations, three of which write, taking it
// to **one hundred and five**. The OpenAPI document at `/api/v1/openapi.json` and #709's MCP tool
// list are both generated from `OPERATIONS`.
//
// **Each operation is an entry in its own operation module's list, and this file is a list of those
// lists** (#3304). Every MCP issue used to edit the one array here, so parallel threads collided in
// it; now an operation is added in its module's list and only a new module adds a line here. Each
// list keeps its operations in the order below, and a module whose operations sit in more than one
// place in that order exports one list per place (`attention.ts`, `offers.ts`, `proposals.ts`,
// `checklists.ts`, `purchases.ts`), so the flattened `OPERATIONS` is the same array, in the same
// order, as before the split.
//
// **The order is the order an agent meets them in**, which is the only thing this list decides
// beyond membership: the vocabulary first because a session starts by fetching it, then what is
// waiting on the collector (#2982), the question a day starts with, then the two
// operations that turn what an agent was handed into ids — the search over free text, and #1037's
// catalog-number resolver beside it, which is the same step asked with a number instead of a
// phrase and answered with a verdict instead of a result list — then the three records those ids
// open, then the two reads over what is
// held — then the offer workflow in the order it is walked, finding what is unlisted before
// drafting a listing and drafting one before pricing and wording it, and recording it sold last
// (#1949): the sales already recorded, the buyer, and the sale, and how sales went (#2982) — then proposals (#2303), in the
// order one is put together for a buyer who asked for more: the proposals kept, one read, a new one —
// or one made from a Facebook post not yet up, the post read first (#2608) — its lots added or made, priced and taken out, and last what the buyer took — then the contact read in full
// (#2610): found, then read with everything done with them — then the conversation with the
// buyer (#2149): what is already in the log, a conversation recorded, a correction, a move, a
// deletion, and an entry's files attached and removed (#2150) — then the exchange workflow in
// **its** order: what is this set still missing, how complete an area is (#2982), and what the
// collecting goals say (#3132) — then the trade itself,
// built one side at a time and read back as a verdict — then the auctions already followed (#1036),
// in the order a morning's mail is read against them: what is open, what it can cost, and whether a
// listing in the mail is one of them — then the register kept of them (#1627), in the order a lot
// is entered: the lot, its corrections, its contents, its ceiling, and its sale's terms — then the realised prices
// read off other people's auctions (#1635), in the order a results page is entered: what is already recorded, the
// page, a correction, a deletion — then purchases (#1390), in the order an order confirmation
// is entered: is it already here, who sold it, the purchase, its lots, what is in them (#2551), its
// expenses, its packing supplies (#1910) — then the shipping and packing data (#1910), in the order it is set up: the
// carriers and their rate lists, the platforms' options that link to them, the supplies with their
// stock and history, and the uses without a sale — then the postage stamps letters are franked with
// (#3746): what is on hand, what to stick on, and what is on — then the
// catalogue (#1438), in the order a catalogue page is entered: the issue, the stamps added to it,
// their variants, the corrections, and last the Colnect ID a stamp is known by there (#1445), each
// batch form beside its single call (#2173, #2174, #2175) — then
// catalogue prices (#1540), in the order a page of them is entered: the editions, what the tree
// already records, the figures, and the clear that undoes one — then
// checklists (#1512), in the order a set is put together: the checklists already kept, one's stamps
// in order, a new one, its name, its stamps added, taken off and put in order, the checklists
// themselves put in order (#2679), many of them changed in one call (#3106), and last deleting one — then stamp sizes (#1415), in the order a
// size read off a catalogue is put on a series: the presets already kept, one stamp's size and where it comes from, a new or corrected preset, one stamp, and the
// apply, previewed before it is run — then translations (#1452), what a language is missing before
// what fills it. **`recommend_bid` is last because it is the
// one operation that is not about the collection at all** (#1168): it answers *is this auction worth
// looking at*, about a lot nothing here records, and an agent reaches it having decided to ask a
// question the four workflows above cannot. It is what the generated document lists them in and what
// a model reads down.
//
// **Nothing here publishes to a marketplace, nothing here reaches a counterparty and nothing here
// bids, and all three are enforced by there being no such entry** (#711, #712, #1036 as #1627
// narrowed it — the register is written, a bid never; `agent-api.md`, *What is deliberately absent*). It is not a flag: a switch is something that can be flipped, and an operation that does
// not exist cannot be. Four tests keep it that way, in two pairs that fail on different things —
// `tests/integration/agent-api-offers.test.ts` and `tests/integration/agent-api-trades.test.ts` fail
// on a publish-shaped or send-shaped **name** in this array, and
// `tests/unit/agent-api-operation-boundary.test.ts` fails on an operation module reaching the domain
// functions that publish a listing, move a state, mint a share link, write as the partner, record
// what arrived, close a trade, or claim a Colnect list is in step — which is the half that still
// works when somebody adds an operation called something else entirely.
//
// **The import direction is one-way and it matters.** This module imports the operation modules; an
// operation module imports the types and the helpers beside it, never this file. A registry that
// imported handlers which imported the registry back is exactly the `src/lib` cycle that typechecks,
// passes every test, and then throws `Cannot access 'X' before initialization` at module-init in the
// real app (`platform.md`, #658).
//
// **And nothing in `tests/unit/` may import this module.** Once it carries handlers it reaches
// Prisma, and `tests/unit/unit-suite-purity.test.ts` walks the unit suite's import graph and fails
// on any path that does. What is worth unit-testing is the machinery — `openapi.ts`,
// `path-template.ts`, `params.ts`, `list.ts` — and every one of those is reachable without this
// file. The integration suite is where a real operation gets exercised end to end.

import { vocabularyOperations } from "./operations/vocabulary";
import { actionItemsOperations, completenessReportOperations, profitAndLossOperations } from "./operations/attention";
import { searchOperations } from "./operations/search";
import { catalogOperations } from "./operations/catalog";
import { recordsOperations } from "./operations/records";
import { copiesOperations } from "./operations/copies";
import { copyEditsOperations } from "./operations/copy-edits";
import { scanTilesOperations } from "./operations/scan-tiles";
import { valuationMethodsOperations } from "./operations/valuation-methods";
import { holdingsOperations } from "./operations/holdings";
import { offerTextAndWithdrawOperations, offersOperations } from "./operations/offers";
import { pricingOperations } from "./operations/pricing";
import { salesOperations } from "./operations/sales";
import { saleAttachmentsOperations } from "./operations/sale-attachments";
import { proposalBuildingOperations, proposalsOperations } from "./operations/proposals";
import { facebookPostsOperations } from "./operations/facebook-posts";
import { contactsOperations } from "./operations/contacts";
import { conversationLogOperations } from "./operations/conversation-log";
import { checklistGapsOperations, checklistsOperations } from "./operations/checklists";
import { goalsOperations } from "./operations/goals";
import { albumsOperations } from "./operations/albums";
import { goalWritesOperations } from "./operations/goal-writes";
import { tradesOperations } from "./operations/trades";
import { auctionsOperations } from "./operations/auctions";
import { auctionWritesOperations } from "./operations/auction-writes";
import { priceObservationsOperations } from "./operations/price-observations";
import { purchaseCostsOperations, purchasesOperations } from "./operations/purchases";
import { lotCopiesOperations } from "./operations/lot-copies";
import { shippingOperations } from "./operations/shipping";
import { frankingOperations } from "./operations/franking";
import { catalogEditsOperations } from "./operations/catalog-edits";
import { stampAttributesOperations } from "./operations/stamp-attributes";
import { subtypesOperations } from "./operations/subtypes";
import { issueFormatsOperations } from "./operations/issue-formats";
import { stampListOperations } from "./operations/stamp-list";
import { variantTreeOperations } from "./operations/variant-tree";
import { issueTreeOperations } from "./operations/issue-tree";
import { colnectIdsOperations } from "./operations/colnect-ids";
import { catalogPricesOperations } from "./operations/catalog-prices";
import { cataloguePercentagesOperations } from "./operations/catalogue-percentages";
import { missingCatalogPricesOperations } from "./operations/missing-catalog-prices";
import { issueSheetOperations } from "./operations/issue-sheet";
import { issueListOperations } from "./operations/issue-list";
import { areasOperations } from "./operations/areas";
import { catalogueExportOperations } from "./operations/catalogue-export";
import { importsOperations } from "./operations/imports";
import { sizesOperations } from "./operations/sizes";
import { translationsOperations } from "./operations/translations";
import { bidsOperations } from "./operations/bids";
import { auctionReviewOperations } from "./operations/auction-review";
import { lotChecksOperations } from "./operations/lot-checks";
import { matchPathTemplate, parsePathTemplate, templateSpecificity } from "./path-template";
import type { HttpMethod, Operation } from "./types";
import type { PathTemplate } from "./path-template";

const OPERATION_LISTS: readonly (readonly Operation[])[] = [
  vocabularyOperations,
  actionItemsOperations,
  searchOperations,
  catalogOperations,
  recordsOperations,
  copiesOperations,
  // A copy's condition, notes, flags, tags and filing (#2985).
  copyEditsOperations,
  // Card-scan tiles: read with their pictures, and a shortlist suggested — never an identification
  // (#3158).
  scanTilesOperations,
  valuationMethodsOperations,
  holdingsOperations,
  offersOperations,
  pricingOperations,
  offerTextAndWithdrawOperations,
  salesOperations,
  saleAttachmentsOperations,
  profitAndLossOperations,
  proposalsOperations,
  facebookPostsOperations,
  proposalBuildingOperations,
  contactsOperations,
  conversationLogOperations,
  checklistGapsOperations,
  completenessReportOperations,
  // The collecting goals, read (#3132).
  goalsOperations,
  // The albums, read (#3264): which albums a goal has, their chapters, what each waits for.
  albumsOperations,
  // The collecting goals, written (#3177; the owner, 2026-12-13): goals, presets and sets, no delete.
  goalWritesOperations,
  tradesOperations,
  auctionsOperations,
  auctionWritesOperations,
  priceObservationsOperations,
  purchasesOperations,
  lotCopiesOperations,
  purchaseCostsOperations,
  shippingOperations,
  frankingOperations,
  catalogEditsOperations,
  subtypesOperations,
  // The colours, watermarks, papers and printings, added to with the collector's agreement (#3811).
  stampAttributesOperations,
  // The issue-format dictionary and the stamp list (#2445).
  issueFormatsOperations,
  stampListOperations,
  variantTreeOperations,
  issueTreeOperations,
  colnectIdsOperations,
  catalogPricesOperations,
  missingCatalogPricesOperations,
  // What stamps sell for as a percent of each catalogue (#3776).
  cataloguePercentagesOperations,
  // One issue as a sheet, drawn by the issue sheet view (#3239).
  issueSheetOperations,
  issueListOperations,
  areasOperations,
  checklistsOperations,
  // A part of the catalogue as a file behind a one-time link (#3107).
  catalogueExportOperations,
  // Thousands of changes sent as a file, previewed and then applied (#3108).
  importsOperations,
  sizesOperations,
  translationsOperations,
  bidsOperations,
  // The auction review (#3238): the listings the assistant found, judged in one call and drawn in
  // the `auction-review` view.
  auctionReviewOperations,
  // A lot somebody offers, seen on a photo: what of it is wanted, and is the price worth it (#3815).
  lotChecksOperations,
];

export const OPERATIONS: readonly Operation[] = OPERATION_LISTS.flat();

interface Bound {
  readonly operation: Operation;
  readonly template: PathTemplate;
}

/** Templates parsed once, at module load, so a malformed path fails loudly rather than per request. */
const BOUND: readonly Bound[] = OPERATIONS.map((operation) => ({
  operation,
  template: parsePathTemplate(operation.path),
}));

export interface OperationMatch {
  readonly operation: Operation;
  readonly pathValues: Readonly<Record<string, string>>;
}

export interface PathMatch {
  /** Everything bound to this path, whatever the method. */
  readonly candidates: readonly OperationMatch[];
}

/**
 * What is bound to `segments`, across every method. The dispatcher picks by method from this, which
 * is what lets it tell *no such path* (404) from *not under this method* (405) — and answer the
 * second with the methods that would have worked, so an agent that sent a `GET` where a `POST` was
 * wanted corrects itself in one turn.
 */
export function matchPath(segments: readonly string[]): PathMatch {
  const candidates: { match: OperationMatch; specificity: number }[] = [];
  for (const bound of BOUND) {
    const pathValues = matchPathTemplate(bound.template, segments);
    if (pathValues) {
      candidates.push({
        match: { operation: bound.operation, pathValues },
        specificity: templateSpecificity(bound.template),
      });
    }
  }
  // **Most specific first**, so a literal segment beats a `{name}` — `/copies/unlisted` is
  // `find_unlisted_copies` and not `get_copy` with an id of `"unlisted"` (#711). The comparison is
  // in the pure `path-template.ts`, where a unit test holds it and where the reasoning lives; a
  // stable sort keeps registry order between templates of equal specificity, which is what decides
  // the `405` message's method order.
  candidates.sort((a, b) => a.specificity - b.specificity);
  return { candidates: candidates.map((candidate) => candidate.match) };
}

export function pickMethod(match: PathMatch, method: HttpMethod): OperationMatch | null {
  return match.candidates.find((c) => c.operation.method === method) ?? null;
}

export function allowedMethods(match: PathMatch): readonly string[] {
  return match.candidates.map((c) => c.operation.method);
}
