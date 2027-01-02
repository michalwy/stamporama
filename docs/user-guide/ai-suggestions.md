# AI suggestions

An AI model can read your card-scan tiles and suggest which stamps of **your own catalogue** each
one could be. The suggestions go into the tile's *It could be* list, best guess first; you still
pick. Pressing a suggestion identifies the tile exactly as pressing any row of that list does. The
AI never identifies, prices or writes anything else.

It is off until you add your own API key. Without one, nothing in the app changes.

## Setting it up

**Settings → AI suggestions**, in the *System* group.

1. Create an API key in the [Anthropic Console](https://console.anthropic.com/) under **API keys**.
   The key is yours, and so is the bill. While you are there, set a **spending limit** for the
   account: the provider enforces that one whatever happens in this app.
2. On the page, press **Add a key…**, paste the key and press **Save key**. The key is checked
   straight away with a request of a few tokens, and the page says whether the provider accepted it.
   Adding the first key switches suggestions **on**.

The key is stored encrypted and is **never shown again**, not even to you — not masked, not its last
characters. To change it, press **Replace…**; to stop using it, **Remove**, which also switches
suggestions off. **Check** asks the provider again whether the saved key works.

Storing a key needs the instance's encryption key, `STAMPORAMA_SECRET_KEY` — the one the Allegro
connection uses. If it is not set, the page says so and a key cannot be saved.

## The settings

- **Suggestions** — on or off. Off keeps the key but sends nothing.
- **Provider** — Anthropic (Claude). What is sent: the tile's picture; your catalogue's areas; the
  numbers, names, areas and issues of the stamps of your catalogue its searches find, with the
  names of the checklists they are on, and the issues it browses; a hint, when you type one; and the
  catalogue photos of at most ten stamps. For [translations](#suggesting-translations), the texts
  to translate, their kind and the language. For a [buyer's message](#buyers-messages) you ask
  about, the words of the messages only — no names or addresses. For a
  [catalogue fill](#filling-empty-catalogue-fields-from-photos), each stamp's catalogue photo, its
  catalogue numbers, issue title, area and year, and your colour names. For a phone
  [*What stamp is this?*](phone.md#what-stamp-is-this) photo, what a tile read sends, with your photo
  in place of the tile. For a [certificate you read](#reading-a-certificate), the photo or PDF you
  pick, read once and not kept, and the names of your certificate kinds. For the
  [condition mark check](#checking-your-condition-marks), the tile's front picture and, when it is
  scanned and *Send the back of a tile when scanned* is on, its back picture; for *Fill from names*,
  your condition names, abbreviations and symbols. For the
  [photos of a lot](#checking-a-lot-from-photos), each whole photo, your areas and the catalogue rows
  its stamps could be. Nothing else about buyers, and nothing about prices, sales or your copies, is sent. Anthropic does not train its models on data sent through the API.
- **Model** — *Claude Haiku 5.5*, about 1.30 USD per 1000 tiles, is the one to start with. *Claude
  Sonnet 5.6*, about 25 USD per 1000 tiles, is there if Haiku's suggestions are not good enough. If you
  had chosen Sonnet 5.5, your choice is now Sonnet 5.6, at the same price per token.
- **Second read** — *Ask Sonnet when Haiku is unsure*, **on** to start. When Haiku calls none of its
  suggestions *most likely*, or finds nothing that fits, the tile is read once more by Sonnet, and
  Sonnet's suggestions replace Haiku's. That costs about 0.025 USD a tile, only on the tiles Haiku
  could not settle, inside the same monthly limit: when the limit is reached the second read is not
  made and Haiku's suggestions stay. If Sonnet cannot answer either, Haiku's suggestions stay too.
  **Suggest again** on a tile is read by the chosen model only, never a second time. With Sonnet as
  the chosen model the switch changes nothing.
- **Condition marks** — *Check my condition marks*, **on** to start; see
  [Checking your condition marks](#checking-your-condition-marks). Below it: *Ask Sonnet before a red
  frame* (on), *Also show weaker cases (amber)* (off) and *Send the back of a tile when scanned* (on).
- **Model for the photos of a lot** — a choice of its own, *Claude Opus 5.6* to start with; see
  [Checking a lot from photos](#checking-a-lot-from-photos).
- **When** — *As soon as a card is cut* reads every tile in the background right after the cut, so
  the shortlists are ready within a minute or two. *Only when I press Suggest* reads a tile only when
  you ask.
- **Monthly limit** — in US dollars, 5.00 to start. It is checked before every tile: when this
  month's spend reaches it, suggestions pause until the 1st of the next month or until you raise it.
  Months are calendar months in UTC.
- **This month** — what has been spent against the limit and how many tiles were read, and how long a
  read typically takes (*a read takes about 6.4 s*), and how many second reads Sonnet made and what
  they cost (*3 second reads by Sonnet (0.08 USD)*, inside the month's spend), with earlier months
  below. Once you have identified some of the tiles read that month, it also says how the AI
  did on your own picks: *the first suggestion was right on 551 of 598 identified tiles (92%), the
  right stamp was on the list on 587 (98%)*. The *First right* column gives the same first figure
  for earlier months. This is what tells you whether the cheaper model is good enough. Once tiles
  answered by more than one model have been identified — Haiku's, and Sonnet's second reads — the
  same figures follow for each model on its own: a tile counts for the model whose suggestions you
  saw.

## On the tile

Open a tile from **Card scans** and its suggestions are already in **✦ It could be**, best guess
first. Each row the AI filled has a violet edge, a word for how sure it is — *most likely*,
*possible*, *less likely* — and what it saw, in two lines with **more** to read the rest. Press a row
to identify the tile as that stamp: the usual identify screen follows, exactly as for any row of
the list. Rows you add yourself look the same, without the violet edge and the reason.

Each row shows the catalogue picture large, the date and the stamp's own number on its first line,
the main catalogue's number as a chip with the other catalogues' numbers beside it as plain text
(hover them for the whole run), and **compare** and **✕** as two small buttons in its corner. The
list keeps a fixed height and scrolls inside, so a long list never pushes *Just identified* off the
column. With the [Stamporama Assistant](assistant.md#seeing-colnects-picture-of-a-stamp), resting the
pointer on the picture icon at the left of a row's **Colnect** button shows Colnect's picture of the
stamp beside your scan, with whether Colnect lists variants of it, and pressing there picks the stamp
like the rest of the row.

Under the rows, one quiet line says who suggested them, how soon after the cut and what the read
cost, with **Suggest again**. Suggesting again replaces only the AI's rows: the ones you added stay,
and a stamp you ruled out with **✕** is never suggested again for that tile (adding it back yourself
takes the ruling out back).

### Giving the AI a hint

When the suggestions go the wrong way, or nothing fits, press **with a hint…** beside **Suggest
again** and say in a line what you know that the picture may not: *only postage dues*, *from the
1970s*, *Czechoslovakia, not Poland*, *it has a left tab*. Any language, up to 200 characters.
**Enter** (or **Suggest again with this hint**) sends it; **Esc** closes the field. The same link
sits beside **Suggest what it could be** on a tile not read yet.

The hint goes with that one read only. The line under the new rows quotes it (*hint “only postage
dues”*), and opening the field again on the same tile fills it in; it is never used for another
tile, and a plain **Suggest again** sends none. With several tiles ticked, the one hint goes with each
of them. A hint tells the AI where to look and what to put first; it cannot make it send more photos
or take longer, and when the picture plainly disagrees with it, the picture wins.

How the AI works: it reads the picture — country, value, inscriptions, design, colour, a tab and
which side it is on, and the likely years — and searches **your** catalogue the way you would: a word of the name, a face value, an area,
a span of years. Many older stamps are catalogued only under an issue title that says nothing of the
design (*Issue for the entire Territory after Currency Unification* for the 1920 horseman), so when
words find nothing it browses the issues of the country in the likely years, looks at their first
stamps, and searches the likely issue for the rest. Then it compares the likely stamps with their
catalogue photos. It can only suggest stamps its searches and browsing showed it; a number it made
up is dropped before it reaches the tile. When the picture cannot tell a variant apart (perforation, watermark, paper,
shade), the main stamp comes first; on a cover, the stamp of the lowest value. Each stamp its
searches find comes with the names of your checklists it is on, so when the piece has a tab, a stamp
on a checklist such as *with left tab* is put first.

What you may see instead:

- **✦ It could be — reading this tile…** — you opened a tile the AI has not got to yet. It is read
  next, ahead of the rest of the card (even while a whole card is being read), and the rows appear
  within seconds. While it reads, the line says what it is doing — *reading the picture…*,
  *searching “uhlan” in Poland, 1919–1921…*, *browsing the issues of Poland…*, *comparing 4
  catalogue pictures…* — and the rows appear the moment it is done.
- **✦ Suggest what it could be** — a tile that was never read: an older card cut before suggestions
  were on, or every tile when *When* is *Only when I press Suggest*.
- **No stamp in your catalogue fits** — with what the AI read off the piece and its likely years, so
  you know what to add. If the stamp is not in your catalogue, add the issue, then **Suggest again**.
  If it is, a catalogue photo of the stamp helps the AI recognise it next time.
- **not sure — asking Sonnet for a second read…** — Haiku was unsure of the tile and Sonnet is
  reading it once more (see *Second read* above).
- **AI suggestions are paused: this month's limit … is reached** — nothing is sent until the next
  month or until you raise the limit; the waiting tiles are read then.
- **AI suggestions are not working: …** — the key was refused or the account has no credit. The rest
  of the dialog works as without AI.

Only a tile still waiting to be identified is ever sent. A tile you set aside keeps the suggestions
it had and is not read again; putting it (or a discarded one) back in the queue forgets its
suggestions and what you ruled out, as it forgets the rest of the shortlist, and offers *Suggest*
again.

## On the card

In **Card scans**, a card whose tiles have been read shows a chip beside its counts:
**✦ 34 of 34 suggested**, or **✦ reading 12 of 34…** while the AI is still at it (and *· paused*
when the monthly limit or the key stopped it). Each waiting tile says on its label row how many
stamps are on its AI shortlist — **✦ 3** — or **✦ none fits**, so you can see at a glance which
squares already have an answer waiting in their dialog.

The card's **⋮** menu has **Suggest for waiting tiles (N)**, with what it will about cost for the
model you chose (*About 0.04 USD with Haiku 5.5*). It reads, in one go, the card's tiles that have
no AI shortlist yet — an older card, one cut while suggestions were off, or tiles whose read failed.
Tiles already read, identified, discarded or set aside are not sent, and a stamp you ruled out stays
ruled out.

For a card nobody is waiting on — an old one, or one set aside — **Suggest for waiting tiles (no
hurry)** sends the same tiles through the provider's batch service at half the price (*About 0.02 USD
at half price, back within a day*). The suggestions arrive within a day, usually much sooner, and
land on each tile exactly as live ones do; until then the tile's dialog says it is waiting in a
no-hurry batch, and the card's chip says how many are due. If you identify a tile, set it aside or
press **Suggest again** on it meanwhile, the batch's answer is not put on it.

### Sets on this card

A card is usually a few sets and a stray or two, and the AI's reads already say which. When two or
more waiting tiles are put first on stamps of one issue, the card's line shows **✦ N sets on this
card**. Press it for a band under the card's header, one row per set: a letter, the issue's name and
year, the checklist the set will open on, the tiles' thumbnails, *12 tiles → 12 of 12 stamps, each
once* and how many the AI was sure of (*✦ 12 most likely*, *· 2 to check*). Point at a row and its
tiles are outlined on the card.

- **Identify as the set…** ticks the row's tiles in card order and opens the run on that checklist
  with **each tile already on the stamp the AI put first** (see *identify the tiles as the stamps of a checklist* in
  [Purchases](purchases.md)). You look at each pair and type the values; nothing is created until you
  press *Identify*.
- **The checklist** is the issue's checklist holding most of the stamps the AI suggested. When the
  issue has several (*Single*, *With label*, *Pairs with label*), a list on the row switches it, and
  each says how many of the suggested stamps it holds. A tile that belongs to another checklist is
  taken out of the run with **×** and identified on its own. When no checklist holds the stamps, the
  button opens the checklist picker instead.
- **Two or more tiles the AI put on the same stamp**, and on no set, make a **×3 one stamp** row,
  whose **Identify as one stamp…** opens the run of one stamp for them.
- **A tile alone of its issue** stays as it is (*1 tile on its own*), and so do tiles with no answer
  yet — not read, still being read, or *none fits*.

The band reads only what the tiles already carry: nothing is sent to the AI and nothing costs
anything. Without an open lot it shows the sets but not the buttons.

### Sets over several cards

A set does not always fit on one card: half of *Protected Amphibians and Reptiles* can end a card and
the rest start the next. The sets are worked out over **every card of the order at once**, so such a
set is one row, not two halves:

- **Sets in all scans.** When more than one card of the order has tiles to group, the *Card scans*
  header shows **✦ N sets in all scans**. Press it for a band at the top of the section with every
  set of the order, card by card. A row names the cards its tiles are on (*Batch 1*, or *Batch 1 · 7
  · Batch 2 · 5*), a set on more than one card carries an amber **2 cards** mark, and its thumbnails
  are split by card. Point at a row and its tiles are outlined on every card.
- **On each card.** The card's own band shows the sets that have tiles on it. A set that continues
  on another card says **continues on Batch 2**, shows this card's tiles and then *+5 on Batch 2*,
  and its button is **Identify all 12 as the set…**. A tile that would be alone on its card joins
  its issue's tiles on the other cards; *on its own* means the only tile of its issue in all the
  order's scans.
- **The run.** *Identify as the set…* ticks all the set's tiles, card by card, and opens the run as
  above. When the tiles come from more than one card, each row names its card — *Batch 2 · tile 3* —
  since tile numbers start again on every card.

Only the waiting tiles of this order count; other orders' scans never join a set, because the copies
are created in this order's lots.

### Tiles you tick yourself

Ticking tiles and pressing **As the stamps of a checklist…** works as always. When the AI has read
those tiles, the browse popup opens with a line on top: **✦ 5 of 6 ticked tiles look like
Personalities (II), 1962** — the issue most of their first suggestions are on — and what the rest
look like (*the rest: tile 24 like Fi 1189pp — The Poisoned Well*). **Its stamps, as the AI read them
(checklist)** opens the run on that issue's checklist holding most of the suggested stamps, with each
tile already placed. Pick a checklist yourself below — that one or any other — and the run starts as
it always has, without the AI: in turn or with nothing assigned, in the order you ticked the tiles.
The line appears only when at least two ticked tiles agree on an issue.

You do not have to press *As the stamps of a checklist…* to see it. When the ticked tiles' first
suggestions are **different stamps of one issue**, the *N tiles selected* window says so at the top
of its right column — **✦ 12 of 12 ticked tiles look like Protected Amphibians and Reptiles (1963) —
12 different stamps, a set rather than one stamp** — and **Identify as the set… (checklist)** opens
the run straight away, placed by the AI. When the suggestions agree on one stamp the window stays as
it was, since identifying the tiles as one stamp is then the right answer.

### In the run

A run you open from one of the AI buttons — *Identify as the set…* or *Its stamps, as the AI read
them* — starts with each tile on the stamp the AI put first for it when that stamp is on the checklist
or its issue: rows say *✦ most likely*, a placement the AI was
less sure of says *✦ possible — check*, the note above the run counts them, and the rows are in
catalogue order whatever order the tiles sit in on the card. A run on a checklist **you picked
yourself** is not placed and not reordered: it starts as it always has, in the order you ticked the
tiles; the AI's line for the tile in hand and its ✦ marks in the stamp list are still there to look
at. The details are in
[Purchases](purchases.md), under *identify the tiles as the stamps of a checklist*.

## How the hit rate is measured

When you identify a tile the AI read — by any way of identifying it, including several tiles at once,
keeping or swapping a piece, or a cover of several stamps — the app notes whether you picked the
AI's first row, another of its rows, or a stamp that was not on its list. Correcting the
identification afterwards notes it again. Naming the main stamp counts as right when you pick one of
its variants, since the AI is told to name the main stamp when the picture cannot settle the
variant; a cover counts when the AI named any of its stamps. Only the last read of a tile counts,
and a tile whose read never finished is left out. The figures are kept with the month's spend, so
deleting card scans later does not change them.

## Comparing models on your tiles

**Compare on my tiles** (at the end of Settings → AI suggestions, once a key is saved) shows what a
model would get right on tiles you have already identified, before you switch to it. Pick the model
and how many tiles (100 to start, at most 500; the newest identified tiles first) — the card shows the
most it may cost before you press **Compare on N tiles**. The tiles are read again **blind**: the AI
is told nothing of what you identified them as, and stamps you ruled out are not held back. The reads
go through the provider's batch service at half price, a few rounds each, and the figures come in
within a day.

Each run is a row beside the live hit rate of each model over the last 90 days: how many tiles,
**First right** and **On the list** (scored as the hit rate is, a variant counting for its main stamp),
how many tiles got no answer, what a thousand tiles would cost at this run's price, and how long it
took. **Nothing is written to the tiles**, and the model the app uses does not change — switch it
above when the figures convince you. One comparison at a time; **Stop the comparison** keeps what was
already back. Its cost counts toward the monthly limit, but not toward the tiles read or the hit rate.

## Suggesting translations

With a key saved and suggestions on, the places where you translate your collection's texts offer
**✦ Suggest** (violet, like the AI's rows on a tile):

- **Missing … translations** under a title or listing preview, and the popover a flagged word opens:
  **✦ Suggest** on each empty box, **✦ Suggest all** on the panel.
- The **🌐 translations** dialog of an area's title name, an issue's or a stamp's name, and a
  checklist's name: **✦ Suggest** fills the empty languages.
- **Settings**, in the detail of a condition, certificate status, format, subtype, colour,
  watermark, paper, printing method, issue format or fault: **✦ Suggest** beside *In other
  languages* fills the empty entries.

A suggestion is only put into the field. **Nothing is saved until you save it** the way you save a
typed one — Enter or clicking away in a gap's box (or **Save N suggested** on the panel), **Done**
and then the form's **Save** in a 🌐 dialog, **Save** in Settings. A field you already filled is
never changed.

What is sent: each text to translate, what kind of text it is (*a stamp's colour*, *the name of a
stamp issue*…) and the language wanted. Nothing about buyers, prices, sales or your copies. Claude
Haiku 5.5 answers, whatever model you chose for tiles; each request is one row of the month's spend
and counts against the same monthly limit.

## Buyers' messages

Under a message *From the buyer* in a [conversation log](contacts.md#translating-a-buyers-message-and-drafting-a-reply),
**✦ Translate** and **✦ Draft reply** translate it into your language and draft a reply in the
buyer's for you to copy. The app never sends anything to the buyer and stores nothing from these.

What is sent: the words of the messages only — the entry's quote or summary, for a draft the
earlier messages with that buyer and your line about what to say — and the languages. **Never** the
buyer's name, full name, e-mail, phone, username or notes, nor anything of the sale. Claude Haiku
5.5 answers; each press is one row of the month's spend, inside the same limit.

## Reading an auction lot

**✦ Read lot** proposes what an auction lot holds — one line per stamp of your catalogue, with how
many and the grade where the listing states it — so its catalogue value, your goals and the bid
recommendation mean something before you have typed a line. It is offered in two places:

- in the [Assistant's capture window](assistant.md#read-lot--the-ai-proposes-what-the-lot-holds),
  right after you save an Allegro or Philasearch lot, reading the listing's description and photos;
- in a lot's [contents](auctions.md#what-a-lot-contains), where you paste the description and pick
  the pictures yourself — for a lot captured earlier or added by hand.

Each proposed line shows what your collecting goals say of the stamp, and the proposal ends with the
floor, fair and walk-away figures for the lines as read, worked out on your instance. **Save lines**
writes the lines you leave ticked as the lot's contents, replacing what it had; closing writes
nothing. Nothing bids and nothing is watched for you.

What is sent: the lot's title and number, the platform's name, the seller's description, up to six
photos, your grade names, and the catalogue rows the AI's searches find (as for a tile). **Never** the
lot's bids or your ceiling, the seller as one of your contacts, prices, or your copies. The photos and
the description are not kept. The model you chose for tiles answers; each read is one row of the
month's spend, inside the same limit.

## Checking a lot from photos

Somebody offers you a page, a stockcard or a pile of stamps, and you want to know whether to buy it.
**Worth buying?** reads the stamps off your photos, finds them in your catalogue, and tells you which
ones your [collecting goals](collecting-goals.md) want, which are better than the copy you have, which
to look at again, and which you do not need. With the price asked, it also says whether what you need
covers it, or only the whole lot does. You find it on the phone, for a lot on the table in front of you
([Worth buying?](phone.md#worth-buying) goes through the screen), and
[at the desk](#checking-a-lot-at-the-desk), for one you see online.

A photo does not show everything. The watermark, the gum, the exact gauge and most shades are not on
it, so a stamp whose variants matter to your goals is put under **Check**, with the reason, instead of
being called wanted or not. The same stamp seen on two photos of one lot is counted once, and marked.

This is a harder picture to read than one cut tile: many small stamps, held in a hand, in poor light.
So it has a model of its own, *Model for the photos of a lot*:

- *Claude Opus 5.6*, the one to start with: about 0.10 to 0.20 USD and half a minute for a page of
  twenty stamps;
- *Claude Sonnet 5.6*: about half of that, and it reads roughly one stamp in ten wrongly;
- *Claude Haiku 5.5*: under 0.01 USD a page, good enough only for a close, sharp photo.

What is sent: the whole photo, scaled down, with your catalogue's areas; then, for the stamps it is
unsure of, the same photo with the catalogue rows each could be. **Never** the price, and never what you
own or look for: that is worked out on your instance. Mind that a whole photo can show more than stamps.
The photos are kept with the check, and the latest twenty checks are kept. Each photo is one or two rows
of the month's spend, inside the same limit.

In Claude, [the assistant can do the same](agent-api.md#what-it-can-do-and-what-it-will-not) with a photo
you put in the conversation.

### Checking a lot at the desk

**Worth buying?** in the sidebar, under **Intake**, is the same check for a lot offered online. Drop its
pictures on the page, or copy one in your browser and paste it here with Ctrl+V (⌘V on a Mac), or press
the field to choose files. More can be added at any time, up to eight for a lot. The checks made on your
phone are listed below the field, and open here as well.

The photo stands on the left with its stamps numbered, and the answer on the right: the counts, the price
and the stamps, as on the phone. Click a stamp on the photo to go to its row, or the picture in a row to
see where on the photo it is. **Full size** opens the photo over the whole window. With the
[Stamporama Assistant](assistant.md) in your browser, the **Colnect** button also shows Colnect's picture
beside the stamp cut from your photo.

When you have decided:

- **I am buying it** opens [the purchase form](purchases.md#adding-a-purchase) with the price filled in. The
  purchase starts with the lot, its photos and a note of the recognised stamps.
- **It is at an auction** hands the recognised stamps to an [auction lot](auctions.md#what-a-lot-contains) as
  its lines: to a new one, or to one you watch, where they replace the lines it has. Each line is in the
  grade seen on the photo, which for an uncancelled stamp is often *never hinged or hinged*. Stamps that
  were not found in your catalogue are left out, and it says how many. The photos stay with the check.
- **⋮** takes the photo you are looking at out of the lot, or deletes the check with its photos.

## Filling empty catalogue fields from photos

**Catalogue fill** (at the end of Settings → AI suggestions, once a key is saved) reads each stamp's
own catalogue photo and proposes the fields you have left empty: **denomination**, **colour** (one of
your colour names, or nothing), **design** (the stamp's name) and **inscriptions** (what is printed on
the stamp, as printed — a field of its own on the stamp's Attributes, searched with the name). A field
that already has a value is never asked about and never changed.

The card says how many stamps a run would send — stamps with a photo and at least one empty field,
at most 1000, and not those an earlier run already proposed for — and the most it may cost. Choose
the model (*Claude Haiku 5.5* to start) and press **Fill empty fields from photos**. The run goes
through the provider's batch service, at half the usual price: the photos are read in the background,
sent, and the answers come back within a day, usually much sooner. The card shows the run until then;
**Stop the run** stops it, and what was already read still comes back. One run at a time. A run
survives a restart of the app: it goes on with the stamps not sent yet. If the connection breaks while
photos are being sent, the app first finds out whether they arrived, so that nothing is paid for twice;
when that cannot be found out, the card says so and they are not sent again.

When the answers are back, **Review N proposals** opens the review: for each stamp its empty fields
and what the AI proposes, grouped by issue, with the AI's one-line description of the photo. Tick the
fields you want — the colour starts unticked, since a photo's colour is the least reliable — and
**Accept** the stamp, **Accept issue**, or **Accept all**. **Reject** writes nothing. Accepting writes
only fields that are still empty: one you filled by hand meanwhile stays as you typed it. Each value
written is marked **✦ AI** on the stamp's page until you edit it, which makes it yours.

What is sent: each stamp's catalogue photo (scaled to 600 pixels), its catalogue numbers, its issue's
title, its area and year, which fields to propose, and your colour names. Nothing else of the stamp,
nothing of your copies or prices. **The monthly limit is checked before anything is sent**: if the
run's most it may cost does not fit in what is left of this month's limit, it is refused and nothing
leaves. It is checked again while the run is being sent, and a run that no longer fits stops there and
says so. When a run comes back, its cost is one row of the month's spend.

## Reading a certificate

On a copy's page, **✦ Read certificate** (beside the certificate, under **State**) reads a photo or a
PDF of the copy's certificate — up to 10 MB — and proposes:

- the **certificate** — one of your certificate kinds (Settings → Certificates), matched by its name
  or abbreviation. When the certificate is of a kind you do not have, the words it read are shown and
  nothing is proposed for it;
- the **expert** who signed it, the **certificate number** and the **certificate date**;
- the **verdict** — *Genuine*, *With remarks* or *Forgery*.

Each value is shown beside what the copy holds now, and the ones that differ start ticked. For a
**PDF**, each value also shows the page and the passage it was read from, so you can check it against
the certificate. **Accept** writes the ticked fields into the copy; **Cancel** writes nothing. The
same four details can be typed by hand in the copy form — see
[Certificate details](inventory.md#certificate-details).

What is sent: the photo (scaled to 1600 pixels) or the PDF you pick, and the names of your
certificate kinds — nothing of the copy, its stamp or its value. The file is read once and not kept.
Each read is one row of the month's spend, under the same monthly limit.

## Checking your condition marks

The AI does not grade your stamps — a scan cannot tell U from CTO, or MNH from MNG. What it can do is
catch an **obvious** slip in the condition you marked on a tile: a tile marked MNH that clearly has a
postmark, one marked *Used, on piece* with no piece of cover.

It works from two things:

- **What each condition says about the piece** — Settings → Conditions, the table under the list:
  for each of your conditions, *Postmark* (present / none), *On piece / cover* (no / piece / cover),
  *Perfin*, *Gum (back)* and *Hinge (back)*. *any* says nothing about the trait, so it can never
  disagree with what is seen; every condition starts at *any*. **✦ Fill from names** proposes the
  whole table from your conditions' names, abbreviations and symbols (one small Haiku call); nothing
  is saved until you press **Save**, and each cell can be changed by hand. A row saved as proposed
  says *✦ from the name*. Price columns only are not listed.
- **What is seen on the tile** — after a card is cut, each tile is read once more, separately from
  the suggestions: the AI says whether it sees a postmark (and tells an overprint apart from one), a
  piece of cover, a perfin, and — when the back is scanned and sent — gum and a hinge on the back.
  What it saw is kept with the tile, so changing a mark later is compared at once, at no cost. A
  side cut again or turned is read again.

A mark that disagrees outright with what is seen — marked unused and a postmark is there; on piece
and no piece; never hinged and a hinge on the back — is read once more by **Sonnet** before it is
flagged, and is flagged only when both agree. That second look is made only on those few tiles.
Weaker cases — *used, but no postmark seen* (a light cancel or one off the cut is easily missed) — are
never flagged red.

### What a flagged tile looks like

- **A red frame** around the tile, with a glow, and its condition chip turned red with a question
  mark — **✦ MNH?**. Hover the chip for the sentence (*Marked MNH, but a postmark is visible (round
  black, right half).*); click it to change the mark as usual. With **Also show weaker cases** on in
  Settings, the weaker ones get a **dashed amber** frame and an amber chip instead.
- On the card's header line, **✦ 2 mark mistakes** (and *1 to check* for amber ones); at the top of
  *Card scans*, **✦ 2 likely mark mistakes** over every card. Either opens **Likely mark mistakes**:
  one row per tile with its picture, your mark, what was seen, and three buttons —
  **Change to U** (one button for each of your conditions that fits what was seen),
  **Mark is right** (kept on the tile; the same trait is not raised on it again) and **Show** (opens
  the tile, to look at the piece).
- **Marks → Mistakes** narrows every card to the tiles with a red frame. It appears only while there
  is one.
- A tile **marked with a condition that expects no postmark** (*Postmark: none* in Settings →
  Conditions, such as MNH) whose front shows an overprint says so under its picture (*overprint
  “Groszy” · not a cancel*), so you can see it was looked at, not missed. An unmarked tile, or one
  marked as used, has no such line: there is no postmark to rule out. A face value that is part of
  the stamp's design is not an overprint, even printed in gold across the picture; a tile read before
  the AI was told so keeps its old answer.
- In the **identification dialog**, a red line under *Condition* when the condition chosen there
  contradicts what was seen — the last moment before it reaches the copy. It follows the field, so a
  condition you pick there is checked too, and it offers *Change to …* and *Mark is right*.

None of this asks the AI anything: it compares what was already seen with your marks, at no cost.

### Older cards, and how good the flags are

- **✦ Check marks** in a card's **⋮** menu reads the tiles that were never checked — a card cut before
  this feature, or while the check was off — under the same switch, key and monthly limit. It shows
  the count and an estimate of the cost.
- Settings → AI suggestions → **This month** shows the month's condition checks (*412 tiles checked ·
  0.27 USD*) and the **flag precision**: of the red frames you answered, how many you changed and how
  many you kept with *Mark is right* (*78% right*). Only the first answer to each frame counts.

About 0.0004 USD a tile, plus about 0.008 USD for each second look, inside the same monthly limit.
Each read is one row of the month's spend.

## When the key stops working

If the provider refuses the key — revoked, mistyped, or the account has no credit left — the page
says so under **API key**, and suggestions stop until a **Check** succeeds or you save a new key. A
provider that is only busy or briefly unreachable stops nothing; the tile is tried again later.
