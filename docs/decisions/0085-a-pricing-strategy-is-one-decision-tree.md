# ADR-0085: A Pricing Strategy Is One Decision Tree, and the Rule List Is a View of It

## Status

Accepted. Decided in #2950 on 2026-12-10 with the collector, who approved the mockup of the editor
and the preview the same day, and built in four parts: #2951 (the model, its evaluation and its
storage — this ADR's subject), #2952 (the editor's rule list and its live test), #2953 (*Apply
pricing* on the Listing screen) and #2954 (the editor's tree view).

**Reverses** the collector's decision of 2026-12-06 that Listing gets no automatic price rule
(#2808). What stays from that day: Colnect's market is read only when the collector asks, and
nothing is saved on Colnect by itself. Refs #2826 (the platform's minimum price as a floor), #2454 and
#2848 (the Colnect read an offer holds and a set's summed figure) and ADR-0055 (the text-trim
extension a `Json` column must stay clear of).

## Context

Once the Listing screen made posting fast — tens to hundreds of offers a day — setting the prices
became the slow part. The collector's own routine is mechanical: read Colnect's market for the
offers, then row by row take the Estimated value when Colnect has no offers, when its lowest offer is
dearer than the estimate, or when it has offers for only some of the offer's stamps; otherwise take
the lowest offer less a cent; and never go under the platform's minimum.

He asked for that to be automated **without the routine being written into the app**: he wants to
build the procedure himself, visually if possible, save it under a name and run it. He also asked for
both shapes at once — a list of *if → then* rules, which is how the routine reads, and a tree, which
is what it becomes once one branch needs a question of its own.

## Decision

1. **A strategy is one decision tree, kept as a versioned JSON document** (`{ v: 1, root }`,
   `src/lib/pricing-strategy.ts`). A question block asks one to six questions joined by *and* and has
   a *yes* and a *no* branch; a leaf builds a price or leaves the offer as it is.
2. **The rule list is a view of the tree, not a second model** (`pricing-strategy-list.ts`). A tree
   whose every *yes* branch is a leaf *is* an ordered rule list — the questions down its *no*
   branches, first match wins, the last *no* the *otherwise* — and a list builds that same tree back,
   block ids kept. A tree with a question on a *yes* branch is not a list: the list view shows it as
   one line per outcome, read-only, and it is edited in the tree. Rejected: two models with a
   conversion between them, which is two things to keep true of each other.
3. **A closed vocabulary, not a formula language.** A question asks about the Colnect market (*no
   offers*, *offers for some stamps only*, *offers for every stamp*, *not read yet*, *not linked*,
   and — *added 2026-12-12, #3039* — *its lowest is an outlier*: below a percentage, set on the
   question and 50% by default, of the median of the stamp's other offers, never with fewer than two
   of them),
   compares one of the price strip's figures with another or with a typed amount, asks whether a
   figure is there, or asks about the offer (*a set*, *already priced*). A price is one figure,
   optionally changed (± an amount, ± a percentage, a percentage of it), optionally kept *not above*
   and *not below* other figures. Rejected: free-text expressions and a rules-engine dependency — the
   editor has to draw every node, word it, and show which way an offer went, which a closed shape
   makes a table lookup and an expression makes a parser.
