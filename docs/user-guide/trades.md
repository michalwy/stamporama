# Trades

A **trade** records an exchange with another collector: the copies you send on one side, the stamps
you get back on the other, and the negotiation that ties them together. No money changes hands, so
it is neither a purchase nor a sale — it is its own record.

Open the **Trades** screen from the **Partners** section of the sidebar, next to **Contacts**.
It sits under neither **Selling** nor **Intake**, because a trade is the one part of the hobby where
both directions are the same act: material leaves and material arrives in one agreement.

A [contact's page](contacts.md#a-contacts-page) opens the trades list narrowed to **one partner**. The
partner shows as a lit **Partner:** chip at the front of the toolbar; click it to go back to every
partner. The partner filter is never remembered — it comes only from the link. The page's **Open**
figure lights the *Preparing*, *Shared* and *Agreed* chips together; clicking a chip goes back to
filtering by that one status.

The [Dashboard](dashboard.md#trades)'s Trades groups open the list on agreed trades **To send** or
**Waiting for the partner**, shown as a lit chip of that name; click it to go back to every trade.
Like the partner, it comes only from the link.

## Starting a trade

**Add trade** asks for four things.

- The **exchange partner** — the other collector. Start typing and pick from your contacts, or type
  a name that is not there yet and it is added to your address book as an exchange partner when you
  save. A trade always has a partner; unlike a purchase, there is no such thing as an anonymous one.
- The **partner's currency** — what *their* figures are quoted in. Your own valuation of the
  material always stays in your collection's base currency, and the two are labelled apart wherever
  they meet, so nobody ever adds 340 to 78.
- The **agreed catalog** — the catalogue publisher you have both agreed to speak in, if you named
  one: *Michel*, *StampWorld*, *Fischer*. It is the **publisher**, not one of its volumes, and that
  is deliberate: *Michel Deutschland* has nothing to say about a Polish stamp, and a trade almost
  always crosses more than one country. Naming the publisher means every line can be priced — which
  volume a given stamp is looked up in follows from its area, the same way it does everywhere else
  in Stamporama. It is optional and independent of how the trade is balanced: a swap settled
  one-for-one on piece count may still be discussed in Michel numbers.
- How the trade is **balanced** — see below.

Every new trade starts with one **section** so there is always somewhere for a line to go, and saving
takes you straight to the trade's own screen to fill it in. Rename that section, or add more, when
your material asks for it — *mint* apart from *used* is the usual reason.

## Balancing

A trade is balanced either **by piece count** or **by value**, and each mode has its own tolerance:

- **By piece count** — a tolerance in **stamps**. "Twenty for twenty, give or take two."
- **By value** — a tolerance in **percent**.

Alongside that, **Warn on skew** is a percentage measured against **your own** valuation of both
sides — the app's own catalogue figure for the material, not the partner's. It exists to catch the
trade where you are giving away a great deal more than you are getting, and it is only ever a
**warning**: a deliberately uneven swap between friends is a perfectly normal thing, and nothing here
will stop you making one.

A section can either follow the trade's rule or state a rule of its own. It is one or the other,
never a mix of the two, so a section that states its own says everything about how it is judged.

### The two valuations

Every trade carries **two** figures for the same stamps, and the app never adds them together or
turns one into the other:

- **My valuation** — what the material is worth to *you*, read from each area's primary catalogue at
  its latest edition, in your collection's base currency. It is the same figure this app quotes for
  those stamps on every other screen, and there is no way to override it: if the trade screen and
  the copies list disagreed about a stamp, one of them would be lying. This is what the skew warning
  is measured on.
- **Agreed catalogue** — what the catalogue you and your partner agreed on says, in **your partner's
  currency**. Optional. You agree on a **publisher** ("we go by Michel"), never on one particular
  volume of it: a trade routinely spans several countries and no single book prices all of them, so
  which volume each line is read in follows from that stamp's area, exactly as it does everywhere
  else. That Michel and Fischer say different things about the same stamp is part of the
  negotiation, not a mistake to fix.

The two are **independent of the mode**: a trade balanced one-for-one on pieces may still name the
catalogue you both speak in, and it will show what that catalogue says without deciding anything.

The balance block on the trade's screen shows both, on their own rows, in their own currencies, with
both sides beside each other and the verdict at the end of the line. Pieces are on it in both modes,
and so is the skew warning — a trade struck evenly on piece count can be just as lopsided in what it
is actually giving away, which is the whole point of the guard.

### Every line needs a value

**A trade cannot be shared, or agreed, while any line on either side has no value at all.** Not
because the app insists on precision, but because a total that quietly counted an unpriced line as
zero would be a total that lies about the trade. The refusal names the lines by their **catalogue
number and condition** — `Mi·PL 412 (U)` — the same way both sides of the list already read, so you
know which ones to go and fix, and the same list is on the screen while you are still composing: you meet
it before you press anything, not after.

Two things count as a value:

- **An estimate.** A stamp whose exact variant is unknown is valued at the cheapest variant it could
  be, marked `~`. That is an estimate and is shown as one, but it is a perfectly good figure to
  negotiate with — refusing it would throw every umbrella stamp out of every trade.
- **A figure of your own.** Each line's ⋮ menu has **Set value**: type a number in your base
  currency for material no catalogue of yours prices. It is always shown as *your* figure, never
  dressed up as a catalogue's, and it stands in for both valuations on that line.

  Prefer typing the price on the **stamp** where you can. That is a fact about the stamp, it is there
  for good, and every screen in the app will use it — where a value typed on a line describes one
  line of one trade and nothing else. Every line shows its catalogue value on the right, and an
  unpriced one shows **+ catalog value** instead: click it and you can price the stamp on the spot,
  without leaving the trade. It is the same control the purchase-order intake screen has, and it
  works on both sides — the stamps coming in are usually the ones nothing prices yet.

A **cover, a fragment or another piece** is valued by its valuation method from its stamps' prices
(see [What a piece carrying several stamps is worth](inventory.md#what-a-piece-carrying-several-stamps-is-worth))
— on your side from your catalog, and in the agreed valuation by the same method from the catalog you
agreed on. A piece the method prices nothing on is unpriced; use **Set value** on the line when the
trade needs a figure you both agreed.

The same dialog lets one line name a **different publisher** from the trade's: "this one we look up
in Fischer instead." Only the agreed valuation changes; what the stamps are worth to you is always
read from your own primary catalogue.

### Currencies and rates

Your own valuation is in your collection's **base currency**; the agreed one is in the **trade's**
currency — the one your partner's figures are in. They are labelled apart everywhere they appear,
because two numbers in one column is how somebody eventually adds 340 to 78.

Conversions are frozen with the trade. While you are preparing it they are today's rates; **sharing
it freezes them**, so the figures stop moving under a negotiation that runs three weeks. You can take
today's rates again at any point while it is shared — there is a link under the balance block. Once
the trade is **agreed**, they are fixed for good.

## The two sides

The give side names **copies** — actual pieces from your inventory, each one a specific copy with its
own number. The receive side cannot, because the partner's stamps are not in anybody's inventory
yet, so it names what is coming the same way your want list does: a stamp, a condition, optionally a
certificate status and a format, and **how many**.

The two sides are **not paired**. Nothing lines a copy you give up against a stamp you get back —
they are two lists, and the counts are usually different. Ten common ones for two good ones is an
ordinary trade.

## The trade's own screen

Click any row on the trades list — or jump straight to it with `t 7` — to open the trade itself. It
opens on its terms: the partner, how it is balanced, the agreed catalog, and the two shipping marks.
Below them sits one card per section, with **both sides side by side inside it**, because the trade
*is* the difference between the two and you read them against each other.

### Sections

**Add section** puts another one below the last. Rename one by clicking its name; its `⋮` menu holds
its balance rule. Nothing is ever filed into a section automatically — a section is a name and a
rule, and what goes in it is your decision.

A section can also state a **default condition**. It is read by one thing only: importing a Colnect
list, where it says what a row that states no grade of its own means. Sections are usually grouped by
grade anyway — "Poland, used" — so saying it once here beats answering it row by row. Leave it at
*None* and those rows come in as gaps to settle by hand.

A section can be deleted only when it is **empty**, and never when it is the last one. Emptying it
first is deliberate: moving its lines somewhere by implication is exactly the silent reshuffle a
list both of you are reading must never do.

### Adding what you give

**Add copies** opens the copy picker — the same area tree, year facets and search the Copies screen
uses, with a checkbox on every row. It opens on the copies you have marked **for trade**, because
that is where you file what you are willing to part with; tick **Any held copy** to widen it to
everything you hold, for the piece a partner asks for by name. **Not on any open offer** narrows it
to the copies listed nowhere, so nothing you give has an offer to close.

The filter box finds what the **Copies** list finds for the same text and the same ticked
catalogues: it searches the whole pool the picker offers, so a copy entered long after the others is
found as readily as an old one. The picker shows at most the first 1,000 copies at a time; when there
are more, a line above the list says so — type a search or pick an area to narrow it.

**Your ticks survive the search, the area tree, the year facets and the Any held copy switch** —
gather copies from several searches and add them in one go. When some of what you have ticked is
off screen the button says so: **Add 7 copies (3 hidden by these filters)**. With everything on
screen it stays a plain **Add 7 copies**.

Copies that are **not** offerable never appear: one that is sold, no longer held, not yet arrived,
or already promised to another live trade. If something becomes unavailable between opening the
picker and pressing the button — someone else's tab, a sale recorded in between — the ones that went
on go on, and the rest come back named with the reason.

Listing a copy in a trade is a **plan, not a claim**: the copy is untouched, stays in your
collection, and removing the line leaves it exactly as it was.

### Adding what you give, by stamp

A partner's wish list never says *your copy #118*. It says a stamp and a condition, and leaves you
to look. **By stamp** — the second button on the give column — starts from their sentence instead of
from your shelf: pick the stamp (or a whole set), say which condition they asked for, how many, and
the copy is chosen for you.

**Certificate** and **format** open on **Any**, because a wish list says nothing about either. Set
them only if the partner did — asking for *no certificate* or *single* explicitly is a different
sentence from not mentioning it, and this is where you say so.

Which copy you get is decided in a fixed order, so the same list always comes out the same way:

1. a copy you have marked **for trade**, before one you have not — that is where you file what you
   are willing to part with, and your album copy should not go out while a duplicate sits in the box;
2. the **plain single**, before a certified copy or a block — those are worth more, and sending one
   for a stamp nobody asked a certificate for would quietly change the balance;
3. a copy that has a **photo**, because your partner is going to look at it on the shared page;
4. the **lowest copy number**, to settle it.

Ask for three and you get three different copies. If only one answers, you get one line and are told
plainly that two more were asked for — nothing is quietly rounded down. And if you hold none at all,
you get **no line and a gap**: *you do not hold this in that condition* is the answer, and it is
half of what you write back to your partner. Picking a whole set is the same thing many times over —
the stamps you hold become lines, and the rest come back as the list of what you cannot send.

The copies that are never picked are the ones the picker never offers either: sold, no longer held,
still in the post, promised to another live trade, or held back on this one (see below). Everything
is checked again as the lines are written, so a copy that goes in the minutes between is named with
the reason rather than silently promised.

### When several of your copies would do

You are agreeing on **stamps**, but a line names one particular copy — and if you hold four of the
same thing, which of them travels is not really decided yet.

A give line whose stamp you hold more than once shows how many **alternatives** it has. **Click the
chip** — or use *Alternatives…* on the row's `⋮` — to open the list: every copy of yours that answers
the line exactly, drawn as a copy row — thumbnail, copy number, where it is filed, what it cost —
with the one you are sending at the head so you have something to compare against.

Each row carries **two** buttons, and they answer two different questions. **Send this** is *which
copy goes*: press it and that copy becomes what this line promises, while the one it replaced drops
back into the list as an alternative. **Offered** / **Held back** is *whether your partner is shown
it* at all. The row you are sending shows **Sending** instead of the first button — it is already the
answer, so there is nothing to press.

**Exactly** is strict, and deliberately so. An alternative has to match on the **stamp, the
condition, the certificate and the format**. That is the same key the value of the line is looked up
on, so sending one instead of another changes no figure and no verdict anywhere on the trade. A
certified copy is not an alternative to an uncertified one, and a block of four is not an alternative
to a single — those are different lines, not the same line with a different copy behind it.

The same rules that decide what the picker offers decide what appears here: a copy that is sold, no
longer held, not yet arrived, or promised to another live trade is never a candidate, and one stops
being a candidate the moment any of that becomes true.

**Everything eligible is offered by default; you take copies out.** Press **Offered** to hold a copy
back from this trade — the copy stays in your collection, stays available to every other trade, and only this
partner stops being offered it. Press **Held back** to put it back. There is nowhere to write a reason,
because the line's own notes are where anything worth writing down goes.

The copy you are sending has no **Offered** button: it is the promise, and holding back the thing you
are promising is not a state. To stop offering it, send a different one or remove the line.

Swapping never moves a figure. Everything in this list matches the line on stamp, condition,
certificate and format, so the balance, the totals and every verdict read the same before and after.
If the copy you click has been sold, disposed of or promised to another trade since the list was
drawn, the swap is refused by name — *Copy #128 has been sold since, so it cannot take this line*.

Alternatives are live while the trade is **being prepared** or **shared**, which is when the choice
is actually made. Once the trade is agreed they are settled along with the rest of the list.

### When your partner asks for a different one

While the trade is **shared**, your partner sees those same alternatives on their own page — as
pictures — and can say which one they would like. What comes back is a **request**, not a change:
nothing on your list moves until you say so.

A line they have asked about carries a **Partner's pick · Copy #128** chip. Click it and you land in
the same alternatives list, which is where the whole thing is answered — because the question is
*which of these pieces*, and that is something you look at rather than read. At the head of the list
the request is stated with its two answers: **Send Copy #128 instead**, and **Keep the copy I chose**.
The row they asked for is **highlighted** — the whole row, tinted — in the list itself, so you can compare its scans against the
one you had picked before deciding either way.

You do not have to take either answer literally. **Send this** on any row sends *that* copy, which is
useful when their request prompts you to send a third one instead; the request then stays on the row
until you clear it.

Requests are counted above the columns and by the **Needs action** filter, beside partner remarks: it
is your partner waiting on an answer, and nobody else is going to give it. Once the trade is
**agreed** the list is locked, so swapping is refused until you step it back to *Shared*; you can
still clear a request you are not going to act on, and your partner is told on their own page that
the exchange was agreed with the copy shown.

### Adding what you receive

**Add line** opens the stamp picker first, then asks for the condition, certificate status, format
and quantity. You can **create the issue and the stamp right there**, without leaving the trade —
which matters, because a partner's material routinely comes from an area you have never collected,
and stopping to file a stamp halfway through writing down someone's offer is where a list gets
abandoned.

You can also pick a **whole set** instead of a single stamp. A partner offering "Michel 1–12,
complete" is offering twelve stamps, and the picker's set button writes all twelve down at once, each
on the terms you set below. It is a shortcut for *entering* only: what ends up on the trade is twelve
lines, because every figure that follows — the piece count you balance on, your partner's copy of the
list, identifying the material when it arrives — works stamp by stamp.

Nothing on this side creates anything in your collection. It records what is being offered; the
material arrives, and is identified, later.

A receive line carries the **want chip** where the stamp is on your want list — ringed, in the
priority's colour, when *this* line would satisfy one, because the line names the condition,
certificate and format a want is judged on. It is the most useful thing the app can say while you are
negotiating: this is one you have been looking for. (The give side carries the chip too, where it
means the other thing — a copy you already hold never closes a want, so there it reads as an upgrade.)

Beside it, a receive line carries the **goal chip** when one of your
[collecting goals](collecting-goals.md) covers the stamp: *Fills gap*, *Better*, *Same tier*, *Held
better*, with *cert. needed* or *cert. ok* when the goal asks for a certificate at the stamp's value
— the same chip, read the same way, as on an auction lot's lines (see *What your goals say about a
line* in [Auctions](auctions.md)). The give side carries the stamp's goal mark instead, since those
are copies you hold. The chip changes nothing in the balance.

### Importing a Colnect list

A Colnect exchange starts as two lists: your partner exports theirs and sends it, you export your
own and send it back. **Colnect list**, in either column's heading, reads that file straight into the
side it belongs to instead of you retyping eighty-five rows.

On Colnect, open the list and use **Export list → CSV**. Which side you press the button on decides
what the file becomes: on the **give** side it is your partner's list — what they want out of your
collection — and every row has to find a copy you actually hold; on the **receive** side it is your
own list, and nothing has to be found, because your partner's stamps are in nobody's inventory.

Each row is matched twice over. First by the **Colnect item id** the file carries in its `Link`
column: a stamp of yours already carrying that id *is* the stamp. Failing that, by the **catalog
numbers** it prints (`Mi:AD-ES 207, Sn:AD-ES 196, …`) through the same matcher the Assistant uses,
against whichever of those catalogs you keep. The grade travels through the mapping you set in
**Settings → Colnect**, read backwards: Colnect's `MNH` becomes whichever of your conditions you told
the app it means. Nothing here writes a Colnect id onto a stamp — learning an id is the Assistant's
job, done against a page you are looking at.

**Which list is this?** A Colnect export carries every list its stamps are on, not just the one you
exported — what you offer for exchange is usually also on a swap list, and what you want is usually
also on your wish list. The same stamp is then mint on one and used on the other, so the grade and
the quantity are read **per list** and the dialog asks which one you are importing. It opens on the
one the most rows carry, which for an export of a single list is all of them; rows that are not on
the list you picked are greyed out and left out, because they are not part of it.

**Colnect list** opens the file chooser straight away — pick the export and the dialog appears
already reading it.

Every row carries a **thumbnail** of whatever it matched, so a wrong match is visible rather than
something you have to read two catalog numbers to catch, and its name is a **link to Colnect** — the
stamp's own page where the file gave one, and Colnect's catalog-number search where it did not,
which is the page that tells you what an unmatched row actually is. Candidates offered for a row are
listed with their own thumbnails, so *which of these two* can be answered by looking.

Both sides of a row show **every catalog number**, with the one the match rests on picked out in
green: the file's numbers on the left, your stamp's on the right, and the Colnect id highlighted
instead where the id is what found it. A number your stamp carries that the file contradicts is
marked in amber, and a catalog you do not keep is struck through. That is what makes a match
checkable — a row showing only the number that matched would be asking you to take its word for it.

Then you are shown **every row with its verdict**, and the import stays out of reach until each
unanswered one has been dealt with. There are three ways a row can be unanswered, and each is worked
through in place:

- **No stamp.** Either nothing you hold carries those numbers, or several do. Where the matcher found
  candidates they are listed and one click each; otherwise **Pick a stamp…** opens the usual picker,
  which can create the issue and the stamp on the spot.
- **No condition.** A Colnect list states a grade on some rows and not on others — five in eight, on
  a real export. A silent row takes the section's **default condition**, which you set in the
  section's own dialog; where the section states none, or where the grade is one you have never
  mapped, the row waits for you to pick.
- **Fewer than asked for** — give side only. The **Can give** column says `1 of 2` where your partner
  asked for two and you hold one. This is not a failure: *these eleven I cannot serve* is the single
  most useful thing to come out of reading someone's wish list, and it is what you send back. The
  count refreshes as you edit, because the copies are shared between rows.

A row you cannot or do not want to answer is **skipped** on purpose — nothing is imported while a row
is neither fixed nor skipped. An import that quietly dropped rows would leave both of you believing
the list was complete.

The file's own address is offered as a link to keep on the section (see below), ticked by default.

### Colnect lists on a section

A Colnect exchange lives half on Colnect, so a section keeps the **addresses of the lists** it is
about — any number of them, each over the column it belongs to. They sit under the section's heading
and above its two lists of stamps, and they are also printed on your partner's copy of the list,
which is where they matter most: your partner is reading a list of stamps they wrote themselves, and
this is their way back to their own copy of it.

They belong to the **section**, not to the trade as a whole, because that is what an import produces:
you read a file into the mint section and another into the used one, and the link belongs where the
stamps it produced went. One export often covers both — the same address can sit on two sections of
one trade, and each of them is honestly about that list. The same address twice on one section is
refused.

Add one with **Colnect list link** under either column, or let an import add the one it just read.
Editing is in place; the `⋮` menu removes one. Unlike the lines, these are not locked once the trade
is agreed — an address is not a change to what was agreed, and a link added after sharing is exactly
the one your partner needs. Deleting a section takes its links with it.

### Finding things in a long list

**Each column is its own list**, with its own search box and its own filters. That is deliberate: the
two sides hold different numbers of different things, and a question asked of one is usually not a
question about the other.

They **share one scroll** — the page's, the same way a purchase order's lots do. Reading an exchange
list means running your eye down both sides together, and a box scrolling inside itself breaks
exactly that. Instead the section's header and both columns' toolbars **pin** to the top as you
scroll past them, so which section you are in, which column is which, and how to narrow either stay
on screen however far down you go. Group headings pin underneath them, one level under another — with area and year both switched on,
the area stays put while its years scroll past. Long lists load as you
scroll.

Search matches the stamp, the issue and the catalogue number — and on the give side the copy's own
number and where it is filed, so you can pull a piece off the shelf, type its ref, and find it.
Beside it:

- **Condition** — one or several. "The mint grades" is the usual reading, not one grade.
- **No photo**, on the give side only. What to go and photograph before the parcel leaves. There is
  no such filter on the receive side: you have never held that material, so the answer would always
  be "all of it".
- **No catalog value** — nothing priced at that exact condition, certificate and format. On your side
  it is a pricing gap to fill; on the partner's it is the line whose worth cannot be argued.
- **Needs action** — the answer to *what is waiting for me?*, which on a list of two hundred lines is
  otherwise found by scrolling past everything that is fine. It narrows the column to the lines that
  are actually holding something up:
  - a promised copy still **live on a marketplace** — the one collision that blocks **Agree**;
  - a **partner remark** you have not dealt with yet, including *not wanted* and *cannot send*;
  - a promised copy that has **left the collection** — sold, disposed of, or gone in another trade;
  - a line with **no value yet**, which is what holds the trade in *Preparing*;
  - once the trade is **Agreed**, a line nobody has said what became of, which is what holds it back
    from closing.

  The chip **carries its own count**, so you can see how much is waiting before you narrow anything,
  and it goes amber while there is something on it. The count is for the whole column and does not
  move as you type in the search box — *what is waiting for me here* is one number, not one per
  search. Two conditions come and go with the trade: a missing value stops being asked for once the
  list is locked, because that is when a figure can no longer be typed, and a missing verdict is
  asked for only while the trade is agreed. Anything on the line that is simply true and has nothing
  to be done about it — a line that came as a different stamp, for instance — is a mark on the row
  rather than something waiting.

A narrowed column says so: the count reads **12 of 40** rather than presenting a filtered list as the
whole thing.

### Grouping

**Group by** above the sections breaks both sides up by **area**, **year**, **issue** and
**condition** — each switched on or off on its own. They always nest in that order, which is the
order the material contains itself: an issue belongs to a year belongs to an area, and condition
comes last because it describes the piece rather than the stamp.

With none switched on the lists are **flat**, which is the default — most trades are small enough
that a heading over three lines is furniture.

Both columns of every section are grouped the same way. That is the point of the side-by-side layout:
one side broken up by issue beside another broken up by year would be two lists rather than two halves
of one. Each heading counts what is under it across the whole side, not just the part you have
scrolled to.

There is deliberately **no way to drag lines into an order of your own**. A hand-made order is a fact
nobody else can see: your partner reading their copy of the list learns nothing from it, it means
nothing a week later, and it is out of date the moment you add a line. Grouping says the same thing
out loud, and stays true.

### Totals

Each column counts its side, and so does the foot of the screen: copies given, and **pieces** received
with the number of lines beside it when the two differ. The totals at the foot count the whole trade,
whatever a column happens to be filtered to. Neither side is netted against the other — that
difference is the trade.

### Once it is agreed

**Agreeing freezes both valuations onto every line** — the amounts, the catalogues they came from,
their editions, the currencies and the rates. A catalogue edition you load next week will not change
what the two of you shook hands on, and it should not: your partner is holding a printout of it. The
balance block says *Frozen* and gives the date.

Step the trade back to *Shared* and the freeze is released — a list you can edit is a list valued
live, and agreeing again takes a fresh snapshot.

**Agreed locks all of this.** The sections, the lines and both `Add` buttons disappear, and the
screen says why: the partner is holding a copy of the list. Searching, filtering and grouping keep
working — reading the list is exactly what a locked one is for. Step the trade back to *Shared* if you
genuinely need to change what is on it. The trade's own header — the partner, the notes, and both
shipping marks — stays editable throughout, because recording that a parcel went out is not a change
to what was agreed.

## Promised copies and marketplace listings

A copy promised in an **agreed** trade must not also be sold out from under it. Once a trade is
agreed, the copies on your side of it are **committed**, and two things follow:

- **A committed copy cannot go live on a marketplace.** Activating an offer that holds one is
  refused, and the refusal names the trade and the partner. So is adding one to an offer that is
  already live. Preparing such an offer is fine — a draft competes with nothing, and you may well be
  getting ready for the day the trade falls through.
- **A copy already live on a marketplace stops the trade being agreed.** The refusal names the
  listing and the platform. Pause or withdraw it, then agree the trade.

Only *Agreed* commits. While a trade is still *Preparing* or *Shared* you are negotiating, and
nothing is held back; cancelling a trade, or closing it, releases everything it named.

Where you see it: the copy carries a **Promised** chip on the Copies list and on its own screen,
naming the trade; the offer says so in its header at every stage, with a link to the trade; and on
the trade the collision is marked **on the line itself** — a red *Listed · #14* chip on the copy it
is about, with the platform in its hover and *Open offer #14* in the row's ⋮ menu. Above the columns
you get the count, so you meet the blocker while composing rather than when you press **Agree**.

**If a promised copy leaves anyway** — it sells elsewhere, or you mark it no longer held — its line is
marked *Sold elsewhere* or *No longer held* as a warning. It never blocks anything: the copy has
already gone, and refusing to record the agreement would not bring it back. What it needs is a
decision about the line, not about the trade.

## The lifecycle

| Status | What it means |
| --- | --- |
| **Preparing** | You are composing the list. Nothing has left the building. |
| **Shared** | The partner has the list and can see it. |
| **Agreed** | Both sides have committed. The list locks. |
| **Closed** | Both parcels have arrived. The outgoing copies leave the collection and the incoming material becomes an order to identify — see [Closing](#closing-what-it-does-to-your-books). |

You can step a trade back one stage while nothing is settled — un-share a list, or undo an agreement
you have both reconsidered — and you can **cancel** a trade at any point before it closes, and revive
a cancelled one later if the partner comes back. A closed trade stays closed.

**Agreed locks the list.** Once both of you have committed, the sections and lines cannot be edited:
the partner is holding a copy of the list, and quietly changing what was agreed is how a trade turns
into an argument. Recording that reality turned out differently — something withdrawn, something
short — is a separate act, not an edit: see
[What actually happened](#what-actually-happened).

A move that is not allowed is refused and says why, rather than doing nothing. So is a move that is
allowed but not yet earned: sharing or agreeing a trade with an unvalued line on it is refused, and
the refusal names the lines. Agreeing is also refused while a copy on your side is live on a
marketplace — see [Promised copies and marketplace listings](#promised-copies-and-marketplace-listings)
— and closing is refused while any line still has no verdict on it, see
[What actually happened](#what-actually-happened).

## Showing the trade to your partner

Your partner does not need an account here. **Share with partner…** on the trade's ⋮ menu generates a
secret link to a read-only page of this exchange: both sides, section by section, with your scans and
— if you say so — the figures. There is nothing else on it and nothing to click into: the link opens
that one list and reaches no other part of your collection.

**The link stays where you can read it.** Open **Partner link…** on the same menu at any time and the
address is there: copy it again, or press **Open as your partner sees it** to look at the page they
are actually reading. Generating a new link is still how you replace one you have changed your mind
about — it stops the old address working, so your partner needs the new one — and **Withdraw** takes
the page down altogether.

Links generated before Stamporama kept a readable copy cannot be shown: they keep working for your
partner, and the dialog says so and offers you a new one. If your install has no
`STAMPORAMA_SECRET_KEY` set, no link can be stored readably — set the key first, since a new link
would be no more readable than the old one.

**Show values** decides whether any figure crosses. With a catalogue agreed for the exchange, every
line is priced in it and the catalogue is named at the top of the page. Without one, the page falls
back to **your own** valuation and says beside each line which catalogue and edition it was read in —
so leaving this off is what keeps your own figures to yourself. It is off unless you turn it on, and
you can turn it on or off later without changing the address.

**Expires** is optional and blank by default: the link stays live until you withdraw it. An exchange
runs for weeks, and a link that dies mid-negotiation is a phone call.

**The page is in your partner's language.** The dialog's **Language** opens in the language on your
partner's [contact](contacts.md#language), else your collection's own. The page's headings, notes and
buttons are in it, and stamp, series, area, condition and certificate names are too wherever your
collection has them translated — the rest stay in your own wording. Choosing another language saves it
on the contact straight away, so whatever you send them next opens in it too. It changes neither the
address nor anything else about the link: the page your partner already has simply reads in the new
language the next time it is opened. For a language the page has no words in, the dialog says
**Page words in English** — the names are still translated.

The link works at every stage of the exchange except a cancelled one — including while you are still
composing, and after it is closed, when it is the record of what was actually exchanged. Generating a
link does **not** move the trade to *Shared*; that stays your own decision on the ⋮ menu.

While a link is out there, the trade's screen says **Shared link**, with the date your partner last
opened it. The partner link's dialog says how often it was opened, and **Visit history** lists every
opening with its time, IP address and browser — see [Who opened a share link](share-links.md).

Your partner can arrange the page themselves with the same **Group by** chips you have on your own
screen, and the whole list is on the page — not just what has been scrolled to. They have no filters
and no search, so there is nothing to hunt through: everything you are offering and everything you
are asking for is in front of them, in two wide columns, one per side.

**Your scans are the point of the page**, so they behave there the way they do on your own screens:
resting on one enlarges it beside the row, and clicking it opens it full size, with the copy's other
pictures reachable from the overlay and Escape to close. A row shows the front and the back; anything
further is behind a **+2** on the second picture. Only photos of copies on this exchange can be
opened, and only through the link.

**Where you hold several copies that would do, your partner can pick one.** On a give line with
alternatives behind it, the page shows each copy's scans side by side — the one you have chosen
marked *Chosen now* — and your partner chooses the one they would rather have. It is a request and it
is marked as one: nothing on the list changes, and you answer it from the row on your own screen (see
[When your partner asks for a different one](#when-your-partner-asks-for-a-different-one)). A line
where only one copy would do shows no picker at all; there would be nothing to choose. Picking is
open while the exchange is **shared** — before that you are still composing, and after it the list is
settled — and, like the scans on the rows, only the copies actually offered against this exchange can
be opened through the link.

The page is a **screen**, not a printout. If you want a trade on paper, it is the [parcel
enclosure](#printing-the-packing-list-and-the-parcel-enclosure) — the sheet you print from your own
side and put in the box.

## What your partner can say back

Your partner answers on the same page. Under each line there is a tick and a note box: the tick means
*not wanted* on your side of the list and *cannot send* on theirs, and the note is for anything else —
*already have this*, *is it the 1938 printing?*. At the foot of the page there is one more box for
anything about the exchange as a whole. Each one saves on its own, the moment they leave it; there is
no Send button to forget.

**None of it changes your list.** A note or a tick lands as feedback, and what happens next is your
decision. A list that rearranged itself under the person who agreed it would be worse than no feedback
at all.

**What they have already said stays visible to them.** A line they wrote on shows what they wrote, in
words, on the row — with **Change** to edit it again — and a ticked line is drawn **struck out**, so
they can see at a glance that they have already asked for it to come off. Each column says at its head
what it carries — *You left 3 notes and 1 marked not wanted on this side.* — so a remark left halfway
down two hundred lines does not have to be found by re-reading them.

Feedback comes back to you **on the line it is about**. A line your partner ticked carries a *Not
wanted* chip (or *Cannot send*, on their side of the list); a line they wrote on carries a *Partner
note* chip, and what they said is in its hover. What to do about it is in that row's ⋮ menu: on a
ticked line, **Remove the line** takes it off the exchange and **Keep it** leaves it where it is; on a
note there is nothing to apply, so it is **Done** or **Ignore**. Handled remarks stay on their line,
drawn quietly, with what you decided and when in the hover — a remark you half remember is worth
finding again.

Above the columns there are only two things: your partner's note about **the whole exchange**, which
has no line to sit on, and a line saying how many things still need looking at, with **Go to the
first** to jump to one. The count covers marketplace collisions, departed copies and requests for a
different copy too, so one sentence tells you what stands between the list and being agreed.

While there is anything you have not dealt with, the trade shows **Partner has responded** — on its
own screen and on the trades list. It is worked out from the feedback itself, so it clears as you deal
with the marked rows; there is no flag to set or unset.

Your partner can still comment once the exchange is *Agreed*. The list is locked at that point, so
what they leave is a request to reopen rather than a change — and **Remove the line** is refused until
you step the trade back to *Shared*. A closed exchange takes nothing more: the page still shows
everything that was said, but the boxes are gone.

## Sending and receiving

Sending and receiving are **two separate marks**, not stages. Parcels cross in the post, and the one
coming to you routinely arrives weeks before or after the one you sent — so you can record either
first, either alone, and take a mark back if you set it by mistake.

## What actually happened

A trade list is a plan. Stamps get pulled while packing, parcels arrive short, and none of that is a
reason to rewrite what the two of you agreed — your partner is holding a copy of it.

So once the trade is **Agreed**, every line takes a verdict of its own, from **Record what
happened…** on the row's ⋮ menu:

| Verdict | On my side | On my partner's side |
| --- | --- | --- |
| **Sent / Arrived** | It went in the parcel | It arrived as agreed |
| **I withdrew it / Partner withdrew it** | I did not send it after all | They did not send it after all |
| **Never arrived** | My parcel got there without it | Their parcel got here without it |

You can add a note saying why — *gum toned, kept it back*. Taking a verdict back clears the note with
it. Nothing about the agreement moves: the quantities, the conditions and both frozen figures stay
exactly as your partner has them. What is recorded is recorded *beside* them.

**Two balances.** From *Agreed* onwards the balance panel shows what you agreed and what actually
moved, one under the other, with the difference on each line in its own unit — so many pieces, so much
in your own valuation, so much in the agreed catalogue. Nothing is netted across them. That difference
is what you decide on: take it up with your partner, or let it go.

**A withdrawn copy is yours again.** Marking one of your own lines withdrawn releases the copy: it can
go on a marketplace listing again, and any warning about it having been promised goes with it. A line
that went in the parcel or vanished in the post is not released, because the copy is not back.

**A copy that went comes off its location.** Recording one of your lines as **Sent** or **Never
arrived** is the trade's packing: the copy's location and ref are cleared, and its
[history](locations.md#where-copies-have-been) records where it was, naming the trade. The packing
list goes on printing it under the place it was taken from. Taking the verdict back, or changing it to
withdrawn, does not put it back — file it anew; see [Copies that leave](locations.md#copies-that-leave).

**Recording a fact is not renegotiating.** A verdict leaves the trade *Agreed*. If you decide the
difference is worth settling again, use **Reopen the negotiation** on the trade's ⋮ menu — that
unlocks the list and shows your partner that it has changed. On their page, a line you withdrew or one
that never arrived is marked as such, right on the line; everything else is left as it was.

**Closing needs a verdict on every line.** *Mark closed* is refused while any line is still
unanswered, and names the ones outstanding by catalogue number. The panel says so while you are still
reading the list, so you meet it before the button rather than by pressing it.

## Printing: the packing list and the parcel enclosure

Two printouts hang off the trade header, and they are two different pieces of paper for two different
people. Both open at any point in the trade's life — pre-packing a list you are still negotiating is a
normal thing to do — and both print as plain documents: no sidebar, no filters, and always in light
colours even if you use the dark [theme](appearance.md).

### 🖨 Packing list — the sheet you carry to the cabinet

The copies you owe, laid out as a walk through your shelves:

- One **section per storage [location](locations.md)**, in shelf order, with copies filed nowhere in a
  trailing **No location** section. The trade's own **section** is a *column* here, not a division of
  the sheet — grouped by section you would visit the same cabinet three times.
- Inside a section, lines are ordered by the in-location **ref** — what you read off the shelf — with
  refs of the usual `prefix + number` shape sorting by prefix first and blanks last, exactly as the
  sale's [packing list](sales.md#printing-a-packing-list) does.
- One line per **trade line**, never merged. Two identical copies stay two lines, because each is
  answered for separately.

**Ticking is recording.** This is where the discoveries actually happen — you are the person pulling
forty stamps off the shelves, so it is the person who finds the toned one. Pressing a box on screen
records that line as **sent**; pressing it again takes it back. For the pieces that turn out not to be
going, the row's ⋮ menu opens the same **Record what happened…** dialog as the trade screen, where you can
strike a line off with a reason. Both write the line's verdict, so what you record here is what the
[balance panel](#what-actually-happened) and the closing gate read.

Recording is only possible while the trade is **Agreed**, exactly as it is on the trade screen. Before
that the sheet still prints — the boxes are simply boxes to tick by hand, and the sheet says why above
them.

The **Columns** chips pick what prints: **Photo**, **Ref**, **Copy no.**, **Catalog**, **Area**,
**Series**, **Stamp**, **Condition**, **Certificate**, **Section**, and **What happened**. The tick box
always stays. Your selection is remembered globally, across every trade and every collection, and is
kept separately from the sale packing list's — the two sheets are not the same list.

Both trade sheets also have the sale packing list's **Issue format beside catalog no.** switch, under
**Show** in the options panel: turned on, a souvenir sheet's line reads `Mi·PL 200 Bl` — see
[showing the issue format](sales.md#showing-the-issue-format). It starts off, and each sheet remembers
it separately, as it does its columns.

The packing checklist (not the enclosure) also opens with the sale packing list's **By issue format**
box — the pieces to pack, counted by kind, each line with an empty tick box — see
[pieces by issue format](sales.md#pieces-by-issue-format). Its **Format summary** switch under **Show** starts on and is
remembered apart from the sale packing list's.

### 📦 Enclosure — the sheet that goes in the envelope

The same list, written for the person opening the parcel. **Every internal identifier comes off**: no
storage location, no in-location ref, no copy number. Those are your own handles on your own material
and mean nothing at the other end.

- Divided by the trade's **sections**, in the trade's own order — the divisions your partner already
  knows from [their page](#showing-the-trade-to-your-partner) — and read by catalogue number inside
  each one.
- The **boxes print empty**, for your partner to tick off as they unpack.
- A line you struck off still prints, marked **Withdrawn** or **Never arrived**, so your partner knows
  what *not* to look for rather than counting the envelope against a list two lines short. The mark
  keeps its border on paper: it is the one thing on the sheet saying a piece is not coming.

**The figures follow your partner link.** The **Value** column prints only when the trade's
[partner link](#showing-the-trade-to-your-partner) is set to show figures. A trade with no partner link
prints none — you have never made that choice — and the sheet says so, pointing at the **Share with
partner** dialog where the choice lives.

When figures do print, they are the ones from that page and nothing new: the catalogue you agreed on
in the trade's currency, or your own valuation in your base currency where you agreed no catalogue,
with the book named once in the header. A line whose figure is an estimate or your own typed number
says so under it. Lines nobody could price are **counted, not counted as zero** — the total says
*+ 2 without a figure* rather than quietly swallowing them. The totals are the **agreed** ones even
where a line was struck off: what you agreed is what you agreed, and the marks are what is recorded
against it.

Both sheets carry two lines at the foot of every printed page — the trade number and both names,
then the version, collection and time the sheet was generated in your own timezone — so a page that
slips out of the stack can be matched back, and two printings of the same trade can be told apart. The list stops above those two lines on
every page, never splits a row between pages, and repeats its column headings on each page. A
section's heading never ends a page alone — it moves to the next page with its first copy — and a
section running over a page break is named again at the top of the next page, marked **(cont.)**. **Page
numbers** come from the browser: tick **Headers and footers** in the print dialog.

## Closing: what it does to your books

Closing a trade is what turns it into inventory. Two things happen, and neither of them involves
money.

**The copies you sent leave the collection.** No sale is recorded, because nothing was sold, and no
disposal either, because nothing was lost. They stop counting towards what you hold, they stop being
offered by any picker, and each of them reads **Traded away · #7** wherever it is shown. The Copies
list hides them by default, like sold ones — turn on **Include sold & traded** to see them again.

**What came in becomes an order.** You will find a link to it on the trade, and the trade named on
the order: the partner is the supplier, and there is one lot for each line that actually arrived.
Identify the material against that order exactly as you would a parcel you bought — scan the cards,
cut them into tiles, name each piece. If a line arrived as a different variant from the one you were
promised, the trade's row says so: *Came as Mi·PL 402*, for you to confirm or to correct.

**What the incoming material cost is what the outgoing material cost.** Your copies leave at what
you paid for them, and the sum of that becomes the pool of what came back, split across the lots by
catalogue value. Nothing is recorded as profit: you did not earn anything by exchanging stamps, you
changed what your money is sitting in, and the profit — or the loss — shows up honestly when you
eventually sell. A copy you withdrew carries nothing, since it never left; one that vanished in the
post carries its cost all the same, since it did.

**Postage is the one real cost.** Type it into the order's shipping field and it is spread over the
incoming copies like any other shared cost.

**A lot may have to wait.** If one of the copies you sent is itself still on an open order — bought
in a big lot you have not finished intaking — then what it cost is not settled yet, and neither is
what the incoming material cost. Closing the incoming lot is refused until then, and says which
orders it is waiting on. Everything else about the trade is finished; only the arithmetic is queued.

Closing does not create an order when nothing arrived at all.

## The list

The trades list shows, per trade: the partner, the trade number, the status, whichever parcels have
been marked, the count on each side, and how the trade is balanced. The receive side shows **pieces**,
with the number of lines beside it when the two differ — three lines can be thirty stamps.

Filter by status, and search by the partner's name. The search box also takes a trade number: type
`#7` to narrow the list to it, or jump straight to the trade's own screen from anywhere with `t 7`
in the [quick-jump box](quick-jump.md).

Deleting a trade removes it, its sections and both sides' lines. **The copies it named stay in your
collection** — listing a copy in a trade is a plan, never a claim on it. For the same reason, a copy
that appears in a trade cannot be deleted, and neither can a contact who is a partner on one: detach
them first. A **closed** trade that created an order cannot be deleted either, since that order's
figures are this trade's outgoing copies; delete the order first if you really mean to.
