# Auction tracking

Auction tracking is a **bidding watchlist with a fork at the end**. You record what you are bidding
on, keep the bids current while the lots run, and each lot ends either won — settled into a
[purchase](purchases.md) — or lost, which leaves behind what the material actually fetched.

**Auctions** in the **Intake** section of the sidebar opens onto two entries. **Lots** is the
watchlist — every lot across every seller, which is where the daily job is done: scanning closing
times and refreshing bids. **Sales** is the settlement side, one row per parcel, which is where you
go when an invoice arrives. They are separate destinations because they are separate jobs, done on
different days; the cross-links between them are described below.

## Two levels: the sale is a parcel, the lot is a thing

- An **auction sale** is **one settlement with one seller** — what ships to you in one parcel. For
  an auction house that is the house's own sale (`Köhler 385`). On a marketplace it is an
  open-ended basket of everything you are currently bidding on with one seller.
- A **lot** is one thing being bid on, inside a sale. The outcome lives **on the lot**: within one
  sale you normally win some lots and lose others.

Everything about a parcel is priced on the sale — the **currency**, the seller's **buyer's premium**
(a percentage, a per-lot fee, or both), and **shipping**. Shipping is counted **once** per sale
however many lots you win, which is exactly why a sale is defined as one parcel.

Both parties are [contacts](contacts.md): the **seller** is who you are buying from, the
**platform** is what the sale is routed through. A house selling directly is both. A house listing
through an aggregator such as philasearch is the seller; the aggregator is the platform.

## Adding a lot

Click **Add lot**. You are never asked to pick a sale first — you know the seller and the platform,
and the settlement follows from them:

1. Name the **seller** and choose the **platform**. The seller can be typed in; a name that does
   not exist yet is created as a contact. The platform is one of your switched-on
   [platforms](platforms.md). Once you have tracked a lot with a seller, picking them again fills in
   the **platform you last used for that seller** — a house that always comes through one
   aggregator never has to be told twice, and a seller you reach directly stays direct. It is only
   a suggestion: choose another and your choice stays. The memory is stored on the seller's
   [contact](contacts.md), so it holds on every device you sign in from, and it is kept apart from
   the platform the [offers](offers.md) screen remembers — where you *bid* and where you *list* are
   usually different marketplaces.
2. Stamporama looks for an **open sale** for that pair.
   - If there is one, it says so: *Adding to Philkam · Allegro — 3 lots, PLN*. When that sale has a
     closing date of its own — a house sale closes all its lots on one evening — it fills the lot's
     **Closes** field in; a marketplace basket has none, so there each lot keeps its own moment.
     **Start a new sale instead** is right beside it, for when the previous parcel has already
     shipped: that settles separately, so its shipping is distributed separately.
   - If there is none, it says *Starting a new sale: Philkam · Allegro*, with the seller's own
     **premium and shipping** copied onto it. That is what you see for a seller you are naming for
     the first time too — they have no sale to attach to, because they have no history at all.
   - The new sale's **currency** is shown right there and can be changed before you save. It is the
     seller's own currency when they have one; failing that the platform's fixed currency, so a lot
     on a zloty-only marketplace opens in PLN rather than in something nobody chose; failing that
     your collection's base currency. Every amount on the lot is entered in it, and it stays
     editable on the sale itself afterwards.
