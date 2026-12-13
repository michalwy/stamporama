# ADR-0013: Offer-owned sale composition

## Status

Accepted. **Supersedes ADR-0012 §1 (two axes Lot/Offer), §2 (recursive Lot), and §5
(cross-platform coordination).** Carries over unchanged: ADR-0012 §3 (offer lifecycle, since
extended to `preparing → ready → (pending →) active ↔ paused → sold / withdrawn`; #188, #246, #1778), §4 (one currency per offer/sale, FX frozen at the
transaction date), and §6 (proportional P/L allocation engine, `sale-allocation.ts`).

## Context

ADR-0012 modelled a sale as two orthogonal axes: a platform-agnostic **`Lot`** (the package)
listed as **`Offer`s** on each platform (`Lot` **1:N** `Offer`). In practice the *shared*
`Lot` is the wrong coupling:

- Coordination after a sale never actually flowed through the `Lot` — ADR-0012 itself says
  "the `Item` is the thread". The shared `Lot` only ever added coupling on top.
- That coupling makes per-platform reconciliation impossible to express. Selling one sub-lot
  on Colnect leaves the *same* lot's offers on Delcampe/Allegro needing a manual "decrement
  quantity / update photos" action — but there is nowhere to record "I've handled this **on
  this platform**", because the state is shared. Acknowledging it on one offer would wrongly
  clear it on every offer of that lot.
- Editing a `Lot` retroactively mutates every live offer built from it.
- The `unit` vs `quantity` lot recursion (`lot_sub_lot`) is extra machinery for something a
  collector thinks of simply as "this listing has N of these".

