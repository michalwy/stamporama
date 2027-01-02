# Purchases and opening balances

A **purchase** records one acquisition — a single event where money changed hands. It is
where your **cost** lives: what you paid a dealer, an auction house, or a private seller,
including shipping. A purchase groups together everything bought in that transaction.

An **opening balance** brings in stamps you already own without buying them — a shelf of
stockbooks being catalogued, a gift, an inheritance — and otherwise works exactly as a purchase
does. See [Opening balances](#opening-balances).

Open the **Intake documents** screen from the **Intake** section of the sidebar. It lists your
purchases, the orders your trades created and your opening balances together.

## What a purchase holds

On the purchases screen a purchase is just its **header**:

- an optional **supplier** — who you bought from,
- an optional **platform** — the marketplace or intermediary you bought through (e.g.
  Allegro or eBay), separate from the supplier. So a purchase from *Jan Kowalski* via
  *Allegro* records both.
- the **purchase date**,
- a single **transaction currency** for every amount on the purchase,
- a **shipping / shared cost** (spread across the order's lines by price),
- a **delivery status** (*Preparing*, *In transit*, *Arrived*, or *Completed* once its sorting is
  done — see [Marking an order completed](#marking-an-order-completed)).

Every amount field — shipping, lot prices, expense prices — accepts either a comma or a period as
the decimal separator, so `12,50` and `12.50` are both fine. You can also type a small sum instead
of a number — `1+2`, `12,50*3`, `(4,20+1,80)/2` — and it is worked out for you when you leave the
field. If the sum doesn't make sense, the text stays as you typed it and the field is rejected like
any other bad amount.

When you leave an amount field — Tab, Enter or a click elsewhere — the amount is shown with exactly
two decimal places: `1.5` becomes `1.50`, `.7` becomes `0.70`, `3` becomes `3.00`, and `1+2,5`
becomes `3.50`. A third decimal is rounded half up (`1.555` becomes `1.56`), and that rounded figure
is what gets saved. Nothing changes while you are still typing, and an empty field stays empty —
*no value* is not the same as *zero*.

The order's line items are managed separately, during **lot intake**:

- **Lots** — the *inventory* lines. A lot is a priced parcel — a single stamp, a whole
  series, an album, or a whole box you sort over time. You either leave a lot empty until
  you have sorted it or fill it with individual copies straight away.
- **Expenses** — the *non-inventory* lines. Something bought alongside the stamps that is
  not itself stock — a magnifier, a catalogue, a stockbook: a label and a price. An expense
  absorbs its fair share of the shipping cost so it does not inflate the value of the stamps.
  They have their own card on the purchase's screen — see [Expenses](#expenses).
- **Packing supplies** — envelopes, transport cards and the like, bought to pack parcels with: a
  supply, a quantity and a price. Each such line becomes a **batch** in that supply's stock, and
  like an expense it takes its share of the shipping — see [Packing supplies](#packing-supplies).

So a freshly recorded purchase has no lines at all — you add them during intake, and its
list total grows as you do.

The one exception is a purchase that came from **settling an auction sale**
([Auction sales](auctions.md#settling-a-parcel-into-a-purchase)). That one arrives with a line per
won lot, priced at hammer plus the seller's premium, and with the lots' contents already identified
as copies — you described them to decide the bid, so nothing is entered twice. It carries a link
back to the sale it came from, beside the supplier in the header. From that point it is an ordinary
purchase: the same sorting, the same lot closing, the same cost basis. Deleting it is also how a
settlement is undone — the bidding record stays, only the link goes.

The other order you never create by hand comes from **closing a trade**
([Trades](trades.md#closing-what-it-does-to-your-books)). The partner is the supplier, there is one
lot per line that actually arrived, and it too carries a link back — *Traded with Karel · #7*, beside
the supplier. **No money was spent on it.** Each lot is priced at what the copies you sent cost you,
carried over so that exchanging stamps records no profit and no loss; the currency is your
collection's base one, and the only real cash you can add is the postage. Otherwise it is an ordinary
order: scan the partner's cards, identify the pieces, close the lots. The one difference is that a
lot may refuse to close for a while — if a copy you sent is still sitting on an open order of its
own, what it cost is not settled, so neither is what came back. The refusal names the orders to close
first.

All amounts on a purchase — the shipping cost and, once added, the lots and expenses — are
in the one transaction currency you pick. If that currency differs from your collection's
base currency, the exchange rate as of the purchase date is captured and stored with the
record.

## Opening balances

An opening balance is for stamps that come into the collection **without being bought** — the
stockbook on the shelf you are finally cataloguing, a gift, an inheritance. It is a document of its
own on the **Intake documents** list, and its screen is the purchase screen: scans, identification,
*to sort*, **Store** and **Move**, lots, grouping, filtering and sorting all work
exactly as they do on a purchase.

What makes it different is only what a purchase has and it does not:

- **A title instead of a supplier.** Click **Add opening balance** on the list and give it a
  **title** (*Stockbook Poland 1*, *Inheritance*), a **date** and a **currency** — the currency
  defaults to your collection's base one, and a different one has its exchange rate captured as of
  the date, as on a purchase. The title is required: it is what the list, the quick jump and a
  copy's **Go to purchase** name the document by. **Edit header** changes the same three things.
- **No supplier, platform, shipping or delivery status.** None of them is asked for or shown. The
  stamps are in your hands from the start, so there is nothing to mark arrived: every copy you
  identify lands as **to sort**, never *ordered*, and becomes delivered when you **Store** it.
- **An optional opening value on each lot.** Add as many lots as you like, each with a title and,
  if you want one, an **opening value** — what that material is worth to you, in the document's
  currency. Leave the field blank when it has none; a blank field is *no value*, which is not the
  same as `0`.

It is **marked completed** exactly as a purchase is, once its sorting is done — see
[Marking an order completed](#marking-an-order-completed). Where a purchase has its delivery status
in the header, an opening balance has a small **In progress** / **Completed** control, and nothing
else: it never becomes *Preparing*, *In transit* or *Arrived*.

A lot **closes and reopens as a purchase lot does**:

- A lot **with** an opening value is split across its copies by their primary-catalogue prices, and
  each copy's share is frozen as its cost when the lot closes — exactly like a purchase price.
- A lot **without** one closes too, but freezes no cost: every copy on it has a cost that is **not
  applicable** (*cost n/a*), whether the lot is open or closed. It never reads `0` and never
  *pending*.
- Either way, closing is **blocked while a copy lacks a primary-catalogue price** for its
  condition — the same rule as on a purchase, kept on purpose so that cataloguing an old stockbook
  is done properly, prices and all.

### The values bar on an opening balance

Where a purchase's values bar opens with the **order total**, an opening balance's opens with its
**opening total** — the opening values of its lots added up, in the document's currency, with the
equivalent in your base currency beside it, as on a purchase. Nothing was paid and nothing was
shipped, so there is **no Price or Shipping** under it.

- When **only some lots** have a value, the total covers those, and the line says how many do not —
  *1 of 3 lots without a value* — so it is never read as the value of everything.
- When **no lot** has a value, the line reads *no opening value* rather than `0.00`. A lot you
  valued at `0` is a value, and counts as one.

Each lot's own bar opens the same way with its **lot value**: that lot's opening value, or *no
opening value*.

**Its share of catalogue.** Beside the opening total, and beside each lot value, the row says what
the value comes to as a share of the copies' catalog value — *23% of catalog* — under exactly the
rules a purchase's percentage follows (*What fraction of catalogue you paid*, under the purchase's
values bar further down): in your base currency, rounded to a
whole percent with `<1%` below one, `~` while the lot is open, *at most N% of catalog (M unpriced)*
while copies are unpriced, and nothing at all with no catalog value.

- **A lot without a value has no percentage**, and the opening balance's percentage leaves it out
  and says how many copies it is over — *over 40 of 95 copies* — never `0%`.
- **A lot valued at `0`** is a value, and reads `0%` as a free purchase lot does.
- It is a comparison only: the opening value is still never money spent.

**Its copies.** The opening total's row ends with how many copies the opening balance holds across
all its lots, counted as a purchase's are (*How many copies it holds*, under the purchase's values
bar further down).

**More** opens the same groups a purchase has — *What it's worth*, *Cost accounted to copies* and,
once something has sold, *What it has returned*. A cost that does not apply reads as such: copies
from a lot without a value are counted *without a value*, and where they are all the line has, it
says *not applicable* instead of *not worked out yet*. The bar remembers whether it is open exactly
as a purchase's does.

### What an opening value counts towards

An opening value is a **cost for profit and loss, never money spent**:

- **It counts when a copy sells.** A sold copy's profit is its share of the sale against its share
  of the opening value, exactly as it would be against a purchase price — on the sale's screen, the
  copy's page, the [profit and loss screen](sales.md#profit-and-loss) and the Overview. Writing a
  valued copy off counts its share as a loss the same way.
- **Without a value there is no profit figure.** A copy from a lot with no opening value has no
  cost to measure against, so its sale is left out of the profit and loss and says why — *from an
  opening balance with no value* — rather than counting the whole price as profit.
- **It is never counted as spent.** The holdings bar's **Purchase cost**, the Overview's **Purchase
  ROI** and the cost line of the value-over-time chart leave it out; the holdings bar and the
  Overview show it on a line of its own, **Opening value**. Adding an opening balance, valued or
  not, changes none of the figures that mean money spent.
- **It is never a price paid.** The **What I paid** section of a stamp's
  [Valuation dialog](collections.md#the-valuation-dialog) leaves copies from opening balances out, so an
  opening value cannot bend the average or the range of what you actually paid.
- On the opening balance's own screen, once something has sold, **Net return** and **On sold** are
  measured *against the opening value* and say so, instead of against money spent.

### Where your Card scans went

There used to be a separate **Card scans** screen under Inventory for scanning stamps you already
own. It is gone: an opening balance does the same job, and scanning happens there now.

Nothing you had on it was lost. Each collection that had cards on that screen now has **one opening
balance called *Card scans***, dated the day you scanned the oldest of them, with **one lot and no
opening value**. Every card is on it with the same batch number it had before — the number you may
have written on the card — together with its name, and every piece is where you left it:
still waiting, set aside to check with its note and shortlist, or discarded with its note. A piece
still waiting is identified exactly as on any opening balance, and its copy lands on that lot as
*to sort*.

The copies you had **already identified** there are left exactly as they were: delivered, on no lot,
with no cost. They are not added to the opening balance, and the cards they came from still show
what each piece became. Rename the document or give its lot a value whenever you like.

## The intake documents list

Each row shows the document's **number** (`#7` — see [Quick jump](quick-jump.md)). A purchase then
shows its **supplier** (or *No supplier*, with *via …* when a platform is set), the **date**, a
*Trade* mark when the order came from closing a trade, the delivery **status**, the mark
*Started on the phone — to complete* on a purchase [started on the phone](#purchases-started-on-the-phone), a
note icon when it has a [note](#a-documents-note) — hover it to read the note — a
short summary of its lines (how many **lots** and **expenses**), how many **copies** are filed on it,
and the **total** — the sum
of every lot, every expense, every packing-supply line, every line of postage stamps, and the shipping cost, shown in the
purchase's currency. A
freshly recorded purchase shows *0 lots* until you add its lines during intake.

The **copies** figure counts every copy that came in on the document, whatever has happened to it
since — still held, on its way, being sorted, sold, traded or written off. A cover or a piece with
several stamps counts once. Scan tiles you have not identified yet are not copies and are not
counted, so a document you are still working through shows the copies made so far; one with none
shows *0 copies*.

An opening balance shows its **title**, the **date**, an *Opening balance* mark (and a *Completed*
one once it is marked completed), the note icon when it has a note, how many **lots** and **copies** it has, and its **opening value** — the lots' values added up. When no lot has a value it says *No
opening value* rather than `0.00`, and when only some do, a chip says how many lots have none.

A document with scans still waiting for identification says so on its row, whatever the filters:
**14 to identify** counts its scan tiles not yet identified — parked ones included, since they were
set aside rather than decided — and **2 scans to cut** counts its scans nothing has been cut from yet.
The figures count tiles, not stamps: a block or a cover on one tile is one. A discarded tile is done
and is not counted.

- **Filter** by type with the *Purchases* / *Trades* / *Opening balances* toggles. *Purchases* are
  the orders you recorded or settled from an auction; *Trades* are the orders closing a trade
  created.
- **Filter** by status with the *Preparing* / *In transit* / *Arrived* / *Completed*
  toggles. *Arrived* shows only the orders still being sorted — a completed one is under
  *Completed* alone — so *Arrived* is the list of parcels that still need work. A delivery status
  belongs to a purchase alone, so *Preparing*, *In transit* and *Arrived* never show an opening
  balance, and they are not offered while *Opening balances* is selected. **Completed** shows both
  kinds — every purchase and every opening balance marked completed — and stays on offer under
  *Opening balances*, where it lists the finished ones. A link can name several statuses at once — a
  [contact's page](contacts.md#a-contacts-page) opens the list on *Preparing* and *In transit*
  together for its *not yet delivered* figure — and then each of them is lit; clicking a toggle picks
  that one alone.
- **Filter** by platform and by supplier. Each takes several at once, and each has a *No platform* /
  *No supplier* option for documents recorded without one. An opening balance has neither, so it
  shows under *No platform* and *No supplier* and never under a named one. The supplier filter has a
  search box, since that list grows long. Only platforms and suppliers that appear on at least one
  document are offered.
- **To identify** shows only the documents with identification waiting: a scan tile still to
  identify (parked ones included) or a scan not yet cut. It is for the second pass, when the cards
  were scanned days ago and you sit down to identify them. Every type is covered — purchases, trades
  and opening balances — and the document's status does not matter: a completed document with a
  tile left is listed too. It works together with the type, status, platform and supplier filters,
  and a document leaves the list once its last waiting tile is identified or discarded and its
  scans are cut.
- **Sort** by purchase date or by the date the record was added, ascending or descending.

**The list comes back as you left it.** Your filters and sort are remembered for the collection,
so arriving from the sidebar, Quick jump or a purchase's screen shows the same view, and they are
kept in the page URL too, so a reload, the Back button and a bookmarked or shared link all show it.
The scroll position is not remembered.

While any filter is narrowing the list, a band under the toolbar says so and names each one;
**Clear filters** there switches them all off in one click and leaves the sort as it is. The list
loads more rows as you scroll.

## Adding a purchase

Click **Add purchase**. (For stamps you already own, click **Add opening balance** instead — see
[Opening balances](#opening-balances).) The dialog captures only the header:

1. **Supplier** — start typing to search your suppliers and pick one. You don't have to
   pick: if you type a new name and leave it, it is saved as a new supplier when you save
   the purchase (tagged as a seller, so it is offered again next time). The picker only
   suggests suppliers, so platforms and other contacts never clutter it. Leave it blank if
   the seller is unknown.
2. **Platform** — optional; choose one of your switched-on [platforms](platforms.md), or *None*.
   A platform you do not have yet is added under **Settings → Platforms**.
3. **Date**, **Currency**, and **Status** — the date defaults to today and the currency to
   your collection's base currency.
4. **Shipping / shared cost** — optional; spread across the order's lines by price.

Save records the purchase. Its lines — the stamps you bought (lots) and any non-inventory
expenses — are added afterwards during intake.

A lot you have [checked from photos](ai-suggestions.md#checking-a-lot-at-the-desk) opens this dialog too,
with **I am buying it**, and asks for two things more: what you **paid for the lot** and **what it is**.
Such a purchase starts with one open lot at that price. Its photos go to the purchase's **Photos**, and
the recognised stamps are listed on its screen under **Stamps noted**. They are a note, not copies: you
take the stamps in as on any purchase.

## Purchases started on the phone

A purchase you start on the phone ([Starting a purchase](phone.md#starting-a-purchase)) arrives here as
an ordinary purchase: the seller, the date and the currency you gave, the status *Arrived*, and **one
open lot** priced at the amount you paid and named by what you said it was. Nothing else is done on
the phone — no copies, no cost split.

Until you say it is finished it carries the mark **Started on the phone — to complete**:

- on its row in this list, beside the status;
- on its own screen, in a card above its lines, which also lists the **stamps you noted** on the phone,
  each a link to the stamp;
- on the [Dashboard](dashboard.md#incoming-purchases), under *Started on the phone, to complete*.

Complete it as any purchase — take the stamps in, re-price or split the lot, add the shipping, close
the lot — then click **Done at the desk** on its card. That takes the mark off and the purchase off
the Dashboard's group, and changes nothing else. **Nothing takes the mark off on its own**: closing
the lot or marking the order *Completed* leaves it on, so a purchase is never taken for finished
before you say so. The stamps you noted stay on the card afterwards, as a record of what the parcel
held; they never become copies by themselves.

## Photos of a purchase

A purchase can carry **photos of what was bought, as a whole** — a stockbook, a set, a box of covers —
so you can tell one parcel from another. They are usually taken on the phone when you buy
([Starting a purchase](phone.md#starting-a-purchase)), but any purchase can have them. They are not
photos of single stamps: a copy gets its own photos during intake, and a purchase's photos never
become a copy's.

Once a purchase has a photo, a **Photos** card on its screen shows them. Hover one to see it larger,
click it to open it full size and step through the others. **Add photos** on the card — or the header's
**⋮ → Add photos** while it has none — picks pictures from your computer (JPEG, PNG or WebP), as
many as you like. Three upload at a time, and the card shows the speed and the time left of each and of
all of them. To remove one, open it and click **Remove photo**; the photo is deleted, and nothing
else about the purchase changes.

## A document's note

Every intake document — a purchase, a trade's order and an opening balance — can carry **one note**:
whatever you want to remember about it, such as what was agreed with the seller, what is still missing
from the parcel or where the lot came from. It is plain text: line breaks are kept and nothing else is
formatted, so a link stays text.

**⋮ → Add note** on the document's header opens it while there is none. Write it and click **Save**
(or press ⌘/Ctrl + Enter); **Cancel** or Escape leaves it as it was. Once it has one, a **Note** card
under the document's figures shows it, with a pencil to **edit** it and a bin to **remove** it.
Emptying the text and saving removes it too.

On the [intake documents list](#the-intake-documents-list) a document with a note has a note icon on its
row; hover it to read the note.

The note is **yours alone**: it is not shown on anything that leaves the app. A trade's order keeps its
own note, apart from the trade's notes, and neither is copied into the other.

## Editing and deleting

Use the **⋮** menu on a row to **Edit** or **Delete**.

- **Edit** reopens the header dialog. It never touches a purchase's lots or expenses —
  those are managed during intake. The order's own screen carries the same **Edit header**
  button, so you do not have to come back here to fix a date or add the postage.
- **Delete** removes the purchase along with any lots and expenses, its photos, and the stamps noted
  on the phone for one started there. This cannot be undone.
  Once lots have been resolved into copies (during intake), a purchase whose lots still hold
  copies cannot be deleted until those copies are detached.
  **Delete** is also the last entry of the **⋮** in the header of a purchase's, trade's or opening
  balance's own screen, with the same confirmation; while its lots hold copies the entry is greyed
  and says so. Once it is deleted you are back on the Intake documents list, its filters as you
  left them.

## Intake and the lot lifecycle

Click a purchase row to open its **detail** screen. This is
where you build up the order's lots and identify copies into them over time.

The header carries a **status** dropdown (top-right). Switch between **Preparing** and **In
transit** and it saves immediately — no need to open the edit dialog. Choosing **Arrived**
opens the **Mark arrived** flow (see *Marking an order arrived* below) rather than a bare
status change, because arriving also moves the order's copies to *To sort*. **Completed** can be
chosen once the order has arrived (see *Marking an order completed* below); choosing **Arrived** on
a completed order simply moves it back.

Next to the dropdown, a small **→** button advances the status one step along the fixed
progression (*Preparing → In transit → Arrived → Completed*) with a single click. It disappears
once the order is **Completed**.

Beside them, **Edit header** opens the same dialog the Purchases list's **⋮ → Edit** opens, over
this order: supplier, platform, date, transaction currency, status and shipping cost. It edits the
**header only** — the lots below and the copies in them have their own controls on their own cards.

The **⋮** beside it adds the order's other lines: **Add expense** and **Add packing supplies** (see
[Expenses](#expenses) and [Packing supplies](#packing-supplies)).

### Lots

There are two ways to add a lot:

- **Add lot** creates an empty priced inventory line straight away; you then identify copies
  into it over time (see *Identifying stamps* below). Best when you know a lot exists but
  haven't sorted its contents yet.
- **Add lot with stamps** works the other way round: you pick a **stamp or a whole issue**
  first, set its **condition / certificate / location** (with the same optional in-location
  ref and, for a single stamp, photos as ordinary intake — see *Identifying stamps* below),
  then give the new lot its **title
  and price** — the lot is created together with those copies in one step. Best when a lot is
  a single identified item (or issue). Nothing is created until the final step, so backing
  out beforehand leaves no empty lot behind.

A lot can carry an optional **title** (e.g.
*Album Polska 1950s* or *Box lot*) so you can tell lots apart. Leave the title blank and the
lot is labelled automatically from its copies' **catalog numbers** (with the usual vendor
prefixes) — up to three, with *+N more* beyond that — falling back to *Lot 1*, *Lot 2*, …
while it is still empty. Each lot shows:

- its **title** (or the derived label), using as much of the row as it has room for — it is
  shortened only when it does not fit, and then shows in full when you hover over it,
- its **price** (in the purchase's transaction currency),
- its **status** — **Open** while you are still identifying copies, **Closed** once its cost
  has been allocated,
- how many **copies** have been identified into it,
- its **pool** — the lot's price plus its fair share of the shipping cost — shown in the
  transaction currency and, when a rate is known, in your base currency. The pool is what
  gets split across the lot's copies when you close it.

A lot's **⋮** menu lets you **Edit lot** (title and price), **Close** or **Reopen** it, or
**Delete** it. Deleting a lot also deletes **all of its copies** — they exist only to
populate the lot, so they are removed with it (you are warned how many when confirming). A
lot's price can only be edited while it is open.

#### Copies an assistant added

An [AI assistant](agent-api.md) can fill a lot from an order email — adding the copies it names,
and correcting or removing ones still ordered. Every copy it adds or corrects carries a
**To review · API** chip, on its row here and on the copy's own page; its hint says what the
assistant did (*Added through the agent API, then changed: condition*) and when. The lot's header
counts them (*3 to review · API*).

Look them over, then confirm: **Confirm review** in a copy's **⋮** takes the chip off that copy,
and **Confirm N copies to review** in the lot's **⋮** takes it off every one in the lot. Editing a
copy yourself leaves the chip on — confirming is a separate, deliberate step — and the chip changes
nothing else: the copies count, arrive and close with the lot like any other.

### Expenses

Most orders have no expenses, so the card is not shown until there is one. The header's **⋮ → Add
expense** asks for a label and a price; once a purchase has an expense, an **Expenses** card right
under the values bar lists its non-inventory lines, each with its label and price in the purchase's
currency, and goes away again when the last one is deleted. Each line's **⋮** menu lets you **Edit
expense** or **Delete expense**. An expense takes its share of
the order's shipping by price, exactly as a lot does, so adding one lowers the shipping share of every
open lot — a closed lot's copies keep the cost they were closed with. An opening balance has no
expenses: nothing was paid for it.

### Packing supplies

Envelopes, transport cards and the rest of what goes into a parcel are bought like anything else, so
they are recorded on the purchase they were bought on — alone, or on the same order as stamps. Name
your supplies once under **Settings → Packing supplies**
([Packing supplies](collections.md#packing-supplies)); the header's **⋮** then offers **Add packing
supplies** (it appears once at least one supply is defined). Like the Expenses card, the **Packing
supplies** card under the values bar is shown only while the order has a supply line.

**Add packing supplies** asks for the **supply**, the **quantity** (a box of 100 envelopes is 100) and the
**price** of the line in the order's currency; each line's **⋮** menu lets you **Edit line** or
**Delete line**. Like an expense, a supply line takes its share of the order's **shipping** by price,
so it does not make the stamps dearer. Each line shows its **unit cost** — the price plus that share,
divided by the quantity — to the hundredth of a cent; hover it to see the sum.

Every line is a **batch** in its supply's stock. Supplies are used **oldest batch first** (FIFO),
each unit at the cost of its own batch, so what is on hand is valued at what the newest boxes cost.
They leave stock when a sale's parcel uses them ([Packing supplies on a sale](sales.md#packing-supplies)),
or when you take them for something else ([Using supplies outside sales](#using-supplies-outside-sales)),
and a new batch first covers any sale that used more than you had. Lowering a batch below what was
taken from it, or deleting it, gives those units back to the sales and uses that took them, which take
them from the supply's other batches where there are any — so their cost may change, and if none are
left they wait for the next purchase.

**On an opening balance** these lines bring in the supplies already on your shelf: the line's **Value**
is what the batch is worth, and it is required — a batch without a cost would leave every parcel
packed from it without one. The opening balance's own *opening value* stays the value of its lots;
the supplies are counted on the card and on the Packing supplies screen.

### Postage stamps on a purchase

Stamps you frank letters with are bought on a purchase too, often for less than they pay. **⋮ → Add postage
stamps** takes one kind at a time: the **stamp**, **how many** and the **price** you paid for all of
them. The price is filled in as how many × what one pays; type another if you paid something else, and it stays. Clear
the field to have it worked out again. For a stamp in another currency than the purchase you type the price yourself.
**Enter** in any field saves. For another kind, open the window again.
**Another printed value…** and **Another without a printed value…** add one you did not have yet. The **Postage
stamps** card under the values bar is shown only while the order has such a line. It says how many you bought, how many
are left or on letters, and what they cost, and each line's **⋮** edits or deletes it. These are postage, not stamps of your collection: those are lots.

The stamps go straight to the ones you have on hand ([Postage stamps](#postage-stamps)). Like a packing supply, a line
takes its share of the order's **shipping** by price, and shows what **one stamp cost** with it. A sale is then
charged what its stamps cost you, not what is printed on them ([Franking the letter](sales.md#franking-the-letter)).
Correct the price or the shipping later, and those sales follow.

- **Already counted.** If you entered the stamps with **+ Add stamps** before you got to the purchase, tick
  this, or they are counted twice. The line then gives its price to stamps you already have, up to as many as you have
  without a purchase, and only the rest is added.
- **Stamps on letters stay there.** A line cannot be lowered below what letters have used from it, and neither the
  line nor its purchase can be deleted while a letter has its stamps. The message says how many, and for a
  purchase on which sales.
- **On an opening balance** a line says what the stamps you had at the start are worth, and the **Value** is required.

**Postage stamps you entered as packing supplies** stay packing supplies; the app does not move them by itself. To
move them:

1. On the purchase, delete the line under **Packing supplies**.
2. On the same purchase, **⋮ → Add postage stamps**, for the same number and price. The order's total is then what it
   was.
3. If nothing else uses the supply, delete it in **Settings → Packing supplies**.

If a sale already used some of that supply, its cost is on the sale beside the postage. Take the supply off the sale
first.

#### The Packing supplies screen

**Selling → Packing supplies** has three tabs: **Packing supplies**, which it opens on,
[**Postage stamps**](#postage-stamps) and [**Register**](#the-register).

**Packing supplies** is one row per supply, by name, with the quantity **on hand** and its **value** at FIFO
cost in your base currency — *C6 envelope · 499*, *C5 envelope · 503* — and **Use…**. The total of
all supplies on hand heads the screen. A supply never bought says so in its row. A batch bought in
another currency with **no recorded exchange rate** has no base-currency cost; its supply then states
no value (—) rather than a sum that leaves it out. When sales have used more of a supply than you had,
the **Owed** column says how many units they are waiting for — a purchase of it covers them. Above
the rows, a **name filter** and **On hand only** narrow the list; both are remembered and kept in the
address.

**Click a row** to open that supply's detail: its **batches**, oldest first — the intake document
each came from (a link back to it), its date, how many it brought in and how many are left, what the
batch cost in its own currency, and the unit cost and remaining value in your base currency — and
under them, **Used**: everything that took the supply, newest first, each sale that packed with it (a
link to the sale, with its buyer) and each use outside sales with its note, with the date, the units
and what they cost at their batches' unit costs. The detail says why a value is missing or units are
owed, and has its own **Use…**.

#### The register

**Register** lists every movement of every supply in one place, newest first: each **Bought** row (a
supply line of a purchase order or opening balance, + units), each **Used on a sale** and each **Used
outside sales** (− units). Postage stamps you bought are here too, as **Postage stamps bought**. A row gives the date, the type, the supply, the units, the unit cost and
the cost in your base currency, and the document — the purchase (*#135 NOWANO*) or the sale, as a
link, or the note of a use outside sales, which keeps its **⋮** for correcting or deleting it.

- **Filters**: one or more **supplies** or postage stamps, one or more **types**, a **From**/**To** date span, and a
  **search** over documents, suppliers, buyers and notes. They are remembered and kept in the
  address; while any narrows the register a band says so, with **Clear filters**.
- **Narrowed to one supply**, a **Stock after** column shows the stock after each row, so the
  on-hand figure can be traced. Units a sale used that were not in stock take it below zero — that is
  what the supply owes until a purchase covers it. A postage stamp has no such column: the register lists
  what you bought, not the stamps you stuck on letters (each sale's *Franking* card shows those) nor the ones
  you added without a purchase (**⋮ → Where they came from** on the *Postage stamps* tab).
- **Totals** of what is shown head the table: how many movements, units in and their cost, units out
  and their cost. **By month** groups the rows, each month with its own totals — narrow to *Used
  outside sales* for what those uses cost each month.

#### Using supplies outside sales

Supplies do not only go into parcels — transport cards also hold stamps in your own storage. To keep
the stock true, take those out with **Use…** on the supply's row of the Packing supplies screen (or in
its detail): the **quantity**, the **date** (today unless you change it) and an optional **note** such
as *storage*. They leave stock **oldest batch first**, exactly as a sale's do, and the use appears
under the supply's **Used** and in the register with its cost. Its **⋮** menu — in either place — lets
you **Edit use** or **Delete use**; fewer units, or deleting it, returns them to the batches they came
from.

- **You cannot use more than is on hand** — the same rule as a sale's packing supplies added by hand
  ([Packing supplies](sales.md#packing-supplies)) — so the dialog refuses and says how many there
  are. *Use…* is greyed out on a supply with nothing on hand.
- **The cost is charged to no sale and no copy.** It is a cost of its own: narrow the **register** to
  *Used outside sales* and switch on **By month** for what those uses cost each month, with how many
  uses and units. It does not appear on the Profit and loss screen.
- **A batch lowered or deleted later can leave a use short**, as it can a sale: the use is marked
  *incomplete* and the supply says how many units are missing, until a purchase covers them. You can
  still correct its note, date or a lower quantity, or delete it.

#### Postage stamps

The **Postage stamps** tab holds the stamps you frank letters with: each value, how many you have, and what they
are worth together. These are postage, and have nothing to do with the stamps of your collection. A sale's
[Franking](sales.md#franking-the-letter) card suggests from them, and takes them when you stick them on.

**There are two ways to add stamps.** [On the purchase](#postage-stamps-on-a-purchase) you bought them on, with what
you paid: a sale is then charged that. Or here, with **+ Add stamps**, when you do not want to look for a purchase: a
sale is charged what the stamps pay.

**+ Add stamps** opens on **Printed value**: a value and how many, several at once. A value you already have is
added to. **Without a printed value** is for a stamp that says a letter or a word instead, such as Poland's *A* or
Britain's *1st*. Say what is on it and what it is **worth**: an amount, or as much as one of your
[carrier services](collections.md#carriers) costs, and then it follows that service when the rate changes. **Also
suggest it on letters abroad** is off until you tick it, since the rules differ from country to country.

Enter only stamps that still pay postage. Old ones may not: in Poland, for example, those in old złoty and nearly
all of 1995 to 1997 were withdrawn. Your post office publishes the list
([Poland's](https://www.poczta-polska.pl/wp-content/uploads/2026/05/znaczki-wycofane-z-obiegu.pdf), in Polish).

**Worth** is what the stamps on hand pay, and **Cost** what you paid for them, those without a purchase at what they
pay. **⋮ → Where they came from** lists the purchases and the days they were added on, how many are on letters and
how many are left. Letters take **the oldest first**. A stamp bought in another currency with no exchange rate has no
cost, and the list says so rather than leaving it out of a sum.

The **⋮** menu also corrects a **count**, edits a stamp without a printed value, and deletes one that is on no letter
and no purchase. A lower count takes the stamps without a purchase first, then the oldest bought. A stamp that ran out
stays listed at 0, ready for the next time you buy it.

**What to buy.** The list also says how many of each stamp you **used in 12 weeks**, how long those on hand **last**
at that pace, and how many to **buy to last 8 weeks**.

You are told to buy a stamp only when your others cannot stand in for it. The app takes the letters it expects in the
next 8 weeks, as many of each amount as you have been sending, and pays them one after another from what you have. Only
a letter that cannot be paid exactly with **at most 5 stamps** needs one bought, and then as few as will do. So a 4.00
that ran out is not on your shopping list while you have enough of 2.00 and 1.00. If you do not mind more stamps on an
envelope, or want fewer, change **Stamps on a letter, at most** above the list. It decides only what to buy; what a
sale's Franking card suggests stays the same.

When such a letter is expected within 4 weeks, the stamp it needs is marked **running low**, here and on the
[Dashboard](dashboard.md#sales); choose another number of weeks above the list. The line under the list says which
letters all this comes from: the sales you sent by a service that takes stamps, by what was due.

You need not have recorded the stamps of every letter. One with nothing recorded is **not known**, never taken for a
letter without stamps. It counts like your other letters of the same amount, and where there are none, like the
letter the app would suggest if you had enough of every stamp. So the warning works from the first day.

**Past letters** makes it more exact. It lists the letters you sent without recording their stamps, latest first:

- click the stamps that were on the letter, and press **Enter** for the next one;
- **=** puts on the same stamps as on the letter before;
- **D** is **Don't remember**: the letter is not asked about again, and goes on counting like the others;
- **+ other value** is for a stamp you no longer have and never entered. It joins your list at 0.

Each letter is saved as you leave it, and **undo** takes it back, here or later on the sale's Franking card. Nothing
leaves your stock, and your sales stay as they are, unless you tick **Also set each sale's postage to the stamps
entered**.

**What the order cost.** (An opening balance opens with its opening value instead — see
[The values bar on an opening balance](#the-values-bar-on-an-opening-balance).) The values bar at
the top of the page opens with the **order total** —
what the whole parcel cost you: every lot, every expense, every packing-supply line, every
line of postage stamps and the shipping, added up. It is stated
in the order's own transaction currency (what you actually paid, and what a receipt would show)
and, next to it, in your **base currency** at the rate frozen on the order — the only figure you can
compare with anything else in the app. When the order is already in your base currency there is one
figure and no `≈` beside it. When it is in another currency and **no rate has been recorded**, the
row says so instead of guessing: the total in the order's own currency is still exact, and there is
simply no base-currency answer to give.

The order total is drawn **larger than anything else on the bar**, because it is the one figure you
should be able to read without reading anything else.

Open the bar with **More** and the total splits into **Price** and **Shipping**, each with the same
base-currency equivalent. They are **indented under the total**, behind a rule, because they are its
breakdown rather than two further totals: they add up to the figure above them. *Price* covers every
priced line of the order, so it includes any non-inventory **expenses**, **packing-supply
lines** and **postage stamps**, and the row says how many there are when there are some.

Each lot's own bar answers the same question for that lot: its **lot total** is its price plus its
share of the order's shipping — the pool that gets split across its copies when you close it. The
shipping row names the whole charge the share came out of, because a lot did not incur postage of
its own: the order's shipping is spread across all its lines by price.

**What fraction of catalogue you paid.** Beside the total, the same row says what it came to as a
share of the copies' catalog value — *23% of catalog* — on the order's bar and on each lot's. Both
sides are in your base currency, so an order paid in another currency is compared at the rate
frozen on it, and a lot with no such rate has no percentage. It is rounded to a whole percent, and a
cost too small to reach one reads `<1%` rather than `0%`.

- **A lot's** percentage is its cost against its copies' catalog value. Once it is closed that is the
  cost frozen onto its copies; while it is open it is the live estimate, marked as one — `~25% of
  catalog`, in muted italic — because closing it is what fixes the figure.
- **An open lot with copies still unpriced** says *at most 40% of catalog (3 unpriced)*: the lot's
  whole cost against only the copies that have a price is an upper bound, and pricing the rest can
  only bring it down.
- **The order's** percentage adds up its lots' figures, the *at most* ones included. While any lot
  behind it is only an *at most*, the order's is one too — *at most 35% of catalog (12 unpriced)*,
  counting the unpriced copies across the whole order — so an order you are still sorting has a
  figure from the first copy you price. Once every copy is priced it is an ordinary percentage; while
  any lot behind it is open, it is an estimate. A lot with no figure at all — no copy with a catalog
  value, or no rate to your base currency — is left out, and the percentage then says how many copies
  it is over (*over 812 of 1227 copies*). Non-inventory expenses are not part of it: they are not what
  the copies cost.
- **With no catalog value at all** there is no percentage — never `0%`.
- A copy that **never arrived** is out of the figure; its share of the cost went to the others.

Hover the percentage for the two amounts behind it, and on an *at most* how many copies are unpriced.

**How many copies it holds.** Last on the same row, the order's bar says how many copies the document
holds across all its lots — *70.84 PLN · ~94% of catalog · 37 copies* — so the size of the parcel is
there with the bar folded and when it is pinned above the lots. It is counted exactly as the
**copies** figure on the [Intake documents list](#the-intake-documents-list) is, so the two always
agree: every copy filed on the document, whatever has happened to it since; a piece with several
stamps counts once; scan tiles not yet identified are not counted. Each lot's own bar leaves it out,
since the lot's row already says how many copies it has.

**A copy's own percentage appears only where it differs from its lot's.** A lot's cost is split
across its copies by their catalog value, so every copy costs the same share of its catalogue as the
lot as a whole — repeating that figure on every row would say nothing. A copy's cost chip adds its
own percentage (*cost 5.00 EUR · 50% of catalog*) only on a closed lot, where its catalog value has
changed since the lot was closed.

**Catalog value vs. cost.** Under those rows, ruled off and labelled, the same bar shows the
**catalog value / purchase cost** figures the [inventory holdings summary](inventory.md) does — the summed catalog value (in
your base currency, using each copy's default display condition) next to what was actually paid, so
you can compare paid-against-catalog at a glance. Both call out copies that don't fully count:
*unpriced* copies (no catalog price for their condition) and *estimated* or *pending* cost (a copy
whose lot is still open, so its cost-basis is not frozen yet — see below). Note that **Purchase cost** is not the order
total: it is the part of the order's money that has been frozen onto individual copies so far. The
order-level bar totals every copy across all lots; each lot's bar totals just that lot.

**The figures are grouped by what kind of thing they are.** What the order **cost** leads — the
total, with price and shipping indented under it. Under a rule, *What it's worth* holds the catalog
and market value; under another, *Cost accounted to copies* holds the purchase cost and the
write-off; and where anything has sold, *What it has returned* holds the sale figures. Each figure
still carries its own currency code, so grouping never leaves you guessing which currency a figure
is stated in — the order is in its transaction currency with a base-currency approximation beside
it, while the valuations are in your base currency outright.

**While lots are still open, the cost figures use the estimated costs.** A copy on an open lot has
no frozen cost yet, but it does have an estimate — its share of the lot's cost by catalog value, the
figure its own page shows — and on this screen **Purchase cost**, **Net return** and **On sold**
count it at that estimate, so you can judge a purchase before its lots close. A figure that includes
an estimate is marked as one, as an estimated cost is everywhere else — `~` and in italics, muted unless it is a gain or a loss —
and says how many copies are estimated: *851 estimated · 0 costed*, or *against ~1,240.00 PLN spent
on all 851 copies, 851 estimated*. Hover it for the explanation. When the lots close, the figures
switch to the actual costs on their own. The same holds on each lot's bar. The [Copies](inventory.md)
list's own bar does not do this: its purchase cost still counts such copies as pending.

**A figure with nothing behind it says so instead of showing `0.00`** — see
[the holdings summary](inventory.md#copy-value-and-holdings-total) for the rule, which is the same
one here. On a parcel that has just arrived, no auction results are recorded, so there is no market
value, and that line reads *not worked out yet*, which is what it means, rather than stating that
the parcel is worth nothing. A cost figure reads *not worked out yet* only when **no** copy behind it
has either a cost or an estimate — a copy on an open lot with no catalog value, say, or one whose
purchase has no exchange rate — and the note beside it says how many: *0 costed · 12 pending, no
estimate*. Where only some copies lack one, the figure is stated over the rest and the note counts
the ones left out.

Both bars are **collapsed to their total line by default**, with a **More** button for the rest —
the same shape the [Offers](offers.md) summary has. The order's bar and the lot bars **remember
their own choice separately**: opening the order's detail does not open every lot's, and every lot
bar on the page shares one setting, because "do I want lot detail today" is the question being
answered rather than "do I want it for lot 3".

**The header and the order's bar stay in view.** Once you scroll past them into the lots, the
order's header — who it is from, its status and its buttons — and its values bar are shown again,
pinned at the top of the window, so a figure can be checked without scrolling back up. Pinned, the
bar is always **collapsed to its total line**, whatever you chose for it at the top of the page;
**More** still opens it there, and it closes again the next time it pins. The pinned area never
takes more than a quarter of the window — an opened bar scrolls inside it instead — and nothing on
the page moves when it appears or goes. The selection bars and the lot and issue headers pin
**below** it. An opening balance behaves the same way.

**Spent vs. realized.** Once a copy in view has been **sold** ([Sales](sales.md)), three more rows
appear on that same bar — under a rule, because the rows above are what these copies are *worth* and
the rows below what they have *made*. Both levels answer it for their own copies: the order-level
bar for the whole parcel, each lot's bar for that lot alone.

- **Realized** — the sale proceeds of the sold copies, *net*: after the platform's commission, plus
  what the buyer paid towards postage, minus what the shipping actually cost you, all in your base
  currency. Beside it, how many copies in scope have sold — *3 of 10 copies sold*.
- **Net return** — realized minus everything spent on those copies, with a percentage. The spend is
  named on the row, since it is the purchase cost *and* any write-offs together: money spent on a
  copy you have since lost was still spent. (Copies that never arrived are left out of every figure
  here — they cost nothing and can never sell.) This is the *has this parcel paid for itself yet*
  figure, so it stays negative until enough has sold.
- **On sold** — realized minus what those *sold* copies cost, with a percentage. The other question:
  how the sales themselves went, regardless of how much is still unsold. Both are shown because
  neither answers the other.

**Net return** and **On sold** are coloured by which way they went: **green** for a gain, **red** for
a loss, and neither at zero — their percentages too. An estimated one keeps its colour as well as its
`~` and italics, so an estimated loss still reads as a loss.

On an [opening balance](#opening-balances) the same rows are measured against the **opening value**
instead, and the rows say *opening value* where a purchase's say *spent* — nothing was bought.

The figures are live, not final: they move as more sells. Where a sale's copies came from several
different purchases — or from two different lots of one purchase — each copy's share of that sale is
worked out from its catalog price, the same split the sale itself uses. If a copy on such a shared
sale has no catalog price, its share cannot be worked out at all: it is still counted as sold, and
the bar says so (*1 not attributable here*) rather than quietly counting it as nothing.

### Card scans

Instead of photographing each stamp as you identify it, you can **scan a whole stockbook card
at once** and cut the scan into per-stamp **tiles**. Each stamp is then handled physically once
— laid out and scanned — and everything after that happens on screen.

Open an order and use **Add card scans** in its **Card scans** section, above the lots. You can
choose **several files at once**, or drop them onto the section — see
[Adding several scans at once](#adding-several-scans-at-once).

The section lists its card scans **oldest first**, in the order you added them — the way a stack of
cards is scanned and then worked through — so the card you added last is at the bottom. **Add card
scans** is offered there too, under the last scan, and does exactly what the one at the top does.
While the scans you add upload and are prepared, their progress is in the
[panel of scans being added](#while-the-scan-is-uploading) in the corner of the window; each appears
in the section once it is ready to cut.

For stamps you **already own** — a shelf being catalogued, a gift, an inheritance — scan them on an
[opening balance](#opening-balances), which has the same section.

**A card belongs to the whole order, not to one of its lots.** That is what the section sits at the
order level for. A stockbook you bought as one lot is scanned onto one or two cards and reads exactly
as you would expect; but twenty single stamps won at one auction become twenty lots on one purchase,
and they still arrive in one envelope and still go onto one or two cards. So the batch numbers run
across the parcel — *Batch 1, 2, 3*, once each — and a tile from any card can become a copy on any of
the order's lots. Which lot a stamp belongs to is a question you answer when you identify it, which
is the first moment you can.

You can also give a card a **name** — see below.

**How large the tiles are** is yours to choose: **Tile size** in the **View ▾** menu on the section's
header line — **Small · Medium · Large** — sets it for every card on the screen, and this browser remembers it for
every order after. **Medium** is the default and is large enough to read a face value and tell two
close designs apart without hovering; **Small** shows a card of sixty pieces whole, and **Large** is
for small print. At every size the tiles wrap across the window — nothing scrolls sideways — every
frame in a row is the same size, each picture fitted whole and centred in its frame however tall or
wide the stamp is, and resting the pointer on a tile still shows it enlarged. The
unpaired backs below a card follow the same size. What sits on a tile's frame grows with it — the
condition mark, the tile number, the tick under the picture and the tick box — and stays on the frame,
so a larger tile never covers more of the stamp. Even at **Small** the condition mark is as large as
it is on a list row.

**Which side the tiles show** is **Show** in the same **View ▾** menu — **Fronts · Backs** — for every
card at once, and each card has the same switch on its own line for its tiles only (see *Looking at the
backs* under *Backs* below).

**Marks · All · Unmarked · Marked**, on the header line, narrows every card to the tiles **still to be marked**
or to the ones **already marked** — handy while you mark the exceptions on a card before **Mark all
unmarked…**. A tile counts as marked when it has a **condition**; a certificate, a fault or a tag alone
does not. Only tiles still to be identified (waiting or parked) show under either side — copies and
discarded tiles cannot be marked any more. Each side says how many tiles it would show, it works
together with the chips (*3 cuts not reviewed* and **Unmarked**, say), and it is remembered with the
rest of the section. When the last unmarked tile gets its mark, the strip goes back to **All** by
itself.

**A card's own line** keeps what you use on every card — **Show**, **Mark all unmarked…** and, before
the card is cut or has its back, the next step (**Review the front cut**, **Add back scan**). The rest
is in two menus: **Back scan ▾** (how the backs were scanned, **Replace back scan…**, **Remove back
scan**) once there is a back, and **⋮** (**Re-cut…**, **Delete batch**).

#### Two kinds of card

A scan is one of two things, and the app finds the stamps a different way on each:

- a **stockbook card** — black, with the stamps laid straight onto it;
- an **album page** — a light page, with a black hawid mount glued to it and the stamp inside the
  mount.

The kind is **read off the scan when you upload it** — a black border is a card and a light one is a
page — and it is shown on the batch's own line, as *Stockbook card* or *Album page*. If it is wrong,
press it: the card is cut again, from the scan already stored. **Nothing has to be scanned a second
time.** The tiles already cut are thrown away first, exactly as a re-cut throws them away, since
they were found the other way round — so the warning about discarded tiles applies here too.

Getting the kind wrong is visible rather than subtle: an album page cut as a stockbook card comes
out as thirteen black mounts with a margin of page around each, and that is the moment to press the
chip.

#### Laying out a stockbook card

Lay the stamps on a **black** stockbook card and scan the whole card square-on. The app finds the
pieces on the card by separating them from that black background, so the layout is what decides how
much correcting is left to do. Two things about it matter:

- **Leave about one perforation tooth of gap between stamps.** Where two stamps abut teeth into
  teeth, the seam is white paper against white paper: there is nothing there to find, so the two
  will come out as one box and you will have to split them by hand. This is the single biggest
  difference between a card that cuts cleanly and one that does not, and no amount of tuning can
  cross it — it is the one thing the detection cannot be made to see. A tooth of gap is enough; the
  stamps do not have to be spread out.
- **Anything joined stays joined.** A se-tenant pair, a block, a strip: it is one piece, so it is
  one box, one tile and — once identified — **one copy with a format**, never several singles.
  That is correct, not a limitation to work around.

Scan at a decent resolution: the scan is cut **before** anything is downscaled, so a card scanned
at 600 dpi gives each stamp its own full-size image rather than a soft fragment of a shrunken
sheet.

The card itself can stay as it is — a black card with the creases and weave of one that has been
used is what the detection was fitted on. What it does need is an **even** black: a shadow falling
across one half of the card, or a lamp on one side of it, is the case most likely to confuse it.

#### Scanning an album page

Scan the page as it is, mounts and all. There is nothing to lay out — the page was made up long ago
— and there is nothing to take out of its mount either, which is the point of the whole thing.

What you get is the **stamp**: the box is the whole stamp out to the mount's inner edge, with its
perforated white selvedge inside it, and neither the mount nor the page around it. The page's own
printing is not a stamp — the numbers under the mounts, and a heading or a caption if the page
carries one — so nothing printed is offered as a tile.

The page's **backs** work the same way. Turn each stamp over inside its mount, scan the page again
as the back scan, and the pieces pair up by position exactly as a turned-over stockbook card does.

Two things to know:

- **Two stamps in one mount come out as two boxes** — each is its own piece of paper. A joined pair
  in one mount is one box, exactly as it is on a stockbook card, and that is right: a pair is one
  copy with a format.
- **A stamp with no mount round it** — hinged, or laid straight on the page — is not what this is
  looking for. The page kind finds a mount and then finds what is inside it, so a bare stamp on the
  page may come out as nothing or as a box that is not the shape you wanted. Draw that one by hand.

#### While the scan is uploading

A 1200 dpi card is a large file — 100 to 200 MB is ordinary — so adding one goes in **two stages
that mean different things**. Both are shown in the **panel of scans being added**, which floats in
the bottom right corner of the window, over the page, on **every screen** — the order's page or any
other — for as long as something is on its way. Each file has a row there: its name, the order it
belongs to (a link back to it), where it is, and the bar while it uploads.

- **Uploading…**, with a bar, a percentage, the speed and the time left on the file's row. You can move
  around the app while it uploads; **keep the browser tab open** — closing or reloading it stops the upload, and the browser asks first.
- **Preparing the scan…**, on the same row. The bytes are all in; what is happening now is the app opening a very large image and making the working copy the
  cut editor draws. On a big card that can take a few minutes, so it happens **in the background**:
  from the moment the row says so **the scan is safe**, and you can go anywhere in the app, reload
  the page, or add the next card straight away — the panel still shows it.

The app takes the scans in the order they finished uploading, **one at a time**, or several at once where it
runs with [several workers](../../README.md#more-than-one-worker). A card that has to wait says **Waiting its
turn to be prepared** — with how many scans are ahead of it — until its turn comes. The app may be a little
slower while a large scan is being prepared.

**Cards are numbered in the order you chose their files**, also when a later one is ready first. A scan that
does not become a card, because you discarded it or it could not be read, can leave its number unused.

When a scan is ready, it **leaves the panel** and appears in the **Card scans** section as a batch:

- if you are still on the order's page, the **cut editor opens on it**, as it always has — and when
  several scans become ready while you are cutting one, committing that cut **opens the next**, so a
  batch is cut card after card while the rest are still uploading. Closing the editor without
  committing stops that: the cards ready by then wait for you;
- if you are not, the card waits for you as a batch with **Review the front cut** (or **Review the
  back cut**). The [notification bell](action-items.md) does not mention it — with a sitting's worth
  of scans it would fill up with cards that only need cutting here.

If a scan **could not be prepared**, it leaves the panel too: its card in the **Card scans** section
says so in red, with the reason. **Try again** prepares
it once more from what was already uploaded — nothing is sent again — and **Discard** throws it away.
A scan you leave like that is cleaned up after a while, the same way an upload that never finished
is, and until then the notification bell lists it under **Card scan could not be prepared**.

**A scan that looks like one you have already uploaded is held, never refused.** Before a new front
scan becomes a card, the app compares a small fingerprint of the picture with the front scans already
in the collection — on any order, and with those being prepared at the same moment. If it looks like one of
them (the same file sent twice, or the
same card on another order), its card in the **Card scans** section says **Looks like a scan already
uploaded** and names where that one went — *Looks like batch 3 of Order #12, uploaded 12 Dec 2026*,
with **Open it** to go and look. **Upload anyway** turns it into a card after all, from what was
already uploaded, and **Discard** throws it away. Until you choose, the notification bell lists it
under **Card scan looks like one already uploaded**, and a back sent with it waits. Back scans are
not compared: a back joins a card that is already there. Nothing is sent anywhere for this — the
fingerprint is computed by the app itself.

The scan is sent in pieces, which is what makes a card this size possible at all — most self-hosted
setups sit behind something that refuses a single upload that large, or gives up on one request that
takes minutes. It also means a hiccup costs you a piece and not the whole card: a dropped request is
retried on its own. If the connection gives up entirely, the file's row in the panel says **Upload
failed** with the reason: **Try again** carries on from the last piece the app took, and **Discard** gives up on it.

#### Adding several scans at once

A sitting at the scanner makes many cards. Choose **all of their files at once** in **Add card
scans** — or drag them from your desktop onto the **Card scans** section — and leave them to it:

- **Each file becomes a card of its own**, a front, numbered in the order you chose them.
- **Three upload at the same time**, and the next begins as soon as one is in. Each is prepared as soon
  as it has arrived, so the first can be cut while others are still uploading. A small file may arrive
  before a large one chosen earlier; the cards are still numbered in the order you chose them.
- Each file has its own row in the panel of scans being added, saying where it is: **Waiting to
  upload**, **Uploading…** with its percentage, its speed and the time left (*42% · 3.2 MB/s · 15 s
  left*), then **Waiting its turn to be prepared**, **Preparing
  the scan…** — and then it leaves the panel and is the batch itself in the **Card scans** section,
  ready to cut. The section shows no upload cards.
- **All of them together** have a line of their own under the panel's heading, with the same three: how
  much of the batch is in, how fast it goes and how long it will still take. The speed is that of the last
  ten seconds, so both follow your connection.
- **What is being worked on stays at the top of the panel**: the files uploading and the scan being
  prepared, then files that failed or were not accepted, then those waiting to upload. A scan that is
  uploaded and only waits its turn to be prepared moves to the bottom. This is only how the panel
  lists them; your cards keep the order you chose the files in.
- **The panel folds to its heading** — *Uploading, 2 of 12 done · Preparing 1* — and the line for the
  whole batch. Folded
  once, it stays folded: the next batch, after a reload and on another screen it appears folded until
  you unfold it, and unfolded the other way round. It **closes by itself** when nothing is left in
  progress.
- A file the app does not take — not a JPEG, PNG or WebP, or over 200 MB — says **Not accepted** with
  the reason on its row in the panel, and the others go ahead. **Dismiss** clears it.
- A file that fails can be tried again on its own, without touching the others.

You can **move around the app** while a batch runs. **Closing or reloading the tab stops it**; the
browser asks first while something is still to upload. The files it had not finished are not kept —
not even the half-sent one — and the next time you open the order, each says in the **Card scans**
section **Not uploaded — the page was closed before it was sent**, so you know which to choose again. **Dismiss** clears the
note.

#### Fronts and backs together

If you scan cards **front, back, front, back**, with or without some scanned on the front only, you can
add the whole sitting in one go. Set **The files are**, under the **▾** beside **Add card scans**, to
**Fronts and backs** (it stays that way until you set it back to **Fronts only**), then choose the files
or drop them on the section.

Before anything uploads, a list shows **the cards**. The files are **sorted by name** (*scan 2* comes
before *scan 10*), and the app **recognises which scans are fronts and which are backs**: a back is
nearly plain paper, a front is printed. Each front is put with the back that follows it, and a front
with no back after it has **No back** ticked already. This is worked out on your computer; nothing is
sent anywhere. Large scans take about a second each, and the cards appear as they are read.

Cards that need a look are **outlined and marked**, and **N to check** above the list goes to the first
of them:

- **Front or back?** The app is not sure of a scan, which then says *not sure* above its picture. It is
  placed by the file order meanwhile. This happens on a card with one or two pale or odd pieces, on a
  letter written on both sides, or where the card is as light as the stamps' paper.
- **Scanned the other way round?** The back of this card came before its front, unlike the other cards.
  A whole stack scanned back first is paired without a mark, and the line above the cards says so.
- **No front.** A back with no front before it, for example two backs in a row. The cards cannot be added
  until you press **This is a front** or remove it.

The **✓** in a mark says the card is right and takes the mark off. To correct a card, marked or not:

- **No back** on a front says that card has no back scan; the scan that stood there becomes a card of its
  own. Unticking it gives the front the next scan as its back.
- **Swap** exchanges a card's front and back.
- **Remove card** takes the card — its front and its back — off the list; it is not uploaded.
- The **×** on a picture (rest the pointer on it) takes just that one file off the list, for a stray
  scan.

A correction leaves the recognised cards around it as they were. **The picture side of a postcard** is
printed all over, so it is usually taken for a front: untick **No back** on the card before it.

The list fills most of the window and keeps its size: the cards scroll inside it, while the
explanation, **How the backs are scanned** and the buttons stay in place. Each card is a tile with its
**front and back side by side, as large pictures**, the file names small underneath, so a wrong pair
or a missing back shows at a glance. **Click a picture** to see that card's
front and back enlarged together; the arrow keys step to the next or previous card and Esc closes.
**Backs are shown turned the way
they will sit on the card**, as **How the backs are scanned** says — a card turned top to bottom shows
its backs upside down from the scan — and changing that answer turns them at once. **No back** and
**Swap** move the pictures with the files. The pictures are made on your computer, before anything
uploads; a scan your browser cannot show keeps a plain *No preview* frame, and the list works the same.

**How the backs are scanned** is one answer for every card in the list (see *Backs* below), and the app
**works it out from the scans**: it compares where the stamps lie on the fronts and on the backs, and how
large they are. The word beside the field says what came of it:

- **recognised** — the answer is set for you.
- **Not recognised** — the stamps lie so that more than one way fits, so the collection's last answer is
  kept, as **Add back scan** keeps it. Check it before you add the cards. This happens with even rows of
  equal stamps, a single row or a single piece on every card, stamps on a light card, and cards that were
  not all scanned the same way.

One card with uneven rows is enough for the whole stack. You can always choose another answer; yours then
stays, whatever you correct in the list. **Add N cards** sends them: each front with
its back right behind it, one card per front, numbered in the order of the list and named as fronts
chosen together are. In the panel of scans being added a back is *Back of a new card* until its
front has become a card. Each card is cut as usual — the front first, then its back, which the editor
opens on next; a back is never cut before its front. If a front cannot be prepared, its back says so;
**Try again** on the front, then on the back.

Otherwise back scans are added one at a time, from the batch's own **Add back scan**.

#### Committing detected cuts without the editor

On a well-laid stockbook card the boxes the app finds are usually right, and confirming each one
in the cut editor is one more press per card, front and back. Tick **Commit detected cuts**, under
the **▾** beside **Add card scans**, to skip it:

- **Every scan you add is cut from the boxes found on it** as soon as it is ready, with no editor —
  fronts and backs alike. The panel of scans being added says **Preparing the scan…** until the card
  is cut.
- **Backs pair with their fronts as usual.** When the back holds a different number of pieces from
  the front, every back goes to the unpaired strip to be dragged onto its tile, and the batch line
  says how many backs are unpaired.
- **A scan with nothing found on it is not cut**: it waits in the **Card scans** section with
  **Review the front cut**, exactly as without the switch. So does a back whose front is not cut yet.
- The switch is **remembered for the collection**. Each scan keeps the setting it was added with, so
  turning the switch off does not change scans already on their way.

A card cut this way is marked **Cut not reviewed** on its batch line, and the **N cuts not reviewed**
chip on the section's header shows only those cards. The two answers sit inside the mark itself, as an
eye and a tick (their names are in the tooltip). On each of these cards:

- **Review the cut** (the eye) opens the cut editor on the boxes that were committed. Nothing changes until
  you commit: **Cancel** leaves the card as it was. Committing re-cuts the card with the usual
  rules — the tiles that became copies stay as they are, and the editor then opens on the back with
  the boxes it had. If the card holds parked or discarded tiles, you are asked first, as **Re-cut**
  asks.
- **The cut is fine** (the tick), on the batch line or in the editor, takes the mark off and keeps the tiles
  exactly as they are.
- **Re-cut**, in the card's **⋮** menu, takes the mark off too: the card is then cut by hand.

Marking, identifying and everything after cutting work on these tiles as on any others.

#### Naming a card

Under the **▾** beside **Add card scans** there is an optional **Name of the next card**: type one and it rides with the card you are
adding. Leave it blank and the card takes **the name of the file you upload**, without its extension
— *Klaser Polska 1.jpg* becomes *Klaser Polska 1* — since that is usually the naming you already did
at the scanner. (A file name too long to fit leaves the card unnamed rather than failing the upload.)
Several files at once each take their own file's name the same way; a name you typed is **numbered**
across them instead — *Klaser Polska 1*, *Klaser Polska 2*, … in the order you chose them.

With more than one [scanning profile](collections.md#scanning-profiles), a choice of **Scanner**
sits under it too, set to the collection's default: the scans you add — fronts and backs — are
recorded as scanned with it, and the measuring tool opens on it for their pieces. It stays as you left
it for the rest of your visit, since an evening's cards usually come off one scanner. With a single
profile nothing is asked.
You can also name a card at any time afterwards — click the name (or *Name this card*) on the
batch's own line — which is usually when you want to, since a card often turns out to need naming
only once a parcel has been left half worked for a week and the thumbnails are the only clue.

The **number stays**, and it stays first: it is assigned rather than chosen, and it is what makes a
batch findable. The name sits beside it — *Batch 3 · Klaser Polska 1* — so two cards you both called
*Polska* are still tellable apart. Clearing the field un-names the card.

The name shows wherever the batch is named, including the one line a worked-through batch collapses
to, which is where it earns its keep.

#### Cutting the scan

The scan opens in the **cut editor**, over the card itself, with **the stamps already boxed**. The
editor takes the whole browser window, less a narrow margin, and the card gets all of it below the
toolbar — so **Fit** shows the card as large as your screen allows, and a zoomed card shows as much
of itself as it can. That proposal is where a cut starts, not where it ends: look down the card, correct what is wrong, and
draw anything that was missed. On a card laid out with a tooth of gap between the stamps that is
usually a box or two.

On both kinds of card a box **ends where the paper does** — at the tips of the perforation teeth, or
at the edge of a slip, an envelope corner or a souvenir sheet — so a tile is the piece and nothing
around it: no strip of black card, and no mount.

Each box is drawn with a **thick outline: a bright line between two dark edges**, so it shows on a
black card, on a light album page and over a stamp of any colour. The outline sits **just outside the
box** — its inner edge is the cut, and everything inside it is exactly what the tile will hold, so a
missed perforation or a strip of card shows before you cut, not when you identify. It keeps the
same thickness at every zoom. A **selected** box has a thicker blue line and a blue tint. The outline
is only on screen: it is never part of a tile.

Two mistakes are worth looking for by name, because they are the ones the detection makes:

- **Two stamps in one box** — they were touching. Select the box and **Split** it.
- **One stamp in two boxes** — usually a stamp with an attached coupon or label, where the gap
  between the two halves is a real perforated separation. Select both and **Merge** them.

A slip of paper laid on the card, or the corner of an envelope a stamp is still on, is boxed like
anything else. That is deliberate: the piece of paper *is* the piece, and if it is not one, deleting
its box costs a click, whereas a stamp quietly dropped from a card that has already been broken up
is one nothing on screen would tell you about.

Every edit below works the same whether the box was proposed or drawn by hand:

- **Drag** on an empty part of the card to draw a box.
- **Click** a box to select it; **shift-click** to add to the selection; drag inside it to move it,
  or drag a corner or edge grip to resize it.
- **Delete** (or Backspace) removes the selected boxes — a shadow, a fibre, the card's own edge.
- **Merge** turns two or more selected boxes into the single rectangle holding them all, for a
  stamp that ended up halved.
- **Split ↔** and **Split ↕** cut one selected box into two: press the button, then click where
  the seam is. The guide line turns red where the cut would leave a sliver, and such a cut is
  refused rather than made.
- **Pick** boxes a stamp you point at. Press it, then click anywhere inside a stamp the proposal
  missed, and the box works outwards to that stamp's own edges — see below.

Each box carries the number it will be created with — the card's strips top to bottom, each strip
left to right. A tall stamp standing in a strip is numbered in its place in that strip, whatever its
height, and a block reaching across two strips counts with the one holding most of it. A card already
cut keeps its numbers; a re-cut numbers it afresh.
**Nothing is created until you press Cut**, so the whole review is free to be wrong. Cancel and
the scan is still stored, waiting to be cut.

**Clear all** empties the card if the proposal is more trouble than it is worth, and a scan the
detection could not read simply opens on an empty card — drawing every box by hand is always
available, and always works the same way.

##### Picking a stamp by clicking it

Correcting the proposal usually means one stamp, and you already know exactly where it is; what is
slow is saying where it *ends*, corner by corner, on a card of forty. **Pick** does that half for
you: press the button, click inside the stamp, and a second later the box is there.

It works on both kinds of scan. On a black card it finds the stamp against the card; on an album
page it finds the stamp inside its mount, out to the perforated selvedge and no further — the same
answer the automatic pass gives, asked at the one point you clicked.

Three things it deliberately will not do:

- **It will not guess.** If it cannot work out where the stamp ends it says so and adds nothing. A
  wrong box looks exactly like a right one and you would only find it much later, after the tile had
  been identified and the card broken up. Draw that one by hand.
- **It will not lay a second box over an existing one.** Clicking inside a box you already have
  selects it instead.
- **It will not separate two stamps it cannot see a gap between.** Click inside a pair that came out
  as one box and you get that same box back — the seam is not there to be found. **Split** is the
  answer to that one.

The tool stays armed until you press **Esc** or press the button again, so several missed stamps are
several clicks. Everything else about the box is ordinary: move it, resize it, delete it, merge or
split it, exactly as if you had drawn it yourself. **Drawing by hand never goes away** and is still
the thing that always works.

#### Looking closer

The cut is worth checking at a size where you can see it, because the mistake that matters most is
the quietest one: a box clipping a stamp's perforation by a few pixels. On a whole card at once that
is invisible.

- **Wheel** over the card zooms, towards wherever the pointer is — put it on the corner you are
  suspicious of and turn. `+` and `−` do the same from the toolbar or the keyboard.
- **Hold space and drag**, or drag with the **middle mouse button**, to move around while zoomed.
- **Fit** (`0`) puts the whole card back on screen. It is where the editor starts, and where a
  resized window returns to unless you have zoomed.
- **1:1** shows one screen pixel per pixel of the scan itself — the size a crop is actually taken
  at, and the honest answer to "is this box in the right place".

Drawing, moving, resizing, splitting and merging all work the same at any zoom, and zooming changes
nothing about the boxes themselves: they are stored against the scan, not against what is on screen.

Past 1:1 of the display copy the editor fetches the part of the card you are looking at from the
**full-resolution scan** — the percentage in the toolbar picks up a dot when it is showing that.
Otherwise zooming in would only magnify the display copy, which for a high-resolution scan is a
larger blur rather than more stamp. There is a short pause after you stop moving before the sharper
image arrives; the card stays on screen throughout.

#### Backs

Scan the card again with the stamps turned over, then use **Add back scan** on the batch and cut it
the same way — or add fronts and backs together (see *Fronts and backs together* above), when the
back joins its card by itself and is cut once its front is. Beside the button, say **how the backs
were made**:

- **Each stamp turned over in place** — every stamp turned where it lies, the card not lifted. Each
  back sits where its front did.
- **Whole card turned left to right** — the card (in a transparent sleeve, say) turned over like a
  page. The back of the top-left stamp is now top right.
- **Whole card turned top to bottom** — the card flipped over its top edge. The back of the top-left
  stamp is now bottom left, and every back lies upside down.

The choice offered is the one you made last in this collection, so if you always turn whole cards
over you set it once.

Backs are matched to fronts **by position**, not by order: each back goes to the front in the same
spot — or, for a whole card, in the mirrored spot — and the match has to agree both ways. The mirror
is taken about the **card**, not the edges of the scan, so a card laid off-centre on the glass, or
moved a little between the two scans, still pairs. Backs from a card turned **top to bottom** are
turned a half-turn so they stand the right way up beside their fronts; the scan itself is left as it
is.

The choice stays on the batch once the back is added, under the card's **Back scan ▾** menu, where
the current answer is ticked. **Changing it pairs the backs again** under the
new answer — a back you put on a tile **by hand** is kept where you put it, and so is any back on a
tile already identified or discarded. A copy made from the card that has no back picture yet takes
its back the way it would have at the cut (see *Adding the back after identifying* below). A message
says how many backs were paired, how many were left to pair by hand, and how many were kept.

**This only happens when the two sides hold the same number of boxes.** If they do not — *Front 12,
back 9* — nothing is paired automatically and every back lands in the **unpaired backs** strip below
the tiles, to be dragged onto the stamp it belongs to. That is deliberate: on a card where you
scanned backs for only some of the stamps, position matching goes on matching across the gaps and
puts most of the backs one stamp off, and a back on the wrong stamp is invisible afterwards. A
missing back is not.

The counts are also compared **in the cut editor**, before you commit, so a stray box or a missed
one can be fixed there rather than found out about afterwards. A mismatch usually means a stamp fell
out, two were drawn as one, or the wrong file was uploaded — or simply that you turned over only
some of the stamps.

Drag each unpaired back onto its tile. A back that found no front on a card that *did* pair by
position lands in the same strip and is placed the same way.

##### Looking at the backs

To check the backs — a watermark, a hinge, a thin spot, or that each back is on the right front —
switch the tiles over rather than opening them one by one. **Show** in the **View ▾** menu on the
section's header line, **Fronts · Backs**, turns every tile on every card. Each card has the same switch on its
own line, which turns only that card's tiles; it is greyed out on a card with no back scan.

- **The section switch sets every card.** A card you switched on its own stays as you left it until
  the section switch is used again.
- **A tile with no back keeps showing its front**, marked **no back** under the picture, so the grid
  keeps its shape and the missing back is easy to spot.
- **Backs are the right way round** — turned as the card's back was scanned, the same as when you
  open the tile.
- **Nothing else changes.** Ticks, marks, filters and the order of the tiles stay as they are.
  Opening a tile opens it on the side the grid shows.
- The choice is remembered in this browser for the order, with the rest of the section's view
  (whether it is open, its filter, which batches are folded), and starts on **Fronts**.

#### Adding the back after identifying

Forgot the back scan, and identified the stamps from the fronts alone? Add it to the batch as above,
whenever you notice. It is cut and paired exactly the same way — by position, and only when both
sides hold the same number of boxes — and a back whose front has **already become a copy** becomes
**that copy's back picture**, upright as any back is, just as if the scan had been there before you
identified the stamp.

- A copy that **already has a back picture** keeps it. The scan's back for that stamp goes to the
  unpaired backs strip instead, where you can leave it.
- A tile whose copy has since been **deleted** takes no back; its back goes to the strip too.

The message after the cut says how many backs went to copies already made, and how many were left
unpaired because the copy already had a back picture.

An unpaired back can also be **dragged onto a tile that has become a copy**, and becomes that copy's
back picture — but not onto a copy that already has one. Either way the back is the scan's: **Remove
back scan** and **Replace back scan…** take it off the copy again, and their confirmation names the
copy. **Unpair back** is still not offered on such a tile; change its pictures from the copy's own
screen.

#### Taking a back off a tile

If a back ends up on the wrong stamp — or you paired one by hand and then saw it was the neighbour's
— open the tile and press **Unpair back**. The back goes back into the unpaired backs strip, where
the same drag puts it on the right tile. Nothing else about the batch changes, and tiles already
identified beside it are untouched.

It is offered on a tile that is still to be identified, parked ones included. A tile that has already
become a copy is not one of them: its pictures belong to that copy now, and they are changed from the
copy's own screen. For a discarded tile, put it back in the queue first — the button is in the same
dialog.

#### Replacing or removing the back scan

Uploaded the wrong file as the back? A batch with a back scan has **Replace back scan…** and
**Remove back scan** in its **Back scan ▾** menu. Neither touches the front scan, its cut or its tiles.

- **Remove back scan** takes the back off every tile it is on. Each tile keeps its front, whatever has
  been decided about it — identified, parked or discarded — and its marks. Backs that were on no tile
  go with the scan, together with anything marked on them alone.
- **Replace back scan…** asks for the new file, then does the same and adds the new file as the back,
  made the way the old one was. It is cut and paired with the fronts exactly as any back is; change
  how the backs were made on the batch afterwards if that differed.

A **copy already made from the card** loses the back picture this scan gave it — and only that one: a
back you photographed on the copy yourself is kept. The confirmation names those copies before
anything is done. Nothing else about them changes.

The removed scan is **deleted permanently**, once you confirm.

#### Re-cutting

The scan itself is **kept**. If the cut was wrong — and a stockbook that has been broken up cannot
be scanned again — choose **Re-cut…** in the card's **⋮** menu: the batch's tiles are thrown away and the editor reopens over
the same card, **with the previous boxes still on it**, so a bad cut is a box moved rather than a
card redrawn.

**Delete batch**, at the bottom of the same menu, removes the tiles *and* the scans. Re-cut is almost always what you want instead.
On a card nothing has become a copy from yet — the wrong file, a cut not worth correcting — it works
at any point. Once copies have been made from the card, it waits until the card is finished: see
[Deleting the scan of a finished card](#deleting-the-scan-of-a-finished-card).

Deleting one of the order's **lots** leaves the cards alone: they belong to the parcel, and the other
lots still have pieces on them. A tile that had already become a copy on that lot keeps its square
and says the copy was deleted. Deleting the whole **order** is what takes the scans.

**A card can be re-cut after some of its tiles have become copies** — a cutting mistake is often
found only while identifying: two stamps in one box, a stamp missed, a box cutting into the design.
A copy holds its tile's very images, so a re-cut **keeps every tile that became a copy exactly as it
is** — its images, its number, its copy — and cuts the rest of the card again:

- The editor opens with every box. **A copy's box is locked**: dimmed, dashed, marked with a lock
  and **copy** beside its number, and it cannot be moved, resized, merged, split or deleted. Every
  other box can be corrected as usual, and new boxes can be drawn; **Pick** inside a copy's stamp
  adds nothing.
- The new tiles take **the numbers no copy holds**, in reading order — a copy keeps showing its tile
  number, so two pieces never share one. The editor draws those numbers before you press Cut.
- Deleting every box but the copies' is a real cut too: the boxes you deleted were the mistake.
- **The back is cut again as well.** A copy keeps its back; the other back boxes go with their tiles,
  and the card offers **Review the back cut** again, with the copies' back boxes locked. The new back
  boxes pair with the new tiles by the usual rules.
- Until both sides are cut again the card counts as unfinished, so its scan is not deleted under you.
- A card on which **every** tile has become a copy has nothing left to re-cut, and **Re-cut…** is
  greyed out on it, saying so.

Discarded and parked tiles have no such protection — the card is being drawn again, discards
included — so the confirmation tells you how many discards and notes are about to go with them, and
how many copies stay.

#### Marking the condition before identifying

A card often mixes conditions — MNH beside MH, U and CTO — and the scan alone frequently cannot tell
MNH from MNG. You can, with the card in hand, but identifying comes later, stamp by stamp, when the
card may already be put away. So you can **mark each tile's condition and certificate straight after
scanning**, while you still hold the card, and the identification picks the marks up.

**On the strip.** Every tile still to be identified has a small chip area above its picture, between
the corner marks. Click it and pick a condition or a certificate from your collection's own lists;
the mark then sits there as the condition's coloured chip, with the certificate beside it, so a card
can be checked at a glance before you start. Click it again to change it or **Clear the mark**.

Once a tile is identified, the same place shows **the condition it was identified as** — the copy's
condition chip, with its certificate beside it — so a worked card still reads at a glance. That chip
is only a display: to change the condition, open the tile and use **Identify again**, or edit the copy.
A piece, a discarded tile and a tile whose copy was deleted show nothing there.

Every mark picker — this one, **Mark…** and **Mark all unmarked…** below — closes
without marking anything on a click outside it, on **Escape**, or on pressing what opened it again.
In the cut editor Escape closes only the picker and leaves the editor open.

- **From the keyboard.** With a tile focused — tab to it — type the condition's abbreviation —
  `MNH`, `U`, `CTO` — and the tile is marked; the certificate's abbreviation marks the certificate. Typing
  the abbreviation the tile already carries clears it again. **←** and **→** move to the
  neighbouring tile, so a card can be worked through without the mouse.
- **Several at once.** Tick the tiles and press **Mark…** on the bar above the strip — a
  run read off the card as all MNG is one pick.
- **An unpaired back** can be marked too: the back is often where the condition shows, gum or no
  gum. Its mark becomes the tile's once you drag it onto its front.

**On the card itself, in the cut editor.** The boxes sit at their places on the physical card, so
this is where a mark is easiest to give: point at the place on the card in your hand and mark the
box. Select one box or several and press **Mark…** in the toolbar, or simply type the abbreviation —
the same picker and the same keys as on the strip. The mark shows on the box, and **a box's mark is
its tile's**: it becomes the tile's mark when you press Cut, and it is on the strip afterwards.

You can mark boxes while you are still correcting the cut. Moving or resizing a box keeps its mark; a
new box and the two halves of a split have none; a merged box keeps a mark only when the boxes merged
all had the same one. **Re-cutting** reopens the editor on the previous boxes **with their marks**.

The same works on a card's **back scan**, which is cut in the same editor. A back box paired with its
front is the same tile, so marking either marks the tile. When the front and the back were marked
differently — MNH on the front, then MNG on the back once the gum was seen — **the mark given last
wins**, and the cut report (or a message, when you drag a back on by hand) says which mark it
replaced.

**Marking the whole card at once.** A card is often mostly one condition. Mark the exceptions first,
then press **Mark all unmarked…** and pick the condition the rest of the card is in: **only the tiles
without a condition are marked**, and the ones you marked already keep their mark. A certificate
works the same way and separately — picking one marks every tile without a certificate, whatever
condition it carries. The picker says how many tiles each pick will mark before you choose (*27 tiles
without one*), and nothing it does clears a mark.

- **On the strip** it is on each card's header line, and it reaches the card's tiles **in view** that
  are still to be identified — a tile the chip above the strip is hiding is not marked, and neither is
  a tile already identified or discarded.
- **On every scan at once** it is on the **Card scans** header too: a stockbook of MNH is many cards in
  one condition, and one pick there marks the unmarked tiles in view on every card of the purchase,
  folded cards included. Its hint says how many tiles it will mark and on how many scans — *Mark 214
  unmarked tiles on 9 scans with a condition…* — and, as on a card, a tile the chip is hiding is not
  marked. A card still being cut gives the tiles already cut; a scan still being prepared has none yet
  and is named in the hint. The per-card action stays where it is.
- **In the cut editor** it is in the toolbar beside **Mark…** and reaches every box of the card.
- **Not on backs.** The back scan's editor and the unpaired backs on the strip do not offer it: a back
  is paired with its front only when the cut is made or the back is dragged on, and there the mark
  given last wins — so filling every back would undo the exceptions marked on the fronts. Mark an
  exception you only see on the back one by one, as before, and mark the rest of the card on the
  strip once the backs are paired.

**Faults.** The same pickers also list your [faults](faults.md) — a crease, a thinned gum, a missing
tooth — below the conditions and certificates, so a fault you see with the card in hand is marked
there too. Click a fault to mark it; the picker stays open, since a piece can have several, and
clicking a fault again takes it off. With several tiles or boxes selected, a fault they all carry is
drawn pressed and comes off all of them; any other goes on every one that lacks it. A tile's marked
faults show as a small amber chip with their number — point at it for their names. **Clear the mark**
clears the faults too, and **Clear the faults** clears only them. Faults are picked, never typed: they
have no abbreviation.

- **Merging boxes** keeps the faults of every box merged, even when their conditions disagree.
- **Pairing a back with its front** keeps the faults marked on **both** — a crease seen on the front
  and a thinned gum seen on the back are both the piece's. Only the condition and certificate follow
  *the mark given last wins*.
- **Mark all unmarked…** never gives faults: a fault belongs to one piece.

**Tags.** Below the faults the pickers list your [tags](tags.md) — *to check*, *for expertising*,
*from the box grandfather left* — in their own colours, and they work exactly as faults do: click to
mark, click again to take off, the picker staying open; several tiles carrying a tag all have it drawn
pressed. Merging boxes and pairing a back with its front keep the tags of both, **Mark all
unmarked…** never gives them, and **Clear the tags** clears only them. A tile's marked tags show as a
small chip with their number — point at it for their names. Only tags already in your list can be
marked here; a new one is typed while identifying.

Marks are kept on the tile, so they survive a reload and a break of a week between marking and
identifying. They can be changed until the tile is identified. A tile that has become a copy or been
discarded shows no mark any more — the copy's own condition is what counts from then on.

**What identifying does with them.** A mark only **seeds** the identification — the copy takes what
you confirm there. **A tile marked with a condition and no certificate is identified with no
certificate**, never with the last used one: marking the condition and leaving the certificate empty
says the piece has none.

- **The identify screen** — one tile or several identified as a stamp, and a run identified as the
  stamps of a checklist: each marked tile's marks become **its own details**, on the right, so its
  row says *own condition* — *marked on the tile* — exactly as an override does. What is not marked
  follows *For all tiles*, which opens on your last used choices, labelled **last used**. A tile
  marked with a condition only has *no certificate* of its own, whatever certificate the rest get.
  This holds for one tile as for forty: one tile's marked condition is on the right as its own, and
  *For all tiles* still shows the last used one. After a row pressed in **Just identified**, *For
  all tiles* opens on that identification's answers instead, labelled **as repeated**; a marked
  tile's marks are still its own details. **Identify again** opens *For all tiles* on what the copy
  is, with no label, and takes nothing from marks.
- **The condition step** — where it still opens for a tile: *Identify as a piece…* (*Identify again*
  on a piece opens on what the copy is). It takes one tile, and opens with the tile's marked condition and
  certificate, labelled **from tile**; a tile with no marks opens with your last used choices,
  labelled **last used**. The certificate of a tile marked with a condition only shows *None*,
  labelled **from tile**; a tile marked with a certificate only opens with that certificate and your
  last used condition. Change a field and its label goes, since the value is then your own answer.

**Faults in identification.** Every identification asks for the new copy's **Faults**, the
same field the copy's own dialog has: pick from your list, or type a new name and press Enter (it is
added to your list when the copy is created). The field opens with the faults marked on the tile, and
an unmarked tile opens with **no faults** — never with the last tile's, since a fault belongs to one
piece.

- **The identify screen** — one tile or several: faults are always a tile's own, under *its own
  details*, straight after its condition, certificate and format, with the tile's **Tags** beside
  them — there is no *for all tiles* answer for faults. Each tile opens on the faults marked on it,
  and its row says how many it has.
- **The condition step**: the field sits under **More details**, after the certificate and format,
  labelled **from tile** when it opened on the tile's marks. **Tags** sit beside it on the same row,
  each taking half, and each grows downwards as you add more; Tab goes from *Faults* to *Tags*, then
  to the value modifier.
- **Identify again** does not ask: it corrects what the copy is, and the copy's faults are changed in
  its own dialog.

**Value modifier in identification.** In the condition step — under **More details** on a loose
stamp, and under a piece's price panel and **Computed value** — the step offers the copy's
[value modifier](inventory.md#adjusting-a-copys-catalog-value) — **Value modifier** (a percentage),
**Amount** and **Modifier note**, the copy dialog's own fields and rules — for a cancellation or usage
the catalog prices apart, read off the piece in hand. Most copies never take one, so it is folded:
on a loose stamp with the rest of **More details**, on a piece to its own line, **▸ Value modifier**,
until you click it; once a modifier is typed the line names it (*+200 % · Stempel Danzig*) even
folded. It opens **empty**, never with the last tile's, since a modifier belongs to one piece. Once something is typed, a line under the fields says what it
comes to — *Catalog value 10.00 EUR · +200 % (Stempel Danzig) → 30.00 EUR* — before any reduction for
faults: on a loose stamp from the figure in **Catalog value** (for a single; a multiple's value is that
figure times its format's factor, so no line is shown), on a piece from its **Computed value**, which
the line follows as you type.

**The identify screen** — one tile or several — asks per tile, never for all of them: under a tile's
*its own details*, the box **Value modifier — this tile's only** holds the same three fields
(**Percent**, **Amount**, **Modifier note**), empty for every tile. A tile with a modifier says so in its row — *value modifier +200 % ·
Stempel Danzig* — and for a single of a stamp priced in one field the line under the fields shows
what the row's catalogue value comes to. A modifier that is none (zero, or a note alone) stops
**Identify** on that tile, before any value or copy is saved.

**Identify again** does not ask; change a copy's modifier in its own dialog or, on a piece, in its
Valuation window.

**Tags in identification.** Every identification dialog also asks for the new copy's **Tags**, beside
*Faults* — the field the copy's own dialog has: pick a tag from your list, or type a new name and
press Enter (it is added to your list when the copy is created). Every identification **starts with
no tags**: the field opens with the tags **from tile**, labelled so, and is otherwise empty —
the last identification's tags are never filled in.

- **The condition step** opens on the tags marked on its tile.
- **The identify screen** — one tile or several: **Tags** under *For all tiles* reach every tile. Under a tile's *its own details*, its
  **Tags** field shows everything its copy will get — add a tag there for that tile only, or take one
  of the run's off it. Its row then says *own tags*, and **As for all** gives it the run's tags back.
  A tile marked with tags opens with them as its own, *from tile*.
- **Identify again** does not ask: the copy's tags are changed in its own dialog.

#### Working through the tiles

**Pieces that look the same are marked.** A tile still to be identified whose front picture is
nearly the same as another waiting tile on the same card shows **≈** and that tile's number on its
label row (*≈ 7*, with a + when there are more); its hover and its dialog name them all — *Looks like
tiles 3 and 7*. It is a hint and nothing more: tick them together on the strip to identify them in
one go, or ignore it. The comparison is of shapes in grey, so two stamps of one design printed in
different colours can look alike to it — you decide.

Click a tile. **The picture is the dialog**: the dialog takes the whole browser window, less a narrow
margin, and the tile fills all of it but the column with the answer beside it — on a large screen the
piece opens large at **Fit**, without zooming, and on a small one the picture gives way before the
answer does. The same goes for a ticked run of tiles. A crop
that took half a stamp or a piece nobody could identify is visible at this size and nowhere else —
the intake step that follows never shows the images — which is the whole reason for reviewing tiles
rather than trusting the cut.

**Zoom it instead of reaching for a loupe.** The tile zooms and pans exactly as the cut editor does:
the wheel zooms to the pointer, dragging moves the picture, <kbd>+</kbd> / <kbd>−</kbd> and
<kbd>0</kbd> do the same from the keyboard, and **Fit** and **1:1** are in the toolbar. That is the
point of scanning at 1200 dpi in the first place: the perforation teeth, the watermark and the plate
flaw you would settle a variant by are already in the picture, so telling two variants apart is a
pass at the keyboard rather than one at the desk.

**1:1 means one screen pixel per pixel of the scan** — past it you are enlarging, not seeing more.
For a single stamp the tile's own image *is* the whole scan of it; for something larger than the
image cap — a block, a long strip — the part you are looking at is fetched from the **full-resolution
card scan**, and the percentage picks up a dot while it is showing that. Once a card's scans have
been swept by the retention setting there is nothing deeper to fetch, and the tile's own image is
what you see; by then the card has been worked through and the close look is over.

**Open it large when the panel is too small.** Wherever the tile sits in a column beside a form —
while identifying it, in *Browse stamps*, on the identify screen, in the condition step or in a
comparison — the last button in its toolbar opens the large **Measure and mark** window over the
dialog you are in. It is the same viewer, as large as your browser window: everything you had on the
tile goes with it — the side, the tool, the ruler or gauge line, your marks (and Undo), the
resolution and tooth count on the measuring bar, the watermark view — and it opens at the same zoom,
on the same part of the stamp. Close it (the × or **Esc**) and all of that comes back to the panel,
including anything you measured or drew in the window. The dialog underneath stays exactly where it
was. One **Esc** closes the window, with the line, the tool and the marks going back to the panel;
it never closes the dialog underneath. A size taken with **Size** in the
window is offered to the stamp's size in the form beside the panel straight away.

**Switching front to back keeps the zoom and the position.** Telling a variant apart is a
comparison, so flipping sides leaves you looking at the same part of the stamp at the same
magnification rather than starting again from Fit.

**A piece lying sideways is turned the right way up per tile.** The two arrow buttons beside
*Front* / *Back* turn the side you are looking at a quarter to the left or to the right. The pieces
on one card lie every way round, so the turn belongs to the tile and never to the whole card — and
each side turns on its own, because a stamp turned over in place lies the other way round on its
back. The picture is cut again from the card scan, turned, so it is just as sharp; the tile's place
on the card does not move, so zooming past the image, the ruler, the gauge and the size all keep
measuring the same stamp — and a size taken on a piece stood the right way up is its width and
height rather than the other way about. The turned picture is what the copy gets when the tile is
identified. A tile that has already become a copy is not turned here: its pictures are the copy's.

#### The perforation, read off the scan

Open a tile and its **perforation is already there**, at the top of the column beside the picture,
before you choose anything: *14 × 14*, horizontal first, with *comb or harrow* or *line* beside it
and the raw figures it came from. Stamporama measures every tile by itself when the card is cut, and
once for tiles that were waiting before; there is nothing to press, and no AI is asked.

**It is quick and rough.** It tells a 10 from a 13. For two variants close to each other — 10½ and
10¾ — measure by hand, on [the scan](#measuring-on-the-scan) or on the stamp itself. When it is not
sure, it says so:

| It says | It means |
| --- | --- |
| *14 × 14* | All four sides were read, and each two opposite ones agree. |
| *about 12½ × ?* | Some sides were torn, cut off or not clear. Good for a glance, and never compared with anything. |
| *Imperforate* | Four straight edges. *Probably imperforate* is three, with one not readable. |
| *Could not be read* | No clear teeth on any two sides, or a scan on a light background: the teeth are read against a dark one. **Measure by hand** puts the viewer's **Perforation** tool down. |
| *Not measured* | The card states no [scanning profile](collections.md#scanning-profiles), and a figure without a scale would be invented. Waiting tiles say it too for the short while before they are measured after an update. |

*Comb or harrow* is one answer on purpose: both leave the same corners, and one stamp cannot tell
them apart. Nothing is said about the type when the corners are between the two.

**Tick several tiles and each has its own row**, and **a warning stands above them when they have
different perforations**: *#1 reads 14 × 14, #2 and #3 read about 11¼*. They differ from **½ on the
same side**; a difference of ¼ is ordinary measuring noise and says nothing. A perforated stamp beside
an imperforate one is a difference too. The tile that stands out is coloured, with **Take out of this
run** beside it, which unticks it and leaves it on the card. Nothing is taken out for you, and you can
identify them together all the same.

**Correct it when you know better.** *Correct…* opens a field for what you measured, written as a
catalogue does — `11½`, `11.5 x 12`, `comb 11½ x 11`, `imperf`. With a run gauged in the viewer the
same button reads **Keep the measured 13¾…** and opens on that figure. Your value stays on the tile,
is what the other tiles and the shortlist are compared with from then on, and is never replaced by a
new reading; turn the tile a quarter and its two figures change places with the picture. *Back to the
scan's reading* takes it back. It belongs to the tile and not to the stamp: once the tile is a copy,
what the stamp is perforated is what its catalogue entry says.

#### Measuring on the scan

Many variants differ by a measurement — the perforation, the size of the design, the gap between two
elements — and the scan already holds it. Three tools in the same toolbar read it out, so a
perforation question is settled on screen instead of with an odontometer.

**Ruler** — drag from one point to another and read the distance in millimetres.

**Size** — drag a box around the stamp, corner to corner, and read its **width and height** in
millimetres. It is the ruler with a second axis: the same drag, read as two opposite corners instead
of as the ends of a line, so both figures come from one act and cannot end up describing two
different stamps. When you are creating or editing a stamp with the piece beside you, the reading is
offered on that stamp's **Attributes** tab as its [size](collections.md#the-stamps-size) — offered,
never filled in: nothing is written until you press **Use as size**.

**Perforation** — drag from the **first hole of a run to the last** and read the gauge. That is how a
physical odontometer works: perforation is quoted as teeth per 2 cm. You are told **both figures** —
the nearest catalogue step (11¼, 11½, 11¾…) and the measurement it came from. The step is what a
catalogue prints and what you will compare against; the raw figure is what tells you whether the
piece sits comfortably on that step or awkwardly between two, which is usually the interesting case.

**The teeth between your marks are counted for you.** As you drag, and once more when you let go,
Stamporama reads the edge you marked and fills the count — so the count, the gauge and the rings
on the holes (below) move with the line while you place it — and the field goes blue with a small **counted** tag beside
it. It is a reading, not a fact: **look at it against the picture**, and if it is wrong just type
over it — the tag disappears and your number is used.

When it cannot count them it says which of the three things went wrong, next to the field, rather
than filling in a guess: *too short to count* (mark a longer run), *couldn&apos;t find a perforation
here* (the marks are not on an edge, or it is too ragged to read), or *couldn&apos;t read the
picture* (the image could not be fetched). In every one of those the number is yours to type, which is
how it worked before it could count at all.

**You can see what it counted.** Once the count is in, a **solid ring sits on every hole** it found
along the run and the **teeth between them are numbered** 1, 2, 3… beside the line, so checking the
figure is a glance at the picture rather than counting teeth yourself. The rings follow the holes,
not your marks: if the line runs a little off the row, or a mark sits beside a hole rather than on
it, the rings still land on the holes and the gap shows you where to drag again. When you **type**
the count instead (or it could not be counted), **dashed rings** show where your number would put
the holes, evenly between the marks — a wrong number shows as rings drifting off the holes towards
the middle. Zoomed far out, the numbers drop away first and then the rings, before they crowd into
a band. A **Snapshot** keeps the rings and numbers along with the line and its reading.

Redrawing the line counts again, so a run that read badly is re-read by dragging it once more. The
count you see after letting go is the one for the line where you let go.

While a tool is down, **drag places the marks** and holding <kbd>space</kbd> — or the middle mouse
button — moves the picture instead. The reading appears **at the end of the line as you drag**, so a
run is adjusted while watching the figure rather than by dragging, looking down at the bar and
dragging again; it stays there when you let go, and the bar underneath keeps it too, along with the
resolution and the tooth count. **Clear** takes the marks off, and the tool's button puts it away.
<kbd>Esc</kbd> closes the viewer in one press, whatever is on the picture; pressed while you are
still dragging a line, it drops only that line.
Marks belong to the side they were placed on, so flipping front to back clears them; the zoom is
kept as always.

**Say what you scanned with — the app never guesses.** Every reading names the
[scanning profile](collections.md#scanning-profiles) it was taken with (*11½ (11.63) — Epson V600,
1200 dpi (calibrated)*), and the choice sits right beside it on the measuring bar. It opens on the
profile the card was scanned with, so on the scanner you always use it is already right. A calibrated
profile measures each axis with its own real resolution — a turned tile included, whose width then
lies along the scanner's other axis. A scan's file can claim a resolution it does not actually have —
usually left over from an earlier edit — so nothing is read out of it: perf 11½ and perf 12 are less
than 4% apart, and a number taken at the wrong scale looks exactly as convincing as a right one.

If one particular card came off a different scanner, **pick its profile on the bar** — or **Another
resolution…** to type one — and the reading updates. That change lasts for as long as you are
looking; it changes neither the card nor the collection's default. Those are changed where they are
set.

**Zoom in before you mark.** The reading is taken on the scan's own pixels however far out you are,
but below **1:1** you are placing the marks to within more than one of those pixels — the toolbar
line says so while that is the case.

**Nothing is written down.** A measurement is a reading you take and use; it is not saved on the
copy or the stamp — though you can keep a gauge as a waiting tile's
[perforation](#the-perforation-read-off-the-scan). What you concluded from it belongs on the stamp you identify the piece as, or in
the note of a piece you set aside — or in a [snapshot](#marking-a-detail-and-keeping-a-snapshot),
where the line and its figure are drawn into a photo. A tile with no cut box behind it — nothing in
the ordinary scan flow — has no tools at all, because there is then no way to know what its pixels
measure.

The same tools are on a copy's photos after identification, from the copy's and the stamp's own
pages — see [Measuring and marking a photo](detail-pages.md#measuring-and-marking-a-photo).

#### Marking a detail and keeping a snapshot

A plate flaw, a retouch or a broken letter is easier to find again — and to show someone — when it
is marked and kept, not just looked at. The marking buttons in the viewer's toolbar do that.

**Ring** — drag across a detail to draw a ring around it. **Line** — drag to draw a straight line
for reference, say along a frame line that is not quite straight. Neither says anything numeric, so
neither needs the scan resolution.

**Ruler mark** — drag along what you want to measure, and the line stays on the picture with
graduations and its length: *2.50 mm*. It is how a snapshot shows *this gap is 2.5 mm*, where the
**Ruler** only gives a reading while you look. Draw as many as you like. The graduations are as fine
as the zoom leaves room for — tenths of a millimetre close up, half and whole millimetres further
out — with a longer tick on the round figures. Its length is taken at the resolution on the
measuring bar when you draw it, and stays with it. While you draw, the measuring bar shows the
length together with the profile (*2.50 mm — Epson V600, 1200 dpi (calibrated)*); the label on the picture carries the
length alone. Like the Ruler, it is not offered on a picture that cannot be measured.

**Text** — click where the note goes and type it; **Enter** or a click elsewhere keeps it, **Esc**
drops it. Click a note with the Text tool to change it; clear its text, or press **Remove note**, to
take it off.

Marks stay on the picture while you add more — a bar under the viewer counts them. **Undo** takes
back the last change — a mark drawn, a note typed, changed or removed, or **Clear marks**, which takes
them all off. They belong to the side they were drawn on, like measuring marks.

**How marks look.** The same bar sets the **colour** of a mark, notes included — white, black, red,
yellow, green or blue, each drawn over a thin contrasting edge so it shows on paper and ink alike —
the **thickness** of its line, and the **size** of a note and of a ruler mark's figure. The settings
apply to the **marks you draw next**: each mark keeps the colour, thickness and size it was drawn
with, so you can draw one line in red, switch to yellow and draw the next in yellow. The viewer
remembers your settings the next time it opens. The Ruler, Size and Perforation lines are drawn in
the current settings.

**Changing one mark.** Click a mark — without dragging — to select it; it is outlined, and the bar
then shows and changes **that mark only** (a note has no line thickness, a ring or a line no text
size). **Undo** takes a change back like any other. Click somewhere else, or press **Esc**, to let
go of it. With the Text tool, clicking a note opens it for typing, and the settings then change that
note.

**Snapshot** keeps what is on screen as a new photo: the part of the picture in view at the zoom you
chose, with your marks drawn into it exactly as you see them — each in its own colour, thickness and
size, with graduations, lengths and notes — and, if a ruler, size or perforation reading is standing, that line or box with
its figure and the resolution it was taken at. Give it a title (*Detail* if you do not) and press
**Save as photo**. The picture itself is never changed.

**Where the snapshot goes** is whoever owns the picture you took it on:

- On a tile you are still identifying, it is kept **with the tile**, and moves to the copy together
  with the front and the back when the tile is identified.
- On a tile that has already become a copy, or on a copy's photo, it goes to **the copy's** photos.
- On a stamp's own photo, it goes to **the stamp's** photos.

It is always an extra photo, never the front or the back. On a tile whose card scan is still kept,
the snapshot is cut from the scan itself, so it is as sharp as the deepest zoom you can reach.
Marks themselves are not saved anywhere — close the viewer without a snapshot and they are gone.

#### Looking for a watermark

Many variants differ by the watermark alone, and a scan of the back very often *contains* it without
*showing* it: a watermark is a thickness difference in the paper, so on a reflective scan it is there
as a variation far too faint to pick out of the paper grain. **Watermark** — the third button in the
toolbar — redraws what is on screen so that variation becomes visible, without a watermark tray or a
drop of benzine.

Turn it on and the part of the tile you are looking at is reprocessed: the paper's own tone and the
scanner's uneven lighting are subtracted, the grain is taken down, and what is left is stretched
until it can be seen. It follows the zoom and the pan — move around and the new part is redrawn a
moment later, so what you have already looked at stays as it was while the rest catches up.

Two controls, and they are worth understanding:

- **Channel** — which colour the paper's thickness shows up in. The four sit side by side and the one
  you are on is lit, so trying another is a single click: which one works is not something you can
  know in advance, so go through them. **Blue** is right most of the time on cream and toned paper,
  which is most stamp paper; on a strongly coloured back, try the others.
- **Strength** — how hard the contrast is stretched. Work up from the middle. If a mark only appears
  at the top of the slider, it is not a mark: past a point the filter is stretching paper grain, and
  grain stretched far enough looks like anything you are hoping to see.

**Read it knowing what else comes up with it.** The design printed on the front shows through the
paper at the same scale as a watermark, so the filter lifts both — on a heavily printed stamp the
front's design is often what you get. And no amount of processing can add what the scan does not
contain: how the back was scanned matters more than any filter. Scanning the back against a dark
backing gives the filter far more to work with than a white lid does. The realistic goal is
**readable once you know which watermarks the stamp could have** — enough to tell a candidate from
another candidate — not a clean picture of one.

**It changes nothing.** This is a way of looking, like the ruler: nothing is saved, no second image
is made, and the scan itself is untouched. <kbd>Esc</kbd> puts the filter away. It sits under the
same rule as the measuring tools — a tile with no cut box behind it does not offer it — and it can be
on at the same time as the ruler or the gauge, so a perforation can be measured over the processed
picture.

**Every tile opens the same dialog, whatever state it is in, and no tile takes you off this screen
when you click it.** One waiting to be dealt with opens on its three answers; a discarded one opens
on its note; one that has already become a copy opens on the copy it became. Leaving the purchase is
always something you ask for — a card of forty is worked through in one sitting, and getting back
means finding the purchase and the batch again.

The dialog **opens on the likely answer rather than asking which one you want**, and the other two
are always one click away in its footer. It opens on *assign* when the order holds a copy that could
still take **this tile's** images, and on *identify* when it does not — so a settled auction order
starts on its list of lines, the same order starts on identify once they are all photographed, and a
stockbook order with a couple of hand-entered copies offers them. What it opens on changes only what
the dialog shows, never its footer: **Identify as a new copy is always the main button, on the
right**, on a purchase and on an opening balance alike, so your hand goes to the same place on every
document. Assigning is done by picking a copy from the list itself. There are three answers:

- **Identify as a new copy** — the stockbook path. It leads into the same browse popup as
  [Add stamps](#identifying-stamps-intake), and the stamp you pick opens **the identify screen** —
  the same window whether you identify one tile or several — with the same remembered choices. The
  tile's images move onto the copy it creates, so nothing asks for photos: the pictures are already
  in hand. A whole-set button is not offered either: a tile is one piece.

  **One tile is a run with one row.** The window is the one described under *Identify N tiles as one
  stamp* below, drawn the same way: the tile on the left in the large viewer with every tool; in the
  middle *For all tiles* — condition, lot, location with its ref, disposition, and certificate,
  format and tags under **▸ More details**, opening on your last used choices — and the tile's row
  with its **catalog value** field; on the right *The stamp* with its tools, and the tile's **own
  details**, where a condition marked on the tile, its faults, its tags and its value modifier are.
  **The cursor starts in the row's value field: type the value and press Enter**, and the tile is
  identified. Only four things differ from several tiles:

  1. the words are in the singular — *Identify 1 tile as …*, *The tile is …*, *For all tiles*
     without a number;
  2. **Previous** and **Next** are greyed, there being no other tile to step to;
  3. the row has no **×** — there is nothing to take out of a run of one, and **Back** returns to
     the picker (the last row left of a longer run has none either);
  4. **Enter in an empty value field identifies at once**, where a run of several first asks *Some
     values are missing*, so that a row is not overlooked.

  The title and the row name the stamp you picked by its **catalogue numbers as chips** — the main
  catalogue's highlighted and first, the others after it, as on the Issues screen — so the number
  you check the piece against is the one that stands out.

  If the order has more than one open lot, **Lot** is asked beside the condition — the question a
  card cannot answer, because one card routinely holds pieces from several. Your last answer leads,
  since a card, or a run of them, is usually worked through before you start the next. With a single
  lot nothing is asked at all.

  This is the identification of a **loose stamp**: **Format** offers singles, pairs, blocks and the
  like, but not the formats of kind *On cover* or *On piece* — for one tile and for a run of several
  alike — and there is no way to add a second stamp. A tile that is a cover or a fragment is
  identified as one from the start, below: if you only notice here, **Back** to the picker, close
  it, and press **Identify as a piece…** in the tile dialog instead.

  **Several possible variants…** in the picker, and a row pressed in **Just identified**, open
  this same screen. A set of possible variants is named in the title, the intro and the row — *One
  of Mi 123aI or 123bI* — and *The stamp* on the right becomes *The possible stamps*: its card, the
  copies held, the stamp photo and the row's catalog value are the **first** stamp's of the set.
  Each copy is created as one of the set, to be settled later on the copy
  ([When the piece could be one of several stamps](inventory.md#when-the-piece-could-be-one-of-several-stamps)),
  and **Replaces…** is not offered, since such a piece is not yet a copy of any one of them. A
  repeat opens with *For all tiles* filled from the identification you pressed — see *Just
  identified* below. **Identify again** on a loose stamp opens this screen too, with the tile as
  its one row and *For all tiles* filled from the copy — see *Got it wrong?* below.

  **The condition step** is the older form with one set of answers, for **one** tile. It still opens
  for **Identify as a piece…** and for **Identify again** on a piece or on a copy that carries more
  than its one stamp — and it is how copies are added on a purchase with no scan. The rest of this
  entry describes it.

  The box at the top of that step names the stamp you picked by its catalogue numbers as chips, and
  with more than one open lot it asks **which lot** beside the condition, as above.

  **What most copies never take is folded under one line, ▸ More details**: the certificate, the
  format, faults, tags and, on a loose stamp, the value modifier. Folded, the line lists those fields;
  once any of them holds something it names it instead — *More details Cert. PZPF · Block of 4 ·
  1 fault · to check* — so nothing set is ever hidden. It **opens by itself** when the step opens
  with any of them already set (a certificate or faults marked on the tile, a repeated
  identification's format), and a value modifier that is not a number holds it open. Folded fields
  are still saved. A piece on cover or on piece keeps its **Format** beside the condition, since it
  must be chosen. The fold is not remembered: the next tile starts folded again unless something is
  set.

  For a loose stamp the step's **Format** leaves out the formats of kind *On cover* or *On piece*
  too, and it has no way to add a second stamp.

  **A cover, a fragment or an FDC: Identify as a piece…** sits in the tile dialog's footer beside
  **Identify as a new copy**. It works on **one** tile — with several ticked it is greyed out, a piece
  being one piece of paper, and **As the stamps of a checklist…** stands between it and the primary. The picker opens ready to **tick every stamp on the piece**, from any
  issue — a search for the next one keeps the ticks — with the piece beside it; **the first stamp you
  tick leads the piece**, and the ticks are listed in the order you ticked them. **Continue with N
  stamps** takes them all to the condition step, each as quantity 1, single, in that order. A cover
  carrying a single stamp is identified the same way, with one stamp ticked.

  The condition step then opens **as a piece's**. The tile still becomes **one copy**, carrying every
  stamp; the box lists them under *Several stamps on this piece* (or *One stamp on this piece*), and
  **Change the stamps on this piece…** opens the same list the copy's own Edit dialog has, where stamps
  are added, removed, reordered and given a quantity and a format, each with its own picture at the
  start of its row. **Back** returns to the picker with the stamps still ticked — tick another and the
  rows already listed keep their quantities and formats. The box is headed by the piece rather than
  by its first stamp — its format and how many stamps it carries, *Cover · 6 stamps* — so each stamp
  appears once, in the list. A piece has no condition, so the step does not ask one.

  The piece's **Format** offers only the formats of kind *On cover* or *On piece*, and opens on the
  one **your last piece** was identified in, marked *last used* — remembered for this collection,
  apart from anything the loose stamps use. The first time there is none, and the step will not save
  until you choose one: it is the format that makes a single stamp a piece. If none of your formats
  has a kind yet, the field says so; give one a kind under **Settings → Formats**. Say how the piece
  was posted in **Franking**, which appears beside the stamps on the piece — *Rate-correct*,
  *Philatelic, posted* or *Not posted*; it decides which catalog price the piece's value is read
  from. Beside it, **Method** is the piece's own valuation method: *As inherited* — named with the
  method and where it comes from, *As inherited (Michel, from Germany)* — leaves the piece following
  its area, and any other choice gives it its own, saved with the copy.
  **Each stamp in the numbered list** — shown with its own picture, and with its format named in full
  (*Block of 4 (Bl4)*) where it is not a single, since its price is read at that format — **has a field
  for each price the value reads** — its **used** price and its price on the piece (its cover EF, MeF or MiF on a cover,
  by what is on it; ⊠ under Fischer, FP, FW or FM under Fischer FP/FW/FM; its on-piece price on a
  fragment), each column headed by the condition it is read from under **Settings → Valuation
  methods**, and **not set up** where the method has no condition for it; a dash is a price the value
  does not read. Type them in place, as in a checklist run: a price on file is filled in and can be typed over,
  a missing one is framed in amber and counted in the note above the list, and Tab goes through them in
  the list's order. The same stamp twice has one field, the other row saying *as #1*; a stamp with
  variants asks for its variants' prices, with **Full grid…** for the rest. `1,50` and `1.50` both
  work; `-` and `?` record *does not exist* and *not determinable*. Each price is saved in its column's
  condition, as a single, with no certificate, at the latest edition of the stamp's main catalog. Under the list sits
  the piece's **Computed value** with the arithmetic it is, *MiF: 50 % × Mi 123 ⊠ 40.00 PLN + Mi 124
  ⊙ 2.00 PLN = 22.00 PLN* — a price converted from the catalog's currency shown with its original,
  *⊙ (1.80 EUR = 7.95 PLN)*, as in the Valuation window — then the sum of the stamps' used prices it is
  never below, and the method that gives it — it follows as you type, and as you change the
  franking, the method or the stamps. **Identify the tile** saves the typed prices to the stamps'
  catalog prices before it creates the copy; if they cannot be saved, nothing is created and the step
  says why. Closing the step keeps none of them. The single catalog value field a loose stamp's step
  has is not shown for a piece, since no one stamp's price is the piece's — **one stamp alone on a
  cover** included: its value is the method's, not the stamp's own price. A copy you took in as a loose
  stamp can still be made a piece in its own **Edit** dialog, and a piece made loose there. A piece
  counts towards none of its stamps — see
  [Covers, fragments and other pieces carrying several stamps](inventory.md#covers-fragments-and-other-pieces-carrying-several-stamps).
- **Assign to a copy on this order** — the auction path. An order settled from an
  [auction sale](auctions.md#settling-a-parcel-into-a-purchase) already holds identified copies,
  because the contents had to be described in order to bid. Those copies need *photographs*, not
  identification, so you pick from the order's own short list — matching pictures against known
  stamps rather than identifying from scratch — and the list spans **every lot won**, which is the
  point: they all came out of the same envelope and went onto the same card. Only copies that can
  actually take **this** tile are listed: a tile with a front goes onto a copy that has no front, and
  one with both sides onto a copy with neither. If a copy you know is on the order is missing from the
  list, it already has the side this tile carries — the line above the list says which that is, and
  each row says what the copy already holds. Each row names its copy the way every copy row does: its
  catalogue numbers as prefixed chips — *Mi·PL 28*, *Sc 105* — with the main catalogue's first and
  highlighted, and its condition as a coloured chip. This stays available for a copy on a **closed** lot:
  closing froze the money, not the photographs. Nothing is asked about lots here; the copy has one.
- **Set aside to check** — the piece you cannot tell apart from its picture: a watermark, two shades
  of the same blue, a paper difference. Press it and a field opens **right where the button was**,
  asking what to check: type *watermark?*, *dark or light blue?*, *check perf against Mi 200* and
  press **Enter**. That sentence is the point — in a month you would otherwise be deriving the doubt
  again from the very picture that could not settle it — which is why you are asked for it while it
  is fresh, rather than left to find a box for it afterwards. It is still optional: Enter on an empty
  field sets the tile aside anyway, because *something is off here* is a complete thought. **Escape**
  backs out of the question without touching the tile. The tile is then **still to be identified** —
  it has not become anything and it has not gone away — it has only left the queue until you have
  the answer, so working through the rest of the card stops offering you the one piece you cannot
  finish at this desk. When you know the answer, identify it as usual from the same dialog (the note
  is at the top of it, and you can change it there); or **Put back in the queue** if it turns out
  there was nothing to check. Before you press it — or afterwards — you can list **what the piece
  could be**, so the narrowing you have already done is there when you come back; see
  [Pieces you cannot identify from the picture](#pieces-you-cannot-identify-from-the-picture).
- **Discard** — junk, damaged beyond interest, unidentifiable. One click, and it asks for nothing:
  on a parcel full of junk this is the frequent answer, and it is safe to make it that cheap because
  it is reversible — **Put back in the queue** is in the same dialog. The tile **keeps its image**,
  stops counting as unidentified so it no longer nags before you close, and survives the lot
  closing. For a stockbook bought sight-unseen these tiles are the only record of what was actually
  inside; a discard is evidence, not a dismissal.

**Duplicates you can see on the card: tick them and identify them together.** Fifteen of a
definitive is an ordinary find in a stockbook, and walking each one through the browse popup and the
identify screen is fifteen passes over a decision you took once. Every tile still waiting has a
**tick box in the strip above its picture**, and a click anywhere in that top-right corner ticks it;
tick the ones that are the same stamp in the same condition and
a bar appears above the batches saying how many are selected. The batch header has a box of its own
that ticks every tile still waiting on that card, showing a dash while only some of them are.

**With a chip pressed, that box is about the tiles you can see.** Under **waiting** it ticks the
tiles still waiting and leaves the ones parked to be checked exactly as they were; under **to
check** it is the other way round. It reads as full when every square on the strip beneath it is
ticked — not when tiles the chip is hiding are ticked too — so what it says and what it does are
both about the card as it is in front of you.

**And so is the bar.** Pressing a chip never unticks anything, and nothing you do from the bar ever
reaches a square you cannot see. While a chip is hiding some of what you ticked, the bar says so —
*1 of 3 ticked tiles in view* — and tells you what became of the rest: they are still ticked and
come back the moment you release the chip. So the number moving is the chip, not a lost selection,
and **Work through 1 tile** means the one on screen. With a chip hiding *all* of what you ticked the bar stays up saying *0 of 3*, with nothing to press but **Clear** — it is the only place those three are still visible. **Clear** is the other way round: it is you
saying you are done with the selection, so it unticks all three, and its hint says so.

Ticking changes nothing about clicking: the rest of the square still opens the tile's dialog, and a
tile you have already dealt with has no box, having reached its end.

**Work through N tiles** is the filled button at the bar's right end — the one thing a selection is
made for, so it is the one that stands out. It opens the **same dialog a single tile opens**, with all of the pieces beside
the answers, **in the order you ticked them** — the numbers on their tick boxes, not the order
they lie on the card — so a ticked run can be identified together, **set aside to check** together, or
**discarded** together, and the shortlist of what they could be is written once for all of them. The
one thing it cannot do is *assign to a copy on this order*: a copy has one front and one back, so
assigning is about one piece and stays on the single tile's dialog.

**Identify N tiles as one stamp** starts like one tile — pick the stamp — and opens the **same
window one tile opens**, which is also the window of tiles identified as the stamps of a set
(below), with **every tile already on the stamp you picked**: the piece in the large viewer on the
left, *For all N tiles* and the run in the middle, and *The stamp* with the tile's **own details**
on the right. It creates **one copy per tile**, all of
that stamp. Answer once under *For all N tiles* — condition, certificate, format, lot, location,
disposition, tags — and give a tile **its own** condition, certificate, format, faults, tags, lot,
location or disposition (with **Replaces…**) where it differs: two used and one mint in one pass.
Each row takes its catalog value, shared by the rows in the same condition. A tile that turns out to
be another stamp is taken out of the run with its **×** and identified on its own. The window has no
stamp list, no *Assign in turn* and no *New stamp on this checklist* — there is no checklist, only
the one stamp. The count is stated before anything is created: on the bar, under the run, and on the
confirm button.

*The stamp* on the right carries the stamp's own tools: **Edit stamp…** at the heading's end, **thumbnails of the copies you hold** of it — your
collection's, then those being sorted; click one to compare it with the tile in hand — and **Stamp
photo**, which shows the stamp's current photo beside every tile's front so you can click the one
that should become the stamp's photo (see *A better picture for the stamp* below).

Tiles identified as *one of several possible variants*, and a row pressed in **Just identified**,
open this window too — for one tile and for several.

**Each copy keeps its own picture.** These are fifteen photographs of fifteen pieces of paper, not
fifteen copies of one image — each tile's own crops go onto its own copy, exactly as they do when you
identify one at a time. The copies are created and numbered **in the order you ticked the pieces**.
Each piece beside the form is labelled with both numbers — *#2 · tile 5* is the second piece you
ticked, the fifth tile on the card — so the two cannot be mixed up. Ticking a whole card with its
batch box ticks it in card order, so a run ticked that way keeps the card's order.

**Ticking tiles is you saying they are the same.** The app takes your word for it: it does not find
duplicates for you, because telling two shades apart is the work you are doing here, not something to
guess from a thumbnail. It does **warn you when the ticked tiles have
[different perforations](#the-perforation-read-off-the-scan)**, in the tiles' own window and again
above the rows here. And it puts **all of the pieces on screen beside the form**, small, for the whole
of the identification — which is how you catch a stamp that does not belong in the run *before* it
becomes fifteen copies rather than after. Click any one of them to look at it at full resolution in
the usual viewer, and use the *← All N pieces* button to come back.

**Step along the run without going back to the grid.** With one piece open, the *‹* and *›* buttons —
or the <kbd>←</kbd> and <kbd>→</kbd> keys — move to the piece ticked before or after it, with
*n / N* between them saying where you are. That is how a run is compared: flick from one piece to the
next at the same magnification and the odd one out shows itself. It does not wrap around, so the
button goes dead when you reach the first or the last piece.

If one of the tiles turns out to have been dealt with meanwhile — in another tab, or from its own
dialog — the whole pass is refused and **nothing is created**, so you can untick it and go again.

**Set aside to check, for a run.** *Set aside N pieces to check* asks the one question it asks for a
single tile — *what to check on all N?* — and writes that sentence onto every piece. That is the case
the state exists for at its full size: thirty of one definitive in two shades pose one question, and
you answer it once. Each piece keeps its own copy of the note, so it is there on whichever square you
open when you come back; change one from that tile's own dialog. Bring them all back with **Put N
pieces back in the queue**, which appears in place of *set aside* once every ticked piece is parked.

**Discarding a run asks once.** A single tile is discarded on one press, because it is the frequent
answer on a parcel of junk and one press puts it back. Fifteen is the same act at a scale where the
way back is not — a discarded tile has no tick box, so putting them back is one press each — so the
count is confirmed first. The pictures are kept either way: the discarded tiles stay on the card as
the record of what the parcel held.

**What they could be, listed once.** *Cannot tell? List what it could be…* opens the same browse
popup for a run, and each stamp you pick is written onto **every** ticked piece — five pieces narrowed
to the same pair is one comparison at the colour key, not five. If the pieces arrive carrying
different shortlists, you see all of them, and one written on only some says so (*on 3 of 5*); adding
or ruling out from here settles it for the whole run.

**Duplicates you meet as you go: *Just identified*.** Beside the piece, under *It could be*, the
dialog lists the **last ten identifications you have made on this screen**, newest first — each one a
picture of the piece it was, its catalogue numbers as the chips the stamp lists draw (the main
catalogue's highlighted and first, `Mi·DE-BM 68` rather than `68`), its condition as the coloured chip
you know from every other list, and the copy number it became. Press one and this tile is identified the same way. Duplicates on a card sit next to each
other, but the runs interleave — two of a stamp, one of another, then back to the first — so the one
you want is often not the one immediately before.

**Pressing a row opens the identify screen with *For all tiles* already filled** from that
identification — its condition, certificate, format, location and ref, dispositions and lot — each
labelled **as repeated** where your own remembered choice would say *last used*, and nothing is
created until you confirm. It works for one tile and for several ticked: every tile takes the
repeated answers, a tile's own marks stay its own details on the right, and a row's catalog value
is filled from what is on file. Faults, tags and a value modifier are never repeated — they belong
to one piece. A lot that is not on this order falls back to the order's first open lot, and an
answer you have since deleted is left empty. **Back** from there goes to the stamp picker and drops
the repeat: the next stamp you pick opens on your ordinary remembered choices.

**Each identification appears once.** Ten copies of one stamp taken in one after another is one row,
not ten — the list is ten *different* things to press, which is the depth it exists to give. Two rows
are separate when they would read differently: a different stamp, a different condition, a
different format, or different stamps on the piece. A **piece** — a cover or a fragment — is listed
too, marked *piece — not repeated*, but pressing it does nothing: the next cover is rarely franked
the same way, so a piece is identified through **Identify as a piece…**, and its row is there for you
to recognise. A copy you described beyond its stamp in its own dialog — its stamp given a format of
its own — is marked *several stamps*: it repeats through the condition step, onto **one** tile, and
with several tiles ticked its row is listed only (*repeated one tile at a time*). Where two otherwise identical intakes differed only in something the row does not
show — a certificate, a location, its ref, the lot — the **most recent** one stands for them, and it
is that one's answers you get.

The **picture** is why the list is worth its room. A number and an abbreviation say what you
recorded; the thumbnail says what the piece looked like, which is what you are holding this tile
against. Hover a row to see that piece at full size, the way hovering a tile on the strip works.

It is the companion of ticking, not a lesser version of it: tick the tiles when you can see the run
on the strip before you start, and use the list when you only discover the duplicate on reaching it.

**A set rather than duplicates: identify the tiles as the stamps of a checklist.** A card often holds
several — or all — of one set's stamps, and walking each through the browse popup says *this set, the
next value* once per stamp. Instead, **tick the tiles in the order the set reads**: while you tick,
each box shows the tile's **turn** — *1*, *2*, *3* — in the order you clicked, so the pieces can lie
anywhere on the card. Press **Work through N tiles**, then **As the stamps of a checklist…** — on
the right of the dialog's footer, directly before **Identify N tiles as one stamp**, since the two are
the two answers to *what are these tiles*. A single tile has no such button. When the AI has read the card, its
line may already show **✦ N sets on this card**: that band ticks a set's tiles and opens the run on
its checklist for you ([AI suggestions](ai-suggestions.md), *Sets on this card*), and with more than
one card the *Card scans* header's **✦ N sets in all scans** lists the sets of every card, a set split
over two cards as one (*Sets over several cards*).

**A run is built on a checklist, not on an issue.** An issue often has several checklists —
imperforate and perforated stamps collected separately, say — and each is identified separately too.
The browse popup opens to pick the **checklist**:

- **An issue with one checklist** has an **Its stamps, in turn** button, and that checklist is used
  without asking.
- **An issue with several checklists** offers one button per checklist and you press the one the
  card holds. With the **Checklists** control on **Tree** (the default), expand the issue: each
  checklist is a branch with its own **Its stamps, in turn** on its heading. On **Flat**, the
  buttons sit on the issue row — **Imperforate, in turn**, **Perforated, in turn**.
- **A checklist that spans issues** is offered on the row of every issue it covers.
- **An issue with no checklist yet** has a **New checklist…** button instead, which opens that issue's
  checklist editor: make the checklist, tick its stamps, and close the editor — the row then offers it.
- Pressing a stamp in a row picks the checklist too, where that says which: the row's only checklist,
  or the only one of the row's checklists holding that stamp.

A set whose issue is not in the catalogue yet is no detour — **+ New issue** works here as it always
does, and so does **+ New stamp** under it (a new issue's numbers start its checklist).

The next step has three columns. On the left is the tile in hand, in the usual viewer with every tool
a single tile has — zoom, front and back, the ruler, the perforation gauge and the watermark view —
and *Previous* / *Next* to step along the run. In the middle is **For all N tiles** (condition and
lot side by side, location with its ref, disposition, and certificate, format and tags under the same
**▸ More details** line as the condition step) and **the run**: every tile in turn with
the stamp it has taken, named by its catalogue-number chips with the main catalogue's highlighted. On the right is the tile in hand again: **its stamp** — the checklist's
stamps first, then the other stamps of its issue — and **its own details**.

Above the stamp list sit the tools of **the stamp the tile in hand has taken**, and they change as you
step along the run: **Edit stamp…** at the heading's end opens the usual *Edit stamp* dialog over that
stamp — what you typed in the run stays, and the rows read the stamp's numbers and values again after
**Save**; **thumbnails of the copies you already hold** of it open the comparison with the tile in
hand; and **Stamp photo** offers the tile's front as the stamp's photo. A tile with no stamp yet has
none of the three.

The window takes the whole browser window, so the picture gets everything the two columns beside it
leave.

- **When you opened the run from an AI button, each tile starts on the stamp the AI put first for
  it** — *Identify as the set…* on a card's AI sets band or in the *N tiles selected* window, or *Its
  stamps, as the AI read them* in the checklist picker ([AI suggestions](ai-suggestions.md)). Each
  tile takes the first of its ✦ rows in *It could be*, whenever that stamp is one the run can give
  it: a stamp of the checklist, or of the issue it covers. This start wins over the two below as soon
  as one tile is placed. **A checklist you pick yourself is never placed by the AI**: the run starts
  by the two rules below and keeps your tick order, even when the AI has read the tiles. A tile the AI put on another issue's stamp, or that
  was not read, starts with **No stamp**, and its row names what the AI put first. **The rows follow
  the catalogue**, not the card: a set that sits backwards on the card, or over two strips, is
  listed in the checklist's order, so you type the values down a price list; tiles on another stamp
  of the issue come after them and tiles with no stamp last, and the copies are created in that
  order. A run on a checklist you picked yourself keeps your tick order. Each placed row
  says *✦ most likely* beside its stamp; a placement the AI was less sure of says **✦ possible —
  check** in the warning colour. The note above the run counts them — *✦ Placed by the AI: 12 of 12
  tiles — 12 most likely, 0 to check* — and the footer adds *✦ 12 placed by the AI*. Nothing is
  created until you press *Identify*, so look down the run at each pair of pictures. On the right,
  the AI's line for the tile in hand says what it put first and why, and the stamp list marks the
  AI's rows with ✦. A correction works as it always does; *Back to the AI's stamp* undoes it for one
  tile, **✦ Place as the AI read** for the whole run, and **Assign in turn** leaves the AI's
  placements for the checklist's order.
- **When you ticked as many tiles as the checklist has stamps, the tiles take them in turn** — the
  card holds the whole set. They go in the checklist's own order — the order its issue's
  **Checklists…** editor shows, whether or not you ever rearranged it — the first tile you ticked
  the first stamp, the second the second. Whatever the checklist holds is the sequence, **variants included**: a checklist
  of imperforate variants is a run of imperforate variants.
- **When you ticked fewer, or more, the run starts with nothing assigned** — you have a scattering of
  the set, and taking turns would put almost every tile on a wrong stamp. The first tile is in hand,
  and the note above the run says why — *5 tiles, 12 stamps on the checklist, so the run starts with
  nothing assigned*. **Press the stamp the tile in hand is**: it is assigned, and the next tile without
  a stamp comes into hand at once, so it is one click per tile. **Assign in turn**, beside *The run*,
  gives the tiles the checklist's stamps in order after all — with fewer tiles than stamps, the first
  ones. Which start the run gets is decided once, as the step opens: taking a tile out of the run
  afterwards does not change it. A checklist with no stamps yet starts in turn, so the stamps you add
  to it reach the tiles.
- **Correct a tile by clicking it and pressing the stamp it really is.** **Any stamp of the issue can
  be chosen**, not only the checklist's: under *On the checklist* come the checklist's stamps, and
  under *Other stamps of …* the rest — so the perforated piece in an imperforate run still has
  somewhere to go. **Both parts are trees, as on the Issues list**: a stamp's variants are nested under
  it, and a stamp with variants of its own says *— unknown variant*. A variant of a checklist stamp
  is listed under it in *On the checklist* even when the checklist does not hold it, marked **not on
  the checklist**. The caret beside a stamp folds its variants away; everything starts open, and the
  branch holding the tile in hand's stamp opens again when that tile comes into hand. *Back to its turn* undoes a correction. A correction does not move the tiles after
  it, and whenever you pick a stamp while some tile still has none, the next such tile comes into hand.
  With none left, the tile in hand stays.
- **Clear assignments**, beside *The run*, leaves every tile without a stamp and puts the first tile in
  hand, at any point — the note above the run counts the tiles still waiting, *5 without a stamp*.
  **Assign in turn** puts the whole run back on its turns; *Back to its turn* does it for one tile.
- **Stamps already used in the run are marked** on the right with the tile that took them — *taken by
  #3* — so you can see what is left. A taken stamp can still be pressed.
- **Hide assigned (N)**, above the stamp list, takes the stamps other tiles have out of it, so a long
  checklist shows only what is still left — *N* says how many. It is off at first and remembered for
  the next run. The tile in hand's own stamp always stays, a stamp stays while any of its variants is
  still listed (so a variant never appears without it), a stamp disappears the moment another tile
  takes it and comes back when that tile is cleared or given another, and a part of the list emptied
  by it says *all assigned*. Turn it off to pick a duplicate.
- **Two tiles on the same stamp is allowed** — duplicates are real — and the run says *Same stamp as
  #3* so a slip is noticed.
- **A tile on an umbrella is flagged.** Checklists often hold a stamp that has variants of its own
  (a variant with sub-variants counts too), and a tile that takes one is on the umbrella rather than
  on the variant it really is. Its row carries an amber **umbrella** flag, and the note above the run
  counts them — *4 on an umbrella* — so you need not scroll a long run to find them. Pick the variant
  on the right and the flag goes at once. It is a signal, not a block: *Identify* still works, and a
  tile left on an umbrella becomes an unknown-variant copy, which is right when the picture cannot
  tell the variant.
- **More tiles than stamps leaves the extra tiles with no stamp.** Give each one a stamp, take it out
  of the run with the small **×** at the end of its row (nothing is deleted: it stays ticked on the
  card, and *Taken out* puts it back; Tab passes over the ×; the last row left has no ×, since
  **Back** is what leaves a run of one), or add
  the missing stamp with **+ New stamp on this checklist** — it joins the checklist at the end, and a
  tile still waiting for its turn takes it. (A checklist spanning issues has no such link: add the
  stamp from its issue first.)
  Nothing can be confirmed while a tile in the run has no stamp.
- **Copy details are set once and overridden per tile.** Tick a field under *its own details* and that
  tile keeps its own value — its row says *own condition*, for instance — and changing the shared
  value afterwards does not touch it. Untick it to follow the run again.
- **Every row shows the tile beside the stamp it is linked to** — the tile's picture first, the
  stamp's own picture second, at the same size — so a tile on the wrong stamp shows down the column
  without looking anywhere else. A stamp with no picture of its own shows an empty frame saying so;
  it never borrows another stamp's, not even the one its variant belongs to. Rest the pointer on
  either to see it enlarged; **press either to open both enlarged side by side**, with the tile's
  back beside its front when one is paired. *‹* and *›* — or <kbd>←</kbd> and <kbd>→</kbd> — step to
  the next row's pair, taking that tile in hand. Give a row another stamp, or take a tile out, and
  its pictures change at once.
- **Every row shows its tile's condition as the coloured chip** it has on every list, and its
  certificate as a second chip when it has one — so a run of tiles marked in mixed conditions reads
  down the column at a glance. A tile following the shared condition draws the same chip as one with
  its own, and the chip changes the moment either value does; a row with no condition yet says
  *no condition*.
- **Every row with a stamp shows what you already hold of it**, on a second line, worded as the
  single tile's line is — *You hold 2: 1 in collection (MNH) · 1 for sale (MH)*, with copies on their
  way or being sorted in clauses of their own — the ones being sorted split by the disposition each
  was given, *to collection*, *to sale*, *to trade* or *not decided* — and *You hold none of this
  yet* when there is none.
  *Compare with it…* opens the same comparison as for a single tile, with that row's tile on the
  left — and from there, the copy number above the right-hand viewer opens a held copy's own page in
  a new tab. The line follows the row's stamp: a correction reads the new stamp at once, and a row cleared
  to *No stamp* has no line. Copies this run is about to create are not counted until you confirm it,
  so two tiles of one stamp each show the same holdings, under the *Same stamp as* mark.
- **The tile's disposition is on the same line**, as the chips *In collection*, *For sale* and *For
  trade* — so you decide keep or sell right where you see what you hold. A row starts on the shared
  disposition from *For all N tiles*; pressing a chip makes it the tile's own, exactly as ticking it
  under *its own details* does, and the row then says *own disposition*. As everywhere in the run,
  *In collection* stands alone and *For sale* and *For trade* combine. Tab passes over the chips,
  so it still goes from one catalogue value to the next.
- **Each row can replace a copy you hold**, as a single tile can: when the row's stamp has a copy in
  your collection, the **Replaces** button beside the row's disposition chips opens the same picker,
  and the copy you choose makes *In collection* — and nothing else — the row's own disposition. Each
  row has its own; two rows cannot replace the same copy. Give the row another stamp and its choice
  goes with the old one.
- **Every row says its tile's [perforation](#the-perforation-read-off-the-scan)**, as it was read off
  the scan or corrected. When it does not fit what the row's stamp states, the row says so — *Perforation
  14 × 14, comb or harrow — the stamp states 11¼* — which is a tile on the wrong stamp, or a variant.
- **Where a stamp states a perforation or a watermark, what was read off the piece marks it**, exactly
  as it does on a shortlist: the tile's perforation does it by itself, a run you gauge in the viewer
  takes its place, and for the watermark you say which one you see.

The footer says how many copies will be created before anything is; **Identify N tiles** creates one
copy per tile, each of its own stamp and each keeping **its own pictures**, numbered in the order you
ticked. If any tile cannot be worked — dealt with meanwhile in another tab, say — the whole pass is
refused and nothing is created.

**Catalogue values while the catalogue is open.** Once a condition is chosen, every row of the run
has a **catalog value** field for your primary catalogue, for that tile's condition and certificate,
so you can copy a column of numbers off the catalogue page without selecting any tile first:

- **Each row reads on one line**: its position in the run, the tile's picture and its stamp's, the
  stamp's catalogue number, the tile, its condition (and certificate), and the value. Rest the pointer
  on a picture to see it enlarged; pressing one takes that tile in hand and opens both pictures
  enlarged, but leaves the cursor where you are typing.
- **The rows follow the run**, which is the order the tiles take the checklist's stamps in — the
  order you read the values off the page.
- **The cursor starts in the first value field**, in run order, with what it holds selected — so you
  can start typing at once. If the values are still being read as the dialog opens, the cursor moves
  there as soon as the field appears, unless you have already clicked or typed somewhere else.
- **Type straight into the field and press Tab for the next value**, Shift+Tab for the previous one.
  Nothing else is visited between two values, and **Tab from the last value goes to *Identify***,
  never to *Back*.
- **Enter in any value field identifies the run**, as clicking *Identify* does. **If some rows still
  have no value, Enter asks first**, saying how many: *Identify anyway* (or Enter again) goes ahead,
  *Go back* (or Escape) puts the cursor in the first empty value field. Clicking *Identify* does not
  ask — the footer already says how many values are missing. While the run cannot be identified
  yet — a tile without a stamp or a condition — Enter does nothing, as the button does nothing.
  **With one row, Enter never asks**: one tile — or the last row left of a longer run — is
  identified at once, value or no value, since there is no other row to overlook.
- **The row you are typing on is the tile in hand.** Moving into a row's value — Tab, Shift+Tab or a
  click in the field, and the same for a variant's price or a chip on the row — highlights that row,
  shows its tile in the viewer on the left and its stamp on the right, so each value is checked
  against the stamp it is for. The cursor stays in the field and nothing is assigned; Tab from the
  last value to *Identify* leaves the last tile in hand. The **×** that takes a row out does not.
- **One value per stamp in a condition and certificate.** Where several tiles share one, only the
  first of them in the run has the field; the others show the same value and say which row it is
  typed on (*as #1*), and Tab skips them. Give such a tile a condition or certificate of its own and
  it gets a field of its own; change a tile onto a combination an earlier row already has and its
  field becomes the shared kind.
- Values already on file are filled in and can be typed over. **A field with no value yet is framed
  in amber**; the note above the run counts them.
- **What else is on file is one press away, on a line under the row's value** — the same line the
  condition step shows under its *Catalog value* field. When your primary catalogue has a value
  for the row's condition in an **older edition** and none in the current one, the line shows it with
  **Use**, which fills the row's value as typing would. **All values on file · N** opens the same
  list of every value recorded for the stamp, with **Use** per row and the current edition
  highlighted. A value in another currency has no **Use**; a row with nothing on file shows no line.
  Only the row that carries the field shows the line — not a row that says *as #1*, and not a row on
  an umbrella, whose variants are priced under it.
- `1,50` and `1.50` are both accepted. The figure is always the single's, whatever format you file
  the piece as.
- **The whole run's values arrive together** — every row's field and every umbrella's variants at
  once, however many umbrellas the run holds; until then each row says *Reading…*. Reassigning a
  tile or changing a condition reads only the rows that changed: the others keep their fields and
  whatever you typed in them.
- **A tile on an umbrella asks for its variants' prices** — one tile or one of several —
  because the catalogue prices each variant rather than the stamp. Under a row on a stamp with
  variants of its own comes one line per variant down its tree, indented as the tree is and labelled
  by its catalogue number, each with a price field lined up under the row's value — for the same
  catalogue edition and the row's condition and certificate. The row itself shows what the variants
  roll up to, read-only: the lowest of their prices, marked `≈` since it is computed, or a price
  recorded on the umbrella directly shown plainly. An umbrella further down the tree shows its own
  roll-up the same way. Above the variants it says how many are still unpriced, and **Full grid…**
  opens the [variant price grid](variant-prices.md) for every other condition, certificate and format.
  - **Tab goes through the variants' prices in order, then on to the next row**, with nothing in
    between.
  - Two tiles on the same umbrella in the same condition and certificate share its variants' prices:
    the second row shows the umbrella's figure and says which row they are typed on (*as #1*). A
    variant whose price an earlier row already asks for — a tile on that variant itself, say — shows
    it the same way, so no price is asked for twice.
  - The note above the run counts an umbrella's row as having **no value yet** while none of its
    variants is priced, and still counts it *on an umbrella*.
  - The variants' prices are saved with the rest of the run's values, before any copy is created.
  - **A stamp that can also be the main type** shows its **main type** row first and, under it, a
    row marked **unsettled**: the price of a copy not yet settled between the main type and its
    variants. Left empty it means the cheapest of the rest, so an empty unsettled field is never
    framed in amber, is not counted as a missing value and is not where *Go back* puts the cursor.
    What you type there is saved with the run's other values when you press **Identify**. A stamp
    without that option shows its variants as before.
    The tile still becomes an unknown-variant copy of the umbrella, valued at the lowest of its
    variants' prices.

Values are saved before any copy is created; if saving one fails, nothing is created and you can
correct it and confirm again.

The list is read from the card itself, not remembered for the length of a sitting: reload the page,
come back tomorrow, open the next batch of the same order — the identifications are still there. It
spans **every batch of the order** (or, for a card that belongs to no order, of the collection),
because the same stamp turns up on the next sheet of the same lot. A copy you have since deleted
drops off the list by itself.

It is the *stamp* that this saves you. Everything else *For all tiles* asks — condition,
certificate, location, disposition, the lot — already comes back on its own from the last
copy you took in; the stamp deliberately does not, because the next tile is normally a different one.
So the whole of "the same again" is *and the same stamp*, and it is worth a press rather than a walk
through the browse popup.

It **fills the step and stops at the ordinary confirm**. Nothing is created by the press itself: you
see what is about to be made, with the picture of this tile beside it, and press **Identify the tile**
as usual — a consumed tile has no undo short of deleting the copy it became. What it fills is **that
identification's** answers rather than your usual defaults, which is the point: the two differ
exactly when you have changed something for this card. **Back** takes you to the browse popup and
drops the repeat, so the stamp you pick instead arrives at your ordinary defaults.

The **catalogue value** field is the one thing it does not fill, and does not need to: that figure is
a fact about the stamp, so the field already shows what you recorded for this stamp in this condition
the first time round.

**You can open the next tile straight away.** Once a tile is saved its window closes and the strip
shows it as identified. The order's figures and its lots, and the bell, catch up a moment after you
close the last tile, so that the next tile's picture does not wait for them.

**The piece stays on screen for the whole of identifying it.** Choosing *Identify as a new copy*
used to leave the picture behind on this dialog: the browse popup, any issue or stamp you created
inside it, and the step that followed all showed nothing of the tile, so *used or mint?*
was answered from memory — forty times per card. Now the tile comes with you. It is the **same
viewer** you have here, beside each of those dialogs rather than above them: wheel or `+`/`−` to
zoom, drag to move, `0` to fit, `1:1` for the scan's own pixels, and **Front / Back** where the
batch has both — which is half of what condition is judged on, gum and hinge marks being on the
back. Each step opens fitted to its own panel; the zoom you set is kept across a front/back flip,
as it is here.

The **identify screen** takes the whole browser window too. It has two columns beside the picture —
the answers and the run in the middle, the stamp and the tile's own details on the right — so the
picture is narrower there than in this dialog, and it moves as you step from one to the other; a
tall stamp is shown as large as before, a wide piece somewhat smaller at **Fit**. This is the same
for one tile and for several.

The **condition step**, where it still opens, is the same size as this dialog — the whole browser
window, less a narrow margin — so moving from one to the other does not resize anything. Its form keeps a fixed column, wide
enough for *Faults* and *Tags* side by side, and the piece takes the rest, so at **Fit** the piece is as large as the window allows; on a small window the
picture gives way before the form does. Without a piece to show, the step is its usual form, in two columns: the piece's description on the left, where it goes and its photos on the right.

**A wrong number on the stamp? Fix it without leaving the screen.** On the identify screen — one
tile or several — **Edit stamp…** sits beside the stamp on the right: *The stamp*, or the tile in
hand's *its stamp* in a run of a set. It opens the same *Edit stamp* dialog as everywhere else —
numbers, name, dates, prices — over that stamp. What you have already answered stays as it was, and
after **Save** the rows show the new numbers and the catalog value fields read the stamp again. In
the condition step the button is at the right end of the box that names the stamp, and works the
same way; it is there for a single stamp — a whole set and a piece carrying several stamps have no
one stamp to edit.

**The catalogue lists variants you have not entered? Add them here too.** When the window is
identifying one stamp, **Add variants…** sits beside *Edit stamp…* in *The stamp*. It opens the same
*Add variant range* dialog as the stamp picker's **+ range**, under that stamp — or, when the stamp is
itself a variant, under its parent, so `1144b` lands beside `1144a` — with the tile beside it. Type a
single suffix (`a`) for one variant, or `a,b` / `a-c` for several. Once the stamp has variants, a
**Which one is it?** line above its card lists the stamp (*not sure* — a copy whose variant is not
settled) and each of its variants; press one and the whole window turns to it — the title, the row,
the catalog value, the copies you hold and the stamp photo — while condition, location, disposition
and each tile's own details stay as you set them. After adding **one** variant the window turns to it
by itself; after adding several, the new ones are marked *new* and the line waits for your pick.
Tiles identified as *one of several possible variants* keep that set: there is no *Which one is it?*
line, and *Add variants…* only adds.

It appears **only where there is a picture of that piece** — which means the scan-tile path and
nothing else. Adding stamps by hand shows no picture at all, and deliberately does not fall back to
the stamp's catalogue photo: that is a picture of *a* specimen of the stamp, not the one in your
tweezers, and beside a condition field it would invite reading a condition off the wrong stamp.

A **note** on a discard is optional and written afterwards: click the discarded tile again and the
same dialog has the field. Worth doing on the piece whose reason you will not remember in a month
(*thinned*, *faked overprint*), and worth skipping on the forty that were simply junk.

**A tile that became a copy says which one.** Click it and the dialog shows its pictures — the very
images the copy now owns — the copy's number, the stamp it was identified as and its condition,
which is enough to check it against the piece in your tweezers without going anywhere. **Open copy**
in the footer takes you to it when you want it, and being a real link it opens in a new tab on
ctrl/cmd+click, so you can look at the copy and keep the card you are working. If the copy was
deleted later, the dialog says so: the images went with it, and the tile stays as the record that it
was worked through.

**Got it wrong? Identify it again from the tile.** **Identify again** sits beside *Open copy* and
runs the **whole identification** a second time — the same catalogue picker, then the same identify
screen, with the piece on screen throughout, exactly as identifying it the first time did. Being wrong about
which stamp a piece is usually means being wrong about what you read off it, so the correction can
say everything the identification said: the stamp, the condition, the certificate, the format, the
location and its ref, the dispositions, and the catalogue value while the paper catalogue is open at
the right page.

A **loose stamp** is corrected in the ordinary picker and on the **identify screen** — the one a
first identification uses, with the tile as its one row. A stamp picked, or **Several possible
variants…**, opens it. A **piece** — a cover or a fragment — is corrected as a piece: the picker
opens as *Identify as a piece…* does, with the stamps it carries already ticked in their order, and
the condition step opens as a piece's on its list, its format and the rest of its answers. Untick a
stamp to take it off, tick another to add it; **Change the stamps on this piece…** is where
quantities, formats and the order are changed. A copy that is no piece but carries more than its
one stamp — a quantity or a format given to its stamp in the copy's dialog — keeps the condition
step as well. To turn a piece back into a loose stamp, or a loose stamp into a piece, use the copy's
own **Edit** dialog.

Three things differ from a first identification. The picker marks the stamp the copy is pointing at
now as **current** on its own row, so you can see what you are replacing while you choose the
replacement — and you can still create the issue or the stamp on the spot if the right answer is not
in the catalogue yet. The screen opens on **what the copy is now** rather than on the choices
remembered from the last card — *For all tiles* holds the copy's condition, certificate, format,
location with its ref and dispositions, with no *last used* label, and nothing is taken from marks —
so every field you were right about is already correct and you change only what was wrong, there or
under the tile's own details; an emptied field is you clearing it, so choosing no certificate takes
it off the copy. And every sentence says what will happen: the title reads *Identify the tile again
as …*, the line at the bottom *The copy is changed to … No new copy is created.*, and the confirm
**Save the identification**, because nothing is created: the copy keeps its number, its lot and its
images, and a changed stamp is written into its refinement history exactly as the same correction
made from the copies list is.

**What a correction does not change is not asked.** There is no **Lot**, and that is deliberate: a
copy takes its cost basis from its lot, so moving it between lots is a decision about money rather
than about what the piece is. Use the copies list for that. There are no **Tags**, no **Faults**
and no **Value modifier** on the screen: those are changed on the copy, in its own dialog. And there
is no **Replaces…**: a copy that takes another's place is recorded under
[Replacing a copy with a better one](inventory.md#replacing-a-copy-with-a-better-one). The copy being corrected is the piece in your hand, so it is left out of the copies held
that are shown beside it. Everything else — the piece two squares along settling the shade, the
gauge reading 14 rather than 14½ — you can now answer without leaving the card and hunting that one
copy down among the parcel's hundreds.

**Worked tiles stay where they are.** The strip is a map of the card on your desk — tile 7 on screen
is the seventh piece on the stockbook — so nothing disappears or shuffles up as you go, which is what
lets you keep matching a tile to the piece in your tweezers.

**The tiles still waiting are the ones that stand out.** A tile nobody has dealt with wears a
coloured edge; a tile you have finished with lets its picture step back and takes a small mark in
the strip above its picture saying what became of it — a **tick** for one that became a copy, a
**crossed circle** for one you discarded, a **pause mark** for one you set aside to check. Every tile
keeps that strip clear whether or not it is currently wearing a mark, so nothing sits on the scan
itself: a box over a corner of a stamp can read as a torn one, and the scan is what you judge
condition from. The mark is a shape rather than a shade of the picture, so it reads the same on a
pale stamp as on a dark one, and the ends
never look like more and less of the same thing: one piece became something, one deliberately became
nothing, and one is still to be identified. A tile set aside keeps its picture at full strength and
its own coloured edge, because it is still work — only not work for right now. The label underneath
still gives the copy number, which is what you read when you want the detail rather than the glance.

#### A better picture for the stamp

The stamp's own photo usually comes from the first copy identified as it, and the first copy is
often a poor one. The identify screen has, under *The stamp* on the right, a **Stamp photo** section that shows the stamp's current photo, or *No photo*, beside the tile's front, with
**Use the tile's front as the stamp's photo** — and so has the condition step, where it still opens. The box starts ticked when the stamp has no photo,
which is the automatic first picture made visible. It starts unticked when the stamp already has
one, so a photo is only ever replaced when you tick the box. The **ⓘ** beside *Stamp photo* sums up what
ticking it changes.

- Ticked, the tile's front **replaces** the stamp's main photo when the identification completes.
  Nothing else of the old main photo is kept on the stamp. A photo taken from a copy is still on
  that copy.
- A stamp **above** it in the variant tree changes too, but only where it shows **that same
  picture**. That is normally the poor photo your first copy passed up to it. Where it has no photo
  at all it gets this one. Where it shows a different picture, such as a sibling variant's or one
  you chose yourself, it is left alone, and so is everything above it.
- Rest the pointer on either picture to see it enlarged, as on any other thumbnail — the choice is
  about centring, colour and the cancel, which the small squares cannot show.
- With several tiles ticked as one stamp, every tile's front is shown. Click the one you want.
- Identifying tiles **as the stamps of a set** asks per stamp: the section sits above the stamp list
  and belongs to the stamp the tile in hand has taken. A stamp you never look at keeps the default —
  its first picture when it has none, nothing otherwise.
- A piece given a **format** (a pair, a block) is not offered, because its picture is not a picture
  of the single stamp. Among several tiles, only those left as singles are shown.
- A piece carrying **several stamps**, or filed as a **cover** or a **fragment**, has no Stamp photo
  section at all: its picture is of none of its stamps, so it never becomes any stamp's photo — not
  even the automatic first picture of a stamp that has none. Adding a second stamp, or choosing a
  cover format, takes the section away; going back to one stamp in no format brings it back.
- **Identify again** offers the same choice for the stamp you correct the piece to.

#### Comparing a piece with a reference

A variant — or a forgery — is often told apart by laying the piece against a picture of the real
thing. [Reference photos](collections.md#recording-a-forgery) hang on the stamps themselves: a
genuine reference on the stamp, a forgery's on the forgery stamp beneath it. **Compare** puts the
piece in your tweezers beside them, without leaving the identification.

It opens from three places, whichever you are looking at when the doubt arises:

- the **compare** button beside a stamp on the tile's **It could be** list;
- **compare** on a stamp's row in the browse popup, while you are identifying a tile (or adding to its
  list);
- **Compare with references…** in [Identify variant](inventory.md#identifying-a-variant), for a copy
  you already hold.

On the right is every reference of that stamp **and of every stamp under it** — its variants and its
forgeries — laid out as the tree has them, each labelled by its numbers and its subtype chip. Click
any picture to compare with it instead; <kbd>[</kbd> and <kbd>]</kbd> step to the previous and next.
With a run of tiles ticked, or a copy with a front and a back, the buttons at the top choose which
picture of yours is on the left.

**Align first.** In **Landmarks** the two pictures sit side by side. Click a point on yours — the
corner of a frame line, the tip of a letter — then the same point on the reference, and do it again
somewhere far from the first. Once both pictures carry their two landmarks the reference is laid
exactly over yours, and the line above the pictures says how much it had to be enlarged or reduced:
*the reference is drawn at ×1.034*. That figure is **measured, not set**, and it is what to look at:
a photographic forgery is often printed a few percent larger or smaller than the real stamp. It
compares the two pictures' own pixels, so compare it between references rather than reading it as a
size. Drag a landmark to move it, drag elsewhere to move the picture, and zoom with the wheel to place
them precisely. Your landmarks stay when you switch to another reference, so each new one needs only
its own two — and a reference you have already aligned is aligned again as soon as you pick it.

Then choose how to look at the pair:

- **Opacity** — the reference over yours, see-through; the slider sets how much of each shows.
- **Curtain** — yours on the left of a line, the reference on the right; drag the line across.
- **Difference** — where the two agree the picture goes dark, and whatever differs lights up.
- **Flip** — one picture at a time in the same place; press <kbd>T</kbd> to flip.

**By hand, when the landmarks cannot be found** — a blurry auction photo often has none worth
clicking. **Move by hand** lets you drag the reference into place, the degree buttons take out a skew,
and **Smaller** / **Larger** adjust its size. An alignment made this way is marked *aligned by hand*
and shows **no** figure: a size you adjusted by eye is not a measurement. **Undo by hand** goes back to
the landmarks.

The tool is deliberately sensitive — it shows every difference, including ones that turn out to be
the lighting or the camera — and it never gives a verdict. What you decide is the identification
itself: identify the piece as the forgery stamp, or as the genuine one. Nothing in the comparison is
stored.

#### Pieces you cannot identify from the picture

Some variants are not settled on a screen at all. A watermark needs the tray or the lamp, two shades
of one blue need the colour key, a paper difference needs the reference album. Settling one the
moment it turns up means getting up from the desk once per stamp — which costs far more than the
identification it serves.

So **set it aside to check** and carry on. The value is not the mark on the tile; it is that the set
aside pieces **collect**: ten cards of one parcel at three doubtful pieces each is thirty, and thirty
is a sitting. You make the trip to the colour key once.

They gather on the order itself. The Card scans header grows a second chip beside *N tiles
unidentified* — **N to check** — and pressing it narrows the strips to exactly those pieces, across
every card of the parcel, each one still in its own card's strip and its own position on it, which is
what tells you which card to pull out of the tray. Each batch's summary line counts them apart too:
*12 waiting · 3 to check*. Both are work you still have; only one of them is work you can do now.

Sitting down with the lamp, click any of them: the note you left is the first thing in the dialog,
and the identification is right underneath it — a set-aside tile is identified exactly like any
other, with no un-parking step in front of it. It also still has its **tick box**, which is the point:
five pieces that turn out to be the same variant are settled in one pass, and the sitting where you
finally tell them apart is precisely the sitting where that happens.

**Write down what it could be — before you set it aside.** Finding out that a piece cannot be
identified from its picture is not free: to know that a watermark or a shade is what decides it, you
have already worked out which stamps it could be. Every tile still to be identified carries a line
for exactly that — **Cannot tell? List what it could be…** — which opens the same browse popup you
identify from, with the piece beside it. That popup **stays open**: pick the two or three stamps it
could be one after another (they appear beside the picture as you go), then close it and press **Set
aside to check**. You never have to come back into the tile to write the list down. A stamp you have
already added is **marked in the tree** — its row is tinted and carries a *shortlisted* chip — so you
can see at a glance what is on the list without leaving the popup; pressing it again is harmless.

Each stamp you add becomes a row on the tile — the picker's own row, with its picture, its catalogue
numbers, its price and how many copies you already hold, which is what you actually compare a piece
against under the lamp. Coming back, pressing one **identifies the tile as that stamp**, going on to
the identify screen and its confirm — and **Back** there brings you back to the tile, with its list
as you left it, rather than to the stamp picker you never opened. The same goes for a stamp the AI
suggested. The × beside a row rules a possibility out when the lamp
settles it. Nothing is forced: **Identify as a new copy** is where it always was, one click away, for
the piece that turns out to be neither of the stamps you shortlisted it to. The list also shows under
the tile on the strip, which is what makes a sitting plannable — five pieces narrowed to the same
pair is one comparison, not five.

**An AI assistant can write the list for you.** Connected to your collection, an assistant such as
Claude can look at a card's waiting pieces and put on each one's list the stamps of **your**
catalogue it could be — the same rows, read the same way; it never identifies a piece, so the click
stays yours. How to ask for it, and how to measure first how often it would have been right on cards
you have already worked through, is in
[Connecting an AI assistant](agent-api.md#suggesting-what-a-card-scan-tile-could-be).

**Often you do not need to set the piece aside at all, and the app will say so.** If everything on
your list is a variant of one stamp — *it is Mi 200, but is it watermark A or B?* — then Stamporama
already has a better answer than a tile in a tray: identify it as **Mi 200** itself. The copy is
created, marked *variant not yet known*, valued cautiously, given its number and its place in the
box, and [**Identify variant**](inventory.md#identifying-a-variant) settles it whenever you get to
the lamp — with the change recorded on the copy. A line offers exactly that, once and quietly: under
the list, and again in the *what to check* box the moment you press **Set aside to check** — which is
the better moment to read it, since it is cheaper not to put the piece in the tray than to take it
out again. It changes nothing on its own: the piece stays where you put it until you press it. It
appears only for
true variants; a shortlist of *the base stamp or its overprint* is a different question — there the
base stamp is one of the answers — so nothing is suggested. That is what candidates are for:
possibilities that are not variants of one another, two different issues, or a base stamp you have
not settled yet.

**What was measured marks the list.** The [perforation read off the scan](#the-perforation-read-off-the-scan) marks it as soon as it is up: a stamp is ticked when its own perforation is within ¼ of the reading, and shown as not fitting from ¾ — what lies between is left unmarked, the reading being a rough one. With several tiles ticked, only what all of them agree about is marked. Gauging a perforation in the viewer beside it — the [ruler and gauge](#measuring-on-the-scan) — takes over from it while the gauge is there, and marks the stamps whose own perforation that fits, so a run of teeth counted on the piece answers *which of these is it* without you holding two numbers in your head. Each stamp on the list shows what it states, and the ones the reading fits are ticked. Two neighbouring gauges can both be ticked on the same reading: the tolerance is a quarter step either way, which is deliberate — the list is meant to narrow the question, not to answer it. For the watermark, where there is nothing to measure, the list carries a **Watermark seen** dropdown offering only the watermarks these stamps actually differ by; pick what you can see in the [watermark view](#looking-for-a-watermark) and the matching rows are ticked the same way.

Nothing here picks or writes anything. Marks are a suggestion drawn on rows that stay exactly as pressable as before, and identifying the tile is still your press on the stamp you settled on. A stamp that states nothing for an attribute is neither ticked nor ruled out — the app has no opinion where nothing was recorded — and if your stamps carry no perforations or watermarks at all, none of this appears. Fill them in on the stamps themselves ([stamp attributes](collections.md#stamp-attributes)) and it starts working.

Once the tile becomes a copy the list is gone, and so is the note: what the copy **is** is the
record from then on, and a change of mind later is written in the copy's own refinement history
rather than in a shortlist standing beside it. Putting a piece back in the queue clears both for the
same reason — the doubt is spent. A **discard** keeps them, since a discarded tile is the only
record of what a sight-unseen parcel held.

**A card with a piece set aside on it is not finished with**, and the app treats it that way
throughout: the batch stays in the live list rather than being put away, it is never marked done, and
if you have switched on the scan-retention setting below, its card scan is **not** swept — which
matters more than it sounds, since that scan is exactly what you came back to the piece for.

The close dialog names them too. A tile you set aside has deliberately left the *unidentified* count,
so nothing nags about it — and the moment before you freeze a lot's money is the one place it has to
be put in front of you again.

#### Batches you have finished with

A card whose tiles have all been dealt with is **set aside**. The Card scans section then shows only
the batches with work left in them, above a line reading *12 worked-through batches — show*. Press
it and they come back, each folded up into its own header line: its number, how many tiles it held,
how many became copies, how many you discarded, and the day you finished it. Open any of them with
the caret and every tile it ever held is still there, in the positions they had on the card.

Setting a batch aside deletes nothing. A strip is the record of a card that came into the house, and
for a stockbook bought sight-unseen the discarded tiles on it are the only record of what was inside
— so a worked batch is put away rather than thrown away, and the count above the list is always the
way back to it. Throwing one away is something only you do, and only when you ask (below). That is also why the count sits on the section itself: with every finished batch put away
there would be no batch header left to hang it on.

**The record is never deleted. The scan behind it can be, if you ask.** A finished batch's card scan
is the largest file this app keeps, and once every tile on the card has been dealt with the card can
never be cut again — so **Settings → Photos & storage** has *Keep card scans of finished batches*, which will
delete those scans after a period you choose. It is **off unless you switch it on**: a listing's
generated images can be made again, but a stockbook taken apart cannot be scanned again, so nothing
here is deleted on a schedule you did not ask for. If you do switch it on, the batch keeps its tiles,
its copies, its discards and their notes; its line adds **scan deleted**, and **Re-cut** stops being
offered, because there is no longer a card to draw on.

#### Deleting the scan of a finished card

After a few stockbooks an order is mostly cards you will never do anything with again. You can
delete them yourself — one at a time with **Delete batch** on the batch's own line, or several at
once with **Delete scans…** beside the *worked-through batches* count. That dialog is a table of
every finished card — batch number, card name, tiles, copies, discarded tiles and the day you
finished it — and deletes the ones you tick. Click anywhere on a row to tick it, Shift+click to tick
a range, or use the box in the table's header to tick every card shown.

- **It opens on the cards whose scan is still stored**, because deleting those is what frees space.
  A switch above the table also shows **Scan already deleted** — cards whose scan the retention
  sweep has removed — and **All**. Those cards can still be deleted: what goes is the batch record,
  its tiles and the discarded tiles with their notes, and it frees no space. Ticks are kept when you
  switch, and the button counts every ticked card.
- What the deletion does is spelled out in a red box under the table as soon as anything is ticked.

- **Only a card you have finished with can go**, once copies have been made from it. A tile still
  waiting, or one you set aside to check, is work not done — so **Delete batch** is greyed out on
  that card, and hovering it says how many tiles are in the way. Finish them, and the button comes
  back.
- **Deleting takes the card away completely**: the scan, the batch line and its tiles, the discarded
  ones and their notes included. It does not come back, and nothing can be cut from that card
  again — a stockbook that has been broken up cannot be scanned again. The confirmation says so
  before anything is deleted.
- **The copies made from it stay exactly as they are**, with all their photos. They just stop naming
  a scan on the lot's item list, as if they had been entered by hand.

This is always your own decision, card by card. The scan-retention setting above is the only thing
that ever deletes card scans on a schedule, and it leaves the batch in place.

Which batches are open is worked out from the work itself: **a batch with tiles still waiting
shows, and opens, by itself**, the same way a lot you add while the screen is open opens by itself.
Put a discarded tile back in the queue and its batch has something waiting again, so it comes back
to the list on its own; a batch with a piece set aside to check never left. Finish the last tile on
a card and it goes the other way — the strip leaves the list and the count above it goes up by one.

What is remembered between visits is only where you **overruled** that: a finished batch you opened
by hand is still open when you come back, while a batch that has finished since folds itself away
as it always would. So the rule keeps working as the work moves, and only your own decisions
persist.

**Batches are never reordered.** Batch order is the order the cards came in, and the pile on your
desk is in that order too — moving the unfinished ones to the top would break the one thing the
numbering is for. Revealed batches come back **in place**, among the live ones, not gathered at the
end.

Any chip on the section's own header — **N tiles unidentified**, **N to check** or **N discarded** —
does the same hiding for its own reason, so while one is pressed the count is not offered: one
question should not have two controls that can disagree.

The picture on a consumed tile is the copy's own front photograph — the same image, which moved to
the copy rather than being duplicated, so you will see it again on the copy's row below. The only
tile drawn empty is one whose copy you later **deleted**: its images went with the copy, and the tile
says so rather than showing a broken square.

The **N tiles unidentified** chip on the Card scans header is also a filter — press it to show only
the tiles still waiting, and the section opens if it was collapsed. It counts the whole **order's**
tiles, because that is what a card holds: pieces belonging to any of its lots.

#### Pulling the discarded pieces off the card

The third chip is **N discarded**, and it is not about work left in the app at all. It is for the
minutes *after* you finish identifying a card: you pick the stockbook back up and take out the
pieces you rejected on screen. Press it and the strips show **only the tiles you discarded** — every
square is one stamp to pull.

It is drawn in the plain grey the other counts are not, because a discard is not something waiting
on you. It is a decision you already made, and the chip is the way to read it back.

Three things about it are chosen for the card in your hands rather than for the screen:

- **The order is the card's.** Tiles keep the positions they had on the sheet, and the batches keep
  the order the cards came in, so you walk each strip left to right against the stockbook in front
  of you. Nothing is sorted by when you discarded it.
- **Cards you had finished with come back.** A card is *finished* precisely because every tile on it
  reached an end — and a discard is one of those ends, so almost every piece on this list is on a
  card that had been put away. While the chip is pressed those batches are back in the list and
  drawn open. Release it and they fold away again exactly as they were.
- **The pictures are at full strength.** A discarded tile normally lets its scan recede, so the work
  still to do stands out. On this list there is nothing for it to recede from, and the picture is the
  thing you are matching against the stamp in your fingers — so it is drawn as brightly as any other
  tile, with the **note** you left underneath it. Click any square to read the whole note, or to put
  the piece back in the queue if you decide to keep it after all.

If nothing on the card was discarded there is no chip: the count only appears when there is
something to count, exactly like the other two.

**The chip is in the address bar.** Whichever narrowing is on shows as `?tiles=discarded` (or
`waiting`, or `parked`) on the screen's own URL, so a reload keeps it and the address can be sent to
another window. A link that names one wins over what this screen last remembered; a plain visit
falls back to the remembered one. Turning the chip off clears the parameter, and so does working the
last piece through — the chip retires with what it counts, and never leaves the strip narrowed to
nothing.

**A tile that matches no auction line is worth knowing about.** If an order came from a settled sale
and a tile turns out to be a stamp none of its lines described, the Card scans section says so. That
is not an error to correct: together with a line marked *not delivered*, it is exactly how the app
tells you the parcel differed from what you bid on.

#### Tiles and closing a lot

A tile is not a copy: it has no stamp, no catalogue price and no share of any lot's cost. The Card
scans header shows **N tiles unidentified** for the order and the close dialog repeats it — along
with how many pieces you have set aside to check, which nothing else nags you about — but
closing is never blocked by tiles — the cost split is correct without them. The dialog mentions them
because any of those tiles could still become a copy on the lot you are about to close. They survive
the close, discarded ones included.

### Identifying stamps (intake)

A large lot is rarely sorted in one sitting — you identify stamps into it as you work through
the parcel, often long after the money changed hands. Click the lot's **＋ Add stamps** button
(in its header, while the lot is open). This opens the same **browse popup** used across the
app: navigate areas and issues, and either

- pick a **single stamp** (creating the issue/stamp first if needed), or
- add a **whole set**, creating a copy for every stamp on one
  [checklist](collections.md#checklists). An issue with a single checklist has a
  **+ Whole issue** button on its row. One with several shows them, once expanded, as
  [branches](collections.md#checklists-as-branches) — each with a **+ Whole checklist** button on
  its heading — or, with the **Checklists** control on **Flat**, as one button per checklist on the
  issue row, named after it.

Expanding an issue whose stamps you want to pick one by one groups them by checklist as the issues
list does — or, on **Flat**, gives you the same **Checklist** filter — so a series collected two
ways can be narrowed to the set you are actually buying. The stamp rows read exactly as they do on the Stamps and Issues lists, the
**copies-held badge** and the [goal mark](collecting-goals.md) included, so you can see what you already have
before you even pick.

You are then asked once for the **condition**, an optional **certificate**, an optional
**storage location** — with an optional **in-location ref** (e.g. a page or pocket like
`A234`) once a location is chosen — and an optional **disposition**. Disposition shows the
three flags (**In collection / For sale / For trade**) as chips you click to toggle on the
spot; they preset where each created copy is headed. *In collection* stands alone: pressing it
clears *For sale* and *For trade*, and pressing either of those clears *In collection*; *For sale*
and *For trade* combine. All of these apply to
every copy created in that step. Your last choices — disposition included — are remembered and
pre-filled for the next stamp, so sorting a parcel into the same box, condition, and
disposition is quick. A remembered location is labelled **last used**; it is the one lot intake
last used, kept apart from the one identification and storing remember. When you are adding a **single stamp** you can also **attach
photos** to that copy right here (front/back plus extra images); a whole-issue intake creates
several distinct copies, so photos are offered only for single-stamp intake.

There is **no picture of the stamp** on this step when you are adding stamps by hand, and that is on
purpose rather than missing: the app has no photograph of the piece in your tweezers, and the
stamp's catalogue photo is a picture of a different specimen. Identifying a
[scan tile](#working-through-the-tiles) is the case where a picture of the actual piece exists, and
there it stays on screen beside every question.

If your collection defines [formats](inventory.md#pairs-blocks-and-other-multiples) — pairs,
blocks, strips — a
**Format** field sits beside the condition, defaulting to **Single**. A se-tenant pair or a block
of four is one collectible rather than several, and the moment you identify it is the moment you
know which it is; recording it here saves editing each copy afterwards, from memory, once the
sorting pass is over. It is offered for **single-stamp** intake only, the same rule photos follow
and for a stronger reason: a whole-set intake creates copies of many different stamps, and one
format could not be true of all of them. Collections with no formats defined never see the field.

Unlike the choices beside it, the format is **not remembered** — it starts at *Single* every time.
That is deliberate. A stockbook card is often all mint or all used, so remembering the condition
saves hundreds of clicks; multiples do not come in runs like that. If the format stuck, the one
block of four you enter would quietly mark every single after it as a block too, and a format you
never chose is much harder to spot than a missing one, which at least reads as *Single*.

#### The catalogue value, while the catalogue is still open

On the identify screen — a tile or several identified from a scan — the value is typed **on the
tile's row**, as described with the tiles above (*Identify as a new copy*): the cursor starts there
and Enter identifies. What follows describes the same field in the **condition step**,
which is how copies are added with no scan and where a piece still goes.

Straight under the condition row there is one optional **Catalog value**
field. Identifying a stamp is the one moment you already have the paper catalogue open at that very stamp, so entering the figure
costs you a field; entering it a month later means finding the stamp again, on paper and in the app,
from a list of hundreds. It is also what stops the `N unpriced` chip and the refusal to
[close a lot](#closing-a-lot) from ever coming up: both exist because prices are usually entered
long after identification.

- **One field, your primary catalogue only**, on its latest edition — the line beside the input
  names it, with the currency, and the condition and certificate the figure is for as their coloured
  chips, the same ones the copies list draws. The full [Set catalog value](#closing-a-lot) dialog, which prices
  every catalogue active on the area, is still on each copy's row for when you want the rest.
- **Optional, always.** Blank is the ordinary case, and nothing ever waits on it.
- **The cursor lands here when the dialog opens**, ready to type — the condition, certificate,
  location, disposition and lot all come back from the last copy you added, so this is the one
  answer that is genuinely new each time. It appears a moment after the dialog does, once the
  catalogue has been looked up; if you have already started changing the condition or typing
  somewhere else, the cursor is left where you put it. A value already on file is selected, so the
  first digit you type replaces it instead of being added to the end.
- **It is always the single's value**, whatever you picked in the format field beside it. Catalogues
  quote singles: a block of four is that figure times the block's factor, which is how the app values
  a multiple that has no price of its own. So the figure is filed against the condition and the
  certificate only, exactly where the **Set catalog value** dialog on a copy row puts it.
- If a value is **already recorded** for that stamp at the condition and certificate you have chosen,
  it is shown in the field and editing it replaces it — you never end up with two.
- **The figure belongs to the condition you typed it for.** Change the condition or the certificate
  afterwards and the field re-reads for the new one — which may already have a value of its own. A
  figure you had typed and not yet saved is not carried across, and the field says so rather than
  just emptying itself. Changing the format leaves it alone: it is not one of the answers the value
  is filed under.
- The field waits for a condition to be chosen, since the value is recorded against the pair.
- Collections whose area has no catalogue with an edition never see the field.
- **What is already on file is one press away**, on a line under the field. When your primary
  catalogue has a value for the same condition in an **older edition**, the line shows it — the year,
  the older-edition marker and the figure — with **Use**, which types it into the field. Once the
  current edition already has a value on file, that shortcut is left out. Beside it,
  **All values on file · N** opens a list of every catalogue value recorded for the stamp: those for
  the condition you picked first, then other conditions, certificates and formats, from every
  catalogue and edition, older editions marked. Rows from your primary catalogue's **current
  edition** — the one the field writes to — are highlighted and tagged **current**. Each has **Use** too. The list keeps one size and
  scrolls inside; Escape or a click elsewhere closes it.
  - **Use** only fills the field — you can still change the figure, and nothing is saved until you
    confirm the step. It always lands in your primary catalogue's latest edition, for the condition
    and certificate you picked, like anything typed there.
  - A value in **another currency** than your primary catalogue's is shown for reference, without
    **Use**: copying 12 EUR in as 12 PLN would give a wrong number that looks right. A `—` or `?`
    mark can always be used.
  - Change the condition and the line and the list follow it. A stamp with nothing on file shows no
    line at all.

The value is saved when you confirm the step. If saving it fails, nothing else happens either and
the message says why — a figure you read off the catalogue is not dropped quietly.

#### Pricing an umbrella's variants while identifying

Identify a card-scan tile as a stamp that has **variants of its own** — an umbrella, typically
because the picture cannot tell you which variant it is — and the catalogue in front of you lists a
price for each variant rather than one for the stamp. **On the identify screen** the variants'
prices are asked **under the tile's row**, one line per variant, and are saved with the row's value
when you press **Identify** (see *A tile on an umbrella asks for its variants' prices* above). **In
the condition step**, instead of the single field, the step shows a **Variant prices** section with
a price field for each variant, right there in the dialog; the rest of this section describes it.

- **One row per variant down the tree**, indented as the tree is. The stamp you picked has no row
  of its own: its value is in the heading. The fields are for your primary catalogue's latest
  edition, **narrowed to the condition, certificate and format** you have chosen in the step — the
  heading names the catalogue and shows the condition and certificate as their coloured chips, the
  format beside them. The **ⓘ** in the heading explains how the section saves. Change any of the
  three and the fields follow. Pick a condition first; the fields wait for one.
- **The heading shows the stamp's value and what is missing** — the lowest of its variants' prices
  (marked `≈`, since it is computed rather than recorded) and how many variants still have no price,
  for example *≈3.20 EUR · 2 of 5 variants unpriced*. Both update as you type, and both stay visible
  when you fold the section away.
- **Fold it or leave it open** with the arrow in the heading. The dialog remembers which you chose,
  so the next umbrella opens the same way.
- **An umbrella further down the tree cannot be edited**: its row shows what its variants roll up
  to. A price recorded on an umbrella directly is shown plainly instead (in the heading for the stamp
  you picked).
- **Tab** moves from one variant's price to the next and nothing in between. Amounts take a comma or
  a full stop and show two decimals when you leave the field. **Enter** saves the price and confirms
  the step.
- **Prices are saved as you enter them**, on their own. Going back or cancelling the identification
  afterwards does not undo them — a catalogue price is a fact about the stamp, not about this tile.
- On a format other than a single, a variant with no price of its own shows the value derived from
  its single's price (a dashed field). Nothing is stored until you type over it.
- **Full grid…** in the heading opens the [variant price grid](variant-prices.md) for the same tree,
  for pricing other conditions, certificates and formats, or for recording a price on the umbrella
  itself. What you save there shows up in the section when you close it.
- **A stamp that can also be the main type** (its *Can also be the main type* box ticked, see
  [Inventory](inventory.md#an-umbrella-that-is-also-the-main-type)) is different: the tile becomes a
  copy of the main type, so the stamp gets a row of its own, labelled **main type**, for the main
  type's price, above a row labelled **unsettled** for a copy not yet settled between the main type
  and its variants. The heading then shows the **main type's price** (plainly, never a `≈` rollup)
  and counts the main type with the variants, for example *0.50 PLN · all 2 types priced*. The
  cursor starts in the main type's field. The same
  **main type** and **unsettled** rows appear under such a stamp's row in a run of tiles identified
  as a set, and in the full grid.
- The same applies when several tiles are identified as one stamp. A stamp without variants keeps
  the single field. In a run of tiles identified as a set, a tile on an umbrella asks for its
  variants' prices under its own row — see *Catalogue values while the catalogue is open* in
  [Working through the tiles](#working-through-the-tiles).

The copies are
linked to the lot and marked **Ordered** — purchased but
not yet in hand, so they are deliberately **not** counted as *in collection* yet. (They
become part of your collection later, once received.) If the order is already **Arrived**
(or **Completed**) — the usual case when you identify a parcel piece by piece on your desk — the copies start
at **To sort** instead: they are in hand, just not filed yet, so they land beside the
siblings that **Mark arrived** already moved there. Either way they are not *in collection*
until sorted.

**What you already hold.** When you pick a **single stamp**, the dialog names it and adds one line
underneath saying what the collection already has of it — for example
*You hold 2: 1 in collection (MNH) · 1 for sale (U)* — or *You hold none of this yet.* Working
through a stockbook bought sight-unseen raises the same question on every piece (is this needed for
the collection, or is it stock?), and the line answers it without a trip to Inventory and back. The
**conditions** are listed because the count alone settles nothing: two copies mean something quite
different if they are both used. On this line they are *listed*, never ranked — `U` and `MNG` are
cancellation and gum, not two points on one scale, unless **you** have said so in a
[collecting goal](collecting-goals.md) (see *What your goals say* below) — so the judgement stays
yours, and the disposition chips are not touched by any of it: your
remembered choice still stands, because only you know that this whole stockbook is stock. A **whole
set** intake has no single stamp to report on, so the line is offered for single-stamp intake only —
the same rule photos follow.

**What your goals say.** When the stamp belongs to a [collecting goal](collecting-goals.md), a line
signed with the goal's name appears under *You hold* — one per goal — and changes as you pick the
condition, certificate, format, faults and catalogue value:

- *Goal “Poland 1918–1939”: missing from the collection* — with **To collection**, which turns the
  *In collection* chip on.
- *better than #123 (U), worth replacing* — with **Replace #123**, which does exactly what the
  *Replaces* button does (the pair is recorded when you confirm, and nothing moves until you finish
  it on Replacements), and **Keep mine**, which marks #123 *keep this one* so it is never proposed
  for replacement again. When several of your copies could be replaced, the button opens the usual
  picker instead.
- *better than #123: has the required certificate* — the two are of the same tier, your copy lacks
  the certificate the goal asks for at this value, and the piece has it. A piece in a worse
  condition never beats a finer copy for its certificate: the finer copy is the one to certify.
- *same tier as #123*, with a remark when one of the two has faults or the piece has the stronger
  certificate — with **Compare**.
- *you hold a better one: #123 (MNH)* — nothing to do.
- *#123 (FDC) is not on this goal's list: compare yourself* — a condition you left out of the
  goal's condition priorities is not ranked against the others.
- Before you pick a condition: *in collection: #123 U. Better would be: MNH, MH, MNG.*
- *The goal requires a photo certificate from 1,000 PLN; this copy has none* — the piece's value
  reaches a step of the goal's certificate rules. The certificate field is then shown outright
  instead of folded under *More details*. *No price: certificate requirement not checked* means the
  stamp has no catalogue value in this condition — type one in the field beside it.

The lines are **hints**. Nothing is chosen for you, your remembered disposition is left alone, and
nothing is saved until you press one of the buttons and confirm the step. In a run, each row has its
own lines, and the rows of the same stamp you have already marked *In collection* count as held, so
three copies of a missing stamp do not all read *missing*: the second is compared with the first. A
stamp in no goal shows nothing, as before.

*You hold* means **copies that have arrived and been sorted**. Copies you have bought but not yet
received are counted too — they are bought, and forgetting them is how you buy the same stamp twice
— but they are said **separately**, after the headline and with their own conditions:

- *You hold none · 1 on its way (MNH)* — a stamp won at auction and still in the post. This is the
  case worth spelling out: the copy is recorded, so a plain count would say *you hold 1* while you
  stand there with the only physical copy of it in your tweezers.
- *You hold 1: 1 in collection (MNH) · 9 being sorted: 1 to collection (MH) · 7 to sale (1 MNG,
  6 U) · 1 not decided (U)* — *being sorted* is a copy that has arrived and is not filed yet, which
  is both the other parcel on your desk and the piece you entered from this very stockbook ten
  minutes ago. Neither *held* nor *coming*, so it is neither.

Copies **being sorted** are split by the disposition you gave each of them when you identified it —
*to collection*, *to sale*, *to trade*, or *not decided* for one you gave none — each with its count
and conditions. So when the same stamp comes up again later in a large set of scans, the line tells
you that one of them is already going to the collection, without going back through the run. A copy
you gave two dispositions is counted under each. They still do not count towards *You hold*: a copy
going to the collection is not in it yet. Change a copy's disposition and the next piece or row
reads the new one.

**The collection stands out.** *In collection* is drawn as a green pill with a check mark, so it is
the first thing you see on the line, and a copy being sorted *to collection* gets the same pill with
a dashed outline — the same green card and dashed frame its thumbnail wears below the line. The
other dispositions stay plain coloured text.

Copies **in the post** or **on their way** carry no disposition, because a copy that has not arrived
has not been decided on yet — a copy won at auction has none at all until you sort it. No clause
says which order a copy belongs to — the useful fact is where it is. The line
counts the **same copies** as the copies-held badge on the catalogue lists (sold copies, copies you
no longer hold and copies that never arrived are left out of both); what differs is that the badge
gives one number and this line splits it, because *hold* is a claim and the badge is a count.

**Comparing with the copies you hold.** Often the question is not *do I need this* but *is this one
better than mine* — better centred, fresher colour, full perforations, a cleaner cancel — and that is
judged by looking, not by reading a condition code. So whenever the line says you hold something, it
ends with **Compare with it…** (or **Compare with them…**). It opens a window over the step, as
large as your browser window, split into two equal halves:

- **On the left, the piece you are identifying** — the scan tile, in the same viewer with its zoom,
  or, when you are not working from a scan, the photos you have added under **Photos** in this step
  (click one to open it full size). With no picture of it yet the left side just says so; the copies
  you hold are still shown.
- **On the right, a copy you hold**, in a viewer of the same size with the same **Front** / **Back**
  switch, zoom and **Fit**. With several copies, a **strip above it** picks which one is shown: every
  copy you still hold of that stamp, the ones **in your collection first**, then the ones for sale,
  for trade and with no disposition, then any not filed yet (*being sorted*, *in the post*, *on its
  way*), each with its copy number, condition and certificate chips, and its disposition — or, for a
  copy not filed yet, where it is. A copy with more pictures than a front and a back has **All N
  pictures of this copy…** under the viewer. The two viewers stay **exactly the same size** — the
  strip and that link take their room on both sides — so **Fit** opens two pictures of one stamp at
  the same scale. **Copy 0012**, above the viewer on the right, opens the
  copy shown there on its own page **in a new tab** — where it is filed, its faults, its offers, its
  history — so this window and the step under it stay exactly as they are.
- **The details of both, line by line.** Above each viewer a small panel lists **Condition**,
  **Certificate**, **Format**, **Faults**, **Tags** and **Location** — on the left as you have
  answered them in the step so far (or on that row of a series), on the right for the copy shown.
  Both panels have the same lines in the same order, and a line with nothing on it says *None*
  rather than disappearing, so you can read the two across. **At first only the lines that differ
  are shown**, tinted and marked with a dot — or, when nothing differs, one line saying so. Tick
  **Show all details** at the bottom of the window to see all six. Location is never counted as a
  difference, since a copy you hold is always filed somewhere else, so it shows only with all
  details. With nothing on one side to compare with, every line is shown. A long list of faults or tags ends in **+N**, with the full list on hover. The
  panels only show: change the piece's answers in the step, and the copy's on its own page.
- **Both are drawn at the same scale when both scan resolutions are known**, so a stamp that looks
  larger on screen is larger on paper, and **Fit** fits the larger of the two. The piece's resolution
  is its scan's; a copy's is known while its picture is still the crop of the scan it was identified
  from — a photo you uploaded or replaced afterwards has none. When either is not known, each picture
  fits its own viewer, and the bottom of the window says the two are **not to the same scale** and
  which one is missing its resolution.
- **Link zoom and pan**, at the bottom, makes a zoom or a drag in either viewer move the other to the
  same place of its stamp, so you can look at the same corner of both. It is off until you tick it.
  The **+**, **−** and **0** keys act on the viewer the pointer was last over.
- A copy you hold **without a photo is still listed** and says *No picture of this copy*, because
  leaving it out would look as if you did not hold it.
- Copies you **no longer hold** — sold, traded away, written off, never arrived — are not shown.

**Your collection's copies, at a glance.** Under the line, the step also shows **thumbnails of the
copies you hold in your collection**, followed by **the copies still being sorted** — often the other
copy from the same stockbook, the one the piece in hand most needs comparing with. A copy in your
collection says **in collection** under its chips, in the collection's colour, on a soft green card
with a green frame round its picture, and a thin divider separates your collection's copies from
those being sorted. Those are marked
*sorting* under their chips, in the line's colour for them, with the disposition each was given
beside it — *sorting · collection*, *sorting · sale*, *sorting · not decided*. A copy being sorted
that is going to your collection is **framed in the collection's colour, dashed**, so it stands out
in the strip without passing for one already in your collection. Copies for sale, for trade, with no
disposition, in the post or on their way are left to the line and the comparison, and the piece you
are identifying is never one of the thumbnails. Each carries its condition chip, and its
certificate chip when it has one; hover one to enlarge it, click it to open the comparison above
**on that copy**, with the others still in its strip. The **copy number** under each thumbnail opens
that copy's own page **in a new tab**, leaving the step as it is — the pick, the choices made so far
and the tile all wait for you here. Up to six are drawn, your
collection's first and each group in your conditions' own order; beyond that **+N more** opens the comparison on all of them. A copy with no
photo shows the usual empty frame, so the number of thumbnails is the number of copies. With nothing
in your collection and nothing being sorted, no thumbnails are drawn and the line reads as before.

It is **for looking**, and nothing decides which copy is better: that call is yours. The one thing
you can settle here is **Replaces**: when the step offers it (see below) and the copy on the right is
in your collection, the bottom of the window has **Replaces #1234** for that copy. It does exactly
what **Choose** does in the *Replaces…* picker — the piece will replace that copy, and *In
collection* alone becomes its disposition — and takes you back to the step. Open the window again
on the copy you chose and it says *This piece replaces #1234*, with **Replaces nothing** to undo it;
a copy already being replaced says so instead. **Back to the identification** (or Escape) returns
you to the step with everything else as you left it, and the rest of what you decide you do in the
step itself. When you use
**Identify again** on a tile that is already a copy, that copy is the piece on the left, so it is not
listed among the ones you compare it with.

**Replacing a copy you hold.** When you identify a [scan tile](#card-scans) and the stamp has a copy
**in your collection**, a small **Replaces** button stands beside the disposition chips. It opens a
picker of the stamp's copies **in your collection** — copies held for sale or for trade are not
offered, since there is nothing in the collection for them to be replaced in. Each is shown as its
picture, with its number, its condition and certificate chips and where it lies; click a picture to
enlarge it, and **Choose** the copy the piece in hand takes the place of. Identifying then records a
[replacement](inventory.md#replacing-a-copy-with-a-better-one), which appears on **Inventory →
Replacements** at once.

Choosing a copy turns **In collection** on and **For sale** and **For trade** off, since the piece is
going into the collection in its place. The button then reads *Replaces #1234* — hover it to see that
copy's picture, click it to choose another — and its **✕** clears the choice, leaving the dispositions
as they are. Nothing else about identifying changes: the new copy is filed where you file it, and the
old one stays where it lies until you settle the pair on Replacements. A copy already being replaced is
shown but cannot be chosen. *Replaces* is offered when you identify tiles **as one stamp** — not
for a piece that is one of several possible variants, a piece carrying several stamps, or **Identify
again**.

**Keeping or swapping one piece of several.** Several tiles identified as one stamp each have their
own row on the identify screen, and the row decides it — every piece takes *For all tiles*, but one
of them is often the piece worth keeping. A row's **Disposition** chips send that piece alone into
your collection, and its **Replaces…** picks the held copy that piece takes the place of: the piece
goes into the collection with a replacement recorded, exactly as for one tile. Rows you leave alone
follow *For all tiles*. You can do this on as many rows as you like, but a held copy can be replaced
by one piece only. The comparison window, opened from a row's held line or a thumbnail of a held
copy, offers the same choice for the copy on the right. The held copy stays where it lies until you
mark the pair **Done** on Replacements, which puts it on the sale card being packed and marks it for
sale.

While the lot is **open**, each copy shows a **live estimated cost-basis** (prefixed with
`~`) — the share of the lot's pool it would receive if you closed the lot right now, computed
from the current copies and their catalog prices. It updates as you add, remove, or price
copies, and is **not** saved; the real cost-basis is frozen only when the lot closes. A copy
with no catalog price (or a purchase with no base-currency rate) shows `cost —` until that is
resolved. The estimate is always computed over the **whole lot**, so it stays accurate no
matter how many copies the lot holds or how far you have scrolled. The same estimate is what the
copy's own page, the Copies list and the Valuation dialog's **What I paid** show while the lot is
open (see [Cost-basis](inventory.md#cost-basis)).

**Which card a copy came off.** A copy identified from a [card scan](#card-scans) names that scan
on its row, by the card's own name — or by `Batch 3` where the card has not been named. A large
parcel's copies come from several places, and this is what lets you check a row against the
original, or spot that one sheet's worth of rows went wrong, without going back to the scans and
matching by eye. The name shown is the card's **current** name: rename a card and the rows say the
new name next time you read the list. A copy that came from anywhere else — typed in by hand, or
attached to the lot from elsewhere — shows **nothing** in its place, because there is no scan to
name.

Beside the card's name is the **tile's number** — *Klaser Polska 1 · tile 26* — the same number the
cut editor, the tile strip and the identification dialogs give that piece, so on a card holding
dozens of stamps you know where on it to look. Click the chip and the order's **Card scans** section
opens on that card with the tile scrolled into view and flashed once; a filter chip, a set-aside
batch or a folded batch that would hide it is opened up the way you would have done it by hand. A
card you have deleted takes the chip with it, so a row never shows a number that no longer points
anywhere.

**Large lots.** A lot's copies **stream in as you scroll** — the list loads more rows when you
reach the bottom, and the header counts (*to sort*, *unpriced*, *no photos*, the copy total) and the live
estimate are figured over the whole lot on the server. There is no cap: a "stockbook" lot with
thousands of positions shows every copy, and ticking a whole lot or a whole issue group means
**every copy the list is showing** — resolved on the server, not just the rows you have loaded.

Each copy's **⋮** menu also offers **Edit copy** (condition, certificate, storage,
disposition) and **Edit stamp** (the underlying stamp, including its catalog prices on the
**Prices** tab) — so you can correct a copy or fill in a missing price without leaving the
lot.

To remove a stamp from a lot, use its **⋮** menu → **Remove from lot**. Because these copies
exist only to populate the lot, removing one **deletes** it. To remove several at once, tick them and press
**Remove from lot…** in the bar at the top of the order: it asks once, saying how many copies will
be deleted. A copy that is on a sale or a trade is not removed; the dialog names it and why, and
the rest are deleted.

### What each copy would change in your goals

When a [collecting goal](collecting-goals.md) covers a copy's stamp, the copy's row on the order
shows **where the goal stands now → where it would stand with this copy**, in the goal mark's
colours: *Missing → Fine* when the copy fills a gap, *Below line → Fine* when it lifts a copy you
hold above the goal's line, *No cert. → Fine* when it has the certificate the goal asks for at its
value. The second chip is ringed when the goal gets better.

- When the status stays the same there is one chip with a grey note: **better copy** when this copy
  still ranks above the one you hold (a finer condition that is still below the line), **no change**
  when the copy you hold is as good or better, or when the copy's condition is not on the goal's
  condition priorities.
- **Now** never counts this copy, so the chip keeps saying what the copy does after you mark it
  *In collection*. Other copies of the same order count once they are marked *In collection*; until
  then each copy is compared with your collection only.
- A copy kept **for sale** or **for trade** shows the same reading, dimmed: what it would do if you
  kept it.
- Before a condition is set, the chip reads *now → ?*.
- With several goals the chip shows the goal this copy improves most, with `+1` for each further
  goal. Hover it for each goal: the copy you hold, what this copy would make of the goal, and what
  the goal's certificate rule asks at this copy's value.

It is information only: it moves no copy and changes no figure. A copy of several stamps, or one
not yet settled between variants, keeps the ordinary [goal mark](collecting-goals.md#the-goal-mark).

### Grouping, filtering and sorting the copies

**The lots toolbar.** One row above the lots carries everything about how they are shown and how
new ones are made: the **Lots** heading, **Group by**, **Lot state**, **Still needs**, **Kept
for**, **Sort copies**, **Expand all**, and — at the right-hand end — **Add lot** and **Add lot with stamps**.

**Grouping the copies view.** On that row, a **Group by** control has four toggles —
**Lot**, **Area**, **Year** and **Issue** — that shape how the whole order's copies are shown.
**Lot** decides whether you get lot cards or one stream; the other three are **headings inside**,
and they nest in the order they are printed in: areas outermost, then years, then issues.

- **Lot + Issue** (the default) — each lot is a card, its copies grouped by issue inside.
- **Lot** only — each lot is a card with a flat copy list.
- **Issue** only — no lot cards; every copy in the order grouped by issue **across all lots**.
- **none of the four** — a single **flat list** of every copy in the order, with no lot boundaries.

**Piling a lot up by area and by year.** Sorting a large parcel is done in piles — *the German
material*, *everything from the fifties* — and **Area** and **Year** are those piles:

- **Area** — one heading per area, in alphabetical order.
- **Year** — one heading per year of issue, oldest first.
- **Area + Year** — two levels: each area, with its years inside it.

Each heading says how many copies are under it, and collapses with its caret like an issue
heading. A copy with **no area**, or **no year**, is never dropped and never filed under a
neighbour: it gets its own **No area** / **No year** heading, which always sits last. The year is
the stamp's own year of issue, falling back to its issue's where the stamp carries no date — the
same year the **Year** sort orders by, so a copy under *1950* is a copy the sort puts among the
1950s.

These combine with **Issue**, so **Area + Issue** gives you each area's issues under an area
heading. One thing changes when you use them: an issue heading inside an **Area** or **Year**
heading has **no tick box**. Ticking an issue selects that issue's copies across the whole lot,
which is not the same set as the ones under the heading you are looking at — so rather than
select more than you can see, the box is not offered. Turn **Area** and **Year** off and it is
back.

**Arriving from a copy switches the view to Lot.** A copy's
[**Go to purchase**](inventory.md#going-to-a-copys-purchase) names the lot it is in, and only the
by-lot view has lot cards to show you — so if you had the order grouped some other way, opening it
that way puts **Lot** on for you. It is on **for that visit only**: your remembered choice is
untouched, pressing *Lot* off leaves it off, and opening the order from the Purchases list gives
you the view you left.

**Showing only open or only closed lots.** A **Lot state** control on the same row has two chips —
**Open** and **Closed**. Press **Open** to see only the lots still being worked, **Closed** to see
only the ones already closed (their cost frozen); press the lit chip again
to see both, which is how an order opens until you choose. It applies in **every** view: grouped by
lot it hides whole lot cards, and in the by-issue and flat views it hides the copies that belong to
lots in the other state. It works **together with** the two filters below — **Open** with **N to
sort** is what is left to do on the order. An untitled lot keeps its number while others are
hidden, so *Lot 3* is still *Lot 3*.

If you arrive from a copy's **Go to purchase** and its lot is one the chip is hiding, that lot is
shown anyway — the row says *plus the lot you opened* — and everything else stays as you left it.
The chip itself is not changed; opening the order again from the Purchases list shows only the lots
you chose.

Ticking follows the chip: **Select the whole order** and an issue heading's box take only the copies
the chip is showing — under **Closed**, only the closed lots' copies. Pressing the chip drops those
whole-order and heading ticks (a copy you ticked by itself stays ticked), so a tick never reaches
copies you can no longer see.

**Showing only what still needs something.** A **Still needs** control on the same row has up to
three chips — **N to sort**, **⚠ N unpriced**, **N no photos** — counting the whole order. Press one
to show only those copies, press it again to show everything. A chip with nothing behind it is not
drawn at all. The narrowing applies to **every** view: the lot cards, the by-issue view across all
lots, and the flat list. (Each lot header still shows its own three counts, so you can see which
card the work is in — those numbers are a readout, not buttons; the filtering is done here.)

**Showing only what you're filing.** A **Kept for** control on the same row has three chips —
**In collection**, **For sale**, **For trade** — and pressing one shows only the copies kept for
that, across every lot of the order. Press it again to show everything. It works **together with**
**Still needs**, so *the stock copies I still have to put away* is one view: press **For sale**
here and **N to sort** there. A copy can be kept for more than one purpose, so **For sale** means
"kept for sale" and says nothing about whether it is also in the collection.

While a filter is narrowing the list, every heading counts what it is **showing** (`12 shown`
rather than `12 in lot`), and headings left with nothing to show drop out of the view entirely
instead of appearing as an empty group. All three chip rows are **remembered for that order** — a filing
pass runs over several sittings, and re-narrowing the screen each time was work you should not have
to repeat. A chip stays lit for as long as it is
on, so an order that looks short is showing you why in the same row.

**Sorting the copies.** A **Sort copies** control next to *Group by* orders the stamps *within*
each lot by **Order added** (the default), **Year**, **Catalog no.**, **Price**, or **Name**,
with an **↑ Asc / ↓ Desc** toggle to flip the direction. It sorts the copies inside a lot (and
inside each issue group, and in the flat / by-issue copy views) — not the lot cards themselves.
Copies missing the chosen field (no year, no catalog number, an uncertain value, no name) always
sort last. Catalog numbers sort naturally (1, 2, 10 — not 1, 10, 2).

Your choice is remembered per collection — the grouping chips included, so a lot you left piled up
by area is piled up by area when you come back — and which headings you've collapsed is remembered
too, so the view stays the way you left it. In a grouped-by-issue view each issue
appears as a header that reads like a row on the Issues screen (area, title, catalog numbers,
required/total stamp count) and can be collapsed or expanded. **Lot cards themselves start
collapsed** — an order is read as the lots in it, and a lot's copies are a second question. Open
one with its **caret**, or the toolbar's **Expand all** (which becomes **Collapse all** once they
all are). Two open by themselves — a lot you add while the screen is open, and the lot you arrived
at from a copy's [**Go to purchase**](inventory.md#going-to-a-copys-purchase) (the card that
flashed — and the view switches to **Lot** so that there is a card to open). Either can be closed
by hand afterwards. One shuts by itself: a lot you [close](#closing-a-lot). **Lot management** (add stamps,
edit price, close/reopen, delete) lives only in a **by-lot** view. Sorting is not lot management,
so **Store** and **Move to location** work in every view — the issue-only and flat views are for
sweeping through copies and sorting them, and that is exactly what those two acts are for.

**The screen remembers where you left off.** Which lots you had open, which issue groups you had
collapsed, the chips you had pressed and the state of the **Card scans** section are all kept
**per order**, so reopening a part-finished intake puts you back where you stopped rather than
making you click the screen back into shape. Nothing expires on a clock: an order you have not
touched in a year opens exactly as you left it. What does eventually go is the **oldest** — the
app keeps this for the fifty orders you worked on most recently, so a long-finished parcel
eventually opens at the defaults again. Nothing is lost when it does; it is only the view, and one
click puts it back.

**How close a series is to a complete set for sale.** In a grouped-by-issue view, each issue
header also carries one figure per [checklist](collections.md#checklists) the issue has — the
answer to *can I list this series as one set yet?*:

- **✓ 6/6**, filled green and ticked — you hold a for-sale copy of every stamp on that checklist.
  The same mark a complete condition gets on the [Copies list](inventory.md) grouped by issue, so a
  finished set looks the same wherever you meet one.
- **12/30 · 18 missing** — you do not, and eighteen is how many more you need.

The chip carries the figures and nothing else. **Which** stamps are missing is in the hover:
one chip per stamp, in the order you arranged the issue's stamps in, which is the list you take
to the next card. They are not on the chip itself, however short the gap — a header already
carries an area, a title, catalogue numbers and a stamp count, and three numbers out of eighteen
were never enough to act on anyway.

It opens on **hover**, where most popovers on a catalogue row take a click. That is
the content deciding, not an inconsistency: this is a short list of numbers you only read, and while
sorting you run down group after group — a click each, and a popover each to dismiss, would slow the
one screen where speed is the point.

The fraction and the missing stamps both range over your **whole for-sale stock** — every
for-sale copy in hand, wherever it is filed, not just the ones in this lot. That is deliberate:
a figure scoped to the lot would report *5/6* about a series whose sixth copy has been in a box
for six months and send you looking for a stamp you already own. Beside it, in muted text,
**· 4 from here** says how many of those came out of *this* lot (or, in the issue-only view,
this order) — which is what tells a series being built out of this parcel, where the last one
may still surface from the copies you have not sorted, from one that was finished months ago.
Hovering the figure spells the range out.

Two things do **not** count towards it. A copy still **ordered** or **in transit** is bought,
and every other count in the app includes it — but a set one copy of which is in the post
cannot go out, so this figure waits for it to arrive (**to sort** already counts: the stamp is
on the desk). And a copy that is not marked **For sale** does not count either, however many of
them you hold: a keeper is not stock. Copies that have sold, or that you have written off, are
out for the same reason.

An issue with several checklists reports each one **separately**, named — a stamp that two sets
share is counted for both, because *is the basic set complete?* and *is the specialized set
complete?* are two questions and one merged figure would answer neither.

A for-sale copy filed under a **variant** of a stamp on the checklist counts for that stamp, at any
depth — a `226yw` in the stockbook is the `226` the set is short of. The same rule the issue's own
[completeness grid](detail-pages.md#completeness) states in full.

### Attaching a copy that already exists

Intake *creates* copies. Sometimes the copy is already there — you entered a piece by hand
before recording the receipt, or you filed one under the wrong order. Use the lot's **⋮** menu →
**Attach existing copies…**.

The dialog takes the whole window, so as many copies as fit are on screen at once. It is the same
picker used elsewhere: areas and years down the left, a searchable list of copies on the right, tick
the ones you want. **Your ticks survive the search, the area tree and
the year facets**, so you can gather copies from several searches and attach them in one go; when
some of what you have ticked is off screen the button says so — **Attach 7 copies (3 hidden by
these filters)** — and with everything on screen it stays a plain **Attach 7 copies**. A ticked
copy further down the list, which you have not scrolled back to, is not hidden and is not counted
as hidden.

The list loads as you scroll, so it opens quickly however many copies the collection holds. The
**All** box at its top ticks **the copies loaded so far** — hovering it says how many. To take the
rest, scroll further down and tick **All** again. The year counts down the left count what the list
holds under the current filters and search, not only what has been loaded.

Attaching
changes the copy's **purchase link and
nothing else** — its condition, storage, delivery status, dispositions, photos and
[internal number](inventory.md#internal-copy-number) all stay exactly as they were. A copy
already in hand does **not** go back to *Ordered* because you recorded its cost late.

Two rules follow from cost-basis being frozen when a lot closes:

- **The lot you are attaching to must be open.** A closed lot has already split its pool across
  the copies it held; a copy added afterwards would not be in that split.
- **A copy sitting in a closed lot is not offered.** Moving it out would leave the copies that
  stayed in that lot under-costed. Reopen the source lot first, then attach.

A copy that belongs to **another open purchase** *is* offered, but never moved quietly: the
dialog names the order it would be taken off and asks you to confirm the move before the
**Attach** button becomes available. This counts **everything you have ticked**, not only what is
on screen — so a copy you ticked before moving the area tree is still named in the warning, and the
confirmation is still offered for it.

The warning gives each of those purchases a line of its own: its supplier and date, and **how many
of the ticked copies come from it** — *Bielefelder · 2025-05-03 — 312 copies*, *Box A · 2026-09-25
— 130 copies* — so you can see the split before agreeing to it. To leave one purchase's copies
where they are, press **Untick these** on its line: every ticked copy from that purchase is unticked
at once, including those you ticked under another area or year that are not on screen. When no
ticked copy belongs to another purchase any more, the warning and its confirmation go away.

#### Narrowing the picker

Above the list sits a row of filters, in any combination:

- **Held**, **Sold & traded**, **No longer held** — which copies are listed at all. **Held** is lit
  when you first open the picker. Light **Sold & traded** to find a copy that has already left — sold,
  or given away in a closed trade — and **No longer held** for one you have written off. With none
  of the three lit, every copy is listed.
- **Not on a purchase**, **On a purchase** — the copies on no purchase yet, or those already filed
  against one. With neither lit (or both), both kinds are listed. A copy on a purchase names it on
  its row.
- **Not on any open offer** — only the copies on no open offer on any platform, as on the Copies
  list.
- **Disposition** — *In collection*, *For sale*, *For trade* — as on the Copies list. The three are
  marks a copy can carry at once, not three kinds of copy, so ticking two lists the copies carrying
  **both**. With none ticked, every copy is listed.
- **Condition**, **certificate** and **format**, as on the Copies list. *No certificate* and *Single*
  can be ticked like any other value. The certificate and format filters appear only when your
  collection defines certificate statuses or formats.
- **Location**, as on the Copies list — pick a box or a stockbook to list only what is filed there.
  A location brings every location nested inside it; switch to **this location only** at the foot of
  the dropdown to leave those out. **Not filed** lists the copies filed nowhere. The dropdown stays
  open after a pick. The location you pick here is the picker's own: it does not narrow the Copies
  list, nor the Copies list's this one. The filter appears only when your collection has locations.

At the end of the row, **Sort** puts the list in order — by **Catalogue number** (the order a
catalogue or an album lists them: area, year, issue, then the stamp's place in its issue, a piece
with several stamps by its first), **Copy number**, **Date added** or **Catalogue value** — and the
arrow beside it turns the order round. The picker opens in catalogue order; copies with no catalogue
value come last whichever way the value sort runs.

The filters and the sort are remembered for the next time you open the picker. **Ticks survive every
one of them**, as they survive the search, and the button keeps counting the ticked copies they hide.

#### Attaching a copy that has already been sold

A copy entered straight into the inventory, with no purchase, has **no cost** — and if it has been
sold, its sale's profit shows as incomplete for want of one. Record the purchase it came from, open
the lot's **Attach existing copies…**, light **Sold & traded**, and tick it. A sold copy shows its
*Sold* chip and the sale it went out on (*Sale #12*). Attaching changes **only its purchase link**:
the sale, its price and its status stay exactly as they were. The usual rules hold — the lot must be
open, a copy in a closed lot is not offered, and a copy on another open purchase is moved only once
you confirm.

When you close the lot, the sold copy takes its share of the pool like every other copy in it, and
its sale's profit is complete. A written-off copy (*No longer held*) is attached the same way, so its
cost is known too.

### Moving copies to another lot of the same purchase

A copy identified into the wrong lot of this order is moved from the copy itself, not from the
lot it should be on. Use the copy's **⋮** menu → **Move to lot…**, or tick several copies and press
**Move to lot…** in the bar at the top of the order. The dialog lists the purchase's other lots by
name with their state and copy count; pick one and press **Move 3 copies**.

A move is the same change as attaching: the copy's **lot and nothing else** — its condition,
storage, delivery status, dispositions, photos and internal number stay. A card-scan tile that
became the copy follows it and shows it in its new lot. The same two cost rules hold:

- **A closed lot cannot be chosen.** It is listed, marked *Closed — reopen it first*, because its
  pool is already split across the copies it held.
- **A copy on a closed lot is not moved.** The rest of the selection is; the dialog then names
  each copy that stayed — its stamp and internal number — and why. Reopen that lot to move it.

**Move to lot…** appears only when the purchase has a second lot, and only on copies of an open
lot. It never crosses purchases: to bring in a copy from another order, use **Attach existing
copies…** on the lot, which names the purchase being left and asks you to confirm.

### Moving all copies to another purchase or opening balance

When a whole purchase — or one of its lots — was filed against the wrong document, move its copies
in one go rather than attaching them on the other side lot by lot. **Move copies to…** is in the
purchase header's **⋮** (every copy of the purchase) and in each open lot's **⋮** (that lot's
copies). It appears once there is a copy to move.

The dialog lists every other purchase and opening balance, newest first; type part of its number,
supplier, title or date to find one. Pick it, then its lot: an open lot, or **A new lot**, titled
and priced as **Add lot** would be (on an opening balance the opening value may be left blank). A
closed lot is listed, marked *Closed — reopen it first*. **Continue** shows what will happen — the
target, how many copies move and how many leave each lot — and **Move 12 copies** does it. A
message with a link to the target follows.

- **Every copy moves**: held, on its way, being sorted, sold, traded or written off. As with
  attaching, only the copy's purchase link changes — its condition, storage, delivery status,
  dispositions, photos, internal number and any sale stay as they are.
- **Both ends must be open.** If a lot holding copies is closed, the dialog names it and nothing
  moves; reopen it first. The copies take their cost when the lot they went to is closed.
- **The lots stay behind, empty**, with their prices; the purchase's expenses and shipping are not
  touched. Delete the empty lots yourself if you no longer want them.

### The delivery lifecycle: ordered → to sort → delivered

Each copy carries a **delivery status** shown as a chip on its row, separate from its
disposition (in collection / for sale / for trade). A purchased copy moves through:

- **Ordered** — added during intake to an order that has not arrived yet; bought but not yet
  in hand, so it is **not** in your collection yet.
- **To sort** — the order arrived but this copy still needs sorting; still **not** in the
  collection. Intake into an **Arrived** order starts its copies here.
- **Delivered** — sorted and filed; now counted **in your collection**.

with **Not delivered / missing** and **Damaged** as outcomes you may discover while sorting.

While a lot is open, each copy's delivery-status chip is a dropdown, and a small **→** button
beside it advances the copy one step along the happy path (*ordered → in transit → to sort →
delivered*) with a single click. The button is hidden once the copy is **Delivered** and on
the exception outcomes.

### Marking an order arrived

When the parcel lands, open the purchase and click **Mark arrived** (top-right of the
header). This flips the order's status to **Arrived**, moves every **Ordered** copy to **To
sort**, and — optionally — files the whole order into one location in a single step (e.g. an
*Incoming box*), so nothing is loose while you work through it. You refine each copy's real
location later, during sorting.

An order with no copies, such as one of packing supplies alone, is marked arrived at once: there is
nothing to file, so no location is asked for.

### Sorting copies

Sorting is where **To sort** copies become **Delivered** (in your collection). Work at
whatever granularity suits the parcel — everything works the same way: **tick what you mean, then
use the bar that appears at the top of the order** (see
[Two acts](#two-acts-store-and-move)). There are three checkboxes and they behave alike —

- **A whole lot** — the checkbox in its header, which works on a **collapsed** card too.
- **A whole issue** — the checkbox on the issue header, in any **By issue** view.
- **A batch you pick yourself** — the checkbox on each copy's row.

A container's box shows a **dash** when only part of it is ticked, and unticking something
underneath one simply leaves it out. Ticking a lot or an issue means every copy in it, including
the ones further down the list that have not loaded yet — and when a filter chip is on, it means
every copy **that chip is showing** (pressing the chip afterwards releases that tick, since it no
longer describes what you are looking at).

There is **one selection for the whole order and one bar**, above the lots. A batch on your desk
does not respect lot boundaries — copies from three lots go onto one transport card in one act —
so the selection spans lots, and the bar is pressed once rather than once per card. Changing
**Group by** or the sort order is a change of view and leaves what you picked standing.

The bar **stays at the top of the window**, under the pinned order header, while you scroll, so
**Store** and **Move to location** are where you left them however far down the order the last tick
was. The lot header and the issue header pin **below** it rather than under it — they read as one
stack, and none of them covers a copy.

You can also edit **a single copy** right on its row: its **delivery chip** is a dropdown for
setting the status (Ordered, In transit, To sort, Delivered, …) with a **→** button beside it
to advance one step, and its **disposition** shows all three flags — **In collection / For
sale / For trade** — as chips you click to toggle instantly (no expand or confirm step). Its
**location chip** (or the **📍 Set location** button when it has none) opens the location
tree-select. For condition or certificate changes use its **⋮** menu → **Edit copy** — e.g.
if the seller shipped a different condition than expected (MH instead of MNH), correct it
there.

These row edits **show the moment you click** and save behind you, so you can work down a lot
copy after copy without waiting — however many thousand copies it holds, only the copy you
changed and the counts it moves (*N to sort*, the *Kept for* chips, the lot's and the order's
headers) are brought up to date, not the whole list. If a save fails, the row goes back to how it
was and a message says why. A copy your change takes out of the filter you are looking at — you
clear *For sale* while *Kept for: For sale* is on — **stays where it is** until the list is next
read (another filter, a reload), so it does not vanish under the pointer.

To focus on what's left, click the toolbar's **N to sort** chip (under *Still needs*) to narrow
every view down to the copies waiting to be sorted; click it again to show all. A copy you sort
from its own row stays in view until the list is next read, while the count drops at once; a
batch stored from the bar drops out straight away. The chip counts copies in the **to sort** state only —
copies still *ordered* or *in transit* haven't arrived yet, so there is nothing to sort about them
(the close confirmation still counts those; see [Closing a lot](#closing-a-lot)). Each lot header
repeats its own **N to sort** count so you can see where the work is.

The same control carries a **N no photos** chip whenever copies of the order have no
[photo](inventory.md#photos) attached — press it to see just those, so you can tell what still
needs photographing. Unlike *to sort* and *unpriced*, that count includes closed lots, since
photographing usually happens once the stamps are in hand.

When you put copies into a **location** (storing, moving, or setting one copy's), the picker
remembers the last location you used and pre-selects it, labelled **last used**, so working box
after box is one click. **Each kind of work remembers its own location**, per collection and in this
browser: **identifying** tiles (the identify screen and the condition step), **storing** (Sort mode
and *Store copies*), **adding by hand** (lot intake and *Add copy* on Inventory), and **Mark order
arrived** with **Move copies to location**. So sorting into an album does not change the location
your next identification opens on — tiles you identify onto your scan pages keep going there.
If you realise mid-sort that you need a **new** location, add it on the
[Locations](locations.md) screen — in another tab if you like — and it appears in the picker as
soon as you come back to this one. No page reload needed.
New copies can still be identified into a lot at any time while it is open — handy for a mixed
album bought sight-unseen.

If a copy turns out to be a **different variant** than expected, its **⋮** menu →
**Identify variant** re-points it to the right one (available when the copy is linked to a
base stamp with variants).

### Two acts: Store and Move

Once something is ticked, a bar appears above the list with the two things you can do to it.
They are two, and deliberately not one dialog with a *mark them sorted* checkbox: relocating a
card and declaring a batch worked through are different claims, and a checkbox nobody notices
would quietly make the second one for you.

**Store** puts copies away — where they now live, the ref card they sit on, what they are being
kept for, and **delivered**, in one act. It asks for:

- a **location** — *Leave as is* or one you pick, pre-filled with the last one you used;
- a **ref** — optional, and only once a location is chosen (a ref numbers a card *inside* a
  location, so there is nowhere to put one otherwise);
- a **disposition** — *Leave as is* (the default), or **In collection / For sale / For trade**.

Leaving the location alone is the ordinary path for a batch you already filed **copy by copy**
during the pass: it declares them sorted without overwriting where each of them was put. The
disposition's *Leave as is* works the same way, and is different from turning all three chips
off, which *clears* the dispositions. Copies already sorted, damaged, or not delivered keep
their delivery status — anything else you set still applies to them.

**Move to location** changes where copies live and claims nothing else: no disposition, no
delivery status. That is the act of filing a parcel into an incoming box on arrival, or
shifting a card between boxes months later. Its location is **required** — the change of
address *is* the act.

On a purchase with more than one lot the bar carries a third button, **Move to lot…**, which is
not a sorting act at all: it corrects which lot of this order the copies were identified into —
see [Moving copies to another lot](#moving-copies-to-another-lot-of-the-same-purchase). It is
greyed out while the selection could include a copy of a closed lot, since that lot's cost is
already split.

Ticked copies survive the filter chips and scrolling, so you can narrow to **N to sort**, tick
your way down the list, and clear the chip without losing what you picked. The bar also offers
**Select the whole order** — every copy the screen is showing, which is how you reach everything
from the flat copy list, where there is no heading to tick. Press **Clear** to start again.

Copies in a **closed** lot can be ticked and stored like any other: closing a lot freezes what its
copies cost, not where you put them away. **Store** and **Move to location** never change a copy's
cost, and Store only moves copies that are not yet sorted to *delivered* — a copy marked not
delivered or damaged keeps that status. Everything else about a closed lot's copies — their delivery
status chip, their catalog price, which lot they are on — stays read-only until you reopen it.

#### The ref

The ref is the identifier written on the **ref card** that goes with the stamps: one small
card usually covers a whole transport card's worth, with a per-series card whenever a set
should come out in one grab. The dialog opens on **the card that location is currently up to** —
never per lot, because the box is shared across every purchase — so storing carries on filling the
card already on your desk. A transport card takes twenty stamps and is rarely filled in one
sitting, so continuing is the ordinary act.

When a card *is* full, press **Next ref** and the first unused number is filled in for you. It is
a suggestion like any other: the field stays yours to edit, and pressing nothing keeps you on the
current card.

A location nothing has ever been ref'd in offers nothing and stays blank, which is the normal case
for an album or stockbook: there the location *is* the address, and there is no **Next ref** to
press. A stockbook numbered by page and strip is the exception: it opens on the
strip you last filed into, and **Next ref** fills in the first free strip — see
[Stockbook refs](locations.md#stockbook-refs).

Under the box, a strip of three figures says what storing does to that card — *On A147 now 12 ·
Adding 5 · After 17* — so you can fill a card up to what it takes without doing the sum yourself.
The figures count **copies**: a cover carrying several stamps is one. A copy you are storing that is
already on that card is not counted twice: it is left out of *Adding*, and *After* is the number of
different copies the card will hold. A new card reads *now 0*, and the strip disappears while the
box is empty. It follows the location and the ref as you change them.

Filing onto a ref that is **already in use** is not an error — it is the default, and the button
reads **Add to A147**. On the current card the strip carries a quiet tick; on any other ref already
in use it turns into a warning, which is what catches the typo.

Blank cards are printed **before** you pack — see
[Printing blank ref cards](locations.md#printing-blank-ref-cards).

### Sort mode: one copy at a time

**Sort mode** is the filing pass with the hunting taken out. Instead of going down the list, finding
each row's stamp on the cards and ticking exactly the copies that went onto the strip, you see **one
copy at a time**, large, with the card it lies on and where on that card — and the copies you put
onto the strip gather in a **pile** that you store in one go.

Press **Sort mode** on the Lots toolbar. It walks the copies of this order that are **still to sort**,
across every lot, under the filters you have on: narrow with **Kept for** first (*In collection*,
then *For sale*), and with **Lot state** if you like. When *Still needs: to sort* is on, the button
says how many copies the round holds.

First it asks **where you start sorting**: the location (the last one you used is already chosen)
and the ref — the **next strip** (chosen unless you pick otherwise), **continue the last strip**
(with how many copies are already on it), or another ref you type. Press **Start** (or Enter); what
you chose fills *Putting on*, where you can still change it. **Close Sort mode** leaves without
starting.

The window has three columns:

- **The copy** — its front photo as large as the window allows, with **Back** when it has one.
  **Zoom** (or a click on the picture) magnifies it, following the pointer, for the stamps you can
  only tell apart up close. Under it, the copy's own row: catalogue numbers, issue, condition.
- **Find it on** — the card scan's name and the tile's number (*2026-11-19-0011 · tile 13*), the row
  and the place in it (*row 4, 1st from the left*), and a **map of the card**: this copy, the copies
  in your pile, those still to sort, those already stored, and the tiles this round does not walk,
  each drawn differently. The map is drawn from where the tiles were cut, so it works even after
  the card scan itself has been deleted. **Click a tile** that is still to sort to take that copy
  next.
- **Putting on** — the **Location** and **Ref** you are filling, exactly as in Store (the card the
  location is up to, **Next ref**, *On S2-8-5 now 0 · Adding 4 · After 4*), the **pile**, and
  **Store N as REF**.

Find the stamp, put it onto the strip, and press **Placed — next** (or **Enter**): it joins the pile
and the next copy comes up. **Skip** (**S**) leaves a copy for later — it stays to sort and comes back
at the end of the round, when *Go through the skipped* takes you through them. **Back** (**⌫**)
undoes the last *Placed* or *Skip* and shows that copy again. In the pile, the **×** takes a copy off
it (it comes up again in its turn), and clicking a copy brings it back on screen.

When the large picture shows that a copy was recorded wrong — the condition, a fault, a note — press
**Edit copy** (or **E**) on its line: the same *Edit copy* window as the row's menu on the order opens
over Sort mode. **Edit stamp** beside it opens the stamp's own window (name, catalogue numbers,
prices). Once you save, the copy's line shows the change and the copy stays where it was in the
round; a copy you edit out of the round (no longer *to sort*, or no longer kept for what the filter
shows) drops out of it.

When you notice only now that a stamp is damaged, press **Discard** (or **D**) on its line. It asks
what to do with the copy: **Mark damaged** keeps it on its lot with its cost and sets its delivery
status to *Damaged* (Edit copy can set it back), while **Remove from lot** deletes the copy, as the
order's own *Remove from lot* does. Either way it leaves the round and the next copy comes up.

When the strip is full, press **Store**. It writes the location, the ref and **delivered** to exactly
the copies in the pile, and leaves what they are kept for alone — the filter already chose that.
The ref then moves on to the **next ref**, a new strip, which you can still change.

**Order** switches between **Card scans** — card by card, each in its tiles' numbering, which is the
order the stamps lie in on your desk — **Identification**, the order you identified them in, and
**Catalogue number** — area by area, in the order of your area tree, then by the main catalogue
number (*1500*, *1500a*, *1501*), the order a stockbook arranged by catalogue fills in. In *Card
scans*, copies that came from no card come last; in *Catalogue number*, copies with no area come
after every area and copies with no number last within their area. The choice is remembered for the
order.

Nothing is written until you press Store. The pile, what you skipped and the order are kept **in this
browser** for the order, so closing the window or reloading the page loses nothing; a copy stored or
changed elsewhere in the meantime simply drops out of the round.

#### The session summary: counting what you stored

Once something is stored, **Summary · N stored** in the header shows where this session's stamps
went, and the summary comes up on its own when the round is through. It counts the stamps, refs and
locations, then lists **one block per location and one row per ref**: **Stored now** is what this
session put on the ref, **On the ref** everything that sits on it now, earlier sessions included —
the number you will count on the strip. *▸ thumbnails* under a ref shows the stamps put on it;
click one to see it large and go through the others with ← →.

**Print** opens the same list as a sheet with an empty **Counted** box per ref, for the pen; tick
**With thumbnails** to print the pictures under each ref too. **Back to sorting** goes on with the
round. **Finish session** empties the list once you have counted and closes Sort mode — it changes
nothing in the collection — and the next Store starts a new session. Until then the list is kept in the browser
with the rest of Sort mode, so you can count tomorrow what you sorted tonight.

### Closing a lot

When a lot is fully sorted, **Close lot** runs the cost allocation: the lot's pool is
distributed across its copies in proportion to each copy's **primary-catalog price** for its
condition (and certificate), and each copy's share is **frozen** as its cost-basis. Closing
works even if the shipment has not physically arrived yet.

A lot you close while it is open on screen **collapses** once the close has gone through — there is
nothing left to do in it, and the next lot gets its space. Its header stays where it was, so if you
were scrolled down among its copies the lot below moves up to you rather than the page jumping
away. A close that is refused leaves the lot open, with what blocked it in view.

If any copies are still unsorted (ordered / to sort / in transit), the confirm dialog **warns
you** — but you can still close (sorting first is just recommended, not required). This warning
is deliberately wider than the **N to sort** count: a lot whose copies are all still *ordered* has
not been through the sort pass either.

Closing is **blocked** if any copy lacks a primary-catalog price for its condition — there is
no weight to split the pool by. The screen highlights the copies that need a price and shows
how many are unpriced; click the toolbar's **⚠ N unpriced** chip to narrow the order down to just
those copies. To price them without leaving the screen, click the **+ catalog value** link in the
copy's catalog-value column — a small dialog sets those values (latest edition) for the copy's
condition × certificate. It shows **one field per catalog vendor active on the stamp's area**,
with the **primary catalog's** field focused first for fast entry; the other vendors' fields are
optional, so you can price several catalogs in one pass or leave any blank to skip it. Saving
requires at least one value. The dialog also shows the stamp's issue, catalog numbers (the
primary catalog's number highlighted), the condition it applies to (shown as a badge), area, and
this **copy's photos** (click a thumbnail to open the lightbox, with prev/next and Esc to close),
plus any prices already recorded for it (across editions, conditions, and certificates) so you
can price consistently — the target rows are marked with an arrow. Closing still only requires a
**primary-catalog** price. On a copy of **unknown variant** the dialog prices the stamp's
**variants** instead, exactly as identifying a tile does — see
[A copy of unknown variant](inventory.md#a-copy-of-unknown-variant). (For fuller edits, a copy's **⋮** menu → **Edit stamp** opens the
**Prices** tab.) Then try the close again.

A **cover, a fragment or another piece** is split by the value its valuation method computes from its
stamps' prices — so while the method prices nothing on it, it is among the unpriced and blocks the
close like any other. Its **+ prices** link opens the piece's Valuation window, which says which
prices are missing; see [What a piece carrying several stamps is
worth](inventory.md#what-a-piece-carrying-several-stamps-is-worth).

The way to meet this blocker least often is not to reach it: the intake step has its own
[**Catalog value** field](#the-catalogue-value-while-the-catalogue-is-still-open), filled in while
the paper catalogue is still open at the stamp. A copy priced there is never among the unpriced.

### Marking an order completed

Sorting a parcel takes days after it arrives, and when it is done, mark the order **Completed**.
That is what keeps the list's *Arrived* filter down to the parcels still being worked — a completed
order is found under *Completed* instead.

An **opening balance** is marked completed the same way — cataloguing a whole stockbook can take
weeks too. Everything below applies to it, with two differences in wording: its header control reads
**In progress** / **Completed** rather than a delivery status, and moving it back means choosing
**In progress**. The list's *Completed* filter finds completed opening balances beside completed
purchases.

The order screen suggests it. Once **nothing is left** — no copy *to sort*, no scan tile still
unidentified or set aside, and every lot closed — a **Mark completed** button appears in the header
where **Mark arrived** was. One click and the order is completed.

You can also complete an order with something still left, from the status dropdown or its **→**
button: a dialog says what is left — so many copies to sort, so many scan tiles, so many open lots —
and lets you go ahead anyway. That is for the doubtful piece you are leaving for later on purpose.

**Completed locks nothing.** You can still add lots, identify copies, sort, and close or reopen lots
exactly as before; a copy identified into a completed order starts at **To sort**, as it would on an
arrived one. Closing a lot is what freezes cost, and that is unchanged. To move the order back,
choose **Arrived** in the status dropdown.

### Reopening for corrections

**Reopen lot** flips a closed lot back to open and returns every copy's cost-basis to
pending, so you can add, remove, or re-price copies. Close it again to re-run the allocation
with the corrected membership. Reopening does not open the card; expand it when you mean to work
in it.

Cost-basis is **frozen at close** and is not recomputed automatically afterwards. If you later
correct a copy's variant or condition, or edit a catalog price, a closed lot's snapshots stay
as they were — reopen and re-close the lot if you want them recalculated.