3. Fill in the lot: the **listing URL**, **lot number** and **title**, when it **closes**, then the
   auction's own figures — the **starting price** and the **current bid** — and finally yours:
   **my bid**, and a **separate ceiling** only if you want one apart from the bid — left empty, the
   ceiling follows your bid ([A ceiling of your own](#a-ceiling-of-your-own)).

Leave the **title** blank and the lot is **named after what it holds**: the catalogue numbers with
their prefix, collapsed into ranges, then the issue when every line shares one — *Mi·PL 1-12 ·
Definitives (1950)*. The prefix is written once around the span and is what says *which* catalogue
the numbers are from, so a lot spanning two areas reads *Mi·PL 1-3, Mi·DE 5* rather than a run of
numbers that could be anything. A lot
spanning several issues reads as its size instead (*14 stamps · 3 issues*), because a name is meant
to be read at a glance down the watchlist. Nothing is stored: the name follows the contents as you
add lines, and typing a title of your own replaces it for good. The title field's placeholder shows
the name the lists are currently using.

The **starting price** is optional and is a record, nothing more: it is what the lot opened at, not
what anyone has bid. A lot with no bid recorded costs nothing whatever it opens at, so the starting
price never counts toward an all-in figure or a parcel total.

The closing time is entered in your own time zone. It is what the watchlist is ordered by and what a
bid's age is measured against, so it is the one required field.

A seller's defaults are **copied onto the sale**, never referenced from it. Raising a seller's
premium on their contact never re-prices a parcel you are already bidding on. Change a parcel's
terms on the sale itself.

### Capturing a lot from the listing instead

On **Allegro**, the four fields above are already written on the page you are looking at, and the
[Stamporama Assistant](assistant.md#capturing-an-allegro-lot) can read them: click its toolbar icon
on an auction and it captures the address, title, offer number, seller, closing time and current bid
into a small window, shows you which parcel the lot would land in, and saves it on one click. Capturing the same
listing again refreshes its bid rather than making a second lot.

It needs one setting first — the **Platform** choice at the top of **Settings → Allegro**, naming
which of your platforms *is* Allegro —
and it never writes the lot's contents by itself: what a lot holds is entered here, on the lot itself
— or, with [AI suggestions](ai-suggestions.md#reading-an-auction-lot) on, proposed by **✦ Read lot**
in the capture window and saved when you press Save lines.

On **Philasearch** the same click reads a house's lot: the house as the seller, the house's sale as
the parcel, its lot number, closing time, opening figure and — once you have bid — your own bid. See
[Capturing a Philasearch lot](assistant.md#capturing-a-philasearch-lot); it needs **Settings →
Philasearch** set first.

Going the other way, an auction you are already tracking shows a card in the corner of the Allegro
page [naming its lot](assistant.md#auctions-you-are-already-bidding-on) and linking back to it — so
you can see your ceiling before you bid, and tell at a glance whether the icon would capture a new
lot or only refresh this one's price.

## The lots screen

Each lot carries two numbers, and they mean different things. `#3` in muted type is **the
collection's own number** for the lot — always there, never reused, and what the sidebar's **Jump
to…** box takes as `lot 3` ([Quick jump](quick-jump.md)). The boxed chip beside it is the
**house's** lot number, as printed in the catalogue or captured from the marketplace; only some
lots have one, and it repeats freely across sales.

The right of each row holds three blocks — **Auction**, **My bid** and **Recommended** — with a rule
between what the lot **costs** and what it is **worth**:

| | **Auction** | **My bid** | **Recommended** |
|---|---|---|---|
| **bid** | what the lot stands at | what you placed | [what it is worth bidding](#what-a-lot-is-worth-bidding), and **Bid this** |
| **all-in** | what that would cost | what yours would cost | *83.38 left · catalogue 160.00* |
| **ceiling** | | a ceiling you [set apart](#a-ceiling-of-your-own), when you have one | |

The **recommendation** is the figure the row is decided from, so it is the large one, and **Bid
this** beside it places your bid there in one click — see
[Bidding the recommendation](#bidding-the-recommendation). The small line under it says what is left
of the recommendation at the current price, and then the lot's **catalogue value**. The catalogue
matters less than the recommendation, so it is a note rather than a column; hover it for the
catalogue headroom, and click it to edit what the lot contains.

There is **no ceiling column**. Your ceiling follows your bid: unless you set one apart, the most you
will pay for a lot is what your bid costs all-in, and that is already on the row as your bid's
all-in line.

Every figure is in the **sale's** currency — a lot has none of its own — and where that is not the
currency your collection counts in, a smaller `≈ 25.00 EUR` sits under it. On the flat watchlist
only the **bid** carries one: the list is scanned down a column of forty rows, and a second line
under every figure would double the height of all of them. A sale's own screen converts the lot in
full, and the parcel's totals with it. The rate is today's, except on a lot whose result has been
recorded — that one keeps the rate of the day it closed, because a lost lot is a *dated* price
observation and revaluing it would make it say something that was never true.

On **your own** figures — *My bid*, both its bid and its all-in line, and a ceiling set apart —
that converted line is **editable**. What is being decided while you bid is how much of your own
money leaves the account, so `≈ 300.00 PLN` under your bid can be clicked and retyped as `350`, and
what gets stored is the SEK (or EUR, or CHF) figure that comes to. Whichever one you type into, the
sale's currency is what is kept, because that is what the platform's bid box takes and what the
invoice will say. An empty figure still offers the line, so a bid can be **named** in your own
currency rather than only corrected in it, and clearing it clears the amount in both. What the lot
**stands at** is not editable this way: that number is copied off the listing, in the currency the
listing states it in.

On the **cost** side each figure exists twice: the **bid** line is hammer prices, the **all-in**
line is the same figure with the seller's premium added. The bid is what gets stored, and the all-in
is worked out from it and shown muted.

In **My bid** you can type into **either half**. The two cells are one fact said two ways, so say it
whichever way you have it to hand: put `50` in the **all-in** cell and the bid that costs that much
is stored, rounded so the total reads back as the one you typed. The **Auction** block is one-way on
purpose: that bid is an observation of what someone else did, and there is nothing to state twice
about it.

A lot with nothing described yet says so, with an amber **Not described** chip among the row's other
chips — on this list and on the lot's card on its parcel's screen. It is not an error: an empty
composition is where every lot starts, and the chip is there because the **Recommended** block stays
blank until it is filled in. Cancelled lots never carry it. The **Not described** filter
below collects them.

### Lots that are not stamps

Not everything worth bidding on is stamps — a catalogue, a run of a philatelic magazine, a
stockbook, a magnifier. Track it like any lot, then choose **Mark as not stamps…** from its **⋮**
menu and, if you like, say what it is (*Michel Europe catalogue 2019*). The row then carries a
plain **Not stamps** chip instead of **Not described**, has no catalogue value and no
recommendation, and stays out of the **Not described** filter and count — there is nothing in it
for a line to describe. Bidding, the ceiling, closing and the cost bar work exactly as for any
other lot.

A lot marked this way takes no stamps: **Contents** is closed on it, and a lot that already has
stamps entered has to lose them before it can be marked. A forgery is still a stamp — enter it on
an ordinary line. The same menu entry changes the description later, and **It is stamps** removes
the mark while the lot is still open; once it has closed, it stays what it was bid on as.

Shipping is deliberately in none of them. It belongs to the parcel, so it is added once on the
sale, not once per lot.

**Auction** and **My bid** are two different facts, and keeping them apart is the point: `40` on its
own cannot tell "I am leading at 40" from "someone outbid me at 40". Once both are recorded the row
says **Leading** or **Outbid** — worked out on every read, never a flag you set, because a flag
would be wrong the moment the price moved.

Each figure is tinted about its own side. Yours is **green** while it still covers the price and
**grey** once it has been passed — a bid that is out of play, not a problem. The auction's price is
what turns **red**, because the price running away from you is the thing you might still answer.
Red is never used on your own figure for that: there it already means *over ceiling*.

A colour applies to the **whole block, both of its lines**. The bid and the all-in under it are one
figure expressed twice, so your bid is green on both lines while it leads, and the auction's block
is red on both when the price has passed either your bid or your ceiling. Weight is what still tells
the two lines apart — the one that gets stored is solid, the one computed from it is muted. Once a
result has been recorded the tinting stops altogether: leading and outbid are positions in a race
that is over.

Once the closing time has passed the same comparison becomes a result: **Won?** or **Lost?**. The
question mark is honest — it is inferred from the last bid you recorded, not from the platform.
Recording the outcome on the lot replaces it with a plain **Won** or **Lost**.

Your figures turn **amber** when the bid you placed would, all-in, cost more than a ceiling you
[set apart](#a-ceiling-of-your-own). That is a different kind of news from the price running away
from you — it is your own commitment, and the only one of the two you can still take back. A ceiling
that follows your bid can never do this: it *is* your bid.

**Clicking a row opens the parcel it belongs to**, with that lot scrolled to and its card open.
The card **flashes once** as it arrives — a tint and a brief outline — and then reads like every
other card on the screen. There is nothing to close and nothing left behind: the flash says how you
got here, which stops being useful the moment you have got here. The address bar drops the lot from
it too, so reloading the page gives you the parcel and no flash. (If your system is set to reduce
motion, the tint and outline hold still for the same moment instead of fading, and the page jumps
straight to the card instead of gliding to it. See
[Reduced motion](appearance.md#reduced-motion).) Clicking any of the
row's own controls does what that control does
instead — the figures stay editable in place, the chips and the ⋮ menu
keep their own behaviour — and selecting text on the row does not navigate. Hold ⌘ or Ctrl to open
the sale in a new tab.

**The lot you clicked is always on the screen**, even when the sale's screen comes back narrowed
by filters you set on an earlier visit that would hide it (see
[the parcel screen](#the-parcel-screen) below). Your filters stay exactly as you left
them — the rest of the parcel is still narrowed — and only the lot you came for is let through, for
as long as you stay on the screen; changing the filters, the grouping or the sort does not take it
away, and a reload does. The line under the toolbar keeps the filters' own count and says so beside
it:

> Showing **3** of 12 lots — Won — plus the lot you opened, which the filters would hide

If the screen was left with **Group by → Lot** switched off, there would be no card to bring into
view, so arriving from a lot shows the lots as cards for that visit. That is not saved: press
**Group by → Lot** yourself and your own choice takes over, and the next time you open a sale it
comes back the way you left it.

The same holds for every link that names a lot — from the watchlist, the market-value sections,
a duplicate warning, the quick jump. **A link naming a lot the sale no longer holds** — deleted, or
moved — opens the sale as it is and leaves the lot in the address bar, so you can see that the link
asked for something that is not there rather than a page that quietly tidied itself.

### Bidding the recommendation

On nearly every lot the decision is the same: bid what the lot is worth bidding, and go no further.
**Bid this**, beside the recommended figure, does exactly that in one click. It is always there, not
only when you hover the row.

The recommendation is an **all-in** figure, while a platform's bid box takes a hammer price, so *Bid
this* records the **largest bid whose all-in still fits inside it**: on a house charging 20% plus a 2
fee, a recommendation of 100 means bidding **81.66**, which costs 99.99 all-in. Your ceiling then
follows that bid — and a ceiling you had set apart is cleared, because one click sets both. On a lot
with no premium the two figures are simply equal.

A small note in the corner confirms the bid with an **Undo**, since the bid it replaced may have
been one you typed. Undo puts back both figures as they were, a separate ceiling included. Placing
the bid at the platform is still yours to do; this records what you placed.

There is no *Bid this* on a lot with nothing to recommend. A lot not yet described shows a dash that
says so; a described lot nothing could price opens the recommendation panel to say why. On a closed
or settled lot there is nothing left to bid on, so the button is not offered either.

On a lot whose condition is still to settle the recommendation is a range — `52.00–104.00` — and
*Bid this* bids the **low end**, the cautious one: if the stamps turn out to be the cheaper
condition, that is all they were worth. The panel lists each line's figure at every condition it may
be in, so you can see where the range comes from.

The **bargain floor** and the **walk-away** figure are bid the same way: from the row's ⋮ menu
(*Bid the bargain floor*, *Bid the walk-away figure*), or by clicking a level in the
[recommendation panel](#the-three-figures).

### A ceiling of your own

Your ceiling **follows your bid**: whether the bid came from *Bid this* or you typed it in, the most
the lot may cost you is what that bid costs all-in, and it moves whenever the bid does. Everything
measured against a ceiling — *Over ceiling*, *Can still bid*, the [exposure
bar](#what-it-can-cost-you--the-bar-above-the-toolbar), the morning email — reads it that way. So a
lot carrying only a bid is over its ceiling exactly when it is outbid.

When you do want a limit apart from the bid — bid low now, but go to 120 if it comes to that — choose
**Set ceiling…** in the row's ⋮ menu. A ceiling set apart is shown under your bid (*ceiling 120.00*),
stays where it is when the bid changes, and can be edited there in place. It turns **amber**, with
your bid, when the bid costs more than it all-in. **Clear ceiling** in the same menu lets it follow
the bid again, and so does clearing the figure under the bid. The **Separate ceiling** field when
you add or edit a lot is the same thing: left empty, the ceiling follows the bid.

A ceiling an [AI assistant](agent-api.md) set can carry a **note on how it was reached** — the grade
and certificate its recommendation assumed, say. Hover the ceiling to read it. The note belongs to
that figure: change or clear the ceiling yourself and the note goes with it.

Lots tracked before this worked the old way keep their figures: a ceiling that was simply the bid's
own all-in — including one set with the old `REC` and then bid with `CEIL`, a cent apart from
rounding — now follows the bid, and any other ceiling shows as one set apart.

### The rarer fills, in the ⋮ menu

| Action | Writes | From |
|---|---|---|
| **Bid the recommendation** | My bid, ceiling follows | the [fair figure](#what-a-lot-is-worth-bidding) — the same as *Bid this* |
| **Bid the bargain floor** / **Bid the walk-away figure** | My bid, ceiling follows | the other two levels |
| **Bid catalogue value** | My bid | the lot's catalogue value |
| **Bid my ceiling** | My bid | a ceiling you set apart |
| **Set ceiling…** | a ceiling set apart | what you type |
| **Ceiling = catalogue value** | a ceiling set apart | the lot's catalogue value |
| **Clear ceiling** | — | lets the ceiling follow your bid again |

Anything placing a **bid** goes through the same arithmetic as *Bid this*, because every source is
an all-in figure and a bid box is not: on a house charging 20%, a catalogue value of 100 means
bidding **83.33**. *Bid catalogue value* and *Bid my ceiling* leave a ceiling you set apart where it
is. A ceiling copies its source unchanged — it is itself an all-in valuation.

Every one of them is a starting point, never a link: the figure stays yours to edit afterwards, and
nothing recomputes it if the catalogue value later changes. An entry whose source is missing is
shown greyed out with the reason underneath, rather than hidden — most often *describe what the lot
holds first*, since catalogue value and the recommendation follow from
[what you say a lot contains](#what-a-lot-contains). A ceiling can be set on a lot that has already
closed; nothing that places a bid can, because there is nothing left to bid on.

### Closing times

The closing time on the right of each row reads *closes in 3 days* while the moment is ahead and
*closed 2 days ago* once it has passed. Colour there means **act now**, so only a deadline you can
still do something about gets any: **red** inside two hours, **amber** inside a day, plain text
further out.

A lot whose moment has gone by is **greyed out entirely**, row and all. There is nothing to react to
— the bidding happened without you — and an alarm on it would compete every day with the lots that
can still be won. They are not lost, though: the toolbar's **Closing** dropdown is how you go and
find them to record what happened — *Ended* for those, *Today* and *This week* for the other end of
the same question. The window is remembered between visits like every other filter here — so if you
leave it on *Ended*, the list opens on ended lots tomorrow, and the control says `Closing: Ended`
before you touch anything. It will say so: a line under the
toolbar names every filter in force and clears them all in one press. See
[what is remembered](#what-is-remembered).

Both ends of that question are also reported by [Action items](action-items.md), the bell at the top
of the sidebar: lots closing within the day, and ended lots still waiting for their outcome to be
recorded. It is the same two filters, counted for you, so a lot that quietly closed while you were
elsewhere does not have to be gone looking for.

### A morning email of today's lots

The bell only tells you when you open the app. To be told without opening it, switch on **Settings →
Auction reminder**, in the Intake group: each morning you get **one email** listing the lots that end
that day, sent to your account's address.

- **When** — at the hour you choose, 08:00 unless you change it, in **your time zone**. The zone is
  taken from your browser the first time you switch the reminder on, and can be changed on the same
  page; *today* means your day there, from midnight to midnight.
- **What it lists** — every **open** lot ending later that day, soonest first. Each line gives its
  end time, the sale and the platform, where you stand — *Leading*, *Outbid*, how much you *can
  still bid* inside your ceiling, and the ceiling itself when you have set one — and a link to the lot
  in the app.
- **What it leaves out** — lots already closed or cancelled, lots whose moment has already gone by,
  and lots whose price has passed both your ceiling and the bid you placed. Those can no longer be won
  without a new decision; the email says how many there were, in one line at the end.
- **No lots, no email.** On a day with nothing to list you get nothing, so an email always means
  something is ending.
- **Never twice a day.** The day counts as done at the hour, whether or not anything was sent, so a
  lot added in the afternoon does not bring a second email. If the instance was not running at the
  hour, the email goes as soon as it is back that day. Switching the reminder on after the hour sends
  that day's email within a few minutes.

The reminder needs the instance to be able to send mail. If it cannot, the switch is greyed out and
the page points to [Settings → Email](email.md); an email that fails to arrive is reported there like
any other.

### Keeping bids current

There is no scraping and no automatic refreshing — you check a listing and record what you see. Two
ways, both one click from the list:

- **type the new bid** over the old one, or
- pick **Bid unchanged** from the row's ⋮ menu when it has not moved.

On Allegro there is a third: click the [Assistant's](assistant.md#capturing-an-allegro-lot) toolbar
icon on the listing itself and save. It recognises the lot you already track and records the price it
reads, which saves reading a figure off one window and typing it into another.

Either way the observation is stamped with the moment you made it, and that is what the staleness
signal reads:

- **Stale** — the reading is old *relative to how soon the lot closes*. A lot closing in an hour
  goes stale in minutes; one closing next month keeps a day-old reading. Bids move as the close
  approaches, which is exactly when the mark tightens.
- **No bid yet** — nothing has ever been recorded for this lot.
- **Closed** — the closing time has passed and the lot is still open. Unlike a stale reading, this
  one will not fix itself: what is missing is the final price.

A lot that is current shows no mark at all.

### Closing a lot

Once a lot has closed, the row's ⋮ menu files it. A lot that is **still open after its closing
time** also shows a **Close the lot** button on its row, under the closing time, so going through
the lots right after an auction ends takes one click each rather than a trip to the menu. It opens
the same dialog as the menu entry, and it is gone once the lot is closed or cancelled.

- **Close the lot** — asks for **what it went for**: the hammer price, before the seller's premium,
  in the sale's currency. The premium and the shipping belong to the parcel and are added there,
  once. The field **opens at the last bid you recorded** on the lot, dated by when you checked it,
  and you can type over it or empty it: most lots close at the last bid you saw, and the ones that
  do not are the ones you were watching anyway.
- **Mark as cancelled** — the seller withdrew the listing, or it ended without a sale. No price, and
  no record of a result.
- **Back to open** — undoes either, for a lot filed by mistake. If a final price was recorded, it
  warns before discarding it.

There is no *Mark as won* and no *Mark as lost*, because those are not things you tell Stamporama —
they are things it works out. Closing a lot records **what it went for**, and the outcome follows
from that against **your bid**, the maximum you placed at the platform:

| what happened | outcome |
| --- | --- |
| it went for **less** than your maximum | **Won** |
| it went for **more** than your maximum | **Lost** |
| you never bid on it at all | **Observed** |
| the listing was withdrawn or ended unsold | **Cancelled** |

The dialog says which of these it will be as you type, so you see the conclusion before you commit
to it rather than after. The reason it works this way is that winning an auction pays the
runner-up's maximum plus one increment — which always lands *under* your own — while being outbid
puts the result *above* it. Your bid and the final price already contain the answer, so filing it
separately could only ever disagree with them.

**Lots you never bid on.** Adding a lot purely to record what it fetched is a normal thing to do
here — it is how you build a price base for valuing your own material, and it costs nothing beyond
the composition you were going to enter anyway. Such a lot has no bid of yours on it, so closing it
files it as **Observed**: a real price on a real date, and nothing you owe anything on. It is not a
loss, and the list never calls it one.

**About the figure it opens with.** It is the last bid you recorded on the lot — what the price had
reached the last time you looked, which is a *floor* under what it went for and not the result
itself. The dialog says so, and says when you last checked, so you can tell at a glance whether it
is worth trusting: a bid read five minutes before the close usually is, one read a week earlier
usually is not. A lot **nobody has bid on** opens with an empty field rather than a zero — a zero
would be a price you recorded, and it would pull down every average taken over your closed lots. And
if you clear the field it **stays** clear; nothing puts the number back.

**If you never saw the result.** A lot you bid on cannot be closed without a price — with your bid
and the final price being the whole of the answer, half of it is not an answer. Do not accept the
figure the field opened with just to get past it: that only records the last bid you happened to
see as though it were the result. Leave the lot **open** until you know, or — if you never really
placed that bid — clear your bid on the row, and the lot becomes one you simply watched.

**When it goes for exactly your maximum.** Then the figures genuinely cannot say. Whoever bid that
amount first won it, and that is not something either the platform's page or Stamporama can work
out — so the dialog asks you, once, and only in this case.

Recording a price is what turns a closed lot into a **price datapoint**: a real price, for a
composition you already described, on a known date. That is as true of a lot you only watched as of
one you were outbid on — arguably more so, since recording the price is the entire reason it is
here. The exchange rate of that moment is frozen with
it, so a result from three years ago keeps saying what it cost three years ago rather than being
quietly revalued at today's rate.

Once a lot is closed, the row shows the final price in place of the last bid — that is what the lot
actually went for, and it is the figure the all-in beside it is worked out from. The **Won?** /
**Lost?** guess disappears: it was the same comparison against the last bid anyone happened to see,
and it is replaced by the same comparison against the price you confirmed.

Closed lots stay on the list and stay filterable, but they are **out of the way by default**: the
lots screen opens on what is still open, because that is the watchlist. They are the archive the
market data comes out of, and an archive that grows for ever should not be the first thing between
you and tonight's closing times. Pick an outcome from the toolbar's **Outcome** dropdown — *Won*,
*Lost*, *Observed*, *Cancelled* — or turn on **Show closed**, the switch under those options, to have
them all back at once. See [Filtering and grouping](#filtering-and-grouping).

Won lots stay on the list too, and count into what the parcel will cost — a won lot is priced at
what you actually paid rather than at the last bid anyone saw, so the sale's total stops being an
estimate. Marking a lot won does **not** create a purchase on its own: you pay for the parcel as a
whole when the seller invoices it, and that is [**Settling**](#settling-a-parcel-into-a-purchase),
one step for the whole sale.

### What it can cost you — the bar above the toolbar

The bar at the top of the lots screen answers the one question a live watchlist is worked against:
*how much of my money is currently on this?* It is always in your collection's own currency, unlike
every other figure on the screen — a watchlist spans platforms, and a sum across two currencies
would not be a sum — and it covers **exactly the lots the filter is showing**, read whole rather
than added up from the rows you have scrolled to. Change a filter and it changes with it.

Two figures, and the gap between them is the decision:

- **Committed** — what you owe if everything goes against you: every lot at the **maximum you have
  placed** on it, plus what the lots you have already won fetched, plus each parcel's shipping once.
  Placing a proxy maximum is a commitment to the platform, so this is the figure to check a budget
  against. A lot you have not bid on costs nothing here — you are not on the hook for it.
- **At ceiling** — the same, if you carried every open lot up to **your own ceiling**. This is the
  one that says whether there is room to keep bidding.

A ceiling is already an all-in figure ([A ceiling of your own](#a-ceiling-of-your-own)), so it
counts as it stands — the premium is never added to it a second time. A lot whose ceiling follows its
bid counts at that bid in both figures. Where the bid you placed is
*higher* than the ceiling, that bid is what counts: it is money committed whatever your valuation
of the lot says.

A lot the bidding has already carried **past your ceiling** — the one the row chips as *over
ceiling* — drops out of both figures. Nothing can come of it as things stand: winning it would take
a new, higher ceiling, and that is a decision you have not made. Counting it would quietly bill you
for every lot you have ever been outbid on. The lot itself stays on the list, ready to be re-bid;
it is the totals it leaves, and the note beside them says how many. The comparison is made
**all-in**, like everything measured against a ceiling, so a lot whose price is under your ceiling
but whose premium takes it over is out too. If your own placed bid is still ahead of the price, the
lot stays counted even above the ceiling — it can still be won, at what you placed.

The note beside them says how many lots were counted, then the lots already past their ceiling, and
it calls out the two things that would make the totals read lower than the truth: lots carrying
**neither a bid nor a ceiling**, which cannot be costed at all, and lots in a currency with **no
rate** into yours, which are left out rather than added as though the two currencies were one.

Because a ceiling follows the bid unless you set one apart, a lot you have only bid on drops out of
both figures as soon as it is outbid: the price has passed your bid and the ceiling that follows it.

The same pair sits on a sale's own screen, beside its all-in total, for one parcel.

### Filtering and grouping

The toolbar filters on two different questions. The first row is **what to do about a lot**, worked
out from its figures rather than recorded by you:

- **Can still bid** — your ceiling leaves room above the current price, so this lot can be taken
  without going past what it is worth. This is the one that turns the list into a to-do.
- **Outbid** / **Leading** — where your placed bid stands against the price.
- **Over ceiling** — all-in, the price has passed what the lot is worth to you, whoever is winning.
- **Won?** — it closed with your bid ahead and the outcome has not been recorded yet.

These only ever describe a lot still being watched: once you record an outcome there is nothing left
to decide, and the status says it plainly.

Then two dropdowns. Each one used to be a row of chips of which only one could be lit at a time, so
each is now a single control that says what it is set to without being opened:

- **Outcome** — *Any outcome*, *Open*, *Won*, *Lost*, *Observed*, *Cancelled*, each with a count.
  What became of the lot, worked out from the figures rather than recorded by you. Open lots read
  soonest-closing first; a finished outcome reads most-recent first. Closed for the trigger to read
  `Outcome: Won`, or `Outcome: any` when you have not picked one.
- **Show closed** lives **inside** that dropdown, under the options — because that is all it does:
  with no outcome picked, the list holds **open lots only**, soonest-closing first, and this switch
  is what brings the finished ones back, won, lost, observed and cancelled together. That is what you
  want when you are searching for a lot and cannot remember how it ended. Picking an outcome already
  asks for closed lots, so the switch has no say while one is on and is drawn greyed out saying so.
  While it is on and no outcome is picked, the closed control reads `Outcome: any + closed` — it is
  the one filter that is never named in the narrowed-list line under the toolbar, because it shows
  you *more* lots rather than fewer, so the control itself is where you see it.
- **Closing** — *Any time*, *Today*, *This week*, *Ended*, each with a count. **Ended** is the one
  to know about: those lots are muted in the list on purpose, and this is how you go and find them to
  record what happened.

Both remember what you left them on, like everything else here.

Then, on their own, the chips that ask what is **missing from the record** rather than anything
about the bidding:

- **Condition to settle** — lots where some line's condition is unknown or one of several, with a
  count. Their figures are ranges, and a won one cannot be settled into its purchase until each line
  has one condition, so this is how you find the lots waiting for that answer.
- **Not described** — lots with nothing recorded as being in them, with a count. These are the lots
  with no catalogue value to bid against and nothing to file if you win, so this chip is how you sit
  down and clear the backlog of them. *Cancelled* lots are never included: describing one buys
  nothing, and neither are lots marked **not stamps**, which hold nothing to describe. A **lost** lot is, though — what it held and what it went for is a price record worth
  keeping.
- **Duplicate** — lots holding a stamp another lot you are **winning** also holds, at the same
  condition and format, with a count. It is the standing version of the warning the contents editor
  shows while you type, for the duplicate that came about some other way: the second lot entered last
  week, or a bid that pulled ahead overnight. Only lots you are leading on, or that closed with you
  ahead, are compared, and both sides of a collision are listed. The same set is what the
  [notification centre](action-items.md) reports as *Winning the same stamp twice*.
- **To review · API** — lots your [AI assistant](agent-api.md) added or changed that you have not
  confirmed yet, with a count. See [What the assistant wrote](#what-the-assistant-wrote--to-review--api)
  below.
- **Won, not yet purchased** — lots you won that are not in a purchase yet, with a count: still to be
  paid for and settled from their sale, so their stamps are nowhere in your collection yet. It picks
  its own outcome, so it shows these closed lots without **Show closed**, oldest first — the one that
  closed longest ago is the most overdue. A won lot you left out of its sale's settlement stays here
  until it is in a purchase. The [Dashboard](dashboard.md)'s *Auctions I bid in* section opens this
  list.

Finally:

- The **search box** at the head of the toolbar, for when you already know which lot you want: it
  matches the lot's title and notes, the house's lot number, the listing address, the lot's own
  number (`12`), and the sale, seller or platform it belongs to. `#12` is the lot numbered 12 and
  nothing else. It composes with every chip beside it, so a search inside *Can still bid* stays
  inside it.

  **Beside the box, a control picks which fields it searches**: *Title and notes*, *House lot
  number*, *Listing address*, *Lot number* and *Sale, seller, platform*. All are ticked to begin
  with, and the control reads **All fields**; untick the ones you do not mean and the box matches
  only what is left — with only *Listing address* ticked, `allegro` finds the lots whose address is
  on Allegro and not every lot of a sale on the Allegro platform. **All fields** at the top of its
  list ticks them all again; **Only**, shown at the right of a field as you point at it, ticks that field alone and leaves the list open. One field always stays ticked. While the search is narrowed the
  control is drawn in the accent colour and names the one field ticked, or how many are
  (*2 fields*), so a search that finds nothing because of it shows why at a glance. `#12` is still
  the lot numbered 12 whatever is ticked. The choice is remembered for this list in each
  collection, and **Clear filters** leaves it as it is: it is how the box reads what you type, not
  a filter on the lots.

  **Text in double quotes is matched exactly**, as on the [Copies list](inventory.md): `"12"` with
  *House lot number* ticked finds lot 12 of the house and not 112 or 120. Letter case does not
  matter, `"#12"` is still the lot numbered 12, and a search only partly in quotes is plain text.
- **Seller** and **platform** selects, so "everything I have running on Allegro right now" is one
  filter rather than a walk through parcels. Every option carries a count, and — like the chips —
  each says how many lots *choosing it* would show rather than how many are on screen now. So
  **All sellers** counts the list with the seller filter dropped and everything else left standing:
  with Köhler selected and three of their lots showing, it reads the whole watchlist, which is what
  you get back by picking it.
- **All tags**, last on the bar, narrows to lots carrying your own [tags](tags.md) — any of the
  ticked ones, or with the switch in its panel all of them. It appears once the collection has a tag.

**Group by sale** sits on the right, beside **Add lot**, rather than among the filters: it turns the
flat list into sections, off by default, and it changes how the rows are arranged rather than which
lots are in them.

### What is remembered

**Every filter on this list is remembered per collection**, and every one of them is also in the
address bar, so a filtered view can still be bookmarked or shared — and a link you follow always
wins over what was remembered, so an address that names a filter means exactly what it says. The
search box and the **Show closed** switch are remembered too, and so are the four that used to be
forgotten on purpose: the **closing window**, the row of chips at the head of the bar, **Not
described** and **Duplicate**. A link can name **Show closed** as well — a contact's page does, to
open the list on every lot of that seller — and flipping the switch then takes it out of the address.

Those four were left out because they are jobs you go and do rather than the shape the list should
keep having, and coming back tomorrow to a list still narrowed to them hides everything actually
running. That cost is real and it has not gone away — what has changed is that the list now **tells
you**, rather than staying quiet and forgetting your choice for you.

Whenever anything is narrowing the list, a line appears under the toolbar:

> Showing **8** of 143 lots — Ended · Not described · Köhler   **Clear filters**

It says how much is being hidden, names each filter in the words of the control that set it — so you
can find the control and switch that one off — and **Clear filters** puts the whole watchlist back in
one press. It clears the search box and **Show closed** along with everything else; **Group by sale**
and the fields the search box matches are left as they are, because that is how the rows are arranged rather than which lots are in them.

**Show closed** is never named in that line. It shows you *more* lots rather than fewer, so there is
nothing being hidden for it to warn you about.

### Tagging lots

A lot can carry your own [tags](tags.md) — *for the Danzig album*, *agent-found*, *ask about the
gum*. They show as chips at the end of the lot's line, here and on the sale's screen, and the **All
tags** filter finds them again.

- **One lot:** the lot dialog has a **Tags** field above **Notes**. Type a name and a space; a name
  you have not used yet becomes a new tag when you save.
- **Several lots:** tick them — the box at the start of each row, or the one in the bar above the
  rows for every lot loaded so far — and press **Tags…** in that bar. Name the tags to add and the
  tags to remove; every other tag on each lot is left as it is.

The bar stays at the top of the window, under the pinned toolbar, as you scroll the lots. It counts and acts on the **ticked lots you can see**. Changing a filter unticks nothing: a
ticked lot the filter hides stays ticked, the bar says how many, and it comes back when the filter
is released. **Clear** unticks all of them, hidden ones included.

A tag is a label only. It is not the sale's, and settling a won lot does not put it on the copies
the lot becomes.

### What the assistant wrote — *To review · API*

When an [AI assistant](agent-api.md) adds a lot to your watchlist or changes one — its contents,
its ceiling, how its auction ended — the lot is marked **To review · API**, and it stays marked until you
say you have looked. **Refreshing the current bid does not mark it**: that is the assistant looking
at the auction, not deciding anything, so a lot it checks every day is not left waiting for you
because of it. The bid's age on the row still says when it was last checked, and a mark the lot
already carries stays as it was. Hover the chip to see what the assistant did: *Added through the agent API*,
or which things it *changed*, and when it last wrote. Several writes before you confirm add up, so a
lot it added and then gave a ceiling says both.

- **The assistant cannot remove the mark.** Nothing it can ask for clears it, so anything it wrote
  waits for you whatever it does next.
- **Editing the lot does not remove it either.** Correcting a figure is not the same as having
  checked the whole lot, so the mark stays until you press **Confirm**.
- **Confirm one lot** from its **⋮** menu — the entry appears only while the lot is marked.
- **Confirm several at once** by ticking them: the lots list has a tick box on every row and a bar
  above the rows, as the offers list does, and **Confirm** in that bar clears the ticked lots you
  can see. Ticks a filter is hiding are left alone — still ticked, not confirmed — and come back when
  the filter is released. **To review · API** in the filters is the quickest way to tick just the
  marked ones: filter, tick all, confirm.
- **A sale shows it too.** On the sales list and on the sale's own screen, a sale with marked lots
  carries **To review · API (3)** — three of its lots wait — and a sale the assistant started or
  whose terms it changed carries the chip itself. **Confirm all** on the sale's screen clears the
  sale and every lot in it in one press.

The filter follows the list's usual rule and shows open lots unless you turn on **Show closed**; the
sale's own screen shows every lot in the parcel, closed ones included.

## Sales — paying for a parcel

**Auctions → Sales** in the sidebar lists the settlements. Its toolbar carries a **search box** —
over the sale's name, its catalogue URL and the seller or platform it is with — and the status
chips; both are remembered per collection and travel in the address bar, exactly as the lot list's
filters do, so coming back to the screen finds it as you left it.

**Beside the box, a control picks which fields it searches**: *Sale name*, *Catalogue URL*, *Seller*
and *Platform*. All are ticked to begin with, and the control reads **All fields**; untick the ones
you do not mean and the box matches only what is left — with only *Seller* ticked, `Gärtner` finds
the house's sales and not a platform or a sale name that happens to say the same. **All fields** at
the top of its list ticks them all again; **Only**, shown at the right of a field as you point at it, ticks that field alone and leaves the list open, and one field always stays ticked. While the search is
narrowed the control is drawn in the accent colour and names the one field ticked, or how many are
(*2 fields*). The choice is remembered for this list in each collection, apart from the search and
the status chips, and is not carried in the address bar: it is how the box reads what you type, not
a filter on the sales. It works as the [Copies list's](inventory.md) does.

Text in double quotes is matched exactly here too: `"Gärtner"` with *Seller* ticked finds that
seller and not *Gärtner & Co*.

Each row shows the parcel's **all-in total**:
every bid you would actually pay for — *open* and *won* lots — plus the premium on each, plus
shipping once. Lots you lost, watched or cancelled cost nothing and are left out of the total. Beside it is the parcel's
**catalogue total** over the same lots, and the headroom between the two — this time with shipping
included, because that is what the parcel actually costs. Where a lot's condition is still to settle,
its catalogue value is a range and both figures take its **low end**; the sale's own screen says so
under its totals, with what the total comes to at the high end. A parcel priced in another currency shows
its all-in total in your collection's currency too, and its own screen does the same under every
figure on the terms-and-totals card.

**Add lot** on a sale's own screen puts a lot straight into that parcel — no seller, platform or
matching to go through, because the settlement is already the screen you are on. Its closing date
fills the lot's in, and the amounts are in the sale's currency.

A sale's own screen adds two more totals beside its all-in one, the pair the lots screen carries for
the whole watchlist: **committed** — what this parcel costs if every bid you placed on it wins at
your maximum, the won lots at what they fetched, shipping once — and **at ceiling**, the same if you
carry every open lot in it up to your ceiling. The all-in total says what the parcel costs at
today's prices; these two say what it can cost. Lots carrying neither a bid nor a ceiling are named
under the card, because nothing can cost them — and so are the lots the price has already carried
past their ceiling, which leave both totals until you raise the ceiling on them.

A sale's own screen shows its terms and its lots, and is where you:

- rename it (`Köhler 385`), set its **catalogue URL** and its **closing date**,
- correct the **currency**, **premium** and **shipping** for this parcel,
- **close** it when nothing was won — only an *open* sale is offered when you add the next lot for
  that seller.

Its lot cards carry the same two rows of chips the flat list has — *can still bid*, *outbid*, *over
ceiling* and the rest, then the recorded outcomes — asked of this one parcel. Only what the parcel
actually holds is offered, and the choice **is** carried between visits, along with everything else
on the toolbar below it — see [the parcel screen](#the-parcel-screen).

**New sale** on the sales screen is for the auction-house case, where the sale is known up front and
you add lots into it. You never need it for a marketplace basket; that one is created for you by the
first lot.

A sale can only be deleted once it holds no lots — deleting a parcel must not quietly take the
bidding record with it.

## What a lot contains

A lot's contents are a list of lines, and each line is a **stamp, a condition, a certificate, a
physical format and a quantity** — the same five things a catalogue price is recorded against.
There are four ways in:

- On the **sale's own screen** each lot is a **card you expand** — the same arrangement a
  [purchase order](purchases.md) and an [offer](offers.md) use for their contents — with the lines
  listed underneath and one toolbar over the lot. That is where a parcel gets described, because
  that is where you are asking what you are actually paying for.
- On the **lots watchlist**, **Contents** in a lot's ⋮ menu — or the **Catalogue** figure on the
  row, which is the same door — opens the same list in a dialog, for when you want to describe one
  lot without leaving the list you are working through.
- **Add lot** itself has a **Contents** section, so a lot and what it holds are saved in one go.
  Capturing a listing and saying what is in it is one act — you are reading the description as you
  type — and it is optional: a lot can always be described later. If a line is refused, nothing is
  saved, so you never end up with a lot that looks entered but is empty.
- **From photos** — [check the lot](ai-suggestions.md#checking-a-lot-at-the-desk) under **Intake → Worth
  buying?**, then press **It is at an auction**: the recognised stamps become the lines of a new lot, or
  of one you watch already.

With [AI suggestions](ai-suggestions.md#reading-an-auction-lot) on, the contents dialog also has
**✦ Read lot** beside **+ Add line**: paste the listing's description, pick or paste up to six of its
pictures, and the AI proposes the lines from your catalogue, with what your goals say of each stamp
and the recommended figures for the lines as read. Untick what is wrong and press **Save lines** —
the ticked lines replace the lot's contents. Nothing is saved before that, and neither the text nor
the pictures are kept.

Adding a line is **two steps**, the same two the purchase-order intake uses. **+ Add line** opens the
stamp browser straight away; once you have picked, a second dialog asks for the **condition,
certificate, format and quantity**, with what you picked restated at the top and **← Back** to
change it. They are separate because they are two different questions asked of two different
sources: the first is answered from your catalogue, the second from the listing text in front of
you.

The condition and certificate start from the ones you last used — the same pair every add-copy
screen remembers, since it is the same question about the same material.

Either way:

- Pick with the usual browser: area → issue → stamp. You can pick **a single stamp or a whole
  set** — the same choice the [purchase order](purchases.md) intake gives you. A house lot that
  says *Michel 1–12, complete* is one pick: the issue's
  [checklist](collections.md#checklists) expands into one line per stamp on it, all described the
  same way. An issue collected more than one way offers a button per checklist, so the pick names
  which set the lot is. The set is only a shortcut for
  entering them; what is stored is still a line per stamp, because that is what a catalogue value
  sums over and what a lost lot has to be attributable to. Editing an existing line offers stamps
  only — turning one line into twelve is not an edit.
- **Condition** is what the lot is described as being in. **Certificate** is *None* unless the lot
  is sold with one — an Attest is a large part of why a lot is worth what it is, and the value is
  read at exactly the level you name here. **Format** is *Single* unless the lot is a pair, a block
  or a strip.
- **Qty** is how many of *that* the lot holds — three of one stamp at one condition is one line with
  a quantity of 3, not three lines.

### When the listing does not say the condition

A listing often does not say what condition its stamps are in: *Czysty* (unused) can be MNH or MH,
and the two can differ twofold in value. Rather than guess, the **Condition** select offers two more
answers below the conditions themselves:

- **One of several…** — tick the conditions it may be in, at least two: *MNH or MH*.
- **Unknown** — the listing says nothing; the line stands for any of your conditions.

Such a line is valued as a **range**, from its lowest possible condition to its highest — see
[What each line is worth](#what-each-line-is-worth) — and the lot is marked **Condition to settle**
on its row and its card until every line has one condition. Edit the line and pick the condition once
you know it. A won lot cannot be [settled into its purchase](#settling-a-parcel-into-a-purchase)
before then: settling asks for it.

Only a single condition is remembered for the next line; *one of several* is about this listing, not
a habit.

This is deliberately structured rather than a free-text description. It is what makes a catalogue
value computable at all, and it is what turns a lot you **lose** into a usable record of what the
material fetched.

### "You are already winning this"

While you are describing a lot, the contents are checked against **the lots you are currently
winning** — the ones marked *leading*, plus the ones that have closed with you in front and are
waiting for the result to be confirmed. If the same stamp turns up in both, a note appears above the
lines, naming the other lot so you can jump to it.

There are two weights, and **neither one stops you saving**:

- **The amber warning** — the same stamp, the same condition, the same format. You are on course to
  buy this twice. If the two lots are described with **different certificates**, it still warns, and
  says which the other one carries: an Attest changes what a copy is worth, not which stamp it is.
- **A quiet line of text** — the same stamp at a different condition or a different format. A single
  and a block of four are two different things to own, so this is a remark rather than an alarm.

A stamp entered as a **variant not identified** matches the specific variants underneath it, and the
other way round: *Michel 12, variant unrecorded* and *Michel 12 II* are two ways of tracking one
thing. Two different variants — *12 I* and *12 II* — are two different stamps and never warn about
each other.

Bidding on the same stamp in two lots is a perfectly ordinary thing to do — a better copy turns up
mid-sale, and you want whichever comes cheaper — so the warning is only ever a warning.

Two things it does **not** do. It reads the **contents**, so a lot you have not described yet never
warns, however many times you paste the same listing. And it only looks at lots you are **winning**:
one you have been outbid on costs you nothing to bid on again, and one you lost last year means you
are still looking.

This note only speaks while you are editing contents, which is the moment a duplicate is usually
*made*. For one that came about some other way — the second lot entered last week, a bid that pulled
ahead overnight — the **Duplicate** chip on the lots screen holds the same set standing, and the
[notification centre](action-items.md) reports it as *Winning the same stamp twice*. All three read
the same rule, so they cannot disagree; only the amber-strength collisions reach the chip and the
panel, since a standing filter cannot afford the quieter kind.

### What your goals say about a line

When one of your [collecting goals](collecting-goals.md) covers a line's stamp, the line carries a
**goal chip**.

While the line's condition is still open (*MNH or MH*, or unknown), the chip is the stamp's own goal
mark — *Missing*, *Below line*, *Fine* — because nothing can be said yet about this particular piece.

Once the line has a condition, the chip answers for **this line**:

- **Fills gap** — the goal has no copy of this stamp; this line would be the first.
- **Better** — it would rank above the copy you hold.
- **Same tier** — it stands where the copy you hold stands.
- **Held better** — the copy you hold ranks above it.
- **Kept copy** — it would rank above your copy, but you marked that copy *Keep this one*, so the
  goal is not looking.
- **Compare** / **Off list** — the goal cannot rank the two: the line's condition (or your copy's) is
  not on the goal's condition priorities, or the formats differ.

When the goal has certificate thresholds and the stamp's catalogue value in the line's condition
reaches one, the chip adds **cert. needed** — the line states no certificate that counts — or
**cert. ok**. A copy lacking a certificate its value calls for ranks below one that has what is asked
of it, so *Held better · cert. needed* can appear on a line in a finer condition than your copy.

Hover the chip for each goal's sentence: which copy the line was compared with, what the goal
requires from which value, and the catalogue value used. The chip is information only — it changes
no ceiling, recommendation or figure.

### Lines you already have

A line whose stamp you already have carries a green **held** chip: *held 2* for two copies in the
collection, *held 2 · 1 on the way* when one more is bought and has not arrived yet (ordered, or in
the post). A copy that has arrived and only waits to be sorted counts as held; one that never arrived
or came damaged is not counted.

The chip counts the line's **own condition** — every condition it may be in, while that is still open
— because a copy in another condition is a different purchase decision. Hover the chip for every
condition you hold the stamp in, the line's own first and in bold, so an MH copy against an MNH line
is seen all the same. Click it to open your copies of that stamp. A line you have nothing of at its
condition shows no chip.

A **collapsed lot** — and every row on the lots list — carries a small **held** mark on its header
when any of its lines has the chip, so a closed lot holding something you have is not missed.

Like the panel's *you hold*, the chip is information only: it never changes the recommended bid. Lots
you are winning on other auctions are not copies yet and are not counted here — that is what
[*You are already winning this*](#you-are-already-winning-this) covers.

### What each line is worth

Every line is valued from the catalog exactly the way a copy in your [inventory](inventory.md) is —
the same rules, so the two can never disagree:

- **Variant not identified?** Point the line at the **base stamp**. That is how "one of these, and
  the listing does not say which" is expressed, and its value is then the **cheapest** of that
  stamp's variants. It is shown as `~20.00` in muted italics, the mark this app uses everywhere for
  *inferred, not recorded*.
- **The condition, certificate and format must all match.** Matching is strict, exactly as it is for
  a copy: a lot described as carrying a Fotoattest stays unpriced until a catalogue value exists at
  that certificate level. That is not a gap in the data so much as a question the catalogue has not
  been asked yet — and the **+ catalog value** link fills it in at the right level. The bid
  recommendation is the one exception: it works such a line out from the **None** price and the
  certificate's percentage, and says so (see [Where each line's figure comes
  from](#where-each-lines-figure-comes-from)).
- **A multiple is priced as that multiple.** An explicit catalogue price recorded for the format wins;
  failing that, the single's price is multiplied by that format's multiplier. With **neither**, the
  line is left **unpriced** — never quietly valued at the single's price, which would be a different
  stamp's figure.
- A line with no catalogue price at all shows a **+ catalog value** link in place of the figure.
  Click it and the usual catalogue-value dialog opens on that stamp at that condition. What you type
  is the **single's** value, as it is everywhere that dialog opens; when the line is a multiple, the
  dialog shows what that comes to with the format's multiplier — and says so when there is no
  multiplier to apply, which is the case where filling this in leaves the line unpriced.
- **Several lines missing a value?** **Fill catalogue values (N)**, beside **+ Add line** in the lot's
  *Lot contents* window and on its card on the sale screen, opens one window listing them all, in the
  lot's own order. Each value is a field you type straight into — **Tab** goes to the next one and
  **Shift+Tab** to the previous, with nothing else in between, and Tab from the last one reaches
  **Save**. A line shows the stamp's picture (hover it to see it larger), its primary catalogue
  number, and its condition and certificate as the usual coloured chips (hover one for its full
  name). A value is the **single's**, recorded in the area's **primary catalogue** exactly as
  **+ catalog value** records it, so a stamp at one condition and
  certificate is asked once even when the lot holds it both as a single and as a block; for a
  multiple the line shows what the typed figure comes to with the format's multiplier, or says
  there is none. `-` (does not exist) and `?` (not determinable) work as in any catalogue-value
  field. **N** is how many values the window asks for. **Save** writes them all at once, and the
  lot's catalogue value and bid recommendation follow. A line pointed at a base stamp (variant not
  identified) is not listed — its value is its variants', which the variant price grid fills — nor
  is one whose condition is not settled yet.

- **A line whose condition is not settled is a range.** It is valued at each condition it may be in,
  and shows the lowest figure to the highest, `20.00–40.00`; the lot's catalogue value, its
  recommendation and its headroom become ranges the same way. A possible condition the catalogue has
  no price for is left out of the range rather than emptying it — the hint on the figure says how
  many were — and only a line none of whose conditions is priced is unpriced. Everything that
  **compares or bids** uses the **low end**, the cautious one, and says so: the headroom, *Bid this*,
  the levels in the recommendation panel, *Ceiling = catalogue value*, and the parcel's totals. A
  catalogue value can only be added from the line once it has one condition.

Unpriced lines are **counted and reported**, never dropped silently: the totals footer says how many
there are, so a value that is only half the lot never looks like a finished answer. A lot with lines
but no prices at all shows **no value**, not `0.00` — it is unanswered, not worthless.

Values are converted into the **sale's currency**, which is what the bids and your ceiling are in.
If a price is in a currency with no available rate into it, the line says so rather than being
counted as unpriced — it has a value, it just cannot be expressed here.

Conversion goes through your collection's base currency, so a price already recorded in the sale's
currency is converted out and back. All the rates behind that come from **one dated snapshot** of
the ECB table, which is what makes the two directions exact opposites: a price of 1500 EUR on a sale
in EUR reads as 1500, not 1498.44. (Older data, cached before this, could drift by around a tenth of
a percent; it is replaced the first time a rate is looked up.)

### Checking what a stamp is worth, from the line

A line's **⋮** menu has **Show valuation**, which opens the same read-only
[Valuation](collections.md#the-valuation-dialog) window every other list in the app opens:
what closed auction lots have actually paid for that stamp, what your catalogues ask for it, and
what this collection paid for the copies it holds — all on the conditions × certificates grid, so
you can read the line's own condition off it.

It is there for the moment before a bid: the catalogue figure on the line answers *what does the
book say*, and this answers *what does it actually go for*. Close it and you are back on the lot,
nothing changed — it is read-only, and it is offered on a **settled** lot's lines too, where
everything else in the menu is not.

### Headroom

The footer of the editor, and the hover hint on the row's catalogue value, is the catalogue value
less what the lot actually costs you.

> headroom = catalogue value − (bid + the seller's premium)

The bid it subtracts is the **auction's** — what the lot stands at now, or what it went for once a
result is recorded — not the one you placed and not your ceiling. So it answers: *if this lot went
at what it stands at, how much catalogue value would I be getting above what I pay?*

Green while there is room left, red once the price has passed what the contents are worth. It is
measured against the **all-in** cost, never the hammer price: a ceiling set against the hammer price
alone systematically overpays on cheap lots, where the fees are a large share of what leaves your
bank account.

Shipping is not in the row's figure, for the same reason it is in none of the others — it belongs to
the parcel. The **sale's** own total does include it, once, so the parcel's headroom on the sales
screen is the whole picture.

### The parcel screen

A sale's own screen draws its lots as cards, each one the watchlist row you already know — the same
figures, the same in-place bid editing, the same ⋮ — with a caret that opens what the lot holds.
Underneath every card sits its own footing: how many lines and stamps, what they are worth, and the
headroom against the current bid.

One toolbar governs all of them, and it is the toolbar the purchase-order and offer screens have:

- **Group by Lot** is the default — a parcel is a set of lots, and each is bid on separately.
  Turning it off flattens the whole parcel into one list of stamps, which is how "did I already bid
  on this one somewhere in here?" gets answered. In that flat view lines can still be priced, but
  editing one happens in its lot's card.
- **Issue** sub-groups the lines under whichever of the two is showing, with the same collapsible
  issue header the other screens use.
- **Only** narrows to what needs work. Three of them are about the **lines**: **unpriced**, **no
  photo**, **unknown variant** — the lot card stays, its contents are narrowed. The fourth,
  **not described**, is about the **lots**: it shows exactly the lots with nothing recorded in them
  at all, which is the list of what is still to be described. A lot described only in part is not
  one of them, and nor is a lot marked **not stamps**.

  **Not described** is offered only while **Group by Lot** is on, because it is a question about
  lots and the flat view has none on screen — a lot with nothing in it puts nothing into a list of
  stamps. Turning the grouping off switches it back off with it.
- **All tags**, at the end of the status chips, narrows to the lots carrying your own
  [tags](tags.md), exactly as on the watchlist. Like the status chips it takes whole lots off the
  screen.
- **Sort lines** orders them by the same keys copies are sorted by — order added, year, catalog
  number, price, name — with a direction toggle.
- **Collapse all** / **Expand all** for the cards themselves. Lot cards start **collapsed**: a
  parcel is read as the lots in it, and a lot's composition is a second question. Two lots open
  by themselves — the one you arrived at by clicking a lot on the watchlist (the card that
  flashed), and one added while the screen is open. Either can be closed by hand afterwards.

**The whole toolbar is remembered, and a refresh does not reset it.** The status chips, the tag
filter, the grouping, all four **Only** filters and the sort field and direction are kept in the address bar, so
a reload, the Back button and a copied link all show the same view — and a link you follow wins over
what was remembered, so an address that names a filter means exactly what it says. They are
remembered **per collection, not per sale**: how you look at a parcel is a way of working you carry
to the next one, so opening another sale starts from the same settings.

This is the same arrangement the two auction lists have, and until it arrived the sale screen was the
one auction screen that forgot. Half of it used to survive a reload — the grouping and the sort —
while the chips and the **Only** filters went back to their defaults, which is worse than either
whole answer.

Whenever anything is narrowing the parcel, a line appears under the toolbar, exactly as it does on
the watchlist:

> Showing **3** of 21 lots — Outbid · Not described   **Clear filters**

It names each filter in the words of the control that set it, so you can find the control and switch
that one off, and **Clear filters** puts the whole parcel back in one press. The lot count appears
only when something is actually hiding lots; with just the line filters on, every lot is still there
and the line reads *This view is narrowed* instead. **Group by**, **Issue** and **Sort lines** are
never named and never cleared — they are how the parcel is arranged, not which of it you can see.

A lot you arrived at from a link is the one exception to the filters: it stays on screen while you
are there, and the line names it rather than counting it — see
[the lots screen](#the-lots-screen) above.

## Settling a parcel into a purchase

Once every lot in a sale has an outcome recorded, the sale's own screen offers **Settle…** — the
step that turns what you won into a [purchase](purchases.md). It is the end of the auction side and
the beginning of the ordinary one: from there the parcel is an order like any other.

There is nothing to decide here, which is the point. A sale is already one settlement with one
seller, so no question is left about which purchase a lot belongs in; settling is transcription. The
dialog exists only because **the seller's invoice is the authority**, not our arithmetic — so
everything in it is filled in and everything can be corrected:

- the **purchase date**, defaulting to the sale's closing date. The exchange rate of that day is
  frozen onto the purchase, exactly as for a hand-entered one.
- the **shipping**, from the sale's own figure.
- each won lot's **line price**, filled in at the **hammer price plus the seller's premium**.
  Shipping is deliberately *not* in these figures: it is charged once for the parcel and then spread
  across the lines by price, so several auctions won from one seller in one parcel share it
  correctly and without a special case.
- **which won lots are in this parcel at all**. Unticking one leaves it recorded here as won and
  unsettled — nothing about it is lost, it is simply not part of this purchase. That is for the lot
  the seller is shipping separately.
- **the condition of every line still to settle**. A copy is one piece in one condition, so a line
  recorded as *MNH or MH* — or unknown — gets a select under its lot with the conditions it may be
  in, and **Settle** stays off until each has one. The line is settled at what you pick, so the lot
  reads afterwards as what was actually bought.

What you get is a purchase with one line per won lot, and — this is the part that saves the
typing — **the lots' contents already identified as copies on those lines**. You described them to
decide the bid, so there is nothing to enter again: each line's stamp, condition, certificate and
format come across as they were, and a quantity of three becomes three copies. They arrive in the
normal intake state: bought, not yet in hand, not in the collection until you have sorted them. From
there the [purchase](purchases.md) screen runs exactly as it does for any other order — sorting,
closing each lot, freezing the cost basis.

A lot with nothing described becomes a priced line with no copies, which you can identify on the
purchase in the usual way.

A won lot marked **not stamps** becomes an **expense** on the purchase instead of a line — at the
price you confirm in the dialog, labelled with what you said it is (else with the lot's name), and
with no copies. It takes its share of the shipping like any line, so the stamps in the same parcel
are not costed for it. Deleting that expense on the purchase undoes its settlement, as deleting the
purchase does for the whole parcel.

Each line is **named the way the lot was**: the title you gave it, or the name derived from what it
holds, or — for a lot you bid on sight-unseen, with neither — the house's own **lot number**, as
`Lot 42`. That last case is the common one when you buy an unopened stockbook: the number is all
there is to go on, and it is what ties the line on the order back to the lot in the catalogue you
were bidding from.

Lost and cancelled lots are skipped and stay exactly where they are: a lost lot is a price
observation, and that is the other half of what this feature is for. A sale where **nothing** was
won has no purchase to make, so the button reads **Close sale** instead.

### When the last lot closes

Closing — or cancelling — the **last open lot** of a sale asks what to do with the sale, wherever you
closed it: on the Lots list or on the sale's own screen. **Every lot is closed** offers what the
sale's own button would:

- **Settle into a purchase…** when something was won, opening the same settle dialog as **Settle…**;
- **Close sale** when nothing was, which closes it straight away;
- **Not now**, which leaves the sale as it is — its own button still does the rest later.

It is asked **once per sale**. Putting a lot back to open and closing it again does not ask a second
time, and neither does closing the dialog, which counts as *Not now*.

Until it is settled or closed, an open sale with no lot left open says so in place of **Open**: its
chip reads **Ready to settle**, or **Ready to close** when nothing was won, on the sale's screen and
on the Sales list. A lot closed by your assistant through the agent API does not ask anything — the
sale is simply marked ready, and the question waits for the next time you open it.

Afterwards the two records point at each other — the sale links to its purchase, the purchase back
to the sale — and the bidding record is frozen: to change a settled lot's figures, edit the
purchase. Deleting the purchase is how a settlement is undone; the sale, its lots and their results
stay standing, only the link goes.

## What a lot is worth bidding

What a lot is *worth bidding* is a different question from what its contents catalogue at, and the
answer is not one number: it is three — a **floor**, below which the lot is a bargain, the **fair**
figure itself, and a **walk-away**, past which it belongs to somebody else. A single figure would
state a precision this evidence does not have; three state a decision.

The **Recommended** block on the right of each row carries the fair figure, and clicking it opens
everything behind that number. **Bid this** beside it bids that figure without opening anything —
see [Bidding the recommendation](#bidding-the-recommendation).

### The three figures

All three are **all-in** valuations, like the ceiling itself, and each is shown twice: what the lot
is worth in total, and the **hammer bid to type** to stay inside it. The seller's premium is what
separates the two; shipping is not counted, because a parcel ships once however many lots are in it.

| | What it means |
|---|---|
| **floor** | your bargain percentage of fair — below this you are buying well |
| **fair** | what the lot's contents suggest it is worth |
| **walk-away** | your ceiling percentage of fair — past this it belongs to somebody else |

`fair` is the sum over the lot's lines, and **nothing is added for a complete series or taken off
for a big lot**. Both are real market effects and both are yours to judge — the floor percentage is
where "multi-line lots go cheap" belongs, and your bid stays editable in any case.

**Any of the three can be bid.** Click a level in the panel and it is bid exactly as *Bid this* bids
the fair figure — the largest bid inside it, your ceiling following — and the panel closes, with the
same **Undo**. The same three are in the row's ⋮ menu as *Bid the recommendation / bargain floor /
walk-away figure*. Which one to take is a judgement — how badly you want the lot, how thin the
evidence is — which is why the panel is where it is made: the results it is built from are on the
same screen. The row's own *Bid this* stays on **fair**, so a row you are only scanning still has
exactly one answer on it.

### A second set from the catalogue

When any line of the lot is priced from **recorded results**, the panel shows the three figures
twice, side by side: **from results** — the recommendation, worked out as described below — and
**from catalogue**, where every line is priced from its catalogue value times the learned percentage
(with a certificate's derived price where that applies) whether it has results or not. One thin
result — *1 result, medium confidence* — then no longer hides what the catalogue says, and you can
weigh one against the other.

- Both sets are all-in with the hammer bid beside each, under the same floor and walk-away
  percentages, and **any figure in either set can be clicked to bid it**; the toast names a figure
  taken from the catalogue set as such (*the walk-away from the catalogue*).
- Each line priced from results says, under its market evidence, what the catalogue makes of it —
  *from the catalogue: catalogue 50.00 × 55% — … = 27.50* — so a gap between the two sets can be
  traced to a line.
- A line with no catalogue price is left out of the catalogue set and **named** at the foot of the
  panel: *Not counted from the catalogue: no catalogue price for Mi·PL 12*.
- The set from results **stays the recommendation**: the row's **Recommended** block, **Bid this**
  and the ⋮ entries use it. The catalogue set is bid from the panel only.
- A lot none of whose lines has a result shows one set, as before — the second would only repeat it.

### Where each line's figure comes from

Every line of the composition is priced **on its own**, because one lot routinely mixes a stamp you
have results for with one you have never seen:

1. **A recorded result**, if any closed lot has ever carried that exact `stamp × condition ×
   certificate × format`. The panel shows the median, how many results are behind it, the span of
   dates they cover, and a **confidence** badge built from sample size, how recent they are, how
   much they agree and how much of the evidence was a whole lot rather than a share of a mixed one.
   - **Brought to today's money.** A stamp whose price keeps rising always has a median behind
     today's market, so each result is first scaled to today by the stamp's **yearly trend**, and
     the line is priced at the median of the scaled results. The panel shows both: *market 13.75 EUR
     (median 9.75 · trend +14%/yr, 4 results 2022–2025)*. The trend works both ways — a stamp getting
     cheaper is priced **below** its median.
   - The trend is the **median of the yearly rates of change between every pair of results**, so
     one wild result moves it no more than it moves the median. A stamp has a trend of its own once
     it has **at least 4 results spread over at least 12 months**.
   - With fewer, the trend is **borrowed** from the group the learned percentage in 2 uses — the
     stamp's area, condition and issue period, then its area and condition — with each result read
     as a share of its stamp's catalogue value, so stamps of different prices can be compared. The
     panel says so: *trend +12%/yr, borrowed from Poland, MNH, 1948–1952 (9 results 2021–2025)*. When
     the group has too few as well, there is no adjustment and the line is priced at the plain
     median.
   - The trend is held within **±30% a year**, so a short or noisy history cannot produce an absurd
     figure; when that limit applies the panel says *capped* and shows the rate measured.
   - **Floor and walk-away** are your percentages of the adjusted figure, and the **confidence**
     badge is scored as before. **Market value** everywhere else — on holdings, copies, offers and
     sales — stays the plain median. Besides the bid, only an offer's price table looks ahead, in a
     **Market trend** row of its own beside Market (see [the price table](offers.md#the-price-table)).
2. Otherwise **its catalogue value times a learned percentage** — see below. The panel names the
   percentage, the group it was learned from and how many results that group holds.
   - **A certificate with no price of its own.** When the line carries a certificate and the
     catalogue has no price at that level, the catalogue value is taken from the **None** price
     times that certificate status's [percentage](collections.md#certificate-statuses) — the same
     percentage *Fill certificates* uses — and the panel says so: *derived: no Gu price, None 100.00
     × 120%*. A price you have recorded at the certificate always wins over it, and nothing is ever
     worked backwards from a certified price to a plain one. A status **without a percentage**
     derives nothing: the line stays unpriced and the panel says the status has no percentage.
     Nothing is written to the catalogue, and the lot's own **catalogue value** stays the
     certificate's own — only the recommendation uses the derived figure. Recorded results are never
     derived this way: they stay what lots at that exact certificate fetched.
3. Otherwise **nothing**. The line is counted and named at the foot of the panel, never treated as
   worth zero: a lot half of which cannot be priced must not read as a finished answer.

Only results from the **markets that anchor the stamp's area** count, at every step — the recorded
result in 1 and the results the percentage in 2 is learned from
([Markets — which results count](collections.md#markets--which-results-count)). A recorded result
says which markets it stands on (*3 PL · 1 DE*), and any line with results from other markets says
how many were left out: *not counted, other markets: 2 DE*.

A line priced in a currency with no rate into the sale's is reported the same way — it has a value
and it cannot be added up, which is a different fact from having none.

The panel also says **how many copies of each line you already hold**, and apart from them how many
are bought and still **on the way** — *you hold 2 · 1 on the way*. That is evidence and nothing
else: it never moves a figure. Duplicates are bought deliberately, for trade and resale, so an
automatic discount would bid *least* on exactly the material you most want. Whether it changes what
you bid is a judgement, and the panel's job is to put the fact next to it.

Nothing here is stored. The recommendation is worked out each time it is read, so a lot will be
recommended differently a month later once more results have been recorded — that is the price base
having learned something, not a figure going stale. The only number kept is the ceiling you commit
to. A lot with nothing described yet has no recommendation at all.

### The settings

The percentages the band is built from live under **Settings → Bid recommendation**, in the Intake group,, per
collection:

| Setting | Default | What it means |
|---|---|---|
| **Bargain floor** | 75% | The share of the fair figure below which a lot is a bargain. |
| **Walk-away ceiling** | 125% | The share past which you stop bidding. |
| **Catalogue fallback** | 100% | What a catalogue value counts as while nothing has been learned yet, for a catalogue with no [manual percentage](collections.md#how-far-a-catalogue-overstates). |

Each is a whole percentage. The floor is **not** required to sit below 100 nor the ceiling above it:
buying only well under what a lot is worth is a trading style, and the app has no business calling
it a mistake.

#### Why "percent of catalogue" is not one of these

The obvious fourth setting — *stamps in my areas fetch about 40% of Michel* — is deliberately absent.
That figure is not a preference, it is a measurement, and it is not one number: it moves with the
area, the period and the condition. A 1940s Polish issue and a modern Western European one realize
nothing like the same share of their catalogue value, so a single percentage typed in once would be
a market opinion that is wrong nearly everywhere.

Instead it is **learned from the results you record**. Every closed lot whose contents you described
is a hammer price beside a catalogue value, and their ratio is filed by area, condition, period and
**catalogue**. A recommendation uses the most specific group that holds at least three of them, and
says which group it used and how many results are behind it — *"55% — Polska Ludowa, mint never
hinged, 1945–1949, from 6 results"* is something you can argue with; *"55%"* is not. The groups, most
specific first:

1. the stamp's area, its condition, and issues within two years of it;
2. the area and the condition;
3. the area;
4. **the catalogue** the stamp is valued in — every result valued in *Michel / Online*, whatever its
   area (*"Michel / Online results"*). Catalogues overstate by very different amounts — Michel ten
   times the realised price is nothing unusual, Fischer more like two to five — so their results are
   kept apart before they are ever mixed;
5. **your manual percentage** for that catalogue, if you have set one ([Settings →
   Catalogs](collections.md#how-far-a-catalogue-overstates)) — your own estimate, named as such:
   *"Michel / Online — your percentage"*;
6. every result in the collection;
7. the **catalogue fallback** percentage above.

The manual percentage comes **before** the whole collection on purpose: the collection's results mix
every catalogue, which is exactly the blur the catalogue group exists to avoid, and three results
from Fischer should not silence what you said about Michel.

The **catalogue fallback** above is what fills the gap for a catalogue with no manual percentage, and
100% is chosen so it changes nothing: before anything has been learned, a catalogue-anchored
recommendation is exactly the catalogue value *Bid catalogue value* already places. It stops being
consulted as soon as there is evidence.

There is no setting for a learned percentage, and there is deliberately no way to override it: you
would be tuning against evidence the app is showing you on the same screen. A catalogue's manual
percentage is not an override either — it is only reached while that catalogue has too few results of
its own, and the catalogue's settings show the percentage its results say beside yours, so you can see
when the data has overtaken the guess. If a group's percentage
looks wrong, the answer is another recorded result — which is the strongest reason there is to file
the lots you merely **watched** as well as the ones you won.

Recorded results are also what a stamp's own **market value** is worked out from — open any stamp
or issue row's **⋮ → Show valuation**, or look at the **Market value** line on the holdings summary
bar. See [Market value](collections.md#market-value).

A realised price from an auction you did not take part in — one read on Philasearch, say — does not
need a lot of its own: record it as a **price observation** in the stamp's Valuation dialog. An exact
one counts in the market value and in the learned percentages above exactly as a result of yours
does, and it never appears on the watchlist, in exposure or among your purchases. See
[Price observations](collections.md#price-observations).

## What is not here yet

- Winning **part** of a lot, when a multi-stamp lot is split.
- Capturing a listing from anywhere but Allegro. Other marketplaces are still typed in by hand.
- Any automatic refreshing of bids. Capturing an Allegro listing again re-reads its price, but only
  when you ask it to — nothing polls a marketplace on your behalf.

A lot's **notes** field is a good place for anything the contents list has no room for — condition
doubts, what to check before bidding.
