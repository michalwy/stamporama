# Action items

**Action items** is the small bell at the top of the sidebar, beside the collection's name. It carries
a count of everything currently waiting on a decision, and opens a panel listing what — grouped by
kind, with every row linking to the thing it is about.

It reports nothing new. Each group is a state the app already tracks on one of its own screens; the
point of the panel is that you do not have to visit four screens to find out whether any of them
wants something. Nothing is decided here either: a row is a doorway, and every one of them lands on
the screen where the decision belongs, with the record in front of you.

The badge appears only when something is waiting. With nothing outstanding the bell is quiet and the
panel says so.

For **all** the work waiting rather than only what needs attention now, open the
[Dashboard](dashboard.md). Where one of its groups means the same as a group here, both read the same
list.

## Priority: what the colours mean

Groups are graded by **what is at stake**, not by what they are about, and the panel reads worst
first. The bell itself takes the colour of the worst thing waiting — never of the count, so three
ended lots never look more urgent than one copy sold twice.

- **Red — a double sale is possible right now.** The same piece of stock is committed in two places.
  It costs money and a rating, and only you can undo it.
- **Amber — a deadline set by someone else that you can still meet.** Nothing is broken; something
  will be missed if it is left.
- **Blue — bookkeeping that will never fix itself.** Nothing is at risk, but nothing is going to
  remind you again either.

This is the same rule the lot list already follows — colour means *act now*, which is why an ended
lot there is greyed out rather than reddened.

## What it reports

**Closing soon** — amber. [Auction lots](auctions.md) still open that close within the next 24 hours.
The row names the lot and its seller and says how long is left; opening it goes to the lot's sale
with that lot marked, which is where you refresh the bid.

**Waiting to be closed** — blue. Lots still open whose closing time has passed with no result
recorded. This is the one thing on the list that never fixes itself: the lot list deliberately mutes
an ended lot rather than raising an alarm about it, so this is how you find the ones still to be
closed. Closing the lot — confirming what it went for — removes it from the list.

**Winning the same stamp twice** — amber. Two lots you are **winning** hold the same stamp at the
same condition and format, so you are on course to buy it twice. Only lots you are leading on, and
lots that closed with you ahead of the field, are compared — one you have been outbid on costs you
nothing. Bidding on the same stamp deliberately is fine, so this is a warning and not an error:
it goes away when one of the two is no longer yours to win, or when you correct what a lot is
described as holding. Clicking through lands on the lot list's **Duplicate** chip.

**Listing a copy sold elsewhere** — red. An active (or pending) [offer](offers.md) holding a copy that has already
sold through a different listing. The copy is gone, so the listing is stale on its platform: remove
the dead set or withdraw the listing.