4. **The last steps are the strategy's own** (*amended 2026-12-12, #3033*). The document (`v: 2`)
   holds a list of **final steps** — *not below* or *not above* a figure — run in order on the price
   whichever leaf built it (none on *leave it*). New strategies start with *not below Minimum*, the
   collector's rule that a price never goes below the platform's minimum; *not below Minimum* holds
   where the platform sets none. The step is drawn as the strategy's last block and edited like any
   other: changed, reordered or removed — the owner's decision of 2026-12-12, after the locked step
   of the first version proved too rigid; he also ruled out adding it to every rule as a limit. A
   step at any other figure the offer lacks skips it, as a price's own limit does. *Before #3033:*
   the last step was not in the document; `evaluatePricingStrategy` raised every result to the
   minimum itself (`atLeastMinimum`, #2826) and it could not be removed. A stored `v: 1` document is
   read as `v: 2` with that one step — the Consequences' rule for a change of shape — so it prices
   exactly as before, and no stored row is rewritten.
5. **What cannot be told skips the offer.** Evaluation is three-valued: a question about a Colnect
   market that was not read, or a comparison with a figure the offer lacks, has no answer, and the
   offer is then reported with the reason and left unpriced — never sent down the *no* branch. **An
   unread market is never *no offers*.** One *no* still settles an *and* whatever its other questions
   cannot tell. A strategy that wants to decide such a case asks about it directly; those questions
   always have an answer.
6. **A strategy prices from what the Listing row holds** (`pricing-facts.ts`): the price strip's
   figures, the stored Colnect read, the ready gate's reasons. Nothing is read for it. *Colnect
   lowest* is the row's own figure — the collector's own listings left out (#2454), a set's stamps
   added up (#2848) — and exists only once every stamp of the offer is linked, read, and in one
   condition. *Colnect 2nd lowest* (#3039) is the next offer up, summed the same way, and missing
   where a stamp has a single offer; the outlier question is asked of each stamp on its own and says
   *yes* for a set when it holds for any of its stamps.
7. **Nothing goes to Colnect.** A strategy changes the offer's price in this app — the asking price
   of a quick buy, the starting price of an auction — through `patchOffer`, as a typed price does.
   Reading the market stays the collector's click; saving on Colnect stays his.
8. **One evaluator, run in both places.** The module is pure, so the editor's live test and the
   preview run it in the browser and `applyPricingStrategy` runs it again on the server at the
   moment of writing, on figures read then. A request may carry the price the preview showed; where
   the server's differs, the offer is reported and not written.
9. **Reading a document is all or nothing.** `parsePricingStrategy` rebuilds the document from the
   vocabulary and refuses anything else — an unknown key, an unknown version, a duplicate block id,
   more than sixty question blocks — rather than keeping the readable part: a strategy quietly
   missing a branch prices offers by a rule nobody wrote. It runs on every save and on every read;
   a stored row it cannot read is listed, so it can be renamed or deleted, and never run.
10. **Money is counted in cents.** A percentage is rounded to the cent half up and moves the price by
    at least one cent, so *− 1%* of a cheap stamp still undercuts; a built price is never under a
    cent; a figure of zero is no price to start from.
11. **Stored per collection** (`pricing_strategy`: `name` unique per collection, `definition`,
    `isDefault`). At most one is the default — the one *Apply pricing* runs on a plain click — and
    the flag is moved inside a transaction by `pricing-strategies.ts`. Rejected: a pointer on
    `Collection`, which makes two tables reference each other for one boolean's worth of meaning;
    and per-platform strategies, since a strategy that asks about Colnect already says where it
    applies and one that does not is useful everywhere.
12. **The collector's routine is a template.** *Undercut Colnect's lowest* is what *New strategy*
    offers to start from (`starterPricingStrategy`); it is a document like any other from the moment
    it is saved, and no behaviour of the app.

## Consequences

- A new figure, question or price change is a change to the vocabulary: its type, its parser branch,
  its wording and its evaluation, in one module. A document saved before stays readable only while
  the change is additive; a change of shape is `v: 2` with a reader for `v: 1`, never an edit of
  what `v: 1` means.
- The two views cannot disagree, because there is one document. The cost is that the list view
  cannot edit every strategy — a branched one is the tree view's.
- `Offer` holds no pointer to the strategy that priced it. A price a strategy gave is the offer's
  own from then on, and deleting a strategy changes no offer.
- An offer on another platform has no Colnect market, so a strategy that asks about one skips it with
  that reason; a strategy that asks nothing of Colnect prices offers anywhere.
- `definition` is a `Json` column the text-trim extension steps around (ADR-0055): it holds no typed
  prose — the name is its own column — and its keys are no Prisma operator's.
  `tests/unit/prisma-text-trim.test.ts` names it.
