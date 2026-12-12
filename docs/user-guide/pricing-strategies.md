# Pricing strategies

Pricing a few hundred offers by hand is the same handful of decisions over and over: *no offers on
Colnect — use the estimate; the lowest one is above the estimate — use the estimate; otherwise go a
cent under the lowest*. A **pricing strategy** is that way of deciding, written down once as a list of
rules, saved under a name, and tried on a real offer before it prices anything.

**Selling → Offers → Pricing strategies** is where strategies are built and tested. They are run on
the **Listing** screen: tick offers, press **Apply pricing**, look at what each one would get, and
set the prices — see [Running a strategy on Listing](#running-a-strategy-on-listing).

The screen has three parts: the collection's **strategies** on the left, the selected strategy in the
middle, and **Test on an offer** on the right.

The strategy in the middle has two views, switched beside its name: **Rules**, the list described
first below, and **[Tree](#the-tree-view)**, the same strategy as blocks and arrows. They are two
views of one strategy: a change made in one is there in the other. The view you used last is the one
that opens next.

## Strategies

A strategy belongs to the **collection**, not to one platform, and is kept on the server.

- **New strategy** starts one, either **blank** — a single line that prices every offer at its
  Estimated value — or **from the template “Undercut Colnect's lowest”**, which is the flow above as
  four rules. A new strategy is not saved until you press **Save**; until then its row says *not
  saved*.
- One strategy is the **default**, marked with a star. The first strategy you save becomes the
  default. **⋮ → Make default** hands the star to another one.
- **⋮ → Duplicate** makes a copy to change; **⋮ → Delete…** removes a strategy. Deleting one changes
  no price it has already set. If the default is deleted, another strategy becomes the default.
- The name is edited in the field above the rules. Two strategies of a collection cannot share a name.

Nothing is saved while you edit: the rules in the middle are a draft. **Save** keeps it, **Discard**
puts back what was saved. While a draft has changes, anything that would take it away asks first:
choosing another strategy, starting a new one, following a link to another screen, closing or
reloading the window. The browser's **Back** button and *Jump to…* are the exceptions — save before
using them.

## Rules

A strategy is read from the top:

- Each rule is **If** *questions* **→** *what to do*. The **first rule whose questions are all
  answered yes decides**; the rules under it are not looked at.
- The last line, **Otherwise**, is what happens when no rule matched.
- **Finally** holds the steps every price goes through, whichever rule built it. A new strategy has
  one: **Never below Minimum** — a price under the platform's Minimum price is raised to it, and on a
  platform with no minimum it changes nothing. Strategies saved before it became a step have it too.

**+ Add rule** adds a rule just above *Otherwise*. Drag a rule by its grip to change the order, or use
**⋮ → Move up / Move down**; **⋮ → Delete rule** removes it. The order matters: put the narrower case
first.

### Final steps

A final step keeps every built price **never below** or **never above** a figure. Change its two
dropdowns, **⋮ → Remove step** to drop it, **⋮ → Move up / Move down** to change the order, and
**+ final step** to add one (up to four). The steps run in order, so where two pull different ways
the lower one in the list has the last word. An offer a rule leaves as it is goes through none of
them.

Without *Never below Minimum* a price can end under the platform's minimum. The live test then says
*Below the Minimum price*, and the **Apply pricing** preview marks the row **Below Minimum**. A step
at a figure the offer lacks — *Never below Cost* on an offer without a cost — skips the offer, as a
rule's own limit does.

### What a rule can ask

The first dropdown says what the question is about, the next what is asked of it:

- **Colnect market** — *has no offers*, *has offers for some stamps only*, *has offers for every
  stamp*, *was not read yet*, *is not linked*, *has an outlying lowest* (below a percentage you type,
  50% to start with, of the other offers' median).
- **A figure** — Minimum, Catalogue, Estimated, Market, Colnect lowest, Colnect 2nd lowest, Colnect
  median, Cost, Current price — compared with another figure or with an amount you type (*is above*, *is below*, *is at
  least*, *is at most*), or asked on its own: *is known*, *is missing*.
- **The offer** — *is a set*, *is a single stamp*, *already has a price*, *has no price yet*.

**+ and** adds another question to the same rule; the rule matches only when every one of them is
answered yes. A rule takes up to six questions.

*Colnect lowest* and *Colnect median* are the figures the Listing row shows. Your own Colnect offers
are never counted in them, and for a set they are the stamps' figures added up. *Colnect 2nd lowest*
is the next offer up from the lowest, added up the same way; it is missing when a stamp has only one
offer.

### A lowest far below the rest

One Colnect offer much cheaper than the others — 0.06 against 0.25, 0.30 and 0.50 — would have a
strategy that undercuts the lowest price your offer far too low. **Colnect market has an outlying
lowest** catches it: the lowest is an outlier when it is below the percentage you set (50% to start
with) of the **median of the other offers**, not counting the lowest itself. With fewer than two
other offers there is nothing to measure it against, and it is not an outlier. For a set, each stamp
is measured on its own, and the question says yes when any stamp's lowest is an outlier.

A rule such as *If Colnect market has an outlying lowest below 50% → Colnect 2nd lowest − 0.01*,
placed above the rule that undercuts the lowest, prices such offers from the next offer instead.

On the Listing screen such an offer's Colnect column shows a small amber **!** before the figure
(at 50%; hover it for *lowest is an outlier*), with a single stamp's lowest drawn amber, and the
stamp's lowest in the per-stamp list of a set a small **outlier** chip; the **Apply pricing** preview
shows a yellow **lowest is an outlier** chip on the row, whatever the strategy did with it.

### A whole set listed as one stamp

Some sellers list a whole set under one stamp's Colnect item — the note under the listing then says
so, for example *Set of 8 stamps Mi:PL 1338A-45A* — and its price becomes that stamp's lowest.
Stamporama reads the seller's note of the offer that sets the lowest and looks for set words in the
usual languages (*set, series, complete, Satz, Serie, komplett, seria, komplet, kpl, série,
completa…*), a number of stamps (*8 stamps, 8 Marken, 8 Werte, 8 znaczków, 8 timbres…*), multi-stamp
formats (*pair, strip, block, sheet, Paar, Streifen, Bogen, bloczek, arkusz…*) and a range of
catalogue numbers (*1338A-45A, 1338-1345, 1338/45*). A hit gives the Listing row's Colnect column the
same amber **!** (hover it for *may be a set*), and the **Apply pricing** preview a yellow **may be a
set** chip.

A click on the **!** — or on either chip — opens the listing: its price, the seller's
note with the words that tripped it marked, and a link to it on Colnect. Then choose:

- **Leave this offer out** — it counts in no Colnect figure of this offer any more: lowest, 2nd
  lowest and median are worked out without it (an offer left with none then has *no offers*). A muted
  **−N** mark stays before the row's Colnect figure (a grey **N left out** elsewhere); a click on it
  shows them, each with **Put it back**.
- **It is one stamp, keep it** — the listing stays in the figures and its chips go away.

Your word is kept for that Colnect listing on this offer, through every later read, until the
listing is gone from Colnect. A market read before this was added holds no listing codes: its chip
offers **Read again** instead. On the offer's own screen the same chips sit on the offer's condition,
and a listing left out is drawn on the strip as a dashed, struck dot.

On a **set offer** (several stamps, one of each, each in one condition) the window has a third
choice, **It is this whole set**: the listing then leaves that stamp's figures and counts as one more
price of the **whole offer**, like a lot of exactly these stamps (below). It shows under **N left
out**, with **Put it back**.

**Colnect market has a lowest that may be a set** asks the same in a strategy (for a set, of any of
its stamps), so a rule can, for example, price such offers from the **Colnect 2nd lowest**. A
listing you kept answers *no*, and so does the outlier question for a lowest you kept.

### A lot that is your whole offer

A Colnect lot (*8 stamps, including: …*) is one price for several stamps, so it is never a single
stamp's price. But a lot of **exactly your set offer** — the same Colnect items, each once, each in
your offer's condition — is a better guide to the set's price than the sum of its stamps, and it
counts like any other offer of it: the set's **lowest** is the cheaper of the lot and the stamps'
summed lowest, the **2nd lowest** the next of them, and the **median** the middle of the lots and the
stamps' summed median. The Listing row says *· N whole-set offers* beside *N of M stamps*, whose popup
lists them (*Whole set on Colnect*), and the offer's own screen names each with a link to Colnect.
Where not every stamp has single offers, the set's figures come from the lots alone.

When you read the market, the Assistant opens the page of each lot that **could** be your offer (as
many stamps as the offer, all in its condition) to see which stamps it holds — once per lot, at the
usual pace, at most 50 a read; a lot not opened is said so on the offer's screen. Any other lot is
left out, as before. A one-stamp offer opens no lot pages. This needs the Assistant from the same
release.

### What a rule does

- **Price** builds a price from **one figure**, optionally **changed** — minus or plus an amount,
  minus or plus a percentage, or times a percentage — and optionally kept **not above** or **not
  below** other figures. *Colnect lowest − 0.01* undercuts by a cent; *Colnect lowest − 1%* by a
  hundredth of the price, and by at least a cent. *Catalogue × 30%* is a share of the catalogue value.
  **+ change** adds the change; **+ limit** shows a choice of *not above* or *not below* a figure,
  and adding one leaves **+ limit** ready for the next.
- **Leave the offer as it is** sets no price: an offer the rule matches keeps the price it has, or
  stays without one.

### When a question cannot be answered

A rule never guesses. If a question needs something that is not known — the Colnect market was never
read, a stamp is not linked, the offer has no Estimated value — the strategy **stops at that rule and
skips the offer**, saying why. The same goes for a price built from a figure the offer lacks. It does not fall through to the next rule, because the next rule might
then price the offer on the wrong grounds: an unread market is not the same as *no offers*.

To price such offers anyway, say so with a rule of its own placed **above** the one that needs the
figure — *Colnect market was not read yet → Estimated*, or *Estimated is missing → Leave the offer as
it is*.

The preview marks an offer whose Estimated rests on the collection's fallback percentage with an
**Estimated is a fallback** chip: its catalogue has no results and no manual factor, so the figure is
policy rather than evidence — set a factor in Settings → Catalogs.

An offer one of whose stamps has **no catalogue price** is skipped before any rule is asked, whatever
the rules say — *A stamp has no catalogue price* (or *3 stamps have no catalogue price*). An offer that
cannot be valued is neither priced nor listed: fill in the missing price on the stamp's own screen, and
the next run prices it.

An offer whose Estimated is only **partial** — some stamps of a set have no catalogue value — has no
Estimated value: a rule that needs it skips the offer with *No Estimated value — only 2 of 3 stamps
have a catalogue value*, and *Estimated is missing* answers yes.

## The Tree view

**Tree** draws the strategy as blocks joined by arrows, starting from the tested offer at the top:

- a blue **If** block asks a question. The offers it says **yes** to go on to the **right**, the
  others go **down**;
- a **Set price** block builds a price; a grey **No price** block leaves the offer as it is;
- every price runs into the **Finally** block — the strategy's final steps — and from there to the
  **new price**. Click it to change the steps in the side panel, as in **Rules**.

A rule list therefore reads as its questions in a column, top to bottom, with each one's price beside
it — the same four questions, in the same order, as in **Rules**. **Blocks arrange themselves**: there
is nothing to drag about and no layout to tidy.

Changing the tree:

- **+** on an arrow puts a block there. Press it and choose a question — *Colnect market is…*,
  *Compare two figures*, *Figure is known*, *Offer is a set* — or drag one from the **Blocks** strip
  above the tree onto a **+**. The offers the new question says yes to get a new price block (the
  Estimated value, to change); the rest go on to where the arrow led. On the arrow from the offer that
  is a new first rule; on a *no* arrow, a rule between two others.
- **Click a block** to change it in the panel on the right, above the test: a question's parts and
  **+ and**, or a price's figure, change and limits — the same controls as in **Rules**.
- A block that ends a branch is switched between **Price** and **Leave the offer as it is** in that
  panel, from the **+** on its arrow, or by dragging *Set price* / *Leave the offer as it is* onto it.
- For a selected question: **Swap yes and no** exchanges what hangs from its two exits. **Delete
  question** takes it out and keeps what follows on *no* or on *yes*, as you choose; what follows on
  the other exit goes with it, and the menu says how many blocks that is.
- For a selected block that ends a branch: **Ask a question first** puts a question on the arrow
  into it.

### Questions inside questions

A **+** on a **yes** arrow puts a question *inside* another: *Colnect has no offers → and is the
offer a set? → …*. That is something a rule list cannot say, so such a strategy is **edited in the
Tree only**. **Rules** still shows it, read-only, as one line per outcome, with a link back to the
tree. Take the inner question out and the strategy is a rule list again.

### The tested offer in the tree

The way the tested offer takes is lit: the questions it passed, the exit it took from each, and the
block that decided, with the figure that block built. If a final step raised it to the Minimum, the
**Finally** block says *raised*; if the price ends under the Minimum, *below Minimum*; if a final step
needs a figure the offer lacks, *cannot keep*. The pill at the bottom shows the **new price**. For an offer the strategy
skips, the block where it stopped says *cannot tell* (a question with no answer) or *cannot price*
(a price that lacks its figure), and the reason is under the tree.

## Test on an offer

The right-hand part runs the strategy **as it is in the editor now** — saved or not — on one offer,
and re-runs it on every change you make.

- The dropdown holds the first offers of the Listing screen. **Another offer, by number** brings in
  any other offer that is still being prepared or Ready. **A made-up offer** starts from nothing.
- Under it are the offer's figures, its Colnect market and whether it is a set. **Type over any of
  them to try “what if”** — a lower Colnect price, no offers at all, a missing estimate. *The offer has
  …* beside a figure shows what the offer really holds. **Back to the offer's own figures** undoes
  the lot. Nothing typed here changes the offer.
- **How the price is reached** lists every question the offer passed, with its answer and the figures
  compared, then how the price was built and what each final step did to it, and ends with the **new
  price**, *The offer is left as it is*, or *The offer is skipped* with the reason.

The rule that decided is highlighted in the list, with the price it gives. A rule marked *cannot tell*
is the one whose question stopped the strategy for this offer; *cannot price* marks a rule that matched
but whose price needs a figure the offer does not have.

## Running a strategy on Listing

On **Selling → Offers → Listing**, tick the offers to price. The selection bar starts with one control
in two halves:

- the left half names the **strategy** that will run — the default one, with its star, until you pick
  another from its menu. The pick lasts while the screen is open; to change which strategy comes
  first every time, make it the default. **Edit strategies…** in the menu goes to the editor.
- **Apply pricing (N)** opens the **preview** for the N ticked offers in view. Nothing is set yet.

With no strategy saved yet, the bar shows a link to the **Pricing strategies** screen instead.

### The preview

One line per ticked offer:

- **Open** — **Details** opens the offer's own screen, and **Colnect ↗** (the platform's name) its
  listing once it is up; both open in a new tab, so the preview stays as it is.
- **Now** — the price the offer has; **New** — the price the strategy gives; **Change** — how far it
  moves (*new* for an offer that had no price).
- **Decided by** — the rule that set it, as a chip with its number in the rule list. Each rule keeps
  one colour, so the rows a rule decided are found by colour before anything is read; a strategy
  built in the Tree view, which has no rule numbers, shows grey chips.
- **Note** — *raised to Minimum* when the rule's figure was under the platform's minimum price and
  was raised to it; *Below Minimum 0.05* when a strategy without that floor leaves the price under it;
  *Colnect: 2 of 3 stamps* when a set's Colnect figure stands for only some of its
  stamps.

The filter above the list narrows it: **Will change**, **No change** (the strategy gives the price the
offer already has, or a rule leaves it as it is) and **Skipped** (the strategy cannot price the offer —
the line says why: the Colnect market was never read, a stamp is not linked, there is no estimate).
A skipped offer is never priced by guessing.

The **Rules** line under the strategy lists every rule with how many of the offers it decides. Click
a rule to show only its offers — to check them, or untick them together — and click it again to show
all. The window takes most of the screen, and the strategy, the filters, the rules and the column
heads stay where they are while the list scrolls.

- **Untick** a line to leave that offer out. The box above the list ticks or unticks them all.
- Choose **another strategy** at the top to see what that one would do instead.
- **Only offers without a price** leaves every offer that already has a price alone. Without it, a
  strategy re-prices offers that have a price too.
- **Check Colnect market (N) and try again** appears when offers were skipped because their Colnect
  market was never read: it reads those offers, one after another through the
  [Assistant](assistant.md#reading-the-colnect-market) exactly as the Listing screen's own **Check
  Colnect market** does, and the preview is worked out again when the reads are done. This is the only
  thing here that reads Colnect, and only when you press it.

**Set N prices** writes the prices of the ticked lines — as the asking price of a fixed-price offer,
the starting price of an auction. Each offer is checked again as it is written: if its figures changed
since the preview and the strategy would now give another price, that offer is **not** changed, the
window stays open and the line says what the price would now be. So a price is set as it was shown, or
not at all.

Only prices in the app change. Nothing is sent to Colnect, and applying a strategy does not mark an
offer ready or list it.

## Reviewing live prices

Prices on Colnect age: other sellers come and go. On the **Colnect** platform
([Settings → Partners](platforms.md)) set **Review prices after (days)** and **Update a reviewed price
when it moves by (%)**. Then every **active or paused** Colnect offer whose price was set — or last
reviewed — that many days ago shows on **Listing → Price review**, and so does every offer priced by
a strategy you have edited since. The Dashboard counts them under *Colnect prices to review*.

1. Press **Check Colnect market** on the Price review tab. It reads only the due offers whose last
   read is older than their due date, one after another, as everywhere else.
2. Press **Review prices**. Each offer is priced again by the strategy that priced it (the default
   strategy for offers priced by hand), or by the one you pick.

Each row of the tab says, on one line, why it is due (**Due N days ago**, or **Strategy edited …**),
and **Paused** and **Update waiting** when they apply. Three icons follow; rest the pointer on one for
its words: a **medal** — green when the offer is 1st on Colnect, grey when it is not (none while the
market is not known); the **strategy** that priced it, or a **pencil** for a price set by hand; and a
**calendar** with when the price was set and reviewed and when Colnect was last read. The calendar is
an amber **⚠** when that read is older than the due date, or there is none: read it again before
reviewing.

The window sorts the offers into three groups:

- **Update** — the new price differs from the current one by at least the percentage you set, or the
  offer moves into or out of **first place** on Colnect (cheaper than every other seller). First place
  always counts, however small the move.
- **Keep (reviewed, OK)** — the move is smaller: the price stays and the offer is marked reviewed, so
  the period starts again.
- **Skipped** — the offer cannot be reviewed yet; the line says why, usually that its Colnect read is
  older than its due date.

Each line has the same **Open** links as Apply pricing's, and its **Change** is the move in whole
percents (*<1%* for a smaller one). Besides the groups and the **Rules** line,
two filters narrow the list: **Every result** picks one *Result* line (*Skipped — Colnect read before
due date…*, *Keep — within 10%*, *Update — first place changes*, each with its count), and **Any
change** shows only the offers whose price **goes down** or **goes up**.

**Update N prices · mark M reviewed** writes them. An updated price is not sent to Colnect: the offer
shows under **Needs action** and you update the listing with **Update via Assistant**. **Mark
reviewed, price kept** in the bar's **More** menu marks offers reviewed without pricing them.

## With an AI assistant

An [AI assistant connected to Stamporama](agent-api.md) can do the same with a read-and-write
token: list your strategies, write a new one or change one, show what a strategy would set on the
listings you name, and set those prices. It can price listings that are already up as well — each
one whose price changes then shows under **Needs action** until you update it on the marketplace.
It never reads Colnect: a listing whose market was not read is skipped and named.

## Limits

- A strategy holds at most 60 rules — 60 question blocks in the tree — a rule at most six questions,
  a price at most four limits on each side.
- A strategy saved by a newer version of the app than the one running may not be readable. It is
  listed with a warning and can only be deleted.