**Preparing an offer with a copy sold elsewhere** — amber. An offer still in *Preparing* or *Ready*
holding a copy that has already sold through a different offer. Nothing of it is posted, so nothing
can be sold twice — it is amber, not red — but it cannot be marked ready or published until the dead
set is removed ([before it is posted](offers.md#before-it-is-posted)). A *Pending* offer is not here:
it may go up at any moment, so it is in the red group above.

**Conflicting with a live auction** — red. An active offer holding a copy that another of your active
listings currently has *in active bidding*. Two of your own listings are competing for one piece of
stock, and the auction is the one that cannot be taken back.

**Sold on Allegro, no sale recorded** — amber. A listing a connected platform has already sold, with
no [sale](sales.md) on the books here yet. The row names the order and says whether Allegro reports
it **paid** or **not paid**, and ages from when it was bought; longest-waiting first, because
nothing else will bring an old one up again. Recording the sale — from the *Sold on Allegro*
worklist, which is where it can be done in one step — is what clears it. The listing itself stays
**Active** until then: recording the sale is what makes an offer sold, and the sync never moves a
listing's state on its own.

**Conflicting with a sale on Allegro** — red. The other half of the same fact: another of your active
listings holds a copy that has just been sold on a connected platform. That stock is committed, the
second listing is still up, and a marketplace taking an order for it is the double sale this is
warning about.

**Sold — listing still up** — red. An offer that sold here through a sale on **another** platform —
a Colnect listing a Facebook buyer took, added from the sale's **Add sold offers** — whose listing is
still up on its own platform, where nothing ended it. A buyer there can still take what has gone, so
it is red. The row says which platform to close it on and ages from when it sold; oldest first. It
leaves only when you end the listing there and press **Listing closed** on the offer's screen
([Sold through a sale on another platform](offers.md#sold-through-a-sale-on-another-platform)).
Clicking through lands on the offers list's **Needs action** filter.

**Bidding started on Allegro** — blue. An auction of yours that Stamporama itself marked **in active
bidding**, because Allegro reported a bidder ([how that works](allegro.md#bids-on-your-auctions)).
Nothing here is wrong — somebody bidding is the listing working — so it is blue: this is the app
telling you what it did on your behalf, and what the marketplace said when it did. What *is* urgent
about it, the same copies sitting in another live listing, is the red group above.

It is a **notice, not a running tally**: the row is there until you have seen it, and **opening the
offer is how you see it**. Twenty auctions being bid on all week are not twenty rows all week — each
one is announced once. Clicking through therefore does two things at once: it takes you to the offer
and clears the row. The list of everything currently under the hammer, read or unread, is the offers
list's **In bidding** filter, which is where the group's own link goes.

**Auction ended with a bid** — amber. An [auction of yours](offers.md#ended-auctions--waiting-on-you)
whose closing time has passed with a bid on it, and which nothing has resolved. It is the mirror
image of *Waiting to be closed* above: that one is a lot somebody else was selling, this one is a
listing of yours somebody has bought. Record the sale, or mark the listing unsold and relist it; it
is amber rather than blue because until then those copies are still sitting in every other listing
they are in, where they can sell a second time. Longest-closed first, and clicking through lands on
the offers list's **Ended auctions** chip. An auction that ended with nobody bidding is never here —
which is also why a marketplace that relists unsold auctions by itself cannot fill this list up.

**Changed since listed** — amber, and this one does **not** go away on its own either. A listing of
yours that is up on the platform — Active or Paused — whose contents, stated price or text have
changed since it went there, with nothing pushed back to the marketplace. It is the same kind of
problem as *Listing a copy sold elsewhere* above, one grade milder: that one is a listing selling
something that has gone, this is a listing selling something that has changed. No marketplace tells
Stamporama its entry is stale, so if this row does not mention it, nothing will. Oldest divergence
first — the longest-wrong listing is the one that has been costing the longest — and the row ages
from when it started diverging, not from the last thing you touched. Clicking through lands on the
offers list narrowed to exactly these. Full rules in
[Listings that no longer match](offers.md#listings-that-no-longer-match).

**Bid withdrawn, still marked in bidding** — amber, and this one does **not** go away on its own. The
offer is still marked in active bidding while Allegro now reports nobody bidding on it — a bid was
cancelled. That matters because the marker is holding those copies out of every other listing for a
bid that no longer exists. Stamporama never clears the marker by itself, so this waits for you:
open the offer and either leave it (the auction may yet be bid on again) or **Clear active
bidding**.

**Email not delivered** — amber. A message the instance tried to [email](email.md) you — a reminder,
say — that still had not gone through after an hour of retries. The row names the message and gives
the mail provider's reason. A message that got through on a later attempt never appears here.
Opening **Settings → Email**, where every undelivered message is listed, clears it.

**Question about your feedback** — amber. Whoever runs your installation has asked you something about a
[report you sent](feedback.md#my-feedback), and it waits for your answer. The row opens the report. It is about you
and not about this collection, so it is on the bell of each of your collections; answering it clears it from all.

**Card scan could not be prepared** — amber. A card scan whose bytes all arrived but which the app
could not turn into a card — the row says why. It waits for you on the order's **Card scans**
section, where **Try again** prepares it once more from what was already uploaded and **Discard**
throws it away. Left alone, it is cleaned up after a while like any upload that never finished
([how scans are prepared](purchases.md#while-the-scan-is-uploading)).

**Card scan looks like one already uploaded** — amber. A front scan held because it looks like a
scan already in the collection, on this order or another. It waits for you on the order's **Card
scans** section, which names where the other one went: **Upload anyway** makes it a card after all,
**Discard** throws it away. Left alone, it is cleaned up after a while like a scan that could not be
prepared.

**Sales recorded by an agent, to review** — blue. A sale your [AI assistant](agent-api.md) recorded,
or added a line to, that you have not confirmed yet. Nothing is at risk — the sale counts and moves
through its statuses like any other — but an assistant can match the wrong buyer or read a price
wrong, and nothing else points at what it wrote. The row names the buyer, the sale's number and the
last thing the assistant did; it stays until you press **Confirm** on the sale — editing the sale
does not take it off. Clicking through lands on the Sales list narrowed to exactly these
([What the assistant recorded](sales.md#what-the-assistant-recorded--to-review--api)).

A card scan that has been prepared and is **ready to cut** does not appear here. Scans go up many at
a time, and the order's **Card scans** section already shows each one waiting with **Review the
front cut** (or the back).

The three red collision groups, *Sold — listing still up*, *Preparing an offer with a copy sold elsewhere* and *Changed since listed* are
the same **needs action** flag the offers list shows, split by *why* it fired, because each asks for
something different: a sold copy has to come out of the listing, a copy under the hammer is waiting
on someone else's clock, one sold on a marketplace is waiting on you to record it before the listing
beside it takes an order too, an offer being prepared has to lose the copy before it goes up, and a
changed listing is waiting to be re-posted, and a sold offer's listing still up is waiting to be
ended. The offers list's **Needs action** filter holds all six — it is one question, "which of my
offers is wrong?", so it is one chip. Each group's own link narrows to just its own rows, but for
*Sold — listing still up*, which opens the whole **Needs action** list.

## Reading the panel

Groups are listed most severe first, each headed in its own colour with a rule down its left edge.
A group shows the few most pressing rows and, when there are more, a **N more →** link to the screen
filtered to exactly that group's set — the same rows, in the same order, with everything the screen
shows about them. A group with nothing in it is not drawn at all.

**A group with more than five things in it is folded up** into a single line: its name, its count and
a **See all →** to its own screen. Some of these lists are long-lived by design — an Allegro order is
not recorded until the buyer has paid, and an ended auction is waiting on the same money — so left
listed in full they sat in the panel for days and pushed everything else out of sight. Past a handful
of rows the list has stopped telling you what to do and started telling you *how much* there is,
which is one line's worth. Click the folded line to open it where it is and see the top rows as
usual; it folds back up the next time you open the panel. The count on the bell is unchanged — a
folded group is still counted in full, and still coloured by what it is worth.

The count on the bell is the number of rows underneath it. A listing flagged for both reasons is
listed twice, because it carries two problems that need two different answers.

The count and the list update **as soon as you act**: record a lot's outcome, withdraw a listing or
remove a sold set and the group empties immediately, wherever on the app you did it. On top of that
the panel re-reads itself every few minutes and whenever you come back to the tab, so a lot that
moves into its closing day appears without a reload.
