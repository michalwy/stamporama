# Stamporama on a phone

Stamporama has a small set of **phone screens** for when you are away from the desk — at a stamp fair,
at a dealer's table, or handling the day's sales. They are part of the same Stamporama you use at the
desk: the same address, the same account and password, the same collection. There is nothing to
install from a store.

Every other screen stays as it is at the desk. Opening one on a phone shows the desk's screen, not a
phone version of it.

## What you need first: one HTTPS address

The phone reaches your own Stamporama server over the internet, so the server needs **one HTTPS
address that works from outside your home** — `https://stamps.example.com`, not a local
`http://192.168.…` address — and you use **that same address on the desk and on the phone**.

It has to be the same one because a sign-in belongs to an address: moving between two addresses, or
between `http` and `https`, signs you out (see [Authentication](authentication.md#staying-signed-in)).
Setting the address up is part of installing Stamporama — a reverse proxy or a tunnel in front of the
server, with the address set as `BETTER_AUTH_URL` — and Stamporama itself adds nothing for it.

## Adding the icon to your phone's home screen

On an Android phone, in Chrome:

1. Open your Stamporama address and sign in.
2. Open Chrome's menu (**⋮**) and choose **Add to home screen** — on some versions it is **Install
   app** — and confirm.

A **Stamporama** icon appears on the home screen. Tapping it opens the phone start screen in a window
of its own, without Chrome's address bar.

## The phone start screen

The icon opens straight into your collection. If you have **several collections**, it opens the one
you **last used on the phone**. The first time — or when that collection has since been deleted — it
lists your collections instead; tap the one to open. **Other collections** at the bottom of a
collection's start screen brings the list back, and the collection you pick there is the one the icon
opens next time.

The phone remembers this for your account, so it holds after signing in again and on another phone.
Working in a collection at the desk does not change where the phone starts.

The start screen lists the phone screens, one row each — **Browse by area**, **What stamp is this?** and
**Worth buying?** (both only with [AI suggestions](ai-suggestions.md) on), **Start a purchase**, **Sales
to do**, **Offers**, **Facebook posts** and **Proposals**. New ones arrive with new releases. Above them is the search for a
stamp.

## Finding a stamp

The field at the top of the start screen finds a stamp by what you have in front of you:

- a **catalog number**, in any spacing — `Mi PL 200`, `MiPL200` or just `200`;
- the stamp's **name**, or the name of its issue;
- the stamp's **own number**, as its row shows it — `#901` (or `st 901`, as in **Jump to…**).

It is the same search the desk's stamp pickers and **Find in Stamporama** use, so it finds what they
find. Type and press the search key.

Each stamp found is one row: its picture at the start, its name (or its catalog number when it has
none), its catalog numbers and its own number, where it sits — area, issue year and name — and the marks you read without
opening it:

- **3 held**, or **Not held** — the copies you hold of it. Copies filed under its variants are counted
  beside it (*2 under its variants*), so a stamp you hold only as variants does not read as missing.
- **Goal: …** — where the stamp stands in your [collecting goals](collecting-goals.md), when a goal
  covers it: *missing*, *looking for better*, *no certificate* or *fine*. See
  [What your goals say](#what-your-goals-say) below.

The picture is the one the stamp's own screen leads with — the stamp's photo, else a photo of one of
your copies of it; a stamp with neither keeps an empty frame, so the rows stay lined up. Tap
anywhere on a row, picture included, to open the stamp's phone screen. When nothing matches, the screen says so. The search
shows up to 20 stamps; when it is full, typing more narrows it.

## What stamp is this?

When you have a stamp in front of you but no number to type — at a fair, over someone's stockbook —
**What stamp is this?** finds it by a photo. It is offered once [AI suggestions](ai-suggestions.md)
are switched on with an API key in the full app.

1. **Take a photo**: the phone's back camera opens.
2. **Drag the frame onto the stamp**: move it with a finger, and pull its two round corners to fit.
   Only the part inside the frame is sent. You can add a short **hint** — *Poland, 1920s*, *only
   postage dues* — which the AI takes as what you know about the stamp.
3. Press **What stamp is this?**. The AI looks for it in your catalogue the way it reads a card-scan
   tile, which takes a few seconds; the screen follows it.

The answer is a list of at most five stamps of your catalogue, best first, each as a row like the
search's: its picture, name, catalog numbers, issue, and the AI's ✦ word (*most likely*, *possible*,
*less likely*) with its one-line reason. Beside it, what your collection says: **3 held** or **Not
held**, the **Goal** mark, the stamp's **catalogue value**, and any **offers** of it still open (*Allegro
45.00 PLN · active*). Tap a row to open the stamp's phone screen. The AI identifies nothing and writes
nothing: the list is to look at.

The read stays: a reload shows the same answer, and **Earlier** lists your last few photos to open
again. Only the latest twenty are kept, each with a small copy of the photo. The photo itself is kept
on your server only until it has been read, so a read goes on even when the app restarts meanwhile.

What is sent is what a tile read sends — the photo (scaled down), your catalogue's areas, the
catalogue rows its searches find and at most ten catalogue photos — and your hint. **Never your
prices, offers or copies**: those are added on your own server. Each read is one row of the month's AI
spend, inside the same limit.

## Worth buying?

Somebody offers you a page, a stockcard or a small pile of stamps and names a price. **Worth buying?**
tells you which of the stamps you look for and whether the price is right. It is offered once
[AI suggestions](ai-suggestions.md#checking-a-lot-from-photos) are switched on with an API key in the
full app; that page says what is sent, which model reads and what it costs.

1. **Take a photo**, or **Choose photos** you already have, several at once. One page or card to a photo,
   close and sharp, reads best. A lot takes up to eight photos: **Another photo** and **+** add more at any
   time, and they all count towards one answer.
2. While a photo is being read, about half a minute for a page of twenty stamps, type what **the seller
   asks**. You can also put the phone away: the reading goes on.
3. Look at the answer.

On the photo every stamp has a number, and what matters has a coloured frame. Tap a stamp to go to its row,
or the picture in a row to see where on the photo it is. Below stand the four counts and the stamps
themselves, the needed ones first:

- **Wanted** — one of your [collecting goals](collecting-goals.md) misses it;
- **Better than yours** — you have it, in a worse grade than this one seems to be;
- **Check before you decide** — a photo cannot settle it, and the row says why: *May be Mi 253 or Mi 300*;
- **Not needed** — folded away by reason: you already have it, no goal asks for it, a second copy in this
  lot.

Each row names the stamp, says what your goal makes of it and what it is worth to you, and has a **Colnect**
button that opens the stamp there, so you can make sure it is that stamp. Where it may be one of two, there
is a button for each.

**The price** is held against two figures: what the stamps you need are worth, and what the whole lot is
worth. The line below says what that comes to: worth it for your collection alone, only if you use or sell
the rest, above what it is worth but within what you let yourself pay, or too dear. Stamps without a value
in your catalogue are not in the figures, and it says how many there are.

**What you can put right.** Everything is worked out again at once.

- **As seen** judges each stamp by its postmark. If the seller says that they are all never hinged, or you
  see that they are not, choose the condition beside it, and the whole lot is judged in that one.
- **Change** on a row: pick one of the other stamps it may be, find another one by number or name, say that
  it is not in your catalogue, or leave it out of the lot.
- The same stamp on two photos counts once, and its row says so. If they are two, press **Two stamps**.

**I am buying it** opens [Start a purchase](#starting-a-purchase) with the price, the recognised stamps and
the photos filled in; add the seller and save. The photos then belong to the purchase.

The first page lists your **Earlier** checks, those made
[at the desk](ai-suggestions.md#checking-a-lot-at-the-desk) too. The latest twenty are kept with their photos; **Delete this
check** at the end of one removes it at once. A lot you bought keeps its photos with the purchase.

## Starting a purchase

**Start a purchase** records something you have just bought — at a fair, at a club meeting — while it
is still in your bag. You finish it at the desk, as any other purchase.

- **Bought from** — the seller. As you type, the phone suggests your sellers; a name that is not one
  of your contacts yet is saved as a new seller.
- **Amount paid** and its **currency** — the currency starts at your collection's base currency.
- **Date** — today unless you change it; it cannot be after today.
- **What it was** — optional: *Stockbook Poland 1950s*, *Box of covers*.
- **Stamps bought** — optional. Find a stamp with the same search as the start screen, and tap it to
  add it; each row says whether you hold it and where it stands in your
  collecting goals, so you can see a gap filled before you pay. **×** takes one off again.
- **Photos** — optional. **Take a photo** opens the phone's camera; take a picture of what you bought
  as a whole — the stockbook, the set, the box — so you can tell this purchase from the others when
  it reaches the desk. Each photo is uploaded as soon as it is taken, and **×** takes one off before
  you save. Take as many as you like.

**Start the purchase** saves it and shows it back: the seller, the number and date, what was paid,
what it was, its photos and the stamps you noted, with the mark *Started on the phone — to complete*.
**Take another photo** there adds one more to the purchase straight away, and a tap on a photo opens it
at full size. **Start another purchase** goes straight to a new one; **Full app** opens it at the desk,
where photos are also removed.

Photos of single stamps are still taken at the desk, during intake. The phone makes no copies and splits no costs. What it saves is an ordinary purchase marked
*Arrived*, with one open lot at the amount paid, named by what it was — at the desk you take the stamps
in, split the lot or add more, and close it as usual. See
[Purchases started on the phone](purchases.md#purchases-started-on-the-phone).

## Sales to do

**Sales to do** lists the sales waiting for their next step, in the same three groups as the
Dashboard's Sales section — **Awaiting payment**, **To pack** and **To send** — the one that has
waited longest in its group first. Each row shows the sale's number, the buyer, the platform and what
the buyer pays.

Each row has one button that moves the sale a step on — **Mark paid**, **Mark packed** or **Mark
sent**. The sale then shows on the desk exactly as if you had moved it there, status history
included. On the way, the phone asks what the desk would ask:

- **Mark packed** (and **Mark sent**) on a sale whose copies are not all marked as packed asks what to
  do: mark them all packed and move on, move on and leave them, or do nothing.
- **Mark sent** on a sale with no tracking number yet asks for the **carrier** — the one its shipping
  service suggests comes pre-selected — and the **tracking number**. **Skip** marks it sent without a
  number; you can add one on the sale at the desk later.

Each row keeps pictures with the sale — the packed parcel, what went into it, the posting receipt.
**Take photo** opens the back camera, and the picture you take goes straight to the sale; tap it again
for the next one. **From gallery** picks pictures already on the phone, several at once. Each goes up
to the sale as soon as it is taken or picked and shows on the row as a thumbnail, which opens full
size when tapped. They are the sale's
[attachments](sales.md#attachments) on the desk, where they can also be removed. Add the posting
receipt before **Mark sent**: a sent sale leaves this list.

**Mark paid** asks nothing on the phone: the total the buyer paid, which the desk offers to record at
that moment, is entered at the desk. Everything else on a sale — its lines, amounts, shipping,
corrections to its status and removing its photos — stays at the desk; **Full app** opens the Sales list.

## Offers

**Offers** on the start screen lists your offers, newest first. Two selects at the top narrow it:

- **Platform** — one platform, or all of them.
- **State** — one state, or **Not closed**, which is every offer that is neither sold nor withdrawn,
  as the desk's offers list shows by default.

Each row shows the offer's title, its number, platform, state and price. Tap it to open the offer.

The offer screen shows its picture, title, price, platform and state. The picture is the first
listing image — what a buyer sees first; until those images are generated, it is the photo of the
first copy in the offer that has one.

Below are the moves you can make on the phone, each only where the desk would allow it:

- **Sell…** an active, paused or pending offer that still has something to sell — at a fair, or on a
  Facebook quick buy, the moment it is agreed. Enter the **buyer** — pick one of your contacts as you
  type, or type a new name, which becomes a new contact; leave it blank for a buyer you do not know —
  and the **price**, which starts at the offer's own. On a Facebook offer the buyer is named by their
  Facebook profile, as at the desk: their name as the profile shows it and, optionally, the link, and
  the form says whether that is someone you already know. **Record sale** records a new sale dated
  today on the offer's platform, exactly as the desk's **Sell** → **Create new sale** would, and
  takes you to **Sales to do**, where it waits for payment.

  An offer of several identical sets (a quantity of 3, say) is sold **one set at a time**. When others
  are left, the sale says *Set not chosen*: which copy goes is chosen at the desk, when packing, from
  the sale. The offer is sold once its last set is.

  Everything else about the sale — buyer handling, commission, shipping, adding it to a sale already
  open — is done at the desk, on the sale itself.
- **Pause** an active offer, and **Resume** a paused one.
- **Withdraw…** any offer that is not sold or withdrawn. It asks first, with the desk's own warning:
  withdrawn is final. A lot of a Facebook post still waiting for approval takes the whole post back
  with it, as at the desk.

These change the offer in Stamporama only — pausing or ending the listing on the platform itself is
done there, as from the desk. Preparing, publishing and editing an offer stay at the desk — except
publishing a Facebook post, which its post's screen does (see [Publishing a post](#publishing-a-post)):
**Full app** opens the same offer there.

### A Facebook group auction

While a Facebook group auction is up, its offer screen has a **Bidding** part above the moves, as the
offer's Facebook card has at the desk. It says when the auction closes, and the highest bid you have
recorded with when you recorded it — *recorded 3 hours ago* — or that none is recorded yet. Type the
highest bid you see under the post and tap **Record bid**: it is the same as recording it at the
desk, which shows it exactly as if you had typed it there.

Once the closing time has passed, the part says the auction has closed and the button reads **Record
winning bid** — type the winning figure if it is not the last one you recorded. Then close the
auction from the same screen:

- **Sell…** to the winner, named by their Facebook profile. The price starts at the bid you
  recorded.
- **Withdraw…** when nobody bid.

See [Facebook](facebook.md#when-an-auction-ends) for what each of these does.

## Facebook posts

**Facebook posts** on the start screen lists your Facebook posts, newest first — of several lots and
of one, since every Facebook offer is in a post. By default it shows the posts that are not over; the
select at the top shows one stage instead, or **Every post**.

Each row shows the post's number and title, its stage — *Being prepared*, *Ready to post*, *Waiting
for approval*, *Up in the group* or *Over* — how many lots it has, and its group. While a post is up,
the row also says when its auctions close — one time, or the earliest and the latest where they end
apart.

Tap a post to open it. Its screen shows the post's title, group and stage, when it closes, and every
lot in lot order: its number, its picture — the photo it goes into the post with, the one the desk's
post screen shows — its title, its state and its price. An auction's price is its starting price
until you record a bid, then the bid; a quick buy's is its price. If a proposal was made from the
post, the screen names it and links to it.

While a post is up, each auction lot still bidding has a **Record bid** field under its row, with
when you last recorded its bid — *Bid recorded 5 minutes ago* — or that none is recorded yet. Type the
highest bid you see under that lot and tap **Record bid**: it is the same as recording it on the lot's
own screen or at the desk. Each lot saves on its own, so you can type the next lot's bid while the
last one is being recorded. Once a lot has closed the button reads **Record winning bid**. Sold and
withdrawn lots and quick buys have no field.

Tap a lot to open its offer screen, where you can also record its bid and sell or withdraw it, as for
[a Facebook group auction](#a-facebook-group-auction). **Full app** opens the same post at the desk.

### Making a proposal of a post

Before a post goes up you can offer it to a regular buyer first, as a proposal made from the post — the
same as **Make a proposal…** at the desk. While a post is not yet up and has lots, its screen has
**Make a proposal…** under the title:

1. Tap **Make a proposal…** and, under **For**, start typing the contact's name and pick them. A name
   you type without picking is an existing contact of that name, or a new contact.
2. Tap **Make proposal**. The proposal has the post's own lots, with their numbers, and the phone opens
   its screen, where you can [share it with the buyer](#proposals) straight away.

The post's screen then links to the proposal instead. Once that proposal is sold or declined, the post
can be made into a new one.

### Closing a post

When a post's auctions end, sell each winner's lots and withdraw the rest from the post's screen, as
with the ticks on the desk's post screen. While a post is up, every lot still up has a tick beside it.

1. Tick the lots one buyer won. A bar at the bottom says how many are ticked and what they come to.
2. Tap **Sell…**. Each ticked lot is listed with the price it sells at — its last recorded bid, so
   record the winning bids first. A lot with no bid recorded is marked so, and would sell at 0.00.
3. Type the buyer's name as their Facebook profile shows it and, if you have it, their profile link —
   the phone says whether it found them or will create a new buyer, as **Sell…** on an offer does.
4. Under **Into**, keep **A new sale**, dated today, or pick one of the buyer's open sales on Facebook
   to add the lots to.
5. Tap **Record sale**. The lots go into the sale, each at its own price, and the screen stays on the
   post with them shown sold, ready for the next winner. The new sale waits in **Sales to do**.

To withdraw the lots nobody won, tick them and tap **Withdraw…**; the phone asks first, in the desk's
words, then takes them out. Lots without a bid are never withdrawn by themselves — tick them. A post
waiting for the group's approval or not yet up has no ticks: that is done at the desk.

### Publishing a post

A post that is **Ready to post** can be put up from the phone, where the Facebook app is. Its screen
has a **Publish** part above the lots:

1. **Copy text** puts the post's text on the clipboard — exactly what the desk's **Copy** gives,
   formatted for Facebook's editor. Paste it into a new post in the group.
2. **Share photos** hands every photo of the post to the phone's share menu, in lot order — pick the
   Facebook app there. **Save photos** saves them instead, one by one in lot order, into the phone's
   downloads, which the gallery shows; each file is named `lot-01-…`, as in the desk's ZIP. They are
   separate pictures, not a ZIP, because the Facebook app takes pictures. If the phone asks whether
   the site may download several files, allow it. While a lot's photos are still being made, both
   buttons wait and say which lots — the screen checks again by itself.
3. In a post laid out in **captions**, each lot has **Copy caption of lot N** under it: paste it under
   that lot's photo.
4. Once the post is up, copy its link in the Facebook app, paste it into the field and tap
   **Published**. Every lot goes up, the same as **Publish…** at the desk. If the group approves posts
   first, tick **Waiting for approval** and paste the pending post's link — a link with
   `pending_posts` in it ticks it for you — and tap **Submitted for approval**.

If a proposal made from the post is still open, the phone asks first, as the desk does.

A post **waiting for approval** shows **Approved** and **Rejected — back to Ready** instead. Once the
group approves it, give the final link (it starts from the pending one) and tap **Approved**; for an
auction the phone asks when it closes, as the desk's **Approve** does — **Proposed** counts the
group's auction length from today, **As posted** is the time the post was written with. **Rejected —
back to Ready** clears the pending link and takes the lots back to Ready, ready to post again.

## Proposals

**Proposals** on the start screen lists your proposals, newest first: each one's number, the contact
it is for, its state, how many lots it has and its total. It shows the **open** ones — Preparing and
Sent — and the select at the top switches to **Every proposal**, the sold and declined ones included.
Once the buyer has ticked lots on the live link, the proposal's row says so — *Buyer picked 2 lots ·
3 minutes ago*, timed from their last change — as the desk's list does. The phone sends no
notification: the list is where you see the picks come in.

Tap a proposal to open it. Its screen shows the contact, the state and the total, the same *Buyer
picked …* line when the buyer has ticked lots, and every lot with its number, picture, title, price
and state — and *Picked by the buyer* on a lot the buyer ticked on the live link (*Picked, no longer
available* on one sold or withdrawn since). A proposal made from a Facebook post names the post. Tap a
lot to open its offer.

While the proposal is open, **For the buyer** sends it from the phone:

- **Language** — the language the message and the live link are in. It starts in the contact's
  language and, as at the desk, a choice is saved on the contact, so their next proposal opens in it.
- The message, as the buyer will read it.
- **Share** opens your phone's own share menu with the message and the live link in one text: pick
  Messenger, WhatsApp, e-mail or anything else the phone offers. Once the share has gone through, a
  Preparing proposal is marked **Sent** — on the desk too. A Sent proposal can be shared again, and
  stays Sent.
- **Copy message** and **Copy link** put the same message and link on the clipboard, for an app the
  share menu does not list. Copying does not mark the proposal sent — as at the desk — so **Mark
  sent** is below them, for when the buyer has it.

A proposal with no live link yet gets one the first time you share it or copy its link. If your
Direct platform has no message template in the chosen language, there is no message and **Share**
sends the link alone; the template is written at the desk, in Settings → Direct.

### When the buyer answers

Under **The buyer answered**, the proposal's screen closes it the way the desk does — each move only
in the state the desk allows it:

- **Convert to sale…** (while the proposal is open and has a lot still open) asks right on the
  screen: tick the lots the buyer took — the lots they picked on the live link start ticked — and
  change a lot's price if the buyer haggled. Under **Into**, choose a new sale to the contact, dated
  today, or one of their sales not yet sent; a sale in another currency than the lots cannot be
  chosen, and says why. **Sell the lot** (or **Sell 2 lots**, …) sells the ticked lots and withdraws the others, as at the desk, and
  the proposal closes as Sold. The phone then opens **Sales to do**, where the new sale waits for
  payment. A proposal made from a Facebook post withdraws nothing — the lots not taken stay in the
  post — and its new sale is in the post's group.
- **Reopen** (a Sent proposal) takes it back to Preparing, to change its lots or prices at the desk
  and send it again.
- **Decline…** asks first, then closes the proposal as declined and withdraws its open lots. A
  proposal made from a post withdraws nothing.

Swapping a lot's copy for a twin listed nowhere, making a proposal — other than
[one made from a post](#making-a-proposal-of-a-post) — adding or taking out lots, changing their prices,
the printable document and the lots' photos stay at the desk: **Full app** opens the same proposal there.

## Browse by area

**Browse by area** finds a stamp when you do not know its catalogue number, by where and when it was
issued: area, then year, then issue, then the stamp.

1. The first screen lists your top-level areas, each with how many issues are filed under it, its
   sub-areas included.
2. Tapping an area shows its **sub-areas**, which go further down the tree the same way, and the
   **years** of the issues filed in that area itself, oldest first; issues with no year are under
   **No year** at the end.
3. Tapping a year lists that year's issues in the area, with how many stamps each has.
4. Tapping an issue lists its stamps in the issue's own order, each variant drawn under the stamp it
   varies. Each stamp shows its picture at the start of the row — the same one as in the search,
   above — its catalogue numbers, its name (or its denomination and colour), and at a
   glance **how many copies you hold** — or *Not held*. Copies held under its variants are counted beside it.
   A stamp one of your collecting goals covers also carries the **Goal: …** mark, as in the search.
5. Tapping a stamp opens its phone screen (below).

A level with nothing in it says so plainly — an area with no sub-areas and no issues, a year with no
issues, an issue with no stamps. Browsing only reads; areas, issues and stamps are set up at the desk.
**Full app** opens the desk's area tree, the Issues list narrowed to the area (and year), or the issue
itself.

## A stamp on the phone

Each stamp has a phone screen that answers, on one screen read top to bottom, what you want to know
with the stamp in your hand:

- **The picture** — the stamp's own photos, the first at the screen's width. A stamp with no photo of
  its own shows the photos of your copies of it, and says so; with neither, it says *No picture*.
  Tap a photo to see it at full size.
- **Copies** — how many you hold, then each copy: its condition and certificate (and the format, for
  a pair or a block), where it is kept, and whether it is in the collection, for sale or for trade.
  Copies held under the stamp's variants, and copies that might be this stamp, are counted on their
  own lines, as on the desk.
- **Goals** — what your collecting goals say about the stamp, when a goal covers it; see
  [What your goals say](#what-your-goals-say) below.
- **Market value** — what the market paid, per condition and certificate: the median of the auction
  results recorded for this stamp, with how many there are and how far to trust the figure. It is
  the figure the desk's Valuation window shows.
- **Catalogue value** — the stamp's catalogue price as the stamp's page shows it, and the
  cross-catalogue average per condition and certificate, in your collection's currency.

Every part that has nothing to show says so — *No copies held*, *No market
value* — so an empty answer is never a gap. The screen only reads: nothing on it changes anything.
**The stamp's full page**, at the bottom, and **Full app** at the top open the stamp's page on the
desk.

[Finding a stamp](#finding-a-stamp) on the start screen opens this screen, and so will browsing by
area, year and issue.

### What your goals say

At a dealer's table the question is whether to take the stamp. When one of your
[collecting goals](collecting-goals.md) covers it, the phone answers from the goal — the same
answer the goal mark gives on the desk.

On a row — a stamp found by the search, a stamp of a browsed issue — the mark says it in a word:

- **Goal: missing** — the goal has no copy of this stamp yet.
- **Goal: looking for better** — you hold a copy, in a condition below the goal's *good enough*
  line.
- **Goal: no certificate** — you hold a copy worth enough that the goal asks for a certificate, and
  it has none that counts.
- **Goal: fine** — the goal is content with the copy you hold.

A stamp in several goals reads **2 goals: …** with the answer furthest from *fine*; the stamp's
screen has each goal's own.

On the stamp's screen, the **Goals** part has one entry per goal:

- the answer in full — *Missing*, *Held, looking for better*, *Held without the required
  certificate* or *Fine*;
- the copy the goal counts and its condition, and whether you marked it **Keep this one**;
- **Better would be** — the conditions that would improve on the copy you hold — or, for a missing
  stamp, **Looking for** — the conditions the goal is content with;
- **Certificate before buying**, when the goal has certificate thresholds: for each condition the
  stamp has a catalogue price in, what the goal asks for at that value — *MNH, 1,400 PLN — from
  1,000 PLN: Photo certificate*. Conditions priced under the lowest threshold are listed together
  as needing none. A stamp with no catalogue price says the rule cannot be checked, and states the
  thresholds so you can judge at the table.

The values are the catalogue value of a single in that condition, without a certificate, in your
collection's currency — the figure the goal itself compares with. A figure taken from an older
edition of the catalogue, because the newest one has none yet, says so: *1,400 PLN (2026 edition)*.
A paused goal says nothing. With
no goal covering the stamp, none of this is shown. Goals are set up at the desk
(**Goals** in the full app).

## Between the phone and the full app

There is no automatic switch by device — you choose:

- **Full app**, at the top of every phone screen, opens the desk's screen for the same thing (or the
  collection's start, when there is no direct match).
- **Phone screens**, at the bottom of the sidebar on every desk screen, opens the phone start screen.

## Staying signed in

The phone stays signed in exactly as the desk does: until you sign out, or until 400 days pass
without opening Stamporama at all. The home-screen icon shares its sign-in with Chrome on the same
phone, so signing in once in either is enough. If the phone is signed out, the icon shows the sign-in
screen, and signing in takes you back to the phone start screen.

## No connection

The phone screens always work **online**, against your server. Without a connection a phone screen
cannot load, and Chrome says so; nothing is kept on the phone to work from offline.
