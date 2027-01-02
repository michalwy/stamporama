# Offers

An **offer** is something you list on **one platform** — a marketplace such as Delcampe, Allegro,
or Colnect. The offer **owns what it lists**: you compose it from your inventory copies as one or
more **sets**. Nothing is shared between offers, so the *same* copy listed on two platforms is two
independent offers — each tracked, edited, and sold on its own.

**Offers** in the **Selling** section of the sidebar is the offer list itself, with the screens
that feed it indented underneath, in the order the work reaches them. Below it come **Sales**, and
then a **Marketplaces** group holding one screen per platform, named for the platform alone:

- **Offers** — the list itself, and the screen you spend the day on.
- **Lot builder** — where a job lot of a hundred copies is put together and turned into an offer.
  See [Building a bulk lot](#building-a-bulk-lot).
- **Series from singles** — the series you listed stamp by stamp that could now go out whole. See
  [Series from singles](#series-from-singles).
- **Listing** — the offers on their way to being posted: the ones still being prepared, priced in
  place and marked ready together, and the Ready ones, listed on their platform one after another.
  See [Listing](#listing--preparing-readying-and-posting-offers). Also reachable from the offer
  list's toolbar, which carries the platform filter across. It used to be two screens, **Prepare** and
  **Bulk listing**; their old addresses lead here.
- **Proposals** — the offers you prepare for one buyer each. See [Proposals](#proposals).
- **Marketplaces → Allegro** — the other end of the same job: what has sold there and is still
  waiting to be recorded here. The screen itself is headed *Sold on Allegro*. See the
  [Allegro guide](allegro.md#sold-on-allegro).
- **Marketplaces → Delcampe** — the same sitting on the marketplace next door, headed *On
  Delcampe*: what you currently have listed there. See the [Delcampe guide](delcampe.md).
- **Marketplaces → Facebook** — every post you have put up in your Facebook groups, an offer posted
  alone included, and the Facebook offers not yet in a post, headed *Facebook posts*. See the [Facebook guide](facebook.md#the-list-of-posts).

## Offer number and short link

Every offer gets a **number** when it is created — 1, 2, 3… within its collection, the same idea as
a copy's [internal number](inventory.md#internal-copy-number). It is never edited and never reused:
deleting offer 12 retires that number rather than handing it to the next listing, because the number
may already be written somewhere you cannot take it back from.

The number is printed on the offer's row in the [offers list](#filtering), in front of the platform,
the way a purchase or a sale row carries its own, and on the offer's own screen in front of its
title, in the same form — so a number a buyer quotes can be checked against the offer that is open.
That is where you read it off to type it into the [**Jump to…** box](quick-jump.md) as `o 42`, or
to build the short address below.

It gives an offer a **short address**:

```
https://your-instance/o/<collection>/42
```

which opens the offer's screen. It exists because addresses sometimes have to fit somewhere very
small — Colnect's private note allows a hundred characters and refuses anything longer outright,
where the full address is nearly seventy on its own. This is the shape the
[`{offerUrl}` template token](contacts.md) writes.

The full address of the offer's screen keeps working exactly as before; the short one is another way
in, not a replacement.

## Sets — what an offer is made of

A **set** is one whole sellable unit inside an offer. It holds one or more copies that **sell
together and never split apart**:

- a **single stamp** → a set with one copy,
- a **series / komplet** (several different stamps sold as one) → a set with several copies,
- a **quantity** of interchangeable duplicates → **several sets** (one per copy).

There is no "unit vs quantity" choice to make — every offer is simply "a listing with one or more
sets". A plain single-stamp offer is just the one-set case.

### How a set is named

A set you have not titled yourself is named after what it holds: the catalog numbers of its copies,
under the catalogue that leads in their area and **collapsed into ranges** — `Mi·RU-NW 15-19` rather
than `15 + 16 + 17 + 18 + 19`. Two catalogues in one set are kept apart (`Mi·RU-NW 15-16 / Fi·PL 3`),
so the name always says *which* catalogue it is quoting. A set of stamps no catalogue numbered reads
as their names instead. Rename any set from its card whenever the derived name is not what you want —
and clearing that name gives the derived one back.

### What a set is worth

Each set's card shows, at the **right edge of its header**, the **catalog value** of its copies and
what they **cost** you — the same pair as the [summary bar](#the-summary-bar), per set, because a set
is what a buyer actually takes and therefore what the asking price is judged against. Where the offer
prices in another currency, each figure is given twice, exactly as the asking price above it is: the
**offer's own currency first**, since that is what you are working in, with your base currency behind
`≈` beside it.

A figure reads `—` when nothing under it is priced or costed, and a `~` marks a total that leans on
an unknown-variant guess. Hover either one for the breakdown: how many copies are priced, unpriced,
not convertible to your base currency, or still waiting on an open purchase lot to close.

**Cost while a purchase lot is still open.** A copy whose lot is not closed yet has no settled cost,
but its **estimated** cost — the figure its purchase order and its own page show — is counted into
the set's cost here, so you can price the listing before you close the lot. Such a cost is shown
`~`, muted and italic, and its hover says how many copies are estimated and that the figure settles
when their lots are closed. A copy whose cost cannot be estimated (no catalog value, no exchange
rate, not delivered) is left out and named in the hover; with nothing known at all the cost stays
`—`. This applies to the offer's cost only: your holdings, the Overview and profit and loss keep
counting such copies as pending.

**Copies from an opening balance.** A copy brought in on an [opening balance](purchases.md) counts at
its **opening value** — the same figure a sale's profit or loss counts it at — so a price set against
it shows a profit or a loss. The cost is then labelled **cost incl. opening value**, because an opening
value was never money spent, and the hover says how many copies are counted that way. Your holdings,
money spent and the return on purchases still never count an opening value. A copy on an opening
balance stated **without** a value has no cost and is left out. A copy on an opening balance that is
**still open** counts at the estimate its own page shows, and the cost is then marked both ways — `~`
for the estimate and **incl. opening value** — since it is neither settled nor money spent.

**When a cost is missing, it says why.** The hover counts the copies left out: *with no cost
recorded* (they came from no purchase, or were dropped from one), *on an open purchase with no
estimate*, or *on the opening balance with no value* — and the copies you no longer hold, which add
nothing to a cost: *not delivered*, *damaged*, or *disposed*.

In the Sets header band — the strip holding the heading, the grouping and sorting controls, and the
**Add set** / **Collapse all** buttons — the same two figures are given for the **whole listing**:
the **total** across every set, and the **per set** average beside it. The total is what leaves the shelf if everything
sells; the average is what one buyer takes, and is the same figure the **Catalogue** row of the
[price table](#the-price-table) shows. An average divides only by the sets that actually carry a figure — an unpriced set is a
gap in your data, not a set worth nothing — and the hover says how many of your sets were counted.
The listing's cost is the sets' costs added up, estimates and opening values included, and is marked
the same way when any of them is.

## Creating and composing an offer

1. Click **New offer** and choose the **platform** — it comes pre-filled with the platform the list
   is currently filtered by, or, when no filter is set, the **last platform you created an offer on**
   (remembered per collection); change it freely. The **currency** comes from the platform — it
   is shown locked and applies to every offer and sale there. The first time you list or sell on a
   platform that has no currency yet, you pick one inline and it is saved to the platform. That's
   all you need — you usually don't know the asking price yet (it follows from the copies you add).
   The **listing type** says how this one is sold — **Quick buy** or **Auction**, pre-selected from
   the platform's own [default listing type](contacts.md) so a marketplace you only ever auction on
   needs no answer per listing. On an auction the price field is relabelled **Current price** and a
   required **Starting price** appears beside it (see
   [Auction or quick buy](#auction-or-quick-buy)); if the platform carries a
   [default starting price](contacts.md), that field starts filled in, so a house you always open at
   the same figure needs no price typed at all — and it **wins** over anything suggested by the goods
   themselves (a lot's suggested price, the copies' Estimated value), because an auction is opened
   deliberately below what the goods are worth, to attract bids. Those suggestions fill the starting
   price only when the platform states no opening figure of its own. On a **quick buy** the order is
   the other way round and unchanged: the goods decide the price. Every figure is editable on the
   offer either way.
   The **title** is under the platform. An offer created empty has no generated title yet, so the
   field starts blank: type one if you already know it, or leave it and the title is generated the
   moment the offer first lists something (see [Listing title](#listing-title)).
   The dialog also takes an optional **listing URL**, never pre-filled — it is always specific to the
   individual offer. There is **no status to choose**: **every new offer starts Preparing** (still
   being composed, not yet live), however it is made — here, from **Sell a new item**, **List on
   another platform**, quick offer mode, **Generate offers**, the Lot builder, a proposal's **New
   lots…** or a post's **New lot…**. It then goes through the same life every time: **Mark ready**,
   where its photos are made and everything that would stop it is checked, and then **Publish** /
   **Activate**, which stamps the **listing date** with today. A listing that is **already up** on
   another platform is recorded the same way — create it with its URL, mark it ready, publish it —
   and the date can be corrected afterwards from **Edit offer**. Creating the offer opens its detail
   screen.
2. On the detail screen, use **Add set** to pick copies from your inventory. The picker's filter
   box matches a copy by stamp name, issue name, **catalog number**, or its **location ref** — so
   with a piece in hand you can type the shelf reference it is filed under (e.g. `A234`) and add
   exactly that copy. **Your ticks survive the filter box, the area tree and the year facets** —
   search *Poland*, tick four, search *1950*, tick three, and all seven go in. The button says so
   when some of them are off screen: **Add as 7 sets (3 hidden by these filters)**. With everything
   ticked on screen it stays a plain **Add as 7 sets**. Tick **Not on any open offer** beside the
   filter box to see only the copies on no other open offer on any platform (this offer does not
   count) — the ones that never have to be closed somewhere else when they sell. It is remembered,
   and shared by every copy picker. The filter box finds what the **Copies** list finds for the
   same text and the same ticked catalogues, over every copy the picker offers; the picker shows at
   most the first 1,000 copies at a time, and when there are more a line above the list says so —
   type a search or pick an area to narrow it. When you pick more than one copy you choose how they
   go in:
   - **Each copy as its own set** — a quantity of interchangeable singles, and
   - **One set holding all of them** — a series sold together.
3. Repeat **Add set** to build up a quantity, or to add different sets to the same listing.
4. Once you know them, set the **asking price** and paste the **listing URL** **in place** on the
   offer's screen — the price in the **Pricing** panel, the URL on the header — click the value to edit it (Enter or click away saves, Escape reverts). The
   asking price accepts either a comma or a period as the decimal separator (`12,50` or `12.50`) — or
   a small sum such as `12,50*3`, worked out when you leave the field and shown with two decimal
   places, like every amount (`12,5` becomes `12.50`) — and
   opens with its current value **selected**, so typing a new one replaces it rather than running into
   it. Once a listing URL is set, its **Listing** link opens the listing when clicked; use the **✎**
   pencil beside it to change the URL. The listing URL stays editable in **every** state — including a
   **sold** or **withdrawn** offer — so you can keep the record straight after the fact. On a
   **Colnect** address the app also reads the listing's own sale code out of the URL and keeps it
   beside it, which is how it later recognises the listing a Colnect transaction is about. That code
   belongs to **one** offer: if you paste an address another offer is already recorded at, the save
   is refused and names that offer — one of the two has the wrong link on it. The
   **currency** is fixed by the platform and shown read-only, and the offer's **state** actions live
   in the header's **⋮** menu. When a **listing date** was recorded it shows as a **📅** chip on the
   detail header; to change it, use **Edit offer** (the header form) — where the listing date and URL
   are both editable. You rarely need to: moving an offer from **Ready** to **Active** stamps the
   listing date with **today** by itself (see below), since that is the moment it goes live.
5. Once the offer is assembled, **Mark ready** to move it from **Preparing** to **Ready** — fully
   prepared, waiting to be posted. When the listing is actually up on the platform, **Activate** it to
   move **Ready** → **Active**. A **quick-advance button** beside the offer's state chip — on both the
   list row and the detail header — does this in one click: it shows **✓ Mark ready** on a Preparing
   offer and **▲ Activate** on a Ready one, so you can walk an offer forward without opening the menu.
   It appears only for that unambiguous next step; once an offer is **Active** (where the next move —
   pause, withdraw, or sell — is a choice) the button steps aside and you use the **⋮** menu.
   Activating an offer that has **no listing URL yet** asks for one first — the platform hands the
   link back at exactly that moment, and it is the record that goes stale first if it is skipped. The
   prompt is the same one the [Listing screen's **Publish…**](#publishing) uses, and it stays **optional**:
   some platforms only mint the URL once the listing is approved, so leaving it blank is a normal
   answer and the header's own field takes it later. An offer that already carries a URL activates
   straight away. An offer
   needs at least one set **and an asking price** before it can be marked ready or activated — an
   unpriced offer shows *Set a price to…* beside its price, and the quick-advance button waits until
   you set one. It also needs its [listing photos](#generating-the-photos) **generated and current** —
   but when the photos are **all** that stands in the way (none generated yet, *Out of date*, a failed
   run, or a run still going), **Mark ready** does not refuse: it starts the generation itself, and
   the offer **turns Ready by itself once the photos are done**. Meanwhile the offer stays
   **Preparing** with a **Generating photos — Ready when done** chip in place of the button, on its
   row and on its own screen, and you can move on to the next one. If the run fails, or something
   else stands in the way once the photos are done (a price cleared in the meantime, say), the offer
   stays **Preparing** with a **Not marked ready** chip whose hover hint says why — nothing is marked
   Ready on a guess. Anything else that blocks it — a missing price, photos not yet checked for
   symbols to cover, a listing precondition — is refused at once, as before, and no photos are
   generated. An offer whose plan renders nothing at all (no collage configured and no
   attachments) is asked nothing about photos. **⚡ List via Assistant** beside it generates the
   photos too, before it opens the form — see [List via Assistant](#list-via-assistant). On the platform named as Colnect it also needs to pass the
   [listing preconditions](#what-the-assistant-cant-post) — every stamp matched, every condition
   mapped, the sets interchangeable — before it can be marked ready. On **every** platform, none of
   its texts may be [over the platform's cap](#how-long-the-text-may-be). For the same reason you cannot clear the price of an offer that is already **Ready**
   or **Active**; step it back to **Preparing** first. You can step a **Ready** offer back to
   **Preparing** at any time (from the **⋮** menu) to keep editing.
   On the platform named as **Allegro**, a Ready offer can skip all of this and be posted through
   Allegro's own API instead: **🛒 Publish to Allegro** in the header creates the listing — as a draft
   or live, your choice — and records its address and the activation for you. See
   [Publishing an offer](allegro.md#publishing-an-offer).
   On the platform named as **Delcampe**, an offer carries an **On Delcampe** card instead, naming
   the [listing profile](delcampe.md#on-an-offer) its upload row is built from — the shipping model,
   the renewal setting and the bid step it will state.
   On the platform named as **Facebook**, an offer — an auction or a quick buy — is in a group and
   carries a **Facebook** card: the post's text and photos to paste by hand. Its listing URL is the
   post's link, asked for by **Activate** as on any platform. Several offers in one group can be
   **posted together** as lots of one post, which then has a screen and a number of its own — each
   lot's row in the list says **Post #12 · lot 3**. See [Facebook](facebook.md#selling-in-a-group) and
   [A post with several lots](facebook.md#a-post-with-several-lots).

### The price table

The price has a panel of its own, **Pricing**, directly under the offer's header: the price table on
the left, and on the right, in tabs, what you weigh it against — on a Colnect offer, the
[Colnect market](#checking-the-colnect-market), and on any offer whose stamps were offered before,
[Earlier offers](#earlier-offers-of-the-same-stamps). The tab you pick is remembered in this browser, for
every offer. When the screen opens, a tab that has nothing to show yet (a Colnect market never read)
is opened only when no other tab has anything; clicking a tab always opens it, empty or not, so an
empty Colnect market shows its button to read the market. On an offer with no tab at all, the price
table runs across the whole panel.
On a narrow window the two columns stack, the price table first.

An offer's price sits in a small table with the figures you weigh it against. It has three columns —
the row's name, **Price** and **Profit over cost** — and every figure is **per set** (an offer's price
is for the one set a buyer takes) and in the **offer's currency**. Only two rows carry a short note
in brackets after their name — Estimated and Cost; hover any name for the rest.

- **Minimum** — the platform's [minimum price](contacts.md): the lowest figure that platform is worth
  listing on once its fees are paid. The row is **always there**: on a platform with no minimum set
  it reads *—*.
- **Catalogue** — the copies' **catalogue value**, averaged over the sets that have one. Its hover
  names the catalogue it was read in (or lists them, when the copies come from several) and any sets
  with no catalogue value.
- **Estimated** `suggested` **(58% of catalogue)** — **Estimated value**: the catalogue value
  corrected by how far that catalogue runs above what stamps actually fetch — the realisation ratio
  learned from your recorded auction results, or the catalogue's own
  [manual percentage](collections.md#how-far-a-catalogue-overstates) where nothing has been learned for
  it yet. This is the **suggested price**. The note gives only the share of the catalogue; its hover
  lists, a line each, that **share**, where it was **learned from** and how many **results** that is
  (*Second Republic*, *26*), and how many of your **sets** are counted when some are not. Below them it
  says what makes the figure weaker: that the percentage is **your own estimate**, or that it is the
  collection's fallback. When your copies were estimated from several groups of results, the share is
  their average and the hover says how many groups there are.
  The note turns to the warning colour when the share is one you stated rather than one learned.
  When it rests on the fallback percentage the note adds **fallback**, and on the Listing screen the
  Estimated figure itself is drawn in the warning colour: the stamps' catalogue has no results and no
  [manual percentage](collections.md#how-far-a-catalogue-overstates) (its own or its vendor's), and
  results from your other catalogues are never borrowed — set one to get a real estimate. The hover on
  Estimated is the same on the offer, on the Listing screen and in the listing kit.

  **A set counts only when every stamp in it has a catalogue value.** If one stamp of a set has none
  (no price in its condition, say), the set has **no** Estimated value — adding up only the stamps
  that have one would suggest a price for two stamps as though it were the whole set's. Such a set is
  left out of the average the way a set with no catalogue value at all is, and its hover says so.
  When no set of the offer is complete, the row reads *—* with the note **partial: 0.07 for 2 of 3
  stamps**, in the warning colour: what the stamps that have a value come to, and how many of them
  that is. It is not a price and cannot be clicked; fill in the missing catalogue values and Estimated
  appears. On the Listing screen the Estimated column shows the same figure in the warning colour,
  with *2 of 3 stamps* under it.

  The **New offer** form made from copies on the Copies list starts its price from the same figure,
  for one set: copies going in as **one set** are suggested at the **sum** of their Estimated values
  — a three-value series at the three added together — and copies going in **one set each** at
  **one piece's**, when they all share it. A copy with no Estimated value leaves the price blank, and
  the line under the price says how many copies have none; so does one set each of copies whose
  estimates differ. See [What is going into the new offer](inventory.md#what-is-going-into-the-new-offer).
- **Market** — what recorded results paid for copies like these; its hover says how many copies they
  cover. The row is **always there**: with nothing recorded it reads *—*, and its hover says there
  are no recorded results (or that none can be converted into the offer's currency).
- **Market trend (+14%/yr)** — drawn under Market only when a stamp's prices have a **trend**: the
  same recorded results, each brought to today's money by how fast the stamp's prices have been
  moving, the way a [recommended bid](auctions.md) is. For a stamp whose price keeps rising, Market is
  behind today's market and Market trend is above it; for one getting cheaper, below. The note gives
  the yearly rate — *borrowed* when the stamp has too few results of its own and the trend is that of
  stamps like it (same area, condition and period), *capped* when it was held at ±30% a year, or a
  range when your copies trend differently. Its hover says each trend and how many results it rests
  on. A copy with results but no trend counts at its median. It is **not** a suggestion — Estimated
  is — and Market itself is unchanged: it stays the median, on this table and everywhere else.
- **Last sale · this platform** and **Last sale · any platform** — what exactly these stamps, in the
  same condition, last **sold** for: on this offer's platform, and on any platform. It is what the
  sale recorded, not the price the earlier offer was listed at. The note gives the earlier offer's
  number and the day it sold — *#412, 2026-10-03* — and on the *any platform* row the platform too,
  since prices differ a lot between platforms. Both rows are **always there**: with no such sale a row
  reads *—* and its hover says why. Like Market, they are figures, not suggestions. Every earlier offer
  of the stamps, sold or not, is on the [Earlier offers](#earlier-offers-of-the-same-stamps) tab.
- **Cost** — what the copies cost you, marked **(estimate)** while their purchase lot is still open and
  **(incl. opening value)** when copies from an opening balance count at their opening value. The row
  is **always there**: with no cost known it reads *—*, and its note always says why — *3 copies with
  no cost recorded*, *2 on open purchases with no estimate*, *1 on the opening balance with no value*;
  *1 copy not delivered*, *1 copy damaged* or *1 copy disposed* for copies you no longer hold;
  *no rate from PLN to EUR* when the cost cannot be converted into the offer's currency; or *no
  copies* when the offer has none. Where only some copies are missing, the hover names them.
- **Your price** — the offer's own price, last, with the base-currency equivalent in brackets
  (*≈ 0.22 PLN*) when the offer's currency differs from your collection's. It reads as plain text;
  **click it** to type a new one. On an auction this row is the **Current price** — where the
  bidding stands. A price you type, or click below, shows as soon as you leave the field, as on
  Prepare; what follows from it — the ready check, the warnings, the platform card — catches up a
  moment later. If the save fails, the old price comes back and the error says why.

**Profit over cost** is one figure with its percentage — *−0.02 (−29%)* — green when it is a profit
and in the warning colour when it is a loss. A figure that does not exist is left out rather than
shown as 0.00 (Minimum, Market, the two Last sale rows and Cost excepted), and so is every profit when the cost is unknown. Cost
has no profit of its own — over itself it is always nothing.

**Your price vs** compares your price with every other row, in the same form: *+0.14 (+280%)* when
your price of 0.19 is above a Minimum of 0.05, *−0.95 (−83%)* when it is below a Catalogue of 1.14 —
the percentage is a share of that row's price. It is green where your price is above and in the
warning colour where it is below; a row with no price reads *—*, and the Your price row itself has
nothing there. On an auction the column is **Current price vs**, comparing where the bidding stands.
Until the offer has a price the column is empty.

**The price scale** under the table draws the same figures along one line, from 0 on the left to the
highest of them on the right: a labelled tick for each price that is known — **Min**, **Cost**,
**Est.**, **Cat.**, **Market**, **Market trend**, **Last sale**, **Last sale (any)** — and a marker for your price, so you see at a glance
where it sits among them. Where ticks sit close together their labels alternate above and below the
line; hover a label for its figure.

The line is **coloured in zones**, so you see at a glance which one your price falls in:

- **red** below both Minimum and Cost;
- **coral** between Minimum and Cost, whichever is lower — under the platform's minimum, or at a loss;
- **pale teal** from Cost to Estimated — a price that pays, nothing wrong;
- **green** from Estimated to Catalogue;
- **blue** above Catalogue.

A zone whose price is not known is left out and its neighbour runs on to the next price: with no
Estimated, pale teal runs from Cost to Catalogue; with no Cost, red ends at Minimum. Where Estimated is
above Catalogue there is no green. Market, Market trend and the Last sale rows are ticks only. When Catalogue is the
highest price, the line runs a little past it so the blue zone shows. A short legend under the line
names the zones drawn on it.
With no price yet the scale shows the ticks without the marker. The column and the scale follow your
price as soon as you leave its field.

**Click a price to use it.** Minimum, Catalogue, Estimated, Market, Market trend, the Last sale rows and Cost are drawn as links, and
hovering
one says *Use as the offer's price*: clicking sets the asking price on a quick buy, and the
**starting** price on an auction (*Use as the offer's starting price*), since that is the figure you
state while the current price is wherever the bidding has got to (see
[below](#auction-or-quick-buy)). Clicking Cost prices the set at exactly what it cost you. A figure
that already is your price is shown plain, so is a cost of 0.00, and on a sold or withdrawn offer none
of the figures are links.

On an auction that has no starting price yet, and on a platform with a
[default starting price](contacts.md), the platform's own opening figure sits under the price table as
**platform default**, and its **Use** fills the starting price with it. It is offered only while the
starting price is empty: the default already filled that field when the offer was created, so once
it holds a figure — the default's or your own — there is nothing left for it to answer.
Nothing is ever refused for being under it.

When the offer's currency differs from your collection's base currency, the asking price also shows
a base-currency equivalent (**≈ 200 PLN**) — on the offer list, and in brackets on the price table's
**Your price** row — converted at the **current** exchange rate, so you can compare offers across
platforms at a glance.

Only copies that are **For sale**, **delivered**, **unsold**, and **not already in this offer**
can be added. To list the same package on another marketplace, just create a second offer and
compose it the same way.

You can also add copies to an existing offer straight from the [Inventory](inventory.md) list — the
copy's **⋮** menu carries an **Add to offer** action, and the row checkboxes send a whole
[selection](inventory.md#adding-several-copies-to-an-offer-at-once) in one step. Its picker lists
your offers (with state filters and search), and you choose where the copies land: as a **new set**,
or dropped into an **existing set** to build a series. With several picked, an **Add as** control
chooses between one set each and one set holding all — the same choice **Add set** offers here.

For a stock of duplicates there is a faster route still: turn on
[**Group duplicates**](inventory.md#grouping-duplicates) on the Copies list and tick the **checkbox
in front of a group row** — one click ticks the whole stack, and **Add as → N sets** makes it one offer
with one single-copy set per copy, which is the quantity listing platforms like Colnect expect. Turn
on **Split by condition** in the same dropdown first, so that each stack is one condition: Colnect
takes one quantity offer per stamp and condition.

Going the other way, the same **⋮** menu has **View offers** — a read-only popup of every offer
that already references that copy, across all platforms and states. The **Stamps** and **Issues**
lists carry it too, scoped to a stamp or to a whole issue. See
[Inventory](inventory.md#seeing-which-offers-something-is-in).

## Sell a new item — from nothing to a live offer

When you have a stamp in hand that isn't in Stamporama yet, **Sell a new item** (next to **New
offer**) walks the whole way in one flow — no need to create the Issue, stamp, and inventory copy
on separate screens first:

1. **Describe the item.** The add-copy form opens with its stamp picker; if the Issue or stamp
   doesn't exist yet, create it **inline** from the picker without leaving the flow. The copy starts
   **For sale** and **delivered** so it's ready to list — adjust anything as you go.
2. **List it.** On save, the same offer picker as **Add to offer** opens, seeded with the copy you
   just created: start a **new offer** (its **platform** pre-filled from the current filter or the
   last platform you used, and its asking price pre-filled from the copy's Estimated value) or drop
   the copy into an **existing** offer. A new offer starts **Preparing**, as every new offer does:
   **Mark ready** and **Publish** take it the rest of the way.

If you stop after step 1, nothing is lost — the copy is a normal inventory item, and Stamporama says
so and offers to list it now or later. Steps you don't need are effortless: if the stamp already
exists, pick it in the first step and move straight on.

The offer's sets render like a [purchase order](purchases.md): each set is a **collapsible card**
showing its copies as full inventory rows. Cards start **collapsed** — a listing is read by its
sets first, and what is inside one is a second question — so use a card's **caret** or the header
band's **Expand all** to open them. A set you add while the screen is open opens by itself.
Group by **Set** or **Location**, optionally sub-group
by **Issue**, and **sort** the copies — handy for pulling pieces off the shelf as you list them.
Each copy row has a quick **+ catalog value** link (click the value to edit it) so you can fill in
missing catalog prices without leaving the offer — which also feeds the price table. Each row's
**⋮** menu gathers what you reach for next while writing the listing:

- **Open stamp page** and **Open issue page** — real links, so Cmd/Ctrl-click or the middle button
  opens them in a new tab and the offer stays where it is. A piece carrying several stamps lists
  **Open stamp page** once per stamp, each named by its catalogue number; a stamp filed in more than
  one issue lists **Open issue page** once per issue, each named. A stamp filed in no issue keeps the
  entry greyed out, saying so. The copy's own page is a click on the row.
- **Edit copy** — the same copy editor the Copies list and the copy's own page open (condition,
  certificate, format, photos…), and saving it does to this offer exactly what it would from there;
  the rows and the generated texts re-read afterwards.
- **Edit stamp** — the stamp editor, for when the listing text turns up a wrong catalog number or a
  missing name.

Hovering a row keeps two of these as small icons: the copy's page and **Edit stamp**. The
**Only** filters — **Unpriced**, **No photo**, and **Unknown variant** — narrow the view to copies
that still need a catalog value, a photo, or their variant identified, so you can clear them before
listing.

### Ordering sets and copies

An offer has a **canonical order**: which set a buyer reads first, and in what order the copies
inside a set appear. It is what the generated listing texts follow, and what future offer photos
will follow too, so it is worth getting right.

- **Sets** are ordered by hand. Grab a set by its **header** — the bar with the **⠿** mark, the set
  name and the copy count — and drag; the whole card comes with you, while the copies below stay
  free. Drop anywhere in the list: the card you are dragging dims, and a coloured **line appears in
  the gap** it will land in, so you never have to aim at a thin strip. The new order saves straight
  away. New sets are added at the end.
- **Copies inside a set** start in **catalog order** — no work needed, they simply come out in the
  order their catalog numbers suggest. Drag a whole copy row to correct it, with the same line
  marking where it lands; from then on that set keeps the order you gave it, and a copy you add
  later joins at the end. A copy only ever moves within its own set — moving it between sets is
  adding and removing, not reordering.
- To go back, use **Reset to catalog order** in the set's **⋮** menu. It only appears on a set you
  actually reordered.

The **Sort copies** dropdown starts on **Set order**, which is this canonical order. Choosing any
other key (Catalog, Location ref, …) is a temporary way of looking at the copies — it changes
nothing that is stored, and dragging is switched off until you go back to **Set order**. Dragging is
also off while an **Only** filter is hiding rows, while copies are sub-grouped by **Issue**, and on
sold or withdrawn offers, which are read-only.

## Listing title

Every offer has its own **title** — shown large on the detail header and as the offer's name in the
list. It starts from the copies you list: with no template configured on the platform it is the plain
catalog/copy label (the same label the set cards use); when the platform has a **listing title
template** (see [Contacts](platforms.md#listing-templates)) the title is generated from that template
instead — e.g. `Mi 12 Mercury 1850 MNH` — as soon as you compose the offer. Starting an offer empty
and adding lots afterwards works the same way: the title is generated the moment the offer first
lists something, so it is there for copying and for the
[Listing screen's kit](#the-posting-kit) too, not only on the detail header.

You can also give the title **as you create the offer**: the **New offer** form has a **Title**
field. Created from copies, it already holds the title the platform's template generates for them,
and keeps up while you change the platform or take a copy out — until you type in it. Left untouched,
the offer gets that generated title and keeps following its copies; typed over, your wording is the
title, exactly as if you had edited it on the offer's screen. Clearing the field creates the offer
with no title of its own — the derived label stands in, as when you clear it on the offer's screen —
and the form never quietly puts the generated one back.

The title is yours to change:

- **Copy it** — the **⧉** button beside the title puts it on the clipboard, ready to paste into the
  platform's own listing form; the icon turns into a **✓** for a moment to confirm. It copies the
  title that is actually stored, so on an offer still showing its derived label there is nothing to
  copy and the button stays greyed out — generate or type a title first.
- **Edit it** — click the **✎** pencil beside the title on the detail header, type a new one, and
  press Enter (Escape reverts). Editing starts from the title you can see, the derived label
  included, so you amend it rather than retype it; leaving it untouched changes nothing. Clearing it
  falls back to the derived label. The title stays editable in every state, including sold and
  withdrawn, so you can keep the record straight.
- **Regenerate it** — the header's **⋮** menu has **Regenerate title**, which rebuilds it from the
  current title template — this listing's own if it has one, the platform's otherwise — over
  whatever the offer lists now. Use it after changing the template, or to bring a title you edited by
  hand back under it (see
  [Generated texts follow the composition](#generated-texts-follow-the-composition)). Regenerating
  overwrites a title you edited by hand. With **no title template at all** — neither this listing's
  nor the platform's — there is nothing to rebuild from, so the entry is there but greyed out, with
  a line under it saying so; set a title template on the platform first. It is greyed
  rather than missing on purpose: the title is the one text with no **↻** of its own beside it, so
  this entry is the only place on the screen that can explain itself.
- **Regenerate it in another language** — once your platforms list in more than one
  [language](platforms.md#listing-language), the same menu also offers **Regenerate title in …** for
  each of the others, and the same for the description and private note where the platform has a
  template for them. It is a one-off: the text is rebuilt using the text you entered for that
  language, and nothing about the choice is remembered — the platform keeps its own listing language
  for everything generated later.

The **sets** inside an offer are titled the same way: with a template configured, each set is
pre-filled from it when you add it; otherwise a set reads as its copies. You can rename any set from
its card.

## Listing text: description and private note

Under the header sits **Listing text** — the offer's long **description**, and a **private note** only
you ever see (some platforms let you attach one to a listing for your own reference; it is never shown
to a buyer). Both are generated when the offer is created, from the platform's
[description and private-note templates](platforms.md#description-and-private-note), and both are
optional: a platform with no template for a field generates nothing, and while both are empty the
whole section collapses to a single **+ Add listing text** row.

Each field carries its own three controls:

- **⧉** copies the field to the clipboard — the routine act here, since these texts exist to be
  pasted into the platform's listing form. The icon flashes **✓** on success; it is greyed out while
  the field is empty. On a description that is not plain text it copies the **formatted** version and
  grows a **caret** for the choice (see below).
- **✎** opens it for editing — a plain text box, so line breaks are yours to place. **⌘/Ctrl + Enter**
  saves, **Esc** cancels, and saving an empty box clears the field. Editable in every state, like the
  title.
- **↻ Regenerate** rebuilds *that field only* from the current template over whatever the offer
  lists now, overwriting what is there — a hand-written title is never touched by regenerating the
  description. That is the offer's **own** template where it carries one, which a
  [bulk lot](#naming-the-listing) does, and the platform's otherwise. It is greyed out only when
  there is no template either way — so a lot worded with its own template regenerates even on a
  platform that configures none.

### Faults in the description

A copy's [faults](faults.md) reach the description through the platform's template: `{faults}` names
them and `{#faultyCopy}…{/faultyCopy}` lists them copy by copy, skipping the sound ones (see
[Telling a buyer about faults](platforms.md#telling-a-buyer-about-faults)). They are written in the
platform's language, each from the fault's own translation, and a fault with no translation into it
is written in your own language and listed as a missing translation, which you can fill in place.
The title never names them.

Faults are read when the text is generated — when the offer is created and whenever its composition
changes. Change a copy's faults afterwards and press **↻ Regenerate** on the description to bring it
up to date.

### How long the text may be

Some platforms cap these texts hard — Colnect, for instance, takes 100 characters for the description
and 100 for the private note. Record the cap once on the platform
([Listing text limits](platforms.md#listing-text-limits)) and a **character counter** appears beside
that field's label: `72 / 100`, counting up as you type. Past the limit it turns amber and says by how
much — `104 / 100 · over by 4`.

Nothing is ever **cut**: no text is truncated or shortened for you. The text is yours, and a listing
shortened to fit is one nobody proofread.

An over-long text does stop the offer being marked **Ready**. The button greys out and says which
text is over and by how much, the same way a missing catalogue match or a missing photo does — the
platform will refuse the text whoever types it, and on a platform whose listings are created from an
uploaded file ([Delcampe](delcampe.md)) it refuses the *whole batch* once it is assembled, which is
far too late to find out. Shorten the text and the button comes back.

If a cap is tightened after offers were already marked Ready, those offers are not moved. They are
reported on the [Listing screen](#listing--preparing-readying-and-posting-offers), whose row says the same thing, and the
Delcampe export refuses them by name.

It counts the **stored** text — the source, which is what **⧉** puts on your clipboard — so an HTML or
Markdown description is counted with its tags, exactly as the platform's field will hold it. While the
field is open for editing it counts what is in the box, so you can watch the number come down as you
cut. A platform that states no limit shows no counter at all.

### Generated texts follow the composition

The title, description and private note are **kept in step with what the offer lists**. Add a set,
remove one, add copies to one, rename a set or reorder any of it, and every one of those texts is
re-generated from the platform's template — so a title that says one stamp can never sit above a
listing holding two.

That stops the moment you write a field yourself. A field you edit is marked **edited** beside its
label, and from then on it is yours: composition changes leave it exactly as written, while the
fields beside it carry on updating. Two things hand a field back to the template:

- **↻ Regenerate** on that field (or **Regenerate title** in the header's ⋮ menu) — it rewrites the
  field *and* re-subscribes it, so it follows the composition again;
- **clearing** the field — an empty field has no wording to protect, so it starts filling itself in
  again from the next change onwards.

A field with no template — neither the offer's own nor the platform's — is never touched either
way, and a text that was already written when this behaviour arrived is treated as hand-written:
press ↻ once on any field you would rather have kept up to date automatically.

### Description format

The description carries a **format** — plain text, HTML or Markdown — copied from the platform when
the offer was created (see [Description format](platforms.md#description-format)). The selector at the
left of the description's own row of buttons changes it for **this listing alone**: use it for the
offer that turns out to be an exception, not to reconfigure the platform.

With HTML or Markdown chosen:

- the description is shown **rendered**, the way the platform will show it, and a **Source** button
  switches to what is actually stored (shown in a monospace font). Editing always edits the source —
  the box is the plain text box it has always been.
- **⧉** copies the **formatted** description: the rendered version goes onto the clipboard as rich
  text, so a platform's rich-text editor keeps the formatting when you paste. The **caret** beside it
  offers the choice explicitly — **Copy formatted**, or **Copy source** for a field that wants the
  raw tags (or the Markdown) typed in.

Plain text keeps a single **⧉** and no switches: there is nothing to render and only one thing to
copy. The private note has no format either way.

> Copying rich text needs `navigator.clipboard`, which browsers only expose over HTTPS (or on
> `localhost`). On a plain-HTTP instance the button reports a **✕** — reach the app over HTTPS, or use
> **Source** and copy the text by hand.

### Title preview when adding a set

The **Add set** dialog shows a **Title preview** of the title the copies you have ticked will be
given, so you see the result before the set exists. With several copies ticked it previews the
**one set** title; adding them as separate sets titles each one from its own copy.

Beside the preview — and only once your platforms list in more than one language — is a **Language**
selector, pre-set to the platform's own listing language. Switching it re-renders the preview and
titles the sets you are adding in that language. Like regenerating, it applies to this one add only.

Where you have not entered text for the chosen language, the title still generates from your default
text — those words are marked with a dotted underline and listed beneath the preview, so you can see
what is missing without being blocked.

### Filling a missing translation without leaving the dialog

You do not have to go hunting through Settings and the stamp and issue screens to fix those gaps.
Under the preview, **Missing … translations** lists each one — what it is (Stamp, Condition, Area, …),
the default text that was used, and a box for the language you are titling in. Type the translation
and press Enter (or click away) and it is saved **straight away**, on its own:

- It is saved on the stamp, issue, condition, certificate status or area itself — the same text the
  entity's own 🌐 button edits — so it applies everywhere that entity is used from now on, in this
  offer and every future one.
- It is **not** part of the offer: cancelling the Add set dialog keeps the translation you typed.
- The preview re-renders as soon as it saves, and the gap leaves the list.

You can also click a dotted-underlined word in the preview itself, or a name in the *default language
used* line under it (*Netherlands → Polish*), to edit just that one, in a small popover. Clearing a
box again removes the translation and the default text comes back.

With [AI suggestions](ai-suggestions.md#suggesting-translations) set up, each empty box has a
**✦ Suggest** button, and the panel a **✦ Suggest all**: the AI's translation is put into the box,
marked *✦ suggested*, and **not saved** until you save it — Enter or clicking away in that box, as
for one you typed, or **Save N suggested** for all of them at once. Edit it first if it is not
quite right.

An **{area}** gap is filled on the area whose title name actually appears in your titles, which is
not always the copy's own area: with title names rolled up from a parent (see
[Area names in titles](platforms.md#area-names-in-titles)), the parent is the one that needs the
translation, and that is the row the panel writes to.

The same panel appears on the offer screen, under the listing text, for the translations missing
behind the offer's generated texts in the platform's own language. Saving one there does **not**
rewrite texts you already have — they may have been edited by hand — so use each field's **↻** when
you want the new wording.

## Photo settings

Every offer carries its **own** photo configuration, seeded from its platform when the offer is
created and edited afterwards from the **⚙** button in the [Photos](#generating-the-photos) card's
button row — beside **Generate**, where its effect is.

The dialog opens with a one-line reminder of what the platform accepts (how many photos, file
size, longest edge). Those are the platform's limits, not the offer's — change them on the
[platform](platforms.md#offer-photos). Below that sit the settings that belong to this
listing, in two columns — what is photographed and how each stamp is labelled on the left, how the
photos are gathered into collages on the right. Each field's hint is kept to one short line; hover
the **ⓘ** beside a field for the rest:

- **Sides to photograph** — *Front only*, *Back only*, *Front and back*, or *Front and back,
  paired*. The last two photograph the same scans and arrange them differently; see
  [paired front and back](#paired-front-and-back).
- **Single photos while the platform's limit allows** — whether single-stamp sets are photographed
  one per image while the listing has slots for them, with only the leftovers collaged, or always
  collaged. On by default, seeded from the platform. Multi-copy sets are one collage each either
  way. See [single photos and the limit](#single-photos-and-the-limit).
- **Group series on their own photos** — whether a set's copies are grouped by series, each series
  on photos of its own, with the rest after them. Off by default, seeded from the platform. Ticked,
  a **Series template** picker appears beside it: pick one of your
  [collage templates](collections.md#collage-templates) and the series photos are laid out with its
  numbers, while everything else keeps the collage below; with none picked (or after **Clear**) the
  series use the collage below too. The series template's **Front and back in one cell** is not
  read — which sides are photographed is one answer for the whole listing. See
  [series in a lot](#series-in-a-lot).
- **Tile label (left)** and **Tile label (right)** — two `{token}` templates written under each
  stamp, one flush left and one flush right at the same size. Each is resolved **per stamp**, so
  `{ref}` writes that copy's own location ref (`A234`) under it and a buyer asking for "the one
  labelled A234" names exactly one copy; put something descriptive like `{catalog}` on the other
  side. Fill only one and it is centred instead. A copy with nothing to write for a side — no ref,
  say — simply leaves that side blank, and both blank leaves the stamp unlabelled. The text is drawn
  at the size the **Label strip** below sets and at no other: a long label is cut with an
  ellipsis rather than shrunk. If yours come out cut, lower the strip percentage or write shorter
  templates.
- **Collage** — **Grid**, **Shape** (automatic grid only), **Rows**, **Columns**, **Gap** (% of
  the stamp), **Label strip** (% of the image) and **Background**. **Grid** says how the two numbers are read: a **fixed grid** fills every row to the
  column count, while **automatic** treats them as **Max rows** / **Max columns** and arranges each
  image from the stamps it actually holds — four stamps 2 × 2, five as 3 + 2 — so one setting suits a
  listing of any size. It reads their **sizes**, not just how many there are: a souvenir sheet among
  small definitives, or a page of wide detail crops, gets the arrangement that leaves the least space
  empty rather than the one a stamp-counting rule would pick. It also aims at the overall **Shape**
  you pick beside it: **Landscape** (4:3 to 16:9, the default — how a finished image is looked at on
  a monitor and as most listing thumbnails), **Portrait** (3:4 to 9:16 — a Facebook feed shows
  upright images larger) or **Square** (5:4 to 4:5). Every shape inside the range counts as equally
  good, and an arrangement outside it is only chosen when the stamps or the row and column limits
  leave nothing inside worth having. The shape comes with the rest of a template's numbers when you
  **Copy from template** and can be changed for this listing alone; offers prepared before the
  setting existed are on **Landscape**, so their photos do not change until you pick another. A
  fixed grid has no shape to aim at, so the setting is hidden there. Both
  percentages are shares rather than pixels, so one setting reads the same whatever resolution you
  scan at: the gap is a share of the stamp's height, the label strip a share of the finished image
  (in tenths of a percent — 1–2% is the usual range),
  which is what makes captions come out the same size on every photo of the listing — the eight-stamp
  collage, the single stamp and the close-up alike (see
  [collage templates](collections.md#collage-templates)). Use **Copy from
  template** to fill them from one of your
  [collage templates](collections.md#collage-templates), then adjust the numbers for this listing if
  you like; the offer does not follow the template afterwards. Copying a template also sets **Sides
  to photograph** above to match its **Front and back in one cell**, both ways — an unpaired
  template turns a paired listing back into plain *Front and back*, since picking it is a choice you
  just made. (The platform's seeding at creation only ever pairs, never unpairs.) **Clear** empties
  them, leaving the offer with no collage.

Rows × columns is a maximum, not a frame in either grid: fewer stamps simply make a smaller image.

**Cover symbols** at the top says whether symbols are covered on this listing's photos. The first
choice, named after the platform (*As Facebook (covered)*), follows the platform's own setting and
keeps following it; *Covered on this offer*
and *Not covered on this offer* override it either way. See [covering symbols](#covering-symbols).

Changing any of these puts images you have already generated **out of date**, so the dialog's footer
carries **Regenerate photos after saving**, ticked by default — saving then queues the run for you
and the Save button reads **Save & regenerate**. Untick it when the settings should change but the
files should not: the stored images stay exactly as they are, flagged *Out of date*, until you press
**Regenerate** yourself. Nothing is regenerated when the settings leave the offer with no collage to
render.

Because these values live on the offer, changing a platform's defaults — or editing a collage
template — never alters an offer you have already prepared. That matters most for the tile labels: a
buyer referring to a label on an image you have already uploaded keeps getting the same label.

## Generating the photos

Under the listing texts, the **Photos** card turns the offer's copies into the images you upload to the
platform. Press **Generate** and the work happens **in the background** — you can leave the screen,
and the card shows the run's state on its own (*Queued*, *Rendering 2/4*, *Ready*, or *Failed* with
the reason). Pressing Generate while a run is already going does nothing; it will not render twice.

The card starts **open** while the offer is **Preparing**, since that is when the images are what you
are working on, and **collapsed** from **Ready** onward — click its heading either way. It remembers
the two separately, so collapsing it on a live listing does not shut it on the one you are building
next. Generate, Download all and the **⚙**
[photo settings](#photo-settings) sit in the header and work either way, and anything you would want to notice while it is shut (the run's state,
*Out of date*, a side that could not be rendered) stays there as a chip.

What gets made follows the offer, not a choice you make here:

- Each **multi-copy set** becomes its own collage — a set is one thing being sold, so it is shown as
  one image.
- **Single-copy sets** go up **one stamp per photo while the platform's photo limit has room**, and
  only what is left over is collaged together. A collage exists to fit more stamps than the listing
  has slots for, so where there are slots to spare a stamp is better seen on its own: three
  one-stamp sets on a platform taking five photos are three photos, not one collage of three. See
  [single photos and the limit](#single-photos-and-the-limit) for how the split is worked out, and
  the setting that turns it off.
- A set holding more copies than the collage fits is split across consecutive images, so nothing is
  dropped silently.
- With *Front and back*, each group gives two images — but only if **every** copy in it has that
  scan. One missing back means no back image for that group, rather than one with a hole in it. The
  card says so out loud, naming the copies to scan — a set of eight quietly losing its back image
  over one missing reverse is easy to miss.
- With *Front and back, paired*, each group gives **one** image instead of two — see
  [paired front and back](#paired-front-and-back).
- Everything the plan lists is generated, including anything you
  [attached by hand](#attaching-your-own-images) and anything past the platform's photo limit — see
  [holding a photo back](#holding-a-photo-back) for what that limit does instead.

Generate is unavailable, with the reason on the card, when the offer has no collage numbers yet, or
when there is nothing to render — no copy with a scan for the chosen sides and no attachment either.
The collage numbers are needed even for a lone attachment: they decide the gap, the label strip and
the background every image is drawn with.

The images are **stored**, not made again on demand: what you download tomorrow is the same file you
uploaded to the platform today.

### Every stamp at the same scale

A collage keeps stamps in their true proportions: a stamp twice the size of its neighbour comes out
twice the size. For that it has to know what each photo's pixels measure, and a photo says so by
**what it was scanned with** — a [scanning profile](collections.md#scanning-profiles), or a resolution
typed for it. Tiles cut from a [card scan](purchases.md#working-through-the-tiles) carry their card's
profile already; a photo you added to a copy yourself is given one when you add it, or afterwards on
the copy's page — see [a photo's scale](inventory.md#a-photos-scale).

A photo that was **never given a scale** — a photo added before scales existed, say — is taken at
the collection's [default profile](collections.md#scanning-profiles), so it needs nothing either.

When **every** photo on a collage has a scale, the collage draws them all at one scale — the coarsest
of them, so no photo is enlarged — even when they came from different scanners, different resolutions,
or were made smaller for storage. When one photo on it is marked **No scale** (a phone picture), that
collage is drawn as before, by its pixels, and the Photos card says how many photos have no scale. A
photo alone on its image needs none. Giving a photo a scale, or another one — or changing the default
profile the photos never given one are taken at — marks the images it is on **Out of date**.

#### Giving photos a scale from the offer

The count on the Photos card — *2 photos have no scale* — is a link. It lists those photos, each with
its copy's number, its catalogue number, the side and a thumbnail, and a scale picker for each: a
[scanning profile](collections.md#scanning-profiles), **Another resolution…**, or the collection's
default. **All of them** at the top fills every row with one choice at once (**Give to all**), and you
can still change a single row before you **Save**. The scale is the **photo's**, so it holds in every
offer the photo is in, and on the copy's own page. The offer's images go **Out of date**, and the
confirmation offers **Regenerate** straight away. The same link is in the preview of a [one-off
collage](inventory.md#a-collage-of-copies-for-a-buyer), whose confirmation offers **Make it again**.

### Paired front and back

*Front and back, paired* shows every stamp from both sides **in one cell**: front and back beside
each other, under one label, in a single collage — instead of a page of fronts followed by a
separate page of backs.

What it changes:

- **One image per group, not two.** A group that costs two of the platform's photo slots under
  *Front and back* costs one here, so a listing with a tight photo limit fits more stamps.
- **The grid is untouched.** A 3 × 3 collage still holds nine stamps; each cell is simply twice as
  wide. On the automatic grid the arrangement follows from that — the same six stamps that go three
  across unpaired go two across when each cell carries a reverse.
- **One label per stamp**, written under the pair rather than under each scan, so a buyer asking for
  "the one marked A234" is pointed at one stamp and both its sides.
- The two scans of a cell sit closer together than two neighbouring stamps do — half the gap you set
  on the template — so a pair reads as one stamp seen from both sides.

Missing scans work differently here, and deliberately. The other modes are all-or-nothing: one
unscanned reverse costs the whole group its back image. A paired collage instead shows **whatever
each stamp has** — a copy scanned on one side only takes a narrower, single-scan cell in the same
image, and nothing is lost. The gap is visible in the picture itself, which is what the
all-or-nothing rule exists to guarantee elsewhere.

What is still reported is a copy with **no scan at all**: it takes no cell, so nothing in the image
says it was ever meant to be there. The Photos card names those copies, exactly as it names a side
it could not produce.

The mode can be set on the listing directly, or come from a [collage
template](collections.md#collage-templates) whose **Front and back in one cell** is ticked — picking
such a template, here or as a platform's default, turns a *Front and back* listing into a paired one
and leaves a one-sided listing alone.

### Single photos and the limit

How many of the offer's single-stamp sets get a photo to themselves follows from the **platform's
photo limit**, and the arithmetic is the whole plan's, not the stamps' alone: the collages your
multi-copy sets make and every [attachment](#attaching-your-own-images) you have added take their
slots first, and *Front and back* counts each side (*paired* counts one per group). Whatever is left is spent on single photos, and
the stamps that do not fit are collaged.

The tail eats a single slot at a time as it has to. Ten stamps on a platform taking five photos, with
a collage that holds six: four go up alone and the last six share one collage. The same ten with a
collage of four: three alone, and the remaining seven fill two collages — five images either way.

When the tail needs more than one collage, they run **smallest first**: the collage with the few
stamps left over comes before the full ones, so the photos grow from one stamp to the big "everything
else" collage at the end. In the example above the two collages hold three stamps and then four;
thirty-one stamps on five photos with a collage of twenty-four are three alone, a collage of four and
a last collage of twenty-four. The stamps keep their order across the collages.

Two things fall out of this:

- A platform that states **no photo limit** collages nothing: every single-stamp set is its own
  photo.
- The **first photo is a single stamp** whenever the offer has one to show. It is what a marketplace
  puts up as the listing's thumbnail, and one stamp says far more there than a grid of six. That one
  photo is taken even when the limit has no room for it — it simply pushes the last image
  [past the limit](#holding-a-photo-back), which your own order can still overrule.

A single-stamp set with **no photo** for the sides the listing shows is left out of the
arithmetic altogether, with this rule on or off: it takes no slot, sits in no collage, and the plan
is the one you would get without it. The Photos card still names it, so you can scan it. A copy
without a photo in a multi-stamp set keeps the all-or-nothing rule for missing scans: its set
loses that side's image rather than show the set with a stamp missing.

Turn **Single photos while the limit allows** off in the [photo settings](#photo-settings) and the
single-stamp sets are always collaged instead, as they were before this rule existed. It is
per-offer, so one listing can be arranged differently from the next.

### Series in a lot

A [bulk lot](#building-a-bulk-lot) is one set of a few dozen stamps — singles and series together,
sold as a whole. Photographed as one set, its stamps go onto the images in catalogue order, so a
series ends up scattered among the singles and across images, and a buyer cannot see it is there.
Tick **Group series on their own photos** in the [photo settings](#photo-settings) and the set's
photos know the series inside it:

- **A series is a checklist the set holds at least two stamps of.** Complete or not makes no
  difference: three stamps of a set of five are still shown together. Only **standard** checklists
  count; specialised ones (every colour of one stamp, say) never group. A stamp identified down to a
  variety counts for the stamp the checklist names, as it does when the lot builder looks for series.
- **Each series is a photo of its own**, with its stamps in the checklist's own order. It never
  shares an image with another series or with singles; a series too large for one image continues on
  the next, which again holds only that series. Series come in the order the set first reaches
  them.
- **The other stamps follow**, on images of their own, in catalogue order — exactly as the set's
  photos would have been without grouping. A stamp that is the only one of its checklist in the set
  is one of these.
- **A stamp on several checklists is drawn once**, in the series holding the most of the set's
  stamps.
- **Nothing is written on the photo for a series**: every stamp keeps its own tile label, as always,
  and no series name or separator is drawn. The image of its own is the grouping.
- The series photos use the **Series template**, the rest the collage below it — so the singles of a
  Facebook lot can stay on a 1×2 while a series gets a larger grid.

Only a set of several stamps is grouped; single-stamp sets are photographed as they always are. The
grouping is worked out each time the photos are generated, so a lot whose contents change — or a
checklist you edit — keeps its series together on the next **Regenerate**, and the card says the
stored photos are *Out of date* until then. Turn it off and the photos are generated exactly as
before.

### When the offer changes afterwards

Change the composition, reorder sets or copies, replace a scan, edit the photo settings, change a
copy's location ref (the labels are drawn into the images), add an attachment, or change the
platform's limits, and the card marks the stored images **Out of date**. (Reordering the plan and
holding a photo back do not: neither changes an image, so both are applied to the stored files as
they are.) Nothing happens to them:
they stay exactly as they are and keep being served, because they may already be live in a listing
whose buyers are looking at them. It is a reminder, not an action — press **Regenerate** when you are
ready to re-upload.

Regenerating replaces the whole set of images at once. If a run fails, the previous images are still
there.

On a **Preparing** offer, *Out of date* is more than a reminder: an offer cannot be marked **Ready**
while its images are stale, missing, still rendering or left by a failed run — Ready means the listing
is assembled, and images that no longer show what is being sold are not that. Pressing **Mark
ready** anyway regenerates them, and the offer turns Ready once they are done (see
[step 5](#creating-and-composing-an-offer) above). A listing already
**Ready** or live is never held back this way: it exists on the platform, and stepping it back to
**Preparing** is what lets you re-prepare it.

### When a set sells

A set that has gone leaves the plan by itself. That covers all three ways it happens: it sold through
this offer (a multi-set offer stays live for the sets it still has), a copy of it sold through
another listing, or a copy of it sits in an offer that is [in active
bidding](#in-active-bidding--auction-platforms). Whole sets leave, never single copies — a set sells
indivisibly, so a series missing one stamp is not something a buyer can have.

The card says which sets left and why, and marks the stored images **Out of date**: they still show
the sold set until you press **Regenerate**, because they may be live in a listing right now. A
regeneration rebuilds the collages from the sets that are still for sale and **keeps your
attachments** exactly as they are — they are yours, not something a rule could make again. Labels do
not change either: each one comes from its own copy, so a buyer quoting a label off an image you
already uploaded still lands on the right stamp.

The one attachment that does not stay is one showing a **copy from the set that went**. It leaves the
plan with its set, for the same reason the collage does: a photo of a stamp the buyer cannot get is
what the exclusion exists to prevent. A collage you built by hand loses only the tiles whose copies
went, and leaves the plan altogether if that empties it. This is not a deletion — attach the copy
again if it comes back, and a set held back only by [active
bidding](#in-active-bidding--auction-platforms) brings its attachments back with it when it frees up.
An attachment you uploaded yourself shows no copy at all, so nothing here touches it.

Afterwards the card keeps listing the sets that went — that is why the offer makes fewer collages
than it holds sets — but as a plain note rather than a warning: once the stored images no longer show
them, there is nothing left to do.

If every set in the offer has gone, there is nothing left to render and Generate says so.

### Attaching your own images

Not everything a listing needs comes out of the composition. Expand the card and press **+ Add
attachments** to put images of your own into the plan. There are two places to pick from:

- **Photos of copies** — pick any photos of copies in this offer: fronts, backs, or extras. Use them
  to show single details on their own — a perforation, a flaw, a cancel. Each gets the same label as
  that copy's tile in a collage, so a buyer quoting the label still lands on the right stamp. Pick as
  many as you like in one go; a ✓ marks each selected photo.
- **Upload images** — drop in any pictures, several at once if you like; three upload at a time, with
  their speed and the time left. They belong to the offer,
  not to a copy, so the parts of the label template that read inventory data come out empty; any
  plain text you wrote into the template still shows. Nothing goes up unlabelled either way: an
  attachment is rendered like every other image, with the same strip below it.

You can add a caption; it is shown in the plan to help you recognise the entry and is never drawn on
the image. With several picked at once, it applies to all of them.

#### Building a collage by hand

Normally each photo you pick becomes its own image. Tick **Combine everything picked into one
collage** and they become a single image instead — the grouping the automatic rules cannot make,
because those follow the offer's sets.

While it is ticked, the two tabs are one selection: a hand-built collage can mix a copy's scan with
a picture you are uploading. Choose how many **columns** to lay it out in; the number of rows follows
from that and the number of photos, and both are shown as you pick. The strip of numbered thumbnails
below is the order the tiles go in — copy photos in the order you picked them, then your uploads.
Everything else about the image — the gap, the background, the label strip — comes from this offer's
own collage settings, so a collage you built sits among the generated ones instead of standing out.

The result is one attachment: it takes one place in the plan, carries one caption, is removed in one
click, and a regeneration leaves it alone like every other attachment — bar any tile whose copy has
[left the offer](#when-a-set-sells). To change what it shows, remove it and build it again.

#### One photo per copy

When what you want is simply *a photo of every stamp, not just the collage*, use **+ One photo per
copy** beside **+ Add attachments**. It attaches each copy's **front** scan as an image of its own, in
set order, on top of whatever the collages already show.

It is the front scan or nothing: a back is the other side of a stamp the front already shows, and an
extra is a detail shot, so neither stands in as *the* photo of a copy. A copy with no front scan is
skipped and **named** on the card, so you know which ones to scan rather than finding out by counting
the plan. Sets that have [left the plan](#when-a-set-sells) are left out here too.

Press it again after adding copies and it only tops the plan up: a copy whose front scan is already
attached on its own is passed over, so nothing is doubled. (A scan used as a tile inside a collage you
built by hand does not count — that collage shows it beside others, which is what you are breaking out
of here.) Everything it adds is an ordinary attachment: drag it, caption it, remove it one by one.

Remove an attachment with the **✕** beside it in the plan; an image you uploaded is deleted with it,
a copy's own photo is left alone — including the uploads and the borrowed scans inside a collage you
built.

Adding or removing an attachment changes the **plan**, never the images already generated — the card
simply marks them out of date until you regenerate.

### Ordering the plan

The plan is the order your photos go up in, and it is yours to arrange. Drag any entry by its ⠿ grip
— a generated collage or an attachment alike — to put the whole sequence in the order you want. You
can drag from either list: the **Plan** and the **Stored files** show one and the same order, so a
drag in one is a drag in the other.

Reordering does **not** make anything out of date and never needs a regeneration. The images do not
change — only their order does — so the stored files are simply renumbered on the spot, which is also
what renames them (`2663-wegry-1950-01.jpg`, `2663-wegry-1950-02.jpg`…) and what the ZIP follows.

Your order survives the offer [changing underneath it](#when-the-offer-changes-afterwards). Add a set
and its new collage slots in where it naturally falls; a collage whose copies are gone simply drops
away, and everything else keeps the order you gave it.

The order is also a **priority** order — see the photo limit below.

### Holding a photo back

Two things can keep a generated image out of the upload without deleting it. Either way it is still
rendered, still stored, and still downloadable on its own; it just takes no upload number and is not
in the ZIP.

- **Do not publish** — press the 👁 on a collage in the plan to set it aside; press 🚫 to bring it
  back. This is how you drop a collage you do not want to list, since (unlike an attachment) there is
  nothing to remove. A held-back image also frees its slot under the platform's photo limit, so
  hiding one can bring another image back under it.
- **Over the limit** — if the platform caps how many photos a listing takes, everything past that
  count *in your order* is marked **Over limit**. It is still generated so you can look at it and
  change your mind: drag it higher in the plan and it swaps in, pushing whatever now sits past the
  cap out instead. Nothing is protected from the cap — not a front/back pair, not an attachment —
  because your order is what says which photos matter most.

Held-back rows are dimmed in both lists, and their downloads are named `…-unpublished-01.jpg` /
`…-over-limit-01.jpg` so a number never suggests a slot in the listing that the image does not have.

### Reviewing and downloading them

Expand the card and it shows two lists. **Plan** is what pressing Generate would produce right now,
in upload order, with your attachments in their places. **Stored files** is what has actually been
rendered: every image with its number, its side, and the copies it was made from. Click a thumbnail
there to see it full size. Both lists carry the same order and both can be dragged.

Once an entry has been generated, the plan previews it with **that image**. A dashed thumbnail means
the opposite: nothing has been rendered for that entry yet, so what you see is one of the stamps it
will be made from.

Getting the files to the marketplace is a manual upload — Stamporama's job is handing you the right
files in the right order:

- **Download all** gives you the images that are actually going up as a ZIP, named
  `2663-wegry-1950-01.jpg`, `2663-wegry-1950-02.jpg` and so on in upload order. Unpack it and select
  the lot in your platform's bulk upload; they go up in order. Anything
  [held back](#holding-a-photo-back) is left out, which is what keeps the numbering a gapless run.
  The archive itself is `2663-wegry-1950-photos.zip`: every name starts with the **offer's number**
  and then its title, so two offers with the same title never produce look-alike files, and a file
  can always be traced back to its offer. An offer without a title is named by its number alone
  (`2663-photos.zip`, `2663-01.jpg`).
- Each image also has its own **↓** link in the preview, under the same name, when you only need to
  replace one. It saves the file rather than opening it — click the thumbnail beside it when you want
  a look instead.

Every file is prefixed with the **offer's own title**, shortened into something a file system is
happy with, because these files leave Stamporama: unpacked into a downloads folder beside another
listing's photos, a bare `01.jpg` says nothing about which offer it belongs to. An offer with no
title yet falls back to a short piece of its id, so two untitled offers still do not collide.

The numbering is Stamporama's own. On the platform, an image sits wherever it was uploaded, and that
is fine: nothing depends on the numbers matching afterwards.

### Covering symbols

Some platforms punish photos showing certain symbols — Facebook warns over a portrait of Hitler or a
swastika on German Reich material. On a platform set to
[cover symbols](platforms.md#offer-photos), or an offer you set to *Covered* in its
[photo settings](#photo-settings), you cover them on the photos **of the offer** — the copy's and
the stamp's own photos never change.

**Only stamps that may carry symbols are asked about.** Whether a stamp may is a property of where
it comes from, so it is set on the **area** — [Forbidden symbols](collections.md#forbidden-symbols)
in the area dialog, inherited by its sub-areas, and off until you turn it on. The photos of copies
whose stamps are in an area with it on are the ones the offer asks about; the rest never hold the
offer back. An offer made entirely of stamps from other areas can be marked Ready without checking a
single photo, and its Photos card says that no photo needs checking.

**Each photo is checked once.** The Photos card says how many of the photos asked about have not
been checked yet, and **Check N photos** in its header (also beside **Mark ready** while those
photos are what holds the offer back) walks you through them one at a time:

- The photo is shown large. **Drag** across a symbol to cover it; drag a cover to move it, its
  corners to resize it, and press **Delete** to remove the selected one. **Shape** in the toolbar,
  or **R** and **E**, switch the next cover between a rectangle and an ellipse. The shape you last
  chose stays chosen on the next photo, and in the next walk, on this browser; until you choose
  one, covers are rectangles. Covers carried over from the previous photo keep their own shapes.
- Each cover is **pixelated**, **blurred** or a **solid bar** — chosen per cover in the toolbar,
  starting as the platform's *New covers start as*. What you see in the editor is what goes on the
  offer's images: a pixelation shows its real blocks and a blur its real strength, while you draw and
  drag too. For a moment after the photo opens, a pixelated or blurred cover is a plain grey box. The
  copy's page shows its covered photos the same way.
- A **pixelation or blur has a strength of its own**, set with the **Strength** slider beside the
  style: left hides less, right hides more. A pixelation goes from many small blocks down to two
  large ones across; a blur from a light one to plain colour, where nothing is left to recognise.
  The slider sets the selected cover, or the next one when none is selected, and each cover keeps its
  own — two on one photo can differ. Switching a cover from blur to pixelate and back brings each
  style's strength back. A new pixelation or blur starts on the slider's third step, the strength
  every cover had before the slider existed, so covers drawn earlier look as they always did.
  Changing a strength puts the offer's images out of date like any other change to covers.
- A **solid bar has a colour of its own**, so it need not clash with the stamp or the collage
  background: with a bar selected, or *Solid bar* chosen for the next cover, the toolbar shows
  **Colour** — black, white, grey and stamp-paper cream, or any other colour from the picker. A new
  bar starts in the colour you last used on this browser; the very first starts in the platform's
  *Bars in*. Recolouring a bar puts the offer's images out of date like any other change to covers,
  and they show the new colour once regenerated.
- To keep a bar in the **photo's own tone** — the stamp's background, say — press the
  **eyedropper** beside the colours and click the photo. The colour there becomes the next bar's
  colour, and the selected bar's if one is selected; the click draws nothing. The colour is the
  average of a few pixels around the click, so grain and printing dots even out, and it is read from
  the photo alone — clicking a cover takes the photo's colour under it. **Escape**, or the button
  again, puts the eyedropper down without taking anything. If the browser cannot read the photo at
  all, it says so — pick the colour by hand then.
- **Enter** saves the photo and brings the next. With nothing drawn the button reads **Nothing to
  cover** — that counts as checked too, so a photo with nothing to hide is never asked about again.
  **Skip** and **Previous** move without saving.
- The counter says how many are left. Only the sides the offer actually photographs are asked
  about, plus any extra you attached on its own; an image you uploaded to the offer is not a copy's
  photo and is never asked.
- **Include photos from other areas**, in the walk's footer, adds the photos of copies from areas
  whose stamps carry no forbidden symbols — for a postmark, say, that needs covering anyway. They
  are never asked about, but a cover you draw on one is applied like any other. Switching it starts
  the walk over from the first photo. When no photo on the offer is asked about, the walk opens with
  it ticked.
- **Covers carry on to the next photo.** Listing a series, the symbols sit in the same places on
  every stamp, so the covers you save on a front are laid on the next unchecked front, and a back's
  on the next back — in the same place on the stamp, whatever size the photo is. They are marked
  **proposed**: move, resize or remove any of them, or **Clear all**, then **Enter** accepts what is
  there. **Skip**, **Previous** or closing the walk leaves the photo unchecked. A photo saved with
  **Nothing to cover** passes nothing on, so the next one starts empty; extras are never proposed
  anything. **Carry covers to the next photo**, beside the counter, turns it off — it is on until
  you do, and this browser remembers your choice.

**When nothing needs covering, mark them all at once.** For a set whose stamps certainly show
nothing to hide, **Nothing to cover on the remaining N photos** — beside **Check N photos** on the
Photos card, and in the walk's footer — marks every photo asked about and still unchecked in one go,
after one confirmation naming the count (in the walk, the other areas' photos too while they are
included). In the walk, **Nothing to cover on this copy's remaining N photos**
does the same for the copy you are looking at, and the walk carries on with the next copy. Only
unchecked photos are marked: one you have drawn covers on keeps them, and one already checked is left
alone. It is recorded exactly as pressing *Nothing to cover* on each would be, so later offers reuse
it, and any of those photos can still be given covers later — from **Review every photo** or the
copy's own page. Finish or undo what you have drawn on the current photo first; the buttons wait
for it.

**Covers are remembered.** They are kept with the copy's photo, so listing the same piece again —
on this offer or another — needs nothing redone, and a hundred-stamp lot is a walk you make once.
Photos added to the collection before covers existed simply start unchecked.

**Every image the offer generates applies them**: single photos, collages, paired cells and
attachments alike. Changing a cover marks the stored images **out of date**, like any other change;
the walk's **Regenerate photos when done** (ticked by default) queues the new run when you close it
having saved something.

**An offer needing covers cannot be marked Ready while any photo it asks about is unchecked** — the
ready button's hint says how many. Marking a photo *nothing to cover* changes no image, so it does not make
anything out of date.

To look at the covers again, press **Covers** (once every photo is checked) or **Review every photo**
under the card's summary — the walk then shows every photo asked about, checked ones included, and
the others with **Include photos from other areas**.

**Covers can be changed on a Ready offer** until it is up: the offer stays Ready, and its images are
made again when you close the walk, as on an offer being prepared. Publishing waits for them —
**Activate**, or **Publish…** on Facebook, is held while they are being made, so the listing never
goes up with the old covers. Once the offer is up — waiting for approval or active — the card no
longer offers the walk: its covers stay as they were posted. A copy's own page
shows them too: tick **Offer covers** on its Photos card to see them laid over the photos, and click
a photo to edit them there.

### When the listing is over

A week after an offer's sale is **Delivered**, or the offer **Withdrawn**, Stamporama deletes its
generated images and the card says **Cleaned up**. Nothing else about the offer changes: the sets, the photo settings, the
plan order, your attachments and the copies' own scans all stay exactly where they are, and pressing
**Regenerate** makes the images again from them. That is the whole reason this is safe to do —
a generated image is the one photo in the app that can always be recreated, so a listing that is over
has no reason to keep its collages sitting on disk. The images you [uploaded
yourself](#attaching-your-own-images) are never deleted: those are originals, and nothing could make
them again.

A sold offer keeps its images until its sale is marked **Delivered**, however long ago it was sold —
until then the card says *Kept until the sale is delivered*. A buyer who never pays has the order
cancelled and a cash-on-delivery parcel can come back, and either way the offer is on sale again;
**Sent** is not enough for that reason. When a sale holds several of an offer's sets, or the offer
was sold to several buyers, the week starts when the last of those sales is Delivered. Moving a sale
back from Delivered stops the clock again. There is no deadline: a sale you never mark Delivered
keeps its offers' images. An offer marked Sold with no sale behind it is counted from when it was
sold.

The week is a grace period, in case you want to look at, download or re-post the images shortly
after closing the listing. **You can change it for this collection** in **Settings → Photos & storage**,
under *Keep closed listings' images* — see [Collections](collections.md#how-long-closed-listings-keep-their-images).
A working collection and an archive of something finished want different answers, which is why the
period belongs to the collection rather than to the whole instance. Deleting the sale that sold an
offer puts the listing back to **Active**, and it stops being a candidate for cleanup at once.

An offer that comes back on sale after its images were cleaned up — its sale deleted, or its set
taken out of the sale — gets them made again on its own, without **Regenerate** pressed. The run is
queued the moment the offer is open again, the photo card shows it rendering, and anything that waits
for the images waits for it as it would for a regeneration you started. If the images cannot be made
— a copy's scan has gone since — the card says **Failed** and why. An offer whose images were never
cleaned up is left as it is.

Storage freed this way shows up in the collection's [photo storage total](collections.md).

## Specification for buyers

A post that shows a set's photos often adds that a detailed specification is available on request.
The offer writes that specification for you: choose **Specification** from the offer's **⋮** menu.
It opens a page listing exactly what the offer contains. **Print** it, or pick *Save as PDF* in the
print dialog to keep it as a file to send to the buyer.

The page is headed with the offer's [number](#offer-number-and-short-link) and title. Below that is
**one row per copy**, showing:

- a thumbnail of the copy's own photo (its front, or its back if it has no front scan),
- its catalogue number, as the offer's title writes it — a cover or a fragment gives the number of
  every stamp it carries,
- the area, the series and the year,
- the stamp's description,
- its condition, with any [faults](#faults-in-the-description) listed under it,
- its certificate, if it has one.

That is all the page shows. **It has no price and no catalogue value**, and nothing about packing,
shipping, payment, the buyer or the sale. Nor does it show anything that is yours alone: no storage
location, no ref, no copy number and no collection name.

**It lists what the offer holds now.** If a set has already sold through this offer, or one of its
copies has sold through another listing, that copy is not on the page. A partly sold offer's
specification therefore shows only what is left to buy.

The rows follow the order of the offer's photos: sets in their order, and copies within a set in
catalogue order (or the order you set by hand). If the offer
[groups its photos by checklist](#series-in-a-lot), each checklist's copies come together in the
same way, so the page reads in the order a buyer sees the stamps in the photos.

The page opens in **the offer's language** — its platform's listing language, the same one the
title and description use. Stamp, series, area, condition, fault and certificate names are
translated where your collection has a translation for that language. Where it doesn't, the
collection's own wording is used, just as in the title. The page's own words — its heading, the
column headings and the copy count — are in that language too, for each of the languages offered in
a platform's language list. For a language outside that list, they are in English, and the
**Language** selector says *Page words in English*.

### In another language

A specification has no buyer of its own, so it starts in its platform's language — a Colnect offer
in English, say. When the buyer at hand reads another language, choose it in **Language**: on the
printed page it sits beside the **Print** button, and the text copy and the link have one of their
own. The languages offered are the ones your collection already uses — its default language, its
platforms' listing languages and its albums' languages — with the offer's own marked *the offer's*.
To use a new language, add it to a platform or an album first.

In another language, the names are translated just as above, and the title is written in that
language from the offer's title template. A title you wrote by hand is shown as you wrote it. The
choice applies to that one printout, copy or link, and is saved nowhere: the offer's own title, its
platform and its language stay as they are, and the next specification starts in the platform's
language again. The page's address carries the language you chose, so reloading it keeps it.

### As plain text

When a buyer asks in a chat, pasting a list is quicker than attaching a PDF. Choose **Copy
specification as text…** from the offer's **⋮** menu. The dialog shows the text in the offer's
language; pick another **Language** if the buyer reads one, and press **Copy**. The whole
specification goes to the clipboard, and a message confirms how many copies it lists.

The text holds the same copies as the page, in the same order, in the language you chose. Its first line
names the offer by its number and title; after it comes **one line per copy**, with the page's
fields in the page's order, separated by `·` — catalogue number, area, series, year, stamp,
condition with any faults in brackets, and certificate. A field the copy doesn't have is simply
left out. The thumbnail is the only thing the text cannot carry.

### As a link

Instead of attaching a PDF or pasting a list, you can send a buyer just a link. Choose **Share
specification…** from the offer's **⋮** menu, choose its **Language** — the offer's own to begin
with — and press **Generate link**. The dialog shows the address: **Copy link** puts it on the
clipboard, and **Open as the buyer sees it** opens the page in a new tab.

The buyer opens the link **without an account** and sees the same specification as the printed
page — the same rows, fields and thumbnails, in the same order and in the link's language — and
nothing else from your collection: no other offers, no prices and no way into the app.

**A link keeps the language it was made in.** It stays in it even if the platform's language changes
later. To send the specification in another language, choose it in **Language**: the dialog says
that this makes a new link, and **Generate new link** replaces the address.

**A link shows the specification it was made with, and only that.** If anything on the
specification changes afterwards — a copy sells or is added, a condition or a title is edited — or
the offer is sold or withdrawn, the link still opens, but instead of the specification it shows the
offer's number and a message, in the link's language, that the offer has changed and the buyer
should contact you for a current specification. Changes the specification doesn't show, such as the
price or the listing's texts, don't affect the link.

An offer has **one link**. Reopening the dialog shows it again, with when it was created, when a
buyer last opened it and how many times, and **Visit history** lists every opening with its time, IP
address and browser — see [Who opened a share link](share-links.md). If the specification has changed since the link was made, or the offer has
closed, the dialog says so. If the link's language is one the page has no headings in, the dialog
says that the buyer will see them in English.

- **New link** replaces the address and records the specification as it is now, in the language
  chosen — this is how you send a buyer an updated specification, or one in another language. The old address stops working, so anyone holding it needs
  the new one.
- **Withdraw** removes the link. From then on its address shows only that the link is not valid —
  nothing of the offer.

The link has no expiry date. It opens until you withdraw or replace it, or delete the offer.

## What the market is asking

Pricing a listing means two questions about each stamp in it: what it *is*, and what people are
currently asking for one. Both live on the marketplace, and reaching them meant expanding every set
and clicking through copy after copy.

Every offer therefore carries an **Items** card, between the photos and the sets — whatever platform
it is being sold on. The links in it are Colnect's, because that is the catalogue this app reads, and
they are worth having on an Allegro or Delcampe listing too: linking a stamp to its Colnect entry is
also how its [catalog numbers](assistant.md#when-colnects-number-disagrees-with-yours) and its
[date of issue](assistant.md#when-colnect-knows-the-date-and-you-dont) get filled in, which is about
the stamp itself and not about where it is being sold.

The card lists the offer's stamps as a table — one line per **stamp and condition**,
since that is what the marketplace pages are keyed on, with a `×3` where several copies of the offer
share a row. Each row starts with a **photo** of its copies — click it to see it large, and to step
through the other copies' pictures — then come the columns **Stamp**, **Cond.** — the same coloured
[condition chip](collections.md#condition-and-certificate-colours) the copies list draws, saying the condition's
abbreviation with its full name on hover — **Colnect**, and a last column with the row's catalog-value
gap and its **⋯** menu. Each column lines up down the list, so a batch of rows is worked straight down
it, and the stamps **not matched** on Colnect yet come first.

In the **Colnect** column, a matched stamp shows **✓** and its item-ID, then two links that open in a
new tab:

- **Catalog** — that stamp's own page in the platform's catalogue.
- **Market** — what copies *in that condition* are being asked for right now, **cheapest first**:
  those are the listings a buyer sees before yours, so they are the prices this one has to sit
  against. The condition follows the
  [Colnect condition mapping](collections.md#colnect-condition-mapping), so a used copy takes you to
  used listings rather than to everything on offer.

The stamp is named by **every catalogue number you have recorded for it**, each
with its catalogue and area prefix (`Mi·PL 865`), the leading catalogue first. Elsewhere a number is
printed bare, because the set around it already says which catalogue it came from; here you are
cross-checking against somebody else's catalogue, so which one a number belongs to is the point.
Select a number with the mouse to copy it into the platform's own search box.

The last column is the offer's **other** gap: a **+ CV** button on any row whose stamp has no catalog
value recorded in that condition. It opens the same *Set catalog value* dialog the copies below do,
so the values can be filled in from the one list that already names each stamp and grade once —
rather than by scrolling the sets looking for which copy is unpriced. A row that is priced says
nothing: this card shows gaps, never figures.

A row whose value comes from a **variant tree** carries **Price variants** in that column, opening
the [variant price grid](variant-prices.md) over that stamp's whole tree at the row's own condition.
It appears wherever some variant of the stamp has no price at this grade — including on a stamp that
is matched on the platform and lists under itself. That is the case the catalogue usually creates:
Colnect has a page for the umbrella, so the offer links straight to it, while your catalogue prices
only the variants and the value shown is rolled up from them. Pricing the tree from the offer is what
this saves — the alternative was leaving the offer for the stamp's own screen. Where the stamp is
*not* matched, the same button is the way out of a blocked offer and **+ CV** is not offered beside
it: a price on the umbrella there would not answer which variant is cheapest, it would end the
roll-up and take the listing off the variants entirely. Where it is matched, **+ CV** stays beside
it — pricing the umbrella directly is a legitimate answer, marked `≈` for an estimate — and which of
the two this stamp wants is yours to pick.

A stamp that is not matched says **not matched** in amber there instead, followed by the ways to
match it: **Search**, **⚡ Link** and **Enter ID** (below).

The row's **⋯** menu holds the corrections, which are not work left in the offer: **Edit stamp…**,
**Details**, and — on a stamp listed under a variant — **Listed as… (choose variant)**. This card is
where you read your own numbers against
somebody else's catalogue, so it is where a number typed wrong or a name never filled in gets
noticed — and it opens the same stamp editor the Copies list and the Issues list open, so the
correction is made on the spot instead of two screens away. It edits the stamp on **that row**; where
the row is listed under a variant, that variant is a separate entry with its own catalog page. The
editor includes the stamp's **Colnect item-ID** (and, on a variant, *On Colnect as its parent item*),
so an ID you already know can be fixed here too. **Details** opens the stamp's own screen in a new
tab, leaving the offer or the Listing screen where it was.

In the Listing screen's **Items** window the window keeps one size: the heading (the count, *not
matched*, **Link all**, **Catalog values**, **↻**) stays put, and the list scrolls inside it under its
column header.

The heading carries a **↻** beside *Link all*. The card is a picture of what Colnect knows about
these stamps, and that changes from things this screen does not see — a match you made in another
tab, a stamp you edited elsewhere. Press it and the card re-reads itself, without reloading the
page.

Both gaps are marked in **amber**: the *N not matched* count in the heading, and the **⚡ Link**,
**Enter ID** and **+ CV** buttons in the rows. Amber is always something to *do* — Search is left
plain, being a link to a page like Catalog and Market. A row with no amber on it is ready. The heading's count is
readable with the card collapsed, which is where you are looking before you have opened it. On an offer
for the platform you have named as Colnect, *N not matched* is also what stops the offer being
posted; anywhere else it is simply a gap in those stamps' own records, and the chip says so.

### Pricing the whole offer in one go

A big offer is a page of **+ CV** buttons, each opening a dialog and each closed again before the
next. The heading therefore carries **+ CV all**, and it is the same dialog with the rows stacked:
one line per stamp and condition, one figure each, and a single **Save** at the end. Work down the
column with **Tab** — it skips straight from one figure to the next, and off the last one it lands on
**Save** rather than on Cancel — and press **Enter** when you are done.

Each row is the stamp the way a list shows it: its **photo**, its catalogue chips, its name, and the
issue and area underneath. You are reading this against a paper catalogue open at a page, and the
picture is the quickest way to be sure you are looking at the right stamp before copying a figure
for it.

There is **one column, your area's primary catalog** — the one the valuation and the closing checks
read. Its name and edition sit in the heading when every row shares it, and beside each figure when
the offer spans areas with different catalogues. To record a value in another catalogue, use the
row's own **+ CV**, which still offers all of them.

Unlike the card itself, the grid lists **every** row and fills in the values you already have, so a
figure entered wrong is corrected in the same pass instead of being noticed again next time. The
rows with nothing recorded are marked *no value*, in the same amber as the buttons in the list, and
the heading's own count says how many there are. A blank cell records nothing and removes nothing:
to delete a price, use the stamp's **Prices** tab, where you can see what you are deleting.

Each figure is saved exactly where the per-row dialog would put it — the latest edition of that
catalog, for that condition, as the **single's** value. If something is refused part-way through,
the dialog stays open and the rows that were already saved show their new figures, so nothing you
typed is lost.

A row **listed under a variant** is not typed into. Its value is the lowest of that stamp's
variants, so the grid shows that figure with a `≈` and names where it came from; a row whose
variants are not all priced says so instead, and is closed from **Price variants** on the card. If
you do mean to price such a stamp directly, the 🔓 beside its condition turns the row into an input —
its own price then overrides the rolled-up one.

A stamp with **no Colnect item-ID** and no variant to fall back on cannot have a page of its own
here, so its **Catalog** link becomes **Search** — Colnect's own catalogue search for that stamp's
leading catalog number, in the form Colnect understands (`Mi·RU-CH 35` searches for `RU-CH 35`, the
catalogue abbreviation dropped exactly as when you copy the chip). It answers the question you had,
and it is the first step of recording the item-ID that turns the row's real links on.

### Typing in an item-ID you already know

Sometimes you have already found the stamp on Colnect — you looked it up yourself, or its page is
open in the next tab — and running a whole match just to record a number you are looking at is more
ceremony than the job deserves. So every unmatched row carries **Enter ID** beside its **Search**,
and pressing it opens a small field right there on the row.

Type the item-ID, or **paste the stamp's Colnect address** — `colnect.com/en/stamps/stamp/1133075-…`
works as well as `1133075`, since the address bar is what you have when you have found the page.
**Enter** saves it, **Escape** closes the field, and clicking away leaves it as it is. The row then
shows its **Catalog** and **Market** links like any other, and the *not matched* count in the heading
drops by one.

It is the same write the Assistant's own match makes, so the rules are the same. If the stamp turns
out to have been matched to a *different* id in the meantime — from another tab, say — nothing is
overwritten silently: the row says which id is already recorded and offers **Replace**, and it is
your call.

The one thing this does not do is fill anything else in. A match made from the item's own Colnect
page brings that page's [catalog numbers](assistant.md#when-colnects-number-disagrees-with-yours) and
its [date of issue](assistant.md#when-colnect-knows-the-date-and-you-dont) with it; a number typed
into a field brings only itself, and the stamp's numbers and date stay exactly as they were.

On a row [listed under a variant](#a-stamp-whose-variant-you-havent-identified), the field records
the id against **that variant** — the entry the sale attaches to — and never against the umbrella
above it. A row whose variant tree is not fully priced has no field at all: which variant it would be
is precisely what is not known yet, so there is nothing to record an id against. Price the tree, or
name the variant yourself, and the field appears on the line that names it.

### A stamp whose variant you haven't identified

Colnect files a stamp under its most precise catalogue number, and a sale attaches to one specific
variant. Plenty of stamps can't be pinned down that far — telling two shades apart needs comparison
material, and a gum variety is unknowable on a used copy. The practice on Colnect is to list such a
piece under its **cheapest** variant, and Stamporama does that for you.

This only works when **every** variant is priced. If some of them have no catalog price yet, the app
cannot say which is the cheapest — it would only know the cheapest of the ones you happen to have
filled in, and if the one price you recorded sits on the dearest variant, the listing would go under
exactly that one. So a partly priced variant tree blocks the offer instead, and the unpriced variants
are named. Your **catalog value** is unaffected: it goes on showing the lowest of what is priced,
marked `~` as the estimate it is. An estimate may be labelled an estimate; a sale may not.

A variant that has variants of its own (a deeper tree, `309 → 309A → 309AP`) needs no price of its
own — it is still an unidentified stamp, and its value is the cheapest of its own children. Only the
fully identified variants at the ends of the tree are expected to carry a price.

So a copy filed under a base stamp that has variants is listed under whichever variant is cheapest
**in that copy's condition** — the same variant its catalog value already comes from, so the price
you are judging and the entry you are selling under are never two different stamps.

The card says so outright: the row reads `Mi·PL 900  listed as ~ Mi·PL 900b` in its Stamp column.
The `~` and the italics are the same "worked out, not recorded" marker you see on a rolled-up catalog
value. The row's Colnect column — **Catalog**, **Market**, and where the variant is not matched yet
**Search** and **⚡ Link** — then acts on the *variant*, because that is the entry the sale attaches
to; *listed as* beside the number is what tells you so.

Hovering *listed as* says which variant it is and why, and — while it is the reason the offer is
blocked — that matching it here is what unblocks the offer.

#### Saying which variant it should be

The cheapest variant is a **default**, not the last word. You may be able to rule a variant out from
the piece in front of you, you may prefer to sell under the variant that is actually being traded,
and you may not want to price a whole tree just to post one offer. So *listed as ~ …* on the row
is a **button**: press it and pick from the umbrella's whole tree.

The picker lists every variant, indented as the price grid draws them, each with its catalog number,
its price at this condition, and whether it carries an item-ID on the platform. The first row is
**automatic** — and it says what automatic currently resolves to, so you are choosing against
something you can see rather than against a blank. Pressing a row records it and closes; pressing
*automatic* goes back to the derivation.

Three things are worth knowing about a choice:

- **It belongs to that offer, and to that stamp in that condition.** Nothing is written onto the
  stamp — the variant stays unidentified, which is the truth about it — so the same copy listed on
  another platform, or in a later offer, takes the automatic answer again. A used and an MNH copy of
  one stamp can be sold as different variants, which is why the choice is per condition.
- **The catalog value does not follow it.** What the copy is *worth* goes on being the cheapest
  variant's price, because that is a fact about the stamp; what it is *sold as* is a fact about this
  listing. They agree while the app works both out for you, and choosing by hand is choosing to part
  them — deliberately, and only on this offer.
- **You can pick a variant that isn't matched yet.** The offer stays blocked until it has an item-ID,
  but it is now blocked on the variant *you* named, and the row's `⚡ Link` matches exactly
  that one. Being unable to say what you want to sell until you had already gone and matched it would
  be the worse constraint.

Where the app can name no variant at all — a tree that isn't fully priced, or a base stamp whose own
catalog price won the valuation — there is no *listed as* to press, so use **Listed as… (choose
variant)** in the row's **⋯** menu instead (it is there on every such row). On an unpriced tree the
row also carries **Price variants**: pricing the tree is what makes the automatic answer possible,
and naming a variant is the shortcut for when you already know the answer.

Nothing is written to your collection: the base stamp stays unmatched, because "this listing goes
under the cheapest variant" is a fact about one listing, not a claim about which variant the stamp
is. It is worked out afresh every time, so a catalogue correction that changes which variant is
cheapest changes the listing too — where an item-ID pasted onto the stamp by hand would quietly stay
wrong. Two copies of the same stamp in different conditions can end up under different variants, and
that is correct.

The derivation can come up empty in **two** ways, and the offer says which, because they are fixed on
different screens:

- **A variant has no catalog price.** Then which variant is cheapest is not known yet, so the offer is
  blocked and the **unpriced variants** are named, each as a link to its own screen. Record their
  prices and the listing resolves itself. This covers a stamp none of whose variants is priced as much
  as one where a single price is missing — the answer is equally unknown either way. If you already
  know which variant you are selling, **Listed as…** in that row's ⋯ menu
  ([saying which variant it should be](#saying-which-variant-it-should-be)) skips the whole question.
- **The cheapest variant has no item-ID of its own.** Every variant being priced, the cheapest one is
  known and simply is not matched on the platform. The offer is blocked, and what is named is *that
  variant* — it is the stamp to go and match, and matching it lists the copy straight away. The
  Items card names it on the row (*listed as ~ …*) and puts **Search** and **⚡ Link** right there, so
  it is matched from the offer rather than hunted down through the base stamp; the search runs on the
  **variant's** number, since that is the entry the item-ID belongs on. The next-cheapest variant is
  not quietly used instead, since that would be selling under a different claim — though you may
  [name one yourself](#saying-which-variant-it-should-be), which is a claim you are making rather
  than one the app made for you.

#### A variant Colnect doesn't have

Sometimes it is the other way round: your catalogue splits a stamp into variants — colour shades,
papers, perforations — while Colnect has only the one stamp above them. An identified variant then has
no Colnect item of its own to be listed under, and its offer was stuck.

Tell the app so, by hand, once per variant: tick **On Colnect as its parent item** in the variant's
edit form, next to its Colnect item-ID. For all the variants of one stamp at once, press
**Colnect: as this item** on the base stamp's Variants card (and **Colnect: own items** to take the
flag off them all again).

While such a variant has **no item-ID of its own**, it is listed on Colnect, read on the Colnect
market and priced by pricing strategies under its **parent's** item. Its rows on the Listing screen
and on the offer's Items card carry a **Colnect: parent item** chip, and hovering it names the parent.
If the parent is flagged too and has no item-ID, the nearest ancestor with one is used. If no ancestor
has one, the offer is blocked on the parent — that is the stamp **Link all** and **⚡ Link** search
for and match.

Three things hold:

- **A variant's own item-ID always wins.** Enter one and the flag no longer matters.
- **Nothing is assumed.** A variant without the flag and without an item-ID stays unlinked, because
  the app cannot tell "Colnect has no such variant" from "not matched yet" — and guessing would list,
  read and price your stamp against a different, often cheaper, item without you noticing.
- **Colnect takes one offer per item and condition.** Two flagged variants of one stamp in the same
  condition are one Colnect item, so the app warns about them as about any other duplicate.

A copy you haven't identified down to the variant is not affected: it is still listed under its
cheapest variant, as above.

#### Same Colnect ID on several offers

Colnect takes **one offer per item and condition**, but offers here are made per stamp. So several of
them can end up heading for the same Colnect entry — flagged variants of one stamp, or an
unidentified copy listed under its cheapest variant beside an offer of that very variant. Only one of
them could ever be posted.

Every one of those offers says so with the same chip, **Same Colnect ID · N offers** — the count
only; hover it for the offer numbers. None of them is treated as the main one. The ones not yet on
Colnect cannot be marked ready or listed until they are merged.

**Merge…** beside the chip opens a window listing all of them — photo, number and title, items,
copies, price and status. Pick the offer to **keep**; **Merge into #N** moves the others' sets into it
and removes the emptied offers. A copy the kept offer already holds is not added twice, and its title
and price stay — price it again for what it now holds. If one of them is already on Colnect it is
preselected, since keeping it avoids a second listing; you can still pick another, but an offer that is
already on Colnect is never merged into a different one. Nothing is merged without your click: if the
offers should stay apart, change one of them instead — a different condition, or the variant's own
item-ID.

Two offers collide only when one set of each is the same thing on Colnect: a series and a single
stamp from it are different entries, and so are two conditions.

### Filling the missing item-IDs without leaving the offer

An offer cannot be posted on Colnect until **every** stamp in it has an item-ID — its own, or its
[cheapest variant's](#a-stamp-whose-variant-you-havent-identified) — and Search only
gets you as far as the search results: you still had to press the Assistant's toolbar icon, match,
and reload this screen. With the [Assistant](assistant.md) installed, two buttons take those steps
for you:

- **⚡ Link**, beside Search on any unmatched row — opens that search *and* brings up the Assistant's
  match window on it. Match the stamp there and the item-ID lands in your collection. On a row listed
  under a [cheapest variant](#a-stamp-whose-variant-you-havent-identified) the button sits on the
  variant's own line and matches **that variant**, never the base stamp — matching the base stamp
  would be claiming it *is* that variant, which is the one thing you don't know about it.
- **⚡ Link all (N)** in the card's heading — the same thing for every unmatched stamp in the offer,
  one after another: as each match is written, the next stamp's search opens by itself. **Stop
  linking** ends the walk; whatever was matched along the way is kept. Each stamp is offered once,
  so a row you deliberately leave unmatched does not come back round.

When the stamp you asked about is matched, the Assistant closes the Colnect tab it opened and puts
you back on this screen, where the strip under the heading says *Linked … on Colnect*. A tab where
the match went wrong, or that only matched some other stamp on the same search page, stays open. See
[Matching from an offer](assistant.md#matching-from-an-offer) for how to keep the tabs open instead.

The offer screen **updates itself** when a match is written — a stamp that was showing Search now
shows its Catalog and Market links, the heading's *not matched* count drops, with nothing reloaded by
hand. That works however the match was made — a candidate you confirmed, or an automatic match written
with the window's **Write** button — including matching a Colnect page from the toolbar icon while
the offer sits in another tab. And returning to the offer's tab re-reads it in any case, which covers
a browser with no Assistant at all. A link the Assistant could not write says so in its own window,
which is the one in front of you at the time.

Without the extension neither button appears — Search is still there, and the rest of the job is
manual, exactly as before.

#### Entering an item-ID by hand

Some stamps the Assistant cannot link by itself. For those you type the item-ID in: **Enter ID** on
the row takes the number or the whole Colnect address. To find the number, the Assistant puts a
small **Copy ID 119781** button beside every item on Colnect that states one — next to the stamp's
name on its own page, on each of its *Minor variants*, on every card of a list page and on every
stamp in the site's search. Press it and the bare number is on your clipboard ("Copied ✓"); the
button only reads the page and sends nothing anywhere.

When the stamp's own item does not exist on Colnect and only its parent does
([a variant Colnect doesn't have](#a-variant-colnect-doesnt-have)), a **Parent** line sits above
the row, naming the parent stamp, and the row is indented under it with ↳. Enter the **parent's**
item-ID on that line (or Search for it), and tick **is on Colnect as the parent item** on the stamp's
own line — all without leaving the window, which stays open. The tick turns at once and says
*Saving…*, then *Saved ✓*. The line is there only while the stamp has no item-ID of its own.

The offer is read again after every such change, so if it now heads for a Colnect entry other offers
also head for, [Same Colnect ID · N offers](#same-colnect-id-on-several-offers) shows at once — at the
top of the Items window too, with **Merge…**.

An unmatched row carries **no Market chip** at all: without an item-ID there is no market search to
be had, and the missing ID is already what Search and Link are there for. A greyed-out link means the
one gap that is neither of those — a matched stamp whose condition is not mapped to one of Colnect's
own grades (fix it in [Settings → Colnect](collections.md#colnect-condition-mapping)), or a stamp with
no item-ID *and* no catalog number to search by. Hover for which. The row is still listed — this is
the screen where you are most likely to notice.

The card follows the same rule as the Photos one: **open** while the offer is **Preparing**, since
those links are the work you are doing, and **collapsed** from **Ready** onward, when it is a
reference you consult rarely. Click its heading either way — the heading counts the stamps, so a
listing you are only skimming does not pay for the list. The two states are remembered separately, so
collapsing it on a live listing does not shut it on the one you are building next.

## Earlier offers of the same stamps

You list the same stamps again and again, and to price a new offer it helps to know what you asked for
them before and what they actually sold for. The **Earlier offers** tab, beside the price table in the
[Pricing panel](#the-price-table), answers that without leaving the offer; its name carries how many
there are — *Earlier offers (4)*. An offer whose stamps were never offered before has no such tab.

**The same stamps** means an earlier offer whose set holds exactly the stamps this offer's set holds:
a series matches the same series, a single stamp that stamp. An offer holding only some of them, or
more, is not listed. Every earlier offer is listed — sold, withdrawn or still up — but not this offer
itself and not one still being prepared. Where this offer has several different sets, each is matched
on its own and the table says which set a row is for.

**The axes come first**: one line per platform for the offers in the **same condition** — this
offer's platform first — and one **greyed** line for offers of these stamps in **another condition**.
Each line is tinted in your [price zones](#the-price-table), as the *Your price* scale and the Colnect
market's lines are. Each earlier offer is a dot at its price: **filled** where it sold, at what it
actually sold for; **hollow** where it was listed and did not sell, at the price it was listed at.
Your price, once set, is an amber line through every axis. The lines run from 0 to a little past the
dearest price on them. Hover a dot for the offer, its platform and date.

**Then a table**, newest first: the offer's number (a link to it, with *set 2 of 3* where that offer
had several sets), its date, platform and condition, the price it was listed at, and its outcome —
**Sold** with the amount and the day, **Withdrawn**, **Not sold** (its offer closed as sold, but not
this set), or its state while it is still up. Rows in another condition are greyed out and marked
*(other)*. A set whose sale was cancelled counts as not sold.

**Click a price to use it** — a dot, a listed price or a sold amount sets your price (the starting
price on an auction), as the price table's figures do. Every amount is per set and in the offer's
currency, converted as the price table's figures are: a sale at the rate frozen on it, a listed price
at today's.

## Checking the Colnect market

The Items card's **Market** link opens one condition of one stamp at a time. An offer on **Colnect**
also carries a **Colnect market** tab, beside the price table in the [Pricing panel](#the-price-table),
which reads them all for you: press
**Check Colnect market** and the [Assistant](assistant.md#reading-the-colnect-market) reads every
condition's listings of the offer's stamps on Colnect, in your own Colnect session, and the card shows
where they sit. Nothing is read on its own — only when you press the button.

Each condition is one row, and each row is a **strip of dots** on a price axis. A dot is a price:
one offer at it, or — with a small count beside it, *2*, *3* — several offers at the same price. **The
more offers at a price, the bigger its dot**, so where most sellers sit stands out before you read a
single count. The sizes are worked out from each read: a single offer is the smallest dot and the
read's largest group the largest, whether that is 3 offers or 40, and the same sizes hold for every
row, so conditions compare by size as well as by position. A Refresh works them out again. Where big
dots overlap, the smaller one is drawn on top, so every dot can still be hovered and clicked. A
solid green line marks the **lowest** price and a dashed grey one the **median**, and a legend above
the strips names every mark — the dot sizes of the read too: one offer, about half the largest group
and the largest group, each with its count. Beside each strip the figures read *lowest · median · offers*, for
example *0.40 · med 1.20 · 5*. That tells a lone 0.01 among prices around 1 € apart from a stamp
that most sellers really do offer at 0.01. The axis is logarithmic — 0.01 and 10 € fit on one strip
— and it is the same for every row of the read, so one condition can be compared with another at a
glance. Its scale is printed above and below the strips, at round figures (0.05, 0.1, 0.2, 0.5, 1,
2, 5…) chosen for the range of the read, with light gridlines through every row.

**Your price** is an amber line across every row, labelled with the figure above the strips, so you
see at once where it falls in each condition. An offer with no price yet has no line. A price far
outside what Colnect asks sits at the end of the axis, its label pointing the way it lies (→).

**Every row's axis is tinted in your price zones** — the same zones and colours as the
[*Your price* scale](#the-price-table) under the price table: below Minimum and Cost, between them,
Cost to Estimated, Estimated to Catalogue, above Catalogue, each at this offer's own figures. So a dot
on the blue tint is a seller asking more than the catalogue value, and one on the red tint is asking
less than your cost and the platform's minimum. The zones are the offer's, so every condition's row
shows the same ones; a zone whose figure is missing is drawn as the scale draws it. The axis keeps its
scale: a zone that reaches past either end simply stops there. The legend names the zones the axis
shows.

- **The rows are your conditions.** Each is named by the condition of yours that is
  [mapped](collections.md#colnect-condition-mapping) to that Colnect grade, with Colnect's grade
  beside it; a grade none of yours is mapped to is shown under Colnect's own name. The condition the
  offer's copies are in is the **highlighted** row — one tinted strip in a frame of its own, from
  its name to its figures — marked *this offer*, and its lowest price — the one you price against —
  is set larger and bold, so it is seen at once (*no offers* too, when nobody sells in it).
- **Only that row is drawn in full.** The dots of every other condition are grey — the same sizes, and
  their lowest and median lines, counts and figures are muted, so a price is not read from the wrong
  row. They still show the same hover and set the price on a click; a dot comes back to full strength
  while the pointer is on it. If Colnect has no grade for the offer's condition, no row is highlighted
  and every row is drawn in full.
- **A condition nobody is selling in** says *no offers*, with an empty strip — its line and
  gridlines stay, so the rows stay in line. If no condition has any,
  the card says so.
- **Your own Colnect listings are left out** of the strips and counted apart (*+1 yours*), so the
  offer never undercuts itself. A listing counts as yours when it is sold by the Colnect account the
  Assistant read with, or when one of your offers records its sale code.
- **Lots are left out too.** A listing of several stamps has one price for all of them, so it says
  nothing about this one; the card says how many it left out.
- **Prices are in the offer's currency.** Colnect shows every price in your own Colnect currency and
  converts the ones its sellers list in another; a price converted — by Colnect, or by Stamporama at
  the rate it already holds — has a dashed rim, and hovering it says what the seller asked.
- **Hover a dot** to see its price, how many offers are at it when there are several, the sellers'
  notes about the piece where they wrote one, and the price a click would set.

**Click a price to price the offer just under it.** A dot uses that listing's price, the **lowest**
and **median** figures use theirs, and the offer's price becomes that price less the
[market price step](platforms.md#the-platforms-settings) of the Colnect platform — 0.01 unless you
set another. The price shows at once, exactly as a typed one does. Whether a price is absurd, in
either direction, is yours to judge: the card filters nothing and suggests nothing. On a sold or
withdrawn offer the prices are not links.

An offer listed under several Colnect items — a lot of different stamps — gets one block per item,
named by its catalogue number, all on the one axis. A stamp whose variant you have not identified is
read under the [variant it is listed under](#a-stamp-whose-variant-you-havent-identified).

The card shows when the read was taken, and **Refresh** reads again and replaces it. The read stays
with the offer until then. It is only a picture of what is being asked: it is not a recorded price
and does not change the **Market** figure, which stays what copies actually sold for.

Without the Assistant in this browser the button is greyed out and says so, as every Assistant
action does; with no stamp of the offer linked to Colnect yet, it says that instead.

## Building a bulk lot

Selling a hundred stamps as one job lot is an ordinary offer — the copies are catalogued and valued
like any others, the listing texts, the photos, the pricing and the accounting are unchanged. What is
hard is **choosing the hundred copies**, and that turns out not to be a filter. The **Lot builder**
does that choosing.

### Stating what you want

You state it in two blocks, named for the two questions they answer: **The pool** — which copies this
lot may be drawn from at all — and **The pick** — what the lot should come to, and how the copies are
chosen to get there. Under them sits a third block holding the figures and the button that changes
them. Once you have a set of criteria that works, [save it](#saved-criteria) so you never type it
again.

The **platform** comes first, because everything else is judged against it. The lot is drawn from the
copies you **still have** — not sold, not given away in a closed trade, not written off — that are
marked *for sale*, have **arrived and been sorted**, are not already listed on that platform, are not
under bid anywhere, and that you have not set aside as never-on-that-platform.

*Delivered* is stricter here than on the Copies list's *not offered on X* worklist, which happily
shows you a copy still in the post — you can write a listing ahead of a parcel. A bulk lot is a
hundred pieces you count into one envelope now, and the offer refuses to go live around a copy that
has not arrived, so a lot built from one could not be posted. Copies you have
not marked for sale are not in the pool at all — mark them in bulk on the [Copies list](inventory.md)
first if that is where your duplicates are sitting.

Then you narrow it: an **area** on the rail down the left side, a span of **issued years**, the
**conditions** and **formats** you will allow, the stamps' **[issue formats](collections.md#filtering-by-issue-format)**
— a lot of souvenir sheets is one tick — and a **maximum catalogue value per copy** so a dear stamp
cannot fall into a job lot by accident.

The rail's **+ sub-areas / this area only** toggle applies here as it does on every other list: pick
*Germany* with sub-areas on and the lot may be drawn from everything filed under it, turn it off and
only the copies sitting directly on *Germany* itself are in the pool. The lot is still named after
the area you picked either way.

A copy with **no catalogue value recorded** passes that ceiling and is counted. A missing value is a
gap in your data, not a figure, so it can be read neither as "cheap enough" nor as "too dear" — the
screen tells you how many such copies are in play instead, so you can see the risk before the offer
exists.

Then what the lot should come to. Both targets are **optional** and both are **ranges**:

- **Pieces** — how many copies.
- **Catalogue value** — what they add up to.

And two preferences:

- **Complete sets** — *Take whole* offers every set your pool can assemble the chance to go into the
  lot entire, before any single copy is picked; *Keep back* does the opposite and picks those copies
  last, so a set you could sell whole survives the lot; *Neutral* neither seeks nor avoids one.
- **Duplicates** — a cap on how many copies of one stamp the lot may hold, and whether to drain your
  **deepest piles first**, so the stamp you own once is the last thing to fall into a job lot.

A duplicate here means **a stamp, rolled up through its variants**: two copies of 226 and one of
226y are three of the same thing to a buyer.

### Saved criteria

Twelve controls is a lot to state, and most of it repeats: if you build job lots for a living you
build the same *kind* of lot over and over. **Save as…** on *The pick* keeps what is on screen under
a name, and the select beside it puts it all back.

What a saved set holds:

- the platform, with the listing type and, on Facebook, the group
- the issued-year span
- the conditions and formats you allow, and the issue formats
- the maximum catalogue value per copy
- both targets — the piece range and the catalogue-value range
- the complete-sets preference, the per-stamp cap and the duplicates preference
- the listing title and description templates

What it deliberately does **not** hold, and why:

- **The area**, and whether it brings its sub-areas. This is the thing you *change* between two lots
  of the same kind: one saved recipe — *about a hundred used pieces, nothing dearer than five,
  deepest piles first, at most two of a stamp* — is meant to run over Germany today and Poland
  tomorrow. Carrying the area would mean one saved set per area.
- **The roll, your pins and your rejections.** Those belong to one lot you are closing in on, not to
  a kind of lot. A saved set holding them would propose the same hundred copies for ever.

Applying a saved set replaces the recipe **whole**. A set that says nothing about the year span
clears the span you left over from the last lot rather than leaving it in — otherwise the same saved
name would mean different things depending on what happened to be on screen.

Change anything after applying and the select says **· edited**: what you are looking at is no longer
what the name says. Emptying a field counts — clear a template, a year or a target and the set can be
updated to leave it empty, so nothing a saved set holds is there for good. A template of nothing but
spaces is empty. **Update** overwrites it with what is on screen (and renames it if you want),
**Save as…** keeps it as a second one, and the ✕ deletes it. Deleting changes nothing else — the
criteria on screen stay put, and lots you already built from it are ordinary offers.

A kind of lot is usually listed in one place, so a saved set **selects its platform** too, with the
listing type and the Facebook group, and changing any of them counts as an edit. A set saved before
it could hold a platform leaves the platform on screen as it is; change it afterwards and **Update**
keeps the new one. If the platform a set was saved for has since been deleted, or its Facebook group
archived or deleted, the set loads without it and says so beside the select, leaving the choice to
you.

### Reading the pool before you pick

**What the pool holds**, the third block, answers your criteria **live** and before anything is
picked: how many copies are in the pool, how many different stamps, what they are worth, how many
carry no value at all, and how many complete sets the pool could assemble. Where you have set a
target, the figure is drawn against it.

Once you have proposed a lot every figure becomes a pair — **what the lot took, of what the pool
holds**: *26 of 26* copies, *0 of 2* complete sets. A figure only one side can answer says which side
it is about (*17 in the pool*). The note under each says the useful half: before a pick, whether the
pool can even reach your target; after one, where the pick actually landed.

The block **stays pinned to the top of the window** while you read down the lot, so what the pick came
to — and **Re-roll** — are still there a hundred rows in.

If you have set a per-stamp cap there is one more figure: **the largest lot the cap allows**. It is
an exact ceiling, not an estimate, and it is what catches a target of 100 against a pool that can
only physically yield 80 — before you have generated anything.

There is deliberately no "about N lots" figure. Dividing the pool by your target answers a different
question than it looks like it does: the cap and whole sets leave remainders that no later lot can
pick up.

### The proposal

**Propose a lot** picks one. It is random, and the roll is written into the address — so
**Re-roll** gives you a different lot from the same criteria, and you can look at several before
choosing one. Both buttons sit on the figures block, beside the numbers they change, and that block
stays pinned as you scroll.

The figures give you most of the *why* — the pieces and the catalogue value against their ranges, the
complete sets that went in whole, the copies with no catalogue value — and beside the catalogue
value sits the lot's **cost**: what its copies cost you, the two figures a lot's price is set
between. It is counted exactly as an [offer's cost](#what-a-set-is-worth) is: a
copy whose purchase lot is still open counts at its **estimated** cost and marks the figure `~`, muted
and italic, with the hover saying how many copies are estimated and naming any that have no figure
yet. A copy from an opening balance counts at its opening value, as on an offer, and the figure is
then labelled **Cost incl. opening value**; with no cost at all, the reason is written under the *—*.
Pinning, rejecting or re-rolling updates it with the rest of the figures. Each copy in the list shows
its own cost the same way, just before its catalogue value — the figures the lot's cost adds up: what
it cost you, its **opening value** (so labelled) when it came from an opening balance, `~` and the
estimate while its purchase lot is open, or *—* when there is nothing to count, with the hover
saying why. Above the list comes the
rest of it, stated rather than left to be noticed: the **sets that were left out** and what refused
them. A set your per-stamp cap would
have broken is named along with the stamp that blocked it: the cap is something you typed, and a
complete set is only a preference, so the cap wins.

The list itself is grouped the way the pick happened — pinned copies, then each set that went in
whole, then the singles that topped the lot up — and **within each group it is in catalogue order**,
which is the order the finished offer puts them in too. Each copy is drawn as a **full copy row**, the same
one the Copies list draws: the photograph, the area and issue, the catalogue numbers, the condition,
the catalogue value, where it is filed, and any trade promise attached to it. Deciding what
goes into a job lot is looking at the stamps, so the row you look at here is the one you look at
everywhere else.

That includes the **catalogue value**, which opens the quick price dialog the way it does everywhere
else — *+ catalog value* on a copy that has none, a click on one that has. It is worth having here:
this is the screen that counts the copies with no value and warns you about them, and pricing one
puts it straight back into the figures and the pick.

Copies **promised in an agreed trade** are kept in the lot and flagged. A draft competes for nothing,
and you may well be preparing the listing you will post the day the trade falls through — but the
offer will refuse to go live around them, so it is worth seeing now.

### Closing in on the lot you want

Two actions on every row, as icons on the row itself and in its **⋮** menu, next to a link to the
copy's own page:

- **Pin to the lot** keeps that copy through every re-roll. Pinned copies are taken first and eat the
  target from the top, and the row is tinted and chipped so you can see which ones they are.
- **Reject** means never propose this copy for this lot again.

Both survive a re-roll, which is what makes this a few rounds of closing in rather than a one-shot
generator. Everything — the criteria, the roll, the pins and the rejections — lives in the address,
so a refresh rebuilds exactly this screen and the link still works tomorrow.

If a pinned copy stops being listable between rounds — it sold, or you listed it somewhere else — it
is **named on screen** and left out, never quietly released.

### Creating the offer

**Create the offer** makes an ordinary **Preparing** offer on that platform holding **one set** with
the chosen copies. One set, not one per copy: a set is the thing a buyer buys,
and one set per copy would describe your lot as a hundred alternative listings.

Below the two templates, one line holds where and how the lot is sold. On Facebook it starts with
the **Facebook group** the lot is offered in, starting on the last one you used; a long group name is
shortened, and pointing at it shows it whole. The button stays greyed out until one is chosen. An auction takes the group's
starting price, increment and closing time — see [Facebook](facebook.md#without-the-form).

**Listing type**, beside the group — or alone on the line on any other platform — says whether the
lot is an **Auction** or a **Quick buy**. It starts on what the
offer would be anyway — the group's type on Facebook, the platform's default type elsewhere — and
choosing another Facebook group sets it back to that group's.

The lot is **picked again** as the offer is created. Between opening this screen and pressing the
button a copy may have been listed elsewhere or promised in a trade, so the offer is built from a
fresh look rather than from what is on your screen — and anything that dropped out is named.

### Building several lots in a row

The builder **stays open** after **Create the offer**, with every setting where you left it — the
area, the pool and the pick, the platform with its listing type and Facebook group, the title and the
description. A
confirmation names the new offer (*Offer #412 created · Open*); **Open** takes you there, or opens it
in a new tab with ⌘ or Ctrl.

The next lot is then **proposed from what is left**: the copies you just put into the offer are
listed there now, so they are out of the pool, and the figures and the proposal are read again
without them. Pins on those copies go with them; your rejections stay.

**Created in this sitting**, above *Create the offer*, lists the offers made since you opened the
builder, each with its piece count and a link to it. The list is cleared when you leave the screen.

### Naming the listing

The title and description sit directly under the figures, so you word them while the piece count and
the value are in front of you, and read the list below afterwards.

They are there **from the moment you open the builder**, before any lot is proposed, already holding
the suggested wording for your criteria — narrow to an area or a span of years and an untouched field
picks it up. Check them and correct them first if you like: whatever you write before **Propose a
lot** is what the proposal previews and what the offer is created with, and proposing again, or
re-rolling, leaves it as you wrote it. Until there is a lot the preview says it is waiting for one,
since there are no copies to fill the template with yet; where and how the lot is sold, and the
**Create the offer** button, appear with the lot.

They are **templates**, in the same `{token}` language a platform's own templates are written in, and
they preview against **this lot's copies** rather than random samples — so `{count}` shows the number
this listing will really carry, in the title as in the description. Both previews read exactly as the
offer will: the lot as the one set it is created as (a `{#set}…{/set}` block appears once, not once
per copy), in the platform's listing language. `{area}`, `{year}`, `{condition}` and `{count}` are the ones a job lot
is mostly made of; the rest of the vocabulary is there if you want it. The description lists the
[repeating blocks](platforms.md#description-and-private-note) as well — `{#copy}…{/copy}` to write one
line per copy, a condition legend, and the rest — exactly as a platform's description template does.
A name the preview could only print in your default language is listed under it as a link — click it
to enter the translation right there, as in a platform's [template builder](platforms.md#listing-templates).

Because they are templates, the wording **keeps following the offer**. Strike a copy that sold
somewhere else and the title re-reads at 99 by itself — which finished text could not do, and which
is why this stopped being finished text.

Two figures are deliberately **not** in the suggested wording: how many different stamps, and how
many complete sets. There is no token for either — both mean rolling variants up — so writing them in
would freeze a number that goes stale the moment a copy leaves. Both are in the figures bar right
above if you want to state them as of today.

They are saved as part of a [saved set of criteria](#saved-criteria): how a kind of lot is *worded*
repeats as much as how it is picked. A set keeps a field you **cleared** as cleared, so applying it
leaves that field blank for the platform's template, while a set saved with the suggestion still in
a field brings the suggestion back.

A template of your own is not decoration: the **platform's** template over a hundred unrelated stamps
comes out as a dozen catalogue-number ranges, which is longer than most platforms allow, and a text
over the limit blocks the offer's way to **Ready**. Leave a field blank and the platform's template
takes over instead — right for a single stamp, wrong for a lot.

The catalogue-value sum is deliberately **not** in the suggested description, and cannot be: there is
no token for it. It is the number a buyer decides on, so it is worth stating deliberately rather than
by default — and the figures bar has the true figure the moment you want to type it.

Everything after that is an ordinary offer: pricing, photos, the ready gate, publishing.

## Series from singles

A series is often listed **stamp by stamp** while it is still incomplete: three of a five-stamp set,
three single offers. When the two missing stamps arrive a week later, only those two show up as *not
offered* — nothing tells you that together with the three singles already up, the whole series could
now go out as one offer. **Series from singles** tells you.

### Choosing the platform

Pick the **platform** first. The question only makes sense for one marketplace at a time: a series and
its singles compete for the same buyers, so a single offer on another platform is not counted. The
platform is written into the address, so a refresh or a link lands on the same answer.

### What is listed

A series here is a **checklist** — one of an issue's sets. It is listed when two kinds of copy on that
platform, taken together, cover every stamp of it:

- **Available copies** — the same *not offered there yet* the [Lot builder](#building-a-bulk-lot)
  draws from: still in the collection, marked for sale, arrived and sorted, not already in an open
  offer on that platform, not under bid anywhere, and not set aside as never-on-that-platform.
- **Singles** — a copy that is the **only copy in its set**, in an offer on that platform that is
  **Preparing**, **Ready**, **Active** or **Paused**.

**A copy you no longer have never fills a place**, whichever of the two it would otherwise count as:
one that has **sold**, gone to a partner in a **closed trade**, or been **written off**. That holds
even when the offer it sold through was never moved out of **Active** — a sold copy is still sold. A
series complete only thanks to such a copy is not listed; one that stays complete without it is
listed with the copies you still have.

"Covers" means what it means in the lot builder: a copy of a **variant** covers its parent's place.
Condition, certificate and format are different — see the next section.

### One condition, certificate and format per series

A buyer looks for a set in **one** condition, so by default a series here holds copies of **one
condition, one certificate status and one format** — all MNH, all without a certificate, all
singles, say. A checklist that could be completed in two ways, for example once in MNH and once in
used, is listed **twice**: two cards, each naming what it holds in its heading (*Mint Never Hinged ·
No certificate · Single*). Whether a series is already complete out of the available copies alone is
asked of that card's copies too.

The **Copies** band under the platform steers it:

- **A series may mix** — one switch each for **Conditions**, **Certificates** and **Formats**. Turn one
  on and a series may combine values on **that** axis only: with *Conditions* on, an MNH stamp and a
  used one can make one series, but a certified copy and an uncertified one still cannot. The heading
  then names only the axes that are not mixed. The *Certificates* and *Formats* switches appear only
  when the collection defines certificate statuses or formats.
- **Filters** for **condition**, **certificate**, **format**, **subtype** and **[issue
  format](collections.md#filtering-by-issue-format)**, each a multi-select like the ones on the
  [Copies list](inventory.md). *No certificate*, *Single*, *No subtype* and *Stamp (none)* can be
  ticked like any other value. A filter narrows the copies **before** a series counts as complete, so
  a series complete only thanks to a copy the filter leaves out is not listed. Filters and switches
  combine plainly: filtering to MNH and MH with *Conditions* off gives separate MNH and MH cards; with
  it on, one card may hold both.

A copy of a **variant** still fills its parent's place whatever the switches say; the subtype filter is
how to narrow that (tick *No subtype* to leave the variants out).

The filters and switches are written into the address with the platform, so a refresh or a shared
link opens the screen as you left it.

Four things are deliberately **not** listed:

- A checklist of **one stamp**. The single offer holding that stamp already is the whole series, so
  composing it would only make a second offer of the same thing — whether the stamp is offered on its
  own or not offered yet.
- A series the **available copies complete on their own**. Nothing has to be taken out of an offer for
  that one; the lot builder offers it whole already.
- A series **still missing a stamp** even after the singles are counted.
- Anything resting on a copy that is **not really a single**: a copy in an offer that is **in active
  bidding** (a bid commits the copy, on whichever platform it is), a copy inside a set with other
  copies (a pair, or a partial series — it is already part of something else), or a copy in a **Sold**
  or **Withdrawn** offer.

### Reading a series

Each series is a card headed by its issue and checklist name, with one row per stamp in the
checklist's own order. Beside each stamp is **every copy that could fill its place**: the copy number,
its condition, and either *not offered here yet* or the single offer holding it — its number, its
name and its state, each a link. A copy that is a variant of the listed stamp says which variant.

**Every copy shows its photo**, beside its line, because which copy suits the set — centring, colour,
cancel, freshness — is judged by looking at it. Rest the pointer on a photo to see it larger, or click
it to open it full size; neither changes which copy is chosen. A copy without a photo says *No photo*.

**Identical copies share one line.** Copies of the same stamp (a variant counts as its own stamp here),
in the same condition, certificate status and format, **and from the same place** — the same single
offer, or all *not offered here yet* — are collapsed into one line with a count: fourteen used copies
alone in one offer read as one line marked **×14**. Copies in different offers are never collapsed
together, because which offer changes is part of the choice. **Show all** opens the line into its
copies, and **collapse** folds them back.

A copy **promised in an agreed trade** still fills its place and is chipped **Promised · #N**, as on the Copies list.
It is not left out: a draft competes for nothing, but an offer holding it cannot go live while the
trade stands.

The card's heading also says **how many offers would change** — *at least N, M of them live* (Active or
Paused). Where more than one copy could fill a place, the figure assumes the cheapest choice in
offers: an available copy first, since it changes no offer at all, then the fewest offers, and among
those the fewest live ones. Choose differently and more offers change. The figure follows your
choices as you make them: a copy you pick counts as itself, and once every place has a copy it drops
the *at least* and is the exact number.

### Composing a series as one offer

Each card ends with **Compose one offer…**. It turns the singles and the available copies into one
offer holding the whole series, in one step, instead of editing each single offer by hand and
composing the series offer afterwards.

- **Choose the copies.** Only the card's own copies are offered — never a copy of another card's
  condition, certificate or format. Where only one copy can fill a stamp's place, it is taken as is. Where
  several can, each line has a radio button and **you pick** — nothing is chosen for you, because the app
  does not rank conditions. Picking a **collapsed line** chooses one named copy, the one with the
  **lowest number**, and the line says so; open it with **Show all** to choose a different one — the
  line then says the copy was chosen from the group. The button stays disabled until every place has a
  copy.
- **Or choose one of each.** While any place is still open, **Choose one of each** beside the button
  fills **every open place** in one click. It never replaces a copy you picked yourself, and every
  choice can still be changed afterwards. What it picks is mechanical, not a judgement of quality —
  the copies of one card already share condition, certificate and format: a copy **not offered here
  yet** first, so no offer has to change; otherwise the copy that keeps the heading's count of offers
  that would change lowest; among equals, the **lowest number**, the copy a collapsed line names. The
  photos down the card's left edge and the heading update at once, so look before composing.
- **See the set.** Each stamp's row starts with the photo of the copy chosen for it (*Not chosen* until
  you pick), so the column down the card's left edge is the set you are putting together.
- **See where it goes.** Once every place has a copy, the card says whether an offer on the platform
  **already lists this series** — the same stamps in the same conditions, counted the way the Copies
  list warns about a similar offer, an umbrella stamp counted as the variant it will be listed as. If
  one does, the card says **Would be added to #N**: composing adds the series to that offer as **one
  more set**, so its quantity grows by one, instead of making a second offer the marketplace would
  refuse. An offer in **active bidding** never receives a set; the card names it and proposes a new
  offer instead.
- **Check the outcome.** The dialog names the series, its number of copies and the platform on one
  line, then shows **where the series goes** as cards side by side, the chosen one outlined: **Add to
  #N** for the offer that already lists it — with its status, its title, the quantity change
  (*Quantity 1 → 2*) and, when it is live, that its listing needs updating — proposed on the
  **lowest-numbered** one when there are several, and **New offer**, created as **Preparing**, if you
  want them kept apart. Click a card to choose it. When no offer lists the series, **New offer** is the
  only card. A new offer on Facebook also asks for the **Facebook group** inside its card, and
  **Compose offer** waits until one is chosen ([Facebook](facebook.md#without-the-form)).
  Below the cards, the **single offers the series is taken from** are a compact table — offer number
  (a link to the offer), title (cut to one line; hover to read it whole), status, and what is left
  **After**: *empty*, *keeps 2 sets*, or *withdrawn*. What happens to them is said **once**, above
  the table, naming how many offers it covers — *All 8 are live and end up empty. They stay Active
  and appear in Needs action: take each listing down on Colnect, then withdraw the offer.* When the
  offers differ, each kind gets its own note (live and emptied, live and keeping other sets, never
  listed and withdrawn); an offer that is not live and keeps other sets needs no note. A long table
  scrolls inside the dialog, so the cards and the buttons stay in view.
- **Compose.** The series goes into the offer — the new one, or the one it was added to, which
  is flagged **Changed since listed** if it is live — holding exactly the copies you chose — from a collapsed line or
  an opened one alike. For every chosen copy that came from a single offer, only **its
  own one-copy set** is taken out of that offer; the offer's other sets stay where they are.

The app does not touch the listings on the marketplace, so what happens to an offer that loses a set
depends on whether it is up there:

- **A live offer** (Active or Paused) is flagged **Changed since listed**, as after any other change
  to a listing that is up, and appears under **Needs action**. If it kept other sets, update the
  listing on the platform. **If nothing is left in it, it is not withdrawn**: it stays Active or
  Paused, carries a **No sets left** badge, and stays in Needs action — **Mark listing up to date**
  is refused on it, because an empty listing can only come down. Take the listing down on the
  platform, then **withdraw the offer** yourself; that is what takes it off the list.
- **An offer never listed** (Preparing or Ready) keeps its other sets, or, left with nothing, is
  **withdrawn** — there is no listing anywhere to take down.

Before this was changed, composing withdrew a live offer it emptied, and its listing may still be up
on the platform. Those offers carry the **No sets left** badge too: select the **Withdrawn** state
chip on the Offers list to find them, then close their listings on the platform.

**The copies are checked again when you compose.** If a chosen copy is no longer a candidate by then
— it sold (even if its offer is still Active), went into active bidding, was put into another set, is
no longer in the collection, or no longer matches the card's condition, certificate or format — the
series is **not** composed: the message names the copy, and nothing is changed. The same goes for the
offers that already list the series: if one of them has appeared or gone since the screen was read, or
the one you are adding to changed its status, its sets or its bidding, the message names that offer
and nothing is changed. Nothing is written
halfway, either: the new offer exists only together with the sets leaving their old offers.

### Composing several series in a row

The screen **stays open** after **Compose offer**, with every setting where you left it — the
platform, the copy filters and what a series may mix, the specialised-checklists switch, and the
Facebook group the next new offer starts on. A confirmation names the offer (*Offer #412 created*, or
*Series added to offer #412*); **Open** takes you there, or opens it in a new tab with ⌘ or Ctrl.

The series are then **read again**. The copies you just composed now sit together in one set on this
platform, so they are no longer proposed for any series — the card you composed goes, unless other
copies could make up the series again, and any other card that was counting on one of those copies
is redrawn without it.

**Created in this sitting**, above the series, lists the offers composed since you opened the
screen, each with the series it took and a link to it. The list is cleared when you leave the screen.

### Composing every series at once

When more than one series is listed, **Compose all N series…** above the cards composes them all
after one confirmation, instead of one dialog per card.

- **Each series is composed as its own card would**, with every default taken: the copies you already
  chose on a card stay; every place still open is filled the way **Choose one of each** fills it; and
  the series goes into the offer that **already lists it** (the lowest-numbered one) where there is
  one, otherwise into a **new Preparing offer**. To send a series somewhere else, compose it from its
  card instead.
- **The dialog** lists every series — its name and combination, how many copies, where it goes
  (*New offer* or *Add to #N*), and how many single offers it changes, with how many of them are
  live. What happens to those offers is said once above the table, counting each offer once: live
  offers that end up empty, live offers that keep other sets, and offers never listed that are
  withdrawn. On Facebook it asks once for the **Facebook group** of the new offers.
- **Compose N series** then composes them **one after another**. Each series is **read again just
  before it is composed**, so a copy or an offer an earlier series took never trips up a later one: a
  series no longer complete by then is **skipped**, and one the app refuses is named with the reason;
  either way the others carry on. The table shows the outcome of each — the offer it created or was
  added to, as a link — and the offers appear under **Created in this sitting**.

## Listing — preparing, readying and posting offers

After a bulk generation leaves dozens of offers in **Preparing**, getting them live — open an offer,
set its price, mark it ready, open the platform's form, fill it in, next — is the slow part. The
**Listing** screen is that whole sitting in one place: every offer still being prepared and every
Ready one, one row each, so you price them, mark them ready and list them without opening forty offer
screens.

### Preparing, Ready or Both

The tabs at the top choose which offers are listed — **Preparing**, **Ready**, or **Both** (the
default) — each with how many offers it holds under the other filters. On **Both** every row names its
state. The filters, the ticks and the actions are the same on every tab.

**Ready for listing** shows every offer you could list right now: the Ready ones, and the ones still
being prepared whose requirements are all met — priced, every stamp linked and with a catalogue price,
covers checked, texts within the platform's limits and no set sold elsewhere. A Ready offer one of whose
stamps has lost its catalogue price since is left out too. Missing photos do not keep an offer out:
**List on …** makes them and marks the offer ready on the way, so there is no need to press **Mark
ready** first. Its count shows while the tab is open, and every row names its state. **No price yet**
and the links filter are not offered on this tab, since its offers are all priced and linked; they
come back as you left them on the other tabs.

**Price review** (with a Colnect platform) lists the **active and paused** Colnect offers whose price
is due for a fresh look; see [Reviewing live prices](pricing-strategies.md#reviewing-live-prices). Its
**Due because** and **Colnect read** filters narrow it, and **Review prices** replaces Apply pricing.
Its offers are already live on Colnect and linked, so the bar has no **Link all** and no **List on
Colnect** there: it keeps **Check Colnect market**, **Review prices** and, under **More**, **Mark
reviewed, price kept** and **Check covers**.

**The filters are remembered** per collection in this browser: the tab, **No price yet**, the links
filter and the Facebook group, together with the area, year and platform, so coming back to Listing
picks up where you left it. A link that names a filter still wins over the remembered one.

Each row shows:

- **Pictures of the stamps** — up to three, then *+N*: the offer's generated listing photos once it
  has any, and until then each copy's own photo. Rest the pointer on one to see it larger; click it to open them all full size.
- **What the offer is** — its number (a link to the offer), its title, the platform and Facebook group,
  how many sets and copies it holds, and the **conditions** of those copies, each with how many are in
  it (*MNH ×3*, *MH ×1*), coloured as condition chips are everywhere. Clicking anywhere else on the
  row opens the offer.
- **What still stops it from being marked ready** — short chips: **No price** (**No starting price**
  on an auction), **N unlinked** for stamps with no catalogue item-ID on the platform yet,
  **No catalogue price** (**N without catalogue price**) for stamps with no catalogue price in the
  copy's condition — an offer that cannot be valued is neither priced nor listed, so fill the price in
  on the stamp's own screen first,
  **Covers N** for photos not yet checked for symbols, and the short name of any other reason the
  offer's own **Mark ready** button gives (a text over the platform's limit, a set sold elsewhere).
  Hover a chip for the full sentence and what to do about it. **Covers N** opens the covers walk
  right there — see [Checking covers](#checking-covers) — and beside **N unlinked** a **⚡ Link all**
  button fills the missing item-IDs (see [Linking the stamps](#linking-the-stamps)). Missing or
  out-of-date photos are not a reason: a grey **Photos on Mark ready** note says **Mark ready**
  generates them itself. A row with nothing in the way shows a green **Ready to mark**.
- **The price table, compact** — the same figures as on the offer's own screen
  ([the price table](#the-price-table)), side by side: **Minimum**, **Catalogue**, **Estimated** (the
  suggestion, in colour), **Market** and **Cost**, each per set with the profit it would make over the
  cost underneath. Hover a name for what the figure is. A figure that does not exist shows **—**.
  A **—** under **Catalogue** is a link: it opens **Fill catalogue values** for the offer's copies
  with no value, one field per stamp and condition, and the row's figures follow as soon as you save.
  Where the only copy without a value is a stamp whose variant is not known and none of its variants
  has a price, the link opens **Price variants** instead — the variant price grid over that stamp's
  variants at the copy's condition, the same one the offer's Items window opens — since such a copy
  takes its value from its variants. If the window itself has nothing to ask, a short note says so.
  When any offer on the screen has a **Market trend**, every row shows that column after Market —
  **—** where the offer has none. Every column has the same width on every row, so the figures line
  up down the list.
- **Your price** — the field after the figures. On an auction it is the **starting price**.
- **The row's own actions**, at its end — see [Listing an offer from its row](#listing-an-offer-from-its-row).
- **Colnect** — a column between Market and Cost, shown once any offer on the screen is on Colnect
  (**—** on the rows of other offers): what Colnect's market asks for the offer's stamps in the offer's
  own condition, as **lowest / median**, once you have read it (see
  [Colnect market prices](#colnect-market-prices)). Market stays what your recorded sales paid;
  Colnect is what sellers ask now. For an offer of several stamps (a set) the figures are the
  **whole offer**: each stamp's lowest price and median added up, and the note under them says
  **N of M stamps ▾** — click it to see the stamps one by one in a popup. When only some of the
  stamps have a Colnect price, the figures and the note turn amber with a ⚠ in front: the sum then
  covers only those stamps and is **not** the whole set's price. When Colnect has no offers for
  any of the set's stamps, the note says **no offers**, as it does for a single stamp. Click a figure to price the
  offer just under it. **↗** beside the column's name opens Colnect's market page for the offer's
  first stamp in a new tab; in the popup, **↗** beside each stamp opens that stamp's market in the
  offer's condition, and beside *Whole set on Colnect* the listing itself.

### Listing an offer from its row

A row has no **List on** or **Mark ready** button of its own: nobody lists row by row, so those live
in the bar above the list. To list a single offer, **tick its row** and press **⚡ List on <platform> (1)**
in the bar (or **Mark ready (1)** under **More**); it does exactly what it does for many — see
[Acting on several offers](#acting-on-several-offers). A **Ready** row keeps the actions for a
listing you make by hand:

- **Kit…** opens the offer's [posting kit](#the-posting-kit) in a window, for a platform
  you fill in by hand.
- **Publish…** marks the offer live and records its listing address, for a listing you
  posted yourself — see [Publishing](#publishing).
- **⋮** — **Open offer**, or **Back to preparing** (see
  [When something turns out to be missing](#when-something-turns-out-to-be-missing)).

On the **Preparing** tab the rows have no action column at all, so the title and figures get the room.

The Assistant's report on a run — what it filled and what it skipped — appears under the row.

### Correcting a title

Click a row's title to edit it, as on the offer's own screen: **Enter** or a click elsewhere saves it,
**Escape** puts back what was there, and clearing it goes back to the offer's derived name. A title
over the platform's limit shows among the reasons the offer cannot be marked ready.

When the platform lists in another language and the title still follows its template, any name the
title prints untranslated is flagged under it (*No Polish translation — the title prints the default
text for Netherlands → Polish*). Click a name to enter its translation right there; the title is
generated again with it. A title you wrote by hand is never flagged — it holds your words, not the
template's names.

### Looking at the copies

**Copies (N)…** on a row opens the offer's copies in a window, set by set, as full copy rows — photo,
catalogue numbers, condition, faults, certificate, location and catalogue value — so you can see what
exactly you are pricing without leaving the screen. Click a copy to open its own page; close the
window to go back to the list where you were.

### Linking the stamps

On a platform with its own catalogue (Colnect), **Items (N)…** on a row opens the offer's
[Items card](#filling-the-missing-item-ids-without-leaving-the-offer) in a window — the same card as
on the offer's own screen: each stamp with its item-ID, links to the item in the platform's
**Catalog** and **Market**, **Search**, **Link**, **Enter ID**, and **Edit stamp…** and **Listed as…** in
each row's ⋯ menu, and
**⚡ Link all** in its heading.

**⚡ Link all** beside a row's **N unlinked** chip links that offer's stamps without opening any window,
so you can carry on with the next rows while it runs. The Assistant opens the Colnect search for one
stamp at a time; once you match it there, the match is saved, the Colnect tab closes and the next
search opens. A strip above the list says which stamp is open, how many offers are done (*2 of 5 offers
done*) and how many stamps wait, with **Skip to next stamp** and **Stop**. It is offered while the
Assistant is connected.

You can press **⚡ Link all** on several rows one after another: they wait in the order you pressed them,
ahead of anything **Link all (N)** added. Only a search that is **already open** gives way: press another
row then, and that row starts at once, while the search you left unfinished is skipped (its Colnect tab
stays open).

**Every row in the walk says where it stands**, in a line under it from the moment you press:

- *Waiting to be linked*: its turn has not come. Its button reads **Link now** and puts it next.
- *Linking Mi 2983: …*: its search is being opened, waits for the Colnect pace, or is open and waits for
  your match. Once the search is open, the button reads **Start over** and opens the row's searches again,
  for a Colnect tab you closed by mistake, say. Before that a second press does nothing.
- *Linked*, *Skipped, not linked*, or *Not linked* with the reason: the offer's stamps could not be read,
  there is nothing to search Colnect for, the search could not be opened, or the match you made was on
  another stamp. Press the row's button to try again. A skipped stamp you match later in its open tab
  turns to *Linked*.

The results stay on the rows until you press **Dismiss** on the strip. The browser tab's title shows the
progress too, as you are usually on the Colnect tab.

To link several offers at once, tick them and press **Link all (N)** on the selection bar: their
unlinked stamps join the same walk in list order. A stamp you cannot link (Colnect has no such item, say) never holds the walk up: press **Skip to next stamp**
and the next search opens.

So that Colnect never sees pages opened faster than a person would open them, the walk keeps
**3 to 5 seconds** at least between two searches it opens. The time is counted from one search opening to the
next, so the time you spend matching on a page counts: if you took longer than that, the next search
opens at once. Otherwise the strip counts down (*next search in 3 s*) until it opens.

Keep the Listing screen open until the walk ends — in a background tab is fine. Each match is saved
the moment you make it, but it is this screen that hands the Assistant the next search, so leaving it
stops the stamps still waiting (the ones already linked stay linked).

To see which offers still need linking, use the **Colnect links** filter above the list (shown when
the platform filter is set to a platform with its own catalogue): **All**, **Linked** — every stamp
has its item-ID — or **Missing links** — at least one does not. A stamp of unknown variant whose
variants are not all priced counts as linked here: what it is missing is a price, not a link (its row
says *N variants are unpriced*).

### Checking covers

On a platform that needs [symbols covered](#covering-symbols), an offer whose photos have not all been
checked shows **Check covers (N)** among its reasons, N being how many photos are left. Click it to go
through them right there — the same walk as **Check N photos** on the offer's own screen, with the
same keys, the covers carried from one photo to the next, and **Nothing to cover on the remaining N
photos** for material that shows nothing to hide. When you close it, the row shows what is still in
the way; with **Regenerate photos when done** ticked, the offer's images are made again with the
covers.

To cover a series spread over many offers in one sitting, tick them and press **Check covers** above
the list. It walks every unchecked photo of the ticked offers in one go, offer after offer in the
list's order, each photo named with its offer's number — so the covers you draw on one stamp are
proposed on the next one's photo even when it belongs to the next offer. **Nothing to cover on this
offer's remaining N photos** marks the current offer's only. Photos of copies from areas that carry no
forbidden symbols are not part of this walk; open the offer itself to cover one of those.

### Setting the prices

Type a price into a row's field and press **Enter** or **Tab**: the price is saved and the cursor moves
to the next row's field, so you can work down the list without touching the mouse; **Shift+Tab** goes
back to the previous row's. Tab from the last price, or Shift+Tab from the first, goes on to the next
control on the page as usual. A click elsewhere saves the price too; **Escape** puts back what was there. The profit under the field
follows what you type, so you see what a price would make before you save it. A sum such as `12*0.8`
is worked out when you leave the field.

Click any figure in the table — the estimate, the catalogue value, the minimum — to use it as the
price, exactly as on the offer's own screen.

The way you decide a price — *no offers on Colnect: the estimate; otherwise a cent under the lowest* —
can be written down once as a [pricing strategy](pricing-strategies.md), under **Offers → Pricing
strategies**, and run on the ticked offers with **Apply pricing** (below).

### Colnect market prices

An offer on Colnect shows a **Colnect** column in its prices for what Colnect's market asks. Nothing is read until
you ask, so opening or scrolling the screen sends no request to Colnect:

- **Check** in a row's Colnect column (it says *not read* under it) reads that offer, through the
  [Assistant](assistant.md#reading-the-colnect-market) in your own Colnect session — the same read as
  **Check Colnect market** on the offer's own screen, which shows it too.
- Once read, the column shows the **lowest** price and the **median** **in the offer's own condition**,
  and under them how many offers Colnect has (for a set, *N of M stamps ▾*, whose popup gives each
  stamp's lowest, median and offers; amber with a ⚠ when not every stamp has a price); your own Colnect listings are left out and counted apart
  (*+1 yours*). A read that failed says *read failed* there; hover it for why. The other conditions and the dot strips are on the offer's own screen.
- Click the lowest or the median to price the offer one step under it — the same step as on the
  offer's screen (the Colnect platform's **market price step**, 0.01 when none is set).
- The ↻ beside the column's name reads the offer again; hover it for when it was last read.
- A small amber **!** before the figure says the lowest needs a look (a single stamp's lowest is
  drawn amber too): **lowest is an outlier** (far below the other offers) or **may be a set** (the
  seller's note on that listing says it is more than one stamp — a whole set listed under one stamp);
  hover it to see which. Click it to see the listing and either **leave this offer out** of the
  figures or **keep it**; a muted **−N** beside it shows the ones you left out, each with **Put it
  back**. The column is as wide on every row, so the price columns line up down the list; a note too
  long for it is cut. See [A whole set listed as one
  stamp](pricing-strategies.md#a-whole-set-listed-as-one-stamp).
- For a set, a Colnect lot of exactly the offer's stamps counts as one more price of the whole offer:
  *· N whole-set offers* beside *N of M stamps*. See [A lot that is your whole
  offer](pricing-strategies.md#a-lot-that-is-your-whole-offer).

A row whose stamps are not linked to Colnect yet says *not linked* there: link them first. A row whose
only stamp is of unknown variant, with its variants not all priced, says *variant unknown*: which
variant it lists under — and so which Colnect item to read — is not known until every variant is
priced, so price them first.

### Acting on several offers

Tick offers, or tick the box above the list to select every row loaded so far. That bar stays at the
top of the window as you scroll, and its actions fit on one line: the pricing strategy with **Apply
pricing**, **Link all**, **Check Colnect market** and **List on <platform>** are buttons; **Use estimated
price** and **Use cost as price** are in the strategy's menu (the ▾ beside its name — or a **Price** menu
while no strategy is saved); **Mark ready**, **Check covers**, **Regenerate photos**, the downloads and
**Delete offers** are under **More**. These actions act on the ticked offers in view:

- **Apply pricing** runs a saved [pricing strategy](pricing-strategies.md#running-a-strategy-on-listing)
  — your own rules — on the ticked offers. The half before it names the strategy (the default one
  until you pick another from its menu). The button opens a **preview** first: every ticked offer with
  the price it has, the price it would get and the rule that decided, and the offers the strategy
  cannot price with the reason. Nothing is set until you press **Set N prices** there. It re-prices
  offers that already have a price too, unless you tick **Only offers without a price**. With no
  strategy saved yet, a link to the **Pricing strategies** screen stands in its place.
- **Use estimated price** gives every ticked offer that has **no price yet** its estimated value. Offers
  that already have a price keep it, so you only need to type the exceptions. The count on the button
  says how many it will price. An offer whose Estimated covers only some of its stamps (*partial*, see
  the price table) is not priced: it is named under the bar with how many of its stamps have a
  catalogue value.
- **Use cost as price** does the same with what the offer's copies cost (the price table's **Cost**).
  An offer with no known cost is skipped and named under the bar.
- **Clear prices** (in the same menu, below the two figures) empties the price of the ticked offers
  still being prepared — the asking price, or an auction's starting price — so a batch can be priced
  again from nothing. It asks first, naming how many it will clear. Only the price in the app changes;
  nothing is sent to Colnect. **Ready** offers keep their price (send one back to Preparing first), and
  they are named under the bar with the offers that had no price.
- Neither ever sets a price **below the platform's minimum price**: a lower figure is raised to the
  minimum, and the message at the end says how many were raised. While either runs, its button counts
  the offers done (*Pricing 5/20…*); **Mark ready** likewise says *Marking … ready…* while it works.
- **Check covers** walks the ticked offers' photos not yet checked for symbols in one pass — see
  [Checking covers](#checking-covers). The count on the button says how many photos are left.
- **Check Colnect market** (shown when the list holds Colnect offers) reads Colnect's market for the
  ticked offers whose stamps are linked to Colnect — **all of them, one after another**, 2 to 4 seconds
  apart (a random pause each time, so Colnect does not see a fixed rhythm). While it runs the button
  counts the offers done (*Reading Colnect market 12/180…*), and a row says *Waiting to read Colnect…*
  until its turn. **The run carries on with the tab in the background**: you can work in another tab or
  window, and the tab's own title counts along (*(12/180) Reading Colnect market · …*) so you see how
  far it got without switching back. If a read fails —
  the Assistant is not connected, Colnect is not signed in, the Colnect tab stopped answering, Colnect
  showed its *Human Challenge* page ([Assistant](assistant.md#reading-the-colnect-market)) — the run
  stops there and the row says why; a line under the bar says so too, at which offer and how many were
  not read, with **Resume** (read them, the one that failed first, at the same pace) and **Dismiss**.
  Nothing is read again until you press Resume. **Stop reading** above the list stops the offers still
  waiting.
- **Mark ready** moves the ticked offers still being prepared to **Ready**. Where only the photos are
  missing it generates them first, and the offer turns ready once they are done — the row says so while
  it waits. An offer that cannot be marked ready stays ticked and is named under the bar with the
  reason.
- **⚡ List on <platform> (N)** lists the ticked offers **one after another** — tick a single row to list
  just that one: a Preparing one gets its photos and is marked ready on the way, and the
  platform's form opens filled in. **The next form opens only after you have pressed Save on the
  platform** for the one before — nothing is ever submitted for you. A line above the rows follows
  the queue (*#4541: Waiting for you to save it on the platform · 3 queued · photos ready for the
  next 3 · 2 listed*), each row says how its own went, and a listed offer leaves the list as Active
  as soon as its listing is recorded — the rows keep up with the queue, step by step. **Skip** moves on without the form
  waiting for Save (it stays open on the platform), **Cancel queue** drops the offers not started yet,
  and a failure is written on its row while the queue carries on. Ticked offers that cannot be listed
  through the Assistant as they stand are left out, and a message says how many. While a form waits
  for your Save, the listing photos of the next ten offers are already being made, so the next form
  usually opens right after you save. You can see how far ahead they are: a waiting row says
  *Queued to list · making its photos…* and then *Queued to list · photos ready*, and the line above
  the rows counts the offers next in line whose photos are done (*photos ready for the next 3,
  making more…*). If a listing you saved could not be recorded here — Stamporama
  did not answer, or refused to activate the offer — its row says so **with the listing's address**
  on the platform, and the queue moves on; record it with **Publish…** and that address rather than
  posting it again (the platform refuses a second listing of the same item in the same condition).
  While the queue runs, the tab's title shows how far it has got (*(3/10) Listing · …*), and the page
  keeps going while you are on the platform's tab.
- **⚡ List all on <platform> (N)**, on **Ready for listing** with nothing ticked, does the same for
  **every offer on the tab** that the filters (platform, group, area, year) match — not only the rows
  loaded so far: the rest of the list is read first (the button says *Loading the list…*), then the
  offers are listed one after another in the list's order, under the same rules. The rows on the screen
  stay as you scrolled them, so the screen keeps up between forms as quickly as with ticked rows.
- **↻ Regenerate photos**, **↓ ZIP** and, on Delcampe, **↓ Easy Uploader bundle** — see
  [Batch photo actions](#batch-photo-actions) and [Exporting a Delcampe batch](#exporting-a-delcampe-batch).
- **Delete offers (N)**, last and in red, permanently removes the ticked offers and their sets after a
  confirmation, as **Delete** on the Offers list does. The copies stay in your inventory. An offer with
  a sold set is skipped, named under the bar and left ticked; withdraw it instead. The button waits
  while a listing or a **Link all** is running.

As on the Offers list, changing a filter never unticks anything: ticks the filter is hiding are kept,
and the actions only reach the rows you can see.

#### With nothing ticked: every offer the filters match

You do not have to tick anything. With no offer ticked the bar shows **Apply pricing**, **Use estimated
price**, **Use cost as price**, **Clear prices**, **Check covers**, **Link all**, **Check Colnect market**, **Mark ready**
and **↻ Regenerate photos**, and each then works on **every offer on the tab that the filters match**
(platform, group, area, year, *No price yet*, the links filter) — on every page, not only the rows
loaded so far. Pressing one reads the rest of the list first (the button says *Loading the list…*),
keeps the offers the action applies to, and asks before anything happens, naming how many it will
reach of how many match (*Check Colnect market for 37 offers? … 37 of the 120 offers the filters
match…*). **Apply pricing** asks through its own preview. Once you confirm, the action runs exactly as
it does for ticked offers, with the same progress on its button.

- **Check Colnect market** with nothing ticked reads only the offers that are **linked to Colnect and
  have no Colnect price read yet** — an offer read before is left alone (tick it to read it again).
  The reads are paced as above, 2 to 4 seconds apart, and **Stop reading** ends the run.
- When every page is already loaded, a button shows its count before you press it, and is greyed out
  when nothing it could do is left; otherwise it ends in *…* and the confirmation gives the count.
- **Delete offers**, **↓ ZIP** and the **Easy Uploader bundle** still need ticked offers: deleting cannot
  be undone, and an archive is built in one go. To list everything, use **List all** on **Ready for
  listing**.

### Filtering

- **Platform** — and, on Facebook, the **group**. The platform is the one the Offers list is filtered
  to, and changing it here changes it there.
- **Area** — the area tree on the left. An offer matches an area only when every copy it holds is
  inside it (or inside one of its sub-areas), so a narrowed sitting never hands you a listing half of
  which came from somewhere else.
- **Year** — the year rail beside the area tree, by decade, each year with how many offers it would
  show. As with the area, an offer counts under a year — and matches it — only when every copy is of
  that year, so an offer of 1950 and 1955 stamps is under neither. Switched to **By number**, the rail
  shows ranges of catalogue numbers by the same rule: an offer counts under a range only when every copy's
  number is in it. Your area and year are the same
  selection the Issues, Stamps and Inventory lists use, so they carry between them.
- **No price yet** — only the offers still without a price.
- **Colnect links** — see [Linking the stamps](#linking-the-stamps).
- **Colnect price** (shown while the list can hold Colnect offers) — only the Colnect offers whose
  Colnect market is in one state: **not read yet**, **no offers**, **offers for some stamps only** (a
  set where Colnect has offers for part of it), **offers for every stamp**, or one of the reasons
  nothing can be said yet — **a stamp not linked**, **variant not known yet**, **condition has no
  single grade**. These are the same states a [pricing strategy](pricing-strategies.md) asks about,
  so the filter shows exactly the offers a rule on that state would reach. Like the other filters it
  reaches every offer, not only the rows loaded, and it is remembered. **Lowest is an outlier** keeps the offers
  whose row's amber **!** says *lowest is an outlier*: on some stamp, Colnect's lowest offer is
  below half of the median of its other offers. **Lowest may be a set** keeps those whose **!** says
  *may be a set*.

  Two values at the top sort the read offers for bulk pricing: **No warnings** — the market was read
  (no offers, offers for some stamps or for every stamp: your strategy has rules for each) and no
  stamp carries an amber **!** you have not settled — and **Any warning**, the offers that do. Read
  the market with **Check Colnect market**, pick **No warnings** and **Apply pricing** with nothing
  ticked, then switch to **Any warning** and settle each **!** by hand (*Leave this offer out* or
  *keep it*); a settled offer moves to **No warnings** by itself.

The list loads more rows as you scroll.

### The posting kit

**Kit…** on a Ready row opens everything the platform's form wants in a window, each with its own copy
button:

- **Title** — the [generated listing title](#listing-title).
- **Price** — the asking price, with the suggested price (Estimated value) beside it for reference.
- **Description** — shown the way the platform will read it, in [its
  format](#description-format); the copy control offers formatted or source, as on the offer screen.
- **Private note** — only when the offer has one.

Both texts carry the same [character counter](#how-long-the-text-may-be) as on the offer screen, where
the platform states a limit — this is the last screen before the wording goes into the platform's own
form, so an over-long text is worth seeing here.
- **Photos** — the generated images in upload order, numbered as their files are named. Click a
  thumbnail for a full-size look, **↓** under it to save that one file, or **↓ ZIP** for the whole
  upload set at once. Images [held back](#holding-a-photo-back) or past the platform's limit are shown
  faded and left out of the ZIP, exactly as on the offer screen. An **Out of date** chip means the
  offer changed after these images were rendered — regenerate them from **Open offer ↗** before
  posting.

Anything that would stop the listing heads the window under **Cannot be listed yet**, each reason
naming where it is fixed. The kit is loaded when you open it, so a long list stays quick.

### Batch photo actions

The bar above the list carries two actions that work on **the ticked offers in view**:

- **↻ Regenerate photos** queues a re-render for every ticked offer, after a confirmation. Use it when
  a batch has gone [out of date](#when-the-offer-changes-afterwards) — sets sold from under it, a template changed — and you
  would otherwise open thirty offer screens to press Generate thirty times. Nothing happens
  immediately: the runs are queued and rendered in the background, and each row's pictures change as
  its run finishes. The images already stored keep being served
  throughout, so anything already uploaded to a live listing is untouched until its run completes.
  Offers with nothing to render — no collage numbers, or every set sold — are skipped, and the line
  above the list says how many.
- **↓ ZIP** downloads every ticked offer's upload set as a **single archive with one folder
  per offer**, named after the offer exactly as its own ZIP is. Offers with nothing to upload are left
  out, and the line above the list says how many were. As with the per-offer ZIP, images held back
  or past the platform's limit are not in it. A very large batch is refused with a message asking you
  to narrow it first — the archive is built in one go.

### Exporting a Delcampe batch

With **Delcampe** picked as the platform, the bar above the list carries one more action: **↓ Easy
Uploader bundle**, which builds the file Delcampe lists from — one CSV plus the pictures its rows name,
as one archive — for the ticked offers. It appears on no other platform, because it is Delcampe's own
format. See the [Delcampe guide](delcampe.md#uploading-a-batch) for what the rows carry, and for why
an offer that cannot be written stops the whole export rather than being quietly left out.

The batch stays **ready** after the export: uploading the file is a step this app cannot see. What
moves those offers to *active* is reading Delcampe's own active-items export back, under
**Marketplaces → Delcampe** — see [reading your listings back](delcampe.md#reading-your-listings-back).

### When something turns out to be missing

If you get into a listing and find the description is wrong, a scan is missing, or the price needs
another look, **⋮ → Back to preparing** on its row takes the offer back to **Preparing**: it leaves the
Ready tab and shows on the Preparing one. Nothing else changes: fix it and mark it ready again. Marking
ready is [reversible](#offer-lifecycle) from the Offers list too.

If an offer has no images yet, its kit says so rather than quietly offering an empty upload. **List on
…** generates them itself; for a listing by hand, **Mark ready** or the offer's screen generates them —
see [Generating the photos](#generating-the-photos).

### What the Assistant can't post

This applies to the platform you named as Colnect under
[**Settings → Colnect**](collections.md#colnect-platform). Every other platform is listed by hand,
and none of what follows is checked or shown for its offers: reporting a Colnect requirement on a
Delcampe listing would be noise about a form nobody is going to fill from here. Name no platform at
all and nothing is checked anywhere.

For the platform that is named, letting the [Assistant](assistant.md) fill its sale form needs
three things to be true of the offer, and the Listing row says so when one of them isn't — a chip
naming it, with the reasons spelled out in its hover and under **Cannot be listed yet** in the
[kit](#the-posting-kit). You find out here rather than half-way through a filled form.

- **Every stamp needs the platform's catalog item-ID.** The form is opened *on* the catalog items
  being sold, so a stamp the platform doesn't know is a form with nothing to point at. Match the named
  stamps with the Assistant on the platform's own catalog pages — that is what it already does. A
  stamp whose variant you haven't identified doesn't need matching: it is listed under its
  [cheapest variant](#a-stamp-whose-variant-you-havent-identified), and the fill report names the one
  each copy went under — provided **all** of its variants are priced, since otherwise which one is
  cheapest is guesswork. Where that fails you get **one of two reasons**, never a single vague line:
  the variants that carry no catalog price, each linking to its own screen, or the cheapest variant
  itself when that is what has no item-ID.
- **Every condition needs a grade on that platform.** The card names the conditions with none; map
  them under **Settings → Colnect** (see [Colnect condition mapping](collections.md#colnect-condition-mapping)). A
  blank is a legitimate answer for a condition the platform has no grade for — it just means offers
  using it are posted by hand.
- **The sets must be interchangeable.** A listing carries one quantity, and a quantity says "N of the
  same thing". Sets holding different stamps, or the same stamps in different conditions, are
  different goods and one listing would misdescribe them. Either make the sets match, or list them
  separately.

The same three checks also gate **Mark ready**: an offer on that platform stays in **Preparing**
until they pass, so you find out while you are still assembling it rather than in the middle of a
posting session. The quick-advance button on the offer's own screen stays where it is and is
**disabled with the reasons in its hover hint** — one short line per reason, with the stamps or
conditions at fault listed under it; the full explanation of each, and the links that fix it, are on
the listing card; marking it ready from the Offers list or the **⋮**
menu is refused with the same wording. Only that one step is gated — an offer already live can still
be paused, withdrawn or sold, and a platform naming no Assistant module is not checked at all.

These three gate the Assistant only. **Publish stays available**, and so does everything else on the
card: posting the form yourself is exactly what you do about a gap the Assistant can't fill.

### A text over the platform's cap

One more thing lands in the same place, on **every** platform rather than only the one named as
Colnect: a title, description or private note
[over the platform's cap](#how-long-the-text-may-be). It is reported on the card and it blocks
**Mark ready**, naming the text and by how much it is over.

It is not a fault in the stamps, so it is listed under the same neutral heading rather than as
something the Assistant can't do. The platform refuses the text whoever types it in, and where
listings are created from an uploaded file — [Delcampe](delcampe.md) — it refuses the *whole batch*
once it has been assembled. Nothing is shortened for you.

Because caps are read live, tightening one under
[Listing text limits](platforms.md#listing-text-limits) reaches offers that were marked Ready under
the old number. They stay Ready; their Listing row reports them, and the Delcampe export refuses
them by name.

### List via Assistant

Where the platform is the one named as Colnect and nothing on the list above is blocking it, the card
carries **⚡ List via Assistant** beside Publish. It is the same posting step with the typing done for
you: the [Assistant](assistant.md) opens the platform's sale form in a new tab and fills it in from
this offer — the items being sold, each copy's condition in the platform's own grades, the price, the
number of sets and the two texts, and finally the offer's own pictures.

**Nothing is submitted.** The form is filled and handed to you; you look it over and press the
platform's own button.

**The pictures are made first, if they need to be.** You don't have to generate them yourself before
pressing this. If the offer's listing photos have never been generated, or were rendered before you
last changed the offer, the run starts with them: the strip says *Generating this offer's listing
photos…*, it waits for the run the [Photos card](#generating-the-photos) would have shown you, and
then goes on to the form with the images it has just made. A run already under way is waited on
rather than started again. It is the offer's own photo plan, unchanged — the same collages, the same
order, the same names — so what reaches the marketplace is what the Photos card would have given you,
only without the trip.

If something is missing from the plan, it is **said and not hidden**: a group with no reverse scan
loses its back collage, and that is listed in the report strip beside the fields the Assistant
skipped. The listing still goes ahead with one picture fewer, because whether to go and scan the
backs is your decision and not the app's.

Two things do stop the run, and both say so instead of filling a form:

- the photo run **failed** — whatever it reported is in the strip, and the Photos card is where it is
  fixed;
- the photo run produced **nothing to upload** — a listing whose pictures are simply absent is not
  one you meant to post.

If the run is still going after a few minutes the strip stops waiting and tells you so. Nothing is
lost: the rendering carries on in the background, the Photos card follows it, and pressing the button
again once it is done picks up from there.

The pictures are attached **last**, once everything else is in — the same upload set, in the same
order and under the same names as the offer's ZIP. Colnect posts each one as it is handed over, so
going last is what keeps anything from reaching the marketplace before the form is complete in front
of you. Whatever can't be attached is named in the report below, and the ZIP is still there to drag
the rest in from.

When it is done the card says how it went, under the offer's line:

- the fields that were **filled**, named in one line;
- the fields that were **skipped**, one per line with the reason. A skip is not a failure — the rest
  of the form is still filled, and you finish that field in front of the form. A text over the
  platform's limit is skipped rather than cut short, for instance, because cutting it would mangle
  wording you chose.

Then press the platform's own Save. That is what takes the offer live: the Assistant reads the new
listing's own address off the page the platform lands on, and the offer moves **Ready → Active** with
its listing date stamped and that URL recorded — no Publish, and nothing pasted in by hand. On the
Listing screen the row leaves the list, so the next offer is right there; on the offer's own screen the
report says so and links to the live listing.

The marketplace's tab then **closes by itself** and the offer's tab is back in front, showing the
result — one less step per offer across a listing session. It stays open whenever something is left
to look at there (see [When you post it](assistant.md#when-you-post-it-the-offer-goes-live-by-itself)),
and the Assistant's Options can keep it open every time.

Until you post it, the offer is still **Ready** — the form was filled and not submitted. Abandon the
form and nothing changes here. And if the Assistant can't make out the listing's address after you
post it, it says so: **Publish** the offer here as usual, pasting the URL in or leaving it blank.

One offer goes at a time — the Assistant puts the marketplace's tab in front, so a second would be two
forms fighting over the same window. While one is running, the other rows' buttons say so.

The button is **disabled with the reason** rather than hidden when it can't be used: the offer has
something to fix, the Assistant isn't installed in this browser (or hasn't been
[connected](assistant.md#connecting-it-to-your-collection) to this instance), or another offer is
mid-listing.
It doesn't appear at all for a platform with no Assistant module, since there is no form it knows how
to fill.

The same button sits in the **offer's own header**, beside Activate, for a Ready offer — a single
listing is often posted from there rather than from a batch, and it behaves identically, report strip
and self-activation included. That header's own **▲ Activate** stays there for everything posted by
hand.

It is there while the offer is still **Preparing**, too, as soon as everything **Mark ready** asks
for is satisfied. Pressing it marks the offer ready and goes straight on to the form, because an
offer that passes every check is one you have finished assembling, and pressing **Mark ready** first
only to press this next decides nothing. The hover hint says what the press is about to do, in order.

**Missing photos are not one of the things that stop it** — nor do they stop **Mark ready** beside
it, which generates them and lets the offer turn Ready once they are done. This button goes one step
further, because generating them is the first thing it does: it makes the pictures, marks the offer
ready with them in place, and opens the form. What still
disables it is the rest of that list: a stamp with no item-ID, a condition the platform has no grade
for, sets that are not interchangeable, a text over the platform's cap. Those are yours to fix, and
**Mark ready**'s own hint is where they are listed. The [Listing](#listing-an-offer-from-its-row)
screen's **List on …** in its bar does the same for ticked Preparing rows.

### Update via Assistant

Once a listing is live, the way to change what it says is to go back to it — and an **Active** offer's
header carries **⟳ Update via Assistant** where the first button used to be. It opens the *edit* form
of the listing this offer is already posted as, at the address the offer records, and re-fills it from
the offer as it now stands: the price, the number of sets, both texts, each copy's condition and the
pictures.

It **reloads everything**, whether or not anything changed. Stamporama does not keep a copy of what
was last posted, so it makes no claim about which *fields* have drifted — leaving a field out because
it looked unchanged is how a listing quietly keeps an older value. (What it does track is the coarser
fact that *something* changed; see [Listings that no longer match](#listings-that-no-longer-match).)

The **pictures are replaced, not added to**: every picture already on the listing is deleted first and
the offer's current upload set goes up in its place, in the offer's own order. If one of the old
pictures will not go away, nothing new is uploaded and the report says so — a listing carrying two of
everything is worse than one you finish by hand.

Everything else works as the first listing does. Nothing is submitted; you look the form over and
press the platform's own Save. Saving changes nothing in Stamporama — the offer was Active before the
update and is Active after it, still carrying the same listing URL — so the report simply says the
listing was updated — and it clears the offer's **Changed since listed** flag, the update having just
put the current contents in front of buyers. The Colnect tab then closes and you are back on the offer,
exactly as after a [first listing](assistant.md#when-you-post-it-the-offer-goes-live-by-itself).

It is offered only where the platform's module can reach a live listing at all. **Colnect** can, since
it serves the same form at an edit address. Allegro's Assistant form is entered on the way to a *new*
listing and has no edit path, so an Allegro listing is corrected on Allegro's own screen. The button
is also absent on an Active offer with **no listing URL** recorded — there is no listing to go back to;
paste the address into the offer's header first.

The composition is **not** something an update can change. Selling some of the sets is a smaller
quantity, which the form does edit; an offer whose stamps are different is a different listing.

#### When sets have sold elsewhere

If the offer holds sets whose copies sold through **another** offer, the update **removes them first**
— one action instead of removing them, confirming and then updating. The button asks before it does
anything: its confirmation lists each set it will remove with the sale that took its copy (each sale is
a link), exactly as [removing them on their own](#removing-every-set-sold-elsewhere-at-once) does, and
that one confirmation covers both halves. Confirming takes those sets off the offer (the copies stay in
your inventory), regenerates the listing photos without them — the update waits for that — and then
hands the listing to the Assistant, re-filled with what is left.

If removing them would leave **nothing to sell**, there is nothing to update the listing to: the
confirmation removes nothing, says so and offers **Close via Assistant…** instead — the button the
header already highlights for such an offer.

### Close via Assistant

And the way down: an **Active** Colnect offer's header also carries **Close via Assistant**. After
you confirm, the Assistant closes the listing on Colnect and the offer is **withdrawn** here — the one
step instead of closing it on Colnect and then withdrawing it by hand. If Colnect does not confirm the
close, nothing changes and the dialog says why. The details are in the
[Assistant guide](assistant.md#closing-a-colnect-listing).

When the offer is on **Needs action**, the header **highlights the one of the two its situation calls
for**, with a short line beside it saying why:

- **Close via Assistant** when nothing in the offer is left to sell — every set has sold, through this
  offer or another one, or no set is left at all (*Last copy sold — close the listing*).
- **Update via Assistant** when something is still for sale (*Some copies sold elsewhere — update the
  listing*, or *Listing out of step — update it*). A copy that is only **in bidding** elsewhere has not
  sold, so it counts as still for sale.

The other button stays usable in its ordinary style — the highlight is a suggestion, not a lock. An
offer that is not on Needs action highlights neither.

### Updating and closing from the offers list

Bringing a batch of Colnect listings back in step does not need each offer opened. Filter the offers
list to **Needs action** and work from there:

- **One row at a time.** A Needs action Colnect row carries the action its offer's header would
  highlight — **Close via Assistant** or **Update via Assistant** — as a button beside its Needs action
  chip; hover it for the reason. The other action is in the row's **⋮**.
- **The ticked offers together.** With offers ticked, the selection bar offers **Close N via
  Assistant** and **Update N via Assistant**. Each runs only on the ticked offers it suits — a close on
  those with nothing left to sell, an update on those still selling something — and the button says how
  many that is. Ticked offers it does not suit are left alone and stay ticked.

Either way a confirmation comes first, saying what will happen and how many offers it covers. An
update removes the sets sold elsewhere first, exactly as the header's
[does](#when-sets-have-sold-elsewhere); a close withdraws the offer here once Colnect confirms.

The Assistant handles **one listing at a time**, so the list queues them and runs them one after
another. Each row says where it is — *Queued*, what is happening now (*Closing on Colnect…*,
*Waiting for you to save it on Colnect*), then *Closed*, *Updated* or *Failed:* with the reason — and
a line above the rows follows the queue as a whole:

- **Updates wait for you.** Each update opens the listing's edit form on Colnect, filled in, and the
  next one opens only once you have saved that one. If you decide not to save a form, **Stop waiting**
  moves the queue on without it.
- **The next updates are prepared ahead.** While you fill in and save one form, the next ten updates
  in the queue are made ready one after another: the sets sold elsewhere come off each offer, and then
  its listing photos are generated where they are missing or out of date, so the next form does not
  wait for either. The row of an offer that has lost sets says so (*Queued · 2 sets sold elsewhere
  removed*). Nothing changes on Colnect until you save that offer's form. If preparing an offer fails,
  it is tried again at the offer's turn, and the row says what went wrong.
- **Closes run by themselves**, a few seconds apart, so Colnect is never asked too quickly.
- **A failure stops nothing else.** The failed offer stays on Needs action with the reason on its row,
  and the rest of the queue carries on. Run its action again from the row to retry.
- **Cancel queue** drops the offers not started yet. The one running finishes first, so a listing is
  never left closed on Colnect while still Active here. An offer already prepared keeps what was done:
  its sets sold elsewhere stay removed, and it **stays on Needs action**, as *Changed since listed*,
  until you update its listing on Colnect. If the sale that took a removed set is cancelled later, the
  set does not come back by itself; add it to the offer again. The other offers stay exactly as they
  were.

Once the queue is done, the list refreshes and a message sums it up (*3 closed · 2 updated · 1
failed*); **Dismiss** clears the results from the rows. Like every action on the selection bar, it
only reaches the ticked offers **in view**.

### Publishing

**Publish…** on a Ready row of the Listing screen moves the offer **Ready → Active** and asks for the **listing URL** the
platform gave back. The URL is optional: some platforms only mint one once the listing is approved,
and the offer's **Edit offer** form takes it later. Publishing stamps the listing date to today, the
same as activating from anywhere else — correct it from **Edit offer** if you posted it on a different
day.

A published offer leaves the list immediately: it is Active now, and the list shows what is still
waiting, the next offer where the published one was.

## Listings that no longer match

A live listing is a copy of your offer sitting on somebody else's website, and it does not follow the
offer around. Add a set to an offer that is already up — which is exactly what happens when a new
arrival turns out to belong on a listing you already have — and the entry on the platform goes on
selling the old contents until you go back and change it.

Stamporama flags that. An **Active** or **Paused** offer whose contents, stated price or listing text
change after it went up carries a **Changed since listed** badge on the offer row, on the offer's own
page and anywhere else the offer is shown. The badge says when it started diverging, not when it was
last touched, so the ones that have been wrong longest read as such.

It has **no filter chip of its own**. A listing changed after it was posted is the same category of
problem as one holding a set that sold elsewhere — a live marketplace entry that is wrong, which only
you can put right — so the toolbar's **Needs action** chip selects both, and its count is the two
together. One question, one control, one number to get back to zero.

The bell reports it as its own group, **Changed since listed**, oldest divergence first; following
that group's link narrows the offers list to just these, and the chip that appears while it is on is
how you come back off it.

What raises it:

- a set added or removed, copies added to a set, a set renamed, sets or copies reordered;
- **part of the offer selling.** A listing at quantity 3 with one set sold is still up and still
  advertising three, and its generated images still show the copy that has gone (what the Assistant
  then types back into the form is **two**, counted off what is still there) — so recording that
  sale raises the flag exactly as editing the sets would, and regenerating the photos is usually part
  of the update you then push. Undoing the sale — deleting it, or taking that line off it — raises it
  again, the listing now understating what is there. A sale that sells the offer **out** raises
  nothing: that listing is over, not out of step;
- the asking price of a quick buy, or the **starting** price of an auction;
- the listing title, description or private note — edited by hand or regenerated.

What does **not**:

- anything on an offer that is not up. **Preparing** and **Ready** offers are being composed, and
  there is nothing on a platform to be out of step with;
- an **auction's current price**. That figure is where the bidding stands — an observation, not
  something you changed — so noting a bid never raises the flag, and neither does a platform sync;
- the **listing URL**, the platform, or the description format. Those say where the listing is and how
  Stamporama reads the text, not what the listing says;
- the **photos**. They have their own *Out of date* signal on the Photos card, which says the same kind
  of thing about the images and says it where the images are.

**Pausing does not clear it, and neither does resuming.** A pause is not a re-post; the entry that
goes back up is the same one.

Three things clear it:

- **⟳ Update via Assistant** saving an edit of the live listing — the flag exists to feed exactly this.
  It clears even if you closed the offer's page before the Assistant came back with the answer;
- publishing the offer, which is the listing and the record agreeing by definition;
- **Mark listing up to date** in the offer's own actions menu. Every platform Stamporama cannot reach
  needs this — you go and edit the listing yourself, then say so — and it is also the honest answer
  when the change turned out not to be worth going back for.

None of them clears it on a live offer with **no sets left** — the menu does not offer *Mark listing
up to date* there, and an update is not accepted either. A listing with nothing in it can only be
taken down, so the offer stays flagged until you **withdraw** it.

The flag is not carried by sold or withdrawn offers. What a closed listing said is a record, not a
claim.

## Quick buys that need refreshing

A quick buy that has been up a while sinks out of sight: a Facebook post a few days old is seen by
nobody, and a Delcampe listing slides down the results. The fix is to take it down and post it
again — and that is easy to forget without something telling you which ones are due.

So a platform can say **after how many days its quick buys need refreshing**. On most platforms it is
**Refresh quick buys after (days)** on the platform's [contact](contacts.md); on Facebook it is in
[Settings → Facebook](facebook.md#facebook-defaults), where each group follows it or sets its own.
Empty means never, which is what a platform such as Allegro wants.

An **active quick buy** that has been up at least that long carries an **Up N days · refresh** badge,
on the offer row and on the offer's own page, and the toolbar's **Needs refresh** chip narrows the
list to just these. Auctions are never marked — they end on their own — and neither is a paused
offer, which is in front of nobody anyway.

The days are counted from when the offer was **last posted**. Until it has been reposted that is its
listing date.

### Reposting

Once you have posted it again, choose **Repost…** from the offer's **⋮** menu (on Facebook, also on
the Facebook card of an offer posted alone) and paste the **new link**. The offer stays the same offer — the same
number, so buyers' messages and an `{offer}` in a Facebook post still match, and the same copies, so
nothing moves. What changes:

- the new link becomes the offer's listing link;
- today becomes its **last posted** date, shown on the offer's page beside the listing date, and the
  count of days starts again;
- the earlier link is kept, with the dates it was up, as an **Earlier post** beside the listing link;
- a **Changed since listed** flag clears, since what is posted now is what the offer says.

The **listing date** stays the day it was first listed, which is what the time an offer took to sell
is counted from.

If the platform holds the new post for approval, tick **Waiting for approval** in the **Repost**
dialog and paste the link to the pending post. The offer goes back to **Pending** — it is not marked
for refresh while it waits — and when you **Approve** it with the final link, the day of the approval
becomes its last posted date. The listing date still stays the first one.

On Facebook, a lot of a post with several lots reposts the **whole post**: every active quick buy in it
takes the new link. An auction in the same post is left as it is. The dialog also shows the post
text as it goes up again — the current template, not the text frozen when it was first posted — and
recording the repost freezes that text instead (see [Facebook](facebook.md#once-it-is-posted-the-text-stays-as-posted)).

## One active offer per copy, per platform

You should keep **at most one active offer per copy, per platform** — otherwise the same stamp
could sell twice on the same marketplace. When you add a copy that another active offer on that
platform already lists, Stamporama shows a **heads-up** naming that offer. It is only a warning:
you can proceed, but normally you would remove it from the other offer first. (Listing the same copy
on *different* platforms is exactly the point and is never flagged.)

The offer is named by its **title** where it has one, and by the label derived from its contents
where it does not — the same name it goes by on the offers list and everywhere else, so the listing
the warning points at is the listing you recognise.

There is a second, wider rule some marketplaces enforce: Colnect allows only **one offer per stamp
per condition**, whichever copy it is. Adding copies to an offer from the Inventory screen checks
that too — see [The same stamp in the same
condition](inventory.md#the-same-stamp-in-the-same-condition). It is likewise a warning and never a
block.

An offer that is **already** a second listing of the same thing says so on its own screen: an amber
line at the top, *the same stamps in the same conditions are already offered on Colnect in #12*, with
a link to each such offer. It reads the rule the warnings read — the whole composition, per
platform, and on Colnect by what each stamp [will be listed
as](#a-stamp-whose-variant-you-havent-identified) — so a pair made before the warning could see it,
such as an offer of an unidentified `523` beside one of `523I`, turns up on both offers' screens. It
goes away once you merge the two, and it is only shown while both are Preparing, Ready, Active or
Paused.

## A copy already listed elsewhere

Putting the same copy on two platforms is sometimes what you want. Often it is not: another copy of the
same stamp, in the same condition, sits listed nowhere and would have done — and the cost shows only
when one of the two sells and the other has to be closed. So wherever an offer is made, Stamporama says
which of its copies are **already in an open offer** (Preparing, Ready, Waiting for approval, Active or
Paused, on any platform), and suggests one listed nowhere to take its place:

> **2 copies are already in an open offer** · Swap all (2)
> - #7375 is on Facebook #3012 — #7401 is listed nowhere · Swap
> - #7380 is on Allegro #2950 — #7390 is listed nowhere (with Thin) · Swap

It shows in **New offer** (the copies beside the form, a post's **New lot…** included), the copy picker
of a proposal's **New lots…** and of a post's **New lot…**, **Generate offers** (for the copies of the
offers left ticked) and a proposal's **Convert to sale…** (below). It is a note, never a block: the
offer is made as it is unless you swap.

**The copy suggested** is a copy of the **same stamp in the same condition and format**, **held and
For sale**, in **no open offer**, not already among the copies you are making, and not set aside as
never to be listed on the offer's platform. Among several, the one the Copies list puts first (the
oldest added). Its **faults and certificate** follow the copy: a copy that differs on either is
suggested only when no exact one is free, and the difference is named in brackets — *with Thin*,
*without Crease*, *no certificate*. A copy with no such twin is only named — *no other copy to swap in*. A piece of several stamps,
or a copy whose stamp is one of several candidates, is only named too — *the same stamp* is not one
stamp there.

**Swap** puts the suggested copy in the listed one's place in what you are making; **Swap all** does
every copy that has a suggestion. In New offer and the copy pickers, the twin replaces the copy in the
list; in Generate offers the plan is made again with the twin in the copy's place.

**Where copies are picked** — New offer's copies (a post's **New lot…** included) and the copy picker
of a proposal's **New lots…** and of a post's **New lot…** — the copies are not listed either: picking
fifty copies off Colnect would fill the dialog. One line says how many of the ticked copies are already
in an open offer, on which platforms, and how many can be swapped — *50 copies are already in an open
offer, on Colnect — 12 can be swapped for a copy listed nowhere* — with **Swap all** once more than one
can. On each such copy's own row, its chip already names the open offer (*Colnect #2273*); where a copy
listed nowhere can take its place, the row also names it — *#7401 is listed nowhere* — with **Swap**. A
copy with no such twin has only its chip. The line and the rows follow a swap at once.

**Generate offers** does not list the copies: a pass of hundreds of offers could name hundreds. It
says on one line how many copies, in how many of the offers, are already in an open offer and how
many can be swapped, with **Swap all**; each offer holding such copies carries a marker — *2 on
Colnect* — and opening it shows each copy's open offer, its twin and **Swap**. See [Generating offers
in bulk](inventory.md).

## Copies promised in a trade

A copy on the giving side of an **agreed** [trade](trades.md) is committed to your partner, and
Stamporama will not let it go on sale underneath them. An offer holding one says so in its header —
naming the trade and the partner, with a link to it — at every stage, so you see it while the listing
is still being put together.

**Activating** such an offer is refused, and so is adding a committed copy to an offer that is
already live. Preparing and marking ready are both fine: a draft is not on sale, and getting one
ready for the day a trade falls through is a reasonable thing to do.

To clear it, deal with the trade — withdraw the line, or cancel the trade — and the offer activates
normally. A trade that is only *Preparing* or *Shared* commits nothing and never blocks a listing.

## Listing the same thing on another platform

To offer the same stamps on a second marketplace, you don't re-compose them by hand. From an
offer's **⋮** menu (on the list or the detail screen), choose **List on another platform**. Pick
the new platform; the asking price **and currency** carry over from the original offer. If the new
platform uses a different currency, the price is **re-converted** at the collection's current
exchange rate — still editable, so you can round or adjust it for the new marketplace.

Stamporama then creates a **new draft offer** with the same sets and copies — **Preparing**, like
every new offer — and opens it so you can review, price, mark it ready and activate it. The copy is an independent snapshot: editing either offer
afterwards — renaming a set, changing the price, adding a copy — leaves the other untouched. Any
copy that has already **sold** elsewhere is left out of the clone, with a note telling you how many
were skipped. The new offer's listing URL starts blank — paste it once the listing is live.

Both offers now list the overlapping copies, which is exactly the cross-platform workflow the
[needs-action](#keeping-platforms-in-sync--needs-action) sync is built for: selling on one platform
flags the twin on the other.

## Selling directly from the list

The row's **⋮** menu carries a **Sell** action on any non-terminal offer that lists at least one
set — and the **same action sits in the ⋮ menu on the offer's own detail screen**, so a sale can be
recorded from wherever you happen to be looking at the offer — a shortcut into recording a [sale](sales.md) without opening the offer's compose screen
first. Choose where the sold sets go:

- **an open sale** already recorded on this offer's platform (in the same currency) — one still
  *Ordered*, *Paid* or *Packed*. Each row shows the buyer, the date and the sale's status, newest
  first. A sale already *Sent* or *Delivered* is not offered, since its parcel has gone; tick **Show
  sent sales too** for the rare correction that belongs on one. Without that tick a sent sale refuses
  the sets, or
- **a new sale** — the header form opens pre-filled with the offer's platform (locked, since a
  sale is single-platform); fill in the buyer and date and continue.

Either way, every set the offer still has left to sell is added at its current asking price, and
**you stay where you were** — on the list, the offer's screen or a Facebook post — so you can go on
to the next offer. The offer shows its new state straight away, and a message in the corner says what
went where — *Offer #412 added to sale #12 · Jan Kowalski* — with **Open sale** to review or adjust
the sale. An offer with nothing left to sell (every set already sold) has no **Sell** action to offer.

A **Facebook** offer is sold the same way, auction or quick buy. Its new sale asks for the buyer as
Facebook shows them — their name and their profile link — and finds or creates the contact by the
link first; the sale is in the offer's own currency. See
[Facebook](facebook.md#selling-a-facebook-offer).

### Selling several offers together

A buyer often takes several offers at once. Tick them and choose **Sell…** in the selection bar: the
same dialog opens for all of them, and they go into **one** sale — an open one or a new one, as above.
Each offer adds every set it still has left, at its own current price — a Facebook auction's at its
highest recorded bid — exactly as its own **Sell** would.

One sale is on one platform and in one currency, so the ticked offers must share both. Where they do
not, the dialog sells the offers most of them agree on and names each one it leaves out, with why —
another platform, another currency, or nothing left to sell; when none is left it says so and sells
nothing. As with every action on ticked offers, only the ones in view are sold. Afterwards the offers
sold are unticked, the ones left out stay ticked, and the message names the sale and how many offers
went into it.

On a Facebook post's screen the lots can be ticked the same way — see
[Facebook](facebook.md#selling-a-facebook-offer).

### Selling a single set

An offer holding several sets — a [quantity](#sets--what-an-offer-is-made-of) of the same stamp, or
a mixed listing — is often sold a piece at a time. Each set's own **⋮** menu on the offer's detail
screen therefore carries **Sell this set**, which opens the same dialog scoped to that one set: pick
an open sale on the platform or start a new one, and only that set is added, at the offer's
current asking price. Everything else in the offer stays exactly as it was and remains for sale, and,
as with the offer's own **Sell**, you stay on the offer's screen.

The offer-level **Sell** is unchanged — it still takes *every* set the offer has left, in one go.
Use the set's own action when you are selling part of the listing, the offer's when the whole thing
goes to one buyer. A set that has already sold has no **Sell this set** action.

### Where a sold set went

A set that sold through this offer keeps a **Sold · #12** chip on its card, and the chip is a
**link**: click it to open the [sale](sales.md) that took the set, with the number being the sale's
own [internal number](quick-jump.md). So the sale behind a set is one click away instead of a search
through the sale list. A set marked **Sold elsewhere** has no such link — what took it was a sale on
a different listing, which the offer does not record.

## Auction or quick buy

Every offer is sold one of two ways, chosen on the offer form as its **listing type**:

- **Quick buy** (the default) — you state a price and the buyer pays it.
- **Auction** — the price moves with the bidding.

It is a property of the *listing*, not of the platform: a marketplace that runs both formats carries
offers of either kind, so listing the same copies as a quick buy in one place and an auction in
another is just two offers with two types. An auction shows an **Auction** chip on its row and on
its detail header, because the figure beside it means something different.

That figure is the offer's one price field, and it always holds **what the listing is at now** — the
asking price of a quick buy, the **current price** (the standing bid, or the opening price while
nobody has bid) of an auction. Everything computed from an offer reads it: the totals in the
toolbar, the base-currency equivalent, the comparison against the suggested price, and the price a
[sale](sales.md) is recorded at. The field is simply relabelled — **Asking price** or **Current
price** — so what you type is never in doubt.

An auction adds three things under that figure on the detail header:

- **Starting price** — what the auction opened at, and the figure an auction is actually **required**
  to have: it is the number you stated when you listed it. An auction cannot be marked **Ready** or
  **Active** without one, exactly as a quick buy cannot without its asking price. Click it to set or
  change it, like the price above it.
- **Checked** — the date the current price was last confirmed against the live listing, with the
  number of bidders beside it where a marketplace reported one. On a **connected** platform
  ([Allegro](allegro.md#bids-on-your-auctions)) both are filled in for you every couple of minutes,
  and the bidder count is how you can tell the figure came from the marketplace rather than from
  you — nothing types one in. Everywhere else, refreshing a bid is something you do by hand: open
  the listing, read the standing bid, and type it into the price field. Committing a **changed**
  figure stamps the check date; retyping the same number does not, since nothing was learned. This
  is the same manual-refresh rhythm the [auction watchlist](auctions.md) uses for lots you bid on.
- **Closes** — when the auction ends, set on the header form. Optional, and nothing is held back for
  the want of it: it exists so the app can tell you when an auction has ended with a bid on it and
  nobody has settled it (see [Ended auctions](#ended-auctions--waiting-on-you) below). On a
  **connected** platform it is filled in and kept current for you, which matters most when the
  marketplace relists an unsold auction by itself: the new closing time arrives with the next sync.

The **current price is not** required, and nothing is filled in for it. It is an *observation* of the
bidding, and an auction that is up with nobody bidding has none to make — so leave the field blank
and the offer reads **No bids yet** until you record the first one. The two figures stay independent
after that: correcting the opening price never touches a bid you have recorded, and recording a bid
never rewrites what the auction opened at.

That is also why a suggested price — the copies' Estimated value, a lot's price, the offer you are
duplicating — fills the **Starting price** on an auction rather than the current one. A suggestion is
what you would *ask* for the stamps, which on an auction is what you would open at; putting it in the
current price would record a bid nobody placed.

A quick buy carries neither extra field: its price is yours to set, and nothing moves it behind your
back. Switching an existing auction back to **Quick buy** on the header form clears both, since a
starting price and a check date describe a format the listing is no longer in.

## Ended auctions — waiting on you

An auction that has **closed with a bid on it** is the one thing here nothing else resolves. The
listing is over, somebody has bought the stamps, and only you can say what happened next: record the
sale, or — if it fell through — mark it unsold and relist. Until you do, the copies in it are still
sitting in every other listing they are in, where they can sell a second time.

So the offer list flags it. The row carries an **Ended, unresolved** chip, and the toolbar's **Ended
auctions** chip counts them and narrows the list to exactly those; the [notification
centre](action-items.md) reports the same set as *Auction ended with a bid*, longest-closed first.

Three things have to be true, and each one is there to keep the flag honest:

- the auction's **closing time has passed** — an auction with no closing time recorded is never
  flagged, since the app would only be guessing;
- **somebody bid**: a current price above zero, the **In active bidding** marker, or a bidder count
  a connected platform reported. The starting price is deliberately not read — it is what *you*
  asked, not what anyone offered. This is also what makes the flag safe on a marketplace that
  **relists unsold auctions automatically**: nothing was bid, so nothing is flagged, and the relisted
  auction's new closing time arrives with the next sync;
- the listing is **still open** — a **Sold** or **Withdrawn** offer has already been resolved, which
  is what those states mean.

## Sold on a platform, not recorded here

A listing that has **sold on Allegro** goes on reading **Active** here until you record the sale —
recording it is what makes an offer **Sold**, and the sync deliberately never moves a listing's state
on its own. But the order exists, the buyer is waiting, and the copies in that listing are still
sitting in every other listing they are in.

So the offer row says so: **Sold on Allegro · not paid** (or *· paid*), with the order number in the
tooltip — and so does the offer's **own screen**, in the same chip beside the state, so a listing
opened from the list keeps telling you what the list told you. The toolbar's **Sold, not recorded** chip counts them and narrows the list to exactly those,
and the [notification centre](action-items.md) reports the same set as *Sold on Allegro, no sale
recorded*, longest-waiting first. The payment status is on the chip because the two ask for different
things: an **unpaid** order may still fall through, while a **paid** one is waiting only on your
books.

**It also counts as sold**, everywhere a figure is added up. The state chips count it under **Sold**
rather than under the state it is still stored in, and the [summary bar](#the-summary-bar) holds it
out of the asking value and states it on a line of its own. Both are true whether the order is paid
or not: what has been taken off the market is not stock you are still asking a price for. The chips
follow through — picking **Sold** brings these listings up alongside the recorded ones, and picking
**Active** leaves them out — so a count and the rows behind it always say the same thing. The
offer's own **state** is untouched, as ever: recording the sale is what moves it.

Every **other** active listing holding one of those copies is flagged **Needs action** at the same
time — the same cascade a live auction bid triggers. That is the part that matters: the sale is
already made on one marketplace, and the second one taking an order for the same stamp is exactly
what this prevents.

The flag clears when the sale is recorded — from the **Sold on Allegro** worklist, which is where
the order can be turned into a sale in one step, or by [linking the order](allegro.md) to a sale you
recorded by hand. A **cancelled** order raises nothing at all: the sale did not happen.

## In active bidding — auction platforms

This is the other auction question, and a separate one from the [listing
type](#auction-or-quick-buy) above: that says the offer *is* an auction, this says somebody has
actually bid on it. On auction-style platforms (Allegro and similar), a bid commits you before the
auction actually closes — well before a sale is recorded. Mark an **active** offer **In active
bidding** (from its **⋮** menu) the moment it receives a bid: this flags every **other** active offer holding the same
copies as **Needs action**, exactly like an actual sale collision, so you know to withdraw them
from other marketplaces right away.

On a **connected** platform you do not have to: Allegro's own auctions are marked for you within a
couple of minutes of the first bid, and the notification bell announces each one once under
**Bidding started on Allegro** — see [bids on your auctions](allegro.md#bids-on-your-auctions).
Clearing the marker stays yours either way; nothing ever clears it in the background, and if the bid
is cancelled the bell says so rather than quietly dropping the subject.

**In active bidding** is independent of the offer's state — it never marks the offer **Sold** by
itself. If the auction doesn't close (no bids meet the reserve, the buyer doesn't pay), **Clear
active bidding** from the same menu; the "needs action" flags on the other offers clear
immediately. When the auction does close successfully, record the sale as usual — the offer
becomes **Sold** through the normal [sale](sales.md) flow, same as any other platform.

Recording that sale also **clears the marker**: the bidding is what it was warning you about, and the
sale is the bidding resolved. A **Sold** offer therefore never shows **In bidding**.

## Keeping platforms in sync — "needs action"

Because a copy can be listed on several platforms, selling it in one place — or, on an auction
platform, just placing a bid (see [In active bidding](#in-active-bidding--auction-platforms)
above) — leaves the other listings stale. Stamporama surfaces this automatically: an **active**
offer holding a **set whose copy has sold, is in active bidding, or has been sold on a connected
platform without the sale being recorded yet** ([above](#sold-on-a-platform-not-recorded-here)) is
flagged **Needs action** — a red badge on the offer row and on the affected set, plus a **Needs
action** filter in the toolbar. An offer you are still preparing is flagged too when one of its copies
sells elsewhere — see [Before it is posted](#before-it-is-posted).

To resolve one, open the offer and:

- **Quantity still available** → **remove the affected sets** (this is the decrement — the offer
  now lists fewer), then update the listing on the platform itself.
- **Nothing left to sell** → **withdraw** the offer.

### Removing every set sold elsewhere at once

While an offer holds sets whose copies sold through **another** offer — on this platform or another —
its header carries **Remove N sets sold elsewhere** beside the Needs action badge, and the offer's
**⋮** menu carries the same entry. On an Active offer that has **Update via Assistant** (a Colnect
listing) neither is shown: the update removes these sets itself before updating the listing — see
[When sets have sold elsewhere](#when-sets-have-sold-elsewhere). It asks first, listing each set it will remove with the sale that
took its copy (each sale is a link). Confirming removes **exactly those sets**: a set sold through this
offer stays, as the record of that sale, and so does every set still for sale — including one whose
copy is only in bidding elsewhere, since that bid may still come to nothing. The copies stay in your
inventory.

Afterwards the offer is what is still for sale, and like any change of sets it is flagged **Listing
out of date**, so **Update via Assistant** (or updating the listing by hand) is the next step; the
listing photos follow the new composition as after any change of sets.

If removing them would leave **nothing to sell** — every other set has sold too — nothing is removed:
the dialog says so and offers **Withdraw…**, because a listing with nothing left can only come down
(on Colnect, **Close via Assistant** does that in one step). The entry is absent when no set has sold
elsewhere.

### Before it is posted

An offer still in **Preparing** or **Ready** that holds a copy which has **sold through another
offer** is flagged **Needs action** as well, with the same badge on the offer and on the set, and the
same **Remove N sets sold elsewhere** in its header and **⋮** menu. Nothing of it is on a platform yet,
so nothing can be sold twice — but you would be preparing, and could publish, a listing offering a
copy that is gone. A copy that is merely in bidding elsewhere does not flag it: nothing of this offer
is up for that bid to collide with.

Until those sets are removed the offer **cannot move on**: **Mark ready** is disabled with the reason
in its hover hint, and marking it ready, publishing it, or submitting it for approval — from its own
screen, the Offers list, the Listing screen or a Facebook post — is refused with the same
sentence. A multi-lot Facebook post holding such a lot does not go up at all, rather than with the
lots ahead of it. Stepping a Ready offer back to **Preparing**, or withdrawing it, stays open.

Removing them works as above, except that there is no listing to update afterwards; if nothing would
be left to sell, the dialog offers **Withdraw…** instead. The flag goes as soon as the sets are
removed, or the offer is withdrawn or deleted. A **Pending** offer is not "before it is posted": the
administrator may approve it at any moment, so it is flagged like an active one.

### Fixing many ticked offers at once

On the Offers list, filtered to **Needs action**, tick the offers and use the selection bar:

- **Remove sets sold elsewhere from N** does what each offer's own **Remove N sets sold elsewhere**
  does, on every ticked offer that holds such a set and keeps something to sell afterwards; the button
  counts those offers. A Preparing or Ready offer then loses its Needs action flag and can be marked
  ready; a live one is flagged **Listing out of date**, as after the single action. A Colnect listing
  with **Update via Assistant** is left to that update, which removes the sets itself.
- **Fix everything (N)** gives every ticked offer the action its own situation calls for:

  | The ticked offer | What it gets |
  | --- | --- |
  | Colnect listing, nothing left to sell | **Close via Assistant** |
  | Colnect listing, something still for sale | **Update via Assistant** (removing the sets sold elsewhere first) |
  | Preparing or Ready, sold elsewhere, keeps something to sell | **Remove N sets sold elsewhere** |
  | Preparing or Ready, sold elsewhere, nothing left to sell | **Withdraw** — it was never listed |
  | Live on another platform, sold elsewhere, keeps something to sell | **Remove N sets sold elsewhere** — then update the listing there by hand |

  N counts the ticked offers it can act on. It never deletes, and it never withdraws a listing that is
  up: one with nothing left on a platform without the Assistant has to come down there by hand.

Both ask first. The confirmation groups the offers by what they get — **Close on Colnect**, **Update
on Colnect**, **Remove sets sold elsewhere**, **Withdraw** — each group with its count, one line per
offer (its number and full listing title, the catalogue number in bold; a long title wraps, and a
short note such as *−2 sets first* sits under it). A group of more than 8 offers starts folded: click
its header to see the list. The ⓘ beside the first line explains how the Assistant queue runs. When
every offer gets the same action the button names it (*Close 50 on Colnect*). A last group lists the
ticked offers it **leaves alone**, sorted by reason: each reason (nothing would be left to sell, a
sale on Allegro not recorded yet, a listing to close or update by hand on its platform, and so on) is
said once, with its count, and the offers it applies to follow.
Those stay ticked and carry the reason on their row, so **Withdraw** and **Delete** still reach them.

**With nothing ticked, Fix everything reaches every offer the filters match** (#3028). The bar then
offers **Fix everything…** beside its hint. It gathers all the offers matching the current filters,
search and chips — on every page, not only the ones scrolled into view — and plans each exactly as
above. While it gathers, the button reads *Gathering filtered offers…*. The confirmation says how
many offers it covers (*All 214 offers matching the filters, on every page*) before the same groups,
and nothing runs until you confirm. The offers it leaves alone are not ticked; they carry the reason
on their row until the filters change. When none of the filtered offers has anything to fix, a
message says so and no confirmation opens.

Removals and withdrawals happen at once. Closes and updates join the Assistant's queue and run one
listing at a time, exactly as **Close N / Update N via Assistant** do — see
[When sets have sold elsewhere](#when-sets-have-sold-elsewhere). A failure stops nothing else: the
offer stays ticked with the reason on its row. Like every action on the selection bar, both reach only
the ticked offers **in view**.

The offer the sale actually went through is handled for you — it becomes **Sold** once *every* set
has sold through it (a partial sale keeps it **Active** for its remaining sets). Nothing is done to
other platforms automatically — you stay in control of each marketplace. The flag is derived live
from what has sold, so it clears the moment the offer no longer holds a sold copy.

#### Sold through a sale on another platform

An offer can also sell into a sale on **another** platform — a Facebook buyer taking a stamp you
listed on Colnect, added from the sale's **Add sold offers** (see
[Sales](sales.md#step-2--add-the-sold-sets)). It becomes **Sold** as above, but its listing is still
up on its own platform, where nothing ended it. So the offer is flagged **Close on Colnect** — on its
row, on its screen, under **Needs action** and in the bell. End the listing on that platform, then
press **Listing closed** on the offer's screen; the offer stays Sold and the flag goes. A quantity
offer that sold one of its sets this way is flagged **Changed since listed** instead, as after any
partial sale: update its quantity there. An offer on Direct is listed nowhere and is never flagged.

You do not have to come to this screen to find out that something is flagged: the same offers are
listed in [Action items](action-items.md), the bell at the top of the sidebar, split by the reason it
was flagged — a copy sold elsewhere, a copy under a live auction, a sale on Allegro not recorded yet,
a sold offer whose listing is still up on its own platform, and, in amber, an offer still being
prepared with a copy sold elsewhere.

## Offer lifecycle

- **Preparing** — being put together (photos, description, price not finalised). A new offer starts
  here. **Mark ready** (in the **⋮** menu) once it is assembled.
- **Ready** — fully prepared, waiting to be posted to the platform: it lists at least one set and
  carries an asking price. **Activate** it once the listing
  is live, or step it back to **Preparing** to keep editing. Activating a **Ready** offer sets its
  **listing date to today**, since that is the moment it goes live — from the quick-advance button or
  the **⋮** menu alike. It is a starting value, not a lock: correct it from **Edit offer** whenever
  you posted the listing on a different day. Nothing else touches the date — resuming a **Paused**
  offer leaves it alone, and a new offer has none until it is published.
- **Pending** — posted, but **waiting for the platform or the group to approve it**. A post to a
  Facebook group often sits with the group's administrator before anyone can see it, and other
  marketplaces can hold a listing for review too. See [Waiting for approval](#waiting-for-approval).
- **Active** — live on the platform.
- **Paused** — temporarily suspended; the copies stay committed. Resume any time.
- **Withdrawn** — taken down for good. **Final**: to sell there again, create a new offer.
- **Sold** — set automatically when a [sale](sales.md) sells every set through the offer. You do
  not mark an offer sold by hand.

The lifecycle is linear but reversible: **Preparing → Ready → Active ↔ Paused**, with **Pending**
between Ready and Active for a listing that has to be approved first, and **Withdrawn** reachable from
any live state. The states are **orientational** — they help you sort and filter your
listings. They don't restrict composing: you can add sets or copies to a Preparing, Ready, Pending,
Active, or Paused offer alike; only Withdrawn and Sold offers are frozen — with one exception, a copy promised in
an agreed [trade](trades.md), which cannot join an offer that is already live. See [Copies promised in
a trade](#copies-promised-in-a-trade).

### Waiting for approval

When you post a listing and the platform or group holds it for approval, publish it as **Pending**
rather than Active: tick **Waiting for approval** in the publish dialog (the one **Activate** opens,
on the offer, or **Publish…** on the Listing screen), or pick **Submit for approval…** from the **⋮**
menu. On Facebook there is one button, **Publish…**, and the choice is made only in its dialog (see
[Facebook](facebook.md)). Paste the link you have — the link to the pending post. It is shown as **Pending post** rather
than **Listing** everywhere the offer's link appears, so it is never mistaken for the address buyers
will see.

From Pending the offer goes one of three ways:

- **Approved** — the **Approve** button (or **Approved…** in the **⋮** menu) asks for the final link,
  starting from the pending one: replace it if the approved listing has another address. The offer
  becomes **Active** and its **listing date** becomes today, since that is when buyers could first
  see it — or, for a [repost](#reposting) that waited, its **last posted** date does. On Facebook an
  auction is also asked for its closing time (see [Facebook](facebook.md)).
- **Rejected — back to Ready** — the post was turned down. The offer returns to **Ready** and the
  pending link is cleared, so you can fix what was wrong and post it again.
- **Withdraw** — you took the post back yourself.

**A pending offer's copies count as listed**, exactly as an active offer's do: the administrator can
approve it at any moment. So a copy in a pending offer cannot be promised in an agreed
[trade](trades.md), another offer of it on the same platform is warned about, and a copy that sells
elsewhere flags the pending offer as **Needs action**. It can also be **sold** while still pending —
a buyer may answer a post you have shown them before the group approves it.

On a [Facebook post with several lots](facebook.md), the whole post waits together: submitting one
lot submits all of them, approving one approves them all and writes the final link into every lot
that carried the pending one, a rejection takes every lot back to Ready, and withdrawing one
withdraws every lot still waiting.

Changing a platform's currency later leaves existing offers and sales untouched — each keeps the
currency it was created with as a permanent record; only new offers and sales use the new currency.

From the row's **⋮** menu you can **edit** the price / platform / URL, **mark ready** a preparing
offer, **activate** a ready one or **submit it for approval**, record that a pending one was
**approved** or **rejected**, **pause** / **resume**, **withdraw**, **sell** (see [Selling
directly from the list](#selling-directly-from-the-list)), mark or clear **in active bidding** (see
[above](#in-active-bidding--auction-platforms)), open the live listing, or **delete** the offer.
The detail header's **⋮** menu adds **Regenerate title** (see [Listing title](#listing-title)).
Deleting removes the offer and its sets; the copies stay in your inventory. An offer with a sold
set can't be deleted — withdraw it.

## Working on several offers at once

Every row in the offers list carries a **checkbox** on its left, and a bar at the top of the list
carries one for **all of them**. Tick a few rows, or tick the bar's box to take everything, and the
bar turns into a count with the actions that work on a selection. The bar **stays at the top of the
window**, under the pinned toolbar, as you scroll — so offers ticked far down the list are acted on
where you ticked them:

- **Mark ready** — marks the ticked **Preparing** offers ready, each exactly as its own **Mark ready**
  does: one whose photos are all that stands in the way has them generated and turns Ready once they
  are done, and one held back by anything else is listed under the bar with the reason. It is offered
  while at least one ticked offer in view is Preparing, and acts on those alone — ticked offers in
  other states are left as they are, and the button says how many it will mark (*Mark 3 ready*) when
  they are not all Preparing. Nothing is lost by it, so it asks for no confirmation.
- **Withdraw** — takes those listings down, exactly as the row's own **Withdraw** does. Withdrawn is
  final: to sell there again, create a new offer. The copies are untouched.
- **Clear** puts the selection back to nothing.
- **Delete** — permanently removes those offers and their sets. The copies stay in your inventory.

**Withdraw** and **Delete** ask for confirmation first, naming how many offers are about to be
affected.

**Select all means the rows loaded so far.** The list loads more offers as you scroll, so the box
takes what is on screen and says how many that is — it never reaches offers you have not seen. Scroll
further and tick again to take those too. It leaves alone anything you ticked that a filter is
currently hiding, in both directions: ticking the box does not drop those, and unticking it does not
clear them.

The selection survives scrolling further down the list, and it survives a **filter change** too,
including the search box.

**A filter is a way of looking, so it never unticks anything — and nothing you do from the bar ever
reaches a listing you cannot see.** Narrow the list and the offers you had ticked that are no longer
showing stay ticked: the bar says so — *2 of 5 ticked offers in view* — and tells you the other three
are still ticked and come back when you release the filter. **Withdraw** and **Delete** act on the
two in view and name that number, and the confirmation names it too, so a bulk run can never take
down a listing you are not looking at. Widen the list again and all five are back.

So the number moving when you press a chip is the filter, not a lost selection. If the filter hides
**all** of them the bar stays up saying *0 of 5*, with nothing on it but **Clear** — it is the only
place those five are still visible. **Clear** is the other way round: it is you saying you are done
with the selection, so it unticks all five, hidden ones included, and its hint says so.

**Every row is selectable, and what an action cannot do it says.** The actions disagree about
what they can touch — a closed listing has nothing to withdraw, while an offer with a sold set can be
withdrawn but never deleted — so nothing is greyed out in advance. A run does what it can and lists
what it could not, one line per offer with the reason, under the bar. Those offers **stay ticked**,
so what is left to deal with is still selected; everything that went through is cleared. Anything a
filter was hiding stays ticked too — the run never touched it.

## Filtering

The toolbar has a **search** box, and filters offers by **platform**, by **state** (Preparing /
Ready / Pending / Active / Paused / Sold / Withdrawn), and by **Needs action** (the derived overlay above).
The state chips are **single-select**: clicking one shows that state, clicking a different one
switches to it, and clicking the one that is already on clears it and shows every state again. This
list is worked through a state at a time — what is preparing, then what is ready to post — so a
click that added to a selection meant clearing the previous chip by hand before every pass. (The
sale list's status chips are multi-select, because a sale list is read as a batch of work that spans
statuses; an offer's state is where in the pipeline it has got to.) **Needs action** is not a state,
so picking it clears the state chips and picking a state clears it.

Beside it are two more overlays, both of which narrow whatever the chips beside them are showing and
redden as soon as their count is above zero: **Ended auctions** — auctions that closed with a bid and
have not been resolved (see [Ended auctions](#ended-auctions--waiting-on-you)) — and **Sold, not
recorded** — listings a connected platform has already sold (see [Sold on a
platform](#sold-on-a-platform-not-recorded-here)). Neither is remembered between visits: each is a
batch of work you sit down to and finish, not the shape the list should still have tomorrow.

**Needs refresh** sits beside them on the same terms — the active quick buys up longer than their
platform's threshold (see [Quick buys that need refreshing](#quick-buys-that-need-refreshing)) — but
does not redden: nothing about those listings is wrong, they have only sunk.

### Searching

The search box finds one offer among hundreds by what you happen to know about it. It matches:

- the **listing title**, or — for an offer you never titled — the stamp names and set titles its
  shown label is built from;
- the offer's **own number**, bare (`200`), or as it reads on screen (`#200`) — which finds that one
  offer and nothing else;
- a **catalog number** of any copy in the offer, or the **filing ref** (`A234`) of where that copy
  sits — the same ref the [inventory](inventory.md) list searches on;
- the **listing URL** — paste the marketplace link out of a sale notification and it lands on the
  offer, whether or not the scheme, the `www.` or the tracking query came with it. A bare listing
  number from the marketplace works too.

Matching is case-insensitive and by substring, with no fuzzy guessing: a search that quietly lands
on the wrong listing would be worse than none. A bare offer number and the URL are matched *in
addition to* the text, never instead of it — `200` is also a perfectly good catalog number, so both
are shown.

**Beside the box, a control picks which fields it searches**: *Title*, *Offer number*, *Catalogue
number*, *Location ref* and *Listing URL*. All are ticked to begin with, and the control reads **All
fields**; untick the ones you do not mean and the box matches only what is left — with only
*Catalogue number* ticked, `865` finds the offers holding a copy numbered `865` and not offer #865 or
a listing whose address ends in the same digits. **All fields** at the top of its list ticks them all
again; **Only**, shown at the right of a field as you point at it, ticks that field alone and leaves the list open. One field always stays ticked. While the search is narrowed the control is drawn in the accent
colour and names the one field ticked, or how many are (*2 fields*), so a search that finds nothing
because of it shows why at a glance. `#200` is still offer #200 whatever is ticked. The choice is
remembered for this list in each collection, apart from the phrase in the box: clearing the box
leaves it as it is, since it is how the box reads what you type, not a filter on the offers. An offer
opened from the searched list steps through it read the same way.

**Text in double quotes is matched exactly**, as on the [Copies list](inventory.md): `"A111"` with
*Location ref* ticked finds the offers holding a copy filed under `A111` and not `A1110`, and
`"200"` with *Catalogue number* ticked finds number 200 and not 200a or 1200. A title has to equal
the whole text, letter case aside; a listing URL is compared as an address either way; `"#200"` is
still offer #200; and a search only partly in quotes is plain text.

While *Catalogue number* is ticked, a second control after it picks **which catalogues** a number
is searched in — one choice for the whole collection, shared by every list and picker
([Which catalogues a number is searched in](collections.md#which-catalogues-a-number-is-searched-in)). Stepping from an offer to the next one
reads the search the same way, and the offer pickers — **Add set**, **Add to offer**, a post's and
a proposal's **Add lots** — read it too.

The search **combines** with the platform, state and show-closed filters rather than replacing them,
and the counts and the summary bar describe the searched set like they do any other filter. It is
remembered per collection with the rest of them — and the phrase you left in the box is **there
again** when you next open the screen, in the box, with its **✕** beside it, ready to be cleared in
one click. It used to narrow the list while the box sat empty, which read as a list that had broken
rather than one that had remembered.

Your selection is **remembered per collection**, so coming back to the offer list picks up where you
left it rather than at "all offers". A link that names a filter still wins over the remembered one,
so a URL you share or bookmark keeps meaning exactly what it says. A remembered platform that has
since stopped being a platform is ignored, so the list can never quietly narrow to nothing.

Closed listings — **Sold** and **Withdrawn** offers — are **hidden by default** so the list shows
only what's still in play. Toggle **Show sold/withdrawn** to bring them back; the choice is
remembered per collection. Selecting the **Sold** or **Withdrawn** state chip always shows those
offers regardless of the toggle.

### Counts on the filters

Every state chip, the **Needs action**, **Ended auctions** and **Sold, not recorded** chips, and each option in the platform dropdown carries the
**number of offers you would see by picking it**. The counts are *faceted*: a count ignores its own
filter but respects the others, so with a platform selected the state chips count only that
platform's offers, and each platform option counts only offers in the state (or **Needs action**,
or **Show sold/withdrawn**) you currently have chosen. The **All platforms** option shows the total
under that same choice. A **search** has no chip of its own to count, so it narrows every count.

A listing flagged [**Sold on Allegro**](#sold-on-a-platform-not-recorded-here) is counted
under **Sold**, not under the state it is still stored in — and the **Sold** and **Active** chips
list it the same way they count it, so a badge and the rows behind it never disagree. The default
view, with no state chip on, still shows it: it is the listing most in need of your attention.

The **Needs action**, **Ended auctions** and **Sold, not recorded** chips turn **red** as soon as
their count is above zero, so a stale listing — or an auction that closed, or a sale the books have
not caught up with — is visible from the toolbar without clicking anything. The **Show sold/withdrawn** toggle carries no
count — it widens the list rather than selecting a slice of it.

### Stepping through the filtered list

Opening an offer from the list carries the filter with it. At the top right of the offer's own
screen you get **‹ Previous**, the offer's position (**3 of 12**) and **Next ›** — the same list, in
the same order, without going back to it between offers. This is what preparing a batch looks like:
filter by platform and **Preparing**, open the first one, finish it, and step on.

- The browser's **back** returns to the list **as you left it**, with the same platform and state
  filter and the same search; **Offers** in the sidebar opens it afresh.
- The position and the two steps are worked out **once, when the offer opens**, and stay put while
  you work on it. Marking the offer Ready takes it out of a **Preparing** filter, and **Next ›**
  still goes where it was going to.
- At either end of the list, the step is shown but **greyed out** — the position beside it says
  which end you are at.
- Offers opened from anywhere else — the **View offers** popup on a copy, a stamp or an issue, a
  short link, a bookmark — show no steps. There is no list behind them to walk.

## The summary bar

Above the toolbar, a summary bar sums the offers you are currently looking at — it follows the
platform, state, **Needs action** and **Show sold/withdrawn** filters, so narrowing the list
narrows the totals with it. It covers the **whole filtered set**, not just the rows loaded so far,
so the figures do not creep upward as you scroll.

Collapsed, it shows one line:

- **Asking value** — what these offers would bring in at their listed prices, summed in your
  collection's **base currency**. Beside it: how many offers, sets and copies that is, how many
  offers are **not priced yet** (a `preparing` listing usually has no price), and how many are
  priced in a currency with **no available exchange rate** — those are counted but not summed,
  the same way the per-row conversion behaves.

…and a second line whenever there is anything on it:

- **Sold, not recorded** — the listings that have
  [sold on their platform](#sold-on-a-platform-not-recorded-here) with no sale written down here yet,
  and what they came to. They are **out of the asking value**, and out of the catalog and cost
  figures below it: the asking value answers "what is still on the market at my prices", and a
  listing the marketplace has already sold is not that — it is money owed, waiting on your books.
  The line is absent when nothing is flagged.

Click **More** to expand it (the choice is remembered per collection). That adds:

- **Catalog value** and **Purchase cost** of the copies these offers hold — the same pair the
  [holdings summary](inventory.md) shows, with the same notes about uncertain, unpriced and
  pending figures. Reading the three lines together answers whether you are asking above or below
  catalogue, and what the stock cost you. A copy listed on **two** platforms is valued **once**
  here — it is one piece of stock — even though the copy count on the asking line counts it per
  offer, because each of those offers is separately sellable.
- A **per-platform breakdown** — the same three figures again, one row per platform, largest
  asking value first, with the offer / set / copy counts beside them. Sold-not-recorded listings are
  out of these rows too, so the breakdown and the total describe one set. The amount columns sit
  right next to the platform name so a wide screen doesn't make you read across empty space,
  and the asking column lines up under the total above it.

The platform rows are each **complete in themselves** rather than a partition of the total: a copy
listed on two marketplaces is counted in both rows' catalog and cost figures, because each row
answers "what is on this platform". They will therefore not always add up to the total line, which
counts that copy once.

## Proposals

A buyer who has just bought from you often writes asking whether you have more of something. A
**proposal** is your answer: an offer prepared for **that one person** — the lots you choose for
them, priced, sent, and later sold as whichever lots they take.

**Proposals** under Offers in the sidebar lists them, newest first: each one's number, the contact
it is for, where it stands, its lots — how many, and how many are still open — and its **total**.
The chips above the list narrow it to one or more statuses. **New proposal** asks who it is for; a
contact's page has **New proposal** too, for that contact (see
[A contact's page](contacts.md#a-contacts-page)).

### Its lots are ordinary offers on Direct

Every lot of a proposal is an **ordinary offer** — sets of copies, a price, a title, photos — on the
**Direct** platform: selling straight to one person. Facebook, Messenger or the phone are only how you
reach the buyer, not where the stamps are sold. So everything an offer can do works on a lot as it
does anywhere, and each lot's row on its offer list and its own screen say **Proposal #N**, a link
back to the proposal.

Every collection has the Direct platform, switched on, in your collection's currency and at a fixed
price, with no commission or fees. Its settings are under **Settings → Selling → Direct** (see
[Platforms](platforms.md)).

A copy can be in a proposal and listed elsewhere at the same time, as across any two platforms. When
it sells in one place, the other offers are handled like any copy sold elsewhere.

### Giving it lots

Four ways, all while the proposal is **Preparing** — a sent one takes no lots until it is reopened
(see [Sent, reopened, declined](#sent-reopened-declined)):

- **New lots…** on the proposal's screen. Pick the copies in the copy picker — with its area tree,
  years and search — which shows the copies for sale and in hand that are on no open Direct offer.
  **Not on any open offer** narrows it to the copies on no open offer on any platform; the
  proposal's own lots do not count.
  With several picked, choose **An offer each** or **One offer for all**: each copy becomes a lot of
  its own, or all of them one lot, sold together. Your last choice is already chosen next time. The
  new lots are Direct offers being prepared, titled as Generate offers titles them, priced at their
  **estimated value** where they have one — correct the price on the proposal as any lot's.
- **New offer, from the copies list.** Tick the copies on the [Copies](inventory.md) list and make a
  **New offer** of them as usual. Under **Platform** the window has a **Proposal** field, *None* by
  default: choose one of the proposals being prepared, and the offer is made on **Direct** and becomes
  that proposal's next lot — or **New proposal…** beside it starts one for a contact and chooses it.
  Choosing a proposal sets the platform to Direct; choosing another platform sets the field back to
  *None*. Everything else is the window's own — the copies, title, price and listing type — and the
  price is suggested as for any new offer. After **Create offer** a message says *Added to proposal
  #4 as lot 3*, with a link to it. One copy at a time or several at once both work.
- **Generate offers, from the copies list.** Tick the copies, choose **Direct** in the quick-offer bar
  and **Generate offers**. **Into proposal** in the dialog picks one of the proposals being prepared,
  and the offers the pass creates become its lots. An existing offer that only receives sets stays
  where it is.
- **Offers already made.** **Add offers…** on the proposal's screen lists the Direct offers that are
  still open and in no other proposal; tick the ones to add. Each row shows the offer's first photo
  and its stamps — catalogue number, condition and issue with its year, a line per set, up to three
  and then *+N more* — with its title above them only when it has one of its own, so offers made in a
  batch are told apart without opening them. The search finds an offer by any catalogue number it
  holds, an issue's or a stamp's name, its title or its number. When there are none, it offers
  **New lots…** instead.

**The proposal you chose is remembered.** While you put a proposal together you work on that one, so
the next **New offer** and the next **Generate offers** open on it, without your choosing it again —
for as long as it is being prepared. Once it is sent, sold or declined they open on *None* again.

A lot's **⋮** menu has **Take this lot out of the proposal**: the offer stays, as an ordinary Direct
offer.

### Lot numbers

Every lot has a **lot number** — **Lot 1**, **Lot 2**… on the proposal's screen — and the same number
is on everything the buyer is sent: the photos, the document and the message. So when the buyer
answers *I'll take 2, 5 and 7*, those are the lots on your screen.

A lot added later takes the next number. Until the proposal is first sent, taking a lot out moves the
ones after it up a number, so what the buyer first gets has no gaps. Once it has been **Sent** the
numbers stay as they are — the buyer has them — so a proposal reopened to change it leaves a gap where
a lot was taken out.

### Working on the lots

The proposal's screen works like a [Facebook post's](facebook.md#a-post-with-several-lots): its lots
are listed the same way and, while the proposal is **Preparing**, worked on with the same tools.

**Each lot's row** shows the lot's photos — the ones the buyer is sent — and, while it has none yet,
its first copy's own photo with a dashed edge and *The copy's photo — none to send yet*, so you always
see which stamps it is. Then its **lot number**, its **offer's number** and its **title** — click
either to open the lot's offer — its **price**, **state**, number of **sets**, and its **sale** once
it is sold. A lot's **⋮** menu opens its offer, takes a **Ready** lot **Back to preparing**, and
takes the lot out of the proposal.

**While the proposal is Preparing**, as on a post that is not up yet:

- **Pricing and readying from the rows.** Each lot's title is still the link to its offer; the pencil
  beside it edits the title in place. Its price is typed into its price table: **Enter** or **Tab** saves it and moves to the next lot's, **Shift+Tab** back to the previous one's. The row says what still stops the
  lot from being marked ready. Above the lots, **Use estimated price**, **Check covers** and **Mark
  ready** act on every lot — see
  [Pricing the lots and marking them ready](facebook.md#pricing-the-lots-and-marking-them-ready).
  Saving one lot's price or title refreshes only that lot, so a run of prices typed down the list stays
  quick.
- **Photo settings…** — every lot's photo settings in one dialog, and their photos made again, instead
  of opening each lot's offer. It works exactly as on a post: a setting the lots share shows its value,
  one where they differ says **Differs by lot**, and only what you change is written. **Regenerate
  every lot** makes every lot's photos again with no setting changed.
- **Make photos** — beside it: the photos of every lot that has none, each from its own settings,
  whatever its state — a lot added with **Add offers…** or made Active at creation included — without
  opening their offers or changing a setting. A lot whose photos cannot be made (a copy's scan missing,
  say) is named under the buttons with its reason. See
  [A post with several lots](facebook.md#a-post-with-several-lots), where it works the same.
- **Regenerate lot texts…**, **Title template for all lots…**, **Add to titles…** and **Remove from
  titles…** — every lot's title and description written again, given one title template, or the same
  words put on or taken off every title, as on a post. A lot whose text is out of date is marked so in
  its row, and a line above the lots offers to regenerate just those. The title template opens on the
  one the lots were last given, or else the Direct platform's.
- **The order of the lots** — drag a lot by its ⠿, or sort them all by **catalogue number** or
  **price**; the lot numbers follow, and so does everything the buyer is sent — see
  [Changing the order of the lots](facebook.md#changing-the-order-of-the-lots). Once the proposal has
  been sent and reopened, the buyer already holds the numbers, so reorder only when you will send it
  again.

Once it is sent, the rows show the lots as they stand and none of these tools is offered until the
proposal is reopened. What only a post has — its group, its layout, the post text and captions,
auctions, publishing — has no place on a proposal.

**The lots' summary** sits at the top of the lots in every state — Preparing, Sent, Sold or Declined.
Its first line is the lots' **price total**, with how many lots, sets and copies the proposal holds and
how many lots have no price yet (counted apart, never as zero). **More** opens the lots' **catalogue
value**, **estimated value**, **market value** and **purchase cost**, each with what the prices make
against it, signed and coloured as on a lot's row — against the purchase cost that is the proposal's
**profit** or **loss**. The figures are the lots' own price tables added up, in the collection's base
currency; a lot without a figure is left out of that figure and the line says **over N of M lots**.
Copies from an opening balance count at their opening value, and the purchase cost then says **incl.
opening value** (an **estimate** is marked the same way); copies still without a cost are counted by
why — *with no cost recorded*, *on open purchases with no estimate*, *on the opening balance with no
value*, and copies no longer held as *not delivered*, *damaged* or *disposed*.
Withdrawn lots are left out. Once lots have sold, a **Sold** line says what their sale brought in and
the profit on them, beside the asking figures. Whether **More** is open is remembered, as on the Offers
list.

While the proposal is being prepared, **the proposal's total** is also pinned to the bottom of the
window under the lots, as on a post — see
[Pricing the lots and marking them ready](facebook.md#pricing-the-lots-and-marking-them-ready): it follows the prices as they are
typed, where the summary follows saved ones.

### What the buyer is sent

While the proposal is open, the card above its lots holds everything for the buyer:

- **Message** — the text to send in a chat, with the lots numbered, their prices and the total, and a
  copy button. It is written from the **proposal message** template for the proposal's language on
  **Settings → Selling → Direct** (see [Platforms](platforms.md#proposal-message)), in your own words
  around placeholders such as `{buyer}`, `{lots}` and `{total}`. Without a template in that language
  there is no message — the card says which language's template to write, and nothing is made up for
  you or taken from another language.
- **Photos** — **Download all** gives every lot's photos in one ZIP, each file named for its lot
  (`lot-02-…`). Each lot's row also shows its photos, to enlarge, **copy** (to paste straight into a
  chat) or download one by one. They are the lot's offer photos, by its offer photo settings —
  **Make photos** makes the missing ones, and **Photo settings…** changes and remakes them for every lot
  at once. While the proposal is Preparing and a lot has none, the card says how many lots are without
  (*No photos yet on 3 lots — Make photos, beside the lots, makes them*). A withdrawn lot's photos are
  left out.
- **Document** — **Print or share…** opens the document: the proposal's number, every lot with its
  number, title, price and photos, and the total, in the proposal's language — nothing else from your
  collection. Open it to print or save as a PDF, or make a **link** the buyer opens without an
  account. The link stays live: it follows your price changes, marks a withdrawn lot *No longer
  available*, and once the proposal is sold or declined it says only that the offer is closed — once
  it is [deleted](#deleting-a-proposal), that the offer is no longer available. A new link replaces
  the old one; **Withdraw** ends it.

**None of them marks the proposal Sent.** Copying the message or a photo, downloading photos, opening
the document and making its link all leave it as it is, so you can check anything before it goes —
press **Mark sent** once it has gone to the buyer.

### The language

The message, the document and the link are in **one language**, chosen with **Language** at the top
of the card. It opens in the [contact's language](contacts.md#language), else in the Direct platform's
listing language, else in your collection's. It offers the languages your collection already uses,
and the contact's own language even when nothing else uses it — the contact's Language field offers
[any language](contacts.md#language).

- **Choosing another saves it on the contact**, so the next proposal for that buyer opens in it. It
  also changes the **link the buyer already holds**: the page follows the language as it follows the
  prices.
- **Each lot's title** is written in that language from its title template — the stamp, series, area,
  condition, fault and certificate names translated where your collection has a translation, and in
  its own wording where it has none, as an offer's specification is. A title you wrote by hand is shown
  as you wrote it. The lot's own title, on its offer and on the proposal's screen, does not change.
- **The page's own words** — its headings and notices — exist in the languages an offer's
  specification has them in. For any other language they are in English, and the card says *Page
  words in English* beside the selector.
- The lots' **photos** keep the labels they were made with; they are not remade for the language.

### The buyer's picks

On the link, **the buyer ticks the lots they want**. Each lot still for sale has a tick box, and a
tick is saved the moment it is made — there is no button to send. A line pinned under the lots sums
what is ticked at the lots' current prices (*3 lots ticked · 45.00 EUR*). A sold or withdrawn lot has
no tick box. The buyer can tick while the proposal is Preparing or Sent; once it is sold or declined
the page says only that the offer is closed. Printed or saved as a PDF, the page has no tick boxes.
The buyer only ticks — talking and haggling stay in your chat.

You see the picks in the app — nothing is sent to you:

- On the proposal's screen, a line above the lots reads *Buyer picked 3 lots · 2 hours ago*, timed
  from the buyer's last tick or untick, and each lot they ticked is marked **Picked by the buyer** in
  its row. A lot they ticked that has since sold elsewhere or been withdrawn reads **Picked, no longer
  available**.
- The **Proposals** list shows *Buyer picked 3 lots* on each proposal that has picks.
- **Convert to sale…** opens with the buyer's picks already ticked (below).
- Your assistant reads them too, through the [Assistant API](agent-api.md), and can sell the
  proposal as the buyer picked it. It never ticks or unticks a lot for the buyer.

The picks stay when you reopen the proposal. A lot taken out of the proposal loses its pick.

### Sent, reopened, declined

A proposal starts **Preparing**: lots come and go and their titles and prices change. **Mark sent**
once it has gone to the buyer — it needs at least one lot. Nothing else at the desk marks it sent
(above); on the phone, sharing a proposal through the phone's share menu marks it sent too
([Proposals on the phone](phone.md#proposals)). When the
buyer opens the link, the document's window shows it as *last opened*, with the number of visits and a
**Visit history** ([Who opened a share link](share-links.md)); that changes nothing either.

**A sent proposal stays as the buyer saw it.** It takes no new lots, none is taken out, and no lot's
title or price changes — not on the proposal's screen, and not on the lot's own offer screen either,
which says why when you try. The **New offer** and **Generate offers** windows no longer offer it.
The buyer's message is written from the Direct platform's template, so nothing on the proposal
changes it.

To change it, **Reopen** it: it is **Preparing** again and changes as before, and its screen notes
that the buyer was sent an earlier version, and when. Once you have sent it again, **Mark sent** and it
is **Sent** with the new time.

**Decline…** closes it as **Declined** and **withdraws every lot still open**; the copies stay in
your inventory. A declined proposal changes no more. A proposal becomes **Sold** once the lots the
buyer took are sold — see below. A sent proposal is sold or declined as it stands, without reopening
it.

### Selling it

When the buyer answers, **Convert to sale…** on the proposal's screen records what they took. The
window takes the whole screen: the lots on the left, the sale they go into on the right. Each lot
shows what its row on the proposal's screen does — its photo (its first copy's, dashed, while it has
none of its own), its number, its offer (opens in a new tab), its title, its stamps, its state and
its sets and copies — and, beside the price, its **catalogue value** and **cost** per set, so the
price agreed with the buyer can be read against them. Hover a marked cost for what it counts.

1. **Tick the lots the buyer took.** The window opens with the lots the buyer ticked on the link
   already ticked ([The buyer's picks](#the-buyers-picks)); change any of them before selling. The
   tick in the lots' heading ticks every lot, or clears them all; with some ticked it shows partly ticked. Each comes at its proposal price; change it there
   for a buyer who haggled — the sale gets the new price, the lot keeps its own. A lot with several
   sets sells all of them, each at that price. A lot already sold, withdrawn, or whose copies have
   sold elsewhere meanwhile is greyed with the reason and can't be ticked.
2. **Choose the sale.** **A new sale** is on Direct, to the proposal's contact, dated today. Or pick
   one of the contact's **sales still open** — on **any** platform, typically the Facebook sale they
   have just bought from. That sale keeps its platform, buyer, currency and fees, and the lots join it
   at the prices you ticked them at, so everything goes in one parcel. A sale in another currency than
   the lots is shown but can't be picked.
3. **Sell.** The footer sums the ticked lots — lots, sets and copies, the price total, their cost and
   the **profit or loss** against it — and says how many lots will be withdrawn (*6 lots withdrawn*).
   The ticked lots are sold, **the lots not ticked are withdrawn**, and the proposal closes as **Sold**.

**A ticked lot whose copies are also in another open offer** says so under the lots, before you sell —
*Lot 3: a copy is already in an open offer · #7375 is on Facebook #3012 — #7401 is listed nowhere ·
Swap*. Sold as it is, that other offer is then flagged as [holding a copy sold
elsewhere](#keeping-platforms-in-sync--needs-action). **Swap** puts the copy listed nowhere in the
lot's set straight away (the [rule](#a-copy-already-listed-elsewhere) is New offer's), so the sale
sends it and the other offer keeps its copy.

Ticking nothing is not a sale: a buyer who takes nothing has declined, so use **Decline…**.

The proposal's screen then links to its sale (*sold in sale #12 on Facebook*), and the sale's screen
says *from proposal #4*. A proposal's lots can join a sale on another platform — and so can any offer:
**Add sold offers** on a sale's screen lists sets from offers on every platform (see
[Sales](sales.md#step-2--add-the-sold-sets)).

Your assistant can put a proposal together, price it, convert it and delete it for you through the
[Assistant API](agent-api.md#what-it-can-do-and-what-it-will-not); a sale it records waits for your
review. Sending and declining stay here.

### A proposal made from a Facebook post

A regular buyer may get first refusal on a post before it goes up. Rather than sending them the post's
preview, make the post into a proposal for them: **Make a proposal…**, in the **⋮** beside the title on
the post's screen, asks who it is for and opens a new **Preparing** proposal. It is offered while the
post is not yet up and no proposal made from it is still open. The post's screen on the phone offers it
too ([Making a proposal of a post](phone.md#making-a-proposal-of-a-post)).

**The proposal's lots are the post's own offers**, not copies of them. They stay on Facebook in the
post's group, carry the post's lot numbers, and the two screens link to each other — *made from post
#12* on the proposal, *Proposal #4 for Jan Kowalski* on the post. Lots are added, taken out and put in
order on the post, and the proposal follows while it is **Preparing**; its own *Add offers…*, *New
lots…* and *Take this lot out* are not offered. Everything else works as on any proposal: the message,
photos, document and link, **Mark sent**, **Reopen**, and the buyer's picks.

While the proposal is **Sent**, the post's lots are fixed with it: no lot is added, taken out or put in
another order on the post, and no lot's title or price changes, until the proposal is reopened, sold or
declined.

- **Convert to sale…** sells the lots the buyer took, by default into a new sale on Facebook to the
  buyer (or one of their sales still open, as on any proposal). A sold lot stays in the post as sold
  and does not go up with it. **The lots not taken stay in the post as they were.**
- **Decline…** closes the proposal and **withdraws nothing**: every lot stays in the post.
- **Publish…** on the post while the proposal is open asks first — *Proposal #4 for Jan Kowalski is
  still open — publish anyway?* Going on publishes the post and leaves the proposal open: the buyer can
  still be sold whatever is unsold, and a lot sold on Facebook shows as no longer available on their
  page.
- A post with an open proposal can't be deleted; decline or [delete](#deleting-a-proposal) the
  proposal first. Deleting a post whose proposal was **declined** deletes that proposal with it, as
  it would otherwise be left with no lots; the post's confirmation names it.

Once a proposal made from a post is closed or deleted, the post can be made into a new one; the lots
still for sale move to it.

### Deleting a proposal

A proposal made by mistake, a test, or one of no more use can be deleted outright: **Delete
proposal…** in the **⋮** on its screen, or in the **⋮** on its row in the list of proposals. It is
offered for a proposal that is **Preparing**, **Sent** or **Declined**. A **Sold** proposal can't be
deleted — it is the record of how its sale came about.

The confirmation names the proposal and its contact, says how many lots go with it, and that it can't
be undone. For a Sent proposal — or any with a link — it also says the buyer's link stops working.

- **Its lots are deleted with it**, as deleting those offers would, and their copies are free to go
  into a new offer.
- **A lot already sold is kept** with its sale; it just no longer belongs to a proposal.
- **A proposal made from a Facebook post deletes no lot**: the lots are the post's and stay in it as
  they are. The post can then be made into a new proposal.
- **The buyer's link** then says the offer is no longer available, and the buyer's picks go with the
  proposal.

A deleted proposal's number is not given again: the next proposal keeps counting from the highest
number ever given.

## Related

- [Inventory](inventory.md) — the copies you compose offers from.
- [Sales](sales.md) — record a sale when an offer's set sells.
- [Platforms](platforms.md) — the marketplaces you list on, and what a new offer on each starts as.
- [Purchases](purchases.md) — where a copy's cost-basis comes from, used later for profit/loss.
