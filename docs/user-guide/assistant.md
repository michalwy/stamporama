# Stamporama Assistant (browser extension)

The Assistant is a Chrome extension that connects marketplace pages to your collection while you
browse. On a Colnect list page it tells you which stamps you already have, which need a decision, and
writes the Colnect links back into Stamporama. On an **Allegro auction** or a **Philasearch lot** it
captures the lot you are bidding on into your [watchlist](auctions.md). On your own **Delcampe sold orders** and your own
**Colnect transactions** it tells you which of them you have already written down, and records the
ones you have not. It is also the only part of Stamporama that ever **writes** to Colnect: it can
apply a [list difference](colnect-lists.md#applying-a-difference-on-colnect) for you, one throttled
change at a time.

On **any page whatsoever**, selecting a catalog number and right-clicking answers the two questions
you opened the listing with — [do I still want this, and have I already got
it?](#find-in-stamporama--asking-about-anything-you-can-select)

It reads three kinds of Colnect page: a catalog **list** page, a single **stamp** page (its minor
variants), and the site-wide **search results** page — so a stamp you found by searching can be
matched without opening it first.

It is not part of the web app: you install it into Chrome once per machine, then connect it to your
instance.

## Installing it

The Assistant is published as an **unlisted Chrome Web Store listing** — not searchable, but
installable by anyone with the link:

<https://chromewebstore.google.com/detail/lhbaflbkfgahmcbgmlibleedmfcdjedf>

Click **Add to Chrome**. That is the whole installation: no settings, no policy, nothing per
machine.

Chrome keeps it up to date on its own, the same way it updates any other extension.

## Connecting it to your collection

Nothing is typed in, and no token is copied by hand:

1. Open the collection you want the Assistant to write to.
2. Go to **Settings → Assistant & API** and choose **Connect Stamporama Assistant**.
3. With that page still in front, click the Assistant's toolbar icon.

The connection appears in the extension's options, active and named after your collection. Repeat it
per collection, or per instance if you run more than one — the extension keeps them side by side and
shows the active one in a coloured badge, so it is always clear where a match will be written.

You can revoke a connection at any time from the same **Settings → Assistant & API** screen.

## Tokens, and what each one may do

Every connection is a **token**, and **Settings → Assistant & API** lists them all — the ones the Assistant
created for itself when you connected it, and any you made by hand. Revoking one cuts off whatever
is using it, immediately. (An AI app that signed in as a *connector* is not a token: it is listed
under **Connected apps** on the same screen — see [Connecting an AI assistant](agent-api.md).)

Each row carries two chips, and they answer different questions. Select the row and its details,
beside the list, say each one in a sentence — with when the token was made, when it was last used,
and **Revoke**.

Connecting the Assistant again — from another browser, or to replace a token — makes a **new**
token and leaves the old one in the list, working, until you revoke it; all of them are called
*Stamporama Assistant (registered)*. **Last used** is how to tell them apart: it moves whenever the
Assistant talks to Stamporama with that token, whether or not you are also signed in to Stamporama
in that browser. A token whose Last used stays old, or *Never*, is no longer used by anything and
can be revoked.

**What it is for** — *Extension* or *Agent*. This is a label, so you can tell one line of the list
from another; it does not change what the token may do.

**What it may do** — *Read only* or *Read and write*.

- **Read and write** is the full thing: it can look at this collection, change it, and write to
  Colnect through the Assistant. Connecting the Assistant makes one of these, because that is what
  the Assistant needs in order to do its work — nothing about connecting has changed.
- **Read only** can look at this collection and change nothing in it. Anything that would change it
  is refused, and the refusal says which kind of token would have been needed. All an agent can send
  with one is a [report about Stamporama itself](agent-api.md#sending-feedback-about-stamporama-itself),
  where your installation takes them. It cannot widen
  itself: you are the only one who can hand out a token that writes. Given to the Assistant, a read
  only token can look things up and preview Colnect matches, and anything that would write is
  refused as unauthorized.

**Read only is the one to hand to an AI agent you are still trying out**, or to anything you want to
show your collection to without letting it touch anything.

To make a token by hand — for a script, an agent, or a browser without the Assistant — choose
**Generate token** at the top right of the page and pick both. The token is shown **only once**, in a
window of its own: copy it then, and if you lose it, revoke it and make another.

Where you sign in [with an account you have elsewhere](authentication.md#when-you-sign-in-somewhere-else), the tokens
here are the extension's only, and an agent gets its access
[in that account](agent-api.md#when-you-sign-in-somewhere-else).

**To hand this collection to an AI assistant**, that is the token you want, and
[Connecting an AI assistant](agent-api.md) is the rest of it: where to point the client, and what
such an assistant can and cannot do.

Every token that existed before this choice arrived is an **Extension** token that can **read and
write** — which is exactly what it could do before, so nothing you already have stopped working.

## Matching from an offer

The Assistant is usually started from a Colnect page you are already on. It also works the other way
round: an offer being prepared knows which of its stamps have no Colnect item-ID, and its **Items**
card can hand them over one at a time — **⚡ Link** on a row, or **⚡ Link all** for the
whole gap. Each opens that stamp's Colnect search in a tab beside the offer and brings this window up
on it; you match as usual — confirm a candidate or press **Write** — and the item-ID appears on the
offer screen without reloading it. See
[Filling the missing item-IDs](offers.md#filling-the-missing-item-ids-without-leaving-the-offer).

Once the stamp you pressed Link on is matched, the Assistant **closes the Colnect tab it opened** and
the window with it, and you are back on the offer, whose strip says the stamp is linked. With
**Link all**, the next stamp's search then opens in its place. A match that lands only on some other
stamp from the same search page leaves the tab open — the one you asked about is still owed — and so
does a match that fails. A Colnect tab you opened yourself is never closed. If you'd rather look at
Colnect's page afterwards, turn off **Close Colnect tabs when the job is done** in the extension's
Options.

Those buttons only appear on an instance the Assistant is connected to — connecting is what lets the
extension read that page at all.

## Copy ID on Colnect

Wherever a Colnect page states an item-ID — a stamp's own page, its *Minor variants*, the cards of a
list page, the stamps in the site's search — the Assistant adds a small **Copy ID** button showing
the number. It copies the bare number for [Enter ID](offers.md#entering-an-item-id-by-hand) on an
offer's Items card, for the stamps you link by hand. It reads the page only.

## Capturing an Allegro lot

Click the toolbar icon while an **Allegro auction** is in front of you and the Assistant opens a
small **Capture auction lot** window instead of the matching one. It has read the page already: the
title, the seller, the closing time and the current bid, with Allegro's **offer number** in the lot's
own number field and the listing's address recorded for you.

Everything shown is editable before it is saved — what a marketplace prints is a proposal, not a
fact about your collection. The seller in particular: Allegro shows a shop name, and you may well
file that seller under another name here. Correct it and the parcel is chosen for the name you typed.

Under the fields, the Assistant says what saving will do:

- **Joins the open parcel: Philkam · Allegro** — the seller already has a sale being bid on, and
  this lot goes into it, exactly as [Add lot](auctions.md#adding-a-lot) would.
- **New parcel: Philkam · Allegro** — the seller has no open sale, so one is started with their own
  premium and shipping copied onto it.
- **Already watched — the bid will be refreshed** — you have captured this listing before. Saving
  records the new bid and the moment you checked it, and touches nothing else you have typed onto the
  lot. That makes the toolbar icon the fastest way to bring a price up to date.

Two rules are worth knowing, because they are deliberate:

- **Only auctions.** A *Kup teraz* offer is refused, in as many words. The watchlist is for things
  that are being bid on and close at a known moment; a fixed-price offer has neither, and you would
  be tracking a lot that never ends. Buy it and record it as a [purchase](purchases.md).
- **What the lot holds is never written off the listing by itself.** The stamps a lot contains are
  entered in Stamporama, on the lot itself — or, with [AI suggestions](ai-suggestions.md#reading-an-auction-lot)
  switched on, proposed by **✦ Read lot** below and saved only when you say so. A composition that
  is quietly wrong is worse than one you have not written yet — it is what every catalogue figure and
  every headroom is computed from — so every proposed line is yours to tick or untick first.

### Read lot — the AI proposes what the lot holds

With [AI suggestions](ai-suggestions.md) on and a key saved, the window stays open after **Save
lot** and offers **✦ Read lot**. Pressed, the lot's description and up to six of its photos go to
your instance and from there to the AI, which looks the stamps up in your catalogue and comes back
with a list: one line per stamp, how many, and the grade where the listing states one (*unknown*
otherwise). Each line says what your [collecting goals](collecting-goals.md) think of the stamp, and
under the list are the floor, fair and walk-away figures for the lines as read.

Untick what is wrong and press **Save lines**: the ticked lines become the lot's contents, replacing
any it had. **Close** writes nothing. The description and the photos are not kept — the Assistant
does not even download the photos; it passes their addresses on — and they leave only when you press
Read lot. Philasearch lots work the same way.

Before the first capture, switch the **Allegro** [platform](platforms.md) on: the **Platform** tab of
**Settings → Allegro**, **Switched on**. Until it is, the capture window says so and saves nothing.

That switch is about a marketplace you *buy* on, and it is all the capture needs. Connecting the
Allegro account you *sell* from is a separate, optional step on the same tab — see
[Allegro](allegro.md).

## Capturing a Philasearch lot

The same toolbar click works on a single lot's page on **philasearch.com**, in English or in German.
Philasearch lists the sales of auction houses, and that changes what the window can read:

- **The seller is the house** and the platform is Philasearch. The house's name is proposed from the
  page and can be corrected before saving.
- **The parcel is the house's sale**, named as the page names it — *Christoph Gärtner 66th Auction*.
  A lot joins your open sale of that name on Philasearch, and starts it when there is none. A lot
  from the house's next auction therefore starts a new sale, even while the previous one is still
  waiting for its invoice.
- **Lot no is the house's own lot number**, as printed in its catalogue.
- **Opening price** is the lot's *Minimum bid* (or *Opening bid*, where the house prints an estimate
  as well).
- **My bid** is the bid you have placed on Philasearch, once you have placed one. Houses take written
  bids, so the page never shows what a lot currently stands at — there is no *Current bid* field for a
  Philasearch lot.

Capturing a lot you are already watching updates **your bid** from the page and touches nothing else.
A lot you have not bid on yet has nothing new to record, and the window says so. The lot is
recognised by Philasearch's own address for it, not by its lot number — *Lot 1* is in every sale
there is.

**After-auction sales** are refused, in as many words: those lots are no longer being bid on.

Before the first capture, switch the **Philasearch** [platform](platforms.md) on: **Settings →
Philasearch**, **Switched on**.

## Find in Stamporama — asking about anything you can select

The other three gestures start from a page the Assistant recognises. This one starts from **any page
at all**: select a catalog number — in an auction title, a dealer's list, an email — right-click it,
and choose **Find "…" in Stamporama**.

A small window opens with what your collection holds, in these groups:

- **Your goals are looking for** — first: the stamps a [collecting goal](collecting-goals.md) still
  misses, or holds and would like better. Only when a goal covers what was found.
- **Copies** — the pieces in hand it matches, by condition and shelf reference.
- **Stamps** — the catalogue entries the text matches that you are *not* looking for.
- **Issues** — the sets the text names.

What a goal is looking for leads because it is what the window is for; copies come next because
"have I got this?" is the question you clicked with and a copy is the only row that answers it
outright.

### What a row shows

Every row is built the same way, so you can compare one section against another without re-reading
the layout: the stamp's **picture** on the left, then its **catalog numbers as chips** — your area's
primary catalogue first and drawn louder, the others beside it — then the stamp's name **where it
has one**, and under it where it sits: area, the issue it belongs to with its year, the year it was
issued. A stamp nobody has named draws no name line; the chips are the identity, and a column of
*Unnamed stamp* would say nothing. A copy row never falls back to its own number either — that
number is already the first mark on the right of the row.

Below that, each kind of row says its own thing. A **goal** row says what the goal is looking for;
a **copy** shows what that copy is, in short chips — `MNH`, `PC`, `Pair` — with the full name on
hover. The three axes are told apart by their shape rather than their colour: condition is
filled, certificate outlined, format dashed. Colour is already spoken for on these rows — a copy's
disposition — and a second meaning on it would leave neither readable.

A copy with no picture of its own falls back to its stamp's catalogue photo. You opened the window
to recognise a stamp, not to check which copies you have photographed.

### Your goals are looking for

When one of your [collecting goals](collecting-goals.md) covers a stamp the text matched, and the
goal is not yet content with it, the stamp is listed here — one row per goal:

- **Missing** — the goal has no copy of the stamp.
- **Looking for better** — you hold a copy below the goal's *good enough* line.
- **No certificate** — you hold a copy whose value calls for a certificate it lacks.

Under the stamp, the row names the goal and says, in the same words as the stamp's phone screen:
the copy the goal counts, the conditions that would be better (for a missing stamp, the ones the
goal looks for), and what the goal's certificate thresholds ask for at the stamp's catalogue value
in each condition that has a price. The held figure at the end of the row is the stamp's own, as
everywhere in this window.

A stamp its goal is content with gets no row here. With no goal defined, or with an instance that
does not know goals yet, the section is simply absent. Nothing is sent to the page you are
looking at: the window only reads your own instance.

### The rest

A stamp a goal is looking for appears **only** in its section above — it
is not repeated under *Stamps*, which would turn that section into a highlight rather than an
answer. The link is the same
either way.

Every stamp row carries what you hold. **Not held** is spelled out rather than left blank, because it
is half of what you clicked for. A stamp whose pieces are filed on its variants says so separately
(*2 copies · 3 under variants*): copies of a specific variant are not copies of the umbrella, so the
two are never added together.

A **stamp** row also names its subtype where it has one, and says when copies of it may be filed on
its variants, so two siblings sharing a number are still told apart.

Each **copy** row carries what that copy is *for* — **In collection**, **For sale**, **For trade** —
in the same chips and the same colours the inventory list uses. Knowing you hold one is half the
answer; whether the one in hand is a keeper, a duplicate already on sale somewhere, or trade material
is what decides whether the lot in front of you is worth bidding on. A copy can wear more than one:
they are three independent marks, not one state. A copy you have never given a disposition to shows
none of them, exactly as it does in the app.

Every row is a link into Stamporama and opens in a tab of its own, so the page you were reading stays
where it is.

The text in the box is **yours to fix**. A selection catches what your mouse caught — a stray word, a
seller's own prefix glued to the number — so edit it and press **Search** again rather than going back
to the page to select more carefully. It searches exactly as the app's own boxes do: a full catalog
identity (`Mi PL 200`, `MiPL200`, `200`), a stamp or issue name, or a shelf reference.

It reads and never writes, and it answers for the **active connection** — the coloured badge at the
top says which, and the selector beside it re-asks another collection the same question.

## Closing the window

The Assistant opens in its own small window — the matching one, the capture one and the search one
alike, and always one at a time: opening any of them re-points the window you already have. **Escape**
closes it, or, while a confirmation is on screen, cancels that first and leaves the window open.
Nothing is lost either way: a confirmed write reached your collection the moment you confirmed it,
and the page is read afresh the next time you click the toolbar icon.

**Write auto-matches** closes the window for you. It asks nothing first — the button already names
exactly what it will do (*Write 8 auto-matches + 3 catalog numbers + 2 dates*), and an auto-match is one the
matcher had no doubt about — then writes and closes as soon as your collection has answered, leaving
you back on the page you were reading. The one exception is a
[date you already hold being replaced](#when-colnect-knows-the-date-and-you-dont), which is confirmed
once for the whole page before the write. It sends only the matches it just named, so writing one match on
a page of two hundred stamps takes about as long as writing one on a page of one. The two writes that really are a decision still ask: linking one
of several candidate stamps, and [replacing a catalog number](#when-colnects-number-disagrees-with-yours)
you already hold.

**Save** in the capture window closes it the same way, as soon as the lot has reached your
watchlist. There is nothing more to do here — what the lot holds is written in Stamporama, on the lot
itself — and the listing you were reading is right behind the window. A save that *fails* leaves the
window up, with your corrections still in the fields and the reason on screen.

## Decisions that are already made

The Assistant never silently replaces a Colnect ID you already have. So when one of your stamps is
linked to a *neighbouring* Colnect item, that stamp keeps coming back under **Needs your decision**
every time you re-scan the page — even though you settled it long ago.

Those rows are hidden by default. A row disappears only when **every** stamp it could be linked to
already carries a Colnect ID; if one of the candidates is still free, the row stays, because that
free stamp is most likely the answer.

When there are hidden rows, a **Show N already linked elsewhere** checkbox appears beside the *Fill
missing…* tick boxes — tick it to bring them back and change one. It only filters what is on
screen (nothing is re-matched), and the extension remembers the setting.

## When Colnect's number disagrees with yours

Matching a stamp also compares the catalog numbers on both sides. Numbers Colnect lists for catalogs
your stamp has none of are added for you — that is the **Fill missing catalog numbers** tick box, and
it is the whole of what a match writes to your numbers by default. A catalog where the two sides
carry *different* numbers is only reported: a match is not evidence that yours is the wrong one.

When you look and decide Colnect is right, the row says so and offers the change:

> `Mi·PL 3690` → `Mi·PL 3691`  **Use Colnect's**

Clicking it replaces that one number, on that one stamp, after a confirmation naming both values.
Nothing else moves — your other catalogs, and the Colnect link itself, are untouched — and once it is
written both sides show the number as agreeing.

It is offered only where the window knows which stamp it is talking about: a stamp already linked to
the item, or a row with a single candidate. A row still offering you several stamps to choose between
has not settled which one this is, so there is nothing to correct yet — pick the stamp first.

Two things it will not do:

- **Store a number it cannot read as yours.** Colnect prints numbers with a country code (`PL 3691`)
  and you store them bare (`3691`) under an area that knows the prefix. If your area sets no prefix
  for that catalog, or Colnect's prefix is another area's entirely, no button appears — the same two
  cases where a missing number is not filled in either.
- **Quietly create a [duplicate catalog number](duplicate-catalog-numbers.md).** If the new number is
  one another stamp already holds, the collection's own rule decides: under *block* the change is
  refused and the other stamp is named, under *warn* it is made and the collision reported.

## When Colnect knows the date and you don't

Your stamps are usually dated by year — a stamp starts from the year of the issue it was filed under,
and a variant from the stamp it hangs beneath. A Colnect catalog page normally states the **day**:
*Issued on: 1945-01-22*.

So a match fills your date in too, for the parts of it you have none of. That is the **Fill missing
issue dates** tick box beside *Fill missing catalog numbers* — its own switch, because wanting
Colnect's numbers and wanting its dates are two separate appetites, and it is also in Options. A
stamp dated `1945` matched against that page gains the month and the day and keeps its year; a stamp
with no date at all gains all three. Nothing you typed is replaced, and where Colnect knows no more
than you do — it prints a year, you already have the full date — nothing is proposed at all.

The preview says so per stamp before anything is written, as a ticked box and a chip under the
stamp's numbers:

> ☑ `+ 22 Jan 1945`

**A date the two sides state differently is only reported**, exactly as a disagreeing catalog number
is: a match is not evidence that your date is the wrong one. The row shows both, also ticked:

> ☑ `23 Jan 1945` → `22 Jan 1945`

Both kinds of date row are **ticked when you open the window**, and **Write** does all of them at
once — its label counts them (*Write 8 auto-matches + 3 catalog numbers + 2 dates + 1 date change*).
Untick any row you want left alone: an unticked fill leaves the stamp's date exactly as it is, and an
unticked disagreement keeps your date. Because replacing a date destroys something you typed, the
ticked replacements are confirmed **once** before the write, naming how many stamps are about to be
re-dated — one confirmation for the page, not one per stamp.

Unticking is for the page in front of you and is forgotten when the window closes; the standing
answer is the **Fill missing issue dates** tick box above the list.

A disagreement is offered only where the window knows which stamp it is talking about: a stamp
already linked to the item, or a row with a single candidate.

It replaces the date **whole**. If Colnect states only a year and you hold a full date whose year
disagrees, taking Colnect's date leaves you with that year alone: your month and day belonged to a
year you have just called wrong, and keeping them would store a date neither side ever stated.

Only the matched stamp is dated. The **issue** it belongs to keeps its own year — that record covers
many stamps, and one Colnect page is about one of them.

## When Colnect knows what the stamp is

A Colnect catalog page prints more than the numbers and the date: what the stamp is denominated, how
it is perforated, its colour, its watermark, its paper and how it was printed. Those are the six
[stamp attributes](collections.md#stamp-attributes), and nobody is going to type them for a thousand
stamps by hand.

So a match fills them in too, for the attributes your stamp states nothing for — the **Fill missing
stamp attributes** tick box, beside the other two and its own switch for the same reason: wanting
Colnect's numbers, its dates and its attributes are three separate appetites. The rules are the ones
you already know. Nothing you typed is replaced; a value the two sides state differently is only
reported; and where you already agree, nothing is proposed at all.

Each attribute is its own row under the stamp, named and ticked:

> ☑ colour `+ Carmine`   ☑ perforation `11½` → `12`

**Ticks are per attribute**, not per stamp: take the colour and leave the perforation if that is what
you mean. **Write** does the lot at once and counts them in its label (*… + 4 attributes + 1
attribute change*), and the replacements are confirmed once for the whole page, together with the
date changes — they are the same act on two kinds of field.

### Colnect's words and yours

Colnect states a colour as a word of its own — *Carmine*, *Grey Red* — while your collection keeps
its own list of colours, watermarks, papers and printing methods. So there is a mapping, in
the **Attributes** tab of **Settings → Colnect** ([Colnect attribute
mapping](collections.md#colnect-attribute-mapping)): a field beside each of your values saying what
Colnect calls it, one list at a time. **Fill matching** fills in every blank one with your own
value's name, which is usually right — most of these lists are built from catalogue words in the
first place — and you correct the ones that are not.

A Colnect word that maps to none of your values is **reported, never written**:

> colour `Vermilion — not mapped`

Nothing is created for you, and that is deliberate: a vocabulary that grows itself from scraped pages
fills up with near-duplicates within a week. Map the word once in Settings and every later page
knows it. It blocks nothing meanwhile — the stamp's other attributes are filled as usual, and the
match itself is unaffected.

Denomination and perforation need no mapping: they are recorded as printed on both sides.

The stamp's [issue format](collections.md#issue-formats) is filled the same way, from what Colnect
prints as its **Format** — *Souvenir Sheet*, *Miniature Sheet* — through the same tab, where your
issue formats are the last list:

> ☑ issue format `+ Souvenir sheet`

Colnect's **Stamp** is an ordinary stamp, which is no issue format, so it adds nothing — and it is not
a disagreement with an issue format you set yourself either, since a stamp taken from a souvenir
sheet is a *Stamp* on Colnect. A format that maps to none of yours is reported like any other word
(`Miniature Sheet — not mapped`), and one that differs from the issue format you set is a replacement
you tick, as for every other attribute.

## Filling a sale form for you

The Assistant also works the other way round: **⚡ List via Assistant** on a ready offer — in the
[Listing screen](offers.md#listing-an-offer-from-its-row) or in the offer's own header, which offers it
on a **Preparing** offer as well once it passes everything **Mark ready** asks for, marking it ready
on the way — opens the platform's sale form in a new tab and fills it in — the items being sold, each copy's condition in the
platform's own grades, the price, the number of sets and the two texts.

On Allegro it also fills the **category's own parameters** and the delivery, handling time and
returns from the offer's [listing profile](allegro.md#listing-profiles) — everything the **On
Allegro** card on the offer shows.

It **never submits**. The form is filled and left in front of you to check and post yourself. When it
is done, the offer's card in Stamporama lists what was filled and what was skipped, so a field it
couldn't answer — a condition with no grade on that platform, a text over the platform's limit — is
something you learn there rather than after posting.

### Going back to a listing that is already live

An **Active** offer's header carries **⟳ Update via Assistant** instead, which opens the *edit* form of
the listing the offer is already posted as and re-fills it the same way. Everything is reloaded from
the offer whether or not it changed, and the listing's pictures are **replaced** with the offer's
current set rather than added to. Saving changes almost nothing in Stamporama — the offer was already
live — except that it clears the offer's **Changed since listed** flag, since the live listing has just
been reloaded from the offer. That flag is how you find the listings worth coming back to in the first
place; see [Listings that no longer match](offers.md#listings-that-no-longer-match).

If some of the offer's sets have sold elsewhere, the update takes them off the offer first, after a
confirmation listing them, and regenerates the photos before the form opens; see
[When sets have sold elsewhere](offers.md#when-sets-have-sold-elsewhere).

Colnect serves the same form at an edit address, so its listings can be updated this way; Allegro's
cannot, and is corrected on Allegro's own screen. The details are in the
[offers guide](offers.md#update-via-assistant).

### Allegro's form is a walk through five steps

Colnect's sale form is at an address, and opening it is the whole of getting there. Allegro's is not:
its form is a **five-step wizard** — the product, the pictures and description, the details, the
delivery, and a summary — and each step has to be filled before it lets you on to the next.

The Assistant walks all of it. It runs Allegro's product search with your listing's own title and
takes the *"Mojego produktu tu nie ma"* way past it: you do not choose a product from Allegro's
catalogue at any point, because your stamps are not in it and a listing filed against somebody else's
product is not what the offer says it is. It then fills the description step, picks the offer's
**category** by walking Allegro's own list of category names down to it, hands your pictures to
Allegro's uploader, and carries on through the price and the delivery — stopping on the summary,
with **Wystaw na Allegro** left for you to press.

Two things follow from the way that form works, and both show up in the report:

- **Allegro will not go past the pictures step without a picture.** An Allegro offer with none is
  refused before ⚡ opens anything, so this only shows up when the pictures could not be fetched on
  the day — the Assistant fills what it can, stops there, and says so.
- **Allegro fixes a Buy Now listing at 30 days.** The form offers no choice, so a listing profile's
  duration only ever applies to an auction.

What it fills once it is there, and the three things it leaves to you, are in the
[Allegro guide](allegro.md#listing-through-the-assistant).

Colnect sometimes answers the sale form's own address with a short **"checking your browser"** page
that reloads itself into the real form a moment later. The Assistant waits that page out: it fills the
form once the form is actually there, rather than filling the interstitial and reporting a listing
that is blank in the browser. If the page never turns into the form — a sign-in, a challenge you have
to solve yourself — it gives up after a few seconds and says so; deal with the page and hand the offer
over again.

### The pictures go in too

Your offer's rendered images are attached as the **last** step, once every other field is in: the same
set, in the same order, under the same file names as the offer's ZIP — what you marked do-not-publish
and anything past the platform's photo limit are left out here exactly as they are left out there.

They go in last on purpose. Colnect uploads a picture the moment it is handed over, before the sale is
saved, so nothing reaches the marketplace until the filled form is in front of you. You will see the
thumbnails appear in Colnect's own uploader — that, rather than the report, is what says they arrived.

If some of them can't be attached, the report says which and why, and the rest of the filled form is
left alone: download the offer's ZIP and drag the missing ones in.

Pictures that were never generated are no longer one of the reasons: **⚡ List via Assistant**
generates them before it opens the form, waits for the run and then goes on with the images it has
just made. See [List via Assistant](offers.md#list-via-assistant) for what it does when that run
fails or leaves a group out.

### When you post it, the offer goes live by itself

Press the platform's own Save and the Assistant reads the listing's own address off the page it lands
on, and hands it back. The offer then moves **Ready → Active** in Stamporama, with its listing date
stamped and that URL recorded — the field that goes stale first if it is left to be pasted in later.
The report strip says so and links to the live listing.

It closes the loop even if you have moved on: the offer is activated whether or not the Stamporama tab
that started the listing is still open, or still showing that offer.

Once the listing is safely recorded, the Assistant **closes the Colnect tab** it filled and brings the
offer's tab back to the front, where the report strip shows the offer activated with its listing's
address. A saved [update](#going-back-to-a-listing-that-is-already-live) closes its tab the same way.
The tab stays open whenever something is left for you to look at: a listing whose address could not
be recorded (the entry page is then the one place you can still copy it from), a form you have not
posted, a check page Colnect put in front of the form. The switch in Options that keeps Link's tabs
open keeps these open too.

Two things it deliberately doesn't do:

- **A form you abandon changes nothing.** Close the tab, or walk away from it, and the offer stays
  Ready exactly as it was. Nothing is posted, so nothing is recorded.
- **A listing whose URL can't be read is reported, not guessed at.** If you post one and the Assistant
  can't make out the entry's address, it says so — activate the offer here as usual, pasting the URL in
  or leaving it blank, which has always been an accepted answer.

For this to be offered, the connection has to be the one this instance is scripting: the Assistant
registers your instance's address when you connect it, which is what lets a page of yours hand an
offer over without any click on the toolbar. Connect it again from **Settings → Assistant & API** if the
button says it is not installed on a browser where it plainly is.

## Closing a Colnect listing

An **Active** Colnect offer's header carries **Close via Assistant**, for the day the stamps should
stop being for sale there. It asks you to confirm first; confirm, and the Assistant closes the listing
on Colnect and Stamporama then **withdraws the offer**. The dialog stays busy until both have
happened, and a toast says so.

It uses your own Colnect session in this browser, from a Colnect tab it finds open (or opens in the
background), exactly as [applying a Colnect list difference](#applying-a-colnect-list-difference)
does. Nothing is typed or clicked on Colnect's page.

- **Only Colnect's own confirmation counts.** If Colnect answers anything else — you are not signed in,
  the sale is paused there, it has no listing by that code — the dialog shows why and **the offer
  stays Active**. Resume a sale paused on Colnect, or sign in, and try again.
- **If the close cannot be done at all** — the Assistant cannot reach a Colnect page, or loses it
  midway — the dialog says what happened and **the offer stays Active**. Try again, or close the
  listing on Colnect yourself and then withdraw the offer here.
- **A closed listing can be reopened on Colnect**, from its own page. The offer here cannot: Withdrawn
  is final, and selling again means a new offer.
- **If Colnect closed it but the offer could not be withdrawn**, the dialog says that too, and its
  button then retries only the withdrawal.

The button is there only for an offer that records which Colnect sale it is — the one set when the
listing's URL was captured or pasted in. Offers on other platforms are withdrawn by hand, after taking
the listing down there.

Several listings can be closed — or updated — from the **offers list** too, one row at a time or the
ticked ones together; the Assistant takes them one after another. See
[Updating and closing from the offers list](offers.md#updating-and-closing-from-the-offers-list).

## Reading the Colnect market

An offer on Colnect has a [Colnect market card](offers.md#checking-the-colnect-market), and its
**Check Colnect market** button asks the Assistant to read what Colnect's marketplace asks for the
offer's stamps — every condition, every page of listings, cheapest first. It does so from a Colnect
tab it finds open (or opens in the background), in your own Colnect session, the way
[closing a listing](#closing-a-colnect-listing) does, unhurried: 2 to 4 seconds between any two pages
(a random pause each time), the same pace the Listing keeps between two offers. An offer holding a
whole series is many pages — every stamp's listings, and the lots that could be the same set — so it
takes a little longer than a single stamp. It only reads: nothing on Colnect is clicked, changed or
posted, and nothing is read until you press the button.

If Colnect stops the browser with its **Human Challenge** page (*"You have made many suspicious
requests…"*), or answers *too many requests*, the Assistant stops reading at once and says so — it
never answers the challenge for you. A run on the Listing stops there too, keeping the offers it did
not read for **Resume**. Wait a few minutes before you resume; Colnect lets the browser back on its
own.

The listings go back to the offer's screen, which keeps them and draws the strips. If Colnect shows
something other than its market list — you are signed out, its protection page is in the way — the
card says the read failed and keeps the last one, rather than claiming nobody is selling the stamp.

A Colnect tab that has stopped answering — one left frozen in the background, for example — is
passed over for another tab or a fresh one, and a read that still gets no answer stops after about a
minute a stamp with a message saying which stamp it was on. Reload or close your Colnect tabs and
press the button again.

## Seeing Colnect's picture of a stamp

Wherever a stamp has a **Colnect** button, the button has a picture icon at its left. Rest the pointer
on the icon: Colnect's picture of that stamp appears, with your own beside it, so you can compare them
without opening the page. Move away and they are gone. The word **Colnect** still opens the stamp's page.

Your own picture is the one that fits the place:

- your **scan**, where you are identifying one: a [card-scan tile](ai-suggestions.md#on-the-tile) or a
  series;
- the photo of **your copy**, on a copy, an offer's item or a line of an auction lot;
- your **catalogue photo**, on a stamp.

Where there is none, you see Colnect's alone.

**Press the icon** to keep the pictures open, for instance to read about the variants: they stay until
you press the icon again, press anywhere else or press **Esc**. Where pressing the row picks the stamp,
as under *It could be*, pressing the icon picks it too, since your pointer is standing there when you
recognise the stamp. On a touch screen, a tap on the icon always shows the pictures.

Each picture is one visit to Colnect, in your own session, so the Assistant makes it only for the stamp
you rest on — passing over one asks for nothing — and only once: a picture you have seen comes back
at once until you reload the page. It reads from a Colnect tab you have open, or opens one in the
background the first time. The picture is the size Colnect has it, about 300 pixels tall, drawn larger.

Under Colnect's picture stands what its page says about **variants**, so you can tell whether to pick the
stamp at once or to look closer first:

- **Has variants**: Colnect lists other variants beside it.
- **17 minor variants**: that many stand under it. A stamp can have both.
- **Minor variant of …**: it is itself a minor variant of the stamp named. Where that stamp is in the same
  issue here and carries its Colnect ID, you see its catalogue number; otherwise its Colnect number.
- **No variants on Colnect**, in green: the page was read and lists none of these.

*Could not tell whether it has variants* says nothing about the stamp: open its page with the **Colnect**
link. *Update the Assistant to see variants here* means that your Assistant is from before this.

If Colnect wants to check that you are not a robot, the Assistant stops asking and the panel says so.
Press the **Colnect** link, answer Colnect there, and the pictures come back.

Without the Assistant, or with a version too old to read the pictures, the **Colnect** button has no
icon. Neither has one for a stamp without a Colnect ID: that one searches Colnect for its number.

## Clickable Stamporama links

If you put the [`{offerUrl}` token](contacts.md) in a platform's **private note** template, your
listings carry a link back to the offer here. Colnect prints that note as plain text, so following
it would otherwise mean selecting the address by hand. The Assistant turns it into a real link on
the sale page — shown as the Stamporama mark and a label like **Offer #42** rather than a raw
address, opening in a new tab so you keep your place in the listing you were reading.

Only links to **instances you have connected** are turned into links; anything else in the note is
left as the text you wrote. That restriction is the point: an extension that made every address on a
page clickable would be handing you links it cannot vouch for. Both the short address and the longer
one older notes carry are recognised, so notes you posted before this existed work too.

Nothing to configure, and nothing changes on Colnect's side — the link is drawn in your browser
only, and only for you, since the private note is yours alone to see.

## Your own listings on Allegro

Open one of your own Allegro listings — from a sale notification, or just to check on it — and the
Assistant shows a small card in the bottom-right corner naming the offer it is here: **Offer #42**,
its state, and its title. Clicking it opens that offer in a new tab, so the listing you were reading
keeps its place.

On **Allegro → Moje Allegro → Sprzedaż → Mój asortyment** — your list of active listings — the same
answer appears once per row, as a plain **Offer #42** link right after Allegro's own `nr:` line. That
is where the row already says which listing it is, so it is where it also says which offer that is.
Filtering, sorting and paging the table redraw it, and the links follow. Hovering one tells you the
offer's title and state before you follow it.

The links are drawn in the **rows of that list** and nowhere else on the page. In particular the
search box above the table, which suggests your listings as you type, is left exactly as Allegro
draws it: what is being typed into is not a list being worked through, and a panel rebuilt on every
keystroke is no place for an answer.

Links appear **only** for listings your collection has an offer for. On an auction somebody else is
selling, this particular answer is not drawn — but if you are already bidding on it, the card below
is.

How the listing is recognised: by Allegro's own offer number. If you have [connected the Allegro
API](allegro.md), the sync already knows which of your listings is which offer, and the answer is
exact. Otherwise it is found in the **listing URL** stored on the offer — which is filled in for you
when you post through the Assistant, and which you can paste in by hand on the offer's screen. An
offer with neither is not recognised, and the fix is to put the listing's address on it — a row of
the assortment list with no **Offer #…** link beside it is exactly that offer telling you so.

## Auctions you are already bidding on

Open an Allegro auction you are tracking and the Assistant shows a card in the same bottom-right
corner naming the lot it is here: **Lot #12**, whether it is still **Open** or how it ended, and the
parcel it sits in. Clicking it opens the lot's sale in a new tab with that lot in view, so you can
check your ceiling, what you have already placed and what the lot is described as holding — without
losing your place on the auction with the clock running.

It is the answer that decides what to do next. A listing already on the watchlist wants the toolbar
icon only to [refresh its bid](#capturing-an-allegro-lot); one with no card is a new lot, and the
same click captures it. On an auction that closed, the card says **Won** or **Lost**, which is worth
knowing when a seller relists a piece you have seen before.

Nothing is drawn on an auction you have never bid on — which is nearly all of them.

How the auction is recognised: by Allegro's own offer number, exactly as a capture recognises one it
has seen before. A lot captured through the Assistant carries that number and the listing's address,
so it is always found. A lot you added by hand is found too, as long as you typed either the offer
number into the lot's **number** field or the listing's address into its **URL** — a lot with
neither is not recognised, and no card appears.

If a listing is somehow both — your own offer *and* a lot you are tracking — both cards are shown,
one above the other.

## Your Delcampe sales

Open any of your **My Sold Items** screens on Delcampe — *To invoice*, *Invoiced*, *To send*,
*Shipped*, *Archived*, or the whole list — and each order row gains a small mark right after the line
that says which order it is:

- **Sale #34** — a link. That order is already a sale here; clicking opens it in a new tab, so the
  list you were working through keeps its place.
- **Import** — it is not recorded yet, and one click records it: the buyer, the date, the order
  number, and one line per item matched to the offer it was here, priced at what it sold for.

It is the only mark in the Assistant that *does* something rather than telling you something, and
that is deliberate: recording the sale is what you came to the screen for.

The click opens a **window** with the answer, and the row's mark keeps it afterwards. If the order was
recorded, the window gives you the new sale as a link plus what it says — the buyer, the date, how
many lines, what they add up to, what the buyer paid, how it is going — so you can check the record
against the screen you are packing from without opening a second tab. If it was not, the window lists
**every** reason, one per line, and nothing was recorded: an order goes in whole or not at all,
because a sale quietly missing a line looks exactly like a complete one. Close it with **✕**,
**Escape**, or a click outside it; the row then reads either the sale's link or **Not imported**.

Stamporama keeps the buyer's **login** and the **name printed beside it**, and nothing else — not the
address on that row, not the e-mail behind *Contact the buyer*.

The full account of what is recorded, and of each reason an order can be refused, is in
[Delcampe → Recording a sale from My Sold Items](delcampe.md#recording-a-sale-from-my-sold-items).
It needs the platform named under **Settings → Delcampe**, and it matches items to offers best once
you have [imported your active items](delcampe.md#reading-your-listings-back) at least once, since
that is what teaches Stamporama each listing's own Delcampe number.

## Your Colnect sales

Open one of your own **transactions** on Colnect — the *Details* page of a sale you have made — and
the line stating when it started, beside the buyer, gains a small mark:

- **Sale #34** — a link. That transaction is already a sale here; clicking opens it in a new tab, so
  the screen you were packing from keeps its place.
- **Import** — it is not recorded yet, and one click records it: the buyer, the transaction's date,
  its id, a link back to it, one line per listing matched to the offer it was here and priced at what
  it sold for, and the shipping Colnect names — matched to one of the platform's
  [shipping options](platforms.md#shipping-options) by name where one is called the same.

On the **transactions list** the same mark appears beside each row's *Details* link, but it only ever
**answers** — **Sale #34** or **Not recorded**. There is no button there, and that is deliberate: the
list prints only the first few listings of a transaction (`+ 12 more listings`), so a sale recorded
from it would be missing lines it should have carried. Open the transaction and import it from there.

The click opens a **window**: while the instance is deciding it says so, and then it either gives you
the new sale as a link with what it says — buyer, date, lines, their total, what the buyer paid, the
shipping method, the status — or lists **every** reason the transaction was refused, one per line.
Nothing is recorded in the second case: a transaction goes in whole or not at all. Close the window
with **✕**, **Escape**, or a click outside it; the mark in the header then reads either the sale's
link or **Not imported**.

### Rating the buyer

Rating the buyer starts from the **sale's own screen** in Stamporama. Once the buyer has paid — the
sale is **paid**, **packed**, **sent** or **received** — a Colnect sale with a transaction link shows
**Rate buyer on Colnect** under **Next**, beside the status. Press it and the Assistant opens the transaction
on Colnect in a tab beside Stamporama and fills Colnect's own rating form for you: **Positive**, and a
short comment (*Smooth transaction and prompt payment. Thank you!*), then scrolls to it.

**Nothing is sent.** Read the form, change the rating or the comment if you want to, and press
**Colnect's own button** to submit it — or close the tab and nothing happens. Colnect does not let a
marketplace rating be changed once given, which is why the last step is always yours. If the
Assistant cannot fill the form, the reason is shown in a bar under the status row — **✕** closes
it — and nothing was sent.

After you submit, the page states the rating under *Rating by seller*, and the Assistant records it on
the sale: its screen shows **Buyer rated: Positive** (or whatever you gave) the next time you open it.
If Colnect shows no rating form — you are not signed in there, the buyer is already rated, or the
page looks different from what the Assistant knows — it fills nothing, says so on the sale's screen,
and you rate on Colnect as before. Colnect's transaction page itself carries no Assistant button for
this: Colnect's own *Rate now* is already there.

### What it needs from you

- The platform named under **Settings → Colnect**, with a **currency** set on it.
- Each sold listing's **Colnect address** on the offer here — that is the only thing a transaction
  row states about which offer it is. An offer listed through the Assistant gets it by itself; one
  posted by hand needs its **URL** field filled in (see [Offers](offers.md)).
- Colnect set to **display prices in that same currency**, and its interface in **English**. Colnect
  prints every figure in whatever currency you are viewing in, and this app will not record an amount
  in money you were not paid — nor date a sale from a month name it cannot read.

### The reasons a transaction is refused

Every reason is listed at once, so you make one trip rather than one per problem:

- **No offer here carries this Colnect listing.** Paste that listing's address onto the offer, or
  record it through the offer's own [sell flow](offers.md#selling-directly-from-the-list).
- **The offer has no copies left to sell here**, or fewer than the row says sold.
- **Priced in another currency** than this platform's sales are in.
- **Colnect states no amount** for a row.
- **More than one of a listing sold in one row.** Colnect does not say whether the figure beside it
  is the price of one or of all, so that one is recorded by hand for now.

### A quantity listing arrives half-decided

If the matched offer still has more copies than the transaction bought, the sale is recorded anyway
and the window says how many lines are waiting on you; the line is marked **⚠ Set not chosen**: the copies of one offer are the same thing at the same
price, so *which* one goes in the envelope is your call at the packing table, not something the order
states. Settle it from the sold unit's own **Choose set** picker — see [Choosing which set
left](sales.md#choosing-which-set-left).

### What it never does

It keeps the buyer's **login**, the **name printed beside it** and the buyer's **Colnect user
number** — the one in Colnect's own *send a message* link on the page, which Colnect's message and
profile addresses use — and nothing else: the postal address printed on the same page is not read, so
it cannot be stored. A sale recorded before the user number was read gains it the next time you open
its transaction page; a number already on the contact is never replaced. And it **writes nothing to
Colnect**: the sale opens at **Ordered**, your own [fulfillment status](sales.md#fulfillment-status),
and Colnect's own *Items sent* / *Items received* buttons are never pressed for you.

## Applying a Colnect list difference

This is the one thing the Assistant does that **changes something in your Colnect account**.

The [Colnect lists](colnect-lists.md) screen works out exactly which items belong on a Colnect list
and which do not. Pressing **Apply on Colnect** there hands that difference to the Assistant, which
ticks and unticks the list boxes for you — in this browser, signed in as you, at a deliberately slow
pace, and **membership only**: never a quantity, never a grade, never a note.

Everything about it is described where you press it, including the confirmation that states the
counts in both directions, why removals need a fresh export, and what happens when a run is
interrupted. See [Applying a difference on Colnect](colnect-lists.md#applying-a-difference-on-colnect).

Two things worth knowing here:

- The button only appears when the Assistant is installed **and** connected to that collection —
  applying is the extension's work, not the app's.
- Colnect publishes no way to do this, so the Assistant is issuing exactly the request your own click
  on the checkbox makes. If Colnect changes it, the run stops and tells you rather than guessing, and
  nothing else in the Assistant or the app is affected.

## Keeping it up to date

Nothing to do — Chrome updates it from the store. Each Stamporama release publishes a matching
version of the Assistant, which goes live once the store has reviewed it, usually within a day.
