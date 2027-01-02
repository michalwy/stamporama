# Connecting an AI assistant

Stamporama can be handed to an AI assistant — Claude, or anything else that speaks **MCP** — so that
you can ask it about your collection in ordinary words. *"What have I got from the 1928 set that is
not in an album yet?"* *"Which of my Michel numbers are missing a price?"*

You decide which collections it reaches and whether it may change anything or only look.
There are two ways to connect it: **signing in**, which is how an app such as Claude adds Stamporama
as a *connector* and which can cover **all your collections or a selection of them**, and a
**token** you make yourself, for a client you configure by hand, which is for **one collection**.

If you sign in to Stamporama with an account you have [somewhere else](authentication.md#when-you-sign-in-somewhere-else),
both are done there: see [When you sign in somewhere else](#when-you-sign-in-somewhere-else).

This is not the [Stamporama Assistant](assistant.md), which is a Chrome extension for marketplace
pages. They are different things that happen to use the same kind of token, and the same screen
makes both.

## Adding Stamporama to Claude as a connector

If the app has a place to add a remote MCP server by its address — in Claude it is **Settings →
Connectors → Add custom connector** — this is the whole of it:

1. Give it your instance's address followed by `/api/mcp`, for example
   `https://stamporama.example.com/api/mcp`. **Settings → Assistant & API**, under *Connected apps*,
   shows the exact address.
2. The app opens Stamporama in your browser. **Sign in** if you are not signed in already — with the
   account you always use; nothing here makes a new one.
3. Stamporama asks whether to connect the app, naming it and the site you will be sent back to.
   Choose **which collections** it works on:
   - **All collections** — every collection you have, **and any you create later**, with nothing
     more to do when you make one.
   - **Only selected collections** — the ones you tick, and no others.

   Then choose what it **may do** — *Read only* or *Read and write*, for all of them alike — and
   press **Allow**. *Read only* changes nothing in them; all it can send is a
   [report about Stamporama itself](#sending-feedback-about-stamporama-itself), where your
   installation takes them. **Cancel** sends you back with nothing connected.

There is no token to copy. The app keeps itself connected from then on, and acts as you, on the
collections you chose. **One connector is enough for all of them**: when it reaches more than one,
the assistant says which collection a question is about — name the collection when you ask, or it
will ask you — and it can list the ones it reaches. When it reaches exactly one, nothing changes:
it simply works on that one.

**Settings → Assistant & API** lists every app connected to your account under *Connected apps* —
the same list in each of your collections — with which collections it reaches, what it may do, when
it was connected and when it was last used. In the row's `⋮` menu:

- **Change access** switches it between *All collections* and *Only selected collections*, and lets
  you tick or untick collections. It takes effect at once; the app does not have to be connected
  again.
- **Disconnect** cuts it off at once; the app can be connected again from its own side.

Connecting the same app a second time **replaces** its earlier connection — the collections and what
it may do are whatever you chose last. A connector you added before this choice existed goes on
working on the one collection you gave it; use **Change access** to give it more.

Deleting a collection takes it out of every connection. A connection for selected collections whose
last collection is gone stops working until you connect the app again.

Your instance has to be reachable from the internet at the address it was installed with — Claude
connects from its own servers, not from your browser — so an instance that answers only on your home
network cannot be added this way. A token, below, works wherever the client itself can reach the
instance.

## What you need for a token

- Your instance reachable from wherever the assistant runs. If you run Stamporama on your own
  machine and the assistant runs there too, that is `http://localhost:3000`. If the assistant runs
  somewhere else — a phone, a hosted client — the instance has to be reachable from there.
- A **token**, made in **Settings → Assistant & API**.

## Making the token

1. Open the collection you want the assistant to see.
2. Go to **Settings → Assistant & API** and choose **Generate token** at the top right of the page. Its
   fields open beside the token list.
3. Pick **Agent** for what it is for. That is only a label, so you can tell this row of the list from
   the extension's; it does not change what the token may do.
4. Pick what it **may do**:
   - **Read only** — it can look at this collection and change nothing in it. Anything that would
     change it is refused, and the assistant is told which kind of token would have been needed. All it
     can send is a [report about Stamporama itself](#sending-feedback-about-stamporama-itself), where
     your installation takes them.
   - **Read and write** — it can change things too.

   **Start with read only.** You can always make a second token later, and an assistant that can only
   look is one you can leave running without thinking about it.
5. Copy the token. **It is shown only once.** If you lose it, revoke that row and make another.

You can revoke a token at any moment from the same screen, and whatever was using it stops working
immediately.

## Pointing a client at it

The address is your instance followed by `/api/mcp`, and the token goes in an `Authorization`
header:

```
https://stamporama.example.com/api/mcp
Authorization: Bearer stmpa_…
```

Most clients are configured with a small block of JSON. For a client that speaks to a remote MCP
server over HTTP, it looks like this:

```json
{
  "mcpServers": {
    "stamporama": {
      "url": "https://stamporama.example.com/api/mcp",
      "headers": {
        "Authorization": "Bearer stmpa_your_token_here"
      }
    }
  }
}
```

Where a client insists on launching a local command rather than talking to a URL, point it at any
of the usual HTTP bridges for MCP and give the bridge the same URL and header.

Stamporama speaks MCP revision **2026-07-28**, and also answers to `2025-11-25`, `2025-06-18`,
`2025-03-26` and `2024-11-05`, so a client that connected before keeps connecting. A client newer than that is told so
in as many words rather than failing quietly, so if yours reports an unsupported protocol version,
that is what it means — the instance needs updating.

**The collection is not in the address, and that is deliberate.** A token already says which
collection it is for, so there is nothing to get wrong and nothing an assistant could point at the
wrong one; two tokens for two collections are simply two entries. A connector you signed in with
reaches the collections you chose for it, and can never be pointed at one outside them.

## When you sign in somewhere else

This is for a Stamporama where you sign in [with an account you have elsewhere](authentication.md#when-you-sign-in-somewhere-else)
and not with a password of its own. There, that account says what may reach your collections, and
**Settings → Assistant & API** leads to it instead of listing connected apps. The
[browser extension](assistant.md) is still connected in Stamporama.

- **An app such as Claude** is given the same address, your instance's followed by `/api/mcp`. It sends you to
  the sign-in of your account, and that is where you allow it, and later where you disconnect it.
- **For a client you configure by hand**, get an access token in your account and send it as
  `Authorization: Bearer …`. A token made in Stamporama's own Settings works for the extension only.
- **What you take away in your account** stops here within an hour at most: a token lives that long, and
  Stamporama does not ask your account about it at every call.

What an assistant can do and what it cannot is the same in both.

**If you gave it none of your collections in this Stamporama**, it can still do one thing here, where in-app
feedback is turned on: [send feedback and read your own reports](#sending-feedback-about-stamporama-itself).
They belong to you and not to a collection. It sees nothing of your collections, not even their names; to let
it work with one, give it that collection in your account.

## Checking that it worked

Ask the assistant to **list its tools**. You should see Stamporama's, each with a sentence saying
what it does. If the client shows nothing, it is nearly always one of three things:

- **The address.** It ends in `/api/mcp`, with no trailing slash and no collection in it.
- **The token.** A wrong or revoked one comes back as *unauthorized* with a sentence naming the
  screen that makes a new one. Tokens are shown once, so a half-copied one is the usual cause.
  A connector you disconnected in Settings is refused the same way: connect it again from the app.
- **Reachability.** If the assistant runs somewhere other than your own machine, `localhost` means
  *its* machine and not yours.

If the assistant works but a **photo or an attached file** it links to does not open, check the address
at the start of the link. It is the one your instance was installed with (`BETTER_AUTH_URL`), whatever
address the assistant itself connected through, so that address has to be the one you open Stamporama
at.

Then ask it something small — *"what conditions are set up in this collection?"* — which is the one
call every assistant makes first anyway. Each condition comes back with its name, its abbreviation
and, where you set one, its catalogue symbol (`**`).

## What it can do, and what it will not

The tools grow with each release, and the assistant reads the current list itself, so what it can do
is whatever your instance offers rather than whatever was written here.

**It can read a catalog number the way a dealer writes one.** Listings and price lists write numbers
in their own way — `Mi 123a`, `Michel 123`, `Fi 456`, or just `123a` with the catalogue taken for
granted — and the assistant can hand a whole batch of them over at once and get back, for each, the
stamp in your collection it means. What matters is that it is told **how sure** each one is: exactly
this stamp, several it cannot choose between, a number written in a catalogue you do not keep, or a
number you simply do not have. Those last two are different news — the first means *tell me which of
your catalogues to read it as*, the second means *you have not got it* — and it will say which.

**It will not pick between candidates**, and that is deliberate rather than a limitation. If `123a`
is a number in two of your catalogues, it comes back with both and says so. Nor does it guess across
catalogues: a number written as Fischer's is never quietly answered with the Michel stamp of the same
number. And your area prefixes count — `Mi·SP 1` and `Mi·PL 1` stay two different stamps, as they do
everywhere else in the app. A prefix [joined to its number](collections.md#prefixes-joined-to-the-number)
is found either way it is written: `DR D12`, `DR D 12` and `Mi DR D12` all reach the stamp. A **read
only** token can do all of this.

**It knows your stamps' own numbers.** Every stamp it tells you about comes with the number the
app shows on the stamp's row (`#901`), and wherever it has to name a stamp you can give it that
number as `st 901` — the same thing you would type in **Jump to…** — instead of a catalog number.
The `st` is needed: a bare `901` is read as a catalog number, because that is what it usually is.

**It reads a series' catalogue value as the Issues list shows it.** Asked what a series is worth, it
gets the one figure on the series' row — every stamp on its checklists counted once, even one on two
of them — with the `~` when a price in it is an estimate and a warning when it is summed from an
older edition, and each checklist's own total beside it. A copy's catalogue value is flagged the same way when it is read from an
older edition (`catalogPriceStale`), and a valuation summary says how many copies are
(`olderEditionCount`).

**It can tell you what needs your attention.** Asked *what is waiting on me today?*, it reads the same
list as the bell at the top of the app — lots closing within a day, listings that could sell twice,
sales to record, buyers who confirmed their choice and are ready to pack — with a link to the screen
for each. It can also tell you how your sales went over any span of days, as **Profit and loss**
shows it, by month or year and by marketplace, always saying how many copies a figure could count;
and how complete one of your collecting goals is — or one line of it — as the **Completeness**
screen shows it, with the sets closest to complete first. For one sale it can say where the follow-up stands: whether the buyer has
opened the copy-choice link, picked and confirmed, whether everything is packed, and how the parcel
goes. A **read only** token is enough for all of this.

**It can give you the buyer's link, when you ask for it.** Ask for the copy-choice link of a sale, or
for a message to the buyer with the link in it, and it gives the full address, when it expires and the
language the page opens in — so you do not have to copy it from **Ask the buyer** yourself. A few things
hold:

- **Only while the buyer can still choose.** For a link not made yet, locked, confirmed or expired, or
  a sale already packed, sent or cancelled, it gives no address and says why, and what you can do.
- **Only with a read-and-write token**, although nothing changes: whoever has the address can choose
  copies in the buyer's place. For the same reason, remember that the address stays in your
  conversation with the assistant.
- **Making the link, locking it and withdrawing it stay with you**, and so does sending it. Asking for
  it does not count as the buyer having opened it.

**A read-and-write token can change things, and there are twelve places where that is now true.**

On **listings**, it can start one around copies you are not offering yet, set what you are asking
for it, and write or re-generate its title and description — all of it inside Stamporama, on a
listing that is still a **draft**. Nothing it does goes anywhere near a marketplace, and it cannot
mark a listing ready or make it live: those are still your two clicks on the offer's own screen.

It can also **withdraw** listings — one or several at once — when you tell it a stamp went
elsewhere, a listing was taken down, or you changed your mind. It follows the same rules as
**Withdraw…** in the app: only an open listing can be withdrawn, a sold one is left alone and it says
why, and on Facebook a lot of a post still waiting for the group's approval takes the post's other
waiting lots with it, which it names. A withdrawn listing cannot be reopened and its copies are free
to list again. It changes Stamporama only: a listing still up on the marketplace is yours to take
down there.

It can **price listings with your [pricing strategies](pricing-strategies.md)**. It reads each
listing's Colnect market the way a Listing row shows it — the lowest and median price other sellers
ask in the listing's condition, how many of a set's stamps that covers, and when the market was last
read — and it can read, write and change your strategies (deleting one stays yours), show what a
strategy would set on chosen listings, and then set those prices. That reaches **live** listings
too, not only drafts: a listing whose price it changes while it is up shows under **Needs action**
until you update it on the marketplace, exactly as when you change the price yourself, and it tells
you which ones those are. It never reads Colnect itself — a listing whose market was not read yet is
left alone and named, and **Check Colnect market** on the Listing screen is still your click.

On **exchanges**, it can start a trade with somebody you already have in Contacts, say what you
would send and what you would like back, take a line off, and tell you whether the two sides
balance. It works out which of your copies would answer *"the Kościuszko, mint"* using the same
order the app uses — one you have marked for trade first, then a plain single, then one with a
picture — and it tells you plainly when you hold nothing that fits, which is the half you send back
to your partner. It can also tell you what a
series' checklists are still missing.

On your **collecting goals** (see [Collecting goals](collecting-goals.md)), it can read and answer:

- **what a goal is still missing**, what it holds *below the line*, what it holds *without the
  required certificate* and what is *fine* — the same lists the figures on the Goals screen open,
  with the copies you hold for each stamp;
- **what your goals say about one stamp or one copy**: its status in each goal that covers it, which
  copy serves the goal, what would be better, and whether a copy is marked *Keep this one*;
- **your *To certify* list**: the copies whose value calls for a certificate they lack, the most
  valuable first, with the threshold each reached;
- **what an offer would do for your goals** — *"they have these ten, mint, no certificates"*: for
  each stamp and each goal, whether it would fill a gap, be better than the copy you hold, be the
  same tier or lower, and whether the certificate stated is the one the goal asks for at that value.
  It is the hint you see when you take a copy in, asked before you buy.

Every answer names the goal it speaks for.

It can also **set your goals up and change them** — *"start a goal for Poland 1944–1960, singles
and pairs"*, *"add the 1970s to it"*, *"make Mint first stricter"*: create and edit a goal (its
name, lines, kinds of checklists, condition priorities, certificate requirements, formats), pause
or resume it, create and edit sets of condition priorities and certificate requirements, and put
goals and sets in order. It changes only what you ask for and leaves the rest of the goal as it is.
Each change applies at once, as saving the goal editor does, and the assistant is told each
affected goal's figures before and after — so it can tell you what the change did. Editing a shared
set of condition priorities or certificate requirements changes every goal that uses it.

It **cannot** delete a goal or a set, mark a copy *Keep this one*, or record a replacement — those
stay on the Goals screen, in Settings and on Replacements.

On your **albums** (see [Albums](albums.md)) it can read, and only read:

- **which albums a goal has** — each goal it knows carries the albums made from it, volumes in the
  order of their years;
- **what each album is**: its language, whether it takes its contents from a goal (and which years
  of it) or still gathers from one area, and its **chapters** in the order they print — the areas
  of each, the prefix its sheets are named under, whether it opens with a title page, how many
  checklists it holds and over which years;
- **where each album stands**: how many checklists it holds, how many sheets are still live and how
  many are printed, how many checklists are **waiting to be gathered**, and how many entries it
  holds **outside its goal**.

Every figure is the one the album's own screen shows — *Gather new checklists (N)*, the *outside the
goal* marks, the Sheets tab, **Chapters…** — so the assistant and the screen cannot disagree. Ask
*"which of my albums have something new to gather?"* or *"how much of German occupations is
printed?"*.

It **cannot** make an album, link one to a goal, gather checklists into it, change its chapters or
mark a sheet printed. Each of those moves pages that may already be in your binder, so they stay on
the album's screen.

**What it cannot do on an exchange is anything your partner would see.** It does not share the
list, make the link, agree the trade, answer what they wrote on it, or close it. A trade it builds
sits on your trades screen as a draft until you look at it.

On **purchases**, it can enter an order you paste or forward to it — an order confirmation, an
auction invoice, a seller's email — so you do not retype it. It can:

- **find a purchase** by seller, by date or by its number (*p12*), and read one with its lots,
  expenses and what it all cost — in the currency you paid and in your base currency, exactly as the
  purchase screen shows it. When no exchange rate is recorded for a foreign purchase it says so
  rather than giving you a zero. A **read only** token can do this much;
- **enter a purchase**: the seller, the marketplace it came through, the date, the currency and the
  shipping — and **correct** any of those later. A lot you
  [checked from photos](ai-suggestions.md#checking-a-lot-from-photos) can be entered whole: with its price,
  its photos and the recognised stamps noted;
- **add lots**, give them a title and a price, rename or reprice one while it is open, and **remove
  a lot that is still empty**;
- **say what is in a lot**, when the order names its stamps: add copies of a stamp in a condition
  and a quantity — *"Fi 500 used ×2"* — or one copy of each stamp of a whole issue, as **Add stamps**
  does on the purchase screen. It names a stamp by its catalogue number and, when a number could be
  more than one stamp, it is told the candidates instead of guessing. The copies are created
  *ordered*, with no price of their own (the lot carries it), and arrive when you mark the order
  arrived. Only an open lot on an order that has not arrived yet takes them. While a copy is still
  ordered it can **correct** its stamp, condition or format, or **remove** it. Every copy it adds or
  corrects shows [**To review · API**](purchases.md#copies-an-assistant-added) until you confirm it.
  A lot it cannot name stamp by stamp — *"100 Polish stamps"* — it leaves empty for you;
- **add, change and remove expenses** — the things bought with the stamps that are not stock, like a
  magnifier or a catalogue;
- **read, write, rewrite and remove the purchase's [note](purchases.md#a-documents-note)** — on the
  order a closed trade created too, where the note is the one thing it writes;
- **add packing supplies bought on the order** — a box of 100 envelopes at its price — which become a
  batch of that supply's stock, as on the purchase screen. It cannot change or remove a supply line
  once added; that stays on the purchase screen;
- **add the seller to your Contacts** when you have never bought from them. It always looks for them
  first, by the name they are filed under or their full name, and uses the contact you already have.
  If the name is close to somebody you already know — *Kowalsky* when you have a *Kowalski* — it is
  told so and must say it really is a different person before a new contact is made. A new contact
  gets a name and, for a marketplace seller, their login — and, for an auction house, that it is one
  and the country it sells in — and nothing else.

**What it cannot do on a purchase is touch a copy that has arrived, or anything you cannot take
back.** It never changes or removes a copy once it has arrived, nor any copy of a closed lot, and it
never moves copies between lots or purchases. Through the purchase it does not set a copy's location,
photos, certificate or whether it is for your collection, for sale or for trade — once the copies
have arrived it can tidy and file them like any other copy (below), each change marked for your
review. It does not close or reopen a lot,
mark an order in transit or arrived, or delete a purchase, and it will not remove a lot that already
holds copies or has closed. It does not touch the order a closed trade created beyond its note, nor an
opening balance at all, and it never
changes, merges or deletes a contact from here — that is done on *your contacts*, below.
Everything it writes is on the purchase's own screen, where you can change it back.

On **sales**, it can record what sold — say, after going through your offers on Facebook and
finding which went and to whom. It can:

- **find a sale** by marketplace, buyer, status, date or its number (*s12*), or only the ones still
  waiting for your review, and read one with its sold sets, their prices and what the sale brought
  in. A **read only** token can do this much, and it is how the assistant checks a sale is not
  already recorded before recording it again;
- **find the buyer, or add them to your Contacts.** On Facebook it goes by the buyer's profile link
  first and their name second, exactly as **Sell** does, and it keeps the link on the contact. A name
  you already have under a different profile is refused as somebody else, and a name close to
  somebody you know must be confirmed as a different person before a new contact is made;
- **sell an offer** — every set it still has — **or one set of it**, at the price the assistant
  read (the winning bid, the price paid), into the buyer's sale you already have open or a new one on
  the day it sold. It is refused wherever **Sell** would refuse, and it never adds to a sale that has
  already been sent;
- **move sold sets to another sale of the same buyer** — when a buyer asks for part of what they
  bought to wait for a later parcel — into a new sale or one of their open ones, exactly as
  [**Move to another sale…**](sales.md#moving-sold-sets-to-another-sale) does on the sale's screen:
  the sets keep their prices, the sale's own amounts stay where they were, and a sale already sent,
  or a move of every set, is refused. Both sales are marked for your review;
- **read and write a sale's [note](sales.md#note)** — your private remark about it, such as what was
  agreed with the buyer: write it, replace it whole or clear it. Nothing else on the sale changes, and
  the sale is marked for your review, saying the note was set or cleared rather than repeating it;
- **list a sale's [attachments](sales.md#attachments)** — your photos of the parcel, the posting
  receipt — and fetch them, which a **read only** token can do too, and **add** pictures and PDFs to
  a sale. Adding a file changes nothing else on the sale and does not mark it for review; removing
  one stays on the sale's own screen;
- **[cancel a sale](sales.md#cancelling-a-sale-the-buyer-never-paid-for) the buyer never paid
  for** — one not yet sent — with a reason, saying which of the offers it closed are withdrawn; the
  rest go back to active, exactly as in the dialog. It reads cancelled sales too, with what they had
  sold;
- **see a sale's [free extras](sales.md#free-extras) and add them** — what **Add free extras** would
  propose, within the budget the marketplace's and the buyer's terms give the order, or a count and
  budget the assistant states instead; and then the copies it chooses, onto the sale's **Free extras**
  line at 0, exactly as the dialog adds them. Only into a sale you already have; a copy that would
  break a complete series is refused with the dialog's message, and a sale already sent only when the
  assistant says it is correcting one.

Every sale it records, adds to, moves sets between, writes a note on, gives free extras with or cancels is marked [*To review · API*](sales.md#what-the-assistant-recorded--to-review--api)
until you confirm it. **It cannot delete a sale or move one along** — no *Paid*, *Packed* or *Sent*,
no packing, shipping, prices or buyer changed afterwards; that stays on the sale's own screen. It
does not record a running auction's current bid either: the price it sells at is the one it read.

On **[proposals](offers.md#proposals)** — an offer you put together for one buyer — it can answer a
buyer who asked for more. It can:

- **find a proposal** by contact or state — or only those where the buyer has
  [ticked lots](offers.md#the-buyers-picks) — and read one: its lots by their numbers, each with its
  offer, copies and price, which lots the buyer picked and when they last changed their picks (a
  picked lot since sold elsewhere or withdrawn is marked no longer available, as on the proposal's
  screen), the total, the sale it became, and the message for the buyer as your Direct platform's
  template writes it — in the buyer's [language](contacts.md), or in another of your languages when
  asked (*Jan's message in Polish*), refused with the reason where your Direct platform has no message
  template in that language. A **read only** token can do this much. Reading the message
  does not mark the proposal sent — sending it is still yours — and asking for it in another language
  does not change the buyer's language;
- **start a proposal** for a contact, **add** offers already on Direct as its lots, **make new lots**
  from copies — an offer each, or one offer of them all, as [**New lots…**](offers.md#giving-it-lots)
  does — **price** a lot, and **take one out**. Each is refused wherever the proposal's screen would
  refuse it, with the same reason — a [sent proposal](offers.md#sent-reopened-declined) among them,
  which only you can reopen;
- **make a Facebook post into a proposal** for a contact, as the post's
  [**Make a proposal…**](offers.md#a-proposal-made-from-a-facebook-post) does — *send post #12 to Jan
  first*. It reads the post first: its group, where it stands, and each lot by its number in the post
  with the proposal it is in. The proposal shares the post's lots under the post's numbers, so its lots
  are changed on the post, not on the proposal. It is refused, with the post's own reason, once the post
  is up or while the post already has an open proposal;
- **turn it into a sale** with the lots the buyer took, named by their lot numbers — at each lot's
  price or at a price agreed — or simply **as the buyer picked them**, so *sell Jan what he picked*
  needs no lot numbers from you, into a new Direct sale or one of the buyer's open sales, as
  [**Convert to sale…**](offers.md#selling-it) does. The other lots are withdrawn and the proposal is
  *Sold* — except on a proposal made from a Facebook post, whose lots not taken stay in the post and
  whose new sale is on Facebook; the sale is marked [*To review · API*](sales.md#what-the-assistant-recorded--to-review--api)
  until you confirm it;
- **delete a proposal** — one made by mistake, or one you ask it to clear away — exactly as
  [**Delete proposal…**](offers.md#deleting-a-proposal) does, with a **read and write** token. Before
  deleting it can show you what the app's confirmation shows: the proposal and its contact, how many
  lots go with it, any sold lot that stays with its sale, and whether the buyer's live link stops
  working. The lots go with the proposal and their copies stay in your inventory; a proposal made from
  a Facebook post leaves its lots in the post. A *Sold* proposal is refused, with the app's reason. As
  in the app, it cannot be undone.

### Seeing a proposal and your open sales in Claude

Where Claude draws pictures beside its answers — Claude on the web, the desktop app and the phone
apps — two answers come with a small view of their own:

- **A proposal** (*show me Marek's proposal*). Beside the answer is a card: the buyer, where the
  proposal stands, its lots' pictures, how many lots and the total, with **Open proposal** and **Copy
  message**. **Open proposal** shows the whole proposal: each lot with its copies' pictures, its title,
  number and price, the total and the message for the buyer. While the proposal is being prepared you
  can **change a lot's price** in its box — it is saved the moment you leave the box — and **take a lot
  off** with its **✕**, each exactly as on the proposal's screen and refused for the same reasons. A
  proposal made from a Facebook post has no ✕: its lots change on the post. A proposal already sent,
  sold or declined is shown as it stands. **Copy message** puts the message on your clipboard and
  nothing else: nothing is sent, the proposal is not marked sent, and the link for the buyer is still
  made and sent from Stamporama.
- **Your sales to handle** (*what sales are waiting?*). A list of the open sales, oldest first, each
  with its buyer, marketplace, sets, what the buyer pays and its next step — *Awaiting payment*, *Buyer
  choosing copies* with when the [copy-choice link](sales.md) runs out, *Copies to choose*, *Ready to
  pack*, *Packed · ship it* and, for a Colnect sale, *Shipped · rate the buyer* — with tabs *Waiting on
  buyer* and *Waiting on you*, and **Open in Stamporama** on every row. It only shows: every step is
  taken on the sale's own screen.

Elsewhere, and to the assistant itself, the same answers come as text.

**It does not mark a proposal sent, decline it, or make its link or document for the buyer** — what
reaches the buyer stays on the proposal's screen — **nor does it publish the post** a proposal was
made from: putting it up in the group stays yours. **Nor does it tick or untick a lot**: the picks are
the buyer's.

On the **conversations with your buyers**, it can keep the
[log](sales.md#the-conversation-with-the-buyer) that a sale's screen and a contact's page show —
reading a Messenger thread, an e-mail or the marketplace's messages and writing down what was agreed.
It can:

- **read and search the log** — a buyer's whole conversation, the entries about one sale, or entries
  found by words, channel and dates. A **read only** token can do this much, and it is how the
  assistant checks a conversation is not already recorded;
- **record a conversation**, several entries in one go, each with when it was said, the channel, the
  direction, a summary, and optionally a quote, a link and which of the buyer's sales it is about.
  It names the buyer by their name or Facebook profile, as **Sell** finds one, and a sale by its
  number (*s12*); a sale of somebody else is refused. It never creates a contact here — finding or
  adding the buyer is its own step;
- **correct** an entry, **move** it to another sale of the same buyer or to none, and **delete** one;
- **attach files** to an entry — pictures and PDFs, such as a payment confirmation or a scan of a
  certificate — when it records the conversation or afterwards, and **remove** one. It reads an
  entry's files as links and fetches one only when it needs what is in it; a **read only** token can
  list and fetch them, but not attach or remove.

Every entry it writes is marked *Assistant*. Nothing waits for your review: an entry changes no sale,
status or amount.

On **your contacts**, it can answer *what do we know about Jan, and what has he bought?* A **read
only** token is enough. It can:

- **find contacts** by part of the name or the full name, by role (seller, buyer, exchange partner,
  auction house, other), by market — *buyers in Germany* — or by a Facebook profile link;
- **read a contact in full**, as the contact's **Edit** dialog shows it: name, full name, email,
  phone, notes, roles, market and language, the auction defaults (currency, shipping, buyer's premium) and the
  platform they were last tracked on, their own free-extras terms, and their Facebook profiles;
- **see what you have done with them**: the numbers of their purchases, sales, trades and proposals,
  the auction sales tracked with them, and how many conversation entries are logged — each of which it
  can then open with the tools above.

It does not show the figures for a period that the contact's page shows (spent, earned).

With a **read and write** token it can also keep your contacts up to date — *Jan's email is …, he
reads German, ship him at 5 EUR*:

- **add a contact** with any detail the **Edit** dialog takes: name, full name, email, phone, notes,
  roles, market, language, the auction defaults, their own free-extras terms and Facebook profiles.
  As everywhere else, it looks for them first and never makes a second contact for somebody you
  have; a name close to somebody you know must be confirmed as a different person;
- **change a contact**: only the details it names change, so it cannot wipe one it was not told
  about. It can empty a detail, change the roles, and add or remove a Facebook profile;
- it is refused wherever the dialog would refuse, with the same reason — a name another contact is
  filed under, a Facebook profile already on another contact (named), a language that is not a
  language code. The market and the auction defaults are a seller's or an auction house's, as in the
  dialog: it cannot set them on anybody else, and a contact it makes neither loses them, as the
  dialog's save does.

**Every change it makes is noted in the contact's
[conversation log](contacts.md#the-conversation-log)**, marked *Assistant*: which details changed, and
each one's old and new value, so you can see what it did and put a wrong one back.

When it finds that two contacts are one person — a buyer bidding from a second Facebook account, a
contact made twice — it can, with a **read and write** token:

- **show what merging them would do**, as [**Merge with…**](contacts.md#merging-two-contacts) shows
  it, without changing anything: the contact as it will be once merged, the details it takes from the
  other, and how many purchases, sales, trades, proposals, auction sales, price observations,
  conversation entries and Facebook profiles move;
- **merge them**, exactly as **Merge with…** does. It names which one remains; everything the other
  holds moves to it, and the other is deleted. As in the app, a merge cannot be undone. The merge is
  noted in the remaining contact's conversation log, marked *Assistant*: which contact was merged
  away, what moved, and each detail the remaining one took;
- **delete a contact made by mistake** — but only one with nothing filed under it: no purchase, sale,
  trade, proposal, auction sale, price observation or conversation entry. Otherwise it is refused
  with what the contact still holds — *sale 20* — and merging is suggested instead, so no purchase,
  sale or proposal is ever lost with a contact. (Deleting from the app takes a contact's proposals
  and conversation log with it; the assistant's delete never does.)

On **shipping and packing**, it can set up the data you would otherwise type in yourself under
[Settings → Carriers](collections.md#carriers), on a platform's shipping options and under
[Settings → Packing supplies](collections.md#packing-supplies). It can:

- **read your carriers and their rate lists** — each service, what sending by it costs you, and the
  packing supplies a parcel sent that way usually takes — **each platform's shipping options** with
  what the buyer pays and the service each is sent by, and **your packing supplies** with what is on
  hand, what it is worth and the batches it came in, and each supply's history: the sales that packed
  with it and what you used outside sales. A **read only** token can do this much;
- **add a carrier and correct one** — its name and the address its parcels are tracked at, with
  `{code}` where the tracking number goes, exactly as Settings asks for it;
- **add a service to a carrier's rate list and correct one** — its name, its cost, its currency and
  its usual packing supplies, each with how many a parcel takes — or **correct up to 100 services in
  one step**, of one carrier or several: a new year's prices, or which services are priority and which
  take postage stamps. It is told what changed in each; one that cannot be changed is named with the
  reason, and the others still are;
- **add a shipping option to a platform and correct one** — its name, what the buyer pays, its
  currency and the carrier service it is sent by, or none;
- **add a packing supply and rename one**;
- **record supplies you took out of stock outside a sale** — transport cards kept for storage — and
  **correct** such a use. As on the [Packing supplies screen](purchases.md#using-supplies-outside-sales),
  it cannot take more than you have on hand.

The rules are the screens'. A name already used — a carrier or a supply in your collection, a
service on its carrier, an option on its platform — is refused, and the assistant is told which one
has it. Changing a rate or a buyer price never changes a sale you already recorded.

**It cannot delete anything here** — no carrier, service, shipping option, packing supply or use —
and it never touches a sale's own packing supplies. Those stay on their screens.

On **franking letters**, it works with your [postage stamps](purchases.md#postage-stamps). It can:

- **read which stamps you have**, how many, how fast they go and which are running low, and **suggest what to stick on** the letter of a sale, or for any
  amount you name. A **read only** token can do this much;
- **add stamps on a purchase**, with what you paid for them, as
  [Add postage stamps](purchases.md#postage-stamps-on-a-purchase) does, *Already counted* included, and
  **change or remove** such a line, down to what your letters have used;
- **add stamps without a purchase**, several values in one call, **correct a count**, and change what a stamp without a
  printed value is worth or whether it may go abroad;
- **record the stamps stuck on a sale's letter**, as [**Stuck on**](sales.md#franking-the-letter) does: they leave the
  stock and their worth becomes the sale's postage. It can take that back too. Either way the sale waits for your
  review;
- **list past letters** with no stamps recorded, and **fill them in**, many in one call: tell it that all your letters
  at 15.00 had three fives, or that you do not remember. Your stock stays as it is, and so does the postage of the
  sales unless you ask for that;
- set **when a stamp counts as running low** and **how many stamps may go on one letter** before another has to be
  bought, and **which of your carrier services take stamps**, as in Settings →
  Carriers.

It cannot delete a stamp; it can set its count to 0. A sale it reads says which stamps are on its letter,
what they pay and what they cost you; a purchase it reads lists its postage stamps with what one cost.

On **what a copy is**, it can say which stamp one of your copies is — or, when that cannot be told
from the piece, which stamps it **might** be: *Mi 123aI or 123bI* when the type is clear and the
colour is not, or *Mi 85 or Mi 101* when the watermark that decides between two issues cannot be read
on a cover. Such a copy is valued and offered at its cheapest possibility, and is marked as having its
variant still to settle; the assistant can list those copies for you, narrow one down, or settle it
to the stamp it turned out to be. Whenever it tells you about such a copy it names it the way the app
does — *123aI or 123bI* — and never as one of them. It only ever changes a copy you already have; it
does not create one.

On **your copies themselves**, it can **tidy them and file them away** — one at a time, or up to 50 in one go. It can change
a copy's **condition**, replace or empty its **notes**, turn its **in collection**, **for sale** and
**for trade** markers on or off, put your **tags** on it or take them off, and **file** it into a
location and a ref. Before filing it can read how a location's refs are numbered — a stockbook by page
and strip, `K3-12-4`, or a box by running card number, `A147` — which strip you are packing and which
refs are free, refilling the gaps a sale left in a stockbook. A ref that does not fit the stockbook's
numbering is still written, and the assistant is told so.

Every copy it changes shows [**To review · API**](inventory.md#copies-an-assistant-changed) until you
confirm it. It only uses the tags you already have and never makes a new one. It does not touch a copy
you have sold, traded away or written off, does not file a copy that has not arrived yet, does not
give a cover a condition, and does not change the condition of a copy in a live listing — that
listing went up saying what the condition was. It never creates, deletes or writes off a copy, never
changes its delivery state, format, certificate or photos, and filing a copy does not mark it
delivered.

On **a cover or a fragment**, it reads how the piece's value was computed — the valuation method and
where it came from, the franking, any price that is missing with the condition it is read from, and
any price whose condition is not set up — and it can set the piece's franking or give the copy a
method of its own. It can also **read and set which condition each valuation method reads each price
from** — the cards of **Settings → Valuation methods** — so that it knows which column a cover price it
types belongs in. The collection's and an area's methods stay yours to set.

On **stamp sizes** — the figures your album pages cut hawid strips to — it can put a size it reads
in a catalogue or a dealer's list onto your stamps, so you do not type it stamp by stamp. It can:

- **read your size presets**, and **read a stamp's size with where it comes from**: stated on the
  stamp itself, or borrowed from its nearest neighbour on the same checklist, the way an album page
  borrows one — naming the stamp it is borrowed from. A **read only** token can do this much;
- **save a new preset and correct one** — its width, its height or its name — under the same rules
  as Settings. As there, correcting a preset does not change the stamps already sized from it;
- **set one stamp's size**;
- **apply a preset, or a width and height, to a series** — a whole issue, one checklist, or a list of
  stamps — including the variants under them, exactly as the *Apply size* dialog does. It first asks
  what the apply would do and can tell you in the dialog's own words — *17 stamps have no size and
  will get 25 × 30 mm; 3 already state one* — and a **read only** token can ask that too.

**It never replaces a size a stamp already states unless it is told to**, and the same goes for a
stamp that states only a width or only a height. A stated size may be one you measured, and the
assistant cannot measure anything; if one is wrong, say so and it will overwrite it. A size it writes
is an ordinary size on the stamp, like one you typed. It names stamps by their catalogue numbers, and
a number that fits more than one of your stamps is refused with the candidates rather than guessed.
It **cannot delete a preset** or change their order — that stays in Settings.

On **issues and stamps** — the catalogue itself — it can enter a series it reads on a catalogue
page, a dealer's list or Colnect, so that you do not type in what it could have. It can:

- **list the issues of an area** — what you already have catalogued there, whether you hold any of it
  or not — in the order the *Issues* list shows them, with or without the areas under it, narrowed to
  some years, to a stretch of catalogue numbers (*100 to 199*, *Bl 3 to Bl 20*) as the list's **By
  number** ranges narrow it, and to a name or a catalogue number as the list's search box does. Each issue
  comes with its year, its name in your languages, its area, the range it declares in each
  catalogue, any prefix of its own, how many stamps it has, and how many copies you hold of them in
  each condition. It can narrow the list to the issues with numbers in one catalogue, read up to 200
  issues at a time, and ask for **every stamp's catalogue numbers** with each issue — the variants
  too, marked as variants, and the stamps whose numbers fall outside the range the issue declares —
  so it sees which numbers are already taken before it adds any. So an assistant entering
  *Generalgouvernement 1940* can see first which of its series are already there. A **read only**
  token can do this;
- **create an issue** in one of your areas, with its year, its name and each catalogue's numbers,
  written the way the *Add issue* form takes them — `Mi: 100-105, 107`, or `2895A-2897A,
  2895B-2897B`. The numbers declare the issue's range and create its stamps, one per number, matched
  across catalogues by position and put on the issue's checklist, as the form's *Assign to stamps*
  boxes do. It can give the new stamps a size preset while it is at it, and give the issue a prefix of
  its own in a catalogue — the *Prefix* field beside each catalogue on the form — when a catalogue
  files the series under another prefix than the rest of the area;
- **add stamps to an issue**, one per number, at the end of the issue's order and on its checklist,
  as the *Add stamp range* dialog does. Where the issue has several checklists, you can say which one
  they belong on — the block's, say, or the perforation varieties' — or that they belong on none;
  otherwise they join the first standard one. The answer names the checklist they joined;
- **add a run of variants under a stamp** — `a-f` under `240` makes `240a` to `240f` — with the kind
  of variant they are, exactly as the *Add variant range* dialog does. Like the dialog, it reads
  what it is given as **suffixes** unless it says **full numbers**: `x2, y3` under `88B` makes
  `88Bx2` and `88By3`, while `240a-240c` sent as full numbers makes those three. Where they are a stamp's
  first variants and it has catalogue prices of its own, the dialog would ask whether to keep
  them ([see why](variant-prices.md#when-a-priced-stamp-gets-its-first-variant)); the assistant is
  not asked — the prices stay, its answer says so, and it can clear them if you tell it to;
- **correct an issue**: its name, its year, its name in your other languages, the range it
  declares in a catalogue, and its own prefix in a catalogue — set, changed, or taken off so the issue
  follows its area's prefix again — and the **no space** box beside that prefix. It cannot make an
  issue show *no* prefix where its area has one, because the issue form cannot either; that is said
  on the area;
- **correct a stamp or a variant**: its name and translated names, its date of issue, its number in
  any catalogue its area keeps, and its attributes — denomination and perforation as printed, and the
  colour, watermark, paper and printing from your own lists in Settings. A stamp's name can be
  corrected for up to a hundred stamps in one go, too, along with their numbers or issue format;
- **correct the kind of a variant** — its [subtype](collections.md#stamp-subtypes): set it, change
  it, or clear it, which gives the variant your default subtype, exactly as the stamp form's
  *Subtype* field does. A subtype you do not have is refused, and the assistant is told the ones you
  do. Only a variant has a subtype, as on the form. Where the new kind makes it a stamp's first
  variant and that stamp has catalogue prices of its own, the prices stay and the assistant is told,
  as when it adds variants;
- **add a subtype and correct a subtype's name**, as *Settings → Stamp subtypes* does — so an
  assistant entering a specialised catalogue can name a kind of variant you have no subtype for yet,
  and use it straight away. A new subtype goes at the end of your list and is never the default; it
  acts as a variant unless the assistant says it is an entry of its own, such as a plate flaw. A name
  you already have, in any mix of capitals, is refused. Deleting a subtype, reordering them, choosing
  the default and changing whether one acts as a variant stay in Settings.
- **add colours, watermarks, papers and printing methods to your lists** in *Settings → Attributes*,
  when a catalogue names one you do not have yet. The assistant is told to **ask you first**: it shows
  you the missing names, each next to the closest ones you already have, and adds the ones you agree
  to, up to a hundred in one go. They go at the end of the list and can be used straight away. A name
  you already have, in any mix of capitals, is not added twice, and nothing is ever added on the way
  while it corrects a stamp or reads a file. Renaming, reordering and deleting stay in Settings;
- **set a stamp's [issue format](collections.md#issue-formats)** — souvenir sheet, stamp from a
  souvenir sheet, booklet pane… — or take it off, which makes it an ordinary stamp again, exactly as
  the stamp form's *Issue format* field does. It can do this for many stamps at once: asked to *set
  Souvenir sheet on all my souvenir sheets*, it finds them, tells you what it would change, and on
  your word changes up to a hundred in one go, each answered on its own. The issue format belongs to
  the stamp, not to your copy of it: a pair cut from a souvenir sheet is still a *Pair*, of a stamp
  whose issue format is *Stamp from a souvenir sheet*;
- **list your stamps** — every stamp of an area, held or not, narrowed by years, by a stretch of
  catalogue numbers, by text and by issue format, including the ones with **none**: *which of my Polish stamps have no issue format
  yet?* is one question. Your copies and your issues can be narrowed by issue format the same way,
  and everything it reads about a stamp or a copy says the stamp's issue format;
- **write a whole part of your catalogue to a file** — an area with or without the areas under it,
  a handful of issues, or one checklist, narrowed by years if you like — for work that goes over
  hundreds or thousands of stamps at once, such as matching an area against Colnect. You say what
  the file should hold: the issues, the stamps (with their names in your other languages, and their
  denomination, perforation, colour, watermark, paper, printing and date of issue, so the
  file shows which still lack one), the checklists, the catalogue prices you recorded
  (every edition, or one), and how many copies you hold of each stamp per condition — numbers only,
  never the copies themselves. The assistant is told only **where the file is and how many rows it
  has**; the rows go straight to the program it runs and never through the conversation, which is
  what keeps a job over three thousand stamps from filling it up. This changes nothing, so a
  **read only** token is enough;
- **make thousands of changes from a file** — Colnect item-IDs, catalogue numbers, catalogue
  prices, checklists, new issues, translations, stamps' names or their colours, perforations and
  dates for a whole area in one go, instead of a hundred at a time. It works in three steps, and
  nothing in your catalogue changes before the last (see *Changes from a file*, below);
- **add an issue format, and rename, recolour and reorder them, or say whether its stamps
  [count towards the series](collections.md#entries-that-are-not-part-of-the-series)**, as *Settings → Issue formats* does,
  and translate their names with the other translations. A name or abbreviation one of your issue
  formats already has, in any mix of capitals, is refused, and so is the word *none*, which is what
  the assistant calls an ordinary stamp. Deleting an issue format stays in Settings.

Only what it is told to change changes; a stamp's other catalogue numbers and fields stay as they
are. A name in another language is accepted only in a language you list or print in.

**The file's address is a key, and a short-lived one.** It opens that one file of this one
collection, **once**, within **15 minutes** of being made, with no token — whoever has the address
has the file, which is why it stops working so quickly and cannot be used twice. A download that
breaks off half-way spends it too: the assistant simply asks for a new one. Nothing is kept on the
server in between — the file is written from your catalogue at the moment it is fetched. The
address a file of changes is **sent to** is the same kind of key: it takes one file for one import
of this one collection, within 15 minutes, and then stops working.

**Changes from a file.** For a job over a whole area — every Colnect item-ID the assistant matched,
a catalogue renumbered, an edition's prices — the assistant's program writes the changes to a file,
one change on each line, and the file goes straight to your instance through a one-time address of
the same kind, never through the conversation. One file holds up to 10,000 changes of one sort:

- **Colnect item-IDs**, each recorded exactly as the assistant records one at a time;
- **catalogue numbers** — a stamp's number in the catalogues the line names; its other numbers stay;
- **catalogue prices** — an amount, or the mark your catalogue prints (— or ?), for one stamp in one
  edition and condition, with the certificate and format where the price has them;
- **checklists** — each line a new checklist or a change to one you have: its name, its names in
  other languages, its type, and the stamps to put on it or take off it, exactly as when the
  assistant changes many checklists in one go (further down). A file of checklists holds up to 500
  lines, and each line may name as many stamps as the checklist has;
- **new issues** — each line one issue, exactly as the assistant creates one: its area, its year,
  its name and its names in other languages, and its numbers in each catalogue, from which its
  stamps are made — a whole country's catalogue entered in one file;
- **translations** — each line one text in one language: an issue's name, a checklist's, a
  condition's abbreviation, any text the assistant can translate (further down). One file may hold
  several languages;
- **stamps' names** — each line one stamp: its name in your collection's own language, its names
  in the other languages you list or print in, or both, and what to take off — its name, or its
  name in a language. Thousands of stamps named in one file, where one at a time took a call each;
- **stamps' issue formats** — each line one stamp and the form it was issued in: a souvenir sheet, a
  stamp from one, a booklet pane, by its name or abbreviation in your *Settings → Issue formats*. It
  serves stamps you have had for years as well as those a file of new issues has just made;
- **what the catalogue says of a stamp** — each line one stamp and any of its denomination,
  perforation, colour, watermark, paper, printing, and year, month and day of issue, and which of
  them to empty. The colour, watermark, paper and printing are ones you have in *Settings →
  Attributes*, by name. Only the stamp the line names changes, not its variants;
- **stamps for issues you already have** — each line one issue and the numbers to add to it, exactly
  as when the assistant adds stamps to one issue: they join the issue's first standard checklist,
  the checklist the line names, or none. An issue with no checklist is given one for them;
- **variants of stamps you already have** — each line one stamp and its variants' numbers and kind,
  exactly as when the assistant adds variants to one stamp. Stamps a file has just added get their
  variants from a second file: the assistant is told which stamps the first one made.

Then, before anything is written, the assistant **previews** the file and is told how many lines
would be **written**, how many are **unchanged** (the stamp already has that value), how many are
**refused** (the line itself is wrong: no such stamp, a catalogue the area does not keep, a price
that is not an amount) and how many **conflict** with another stamp — a Colnect item-ID or a
catalogue number another stamp already has — with the first fifty of those, each by its line and
with the reason. For a file of new issues a line **conflicts** when one of its stamps is already in
your collection — it is told which stamp has the number — or when an earlier line of the same file
makes it; the earlier line wins. Lines that add stamps or variants conflict in the same way, and
nothing of such a line is added. Where a stamp with catalogue prices of its own would get its first
variants, the assistant is told: the prices stay, and count before what the variants are worth, so
say whether you want them cleared. For a file of translations, a text that **already has a
translation** is counted as unchanged and left as it is, with the translation it has, unless the
line itself says to replace it — the same rule as when the assistant translates a few texts at a
time. A file of stamps' names follows the same rule for every name: a stamp **that already has
another name** — in your own language or in another — keeps it, and the line says which name it
kept, unless the line says to replace it; a stamp with no name is given the one in the file, and
a name the line says to take off is taken off. A file of issue formats has no such
rule: a stamp that has **another issue format** gets the one in the file, as when the assistant
sets a few at a time, and the line says which one it replaces. An issue format you do not have is
refused, and none is added to your settings. A file of what the catalogue says of stamps follows the
names' rule for each field on its own: an empty field is filled, one that **already has another
value** keeps it unless the line says to replace it, and one line can do both — it says which values
it kept. A colour, watermark, paper or printing you do not have is refused, and the assistant is
told each of them once: let it add the ones you agree to, or add them yourself in *Settings →
Attributes*, and let it preview the same file again.
Ask it to show you that before you let it go on. For a file of checklists it is also told, line by
line, what the assistant is always told when it changes checklists: which stamps would end up on
**two checklists of the same type**, and which on **none**. Those lines are still written — a
warning is for you to decide on, not a refusal.

Only on **apply** are the lines that were to be written, written — each by the same rule as when
the assistant changes one stamp, so everything that is refused there is refused here too. Three
things hold:

- **One bad line never stops the others.** It is reported with its reason, and the rest are written.
- **Nothing you changed in the meantime is overwritten.** If a stamp's Colnect item-ID, number or
  price is no longer what it was when the file was previewed, that line is left alone and reported
  as *changed since preview*; the assistant can preview a new file against what is there now. A
  checklist counts as changed when its name, its type, a name in another language, its stamps or
  their order is no longer what the preview found — or when it has been deleted.
  A translation, a stamp's name, its issue format or a field such as its colour is left alone in the
  same way when it is no longer what the preview found. A new
  issue has nothing that could have changed: if another stamp has taken one of its numbers in the
  meantime, that line is refused, as it would be one at a time, and nothing of it is created. The
  same holds for added stamps and variants; variants are also left alone when the number of the stamp
  they belong to has changed, since they would come out under other numbers.
- **Applying twice writes nothing twice.** A large file is applied in several steps; the assistant
  is told how many lines are left and carries on, and once it is done, asking again changes nothing.
  A new issue, a new checklist, a new stamp or a new variant is made once however often the file is
  applied, and the assistant is told which issue, which stamps or which checklist each line made.

A file never takes a Colnect item-ID, a number or a price **off** a stamp — and the lines are
applied in the order of the file, so a run of stamps renumbered by one has to start from its far
end; the preview says so when it does not. A file of checklists can take stamps off a checklist, as
the assistant can; it never deletes a checklist. A file of translations writes translations and
removes none. A file of stamps' names, or of what the catalogue says of them, takes something off
only where a line says so. A file of issue formats never makes a stamp an ordinary one again: ask
the assistant to do that without a file. A file needs a **read and write** token. Nothing is sent to
Colnect: an item-ID is recorded on your stamp, as always.

**Undoing a file.** For **7 days** after a file was applied, the assistant can **revert** it: every
line it wrote is put back as it was before — a Colnect item-ID, a catalogue number, a price, a
translation, a stamp's name, its issue format, its colour or another field goes back to what it was,
and one that was empty is emptied again; a checklist it changed gets back its name, its names in
other languages, its stamps and their order; and **what the file created is deleted** — a new
checklist, a new issue with the stamps it made, the stamps and variants it added. A checklist made
only to hold added stamps goes with them, unless it holds others by then or an album prints it. The
lines are undone from the last to the first. Two things are never undone:

- **Anything you changed since.** A line whose stamp, number, price, checklist, translation, name,
  issue format or other field is no longer what the file wrote is left alone and reported as
  *changed since the import*, so a revert never throws away your later work. An issue the file
  created that has since gained a stamp of yours counts as changed in the same way, and so does an
  added stamp that you have since moved or given variants: undo the file of variants first, then the
  file of their stamps.
- **A stamp that has since gained a copy.** A new issue is deleted only together with every stamp it
  made, and only when none of them has a copy — or an offer, an auction lot, a price
  observation or a trade line. Otherwise that line is refused with the reason, and the issue stays
  whole. The stamps or variants one line added are deleted all together or not at all, by the same
  rule. A checklist printed in an album is not deleted either.

After 7 days the file's record is deleted and it can no longer be reverted. Once a revert has
started, nothing more of that file is written.

**It never creates a stamp you already have.** A catalogue number that is already in your collection
— the same catalogue and the same prefix, so `Mi·SP 1` and `Mi·PL 1` still count as two — is refused,
and the assistant is told which stamp has it. That holds even when your **Duplicates** setting only
warns: that setting is for you, typing a duplicate on purpose, and the assistant can always look the
number up first. The same goes for an issue's prefix: one that would make a stamp of that issue read
as a number another stamp already has is refused, naming both, and nothing is changed. It will not
create an issue in a grouping-only area, nor record a number in a catalogue the area does not keep.

**It can correct the variant tree**, the way *Move under another stamp…* and *Delete* do on your
screens:

- **Move a stamp under another stamp of the same issue**, so it becomes that stamp's variant — a
  variant hung under the wrong stamp, or a stamp that turns out to be a variant of another. Its own
  variants come with it, and its catalogue numbers, prices, size, copies and checklist places stay as
  they are. A stamp from another issue, or one of the stamp's own variants, is refused.
- **Bring a variant up** to stand on its own at the top of its issue.
- **Delete a variant created by mistake**, but only when nothing names it. A variant with copies,
  offers, auction lot lines, price observations, trade lines or variants of its own is refused,
  and the assistant is told which — so it never takes a record of yours with it. Its catalogue
  numbers, catalogue prices, translations, checklist places and photos go with it, and the assistant
  is told how many. This is stricter than your own *Delete*, which takes a variant's copies
  with it.

If a stamp that becomes a variant's parent had catalogue prices of its own, they are kept and the
assistant is told so, exactly as when it adds variants.

**It can move a stamp to another issue, and delete what was created by mistake**, the way *Move to
another issue…* and *Delete* do on your screens:

- **Move a stamp, with its variants, to another issue of the same area** — a stamp filed under the
  wrong issue, or one your catalogue prints as a series of its own. It goes at the end of the other
  issue's stamps, or at the place the assistant names. It leaves the old issue's checklists and joins
  the new issue's own checklist, which is started for it if the issue has none; a variant joins it too
  only if it was on such a checklist before. Its catalogue numbers, prices, copies, Colnect ID, size
  and photos stay as they are. Where the new issue has a prefix of its own and the stamp's number
  would then read as one another stamp already has, the move is refused, naming both. The assistant
  can also have both issues' catalogue ranges worked out again from their stamps. An issue in another
  area is refused, as on your screen, and so is a variant on its own: it moves with its base stamp.
  The checklists follow the stamp, as they do on your own *Move to another issue…*.
- **Delete a base stamp created by mistake**, but only when nothing names it — the same list as for a
  variant, its own variants included. It is taken off its checklists, and the assistant is told which.
- **Delete an empty issue** — one created without stamps and never filled, or one whose stamps have
  all been moved away — with its empty checklists. An issue that still has a stamp is refused, saying
  how many, and so is one whose checklist an album prints, naming the album.

**What it cannot do on the catalogue is delete or move anything else.** It never deletes an issue that
has stamps or a stamp anything names, never takes a catalogue number off a stamp, never takes a stamp
out of an issue without moving it to another, never merges two issues, and never changes the order of
an issue's stamps beyond placing one it moves. Those stay on the issue's and the stamp's own screens,
where everything it creates can be seen and corrected. Checklists, clearing a
catalogue price and areas are the other exceptions, below — moving an issue to another area among
them.

**It can also record a stamp's Colnect item-ID** — the number in the stamp's Colnect address, which
listing on Colnect, the Colnect links and the Colnect list sync all go by. An assistant reading a
Colnect page or a Colnect export can put it on the stamp, change it, or take it off, and it takes
the address as readily as the bare number. It is recorded exactly as the item-ID box on the stamp
does it, so the listing and the links use it straight away. Two things hold:

- **One item-ID belongs to one stamp.** An ID another of your stamps already has is refused, and the
  assistant is told which stamp that is. If the ID sits on the wrong stamp, it has to be taken off
  there first, or moved from it in one step (below) — the assistant never just takes it over.
- **A change or a removal names the ID it replaced**, so you can see what was there and put it back
  on the stamp's screen.

On a stamp with variants the item-ID is about that stamp itself. Listing a copy you have not
identified down to the variant under its cheapest variant is worked out when you list it, and is
never written onto the parent stamp.

**A variant Colnect doesn't have.** The assistant can flag a variant as **on Colnect as its parent
item** (`colnect_as_parent` on `update_stamp`) — the same box as on the variant's edit form — and
reading a stamp says `colnectAsParent` on a flagged one. While such a variant has no item-ID of its
own, listing, the Colnect market read and pricing strategies use its parent's item. A stamp with no
parent cannot be flagged.

**Moving an item-ID to the right stamp.** When an item-ID sits on the wrong stamp — typically put on
a stamp with variants when Colnect's item is really one of those variants — the assistant can move it
in one step: it is taken off the one stamp and put on the other together, so it is never left on
neither. It is moved only to a stamp with no item-ID yet (or this same one), and never replaces a
different one. If variants of the stamp it came from are flagged **on Colnect as its parent item**
and have no item-ID of their own, the assistant is told which ones: they were listed under the moved
item-ID and now find none on their parent.

**Linking many stamps to Colnect at once.** When the assistant lists your stamps it sees each one's
Colnect item-ID, and it can ask for only the stamps that have none yet, so it no longer has to open
them one by one — and for only the stamps with no variants of their own, which leaves out the parent
stamps that usually carry no item-ID. It can also hand Stamporama a batch of Colnect items — each item-ID with the
catalogue numbers Colnect prints for it, such as `Mi:PL 301, Sn:PL 250` — and get back, for each
item, which stamp it is. The matching is the same as when you match a Colnect page with the Colnect
Assistant, so it uses your Colnect catalogue mappings. Each item comes back as one of:

- **a match** — exactly one stamp, which has no item-ID yet;
- **already linked** — that stamp already has this item-ID;
- **a conflict** — the stamp has a different item-ID, several stamps fit, the stamp's number in
  another catalogue disagrees, another stamp already has this item-ID, or the batch names the same
  item or the same stamp twice;
- **a miss** — no stamp fits, or none of the numbers is in a catalogue you keep.

**Nothing is written until the assistant asks for it**: it shows you the result first, and only
then writes the matches. Conflicts and misses are never written — they are yours to settle, one stamp
at a time. Only the item-ID is recorded; no catalogue number, date or attribute is filled in, and
nothing is sent to Colnect.

On **catalogue prices** — the figures per edition, condition, certificate and format that most of
your typing goes into — it can enter a catalogue page for you, a whole set at a time. It does
exactly what the [variant price grid](variant-prices.md) does, cell by cell. It can:

- **list your catalogue editions** — each book and year, with the currency its prices are in — or
  just the editions an area's grid offers. A **read only** token can do this;
- **read the prices of an issue or of a stamp's whole tree**, every edition, condition, certificate
  and format at once or narrowed to some of them. A stamp with variants shows the lowest of its
  variants' prices, marked as worked out rather than recorded, just as the grid's locked row shows
  it with `≈`; a price you recorded on it shows as recorded. A figure the grid shows greyed on a
  format tab — the single's price times the format's multiplier — is marked the same way. A **read
  only** token can do this too;
- **record prices** in one edition, many cells in one go: a stamp — by its catalogue number or its
  short number, `st 123` — a condition, the price, and a certificate and a format where the price is
  not for a plain single. They are stored as if you had
  typed them into the grid — rounded to cents, in the edition's currency — and valuation uses them
  straight away. A price on a stamp with variants is that stamp's own, as unlocking the grid's row
  and typing one is. Where the catalogue prints **—** or **?** instead of a price, it records that
  too, as typing `-` or `?` into the grid does — and reads such cells back as *does not exist* or *not
  determinable* rather than as missing prices;
- **clear prices**, naming the cells the same way, as emptying a grid cell does. The cell then records nothing, which is not the
  same as a price of nought — and not the same as **—** or **?** either;
- **find the prices still missing** across an area (with every area under it), an issue, a checklist
  or a list of stamps — whether you have the stamps or not. By default it looks in each stamp's
  area's main catalogue, newest edition, at every condition, without a certificate, as a single; it
  can be asked about another edition, some conditions, certificates or formats instead. The answer
  is grouped by issue in catalogue order, each stamp with its numbers and the cells it lacks, so a
  whole series can be priced in one go afterwards. A cell with **—** or **?** is not missing. Neither
  is a format cell the grid already works out from the single's price, nor a stamp with variants
  whose variants all have the price. A certificate cell the grid's *Fill from None* could fill is
  still missing, and the answer says what the fill would write. A **read only** token can do this.

**Each cell is answered on its own**: written, unchanged because that figure was already there,
cleared, or refused with the reason — a stamp number it cannot place, a condition you do not have, an
amount that is not one. One wrong cell never stops the rest of the page, and a changed or cleared
price names the figure it replaced. **It works nothing out on its own**: it does not apply a format's
multiplier or a certificate's percentage when it writes, as the grid's fill buttons do — a figure it
wants recorded, it sends as a price. Clearing a price is the only thing it removes from the
catalogue: it never deletes a catalogue, a book or an edition.

On **how far each catalogue overstates** — the percentages of
[Settings → Catalogs](collections.md#how-far-a-catalogue-overstates) — it can **read** every vendor's and
catalogue's manual percentage beside the one learned from your results, with how many results that is and
whether it is used already, which a **read only** token can do too; and **set or clear the manual
percentage** of one catalogue, or of a vendor for all its catalogues without one of their own. Estimated
values follow at once. Offers you have already priced keep their price until you apply a pricing strategy
to them again.

On **checklists** — the sets of stamps you count as one complete unit — it can build and tidy them
for you: *a checklist of the watermark Y stamps of this issue*, *a checklist of all Grosik
1928–1932*, *take the reprints out of this one*. It can:

- **list your checklists**, each with the issue it belongs to — or, for one spanning issues, every
  issue its stamps come from — how many stamps it holds, which albums print it and, for an issue's
  own, whether it **follows the issue's order** — and **read a checklist's stamps in their order**. A
  **read only** token can do this much;
- **create a checklist** on an issue, or one spanning issues like the ones on the *Checklists* screen,
  and give it its [type](collections.md#standard-and-specialised-checklists) — a checklist of one
  stamp's colour variants is made *specialised*, an everyday set *standard*;
- **rename one**, set or take off its name in your other languages, and change its type;
- **add stamps** to it, at the end of its order — or, on a checklist following its issue's order, each
  at its place in that order. An issue's own checklist takes only that issue's
  stamps, as its editor on the issue offers only those; a stamp of another issue is refused, and
  belongs on a checklist spanning issues;
- **take stamps off** it. The stamps themselves stay in your catalogue and in their issue — only the
  set stops counting them;
- **set the order** its stamps read in, the one an album page prints them in: the stamps it names
  come first, in the order named, and any it leaves out follow them as they were. On an issue's own
  checklist this gives it an [order of its own](collections.md#managing-an-issues-checklists), as
  dragging its stamps does. Here, as everywhere on a checklist, a stamp can be named by its catalogue
  number or its short number, `st 123`;
- **put an issue's checklist back to following the issue's order** — *Follow the issue's order* on
  the screen. A checklist spanning issues has no issue to follow, and is refused;
- **set the order of an issue's checklists** among themselves — putting *Imperforate (A)* before
  *Perforated (B)* — as dragging them in the issue's
  [checklists editor](collections.md#managing-an-issues-checklists) does, or of the checklists
  spanning issues among themselves. The order matters: the issue's first checklist is the one its
  row's badge shows and the one a new stamp joins. The checklists it names take the places they held
  among themselves, in the order named, and every one it leaves out stays where it was — so naming
  only the standard ones leaves each specialised one in its place;
- **change many checklists in one go** — up to fifty at a time, new ones and changes to existing
  ones: names, names in your other languages, type, stamps put on and taken off, or a checklist's
  whole content at once. It first asks what the changes **would** do, without writing anything, and
  can show you; then it makes them. Each checklist is changed completely or not at all — one it cannot
  change (a stamp of another issue on an issue's own checklist, say) is left exactly as it was, with
  the reason, and the others still go through. It is also told when a stamp it put on a checklist is
  now on two checklists of the same type of one issue, and when a stamp it took off is on no checklist
  at all any more — worth a look, but nothing is refused for it;
- **delete a checklist no album prints.** One that an album prints is refused, and the assistant is
  told which albums — take it out of them first, or delete it yourself on the screen, where the
  confirmation says what it takes with it.

Taking a stamp off or setting either order is safe to repeat: a stamp that is not on the checklist, a
checklist of another issue, or a number or name it cannot place, is reported and the rest is still
done; an order that is already so changes nothing. A checklist printed in an album changes just as it
would from the screen — the printed card reports the difference, and nothing is reprinted.

The assistant sees checklists the way the app shows them by default: **only standard ones are listed
and counted** — in its list of checklists, an issue's and a stamp's checklists, the gaps it finds,
the sizes a stamp borrows and the names missing a translation — unless it asks to include the
specialised ones, which it does when you ask about them. Every checklist it reads states its type,
and one it names directly is answered whatever its type.

On **areas** — the countries, periods and territories your issues are filed under — it can set up a
new collecting field from a catalogue's table of contents, and reorganise the tree. It can:

- **read the area tree**, in the order the *Areas* screen shows it, each area with its parent, how
  many issues and stamps are filed directly under it, the catalogue settings it makes itself, and the
  ones its issues actually get once everything inherited from the areas above is taken into account.
  A **read only** token can do this much;
- **create an area** under another, or at the top level, with everything the *Add area* form has:
  its name, the title name listings use (the name itself, unless it is told otherwise) and that name
  in your other languages, its [symbol](collections.md#area-symbol), a description, whether it is grouping-only, and its catalogues — the
  catalogues its stamps are numbered in, the prefix for each and whether it
  [joins the number with no space](collections.md#prefixes-joined-to-the-number), which one leads, the catalogue volumes
  that price it and which of them gives a copy its catalogue value. Whatever it leaves out is
  inherited from the areas above;
- **correct an area** the same way — only what it is told to change changes, and renaming keeps the
  title name in step while the two are the same, as the form does. A prefix it changes keeps its
  **no space** box as it was, unless it is told to tick or untick it;
- **move an area** under another parent, or to the top level, with its sub-areas and their issues,
  as the *Parent area* field on the form does. It goes to the end of its new siblings;
- **put areas in order** among their siblings, as dragging them on the *Areas* screen does;
- **move an issue to another area**, as *Move to area* on the *Issues* list does.

The *Areas* screen's rules hold unchanged. An area cannot go under itself or under one of its own
sub-areas; an area with issues or stamps filed under it cannot become grouping-only; an area that
holds issues needs a catalogue volume giving its copies their value, set on it or above it; and an
issue cannot be filed under a grouping-only area. Each is refused, and the assistant is told why.

**A move says what it changed.** Moving an area or an issue changes what its issues inherit — the
prefix a stamp's number carries, which catalogue leads, which volume values a copy — so the
assistant is told, for every area whose issues now read differently, what they resolved to before
and after, and, for an issue, any catalogue its stamps are numbered in that the new area does not
keep. A prefix you set on an issue itself goes with the issue.

**It cannot delete an area.** That stays on the *Areas* screen.

On **translations**, it can translate your texts into the languages you list or print in — the names of your areas,
issues, checklists and stamps, and the names and abbreviations of your conditions, certificates,
formats, subtypes, colours, watermarks, papers and printing methods. Filling hundreds of them is what
an assistant is good at, and until one is filled a listing title or an album page in that language
prints the text in your collection's own language. It can:

- **list what a language is missing** — each text with its words in your own language and what it
  belongs to, such as a stamp's catalogue numbers and issue — for the whole collection, for one kind
  of text, for one area and every area under it, or for one album. For an album the list is exactly
  what its pages not yet printed would print untranslated, the texts the page editor flags. A **read
  only** token can ask this;
- **write the translations**, which are then yours like any you typed: every listing title and album
  page in that language uses them at once, and you check them where they are shown. Nothing marks
  them as written by an assistant.

**It never replaces a translation you already have unless it is told to**, and when it does, it says
which translation it replaced. A language you do not list or print in is refused, and so is your
collection's own language, whose texts are the names themselves. It does not remove a translation.
**An album card already printed stays exactly as it is**: a translation that changes what a printed
card says shows up on the album as a difference, as any other change to its text does, and deciding
what to do about it stays with you.

**And there is one thing it can answer about a stamp you do not own and have not recorded: what a
lot at auction would be worth bidding.** Tell it what the auctioneer says the lot holds — the
stamps, the grade, whether there is a certificate, whether it is a block rather than singles, how
many — and it comes back with three figures: a floor under which the lot is a bargain, a fair figure
your own recorded results support, and a walk-away past which it belongs to somebody else. If the
opening price is above the walk-away, that is the end of it, and you never had to look. It is the
same arithmetic the *Recommended* figure on your own lots screen shows, out of the same code, so the two
cannot tell you different things. Nothing is created by asking — no lot, no sale, nothing on your
watchlist — and a **read only** token can ask it.

Three things about that answer are worth knowing before you act on one:

- **Tell it the buyer's premium if you know it.** Each figure comes twice — what the lot is worth
  all-in, and the hammer price that still fits inside that once the premium is added. Without the
  premium the two are the same number, which **overstates what you can actually bid**. The answer
  says which fees it used, so you can see when none were given.
- **A figure it cannot work out is not a figure of nought.** It tells you separately when nothing
  prices a stamp at all, when there *is* a price it cannot convert into the auction's currency, and
  when the premium alone eats the whole figure. The last one is the clearest *do not bother* there
  is, and reading it as zero would be the opposite of what it means.
- **A figure from your results is brought to today's money.** Where a stamp's prices have been
  rising (or falling), each result is scaled to today by the stamp's yearly trend before the median
  is taken, exactly as on your lots screen — and the answer gives the plain median beside it with the
  trend, so the agent can tell you *fair 13.75 € (median 9.75 € · trend +14%/yr, 4 results
  2022–2025)*. A trend borrowed from the stamp's group is named as borrowed.
- **Ask about one grade at a time.** A lot that is half mint and half used cannot be answered in one
  question, and two answers do not add up — a flat lot fee is charged once, not twice.
- **A certificate with no price of its own is worked out, and said.** When the lot carries a
  certificate your catalogue has no price for, the figure comes from the price without one times
  that certificate's percentage, exactly as on the lots screen, and the answer says *derived from
  None × 120%*. A certificate without a percentage derives nothing, and the answer says that is why.

**It can also read the auctions you are already following**, which is what lets it tell a listing in
this morning's mail from one it told you about yesterday. It can list your open lots — when each
closes, what the auction stands at, what you bid, your ceiling, and whether you are leading or
outbid — and say what those lots can cost you, which are the *Committed* and *At ceiling* figures
above your lots list. And it can take a batch of Allegro links or offer numbers and tell you for each
whether you already track it, which lot it is, and how it ended if you have closed it. The figures
come out of the same code your lots screen uses, so it cannot give you a different number from the
one you would see there.

- **Reading needs only a read only token.** Listing, costing and recognising lots changes nothing.
- **Whatever it ever writes to your auctions waits for you.** Every lot or sale written through the
  agent API is marked **To review · API**, saying what was added or changed and when — except a
  refreshed current bid, which is only the assistant looking — and only you
  can clear that mark — by pressing **Confirm** on the lot, on the lots you tick, or on the whole
  sale. Editing the lot yourself does not clear it. See
  [What the assistant wrote](auctions.md#what-the-assistant-wrote--to-review--api).
- **A price is as fresh as your last check.** Bids are refreshed by hand, so each lot says when its
  price was last looked at; an old check means an old price.
- **Lots you have closed are not on the list**, but it still recognises their listings and says how
  they ended.
- **It recognises an Allegro offer number, not a house's lot number.** A listing at another auction
  house is recognised by the address saved on its lot, never by `Lot 42`, which means something
  different in every house's catalogue.

**And once you decide to bid on a listing it found, it can put the lot on your watchlist for you**,
with a writing token, instead of you typing it in. It can:

- **add the lot** — where it is listed and who sells it, its address and number, title, starting
  price, closing time, the stamps in it, its tags and a ceiling. The lot lands in the sale it belongs
  to by the same rule as **Add lot**: on Allegro the seller's open sale; on Philasearch the house's
  open sale *of that name* (*Köhler 385*), since a house's next auction is a new parcel. A sale it
  starts takes the seller's usual premium and shipping.
- **say what is in it** — each stamp with its grade, and where the listing does not say the grade,
  the grades it may be in (*MNH or MH*) or *unknown*, exactly as you can on the lot yourself. A lot
  that is not stamps can be marked so.
- **set or clear the ceiling**, with a note on how it worked it out, which you can read by hovering
  the ceiling.
- **record what the auction stands at**, with when it looked, and **correct** the lot's title,
  number, address, closing time, starting price and tags, and a sale's name, address, closing time,
  currency, premium and shipping.
- **record how it ended** — the lot closed with what it went for, or cancelled, exactly as **Close
  the lot** and **Mark as cancelled** do. It never says *won* or *lost*: that follows from the final
  price against your own bid, as it does when you close a lot yourself, so a lot reads the same
  whichever of you closed it. A lot you bid on needs its final price — if the result was never seen,
  it stays open for you; one you only watched can be closed without one. Sending a different price
  later corrects it.

A listing you already track is never added twice: it is refused, and the assistant is told which lot
has it. **It never bids**: it does not touch *my bid* — the bid you place by hand on the platform —
and it does not reopen a lot or settle one into a purchase — a won lot waits for you to settle the
parcel, as before. **Every lot and sale it writes is marked
*To review · API* until you confirm it**, apart from a refreshed current bid, which leaves the mark
as it was. A seller you have never bought from is not created by
adding a lot; the assistant adds them as a contact first, as it does for a purchase.

**In Claude, a batch of listings comes back as cards — the auction review.** When the assistant
browses Allegro or Philasearch for you, it can hand everything it found to Stamporama in one go, and
Claude shows a card in the conversation instead of paragraphs: up to three listings worth a look,
each with its photo, what it does for your goals and today's price against *Fair*, how many there
were, and what your open bids already add up to. **Open full review** shows them all under tabs —
*Worth a look*, *Watching*, *Over walk-away*, *Nothing for goals*, *All* — each with:

- **the photo**, loaded straight from Allegro or Philasearch (Stamporama fetches nothing; a photo
  that does not load shows a placeholder, and the link takes you to the listing);
- **its stamps**, as your own catalogue stamps with a thumbnail, each with what it does for your
  [collecting goals](collecting-goals.md) — *Fills gap*, *Better*, *Same tier* — and whether the
  certificate it carries answers what the goal asks for. A number that matches two of your stamps,
  or none, is shown as such rather than guessed;
- **the three figures** — bargain floor, fair and walk-away — on one scale with today's price,
  exactly as [What a lot is worth bidding](auctions.md#what-a-lot-is-worth-bidding) works them out;
- **Watch · ceiling *Fair*** — one press adds the lot to your Auctions screen, with its stamps and
  your ceiling set to the *Fair* figure, marked *To review · API* like anything the assistant
  writes. **Nothing bids.** A listing you already follow shows how it stands instead, and is never
  added twice. **Skip** only hides it from this review.

Listings that do nothing for your goals are still shown, under their own tab. In a client that does
not draw cards (Claude Code, for one) the same review comes back as a short table.

**It can tell you whether a lot in a photo is worth buying.** Put a photo of a page or a pile of stamps
in the conversation, say what the seller asks, and ask. The assistant looks at the picture itself and
describes every stamp on it; Stamporama finds each one in your catalogue and answers which your
[collecting goals](collecting-goals.md) want, which are better than yours, which to check, and how the
price compares with what you need and with the whole lot. Where two stamps of your catalogue look the same on
a photo it says so and does not choose. Nothing is saved, a **read only** token can ask it, and it does not
use your AI key. The lots you [checked in the app](ai-suggestions.md#checking-a-lot-from-photos) it can read
too, and with a writing token correct: the price, the condition, or a stamp taken for another. It cannot
start such a check, read a photo again or delete one.

**It can record what stamps fetched at other people's auctions**, with a writing token — the
realised prices it reads off Philasearch or a house's results, often a whole page at a time. They are
your [price observations](collections.md#price-observations), exactly as if you had typed them into
a stamp's Valuation dialog, and they count in the same way: an exact one from a market that anchors
the stamp's area moves its market value and the bid recommendations; anything else is kept as a
hint. It can:

- **record a page of results** in one go. Each one is answered on its own — recorded, already
  recorded, or refused with the reason — and one it cannot place stops none of the others. For each
  recorded one it is told at once whether it counts, and if not, why.
- **list what is already recorded** — for a stamp, an area, a market, a platform, a house or a span
  of days — and **correct** or **delete** one it misread.

What it will not do with them:

- **It never guesses a stamp.** A catalogue number that names several of your stamps, or none, is
  refused. One that names only a stamp with variants is recorded on that stamp, as a hint, until it
  is corrected onto the variant.
- **It never records the same lot twice.** A result with the same address, or the same lot number in
  the same auction at the same house, as one already recorded is answered *already recorded*. This
  holds in the Valuation dialog too.
- **It never makes up an auction house.** A house that is not in your Contacts is refused; the
  assistant adds it first, with the country it sells in, so its results count in the right market. A
  house you already have keeps whatever market you gave it — the assistant cannot change one.
- **It cannot change your bids, lots or purchases from here** — a price observation is a fact about
  the market, never something you did.

When it explains a bid recommendation, each result it rests on comes with the observation's id, so a
misread one can be corrected on the spot.

**Everything it writes is on a screen you already know, and is undone there.**

**Which is exactly why *read only* is the setting to start from.** A listing drafted at the wrong
price is a minute to fix, and it is still a minute you did not plan to spend — so let an assistant
look around your collection first, and hand it a writing token when you know what you want it to do.

Two things it will never do, however you ask, and they are absent rather than switched off:

- **It never publishes to a marketplace.** It can draft, price and title an offer inside
  Stamporama; putting it in front of the public stays with you. An assistant that misreads costs you
  a minute, and one that mispublishes lists a stamp at the wrong price under your name on somebody
  else's platform.
- **It never reaches a counterparty.** It can build and balance a trade; it does not send a
  proposal, share a link, agree or close a trade, answer what a partner wrote on one, or write to
  Colnect. Nor does it bid on anything: working out what a lot is worth and keeping your watchlist
  is as far as it goes, and typing a figure into an auction house's box stays with you. A partner's email address, telephone number and the notes you keep
  about them it reads only when it looks the contact up — see *your contacts* above — and it never
  changes them.

And with a **read only** token it changes nothing in your collection at all, which is the setting to
start from.

## Seeing an issue as a sheet

When the assistant has entered an issue or tidied one, ask it to **show the issue sheet**. In
Claude's apps it appears as a card in the conversation: the issue's name and numbers, a row of
pictures, how many stamps and variants it has and how many you hold, and a chip for each kind of
gap. **Open sheet** shows the whole issue full screen:

- a table of its stamps, a variant under its stamp — the picture, the catalogue numbers, the value
  and name, the price per condition from the area's main catalogue in its newest edition, and what
  you hold of it; a price not entered, and a checklist stamp you do not hold, say **missing** in
  place;
- beside it, **To fix**: stamps without a picture, prices not entered, and names without a
  translation into a language you list or print in; and each checklist with what it still misses;
- **Open in Stamporama** opens the issue in the app.

The sheet **changes nothing**. **Ask Claude to fix** puts one message in the conversation naming the
issue and each gap, and the assistant fills the prices and the translations with what it can already
do — asking you where it is not sure. Pictures are yours to add in Stamporama; the assistant only
tells you which stamps still need one. A client that draws no views gets the same facts as text.

## Suggesting what a card-scan tile could be

The assistant can help with the slowest part of taking a purchase in: working out what each piece
cut from a [card scan](purchases.md) is. It **looks at the tile** — the picture itself, handed over
reduced — **and at your stamps**, and writes on the tile the list you know from *Cannot tell? List
what it could be…*: the stamps of **your** catalogue it could be, best first. It never identifies a
piece. On the purchase screen the list is under *It could be*, and pressing one of its rows
identifies the tile exactly as if you had shortlisted it yourself; a wrong suggestion costs you
nothing but ignoring it.

What it reads well from a picture: the country, the denomination, inscriptions, the design, the main
colour, an overprint. **The perforation it need not guess**: the app measures it off the scan and hands
it over with the tile. What it does not settle: watermark, shade and plate differences, and two
perforations close to each other — those are what the app's own tools are for (the perforation gauge,
the watermark filter, *Compare with reference*), and a list that is all variants of one stamp is better answered by identifying the
piece as that stamp, *variant not yet known*.

A request that works well:

> Go through the waiting tiles of purchase 214, card 3. For each, look at the tile, find the stamps
> in my collection it could be (same country and denomination, a similar size), compare their
> pictures, and put the best three to five on the tile's list, best first.

The tools it uses: `list_scan_tiles` (a card's tiles, their size in millimetres when the scan has a
scale, and any list already on them), `get_scan_tile_image` (one tile's picture), `get_stamp_images`
(the main pictures of a few of your stamps, small, to compare with) and `add_tile_candidates` /
`remove_tile_candidates` (the list; these need a token that may write). A finished tile — identified
or discarded — takes no list.

Each tile also states its **perforation** when the scan has a scale: the value as a catalogue prints it
(`12½ x 13`, horizontal first), *comb or harrow* or *line* where the corners show it, and how far to
rely on it — read, rough, could not be read, or corrected by you. It is a rough measurement, good enough
to tell a 10 from a 13. When you have measured the piece yourself, say so, and the assistant writes your
figure on the tile with `set_tile_perforation`:

> The third tile on card 2 is comb 11½ x 11, I have just measured it.

### Measuring it first, on cards you already identified

Every tile you have identified knows its right answer: the copy it became. So before relying on the
suggestions you can measure them on your own material, with nothing written anywhere:

1. Ask the assistant to take, say, **200 identified tiles** (`list_scan_tiles` with
   `state=identified`, **without** `with_answers`), ideally from several purchases and kinds of
   stamps.
2. For each, it looks at the tile and makes the shortlist it would have suggested, **without
   looking up what the tile became**. It writes nothing on these tiles (they take no list anyway).
3. It hands all the shortlists to `check_tile_shortlists`, up to 50 at a time. The app compares each
   with what the tile became and answers, per tile, where the right stamp came and where the first
   stamp of its **variant tree** came, then totals the lists that had it in the top 1, 3 and 5.

The figure to read is the **variant tree, top 5**: how often the right stamp was among the first five
suggestions, leaving the variant to your tools. If it is high on your cards — above about eight in ten
— the suggestions are worth having on every card; where it is low (definitives of one design in many
values, for example), the per-tile answers show which kind of stamp it misses.

A prompt for the pilot:

> Run the accuracy check of tile suggestions: take 200 identified tiles from my last ten purchases,
> without reading their answers. For each, make a blind shortlist of up to five of my stamps from
> its picture, then score them all with check_tile_shortlists and tell me the totals and which
> kinds of stamp it got wrong.

The pictures cost the assistant's context: a tile is about 1,300 tokens at its default size, so a
long run is better done a card or fifty tiles at a time.

## Sending feedback about Stamporama itself

When the assistant meets an error or a missing function, it can report it to whoever runs your
installation, as you would with [Send feedback](feedback.md). These tools are there only where
[in-app feedback is turned on](feedback.md#turning-it-on), and none of them asks for a collection: a report
is about the app.

- `send_feedback` — sends a **problem**, an **idea** or a **question** in your name, up to 4,000 characters,
  with up to 5 pictures (PNG, JPEG or WebP, 6 MB together; larger ones can be sent from the app). It
  answers with the report's id and its [number](feedback.md#the-number-of-a-report), which is what you and the app call it.
- `list_my_feedback` — the reports you have sent, from the app or through the assistant, the one that changed
  last first, with the number of each, where each stands ([what the states mean](feedback.md#what-becomes-of-a-report)) and who wrote last
  about it, you or support.
  A connection that reaches only some of your collections lists all your reports too.
- `get_my_feedback` — one of them in full, with the names of its pictures, the conversation about it, and whether
  you can still write about it or reopen it.
- `comment_on_my_feedback` — answers a question about one of your reports, or adds something to it, while it is
  open.
- `reopen_my_feedback` — reopens one that is done or closed, with your reason, within 30 days.

> That tool just failed. Report it to whoever runs Stamporama, and tell me what you wrote.

> Has anybody answered my reports? Read me the questions, and I will tell you what to write back.

A **read only** connection can use them all, sending and answering included: a report goes to whoever runs Stamporama
and changes nothing in your collection. An app that asks you before a tool changes something asks before
these too.

The assistant is told to leave out the names and addresses of your buyers, sellers and other contacts, and
to say afterwards what it sent. If you want to read a report before it goes out, ask for that.

## For an administrator: feedback reports

When the account that connected the assistant is an [administrator](admin.md) of the instance, the
connector also offers tools about the instance rather than a collection. Five are about the reports sent
with [Send feedback](feedback.md), and are there only where
[in-app feedback is turned on](feedback.md#turning-it-on):

- `list_feedback` — everybody's reports, newest first, optionally only those in one status or with one
  [number](feedback.md#the-number-of-a-report), each with where
  it came from: the app, a shared page, or an assistant (`mcp`), and who wrote last about it;
- `get_feedback` — one report with everything sent with it, including a list of the pictures
  attached to it and the conversation with its sender, and, when the sender has deleted their account, from when
  the report is deleted with it;
- `get_feedback_attachment` — one of those pictures, handed to the assistant as an image so it can
  look at the screenshot (a large one reduced to 1568 pixels on its longest edge);
- `update_feedback` — set its status, the GitHub issue it became, the commit that fixes it and a note (needs a
  credential that may write);
- `comment_feedback` — write to its sender, who reads it as an answer from support. The report then waits for
  their answer, unless another status is named (needs a credential that may write).

Two more, always there for an administrator, read how the server's background jobs are doing — the figures of the *Background jobs*
section of the [administrator's panel](admin.md#background-jobs) — so the assistant can analyse
them:

- `get_job_timing` — per job, its last run, the last 24 hours' runs, average and longest duration,
  failures with the last error, and for a queue how many jobs wait, how many of them another worker
  could start now and how many are being done; how many processes share the work; and how long the
  event loop was blocked;
- `list_job_runs` — the recorded runs, newest first, narrowed by job, time (`since`, `until`),
  outcome and a minimum duration, up to 500 at a time. Runs are kept for 30 days.

Nobody else's assistant sees these tools, and they are not part of the HTTP API below.

## For a client that speaks plain HTTP

If what you have is a script rather than an MCP client, the same operations are available as an
ordinary REST API at `/api/v1`, with the same token. `GET /api/v1/openapi.json` — which also needs
the token — describes everything the instance offers, so most HTTP tooling can be pointed straight
at it.

A token made in Stamporama is for one collection, so a call does not say which. One from
[an account elsewhere](#when-you-sign-in-somewhere-else) may reach several, and then every call names one, by
the word after `/c/` in its address:

```
GET https://stamporama.example.com/api/v1/vocabulary
Authorization: Bearer …
Stamporama-Collection: polish-stamps
```

Without the header, or with a collection the token does not reach, the call is refused and the answer lists
the ones that would do.

You can make up to 3,000 calls a minute, all your tokens together. Past that a call is refused with
status `429` until the minute ends, and its `Retry-After` header says in how many seconds. Reading in pages
of 100 rows keeps a script far below it.