There is **no production data** — the entire sales module (#162–#166) merged within the last
handful of commits (v0.18) and nothing has been listed for real yet. So this is a clean schema
replacement, not a data migration.

## Decision

**Collapse `Lot` into `Offer`. Each offer owns its own composition**, mirroring the purchase
model's `Purchase ⊃ PurchaseLot ⊃ Item` containment:

```
Offer   (platformId, url, price, currency, state, …)          — a listing on ONE platform
  1:N
OfferSet (offerId, title?, sortOrder)                          — one atomic sellable unit
  N:M ── Item   via OfferSetItem(offerSetId, itemId, sortOrder?) — the copies in that unit
Sale / SaleLine → offerSetId?       (+ sale_line_item.itemId UNIQUE — no-double-sale, unchanged;
                                      null on copies sold on no offer, §8)
```

### 1. Offer owns its content; there is no shared package

`Lot`, `LotItem`, and `LotSubLot` are removed. An offer is composed **directly**: you create
the offer (platform, price, currency), then add its sets. Nothing is shared between offers — the
same three stamps listed on Colnect and Delcampe are **two independent offers**, each with its
own sets. Editing one never touches the other. This is the whole point: **each offer tracks its
platform independently.**

### 2. A `Set` is the atomic sellable unit — no unit/quantity kind

A **set** holds one or more `Item`s that sell **together and indivisibly** (a series / *komplet*
never breaks apart). There is no `kind` discriminator anywhere:

- offer for a single stamp → **1 set, 1 item**
- offer for a single series → **1 set, N items**
- quantity offer → **N sets** (each 1-item or N-item)

Every offer is uniformly "an offer with N sets"; a single-item offer is just the `N = 1` case.
The old `unit` vs `quantity` distinction disappears.

### 3. `Item` stays the cross-platform thread — `OfferSet ↔ Item` is N:M

This is the one place the analogy to `PurchaseLot` (which owns its items 1:N via `item.lotId`)
**does not** hold: a physical copy must be listable on several platforms at once, so
`OfferSetItem` is an **N:M join**, not an owned FK. Selling a copy retires it globally
(`sale_line_item.itemId` UNIQUE — the no-double-sale guard is unchanged), and every *other*
offer whose set still holds that copy surfaces as needing action (§4).

### 4. Cross-platform coordination — per-offer, self-resolving, no stored flag

Derived, no task entity, no marketplace API (as ADR-0012 §5). An **active** offer **needs
action** when any of its sets holds a copy that has already sold (via a different set). Because
each offer owns its sets, the collector **resolves it directly on that offer**, with no shared
state and no acknowledgement watermark:

- **Quantity still available** → open the offer, **remove the dead set** (the one holding the
  sold copy). This *is* the decrement — the offer now lists one fewer. It maps 1:1 to reducing
  the quantity on the platform.
- **Nothing left to sell** (all sets dead / a komplet's set is dead) → **withdraw** the offer.

The signal clears the moment the offer no longer holds a sold copy — nothing to "mark done"
because the resolving edit *is* the record.

**Computed in the database, not in memory.** The derivation is one SQL query returning only the
flagged offers and their dead-copy counts (`needsActionRows` in `src/lib/offers.ts`), used by the
list rows, the "needs action" filter, and the toolbar's filter counts (#332) alike. It started as
an in-memory pass over every active offer with its sets and copy ids, which is a five-figure row
count at the collection sizes this is built for — at 15k active offers / 90k copies that pass cost
~180 ms and grew with the collection on every list render, while the SQL form is ~30 ms and is
dominated by a single scan of each side. Two properties of the query matter and should survive
edits: `sale_line_item` is reached through a plain join (never a materialized CTE) because sales
accumulate without bound and the planner must stay free to probe its UNIQUE `itemId` index instead
of scanning; and the bidding source is pre-grouped **per copy**, so two live auctions on the same
copy flag both offers rather than an arbitrary one.

Because the query always compares against the whole collection, a page of list rows gets correct
flags regardless of which offers share its page — a bid on page 3 flags its twin on page 1.

**Extended for auction platforms (#215).** A bid on an auction listing commits the collector
before a sale is actually recorded — well before the derivation above has anything to key off.
`Offer.inActiveBidding` is a stored boolean, independent of `state`/`sold` and freely revertible,
that the collector sets by hand the moment a bid lands. It plugs into the *same* derivation as a
second source alongside `sale_line_item`: a copy held by another active offer with
`inActiveBidding = true` counts as "needs action" for every *other* active offer holding it, with
no separate flag or watermark on the flagged offers — resolving it (withdraw / remove the set) or
reverting the bidding flag both clear it live, same as the sold case.

### 5. Selling "1 of N interchangeable" binds a specific copy

When a quantity offer sells one of several interchangeable sets, the seller picks which physical
set ships; the sale binds that set's exact copies (whole-set integrity, as today). Default in
the picker: any still-available set. **Refined by #697 and §7 below**: which set left is a decision
rather than a fact about the order, so a set an automatic pick took is marked
`SaleLine.setChoicePending` until a person confirms or swaps it — and the person best placed to
choose may be the buyer. On *other* offers, the now-sold copy makes its containing
set the one to remove (§4) — since the sets are interchangeable, the collector may remove any
equivalent set to decrement.

### 6. Composition is ordered (#306)

Both levels carry an explicit order, because "the second lot" and "second from the left in the
collage" are things a buyer sees, and the generated listing texts and the offer photo plan (#309)
both enumerate the composition:

- `OfferSet.sortOrder` — non-null, dense, 0-based within the offer. Purely explicit: the collector
  drags sets into place, new sets append.
- `OfferSetItem.sortOrder` — **nullable on purpose**. `null` means "derive from the catalog sort
  key" (`stamp.primaryCatalogSortKey`, ADR-0014); a value means the collector hand-corrected it.
  Without the distinction there is no way to tell "this is how catalog order came out" from "this
  is how I want it", and no safe rule for where a newly added copy goes. A set is kept
  all-or-nothing: reordering writes a position for every copy in it, resetting clears them all, and
  a copy added to a hand-ordered set appends while one added to a derived set stays derived.

The comparators live in the pure `offer-set-order.ts` so server reads, duplication, the sale flow
and (later) the photo planner all order a set identically. No read may fall back to cuid order.

### 7. The buyer can choose their own copy, through a link (#699)

A listing of three identical copies is one listing because the three are the same thing *as far as
the listing was concerned*. They are not the same stamp: the centring, a corner perf and the exact
shade differ, and the person who is going to own one has an opinion the seller does not. So the
decision §5 leaves with the seller can be **handed to the buyer**, and asking them costs a link.

**`SaleShareToken` is `TradeShareToken`'s shape (ADR-0039 §9) with the trade swapped for a single
sale**, and that swap is the whole security argument here too: the token names one sale, and every
read it authorises is about that sale's own lines — the ones nobody has chosen a set for, and the
copies those sets hold. A leaked link exposes exactly the question the seller asked. One row per
sale, regenerating replaces it, and the raw token is sealed beside its hash (#681) so the seller can
be shown their own address again. What it deliberately does **not** carry is a `showValues` switch:
a trade's page is a column of figures and disclosing them is a real choice, while this page has no
figures at all — the buyer knows what they paid, and nothing else about the sale or the collection
is on it in any setting.

**The pick is the seller's own write.** `swapSaleLineSet` (#697) and nothing beside it: the copies
move, the price stands (it is what the buyer paid), the packing marks of the copies that are no
longer going are dropped, and `setChoicePending` clears — exactly as when the seller picks. Two ways
to make that write would be two places for it to differ. One flag goes in with it:
`SaleLine.setChosenByBuyerAt`, which is how the seller sees *who* chose and how the buyer's page
knows which settled lines are still theirs to change. Any later swap by the seller clears it — the
parcel is theirs to pack, and once they have overridden the pick the line is no longer the buyer's
answer.

**The window is the parcel, and it closes at `packed`.** Up to then the question is live and the
buyer may re-pick as often as they like; from `packed` on it has been answered in the physical
world, and a pick landing afterwards would rewrite the record to say a copy left that did not while
dropping the packing marks the seller had made. The link still *opens* after that — the buyer is
entitled to see what was chosen — and says why it no longer asks. The seller's own override is
unaffected in every status: correcting the record of what actually went is a different act from
being asked which one should go.

**What is on the page is the pictures.** Only the lines still pending a choice, plus the ones this
buyer answered; each candidate is its copies' scans, a radio, and *Copy 2*. Set titles, copy
numbers, shelves, cost bases and the rest of the order never enter the payload rather than merely
going undrawn — the surest way to keep something off a page is for it never to be in it.

*Amended (#3120; the owner, 2026-12-13).* **The rest of the order may be shown, by the buyer's own
switch.** The lines with nothing to choose — single copies, sets the seller settled, free extras — are
in the payload with their catalogue numbers, condition, copy numbers and scans, behind a disclosure
that is off on every visit; still no prices, shelves or cost bases. They are the buyer's own copies,
so the photo route serves any copy on the order's lines. A candidate that is a set of several copies
shows every copy, still picked whole, and a copy that is an unknown variant says so.

*Amended (#3150; the owner, 2026-12-13).* **A picture opens one viewer for the whole line**, from which
the buyer steps through every candidate and may pick one. The pick is the radio's own write through
the same route; the payload is unchanged.

*Amended (#3162; the owner, 2026-12-13).* **A copy not found at the packing table is told to the
buyer.** The seller may mark a sold copy missing (`sale_line_item.missingAt`, reversible); the page then
names the order's missing copies in a banner at the top — pictures, catalogue number, copy number, as
the rest of the order already carries them — and marks each where it is drawn. Only the fact that it
is missing enters the payload, never when or why, and nothing else on the sale moves with the mark.

### 8. A sale line may sell copies on no offer (#2021)

§2 makes the offer set the unit a sale sells, and every sale before this came through one. But not
every stamp that leaves was listed: one sold to someone who asked for it, at a fair, to a friend.
Recording it meant making an offer only to sell it at once — a listing that was never up anywhere,
and that then sat in Offers as a record of something that did not happen.

So **`SaleLine.offerSetId` is nullable**, and a line with no set names no offer either. Its copies
are its own `sale_line_item` rows, exactly as on every line — that join was always what retires a
copy, and the no-double-sale unique stands unchanged — and its price is the one the collector typed.
**Each pick is one line**: the copies picked together are one set with one price, as an offer's set
is priced as a whole rather than stamp by stamp, and the price is shared among them for profit by
the same catalogue weights (ADR-0012 §6). A sale holds any number of such lines beside lines from
offers, and removing one puts its copies back in stock as removing any line does.

Considered and rejected: **making a hidden offer** for the copies. It keeps `offerSetId` NOT NULL
and every read untouched, at the price of an offer that is not a listing — one every Offers read
would have to learn to leave out, forever, and that a collector would meet the moment one of them
did not.

**What a line on no offer does to the offers around it is §4, unchanged.** A copy it sells may also
sit in an offer's set — it was in stock, and being listed somewhere does not take a copy out of
stock — and that offer is then flagged as for any copy sold elsewhere. The derivation reads "sold"
off the existence of the sale line, never off the set it names, so a line that names none is
elsewhere for every set.

**Only copies in stock can be picked**: in hand, not disposed of, not sold, not traded away. Not
`forSale`: a stamp sold to someone who asked for it was rarely marked for sale.

### 9. A sale may take sets from offers on any platform (#2343)

A sale was on one platform, and so was every offer it took sets from. But a buyer on one platform
often takes something listed on another — a Facebook buyer who also wants a stamp up on Colnect — and
the only way to record it was §8: sell the copies on no offer, and leave the Colnect offer flagged
for a copy sold elsewhere, to be withdrawn by hand, never shown as sold. ADR-0075 §6 made the first
exception for a proposal's lots; #2343, decided with the collector on 2026-11-02, makes it the rule.

- **Any offer's set may join a sale on any platform**, by every other guard a sold set passes
  (`checkSaleLineDrafts`). The **sale's** platform decides its commission and fees, and the line's
  price is typed in the **sale's** currency: on the sale's own platform the offer must still be in
  that currency (#196/#197), from another it need not be.
- **A listing in active bidding on another platform is refused** — and left out of *Add sold sets* —
  since a bid there has already committed it (§4's bidding extension). On the sale's own platform the
  sale is what resolves the bidding, as before.
- **The offer is handled as when it sells on its own platform**: the set is sold, a single-set
  offer becomes `sold`, a quantity offer has one set fewer and its listing is marked changed (#700).
- **But its listing is still up** on its own platform, where no sale ended it. So an offer sold out
  through a sale on another platform is stamped **`Offer.listingToCloseAt`** — only a listing that was
  up, never one on Direct, which is listed nowhere — and read only with `state = sold`. It is the one
  stored flag beside §4's derived ones, because nothing derivable says the listing has come down: a
  sold offer has no resolving edit left to make. It joins *Needs action* (as #542's drift does), a
  red group of its own in the notifications and a reason on the Dashboard, and leaves when the
  collector presses **Listing closed** — or when the offer leaves `sold`, which clears it.
- The line is marked with the offer's platform (*from Colnect #2961*) — `SaleDetailLine.fromPlatformName`,
  and `fromPlatform` in the agent API's `get_sale` — and the agent API's `sell_offer` takes a `sale`
  on any platform by the same guard.

A sale's own platform still cannot change while it holds lines, and merging or moving sets between
sales still asks for the same platform: those are about the sale, not about where its sets were
listed.


### 10. A sale line may be a free extra (#2408)

Collectors put a few stamps into a parcel for nothing, on top of what the buyer bought, and picking
them from the whole stock by hand is slow. Decided with the collector on 2026-11-04, the sale
**proposes** them and the collector confirms.

- **A sale's free extras are one line of §8 at price 0, marked `SaleLine.freeExtra`** and named
  **Free extras** — fixed text, the same on every platform, never a template (#2420; #2408 made one
  line per copy, which filled a sale and its packing list with zero-priced lines). Later additions join
  that line; a merge or a move that would leave a sale with two folds them into one; sales recorded
  before #2420, one line per copy, are left as they are. A CHECK holds the shape (no offer, no set,
  price 0), and its price is not edited. One copy can be taken off it alone, as off any line of §8,
  the line going with its last copy; an offer's line is still removed whole (the collector's answer on
  2026-11-04). Everything else is
  an ordinary line: the copy leaves the holdings through `sale_line_item`, a listed copy's offers are
  flagged as for any copy sold on no offer, and the price-weighted allocation gives it no share of
  handling, commission or shipping, so its profit is minus its cost basis — the cost counts against
  the sale.
- **The proposal ranks by catalogue value, the lowest first**, and at equal value a copy on no open
  offer before a listed one. Purchase cost never ranks, and what the buyer bought does not steer the
  choice.
- **It respects a count and a budget**, either or both; the budget is an amount in the sale's
  currency or a percentage of the **order** — the sale's paid lines, without shipping or free
  extras. Values are converted from the base currency at the sale's rate; a copy with no value is
  not proposed.
- **Only copies for sale or for trade are proposed** — never one kept only in the collection — and
  only in stock, on no open trade or proposal, and in no listing in active bidding.
- **The platform sets where the proposal starts** (#2409): a minimum order value, a default budget as
  a percentage of the order and a maximum budget capping it, all optional, on `Platform`. Read live,
  converted into the sale's currency, they prefill the budget once; below the minimum the sale says
  no free extra is due. Both are a starting point, never a limit — the collector can change the
  budget or add an extra by hand.
- **A contact can improve on them** (#2416): the same three fields on `Contact`, in the collection's
  currency. On a sale to it each field is the one better for the buyer — the lower minimum, the higher
  percentage, the higher maximum — of the contact's and the platform's; only set fields take part, so
  an empty one uses the other side's.

Considered and rejected: a **flag on the sale** listing given-away copies apart from its lines. The
copies leave the holdings and carry a cost exactly as sold ones do, and every read that retires a
copy or sums a sale's cost already reads lines; a second path would have to be taught to each of them.

## Consequences

- **Removed:** `Lot` / `LotItem` / `LotSubLot` tables and the standalone **Lots** screen,
  routes, and domain (`sale-lots.ts`, lot composition, lot lifecycle `draft/ready/dissolved`).
  Composition moves onto the offer.
- **Reworked:** #162 (schema), #165 (offers now own content), #166 (sale lines target
  `OfferSet`), and #167 (coordination re-expressed per-offer). #164 (lot composition) is
  absorbed into offer composition.
- **Unchanged:** the no-double-sale DB guard, the FX-freeze mechanism, the P/L allocation
  engine (#163) and its unit tests, the offer lifecycle state machine (`offer-rules.ts`).
- **Simplification:** one fewer entity, no recursion, no `kind` invariants, no acknowledgement
  state for coordination.
- **Backlog to revisit** against the new model: #187 (lot-list rows), #188 (add item to a lot),
  #189 (create offer from lot-list row), #190 (lot price pre-fills offer), #176 (lot bulk-action
  scoping) — all lot-centric and reshaped or obsoleted by the collapse.
- **Migration:** none for data (no production data). The schema change drops the lot tables and
  adds `offer_set` / `offer_set_item`; `sale_line.lotId` → `sale_line.offerSetId`.

## Alternatives considered

- **Acknowledgement watermark on the shared `Lot`/`Offer`** (a `syncedUnitCount` the user bumps
  after reconciling a platform). Rejected: it patches the symptom while keeping the shared-state
  coupling that causes it, and re-introduces a stored derived-ish flag the model tried to avoid.
- **Snapshot the lot onto the offer at listing time, keep `Lot` as an authoring template.**
  Preserves "compose once, list everywhere" but keeps a second entity and its lifecycle for
  marginal ergonomic gain; "duplicate an existing offer" (a UX convenience) covers the same need
  without a persistent template.
