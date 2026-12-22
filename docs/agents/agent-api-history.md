# The Agent API — history

**The rules as they stand are in [`agent-api.md`](agent-api.md).** This file is the decision history and
the reasoning behind them, moved here unchanged from `agent-api.md` (#2979). Read it only when you are
about to change one of those rules or one of them looks wrong, and search it for the issue number
the rule names. When a rule changes, update `agent-api.md` and add the reasoning here.

`/api/v1` and `/api/mcp`: the versioned, described surface an agentic AI client uses, the shared
operation registry behind it, and the conventions every operation obeys. Since #2715 `/api/mcp` is
also what claude.ai adds as a connector, signing in through the app's own OAuth server (ADR-0084;
§ *Authentication* below). Read this before adding an
operation, and read [ADR-0050](../decisions/0050-versioned-agent-api.md) for why the surface exists
at all and [ADR-0090](../decisions/0090-mcp-endpoint-on-the-official-sdk.md) for how the MCP half
is built — on the official SDK since #3235, hand-written before that
([ADR-0051](../decisions/0051-hand-rolled-mcp-transport.md), superseded).

The track is #706 (the foundation), #707 (token scopes), #708 (vocabulary), #709 (the MCP wrapper),
#710/#711/#712 (the operations), and #1036/#1037 (two gaps filed against it later). **The whole
track has landed**, #1036 last, #1390 has since added purchases, #1415 stamp sizes, #1438 the
catalogue writes, #1445 a stamp's Colnect ID, #1452 translations, #1512 checklists, #1540 catalogue prices, #1539 areas, #1627 the auction register, #1628 auction outcomes, #1635 price observations, #1651 a copy that is one of several stamps, #1910 the shipping and packing data, #1949 sales, #2110 the catalogue's missing prices, #2139 the subtype dictionary, #2140 the variant tree, #2149 the conversation log, #2150 its files, #2167 an area's issues, #2173/#2174/#2175 three batch forms of single writes, #2169 a stamp moved to another issue, #2171 a base stamp deleted, #2172 an empty issue deleted, #2198 a sale's own files, #2204 sold sets moved between sales, #2303 proposals, #2379 a sale's note, #2445 the issue format, #2500 a sale's cancellation, #2511 withdrawing offers, #2531 copies sold on no offer, #2532 a sale's free extras, #2551 a purchase lot's copies, #2610 a contact read in full, #2607 a proposal's buyer picks (no operation of its own), #2611 a contact made and edited in full, #2608 a proposal made from a Facebook post, #2612 two contacts merged and an empty one deleted, #2642 a proposal deleted and #2679 the order of an issue's checklists; both wrappers exist and the registry carries **one hundred and sixty-five operations** (measured off `OPERATIONS` when #2679 landed and added `order_checklists`; one hundred and sixty-four when #2642 landed and added `preview_proposal_delete` and `delete_proposal`; one hundred and sixty-two when #2612 landed and added `preview_contact_merge`, `merge_contacts` and `delete_contact`; one hundred and fifty-nine when #2608 landed and added `get_facebook_post` and `create_proposal_from_post`; one hundred and fifty-seven when #2611 landed and added `create_contact` and `update_contact`; one hundred and fifty-five when #2610 landed and added `find_contacts` and `get_contact`; one hundred and fifty-three when #2551 landed and added `add_purchase_lot_copies`, `update_purchase_lot_copy` and `remove_purchase_lot_copy`; one hundred and fifty when #2532 landed and added `find_free_extras` and `add_free_extras`; one hundred and forty-eight when #2531 landed and added `sell_copies`; one hundred and forty-seven when #2511 landed and added `withdraw_offer`; one hundred and forty-six when #2500 landed and added `cancel_sale`; one hundred and forty-five when #2445 landed: the count here said one hundred and thirty-seven while the registry held one hundred and forty-one, and #2445 added four) — #708's vocabulary read, #710's
six reads over the collection, #711's six offer verbs, #712's two want reads, checklist gap and nine
trade verbs, #1036's three auction reads, #1390's eleven purchase operations, #1415's seven size
operations, #1438's five catalogue writes, #2139's two subtype writes, #2140's two variant-tree writes, #2169's `move_stamp_to_issue`, #2171's `delete_stamp`, #2172's `delete_issue`, #1445's `set_stamp_colnect_id`, #1452's two translation operations, #1512's eight checklist operations, #1540's four catalogue-price operations, #2110's `find_missing_catalogue_prices`, #1539's six area operations, #1627's five auction writes, #1628's `record_auction_lot_outcome`, #1635's four price-observation operations, #1651's `set_copy_stamp`, #1910's fifteen shipping and packing operations, #1949's five sale operations, #2149's five conversation-log operations, #2150's two attachment operations, #2167's `list_issues`, #2173's `set_stamp_colnect_ids`, #2174's `update_stamps`, #2175's `create_issues`, #2198's two sale-file operations, #2204's `move_sale_sets`, #2208's `follow_issue_order`, #2679's `order_checklists`, #2303's nine proposal operations, #2608's `get_facebook_post` and `create_proposal_from_post`, #2642's `preview_proposal_delete` and `delete_proposal`, #2379's `set_sale_note`, #2445's three issue-format writes and `list_stamps`, #2511's `withdraw_offer`, #2531's `sell_copies`, #2532's `find_free_extras` and `add_free_extras`, #2551's three lot-copy writes, #1168's bid recommendation, and #1037's catalog-number
resolver. Twenty-one counts are quoted
rather than deleted, because each was true when it was written: *the registry carries twenty-five
operations* (from #712 until #1168), *the registry carries twenty-six operations* (from #1168 until
#1037), *the registry carries twenty-seven operations* (from #1037 until #1036), *the registry
carries thirty operations* (from #1036 until #1390), *the registry carries forty-one operations*
(from #1390 until #1415), *the registry carries forty-eight operations* (from #1415 until #1438),
*the registry carries fifty-three operations* (from #1438 until #1445), *the registry carries
fifty-four operations* (from #1445 until #1452), *the registry carries fifty-six operations* (from
#1452 until #1512), *the registry carries sixty-four operations* (from #1512 until #1540), *the registry carries sixty-eight operations* (from #1540 until #1539), *the registry carries seventy-four operations* (from #1539 until #1627), *the registry carries seventy-nine operations* (from #1627 until #1628), *the registry carries eighty operations* (from #1628 until #1635) *the registry carries eighty-four operations* (from #1635 until #1910 — #1651's `set_copy_stamp` made it eighty-five without the count here following), *the registry carries one hundred operations* (from #1910 until #1949), *the registry carries one hundred and five operations* (from #1949 until #2110) *the registry carries one hundred and six operations* (from #2110 until #2139) *the registry carries one hundred and eight operations* (from #2139 until #2140) and *the registry carries one hundred and ten operations* (from #2140 until #2149) and *the registry carries one hundred and fifteen operations* (from #2149 until #2150) and *the registry carries one hundred and seventeen operations* (from #2150 until #2167) and *the registry carries one hundred and eighteen operations* (from #2167 until #2173) and *the registry carries one hundred and twenty-one operations* (from #2173 until #2169, #2171 and #2172) and *the registry carries one hundred and twenty-four operations* (from #2169, #2171 and #2172 until #2198) and *the registry carries one hundred and twenty-six operations* (from #2198 until #2204) and *the registry carries one hundred and twenty-seven operations* (from #2204 until #2303 — #2208's `follow_issue_order` made it one hundred and twenty-eight without the count here following) and *the registry carries one hundred and thirty-seven operations* (from #2303 until #2445, four behind the registry by then).

**One hundred and nine of them write** since #2642 added `delete_proposal` — its `preview_proposal_delete` reads — (measured off the operation modules' `writes: true`); *one hundred and eight of them write* was the count from #2612, which added `merge_contacts` and `delete_contact` — its `preview_contact_merge` reads —, until then; *one hundred and six of them write* was the count from #2608, which added `create_proposal_from_post` — its `get_facebook_post` reads —, until then; *one hundred and five of them write* was the count from #2611, which added `create_contact` and `update_contact`, until then; *one hundred and three of them write* was the count from #2551, which added its three lot-copy writes, until then; *one hundred of them write* was the count from #2532, which added `add_free_extras` — its `find_free_extras` reads —, until then; *ninety-nine of them write* was the count from #2531, which added `sell_copies`, until then; *ninety-eight of them write* was the count from #2511, which added `withdraw_offer`, until then; *ninety-seven of them write* was the count from #2500, which added `cancel_sale`, until then; *ninety-six of them write* was the count from #2445, which added three issue-format writes — its `list_stamps` reads — to the ninety-three the registry held by then; *ninety of them write* was the count from #2303, which added six proposal writes — its three reads leave the rest, and #2379's `set_sale_note` made it one more without the count following —, until then; *eighty-three of them write* was the count from #2204, which added `move_sale_sets`, until then — #2208's `follow_issue_order` made it eighty-four without the count following —; *eighty-two of them write* was the count from #2198, which added `add_sale_attachments` — its `list_sale_attachments` reads —, until then; *eighty-one of them write* was the count from #2169, #2171 and #2172, which added three, until then; *seventy-eight of them write* was the count from #2173, #2174 and #2175, which added one each, until then; *seventy-five of them write* was the count from #2150 until #2173 — #2167's read left it there —, *seventy-three of them write* was the count from #2149 until #2150, *sixty-nine of them write* from #2140 until #2149, *sixty-seven of them write* was the count from #2139 until #2140, *sixty-five of them write* from #1949 until #2139 — #2110's read left it there —, *sixty-two of them write* was the count from #1910 until #1949, *fifty of them write* from #1635 until
then — #1651 made it fifty-one without the count following —, *forty-seven of them write* from #1628 until #1635, *forty-six of them write* from #1627 until #1628, *forty-one of them write* from #1539 until #1627, *thirty-six of them write* from #1540 until #1539, *thirty-four of them write* from
#1512 until #1540, *twenty-eight of them write* from #1452 until #1512, *twenty-seven of them write* from #1445 until #1452, *twenty-six of them write* from #1438 until #1445, *twenty-one of them write* from
#1415 until #1438, *seventeen of them write* from #1390 until #1415, and *eight of them write* from #712 until #1390, and neither #1168, #1037 nor #1036 moved it: `recommend_bid` and `resolve_catalog_numbers` both read and compute and store
nothing, and #1036's three reads store nothing either — for them that was a boundary the collector
set rather than a fact about what they happen to do, until #1627 opened the auction register to the
agent (*Following the auctions already tracked* and *Keeping the auction register*, below). Two earlier sentences are
quoted rather than deleted, because each was true when it was written and will go on arriving in
anything copied from it: *the registry carries seven operations … **Nothing in it writes**, which
several statements below still rest on* (#706 through #710), and *the registry carries thirteen
operations … **Three of them write*** (#711). Every statement that rested on either is corrected
below, each saying what it used to say.

**And the surface now answers four workflows rather than three** (#1168). The first three are the
ones #710, #711 and #712 name, and every one of them is about material the collection holds or is
looking for. The fourth is not: it is a **stateless query about a lot nothing here records**, asked
before any of the other three could have anything to say. *The three agent workflows* is quoted
rather than deleted wherever it appears below, for the same reason.

**#1037 added no fifth workflow, and that is worth saying rather than leaving to be counted.** It is
the step *in front of* all four: an agent that has been handed `Mi 123a` cannot ask any of them
anything until that string is a stamp id. `search_collection` is the same step asked with a phrase;
`resolve_catalog_numbers` is it asked with a number, over a batch, and answered with a verdict
instead of a result list. See *Resolving a number an agent was handed* below.

**#1036 added no fifth workflow either.** Its three reads are the part of the fourth that is about
the collection after all: before asking whether a new lot is worth bidding, the agent needs to know
whether the collector already follows it and how much is already riding on the lots they do follow.
See *Following the auctions already tracked* below.

## It is beside the screen API, never over it

The routes under `/api/collections/[collectionId]/…` are **screen endpoints**. They are shaped
for TanStack Query, for cursor pagination and for the needs of one particular table, and they are
free to change whenever the UI does. **Do not add an agent operation by widening one of them**, and
do not make an agent operation call one: an operation calls `src/lib/` directly, exactly as the
screen route beside it does.

`/api/v1` is a contract. Once an operation is published there, its name, its parameters and the
meaning of its answer only ever grow — a break is `/api/v2`.

## Adding an operation

One edit. Append an `Operation` to `OPERATIONS` in `src/lib/agent-api/registry.ts`; it appears in
`GET /api/v1/openapi.json` **and** in the MCP tool list at `POST /api/mcp`, with no second place to
change. That property is the whole point of the registry and it is the thing to preserve, and since
#709 it is the thing being preserved rather than the thing being promised — there are now two
generated wrappers to drift, and neither has a hand-written list to drift from.

```ts
{
  name: "find_unlisted_copies",          // snake_case, the OpenAPI operationId and the MCP tool name
  method: "GET",
  path: "/copies/unlisted",              // relative to /api/v1; "{name}" for a path parameter
  description: "Find copies that are not listed in any offer.",   // written for a model to read
  writes: false,                         // #707 refuses a `read` token on a writing operation
  parameters: [ /* ParameterSpec[] */ ],
  result: { kind: "list", description: "The copies with no offer against them." },
  handler: async ({ ownerId, collectionId }, params) => { /* call src/lib/ */ },
}
```

**Name it after the task, not after a resource.** `find_unlisted_copies`, not `GET /items` with
eighteen filters. An agent resolves a wide parameter surface by guessing and a named task by reading,
and a tool with eighteen optional arguments is a tool a model uses wrongly.

**Write the description for a model.** It is what the agent reads in the document and, through #709,
in the tool description — where it is the **first** thing, with the `result` description after it,
because an MCP tool has one description field and a model decides whether to call a tool from both
halves. It is not a changelog line.

**Declare `writes` honestly.** It is the one place that decides: #707 reads it to refuse a read-only
token, and the document says so to the agent. An operation that writes and declares `false` is a
security defect with no test that can see it — nothing checks a `writes` declaration against what a
handler does, and nothing can.

## The module layout is the Prisma-free split, and the whole track follows it

**This is the rule, not a description of how #706 happened to arrange its files.** The layer is cut
in exactly one place — **what may reach Prisma** — and every issue in this track sits on one side of
that cut or the other. The vocabulary, the parsers, the list and cursor helpers, the error helpers,
the document generator and **the whole MCP protocol layer** are **pure**; the registry array, which
reaches handlers, is the only server-side module. **Add to the pure side by default, and put
something on the server side only because it genuinely needs the database.** #708's name-or-id
resolver, #709's registry-to-tool generation and every operation's parameter declarations all
belong on the pure side; only the handler behind an operation — and the two route files that read a
request — does not.

Two things fall out of it, and both are why it is a rule rather than a preference — they are stated
under the tree below.

```
src/lib/agent-api/
  types.ts          the Operation and ParameterSpec vocabulary — imports nothing
  errors.ts         codes, statuses, the agent-facing error body
  params.ts         the hand-written parsers and the handler-side readers
  list.ts           the window parameters, the cursor, the list envelope
  path-template.ts  "{name}" matching for the dispatcher
  photo-url.ts      the one spelling of a photo link
  scope.ts          whether a token's scope covers an operation (#707)
  vocabulary.ts     the response shape and the name-or-id resolver (#708)
  collection-reads.ts  the read responses and their projections (#710)
  offer-reads.ts    the offer responses, their projections and the text vocabulary (#711)
  want-reads.ts     the want and checklist-gap responses and their projections (#712)
  trade-reads.ts    the trade, line and balance responses and their projections (#712)
  bid-reads.ts      the bid-recommendation response and its projections (#1168)
  auction-reads.ts  the watchlist, exposure and tracked-listing responses (#1036)
  purchase-reads.ts the purchase responses, the seller match and the close-name rule (#1390); a lot's copy (#2551)
  catalog-resolve.ts  the foreign-number parse, the key set and the verdict (#1037)
  size-reads.ts     the size figure grammar, the size source, the apply report (#1415)
  catalog-edits.ts  the "key: value" entries, the date bounds, the duplicate refusal (#1438); the batch caps (#2174, #2175)
  colnect-ids.ts    reading a Colnect item-ID, the answer, the refusal for one held (#1445); a batch's pairs (#2173)
  batch.ts          a batch's cap, its two item grammars, the per-item answer (#2173, #2174, #2175)
  translations.ts   the text kinds, the `kind.field.id` key, the language check, the answers (#1452)
  checklist-reads.ts  the checklist row, the order they are listed in, the refusals (#1512)
  catalog-prices.ts  naming an edition, the cell grammar, the grid's figures, the per-cell answer (#1540)
  missing-catalog-prices.ts  what counts as a missing price, the order it is told in, the page by stamps (#2110)
  issue-list-reads.ts  an Issues list row, held copies by condition, the narrowings a call needs (#2167)
  area-reads.ts     the area row, the tree order, the catalogue spelling, the refusals (#1539)
  auction-writes.ts the lot-line grammar, amounts, instants, tags, a written line read back (#1627, #1628)
  shipping-reads.ts carriers, options, supplies and uses as told; amounts, "supply: quantity", naming a supply or service (#1910)
  sale-reads.ts     the sale row and record, the buyer, a sold set's price (#1949)
  conversation-log-reads.ts  an entry a field per line, naming a sale, an entry read back (#2149); a file the same way, base64 (#2150)
  sale-attachment-reads.ts  a sale's file read back, a batch of files answered (#2198)
  proposal-reads.ts a proposal row and record, naming a proposal, an offer and a lot, the lots a buyer took (#2303); the post it was made from (#2608)
  facebook-post-reads.ts  naming a Facebook post, the post and its lots with the proposal each is in (#2608)
  contact-reads.ts  a contact row and record, the role words (#2610); the fields a write sends, the change note (#2611); a merge's moves and note, a delete's refusal (#2612)
  variant-tree.ts   what keeps a variant or a base stamp from being deleted, and the refusals (#2140, #2171)
  issue-tree.ts     an issue named in a sentence; the refusals for a move's prefix clash and an issue not empty (#2169, #2172)
  issue-formats.ts  `none`, an issue format named to write or to filter by, the filter parameter, the refusal for a word already answered to (#2445)
  openapi.ts        buildOpenApiDocument + validateOperations + parameterSchema
  mcp.ts            the MCP protocol: tool generation and JSON-RPC dispatch (#709)
  registry.ts       the operations array and the path lookup
  operations/
    vocabulary.ts   the vocabulary read and its registry entry (#708)   ← server-side
    reads-shared.ts the collection header, the labeller, the location tree (#710)  ← server-side
    search.ts       search_collection (#710)                            ← server-side
    catalog.ts      resolve_catalog_numbers (#1037)                     ← server-side
    records.ts      get_stamp / get_issue / get_copy (#710)             ← server-side
    holdings.ts     list_holdings / summarize_valuation (#710)          ← server-side
    offers.ts       the six offer verbs (#711)                          ← server-side
    wants.ts        the two want reads and the checklist gap (#712)     ← server-side
    trades.ts       the nine trade verbs (#712)                         ← server-side
    bids.ts         recommend_bid (#1168)                                ← server-side
    auctions.ts     the three auction reads (#1036)                      ← server-side
    purchases.ts    the eleven purchase operations (#1390)               ← server-side
    lot-copies.ts   a purchase lot's copies: add, correct, remove (#2551)  ← server-side
    sizes.ts        the seven stamp-size and preset operations (#1415)  ← server-side
    stamp-refs.ts   naming a stamp by id or number, reading its labels   ← server-side
    catalog-edits.ts  the five catalogue writes (#1438), update_stamps / create_issues (#2174, #2175)  ← server-side
    variant-tree.ts   move_stamp_variant / delete_stamp_variant (#2140), delete_stamp (#2171)  ← server-side
    issue-tree.ts     move_stamp_to_issue (#2169) / delete_issue (#2172)  ← server-side
    colnect-ids.ts  set_stamp_colnect_id (#1445), set_stamp_colnect_ids (#2173)  ← server-side
    translations.ts find_missing_translations / set_translations (#1452) ← server-side
    checklists.ts   the eight checklist operations (#1512)              ← server-side
    catalog-prices.ts  the editions, the price read, set and clear (#1540)  ← server-side
    missing-catalog-prices.ts  find_missing_catalogue_prices (#2110)     ← server-side
    issue-list.ts   list_issues (#2167, #2170)                          ← server-side
    areas.ts        the six area operations (#1539)                     ← server-side
    auction-writes.ts  the five auction writes and the outcome (#1627, #1628)  ← server-side
    shipping.ts     the fourteen carrier, option, supply and use operations (#1910)  ← server-side
    sales.ts        the two sale reads, the buyer, and selling an offer or a set (#1949)  ← server-side
    conversation-log.ts  the five conversation-log operations (#2149) and the two for files (#2150)  ← server-side
    sale-attachments.ts  a sale's files: list and add (#2198)  ← server-side
    proposals.ts    the three proposal reads and six writes (#2303), create_proposal_from_post (#2608)  ← server-side
    facebook-posts.ts  get_facebook_post, naming a post (#2608)        ← server-side
    contacts.ts     find_contacts / get_contact (#2610), create_contact / update_contact (#2611), preview_contact_merge / merge_contacts / delete_contact (#2612)  ← server-side
    issue-formats.ts  the issue-format dictionary: create, update, order (#2445)  ← server-side
    stamp-list.ts   list_stamps, the Stamps list read (#2445)           ← server-side
```

**`collection-reads.ts`, `offer-reads.ts`, `want-reads.ts`, `trade-reads.ts`, `bid-reads.ts`,
`auction-reads.ts`, `auction-writes.ts`, `purchase-reads.ts`, `sale-reads.ts`, `conversation-log-reads.ts`, `sale-attachment-reads.ts`, `proposal-reads.ts`, `facebook-post-reads.ts`, `contact-reads.ts`, `variant-tree.ts`, `issue-tree.ts`, `issue-formats.ts`, `shipping-reads.ts`, `size-reads.ts`, `catalog-edits.ts`, `colnect-ids.ts`, `batch.ts`, `translations.ts`, `checklist-reads.ts`, `catalog-prices.ts`, `missing-catalog-prices.ts`, `issue-list-reads.ts`, `area-reads.ts` and `catalog-resolve.ts` are on the pure side and are typed structurally** rather than against
`ItemListItem` and friends, which is the shape `src/lib/issue-stamp-match.ts` already reaches for and
for its stated reason — *so it unit-tests without Prisma*. An `import type` from a `server-only`
module would pass the purity walk (it is erased before it runs), and it is still not what this side
of the cut is for: the read models carry sixty fields apiece, and a projection naming them would stop
being readable as a statement of what an agent is told.

**Everything but `registry.ts` and `operations/` is pure and carries no `server-only`.** That is
load-bearing twice over:

- **`pnpm test:unit` forbids Prisma anywhere in its import graph**, and
  `tests/unit/unit-suite-purity.test.ts` walks the graph and names the chain when something breaks
  it. The machinery worth testing — the parsers, the list window, the path matcher, the document
  generator — is reachable from a test only because none of it reaches the registry.
  **So nothing in `tests/unit/` may import `registry.ts`**: it carries handlers, and a handler
  reaches Prisma. A real operation is exercised end to end by the integration suite. **That went
  from pending to live with #708** rather than with #710, which is what this line used to
  anticipate — `registry.ts` imports `operations/vocabulary.ts`, which carries `server-only`.
- **The import direction is one-way.** The registry imports operation modules; an operation module
  imports the types and the helpers beside it and **never** the registry. A registry importing
  handlers that import the registry back is exactly the `src/lib` cycle that typechecks, passes every
  test, and then throws `Cannot access 'X' before initialization` at module-init in the real app
  (#658, `platform.md`). Nothing warns.

## The conventions, and the constraint they all come from

**The agent's context window is the binding constraint here, not bandwidth.** Every convention below
follows from that, and each looks arbitrary without it.

- **Flat, short fields.** No nested trees, and no field a screen needs that a reader does not. A
  response shaped like the screen's payload is the most common way to spend an agent's context on
  nothing.
- **A hard default limit with a cursor on every list.** `DEFAULT_LIST_LIMIT` is 25 and
  `MAX_LIST_LIMIT` is 100, and the cap is **hard**: a request above it is refused rather than
  clamped. Clamping would hand back fewer rows than asked for with nothing saying so, which is the
  same failure `total` exists to prevent one level down. An operation whose rows are short may state
  a larger cap of its own as `result.maxLimit` and hand the same figure to `parseListWindow`; the
  route, the OpenAPI document and the MCP tool then declare `limit` from `listParameters(maxLimit)`,
  so the parameter an agent reads and the check it meets cannot differ. `list_issues` is the one
  (200, #2170).
- **Every list response states the full `total`.** This is the convention that is not obvious and it
  is the important one. An agent handed twenty-five rows and no total cannot tell a page from the
  whole collection, so it answers confidently about a slice. Build the envelope with `listResponse`,
  and pass the **match count**, never `items.length` — a response derived from its own page always
  claims to be complete.
- **The cursor is the next offset as a decimal string**, which is this project's existing spelling
  (`wants.ts`, `sales.ts`, `items.ts` and nine others), so the domain layer's own paging drops
  straight in. It is opaque to the agent by contract: the parameter's own sentence says to send back
  what the last response gave, which leaves it free to become something else without a version bump.
- **Photos are URLs, never bytes** — `agentPhotoUrl`, once, so #710 and #711 cannot arrive at two
  spellings. The link is the app's existing photo route, which takes the same bearer token, so the
  agent's own credential opens it.
- **An error carries a stable code, one English sentence saying what to do next, and the accepted
  values where a value was rejected against a closed set.** Throw an `ApiError` from `errors.ts`; the
  dispatcher renders it. Anything else thrown out of a handler becomes a bare `internal_error` and
  its message is deliberately **not** relayed — an internal message is written for a maintainer, and
  putting it in front of an agent spends context on a sentence it cannot act on.

**And an undeclared query parameter is rejected rather than ignored**, with the declared names in
`accepted`. It is the same argument one level up: an agent that guessed `filter=` and was silently
ignored receives a plausible answer to a question it did not ask.

## Authentication

**Token only, and no collection id anywhere.** `resolveAgentApiCaller` in `src/lib/route-auth.ts`
verifies the `Authorization: Bearer stmpa_…` header and derives the collection **from** the token —
an Assistant token is pinned to exactly one collection (#253), so an id in the path could only ever
be right or wrong, never useful.

**That sibling is a consequence of the no-id rule rather than a decision of its own, and #706's own
issue body does not state it.** `resolveCollectionOwner` is handed a collection and asks whether the
credential covers it, which is what a screen route wants because it knows its collection from the
URL. **With no id in the path there is nothing to hand it**, so the same reasoning one step on
produces a function that runs the comparison the other way round. **Every issue in this track
inherits it** — #707 hangs scope enforcement on it, and #708 through #712 reach their collection
through it and through nothing else. An operation never takes a `collectionId` parameter; it reads
`context.collectionId`.

**A Better Auth session is not accepted here, and that is what makes the decision sound**: a session
covers every collection its user owns, so a session caller would have no way to say which collection
it meant and the id would have to come back into the path. A browser that wants this surface mints a
token like any other agent.

`resolveCollectionOwner` is untouched and the screen routes go on accepting both. *(Since #2742 it also checks a session's ownership of the collection itself, and since #2743 it refuses a `read` token on a request that writes, so a token's scope means the same on every surface that takes it.)*

### `/api/mcp` takes a second credential: the connector's sign-in (#2715)

**claude.ai adds a remote MCP server by address alone and signs in through OAuth, so the app is its
own OAuth 2.1 authorization server** ([ADR-0084](../decisions/0084-oauth-authorization-server-for-the-mcp-connector.md)
— read it before touching any of this). The paragraphs above still describe `/api/v1` exactly:
*token only* there, and `resolveAgentApiCaller` is untouched. What changed is the MCP route alone.

- **`resolveMcpCaller` (`route-auth.ts`) is the MCP route's resolver.** An Assistant token, or an
  access token (`stmpoa_…`) a connected app was issued; the prefixes keep the two lookups apart. Both
  verify to `{ ownerId, scope, reach }` (#2728; `{ ownerId, collectionId, scope }` until then), so
  **no operation knows which arrived** and `assertAgentApiScope` is still the one scope check. It also says whether a credential was *missing*
  or *refused*, because the `401` differs: both carry `resource_metadata`, a refused one adds
  `error="invalid_token"`.
- **`/api/v1` does not take the OAuth token, on purpose** — it was issued for one resource. A test
  holds it (`oauth-connector.test.ts`, *is not a credential for /api/v1*); do not "tidy" the two
  resolvers into one.
- **A grant is one app, one account, one scope, and the collections the collector chose** on
  `/oauth/authorize` — *all collections*, including ones made later, or a selection (#2728; exactly
  one collection until then). A call acts as the account that allowed it, on the collections that
  account **still owns** among those — read on every call (`reachableCollections`), which is what
  makes a later collection reachable and *Change access* in Settings effective without reconnecting.
  → *Which collection a call acts on*, below.
- **The split is the track's own**: every rule in the pure `src/lib/oauth-rules.ts`
  (`tests/unit/oauth-rules.test.ts`), the rows in `oauth-server.ts`, the request and response in
  `oauth-http.ts` and the routes — `/.well-known/oauth-protected-resource[/api/mcp]`,
  `/.well-known/oauth-authorization-server`, `/api/oauth/{register,token,revoke}`.
  `tests/integration/oauth-connector.test.ts` drives the flow end to end over the route handlers.
- **`src/app/.well-known/` is a dot-directory, and a `**` glob does not descend into one.** Both
  `tsconfig.json` and `tsconfig.typecheck.json` name it in `include`; a new file there that is not
  matched is not type-checked by `pnpm typecheck`.
- **The integration suite has no session**, so the consent *page* and its server action
  (`actions/oauth.ts`) are not driven: the test's `consent()` runs the same check and the same
  `createAuthorizationCode` with the account id a session would have supplied. Keep both thin.
- **The instance's address is `BETTER_AUTH_URL`**, falling back to the request's origin
  (`oauthBaseUrl`). CI sets it, a local run does not, and the tests derive the address the same way
  rather than writing one down.

### Which collection a call acts on (#2728)

**The no-id rule above is narrowed on `/api/mcp`, not dropped — and `/api/v1` keeps it whole.** A
connected app's grant may reach several collections or all of the account's, so on that one surface
the credential no longer settles the collection alone. What it still settles is the **set**:

- **`McpReach`** (`agent-api/mcp.ts`) is `{ all, collections }` — what the credential reaches now. An
  Assistant token's is `pinnedReach(itsCollection)`; a grant's is what `verifyOAuthAccessToken` read.
- **Every collection tool gains an optional `collection` argument**, and **`list_collections`** says
  what it may name. `resolveReachCollection` matches the value as an id, then a slug, then a name
  without regard to case, **inside the reach and nowhere else** — an id from outside it is refused
  with the same sentence as a misspelt one, so the argument can choose but never authorise. Absent,
  it is the one reachable collection; with several it is required and the refusal carries their
  names in `accepted`; a name two share is refused with their ids, as a vocabulary name is (#708).
- **It is the wrapper's argument, not an operation's parameter.** `OPERATIONS` is also `/api/v1`'s
  contract, where a token is one collection. So `operationTool` adds the property, `callOperationTool`
  takes it out before `parseParameters` sees the arguments, and a handler still reads
  `context.collectionId` and nothing else. `buildToolList` throws for an operation that declares a
  parameter named `collection` or is itself named `list_collections`.
- **`list_collections` is the one tool not generated from an operation**, because it is about the
  connection and has no REST counterpart; `buildToolList` is still exactly the registry and
  `buildCallerToolList` appends it. A test that compares `tools/list` with `OPERATIONS` adds the one
  name.
- **An operation about the instance says so with `instance: true`** (the administrator's three,
  #2720): no `collection` argument, called without choosing one, handed `collectionId: ""` — so such
  a handler must not read it.
- **The order is scope, then collection, then parameters**: a `read` credential on a writing tool
  hears about its scope and nothing else.
- **The instructions say all of this to the model** (`MCP_INSTRUCTIONS`): one collection per call,
  `list_collections`, and that an id or a name means something in its own collection only.

### A token's scope, and where it is checked

**A token carries a scope, and the operation carries `writes`; the two meet in one place** (#707).
`AssistantToken` gained `scope` (`read` / `read_write`) and `kind` (`extension` / `agent`).
`resolveAgentApiCaller` derives the scope from the credential exactly as it derives the collection,
and `assertAgentApiScope` beside it refuses a `read` token on an operation that declares
`writes: true`. **The dispatcher calls it after the operation is resolved and before a parameter is
parsed** — after, because the answer depends on which operation was picked; before, because there is
no point validating parameters for a call that will not be made.

**The decision is on the pure side and the enforcement point is not, and both halves are
deliberate.** `agent-api/scope.ts` holds `assertOperationScope`, a function of a scope and a
`writes` declaration, so `pnpm test:unit` can hold it; `route-auth.ts` holds the one-line function
the dispatcher calls, because that is where the collection pinning already lives and because
authorization here is server-side and never in a caller. The vocabulary itself is one level further
out again, in the pure `src/lib/assistant-token-scope.ts` — Settings → Assistant & API is a `"use client"`
panel and `api-tokens.ts` carries `server-only`, so a constant both halves read belongs in a module
neither owns (`platform.md`).

**The refusal is the error convention of this surface**: `forbidden`, 403, one English sentence
naming the operation and the scope that would have worked, and `accepted` carrying both scopes. An
agent cannot widen its own token; what the sentence buys is that it stops retrying and can say which
scope the collector has to grant.

**Two things about `writes` that are worth stating rather than inferring.** It is read here and
nowhere else, so an operation does not check its own scope — one that forgot to would be a defect
with nothing to see it, which is the same argument as declaring it honestly above. And the check
reads `writes` and **nothing** else: a verb in an operation's name buys no protection at all.

**And `kind` is a label, never a permission.** It says what a token was minted for so that the
collector can tell one row of the Settings list from another; what a token may do is `scope` and
only `scope`. Do not grow a check on it.

**#711 made the criterion real, and the three premises it had before are worth keeping.** #707's
*Done when* says a `read` token is refused on any writing operation and accepted on every reading
one. For four issues there was nothing to refuse it on, and the premise was restated three times
without the conclusion moving: *the registry is empty until #710*; then *#708 filled the registry and
the conclusion is untouched, because its one operation declares `writes: false`*; then *#710 filled
the registry properly — seven operations — and the conclusion is untouched a second time, because
every one of them declares `writes: false`*. All three are quoted rather than deleted, because each
was true when it was written and will go on arriving in anything copied from it. **The point they
were carrying is the one that survives**: what the criterion waited for was a *writing* operation and
not a populated registry.

`draft_offer`, `set_offer_price` and `set_offer_text` declare `writes: true`, so
`tests/integration/agent-api-offers.test.ts` refuses a real `read` token on each of them through the
real dispatcher, and through the MCP wrapper besides. **That test is owed to #707 and #709 rather
than to #711** and says so in its own header, because it is the first end-to-end proof that scope
enforcement works on the wire. #712's five writing verbs are refused the same way in
`tests/integration/agent-api-trades.test.ts`.

**One assertion in #711's file had to be loosened by #712, and the reason is worth carrying.** It
read `deepEqual(writing.sort(), ["draft_offer", "set_offer_price", "set_offer_text"])` under the
label *the writing operations #711 added* — a sentence about one issue, asked as a question about
the **whole registry**, so the next issue to declare a write turned it red in a file that has
nothing to do with it. It now asks that #711's three still declare `writes: true` **and** that
#711's three reads still do not, which is the direction an accident would actually go: a read
quietly gaining `writes: true` refuses a `read` token that should have worked. **An exact list over
`OPERATIONS` belongs only where the subject is the registry**, which is
*What is deliberately absent* below.

**The fixture tests stay, and that is unchanged rather than left over.**
`tests/unit/agent-api-scope.test.ts` exercises both directions over fixture operations because
`tests/unit/` may not import `registry.ts` at all, and
`tests/integration/agent-api-auth.test.ts` keeps its fixtures because its own question — that a scope
read off a real hashed row reaches `assertAgentApiScope` — is answerable without a collection's worth
of fixture data behind it.

**Existing tokens are `read_write` + `extension`, and the migration is what makes that true.** They
are extension tokens doing extension work and narrowing them would break a working install, so
`20260911000000_assistant_token_scope_and_kind` adds both columns with those values as SQL defaults
— which backfills every existing row — and then **drops the defaults**. That second statement is the
point: with no default the generated client makes both fields required, so every mint has to state a
scope rather than arrive at the widest one by omission. Registration (#252) states `extension` +
`read_write` explicitly, because the extension connecting itself has nobody to ask.

**Per-area scopes (`offers:write`, `trades:write`, …) are out of scope and a second token model is
not wanted.** One model, one Settings screen: `read` / `read_write` widens into per-area scopes later
without either. If a real need appears, that is the shape to reach for.

## The collection's vocabulary, and names instead of cuids

**This is the thing most likely to decide whether the surface works in practice** (#708), and it is
an issue rather than a footnote in each operation for that reason. Almost everything an agent wants
to say about a stamp is a per-collection, user-configurable value — a condition, a format, an area,
a location — and every one of them is cuid-keyed. An agent will never guess a cuid.

**One call, held for the session.** `GET /api/v1/vocabulary` (`get_collection_vocabulary`) returns
the whole configurable vocabulary in one object. The agent fetches it once at the start of a session
and keeps it, which is why **the shape matters more than the endpoint does**: every field is paid for
in the agent's context on every later turn, not once on the wire.

**A condition also carries its catalogue `symbol`** (#1739), omitted where none is set on `label`'s
rule. It is reported and never matched: the resolver's aliases stay name, abbreviation and label, so
an agent sends `MNH` back and never `**`.

**Names are accepted wherever a name is unambiguous.** An operation taking a condition takes `"MNH"`
as readily as its id. `resolveVocabularyValue` in the pure `agent-api/vocabulary.ts` is the one
spelling of that rule, and it has exactly three branches:

- an **id** is taken as an id;
- a **name, abbreviation or label** that matches exactly one row resolves, case- and
  whitespace-insensitively — the abbreviation matters as much as the name, because an agent reading a
  listing meets `MNH` far more often than `Mint Never Hinged`;
- an **ambiguous** name is refused and the id is required. Nothing stops a collector naming two areas
  `Poland`, and guessing would file a copy under the wrong one silently — the one failure here that
  is both invisible and expensive.

**The two refusals hand back different lists, and that is the point rather than an inconsistency.**
`unknownVocabularyValue` returns the accepted **names**, so the agent can pick. `ambiguousVocabularyValue`
returns the matching **ids**, because handing the names back would hand the ambiguity back with them
and the agent would retry the same string for ever. Both are in the shared `errors.ts` for the reason
#706 gives about `accepted`: one convention, not eight spellings. The name list is capped at
`MAX_ACCEPTED_VALUES` (40) and past it the sentence points at this operation — an area list runs to
hundreds of rows and an error an agent may hit repeatedly must not paste all of them.

### The nine it names are not nine of the same thing

**#708's *Done when* cannot be satisfied against the tree, and a later reader should know that rather
than re-derive it.** It says *one call returns every vocabulary an operation in #710, #711 or #712 can
take as input* — and none of those exists, so what the endpoint ships was derived from those three
issue bodies. The derivation is in the pull request that landed this; **if a vocabulary turns out to
be missing when one of them is built, adding a key is not a break** — `/api/v1` only ever grows.

The issue names *conditions, formats, subtypes, certificate statuses, areas, catalogs and vendors,
locations, currencies*. Measured against the schema they fall into several kinds, and the response is
shaped per kind rather than flattened into one:

| kind | which | shape |
| --- | --- | --- |
| flat, per-collection, cuid | conditions, formats, certificate statuses, subtypes, catalog vendors | `{id, name, abbreviation?, label?}` |
| flat, plus one locked fact | platforms | the same, plus the `currency` an offer there is locked to |
| flat, and **people** | exchange partners (#712) | `{id, name}` and nothing else — see below |
| **trees** | areas, locations | the same, plus `parentId` and `assignable` |
| hangs off a vendor | catalogs | the same, plus `vendorId` and `currency` |
| **not this kind of thing at all** | currencies | not returned — see below |

**The trees are returned flat, carrying `parentId`.** An agent that wants the tree rebuilds it in
three lines, and nesting would repeat every parent's fields down every branch — which is exactly what
the context-window constraint forbids. So *one call* survived intact; what did not is *one flat shape
for all nine*.

**Currencies are deliberately absent, and #708's own premise is the argument.** That premise is *all
of them are cuid-keyed, and an agent will never guess a cuid* — true of the eight above and false of
`"EUR"`. Currencies are a module-level constant in `src/lib/currencies.ts`: app-wide, not
per-collection, not configurable, and already known to any model. What the agent actually needs is
the denomination of a figure it reads, and that is the `baseCurrency` scalar on the response.

**The second half of that argument was retired by #712 and is quoted rather than deleted**, because
it was true when written and will go on arriving in anything copied from it: *And no operation in
the three takes one as input: an offer's currency is inherited and locked from
`Contact.platformCurrency` (#196), so drafting an offer names a platform, never a currency.* The
offer half still holds. What does not is *no operation takes one*: #712's `create_trade` takes an
optional `currency`, and it defaults to the collection's own base currency exactly as the
collector's form defaults it.

**The sharper correction is not that it became false but that the justification never covered #712
at all.** The sentence says *the three* — #710, #711 and #712 — and supports it with a fact about
**offers alone**, so it was a prediction about an unimplemented issue written in the present tense
as a fact. `Trade.currency` is a real column, and its schema comment says what it is: *the currency
the partner's figures are expressed in (#638)*. Nothing inherits it from a platform, because **a
trade has no platform** — the inheritance that made the claim true of an offer has no counterpart on
the other side of the scope it was asserted over.

**And the sentence two lines below it has the identical shape, so #712 settles it too:**
*Catalog editions are absent for the same kind of reason — an edition is a year on a book, and
nothing in #710, #711 or #712 takes one.* **That one holds.** None of #712's twelve operations takes
a catalog edition as input: an edition is chosen by the valuation rule from the stamp's area and the
collection's own catalogue configuration, and every figure this surface states — a copy's, a want's
range, a trade line's — arrives already read in whatever edition that rule picked. Left as written.

**That does not reopen #708's decision, and reading it as a case for a currency vocabulary would be
the mistake.** What #708 settled is that currencies need no *vocabulary read* — they are not
cuid-keyed, so there is nothing to resolve. A small closed set is expressed as a `values` list on
the parameter, which is the mechanism #706 already provides, and `create_trade` uses
`COMMON_CURRENCIES` there. The premise's factual half moved; its conclusion did not.

**Catalog editions are absent for the same kind of reason** — an edition is a year on a book, and
nothing in #710, #711 or #712 takes one.

**Platforms are included, and they are the one vocabulary derived from #711's body rather than from
#708's list of nine** — marked as such in the type, so whoever implements #711 can contradict it.
**#711 did not contradict it, and that is worth recording rather than leaving to be inferred**: three
of its six operations take a platform (`find_unlisted_copies` requires one, `list_offers` takes one
optionally, `draft_offer` requires one), each resolving it through `resolveVocabularyValue` against
this very key. The derivation was right.
#708's Context names nine and platforms is not among them; **the binding statement is the *Done
when***, and #711's *draft an offer* cannot be called without naming a platform, because an offer's
currency is inherited and locked from `Platform.platformCurrency` (a `Contact` field until #1955) (#196). That is the same test that
admitted areas, conditions, locations, formats, certificate statuses and catalog vendors, and the
same test that kept currencies out — so applying it to six and refusing it for a seventh was the
inconsistency, not the inclusion.

**It is the reason there is no currency vocabulary rather than an exception to it.** Where an agent
might have thought it was choosing a currency, it is choosing a platform.

**A platform is a `Platform` (#1955; ADR-0071), projected to `{id, name, currency}`, and the
projection is load-bearing.** Until #1955 it was a `Contact` with `platform: true`, sharing a table
with buyers, sellers and exchange partners and their `email`, `phone`, `fullName` and `notes`; it is
now a table of its own, which still carries the collector's private `notes` and every listing
setting. **Three guards, and the mapper is the one that holds** — measured rather than assumed when
it was a contact: the `where` decides whose rows, the `select` which columns leave the database, and
the mapper what reaches the agent. Dropping the filter *and* adding `email` to the `select` still
leaked nothing, because the mapper names its fields instead of spreading the row. The other two are
depth behind it, so do not replace the mapper with a spread.

**Every platform is listed, a switched-off one marked `enabled: false`** (#1955). A platform the
collector has switched off is offered in no screen's picker for a new record, but everything recorded
on it still names it — so a read filtering by it must resolve its name, and the vocabulary keeps it.
The key is absent on a platform that is on, as `label` is absent where it says nothing. The write
operations accept it too: the API is not a picker, and recording a past sale on a retired platform is
an ordinary thing to ask. Platforms kept the ids and names their contacts had, so nothing an agent
held across the move broke, and an added optional key is not a version (ADR-0050).

**The Facebook platform alone also carries `facebookGroups`** (#1663): its groups in use, as
`{id, name}` entries, because `draft_offer` cannot make an auction there without naming one. The key
is absent on every other platform, so they pay nothing for it, and it goes through the same mapper.

**Exchange partners joined on the same test, and the projection matters more there than it does for
a platform** (#712). A platform is a marketplace; an exchange partner is a **person**, and the row
carrying one is the same row that carries their email, their telephone number and the collector's
private notes about them. Two fields leave the query — `{id, name}` — and two reach the agent, and
the paragraph above is the rule being followed rather than a second one: **do not replace that
mapper with a spread.** `tests/integration/agent-api-trades.test.ts` asks the wire rather than the
query, searching a real vocabulary response for a real partner's email, telephone and note.

**The reason they are here at all is that the alternative was worse.** `create_trade` needs a
partner, and `createTrade` will find-or-create a contact from a typed name exactly as a purchase's
supplier does — right for a person filling in a form, and *writing to the vocabulary* for this
surface. So the agent resolves somebody the collection already knows, or is refused with the names
that would have worked; the integration suite checks the contact count across that refusal, because
a partner quietly created on the way is the failure that would look like success.

**Writing to the vocabulary is out of scope for the whole surface.** An agent works within the
collector's configured terms; changing them is a settings decision and stays in the UI. There is no
operation for it, which is the same *absence, not a flag* the section below is about.

### `label`, and what it is for

Vocabulary comes back **in the collection's own terms**: `name` is the canonical value the collector
configured and is what an agent sends back. `label` is what the collection actually *displays* for
that row where it differs — the `defaultLanguage` translation where one exists, falling back for an
area to its `titleName`, which is genuinely a different string (internal `Second Republic` against
public `Poland`, #210).

**It is omitted when absent or identical to `name`**, which is the common case by a wide margin. A
`label` echoing every `name` would double every vocabulary to say nothing, and this response is held
for a whole session.

**One reading of #708 here was left to its author.** The issue says *the translated label beside the
canonical name where one exists*, and the obvious implementation would be dead code: the `name`
columns **are** the default-language value, and the schema says the default language is excluded from
the per-language inputs, so a translation row *for* `defaultLanguage` should not exist. What is
implemented is the reading that is correct either way and costs nothing when there is nothing.

## Reading the collection

**Six operations, answering the first of the workflows** (#710): *what do I have, in
what condition, where does it sit, what is it worth, what is missing*. All six are `read` scope and
none of them writes.

| operation | what it is for |
| --- | --- |
| `search_collection` | one piece of text in, ids out — the only operation that takes no id |
| `get_stamp` / `get_issue` / `get_copy` | one record in full, as one call |
| `list_holdings` | what is held, scoped to a series, stamp, area, year, location or grade |
| `summarize_valuation` | what that same scope is worth, four ways |

**Everything here is `src/lib/` exposed rather than reinvented, and that is the rule to keep.**
`search_collection` is `searchCollection` — the browser extension's *have I got this?* window
(#529), which deliberately runs three searches rather than one because the three lists a collector
reads already disagree about what a query means. The three records read through the **list's own**
enrichment, `getStampListItem` / `getIssueListItem` / `listItemsPaginated`, which is what the detail
*pages* already do (`inventory-lists.md`) so that a record cannot read one way to an agent and
another on the screen beside it. The holdings pair is `listItemsPaginated` + `countItems` +
`getHoldingsValuation`, which already narrow through one private `buildItemWhere`. **If you find
yourself writing domain logic in an operation, stop** — it exists somewhere, or it is a decision
that needs an issue.

**A piece states no condition** (#2383; [ADR-0079](../decisions/0079-piece-has-no-condition.md)). A
copy carrying several stamps, or one on a format of kind on cover or on piece, has none: `condition` is
**absent** on its holdings row, its `get_copy` record, its `search_collection` hit, its unlisted-copy
row and its give line (the compact convention — absent, never an invented value), and `byCondition`
counts no piece, so its figures need not add up to the match when the scope holds covers. Nor does a
piece count towards any stamp's `copies`. There is no write that sets a copy's condition on this
surface; the domain's refusal (`ConditionRequiredError`, a loose stamp left without one) is what any
future write meets, and one given to a piece is dropped, never stored.

### The five verbs became six, and the fifth moved

#710 named its five verbs *a starting set to refine during implementation*. What changed is one
thing, and the reasoning is the part worth keeping rather than the count.

**There is no *where is this copy* operation.** Every holdings row states its own `location` — the
full filing path — and its `locationRef`, so *where is it* is answered by the row without a second
call, and the other half of that bullet (*what is in this drawer*) is the `location` scope on
`list_holdings`. A verb of its own would have been a third way of asking one question. **This is
what makes the issue's own *Done when* reachable**: *what do I hold from this issue, in what
condition, and where is it* is one call, and
`tests/integration/agent-api-collection-reads.test.ts` makes it and reads the answer out rather than
asserting that it could.

**And *one thing in full* is three operations rather than one `get_thing(kind, id)`.** The *three*
in *"as one call rather than three"* is the calls it takes to assemble one record — the stamp, then
its prices, then its copies — not the three kinds. A discriminated resource verb would be the wide
parameter surface the first decision rules out, and an agent that got an id out of
`search_collection` already knows which kind it holds.

### Six named scopes, and why the list stops there

`list_holdings` and `summarize_valuation` share one scope — `issue_id`, `stamp_id`, `area`, `year`,
`location`, `condition` — declared once, ANDed, and every one of them something a collector would
say out loud. The Copies list's other two dozen filters are deliberately absent: an agent resolves a
wide parameter surface by guessing, and each knob is one more thing to guess wrong.

**They share the scope *in one function*, and that is not tidiness.** `countItems`'s own comment says
a count that disagrees with the rows under it is worse than no count; the two operations resolving
the same parameters twice, in two files, is how that guarantee is lost one refactor later.

**A scope that names nothing is a refusal, never an empty answer.** An agent handed `[]` cannot tell
*you hold none of these* from *that id was wrong*, and only the second is a mistake it can fix. So an
`issue_id` or `stamp_id` matching nothing is `not_found` naming `search_collection`, a bad area,
location or condition is #708's own refusal carrying the accepted names — and a **real** series that
happens to hold nothing is an ordinary empty list. All three states are distinguishable, which is the
whole point.

**Vocabulary values resolve against `readCollectionVocabulary`**, the very endpoint the agent took
the names from, rather than against a narrower query. A name the agent was told to send being
refused is the failure that would be, and one dictionary row spelled in two places is how it
happens.

### What a row says, and what it deliberately does not

The projections are pure, in `agent-api/collection-reads.ts`, structurally typed so `pnpm test:unit`
holds them — `issue-stamp-match.ts`'s precedent, and for its reason. Four decisions live there:

- **`null` and `""` are dropped; `0` and `false` are kept.** `copies: 0` is the answer *not held*
  (#348) and `forSale: false` is a disposition the collector set.
- **A null certificate and a null format are absent, never spelled.** A null certificate *is* "no
  certificate" (ADR-0006 §2) and a null format *is* the single (ADR-0020); neither has a dictionary
  row, so naming one would hand the agent a vocabulary value it could not find in
  `get_collection_vocabulary` and could not send back. The result description says so instead.
- **A stamp's two copy counts are never summed** (#348/#528) — copies of this stamp exactly, and
  copies under its variants.
- **A holdings row is leaner than a record.** A list is read twenty-five rows at a time and every
  field is paid for on each of them; the rest is one `get_copy` away.
- **`get_issue` states the issue's catalogue value and each checklist's total, apart** (#2661).
  `catalogValue` is `IssueListItem.priceTotal` (#2659) — the `requiredCount` union, each stamp once,
  by the same `include_specialised` switch — present with one checklist too, so an agent reads one
  field whatever the count; each checklist's `catalogTotal` is unchanged beside it. It carries the
  row's two markers and not the counts behind them: `approximate` is the `~` (an umbrella priced from
  its lowest variant, #238, or a format derived from the single, #343), `olderEdition` the
  older-edition warning. Until #2661 the projection said *per checklist, never over the union*,
  which was #531's position before #2659 reversed it.

### Two conventions this issue had to extend

**`byCondition` counts the whole match, not the page.** `total` tells an agent it was trimmed and
still leaves it nothing to say about the ninety rows it did not get, so `list_holdings` carries a
condition breakdown over the whole matched set — `countItemsByCondition`, added beside `countItems`
and through the same three calls, so it narrows over exactly the `where` the rows came from. It is
what lets *what do I hold and in what condition* be one call over an area as well as over an issue.

**A search states that it may be trimmed rather than stating a total.** The three searches behind
`search_collection` take a fixed number of rows and count none of the rest, so
`stampsMayBeTrimmed` / `issuesMayBeTrimmed` / `copiesMayBeTrimmed` say *this group came back full*
rather than a total nothing measured. Counting the matches would mean changing all three searches,
which is the reinvention #710 says not to do; claiming a definite *there are more* would be a fact
nothing here took.

### The valuation reads over a wider set than the holdings list

`summarize_valuation` states five totals — catalogue, market, cost, opening value, write-off — and
**every one of them travels with the counts saying how much of the collection is behind it**
(`valuation.md`): a figure built from a tenth of the copies must never read as the collection's
worth. `openingValue` joined in #1324: copies from an opening balance carry a cost basis nobody
paid, so it is a group of its own and never inside `cost`.

**It covers the held copies *and* the ones in the same scope that are gone**, because
`getHoldingsValuation` lifts the disposal exclusion on purpose (#396) so it can state a write-off.
`list_holdings` shows the held ones only, so its `total` and `catalogue.pricedCount` are **not meant
to agree** — stated here and in the operation's own result description, because a later reader who
finds them disagreeing will otherwise "fix" it.

### Two things outside `agent-api/` that #710 moved

Both are one spelling being shared rather than a second one being written, and both are worth
knowing before something is "simplified" back:

- **`makeCatalogLabeller` is exported from `collection-search.ts`.** A stamp reading `Mi·PL 200` in
  the window a collector opens at an auction and `Mi 200` to an agent would be two spellings of one
  catalog identity (#66/#377).
- **`formatIssueCatalogNumber` moved to `src/lib/catalog-range.ts`**, with
  `src/app/stamp-display.ts` re-exporting it, so `src/lib` can state an issue's declared range
  without reaching into `src/app`. It shortens the numeric end — `100–104` renders `100–04`, exactly
  as `1298–302` does on screen — which is the app's own rule and not a defect to correct.

## What needs attention (#2982)

**The owner approved the MCP coverage analysis's first batch on 2026-12-11** ("let's do the
coverage"); its third item was the reads that answer *what needs me*: the notification bell, profit
and loss, the Completeness screen, and where a sale's follow-up stands. They were the largest gap
between what the collector looks at every morning and what an assistant could be asked.

**Each is its screen's one function, projected — not a figure rebuilt.** `getActionItems` already
decides what is waiting, how severe it is and where it is acted on; `getProfitAndLoss` already
decides which copies a figure can count and why it leaves the others out; `getCompletenessReport`
already counts through the variant tree. A second rule in an operation would be the defect the
whole surface guards against (*Reading the collection*): the agent and the screen would disagree
about the same morning. The projections name their fields so a field later added to a screen's
payload — the panel's `collapsed`, a row's `key` — does not become contract by accident.

**Profit and loss keeps its coverage on every figure.** A profit over half the copies read as the
whole is the mistake `valuation.md` exists to prevent, so `copies`, `counted` and `leftOut` (by
reason, zeros dropped to keep the answer readable) travel with every total, period and marketplace.
The write-off stays its own figure and `result` is null only when nothing could be counted — the
screen's rules, stated.

**What the screen forgives, the agent is refused.** The area-and-year rail reads a year it cannot
parse as *every year*, and the profit and loss screen drops a malformed end — right for an address
someone edited by hand, wrong for an agent, whose typo would come back as a confident answer about
the whole collection. So `year` must be a year, `none`, a decade or a span, and a day must be a
calendar day, and `from` after `to` is refused rather than swapped.

**The sale's follow-up is `get_sale`'s, not a fourth tool.** It is a fact about one sale, and
`get_sale` is where an agent reads one; a separate tool would be a second place to keep in step.
The copy-choice link is stated as a **state** — confirmed, then locked, then expired, else open,
because confirming locks and either outranks a passed expiry — plus `choiceOpen`, the buyer page's
own `isSaleChoiceOpen`, so a packed sale is never reported as still taking picks. **The address is
never given**: it is the buyer's credential, and handing it to an agent would hand it the means to
reach the buyer, which #712 keeps out of this surface. `SaleFollowUpInput` has no field for it, so
it cannot be projected by mistake, and the integration test looks for the token in the raw answer.

## Resolving a number an agent was handed

**One operation, and it is a step rather than a workflow** (#1037). `resolve_catalog_numbers` is
`read` scope and writes nothing.

| operation | writes | what it is for |
| --- | --- | --- |
| `resolve_catalog_numbers` | no | foreign catalog strings in, one stamp identity **and a verdict** each out |

**The hard part already existed and the issue says so.** `src/lib/catalog-number.ts` was built for
this exact problem on the search side (#104/#146/#435): `normalizeCatalogKey` folds spacing and
punctuation, `catalogMatchKey` builds the comparison key from vendor abbreviation + area prefix +
number, `catalogNumberRuns` is the recall net that survives `BL30 B4` against `304`. So this
operation **adds no second matching rule** — it exposes the one that works, which is the rule #710
and #711 state about their own domains.

### What it adds is an answer about confidence

A person typing into a search box sees the results and picks, so recall may be generous and
**containment is the right comparison**: `catalogKeyMatches` finds `"200"` inside `"mipl2000"` on
purpose, and the person ignores the rows they did not mean. An agent cannot ignore anything. So the
resolver compares **the same keys by equality**, and answers one of four things:

- **`resolved`** — exactly one stamp, with `matchedNumber` saying which of its own numbers answered;
- **`ambiguous`** — several, all returned with their numbers, name, series and area, and *none
  picked*;
- **`unknown_vendor`** — the string names a catalogue this collection does not keep;
- **`no_match`** — the number is simply not held here.

**The third and fourth are the issue's reason for existing.** `Fi 456` where no Fischer vendor is
configured is a different fact from a number that is not held: the first is fixed by naming a
catalogue the collection does have, the second by buying the stamp, and an agent that conflates them
files a wrong report every morning.

**An `unknown_vendor` entry is never looked up at all**, which is the sharp end of that. An agent
that wrote `Fi 456` said *Fischer*, so answering it with a `Mi 456` that happens to exist would be
the mistake that is both invisible and expensive — it looks exactly like a right answer. The row
carries `vendorToken` and `acceptedVendors` instead, which is `errors.ts`'s `accepted` convention
carried **in the row** rather than thrown: one unresolvable entry must not refuse the other
nineteen.

### The three things the parse must not do

Each is a guard rather than a nicety, and each is measured by the unit suite:

- **A prefix the collection uses is never dropped.** `Mi·SP 1` and `Mi·PL 1` are two stamps
  (#66/#377), so the bare-number fallback that lets `Michel 123a` — `chel123a` once `mi` is off the
  front — reach the same stamp as `Mi 123a` is **switched off** when the letters being dropped are a
  prefix this collection actually configures. The prefix set is the area tree's *and* the issues'
  overrides, both levels, because both are catalog identity.
- **A prefix is never read as a catalogue's name.** `PL 200` names no vendor, so the same set is
  consulted a second time before a leading word is called an unknown catalogue — and that includes
  the **first word of a prefix of several** the string goes on to spell (#2658): `DR D12` and
  `DR D 12` under a `DR D` prefix used to answer `unknown_vendor` for `DR`, because only whole
  prefixes were in the set. `DR 12` still reads `DR` as a catalogue's name.
- **A leading word is read conservatively.** `leadingCatalogueWord` refuses a word with nothing after
  it (`VIII` is a whole catalog number, #383), a word carrying anything but letters (`BL30`,
  `Ark. 103`), a word longer than twelve letters, and a word the collection uses as a prefix. It is
  written to be wrong in the cheap direction: a word it misses costs a `no_match` where an
  `unknown_vendor` would have helped more, and a word it invents blocks a resolution that worked.

### `stripCatalogVendor` was lifted, not copied

`parseCatalogSearch` did the vendor strip inline and then dropped whatever led the remainder — right
for a search box, and it throws away the area prefix a resolver needs. The loop is now
`stripCatalogVendor` in `catalog-number.ts` and `parseCatalogSearch` is three lines over it, which is
#1168's own `lotLineValueOf` move: **if the picker's answer and the resolver's could diverge about
which vendor a string names, nothing would ever go red over it.**

**A vendor's full name needs no branch of its own**, which is the small surprise in that function.
An abbreviation is by convention the start of the name it stands for, so `Michel 123a` normalizes to
`michel123a`, gives `mi` up to the existing longest-first strip, and leaves `chel123a` — whose
leading letters the caller already drops as it drops an area code. #1037's *Done when* names
`Michel 123a` explicitly and it was answered by the code that was already there.

### Two reads rather than one, and a cap that would have lied

The prefix a stamp's number carries depends on its area and its issue, so the exact comparison
cannot run until those are loaded — and loading them for every row the recall net pulls back would
mean capping the scan. **A cap turns a stamp that was simply row 201 into a `no_match`**, which is
the one answer this operation must never give wrongly. So `loadCandidateStamps` reads three columns,
applies a *necessary* condition that needs no prefix (`couldMatchForeignCatalogNumber`), and reads
in full only what survives it. That filter is never the answer; the exact comparison still decides,
which is what keeps it from becoming a second matching rule in its own right.

### What it deliberately is not

**It does not say what is held.** `stamps` carries identity — the numbers, the name, the series, the
area, the path — and stops there. The issue's own *Out of scope* points at #710 for the rest: this
says what a number *is*, and `list_holdings` or `get_stamp` says what there is of it.

**There is no collection-level default catalogue, and none was invented.** #1037's Context mentions
*the collection's default*; the schema has no such column — `CollectionArea.primaryCatalogVendorId`
is per **area** (#675) and a bare number arrives with no area. So a bare number with no `vendor`
parameter is matched against every catalogue and reported `ambiguous` when more than one stamp
answers, which is the honest reading and needs no schema change. A collection with one vendor gets
*the default* for free. A real collection-level setting is a product decision and would be an issue.

### A stamp's short number is the third way to name one

Since #1574 every stamp has a short number (`Stamp.stampNo`, ADR-0062), and the API carries it both
ways. **Out:** every answer that describes a stamp — a search row, `get_stamp`, a resolution, a
checklist's stamps, a size reading, a price-tree row, a checklist gap, a stamp a write created or
named — has `stampNo` beside `stampId`. Rows whose subject is a copy, a want, a trade line or a bid
line do not: they carry their own identity (`itemNo`, `wantId`, …) and the stamp is one `get_stamp`
away, which is #710's *a row is leaner than a record* again.

**In:** wherever a stamp is named — the `stamp`/`stamps` parameters `resolveStampRefs` reads and the
older id-only `stamp_id`/`stamp_ids` parameters alike — `st 123` is accepted. It is the quick-jump
box's own reading (`parseStampNoRef` in `quick-jump.ts`, over `parseQuickJump`), so the agent sends
exactly what a row shows and the box takes. **The `st` is required**: a bare `123` stays a catalogue
number, for the box's reason. A short number is read **before** anything else is tried, so it can
never reach the catalogue resolver. `stampIdFromRef` turns one into an id and otherwise passes the
value through untouched, so each operation's own *no stamp with id …* check still answers for an id;
a number naming nothing is refused as a number. In a list (`stampIdsFromRefs`) one such number
refuses the whole call, as a catalogue number that resolves to nothing does. **`search_collection`
is a search, not a reference**: its `query` finds the stamp a `#901` or `st 901` names *in addition
to* the text's matches, first in the stamps group, and a number naming nothing is simply no extra
row (#2004 — the stamp search's own rule, `parseStampNoSearch`).

## Working on offers

**Six operations, answering the second of the workflows** (#711): *what is not listed,
what is it worth, draft a listing, price it, word it.* Three of them **write**, and they are the
first writes on this surface. A seventh, `withdraw_offer`, came with #2511 — see *Withdrawing
offers* below.

| operation | writes | what it is for |
| --- | --- | --- |
| `find_unlisted_copies` | no | for-sale copies with no open listing on a marketplace, with what each is worth |
| `list_offers` | no | the listings, narrowed to a marketplace, a state or a piece of text |
| `get_offer` | no | one listing in full, **including what it could be priced at** |
| `draft_offer` | yes | a new `preparing` listing around some copies, titled from the marketplace's template — on Facebook, in the `facebook_group` named (#1663) |
| `set_offer_price` | yes | what the seller is asking |
| `set_offer_text` | yes | write a text, or hand it back to the marketplace's template |
| `withdraw_offer` | yes | take one listing or several off sale, as the app's *Withdraw…* does (#2511) |

**Everything here is `src/lib/` exposed rather than reinvented**, which is #710's rule and the one to
keep. `find_unlisted_copies` is `listItemsPaginated` with `notOfferedPlatformId`, which is #259's own
worklist; `draft_offer` is `createOffer`; `set_offer_price` is `patchOffer`; `set_offer_text` is
`patchOffer` or `regenerateOfferText`; the price suggestions are `getOfferDetail`'s own figures.
Two things were added, both **beside the reads they belong with** rather than inside an operation:
`countOffers` in `offers/list.ts`, and the catalogue-value band in `items.ts`.

### The boundary is absence, and since #711 it is checked

**The agent writes inside Stamporama and nowhere else.** There is no publish operation and no way to
reach `active`: `draft_offer` creates a `preparing` listing and nothing here moves it forward. The
one state move open is `withdrawn`, through `withdraw_offer` (#2511), which ends a listing rather than
moving it on. *What is deliberately absent* above says why; this section says how it is kept.

**Two tests, failing on different things, and the pairing is the point.**
`tests/integration/agent-api-offers.test.ts` enumerates `OPERATIONS` and fails on a publish-shaped
**name** — the mistake somebody makes deliberately.
`tests/unit/agent-api-operation-boundary.test.ts` fails on an operation module **importing** a domain
function that publishes, records a listing or moves a state — the mistake somebody makes without
noticing, and the one a name guard passes: an operation called `finalize_listing` defeats the first
test and not the second.

**The name guard matches a leading verb rather than a fragment**, because `list_offers` and
`find_unlisted_copies` both contain `list` and a pattern crude enough to catch `list_on_colnect`
would take both of them with it. **The import guard reads the parse tree rather than the text**, for
a reason worth stating before somebody simplifies it to a `grep`: these modules explain at length
why they do not publish, so the first thing a regular expression would flag is the documentation of
the rule it is checking.

**`getOfferListingKit` was weighed for that list and left off.** The listing kit (#405) is the
payload a marketplace form is filled from, so it looks like the sharpest thing to ban — and it
publishes nothing and moves nothing, it already answers to this same token on its own endpoint, and
banning it would make the list mean *anything near a marketplace* rather than *the acts that go
public*. A list that means two things is one a later reader cannot add to correctly.

### What "unlisted" means, and why it takes a platform

`find_unlisted_copies` **requires** a `platform`, which looks like a restriction and is the question
being asked. *Unlisted* is a fact about one marketplace: a copy already sold on one is routinely
still worth listing on another (#165), and the copies the collector has ruled out for a particular
platform (#506) are not candidates there and are candidates everywhere else. The filter is
`notOfferedPlatformId` whole — for sale, no non-terminal offer on that platform, nothing committed
by a live bid anywhere (#334), nothing that never arrived, and nothing excluded — plus `excludeGone`,
because a copy that has **left** passes the first clause (the offer it left on is terminal) and is
not unlisted but gone.

**An offer-level reading was considered and is not what the domain answers.** *Copies in no offer at
all* would need a new `where` clause and would hand an agent copies it must not list on the platform
it is about to draft for, which is the worklist-that-keeps-asking #506 fixed.

### The catalogue-value band, and the one product question in it

`min_catalogue_value` / `max_catalogue_value` are the *value band* #711 asks for, and a catalogue
value is **computed and never stored** (#758) — so it cannot be a `where` clause, and filtering a
page after the fact would give a `total` that disagrees with its rows. It goes through the same
narrowing `missingCatalogValue` (#229) already uses: valuate the whole matching set once, narrow to
the resulting ids, so the list, its count and the holdings total behind it cannot differ about which
copies are in scope. One helper, thirteen call sites, none of them changed.

**A copy with no catalogue value is outside every band**, which is the one thing nothing in the tree
decided for us. It is `yearFrom`/`yearTo`'s own rule one axis over — *a stamp with no issued year is
outside every span: a bound is a claim about when the goods were issued, and a copy that cannot
answer it has not met it* — and it is deliberately **not** #758's reading, where the bulk-lot
builder's per-copy ceiling admits an unpriced copy and reports it. The two are asking different
questions: that pass is filling a lot and a gap there may be read neither as *cheap enough* nor as
zero, while this one is asking which copies are in a band and an unpriced copy is not known to be.
**Stated rather than assumed**, so that a collector who disagrees has something to point at.

### What a row says, and what a verb would have been

**An unlisted-copy row states its own catalogue value and its own market median**, and that is where
#711's *price suggestions for an offer **or a copy*** went. It is #710's move said again: a holdings
row states its own `location`, so there is no *where is this copy* operation; this row states its own
worth, so there is no *what is this copy worth* operation either — a verb would have been a third way
of asking one question.

The two figures are **never merged**. `catalogValue` is a book's opinion at this exact
`condition × certificate × format`; `marketValue` is the median of what copies like it have actually
fetched (#458), and it is **absent** where no auction result answers, which is *no evidence* and
deliberately not a catalogue-derived stand-in (ADR-0022 §6). On a **piece** — several stamps, or a format on cover or on piece — the first figure is not one book cell: it is computed by the piece's valuation method from its stamps' prices (#2359; ADR-0076), and `catalogValue.piece` says how — the method, `methodFrom` (`copy`, `area` with `methodAreaId`, or `collection`), the franking, the format's kind, `usage` (EF/MeF/MiF), and `partial` with the `missing` prices. It replaced #747's `recorded` flag. Since #2397 (ADR-0078) `raisedToSumOfUsed` says the figure is the stamps' summed used prices, higher than the rule's — no piece is valued below them. `set_copy_valuation` (PATCH `/copies/{copy_id}/valuation`) sets the franking and the copy's own method — `area` drops it — and is the only write that reaches either; the collection's and an area's methods are the collector's, set in the app. Since #2375 `piece.missing` carries each missing price's `conditionId` and `piece.notSetUp` the method × role not mapped; `get_valuation_methods` (GET `/valuation-methods`) reads the default method and every method's roles with the condition each is mapped to, and `set_valuation_method_role` (PATCH `/valuation-methods/{method}/roles/{role}`, body `condition` by name, abbreviation or id, `none` unmaps) is the app's `setValuationMethodRole` (`operations/valuation-methods.ts`). The catalogue price tools no longer know the reserved cover formats (#2356), which are gone: a cover price is a condition, a price column only (#2374) or not.

### `get_offer`'s `pricing` is five claims, not a recommendation

`suggested` is the catalogue value averaged **per set**, in the listing's own currency, because a
buyer takes one set (#190). `marketTotal` is evidence. `platformOpening` is what this house opens an
auction at whatever the goods are worth (#553), and outranks the other two **on an auction only**.
`platformMinimum` is what the marketplace costs to post on (#731) and is the weakest of the four.

**#1829 added a fifth, `estimated`, and changed nothing about `suggested`.** The offer screen now
suggests from Estimated value — the catalogue corrected by the learned realisation ratio — so the
screen's *suggested* and the API's `suggested` name different figures, and that is the contract
holding rather than drifting: `/api/v1` only grows, `suggested` was published as the catalogue per
set, and an agent that read it last month must read the same thing today. `estimated` travels with
`estimatedValuedSets` and `estimatedSource` (the bucket and its `n`, the manual factor, or a count of
buckets) for the same reason `suggested` travels with its counts. `OfferDetail` carries the
catalogue figure as `catalogPrice` and the screen's suggestion as `suggestedPrice`, and the
projection maps the first to `suggested`.

**Collapsing them into one number is what would make an agent price a stamp confidently and
wrongly**, which is the same argument `offers.md` makes for drawing the figures as separate rows
of a table above the price on the offer's screen. And `suggested` never travels without `suggestedValuedSets` and
`suggestedUnpricedSets`, which partition the listing — `valuation.md`'s standing rule.

**#2521 added `pricing.lastSale` and a top-level `earlierOffers`**, the offer screen's two *Last sale*
rows and its *Earlier offers* tab. `lastSale.platform` and `lastSale.anyPlatform` are what exactly
these stamps in the same condition last **sold** for — the sale's recorded amount, never the listed
price — per set in the listing's currency, each with the listing it sold through, its marketplace and
`soldOn`; absent where there was no such sale. `earlierOffers` is every earlier listing of exactly
these stamps, newest first, in any condition (`sameCondition` false for another): `listedAt`, an
`outcome` (`sold`, `withdrawn`, `not_sold`, or the open state) and, where it sold, `soldFor` and
`soldOn`. Both are projected from `OfferDetail.earlierOffers` (`earlier-offers-rules.ts`), so the
screen and the agent read one computation.

**`get_offer` is the verb #711 does not name and `list_offers` is the other one**, and both are here
because *adjust an offer's price* and *edit an offer's text* are unreachable without them:
`search_collection` (#710) searches stamps, issues and copies, and nothing on this surface reaches an
offer id. Folding the price suggestion into the record read rather than giving it a verb of its own
costs one call instead of two, and the suggestion is computed by `getOfferDetail` anyway.

### `set_offer_price` writes the figure the seller *states*

On a quick buy that is `price`; on an auction it is `startingPrice`. The operation takes **one**
`price` parameter and routes it by the listing's own format, which is `offers.md`'s rule said once
more rather than a new one: an auction's `price` is where the bidding has got to — an observation of
what buyers did — so writing a number into it would put a bid in the record that nobody placed.

`statedAmount` in `offer-reads.ts` is the reading half of the same rule: a stored `0.00` is what an
unbid auction and an unpriced draft both carry, and neither is a price somebody stated, so it is
reported as **absent** rather than as nought.

### `set_offer_text` is one verb for two acts, and the second is a refusal short of one

Sending `text` writes the wording and takes the field **off** the template (#380). Omitting it hands
the field back to the marketplace's template and renders it now — `regenerateOfferText`, the ↻ on the
collector's own screen, which is how wording written by hand is undone. #711 lists *compose a listing
text* and *edit an offer's text* as two of its six verbs and they are two ways of setting one field,
so they are one operation whose description says which is which.

**A field with no template to render from is refused, and this is the one guard the domain does
not make for itself.** `regenerateOfferText` writes what the generator produced, which over no
template is null — so the call would **empty** the field. The collector's own ↻ is *disabled* there
rather than refused, off `OfferDetail.regeneratable`, and the operation reads that same answer so the
two surfaces cannot come to disagree. It was found by a test failing rather than by reading.

**That shared answer is load-bearing in both directions, and #1146 is the second direction arriving.**
The refusal was worded and computed as *the marketplace has no template*, while a listing may carry
its own (#774) — so an agent omitting `text` on a bulk lot's title was refused a render that would
have worked, and the collector's ↻ was greyed out over the same wording. One projection was wrong and
both surfaces were wrong with it; correcting it there corrected both, which is exactly what reading
one answer is for. Giving either surface a computation of its own would undo that.

`get_offer` publishes both answers — `templatedTexts` and `editedTexts` — in the agent's own
spelling, so an agent need not find out by trying. **The agent's word for the title is `title`**;
`name` is what the schema calls the column, and the mapping lives once, on the pure side, because the
name a field is *sent* under has to be the name it is *read back* under.

### A literal path segment beats a parameter

`/copies/unlisted` and #710's `/copies/{copyId}` both match one request, and until #711 the winner
was whichever operation was appended to `OPERATIONS` first — so `find_unlisted_copies` was dispatched
as `get_copy` with an id of `"unlisted"`, and the refusal an agent read was *this operation has no
query parameter "platform"*: a truthful sentence about the wrong operation. `validateOperations`
cannot see it, because the two paths are genuinely different and neither the duplicate-name rule nor
the duplicate-binding rule has anything to say.

`matchPath` now orders its candidates by `templateSpecificity` — the pure comparator in
`path-template.ts`, so a unit test holds it — most specific first. It is **this app's own routing
rule one layer over**: `offers/listing/` is a sub-route of `offers/[offerId]` and *the static segment
takes precedence* (`offers.md`, #322). A stable sort keeps registry order between templates of equal
specificity, which is what decides the order a `405` lists its methods in.

### Withdrawing offers (#2511)

**The app's own *Withdraw…*, opened by the collector on 2026-11-14** for the agent that is told a
stamp went elsewhere, a listing was taken down on the marketplace, or the collector changed their
mind. `POST /offers/withdraw` takes `offer_ids` — one, or up to 100, the batch writes' cap — and runs
each through `withdrawOfferOrPost` in `facebook-posts.ts`, the one path the row action and the offers
list's bulk bar (`withdrawOffersAction`) both take. So every rule is the app's, stated once: only an
open listing is withdrawn (`sold` and `withdrawn` are refused with the lifecycle's own sentence), and
on Facebook (#1779) a lot of a post that is up goes alone and the post stays, a lot of a post still
waiting for approval takes every pending lot of that post with it, and a lot already withdrawn with
its post is done rather than refused. `withdrawOfferOrPost` now returns the ids it withdrew, which is
how the answer names the others.

**Each offer is answered on its own, in the order sent**, by the batch rule (*Many at once*): `index`,
`offerId`, then `status` `withdrawn` with its `offerNo`, its `state` now and in `withdrawnWith` the
lots of its post that went with it; `unchanged` for a lot already withdrawn with its post; or
`refused` with the reason, the offer left as it was. The counts of all three head the answer. One
refusal stops nothing.

**Three things are decisions rather than plumbing**, written into the issue and kept: a withdraw
**cannot be undone** here, as the app does not reopen a withdrawn listing (`withdrawn` is terminal,
relisting is a new offer); its copies are free to list again exactly as when the app withdraws, which
`find_unlisted_copies` shows; and **nothing is marked for review** — a withdraw adds no sale, amount or
status the *to review* marker guards. It changes the record only: a listing still up on the
marketplace is the collector's to take down, which the description tells the agent.

**The boundary opened by one verb, and the guards were narrowed rather than dodged.** The name guard
in `agent-api-offers.test.ts` dropped `withdraw` from its forbidden verbs; `setOfferState` — which can
reach `active` — stays in the import map's forbidden list, and a new pair in
`agent-api-operation-boundary.test.ts` holds the door: `withdrawOfferOrPost` is imported by
`operations/offers.ts` alone, and its body passes nothing but `"withdrawn"` to `setOfferState` and
reaches no other mover. `tests/integration/agent-api-offer-withdraw.test.ts` drives the issue's
*Done when* through the real route.

## Recording sales (#1949)

**Five operations, finishing the offer workflow** (a sixth, `move_sale_sets`, came with #2204, a seventh, `set_sale_note`, with #2379, an eighth, `cancel_sale`, with #2500, a ninth, `sell_copies`, with #2531, and a tenth and eleventh, `find_free_extras` and `add_free_extras`, with #2532 — all below): the collector's scenario is *list my Facebook
offers → find what sold and to whom → record it*. Reading Facebook is the agent's own work, outside
the app; `list_offers` already lists the offers, and these record the outcome.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_sales` | no | the sales, by platform, buyer, status, span of days, *to review* or number — to see what is already recorded |
| `get_sale` | no | one sale: its buyer, lines (offer number, set, price, copies) and figures |
| `find_or_create_buyer` | yes | the contact a buyer is — by Facebook profile link, then name — or a new one |
| `sell_offer` | yes | every set the offer has left, into the buyer's sale or a new one, at `price` each |
| `sell_offer_set` | yes | one set of it, the same way |

**Everything here is the app's own path.** The buyer is `findOrCreateBuyer` in `facebook-sales.ts`,
which is what *Sell* reaches on Facebook through `resolveFacebookBuyer` (#1777) — the platform check
split off so the agent reaches the same lookup with or without a link. The sets left are
`listSellableOffers`, the dialog's own list; the write is `recordSaleLinesThroughApi` in `sales.ts`,
which runs `createSale`'s and `addSaleLines`' own guards (split into `prepareSaleHeader` /
`insertSaleHeader` and `checkSaleLineDrafts` / `writeSaleLines` for it) and then writes the header,
the lines and the *to review* marker (#1948) **in one transaction** — so a sale cannot be written
through the API unmarked, and a new sale whose set is refused is never left behind empty, which
*Sell*'s two calls can do. `list_sales` reads `listSalesPaginated` with `countSales` beside it for
the total, both over `saleListWhere`; the span of days and the sale number were added to
`SaleListFilters` for it.

**Four things are decisions rather than plumbing.**

- **`price` is required and is per set.** The agent read what the set sold for — the winning bid,
  the price paid — and states it; nothing defaults to the offer's stored figure, which on an auction
  is a bid that may be stale or nought. #1949 said *a running auction's bid is already
  `set_offer_price`*: it is not — on an auction `set_offer_price` writes the **starting** price
  (*`set_offer_price` writes the figure the seller states*, above) — and the collector chose on
  2026-10-16 to leave it so: the sale takes its price, and the agent records no running bid.
- **What `sell_offer` sells is what the dialog sells** (#2560): `offerSaleRefusal` (`sale-rules.ts`)
  for both, so a lot of a Facebook post not yet up — preparing or Ready — is sold, and a refusal names
  its reason (*is still being prepared*, *is already sold*). The check is asked before
  `listSellableOffers`, whose query (`SELLABLE_OFFER_WHERE`) is the same rule.
- **A sale already *Sent* is never added to** by `sell_offer`. The dialog does it behind *Show sent
  sales too*, as a correction (#1950); a correction is the collector's. `sell_copies` (#2531, below)
  is the one exception, and only when the call says so.
- **A buyer is named exactly where a sale is recorded or narrowed**, over the contacts that are
  buyers — `resolveSeller`, the purchases' rule (#1390), its refusal naming `find_or_create_buyer`.
  And `find_or_create_buyer` refuses a **new** buyer whose name is close to a contact already here
  unless the agent says it is a different person — `create_seller`'s rule; *Sell*'s own lookup has no
  such check, but a collector typing sees the list and an agent does not.
- **`sale` and `sold_at` exclude each other.** A new sale needs the day it sold; an existing sale
  keeps its own, and a `buyer` sent with `sale` must be that sale's.
- **`sale` may be on another marketplace** (#2343, ADR-0013 §9): a buyer on one platform takes a
  listing from another, by `addSaleLines`' own guard — refused while the listing is in active bidding,
  priced in the sale's currency. A new sale is still started on the listing's own platform. The
  offer sold out that way is flagged to close on its platform as on the screen, and `get_sale` marks
  the line with `fromPlatform`.

**The boundary is the import map in `tests/unit/agent-api-operation-boundary.test.ts`**:
`recordSaleLinesThroughApi` and `findOrCreateBuyer` are reached from `operations/sales.ts` alone, the
first must mark the sale in both branches, and **every other writer of `sales.ts`** — read off its
exports by verb, so one added later has to be placed — and the share link's are out of every
operation module. `tests/integration/agent-api-sales.test.ts` drives the scenario through the real
route and checks that no operation named for a sale deletes or moves one.

### Pricing strategies and the Colnect market read (#2984)

**The collection's pricing strategies (#2950–#2954) and the Colnect market figure an offer is priced
from, opened to the agent by the owner on 2026-12-11** — writing strategies and applying them to
**live** listings included, a decision that crosses the marketplace guardrail and is recorded in
#2984. Five operations in `operations/pricing.ts`, each the domain call the collector's own screens
make, so nothing here decides a price:

- `list_pricing_strategies` — the strategies, the default first, each said in words
  (`describeStrategy`: the numbered rule list, or one line per way through a branched tree) and as
  its stored tree in `definition`.
- `create_pricing_strategy` / `update_pricing_strategy` — `createPricingStrategy`,
  `updatePricingStrategy`, `setDefaultPricingStrategy`. **Deleting one is absent**: the owner opened
  creating and changing.
- `preview_offer_pricing` — `pricingPreviewRows`, the *Apply pricing* dialog's rows, over
  `readOfferPricingFacts`. Writes nothing.
- `apply_pricing_strategy` — `applyPricingStrategy`, *Apply pricing*'s own write, held to the
  preview's prices where `offers` sends them as `<offerId>=<price>`.

**A strategy travels as JSON text in a `string` parameter.** `ParameterType` has no object, and
adding one is a change to every wrapper for one operation pair; JSON text is the boring answer. The
agent may send the stored tree (`{"v":1,"root":…}`) or the rule list the collector mostly works in
(`{"rules":[{"when":[…],"then":…}],"otherwise":…}`), with block ids left out — `parseStrategyDefinition`
in `pricing-reads.ts` builds the tree and fills them in — and either way it meets
`parsePricingStrategy`, the check every save from the editor meets, whose sentence is the refusal.

**Preview and apply reach every open offer** (`AGENT_PRICING_STATES` = `OPEN_OFFER_STATES`), where
the Listing screen reaches `preparing` and `ready` only. A price written on a pending, active or
paused offer goes through `patchOffer`, which marks the listing out of date (`listingContentChangedAt`,
#542): the offer is under *Needs action*, reason *listing changed*, until the collector updates the
listing on its marketplace. That is the owner's condition of 2026-12-11, and it held before #2984
rather than being added by it — `headerChangeIsDrift` counts a quick buy's price and an auction's
starting price. A preview row on such an offer carries `liveListing`, and the apply's answer names
those offers in `needsAction`. `tests/integration/agent-api-pricing.test.ts` holds both halves.

**The Colnect market on `get_offer` and `list_offers`** is the `colnect` block of an open offer on
Colnect, read by `readOfferColnectReads` off the offer's **Listing row** (`readPrepareOffers` →
`pricingFactsOf`) — the very facts a strategy prices from, so what the agent is told is what
*Apply pricing* would use, and one set of rules decides the Listing flags on both surfaces: *partial
Colnect price* is `some-stamps` (#2885), *variant unknown* is `variant-unknown` (#2905), *no offers*
is `no-offers` (#2903), and a stamp without a Colnect item is `not-linked`. `get_offer` adds the
read per Colnect item, in the offer's condition, with the other sellers' count and the collector's own.
`list_offers` reads the rows of its page in one batch, and only those on Colnect. **Nothing here
reads Colnect**: a market read stays the collector's click on the Listing screen, and a skip it could
lift says so (`needsColnectRead`).

### Copies sold on no offer (#2531)

| operation | writes | what it is for |
| --- | --- | --- |
| `sell_copies` | yes | copies on no offer, as **one set at one price**, into the buyer's sale or a new one |

**The sale's own *Add copies*** (#2021): a stamp a buyer asked for in a message was never listed, and
before this the collector recorded it by hand. `POST /copies/sale` takes `copies` — each an id or a
copy number, `#123` or the bare `123` (`parseCopyRefs` in `sale-reads.ts`: an id is never all digits,
so the two cannot be mistaken) — and `price`, what they sold for together, and runs
`addSaleCopySetThroughApi` in `sales.ts`: *Add copies*' guards (`checkSaleCopySet`, split out of
`addSaleCopySet` so both paths run the same ones) and then the line and the *to review* marker in one
transaction, as `recordSaleLinesThroughApi` does — so a new sale whose copies are refused is never
left behind empty, which the Copies list's *Sell…* into a new sale, two calls, can do. The marker
names the copies by number (`saleCopiesAddedAction`: *added copies #12, #13 as one set at 20.00 PLN*),
since no offer does. **No offer is touched**: one that also holds a copy sold this way is flagged by
the derivation, as for any copy sold elsewhere (ADR-0013).

**Two things differ from `sell_offer`, both because there is no offer to lean on.**

- **A new sale names its marketplace.** `sell_offer` starts a sale on the listing's; here `platform`
  is required with `sold_at` (and refused with `sale`), and the sale takes that marketplace's
  currency — or the collection's base currency on a marketplace with none yet, the sale form's own
  default.
- **A sale already sent takes the set with `to_sent_sale: true`**, as the sale's *Add copies* does on
  a sent sale (#1950) — the issue's decision, the one place the agent may correct a sent sale: a
  stamp that went into the parcel and was never recorded. Without it, a sent sale is refused as
  everywhere else. A cancelled sale is refused always.

The refusals are the app's own sentences: a copy not in stock (*no longer in stock — sold, gone, or
not yet in hand*), nothing named, a cancelled sale, a sent sale. A name that finds no copy in the
collection is a `404` naming it. The boundary test holds `addSaleCopySet` — the screen's, unmarked —
closed and `addSaleCopySetThroughApi` open, marking in both branches; the operation's path is under
`/copies`, so the integration test's *deletes no sale and moves none* does not reach it.

### A sale's free extras (#2532)

| operation | writes | what it is for |
| --- | --- | --- |
| `find_free_extras` | no | what the sale proposes to give away, as *Add free extras* proposes it, within its terms' budget or the call's |
| `add_free_extras` | yes | the copies named onto the sale's one free-extras line at 0, never starting a sale |

**The sale's own *Add free extras*** (#2408): copies put into the parcel for nothing, on top of what
was bought. `GET /sales/{saleId}/free-extras` reads `listFreeExtraCandidates` — the dialog's own read,
complete sets apart from the loose copies above them (#2422) — and proposes with the dialog's own
`proposeFreeExtras`, so the agent is proposed what the collector would be. The projection is pure, in
`free-extra-reads.ts`. **The limits are the dialog's as it opens**: no count, and the budget the
sale's terms give the order — the marketplace's (#2409) and the buyer's (#2416), each field the better
for the buyer (`combineFreeExtraTerms`), the percentage capped at the maximum (`prefillFreeExtras`).
The call may state `count`, and `budget` (an amount) or `budget_percent` (of the order) in place of
the terms' budget — the count sits beside the terms' budget, as a count typed into the dialog does,
and `budget: "none"` drops the budget to propose by count alone. Below the terms' minimum, or with no
terms, no budget applies and nothing is proposed unless the call states a limit: the answer says so
in `terms.due` and `limits: null` rather than refusing, so *are free extras due?* has an answer. The
dialog's filters (#2423) are not exposed: the issue asked for the proposal, not the rail.

`POST /sales/{saleId}/free-extras` takes `copies` — ids or copy numbers, `parseCopyRefs` as
`sell_copies` takes them — and runs `addSaleFreeExtrasThroughApi` in `sales.ts`: the dialog's guards
(`checkSaleFreeExtras`, split out of `addSaleFreeExtras` so both paths run the same ones) and then
the line and the *to review* marker in one transaction (`saleFreeExtrasAddedAction`: *added free
extras #12, #13*). **Three things are the issue's decisions.** Only into a sale already recorded —
free extras go with something sold, so there is no `platform` or `sold_at` here. The agent chooses
from the proposal and the write adds exactly what it names; like the dialog's ticks, a copy outside
the proposal but one the sale could propose is taken. A sent sale takes them only with
`to_sent_sale: true`, as the dialog's *Add* on a sent sale does (#1950); a cancelled sale is refused,
by the read too. Both take `include_specialised`, the screens' switch over which checklists count as
series, so the read and the write judge complete sets alike.

The refusals are the dialog's sentences: a copy the sale can no longer propose, copies that would
break a complete series, nothing named, a sent sale, a cancelled one. `get_sale`'s lines carry
`freeExtra`, so the line the copies joined is told apart from a set sold on no offer. The boundary
test holds `addSaleFreeExtras` — the screen's, unmarked — closed and `addSaleFreeExtrasThroughApi`
open, marking once; the integration test's *deletes no sale and moves none* exempts `add_free_extras`
by name, since a `POST` under `/sales` is otherwise caught. **The read is `find_`, not `propose_`**:
`propose` is a verb the trade boundary forbids (#712) — an agent proposing to a partner — and a sale's
proposal to its own collector is not that, so the name says what the agent does with it.

### A sale's note (#2379)

| operation | writes | what it is for |
| --- | --- | --- |
| `set_sale_note` | yes | write, replace or clear the collector's private note on a sale |

`PATCH /sales/{saleId}/note` takes `note` — the whole note, line breaks kept, replacing what is there —
or `clear: true`, exactly one of the two; a blank `note` is refused rather than read as a clear, so an
agent that meant to write something learns it sent nothing. It runs `setSaleNoteThroughApi` in
`sales.ts`: the screen's write (`updateSaleNote`, blank stored as null) plus `markSaleWrittenByApi`
in the same transaction. **The marker names the act, never the text** (`saleNoteAction` in
`sale-note.ts`: *set the note* / *cleared the note*) — the note is private and may be long, and the
chip's hint is not where it belongs. `get_sale` and `list_sales`' rows carry `note`, null when there
is none. The boundary test holds `updateSaleNote` closed and `setSaleNoteThroughApi` open and marking
once; the integration test's *deletes no sale and moves none* exempts it by name, since a `PATCH` under
`/sales` is otherwise caught. It is the one part of a sale's own record the agent writes — the header,
amounts, status and shipping stay the collector's.

### Moving sold sets to another sale (#2204)

| operation | writes | what it is for |
| --- | --- | --- |
| `move_sale_sets` | yes | split a sale: sets by line id to `new` or to an open sale of the same buyer, by number or id |

**The screen's own move, under its rules.** `POST /sales/{saleId}/lines/move` takes `lines` (line ids
from `get_sale`) and `to` (`new`, or a sale named as `move_conversation_entry` names one —
`parseSaleRef`), and runs `moveSaleLinesThroughApi` in `sales.ts`: the same `moveSaleLinesIn` the
sale screen's *Move to another sale…* runs, plus `markSaleWrittenByApi` on **both** sales in the same
transaction — the one the sets joined or started (`created` when it is new) and the one they left,
since taking lines off a sale is a write to it. Each marker names the move (`saleSetsMovedAction`:
*moved 2 sets (offer #2680) to sale #13* / *… from sale #12*). The answer is both sales in
`get_sale`'s shape, `from` and `to`.

**The refusals are the screen's**, pure in `sale-move-rules.ts`: a source already sent, nothing or
every set ticked (moving everything is not a split), and a target that is not another open sale of
the same buyer, platform and currency — a sale with no buyer moves only to a new one. A line not on
the source is refused rather than ignored. **It leaves every sale standing**, which is why the
integration test's *deletes no sale and moves none* exempts it by name beside
`add_sale_attachments`: every set stays sold, on one sale or the other, and no status or amount
moves. The boundary test reads `move` as a writer's verb since #2204, so `moveSaleLines` — the
screen's, unmarked — is closed and only `moveSaleLinesThroughApi` is open, required to mark twice.

**A new sale carries the source's order number**, as the issue decided — so two sales can now claim
one Allegro order. `allegro-worklist.ts` and `allegro-sale.ts` read every claiming sale's lines
together and send the remainder to the first by number, so a split order is not offered again.

### Cancelling a sale (#2500)

| operation | writes | what it is for |
| --- | --- | --- |
| `cancel_sale` | yes | cancel an unsent sale the buyer never paid for: kept as `cancelled`, offers back to active or withdrawn |

**The screen's own cancel** (ADR-0082). `POST /sales/{saleId}/cancel` takes an optional `reason` and
`withdraw` — the ids of the offers the sale closed that are to be withdrawn; every other offer it
closed goes back to active, the dialog's default. There is no object parameter type in the registry
(`ParameterType`), so the dialog's per-offer choice is spelled as the one list that differs from the
default. It runs `cancelSaleThroughApi` in `sales.ts`: the same `cancelSaleIn` the dialog's
`cancelSale` runs, plus `markSaleWrittenByApi` in its transaction, the marker naming what it did to
the offers (`saleCancelledAction`: *cancelled the sale — 2 offers back to active, 1 withdrawn*). The
answer is the sale in `get_sale`'s shape: no `lines`, `net` zero, and `cancelled` with when, why and
what it had sold (`AgentSaleCancellation`), each set with what became of its offer. `list_sales`
takes `cancelled` as a status and every row reads it. **The one status change open to the agent**:
the boundary test reads `cancel` as a writer's verb, so `cancelSale` — unmarked — is closed and only
`cancelSaleThroughApi` is open, required to mark once; the integration test's *deletes no sale and
moves none* exempts it by name, since a cancelled sale is kept and reaches no fulfilment status.

### A sale's own files (#2198)

| operation | writes | what it is for |
| --- | --- | --- |
| `list_sale_attachments` | no | a sale's files — shipment photos, receipts — as links the same token fetches |
| `add_sale_attachments` | yes | up to 10 pictures or PDFs to one sale, each answered `attached` or `refused` |

**Built as an entry's files are** (*An entry's files*, below): the same grammar (`name=`, `data=` in
base64, read by `parseAttachmentFileSpec`), the same projection (`name`, `type`, `bytes`, `url`), the
same refusals, one file at a time through the screen's own write (`addSaleAttachments`). The link is
`agentSaleAttachmentUrl`, on the sale attachment route, which shares `serveAttachment`
(`src/lib/attachment-route.ts`) with the conversation route, so a *read only* token fetches.

**Two things are decisions rather than plumbing.** **Adding a file does not put the sale *to
review*** (#1948): it changes nothing the marker guards — no line, amount or status — and it is a
record rather than an act, as a conversation entry is. **The agent does not remove a file**: the
issue asked for list, fetch and add, and a parcel's evidence is the collector's to discard. The
boundary test holds `addSaleAttachments` to `operations/sale-attachments.ts` and
`removeSaleAttachment` out of every operation module; `tests/integration/sale-attachments.test.ts`
drives both operations through the real route, a read only token refused the write.

## Working on proposals (#2303)

**Nine operations over the app's proposals** (#2287–#2289, #2299; ADR-0075), two more since #2608
for one made from a Facebook post (#2602), and two since #2642 for deleting one (#2641) — an offer prepared for one contact, its lots priced on the
Direct platform, or a post's own lots on Facebook. The scenario is a buyer who wrote asking for
more: put lots together for them, price them, and record which they took.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_proposals` | no | the proposals, by contact, status and `picked` (#2607), with lots, open lots, picked lots and total |
| `get_proposal` | no | one proposal: contact, Direct platform, lots (lot number, offer, title, state, price, copies, the buyer's pick), the buyer's picks and when they last changed (#2607), total, message with its `language` — or in the `language` asked for (#2609) — the sale it became |
| `create_proposal` | yes | *New proposal* for a contact named exactly |
| `add_proposal_lots` | yes | *Add offers…* — open Direct offers by number or id |
| `make_proposal_lots` | yes | *New lots…* — copies into new Direct offers, `each` or `together` |
| `set_proposal_lot_price` | yes | the lot's price field — `patchOffer`, as `set_offer_price` writes it |
| `remove_proposal_lot` | yes | the lot's *Take out*; the offer stays |
| `get_proposal_sale_options` | no | *Convert to sale…*'s lists: open lots, each marked `picked`, and the contact's sales not yet sent |
| `convert_proposal_to_sale` | yes | the lots the buyer took — by number, or `picked` (#2607) — sold, into a new Direct sale or their open sale; the rest withdrawn — or, made from a post, left in it (#2608) |
| `get_facebook_post` | no | one Facebook post (#2608): group, stage, each lot by its number in the post with the proposal it is in, and why a proposal would be refused |
| `create_proposal_from_post` | yes | the post's *Make a proposal…* (#2602, #2608) for a contact named exactly |
| `preview_proposal_delete` | no | what *Delete proposal…* shows (#2641, #2642): the lots going, a sold lot or a post's lots staying, the link stopping, or the refusal |
| `delete_proposal` | yes | *Delete proposal…* — any but a sold proposal, its lots with it, a post's lots left in the post |

**Every write is the screen's own path** in `proposals.ts`, and every rule is the domain's —
`proposalLotsRefusal`, `proposalLotRefusal`, the conversion's refusals — relayed with the app's own
sentence (`OfferActionBlockedError` → `invalid_request`). Nothing here restates one, so #2307's
*a sent proposal is fixed* reached the agent with no change to any handler — only the descriptions
now say so — and `set_offer_price` on a sent lot is refused by `patchOffer` itself. The one addition to the domain is
`convertProposalToSaleThroughApi`: the screen's conversion with `markSaleWrittenByApi` in its
transaction, so a sale the agent records waits for the collector's *Confirm* (#1948) — created or
added to — exactly as `sell_offer`'s does. `countProposals` was added beside the list for `total`,
the two sharing `proposalListWhere`.

**Seven things are decisions rather than plumbing** (*four* until #2607 and #2608 added one each,
*six* until #2642; #2609 widened the message's rather than adding one).

- **A lot is named by its lot number** — the number the buyer's photos, document and message carry
  (#2288), so *I'll take 2 and 5* is sent as said. An offer not yet a lot is named by its offer
  number or id. In `convert_proposal_to_sale`, `2` sells lot 2 at its own price — the dialog's
  default — and `2=35.00` at a price agreed instead; an unpriced lot named alone is refused rather
  than sold at nought.
- **The message is read, not set** — settled with the collector on 2026-11-01. A proposal has no
  text of its own: the message is rendered from the Direct platform's template (#2288) for the
  buyer's language (#2603), so `get_proposal` carries it, null without a template in that language
  (#1692). **Reading it does not mark the
  proposal sent**, as copying it in the app does: handing it over is the collector's act.
  **Nor does asking for it in another language change the contact's** (#2609, settled with the
  collector on 2026-11-21 that what makes sense of #2603's language choice is covered here too):
  `get_proposal`'s optional `language` renders the message — titles included — in that language
  through `readProposalMessage(…, language)`, where the card's selector (`setProposalLanguage`)
  would save it on the contact. The record carries `language`, the one the message is in, and
  `languages`, the collection's (`getCollectionLanguageChoices`). A language asked for by name is
  never silently empty: one the collection does not use, or one Direct has no template in, is
  `ProposalMessageLanguageError` → `invalid_request` with the reason, while the buyer's own language
  with no template still reads as `message: null`. The contact's language is `get_contact`'s
  (#2610/#2611); setting it is `update_contact`'s (#2611).
- **Writes commit at once, as every API write does** — also settled on 2026-11-01. #2303 proposed a
  preview before each commit; nothing on this surface works that way but `preview_stamp_size_apply`,
  and the sale a conversion records carries the *to review* marker instead.
  `get_proposal_sale_options` is the read to make before converting.
- **No send, no decline, no link, no document.** Marking a proposal sent, declining it, and the
  buyer's link and document stay in the app. `make_proposal_lots`' `packing` is required rather than
  remembered as the screen remembers it: an agent states it.
- **The buyer's picks are read, never written** (#2607; settled with the collector on 2026-11-21
  that what #2601 made sense of is covered here too, the issue's *to be confirmed* points — a read
  only token reads them, the API never changes one — implemented as written). Each lot of
  `get_proposal` carries `pick` — `proposalLotPick`'s `picked` / `unavailable` / null, as the screen
  marks it — and `buyerPicks` is `{ lots, changedAt }`, every lot ticked by number (the unavailable
  ones included, as the screen's *Buyer picked N lots* counts them) and `Proposal.buyerPicksChangedAt`,
  null while nothing is ticked. `list_proposals`' `picked=true` is `ProposalListFilters.withBuyerPicks`
  (any lot ticked); its rows carry `pickedLots`. `convert_proposal_to_sale` takes the **word `picked`**
  among its `lots` — pure `proposalSaleLotsWithPicks` (`proposal-reads.ts`): every lot whose pick is
  `picked` at its own price, as *Convert to sale…* opens with them ticked, a pick no longer available
  passed over as the dialog passes it over, lots named beside it added or re-priced (`picked`,
  `5=30.00`), and `picked` with nothing left to sell refused rather than selling only the rest. A word
  rather than a second parameter, so *the picks and lot 3* is one list and every refusal stays the
  grammar's.

- **A post is made into a proposal as the post's screen makes one** (#2608; settled with the collector
  on 2026-11-21 that what makes sense of #2602 is covered here too, the issue's *to be confirmed* point
  — publishing stays the collector's — implemented as written). `create_proposal_from_post` is
  `createProposalFromPost` behind `refusingDomainGuards`, so *the post is up* and *a proposal is still
  open on this post* are the domain's sentences, and every other rule of #2602 reaches the agent
  untouched: `add_proposal_lots`, `make_proposal_lots` and `remove_proposal_lot` are refused on such a
  proposal by `writeProposalLots` / `removeProposalLot` (*its lots are the post's*), and
  `convert_proposal_to_sale` sells into a new sale on the post's platform and withdraws nothing. Until
  then **the API had no post at all**, so `get_facebook_post` came with it (the collector chose it over
  post fields on the offer reads): a lean read of its own in `operations/facebook-posts.ts`, not
  `getFacebookPostScreen` — which reads photos, kit and translations — with `facebookPostStage` for
  where the post stands, the post's proposal picked as its screen picks it (the open one, else the
  latest), and `proposalRefusal` asked of `postProposalRefusal` over the same facts the write asks.
  `get_proposal` names the post (`post`), and `get_proposal_sale_options` says the lots not taken stay
  in it. The post is named by its number (*Post #12*) or id.
- **A proposal is deleted as *Delete proposal…* deletes it** (#2642; settled with the collector on
  2026-11-21 that the API deletes proposals too, the issue's *to be confirmed* points — it cannot be
  undone, and it is refused exactly where the app refuses, with the same sentences — implemented as
  written). `delete_proposal` is #2641's `deleteProposal` behind `refusingDomainGuards`, so a Sold
  proposal is refused with `proposalDeleteRefusal`'s sentence, asked inside the write's transaction;
  the lots go with it, a sold lot stays with its sale and a post's lots stay in the post, all by the
  domain. `preview_proposal_delete` is the dialog's read, `readProposalDeletion`, projected by the pure
  `proposalDeletionRecord` (`proposal-reads.ts`): the counts, `linkStopsWorking` on
  `proposalDeletionText`'s own condition, and the dialog's `confirmation` paragraphs — or, for a sold
  one, `deletable: false` and the `refusal` rather than an error, as the dialog shows it. A preview
  rather than a dry-run flag on the delete, as `preview_contact_merge` is beside `merge_contacts`. The
  delete's answer carries the counts the write found — `deleteProposal` now returns `soldLotsKept` and
  `postLotsKept` beside `deletedLots` — and the app's toast as `message`.

**The boundary is the import map in `tests/unit/agent-api-operation-boundary.test.ts`**: the six
proposal writes are reached from `operations/proposals.ts` alone, the API conversion must mark the
sale, and every other writer of `proposals.ts` and `proposal-handout.ts` — read off their exports by
verb — is out of every operation module: `moveProposal`, the unmarked
`convertProposalToSale`, the link's writers and the buyer's `saveProposalBuyerPick` (#2607 added
`save` to the verbs walked, which is what brought it in). `tests/integration/agent-api-proposals.test.ts`
drives the scenario through the real route. The trades' *no send-shaped name* guard and the sales'
*no sale-named write* guard exempt these operations by name, each saying why: a Proposal is not a
trade proposal, and the conversion records a sale as `sell_offer` does. `createProposalFromPost` joined
`PROPOSAL_API_WRITES` and `create_proposal_from_post` the trades' exemptions (#2608);
`tests/integration/agent-api-proposal-from-post.test.ts` drives #2608's *Done when*. `deleteProposal`
joined `PROPOSAL_API_WRITES` and `preview_proposal_delete` / `delete_proposal` the trades' exemptions
(#2642); `tests/integration/agent-api-proposal-delete.test.ts` drives #2642's *Done when*.

## Reading a contact (#2610)

**Two reads over the address book**: the people and firms the collection buys from, sells to, trades
with and bids at. The scenario is *what do we know about Jan, and what has he bought?*

| operation | writes | what it is for |
| --- | --- | --- |
| `find_contacts` | no | contacts by words in the name or full name, a role, a market or a Facebook profile link |
| `get_contact` | no | one contact as its edit dialog shows it, its Facebook profiles, and the numbers of what was done with it |

**`get_contact` is the one place a contact is read in full** — email, phone and notes included, which
the collector opened to the Assistant on 2026-11-21. Everywhere else a contact stays two fields: a
seller, a buyer, a proposal's contact, a trade's partner in the vocabulary. `find_contacts`' row is no
wider (`id`, `name`, `fullName`, `roles`, `market`, `path`): a list is how a contact is found, not how
one is read. The projections in `contact-reads.ts` name their fields, and the unit test checks that
the domain read's extra fields (`collectionId`, `referenceCount`) do not pass through.

**The contact is `getContactListItem`**, the read behind the contact's page and its *Edit* dialog, so
the agent is told what the collector sees. `auctionPlatform` — the platform the contact was last
tracked on at auction, remembered by the app rather than set in the dialog — is read beside it.

**What was done with the contact is numbers, newest first**, narrowed as the contact's page narrows
it: `purchases` are the orders it supplied — never a trade's incoming half, which is under its trade,
so `list_purchases` with `seller` can name one more than `get_contact` does; `sales`, `trades` and
`proposals` by their numbers; `auctionSales` by `id`, `name` and `status`, since they have no number;
`conversationEntries` as a count. The list operations narrowed to the contact read each in turn. A
buyer of three hundred sales is three hundred short integers rather than three hundred rows. **The
contact page's figures for a period** (spent, earned) are not here — the collector's call on #2610.

**Roles are words**, `seller`, `buyer`, `exchange_partner`, `auction_house` and `other`, in the
dialog's order — the same spelling for `role=` and for the answer.

**A contact is named as every other operation names one** — `resolveSeller`, an id or what it is
filed under or its full name exactly — over every contact, whatever its roles. An unknown name is
refused with the close ones and pointed at `find_contacts`: `resolveSeller` takes `null` as its
newcomer for a read, so the refusal names no operation that would create somebody. A Facebook profile
is looked up through `find_contacts`' `facebook_profile`, normalised as *Sell* normalises one (#1777),
rather than in the path, where a link does not sit well.

`tests/integration/agent-api-contacts.test.ts` drives both through the real route on a *read only*
token: *buyers in market DE*, a contact read in full, a trade's incoming half left out of the
purchases, and a contact of another collection unseen.

**The language (#2603) joined `get_contact` with #2611**: #2610 landed before the column existed.

### Making and editing a contact (#2611)

| operation | writes | what it is for |
| --- | --- | --- |
| `create_contact` | yes | a contact with any detail the dialog takes — the language, the defaults and Facebook profiles included |
| `update_contact` | yes | the fields named, roles, Facebook profiles added or removed; `clear` empties a field |

The scenario is *Jan's email is …, he reads German, ship him at 5 EUR*. The collector opened every
detail to the Assistant on 2026-11-21, the language included — replacing #2609's *the API does not
set a contact's language*.

**The writes are the dialog's own**, `createContact` and `updateContact`, so a change is refused
where the dialog would be, with its sentence: a name already taken, a Facebook profile on another
contact (named), a market or a language that is not a code, a free-extras figure out of range. Two
refusals are the API's, because the dialog has no way to say them: **an amount the dialog's field
would drop silently** (`amount()` in `contacts.ts` turns `five` into *not recorded*) is refused with
its parameter named, and **a seller's field on a contact that sells nothing** — the market and the
four auction defaults, which the dialog offers a seller or an auction house alone — is refused rather
than stored where no screen shows it. When `roles` leaves a contact neither, those five are cleared,
as the dialog clears them on save.

**An edit changes only the fields named**, unlike the dialog, which saves every field it shows: the
handler reads the contact, lays the named fields over it and hands the whole to `updateContact`, so
an agent cannot wipe a field it was not told about. A body's `null` reads as *not sent* (#706's
parser), so emptying a field is `clear`, as on `update_conversation_entry`. `roles` replaces the set;
Facebook profiles are `add_facebook_profiles` and `remove_facebook_profiles`, and removing one the
contact does not hold is refused with the ones it does.

**Creating keeps today's guard** (#1390's): the same name, ignoring case, is refused with that
contact's id and pointed at `update_contact`; a name — or the full name — close to somebody known is
refused with the candidates until `different_person` says otherwise. `create_seller` and
`find_or_create_buyer` stay: they are the narrow creates a purchase and a sale reach for, and
`/api/v1` only grows.

**Every write leaves a note in the contact's conversation log** — `direction` *note*, `channel`
*other*, marked *Assistant* — naming what changed in the summary and stating each field from its old
value to its new one in the quote, so the contact's page shows it and a wrong one can be put back.
The collector chose the log over a change history of its own (2026-11-21). The note is computed from
the contact as `contacts.ts` reads it before and after, so it states what was stored, normalised, and
a write that changed nothing leaves none. It goes through `writeAssistantEntries` in
`operations/conversation-log.ts`, which keeps the log's writes in that module (#2149's boundary test);
the contact write and its note are two transactions, the note second.

`tests/integration/agent-api-contact-writes.test.ts` drives both through the real route: the
issue's three *Done when* — Jan's email, language and shipping with the note naming them, a phone
edit leaving every other field as it was, a profile on another contact refused with its name — and
the guards beside them.

### Merging two contacts and deleting an empty one (#2612)

| operation | writes | what it is for |
| --- | --- | --- |
| `preview_contact_merge` | no | what *Merge with…* shows: the merged contact, the details it gains, the counts that move |
| `merge_contacts` | yes | the other contact merged into the one named, as *Merge with…* does |
| `delete_contact` | yes | a contact with nothing filed under it deleted; any other refused with what it holds |

The scenario is a buyer bidding from a second Facebook account, or a contact made twice. The
collector settled on 2026-11-21 that the API merges and deletes contacts.

**The merge is the app's own `mergeContacts`** and the preview its dialog's: `getContactMergePair` for
the counts and `mergedContactDetails` (`contact-merge-rules.ts`) for the contact as it will be, so the
preview and the write cannot disagree about the rules. The path names the contact that **remains**;
`other` is the one merged away. `changes` in the preview is `contactChanges` from #2611, from the
remaining contact to the merged one — the same field list the note states. **A merge cannot be
undone**, as in the app, so it is noted on the remaining contact's conversation log, the Assistant's:
the summary names the contact merged away and what moved, the quote its id and each detail taken,
old to new. The merge and its note are two transactions, the note second, as #2611's writes are.

**The delete takes only an empty contact** — no purchase (a trade's incoming half included), sale,
trade, proposal, auction sale, price observation or conversation entry. This is stricter than the
app's `deleteContact`, which refuses only purchases and takes a contact's proposals and conversation
log with it: a contact with history is merged, never deleted, so nothing filed under it is lost. The
refusal names each record by its number — *sale 20* — and points at `merge_contacts`.
`deleteEmptyContact` in `contacts.ts` repeats the check inside the delete's transaction, so a record
filed between the two refuses the delete rather than going with it. The Facebook profiles go with the
contact, and the answer names them.

`tests/unit/agent-api-operation-boundary.test.ts` holds `mergeContacts` and `deleteEmptyContact` to
`operations/contacts.ts` and keeps the app's `deleteContact` out of every operation module.
`tests/integration/agent-api-contact-merge.test.ts` drives the three through the real route: the
preview writing nothing, the merge matching it with the Assistant's note on the remaining contact,
a contact with one sale refused with the sale named, and an empty one deleted.

## The conversation log (#2149)

**What was said with a buyer, read and written in full** (ADR-0073). The log is mostly the
Assistant's to keep — it reads a Messenger thread, an e-mail or the marketplace's messages and
records what was agreed — so every act the card on a sale or a contact offers the collector is an
operation here, from the first release:

| operation | writes | what it is for |
| --- | --- | --- |
| `list_conversation_entries` | no | a buyer's conversation, one sale's entries, or a search by words, channel and days |
| `add_conversation_entries` | yes | a conversation read at once, up to 50 entries, each answered `recorded` or `refused` |
| `update_conversation_entry` | yes | a correction, only what is sent; `clear` empties the quote or the link |
| `move_conversation_entry` | yes | to another sale of the same buyer, or `none` |
| `delete_conversation_entry` | yes | one recorded by mistake |

**Every write is the card's own**, `conversation-log.ts`, and the API's writes are marked
`assistant`. **Nothing waits for review**: an entry changes no sale, status or amount, so it is a
record rather than an act, and the *to review* marker (#1948) is the sales' and not the log's.
`tests/unit/agent-api-operation-boundary.test.ts` holds both: the writes are imported by
`operations/conversation-log.ts` alone, its one create passes `"assistant"`, and
`keepConversationWithBuyer` — the domain's own repair when a sale's buyer changes or sales merge —
is reached by no operation module.

**Three things are decisions rather than plumbing.**

- **An entry is a string with a field per line**, `name=value`, rather than the `;`-separated
  pairs of the price observations and the catalogue cells (`conversation-log-reads.ts`). A summary
  and a quote are free text, and a `;` in what a buyer wrote is ordinary; a line not starting with
  a field's name continues the field before it, so a quote may run over several lines. The type
  set stays #706's — scalars and string lists — rather than growing an object type for one batch.
- **A buyer is named as the sale operations name one** (`resolveSeller` over the buyers), **or by
  their Facebook profile link** — the issue's *as `Sell` finds one* (#1777). Nobody is created:
  `find_or_create_buyer` is that act. Without `buyer`, a call's `sale` supplies its buyer.
- **A sale is named by its number** (`12`, `s12`, `#12`) or its id, and a sale of another buyer is
  refused — per entry in a batch, for the whole call where the call names it. The domain checks it
  again, so the card cannot do what the API refuses.

**The search is the domain's**: every word must appear in the summary or the quote, ignoring case;
`from` and `to` are whole days in UTC. `tests/integration/conversation-log.test.ts` drives the five
through the real route, a read only token reading and refused the four writes.

### An entry's files (#2150)

| operation | writes | what it is for |
| --- | --- | --- |
| `add_conversation_entries` `files` | yes | the files that came with the conversation, each naming its entry by `entry=` (its place in `entries`) |
| `attach_conversation_files` | yes | up to 10 files to one entry afterwards, each answered `attached` or `refused` |
| `remove_conversation_attachment` | yes | one attached by mistake; the entry stays |

**A file is bytes, and this is the one place the surface takes bytes in.** *Photos are URLs, never
bytes* is about what the agent **reads** — its context is the constraint — and holds here: an
entry's `attachments` are `name`, `type` (`image` / `pdf`), `bytes` and a `url` on the attachment
route (`agentConversationAttachmentUrl`, beside `agentPhotoUrl`), which takes the same token, so a
*read only* token lists and fetches. **Sending** has no such option: a file the agent read in a
Messenger thread exists nowhere the app could fetch it from, and a URL to download would make the
app fetch an address an agent chose. So a file is **base64 inside a string of the entry grammar**
(`name=`, `data=`; a `data:…;base64,` prefix is read past and the base64 may wrap), which keeps #706's
type set — scalars and string lists — and is the one spelling an MCP client can send as well. The
decode is **strict** (`decodeAttachmentData`): `Buffer.from` skips what it cannot read and would
store a damaged file without a word.

**What a file is comes from its bytes** (`sniffAttachment`), never from the name: pictures (JPEG,
PNG, WebP) and PDFs, at most `MAX_UPLOAD_BYTES` each and 20 per entry. **Each file is answered on its
own**, as an entry of a batch is — `attachFilesTo` attaches them one at a time through
`addConversationAttachments`, the card's own write — and a file for an entry the batch refused is
refused with it. `tests/unit/agent-api-operation-boundary.test.ts` keeps the two writes
(`addConversationAttachments`, `removeConversationAttachment`) in `operations/conversation-log.ts`
alone; `tests/integration/conversation-attachments.test.ts` drives them through the real routes,
fetches a file with a read only token through the attachment route, and refuses that token both
writes.

**The attachment route lets a sent bearer token decide alone** — the link is one this surface hands
out — through `resolveAgentApiCaller`, and must be the URL's collection; without a token the
screen's session decides. That keeps the route testable without a request scope, which
`resolveCollectionOwner`'s session lookup needs.

## Wants and checklists

**The want operations were removed in #3133** (the owner, 2026-12-13; [ADR-0088](../decisions/0088-wants-retired.md)): `list_wants`, `match_wants`, `create_want`, `update_want`, `preview_missing_wants` and `add_missing_wants` no longer exist, and `find_checklist_gaps` stays without `alreadyWanted`, re-homed on `src/lib/checklist-gaps.ts`. What follows about wants is history only.

**Three operations, opening the third of the workflows** (#712): *what am I looking for,
what does a counterparty have that answers it, and what is this set still missing.* All three are
`read` scope and none of them writes.

| operation | what it is for |
| --- | --- |
| `list_wants` | the want list, each row with its acceptance sets and what is already held of its stamp |
| `match_wants` | stamps a counterparty holds, at a stated grade, against the open wants |
| `find_checklist_gaps` | what a series' checklists are missing, per checklist |

**Everything here is `src/lib/` exposed rather than reinvented**, which is #710's rule and the one
to keep. `list_wants` is `listWantsPaginated`; `match_wants` is `wantMatchesCopy` — the intake
review's own predicate — through `findWantsMatching`; `find_checklist_gaps` is
`previewIssueMissingWants`, which reads held-ness through the variant rollup (#661) exactly as the
completeness card does. **A second matching rule would be the defect**: the agent and the screen
would come to disagree about what satisfies a want or what a checklist is missing, and nothing would
ever go red over it.

**Two things were added, both beside the reads they belong with**, which is #711's move for
`countOffers`: `countWants` in `wants.ts`, and `findWantsMatching` — the body of
`findWantsSatisfiedBy` with the key made the caller's, because the intake review keys by `itemId`
and a counterparty's material has no `Item` to key by. `findWantsSatisfiedBy` now passes its own
`itemId` as that key, so there is one implementation and not two.

### The issue's four bullets became three verbs, and the two that merged are the interesting ones

#712 asks for *list and read wants*, *match wants against stock — the collector's wants against what
is held, and the mirror direction for a trade*, and *checklist gaps: what is missing from a
checklist, and which held copies would fill one*.

**There is no *read one want* operation.** A `list_wants` row is the whole want — its acceptance
sets, its urgency, its note, its catalogue range — so a detail verb would answer a question the row
already answers, and `stamp_id` narrows the list to one stamp's wants when that is what is wanted.

**And *the collector's wants against what is held* is answered by the row rather than by a verb**,
which is #710's own move said again: a holdings row states its own `location`, so there is no *where
is this copy* operation, and an unlisted-copy row states its own worth (#711), so there is no *what
is this copy worth* one. Every want row carries **two** tallies — `copiesOfStamp`, everything held
of the stamp whichever want it answers, and `copiesMatching`, only what would satisfy *this* want —
and **they are never merged** (#532): a used copy in the post satisfies a want for "anything" and a
mint-only want not at all, so one figure would tell a collector to stop chasing the mint copy they
were right to chase.

**`match_wants` is the mirror direction, and it takes one grade for a batch of stamps.** A want
accepts a *set* of grades, so *would I want this* is unanswerable about material whose grade is
unstated — hence `condition` is required — and the parameter types on this surface are scalars and
string lists rather than objects (#706), so a batch is *these stamps, in this grade* rather than a
list of rows. An agent asks twice for a partner offering some mint and some used.

**A stamp id that is not in this collection is refused rather than answered short.** A row simply
missing from the result would read as *not wanted*, which is the one wrong answer an agent cannot
tell from a right one. An empty `wants` array is the opposite: *no* is the answer that was asked for.

**And *which held copies would fill a checklist* is `list_holdings` with the same `issue_id`**
(#710), whose rows already state their copy ids, grades and filing places. `find_checklist_gaps`
answers the half that has no other home — which members are missing — and the result description
says where the other half lives.

### What an acceptance set says, and the one place this contradicts #710

**An empty acceptance set means *any*** (ADR-0032 §1), and that is the single most misreadable thing
about a want: an agent handed `"conditions": []` reads it as *accepts nothing* about half the time,
and then tells the collector that a want they can plainly satisfy cannot be. So an unnarrowed axis
comes back as `["(any)"]`.

**The null members are spelled rather than dropped, which is the opposite of what a copy does** —
`collection-reads.ts` drops a null certificate and a null format because on a copy the null *is* the
whole answer, so its absence says exactly what spelling it would. Here the null is **one member of a
set**, and dropping it changes the set outright: `{null, "PZF"}` means *uncertificated, or with a
PZF certificate*, and dropped it reads as *PZF only*, which is a different want. They are
`"(no certificate)"` and `"(single)"`, and **the parentheses are load-bearing**: nothing stops a
collector naming a certificate status `No certificate`, and a bare word would be indistinguishable
from that row's own name.

**The way to *send* those values is to leave the parameter out**, since a null certificate and a
null format have no dictionary row to name. The read spells them and the write omits them, and that
asymmetry is stated on both.

**"At least this grade" is inexpressible and is not missing** (ADR-0032 §1). `StampCondition.sortOrder`
is display order, `U` and `MNG` are cancellation and gum rather than two points on a scale, and
`CTO`/`FDC` are on no scale at all — so a minimum-quality rule would invent an ordering the
dictionary does not guarantee. An upgrade needs no concept of its own: a used copy against a
mint-only acceptance set simply does not satisfy the want.

**There is no price on a want and `catalogRange` is not one.** A max price was built and dropped
before it meant anything (`20260811140000_want_drop_max_price`), because a want has no date and a
figure on it is a price opinion frozen the day it was typed. The range is computed now, over the
combinations the want accepts, and **it never travels without `pricedCombinations` /
`acceptedCombinations`** — `valuation.md`'s standing rule, because a range built from one
combination in twenty-four is real and is not the whole story.

### The checklist gap is per checklist, and *already wanted* means something narrow

**Per checklist and never over an issue's merged membership** (#531, #661). Which member a variant
copy answers for is a question about *one* membership: a `226yw` copy answers the basic list as `226`
and the specialized one as itself. Asked of the union it would answer for the specialized list and
leave the basic list's umbrella looking missing — wanting a stamp the completeness card on the same
screen calls held.

**`alreadyWanted` means an open want on the same wide-open terms**, which is `wantGapForStamps`'s own
rule rather than a simplification of it: a second want for "anything" beside a want for "anything"
says nothing the first does not, while a mint-only want beside it is a *different intent* about one
stamp. Mirroring it here is what keeps this answer and the *add what is missing* button from
disagreeing, and the operation's result description says so in as many words so that an agent does
not read a marked-absent row as *nobody is looking for this*.

**There is no operation that creates, narrows or closes a want**, and that is absence rather than an
oversight. ADR-0032 §7 makes closing and narrowing the collector's decision at the moment a copy
reaches their hands — *nothing closes automatically, because that would discard a record of intent* —
and an agent is not that moment. The gap generator is the same decision one level up: a button the
collector presses on the completeness card, having looked at it.

### Writing wants (#2981)

**The owner lifted the absence above on 2026-12-11** — "let's do the coverage", approving the MCP
coverage analysis's first batch, whose second item was wants writes. #712's reason was that closing
and narrowing belong to the moment a copy reaches the collector's hands (ADR-0032 §7); that still
holds of the intake review, and nothing the agent writes closes a want *on its own*. What changed is
that the collector may now ask an assistant to keep the list, and each write is a screen's own act —
the add form, the edit dialog, the row's close and reopen, *Add missing to want list* — through the
function that screen calls, so no second rule about what a want accepts or what is missing exists.

**A write takes the read's own tokens.** #712 told an agent to leave a parameter out to send a null
member, which was enough while nothing wrote; a write has to be able to say *none, or PZF*, and
leaving the parameter out cannot. Taking `(any)`, `(no certificate)` and `(single)` back as written
lets an agent copy one want's terms to another without translating. `(any)` beside a value is
refused rather than read either way, because *any, and MNH* took two decisions and only the caller
knows which it meant.

**Close and reopen became `update_want`'s `status`, not `set_want_status`.** The issue first named a
tool of its own at `/wants/{id}/status`; #712's integration guard fails on any path containing
`status`, `close`, `share` and the rest, because those are the shapes of moving a trade's lifecycle.
Loosening that guard for wants would weaken the one check that catches a trade verb added by
accident, so the tool folded into the edit instead — one fewer tool, and the guard unchanged.

**The run takes issue ids, not the Issues list's query string.** The screen names its run by the
very string its rows were read with (#2664), which an agent has no list to read from; `list_issues`
already answers *which issues are in Poland 1950–55*, so the run takes what it returns, capped at its
page of two hundred. An issue id that is not the collection's refuses the run instead of shortening
it, because an issue silently left out reads as *nothing missing there*.

## Working on trades

**Nine operations, answering the rest of the third workflow** (#712): *read an exchange, build both
its sides, and see whether it balances.* Five of them write.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_trades` | no | the exchanges, narrowed to a stage, a partner or one trade number |
| `get_trade` | no | one exchange with its terms and its sections |
| `list_trade_lines` | no | one side of one section, each row with its own catalogue value |
| `get_trade_balance` | no | both sides in both valuations, the verdict, and what is blocking |
| `create_trade` | yes | a new **draft** exchange with one section |
| `add_trade_give_lines` | yes | promise particular copies |
| `serve_trade_requirement` | yes | *they asked for this stamp in this grade* — the resolver picks the copies |
| `add_trade_receive_lines` | yes | ask for a stamp, or a whole set, in a grade |
| `remove_trade_line` | yes | take a line off, which is the other half of making it balance |

**Everything here is `src/lib/` exposed rather than reinvented.** `create_trade` is `createTrade`;
the give verbs are `addTradeGiveLines` and `addTradeGiveLinesFromRequirement`; the receive verb is
`addTradeReceiveLines`; the balance is `readTradeBalance` whole. **Nothing here computes a figure or
decides a rule**, and one addition — `countTrades`, with `buildTradeListWhere` extracted so the
count and the page cannot narrow differently — went into `trades.ts` beside the read it belongs with.

**`list_trades` and `create_trade` are additions to the issue's verb list**, and both on grounds
#711 already settled. `search_collection` reaches stamps, issues and copies and nothing else, so
without `list_trades` every other verb here is callable only on a trade drafted in the same session
— `list_offers`' own argument. And the *Done when* asks the agent to leave a **drafted, balanced
trade behind**, which needs something to leave it on: `create_trade` is `draft_offer`'s analogue,
making a `preparing` trade with one section and nothing that reaches anybody.

### No operation sets a line's manual value, and that is a refinement rather than a gap

#712's *add and adjust trade lines* arguably asks for one, and two arguments keep it out.

**The decisive one is the contract at the top of this page.** `/api/v1` only ever grows: once an
operation is published its name, its parameters and the meaning of its answer are fixed, and a break
is `/api/v2`. The two directions are therefore **not symmetrical** — leaving it out is reversible
next week and publishing it is not — so absent a positive reason to ship it now, out. **The bound is
worth stating, because without it the argument refuses everything**: every operation here is equally
irreversible, so this decides nothing on its own. It decides *this* case because the positive reason
is weak, which is the second argument.

**And the second is what makes it weak.** `trades.md` keeps the manual value narrow on purpose —
*the default reflex stays type the price on the stamp*, a price being a property of the stamp rather
than of a line — so **an agent reaching for it would be an agent making the valuation gate pass
rather than making a trade balance**. The gate exists because a trade whose lines carry no figure
cannot be judged, and a typed number clears the refusal without answering it. `get_trade_balance`
names the blocking lines instead, so the agent hands them back and the collector prices the stamp;
the figure is then true on every screen rather than true inside one trade.

The same reasoning leaves out *restate a receive line*: removing and re-adding is the same act, and
the only thing lost is the line's `position`, which nothing sorts by — the screen groups rather than
ordering by hand (#637).

### A section is the unit, and the two sides are read one at a time

`list_trade_lines` takes a **section** and a **side**, which looks like a restriction and is the
model showing through. `listTradeLinePage` is per `(section, side)` by construction, because the two
sides are **two independent bags with no pairing between them** (ADR-0039 §2) and a section is the
unit a collector reasons in. Reading a whole trade in one call would mean writing domain logic in an
operation, which is exactly what this page forbids. `get_trade` lists the sections with their ids
and their counts, so the agent knows how many calls that is — usually two.

**It is read flat, with no grouping levels.** The screen nests by area › year › issue › grade because
a collector reads a column; an agent reads rows, and every heading would be paid for twice.

**A give row names a copy and a receive row does not**, and rendering the second as a copy row would
print an empty copy number and five blank slots and call that consistency. A give line's `quantity`
is always 1 — a multiple is one copy in one format, never N singles (ADR-0020) — and a receive
line's is any number, which is why a section's `receivePieces` and `receiveLines` are two figures.

**`fulfillment` is read and never written.** Recording what actually moved is after the handshake
and is past this surface's boundary, so every line reads `pending` until the collector says
otherwise on their own screen.

### The row states its worth and the balance states the judgement

**A line row carries its own `catalogValue`, per piece**, and carries no verdict; `get_trade_balance`
carries the totals, the verdicts and the blockers and does **not** repeat the per-line figures. Two
readings of one question in two responses is how they come to disagree, and the balance read's own
`lines` array is unpaged besides, which the cursor convention forbids.

**The two valuations are never merged** (ADR-0039 §7). `own` is the collector's own figure in the
collection's `baseCurrency` and `agreed` is the figure in the catalogue both sides named, in
`tradeCurrency`. Two fields of two units, labelled apart wherever both appear, because the failure
the whole engine exists to prevent is somebody one day adding 340 to 78.

**A missing figure is counted, never summed as zero.** `ownMissing` is what the gates refuse on, and
a total that quietly assumed nought would read as an answer while being a guess.

**Both modes are computed and `balanceBy` says which is the verdict.** The piece count is a fact
whatever the trade is judged on, and the own-valuation skew is computed in **both**, because *am I
giving away a thousand for ten* is a question a piece-count trade gets wrong just as easily.
`ownWarn` is a **warning and never a block**: a deliberately uneven exchange is a normal thing.

**`blockers` names the lines by id**, and is empty-lined for the one fault that is the trade's rather
than any line's — a value-balanced trade naming no agreed catalogue, which `create_trade` refuses up
front rather than leaving to the first balance read.

### What the projection drops, and why that is the guard

**`get_trade` does not carry the trade's share block.** `TradeData.share` holds the address the
partner opens the list at (#640), and handing an agent that address would hand it the one thing this
issue's boundary exists to keep out of reach — a `where` and a `select` are depth behind a mapper
that names its fields, which is #708's measured lesson about the platform vocabulary. **Do not
replace that mapper with a spread**, and the integration suite mints a real share token and searches
the whole response for it rather than testing a fixture that never had one.

**The agreed catalogue is named by its canonical name in all three places, and that was a real
disagreement rather than a tidy-up.** `TradeData.catalogVendorName` is the vendor's **abbreviation**
(`Mi`) because that is what a trades row has room for; `TradeBalanceRead.agreedCatalogVendorName` is
the vendor's `name` (`Michel`). Published as they stood, `get_trade` and `get_trade_balance` would
have called one catalogue two different things, and neither would have been the value
`get_collection_vocabulary` tells the agent to send back (#708: `name` is the canonical value). It
is resolved off the vocabulary in the operation. **Found by the integration suite disagreeing with
itself**, which is the argument for a test that reads two operations' answers in one sequence rather
than asserting each alone.

### Refusals, and the one place this differs from #711

#711 had `OfferActionBlockedError` to catch. **The trade domain throws a plain `Error` with a
sentence written for a collector**, and #706 deliberately does not relay one of those — an internal
message may carry an internal identifier and spends an agent's context on a sentence it cannot act
on. So the inputs an agent controls are checked in the operation, against the domain's own **pure**
answers: `isTradeContentEditable` for the lock, `resolveVocabularyValue` for every dictionary value,
and a collection-scoped `findFirst` for every id. That is not a second rule; it is the same rule read
early so the refusal can be written for the caller, which is `set_offer_text`'s `regeneratable`
pre-check said again.

**The lock refusal names the step that would unfreeze it and says the agent cannot take it.** From
`agreed` the list is what two people shook hands on, and reopening it is the collector's decision.

### Silence means two opposite things on the two write paths, and both are the domain's

**On `serve_trade_requirement` an unstated certificate or format means *anything will do***; on
`add_trade_receive_lines` it means **no certificate** and **single**. That looks like an
inconsistency and is the difference between the two acts. A requirement **narrows a search** over
copies the collection holds, and a wish list that says nothing about a certificate would refuse a
certificated copy the partner would have been delighted with (#659's `GiveAxisNarrowing`, whose three
states exist for exactly this). A receive line **describes a piece**, and there a null *is* a value —
"no certificate" (ADR-0006 §2) and "single" (ADR-0020). Both are stated on the parameters rather than
left to be inferred.

### A gap is an outcome, not an error

`serve_trade_requirement` reports every requirement's own outcome — requested, served, missing —
**including the ones nothing served** (#659). *You do not hold this in this grade* is what the
collector sends back to the partner, and on an imported wish list it is the main output. A refused
copy comes off the resolution that chose it, so the report says *served 2 of 3* rather than claiming
a line that does not exist.

**Which copy goes is #659's order and never the agent's**: one already marked for trade, then a plain
single, then one with a picture, then the lowest copy number. N takes N distinct copies and no copy
serves two requirements. An agent choosing for itself would be a second ranking rule, and a bad trade
is what a wrong one costs.

## Deciding whether an auction is worth looking at

**One operation, answering a fourth workflow — and the first that is a query about something the
collection does not hold** (#1168). `recommend_bid` is `read` scope and writes nothing.

| operation | writes | what it is for |
| --- | --- | --- |
| `recommend_bid` | no | what a described lot would be worth bidding, before any of it exists here |

**The workflow decides the shape, and it is worth stating before the mechanics.** The agent is at an
auctioneer's page. Nothing exists in Stamporama — no lot, no sale, no `AuctionLotLine` — and it has
the description of a stamp and an opening price. It wants one thing: **if the opening price is above
the recommendation, drop it and move on.** So this is a **stateless query** rather than a read of a
record, and `writes: false` is literal — it stores nothing at all, not even the question.

### Why the agent must not do this arithmetic itself

`find_unlisted_copies` hands it `catalogValue` and `marketValue` and its own description says what
they are: *"they answer different questions, so both are given and neither is a recommendation."* A
bid recommendation is arithmetic **over** those — an anchor per line, quantity multiplying it
(ADR-0020), a band in percent of the fair figure (#508), and the buyer's premium subtracted to get
from an all-in valuation to the hammer price that may be typed. An agent reconstructing that from
two numbers would be **a second valuation rule beside the existing one**, which is this page's own
prohibition and the defect class no test can see.

### It is lot-free by extraction, not by copying

**`auction-lot-anchors.ts` was keyed on lots and is not any more.** `resolveAuctionLotAnchors` and
`valuateAuctionLotLines` both took lot ids, and the tempting answer — a parallel lot-free path — is
exactly the second anchoring rule the issue forbids. What was done instead:

- **`lotLineValueOf`** (pure, `auction-lot.ts`) is the three-outcome catalogue rule — *unpriced*, a
  figure, and *unconvertible* — stated **once**. Both `valuateAuctionLotLines` and the lot-free
  `valuateLineSpecs` call it. It is three lines of arithmetic and it is extracted because it is the
  whole of the valuation rule sitting above `valuateItemRows`: a second copy is how one surface
  comes to call a line unpriced while the other calls it unconvertible.
- **`AnchorableLine`** (`auction-lines.ts`) is what the anchoring rule actually reads off a line —
  a `stamp × condition × certificate × format × quantity` with its catalogue value resolved.
  `AuctionLotLineItem` **extends** it rather than merely resembling it, so the fit is a compile
  error away rather than a coincidence.
- **`loadAnchorContext` + `anchorLine`** are `resolveAuctionLotAnchors`'s own body, lifted. The lots
  screen goes through them and so does the agent. **Batching is unchanged**: one market read, one
  rate map, one ratio load and one ownership count cover a whole page of lots, which a
  per-composition extraction would have turned into four queries per row.
- **`recommendBid` is reused unchanged.** It was already pure and already lot-free — `BidLine` is
  `{quantity, anchor, source, unconvertible}` and names no record — which is what made this issue
  cheap.

**The point is not tidiness.** If the agent's answer and the lot row's answer could diverge, nothing
would ever go red over it. One function is the only form of that guarantee this repository can have.

### The four questions the issue named, and what each was answered with

**Currency: the caller names one, defaulting to the collection's base currency.** The three figures
are all-in in *some* currency and the fees are in that same one, so answering in the base currency
about a house listing in EUR would be arithmetic on nothing. Base is the default because it always
has a rate and because it is the one currency `get_collection_vocabulary` already hands over as a
scalar. **`unconvertible` survives it and is not collapsed into *no price***: a market median with
no rate into the currency asked for is reported unconvertible, exactly as a sale currency with no
rate behaves on the lots screen.

**One rate does both halves, which is worth saying because ADR-0029 §5 invites reading it as two
rules.** §5 says catalogue anchors need no conversion because they already roll up in the sale's
currency — true of `auction-lot-anchors.ts`, and true because `valuateAuctionLotLines` has *already*
applied that same base → target rate by the time a line arrives. It is a statement about that module
rather than about the pipeline, and the lot-free path applies the rate in the same place.

**Fees: two optional parameters, and the answer echoes what it used.** With no premium,
`maxBidWithin` returns the all-in figure itself, so `bid` equals `allIn` and an agent reading only
the hammer price would bid the whole fair valuation and pay the premium on top — **omitting fees
overstates what may be bid**, which is the wrong direction for a control whose job is to say *do not
bother*. It cannot be defaulted: there is no sale, and the only place a premium lives is the seller,
which would mean naming one. Requiring it would make an agent invent a number it does not have. So
the answer carries `premiumPercent` / `premiumFixed` back, and **the overstatement stops being
silent**, which is the half that was actually wrong. No shipping parameter — `recommendBid` strips
it deliberately, a parcel shipping once however many lots are in it.

**Naming the stamp: `search_collection`, and #708's resolver is not the route for this half.** The
issue points at #708's name-or-id resolver, and it is right about three of the four axes and wrong
about the fourth. #708 resolves per-collection, **cuid-keyed vocabularies**; a stamp is not one of
them and has no entry to match a name against. The established route for a stamp id here is
`search_collection` (#710) — what `list_wants`, `match_wants`, `list_holdings` and
`find_checklist_gaps` all say — and it searches catalogue numbers over free text, which is exactly
what the agent holds at an auctioneer's page. `resolveVocabularyValue` owns the grade, the
certificate and the format.

**Several lines, in `match_wants`' shape.** An auction lot is usually a run, `recommendBid` takes a
list and ADR-0029 §6 makes a lot the sum of its lines. #706 keeps parameter types to scalars and
string lists, so a per-line object would mean widening `ParameterType` across four modules for one
operation; `match_wants` met the identical problem and answered it with a list of stamps at one
stated grade, and this takes the same shape plus a `quantity` applying to each.

**What that cannot express is a lot mixing grades, and it is said on the operation rather than left
to be found** — `agent-api.md`'s own move for *"at least this grade" is inexpressible and is not
missing*. It also cannot be worked around by calling twice and adding: **a fixed premium is charged
once per lot, so two answers are not additive.** Both sentences are in the result description,
because that is what a model actually reads.

### A grade the description does not settle is a range, never a guess (#1623)

A listing often does not say the grade: *Czysty* (unused) is MNH or MH, and the two can differ
twofold. So the grade can be said **one of three ways, and exactly one**: `condition` (one grade),
`possible_conditions` (two or more — a set of one is that grade) or `condition_unknown=true` (any of
the collection's grades). Neither is refused for being vague; sending none, or two, is.
`condition` went from required to optional for it — a loosening, so every call that worked still
works, which is `/api/v1`'s only-grows rule.

**The answer is the lot screen's own range** (`lotLineRangeOf` in `auction-lot.ts`, `anchorLine`):
each line is anchored **at each grade it may be in**, by the one anchoring rule, and the plain
`floor` / `fair` / `walkAway` are the **low end** — the cautious figure an opening price is compared
with — while `high` holds the same three at the top. Each line names its `possibleConditions` and
carries `unitValueHigh`. A grade nothing prices is left out of the range rather than emptying it,
the rule the collector chose for the catalogue range on 2026-10-04. `high` is absent when the answer
is one figure, so a caller that never sends a set sees exactly the shape it always did.

### The three unanswerable cases stay three answers

This is the requirement the whole response shape is built around, and `BidRecommendation` already
separated them — what #1168 had to do was carry the distinction out to the wire and into the
`description`:

- **no anchor at all** — `unanchoredLines`. Nothing prices the key and nothing was ever recorded
  against it. The anchored lines still sum, and the count is what says the total is partial.
- **an anchor with no rate** — `unconvertibleLines`. There *is* a figure and it cannot be stated in
  the currency asked for. Calling it unpriced would send the collector off to enter a value that
  already exists, which is the distinction `LotLineValue.unconvertible` has carried since #353.
- **a figure the fees alone consume** — a level whose `allIn` is stated and whose `bid` is
  **absent**. It is a real answer and emphatically not a zero: at that premium no hammer price stays
  inside the figure, which is the clearest *do not bother* there is and would read as *bid nothing*
  at `0.00`.

A fourth case looks like one of these and is not: **no line anchored at all**, where `fair` is null
outright and all three levels are absent. ADR-0029 §1 is explicit that a lot whose composition is
entered but unpriceable is *unanswered, not worthless*.

**And a stamp that is not in this collection is refused rather than dropped.** A line silently
missing from the sum would make `fair` read as the lot's worth while describing a smaller lot —
`match_wants`' own rule and #710's *a scope that names nothing is a refusal, never an empty answer*,
with the refusal naming `search_collection`.

### What it deliberately is not

**It creates nothing.** No lot, no sale, no `AuctionLotLine` — *this workflow exists precisely
because none of that has happened yet*. *There is no operation that reads existing lots and their
recommendations either; exposing the auctions area to the agent is #1036 and is a separate and
larger question* — quoted, because #1036 has since landed, narrowed by the collector to three reads
that state no recommendation (*Following the auctions already tracked*, below). And nothing here
changes how the lot screen computes its own figures — it now
computes them through two functions that were lifted out of it, and the figures are the same ones.

## Following the auctions already tracked

**Three operations, and all three read** (#1036). The agent's first consumer reads a daily mail of
new Allegro listings, and until #1036 it could not tell a listing it reported yesterday from a new
one, could not say where the collector's open bids stood, and recommended the tenth lot as readily
as the first because it did not know what was already committed.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_auction_watchlist` | no | the open lots: closing time, the auction's bid, the collector's bid and ceiling, leading or outbid, and whether a condition is still to settle |
| `summarize_auction_exposure` | no | what those lots can cost — *Committed* and *At ceiling*, in the base currency |
| `find_tracked_auction_lots` | no | links or offer numbers in; *tracked*, *not tracked* or *unrecognized*, and which lot, out |

**Everything here is `src/lib/` exposed rather than reinvented, and for these three that is the
requirement rather than the habit.** The issue says an agent and the screen must not be able to
disagree, so they are `listAuctionLots` + `countAuctionLots`, `auctionLotExposure` and
`findLotsForListings` whole — the reads the lots list, its exposure bar and the Assistant's chip on a
listing page (#575) are drawn from. `auction-reads.ts` names their answers for a model and computes
no amount; the one thing it evaluates is `lotHasSignal`, the toolbar's own predicate over the row's
own figures. `tests/integration/agent-api-auctions.test.ts` compares each answer with its screen's
read **and** with the fixture's figures worked by hand, because two paths through one broken rule
still agree.

**Its fixture keeps every exposure count distinct, and that was found rather than planned.** With one
uncapped lot and one outpriced one, crossing the two counts over in the projection left every
assertion green; a fifth lot was added so the swap turns the suite red, which it now does.

### The range on the watchlist (#1623)

A lot line's condition can be unknown or one of several, and such a lot is **condition to settle**.
`list_auction_watchlist` reports it so the assistant can tell a lot it valued on a guess from one it
valued on a description: `conditionToSettle` on every lot, `unsettledLines` naming each such line
with its `possibleConditions` (or `conditionUnknown`), and the two figures a range touches —
`catalogueValue` and `recommended` (the row's own `fair`, all-in with its bid) at the **low end**,
`catalogueValueHigh` and `recommendedHigh` at the top. They are `AuctionLotListItem`'s own fields,
named, so the agent and the row cannot disagree. Adding the recommendation here is not a reversal of
#1036's narrowing: that issue dropped it from scope because #1168 had delivered `recommend_bid`, and a
range has no meaning without the figure it is a range of.

### Read only, and the boundary is a third one

**#1627 opened this boundary for the register, and only for it** — see *Keeping the auction register*
below — and #1628 opened recording how an auction ended, through a writer of its own. What follows
is #1036's reasoning as it stood, kept because the half about bidding, reopening and settling still
holds: those stay closed, and `AUCTION_WRITES` still names every screen writer.

**No lot is created, and nothing is bid, edited or closed** (the collector, 2026-09-10: *the agent
only reads from Stamporama — it does not create auctions automatically, at least at this stage*).
Adding a listing to the watchlist stays the collector's decision in the app, after reading the
report. It is kept the way the other two boundaries are — by absence, checked twice:
`tests/integration/agent-api-auctions.test.ts` requires every operation under `/auctions` to be a
`GET` declaring `writes: false` and fails on a write-shaped auction **name** anywhere in the
registry, and `tests/unit/agent-api-operation-boundary.test.ts` fails on an operation module
**importing** any of the writers in `auctions.ts`.

**That import map is `AUCTION_WRITES`, beside `FORBIDDEN` and not inside it**, for the reason
`getOfferListingKit` and `deleteTrade` were left off `FORBIDDEN`. That map is *the acts that go
public or reach somebody else*; writing a lot reaches nobody, and is forbidden only because the
collector decided the agent reads. A list that means two things is one a later reader cannot add to
correctly, so the new one has a plain rule — *anything in `auctions.ts` that writes* — and checks that
every name on it is still a real export, so a renamed writer cannot leave a row guarding nothing.
`captureAuctionLot` is on it although its dry run is a read, because an import cannot say which way
it will be called.

### What the agent writes to auctions waits for review, and that boundary does not open

**#1626 laid the marker the auction writes (#1627, #1628) are bound by, before any of them exists.**
The collector accepts an assistant writing lots only if everything it created or changed is visibly
waiting for review, and that has to be enforced rather than left to a tag the assistant could
forget. So `AuctionLot` and `AuctionSale` carry a *to review* marker (`auctions.md`), and two rules
hold for every auction write this surface will ever make:

- **Every write marks what it touched** — a lot's current bid alone excepted (#1652, *A write marks
  what actually changed*) — in the write's own transaction, through
  `markAuctionLotWrittenByApi` / `markAuctionSaleWrittenByApi` with `{ kind: "created" }` or
  `{ kind: "changed", fields }`. The field keys are `AUCTION_LOT_REVIEW_FIELD_LABEL` /
  `AUCTION_SALE_REVIEW_FIELD_LABEL` in `auction-review.ts`, which word the chip's hint; a key not on
  them still shows, as itself. A lot written into a sale marks the lot, and the sale shows it by its
  count; a sale the API starts or whose terms it changes is marked itself.
- **Nothing reachable from an agent clears it.** That is `REVIEW_CLEARERS` in
  `tests/unit/agent-api-operation-boundary.test.ts` — `confirmAuctionLotReviews`,
  `confirmAuctionSaleReview` and `CONFIRMED_API_REVIEW` — and it is **a map of its own on purpose**:
  *#1627 takes writers off `AUCTION_WRITES` as it opens them* was the expectation, and this map is
  the half that must not go with them. #1627 in fact took none off — it added writers of its own
  that mark (*Keeping the auction register*) — and this map is unchanged. An operation able to clear the marker could hide its own work from the review it is
  waiting for, which is `markOfferListingSynced`'s shape in `FORBIDDEN`.

**A sale carries the same marker** (#1948, `offers.md`), laid before the sale writes of #1949 existed
and bound by the same two rules — which #1949's `recordSaleLinesThroughApi` keeps (*Recording sales*): every sale write marks the sale through `markSaleWrittenByApi`, in
its own transaction, naming what it did (`saleLineAddedAction` words a line — *added offer #2680 at
15 PLN*); and nothing reachable from an agent clears it — `confirmSaleReview` and
`CONFIRMED_SALE_API_REVIEW` are on `REVIEW_CLEARERS` beside the auctions' three. **One collector
act besides *Confirm* clears it** (#2516): cancelling the sale on its screen (`cancelSale`), since
deciding the sale's fate is the review. The clear sits in `cancelSale`'s own body, never in the
`cancelSaleIn` both cancels share, so `cancelSaleThroughApi` cannot reach it — the boundary test
pins all three bodies.

### One watchlist, and it is the screen's default

The list and the exposure both read the lots screen **with nothing narrowed**: open lots, soonest
closing first (#504). So the two describe one set of lots, and the exposure matches the bar the
collector sees on opening the screen. **No filter is published**, on the argument this page makes
for leaving a trade line's manual value out: `/api/v1` only grows, so a parameter left out is
reversible next week and one published is not, and nothing in the workflow needed one. A closed lot
is filed rather than followed; its outcome is what `find_tracked_auction_lots` reports when its
listing turns up again.

**A row states the three amounts apart** — the auction's `currentBid` (an observation, dated by
`checkedAt`), the collector's `myBid` (a proxy maximum, a commitment) and `ceiling` (a private
valuation, already all-in) — which is `auctions.md`'s rule that the three are constantly confused and
must not be merged. `ceiling` is the one the lot is **held to** (#1515): unless `ceilingSetApart`, it follows the bid and is `myBidAllIn`. `ceilingBid` is the screen's `bidRoom`. `ended` says the closing time has passed
with nothing recorded, and there `standing` is where the bidding was last seen rather than a result —
the screen's *Won?* with its question mark. `overCeiling: false` survives and an unrecorded
comparison is absent, which is the row's own three states. `notStamps` (#1624) is always present,
`false` included, because a lot with no stamps listed means something different with it set: the lot
is literature or an accessory and has nothing to describe, not a lot still to be described.
`find_tracked_auction_lots` carries the same mark on a `tracked` answer.

**A lot's tags are reported by name** (#1625), on a watchlist row and on a `tracked` listing alike —
`tags: string[]`, always present on the row, empty when there are none, as `signals` is. Names and
not ids: no operation takes a tag id, and a colour is how a chip is drawn. They come off the same
`TagSummary[]` the lot row carries for the screens, in the dictionary's order. No tag filter is
published on the watchlist, on the argument the paragraph above makes for every filter.

**The exposure counts travel with the totals, zeros included** (`valuation.md`): `uncappedLots`
reads the totals low, `outpricedLots` is correctly costed at nothing (#600), and
`unconvertibleLots` is left out rather than added at par.

### Already tracked is the Assistant's lookup, answered for every listing

`findLotsForListings` is what the extension asks on a listing page, so an agent and the chip cannot
disagree about whether a listing is watched. Two things were added around it, and neither is a
second matching rule:

- **A link is read at the matching rule's own boundaries.** `platformOfferIdFromUrl` sits in
  `platform-offer-url.ts` beside the two readings it inverts — `offerId=` first, then the digits
  ending the path after a `/` or `-`, the query and fragment dropped — so a link resolves to exactly
  the id a stored address would be found under. The unit suite checks that property directly.
- **Every listing is answered, in order.** The domain lookup leaves a miss out, which is right for a
  chip that draws nothing. An agent reading a batch cannot tell a listing left out from one never
  asked about, so a miss is `not_tracked`, and a string with no offer number in it is `unrecognized`
  — nothing was looked up, which is a different answer from *no*.

**A house's catalogue position is not an offer number and is never matched** — #575's rule
unchanged: a stored `lotNo` is read as an offer number only on the collection's Allegro platform. So
the operation answers the Allegro mail it was built for, and a house listing only through the address
stored on its lot. Widening that would be a platform-scoped lot-number rule, which is a product
decision rather than a parameter. **The batch cap is `AUCTION_LOT_LISTING_LOOKUP_LIMIT`, refused
above it**, because the domain lookup slices there silently and a listing past the cut would come
back `not_tracked` — a confident answer to a question nothing asked.

**One wrinkle of the parameter surface is stated on the operation rather than fixed**: a `string[]`
query parameter is split on commas (#706), so a link with a comma in its query string splits in two.
The parameter tells the agent to send a link without its query string, where the offer number never
is.

## Keeping the auction register

**Six operations, and all six write** (#1627, #1628): once the collector decides to bid on a listing the
assistant found, the assistant enters the lot instead of the collector retyping it — the sale, the
lot, its stamps, its tags and its ceiling — and keeps it current.

| operation | writes | what it is for |
| --- | --- | --- |
| `add_auction_lot` | yes | a lot, joining or starting its sale by the capture's rule, with lines, tags and ceiling |
| `update_auction_lot` | yes | correct a lot; record what the auction stands at, with when it was checked |
| `set_auction_lot_lines` | yes | replace what a lot holds |
| `set_auction_lot_ceiling` | yes | set or clear the ceiling set apart, with a note on how it was reached |
| `update_auction_sale` | yes | a sale's terms: name, address, closing time, currency, premium, shipping |
| `record_auction_lot_outcome` | yes | close a lot with its final price, or without one, or cancel it (#1628) |

**The API keeps the register and never bids** (the collector, 2026-10-04). Nothing writes `myBid` —
the bid the collector places by hand on the platform — and nothing reaches a platform; outcomes are
recorded by #1628's rules, below. That is held three ways: the integration suite pins the exact list of auction writes and fails
on any parameter named for a bid, and `tests/unit/agent-api-operation-boundary.test.ts` reads each
writer's body and fails if it mentions `myBid`.

**The writers are the API's own, and each marks what it touched.** `auctions.ts` carries
`addAuctionLotThroughApi`, `updateAuctionLotThroughApi`, `replaceAuctionLotLinesThroughApi`,
`setAuctionLotCeilingThroughApi`, `updateAuctionSaleThroughApi` and (#1628)
`recordAuctionLotOutcomeThroughApi` — `AUCTION_API_WRITES` in the
boundary test, reachable from `operations/auction-writes.ts` alone — and every one sets the *to review*
marker (#1626) **in its own transaction**, which the boundary test checks by reading each body for a
`markAuction…WrittenByApi(tx,` call. **No screen writer left `AUCTION_WRITES`**, which is not what
#1626 expected: the screen's writers do not mark, so opening them would have made the marker a
convention every handler had to remember. The test also sweeps `auctions.ts` for every writer by
verb and requires each on one map or the other — which is how `setAuctionLotMyBidAndCeiling` (#1515)
was found missing from `AUCTION_WRITES`, where it now is. A sale started by an add is created inside
the add's transaction (`newAuctionSaleData` is `createAuctionSale`'s seeding, split out), and the tags
go through `replaceAuctionLotTagsTx`, the lot dialog's replace taking the caller's transaction.

**There is no `upsert_auction_sale`, because a sale has no natural key but the capture has the rule.**
A lot names its platform and seller and **joins or starts** the sale as the Assistant's capture and
the *Add lot* form do (#352, #742): where the platform's marketplace marker says the parcel is the
house's named sale (`captureModuleRules(…).parcelIsNamedSale`, Philasearch), the open sale **of
`sale_name`** on that platform, whose seller the lot takes; elsewhere the seller's open sale on the
platform. A sale started this way is seeded from the seller's defaults like any other, and the
answer says `saleCreated`. A platform no module captures from follows the basket rule. A lot's
closing time falls back to the sale's — a house sale's lots share one — and is refused when neither
has one. A sale is edited on its own only for its terms; its parties and status are not reachable.

**A listing already tracked is refused with the lot that has it** (`findLotTrackingListing`), so a
second add never makes a duplicate, and the same check refuses an `update_auction_lot` that would give
a lot another lot's listing. Where the platform's lot number **is** the listing's id (Allegro), it is
`find_tracked_auction_lots`' rule: the offer number — read off the link sent, or sent as the number —
stored as a lot number on that platform, or inside any stored address at the address's boundaries.
Elsewhere a lot number is a house's catalogue position and is matched **within the sale** the lot
joins, and an address only as itself: a house's address may end in a digit run another house's
shares, and a false match here would refuse a lot nobody tracks. The refusal is `invalid_request`
with the lot's id in `accepted`.

**A line is a `name=value` string, `set_catalog_prices`' grammar with the line's fields** —
`"stamp=Mi 309; condition=MNH|MH; quantity=2"` — since a parameter is a scalar or a string list
(#706). The grade is one of three, never a guess (#1623): one (`MNH`), the grades it may be in
separated by `|`, or `unknown`. The certificate and format default to none and the single, matched
as keywords only when no row answers (`resolveAxisValue`), and the stamp is an id, a short number or
a catalogue number through `resolveStampRefMap` — `resolveStampRefs` answered per reference. **One
line that does not parse or resolve refuses the call**, as the catalogue writes do: a lot's lines are
its whole contents, unlike a page of prices. At most 100 lines a call.

**The ceiling is the one set apart (#1515), and its note is a column of its own** — the collector's
choice on 2026-10-04 over the lot's notes. `AuctionLot.ceilingNote` explains `maxBid` and nothing
else: written with it here, cleared with it, and cleared by any screen write that changes `maxBid`
(`ceilingNoteAfter` in `setAuctionLotMaxBid`, `setAuctionLotMyBidAndCeiling` and `updateAuctionLot`),
so it never explains a figure it was not written for. The row's ceiling hint shows it; the watchlist
reports it as `ceilingNote`.

**A write marks what actually changed.** `update_auction_lot` and `update_auction_sale` compare what
was sent with what is stored and name only the differences — in `AUCTION_LOT_REVIEW_FIELD_LABEL` /
`AUCTION_SALE_REVIEW_FIELD_LABEL`'s keys, the two premium components being one term — and a call
that changes nothing writes and marks nothing, answering `changed: []`. A current bid always counts:
it dates a fresh look even when the figure has not moved (`checked_at`, defaulting to now, refused
in the future). A settled lot takes only its tags, which settlement did not transcribe (#1625).

**A current bid is recorded and never marks** (#1652, the collector, 2026-10-05; amends #1626 and
#1627, where every API write marked). It is an observation, not a decision — the Assistant's capture
refreshes it with no marker — and an assistant refreshing its watched lots daily left nearly every
one waiting for review, so the marker stopped singling out what the assistant had decided. So
`changed` still lists `currentBid` whenever one is sent, but the marker takes the call's other fields
only (`lotReviewFields`, `AUCTION_LOT_UNMARKED_FIELDS` in `auction-review.ts`): a refresh alone leaves
the lot's marker exactly as it was, neither set nor cleared, and a call that also changes another
field marks that field alone, so the hint names only it. The refresh stays visible as the bid's age
on the row. `currentBid` keeps its label in `AUCTION_LOT_REVIEW_FIELD_LABEL` for markers set before
the change. The boundary test's *marks in its transaction* still reads the writer, whose marking
call is now conditional.

**Names, never creations, for the parties.** A seller is resolved exactly (`resolveSellerParam`,
#1390's) and an unknown one is refused with close names, never created — `create_seller` is that
act, which is the opposite of the capture's `resolvePurchaseContact` and for the purchase writes'
reason. A tag name the collection lacks **is** created, as typing it into the lot's tag field does,
and must be one word, as that field takes it.

**A write answers with the lot as the watchlist states it**, plus `lines` and `toReview`, read back
through `getAuctionLotDetail` — `listAuctionLots`' row building for one lot — so an answer and
`list_auction_watchlist` cannot disagree. The watchlist row gained `saleId` (what
`update_auction_sale` takes), `ceilingNote` and `toReview` with it.

### Recording how an auction ended (#1628)

**`record_auction_lot_outcome` does what *Close the lot* and *Mark as cancelled* do in the app, and
nothing past them.** It sends `status` — `closed` or `cancelled` — and for a closed lot the
`final_price` and, on a tie, `won_tie`. **Won or lost is never sent**: it is `lotOutcome` off the
money (`auctions.md`), and the answer reports the `outcome` read back through `getAuctionLotDetail`,
the row the lots screen draws, so the agent and the screen cannot disagree about one lot. Closing a sale's last open lot this way asks the collector nothing (#1954): the sale is left marked **Ready to settle** / **Ready to close**, and its screen asks *settle, close or not now?* the next time it is opened (`auctions.md`).

**The closing rules are the app's, by construction rather than by copy.** `recordAuctionLotTransition`'s
body was split into `lotTransitionData` — the two judgements (a price is required unless no bid was
placed, and a tie must be answered), the rate frozen with a recorded price, and `cancelled` clearing
price, rate and tie — and both the ⋮ menu's writer and `recordAuctionLotOutcomeThroughApi` call it.
That helper reads `myBid` to judge; the API writer's own body does not mention it, so the boundary
test's *never writes the collector's bid* still reads the writer and still holds. The integration
suite closes twin lots, one each way, over the same figures and compares the two outcomes.

**A lot that vanished from view is closed without a price only where the app allows it**: a lot the
collector never bid on (it reads `observed`). One they bid on is refused with `"final_price" is
required`, because the app refuses it — that outcome could not be read at all — and the refusal tells
the agent to leave the lot open, or that the collector clears their bid in the app. The API cannot
clear `myBid`, which is the *never bids* rule, so that way out stays the collector's.

**`open` is not a value it takes.** A closed lot is corrected — closing it again replaces its price
and re-freezes the rate, as the dialog's *Edit the final price* does — but reopened only in the app.
`won_tie` is ignored away from a tie, as the domain ignores it, and refused with `cancelled`, as is a
price. It marks `outcome` (already a key of `AUCTION_LOT_REVIEW_FIELD_LABEL` since #1626), and a call
recording what is already recorded writes and marks nothing, answering `changed: []`.

**It settles nothing.** A won lot stays won and unsettled: settling is per parcel, reviews the money
against the seller's invoice and asks each unsettled line's condition (#1623), and all three are the
collector's. `settleAuctionSale` stays on `AUCTION_WRITES`, as does `recordAuctionLotTransition`
itself, since it reopens. A settled lot is refused, as every API write to one is.

## Recording price observations (#1635)

**A realised price from someone else's auction is recorded, listed, corrected and deleted here**
(ADR-0063, ADR-0064). The bidding assistant reads results pages — Philasearch, a house's price list,
an ended Allegro offer — often hundreds for one field, so the write is a batch:

| operation | writes | what it is for |
| --- | --- | --- |
| `list_price_observations` | no | what is recorded, by stamp, area subtree, market, platform, house and sale days |
| `record_price_observations` | yes | a page of results, up to 100, each answered `recorded`, `duplicate` or `refused` |
| `update_price_observation` | yes | a correction, only what is sent; `clear` empties an optional field; `stamp` moves it |
| `delete_price_observation` | yes | one recorded by mistake |

**One observation is one `name=value` string**, the grammar of `set_catalog_prices` and the lot lines
(`agent-api/price-observations.ts`, pure): `stamp`, `price`, `sold_on` and `platform` required,
`currency` unless the house has a usual one. A piece with no `=` after `url` continues the address,
which may carry a `;`. **A batch answers per row and never fails whole over one** (#1540's rule).

**Every write is the Valuation dialog's own**, `createPriceObservation` / `updatePriceObservation`,
and every read is judged by its `toView` — so `counted`, `notCounted` and `doubts` mean in an answer
what they mean on the screen. A recorded row answers in `list_price_observations`' shape, so the
assistant learns at once whether it counts and why not.

**Nothing is guessed.** A stamp is named as every catalogue write names one — an id, `st 123`, or a
catalogue number in any catalogue through #1037's resolver (`resolveRowStamps`, answered per row
rather than refusing the call as `resolveStampRefMap` does). Ambiguous or unmatched refuses the row
with `unresolvedStampReason`'s sentence. A number that names an unknown-variant umbrella is recorded
**on the umbrella** — what the listing established — and is a hint by ADR-0063 §3's live read,
without the API having to say so. `condition=?` and `certificate=?` record the other two doubts.

**Contacts are matched, never created** — the collector's choice on #1635, #1627's rule. A platform
resolves by the vocabulary, a house by the address book (`resolveSeller`), and the domain is handed
ids alone, since its `resolvePurchaseContact` creates a contact from any name. The reason is the
market: a house naming none counts as the home market (ADR-0064 §2), so a German house created
silently would anchor Polish valuations. **`create_seller` grew `auction_house` and `market`** for
it, so the assistant adds a house with its country in one call. A house's premium, fee and usual
currency fill those a row leaves out (ADR-0063 §5).

**A source lot is recorded once**, in the domain and so in the dialog too: the same address, or the
same lot number in the same auction at the same house — at the same platform where there is no house
(an Allegro offer number). `DuplicatePriceObservationError` carries the existing id; a batch answers
`duplicate` with `duplicateOf`, a correction is refused with it. A row with neither address nor lot
number names no lot and duplicates nothing. Rows are written in order, so a batch repeating itself
meets the rule exactly as a page recorded yesterday does.

**Rates are looked up once per sale day and currency** within a batch (`ObservationRateCache`), the
grouping ADR-0063's *Consequences* asked for; a failed lookup is remembered for the batch too.

**The `market` filter is the market a result counts in**: the house's, else the platform's, else the
home market — so asking for the home market also finds results whose contacts name none, and the
query spells `resultMarket`'s order rather than filtering after the page.

**`recommend_bid` already lists its evidence** (#1634: `marketResults`, `notCounted`); #1635 adds each
result's `id`, so an observation a recommendation stood on can be corrected or deleted directly.

**A market anchor follows the stamp's price trend** (#2460; `auctions.md`). `unitValue` on a
market-anchored line is the median of its results **brought to today's money**, and the line says so:
`marketMedian` is the plain median — market value as every other operation reports it — and
`marketTrend` carries `fair`, `ratePercent`, `capped` with `measuredRatePercent`, `borrowedFrom` for a
trend taken from the stamp's group, the `results` and years it was measured over, and a `statement`
to quote. Both are in `marketCurrency`, the base currency `marketResults` is stated in. No
`marketTrend` means no trend could be measured and the line stands on the plain median. The projection
is `bid-reads.ts`'s, off the same `LineAnchor` the lots screen's popover reads, so the two state one
trend.

## A copy that is one of several stamps (#1651)

**A copy may be identified as a set of candidate stamps** (ADR-0065) — *Mi 123aI or 123bI*, or *Mi 85
or Mi 101* across two issues. The API covers it fully, and adds the surface's first write on a copy's
identity:

| operation | writes | what it is for |
| --- | --- | --- |
| `set_copy_stamp` | yes | one stamp, or two or more the copy might be — sets, narrows and settles a set |

**Every copy read reports a set the same way**, through one pure projection (`candidateSet` in
`agent-api/collection-reads.ts`): `candidates` carries a `label` (`candidateSetLabel`, the app's own
naming), each stamp with its catalogue labels, and either `sharedStampId` — one variant tree, the copy
counts as an umbrella copy of it — or `acrossTrees`. `variantToSettle` is true for an umbrella copy and
for a set. `get_copy`, `list_holdings`, `find_unlisted_copies` and `list_trade_lines`' give side carry
it; `get_offer`'s `copyLabels` name the set; the handler resolves each candidate's labels with
`candidateLabelsFor`. **The copy's own `stampId` stays where it is filed** — the shared ancestor, or the
first candidate across trees — and the OpenAPI description tells an agent never to report it as the
copy's identity.

**`set_copy_stamp` is `setCopyStamp`**, the one write the app's identification and settling use, so
its refusals are the app's sentences: an empty list, a stamp from elsewhere, a set on a copy carrying
several stamps. Every variant of one umbrella is stored as the umbrella. It creates no copy (#1390's
rule). A note rides into the refinement history when the copy is re-pointed.

**The rest follows the app's rules with nothing restated**: the valuation is `valuateItemRows`' (the
cheapest candidate, `sourceStampId` naming it), the market value `copyMarketMedian`'s (the lowest of
the candidates', and none while any has no evidence), `draft_offer` lists the copy under its cheapest
candidate because `resolveListingCatalogItemIds` does, and `serve_trade_requirement` and the trade
alternatives leave a set out through `excludeCandidateSets` — a requirement names one stamp, and a set
satisfies one only if every candidate would. `add_trade_give_lines` promises a copy, not a stamp, so a
set may be promised like any other piece. `list_holdings` and `summarize_valuation` share the scope
`variant_to_settle`.

## Entering purchases

**Eleven operations** (#1390): an order the agent has in front of it as text — an order
confirmation, an auction invoice, a seller's email — entered without the collector retyping it. Nine
of them write.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_purchases` | no | purchases, narrowed to a seller, a span of dates or one purchase number |
| `get_purchase` | no | one purchase with its lots, its expenses and what it cost in both currencies |
| `create_seller` | yes | a contact for a seller the collection has never bought from |
| `create_purchase` | yes | the header: seller, platform, date, currency, shipping |
| `update_purchase` | yes | correct the header or write the note (#2378); only what is sent changes, `clear` empties a field |
| `add_purchase_lot` | yes | an open, empty, priced lot |
| `update_purchase_lot` | yes | rename or reprice an **open** lot |
| `remove_purchase_lot` | yes | take off a lot that is open, empty and on no other record |
| `add_purchase_expense` / `update_purchase_expense` / `remove_purchase_expense` | yes | the non-inventory lines |

**The boundary is the collector's, set on 2026-09-26: the purchase, and nothing past it** — *no
copies* in it narrowed by #2551 to an open lot's copies still ordered (*Filling a lot*, below). No copies —
they enter the collection's counts, wants and values, which is the larger and riskier step — and
nothing irreversible: no closing or reopening a lot (closing freezes the cost basis, ADR-0009 §3.5),
no delivery status (arriving moves copies to *to sort*), no deleting a purchase. It is held the way
the other boundaries are, by absence, and checked by `tests/unit/agent-api-operation-boundary.test.ts`
(the imports) and `tests/integration/agent-api-purchases.test.ts` (the exact list of purchase
operations). **`deleteLot` is on the forbidden map although removing a lot is allowed**, because it
deletes the lot's copies with it; `remove_purchase_lot` goes through `lots.ts`'s `deleteEmptyLot`,
whose emptiness is part of the delete's own `where` rather than a check a copy could arrive after.

**Expenses had no writer anywhere until this issue.** `PurchaseExpense` has been in the schema since
ADR-0009 and the order total has counted it since #852, but nothing in the app could create one. The
issue's *everything the assistant writes can be seen and undone on the purchase's own screen* would
have been false for them, so the collector chose (2026-09-26) to give the order screen an Expenses
card in the same change, over `src/lib/purchase-expenses.ts` — one module for both the card and the
three verbs.

**A seller is matched first and created only on purpose.** `resolvePurchaseContact`, behind the
purchase form, creates a contact from any name it does not recognise — right for a person typing,
wrong here, where a misspelling would quietly become a second person. So every seller parameter is
resolved exactly by `resolveSeller` (an id, or a name or full name equal once case and space are set
aside), an ambiguous one is refused with the ids in `accepted` and the names in the sentence, and an
unknown one is refused with the **close** contacts named. `create_seller` is the separate act, and it
refuses a name close to an existing contact unless the agent sends `different_person: true`; a name
already filed is refused whatever it says. **Close** is `namesAreClose`: equal once accents and
punctuation are off, one inside the other at five letters or more, or one or two letters apart
scaled to the length — loose on purpose, because it only ever suggests and never resolves.
`resolvePurchaseContact` is on the forbidden map for that reason.

**A contact is two fields.** A marketplace seller is filed under their login (#463), so
`create_seller` writes the login as `name` and the name it was given as `fullName`; without a login,
the name is the name. Nothing here reads or writes `email`, `phone` or `notes` (a contact has no
address field) — `get_contact` is the one read that carries them (#2610, *Reading a contact*), and
`update_contact` the one write (#2611, *Making and editing a contact*) — and `deleteContact` is on the
forbidden map. `updateContact` stood there too until #2611; it is now held to `operations/contacts.ts`
by a test of its own. The integration suite gives a seller all three private fields and searches
every answer it received for them.

**Money is the purchase screen's.** `get_purchase` states `PurchaseDetail.spend` and each
`LotSummary.spend` (#852) as `paid` and `base`; an order in a foreign currency with no frozen rate
has `base: null` and a `baseMissing` sentence, never a zero. Amounts are taken as strings to the
cent (`"12.50"`), the offer surface's convention, and a third decimal or a comma is refused rather
than rounded behind the agent's back. **Writes on a lot or an expense answer with that line and the
order's new `spend`**, not the whole purchase: an auction settlement can carry forty lots, and the
shipping split every one of them moves is what the agent needs to read back.

**An order's packing supplies are added here too** (#1910): `add_purchase_supply_line` writes a line
through `createPurchaseSupplyLine`, the purchase screen's own, and answers with the line and the
order's new `spend`; `get_purchase` lists the order's `supplyLines`. It is held to this section's
boundary rather than the screen's — the collector's call on #1910, 2026-10-14: the screen adds a
supply line to any order, the incoming half of a trade and an opening balance included, while the
agent is refused on the first and does not reach the second, exactly as for a lot or an expense. A
line is never corrected or removed here (`updatePurchaseSupplyLine` and `deletePurchaseSupplyLine`
are in `SHIPPING_CLOSED`): one lowered or moved after sales took from it hands their units back, a
correction made on the order's screen with the batch in view.

**The incoming half of a trade is read and never written — but for its note.** Its lot prices are
the carried-over cost basis of the copies that went the other way (#644), kept in step by
`syncTradePurchasePool` — not money anybody paid — so every write refuses it and `get_purchase` says
`editable: false`.

**The note is read and written on every purchase this surface reaches** (#2378). `get_purchase` and
`list_purchases` carry `note` when there is one; `update_purchase` takes `note` to replace it and
`clear: ["note"]` to empty it, through `setPurchaseNote`, the screen's own write. **The note is the one
thing written on the incoming half of a trade**, because it is the collector's remark and no figure:
`editPurchase` refuses a trade's half whenever any header field is sent or cleared — and a call
naming nothing at all, as before — and writes nothing on a refusal, the note included. A call naming
only the note **does not call `updatePurchase`**, which would restate the header and re-freeze the
exchange rate for nothing. An opening balance's note is not reached, as nothing about one is.
**Opening balances are not reachable at all**: they are rows of the same table, and `assertPurchase`
answers one as not found (#1321 is its own track).

**`update_purchase` restates the delivery status as it stands.** `updatePurchase` replaces the whole
header and would otherwise write `preparing` over an order in transit; the integration suite moves
one to `in_transit` first and checks it stays there.

**One guard elsewhere had to learn the difference between two lots.** `agent-api-auctions.test.ts`
read any write verb beside the word `lot` as a write to the auction watchlist, which
`add_purchase_lot` is not. A name carrying `purchase` is now judged by its other words, so
`add_purchase_auction_lot` would still be caught, and the test says both.

### Filling a lot (#2551)

**Three writes on a purchase lot's copies, settled with the collector on 2026-11-16**: an assistant
reading an order email says what is in a lot rather than leave the collector to retype *"Mi
1234–1236 MNH, Fi 500 used ×2"*. It lifts the 2026-09-26 *no copies* for purchase lots and for
nothing else.

| operation | what it is for |
| --- | --- |
| `add_purchase_lot_copies` | one stamp in a condition and quantity (and a format), or one copy of each stamp of a whole issue |
| `update_purchase_lot_copy` | correct a copy still ordered: stamp, condition, format — only what is sent |
| `remove_purchase_lot_copy` | delete a copy still ordered, as *Remove from lot* does |

`get_purchase` lists each lot's copies as `copyList` beside the `copies` count — at most
`MAX_LOT_COPIES_LISTED` (100) a lot, in the order added: a lot an email names stamp by stamp is far
smaller, and a larger one is the collector's own intake, where a list the agent's context must hold
would be spent on nothing it writes.

**The writes go through `src/lib/lot-copies-api.ts`, a narrow door onto the screen's own writers**,
never the writers themselves: `intakeStamps`, `removeLotItem` and `bulkUpdateLotItems` stay on the
boundary test's `PURCHASE_BOUNDARY`. Adding calls `intakeStamps` with `apiReviewAt`, which writes the
marker in the same `createManyAndReturn` as the copies; correcting calls `updateItem` with the
marker's next columns (`nextApiReview`), written in the same `update`; removing is a `deleteMany`
whose `where` carries every condition (ordered, open lot, a purchase, no trade), so a copy that
arrives or a lot that closes between the check and the delete leaves the copy standing. Its
refusals are `LotCopyRefusedError`s worded for the agent, relayed by `operations/lot-copies.ts` as
`invalid_request` — the one shape the domain refuses in that the dispatcher would otherwise hide.

**What it refuses**, each decided in writing the issue and confirmed by the collector's settling:
a closed lot (its cost is frozen onto its copies, #122); the incoming half of a trade (its copies are
what the partner sent); an opening balance (not reached at all); an order that has **arrived** — the
screen would create the copies *to sort*, already in hand, and the issue's copies are created
*ordered*, so the assistant describes only what is on its way; and, for a correction or a removal, a
copy that is **no longer `ordered`**. A copy the collector added is corrected and removed on the same
terms as one the assistant added — the issue says *a copy that is still ordered*, not *its own* —
and a correction marks it, so the change is visible either way.

**What it names and how.** A stamp is named as everywhere on this surface (`resolveStampRefMap`: an
id, `st 123`, or a catalogue number naming only it; an ambiguous one is refused with the candidates
in `accepted`). A whole issue is added by **one of its standard checklists**, as the screen's picker
adds an issue (#531): the only one, or the one named in `checklist` — an issue with several is
refused with their ids rather than guessed, and a specialised checklist is reached only by naming it.
A condition is required and must not be `priceOnly` (#2374), a cover's price column being no copy's
condition. A format goes only with one stamp, as the screen offers it. Nothing else is set: no
certificate, location, photos or disposition flags — the copies take `intakeStamps`' defaults, and
no price, which stays on the lot.

**Every copy it adds or corrects carries #1626's marker**, three columns on `Item` read and
accumulated by `auction-review.ts`'s pure functions (`copy-review.ts` names the fields: stamp,
condition, format). It is drawn by `CopyApiReviewChip` on the purchase screen's copy row and on the
copy's own page, counted in the lot header (`LotIntakeSummary.apiReviewCount`), and cleared only by
`confirmCopyApiReviews` — the row's ⋮ *Confirm review* or the lot's ⋮ *Confirm N copies to review* —
which is on `REVIEW_CLEARERS`. A correction after a confirm starts afresh (`changed`, not
`created`), as on an auction lot.

## Stamp sizes and presets

**Seven operations** (#1415): a size an assistant reads in a catalogue or a dealer's list, put on a
series without retyping it stamp by stamp. Four of them write.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_size_presets` | no | the presets, in the collector's dragged order |
| `get_stamp_size` | no | one stamp's own figures and where its size comes from |
| `create_size_preset` / `update_size_preset` | yes | a preset, under the Settings panel's rules (#804) |
| `set_stamp_size` | yes | one stamp, through the album editor's one-box write (#1309) |
| `preview_stamp_size_apply` | no | the apply dialog's counts, writing nothing (`GET /stamp-sizes/apply`) |
| `apply_stamp_size` | yes | the apply dialog's write, to an issue, a checklist or a list (`POST` on the same path) |

**Every write is the app's, and that is the safety argument.** A preset goes through
`stamp-size-presets.ts`, one stamp through `writeMeasuredStampSize` — whose *a stated size is never
replaced silently* is a server-side gate (#1290), so `overwrite` is its `replace` — and an apply
through `applyStampSizePreset` / `applyStampSize`, with the dialog's skip-by-default, variant
subtree and counts (ADR-0048 §6, §7). Nothing here decides which stamps a write reaches. The
preview is its own operation rather than a flag on the apply because `writes` is per operation, and
the collector wanted a `read` token able to ask for one; it answers with
`describeStampSizePresetApply`'s own sentences, so the counts an agent reports are the dialog's.

**The issue expected a source this schema does not have.** #1415 asked for a read that tells
*stated*, *measured at a scale* and *inherited* apart, and for the assistant's writes to be recorded
*as typed, never as measured*. There is no *measured* flag — #763 refused one and ADR-0048 §1 a
preset reference — so a figure measured, typed or applied is the same two columns. `get_stamp_size`
says `stated`, `inherited` or `none`, and a written size is an ordinary stated one, which is all
*recorded as typed* can mean. Adding the flag would be a schema decision against two ADRs, not
something this surface could quietly grow.

**An inherited size is answered per checklist.** `get_stamp_size` runs `resolveStampSize` over each
checklist the stamp is on, in catalog sort order — `album-plan.ts`'s ordering, so it reads the
figure an album page built from that checklist draws — and returns one row for each that lends a
figure, naming the stamp it is borrowed from. A stamp on two checklists can borrow two figures, and
picking one would be a rule the album does not have. Half a size is not a size (#763): a stamp
stating only a width is `inherited` or `none`, its half figure beside the answer.

**Stamps are named by id or catalogue number, through #1037's resolver.** `resolveCatalogStrings`
was lifted out of `resolve_catalog_numbers` for this, so a number cannot resolve one way there and
another here. A number that is not exactly one stamp refuses the **whole** call, every failure named
and every ambiguous candidate's id in `accepted` (`unresolvedStamps`); a list of forty with three
bad entries is corrected in one turn, and nothing is written from the other thirty-seven.

**Figures are strings to a tenth, refused rather than rounded** — `"21.5"`, a comma read as a point
as the form reads one. `parseSizeMm` rounds a second decimal away, which is right for a field the
collector sees and wrong for an agent that would report the unrounded figure as written; it is the
purchase surface's convention for amounts (#1390).

**No preset is deleted or reordered.** Deleting was not asked for and is a decision for the screen,
and the dragged order is the collector's muscle memory (ADR-0048). `SIZE_PRESET_BOUNDARY` in
`tests/unit/agent-api-operation-boundary.test.ts` keeps `deleteStampSizePreset` and
`reorderStampSizePresets` out of every operation module, and
`tests/integration/agent-api-sizes.test.ts` pins the exact list of size operations.

## Building the catalogue

**Five operations, and all five write** (#1438): an issue, its stamps and its variants entered from a
catalogue page, a dealer's list or Colnect, and their names, numbers and attributes corrected —
where until then the resolver could find a number and nothing could add one.

| operation | writes | what it is for |
| --- | --- | --- |
| `create_issue` | yes | an issue in an area, its declared ranges, its own prefixes (#1606), and the stamps they generate (#70, #451) |
| `add_issue_stamps` | yes | the issue's *Add stamp range* dialog (#219), optionally sized from a preset (#807) |
| `add_stamp_variants` | yes | the *Add variant range* dialog (#722), with its subtype (#1000) |
| `update_issue` | yes | the name, the year, the translated names, a catalogue's declared range, its own prefix in a catalogue (#1606) |
| `update_stamp` | yes | the name, translated names, date, catalogue numbers and attributes (#71, #736), and a variant's subtype (#2138) |
| `create_issues` | yes | up to 25 `create_issue`s in one call (#2175) — *Many at once*, below |
| `update_stamps` | yes | up to 100 stamps' catalogue numbers in one call, on `update_stamp`'s rules (#2174) |

**Every write is the app's own.** `createIssue`, `addStampRangeToIssue`, `addVariantRangeToStamp`,
`updateIssue` and `updateStampWithCatalog` are the issue form's, the two range dialogs' and the two
edit dialogs' writes. What the operations add is what those dialogs' server actions do before they
write — `parseCatalogNumberSpec` / `parseVariantNumberSpec`, the same-span rule across catalogues,
`AUTO_CREATE_MAX_STAMPS`, the 1840–2100 year bound — each read in the operation so its refusal is
written for an agent, since the domain throws plain `Error`s this surface does not relay. Three lib
functions grew rather than being worked around: the three creating ones **return the created stamp
ids** (the screen callers ignore them), and `createIssue` takes the add-range dialog's
`sizePresetId`, resolved before the transaction as `addStampRangeToIssue` resolves it.

**A catalogue's numbers are one `"catalogue: numbers"` entry in a string list** — `"Mi: 100-105,
107"` — because a parameter is a scalar or a string list and nothing richer (#706), and the value is
exactly the issue form's syntax, so a spec means here what it means in the dialog. Translated names
are `"de: Freimarken"` the same way. **Every catalogue named generates stamps** unless `stamps_from`
names fewer — the form ticks its boxes itself and an agent has no boxes, so the default is stated on
the parameter and a mismatched span is refused pointing at `stamps_from`, never silently narrowed.

**`add_stamp_variants` reads its `numbers` in the mode it is told** (#2672): `number_mode` is the
dialog's Suffixes / Full numbers choice (#2671), and left out it is `suffixes`, as the dialog opens.
It used to read any spec carrying a digit as full numbers, so `x2` under `88B` became a stamp
numbered `x2`; an agent and the dialog given the same input now read it the same way. The default
was kept at the dialog's even though an agent sending full numbers unannounced is read differently
from before — the refusals say which reading applied and name the other, and a base with no number
in the catalogue is refused before parsing, pointing at `full`.

**A catalogue must be one the area keeps** (`effectiveVendorsForArea`, the forms' own set), and a
translated name one of `getCollectionTranslationContext`'s languages: a number or a name the forms
offer no field for would be one the collector could neither see nor correct on the record's screen.

**An issue's own prefix per catalogue (#377) is `prefixes`**, on both `create_issue` and
`update_issue` (#1606), so a series a catalogue files under another prefix than the rest of its area
is set up in one call. It is spelled as the area operations spell a catalogue — `"Mi: GG"` a prefix of
its own, `"Mi"` follow the area — and only the catalogues sent change; `updateIssue` replaces the whole
set, so the rest is handed back as it is. **`"Mi: -"` is refused**, and that is the model rather than
the API: an issue has two states, not the area's three — no `IssueCatalogPrefix` row is inheritance
and a row always carries a prefix, which is also all the issue form can say (a blank field inherits).
The collector chose refusing it over adding a third state on 2026-10-04. `get_issue` states
`catalogues` twice — `own`, every catalogue the area keeps in the spelling `prefixes` takes, and
`resolved`, the prefix its stamps' numbers carry — so an override can be told from an inherited
prefix; a stored prefix for a catalogue the area no longer keeps resolves nowhere and is not stated.

**Whether a prefix joins its number (#2657) is stated beside the spelling, never in it** (#2658,
decided with the collector on 2026-11-21 over a marker inside the string): `joined_prefixes` takes
`"Mi: true"` / `"Mi: false"` on `create_issue`, `update_issue` and each `create_issues` entry, and
`get_issue` answers `catalogues.ownJoinedPrefixes` (the overrides that join) beside
`catalogues.resolvedJoinedPrefixes` (every catalogue whose resolved prefix joins, the area's
included); `list_issues` rows carry `joinedPrefixes` beside `prefixes`. **Only the catalogues named
change, and a prefix sent in `prefixes` without a word on its joining keeps it** — the issue's own
*Decisions*; a new override starts with the space. That is why it is a separate field: a marker in
`"Mi: DR D"` would make the plain spelling *untick*, so an agent restating a prefix from memory would
drop the box. The collector picked a map, `{"Mi": true}`; it is a `"key: value"` list because the
parameter types are deliberately four (`params.ts`), the spelling `title_names` already uses. A
catalogue named must have an override on the issue after the write — one following its area follows
the area's joining too, so it is refused toward `update_area`. A joining-only change is a change:
`prefixChange` gains `joinedBefore` / `joinedAfter` and `changed` compares them. The joining never
enters a catalogue identity, so the duplicate checks compare prefix text alone and use the joining
only to label the numbers they name.

**A prefix that would make a duplicate is refused before anything is written**, whatever the
duplicate setting, for the reason below. On a create the prefixes sent are the generated stamps'
prefix context, as the create form's typed fields are. On an edit every catalogue whose *resolved*
prefix changes is checked over all the issue's stamps — `findCatalogDuplicatesForCandidates` with the
new set as unsaved `prefixes`, per primary area — and the issue's own stamps are never counted against
each other, since they move together. The refusal names the issue's stamp and the holder, with the
holders' ids in `accepted`. This is a check the screen does not make: the issue edit dialog saves a
prefix without looking at the stamps it re-labels. `update_issue` answers with `prefixChange`, the
resolved catalogues `before` and `after`, as `move_issue_to_area` does.

**`add_stamp_variants` does not ask #1573's question.** A screen that gives a priced stamp its
first variant asks whether to keep or clear the stamp's own prices; an agent has no dialog, so the
operation passes `umbrellaPrices: "keep"` — today's behaviour — and answers `ownPricesKept` (count,
editions, a note naming `clear_catalog_prices`) instead of `null`. Clearing stays a separate,
visible write the collector can be asked about, rather than a parameter that deletes prices as a
side effect of adding variants.

**A duplicate is refused whatever `Collection.duplicateCatalogMode` says**, and that is #1438's
decision rather than an oversight of the setting. The setting decides what a person typing into a
form may override; an agent that could have found the stamp with `resolve_catalog_numbers` has no
business creating a second one. So the operations call `findCatalogDuplicatesForCandidates` /
`findCatalogDuplicatesForStamp` directly — catalogue identity, vendor + effective prefix + number
(#85), the key the resolver compares too — and refuse with the holders named and their ids in
`accepted`. The mode-gated `enforce…` wrappers are not used, and their sentence (*switch to warnings
under Settings*) is written for the screen.

**An edit restates what it does not change.** `updateIssue` writes `name` and `year` as `?? null`
and `updateStampWithCatalog` writes the name, the date and **every** catalogue number, because that
is what an edit dialog submits; so each edit reads the record first and sends the rest back, and a
`clear` list empties a field (`params.ts` refuses an empty string). The attributes and translations
go through the domain's own *absent means untouched* rule (`pickStampAttributeWrites`,
`syncEntityTranslations`). A stamp edit takes each number **as written**, as the stamp form does
(#2875): a se-tenant strip or block catalogued as `Fi 1022B-1025B` is one stamp's number and is never
expanded as a run — only the writes that create stamps (`create_issue`, `add_issue_stamps`) or declare
an issue's range (`update_issue`) read the issue form's range syntax. A comma is still refused there,
being a list, and a stamp has one number in each catalogue. No issue format gates such a number: the
stamp form accepts it on any stamp. The resolver matches it exactly, dash spelling aside, since
`normalizeCatalogKey` folds the punctuation away. **No operation takes a number off a stamp or a range off an issue** — leaving that
out is reversible and publishing it is not, the argument *Working on trades* makes for a line's
manual value.

**The four attribute dictionaries joined the vocabulary** (`colors`, `watermarks`, `papers`,
`printings`) on #708's licence, *adding a key is not a break*: `update_stamp` takes them by name.

**A variant's subtype is the stamp form's field, on the form's rules** (#2138). `update_stamp` takes
`subtype` by name or id — one resolver, `resolveSubtype`, shared with `add_stamp_variants`, so a name
one accepts the other does — and `clear: ["subtype"]` hands `updateStampWithCatalog` a null, which
gives a variant the collection's default subtype: the form's select has no *none*, and the default is
the row reads leave out (ADR-0010 §6), so *cleared* is what an agent reads back. The form offers the
field only for a stamp under another, so a top-level stamp is **refused** rather than handed to
`updateStampWithCatalog`, which would silently write it back to null. The *acts as variant* override
beside the field is not on the operation; nobody asked for it. A subtype change that makes a stamp
its base stamp's first variant settles #1573's question the way `add_stamp_variants` does —
`umbrellaPrices: "keep"`, and the answer carries `ownPricesKept` — which is why
`updateStampWithCatalog` now returns the umbrellas `settleUmbrellaPrices` reported (the form's caller
ignores them).

**The issue's *by name or abbreviation* did not survive the schema**: a subtype has no abbreviation
(`SUBTYPE_TRANSLATION_FIELDS` is `["name"]`), so #2138 and #2139 take and correct a name.

**Nothing is deleted, moved or reordered**, and it is held the way the other boundaries are.
`CATALOG_BOUNDARY` in `tests/unit/agent-api-operation-boundary.test.ts` keeps
`deleteStampCatalogNumber`, `removeStampFromIssue`, `mergeIssues`,
`reorderIssueMembers` and `deleteCollectionArea` out of every
operation module — until #2140 it held `deleteStamp` and `reparentStampNode` too, and until #2169 and
#2172 `moveStampNode` and `deleteIssue`, and until #2679 `reorderChecklists` —, and `tests/integration/agent-api-catalog-edits.test.ts` pins the exact list of
writes under `/issues` and `/stamps` and fails on a delete-, move- or reorder-shaped name. New stamps
take the issue's order as the dialogs' generation gives it (#549).

## The subtype dictionary

**Two operations, and both write** (#2139): an assistant entering a specialised catalogue meets kinds
of variant the collection has no subtype for, and adds them rather than stopping for Settings.

| operation | writes | what it is for |
| --- | --- | --- |
| `create_subtype` | yes | a subtype, at the end of the order and never the default, as *Settings → Stamp subtypes* adds one |
| `update_subtype` | yes | a subtype's name, the subtype named by id or by its current name |

**Every write is the panel's** — `createStampSubtype` (which now returns the new id; the panel ignores
it) and `updateStampSubtype`, handed no translations so every language is left alone. A new
subtype's `acts_as_variant` defaults to true, because the panel's add form comes ticked.

**A duplicate name is refused, and that is the API's rule rather than the panel's**: the panel saves
one without a word, and #2139's *Done when* refuses it. It is compared trimmed and case-folded, as
`resolveVocabularyValue` compares, so a subtype added here is always one `add_stamp_variants` and
`update_stamp` can name without an ambiguity refusal; the refusal names the holder with its id in
`accepted`. A subtype's own name in another case is not a duplicate of itself.

**Deleting, reordering, choosing the default and flipping *acts as variant* stay in Settings**, and are
held as the other boundaries are: `SUBTYPE_BOUNDARY` in `tests/unit/agent-api-operation-boundary.test.ts`
keeps `deleteStampSubtype`, `reorderStampSubtypes`, `setDefaultSubtype` and `setSubtypeActsAsVariant`
out of every operation module. The last two change how stamps already classified are valued or
created — the default is also what a cleared subtype falls back to — which is a decision for the
screen. Translated names stay with `set_translations` (#1452).
`tests/integration/agent-api-catalog-edits.test.ts` pins the exact list of operations under `/subtypes`.

**#1512 lifted this for checklists, and for exactly its operations** — see *Changing checklists*
below. **#1540 lifted it for one catalogue price at a time** — see *Pricing the catalogue* below — and
added the three Settings deletes of a catalogue, a book and an edition to the map, since each takes
every price recorded under it. Until then the map also held `deleteChecklist` and `reorderChecklistStamps`; both moved to
`CHECKLIST_WRITES`, and `reorderChecklists` — the order of an issue's checklists among themselves,
which nobody asked for — joined the map instead, until #2679 asked for it and it moved to
`CHECKLIST_WRITES` too. `remove_checklist_stamps` is exempted **by name,
with its reason**, from the catalogue test's name guard, which it would otherwise trip on
`remove_…stamp`.

**#1539 lifted it for areas, and for exactly its operations** — see *Organising the area tree*
below. `moveIssueToArea` left the map for `AREA_WRITES`; `deleteCollectionArea`, which was rejected,
joined it. `move_issue_to_area` is exempted by name, with its reason, from the same name guard and
from the exact list of `/issues` writes, and `agent-api-areas.test.ts` pins it instead.

**#2140 lifted it for the variant tree, and for exactly its operations** — see *The variant tree*
below. `reparentStampNode` and `deleteStamp` left the map for `VARIANT_TREE_WRITES`, reachable from
`operations/variant-tree.ts` alone; `move_stamp_variant` and `delete_stamp_variant` are exempted by
name from the same name guard and the exact list of `/stamps` writes, and
`agent-api-variant-tree.test.ts` pins them instead.

**#2169, #2171 and #2172 lifted it for a stamp moved to another issue, a base stamp nothing names and
an issue with no stamps** — see *Between issues* below. `moveStampNode` and `deleteIssue` left the map
for `ISSUE_TREE_WRITES`, reachable from `operations/issue-tree.ts` alone; `delete_stamp` sits beside
`delete_stamp_variant` and reaches `deleteStamp` through the same module. All three are exempted by
name from the name guard and the exact list of `/issues` and `/stamps` writes, and
`agent-api-issue-tree.test.ts` pins them instead. Merging issues, taking a stamp out of an issue,
taking a number off a stamp and reordering the stamp tree stay in the map.

**`resolveStampRefs` and `loadStampLabels` moved out of `sizes.ts` into `operations/stamp-refs.ts`**
so the two modules share one way of naming a stamp and reading its numbers back.

### The variant tree (#2140)

**Two operations, and both write**: `move_stamp_variant` (`POST /stamps/{stamp_id}/parent`) moves a
stamp under another stamp of its issue, or with `top_level` brings a variant up to stand on its own;
`delete_stamp_variant` (`DELETE /stamps/{stamp_id}`) deletes a variant nothing names. An assistant
building a specialised catalogue makes and finds exactly these mistakes — a variant under the wrong
stamp, a stamp that should be a variant of another, a variant created by mistake — and until #2140
each had to wait for the collector on the stamp's screen. *Base stamps, issues and catalogue numbers
are still never deleted, nothing moves between issues* stood here until #2169, #2171 and #2172, and is
quoted because it was true until they landed: a base stamp nothing names and an issue with no stamps
are now deleted, and a stamp moves to another issue of its area — see *Between issues* below.
Catalogue numbers are still never deleted and the tree is not reordered.

**A move is the screen's own**, `reparentStampNode` — the Issues row's *Move under another stamp…*
(#656) — so its rules are the screen's and are not restated: the parent is a member of the same
issue, a stamp is never filed under its own variant, one arriving with no subtype takes the
collection's default, it lands at the end of its new siblings, and its catalogue numbers, prices,
size, copies and checklist places stay, its own variants coming with it. The operation picks the
issue the stamp and its new parent **share**, so `issue_id` is needed only when they share several,
and a parent sharing none is refused in the operation's words before the domain is asked.
`parent` takes an id, a short number or a catalogue number (`resolveStampRefs`), since a misfiled
variant is usually reported by its number. **#1573's question is not asked**, as on
`add_stamp_variants`: a priced stamp receiving its first variant keeps its prices and the answer says
so in `ownPricesKept`, which is why `reparentStampNode` now returns the umbrellas it settled, as
`addVariantRangeToStamp` already did. The screen's caller ignores the return.

**A delete refuses more than the screen does, and that is the collector's decision** (2026-10-24).
The issue was written as *nothing is deleted that the screen would refuse*, and the tree said
otherwise: `deleteStamp` takes a variant's copies, wants, price observations and trade lines with it,
and refuses only a copy that is several stamps or might be this one (#1651) — an auction lot line is
refused by the database's `Restrict`, as a bare *Failed to delete*. Asked which held, the collector
chose the issue's list: **a variant with copies — its own, carrying it, or possibly it —, offers
listing under it, wants, auction lot lines, price observations, trade lines or variants of its own is
refused**, with the copies, offers and variants named by number so the assistant can say which. The
list and the sentence are pure in `variant-tree.ts`. What goes with a deleted variant is what is the
stamp's own — its catalogue numbers, catalogue prices, translations, checklist places, photos — and
the answer counts them in `removedWithIt`. *A base stamp is refused outright, whatever holds it*
was true until #2171: `delete_stamp_variant` still refuses one, now pointing at `delete_stamp`. The
write is `deleteStamp` in `reparent` mode: with no variants under it, it deletes exactly what
`cascade` would, and a variant added between the check and the write is moved up rather than taken.

### Between issues (#2169, #2171, #2172)

**Three operations, and all three write**: `move_stamp_to_issue` (`POST /stamps/{stamp_id}/issue`)
moves a stamp, with its variants, to another issue; `delete_stamp` (`DELETE /stamps/{stamp_id}/base`)
deletes a base stamp nothing names; `delete_issue` (`DELETE /issues/{issue_id}`) deletes an issue with
no stamps. Completing a series from a specialised catalogue, an assistant meets stamps filed under the
wrong issue and series the catalogue prints on their own, creates base stamps by mistake, and leaves
issues empty once their stamps have moved — and until these each waited for the collector. They are
in `operations/issue-tree.ts`, except `delete_stamp`, which shares `delete_stamp_variant`'s holder list
in `operations/variant-tree.ts`; the refusal sentences are pure in `issue-tree.ts` and
`variant-tree.ts`. **What the API still cannot do on the catalogue**: merge two issues, take a stamp out
of an issue without moving it, take a catalogue number off a stamp, delete an issue that has stamps or
a stamp anything names, and reorder an issue's stamps other than where a moved stamp lands.

**A move is the screen's own**, `moveStampNode` — the Issues row's *Move to another issue…* (#54) —
and **the collector kept the screen's area rule** (2026-10-25): the target is an issue of the same
area, which is all the screen's picker offers. #2169 was written as *any area, as on the screen*; the
tree said otherwise, and an issue of another area is refused, pointing at `move_issue_to_area` for a
whole series. The stamp leaves the source with every variant filed under it there and lands at the end
of the target's top level — or at `position`, 1-based among the target's top-level stamps, which
`moveStampNode` now takes and renumbers the one sibling group for. **A variant is refused on its own**
(one whose parent is a member of the source): the screen would move it out from under its base and
leave it drawn as a root in the target with a parent the target cannot see, and the two-step way —
`move_stamp_variant` `top_level`, then move — says the same thing visibly. `stamp_id` takes an id, a
short number or a catalogue number; `from_issue_id` is needed only for a stamp filed under several
issues, and one already filed under the target is refused, since `moveStampNode` would hit the
membership's key.

**The checklist places follow the stamp, which the screen's move does not do** (#2169). The screen
moves only the `IssueMember` rows, so a moved stamp stays on the source issue's checklists — a stamp
counted in a set of an issue it is no longer in. `moveStampNode` takes `moveChecklistPlaces`, and with
it the moved stamps leave **every** source checklist, standard and specialised, and the stamp joins the
target's first standard checklist (`ensureIssueChecklist`, created from the issue's name when there is
none). **A variant joins it only if it was on a standard checklist of the source** — the collector's
answer on 2026-10-25: a new variant joins no checklist, so one that was on none must not start
counting. The answer lists each checklist left and the one joined, `created` when the move made it.
The screen's move was left as it was; carrying its checklists over too is a product change of its own.

**A number that reads differently under the target's prefix is refused before anything is written.**
Same area, so the difference is an issue's own prefix (#377, #1606): every catalogue of the area whose
resolved prefix differs between the two issues is checked — `findCatalogDuplicatesForCandidates` with
the target as the prefix context — and the moved stamps never count against each other. The refusal
names the moved stamp and the holder, the holders' ids in `accepted`, as `update_issue` refuses a prefix
change. Under the same prefix nothing is checked, so a duplicate the collection already carries does
not block an unrelated move.

**`update_ranges` recomputes both issues' declared ranges with the catalogue-number grid's rule**
(#1346): `refreshIssueDeclaredRange`, now exported, per catalogue of the area and any other the issue
declares, from the issue's **standard checklists'** stamps — which is why the checklist places moving
matters here too. An issue left with no checklist stamp keeps the ranges it declares, as on the grid:
nothing in it defines one, and removing them would erase a declaration the numbers never contradicted.
The answer states each catalogue whose range changed, `before` and `after`.

**A base stamp is deleted on the variant's list, its own variants on it** (#2171). Nothing that names
it — copies, offers, wants, auction lot lines, price observations, trade lines, variants — or it is
refused naming them (`baseStampHeldMessage`); a variant is refused pointing at `delete_stamp_variant`.
It is the same `deleteStamp` in `reparent` mode, so a variant added between the check and the write is
brought up rather than taken. It leaves its issues and checklists, both cascaded, and the answer names
each checklist it left. `delete_stamp` is under `/stamps/{stamp_id}/base` because
`DELETE /stamps/{stamp_id}` was already `delete_stamp_variant`'s, and two operations differing only in
whether the stamp has a parent should not be one path the agent cannot tell apart.

**An issue is deleted only when it has no stamps** (#2172), refused otherwise saying how many and how
many are variants. **One whose checklist an album prints is refused too**, naming the checklist and
the albums: the delete cascades the checklists and each album's card for one, which `delete_checklist`
refuses (#1512), so taking the same card by deleting the issue would be the back door. That is a rule
this API adds; the screen's delete refuses nothing. The write is `deleteIssue`, the issue's *Delete*,
told `onlyIfEmpty` so it refuses inside its transaction an issue that gained a stamp after the check —
the screen's delete takes an issue's own stamps with it, and the agent's must never. Its checklists,
declared ranges, own prefixes, translations, tags and format factors cascade, and the answer names the
checklists and counts the ranges, prefixes, translations and tags.

### A stamp's Colnect ID

**One operation, and it writes** (#1445): `set_stamp_colnect_id` (`POST /stamp-colnect-id`) sets,
changes or clears `Stamp.colnectId` (#247), the item-ID listing on Colnect, the Colnect links and the
list sync all join on — supplied by an assistant with the stamp's Colnect page or a Colnect export in
front of it. `get_stamp` already reported it as `colnectId`.

**It is written the one way an item-ID is ever written**: `confirmColnectMatch`, the Assistant's
match confirmation and the collector's own item-ID box (#741), with `allowOverwrite`. A clear is
`clearColnectMatch` beside it, the same one field. No page numbers, date or attributes are filled —
that is the Assistant's match walk, and an agent calling this has sent an ID, not a page. The value is
read by `colnectItemIdInput`, the box's own reading, so a Colnect address works as well as the
number; it is not validated further, for the box's reason (Colnect, not this app, knows which ids
exist).

**#1445's issue body said the ID is stored *as the Colnect catalogue's number on the stamp*, and the
tree says otherwise**: it is the plain `Stamp.colnectId` column, not a `StampCatalogNumber` row. The
decision it was stating — *stored the way the app stores it* — is what was built.

**One ID names one stamp, and that is this operation's check**, not the column's: the index on
`(collectionId, colnectId)` is deliberately non-unique (`schema.prisma`), and `confirmColnectMatch`
does not look, because the matcher's own decision matrix never proposes a second holder (#250). So
the operation asks `findColnectIdHolders` first and refuses with the holder named and its id in
`accepted`; it never moves an ID off the other stamp. **Changing or clearing an ID the stamp itself
carries needs no confirmation flag** — #1445 allowed it outright, unlike `set_stamp_size`'s
`overwrite` — and the answer carries `replaced` so the collector can put it back.

**A forgery is written like any stamp.** #1445 proposed refusing one, citing #1007; #1007 was closed
on 2026-09-08 as contrary to ADR-0049 — a forgery is an ordinary variant, and nothing in the app
recognises one — and the collector confirmed on 2026-09-28 that the operation makes no exception.

**On an umbrella the ID is a claim about the umbrella itself.** An unknown-variant umbrella listed
under its cheapest variant is resolved at listing time (#616, `listing-catalog-ids.ts`) and never
written back; this operation writes only the ID it was sent onto the stamp it was named, and its
description tells a model not to put a variant's ID on a parent to get a listing.

**`colnect` is a forbidden word in #712's name guard**, which is there for *claiming a Colnect list is
in step* (#689). `set_stamp_colnect_id` is exempted **by name, with its reason**, in
`tests/integration/agent-api-trades.test.ts`, rather than by narrowing the word list or renaming the
operation to slip past it: it sends nothing, claims nothing about a list and clears no report, and
`markColnectApplied` stays out through the import guard.

### Many at once (#2173, #2174, #2175)

**Three batch forms of single writes**, filed together on 2026-10-25 from the assistant's list of
operations it needed — completing about 1,900 series had taken some 6,500 single
`set_stamp_colnect_id` calls:

| operation | writes | the single call it repeats | per call |
| --- | --- | --- | --- |
| `set_stamp_colnect_ids` (`POST /stamp-colnect-ids`) | yes | `set_stamp_colnect_id`, setting or changing | 100 pairs |
| `update_stamps` (`PATCH /stamps`) | yes | `update_stamp`, catalogue numbers only | 100 stamps |
| `create_issues` (`POST /issues/batch`) | yes | `create_issue`, whole | 25 issues |

**A batch is its single call said many times, and nothing more**, and one session built all three so
the shape is one (`batch.ts`). Every item follows the single call's rules exactly — the same reading
of an ID, the same catalogue checks, the same duplicate refusal whatever the duplicate
setting, the same parser for an issue's fields — because each goes through the single call's own
code: `writeStampColnectId` is `set_stamp_colnect_id`'s body after its parameters are read,
`stampCatalogNumberWrites` is `update_stamp`'s catalogue-number half, and an issue is handed to
`parseParameters` with `create_issue`'s own declarations and then to `createIssueFromParams`.
**Items are applied in the order sent, one after another**, so a later item sees what an earlier one
wrote: an ID or a number one item takes is refused on the next as held, naming the first. **The same
stamp named twice is refused the second time** (#2173's decision, kept for #2174), whether or not the
first was written — the second would otherwise be a silent overwrite of a refusal's subject.

**One refused item stops nothing, and every item is answered on its own** (#1540's rule for price
cells, #2149's for conversation entries): `index` (0-based), and for the two short grammars the
`entry` as sent, then the single call's answer — `written` or `unchanged`; `created` — or `refused`
with the single call's own sentence as `reason` and the ids it names in `accepted`. The counts of
every status head the answer, a zero stated. **A defect inside one item refuses that item with a
sentence saying to send it alone** and is logged, rather than failing the call: the items before it
are already written, and a bare `internal_error` would hide which. Its own message is never relayed
(`errorResponseBody`'s rule). The batch as a whole is still refused outright when it is empty or over
its cap — a hard cap, as `MAX_LIST_LIMIT` is.

**An item is one string** (#706: a parameter is a scalar or a string list). A pair and an update are
`name=value` pairs separated by `;`, as a price cell is — `stamp=Mi 301; colnect_id=1133075`,
`stamp=st 123; catalog_numbers=Mi: 124a, Fi: 456` — the update's numbers split on commas, which no
single stamp's number carries (in the issue form's syntax a comma separates numbers). **An issue is a
field per line**, as a conversation entry is, the fields being `create_issue`'s parameter names and a
list field repeated a line per value (`catalog_numbers=Mi: 500-505` then `catalog_numbers=Fi: …`),
because a catalogue's numbers carry commas and an issue carries several lists; the values stay text
and `create_issue`'s parser types them, so an item means exactly what the same body sent to
`create_issue` means. A stamp is named in a batch as everywhere else — an id, `st 123`, or a
catalogue number naming only it — through `resolveStampRefsEach`, which answers per reference
rather than refusing the call and runs the resolver once for the whole batch.

**What each batch leaves out is the single call's to keep.** `set_stamp_colnect_ids` sets and
changes; a clear stays `set_stamp_colnect_id`'s, since nobody clears a catalogue's IDs in bulk.
`update_stamps` is catalogue numbers only, as #2174 scoped it; *unchanged* is every number sent being
the one the stamp already had, and the duplicate check runs on every number sent either way, as
`update_stamp`'s always has. Its answer names the numbers a write took off in `replaced`, as the
single Colnect call names the ID it replaced. `create_issues` answers each created issue in
`create_issue`'s shape; `createIssue` writes in one transaction, so a refused issue leaves nothing of
itself. **`update_stamp` was refactored, not changed**: its catalogue-number half moved into
`stampCatalogNumberWrites` and behaves as before. `set_stamp_colnect_ids` is exempted from #712's
`colnect` name guard by name, beside `set_stamp_colnect_id` and for its reason, and
`create_issues` and `update_stamps` joined the exact list of `/issues` and `/stamps` writes in
`agent-api-catalog-edits.test.ts`; `tests/integration/agent-api-batch-writes.test.ts` drives all
three.

## The issue format (#2445)

**A stamp's issue format (#2439) reaches the agent whole**: read on every stamp and copy, filtered by
on the three lists, set on one stamp or a hundred, and the dictionary itself added to, corrected and
ordered. The collector settled *full coverage* on 2026-11-05: *set Souvenir sheet on every souvenir
sheet I have* is `list_stamps` (or `resolve_catalog_numbers`) to find them and one confirmed
`update_stamps` to apply it. `countsTowardsSeries` (#2470, ADR-0080) is read in `issueFormats` and set
as `counts_towards_series` on `create_issue_format` and `update_issue_format`.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_stamps` (`GET /stamps`) | no | the Stamps list — by area, years, text and issue format, `total` stated |
| `create_issue_format` | yes | an issue format, at the end of the order, as *Settings → Issue formats* adds one |
| `update_issue_format` | yes | its name, abbreviation or chip colour; `clear: ["color"]` makes the chip neutral |
| `set_issue_format_order` | yes | the collector's order — those sent lead, the rest follow, as `set_area_order` |

**`none` is an ordinary stamp, and it is the only spelling of one.** There is no "Stamp" row — a
null `issueFormatId` *is* an ordinary stamp, as a null copy format is a single (ADR-0020) — so a read
leaves `issueFormat` out on an ordinary stamp, a filter names them `none` (the lists' own
`ORDINARY_STAMP_ISSUE_FORMAT`, ticked beside the others), `update_stamps` takes `issue_format=none`,
and `update_stamp` takes `none` or `clear: ["issue_format"]`. The word is reserved: an issue format
named or abbreviated `none` is refused, since nothing could name it. `agent-api/issue-formats.ts` is
the one place for all of it.

**It is the stamp's, and the API says so in every description that names it**: a copy's `format` is
how the collector's piece was cut or kept, and a copy reads its stamp's `issueFormat` beside it —
the leading stamp's on a copy of several (ADR-0044), while the copy *filter* matches any carried
stamp, which is #2440's reading of the Copies list. Nothing inherits it down the variant tree
(ADR-0010), and `update_stamp` is the stamp form's write, so a variant is set on its own.

**Every read that names a stamp's attributes names it** — `get_stamp`, `search_collection`'s stamps,
`list_stamps`, `list_issues`' `stamps` with `include_numbers`, and on the copy side `get_copy`,
`list_holdings` and `search_collection`'s copies. `get_collection_vocabulary` carries `issueFormats`
— `{id, name, abbreviation, label?, color?}` in the collector's order — on #708's licence.

**The filter is the lists' own**, declared once (`issueFormatFilterParameter`) and resolved once
(`resolveIssueFormatFilter`) into the `issueFormatIds` #2440 gave `listStampsPaginated`,
`listItemsPaginated` and `listIssuesPaginated`, so a stamp, a copy and an issue match here exactly as
on the Stamps, Copies and Issues lists. It is a `string[]` (repeated or comma-separated) on
`list_stamps`, `list_holdings` — and `summarize_valuation`, which shares its scope — and `list_issues`,
an issue matching when one of its stamps does. `search_collection` is not filtered: it finds by text,
and the three lists are where a question about a kind of stamp goes.

**`list_stamps` is new, and it is the stamp search the issue needed.** Until #2445 nothing listed
catalogue entries — `search_collection` finds a few by text, capped at twenty, and `list_issues`
lists series. *The stamps in Poland with no issue format* is a question about stamps, so the
collector chose a list of its own over reading stamps through `list_issues` (2026-11-05). It is
`listStampsPaginated` whole, the total `countStamps` over the same `where`; a text with a catalogue
in front (`Mi 200`) is the list's catalogue filter, anything else its search box.

**The batch is `update_stamps`, grown rather than doubled**: an entry now carries `catalog_numbers`,
`issue_format` or both (`parsePairFields` gained a `required` list for it), under the same cap of a
hundred, the same per-item answer and the same rule that a refused item stops nothing. *Unchanged*
is everything sent being what the stamp already had; a changed issue format is answered with the one
it replaced in `replacedIssueFormat` (`none` for an ordinary stamp), as `replaced` names numbers.

**The dictionary writes are the panel's** — `createStampIssueFormat` (which now returns the new id;
the panel ignores it), `updateStampIssueFormat` handed no translations, and
`reorderStampIssueFormats` handed the whole order. What the API adds is `create_subtype`'s rule,
widened: **a name or an abbreviation another issue format already answers to is refused**, by name
or by abbreviation, since the resolver matches both. Translated names and abbreviations were already
`set_translations`' (kind `issue_format`, #2439). **Nothing is deleted**: `ISSUE_FORMAT_BOUNDARY` in
`tests/unit/agent-api-operation-boundary.test.ts` keeps `deleteStampIssueFormat` out of every
operation module, and `tests/integration/agent-api-issue-formats.test.ts` pins the operations under
`/issue-formats` and drives the rest.

**One sentence fixed in passing**: `unknownVocabularyValue` said *is not a area*, *a album* and
would have said *a issue format*; the article now follows the noun.

## Pricing the catalogue

**Four operations, two of which write** (#1540): the editions a price is recorded in, an issue's or a
stamp tree's prices in one read, and many cells set or cleared in one write — a catalogue page entered
a whole set at a time, which is most of the typing in a collection.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_catalog_editions` | no | every book and year with its currency, or an area's — the grid's own list (`readAreaEditions`) |
| `get_catalog_prices` | no | the variant price grid over an issue or a stamp's whole tree, every axis at once |
| `set_catalog_prices` | yes | many cells in one edition, answered per cell |
| `clear_catalog_prices` | yes | many cells emptied, as emptying a grid cell does |

**The grid's read and the grid's write, and nothing beside them** (#618). `getVariantPriceGrid` is the
read and `setVariantCatalogPrice` the write — a null amount clears the cell's row — so the
validation, the rounding (`formatAmountInput`, the cell's own reading when it is left), the currency
taken from the edition's book and never from the caller, and the effect on valuation are the grid's.
Nothing is filled or derived on a write: the grid's *Fill from None* and condition fill are buttons
for a person, and an assistant that wants those figures sends them as prices.

**A cell is `name=value` pairs, one string per cell** — `"stamp=Mi 309AP; condition=MNH;
price=12.50"` — because a parameter is a scalar or a string list (#706) and a cell has five axes. The
edition is the call's, since a page comes from one book; `certificate` and `format` default to `none`
and `single`, the axes' nulls (ADR-0006 §2, ADR-0020), matched as keywords only when no row of the
collection answers to the word. An edition is named `"<book> <year>"` or `"<vendor> <year>"` through
#708's resolver, so two Michel books of one year make `Mi 2024` ambiguous and refused with ids.

**A batch answers per cell and never fails whole over one** — the collector's decision on #1540. A
cell's stamp is resolved through #1037's resolver as everywhere, but a number that names nothing or
several stamps refuses **its cell**, unlike `resolveStampRefs`, which refuses the call. Only what is
the call's — the edition, an empty list, more than 100 cells — refuses the call. Each cell says
`written`, `cleared`, `unchanged` (the figure was already there, or a clear found nothing) or
`refused` with a sentence; a written or cleared cell names the figure it `replaced`; a cell naming the
same cell as an earlier entry is refused rather than written twice. Unchanged cells are not written.

**What a price reads back as is the grid's arithmetic, called rather than restated.** An umbrella
(`identified: false` on the grid's row) with no price of its own is worth the lowest of its variant
descendants' figures and is reported `rolledUp`; a price recorded on it outranks that and is reported
plainly (#616, #627) — and writing one is what unlocking the row does. On a format axis an empty cell
of an ordinary row may be the single times a resolved multiplier, reported `derived` (ADR-0020 §5),
because the grid draws it greyed and the rollup may rest on it. Both come from
`variant-price-cells.ts`, which the grid and the identification step already share so they cannot
disagree; `catalogPriceCells` walks every axis combination something is recorded in, which is the
grid's three controls turned through in one pass. The rollup is taken within one edition, as the grid
takes it, and so may differ from the headline the lists print (#238's newest-with-a-price fallback) —
the grid's own stated trade.

**A cell may say the catalogue gives no price** (#1615): `StampCatalogPrice.mark` is `nonexistent`
(the catalogue prints —) or `undeterminable` (?), with `price` null. It is written as `price=-` or
`price=?` — or the marks' own names — through the same `setVariantCatalogPrice`, whose `amount` is a
figure, a mark or null; it reads back as `mark` **in place of** `amount`, and a write's answer says
`mark` where it would say `amount`, with `replaced` carrying a figure or a mark's name. A figure and a
mark replace each other as an ordinary write, and a clear still means *not entered yet*. Inside
`catalogPriceCells` a recorded mark is held as the grid holds it — its sign — so a marked single
carries onto an empty format cell (`derived`) and an umbrella none of whose variants is priced and all
of them marked reports their combined mark `rolledUp`, by the grid's own `rolledUpCellMark`. A copy's
value carries `catalogueMark` beside `unpriced`, and `get_holdings_valuation`'s catalogue total a
`markedCount` beside `unpricedCount`.

**Clearing is the one catalogue delete on this surface**, amending #1438's *nothing is deleted*.
`CATALOG_PRICE_WRITES` in `tests/unit/agent-api-operation-boundary.test.ts` pins the price writes to
`setVariantCatalogPrice` from `operations/catalog-prices.ts` alone, keeps `quickSetCatalogPrices` out,
and fails on any operation module saying `catalogPrices` — `updateStampWithCatalog` handed that list
**deletes every price on the stamp** before writing the new ones. `deleteCatalogVendor`,
`deleteCatalogName` and `deleteCatalogEdition` joined `CATALOG_BOUNDARY`.
`tests/integration/agent-api-catalog-prices.test.ts` pins the two writes and that
`clear_catalog_prices` is the only price- or catalogue-shaped name that removes anything.

### Finding the prices still missing (#2110)

**`find_missing_catalogue_prices` is the gap read in front of `set_catalog_prices`**, as
`find_missing_translations` is in front of `set_translations` (#1452): an assistant entering a
catalogue had to read stamp after stamp to learn where the gaps were. It reads and stores nothing, so
a *read only* token may call it (`GET /catalog-prices/missing`).

| operation | writes | what it is for |
| --- | --- | --- |
| `find_missing_catalogue_prices` | no | the stamps of an `area` (with its subtree), an `issue`, a `checklist` or a list of `stamps` lacking a price in the cells asked, grouped by issue |

**Every stamp of the catalogue, held or not** — the collector's decision on #2110. That is what
separates it from the grid's worklist (`listUnpricedVariantTrees`), which judges a tree only on the
conditions the collection holds: an assistant typing a catalogue page in wants the page, not the part
of it someone owns. The cells default to every condition, no certificate, the single; `conditions`,
`certificates` and `formats` narrow or widen them, and every combination of the three is checked.

**Missing means not entered, read as the grid reads a cell** (`missing-catalog-prices.ts`, pure):

- A cell recorded as `-` or `?` is an answer (#1615) and never reported.
- A **format cell the single and a multiplier derive** is priced: the grid draws it, the valuation
  uses it, and the worklist already counts it so (`summarizeUmbrellaCell`).
- An **umbrella** is missing a cell only while one of its fully identified variant-kind descendants
  is — the same set `variantDescendantMap` rolls up — since its value is the lowest of theirs (#238).
  While one is, the umbrella is reported too, marked `umbrella`, because its own price outranks the
  rollup (#616) and is the other way to close the gap. Its variants are read whether or not the scope
  names them: a checklist holding only the umbrella is still answered by its tree.
- A **certificate cell *Fill from None* would fill is still missing** and carries `derivable` — the
  figure `fillCertificateCell` gives from the **recorded** plain cell at the status's percentage, or
  `-`/`?` carried from a marked one, spelled as `set_catalog_prices` takes a `price`. The fill is a
  one-time copy a person presses (#1242): nothing derives a certificate figure on read, so the
  valuation has none until one is entered. An umbrella gets no `derivable`, as the fill passes a
  locked row by.

**The edition is the one sent, else each stamp's own default**: the effective primary catalogue
(`buildEffectivePrimaryCatalogMap`) of its issue's area — of its own area link when it is in no
issue — in its newest edition, which is the grid's `defaultEditionId`. Per stamp rather than per call
because an area's subtree may span books (Poland in Michel Polen, Germany in Michel Deutschland). A
stamp whose area has no primary catalogue with an edition cannot be checked without `edition`, and is
counted in `withoutCatalogue` rather than dropped silently.

**Grouped by issue and paged by stamps.** Issues come in catalogue order — the area's place in the
tree (`areaTreeOrder`'s walk), then the issue's catalogue sort key, then the year — and each issue's
stamps in the variant grid's tree order (`flattenTree`'s rule), stamps in no issue last; a group is an
issue and an edition, and names both once. The window counts **stamps, not groups**, so `limit` caps
what a page costs whatever the issues' sizes, `total` is the number of stamps with a gap, and an issue
cut by a page boundary is told on both pages. That is the list convention's `total` kept honest one
level down — a total of groups would let a page of three issues hold three hundred stamps.
`missingCells` counts the cells across every page.

## Listing an area's issues (#2167)

**`list_issues` is the Issues list for an agent**: the issues of an area, held or not, so an assistant
entering a catalogue area by area — or asked *what series do I have catalogued for Generalgouvernement
1940?* — sees what is already there. Nothing before it could: `search_collection` is not narrowed by
area, `list_holdings` covers only what is held, `list_checklists` narrows to one issue, and
`find_missing_catalogue_prices` returns only stamps lacking a price. It reads and stores nothing, so a
*read only* token may call it (`GET /issues`, beside `create_issue`'s `POST`).

| operation | writes | what it is for |
| --- | --- | --- |
| `list_issues` | no | an `area`'s issues (with its sub-areas unless `sub_areas` is false), narrowed by `year_from`/`year_to`, `catalogue` and `text`, in the Issues list's order, each with its number, range, own prefixes, counts and held copies by condition — and with `include_numbers` every stamp's numbers; pages up to 200 |

**It is the screen's own read**: `listIssuesPaginated` over the screen's filter, in the screen's
default order (year, then the leading catalogue's number, then name), and `countIssues` over the same
`where` for `total`. `text` is the search box's text, with its catalogue number parsed out as the
screen parses it (`parseCatalogSearch`), so `Mi PL 200`, `200` and `#12` reach what they reach there.
The area is the area filter with its *+ sub-areas* switch, on by default as on the screen. **The span
of years is the API's addition**: the screen narrows by one year, an assistant entering a catalogue
period works a few years at a time, so `IssueListFilterOpts` gained `yearFrom`/`yearTo` beside `year`,
and an issue with no year is outside every span. At least `area` or `text` is required — the issue's
decision, since a list of every issue of a collection is not a question anybody asks an assistant.

**A row is what the Issues list shows and nothing it prices**: `catalogRanges` is `get_issue`'s
spelling (`loadIssueLabelling`, which the two now share), `prefixes` the issue's own overrides in the
spelling `update_issue` takes with `joinedPrefixes` naming those that join their numbers (#2658), `memberCount` and `requiredCount` the row's two counts, and
`heldCopies` with `heldByCondition` the copies held of any of its stamps —
`countCopiesByStampAndCondition`, so *held* means what it means on every badge, folded per issue in the
pure `heldByCondition`. A copy is linked to one stamp, so summing over an issue's members counts each
copy once. Catalogue totals stay `get_issue`'s: they are per checklist and per condition — and, since #2661,
the issue's own over the union — and a list row carrying them would spend an agent's context on figures it did not ask for.

**#2170 added what an assistant completing a catalogue still read off the screen.** Most of its
refused writes came from stamps filed under an issue but numbered outside its declared range, which
no row showed. Settled with the collector on 2026-10-25:

- **`catalogue`** narrows to the issues with numbers in that catalogue — a declared range in it, or a
  stamp of the issue numbered in it (`IssueListFilterOpts.numberedInVendorId`, which unlike the
  screen's `catalogVendorId` filters alone). Resolved against the catalogue vocabulary by name,
  abbreviation or id, an unknown one refused with the names.
- **Pages run to 200 issues** — the one operation with a cap of its own (`ISSUE_LIST_MAX_LIMIT`,
  through `result.maxLimit`; see the list conventions above).
- **`include_numbers: true`** adds `stamps` to every row: each stamp filed under the issue, variants
  included, with `stampId`, `stampNo`, `catalogNumbers` in every catalogue, `isVariant` and, on a
  variant, `parentStampId` — **the stamps outside the declared range included**, since they are the
  point. The order is the issue's: the variant tree depth first, each sibling group by
  `IssueMember.sortOrder` and then the catalogue (`stampTreeOrder`, `find_missing_catalogue_prices`'
  own), and a variant whose parent is filed elsewhere is told as a root and still marked. The numbers
  are labelled as everywhere else (`loadCatalogLabelling`), against the stamp's own area — its issue's
  where it has none — and **the row's issue**, so an issue's own prefix (#377) reads on its stamps as
  it reads on its range. Without the input `stamps` is absent and the call answers as before.
- `issueNo` was already on every row (#2167); a call with none of the new inputs is unchanged.

## Changing checklists

**Ten operations, eight of which write** (#1512, #2208, #2679): a checklist created on an issue or spanning
several (#1416), renamed and translated, its stamps added, taken off and put in order (#764), an
issue's checklist put back to following the issue's order (#2208), an issue's checklists — or the
spanning ones — put in order among themselves (#2679), and one no album prints deleted — *make a checklist of the watermark Y stamps of this issue*, *take the reprints out of
this one*. What a checklist is, and how completeness and gaps are computed, did not change.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_checklists` | no | the checklists, spanning ones first, then each issue's by year; narrowed by `issue_id`, `spanning`, `name`, `type`; standard only unless `include_specialised` (`GET /checklists`) |
| `list_checklist_stamps` | no | one checklist's stamps in their order, paged, with the checklist (`GET /checklists/{checklist_id}/stamps`) |
| `create_checklist` | yes | an empty checklist on an issue, or without `issue_id` spanning issues, of the `type` sent (standard by default) |
| `update_checklist` | yes | its name, translated names and `type`, only what is sent |
| `add_checklist_stamps` | yes | stamps appended in the order sent; on a checklist following its issue, each at its place in the issue's order |
| `remove_checklist_stamps` | yes | stamps taken off, the stamps kept (`POST …/stamps/remove`) |
| `set_checklist_order` | yes | the stamps sent first, the rest after them as they were; an issue's checklist then has an order of its own (`POST …/order`) |
| `follow_issue_order` | yes | an issue's checklist back to following the issue's stamp order (`POST …/order/follow-issue`) |
| `order_checklists` | yes | an issue's checklists, or the spanning ones, among themselves: those sent take the places they held, in the order sent (`POST /checklists/order`) |
| `delete_checklist` | yes | a checklist no album prints |

**The reads answer what `get_issue` and `find_checklist_gaps` did not**: `get_issue` names an issue's
checklists and their sizes and nothing spanning issues, and the gap read names only what is missing.
A `list_checklists` row is the whole checklist but its stamps — #712's move for a want row — so there
is no *read one checklist* verb; its stamps are a paged list of their own because a spanning set can
run to hundreds, and `list_checklist_stamps` carries the checklist row beside the page.

**Every write is the editors' own.** `createChecklist`, `renameChecklist`, `setChecklistStamps` (the
remove, which is the editor's *save the set* with the survivors keeping their order),
`reorderChecklistStamps`, `reorderChecklists` and `deleteChecklist`, and for an add `addStampsToSpanningChecklist` — the
Issues list's selection bar — or `addStampsToIssueChecklist`, which #1512 added beside it for an
issue's own checklist. **That one function is where the screens' rule for an issue's checklist now
lives**: the editor on the issue offers only the issue's members (`useIssueMembers`), so nothing on the
server had to say it, and `addStampsToSpanningChecklist` refuses an issue's checklist outright for the
reason ADR-0020 §7 gives. The new function admits the issue's `IssueMember` rows only; the operation
checks first so its refusal can name the stamps. Translated names go through `translationWrites`, the
catalogue writes' `"language: name"` spelling (#1438), over the same languages the name dialog offers.
**A checklist still named after its issue** follows the issue's translation (`resolveChecklistName`)
until it is renamed or given its own, and the API writes the same columns, so that holds unchanged.

**A repeated name is advisory, as in `ChecklistNameDialog`**: the answer carries `sameNameAs` with the
other checklists' ids and the name is kept (#178's rule for an issue name).

**An add refuses; a remove and an order report.** An add is a statement about what the set contains,
so a stamp that names nothing — `resolveStampRefs`, the size and catalogue writes' resolver — or one an
issue's checklist may not hold refuses the whole call. A remove and an order are idempotent over a
stale list, as #1512 decided: an entry the resolver cannot place is reported under `notFound` with the
reason (`unfoundStamp`), a stamp not on the checklist under `notOnChecklist`, and the rest is done.
`set_checklist_order` is `reorderChecklistStamps` whole — named stamps first, the others after them in
their relative order — and says how many it placed and how many it `keptAfter`.

**Delete refuses what an album prints.** On the screen the confirmation names the albums
(`getChecklistUsage`, `ChecklistUsageNote`) and the delete cascades their cards away; through the API
it is refused with the albums named, so no printed page loses a block the collector has not looked
at. **#1512's issue body named *a series run* as a second user, and the tree says otherwise**: a run of
scan tiles (#1225) reads a checklist once and keeps no reference to it (`getChecklistUsage`'s own
comment, and `AlbumEntry` is the schema's only relation to `Checklist` besides its own rows), so an
album is the one thing there is to refuse on.

**A printed card is not touched.** The divergence report (#778) compares a snapshot with what the
collection would now produce, at read time, so a membership or order change made here shows up on a
printed card exactly as one made on the screen, and nothing is reprinted.

### Following the issue's order (#2208)

**An issue's checklist follows the issue's stamp order until it is given one of its own**
(`Checklist.ownOrder`, `catalog-and-stamps.md`). Every checklist row states it as `followsIssueOrder`
on an issue's own checklist — true while it follows, false once it has an order of its own — and
leaves it out on one spanning issues, which has no issue to follow; `agentChecklist` derives it from
the row. **`set_checklist_order` gives the checklist an order of its own**, because it is
`reorderChecklistStamps`, the editor's drag, and the drag is what sets the flag. **`follow_issue_order`
is the new write that puts it back**: `followIssueOrder`, the editor's *Follow the issue's order*,
which clears the flag and rewrites the order in the issue's at once; calling it on a checklist that
already follows changes nothing and answers the row, and a spanning checklist is refused before the
write. An add (`addStampsToIssueChecklist`) and the editor's tick (`setChecklistStamps`) on a
following checklist place each stamp at its place in the issue's order rather than the end, and a
move of a stamp into the issue (`move_stamp_to_issue`) or out of its parent (`move_stamp_variant`)
reorders the following checklists it touches — all through `syncChecklistsToIssueOrder`, so nothing
in the operation modules knows the rule.

### The order of the checklists themselves (#2679)

**`order_checklists` is `reorderChecklists`, the checklists editor's drag of its left column**, which
the collector asked to have through the API on 2026-11-21 — lifting #1512's choice to leave it out
(*Nothing is deleted, moved or reordered* above). The order is load-bearing rather than cosmetic: the
issue's first standard checklist is the one a single-checklist badge shows and the one a new stamp
joins by default (`ensureDefaultChecklist`), so an agent that created checklists had otherwise to
leave the collector to finish on the screen.

**The scope is stated, never inferred**: `issue_id` for one issue's own checklists, or `spanning:
true` for the ones spanning issues — `reorderChecklists`' `issueId` and its `null`. One of the two is
required and both together are refused, because an entry of the wrong kind is reported rather than
refused (below), and a scope guessed from the first entry would turn a slip into a silent reorder of
the wrong list.

**The rule is the screen's for a list shown with the specialised checklists hidden** (#1617): the
checklists sent take the places they held among themselves, in the order sent, and every one not sent
keeps its place. It lives in the pure `src/lib/checklist-order.ts` (`placeAmongThemselves`), which
`reorderChecklists` writes and the operation reads beforehand, so the two cannot disagree. Sending only
the standard ones therefore leaves each specialised one where it stood; send every one to set the
whole order.

**An entry is a checklist's id or its name** — as `set_area_order` takes an area — compared trimmed
and case-folded within the scope, the id winning; a name two of them share is reported with both ids.
**An entry that is not one of them is reported, never refused**, like the API's other orders: a
checklist of another issue, or of the other kind, under `elsewhere` with where it belongs, and one
naming nothing under `notFound`; the rest are still placed. **The order the checklists already have is
answered with `changed: false` and nothing is written** — the renumbering `reorderChecklists` would do
is skipped, so the same call twice touches no row. The answer states every checklist of the scope,
the specialised included, in the new order as `list_checklists` states each row.

### A checklist's type (#1617)

**Every checklist an operation returns carries its `type`, `standard` or `specialised`** — ADR-0031
§11's `Checklist.kind` under the word the collector's form shows. `list_checklists` and the checklist
writes state it on the row (`agentChecklist`); `get_issue` on each of its `checklists`;
`find_checklist_gaps` on each gap; `get_stamp_size` on each `inherited` row as `checklistType`.
`get_stamp` names a stamp's checklists as **strings**, and `/api/v1` only grows, so it does not turn
them into rows: `specialisedChecklists` beside `checklists` names the specialised ones among them, and
every other one is standard.

**`create_checklist` and `update_checklist` take `type`**, through `createChecklist` and
`renameChecklist` — the name form's own write, which carries the type since #1617 — so no new write
crosses the boundary below. Their descriptions say what the type is for
(`CHECKLIST_TYPE_MEANING`), so an assistant making a checklist of one stamp's colour variants makes
it specialised.

**Every read that lists, offers or counts checklists takes `include_specialised`, false by default** —
the screens' switch, stated per call, and the app's default: `list_checklists`, `get_issue`,
`get_stamp`, `find_checklist_gaps`, `get_stamp_size` and `find_missing_translations` (outside an
`album`, which names what it prints). The domain functions take the answer as a boolean and never read
the screens' cookie, so the two transports cannot disagree about a rule. **`type` on
`list_checklists` narrows to one type, and asking for `specialised` is itself the request for them** —
refusing `type=specialised` without the flag would be a refusal of exactly what was asked.

**A checklist named by id answers whatever its type** — `list_checklist_stamps`, every write, the
trade lines and size applies that take a `checklist_id`. Hiding is about what is offered, never about
what exists. The two parameters live in `operations/checklist-type-params.ts`, one spelling for every
operation; `tests/integration/agent-api-checklist-types.test.ts` holds the *Done when* as calls.

**This narrowed existing answers, and it is not a break.** Every checklist that existed when #1617
landed became standard, so no answer changed then; what changes is what a collector later marks
specialised, which is the collector's decision about their own data rather than a change of meaning.

**The boundary moved by exactly these operations.** `CHECKLIST_WRITES` in
`tests/unit/agent-api-operation-boundary.test.ts` pins the checklist writes `operations/checklists.ts`
imports and fails if any other operation module imports one — `followIssueOrder` joined it with #2208,
and its name pattern learned `follow`; `reorderChecklists` joined
`CATALOG_BOUNDARY`, and left it for `CHECKLIST_WRITES` with #2679. `tests/integration/agent-api-checklists.test.ts` pins the exact list of operations
under `/checklists`.

### Many checklists in one call (#3106)

The owner asked on 2026-12-12 for `update_checklists`: reworking checklists over a large area cost one
call per act (create, add, remove, rename), each through the model. Decisions taken in the thread:

- **One transaction with a savepoint per entry, not a transaction per entry.** An entry is still
  written whole or not at all, and a refusal rolls back only its savepoint; but the preview can then
  be *the same writes rolled back at the end*, which answers exactly what `apply` would do —
  including what a later entry sees of an earlier one and the warnings over the final state. A
  transaction per entry would have needed a second, read-only rule for the preview, and the two would
  drift. `admin.ts` already uses raw `SAVEPOINT`s inside an interactive transaction.
- **The core takes stamp ids and answers in ids** (`runChecklistUpdates`), so a file import can feed it
  rows it resolved its own way; the operation resolves the entries' references once over the call
  (`resolveStampRefsEach`) and names stamps in the answer.
- **`set` keeps the editor's order rule** (survivors keep their places, new ones are appended or take
  the issue's order) — it is a statement about content, as ticking boxes is; `set_checklist_order`
  sets an order.
- **A new checklist spanning issues needs `spanning=true`**: an entry that forgot `issue_id` must not
  quietly become a spanning checklist.
- **"On two checklists of the same type" is read within one issue, or among spanning ones.** A
  thematic checklist spanning issues repeats its stamps' issue checklists by design, and warning of
  every such stamp would bury the warnings that matter. **"On no checklist" is literal**: none at all.
- **Stamps are answered as `st 123 (Mi 12a)`**, not as `AgentNamedStamp` records: the call is for
  reworks of hundreds of stamps, and the owner's point was the context they cost.
- Making the domain writes transaction-taking (`…In(tx)`) also made `setChecklistStamps` append newly
  ticked stamps in the order given, as its comment always said, rather than in the order the database
  returned them.

## Organising the area tree

**Six operations, five of which write** (#1539): the area tree read, an area created under a parent
with its names and catalogue configuration, corrected, moved to another parent, put in order among
its siblings, and an issue moved to another area — setting up a collecting field from a catalogue's
table of contents, and reorganising the tree. What an area is, and how its configuration resolves
for the issues under it, did not change.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_areas` | no | the tree in the Areas screen's order, each area's own and resolved configuration; narrowed by `under` (`GET /areas`) |
| `create_area` | yes | the *Add area* form: name, title names, description, grouping-only, catalogues, prefixes, books |
| `update_area` | yes | the edit form, only what is sent; `clear` hands a field back to the parent |
| `move_area` | yes | the form's parent picker, with what changed for the branch's issues (`POST /areas/{area_id}/move`) |
| `set_area_order` | yes | the tree's drag within one sibling group (`POST /areas/order`) |
| `move_issue_to_area` | yes | the Issues list's *Move to area* (`POST /issues/{issue_id}/move`) |

**`list_areas` is new rather than the vocabulary's area rows widened**: `get_collection_vocabulary`
names areas with `parentId` and `assignable` and is fetched once a session, and the catalogue
configuration, the counts and the resolution are what #1539 asked for and the vocabulary never
carries. A row states the configuration twice — `own`, what the area sets, in the spelling the writes
take, so an agent can read it and send it back changed; and `resolved`, what an issue under it gets
(`effectiveVendorsForArea`, `effectivePrimaryVendorId`, `resolveEffectivePrimaryCatalogNameId`, the
forms' own walks). Counts are direct: `issueCount` and `stampCount` filed under the area itself.

**An area's anchoring markets ride on the same two operations** (#1634; ADR-0064): `anchor_markets`
replaces the list, `clear: ["anchor_markets"]` hands it back to the parent, and a row reads it twice
like the catalogues — `anchorMarkets` as set on the area, `anchoringMarkets` in force after the walk
(absent meaning the home market). Omitted on `update_area`, the list is left as it is, which is also
why `move_area` cannot clear it. `recommend_bid` lists the results a market anchor rests on
(`marketResults`, each with its market) and counts the other markets' results it left out
(`notCounted`). A contact's market is set only as `create_seller` creates one (#1635) — an existing
contact's details are the collector's, as #1390 has them.

**An area's symbol rides on them too** (#1740): `symbol` on `create_area` and `update_area`,
`clear: ["symbol"]` takes it off, and a row carries `symbol` only where one is set. It is the one
clearable field that hands nothing back to a parent — a symbol never inherits — and, like the
anchoring markets, an `update_area` that leaves it out leaves it as it is, so `move_area` keeps it.

**A catalogue's three states are one string each**: `"Mi"` declares the catalogue with its prefix
inherited, `"Mi: GG"` gives it one here, and `"Mi: -"` states *no prefix here* — the column's null,
text and `''` (#675). The read writes them the same way. **The joining (#2657, #2658) sits beside
them**: `prefix_joined` (boolean) beside the area's `prefix`, `joined_prefixes` (`"Mi: true"`) for a
catalogue's own prefix here; `own.prefixJoined` is stated whenever `own.prefix` is, and
`own.joinedPrefixes` / `resolved.joinedPrefixes` name the catalogues whose own or resolved prefix
joins, absent when none. Left out, both keep what the area has (`updateCollectionArea` and
`syncAreaVendors` read the stored flag for a write that omits it), so a prefix changed alone keeps
its box; a joining asked for where the area, or that catalogue's row, states no prefix is refused —
the dialogs grey the box out there. `sameResolvedCatalogues` compares the joined lists too, so a move
that only changes a joining is reported.

**Every write is the screen's own.** `createCollectionArea` / `updateCollectionArea`, then
`syncAreaCatalogBooks` and `syncAreaVendors`, are the two form actions' calls in their order;
`reorderCollectionAreas` is the drag; `moveIssueToArea` is the Issues list's move. The screen's rules
are the domain's — an area under itself or a descendant, a grouping-only area holding issues or
stamps, an assignable area with no valuing book on it or above it (#69, #263), an issue under a
grouping-only area — and each is read in the operation first so the refusal is written for an agent,
since the domain throws plain `Error`s. **No rule is the API's own.** The form's three choices are
kept as the form makes them: the leading catalogue is one of the area's own catalogues, the valuing
book one of its price books, and attaching a book lists its catalogue (`AreaFormDialog` submits the
book vendors with the rest); a catalogue or book taken off stops leading or valuing, as the radio
goes with its row. The title name defaults to the name on a create and follows a rename while the two
are equal (#210), which is the form's mirroring.

**An edit restates what it does not change**, because `updateCollectionArea` writes every column it
is handed; the books and vendors are written only when one of their lists is sent or cleared. A move
is that same edit with only `parentId` changed, so it lands at the end of its new siblings and the
subtree's sort keys are recomputed (#78, #181) exactly as from the form.

**A move answers with what it changed** (#1539's third decision): `move_area` returns, for every area
of the moved branch whose `resolved` configuration differs, its `issueCount` and the configuration
before and after; `move_issue_to_area` returns the issue's own before and after — its issue-level
prefixes (#377) applied to both, since they travel with it — and `numbersOutsideArea`, the catalogues
its stamps are numbered in that the new area does not keep. Per area rather than per issue on an area
move, because a branch can hold hundreds of issues and every issue in one area resolves alike but for
its own prefixes.

**`set_area_order` is `set_checklist_order`'s shape over the domain's stricter write**:
`reorderCollectionAreas` demands the exact sibling set, so the operation sends the named areas first
and the rest after in their order. The areas named must share one parent and are refused otherwise.

**The boundary moved by exactly these operations.** `AREA_WRITES` in
`tests/unit/agent-api-operation-boundary.test.ts` pins the area writes `operations/areas.ts` imports
and fails if any other operation module imports one; `deleteCollectionArea` joined `CATALOG_BOUNDARY`
and `moveIssueToArea` left it. `tests/integration/agent-api-areas.test.ts` pins the operations under
`/areas` and that none deletes an area.

## Translating the collection's texts

**Two operations, one of which writes** (#1452): the texts a language is missing, and the
translations that fill them — hundreds of names an assistant can translate in a sitting, where a
missing one falls back to the default language and on a printed card stays that way (#1308).

| operation | writes | what it is for |
| --- | --- | --- |
| `find_missing_translations` | no | a language's gaps, narrowed by `kind`, `area` (with its subtree) or `album` (`GET /translations/missing`) |
| `set_translations` | yes | `"key: translation"` entries, at most 100, gaps only unless `replace` (`POST /translations`) |

**Every text the app translates, and through the app's own path.** The kinds are
`TRANSLATABLE_ENTITY_FIELDS` under snake_case names (`certificate_status`, an area's `title_name`),
and `tests/unit/agent-api-translations.test.ts` fails if the two lists part. The write is
`saveEntityTranslation`, the in-place gap editor's (#299, #300), so a translation written here is the
row the collector's dialogs write and every listing title and album page reads it at once. Nothing
becomes translatable here that is not in the app, and nothing marks a row as an assistant's.

**A text is named by a key, `kind.field.id`.** A write is a batch and parameters are scalars and
string lists (#706), so each entry is `"key: translation"`, the catalogue writes' spelling (#1438)
split on the first colon — which a key never contains, so a translation may carry colons. The find
hands the keys out and the agent sends them back; it never assembles one from three parameters.

***Missing* is what would fall back**: words in the default-language column and no filled
translation row for the language. A stamp or an issue with no name has nothing to translate, and a
write naming one is refused. **A checklist still named after its issue is not listed** — it prints
the issue's translation (`resolveChecklistName`), so the issue is the gap; that comparison is
column-to-column, which the query builder cannot express, so checklists are filtered in memory.
Everything else pages in the database, the sources counted for `total` and walked in
`TRANSLATION_KINDS` order.

**Narrowed to an album, the list is the page editor's**: `albumTranslationGaps` in `album-editor.ts`
is the texts behind the editor's album-wide *untranslated* figure, deduplicated by the row that fixes
each, in page order — lifted so that the agent and the editor cannot disagree about an album. The
language must be the album's own. A printed card is left out, as the editor leaves it out; nothing
here touches a snapshot, and a translation that changes a card's words is a `text` divergence
(#778) like any other.

**Only the collection's languages** (`getCollectionTranslationContext`: its platforms' listing
languages and its albums' languages, #777) — any other is refused with them in `accepted`, and so is
the default language, whose text is the entity's own column.

**A write keeps what is there.** A text that already has a translation is listed under `kept` with
its current wording unless `replace` is sent; a replacement is under `written` with `replaced`. That
is #1415's protective default, reported rather than refused so that a batch fills every gap it can.
Every entry is checked — the key, the row in this collection, words to translate — before the first
row is written. **No operation clears a translation**: a blank entry is refused, and taking one away
stays on the entity's screen.

## Setting up shipping and packing

**Fifteen operations, eleven of which write** (#1910): the carriers and their rate lists, each
platform's shipping options, the packing supplies with their stock, and the supplies taken out of
stock without a sale — the data the collector would otherwise type in under Settings → Carriers,
on a platform's contact dialog, under Settings → Packing supplies and on the Supplies screen. The
model is #1897–#1900 and #1909 (ADR-0068, ADR-0069); nothing about it changed.

| operation | writes | what it is for |
| --- | --- | --- |
| `list_carriers` | no | every carrier with its tracking address and rate list: each service's cost, usual supplies and `optionCount` |
| `create_carrier` / `update_carrier` | yes | a carrier's name and tracking address; `clear: ["tracking_url"]` takes it off |
| `add_carrier_service` / `update_carrier_service` | yes | a service's name, cost, currency and usual supplies (`POST /carriers/{carrierId}/services`, `PATCH /carrier-services/{serviceId}`) |
| `list_shipping_options` | no | the options by platform, or one platform's, each with its linked service |
| `create_shipping_option` / `update_shipping_option` | yes | an option's platform, name, buyer price, currency and service; `clear: ["service"]` unlinks it |
| `list_packing_supplies` | no | each supply's stock: on hand, value at FIFO cost, short units, its batches |
| `get_packing_supply_history` | no | a supply's uses, newest first: sales that packed with it and uses without a sale |
| `create_packing_supply` / `update_packing_supply` | yes | a supply's name — nothing else is typed |
| `record_supply_use` / `update_supply_use` | yes | supplies taken out of stock without a sale (`/supply-uses`) |

`add_purchase_supply_line` is the fifteenth, and lives with the purchase
operations — see *Entering purchases* above.

**No deleting, and that is the collector's decision on #1910**, the shape #1438 and #1539 have: a
carrier, a service, an option, a supply or a use is deleted in the app. `SHIPPING_WRITES` in
`tests/unit/agent-api-operation-boundary.test.ts` pins each allowed writer to its one operation
module, and `SHIPPING_CLOSED` keeps every delete — with a purchase line's correction and removal, and
all three of a sale's supply-line writers — out of every module. A sale's packing supplies are the
sale's and are not written here at all.

**Every write is the screen's own domain call, and every refusal is the screen's, checked first.**
The screens' duplicate-name refusals are a unique index caught as `P2002` in the server action, and
the domain throws plain `Error`s, neither of which #706 relays — so the operation looks for the row
already holding the name (a carrier or a supply in the collection, a service within its carrier, an
option on its platform) and refuses with its id. The comparison is exact, as the index is: `C6
envelope` and `c6 envelope` are two names to the screen and to the agent alike. The tracking address
goes through `parseTrackingUrlTemplate`, the carrier form's parser, so a template without `{code}`
is refused in the form's words. A use larger than what is on hand is the domain's
`SupplyOwnUseShortError`, relayed with the purchase operation that would cure it.

**An edit restates what it does not change**, because `updateCarrier`, `updateCarrierService`,
`updateShippingOption` and `updateSupplyOwnUse` each write the whole row. A service's `supplies`
replaces its whole list, as the dialog's does, and `clear: ["supplies"]` empties it; left out, the
list is kept (`CarrierServiceInput.supplies` undefined).

**A supply and a service are named, not only identified.** A supply answers to its name, a service to
its `label` — `"Poczta Polska / List polecony"`, which is what `list_carriers` hands out — and to its
own name where only one carrier has a service called that. An unknown name is refused with the names
it would take and an ambiguous one with the ids (`resolveNamedRow`, `resolveVocabularyValue`'s rule
pointed at these reads instead of the vocabulary). A platform goes through the vocabulary, as every
platform parameter does. **A service's usual supplies are `"name: quantity"` entries**, the
catalogue writes' `key: value` spelling read from the **last** colon so a name may carry one, and the
quantity is required: the dialog asks for it, and a defaulted `1` would be the agent's figure.

**Currencies are the screens' defaults.** A service's cost defaults to the collection's base
currency, as the rate-list dialog pre-selects it; an option's buyer price to its platform's currency
(#196), then the base currency — the shipping-options dialog's order. Both take `COMMON_CURRENCIES`.

**The reads are the screens'.** `list_carriers` is `getCarriers` with each service's `optionCount`,
`list_shipping_options` is `getShippingOptions` per platform, and the two supply reads are
`getSuppliesStock` whole — so a batch's cost, a supply's value and a use's cost are the Supplies
screen's figures, absent rather than zero where an order has no rate into the base currency. A supply
row carries its batches and a count of its `uses`; the history is the second read, paged, because it
grows with every sale.

## The administrator's tools are a second list (#2720)

**`ADMIN_OPERATIONS` (`agent-api/admin-registry.ts`) is not part of `OPERATIONS`, and that is the
decision.** `list_feedback`, `get_feedback`, `get_feedback_attachment` (#2727) and `update_feedback` are about the **instance** — the
reports sent with *Report a problem* — while everything in `OPERATIONS` is about the one collection a
credential is pinned to, and `OPERATIONS` is the published contract of `/api/v1` that every
token-holder's OpenAPI document lists. So the three are offered on **`/api/mcp` only**, through
`operationsForMcpCaller`, and only when the credential's account is an administrator
(its email is in `ADMIN_EMAILS`, [`admin.md`](admin.md)). For anyone else they do not exist: absent from
`tools/list`, and a `tools/call` by name answers exactly as a tool that was never there. They are
`Operation`s like any other, so the tool schema, the parameter parsing, the list envelope and the
scope check are the shared ones — a `read` credential is refused on `update_feedback`. Their handlers
read `context.ownerId` and ignore `context.collectionId`; `feedback.ts` checks the administrator
again. The counts at the top of this file are of `OPERATIONS` and do not include them.
**`get_feedback_attachment` answers with a picture**, the one operation that does: its handler
returns an `ImageAnswer` (`types.ts`) and `mcp.ts` draws it as a text block carrying the caption
JSON followed by an MCP `image` block — a model can look at a screenshot, never at a URL it cannot
fetch. The REST dispatcher never meets one, because the admin list is not on `/api/v1`.
→ [`feedback.md`](feedback.md), [`feedback-triage.md`](feedback-triage.md)

## What is deliberately absent

**Absence, not a flag.** Three boundaries in this track are enforced by there being no operation, and
they must stay that way — a switch is something that can be flipped, and an operation that does not
exist cannot be.

- **The agent never publishes to a marketplace** (#711). It drafts, prices and titles an offer inside
  Stamporama; going public stays in the collector's hands. An agent that misreads costs a minute; an
  agent that mispublishes lists a stamp at the wrong price under the collector's name on someone
  else's platform. **Since #711 this is checked rather than asserted**, by two tests that fail on
  different things — see *Working on offers* above. It may **withdraw** one (#2511) — inside
  Stamporama, to the terminal `withdrawn` and nowhere else; see *Withdrawing offers* above.
- **The agent never reaches a counterparty** (#712). It builds and balances trade lines; it does not
  send a proposal, touch a share token, write the partner's feedback or answer it, move a trade's
  lifecycle, record what actually arrived, close a trade, or claim a Colnect list is in step.
  **Since #712 this is checked rather than asserted**, by the same pair of tests failing on
  different things — see *Working on trades* above.
- **The agent never bids, and never reopens or settles a lot** (#1036, narrowed by #1627 and #1628).
  *The agent never writes to the auction watchlist* stood here until #1627, which opened the register
  — adding, describing, capping and correcting lots and a sale's terms — and *never closes or settles
  a lot* until #1628, which opened closing and cancelling. Bidding, reopening, settling and deleting
  stay closed — see *Keeping the auction register* above.
- **The agent never touches a copy through a purchase but an open lot's copies still ordered, never
  does anything to one that cannot be undone, and never deletes a contact** (#1390, narrowed by #2551
  and #2611). *Never touches a copy through a purchase* stood here until #2551, which let it add
  copies to an open lot and correct or remove ones still ordered; *never edits a contact it did not
  just create* until #2611, which opened every detail of a contact through `update_contact`. See
  *Entering purchases*, *Filling a lot* and *Making and editing a contact* above.
- **The agent never deletes or reorders a size preset** (#1415). See *Stamp sizes and presets* above.
- **The agent never deletes, moves or reorders an issue, a stamp or a variant** (#1438). See
  *Building the catalogue* above. **Checklists, catalogue prices, areas, the variant tree and moves
  between issues are the exceptions** (#1512, #1540, #1539, #2140, #2169, #2171, #2172): it moves a
  stamp under another stamp of its issue, brings a variant up, and deletes a variant nothing names —
  see *The variant tree* — moves a stamp with its variants to another issue of its area, deletes a
  base stamp nothing names and an issue with no stamps — see *Between issues* — deletes a checklist
  no album prints and sets the order of its stamps —
  see *Changing checklists* — clears one cell's price as the grid does and never deletes a catalogue,
  a book or an edition — see *Pricing the catalogue* — and moves and orders areas and moves an issue
  to another area — see *Organising the area tree*.
- **The agent never deletes an area** (#1539).
- **The agent never deletes shipping or packing data** (#1910): no carrier, service, option, supply or
  use without a sale, and no purchase supply line corrected or removed. See *Setting up shipping and
  packing* above.
- **The agent never deletes a sale or moves one** (#1949): no sale or line removed, no status, header,
  price, set choice, packing, shipping or share link changed. It records sales and finds or adds
  their buyers, and what it records waits for the collector's *Confirm*. See *Recording sales* above.
- **The agent never hands a proposal to the buyer** (#2303): it does not mark one sent, decline it, or
  make, change or revoke the buyer's link, and reading the message does not count as handing it
  over. It puts a proposal together — from a Facebook post too (#2608), never publishing the post —,
  records what the buyer took, and deletes one that is not sold (#2642). See *Working on proposals*
  above.
- **Conversation entries are deleted** (#2149): a misrecorded entry — twice, or with the wrong
  buyer — is the Assistant's to remove, as it is its to write, and so is a file attached to one
  (#2150). See *The conversation log* above.
- **Price observations are deleted** (#1635): they are market facts the assistant itself records,
  not the collector's transactions, and a misread one must be removable — see *Recording price
  observations* above.

Do not add a publish-shaped, send-shaped, bid-shaped or copy-touching operation to the
registry beyond #2551's three lot-copy writes, whatever it is called, nor an auction write beyond #1627's five and #1628's outcome, nor one that deletes a size preset, deletes an area, deletes a sale or moves one through payment
and shipping, or deletes, moves or reorders an issue or a stamp beyond moving an issue to another area, the variant tree's two writes and #2169's, #2171's and #2172's three. *Two boundaries* was this
section's count until #1036 and *three* until #1390, and both are quoted rather than deleted.

### The two boundaries are not the same shape

**Publishing has a chokepoint and sending does not, and reading the second guard as the first is the
mistake to avoid** (#712). Publishing is an **outbound act**: a handful of domain functions post
something to a marketplace or move a listing's state, all doing one kind of thing, which is what let
#711's forbidden list be short and obvious.

**Nothing in this app sends anything to a trading partner at all.** The partner opens a link. So
*reaching a counterparty* has no single door, and the trade half of
`tests/unit/agent-api-operation-boundary.test.ts` is **six kinds of act** rather than one: minting or
altering or revoking the share link (#640), writing *as* the partner (#641, #658), answering the
partner (#641, #658), moving the lifecycle — `setTradeStatus` is `shared`, `agreed`, `closed` and
`cancelled` in one function (ADR-0039 §5) — recording what actually arrived and closing into a
purchase (#642, #644), and claiming a Colnect list has been carried out (#689, which is
`markOfferListingSynced`'s analogue exactly: it writes nothing outbound and it clears the flag
saying the public record and this one disagree). Each is labelled in the map with which kind it is,
because a seventh kind is what a later reader will have to recognise and there is no pattern to
recognise it by.

**And #712's *writing to Colnect* clause is guarded by the architecture rather than by that list**,
which is the one entry nobody can add correctly by reading `src/` alone. **This app does write to
Colnect**: `extension/src/platform/colnect/list-write.ts` builds `POST /item/col` — `act=check` for
list membership, and since #704 `act=cond` / `act=quantity` / `act=x_cond_qty` to correct the
quantity and grades of an entry the run has just created, because on a *new* entry silence hands the
decision to the list's own defaults rather than preserving anything (#689, ADR-0042, which
`colnect-list-sync.md` calls *a step change with an ADR of its own*). `list-export.ts` asks for a
list's export under the same authority and is a **read** (#690). It runs in the **content script**,
on a colnect.com page, under the collector's own session cookie, same-origin because the call
carries no CSRF token. **No `/api/v1` handler can reach it** — a different package, shipped to
the collector's browser rather than run on the server — so there is no import for the map to forbid
and nothing for it to catch. `markColnectApplied` is the one thing on *this* side that touches the
Colnect story at all, and it writes nothing outbound: it clears the flag saying the public record
and this one disagree, which is `markOfferListingSynced`'s reason and not a Colnect write's.

**An earlier draft of this passage said the clause was *vacuous today* because *nothing in this tree
writes to Colnect over the wire*, and it is quoted because the mistake is the reusable part.** The
grep behind it was `grep -rln 'colnect.com' src/` — one package of a two-package repository — and
the conclusion was stated about *the tree*. `git grep -lF 'colnect.com'` answers **59 files**, 17 of
them under `extension/`. The instrument ran, exited truthfully and answered exactly what it was
asked; what was wrong was the question's scope, which is *the guards protect the instrument; the
remaining failure is the question* (`collaboration.md`) met on a path list rather than on a pattern.

**`deleteTrade` was weighed for that list and left off**, on the reasoning `getOfferListingKit` was
left off #711's. It destroys a trade, which is worse than most things on the list — and it is not a
*send*, no operation calls it, and putting it there would make the list mean *anything dangerous*
rather than *the acts that reach somebody else*. That there is no `delete_trade` operation is a fact
about the registry, which is what the name guards are for.

## The MCP wrapper

`POST /api/mcp` (#709), served by the app itself — nothing extra runs beside the existing
container. **REST is the contract and MCP is a thin wrapper**: one domain layer, one set of
operations, two ways of reaching them.

**The tools are generated from `OPERATIONS` and there is no hand-written list anywhere.** That is
the whole of this issue; everything else on this page about MCP is transport. A hand-maintained tool
list is how MCP and REST drift, and the drift is silent — the list goes on describing an operation
whose parameters moved, and the agent goes on believing it. `buildToolList` is a pure function of an
operation list, exactly as `buildOpenApiDocument` is, and `tests/unit/agent-api-mcp.test.ts` holds
the criterion the same way #706's generator test does: build from one fixture operation, build from
two, and nothing in the test names the second one's parameters.

**Both wrappers run the same `validateOperations` and the same `parameterSchema`.** A malformed
entry fails the first `tools/list` as it fails the first request for the document, and a parameter
type has one spelling rather than one per wrapper — which is the registry's own argument, one level
below the operation.

### What it implements, and what it refuses

**Two eras on one endpoint, chosen per request** (#1222). Revision 2026-07-28 removed the
handshake, and a server that answers it and the revisions before it is what the specification calls
*dual-era*:

- **A 2026-07-28 client** gets `server/discover`, `tools/list` and `tools/call`. There is no
  `initialize` and no `ping` — both are answered `404` with `-32601`, the status that revision names
  for an unknown method. Every request carries its revision and the client's capabilities in
  `params._meta`, and mirrors its method into `Mcp-Method` and, on `tools/call`, the tool name into
  `Mcp-Name`; a missing or disagreeing header is `400` with `HeaderMismatch` (`-32020`), a missing
  `_meta` field `400` with `-32602`. Every result carries `resultType: "complete"` and the server's
  identity in `_meta`, and `server/discover` and `tools/list` carry `ttlMs: 0` and
  `cacheScope: "private"`.
- **A client on 2025-06-18, 2025-03-26 or 2024-11-05** gets exactly what #709 built: `initialize`,
  `tools/list`, `tools/call` and `ping`, with results carrying none of 2026-07-28's fields. The unit
  suite pins that by asserting the keys of a legacy result, so a modern field leaking into every
  result fails a test rather than a client.

**A request is modern when its `MCP-Protocol-Version` header names 2026-07-28 or its body declares a
revision in `_meta`.** The second half is not decoration: without it, a body declaring 2026-07-28 with
no header would read as a header-less legacy client and be served under rules it never asked for.

**The cache hints are two decisions, not defaults.** `private` for the reason
`/api/v1/openapi.json` requires a token (*The document*, below): the list carries no collection data,
but it is the list of things a valid token could do, and `public` would let a shared cache hand it to
a caller without one. `ttlMs: 0` because the list changes only with a deploy and this build cannot
know when the next one is — a positive TTL would be a promise about a deploy nobody has scheduled,
and zero costs one `POST`.

**A legacy `initialize` is never answered with 2026-07-28**, even by a client that asks for it: a
client that sent `initialize` is speaking a revision with a handshake, so it is answered with the
newest one that has one (`LATEST_LEGACY_MCP_PROTOCOL_VERSION`).

**Streamable HTTP, stateless, in both eras**: no `Mcp-Session-Id`, because the tool list is compiled
into the build and every call is authorised from its own `Authorization` header, so there is no
session state to key. A notification — `notifications/initialized` is the one every legacy client
sends — is answered with `202` and no body, because a message carrying no id has nothing to answer.

`GET` and `DELETE` are refused with `405` and an `Allow: POST`: there is no server-initiated stream
to open and no session to terminate, and 2026-07-28 names `405` for exactly that traffic from an older
client.

**Batching is refused**, which is the current specification rather than a shortcut — since 2025-06-18
the body of a POST must be a single JSON-RPC message.

**The `MCP-Protocol-Version` header is refused rather than negotiated when it names a revision this
build does not speak**: `400` with `UnsupportedProtocolVersion` (`-32022`) and `data` carrying
`supported` and `requested`, answered to every era because 2026-07-28 fixes that shape and a dual-era
client reads it to tell a modern server from a legacy one. **That one refusal is also this build's
staleness alarm** (ADR-0090 §4, from ADR-0051 §4): the route logs it naming the ADR, and it fired on 2026-09-13 when the
collector's client first asked for 2026-07-28, which is what #1222 is. **The revision is pinned at
`2026-07-28`** in `MCP_PROTOCOL_VERSION` (`2025-06-18` from #709 until #1222). The decision of what a
request is refused for lives in the pure `mcp.ts` and the route only reads the headers and writes the
log, so `pnpm test:unit` holds the header rules as well as the handshake. A header-less request is not
refused, because the specification lets a server assume `2025-03-26` for one and this build speaks it.

**MCP resources and prompts are deliberately absent — and this is a different kind of absence from
the section above.** *What is deliberately absent* is about boundaries that must stay, enforced by
there being no operation. This one is *tools first*: resources and prompts are worth adding the
moment a concrete need shows up, and are missing only because none has. **The first need showed up
in #3237**: resources now exist for views, and for nothing else (*Views are MCP Apps, since #3237*,
below). Prompts are still absent, for the same reason as before.

### The protocol is the official SDK's since #3235

**[ADR-0090](../decisions/0090-mcp-endpoint-on-the-official-sdk.md) is the decision and carries the
whole argument.** The owner decided it on 2026-12-15 — *the SDK first, interactive views on top of
it afterwards* — and what follows is the summary; where the two differ, the ADR is right.

**Nothing above this heading changed for a client that sends well-formed requests**, and that was
the brief: the tools, their schemas and annotations, the instructions, tool errors against JSON-RPC
errors, the `collection` argument, the scope check, the `401`, the rate limit, image blocks and both
eras are as they were. The one visible difference is that `server/discover` lists only the
handshake-free revisions.

**What moved is who implements the protocol.** `@modelcontextprotocol/server` now does the JSON-RPC
envelope, `initialize` and `ping`, the choice of era, the 2026-07-28 `_meta` and mirrored-header
checks, `server/discover` and the modern result fields. `mcp.ts` builds one server per request, sets
two low-level handlers on it — `tools/list` answering the generated list, `tools/call` running
`callOperationTool` — and maps the SDK's answer back into the same `McpOutcome`.

**`handleMcpMessage` kept its signature, and that is how the move was checked**: the unit suite
written against the hand-rolled dispatch ran against the SDK-backed one as it stood. 65 of its 68
cases passed untouched; three assertions changed, each for an answer that is now the SDK's.

**The SDK is handed a request built in `mcp.ts`, never the real one.** The route has already
limited, authenticated and parsed by then. So the SDK's refusals over `Accept` and `Content-Type`
never fire — this endpoint never asked for either header — and its `Origin` validation is not in
play, which leaves ADR-0090 §5's first deviation exactly where ADR-0051 put it.

**Seven answers are still the adapter's**, each because the SDK's own would have changed something a
working client or the operator sees: a revision this build does not list (refused before the SDK,
with the alarm); a batch (the SDK serves one to the revisions that had batching); a body that is not
a message; `subscriptions/listen` (the SDK opens an event stream for it whatever the response mode,
and nothing would ever be sent on one); a legacy `initialize` without `capabilities` or `clientInfo`
and a `tools/call` with `arguments: null` (the hand-rolled dispatch never read the first two and read
the third as *none*; the SDK refuses all three); a defect in a handler (the SDK would answer with
the error's own message — the adapter keeps it out of the answer and rethrows it, so the route logs
it and answers with its own sentence); and the sentence an unknown method is refused with.

**The revisions are still pinned in `mcp.ts`.** The lists are handed to the SDK and checked against
the header before it, so a bump alone adds no revision, and a unit test fails if the SDK stops
serving one that is listed. The SDK already speaks `2025-11-25`; it is not listed because #3235
changed nothing a client sees.

**`2025-11-25` was listed in #3243** (2026-12-16), as the newest revision with a handshake. What was
read first: the SDK answers every legacy revision through one wire codec, so the revision a legacy
request names changes no answer, and its one branch keyed on it (empty-data SSE priming) needs an
event store and an event stream this endpoint does not have. What 2025-11-25 changed for a tool
server — input validation errors on the tool side, JSON Schema 2020-12 as the default dialect — is
what the endpoint already answered. A unit case holds that a `tools/list`, a `tools/call` and a
refused argument come back byte-for-byte the same under every legacy revision (ADR-0090 §4).

**`mcp.ts` is still pure, and no longer free.** Loading the SDK costs a fraction of a second and
several megabytes the first time a process evaluates it. `route-auth.ts` is imported by every API
route and needed `pinnedReach` from `mcp.ts`, so the reach declarations moved to `mcp-reach.ts`
(re-exported from `mcp.ts`), and a unit test fails if any module under `src/` but the MCP route
imports `mcp.ts`.

**The dependency is never-alone in `renovate.json`** (group *MCP SDK*): what a client is told is
decided inside the library, and a release can change it with no line here changing. The tests pin
what ADR-0090 §5 and §6 list; the changelog covers the rest.

### Views are MCP Apps, since #3237

**[ADR-0091](../decisions/0091-mcp-apps-views-on-the-mcp-endpoint.md) is the decision and carries
the whole argument**; [`mcp-views.md`](mcp-views.md) is how a view is added. The owner decided on
2026-12-15 that the connector should show auction listings, an issue and a sale as small pages
beside the answer, and that the SDK migration came first. What follows is the summary.

**#3237 is the foundation and adds no view of the app's own.** The endpoint behaves as before for
every client until one is declared: no `resources` capability, the same tools. The one addition a
client can see is `get_view_pictures`, and only a request that declares the extension sees it.

**Why a third list and not a flag on `OPERATIONS`.** `OPERATIONS` is the contract of `/api/v1` and
what a model is offered. A read that answers two dozen pictures as bytes is neither: on REST it
would be a second, worse way to get a photo, and in a model's context it is tens of thousands of
characters that say nothing. So the view-only operations are a list of their own, as the
administrator's are, joined on the MCP route alone.

**Why the extension is read off each request and nothing is remembered.** The endpoint is stateless
in both eras. A 2026-07-28 request carries the client's capabilities in its `_meta`, so the question
*does this host draw views* is answered from the request in hand. A handshake-era client says it
once, at `initialize`, and nothing here keeps that — so such a client is offered no view-only tool.
Claude speaks 2026-07-28. Keeping a marker for older hosts is ADR-0091 §3's alternative; it would
make the endpoint stateful for a case nobody has shown to exist, and the route's log line is there
to show it if it does.

**Why a view-only tool may not write.** A host puts the *model's* tool calls to the collector and
not a view's. A write only a view could reach would be a write the assistant does not have, made
without that question — a boundary of *What is deliberately absent* crossed by the back door.
`validateViews` refuses the declaration.

**Why pictures travel as bytes.** A view runs on the host's origin, signed in to nothing, and by
default may load nothing from outside. The alternatives were a signed address a view could load —
which is a photo anybody holding the address can open, for as long as it lives — or an exception in
the host's content policy for this instance's address. Bytes through a tool keep the pictures
behind the same token as everything else, at the price of a size budget the tool states.

**Why `registerAppTool` is not used, and `registerAppResource` is.** The tools are generated and
served by two low-level handlers so that `parseParameters` stays the only argument validator
(ADR-0090). `toolViewMeta` writes the metadata the helper would, and a unit test compares the two,
so a release of the library that changes the shape fails a test here.

**Nothing was drawn in a host.** No session connects a real client (#1040), and the claim is no
wider than the tests: the fixture view is listed and read in both eras, the metadata and the
structured content are what the specification names, the pictures are the caller's own. How a view
looks in Claude is the owner's check on the live instance, after a release that carries one.

### Until #3235 there was no SDK, and the reason was the Prisma-free split

*Kept as the record of the hand-written layer; none of it describes the code now.*
**[ADR-0051](../decisions/0051-hand-rolled-mcp-transport.md) was the decision and carries the whole
argument**, including where the implementation deviated from the specification and why — re-read against 2026-07-28 in #1222.

`@modelcontextprotocol/sdk` writes its HTTP transport against Node's `IncomingMessage` and
`ServerResponse`. A Next App Router route handler is handed a Web `Request` and must return a Web
`Response`, so using it means a stream adapter between the two shapes — more code than the four
methods it wraps, with a failure mode (a half-consumed body, a response that never ends) that no
suite here can see. **And it would move the protocol to the server side of the cut**, where only the
integration suite could reach it; the hand-written module is pure, so `pnpm test:unit` holds the
handshake, the tool schemas and the error mapping.

The cost is stated rather than glossed: when the specification revises, the revision is ours. For
four methods that is the right side of the trade, and `renovate.json`'s never-alone list is why —
an SDK at 0.x tracking a specification that has changed its transport twice would be a never-alone
entry by construction, so the honest comparison is *SDK plus adapter plus a standing never-alone
entry* against *a pure module a unit test holds*.

### Which failures are protocol errors and which are tool errors

**This is the one judgement in the wrapper worth stating rather than inferring.**

- **A malformed message, an unknown method, an unknown tool** is a **JSON-RPC error**. The client
  built the call from a list this server gave it, so the fault is the client's rather than the
  model's reasoning.
- **Anything an agent could act on** — a rejected parameter, a refused scope, a domain refusal — is
  a **tool error**: an ordinary result carrying `isError: true`, the sentence, and the #706 body
  beside it. A JSON-RPC error is handled by the client's transport and may never reach the model at
  all; an `isError` result always does, and the whole point of #706's error convention is that the
  agent reads the sentence and corrects itself.

Nothing runs in either case, so this is a choice about **who reads the refusal** and not about
whether it is enforced.

### One token, one parser, one scope check

**Since #2715 there are two credentials here and since #2728 a call may name its collection**; the
paragraphs below were written when there was one token and one collection, and are still exact about
the parser and the scope check. What changed is in *Authentication* — § */api/mcp takes a second
credential* and § *Which collection a call acts on*.

**The same `Bearer stmpa_…` token as REST**, through the same `resolveAgentApiCaller`, with the same
collection pinning. No second credential and nothing second to revoke. An unauthenticated call is
`401` with the same sentence `/api/v1` uses, plus `WWW-Authenticate: Bearer` — there is no OAuth
metadata to point at, because this surface takes the token the collector minted and nothing here can
issue one.

**The same parser.** MCP takes a single `arguments` object, so a tool's schema flattens an
operation's path, query and body parameters into one — and before `parseParameters` sees them, each
value is put back where its own declaration says it came from. Nothing is reimplemented, so every
coercion and every rejection sentence is the REST surface's. **Unknown keys are routed to the query
bucket on purpose**: that is what makes them refused *with the accepted names beside them*, by the
rejection #706 already wrote, rather than dropped here with a second sentence saying the same thing.

**The same scope check.** The route binds `assertAgentApiScope` to the caller and hands it in; the
wrapper derives nothing and checks nothing itself. The ordering is the REST dispatcher's and for its
reasons — after the tool is resolved, because the answer depends on which one, and before a
parameter is parsed, because there is no point validating inputs for a call that will not be made.

**That binding was the one line of #709 no test covered, and #711 closed it.** The paragraph here
read: *replacing it with a no-op leaves every test in `tests/integration/agent-api-mcp.test.ts`
green, because **nothing in `OPERATIONS` writes** and no request exists that could be refused* —
measured rather than assumed, true when written, and quoted rather than deleted. With three writing
operations in the registry, a `read` token calling `draft_offer` through this wrapper is refused by
that binding and by nothing else;
`tests/integration/agent-api-offers.test.ts` makes the call and reads the refusal out. It is in that
file rather than in the MCP one because the request needs a real platform and real copies, which is
that suite's fixture.

What the MCP suite covers on its own is unchanged: the decision over both directions against the
real `assertOperationScope`, the ordering (a writing tool called with a bad parameter under a `read`
scope answers *forbidden* and never mentions the parameter), and a `read` scope read back off a real
hashed row.

### What the integration test can and cannot claim

`tests/integration/agent-api-mcp.test.ts` imports the route module and drives it with real
`Request` objects: a real hashed token, a real collection, a real `tools/call` answering out of
Postgres. **What it does not establish is that a client library has spoken to it over a socket** —
framing, header negotiation and what a particular client does at connect time are untested. #709's
*Done when* asks for a client to connect and list the tools, and that half needs a person with one;
[`docs/user-guide/agent-api.md`](../user-guide/agent-api.md) is the instructions for doing it.

## The document

`GET /api/v1/openapi.json`, generated, OpenAPI 3.1, **requiring the same token as every operation**.
It carries no collection data, so this is not about secrecy of content: a self-hosted instance is
often reachable from the internet, and publishing the list of things a valid token could do buys an
unauthenticated reader something and the collector nothing.

`validateOperations` runs from `buildOpenApiDocument`, so a malformed registry entry fails the first
request for the document rather than producing a document that describes it wrongly. It refuses a
name that is not snake_case, two operations sharing a name, two sharing a method and path, a
`{param}` with nothing declaring it, a declared path parameter the path does not carry, a body
parameter on `GET`, and a list operation redeclaring `limit` or `cursor`.

**The document carries one hundred and twenty-seven operations.** It was empty on #706, which shipped none; #708
added `get_collection_vocabulary`; #710 added `search_collection`, `get_stamp`, `get_issue`,
`get_copy`, `list_holdings` and `summarize_valuation`; #711 added `find_unlisted_copies`,
`list_offers`, `get_offer`, `draft_offer`, `set_offer_price` and `set_offer_text`; #712 added
`list_wants`, `match_wants`, `find_checklist_gaps`, `list_trades`, `create_trade`, `get_trade`,
`list_trade_lines`, `get_trade_balance`, `add_trade_give_lines`, `serve_trade_requirement`,
`add_trade_receive_lines` and `remove_trade_line`; #1168 added `recommend_bid`; #1037 added
`resolve_catalog_numbers`; #1036 added `list_auction_watchlist`, `summarize_auction_exposure` and
`find_tracked_auction_lots`; #1390 added `list_purchases`, `get_purchase`, `create_seller`,
`create_purchase`, `update_purchase`, `add_purchase_lot`, `update_purchase_lot`,
`remove_purchase_lot`, `add_purchase_expense`, `update_purchase_expense` and
`remove_purchase_expense`; #1415 added `list_size_presets`, `get_stamp_size`, `create_size_preset`,
`update_size_preset`, `set_stamp_size`, `preview_stamp_size_apply` and `apply_stamp_size`; #1438
added `create_issue`, `add_issue_stamps`, `add_stamp_variants`, `update_issue` and `update_stamp`;
#1445 added `set_stamp_colnect_id`; #1452 added `find_missing_translations` and `set_translations`;
#1512 added the eight checklist operations; #1540 added `list_catalog_editions`, `get_catalog_prices`,
`set_catalog_prices` and `clear_catalog_prices`; #1539 added `list_areas`, `create_area`,
`update_area`, `move_area`, `set_area_order` and `move_issue_to_area`; #1627 added `add_auction_lot`,
`update_auction_lot`, `set_auction_lot_lines`, `set_auction_lot_ceiling` and `update_auction_sale`;
#1628 added `record_auction_lot_outcome`; #1635 added `list_price_observations`,
`record_price_observations`, `update_price_observation` and `delete_price_observation`; #1651 added
`set_copy_stamp`; #1910 added `add_purchase_supply_line`, `list_carriers`, `create_carrier`,
`update_carrier`, `add_carrier_service`, `update_carrier_service`, `list_shipping_options`,
`create_shipping_option`, `update_shipping_option`, `list_packing_supplies`,
`get_packing_supply_history`, `create_packing_supply`, `update_packing_supply`, `record_supply_use`
and `update_supply_use`; #1949 added `list_sales`, `get_sale`, `find_or_create_buyer`, `sell_offer`
and `sell_offer_set`; #2110 added `find_missing_catalogue_prices`; #2139 added `create_subtype` and `update_subtype`; #2140 added
`move_stamp_variant` and `delete_stamp_variant`; #2149 added `list_conversation_entries`,
`add_conversation_entries`, `update_conversation_entry`, `move_conversation_entry` and
`delete_conversation_entry`; #2150 added `attach_conversation_files` and
`remove_conversation_attachment`; #2167 added `list_issues`; #2173 added `set_stamp_colnect_ids`, #2174
`update_stamps` and #2175 `create_issues`; #2169 added `move_stamp_to_issue`, #2171 `delete_stamp` and #2172
`delete_issue`; #2198 added `list_sale_attachments` and `add_sale_attachments`; #2204 added
`move_sale_sets`.
*The document carries thirty operations* stood here from #1036 until #1390, *forty-one* from #1390
until #1415, *forty-eight* from #1415 until #1438, *fifty-three* from #1438 until #1445, *fifty-four* from #1445 until #1452, and *fifty-six* from #1452 until #1540 — #1512 took it to sixty-four without saying so here — and *sixty-eight* from #1540 until #1539, *seventy-four* from #1539 until #1627, and *seventy-nine* from #1627 until #1628, and *eighty* from #1628 until #1635, and *eighty-four* from #1635 until #1910 — #1651 took it to eighty-five without saying so here — and *one hundred* from #1910 until #1949, and *one hundred and five* from #1949 until #2110, and *one hundred and six* from #2110 until #2139, and *one hundred and eight* from #2139 until #2140, and *one hundred and ten* from #2140 until #2149, and *one hundred and fifteen* from #2149 until #2150, and *one hundred and seventeen* from #2150 until #2167, and *one hundred and eighteen* from #2167 until #2173, and *one hundred and twenty-one* from #2173 until #2169, #2171 and #2172, and *one hundred and twenty-four* from #2169, #2171 and #2172 until #2198, and *one hundred and twenty-six* from #2198 until #2204. Six earlier sentences are quoted rather than deleted because each stood
in several files and will go on arriving in anything copied from them: *#706 ships no domain
operation, so `paths` is `{}` — valid OpenAPI 3.1, and the honest state of the surface until #710*,
*the document carries one operation*, *the document carries seven operations*, *the document carries
thirteen operations*, *the document carries twenty-five operations*, and *the document carries
twenty-six operations* — which #1037 left standing here although it made the count twenty-seven. What is unchanged is that `build([])` is still the right way to ask what an
empty document looks like — that is a question about the generator, and `tests/unit/agent-api-openapi.test.ts`
asks it of a fixture list rather than of the registry.

## An umbrella that can also be the main type (#2873)

The collector asked that the MCP server cover the whole feature. `get_stamp` carries `canBeMainType`
on an umbrella (absent on any other stamp) and `update_stamp` sets it with `can_be_main_type`,
refused on a stamp with no variants. `get_catalog_prices` marks such an umbrella's row `mainType` (its
prices are the main type's) and follows it with a row of the same `stampId` marked `unsettled`;
`set_catalog_prices` and `clear_catalog_prices` take `unsettled: true` to write that price instead,
refusing a cell on any other stamp. The write goes through `setVariantCatalogPrice` with the grid's
pseudo row id, so the boundary guard's single price write still holds. `get_copy` reports `mainType`
on a copy filed as the main type (and no `unknownVariant` / `variantToSettle`), and `set_copy_stamp`
takes `main_type` — only with one stamp that can be the main type. Covered by
`tests/integration/agent-api-umbrella-main-type.test.ts`.

`add_stamp_variants` takes `base_can_be_main_type` (#2877; the collector, 2026-12-08), the add-variant
dialogs' *Parent is also the main type* box: it sets the base stamp's option in the same write
(`applyParentMainTypeOption`, after the variants exist). Left out, the option is untouched. True is
refused up front when neither the base stamp nor the run makes it an umbrella (a non-variant
`subtype`), and with true `ownPricesKept` is null — the kept prices are the main type's, nothing to
ask the collector. Covered by `tests/integration/parent-main-type-on-add.test.ts`.

### Editing and filing copies (#2985)

**Two writes and a read, settled with the collector on 2026-12-11** (*yes, it may*, answering whether
the assistant may change a copy's condition, notes, flags, tags and location with ref; quoted in
#2985): an assistant tidies copies in bulk and files a run of them into a stockbook. It lifts the
*no copies* of #1390 for those fields and for nothing else — no copy is created, deleted, written off,
restored, sold or moved between documents, and its delivery state, format, certificate and photos stay
the collector's.

**Why a door rather than `updateItem` itself.** The copy form's write takes the whole copy — stamp,
stamps, candidates, exclusions, value modifiers — and its callers are trusted to send only what the
form shows. `copy-edits-api.ts` reads the copy, compares each sent field with what it holds, refuses
what is not the assistant's, and only then calls `updateItem` with the marker's next columns, so the
change is never visible unmarked; the tags go first, in their own transaction with the marker, for the
same reason. A field sent as it already stands is not named, so a second identical call writes
nothing and leaves the marker as it was — an assistant re-filing a page it already filed does not
make the collector review it twice.

**The refusals, and the readings behind them** (each recorded under *Decisions taken without the
owner* in the pull request): a copy that has **left** is a record of what was; a copy **not in hand**
cannot be on a shelf, and filing does not mark it delivered (the purchase screen's *Store copies* does,
and that stays the collector's act); a **piece** has no condition (#2383); a copy in a **live
listing** went up stating its condition, and changing it is the collector's with the listing in front
of them — the agent never publishes (#711); an unknown **tag** is refused rather than created, because
the dictionary is the collector's as every vocabulary is (#708). **A location changed with no ref
clears the ref**: `updateItem` keeps a ref the caller did not mention, which would leave a stockbook
strip of one book on a copy filed in another. **A ref outside a stockbook's numbering is written with
a warning**, because the app's own field warns and writes (#2928) and a stockbook with a tenth strip
on a page is the collector's to know.

**Why *Other change* in the location history.** The history's sources are `ItemLocationMoveSource`,
a database enum; a source of its own for the API would be a migration for a label the marker already
carries.

**Where the collector confirms.** Until #2985 a copy's marker was confirmed on its purchase's screen
alone, which a copy filed from a drawer has none of. The chip moved into the shared copy row, so the
Copies list draws it (and the purchase screen's rows, which are the same component, stopped adding it
in `trailingChips`); the list's *To review · API* filter finds the copies and the selection's
*Confirm reviewed* takes the marker off the ticked ones that carry it; the copy page's *Confirm review*
does one. All three are `confirmCopyApiReviews`, still on `REVIEW_CLEARERS`.

## A part of the catalogue as a file (#3107)

**Asked for by the owner on 2026-12-12**, in a note on what the MCP server still lacked for linking
whole areas to Colnect: *read whole areas to a file* — an area, issues or a checklist, optionally a
span of years, with `stamps`, `issues`, `checklists`, `prices` and `copies` (counts only) to choose
from, as JSONL or CSV; the answer an address, an expiry and the number of rows of each kind,
**never the data**; the link one-time, good for about fifteen minutes, with its own key in the
address and no `Authorization` header, for one collection and one operation; `read` enough for it.
The link mechanism and why it is shaped as it is are [ADR-0086](../decisions/0086-one-time-file-links-for-the-agent-api.md);
this section is the export.

**The readings taken where the note did not say** (each recorded under *Decisions taken without the
owner* in the pull request):

- **Exactly one of `area`, `issue_ids`, `checklist_id`, and none is refused.** *Everything* is never
  the default: a whole collection is asked for by naming its top areas, so the largest file is one
  somebody meant.
- **Each kind is narrowed as its own list narrows it.** A stamp is in by the areas it is filed under
  and its year of issue, which is `list_stamps`; an issue by its own area and year, which is
  `list_issues`. The two nearly always agree; forcing them to would mean inventing a third reading of
  *the stamps of an area* that neither list has. So a stamp's row can name an issue whose row is not
  in the file — rare (a stamp filed under one area in another area's issue), and stated.
- **A checklist as the scope is its own stamps, not their variants.** A checklist is a list; the
  stamps on it are what was asked for. The variant trees are one `issue_ids` call away.
- **Checklists in an area's file** are those anchored to an issue the file covers, and those spanning
  issues that hold a stamp it covers — standard ones unless `include_specialised`, the rule every
  checklist read has (#1617); a checklist named by id is exported whatever its type, as
  `list_checklist_stamps` answers whatever its type. A checklist's row carries **every** stamp id on
  it, in its order, including stamps outside the file: half a checklist is not a checklist.
- **Prices are the recorded rows and nothing computed.** `get_catalog_prices` also answers an
  umbrella's lowest-variant figure and a format's derived one, marked; a file meant for a program to
  compare against a printed catalogue, or to write back, wants what was typed. The unsettled prices
  of an umbrella that is also a main type (#2873) are rows too, marked `unsettled`. A mark stands in
  place of `amount` and `currency`, as the note had it.
- **`copies` is a row per stamp and condition** — `countCopiesByStampAndCondition`, the count a bid
  recommendation shows — and not a figure on the stamp's row, because the note counts rows *of each
  kind* and because a held count without its condition answers nothing a pricing or wants job asks.
- **`hasVariants` is `isUnknownVariantStamp`**, what `list_stamps` means by the word (#3103): one of
  the stamp's direct children acts as a variant. `issueId` is the stamp's first issue by the Stamps
  list's rule (earliest year, year-less last).
- **CSV is one kind per call.** A CSV with five headers is five files pretending to be one; JSONL
  carries a `kind` on every line and is the default. In a CSV a list is one cell joined with `; `
  and `translatedNames` is a JSON object in its cell — the one field that is a map.
- **The order of the file is the order of reference**: issues, stamps, checklists, prices, copies,
  whatever order `include` named them in, each kind in its list's own order.

**Why the file is written at download and not at minting.** Storing it would be a copy of the
catalogue at rest with a lifetime to enforce, and a file nobody followed to clean up; the database
writes it in seconds. The cost is that `rows` is a count of the moment the link was made — which is
what the result description says, and why a program compares it with what it read rather than
trusting either alone.

**Why a plan of ids first.** `planCatalogueExport` reads the ids a selection covers in the file's
order and nothing else, and both the counts and the file go through it: the stamps, issues and
checklists are counted as the lengths of those lists, prices and copies by the very queries that
later write their rows, a batch of five hundred stamps at a time. Twenty thousand stamps are twenty
thousand ids and one batch of rows in memory, even on small hardware.

**Why a POST that declares `writes: false`.** Until this operation every read was a GET and every
other method wrote, though nothing required it: `writes` is what the scope check reads (#707), not
the method. A GET that mints a credential is one a retry or a cache may repeat; and declaring
`writes: true` to match the method would have refused the `read` token the owner said is enough.
What it writes is the link's own row, which is no part of the collection.


## Thousands of changes as a file (#3108)

**Asked for by the owner on 2026-12-12**, in the same note as the export (#3107), as its other half:
*send thousands of changes as a file*. `create_import(kind)` answers an `importId` and a link a
JSONL file is uploaded to; `preview_import` answers what would be written, what is unchanged, what
is refused and what conflicts, with the first fifty problems and a link to the full result, and
writes nothing; `apply_import` writes what the preview showed, and repeated does not write twice.
The kinds, each **on the rules of the tool that exists**: `colnect_ids` (`set_stamp_colnect_ids`),
`catalog_numbers` (`update_stamps`), `prices` (`set_catalog_prices`), and later `issues`,
`checklists`, `translations` (#3109, #3110). One refused row does not stop the others; a row
changed between the preview and the apply is rejected, **not overwritten**; about ten thousand rows
a file; a `revert_import` perhaps later (#3111). The upload link is ADR-0086's, and needs
`read_write`.

**The readings taken where the note did not say** (each recorded under *Decisions taken without the
owner* in the pull request):

- **A row names its stamp by `stampId` or `stampNo`, never by a catalogue number.** A number is
  what a `catalog_numbers` row changes, an area and a prefix away from naming one stamp, and the
  program that wrote the file read the ids out of an export an hour before. Both may be sent, and
  must then name the same stamp.
- **An unknown field refuses the row.** A program that misspells `unsettled` or `certificate` must
  not have its price written to another cell because the field read as absent. `kind` alone is read
  past, so a price row of `export_catalogue` goes back in exactly as it came out.
- **No row clears anything.** The note's rows carry values. Taking a Colnect ID, a catalogue number
  or a price *off* thousands of stamps from a file is a different act with a different risk, and
  each tool already does it a few at a time, where the answer names what was removed.
- **A `catalog_numbers` row carries catalogue numbers and nothing else of `update_stamps`.** The
  kind is named for them; names, dates and attributes by file are not what was asked for. The
  entries are `update_stamp`'s own `"catalogue: number"`, read by its own reader — only the
  catalogues named change.
- **A `prices` row is the export's price row**: `edition`, `condition`, optional `certificate` and
  `format`, `amount` or `mark`, optional `unsettled`. `set_catalog_prices` takes one edition and one
  currency a call; a file takes them a row, because an export of every edition writes them a row. A
  `currency` on a row is checked against the edition's and never converts anything.
- **A stamp — or a price cell — named twice: the later row is refused.** Two rows for one target
  are two answers to one question, and guessing which was meant is how a file overwrites itself.
- **`conflict` is a collision with another stamp; `refused` is a row that is wrong in itself.** The
  note counts them apart and so does the collector: a refused row is fixed in the file, a conflict
  is settled in the catalogue (or by the order of the file). Prices cannot conflict.
- **The file is walked in order, and a later row sees what an earlier one wrote.** A run renumbered
  by one is a file in which every row's new number is its neighbour's old one. Judged against the
  database alone, every row but one conflicts; judged as a set, the apply would need to find an
  order or write through a temporary value — which `update_stamps` does not do. So the preview
  simulates exactly what the apply does, row after row (`simulateCatalogNumberRows`,
  `simulateColnectIdRows`): written from its far end the run is all `write`, written from its near
  end each row conflicts with the next, and the reason says which line to move first. The same walk
  lets a Colnect ID move from one stamp to another in two rows.
- **The preview is a write operation.** It changes nothing of the catalogue, and it rewrites the
  import's own rows with their verdicts; a `read` token starting an import it can never apply is
  no use, so all three declare `writes: true`.
- **A preview may be repeated until an apply starts**, and judges afresh — the answer to
  `changed_since_preview` is to preview again, not to force.
- **Limits**: ten thousand rows, four megabytes, two thousand characters a line. A file over any of
  them is refused whole, with the link left good.
- **Unapplied imports are deleted a week after they were made**, when the next import is created.
  Applied ones are kept with their rows: each `write` row holds what its target held before, which
  is what a `revert_import` would read (#3111, whose open questions — how long, and may a revert
  delete — are the owner's).

**Why the rows are judged at the preview and stored with what they saw.** *Writes what the preview
showed* and *a row changed since is rejected, not overwritten* are the same requirement read from
two sides: the apply must write the previewed rows and nothing judged anew, and must notice when
the ground moved. So the preview stores, with every row it means to write, the resolved value and
what the target held (`before`); the apply reads the target again and takes one of three steps
(`importApplyStep`): already as wanted — `unchanged`; not what the preview saw —
`changed_since_preview`, left alone; else the tool's own write. The write is the tool's
(`writeStampColnectId`, `writeStampCatalogNumbers`, `saveCatalogPriceCell`) and checks its own
rules again inside its own transaction, so a Colnect ID or a number another stamp took in between
is the tool's refusal, answered on that row. The preview decides which rows are tried; it never
decides that a write is allowed.

**Why an outcome per row, and an apply in parts.** Ten thousand writes through the tools' own
transactions do not fit one HTTP call a client will wait for. The apply works for about twenty
seconds, records an outcome on each row as it goes, and answers `complete: false` with what
remains; the next call takes the next rows that have none. That record is also what makes a
repeated apply write nothing — there is no second mechanism for idempotence. A lease on the import
(`busyUntil`, set and checked in one `UPDATE`, two minutes) keeps two calls from walking the same
rows; a call that died lets go when its lease runs out. If the process stops between a write and
its outcome, the next call finds the target already as wanted and records `unchanged` — the count
is one short of `written`, and nothing is written twice.

**Why the upload link is claimed with the rows.** A download is claimed before anything is read
(ADR-0086). An upload claimed first would spend the link on a file that was truncated, the wrong
file, or a form upload — and the agent would have to start a new import to try again. So the route
looks at the link without claiming it (`peekAgentFileLink`), reads and bounds the body, and claims
the link in the transaction that stores the rows and moves the import to `uploaded`
(`storeAgentImportUpload`): the link is spent exactly when the import has its file, and of two
uploads racing on one link the database stores one. The same look is what lets a request made the
wrong way round — a `GET` on an upload link — be told so with the link untouched.

**Why rows and not the file.** The uploaded file is stored as one row a line, with the line's
number as an editor counts it, and not as one text: every string written through the Prisma client
is trimmed (`prisma-text-trim.ts`), which would drop a leading blank line and move every line
number the problems are reported by.

**Measured, on a development machine against the test database** (2026-12-12, not the live
instance): a file of 10,000 rows uploads in about half a second and previews in one to two
seconds for each kind; the apply writes roughly 90 Colnect IDs, 50 catalogue numbers or 130 prices
a second — a stamp's number is the slowest because `update_stamps`' duplicate check runs for each —
so 10,000 rows are four to ten calls of `apply_import`.

### Checklists from a file (#3109)

**The fourth kind the owner named** (2026-12-12, point 3 of his list: *later `issues`, `checklists`
(point 2), `translations`*; point 2 is `update_checklists`, #3106). A row is one entry of
`update_checklists` and stands on that tool's rules; the file is one call of it, previewed and
applied through the three import operations.

**The readings taken where the note did not say** (each under *Decisions taken without the owner*
in the pull request):

- **A row is the entry as a JSON object, in the file's camelCase**: `checklistId` — a change — or
  `issueId` / `"spanning": true` — a new checklist — with `name`, `names` (an object, language to
  name), `clearNames`, `type`, and `stamps`, `add`, `remove`, `set` as lists. It is turned into the
  tool's own fields and read by the tool's own reader (`readChecklistUpdateFields`), so what the
  tool refuses, a row is refused for, in the tool's sentence respelled for the file
  (`checklistRowSpelling`).
- **A stamp in a list is its id (text) or its short number (a bare integer)** — what a stamp row of
  `export_catalogue` carries — and never a catalogue number, as in the other kinds. A stamp to put
  on a checklist that is none of the collection's refuses the row, as the tool refuses an entry
  over a stamp it cannot name; one to take off that names nothing is reported (`notFound`).
- **An empty list is refused.** `"set": []` could be read as *empty the checklist*; a program that
  built an empty list by mistake must not have it read so. The tool empties a checklist with
  `remove`.
- **The preview is the tool's own preview over the whole file**: every row of the file as one call
  of the many-checklists core, in one transaction that is rolled back. So a later row sees what an
  earlier one would do — and, unlike the first three kinds, **two rows may change the same
  checklist**: they are two steps, not two answers to one question. A row cannot refer to a
  checklist an earlier row of the same file creates: that checklist has no id until the apply.
- **The tool's outcomes are the import's verdicts**: created and updated are `write`, unchanged is
  `unchanged`, refused is `refused`. There is no `conflict`: nothing of a checklist collides with
  another stamp's.
- **The tool's warnings never refuse a row, and come by line**: a stamp that would be on two
  checklists of one type, or on none, is reported on the rows that bring it about — the row that
  took the stamp off, or that put it on one of the checklists named — in the preview's answer
  (`warningCount`, the first fifty) and on each row of the result file. They are worked out once,
  over the whole file, at the preview; the apply does not work them out again.
- **A row is left alone when its checklist is not what the preview found**: its name, its type, its
  translated names and its stamps *in their order* are stored with the row (`expect`), and the core
  refuses the entry (`changed`) when any differs — a reorder too, because a `set` would overwrite
  it. A checklist deleted meanwhile is `changed_since_preview` as well. It follows that a row
  worked out on top of an earlier row that was left alone is left alone too.
- **At most 500 rows a file, and lines of up to 100,000 characters.** A row names every stamp of a
  checklist, so the two-thousand-character line of the other kinds is too short; and the preview
  runs the whole file in one call, so the file is as long as one call can preview, not as long as
  one can read. The limits are the kind's, and the kind is carried by the upload link's own `spec`.

**Why the row's outcome is written in the row's transaction.** The first three kinds are safe to
write twice: a Colnect ID, a number or a price already as wanted is `unchanged`. A new checklist is
not — written twice it is there twice. So the apply runs each row through the core alone
(`applyChecklistImportRow`), and the core writes the import's record of the row in the same
transaction, before it commits (`alongside`): the checklist and its outcome are there together or
neither is. The record itself is taken only where the row has none, and says whether it was — a
row another call answered for while this one was writing it gives its writes up.

**Why the core grew three things rather than the import reading checklists itself.** The core is
`operations/checklists.ts`' alone (`agent-api-operation-boundary.test.ts`), and its checks run
inside its transaction. What a checklist held *as the entry found it* (`before`), the refusal of
one that is no longer that (`expect`), and a write of the caller's alongside are each a few lines
there and would be a second reader of checklists anywhere else. `update_checklists` sends none of
the three, and answers as before.

**Measured, on a development machine against the test database** (2026-12-13, not the live
instance), a file of creations and changes over issues of six stamps: the preview costs about 11 ms
a row — 500 rows in a little over 5 s, 1,000 in 11 s, 2,000 in 25 s — because it is the tool's own
writes, row after row, inside one transaction; the apply writes about 60 rows a second, so 500 rows
are one call of `apply_import`. The cap of 500 rows is that measurement with room for a slower
machine.

### Issues and translations from a file (#3110)

**The last two kinds the owner named** (2026-12-12, point 3 of his list: *later `issues`
(`create_issues`), `checklists` (point 2), `translations` (`set_translations`)*). A row of `issues`
is one issue of `create_issues`; a row of `translations` is one entry of `set_translations`. Each
stands on its tool's rules and is previewed and applied through the three import operations. No
table and no operation was added.

**The readings taken where the note did not say** (each under *Decisions taken without the owner*
in the pull request):

- **A row of issues is `create_issue`'s body as a JSON object, in the file's camelCase** — `area`,
  `year`, `name`, `names` (an object, language to name), `catalogNumbers`, `stampsFrom`,
  `generateStamps`, `sizePreset`, `prefixes`, `joinedPrefixes` — which is what an entry of
  `create_issues` is. The row reader checks shapes only (`parseIssueRow`); the values are judged by
  the tool's own parser and checks, and its sentences come back respelled for the file
  (`issueRowSpelling`).
- **A stamp the collection already has is a `conflict`**, where the tool refuses the call: the
  owner's own word for the preview's fourth count is a collision with another stamp, and this is
  one. The sentence is the tool's (`duplicateCatalogNumbers`), the stamps that have the numbers are
  in `accepted`. **So is a number an earlier row of the same file creates** — the tool would refuse
  the second call for the first one's stamps, and the preview has to say so before either is
  written. The earlier row wins; a row that is itself a conflict creates nothing, so it takes no
  number from a later one.
- **At the apply an issue is `written` or `refused`, never `changed_since_preview`**: the row has
  no target that could have changed. A number another stamp took since the preview is the tool's
  refusal at the write, answered on the row, and the next row goes on.
- **A row of translations carries its language and its `replace`.** `set_translations` takes both
  once a call; a file is not a call, and a file of prices already spans editions. A text that has
  another translation and no `"replace": true` is **`unchanged`, with the reason and the
  translation it has** — the tool keeps it and reports it under `kept`, which is not a problem to
  put before the collector, and a row that is neither written nor wrong has no other count.
- **The same text named twice in one language refuses the later row**, as a stamp named twice does
  in the first kinds; the tool refuses the whole call for it, and a file never fails whole.
- **A file takes no translation off**: an empty `text` is refused, as no row of the first kinds
  clears.
- **The language is checked again at the write**, as the tool checks it on every call: one the
  collection no longer lists or prints in is the tool's refusal. A text emptied in the collection's
  own language since the preview is that too; one that is gone is `changed_since_preview`.

**Why the tool's checks were split from its write rather than called twice.** `create_issue` checks
and writes in one function, and its last check — the stamps that exist — costs a lookup per call.
`planIssueCreation` is the part before that check, moved out and writing nothing; the tool and the
apply go through `createPlannedIssue` (plan, duplicates, write), in the order the tool always had.
The preview plans every row and then asks for the whole file's stamps **once**
(`findCatalogDuplicatesForContexts`): each entry in its own prefix context, every candidate back
with its identity key whether a stamp holds it or not, which is what the walk over the file's own
rows (`simulateIssueRows`) compares. A test holds it to the single check's answers.

**Why what a row made is written with its outcome.** An issue, like a checklist, is not safe to
write twice, so `createIssue` takes `alongside` — a write of the caller's inside the creating
transaction — and the import's record of the row is that write. The same statement puts the ids of
what was made into the row's stored detail (`importDetailWithMade`: `issueId` and `stampIds` in the
order of their numbers; `checklistId` for a new checklist, from this change on). The result file
shows them, and a later `revert_import` (#3111) has nothing else to find them by.

**Measured, on a development machine against the test database** (2026-12-13, not the live
instance). Issues numbered in two catalogues, six stamps each: 10,000 rows upload in about half a
second and preview in under two seconds — the same against a collection that already held 12,000
stamps, and 2,000 rows that all collide in under one — and the apply creates about 20 issues a
second, so 2,000 issues were five calls of `apply_import`. Translations: 10,000 rows preview in a
little over a second, and the apply writes about 175 a second, so 10,000 rows were three calls.
Both kinds keep the 10,000 rows of the first three: the preview is far from its limit, and the
apply is bounded a call whatever the file's length. An issue's line may be 10,000 characters, for a
row that lists its numbers one by one.

## Undoing a file import (#3111)

**The owner's two decisions (2026-12-13, on decision cards in the project conversation, recorded
in #3111).** An applied import stays revertible for **seven days**, and its record is then deleted;
the thread had proposed thirty. And a revert is **whole**: it may delete what the import created —
issues, stamps, checklists — **but never anything that has since gained copies**; such a row is
refused and reported. Deleting rows the import itself created is that decision, not a destructive
migration: the migration only adds three nullable columns.

**Why the last line goes first.** Rows are applied in the order of the file and a later row sees
what an earlier one wrote — a run renumbered from its far end, a Colnect ID freed by one row and
taken by the next. Undone the other way round, every row finds its target as its own write left
it, unless something else has touched it since.

**Why a target that is neither value is left alone.** It is the apply's `changed_since_preview`
turned round: the import's record says what it wrote and what was there before, and a third value
is somebody's later work — putting the old value back would undo it. The rule is pure
(`importRevertStep`), with the apply's: a target already as before is `unchanged`, so a row put
back before its outcome was recorded is never put back twice.

**Why "gained copies" reads as `delete_stamp`'s whole list.** A created stamp is deleted by the
stamp delete dialog's own write, which only `variant-tree.ts` may reach, and that module refuses a
stamp anything names — copies, offers, wants, auction lot lines, price observations, trade lines,
variants. Copies are the case the owner named; the others are the same kind of later work, and an
agent never takes a record with a stamp (the collector's decision of 2026-10-24). The issue's row
is then refused **whole**: no stamp of it is deleted until every stamp may be, so a half-reverted
issue never exists. An issue that holds a stamp the import did not create, or whose stamp is filed
under another issue too, is `changed_since_import` — deleting it would take that work along.

**Why a checklist keeps its `after`.** A created checklist must be deleted only while it is the
one the import made, and a changed one put back only while it is as the import left it; neither
can be told from the preview's `expect`, which is the state **before**. The apply now reads the
checklist inside the writing transaction and stores it in the row's payload with the outcome
(`recordAgentImportOutcome`'s `payload`). Rows applied before that carry none and are refused. The
put-back goes through the core with `expect` = that `after`, so a race with the collector is the
core's own `changed` refusal; and since a `set` keeps the places of stamps that stay, the entry
also names the **order** to restore (`ChecklistChangeUpdate.order`, `reorderChecklistStampsIn` —
the editor's drag, which gives the checklist an order of its own).

**Why the apply stops once a revert starts.** An import still `applying` may be reverted — an
agent that sees a bad first call should not have to finish writing to undo it — and an apply call
after that would write rows the revert has already passed. `reverting` and `reverted` refuse both
`preview_import` and `apply_import`.

## Card-scan tiles and their shortlist (#3158)

**Why the assistant and not the app.** The AI-integration analysis of 2026-12-13 ranked tile
identification first and recommended the MCP route before any model inside the app: the collector's
own Claude subscription does the looking, so there is no API key, no provider, no bill and no new
secret, and the tiles already identified make a free test set. The owner approved it that day; an
in-app *Suggest* button or a pre-read of a batch after upload is decided after the pilot.

**Why bytes, against #706.** *Photos are URLs* assumed the agent could fetch the photo route with its
token. A claude.ai connector cannot: the model sees what a tool answers and nothing it would have to
fetch with the collection's credential. #2727 had already answered a screenshot as an image block for
the administrator; the tile reads do the same, reduced, and are the only collection operations that
do.

**Why a shortlist and never an identification.** A wrong identification files a copy against the
wrong stamp and the wrong money; a wrong candidate is a row the collector ignores. The shortlist
(#607) already had the one-click identification the collector wanted, so the assistant writes there
and the decision stays a click. A tile is not a copy, so the copy-touching boundary is not crossed.

**Why the app scores the pilot.** A model asked to report its own accuracy can miscount, and a model
that has read the answers cannot make a blind list. So the answers are hidden unless asked for, and
`check_tile_shortlists` counts. The tree rank is the figure that matters: a picture rarely settles a
variant, and the app has better tools for that step.

## The collecting goals, written (#3177)

**The word.** #3132 shipped reads only, by the owner's choice of 2026-12-13 to open writes on a
separate word. He gave it the same day (asked *"Dodać zapis, czyli tworzenie i edycję celów, linii
oraz presetów, po przebudowie Goals i formatach?"*, he answered "Tak"), after certificate
requirement sets (#3171) and formats (#3173) landed so the writes could cover both. Delete was not
in the question, and the pricing strategies (#2984) had already set the precedent of opening create
and edit without delete; *keep this one* and replacement pairs are about copies, not goals.

**Why no preview, though the issue first said "preview unless `apply`".** The issue was written
before the domain was read closely. A goal writes nothing but itself (ADR-0087): every status is
derived, so nothing outside the goal moves and an edit is undone by the edit back. A preview would
have needed the domain's writes split into `…In(tx)` halves *and* the goal reads run inside the
same transaction — every read in `collecting-goal-reads.ts` uses the global client. Answering the
board's figures before and after gives the agent what the preview would have shown, after the fact
but at no risk, which is how `create_pricing_strategy` answers too.

**Why a lost format row refuses rather than widening the line.** A stored line that asked for one
format row, when that row is no longer sent, could fall back to *as the goal* — every row. That
would quietly put the line's stamps into formats the collector never chose for it; refusing and
asking for `scope` costs the agent one call.

**Why the vocabulary gained the sets.** A goal names its set by name in `certificateRequirements`;
without a list of the sets an agent could neither pick one for a new goal nor find one to edit.


## The albums, read (#3264)

The last piece of *Albums by goal* (#3261 album from a goal, #3262 chapters by area, #3263 the goal
page's card). Until here the agent API knew albums only as names on a checklist (`list_checklists`
→ `albums`) and as a way to narrow the translation gaps.

**Reads only.** The backlog manager wrote the issue so, and no owner decision opens an album write
to an assistant. The reason is the one ADR-0045 gives for the model: an album is a printed object,
and every write — making one, linking it, gathering, a change to its chapters — moves pages that
may be on paper. They are refused by absence, pinned by name (`ALBUM_WRITES_ABSENT`), so a later
operation cannot reach one by another name without the test saying so.

**Why every figure goes through a screen's own function, at the price of a plan per album.** The
issue's *Done when* is "the figures agree with the album screen". The goal page's card (#3263) has a
batched read for what waits and what is outside the goal, but it is per goal and knows nothing of an
album with no goal, and no batch can count sheets: a live sheet is a derivation (ADR-0045 §3). So
`list_albums` calls, per album on the page, the read behind each figure — `getAlbumGathering`,
`getAlbumChapters`, `getAlbumSheetCounts` — and agreement holds by construction rather than by a
second query written to match. The plans run one after another: a page of twenty-five planned at
once would be twenty-five of the heaviest read the app has racing for the same connections, for an
answer nobody is watching a spinner for.

**Why `getAlbumSheetCounts` moved out of the goal card's read.** The card counted sheets inline. Two
callers counting the same thing is where *38 · 31 printed* would start to differ between the goal's
page and the assistant; one function now answers both.

**Why the source is flat and exclusive.** `source` says which of the two an album is, and the row
then carries that source's fields only. An album on a goal still stands on an area (the name
suggestion; its one chapter while undivided), and stating `area` on it would read as *gathers from
this area* — which is exactly what it no longer does. Where the area matters it is in `chapters`.

**Why `outsideGoal: 0` is stated and `entriesInNoChapter: 0` is not.** *Nothing is outside the
goal* is the answer to the question an assistant is asked about a goal album, on every such album;
*in no chapter* is an exception most albums never have, and a key at nought on every row would be
bytes saying what its absence says (`compact`'s rule, read the way #348 reads `copies: 0`).

**Why `albums` on a goal is absent rather than empty.** The vocabulary is paid for on every later
turn (#708), and most goals of most collections have no album. `formats` on a goal already works
this way: absent is *any format*.

**Why `include_specialised`.** Every read that counts checklists takes it (#1617). Here it is the
Entries tab's per-browser switch, which only an album with no goal reads (#3261) — an album on a
goal gathers by kinds it stores, and two callers must get the same count for it.

## The registry as a list of lists (#3304)

The module-boundary review of 2026-12-17 found `registry.ts` edited by every MCP issue (24 commits in
30 days), so parallel MCP threads conflicted in its one array. Each operation module now exports its
own list and `registry.ts` flattens a list of those lists; the tool set, its order, descriptions and
schemas are unchanged (the pull request compares the OpenAPI document and the MCP tool list before
and after). **The order was kept, not regrouped**: it is the order an agent meets the operations in,
and five modules (`attention`, `offers`, `proposals`, `checklists`, `purchases`) have operations in
more than one place in it, so each of those exports one list per place rather than the registry
being reordered by module. No file moved into a module folder: the split produced no new file.

## Photo and attachment links carry the instance's address (#3498)

From #706 these links were bare paths, on the reasoning that the agent had reached the instance at some
address and could resolve against it, and that the app had no public address of its own to state. Both
stopped holding: `BETTER_AUTH_URL` is that address, and the one-time file links state it since #3107;
and a client that connected through another address resolved the path against that one and got a 404.
So `photo-url.ts` puts `appBaseUrl()` in front, and an instance with none configured still answers the
path. **Not taken from the request**: a header is the caller's to write, and the address a client
connected through is exactly the one that may not serve the file. **A record's `path` stays
relative**: it names a screen and nothing fetches it.
