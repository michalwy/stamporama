# Sales

A **sale** records that one or more of your [offers](offers.md) sold. A sale happens on a single
platform, in a single currency, on one date — the date the exchange rate is frozen at, so
profit/loss is measured against a fixed rate. The **currency comes from the platform**, the same
one its offers use, so an offer and its sale always agree.

Open the **Sales** screen from the **Selling** section of the sidebar.

## Recording a sale

Recording a sale works like [purchases](purchases.md): you create a short **header** first, then
add what sold on the sale's own detail screen.

If the sale happened on **Allegro** and your account is connected, you do not have to type any of
it: **Marketplaces → Allegro** lists the orders waiting to be recorded, and **Record sale from
order** opens this same form pre-filled from the order — buyer, order number, what was paid,
delivery method and the sold sets. You still review and save it yourself. See the
[Allegro guide](allegro.md#recording-the-sale-from-the-order).

### Step 1 — the header

Click **Record sale** and fill in:

- **Platform** — the marketplace the sale happened on, chosen from your switched-on
  [platforms](platforms.md). A sale is single-platform. When the sale list is [filtered to a
  platform](#finding-a-sale), that platform is **pre-filled** — recording a sale while looking at
  one marketplace is nearly always a sale on it — and you can still change it.
- **Buyer** — who bought (optional). Search or add a buyer contact; leave it blank if the buyer
  is unknown or anonymous.
- **Order number** — the transaction/order number from the marketplace (optional), so you can
  reconcile the sale against the external system later. Shown on the sale row and header.
- **Transaction link** — the address of the order/transaction page on the marketplace (optional).
  Paste whatever the platform gives you; it is stored as-is.
- **Sale date** — defaults to today; the FX rate to your base currency is frozen at this date.
- **Currency** — fixed by the platform and shown locked; every amount on the sale is in it. The
  first time you sell (or list) on a platform that has no currency yet, you pick one inline and it
  is saved to the platform.
Every amount field accepts either a comma or a period as the decimal separator — type `12,50` or
`12.50`, whichever your keyboard gives you. It also takes a small sum: type `12,50+7,50` or
`(4,20+1,80)/2` and the field replaces it with the result as soon as you leave it. Once you leave
it — Tab, Enter or a click elsewhere — the amount is shown with two decimal places (`1,5` becomes
`1.50`, `3` becomes `3.00`), and a third decimal is rounded half up (`1.555` becomes `1.56`): what
the field shows is what is saved. An empty field stays empty.

- **Buyer handling** and **Commission** — the amounts you know at sale time: the postage/handling
  the buyer paid you (**adds** to proceeds) and the platform's fee (**subtracts**).
  - **Buyer handling has two entry modes.** By default you enter the **total the buyer paid** and
    the handling is worked out as **total − the offer prices**; the total is remembered, so as you
    add sold sets the handling **shrinks by itself** and the total stays put. Use **Enter handling**
    to type the handling directly instead (then the handling is fixed and the total is whatever the
    offers plus handling come to). At creation no sets are picked yet, so the total equals the
    handling until you add them. A total below the offer prices — which would make handling
    negative — is flagged and can't be saved.

- **Shipping option** and **Postage** — how the buyer asked for it to be sent, and what
  posting it costs you (**subtracts**). The envelope and cards it goes in are added on the sale
  itself — see [Packing supplies](#packing-supplies). The list is the platform's own: the
  [shipping options](platforms.md#shipping-options) you set up on the platform, each shown with what
  the buyer pays for it. Picking one fills in the postage and its currency from the carrier service
  the option is linked to — what that service costs *you*, from your rate list under
  [Settings → Carriers](collections.md#carriers); an option linked to no service leaves the postage
  for you to enter. Change either afterwards whenever this parcel cost something else. **Custom…**
  lets you name a one-off option that isn't worth adding to the list. Both stay editable on the
  detail screen — the real postage often turns up later than the order. The service's carrier is a
  default for the [shipment](#tracking-the-shipment), overridable on each sale.

- **Sent as** — the carrier service the parcel actually goes by, when it is not the one the buyer's
  option is linked to. See [Sent as](#sent-as).

**Continue** creates the sale and opens its detail screen.

### Step 2 — add the sold sets

On the detail screen, **Add sold offers** opens a browse-and-pick dialog listing every
[set](offers.md) still sellable, grouped by offer. Each offer is listed by
its **title** — the one you typed, or the one the app generated — with the label derived from its
sets underneath, so you recognise a listing either by what you called it or by what is in it. An
offer with no title shows that derived label on its own. **Search** matches the **title**, the
derived label, a set, a catalog number, or the **location ref** of a copy inside a set. Each set is
a whole sellable piece:

- A single-set offer is **one row** — ticking it sells the whole thing.
- A multi-set (quantity) offer is a **collapsible row**; expand it to tick the specific sets the
  buyer took. A set is indivisible — a series never breaks apart, so selecting it retires all of
  its copies together.

**Sets from other platforms.** A buyer on one platform often takes something listed on another — a
Facebook buyer who also wants a stamp that is up on Colnect. The **Platform** facet on the left
starts on the sale's own platform; **All platforms** below it, then each other platform with its
count, lists what is sellable there too, and a row from another platform names it. Such a set is
sold into this sale exactly as one from the sale's own platform: the sale's commission and fees
apply, and its price is typed in the sale's currency — pre-filled from the asking price only where
the offer is in that currency. A listing **in active bidding** on its own platform is not offered:
a bid there has already promised it to someone else.

What it does to the offer is what any sale does: the set is sold, a single-set offer becomes
**Sold**, and a quantity offer has one set fewer, flagged **Changed since listed**. But nothing on
the other platform has ended its listing, so a single-set offer sold out this way is also flagged
**Close on Colnect** (the offer's own platform) and listed under **Needs action** and in the
notifications, until you end the listing there and press **Listing closed** on the offer's screen.
The offer stays Sold. On the **Sold units** list the set reads *from Colnect #2961* — the platform
and number of the offer it came from — and the offer's screen names this sale, as for any sale.

Your ticks survive the search box and the **Platform** and **Type** facets, so you can find one listing, tick it,
search for the next and add them together. When some of what you have ticked is off screen the
button says so — **Add 7 sets (3 hidden by these filters)** — and with everything on screen it
stays a plain **Add 7 sets**.

Tick every set that sold and set each one's **sale price** in the sale currency (the offer's
asking price pre-fills when it is in that currency — always so on the sale's own platform). The price is
just a starting point — **override it** whenever the set actually sold for a different amount (say
you gave the buyer a discount). The override belongs to **this sale only**; the offer's own asking
price is never changed. **Add** records them all at once. You can come back and add more sets later,
or **Remove** one from its row menu.

Every ticked set needs a price, so if you clear one and then search it away — or fold up the offer
it sits in — **Add** goes dead over a row you can no longer see. The dialog says which: a warning at
the foot of it reads **2 picked sets have no price**, and pressing it clears the search and any
other filter that was hiding them and shows exactly those sets, opening the offers they sit in. The
**Without a price** entry under **Selected** does the same thing and stays lit while the list is
narrowed that way, so you can see the picker is showing a slice and click it again to come back.
Both disappear the moment the last price is filled in.

Already added a unit at the wrong price? On the **Sold units** list, click a unit's price to **edit
it in place** — the existing figure is selected as the editor opens, so typing replaces it outright
(Enter or click away saves, Escape reverts) — again, only the sale record changes, and
the gross, net, and any total-based buyer handling recompute automatically.

A sale is **single-currency**, so on the sale's own platform only offers in the sale's currency can
be added. If you changed the platform's currency after listing, any offer still on the **old**
currency is shown flagged **⚠ CUR — re-list** and can't be selected — re-list it in the platform's
current currency first. An offer from another platform is never flagged this way: its price is
simply typed in the sale's currency.

### Selling copies that are on no offer

Not every stamp that leaves was listed first — one sold to someone who asked for it, at a fair, to a
friend. **Add unlisted copies**, beside **Add sold offers**, sells such copies without making an offer for
them. It opens a picker of every copy **in stock** — in hand, not sold, not traded away, not
disposed of — whatever it is kept for, with the area tree and year facets on the left and a filter
box over the list (stamp, issue, catalog number or location ref) — and **Not on any open offer**
beside it, for the copies listed nowhere: a copy that is on an offer can be sold here too, and its
offer is then flagged as sold elsewhere. Tick the copies, type the **price
for the set** in the sale's currency and press **Add**: the copies become **one set on the sale,
with that one price**, as an offer's set is sold at one price rather than stamp by stamp. The price
starts empty and has to be typed — there is no offer to take an asking price from.

The filter box finds what the **Copies** list finds for the same text and the same ticked
catalogues: it searches your whole stock, so a copy entered long after the others is found as
readily as an old one. The picker shows at most the first 1,000 copies at a time; when there are
more, a line above the list says so — type a search or pick an area to narrow it.

Each pick is a set of its own, so open **Add unlisted copies** again for the next one; a sale can hold any
number of them beside sets from offers. On the **Sold units** list such a set reads *on no offer*
beside its copy count, is named by its copies (or the name you gave it) rather than by an offer, and
its price can be edited in place like any other.
It appears nowhere in **Offers**, and on the [packing list](#printing-a-packing-list) its **Offer**
column reads `—`.

A copy that is also in an offer can be picked. That offer is then flagged **Needs action**, exactly
as when a copy sells under another listing — see [what a sale changes](#what-a-sale-changes).

The same can be done from **Copies**: tick the copies and choose **Sell…** — see [selling copies
without an offer](inventory.md#selling-copies-without-an-offer).

### Free extras

A few stamps often go into the parcel for nothing, on top of what the buyer bought. **Add free
extras**, beside **Add unlisted copies**, proposes which copies to give away:

1. Type **Copies** — how many at most — and/or a **Budget**: an amount in the sale's currency, or,
   with **% of order** chosen, a percentage of the **order** (the sale's sold sets, without shipping
   and without free extras; the dialog's footer shows it). Either may be left empty, but not both.
2. Press **Propose**. Whole series come first (see below); then the copies are listed **cheapest first** by their catalogue value — never by
   what you paid — and, at the same value, copies on no offer come before listed ones (a listed
   copy shows its offer's chip). The proposal ticks the cheapest that fit **both** limits: no more copies than the count,
   and a total no higher than the budget. What the buyer bought does not affect the choice.
3. Untick a proposed copy, or tick another one from the list below it to swap it in. The summary
   in the footer, beside **Add**, shows the **budget**, what is **ticked** and what is **left** —
   for the value, and for the number of copies when you gave one — and follows the fields as you
   type and tick. A budget given as a percentage shows as the amount it comes to. When your ticks go
   over a limit the summary turns amber and says **over by** how much; that is your call, and
   **Add** stays available. With neither limit given it shows only what is ticked.
4. Press **Add**. The ticked copies go onto **one line** of the sale, named **Free extras**, priced
   at **0** and marked **Free extra**, with the copies listed under it as on any set. Adding more
   later puts them on that same line rather than opening a second one.

**A free extra never breaks a complete series.** A complete set of a series — every stamp of one of
your [checklists](collections.md#checklists), all in one condition, certificate status and format, as for
[complete-set offers](inventory.md#generating-offers-in-bulk) — can go **whole**: it is listed first,
as one row named after its issue and checklist that ticks all its copies together, worth their
values summed and counting as that many copies. **Propose** fits whole series first, cheapest first,
and fills what the limits leave with single copies. A single copy is offered only when its stamp is
held **more times than the series' complete sets need**: with a series A B C held A×2, B×3, C×2 there
are two complete sets and one B to spare; held A×3, B×3, C×3, no copy goes alone; held A×2, C×1 (no
B), there is no complete set and all three may go. Only copies that could be given away at all count
towards a set, and a set holding a copy with no value is not offered. Adding copies that would break
a set is refused.

**Narrow the copies to what the buyer collects.** The area tree and the years on the left, and
**condition**, **certificate** and **format** above the list, filter the candidates as they filter
**Copies**. **Propose** then picks only from what the filters leave, replacing whatever was ticked.
A copy you ticked stays ticked when a filter hides it: the summary still counts it, and **Add**
says how many ticked copies are hidden by the filters. A whole series is listed when all its copies
are in the filters; whether a set is complete is still counted over all your copies, so a filter
never frees a copy that would break one. The filters start empty each time the dialog opens.
While a filter change is on its way, the list says **Refreshing for the new filters…** and stays
greyed out: the copies still shown are the previous filters' answer, cannot be ticked, and
**Propose** waits until the new list is in.

When the sale's platform states [free-extras settings](platforms.md#sales), the dialog
opens with them: the **Budget** is filled in as the platform's percentage of the order, capped at its
maximum, and a line beside the summary says what the platform's rule is. Change it freely for this
sale; nothing is ticked until you press **Propose**. When the order is under the platform's minimum,
that line says **no free extra is due** and nothing is filled in — you can still add one by hand.

When the sale's buyer has [free extras of their own](contacts.md#free-extras), each value is the one
better for the buyer — the lower minimum order, the higher percentage, the higher maximum — of theirs
and the platform's, and the rule's line marks the ones that came from the buyer with their name.

Only copies that could really go are proposed: **in stock** (in hand, not sold, traded away or
disposed of), marked **for sale** or **for trade** — never a copy kept only in your collection —
on no open trade or proposal, and with a value. A copy with no value cannot be ranked or counted
against a budget, so the dialog only says how many such copies there are. Each row shows the copy's value once, at
its right end, as on **Copies**; values in another currency than the sale's are converted at the
sale's rate to rank them and add them up.

The free extras are an ordinary line in everything else: each copy leaves your holdings, a listed
copy leaves its offers as a copy sold off no offer does (the offer is flagged **Needs action**), and
their **cost counts against the sale's profit**. The line's price cannot be edited. To give one copy
back, take it off the line from its row's **⋮ → Take off the sale** (see
[Taking one copy off](#taking-one-copy-off)) — and add it as a sold set if it was sold after all;
once the last copy has gone, the line goes too. On the [packing list](#printing-a-packing-list) the
free extras always print as a **Free extras** section of their own, last, each copy marked
*(free)*, whatever the sheet is grouped by, and the header's **Copies** gives
the parcel's total first, then its parts adding up to it — *61 (56 in 14 sold sets + 5 free
extras)*. A sale with no free extras reads *61 in 14 sold sets*. Merging two sales, or moving the
free extras to a sale that has its own, leaves one **Free extras** line. A sale recorded before free
extras shared a line keeps its one line per copy.

### Step 3 — amounts

The **Amounts** section shows the proceeds breakdown: the gross of the line prices, the shared
amounts, and the resulting net. Each shared amount — **my shipping** (−) and **commission** (−),
plus **buyer handling** (+) when you entered it directly — is **editable in place**: rows with a
pencil (✎) can be clicked to edit. Click the value (or **Set** when empty), type the amount, and
press Enter (Escape reverts).

When the sale's currency differs from your base currency, each amount also shows a base-currency
equivalent (**≈ 200 PLN**) beside it — gross, buyer handling/total, commission, and each sold unit's
price — converted at the sale's **frozen** rate. The net proceeds are already shown in the base
currency, and the sale list shows each sale's net in base too.

**The shipping row carries the option too.** Click it and the first control is the shipping option
the buyer chose — the platform's list, plus **Custom…** for a one-off you name here — followed by
**Sent as** ([below](#sent-as)). Picking a listed option re-fills the cost with its service's usual
price, still editable. Clearing the amount leaves the option standing: knowing a parcel went
registered is worth recording before the postage receipt turns up. Renaming or re-pricing an option
later never rewrites a sale already recorded — each sale keeps the name it was sent under — and an
option a sale points at can't be deleted; rename it instead.

### Sent as

What the buyer chose and how the parcel actually went are two different facts. A parcel that turns
out bigger or heavier than the buyer's option allows goes by another service — the carrier's next
size up, or another carrier altogether. **Sent as** records that service, from the whole of your
rate list under [Settings → Carriers](collections.md#carriers), of any carrier.

- **It starts as the option.** Its first entry, *As the option*, names the service the buyer's
  option is linked to, and a sale that never says otherwise — every sale recorded before Sent as
  existed among them — goes by that service.
- **The postage follows it.** Picking a service fills in what it costs you, still editable;
  back to *As the option*, the option's service's cost. While a sale is sent as another service,
  changing the option no longer touches the postage. Postage you type is what is saved — the last
  word, as before — and a sale with neither a linked service nor Sent as has typed postage only.
- **So do the packing supplies**, by the [same rule](#packing-supplies) as a change of option: lines
  still exactly the old service's become the new one's, lines you changed stay.
- **And the carrier**: the [Mark as sent](#fulfillment-status) prompt pre-selects Sent as's carrier.
  A carrier already recorded follows too when it was the old service's; one you picked by hand stays.
- **The buyer's option stays as recorded**, with what the buyer paid for it — the buyer message, the
  packing list and the option's own name still say what was bought.

The **Postage** row names Sent as — *sent as InPost: Locker* — only when it differs from the
option's service, so the common case stays quiet. Change it on that row or in **Edit header**.

**My shipping can be in any currency.** Postage is often paid in your own currency, not the
marketplace's, so the shipping row has its own currency selector (defaulting to the sale currency).
Whatever currency you pick, the cost is converted **straight to your base currency** at the rate on
the sale date, and it's the base amount that feeds profit. The row shows the base equivalent beside
a foreign-currency amount (or flags **no rate** if none is known yet). Because shipping lands in the
base currency, the **net proceeds** figure — on the sale, its rows, and the list — is shown in the
**base currency**. For a single-currency collection (base = sale currency) nothing looks different.

### Packing supplies

What a parcel costs you is more than its postage: the envelope and the transport cards go in too.
The **Packing supplies** card under the amounts records them — **Add supplies**, pick a supply and
say how many the parcel used (*C6 envelope × 1*, *Transport card A6 × 2*). There is no price to
type: the supplies are **taken from your stock**, oldest batch first, and each unit costs what it
cost in the batch it came from ([Packing supplies](purchases.md#packing-supplies)). Name your
supplies once under **Settings → Packing supplies** first.

**You pick only from what is on hand.** The parcel was packed from what is on the shelf, so the
**Supply** list offers only supplies you have in stock, each with how many — *C4 envelope — 12 on
hand* — and a larger **Quantity** is marked on the field (*Max 12*) and **Add** cannot be pressed.
With nothing on hand, the window says so: supplies come into stock on a purchase's **Packing
supplies**. **Edit line** keeps the line's own supply in the list even when none is left, and counts
what the line already took as available — so you can keep or lower its quantity, and raise it only by
what is on hand.

**My shipping is then the postage plus the supplies**, added up for you. The amounts show it as two
rows — **− Postage** and **− Packing supplies**, the latter in your base currency — and the card's
header states the sum with its parts: *Postage 12.00 + supplies 1.40 = my shipping 13.40 PLN*. The
net and the profit use that total.

- **Changing or removing a line returns the supplies to stock**, to the batches they came from, at
  the costs they were taken at. Using fewer gives back the units taken last. Deleting the sale
  returns all of them.
- **A line can still come in short of stock** — filled in by a shipping option (see below),
  recorded before this rule, or left short by a purchase's batch lowered or deleted later. The
  line is kept, the units your stock did not have are named on it (*2 units not in stock*) and cost
  nothing yet, and the supplies figure and the profit are marked **incomplete** — the profit with
  `≤`, since the true figure can only be lower. The next purchase of that supply covers them by
  itself, earliest sale first, and the mark goes. The **Packing supplies** screen says how many units
  sales are waiting for.
- A unit from a batch bought in another currency with **no rate** into your base currency is
  counted the same way — no cost yet, the total incomplete — until the purchase has a rate.
- **A shipping option can fill them in.** When the [carrier service](collections.md#carriers) a
  platform's [shipping option](platforms.md#shipping-options) is linked to lists its usual supplies,
  choosing the option — when you record the sale, on the **Postage** row or in **Edit header** —
  adds those lines, taken from stock like any other; adjust them for this parcel as you need.
  **Changing the option** — or [Sent as](#sent-as) — swaps the lines that are still exactly the old
  service's for the new one's, and keeps any line you changed or added yourself (a line you raised to *5 cards* stays, and
  the new service's cards are not added beside it). Saving the same option again brings back nothing
  you removed.
- **A sale recorded before supplies existed keeps its typed amount** as its whole shipping, and its
  row still reads **− My shipping**. Add supply lines to it only if you want to restate it as
  postage plus supplies — then lower the typed amount to the postage alone.

If the sale is anchored on the **total paid** (the default), the breakdown instead shows an
editable **Total paid by buyer** row and a read-only **buyer handling** derived below it — the
handling follows the total minus the offer prices and re-settles automatically as you add or
remove sold sets. If the total ever falls below the offer prices, handling is held at 0 and a
warning asks you to raise the total. Switch a sale between the two modes any time from **Edit
header**.

**The total paid can be in another currency than the sale's.** An offer priced in EUR on Colnect is
often paid by a bank transfer in PLN — record what actually arrived: click the total, type the amount
and pick its currency next to it (the same choice is beside the total on **Edit header** and on the
**Mark as paid** prompt). The sale's currency is the default, and your base currency is offered right
after it. A total in another currency is converted to your base currency at the rate of the day you
save it, so:

- **Net proceeds** are the payment as it arrived — paid in your base currency, it is exactly the
  amount on your bank statement (less the commission and your shipping), with no estimate in it;
- **buyer handling** is still derived (total − offer prices), with the total converted to the sale's
  currency, so it is shown with **≈**. If the transfer comes to a little less than the offer prices at
  that rate, handling shows the small negative difference instead of a warning: it is the exchange
  difference, and the net still equals what was paid;
- if no exchange rate is known for that currency yet, the total shows **no rate** and the sale has no
  base figure until one is.

Merging two sales sums their totals only when both were paid in the same currency; otherwise take
one of them.

Once a transaction link is set, a **Transaction** link appears on the sale row and in the detail
header, and opens the marketplace's order page in a new tab. On the row it opens the link only — the
sale itself doesn't open — and it's also in the row's **⋮** menu as **Open transaction**. In the
header, use the **✎** beside the link to change it without navigating away; if no link is recorded
yet, click **Add transaction link** and type one. You can set or change it whatever the sale's
[status](#fulfillment-status) is, including long after it was delivered — the order page is usually
what you go back to once a sale is done.

You can revise the header (platform, buyer, date, buyer handling, commission) any time with
**⋮ → Edit header** — though the platform is locked once units are recorded, since a sale stays on one
platform. The currency stays fixed as a permanent record: editing a sale never rewrites it, and
changing the platform's currency later leaves existing sales untouched.

## What a sale changes

- The exact **copies** that left are recorded on the sale and become **unavailable** — they drop
  out of your for-sale inventory and can never be sold twice.
- Each **offer** flips to **Sold** once *every* one of its sets has sold through it; a partial sale
  keeps it **Active** for its remaining sets — and marks it **Changed since listed**, because the
  live listing now advertises a quantity it no longer has and pictures a copy that has gone. Push the
  update (regenerating the photos on the way, which drops the sold set from them), or say the listing
  is up to date by hand. See [listings that no longer
  match](offers.md#listings-that-no-longer-match).
- Any **other active offer** — on another platform — holding a set with a copy you just sold is
  flagged **Needs action**, so you can take those stale listings down. See
  [keeping platforms in sync](offers.md) on the Offers page. A copy sold [on no
  offer](#selling-copies-that-are-on-no-offer) flags every offer holding it the same way.
- **Removing** a unit from the sale puts its copies back in stock, whether it came from an offer or
  from no offer at all.

The shared amounts are split across the sold units in proportion to their sale prices, and each
unit's net is converted to your base currency at the frozen rate — this is what
[profit and loss](#profit-and-loss) is measured from.

## Profit and loss

Under **Net proceeds**, the **Amounts** section shows what the sold copies **cost** you — their
[cost-basis](inventory.md#cost-basis), in your base currency — and the **profit or loss**: the net
proceeds minus that cost, green for a profit and red for a loss. Each sold unit's card shows its
own **profit** under its net, too: the unit's net against the cost of the copies in it.

A profit is only stated where it can actually be worked out. A copy is **left out** — never
counted as costing nothing — when:

- **its cost is pending and cannot be estimated** — it belongs to a purchase lot that is still open,
  and no estimated cost can be worked out for it (see below);
- **it has no cost recorded** — you added it by hand, or it came through no purchase lot (on the
  sale's own screen such a copy is counted instead, see [Incomplete profit](#incomplete-profit-a-copy-with-no-cost));
- **it has no opening value** — it came in on an [opening balance](purchases.md#opening-balances)
  whose lot was given no value, so there is nothing to measure a profit against (a copy from a lot
  *with* an opening value counts against its share of it, as against a purchase price);
- **there is no exchange rate** — the sale, or the shipping you paid, is in another currency and no
  rate to your base currency is known for the sale date; then none of the sale's copies can be
  counted;
- **its share cannot be split** — its own cost is known, but it went in the same unit as a copy
  that is left out, and the unit's net cannot be divided between them because a copy on it has no
  catalog price.

On a sale where only some copies are left out, the figure is marked **incomplete**: the cost and
profit cover the copies that could be counted, and a note says how many of how many that is,
what their proceeds were, and why the rest were left out. Where nothing can be counted, the row
reads **cannot be computed** and the note says why. A sold unit shows its profit only when every
copy on it counts; otherwise it reads **profit —**, and hovering it says which copies are missing
what.

**Estimated profit while a purchase lot is still open.** A copy whose lot is not closed yet has no
settled cost, but it has an **estimated** cost — the figure its purchase order and its own page show
— and this screen counts it at that estimate, so you can judge a sale before you close the lot. A
profit that leans on one is marked as an estimate the way an estimated cost is: `~` and italic, on
the unit's profit and on the sale's cost and profit, which is then labelled **estimated**; a note
(and the unit's hover) says how many copies are estimated. The mark is shown once — *~−10.59 PLN*.
An estimated profit is still **green when it is a profit and red when it is a loss**, as a settled
one is, so *~−3.90 PLN* reads as a loss at a glance; only zero, and the estimated cost, which has no
sign, stay neutral. Once the lot is
closed, the same figures show the actual cost, with no mark and nothing for you to do. A copy whose
cost cannot be estimated (no catalog value, no exchange rate on the purchase, not delivered) is
still left out as pending. Only the sale's own screen counts estimates: the profit and loss screen
and the Overview keep such a copy pending until its lot is closed.

#### Incomplete profit: a copy with no cost

A copy with **no cost recorded** at all — not pending, simply none — would otherwise hide the profit
of the whole unit it sold in: one such copy in a set of twenty would leave the set reading
**profit —**. So the sale's own screen counts the unit over the costs it **does** know, and marks the
figure as **incomplete**, e.g. *profit ≤ +18.40 EUR · 1 copy without cost*.

- **`≤`** says the figure is a ceiling, not an estimate: it leaves out a cost, so the true profit
  can only be lower. Hovering *1 copy without cost* says so.
- Clicking **1 copy without cost** opens a short list of those copies; each one links to the copy's
  own page, where you set its cost.
- The sale's **Profit / loss** is marked **incomplete** too, with `≤` on its figure and a note
  naming the copies the same way.
- An incomplete figure keeps its sign's colour: green for a profit, red for a loss.
- Once every such copy has a cost, the mark goes and the unit shows a plain profit.

A copy from an opening balance with no value is still left out (see above): its cost is not missing,
it was deliberately not stated. And as with estimates, only the sale's own screen counts these
copies: the profit and loss screen and the Overview still leave them out.

**Packing supplies without a cost** — units used beyond your stock, or from a batch with no exchange
rate ([Packing supplies](#packing-supplies)) — mark the sale's **Profit / loss** as **incomplete** in
the same way, with `≤` and a note saying how many units. They cost nothing in *my shipping* until a
purchase covers them, and so on the profit and loss screen and the Overview as well.

### The profit and loss screen

Click the **Realized profit and loss** tile on the [Overview](overview.md) to open the **Profit and
loss** screen. It shows where that figure comes from. Everything on it is in your base currency.

- **Dates** — pick a **From** and a **To** date to look at part of the collection's history; either
  end can be left open. **All dates** clears both. A sale counts on the day it was sold, and a
  write-off on the day it was recorded.
- **Totals** — three figures: the **sales** profit or loss (with the proceeds, the cost and the
  number of sales), the **write-offs**, and the **result**: the sales profit less the write-offs.
- **By period** — the same figures for each **Month** or each **Year** that had a sale or a
  write-off, oldest first, with a total at the bottom.
- **By platform** — the sales figures for each platform. Write-offs have no platform, so they are
  their own line, and the result under them is the same result as in the totals.
- **By sale** — every sale in the range, newest first: its date, number, platform and buyer, and its
  net proceeds, cost and profit. These are the figures the sale's own screen shows, except that a
  copy whose purchase lot is still open stays pending here rather than counted at its estimated cost,
  and a copy with no cost recorded is left out here rather than counted at none.
  Click a row to open the sale.

**Write-offs** are the copies you marked as no longer held — lost, damaged or otherwise gone. They
brought in nothing, so what they cost is a loss, and leaving them out would make the result look
better than it is. A copy that was sold and then marked gone counts only with its sale.

The rules for copies that cannot be counted are the ones [above](#profit-and-loss): a copy is left
out — never counted as costing nothing — and every line that left one out says how many and why. A
written-off copy whose cost is still pending, or has none recorded, adds nothing to the loss and is
counted apart the same way. A line where nothing at all could be counted shows **—** instead of a
figure.

With **All dates**, the sales figures are exactly the ones on the Overview tile.

Added up over every sale, these are the figures the [Overview](overview.md)'s **Realized profit and
loss** tile shows. A copy [traded away](trades.md) is not a sale and has no profit here.

## The sale's screen header

The top of a sale's screen is laid out in three rows, each with one job:

- **The sale and its tools.** The sale's own short number (`#129`, the one the quick-jump box takes
  as `s 129`; not the marketplace's order number), the platform and the buyer, a **pin** beside them that keeps the sale
  in the sidebar's Pinned section (highlighted while pinned; click again to unpin), and on the right
  four controls:
  - **Conversation (N)** — [the conversation with the buyer](#the-conversation-with-the-buyer);
  - **Buyer ▾** — [**Message to buyer**](#message-to-the-buyer) and
    [**Ask the buyer…**](#letting-the-buyer-choose);
  - **Print ▾** — the [**Packing list**](#printing-a-packing-list) and the
    [**Order summary**](#printing-an-order-summary-for-the-buyer);
  - **⋮** — **Edit header**, [**Merge with…**](#merging-two-sales),
    [**Add attachments**](#attachments), [**Add note**](#note) and
    [**Cancel sale…**](#cancelling-a-sale-the-buyer-never-paid-for).

  An entry the sale's state rules out stays in its menu, greyed out, with a line saying why — for
  example **Merge with…** on a sent sale, or **Ask the buyer…** when no set is waiting for a choice.
- **The facts.** Date, currency, the marketplace's order number, the **Transaction** link, the
  parcel's tracking number, the frozen exchange rate and — on the right — the net proceeds. Marks
  such as *To review · API* and *Buyer rated* are here too.
- **What to do now.** The [**Status**](#fulfillment-status) control and the button that advances
  it, [**Packing mode**](#packing-mode) with how many copies are left to pack, then, under **Next**, whatever this sale's state calls for: **Rate buyer on Colnect**
  ([Assistant](assistant.md#rating-the-buyer)), **Confirm** for a sale an assistant recorded, the
  *All copies packed* hint. When rating the buyer has finished or failed, what happened is shown in
  a bar of its own under this row; **✕** closes it.

## Fulfillment status

A sale carries a **fulfillment status** that tracks its progress through a fixed sequence:

**Ordered → Paid → Packed → Sent → Delivered**

A sale the buyer never paid for can instead be [**Cancelled**](#cancelling-a-sale-the-buyer-never-paid-for)
— kept as a record, outside the sequence.

A new sale starts at **Ordered**. On the detail screen's header, the **Status** control lets you
either pick any step from the dropdown or click the **→ next** button to advance one step. Each
change is saved immediately and stamped with the moment it happened, so the sale keeps a timeline
of its transitions. The current status also shows as a chip on each sale's list row.

The new status shows the moment you choose it and saves behind the screen — the rest of the sale
page is not read again, so a sale of many lines changes status as quickly as a small one. You can
pick another status straight away; the last one you chose is the one that stays. If a save fails,
the previous status comes back and a message says why. When a step asks something first — the total
on **Paid**, the tracking number on **Sent** — the status shows as soon as you answer.

Status is independent of everything else on the sale — advancing it never changes copies or offers,
and it can move backward (pick an earlier step) if you need to correct a mistake.

**Moving to Paid asks for the money.** The moment you mark a sale **Paid** is the moment you read
the amount off the marketplace, so if the sale doesn't have a buyer-side figure yet, a small
**Mark as paid** prompt asks for the **total paid by buyer** — the same anchor the amounts card
uses, with buyer handling derived from it (total − offer prices) and shown as you type. Save it and
the sale moves to Paid in one step; **Skip** moves it without recording anything, and you can fill
the total in later on the amounts card. A total below the offer prices is refused there and then,
since handling can't be negative — unless you pick another currency for it, which is converted when
it is saved (see above).

The prompt only appears when the buyer side has **no** figure at all. A sale that already carries a
total paid — or a buyer handling you entered directly — is not asked again: the two are alternate
anchors for the same money, and answering would replace the one you chose.

**Moving to Packed — or past it — asks about unpacked copies.** If some of the sale's copies are
still not [marked packed](#packing-view), moving the sale to **Packed**, **Sent** or **Delivered**
stops and asks, naming how many are unmarked. You get three answers:

- **Mark all packed and move** — they did go in the parcel and the marks were simply never made.
  Every copy on the sale is marked packed, and the sale moves on.
- **Move anyway** — the sale moves and the copies stay as they are.
- **Do nothing** — nothing changes: not the status, not a single copy.

It asks on a jump too, not only on the step into Packed: going straight from Paid to Sent with
copies unmarked is the same question, and a sharper one, since the parcel has supposedly gone. It
never asks when every copy is already packed, and it never asks on a move *backwards* — putting a
sale back to Packed from Sent is a correction, not a packing decision.

**Moving to Sent asks about the parcel.** The moment it goes is the moment you know which courier
took it and hold the receipt with the number on it, so a **Mark as sent** prompt asks for both. The
carrier arrives **pre-selected** from the service the sale is [sent as](#sent-as) — change it when
the parcel went another way — and the prompt says what the choice means: whether that carrier will turn the number
into a link, or whether it has no tracking page recorded. **Skip** moves the sale to Sent without a
number, which is the right answer for postage that carries no tracking at all. As with the paid
prompt, a sale that already has a tracking number isn't asked again.

## Tracking the shipment

A sale records **who carried the parcel** and its **tracking number** — the number free text,
exactly as the carrier gave it to you. Both live in one **Shipment** dialog: it opens at the
[**Sent** transition](#fulfillment-status), and again from the detail header — **Add tracking
number** when there is none, or the **✎** beside the 📦 chip to correct what was recorded. Like the
transaction link, either can be set or changed whatever the sale's status is.

**The carrier of a shipping option is only a default.** It is the carrier of the service the sale
is [sent as](#sent-as) — the one the option is linked to, unless you named another. On a marketplace
you offer a *service* — "Courier" — and which courier actually takes the parcel is settled at the
counter, so that carrier is a suggestion the Shipment dialog pre-selects and you override per sale.
A sale that never says anything of its own keeps following that service's carrier.

Whether the number becomes a **link** depends on that carrier:

1. Add the carrier under **Settings → Carriers** with its **tracking address** — the page where it
   looks a parcel up, with `{code}` where the tracking number goes, e.g.
   `https://emonitoring.poczta-polska.pl/?numer={code}`. Leave the address blank for a carrier with
   no tracking page.
2. Link the platform's [shipping option](platforms.md#shipping-options) to one of the carrier's
   services, so the common case needs no thought.
3. Record the sale, pick the carrier that actually took it when you mark it Sent, and the tracking
   number becomes a **📦 link** straight to the parcel.

Without a carrier — or with one that has no tracking address — the number is still recorded and
shown, just as plain text; hover it and the chip says which of the two is missing. Because the link
is built when the sale is read rather than stored on it, a carrier that moves its tracking site is
corrected in one place and every sale it ever carried follows.

The same link is on the **Sales** list too: a row whose parcel has one shows a **📦 Tracking** chip
beside **Transaction**, which opens the carrier's tracking page in a new tab without opening the
sale; hover it for the carrier and the number. A sale with no tracking number, or whose carrier has
no tracking address, shows no chip.

## Packing view

The detail screen doubles as a **packing list**. Each sold set is a collapsible card whose header
shows the set, its copy count, price, net and [profit](#profit-and-loss). Expanding it shows the
exact physical copies that left — as full inventory rows with catalog number, condition, and
**location**, so you can pull each piece to pack it.

**The Sold units heading counts the whole sale**: how many sets and copies it holds, and how many of
those copies are packed — *Sold units · 12 sets · 87 copies · 40 packed*, or *all packed* once every
copy is. A copy is one physical piece, as on a set's card, so a cover with several stamps on it is
one copy; sets on no offer and sets still to be chosen count like any other. The figures follow you
as you pack copies and add, remove or move sets, and the **Packed** and **Set** filters below narrow
the list, never the totals. An empty sale shows no figures.

The list works like a purchase order:

- The primary grouping is **Set** (each sold set its own card, the default), **Location** (a
  section per storage spot — a packing walk-order, so you clear one spot at a time), or neither
  (a flat stream). Lot and Location are mutually exclusive.
- **Issue** sub-groups the copies within whichever primary you chose.
- **Sort copies** orders the copies; the card and issue headers **stick** to the top as you
  scroll a long order. Sorting by **Location ref** reads the usual `prefix + number` scheme —
  prefix first, then the number — so `A9`, `A10`, `A100`, `B-3000` come out in shelf order.
- Copies load lazily, so even a large sale opens quickly. Use **Collapse all** / **Expand all**
  to switch between an overview and full contents.

**The sets open collapsed, and the screen remembers which ones you opened.** A sale you have never
opened shows every set folded up, the way the lot and set cards on the [purchase](purchases.md),
[offer](offers.md) and [auction sale](auctions.md) screens open — a sale of many sets is then a short
list to scan rather than a long scroll. Whatever you expand or fold, card by card or with **Collapse
all** / **Expand all**, is kept **for that sale**: reload the page, or come back to it from another
screen, and the same sets are open. A set you add while the screen is open opens itself, since it is
the one you are looking at, and is remembered like any other. The memory lives in this browser, for
the fifty sales you opened most recently.

Each copy row has a **packed** checkbox on its left. Tick it as you physically pack that piece —
packing happens copy by copy, so this is tracked **per copy**, independent of the sale's overall
[status](#fulfillment-status). When every copy on the sale is packed, the header shows a gentle
**"All copies packed — advance to Packed?"** hint under **Next**, beside the status control; it's only a reminder —
you still advance the status yourself, it never changes on its own.

**Packing a copy takes it off its location.** The tick clears the copy's location and ref, so the box
it came from no longer counts it, and its [history](locations.md#where-copies-have-been) records
where it was. **Mark all packed and move** does the same for every copy, and so does packing on the
phone. The packing view and the printed list go on showing a packed copy under the place it was
taken from, so a stamp found missing from the parcel can still be looked for there. Unticking does
**not** put it back: the copy stays unfiled until you file it again — see
[Copies that leave](locations.md#copies-that-leave).

### Packing mode

**Packing mode** packs the sale at the computer, one copy at a time, so the picture is always there when
a postmark needs a closer look. Open it with **Packing mode** at the top of the sale; the number on the
button is how many copies are left to pack.

**It starts with two questions**: the order to pack in, and what you are packing onto.

- **Order** — **Location** (the walk along your shelves), **Area + catalogue no.**, **Series**, **Issue
  date** or **Copy no.** With **Keep lots together** each sold set is packed whole, one after another.
  You can change both at any time, at the top of the window, and the next sale starts with what you used
  last. The [free extras](#free-extras) always come
  last.
- **What are you packing onto?** — one of your [packing supplies](#packing-supplies) that is on hand, or
  **Not from my supplies** for one you are using again: nothing is taken from stock for it. The **name** is
  what the buyer reads on the packing list. It starts as *Card 1* and never says which supply it is.

Above the choice, **Still to pack** counts what is not packed yet by issue format (*Stamps 41 · Souvenir
sheet (Bl) 3*), free extras included, so you know how large a card to take. It counts as the packing
list's [Pieces by issue format](#pieces-by-issue-format) does, and is there again for every next card.
**Where they are**, on the right, counts the same copies by location, so you know which stockbooks to bring.

Then each copy comes on screen: its picture as large as the window allows (**Front** and **Back**, and a
magnifier under the pointer), where to **take it from**, a warning with pictures when
[the same stamp is more than once on that ref](#another-copy-of-the-same-stamp-on-one-ref), the queue
of the copies that come next, and the card it goes onto. The buttons at
the bottom have keys:

| Key | What it does |
| --- | --- |
| **Enter** | **Packed — next**: the copy is on the card, and the next one comes up |
| **S** | **Skip**: it comes back after the other sold copies, before the free extras |
| **Backspace** | **Back**: undoes the last step, and the copy is on screen again |
| **M** | **Missing**: it [cannot be found](#a-copy-that-does-not-go-in-the-parcel) |
| **D** | **Damaged**: you have it, and it [does not go in the parcel](#a-copy-that-does-not-go-in-the-parcel) |
| **N** | **Close the card, start the next** |
| **L** | **All locations**: how many copies are still to come from each |

**Next** lists the copy on screen and the nearest ones after it, in the order they will come. Click one to take
it next. The lot is named with how many of it are packed and on which card; with **Keep lots together** every lot
is, and in another order the other copies of the current one are marked *same lot*. A location in the warning
colour, with an arrow, is another one than the line above.

**The same stamp more than once on the ref**: rest on a picture to enlarge it, or click it to see that copy
side by side with the one to pack. **Front**, **Back** and the magnifier move both pictures together.

**Under *Take it from*** you see how many more are still to come from the same location, so you know when
to put the stockbook away: *The last one from here*. Skipped copies and free extras are counted and named,
since they come later; missing and damaged ones are not counted.

**When the location changes**, a bar over the picture says so (*Another location: ST-03*), with what is still left in the
one before, and *Take it from* is marked too. Lots are often put together from several places, and
this keeps you from going on in the stockbook you have in hand. There is nothing to click: it goes with the
next copy from the same location.

**A card takes its supply when you start it**: one is taken from stock and added to the sale's
[packing supplies](#packing-supplies). **Change** says it is something else, and **Remove** drops a card
with nothing on it; either way what it took goes back. Supplies already on the sale, such as those your
carrier service fills in, are used up by the first cards, so nothing is counted twice.

What is on the card is listed beside the picture, latest first; **✕** takes a copy off again. **All
cards** opens an earlier card, to look at it or to add to it.

**Everything is saved as you go.** Close the window whenever you like and open **Packing mode** again, on
this computer or another: it goes on where you stopped. Only what you skipped is remembered by the
browser you skipped it in.

**At the end** you see the cards with how many copies are on each, what is **not in the parcel**, and the
supplies used, where you can add more. **Envelope…** [addresses the envelope](#addressing-the-envelope), **Packing list** prints the list, [card by card](#by-card-as-it-was-packed) if you like, and **Mark sale as Packed**
moves the [status](#fulfillment-status) — it never moves by itself.

Packing on the sale's own list, with the checkboxes above, works as before; those copies are packed but
on no card. A set [moved to another sale](#moving-sold-sets-to-another-sale) stays packed and leaves its
card behind, and when you [merge two sales](#merging-two-sales) the other sale's cards come along,
numbered after the ones already there.

### Franking the letter

If you frank letters with postage stamps, enter the ones you have under **Selling → Packing supplies →
[Postage stamps](purchases.md#postage-stamps)** or [on the purchase](purchases.md#postage-stamps-on-a-purchase) you
bought them on, and say in [Settings → Carriers](collections.md#carriers) which
services take stamps. A sale then has a **Franking** card, under its packing supplies and at the end of
[Packing mode](#packing-mode), that says what to stick on.

- **What is due** is the cost of the service the sale is [sent as](#sent-as). The pencil changes it for this
  letter.
- **The suggestion** never pays less than is due. It overpays by as little as it can, with the fewest stamps, and
  between equal choices it takes the stamps you have most of. The chip says *exact*, or how much is over.
- **Fewer stamps** is a second choice where one costs only a little more. **Use this** takes it.
- **Change stamps** lets you put the letter together yourself: − and + on every value you have, with what is still
  missing. **Fill the rest for me** completes what you began. Too little cannot be recorded.

Press **Stuck on** when the stamps are on the envelope. They leave your stock, and **what they are worth together
becomes the sale's postage**, an overpayment included. **Undo** puts the stamps back in stock and the postage back to
what it was, unless you typed another one since.

**What the letter cost you** is what you paid for its stamps. Two stamps of 5.00 bought at 4.00 each pay 10.00 and
cost 8.00: the sale's net and profit count the 8.00, and the card and *− Postage* say so. The oldest stamps go first,
and stamps without a purchase cost what they pay. If you type another postage afterwards, that one counts. A stamp
whose purchase has no exchange rate leaves the net marked **incomplete**, as a packing supply does.

A letter you sent before you entered your stamps is better filled in under
[Past letters](purchases.md#postage-stamps): **Stuck on** would take its stamps from the ones you have now.

A stamp without a printed value is suggested on letters within the country only, unless you said that it may also
go abroad. By hand you can choose it for any letter.

When you [cancel](#cancelling-a-sale-the-buyer-never-paid-for) or [delete](#deleting) a sale whose letter has stamps
on it, the window asks whether they go back to stock. Two sales [merged](#merging-two-sales) keep the stamps of
both. The buyer never sees any of this: it is on no packing list, summary or buyer's page.

### Addressing the envelope

**Print → Envelope…** at the top of the sale, or **Envelope…** at the end of [Packing mode](#packing-mode),
prints the buyer's address straight onto the envelope, one envelope at a time.

1. **Choose the envelope.** The list holds your [packing supplies](collections.md#packing-supplies) that have
   an **Envelope size**, with how many are on hand; one already on the sale is chosen. **Not from my
   supplies** takes a size and nothing from stock.
2. **Paste the address** under **To**, one line as on the envelope. **Open transaction** opens the sale's
   page on the marketplace, to copy it from. A last line that is a country's name goes to the **Country**
   field; otherwise choose the country there. Without an address and a country nothing is printed.
3. **Print envelope.** The browser's [print window](#the-print-window) opens.

The picture on the left is to scale, and its dashed lines are not printed: the corner for the postage and the
lowest 15 mm, which the post keeps clear. The buyer's address stands in the bottom right corner and grows up and
to the left; yours stands in the top left one. How far from the edges is up to you, in
[**Settings → Envelopes**](collections.md#envelopes).

The lines are printed exactly as you pasted them, never broken and never made smaller, so break a long line
yourself. When an address or the priority mark reaches the postage, the strip kept clear, an address or the edge, the window
says so under the picture, and prints it all the same if you want. On a letter abroad the
country comes last, in capitals, in your own country's language and in English — *NIEMCY / GERMANY* — and your
address gets its country too. Untick **Country in two languages** to print the English name alone.

**Drag an address on the picture** to move it. The distances from the edges are under the picture too, for an
exact figure, and so is the size of the text; the picture follows. Every size of envelope starts as your
[settings](collections.md#envelopes) for it say, and a change holds for this print only, until you close the
window. **Save for C6 envelopes** — or whichever size is chosen — keeps it for that size, and **Reset** goes
back. On a label only the text sizes can be changed.

**Priority mark** prints *PRIORYTET / PRIORITAIRE* in a blue frame, dark enough to be read in black and white.
It is ticked by itself when the sale goes by a carrier service you marked as a
[priority service](collections.md#carriers); tick or untick it for this print. It is dragged like an address.
On a label it stands at the foot.

**The buyer's address is not saved.** It is used for this one print, never leaves your browser, and is gone when
you close the window; the next parcel asks for it again.

**A label instead.** An envelope too wide for an A4 printer, such as C4, prints its address on one label of an A4
sheet, smaller where it would not fit. Click the label to print on. Used labels are remembered, and **New sheet** starts a fresh one. On plain
paper, cut the label out at its corner marks.

**Take 1 … from my supplies** adds the envelope to the sale's [packing supplies](#packing-supplies) as you print.
A sale that has it already is not charged for a second one, however often you print. Printing never changes the
sale's status.

Your own address, the text size, the label sheet and a test print are under
[**Settings → Envelopes**](collections.md#envelopes).

#### The print window

**Choose the envelope's size as the paper**; the line under the picture says which. Leave the margins and the
scale at their defaults: the page brings its own. A web page cannot choose a printer's paper for you.

- **Chrome** remembers the paper you chose last, and turns the page by itself. When you print something else, set
  it back to A4.
- **Safari** on a Mac asks each time. Choose the paper and **Landscape** once and save them under **Presets → Save Current Settings
  as Preset**, then pick that preset for the next envelope.

### A copy that does not go in the parcel

**A copy that cannot be found at the packing table can be marked missing, and one you find spoiled can be
marked damaged.** In the copy row's **⋮** menu, **Mark as missing** or **Mark as damaged**, or **M** and
**D** in [Packing mode](#packing-mode): the row turns red and its **Pack** chip reads **Missing** or
**Damaged**, the Sold units heading adds *· 1 missing* or *· 1 damaged* in red, and the **Packed** filter
gains an option for each while there is any. When the copy can go after all, click its red chip, or
choose **Found it — not missing** or **Pack it after all — not damaged** in the **⋮** menu: it is back
to **Pack**. Packing the copy also clears the mark.

Either is only a mark. The copy stays sold on its set, the sale's amounts, the copy itself, its location
and its offer are untouched, and nothing is sent to the marketplace: a refund, a cancelled line or a
message to the buyer stays your own next step. A missing or damaged copy is neither packed nor still to
pack, so it does not hold back the *All copies packed* hint, is not counted by the question asked on the
way to **Packed**, and **Mark all packed and move** leaves it as it is. The printed
[packing list](#printing-a-packing-list) says **MISSING** or **DAMAGED** beside it and counts both in its
header.

**The buyer sees it on the copy-choice page** ([Letting the buyer choose](#letting-the-buyer-choose)):
a red banner at the top of the page shows the missing copies, and another the damaged ones, with their
pictures and numbers, each copy is marked and framed in red wherever the page shows it, and the *Show the
rest of this order* switch says how many there are behind it. Taking the mark off takes all of it off the
page again.

Remove a sold set from its card's **⋮** menu (its copies become available again). To remove several
at once — a buyer who dropped part of an order, or a sale recorded with the wrong sets — tick their
cards (grouped by **Lot**) and press **Remove** in the bar above them. One confirmation names how
many sets and copies go and lists them; each set then goes exactly as its own **⋮ → Remove** takes
it — copies available again, an offer whose last unit it was back to active — and the sale's amounts
follow from the sets it has left. **It is all or nothing**: if any ticked set is no longer on the
sale (moved or removed from another tab), nothing is removed and the dialog names which. Afterwards
the selection is clear.

#### Taking one copy off

A set [sold off no offer](#selling-copies-that-are-on-no-offer) and the **Free extras** line are only
the copies on them, so one copy can go alone: its row's **⋮ → Take off the sale** asks once, then the
copy is available again and the rest of the line stays, at its price. Once the last copy has gone,
the line goes too. A set sold through an offer is the set as listed and has no such entry — remove the
whole set from its card's **⋮**.

### How a sold set is named

**A sold set is named by the offer it sold through** — its number and title, flag included where
the title carries one (`#2848 · 🇵🇱 Polska: Zestaw znaczków kasowanych`) — and the name is a
**link to that offer**. The set's **catalogue numbers** follow on a muted second line, cut to one
line; hover it to read them in full.

- **When the offer held several sets and this sale took only some**, the name says which:
  `#2848 · <offer title> — set 2 of 5`, followed by the set's own name where it has one. A sale that
  took every set of the offer leaves this out. The [printed packing list](#grouping-by-sold-set)
  leaves it out too: the copies under the heading already say what goes in the parcel.
- The offer's title is read **as it is now**: retitle the offer and the sale follows.
- A [set sold off no offer](#selling-copies-that-are-on-no-offer), and a set whose offer has since
  been deleted, keeps the set's own name, with no link.
- The sale's [free extras](#free-extras) are named **Free extras** — the same on every platform —
  with their copies' numbers under it.

### Choosing which set left

An offer listed at quantity 3 holds three sets, and a buyer who takes one has said *one of these*,
not *this one*. They are the same thing at the same price — that is why they are one listing — so
**which copy actually goes is your choice**, made at the packing table. Pick a piece up, find a thin
on it, and send the next one instead.

Any sold unit from an offer has **Choose set** in its **⋮** menu (a set of [copies on no
offer](#selling-copies-that-are-on-no-offer) has no other set to be, so its menu offers only
**Remove**). It names the offer by its **title** where it has
one, and by the label derived from its contents where it does not — the same name it goes by on the
offers list. It lists the sets of that unit's own offer that are still available and marks the one
the line names today with **On this line now** — including when there is only one, since what you
came to see is which set this line is standing on.

Each set is shown **with its copies opened out**, as full inventory rows with their scans, catalog
number, condition and location. That is the point of the dialog: choosing between interchangeable
sets is choosing between physical pieces, and what separates two copies of the same stamp — a thin,
a short perf, the cancel — is something you can only see. Compare the pictures, pick the one that is
actually going in the envelope, and press **Choose**:

- the **sale price stays** — it is what the buyer paid, and swapping which copy goes does not change
  it;
- **packed** ticks go with the copies they were about, so the new copies start unpacked;
- a set whose copies have already left on another sale isn't offered, and can't be chosen;
- choosing the set that is already on the line simply **confirms** it — nothing moves, and the
  packing you have already done survives.

Sometimes a unit arrives with **⚠ Set not chosen** on it — an import or a buyer's own pick named one
of the interchangeable sets without anybody deciding. Recording a [Colnect
transaction](assistant.md#your-colnect-sales) through the Assistant is the usual way it happens: the
transaction says a copy of that listing sold, not which of yours goes in the envelope. The chip is the button as well as the flag:
press it and the picker opens, so you never have to go looking for the menu.

On a sale holding such units the toolbar above them grows a **Set** filter — **All** / **Not chosen
(N)** — so you can narrow the sold units to exactly the ones still waiting on you and work through
them without scrolling past the settled ones. It appears only while something is actually waiting,
and stands down by itself once you have settled the last one. Like **Packed** beside it, it narrows
what is listed and changes nothing.

The same chip appears on that sale's row in the sales list, where a **Set not chosen** filter narrows
to the sales still waiting — that one answers *which parcels* need attention, before you open any of
them.

### Letting the buyer choose

You are not always the best person to choose. Your buyer bought a stamp from a picture, and your
three copies are the same thing only as far as the listing was concerned — the centring, a corner
perf and the exact shade differ, and the person who is going to own it has an opinion. So you can
hand the decision over.

While a sale has a unit waiting on a set choice, the detail header's **Buyer ▾** menu offers
**Ask the buyer…**. It
generates a link — no account, no sign-in — that you send with your usual message. The page behind
it shows the units nobody has chosen a set for, each with **photos of your actual copies**, and a
radio under each, labelled with the copy's own number as you see it in the app (`#1234`), so the
buyer can name the copy they mean when they ask you something. Nothing else is on it: not the
prices, not the rest of your collection, not where the copies are filed.

**On a Colnect sale you can write the message from the dialog.** Beside **Copy** and **Open as
buyer**, **Write on Colnect** has the [Assistant](assistant.md) open Colnect's own private-message
form to the buyer, about this transaction, in a tab beside Stamporama, and write a short invitation
with the link into it — in the language chosen in the dialog (the buyer's language when the contact
has one; English where the page has no words in it). Colnect's own subject and its link to the
transaction stay as Colnect wrote them. **Nothing is sent**: read the message there, change it if you
want, and press **Colnect's Submit** yourself — or close the tab. If the Assistant cannot open or fill
the form, the dialog says why and nothing was sent; **Copy** still works as before. The button needs
the sale's transaction link; the buyer's Colnect user number, read when the transaction was imported,
lets the Assistant go straight to the form, and without it the Assistant goes through the transaction
page's own *send a message* link.

**The invitation's wording is yours to change**, per language, in **Settings → Buyer messages**. Each
language of the copy-choice page has its own field; one left empty uses the built-in text, which the
field shows greyed, and **Use the built-in text** brings a language back to it. A text is saved when
you leave its field. Three placeholders are filled in when the message is written: `{link}` — the
page's address; `{expires}` — when the link expires, written in the buyer's language (the date and
the time, without the weekday the page's own countdown adds, in your time zone), empty for a link without an expiry; and `{buyer}` — the
buyer's name, empty when the sale has no buyer contact. Anything else in braces stays as you typed it,
and the field warns about it. The message uses the expiry the link has **as saved** — an expiry typed
into the dialog and not saved yet is not in it. A language the page has no words in uses your English
text, or the built-in English one.

Each unit is headed by what the buyer bought. The **main catalogue number** (your area's leading
catalogue, the one that names the copy in the app) comes first, larger and highlighted, with the
catalogue and the number as two separate parts of one chip (`Fi` | `PL-ON GG 23`). The stamp's
other catalogue numbers follow on a quieter line of their own, after *Also*. Beside the stamp's name
sits the copies' **condition**, once for the unit (every copy of one listing is in the same
condition), as the app shows it: its short code in the condition's colour, with the full name on
hover, both translated where you have a translation in the page's language. Under each copy's pictures there is only the radio and its number; the copy the buyer
picked is outlined and carries *Your choice* on its picture.

**A unit that is a set of several stamps is named once.** Its catalogue numbers collapse into ranges,
one chip per catalogue, the way an offer set's name collapses them: `Fi` | `PL 1661–68`, then *Also*
`Mi` | `PL 1808–15`, `Yt` | `PL 1660–67`; a gap stays a gap (`PL 1–2, PL 4`). The name is said once
when the stamps share it, otherwise each distinct name once, separated by `·`.

**It shows every stamp of each set.** Each set is one frame with
a column per copy, in the set's order: its front over its back, then which stamp of the series it is
(its main catalogue number) and the copy's own number. There is still **one radio per set**: the buyer
picks a whole set, and stamps are never mixed between sets, which the line above the sets says. A copy
filed under a stamp whose variant is not settled — a stamp with variants, the copy not marked as its
main type — carries a dashed **? Variant not determined** under its pictures (under the radio for a
single copy), copy by copy, since copies of one listing can differ.

**The rest of the order is one switch away.** Under the units with a choice the page offers **Show the
rest of this order (n)**, off on every visit: switched on, it lists the sale's other units — single
copies, sets you already settled, free extras (marked *Free extra*) — with their catalogue numbers,
condition and pictures, which open in the same viewer. There is no radio on them and, as everywhere on
the page, no price. With nothing left to choose the page still offers the switch under its note.

At the very foot of the page, under the language switch, a small muted line states the app's version
(and the day it was released), as the sidebar does in the app.

**The buyer can look as closely as you can, and go through every choice in one window.** Clicking any
picture of a choice opens a viewer for the whole unit:

- **A set opens whole**: every stamp of it at once, enlarged, front over back, each captioned with its
  main catalogue number and copy number. **Front**, **Back** and **Both** above them switch the sides
  (one side alone draws the stamps bigger, which helps a long set). The stamps are drawn at one scale
  where every picture's scale is known, so a wider stamp looks wider.
- **Clicking a stamp** of the set opens it alone in the app's own viewer, with **Front** and **Back**,
  the zoom, and the **Ruler**, **Size**, **Perforation** and **Watermark** tools; the marks and the
  snapshot stay yours alone, and nothing the buyer does there is saved. **‹ Whole set** (or Esc) goes
  back; the stamp tabs move within the set.
- **A unit of single copies** opens straight on the clicked copy in that viewer.
- **‹ ›** at the sides (or the ← → keys, or a swipe on a phone) move to the previous or next choice,
  without wrapping at the ends; *Set 2 of 4* or *Copy 2 of 4* says where the buyer is. With one stamp of
  a set open, ‹ › keep that stamp: GG 118 of set 2 is followed by GG 118 of set 3, so one stamp can be
  compared across every set.
- **The strip at the bottom** shows every choice small, the current one outlined and the buyer's pick
  marked *Your choice*; clicking one goes there. On a phone it is a row of dots.
- **Choose this set** (or **Choose this copy**) picks the choice exactly as its radio does. The viewer
  stays open, the button turns into *Your choice* and the radio on the page follows. Once the choice is
  locked, confirmed or expired there is no button. The units of *the rest of this order* open the same
  viewer with nothing to step to and nothing to pick.

To put two copies next to each other, the buyer presses **⇄ Compare** in the corner of each
copy's picture (it then reads **⇄ In comparison ✕**, and pressing it again takes the copy out); with
two in, a bar at the bottom offers **Compare 2 copies**: the two open in equal viewers, drawn at the
same scale where both pictures' scales are known. The viewer's tools, hints and readings are in the page's language. Compare is on the picture, never beside the radio,
so it cannot be mistaken for the choice. Compare is offered where every option of the unit is a single copy. A
picture is measured at the scale you gave it (its scanning profile, a typed resolution, or your
collection's default); one marked *No scale*, or with no scale in a collection without a default, can
be looked at but not measured. The buyer sees the scale as *Scan* or *Stated resolution* with its dpi,
never your name for the scanner. On a phone the compared viewers stack and keep the zoom and the
sides; measuring is for a mouse.

- The buyer's pick **moves the copies straight away**, exactly as your own **Choose set** does: the
  price stands, the flag clears, and the unit card gains a green **Buyer chose** chip so you know at
  the packing table that the copy in front of you was asked for.
- They can **change their mind** as often as they like — until you mark the sale **packed**. From
  then on the page says the choice can no longer be changed and takes no more answers, which is why marking a
  sale packed is worth doing when you actually pack it.
- **The buyer can confirm the choice as final**, so you need not wait for the link's expiry. Under the
  copies the page asks *Done choosing?* with a **Confirm my choice** button; a confirm step asks once
  more and, if some stamp still has no copy picked, says a copy will be chosen for it. Confirming locks
  the choice exactly as your own lock does, and the page then shows the picks under a green *Choice
  confirmed* banner. On your side the sale shows a green **Buyer confirmed choice** chip (its hint
  gives the time) until it is packed, the **Ask the buyer…** dialog says when the buyer confirmed, and
  the notification bell lists it under *Buyer confirmed the copy choice, ready to pack*. Lines the
  buyer left unpicked stay **⚠ Set not chosen** for you to settle. Switching **Buyer's choice** back to
  **Open** reopens it and clears the confirmation; the buyer can then change and confirm again.
- **You can lock the choice without breaking the link.** When you start packing before the sale is
  marked packed, switch **Buyer's choice** to **Locked** in the **Ask the buyer…** dialog. The link keeps working: the
  buyer still opens the page and sees the copies they picked, marked *Your choice*, but the radios are
  gone, the other copies are dimmed, and a banner with a lock at the top of the page says *Choice
  locked* and why (the same banner, titled *Choice closed*, appears once the sale is packed or sent). Switching back to **Open** opens it again. The lock
  saves the moment you press it, leaves the address, expiry and language alone, and stays put if you
  generate a new link. Once the sale is packed the choice is closed either way.
- **You always have the last word.** Opening **Choose set** and picking something else replaces
  their answer with yours, and the *Buyer chose* chip goes with it.
- **A choice made by mistake can be taken back.** **Reset choice** in a sold unit's **⋮** menu — or
  in the bar above the units for every ticked one, or **Reset all choices** in the toolbar for the
  whole sale at once — puts the unit back to **⚠ Set not chosen**,
  whoever chose: the buyer through the link or you through **Choose set**. Nothing moves: the copies,
  the price and your packing stay as they are, and the next choice is what moves them. The unit
  reappears on the buyer's page with nothing marked (until the sale is packed), and **Ask the buyer…**
  can be chosen again in the header's **Buyer ▾** menu.
- The dialog is kept short: a line at the top says how many units the buyer would pick for, the
  link's address sits on one line with **Copy** and **Open as buyer** beside it, and a line under it
  says when the buyer last opened it and how often — **Visit history** at its end lists every opening
  ([Who opened a share link](share-links.md)). The footer carries **New link** (the old address stops
  working) and **Withdraw**. An optional expiry date and time sits beside the language; left blank, the link
  lives until you withdraw it. A new link's expiry starts from the sale platform's default, if it has
  one ([Platforms](platforms.md)). The longer explanations are behind each field's ⓘ.
- **An expiry date gives the buyer a deadline, not a dead link.** While the choice is open, the
  buyer's page shows a *Time left to choose* box under the intro, with a quiet clock counting down every
  second and a line saying until when the choice can be changed, with the weekday, the date and the time
  in the buyer's own time zone, and that zone's short name after the time (*CET*, *GMT+1*). You pick the date and the time
  in your own time zone, and the choice closes at exactly that moment (a link saved before times
  could be picked keeps closing at the end of its day, UTC). When the clock runs out the page refreshes itself and the choice is locked,
  exactly as if you had locked it: the link still opens, the buyer still sees the copies they picked
  under the *Choice locked* banner (saying the time for choosing has ended), and a pick sent after
  the deadline is refused. Moving the deadline later, or clearing it, opens the choice again on the same
  address.
- **The page speaks the buyer's language.** The dialog has a **Language** selector, which starts on
  the language of the sale's buyer contact (else the platform's listing language, else your
  collection's) and is saved with the link. The page opens in it, and the buyer can switch to another
  language from the list at the bottom of the page. It is translated into English, Polish, Spanish,
  German, French, Italian, Dutch, Portuguese and Czech; a buyer whose language is not among them
  gets English, and the dialog says so. The page is worded neutrally (*Several copies are available. Choose the ones you
  like best.*), says once at the top that the choice can be changed until the parcel is
  packed, names each stamp by its own name or, where it has none, its series' name (translated where
  you have a translation), never speaks in your first person, and shows the marketplace and order number, never your collection's name.

## Message to the buyer

After a sale you write the buyer how much to pay, where to pay it and what happens next. The sale
already knows the figures, so the platform can write that message for you from a template:
**Buyer ▾ → Message to buyer** in the detail header shows it, rendered for this sale, and **Copy message**
copies it — plain text, ready to paste into the chat — with a confirmation at the edge of the
screen.

The template is set per platform: on the [platform](platforms.md#message-to-buyer), or for
Facebook under **Settings → Facebook**, where a group can have its own
([Facebook](facebook.md#buyer-messages)). A platform without a template offers no message — the
button is simply not there. The account number and the next steps are ordinary text in the
template; the rest are placeholders:

| Placeholder | Becomes |
| --- | --- |
| `{buyer}` | the buyer's name |
| `{items}` | the items sold, one per line: the offer's number and title (`#412 Austria 1850 Mercury`) |
| `{itemsTotal}` | what the items come to |
| `{shipping}` | the shipping option on the sale and what the buyer pays for it — empty until an option is chosen |
| `{total}` | what the buyer owes |
| `{shippingOptions}` | the platform's shipping options, one per line, each with what the buyer pays for it |
| `{sale}` | the sale's number |

**The total includes the shipping once a shipping option is on the sale**: the items plus the
postage the buyer pays — the sale's **buyer handling**, or what is left of the **total paid by
buyer** after the items. Before an option is chosen the total is the items alone, and
`{shippingOptions}` lists what the buyer can choose from, at each option's **buyer price** — never
what the service costs you. A placeholder the sale has nothing for — no buyer recorded, say — comes
out empty; nothing is filled in in its place.

**Amounts read the way a person writes them**: with the currency's symbol, where that currency puts
it — `15 zł`, `$10` — and with decimals only when they are not whole, `15.50 zł`. `{itemsTotal}`,
`{shipping}`, `{total}` and `{shippingOptions}` each say how the currency is written after a colon:
`{total}` or `{total:symbol}` gives `15 zł`, `{total:code}` gives `15 PLN`, `{total:none}` gives
`15`. On `{shipping}` and `{shippingOptions}` the choice applies to every price they list. A template
written before this, with a bare `{total}`, now writes the symbol. Anything else after the colon is
not a placeholder: it stays as typed, and the field says so under it.

**The sale number is written plain** — `57` — and can be padded with zeros after a colon:
`{sale:4}` gives `0057`. Any whole number of digits from 1 to 10 works, and a number wider than that
is written in full. Anything else after the colon — `{sale:0}`, `{sale:x}` — stays as typed and is
named under the field.

The message is written from the sale as it stands, so choose the shipping option or add a sold set
and the message follows.

## Printing a packing list

If you'd rather pack from paper than from the screen, the header's **🖨 Print ▾ → Packing list** opens
a print-friendly sheet for the sale. It is a plain document — no sidebar, no controls, no filters —
laid out as a walk through your shelves:

- A **header** carrying the **sale's own number** (`Packing list #12`) — this collection's name for
  the transaction, and the reference to quote when the sheet is talked about on paper — plus the
  platform, buyer, order number, sale date, [status](#fulfillment-status), and the copy/packed
  counts. The **order number** beside it is a different thing: that one is the *marketplace's*
  number for the same sale. When the sale records a **shipping option**, it prints there too, so
  the sheet says how the parcel goes out; sales without one simply don't show the field.
- One **section per storage [location](locations.md)**, in shelf order (or per sold set, or none —
  see [Grouping and sorting](#grouping-and-sorting)), with the copies filed
  nowhere in a trailing **No location** section. The sale's [free extras](#free-extras) are always a
  **Free extras** section of their own, after all the others. A section is headed by the location's
  **code** (`A.B.1`) alone, never its name — see [Location codes and the legend](#location-codes-and-the-legend).
- Inside a section, one line per copy: a **tick box** plus whichever of the columns below you
  turned on. Lines are ordered by the in-location **ref** — what you read off the shelf — unless
  you pick another order under **Sort by**.
  Refs of the usual `prefix + number` shape (`A100`, `A1200`, `B-3000`) sort **by prefix first,
  then by the number**, so `A100` comes before `A1200` and the whole `A` run comes before `B`;
  the separator doesn't matter (`A-100` and `A100` sort together). Copies with no ref go last.
- **Every copy is its own line**, with its own photo, copy number and tick box — even five copies
  of the same stamp in the same condition on the same ref are five lines, so none of them can be
  overlooked while packing. Copies of one stamp on one ref read in copy-number order.
- A copy already **packed** is off its location, and is printed under the location and ref it was
  [taken from](locations.md#copies-that-leave), so the sheet still says where every piece came from.

### Grouping and sorting

The options above the sheet sit in one panel, a row each: **Group by**, **Sort by**, **Show** and
**Columns**. The panel never prints.

**Group by** chooses the sections: **Location** (one per shelf, the default), **Set** (one per sold
set, below), **Set, no headings** (the same order without the set headings, [below](#sets-without-headings)), **Card** ([below](#by-card-as-it-was-packed)) or **None** — one **Sold copies** section holding every copy, with each line's
**Location** and **Ref** printed and kept on, as on a sheet by set. Except under **Card**, the
[free extras](#free-extras) print as their own **Free extras** section at the end; on a sheet by
location that section prints each line's **Location** beside its **Ref**, since its heading names
no shelf.

**Sort by** chooses the order of the lines inside every section — and, on a sheet by set, the
[order of the sets](#grouping-by-sold-set) too:

- **Ref** (the default) — by location, then ref, as described above: the walk along your shelves.
- **Catalog no.** — by catalogue number, then condition, then copy number.
- **Issue date** — by the stamp's issue date, oldest first; a stamp with no date goes last, and a
  year alone comes after the dates in that year. Ties read by catalogue number.
- **Series** — by the series' name, then by issue date; stamps in no series go last.
- **Copy no.** — by the copy number written on the piece.
- **As packed** — in the order you packed the copies in [Packing mode](#packing-mode). Copies packed
  outside it, or not yet, come after them, by location and ref.

Both are remembered the same way as the columns: once, for every sale.

#### By card, as it was packed

**Group by → Card** with **Sort by → As packed** prints the parcel the way the buyer opens it: a section
for each card you packed onto in [Packing mode](#packing-mode), in the order you started them, and on
each the copies in the order they went on. A free extra prints on the card it lies on, marked *(free)*.
Copies on no card, packed outside Packing mode or still to pack, follow as **Not on a card**, and missing
and damaged ones close the sheet as **Not in the parcel**.

A card prints only the **name** you gave it. Which of your packing supplies it is stays with you: the
list never says.

#### Grouping by sold set

When a buyer took several sets — two series, a lot and a single — a sheet by shelf interleaves them,
and a parcel packed down the page goes out with the sets mixed together. **Group by → Set** turns
the sheet into **one section per sold set** instead:

- Each section is [named as the sale screen names the set](#how-a-sold-set-is-named) — the
  **offer**'s number and title, with the set's catalogue numbers on a muted line under it (or the
  set's own name and *on no offer*, for a [set sold off no offer](#selling-copies-that-are-on-no-offer))
  — but **without *set 2 of 5***: the heading only has to say which listing the buyer bought, and the
  copies under it say the rest. A set with a name of its own keeps it after the title. Two sets of
  the same offer in one sale print two headings that read alike, each over its own copies. Each
  section carries its **price** at the far end, so a packed set can be matched to the buyer's order.
- The sets follow **Sort by** too: each is placed by its **first stamp** in the order you picked. With
  **Catalog no.**, a set starting at 1413 comes before one starting at 1582; with **Ref**, the set
  whose first stamp is nearest the start of your walk comes first. A set always stays whole, even when
  its numbers overlap another's, and the [free extras](#free-extras) stay last.
- Inside a set, the copies are in **location, then ref** order (with **Sort by → Ref**), so a set
  is still picked down the shelf. Since the heading no longer says where a copy is, every line prints its **Location** — its
  code — beside
  its **Ref**, and both stay on while the sheet is by set — your own choice for **Ref** comes back
  when you switch to *Location*.
- Each copy of a set is its own line, as on the sheet by shelf.

#### Sets without headings

A set's heading and its own column header take room, and a parcel of many small sets prints pages of
them. **Group by → Set, no headings** keeps the copies in exactly the order of the sheet by set — each
set's copies together, the sets placed by **Sort by** — but in **one table under one column header**:
a **darker grey line** opens each set after the first, and nothing else is printed between them. The set's
title, numbers and price are not printed; the **Offer no.** column, if you keep it on, says which
listing a line came from. **Location** and **Ref** stay on, as on the sheet by set, and the free
extras are the last block.

### Another copy of the same stamp on one ref

When the copy you are packing shares its spot — a location and a ref — with **another copy of the
same stamp** that is not going into this parcel, the sheet warns you to check the copy number, so
you pull the copy the buyer chose and not its twin. A stamp's [variant](collections.md) counts as the
same stamp here, since the two are easy to mix up. Different stamps on one ref are no warning: a
stockbook strip normally holds a whole set. Every such line is marked, whatever the grouping:

- a **⚠** beside its tick box and a **grey bar** at its left edge;
- its **ref** printed bold in a box, while the **Ref** column is on.

A box above the first section, beside **By issue format**, lists every such line — the spot, the
stamp, the copy to **pack** and the copies to **leave** (`S1.AA · 12 — Mi·PL 528 — pack #789 — leave
#456`) — so you know before you start where to slow down. Copies with no ref are never warned about.
All of it is black and white, so it prints as it looks on screen.

The box can be turned off with the **Same-ref check** switch under **Show**, drawn while the sale has
such a spot. It starts **on** and is remembered once, for every sale, like **Format summary**. It
hides the box only: the marks on the lines stay, and so does the short line above the list that says
what the **⚠** means. That line is there, on screen and in print, whenever a line is marked.

### Location codes and the legend

The sheet goes into the parcel, so it never prints your storage names: wherever it says where a copy
is — a section heading, or the **Location** column of a sheet by set — it prints the location's
full [code](locations.md#location-codes) (`A.B.1`) instead — its levels' codes joined with dots,
so it follows a move or a parent's new code like everywhere else. *No location* is printed as it is.

What the codes stand for is in the **legend**, shown above the sheet on screen: each code on this
sale's list beside its location's full path, in shelf order, headed by the sale's number and date so
it can be matched to its list. **Print legend**, beside **Print**, prints the legend on its own page;
**Print** never includes it. Being a print of its own, the legend cannot end up on the back of the
packing list's last sheet when you print double-sided — keep it, and put only the packing list in the
parcel. A sale whose copies are all unfiled has no legend and no **Print legend**.

### Choosing the columns

In the options panel, the row of **Columns** chips picks what the sheet prints. They print in this order:
**Photo** (a thumbnail of the copy), **Ref**, **Copy no.**, **Catalog**, **Area** (the full
path, e.g. `Polska › II RP`), **Series** (the issue the stamp belongs to), **Stamp**, **Condition**,
**Certificate**, and **Offer no.** Click a chip to turn its column on or off — the tick box always
stays, since it's the point of the sheet. The chips themselves never print, and each column is only
as wide as its own content needs, so turning columns off tightens the sheet instead of leaving gaps.

**Copy no.** is each copy's [internal number](inventory.md) — the one written on the piece or its
label — printed exactly as wide as your collection writes it. **Offer no.** is the
[offer](offers.md) the copy was sold through; it reads `—` on a line whose listing has since been
deleted. (There is no **Qty** column: every line is one copy.)

Your selection is remembered **globally**, across every sale and every collection: it describes how
you like to pack, not something about one order. So set it once and every packing list you open
comes out the same way. (Adding the two number columns reset the remembered selection once, so that
they actually show up — if you had customised the chips before, set them again.)

### Showing the issue format

A souvenir sheet and a stamp taken out of one are different things to pull off the shelf. The
**Issue format beside catalog no.** switch, under **Show** in the options panel, prints each line's
[issue format](collections.md#issue-formats) beside its catalogue number — a souvenir sheet's line reads
`Mi·PL 200 Bl`. A stamp with no issue format is an ordinary stamp and prints nothing extra. The
abbreviation prints as plain text, without its chip colour, so it reads the same in black and white;
hover it on screen for the full name. It prints in the **Catalog** column, so it shows only while that
column is on.

The switch starts **off**, so the sheet reads as it always has until you turn it on, and is
remembered the same way as the columns: once, for every sale.

### Pieces by issue format

Loose stamps fit in a stock card, while souvenir sheets, booklet panes and covers each need a sleeve
or a bigger envelope of their own. So the packing list opens with a **By issue format** box, under its
header on the first page, that counts the parcel's pieces by kind — for example *Stamps 48*,
*Souvenir sheet (Bl) 6*, *Covers 4* and, closing it, *Total pieces 58*:

- A stamp with no [issue format](collections.md#issue-formats) counts as one of the **Stamps**; every
  other one under its issue format, named as your dictionary names it, with its abbreviation beside it.
- A cover or a fragment counts as one piece of its own — under **Covers** or **Fragments**, by the kind
  of its format — and never by the stamps on it. A piece carrying several stamps in a format of
  neither kind counts under **Pieces**.
- It counts **pieces, not lines**: a line of five copies counts as five. Every copy of the sale
  counts, packed or not and free extras included, so **Total pieces** is the sale's copy count.
- Only the kinds present in the sale are listed — *Stamps* first, then the issue formats in your
  dictionary's order, then the covers and fragments. It prints plain, with no chip colours.

Every line has a tick box, the total's included, and they always print **empty**: once the parcel is
packed, count each kind once more and tick its line, then tick the total. The **Format summary**
switch under **Show** turns the box off and on. It starts **on**, and is remembered the same way as the
columns: once, for every sale. The box does not depend on the **Issue format beside catalog no.** switch or on any
column. The parcel enclosure and the order summary for the buyer do not have it.

Copies you already ticked as **packed** in the app print with a **✓** in the box; the rest print
empty, for ticking by hand. The sheet is a snapshot — ticking on paper doesn't change anything in
Stamporama, so update the packed checkboxes on the detail screen when you're back at the computer.

Each printed page carries two lines at its foot. The first identifies the sale on its own — the
**sale number**, **platform**, **buyer**, **order number**, **sale date**, the **copy count** and
the **status**. The second says where the printout came from: **Stamporama** and its version, the
collection, and the date and time the sheet was **generated** — in your own timezone, not the
server's, so it reads as the clock you printed it by. Each keeps to its own line and is shortened
with an … when it runs past the paper, so the foot of the page is always the same depth. The list stops
above it on **every** page — no row is hidden under it, a row is never split between two pages,
and the column headings repeat at the top of each page the list continues on. **A heading never ends
a page alone**: a set's (or a shelf's) heading is printed with its column headings and at least its
first copy, and when there is no room for them it moves to the next page with them. A set that runs
over a page break is named again at the top of the next page, marked **(cont.)**, so the copies there
can be read on their own. The [order summary](#printing-an-order-summary-for-the-buyer) prints its
sets the same way.
So a page that slips out of the stack can still be matched back to its order, two printouts of the
same sale can be told apart, and a sheet found weeks later says where it came from. The note about
the tick boxes closes the document, after the last row.

**Page numbers** come from the browser, not from the sheet: tick **Headers and footers** in the
print dialog and every page is numbered (the dialog also adds the date and the page title there).
Browsers don't render page numbers that a web page asks for itself, so this is the one setting the
packing list can't set for you — the screen reminds you of it above the list.

Click **🖨 Print** for your browser's print dialog (or print/save as PDF from the browser menu).
The sheet always prints in light colours, even if you use the dark [theme](appearance.md).

## Printing an order summary for the buyer

The packing list is your own working sheet — shelf codes, tick boxes, copy numbers — and none of it
means anything to the buyer. The header's **🖨 Print ▾ → Order summary**, beside **Packing list**, opens a
second printout written **for the buyer**: what they bought and what it came to. Print it, or choose
**Save as PDF** in the print dialog and send the file.

- The **header** carries the sale's number (`Order summary #12`), the platform, the date, the buyer,
  the **shipping option** when the sale records one, and the sale's [status](#fulfillment-status).
- The **body** lists every set the buyer bought, [named as the sale screen names it](#how-a-sold-set-is-named) —
  the offer's number and title, the set's catalogue numbers on a muted line under it — with its
  **price**. A set sold on no offer is named by its own name. The [free extras](#free-extras) come
  after the sets, with their copies and no price.
- The **totals** close it: the **items** and how many sets they are, **shipping** (what the buyer
  paid for handling and postage), and the **total**, in the sale's currency. On a sale where you
  recorded the buyer's total, shipping is that total less the items.
- The **page footer** is the packing list's own, on every page: the sale number, platform, buyer,
  order number, sale date, copy count and status, and on the right Stamporama and its version, the
  collection and when the sheet was generated. The two printouts of one sale carry the same footer,
  differing only in when each was generated.

The **Sets** switch, above the sheet, chooses how much of each set prints:

- **Set contents** — each set is a heading with its price, and under it its copies, one row each, in
  the set's own order (the order you gave its copies on the offer, else catalogue order). The
  **Columns** chips choose what a copy row prints — **Photo**, **Catalog**, **Area**, **Series**,
  **Stamp**, **Condition** and **Certificate** — and **Show: Issue format** prints the issue format
  beside the catalogue number, as on the packing list.
- **Titles only** — each set is one row: its title, how many copies it holds, and its price.

The totals are the same in either mode. The switch starts on **Set contents**; it and the columns are
remembered once, for every sale, as the packing list's are — separately from the packing list's own.

### The order summary's language

The order summary is printed **in the buyer's language**. The **Language** selector above the sheet
opens in the [language set on the buyer](contacts.md#language), else the sale's platform's listing
language, else the collection's. It offers the languages your collection already uses.

- **Choosing another language saves it on the buyer**, so their next order summary — and their next
  proposal — opens in it. A sale with no buyer keeps the choice for that page alone.
- The sheet's **own words** follow it: its heading, the date, buyer, shipping and status labels, the
  column names, *3 copies* under a set, *Free extras*, and the totals. In a language the sheet has no
  words in, they print in English, and the selector says **Sheet words in English**.
- The **areas, series, stamps, conditions and certificates** are named in that language where your
  collection has a translation, and in your own wording where it has none. An area
  is named by its own translated title name, each level of its path apart.
- Each set keeps its **offer's title** as it is: the sale names what was sold as it was listed. The
  footer, which is yours, stays as it is.

Apart from the collection's name in the footer, the order summary never prints anything of yours:
no locations, tick boxes, refs, copy numbers, packed counts, costs, profit or [note](#note). It is
only a printout — nothing is sent from the app, and printing it changes nothing on the sale. A **cancelled** sale can still print one, from its own
screen: its sets with their prices, and *Cancelled* as its status.

## The conversation with the buyer

What you agreed with a buyer — which copies, the price, shipping, payment, their address, a
complaint — usually lives in Messenger, e-mail or the marketplace's messages. The conversation log
keeps it with the sale, so you do not have to search those histories again.

**Conversation (N)** in the sale's header opens it — *N* is how many entries this sale has, and with
none the button reads just *Conversation*. It is there whenever the sale has a buyer. The log opens
in a **panel at the right side of the window**, over the page, so you can read the sale and what was
said about it side by side; the page under it does not move, and a long conversation scrolls inside
the panel. Close it with its **✕** or **Esc**. If you leave it open, it stays open as you move to the
next sale.

Each **entry** says **when** it was said, the **channel** (*Messenger*, *E-mail*, *Allegro messages*,
*Phone* or *Other*), the **direction** (*From the buyer*, *To the buyer*, or a *Note*), a short
**summary**, and optionally a **quote** of what matters word for word (an agreement, an address, an
amount) and a **link** to where the conversation can be found. Entries are listed newest first.

The direction is shown in colour so you can see who said what without reading each entry: an entry
**from the buyer** has a **blue** bar down its left edge and a blue *← From the buyer* chip, one **to
the buyer** a **green** bar and a green *→ To the buyer* chip. A **Note** stays grey, with no bar
and no arrow. The **Add entry** and edit dialog offers the three directions with the same arrows and
colours.

- **An entry belongs to the buyer, and only optionally to a sale.** A conversation often covers
  several sales, or happens before there is one. The panel shows **This sale**'s entries; **All with
  this buyer** shows the whole history with them, each entry naming its sale. The same log is on the
  buyer's [contact page](contacts.md#the-conversation-log).
- **Add entry** writes one by hand; an entry's **⋮** menu **edits** or **deletes** it. In the dialog,
  **Sale** chooses which of the buyer's sales it is about, or *No sale*.
- **Entries an [AI assistant](agent-api.md) wrote are marked *Assistant*.** That is mostly how the
  log is filled: the assistant reads the conversation and records it. Nothing waits for your
  review — an entry is a record, not an act.
- **An entry can keep files** — a payment confirmation, a photo of a damaged stamp, a scan of a
  certificate, a screenshot of what was agreed. **Attach files** in the entry's **⋮** menu adds
  pictures (JPEG, PNG or WebP) and PDFs, several at a time and up to 20 on one entry, each as large
  as a photo may be (200 MB). Three upload at a time, with their speed and the time left. They are shown under the entry: a picture as a thumbnail that
  enlarges when clicked, a PDF by its name, which opens it in a new tab. The **×** on a file removes
  it. A picture is stored without its hidden data — where and when it was taken, and with what
  device — and looks as it did; a PDF is kept as it came. Files belong to their entry alone — they never
  become offer photos — and are deleted with it. An assistant can attach them too.
- **An entry changes nothing else** — no sale, status or amount.
- **An entry stays with the person it was with.** If you change a sale's buyer, its entries stay
  with the previous buyer and no longer name the sale; the same happens when the sale is deleted,
  or merged into a sale of a different buyer.

## Attachments

A sale can keep **your own files about it** — a photo of the packed parcel and what went into it,
the posting receipt, a tracking slip. They are what settles a dispute about a lost or damaged
parcel, so they are kept with the sale rather than somewhere on your phone.

- **⋮ → Add attachments** in the sale's header picks files: pictures (JPEG, PNG or WebP) and PDFs,
  as many as you need and several at a time, each as large as a photo may be (200 MB). Three
  upload at a time, with the speed and the time left of each and of all of them. Once the
  sale has one, an **Attachments** card shows them under the header, with its own **Add
  attachments** button.
- **A picture** is a thumbnail that enlarges when you hover it; a click opens it full size, where the
  arrows step through the sale's other pictures and **Remove** takes it off the sale and deletes it.
- **A PDF** is an icon with its name; a click opens it in a new tab, and its **×** removes it.
- **A picture's hidden data is removed when you add it**: where and when it was taken, and with what
  device. The picture looks as it did. A PDF is kept as it came. Pictures added before the app did
  this keep what they had.
- **From the phone**, [Sales to do](phone.md#sales-to-do) adds photos straight from the camera or
  the gallery — at the packing table or the post office — and they appear here at once. An
  [AI assistant](agent-api.md) can add files too.
- **They are the sale's alone**: not the [conversation's](#the-conversation-with-the-buyer) files,
  and never a copy's or an offer's photos. Adding or removing one changes nothing else on the sale.
  When the sale is [merged](#merging-two-sales) into another, its files move with it; when it is
  [deleted](#deleting), they are deleted with it.

## Note

A sale can keep **one note of your own** — what was agreed with the buyer, an extra you promised,
why the parcel is waiting. It is plain text: line breaks are kept, nothing else is formatted, and
links are not made clickable.

- **⋮ → Add note** in the sale's header starts it. While the sale has one, a **Note** card shows it
  under the header; **Edit** changes it. **Save** keeps what you wrote (⌘/Ctrl+Enter does the same),
  **Cancel** or Escape drops the change, and **Remove note** — or saving it empty — clears it. It can
  be written whatever the sale's status is.
- **The Sales list** marks a sale that has a note with a small note icon; hover it to read the note.
- **It is only yours.** The note never reaches the buyer — not on the [copy choice
  link](#letting-the-buyer-choose), the [packing list](#printing-a-packing-list) or the [message to
  the buyer](#message-to-the-buyer). An offer's own private note is not copied into it, and the
  list's search does not look into notes.
- When the sale is [merged](#merging-two-sales) into another, its note is added below the remaining
  sale's, after a blank line. When sets are [moved to another sale](#moving-sold-sets-to-another-sale),
  the note stays where it was written. An [AI assistant](agent-api.md) can read and write the note too.

## What the assistant recorded — *To review · API*

When an [AI assistant](agent-api.md) records a sale for you (see [what it can do on sales](agent-api.md#what-it-can-do-and-what-it-will-not)), or adds a sold offer to one you already
have, the sale is marked **To review · API** — on its row in the Sales list and on its own screen —
and it stays marked until you say you have looked. An assistant reading a marketplace thread can
match the wrong buyer or a wrong price, and this is how you find what it wrote. Hover the chip to see
what it did — *added offer #2680 at 15 PLN*, one entry per thing — and when it last wrote. Several
writes before you confirm add up, so a sale it recorded and then added a second offer to names both.
When it [moves sold sets](#moving-sold-sets-to-another-sale) between two sales, both are marked —
*moved 2 sets (offer #2680) to sale #13* on one, *… from sale #12* on the other.

- **The assistant cannot remove the mark.** Nothing it can ask for clears it.
- **Editing the sale does not remove it either.** Correcting a price or moving the sale to *Paid* is
  not the same as having checked the whole sale, so the mark stays until you press **Confirm**.
- **Cancelling the sale yourself removes it.** Deciding the sale's fate is having looked at it, so a
  sale you [cancel](#cancelling-a-sale-the-buyer-never-paid-for) is no longer marked. A sale the
  assistant cancels is marked like anything else it writes.
- **Confirm** under **Next** in the sale screen's status row, or **Confirm review** in the row's **⋮** menu,
  clears it. Both appear only while the sale is marked — on a cancelled sale's screen too, where
  **Confirm** removes the mark and the sale stays cancelled.
- **To review** in the toolbar narrows the list to the marked sales, and the
  [Action items](action-items.md) bell lists them under *Sales recorded by an agent, to review*.
- **Nothing else changes.** A marked sale counts in your figures, retires its copies and moves
  through its statuses exactly like any other.

## Sales from a proposal

A [proposal](offers.md#proposals) — lots prepared for one buyer on the Direct platform — becomes a
sale through **Convert to sale…** on its own screen ([Selling it](offers.md#selling-it)). Its lots go
into a new Direct sale, or into one of the buyer's open sales on **any** platform: a Facebook sale
with Direct lots added stays a Facebook sale, with its buyer, currency and fees, and is packed, sent
and closed exactly as before. A sale that took a proposal's lots says **from proposal #N** in its
header, a link to the proposal; merging it into another sale carries that link along.

## Merging two sales

Sometimes two sales have to become one — two were recorded by mistake for the same buyer, or one
buyer bid from two accounts and asked for everything to go together, in one parcel and one payment.
**⋮ → Merge with…** in the header of a sale's screen does it.

1. **Choose the other sale** from the table under *Merge sale #47 (buyer, date) with*. Only sales on
   the **same platform**, in the **same currency** and **not yet sent** are listed; a sale already
   *Sent* or *Delivered* shows **Merge with…** greyed out. The sales to **the same buyer** come first,
   under *Same buyer*, then everyone else's under *Other buyers*, newest first in each. Each row shows
   the sale's number, date, buyer, status, how many sets it holds, its gross and its order number.
   Type in the search box to narrow the table by buyer, sale number or order number. The arrow at
   the start of a row opens it onto its sold sets — each one's offer number, title and price — so
   you can check what is in it; opening a row does not pick it, and several can be open at once.
   Pick the sale with the round button at the start of its row (or click the row); when there is
   only one sale to merge with, it is picked already. The comparison below the table follows.
2. **Choose which one remains.** It keeps its own buyer, date, order number, transaction link,
   shipping option and status. The other is deleted once everything has moved; its number is never
   given to another sale, and its buyer's contact stays as it is. The dialog names the other sale's
   order number and buyer before you merge. On Allegro, an order whose sale is merged away loses
   its order number, so the Allegro worklist offers that order again.
3. **Choose each amount** — buyer handling (or the total paid), commission and postage — from either
   sale, or their **Sum**. The last column shows the merged sale as it will be: its gross, each
   amount, and what the buyer pays, with a warning when a total paid would be below the gross.
   Picking one sale's *total paid* suits a buyer who paid once for everything; the sum of two totals
   is what both payments came to. Postages paid in two different currencies can't be summed — take
   one of them.

**Merge** then moves every sold set — with its price, its packed marks and any set still to be
chosen — every packing supply the other sale used, its [attachments](#attachments), its
[note](#note) (added below the remaining sale's), and the [conversation
entries](#the-conversation-with-the-buyer) about it when the remaining sale is with the same buyer.
Nothing is sold or withdrawn twice: the copies stay sold and the offers stay *Sold*. The totals, profit and [message to the
buyer](#message-to-the-buyer) follow at once. If the other sale was recorded by an assistant and you
had not [confirmed](#what-the-assistant-recorded--to-review--api) it, the merged sale is marked *To
review* too.

## Moving sold sets to another sale

A buyer who bought several sets sometimes asks for part of them to wait and go in a later parcel.
The sale is then split: those sets move to a sale of their own — or to another open sale of that
buyer — and keep their prices. It is [merging](#merging-two-sales) the other way round, and the two
undo each other: moved sets can be moved back the same way, or the two sales merged again.

1. **Tick the sets** on the sale's screen — each sold set's card has a checkbox when the list is
   grouped by **Lot** — and press **Move to another sale…** in the bar above them. For a single set,
   **Move to another sale…** in its card's **⋮** menu does the same.
2. **Choose where they go.** **A new sale** has the same buyer, platform, currency, order number and
   date, and starts at *Ordered*. Or pick one of the buyer's **open sales** — on the same platform, in
   the same currency, not yet sent.
3. **Move.** A message names the sale they went to, with a link to it.

- **The sets move as they are**: their prices, their copies and packed marks, a set still to be
  chosen, and the offers they sold through. Nothing goes back to stock and no offer changes.
- **The sale's own amounts stay where they were** — buyer handling or total paid, commission,
  postage, shipping option and packing supplies — because they belong to its parcel. A new sale
  starts with none of them; fill them in when that parcel goes. A sale whose buyer handling is worked
  out from the total paid works it out again from the sets it has left, exactly as when a set is
  removed.
- **Its [attachments](#attachments) and [conversation](#the-conversation-with-the-buyer) stay too.**
  An entry about the sets that moved can be moved to the new sale from its own **⋮ → Edit**, by
  choosing that sale.
- **A sale already *Sent* or *Delivered* is not split**, and **moving every set is refused** —
  that is not a split; merge the two sales or edit this one instead. A sale with no buyer can only
  move sets to a new sale.
- **Both halves keep the order number.** On Allegro the worklist reads them together, so the order
  is not offered again; anything still left on it is added to the first of the two.

## Cancelling a sale the buyer never paid for

When a buyer wins lots and then never pays, **cancel** the sale rather than deleting it. On the
sale's screen, **⋮ → Cancel sale…** — offered while the sale is *Ordered*, *Paid* or *Packed*; a
parcel already sent is a return, not a cancellation.

The dialog lists the **offers the sale closed**, one line each, and asks, for each, whether it goes
**back to active** (the listing is still up, or you will put it back) or is **withdrawn**. *Back to
active* is chosen to start with; a withdrawn offer's line turns light red, so the exceptions stand
out. A long title is cut short — hover it to read it whole. The dialog keeps one height however many
offers there are: the list scrolls on its own. With more than one offer, **Set all** above the list
sets every offer at once; a single offer can still be changed after. While the offers differ,
neither half of it is lit. The footer counts what will happen, such as *23 back to active ·
2 withdrawn*. Sets on no offer, and sets of an offer that still had others to sell, are simply
released. You can give a **reason** — it starts as *Not paid* — and it is shown on the cancelled
sale.

Cancelling releases exactly what deleting does:

- the sale's **copies** are no longer sold, and can be sold again;
- its **packing supplies** go back to stock, and so do the [postage stamps](#franking-the-letter) on its
  letter, unless you untick them;
- an offer back to active is open again — on Facebook its lot is open in its post — and is marked
  **out of step** with its listing, so you remember to put the quantity back; its listing photos are
  made again if they had been cleaned up. A withdrawn offer is closed, as any withdrawn offer.

The sale itself is **kept**, with the status **Cancelled**. It counts **nowhere**: not in revenue,
profit, sold counts, the Overview, the profit and loss screen or a contact's figures. Its screen is a
record — the buyer, when and why it was cancelled, and **what the buyer had bought**, each set with
its price and what became of its offer. Its note, attachments and conversation stay, and you can
still add to them. A cancelled sale is never reopened: if the buyer pays after all, record a new
sale. Cancelling it yourself also removes its [**To review · API**](#what-the-assistant-recorded--to-review--api)
mark; a sale an assistant cancelled keeps the mark, with **Confirm** under **Next** on its screen.

On the Sales list a cancelled sale has a red **Cancelled** chip and its reason where the proceeds
would be. The **Cancelled** status chip lists only cancelled sales; the other status chips leave
them out, and with no chip they are shown with the rest.

**The buyer is remembered.** Their contact page shows how many of their sales were cancelled —
*2 cancelled* — under their number of sales, and recording a new sale to them shows *This buyer has
2 cancelled sales.* under the buyer. It is a warning only; the sale is recorded as usual.

## Deleting

From a list row's **⋮** menu you can **delete** a sale — that removes the record, makes its copies
available again, returns any offers it marked sold to **Active**, returns its packing supplies
to stock, and deletes its [attachments](#attachments). Where [postage stamps](#franking-the-letter) were stuck on,
it asks whether they go back to stock too. It leaves **no trace**, so it is for a sale
recorded by mistake; a buyer who never paid is better [cancelled](#cancelling-a-sale-the-buyer-never-paid-for).
Deleting a cancelled sale removes its record, and the buyer's count of cancelled sales with it.

## Finding a sale

Each sale carries its own **number** (`#7`), shown on the row beside the fulfillment status. It is
the collection's own number for the sale, separate from the marketplace's order number that appears
after the platform name — type `s 7` in the sidebar's **Jump to…** box to go straight to it
([Quick jump](quick-jump.md)).

The Sales toolbar has a **search** box, a **platform** filter and a row of **status** chips.
Search matches the buyer name, the platform name, the order number, and the **name or catalog
number of any copy** sold on the sale — so you can find a sale by what was in it, not just who
bought it. The platform dropdown narrows the list to a single marketplace, and the status chips to
particular [fulfillment steps](#fulfillment-status). All three combine. After the status chips,
**Set not chosen** narrows to the sales still waiting on [which set left](#choosing-which-set-left),
and **To review** to the sales an assistant recorded and you have not
[confirmed](#what-the-assistant-recorded--to-review--api); each combines with whichever status is
chosen, and neither is remembered.

A [contact's page](contacts.md#a-contacts-page) opens this list narrowed to **one buyer**. The buyer
shows as a lit **Buyer:** chip at the front of the toolbar; click it to go back to every buyer. The
buyer filter is never remembered — it comes only from the link.

The status chips select **one status at a time**: clicking a chip replaces whatever was chosen, and
clicking the one lit chip again clears it back to every status. A sale is in exactly one status, and the
list is worked through a status at a time — everything paid, then everything packed.

The chips used to be multi-select, so a link or a remembered filter you kept from then may still
name two statuses. Such a value **still means what it said**: the list shows both, with both chips
lit, and collapses to whichever one you click next.

The chip you picked is **remembered** for this collection and re-applied the next time you open
the screen; a status named in the URL wins over it, so a link you share always shows what you
meant it to.

**What you searched for is remembered the same way.** Sales is a list you work through rather than
one you look things up in — *what have I still to pack and send* is a question you come back to —
so the phrase you left in the box is there again when you next open the screen, in the box, with
its **✕** beside it, ready to be cleared in one click. As with the chips, a search named in the URL
wins over the remembered one, and clearing the box clears the memory of it.

**Beside the box, a control picks which fields it searches**: *Buyer*, *Platform*, *Order number*,
*Stamp name* and *Catalogue number* — the last two being the copies sold on the sale. All are
ticked to begin with, and the control reads **All fields**; untick the ones you do not mean and the
box matches only what is left — with only *Order number* ticked, a number finds the sale with that
marketplace order and not a buyer or a stamp that happens to contain the same characters. **All
fields** at the top of its list ticks them all again; **Only**, shown at the right of a field as you point at it, ticks that field alone and leaves the list open. One field always stays ticked. While the
search is narrowed the control is drawn in the accent colour and names the one field ticked, or how
many are (*2 fields*), so a search that finds nothing because of it shows why at a glance. The
choice is remembered for this list in each collection, apart from the phrase itself: clearing the
box leaves it as it is, and a link to the list does not carry it. It works the same way as on the
[Copies list](inventory.md).

**Text in double quotes is matched exactly**, as on the Copies list: `"200"` with *Catalogue number*
ticked finds the sales of a stamp numbered 200 and not 200a or 1200, and `"Anna"` with *Buyer* ticked
finds the buyer named *Anna* and not *Annabel*. Letter case does not matter, and a search only partly
in quotes is plain text.

While *Catalogue number* is ticked, a second control after it picks **which catalogues** a number
is searched in — one choice for the whole collection, shared by every list and picker
([Which catalogues a number is searched in](collections.md#which-catalogues-a-number-is-searched-in)). **Add a line** and **Add unlisted copies** read
it too.

## Related

- [Offers](offers.md) — the listings (and their sets) a sale is recorded against.
- [Purchases](purchases.md) — where a copy's cost-basis comes from, used for profit/loss.
