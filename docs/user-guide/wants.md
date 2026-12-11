# Want list

The **want list** records what you are *looking for*: stamps you do not own yet, and
stamps you own but want in better shape. Open it from **Want list** in the **Intake**
section of the sidebar.

It is deliberately separate from the disposition flags on a copy (**in collection**,
**for sale**, **for trade**). Those describe copies you actually hold; a want has no copy
behind it, which is exactly why it needs a record of its own.

## A want says what would satisfy it

The important part of a want is not "this stamp" — it is **what you would accept**. Each
want has three axes, and each one holds a *set* of acceptable values:

| Axis | Ticking nothing means | Example |
| --- | --- | --- |
| **Acceptable conditions** | any condition will do | tick MNG, MH and MNH for "any mint" |
| **Acceptable certificate** | certificate does not matter | tick *No certificate* for "only without one" |
| **Acceptable format** | any format will do | tick *Single* for "no blocks" |

Two things to note:

- **Nothing ticked means "anything"**, not "nothing". The form says so under each axis.
- On the certificate and format axes, **"none" is a value you can tick**. *No certificate*
  and *Single* are real answers, and they are different from leaving the axis empty.

There is deliberately no "at least this good" option. Your condition dictionary is your
own, and its order is a display order — nothing in it says that MNH is better than used,
or where CTO sits. A list of acceptable values needs no such ordering to be correct.

## Upgrades need no separate feature

Say you own a used copy and now want a mint one. Set the want's acceptable conditions to
your mint conditions. The used copy you hold does not match, so the want stays open, and
the row shows a **held** badge so you can see the copy is there. Nothing else is needed —
there is no separate "upgrade" concept to keep track of.

## What you already have of it

The panel behind the crosshair chip — on every catalogue, copy and auction list — shows
what the collection has of the wanted stamp, **split by where it is**:

- **held** — sorted and in the collection, drawn plainly: having it is the expected case;
- **to sort** — arrived, still in the parcel you are working through;
- **in transit** — on its way;
- **ordered** — paid for, not yet moving.

Each is tinted differently, so a glance separates what you have from what is merely coming.

A piece carrying **several** stamps is counted for none of them, here as everywhere else: it
is not a copy of any one of its stamps. See
[covers and other pieces carrying several stamps](inventory.md#covers-fragments-and-other-pieces-carrying-several-stamps).

On a copy's own row — in the Copies list or on a purchase order — the figures leave **that
copy out**. It is the one you are looking at, and a count meant to say "something else is
already coming" must not be satisfied by the thing in front of you.

The split exists for one case in particular. A want stays open until *you* close it, which
is right — you do not have the stamp yet. But with a single figure, a copy you have already
bought and are waiting for looked exactly like no copy at all, so the same stamp at the next
auction read as an untouched gap and the want quietly urged you to bid again. **Held** and
**on its way** are different answers to "should I be bidding on this", and only one of them
is yes.

### Of the stamp, or of this want

The panel shows **two** figures, ruled apart, because they answer different questions:

- **Of this stamp**, at the top — everything you have of it, whichever want it does or does
  not answer. This is the upgrade context: a mint-only want shows `1 held` here when the
  copy on your desk is a used one.
- **For this want**, on the line under that want's row — only copies that would actually
  satisfy it.

Only the second is ever used to say something is already coming to you, and the difference
matters exactly when it is easy to get wrong: a **used** copy in the post satisfies a want
for "anything" and satisfies a mint-only want not at all. One line over a list of wants
would have told you to stop bidding on a mint copy because a used one was in the post.

The **want list** row shows only the per-want figure. A row is one want, so the stamp-wide
count would have said the same thing twice.

## Adding a want

Click **Add want**, then pick the stamp with the **same picker the Add copy dialog uses**
— type to search by catalog number, stamp or issue name, or the location ref of a copy you
already hold, or click **Browse…** to walk areas and issues down to a stamp or one of its
variants (creating the issue, stamp or variant on the spot if it is not in your catalog
yet). Once picked, the stamp collapses to a summary with **Change**.

Then tick what you would accept. You can also record:

- a **priority** — High, Normal or Low, picked as one of three chips in the colours the
  list row uses, for what to chase first when a dealer's list is long;
- a **note**.

### Picking the terms in one go

If the same acceptance keeps coming up — *any mint*, *anything*, *a copy for the
collection* — save it once as an
[acceptance profile](collections.md#acceptance-profiles) and pick it from the **Profile**
dropdown at the top of the terms. The three fields below fill in, and stay editable: a
profile is a starting point, not a lock.

The dropdown names the profile whose terms match what is currently ticked, so opening an
old want tells you which one it was entered on. Change one box and it reads **Custom** —
the terms are no longer that profile's.

Applying a profile **copies** its terms. Editing the profile later leaves this want, and
every other want already saved, exactly as it is. The field is absent entirely until you
have saved at least one profile.

**The last profile you saved a want on comes back next time.** Working through a dealer's
list is usually a run on one set of terms, so **Add want** opens on the profile you used
last, per collection — the same way the stamp form opens on the last subtype and the copy
form on the last condition. Save a want on terms that match no profile and the memory
clears: you have said the run moved on. Editing a want never re-applies it — an edit shows
that want's own terms — and neither does the narrow step below, which has a suggestion of
its own.

### There is no price on a want

Deliberately. A want has no date on it, so any figure you typed would be a price opinion
frozen on the day you typed it — the catalogue moves, the market moves, and the number on
the row keeps looking authoritative while quietly going wrong. Keeping a hundred of them
current by hand is not work worth doing.

What a stamp is worth is asked where the buying actually happens, against the copy in front
of you: the [bid recommendation](auctions.md#what-a-lot-is-worth-bidding) on an auction lot,
computed from your own recorded results rather than from something typed months earlier.

### Adding a whole series at once

Collecting a series means wanting every stamp on it, usually on the same terms — and typing that
in twelve times is work nobody should do. In **Browse…**, each issue row carries an *add this
whole set* button per [checklist](collections.md#checklists) the issue holds, exactly as it does
in purchase intake and auction lot composition. Pick one and the field reads
**Whole set: Basic set — 12 stamps**.

Fill in the acceptance, the priority and the note **once**; they apply to every want created.
The button then says **Add 12 wants**, so you can see what it is about to do.

Two things worth knowing:

- One want is created **per stamp**, not one want for the set. Each stamp is found, priced and
  closed on its own day, and a set-shaped want could never be half met.
- Stamps that already carry an **open** want are left alone, and the screen says how many. A
  **closed** want is not a reason to skip — if the stamp is wanted again, it is wanted again.
- Stamps you already **hold** are *not* skipped. That is deliberate: you may well want a better
  copy, and unlike the checklist-gap action below, this is you naming what you are after.

Editing a want offers no whole set — turning one want into twelve is not an edit.

## Browsing the list

Each row leads with the wanted stamp's **catalog photo** — a want is read to recognise a
stamp on a dealer's table, so the picture is the point. Click it for the full-size view;
where a stamp has several images, arrows step through them on hover. Stamps with no photo
keep the column empty so the rows still line up.

Beside the acceptance chips sits the **priority** as a chip of its own — amber for High,
blue for Normal, grey for Low.

On the right, the row shows what the catalogue says the want would cost, as a **range** in
your base currency. A want accepts a *set* of combinations — every condition, with or
without a certificate, in any format — and each has its own catalogue value, so the figure
is the cheapest and the dearest thing that would satisfy you. Narrow the want and the range
narrows with it. A single figure means only one accepted combination is priced. A leading
**≈** means at least one figure was inferred rather than read off a catalogue — a
lowest-variant estimate, or a format derived from the single by a multiplier. Hover for how
many of the accepted combinations carry a price at all; nothing shows when none do.

Down the left is the same rail every other list screen carries: the **area tree** — **＋** in
its header adds an area without leaving the screen, under whichever area is selected
([Collections](collections.md#filtering-the-issues-stamps-and-copies-lists)) — and the
**year facets**. Your area and year selection is shared across Stamps, Issues, Inventory
and this screen, so opening the want list lands you on the scope you were last working in.
The year is the stamp's own issue year, and the counts say how many wants each year would
leave given everything else you have narrowed by. The areas are counted the same way, one
axis over — each area's number is how many wants selecting it would leave, the year
included and the area filter itself left out. A want whose stamp is filed in two areas is
counted under both, so the rail's numbers need not add up to the length of the list.

The list **loads as you scroll**, like the Stamps and Inventory lists — a want list for a
whole collecting plan runs to thousands of rows, and every filter above narrows it on the
server rather than hiding rows already fetched.

### Reading it by series

**By issue** in the toolbar collapses the list to **one row per series**, each carrying
`open / total` — how many of that set you are still looking for, over how many wants you
ever recorded for it. A closed want stays in the total, so the fraction means the same
thing whether you are looking at Open, Closed or All. Expand a row for its wants, which
carry exactly the same actions they do in the flat list.

Useful right after adding a whole series or filling the list from a checklist, when the
flat list is twelve rows saying much the same thing. The setting is remembered per
collection.

Note this is *not* the same figure as the **Completeness** card on an issue's page: that
one counts copies you **hold**, this one counts what you are still after. Wants whose stamp
belongs to no issue collect in a **No issue** row at the bottom.

The list stays flat by default on purpose. A want is about a *stamp* — what you would
accept can differ from stamp to stamp within one series — and the job the list is opened
for most is matching a stamp in your hand against it, where one searchable row beats a
series you have to expand.

Above the rows: the list opens on **Open** wants, which is what it is for. Switch to
**Closed** or **All** to see the ones you have settled. You can also narrow by
**priority**, by **acceptable condition** — which asks "which wants would take a copy in
this condition", so a want that accepts anything matches every condition you pick — and by
free-text search over catalog numbers, stamp and issue names and notes. Catalog numbers are
read exactly as on the other lists: with the catalog abbreviation and country prefix and in any
spacing — `Mi SU 3637`, `Mi SU3637`, `Mi·SU 3637` as copied off a row, or just `3637` — and a
leading catalog abbreviation narrows the number to that catalog.

**Beside the search box, a control picks which fields it searches**: *Stamp name*, *Issue
name*, *Catalogue number* and *Note* — the same control as on the [Copies](inventory.md) list.
All are ticked to begin with, and the control reads **All fields**; untick the ones you do not
mean and the box matches only what is left, so with only *Catalogue number* ticked, `A038` finds
the wants for stamps numbered `A038` and not a stamp, a series or a note that happens to contain
the same characters. **All fields** at the top of its list ticks them all again; **Only**, shown at the right of a field as you point at it, ticks that field alone and leaves the list open, and one field
always stays ticked. While the search is narrowed the control is drawn in the accent colour and
names the one field ticked, or how many are (*2 fields*). A catalogue number typed with a catalog
abbreviation is still narrowed to that catalog within *Catalogue number*. The choice is remembered
for this list in each collection, apart from the filters, which are not.

**Text in double quotes is matched exactly**, as on the [Copies](inventory.md) list: `"3637"` with
*Catalogue number* ticked finds the wants for stamps numbered 3637 and not 3637a, and `"Mi SU 3637"`
still names the catalogue. Letter case does not matter, and a search only partly in quotes is plain
text.

While *Catalogue number* is ticked, a second control after it picks **which catalogues** a number
is searched in — one choice for the whole collection, shared by every list and picker
([Which catalogues a number is searched in](collections.md#which-catalogues-a-number-is-searched-in)).

Open wants come first, High priority before the rest.

**Click a row** to open the stamp's page — for its catalogue numbers, the prices the range came
from, or the copies you hold. Hovering a row brings up a shortcut to **edit the want** beside its
**⋮** menu; it is still in the menu too, the icon is a shortcut, not a move.

### On the stamp's and the copy's own pages

A stamp's detail page leads its right-hand column with a **Wants** card showing what you
are looking for of it and on what terms — including wants you have already closed, faded,
since on one stamp those are the record that it was looked for and found. A **copy's**
detail page carries the same card, for the stamp it is a copy of, at the top of its
right-hand column: reading a copy is often exactly when you notice a want is done with.

It appears **only when the stamp is on the want list**. Most stamps are not, and a card
saying so on every catalogue page would be a line you learn to skip. A piece carrying
several stamps has no card, since it closes no want for any of them.

Each want's **⋮** menu settles it where you noticed it:

- **Close want** — it is met. It stays on the want list under **Closed**, stays on the card
  faded, and stops counting as open everywhere. Offered only on an open want.
- **Delete want** — it was added by mistake or no longer means anything. You are asked to
  confirm first, because it is permanent: the want is gone from the list and from every
  page, and it cannot be undone.

Nothing else about a want is changed here: its terms, priority and notes are edited on the
want list, and a closed want is reopened there too. The want chips on the Stamps, Issues,
Copies, auction and trade screens follow either action straight away.

## From the Stamps and Issues lists

You do not have to come here to record a want. On the **Stamps** list and inside any issue's
stamp tree:

- A stamp already on your want list carries a **crosshair chip**. Rest the pointer on it for
  a table of every open want on that stamp: one row per want, with columns for the
  **condition**, **certificate**, **format** and **priority** it accepts. Conditions and
  certificates are shown by their abbreviations and colours (*Sig.*, *Guar.*, *Cert.*,
  *Photo*), formats by theirs (*Single*, *HPair*). A column reads *any* when the want takes
  anything on it, which is not the same as *No cert.* — a want for a stamp without a
  certificate. Whether a copy would satisfy the want, the copies you already have that
  would, and the want's note go on a line under its row. **Click the chip** to open the want
  list narrowed to that stamp, in a new tab, so whatever you were doing stays where it was;
  the pill at the top of the list shows the narrowing, and its × brings the whole list back.
  The chip's colour is the most urgent of the wants, and it is absent entirely when the
  stamp is wanted no more; a marker on a few rows is a signal, one on every row saying "0"
  is a column.
- **Add to want list** sits in the row's **⋮** menu and, for how often it is used, as a
  hover icon beside it. It opens the same form this screen opens with the stamp already
  picked, so you still say what would satisfy you rather than recording a bare "I want
  this".

Closed wants do not light the chip: it answers what is still being chased.

The same chip is on **auction lot lines**, on **copies** — the Copies list and a purchase
order's intake — on grouped copy rows, and on both sides of a **trade**. Everywhere a
*concrete* condition, certificate and format is named, the chip can say more than "this
stamp is wanted": when those would satisfy one of the wants it is **ringed** and the panel
marks which one. On copies you already hold, that ring is the upgrade signal — and on a
trade's **receive** side, where the line names material coming *to* you, it is the plain
one: this is a stamp you have been looking for, in the colour of the want's priority.

## Taking a copy in

The review happens when a copy reaches **your hands** — the moment it becomes **delivered**
— not when the record is first created. That is one rule covering every route in:

- a copy added by hand starts delivered, so the review comes straight away;
- a copy bought on a purchase order starts *ordered*, and gets its review when you sort it
  (**Store**) or set it to *delivered* yourself;
- a parcel won at auction and settled into a purchase arrives the same way, so it reaches
  the same question — nothing about buying at auction skips it.

Until then the want stays open and the copy shows as *ordered* or *in transit*, which is
honest: you have paid for it, you do not have it, and there is nothing yet to judge.

Then Stamporama shows you the **open wants that copy could satisfy**, and lets you decide
for each one. When several copies arrive together and more than one of them could satisfy the same
want, that want is shown **once**, naming every one of those copies.

Each want shows the stamp it is for as the want list does — its picture, catalogue numbers, area,
issue and year — with what it takes beneath, and under it **the copies that could satisfy it**, each
as its row on the Copies list: picture, number, condition, certificate and location. A stamp with no
name of its own is read by its catalogue number and its issue. Up to five copies are drawn per want;
any more are named by number below them. For each want:

- **Close want** — it is met. The want stays on the list under **Closed**, and can be
  reopened later.
- **Narrow it…** — it is only *partly* met. This is the common case: the want was
  "anything", a used copy arrived, and now you are looking for a mint one. The editor
  opens with a suggestion — everything except the condition that just arrived — and you
  adjust it before saving. The want stays open. An
  [acceptance profile](collections.md#acceptance-profiles) can be applied here too, since
  narrowing is the same question the want form asks.
- **Leave open** — nothing changes.

**Nothing is ever closed automatically.** Holding a copy is not the same as having what
you wanted, and only you can say which. Closing the dialog without choosing leaves every
want exactly as it was.

**A piece carrying several stamps offers to close nothing.** A cover franked with Mi 200
among others is not a copy of Mi 200 — you cannot supply it off the cover — so the want
stays open and the review does not mention it. See
[covers and other pieces carrying several stamps](inventory.md#covers-fragments-and-other-pieces-carrying-several-stamps).

## Filling the list from a checklist

On an issue's detail page, each **Completeness** card has an **Add missing to want list…**
button. It opens the same dialog as the Issue list below, over that one checklist: it creates
one open want for every stamp on that checklist you do not hold and do not already have an
open want for, and it says how many before it writes anything.

A checklist that [spans several issues](collections.md#checklists-that-span-several-issues)
offers the same dialog from its row on the **Checklists** screen: **⋮ → Add missing to want
list…**.

Left on its defaults, the wants it creates accept **anything** — a gap only says the stamp is
absent, and it cannot know on what terms you would buy it. State the terms and the priority in
the dialog, or edit each want afterwards.

This runs **once, when you press it**. Changing the checklist afterwards does not touch
the want list, and pressing the button again adds nothing for stamps that already have an
open want.

*You do not hold* is read the way the card above the button reads it: a copy filed under a
**variant** of a stamp on the checklist counts as holding that stamp, so it is not wanted
again. See [Completeness](detail-pages.md#completeness) for the full rule.

### Straight from the Issue list

The same thing, without opening the issue: an Issue row's ⋮ menu carries **Add missing to
want list…**, and the want-list icon beside the row's other quick actions opens it too.

If the issue has one checklist, the dialog simply states how many wants it is about to
create — naming what each one is for, *one per missing main stamp* or *one per missing
variant*; see [Main stamps or variants](#main-stamps-or-variants). If it has several, it lists them with a tick each — every checklist with something
to add starts ticked — so you can go after one goal without accepting the others. A stamp
on two of the ticked checklists is one want, not two.

Under the counts sits **Terms** — the same three acceptance sets, the same named
[profile](collections.md#acceptance-profiles) picker and the same **Priority** chips the
want form carries. Leave the terms open and you get the plain gap generator: wants that
accept anything. Narrow them and the whole run is written on those terms — *add everything
I am missing from this set, MNH*. The priority you pick lands on every want the run
creates, so a set you are actually chasing does not have to be re-prioritised a stamp at a
time afterwards; leave it on **Normal** and nothing changes from before.

The profile is remembered across **both** ways in. Whichever dialog you last saved a want
from, the next one — here or on the want form — opens on those terms, and entering one on
custom terms clears it. It is one memory for one habit, not one per dialog.

Both figures are then read **through** the terms, which is what makes a second run over the
same issue meaningful:

- a copy you hold that the terms would not take does not count as holding it — a used copy
  in the album leaves the stamp missing for an MNH run;
- a stamp is skipped only when it already has an open want **on the same terms**. A
  used-for-sale want and a mint-for-me want are two intents about one stamp, and both
  belong on the list.

So the way to end up with two wants on one stamp is to run it twice with different terms —
and running it twice with the *same* terms still adds nothing.

The counts are read fresh when the dialog opens, and again whenever you change the terms or
the depth.
The entry is unavailable on an issue with no checklists — nothing is required of it yet, so
there is nothing to want.

### Everything missing across the Issue list

To start collecting a whole area, use **Add missing to want list…** in the Issue list's
toolbar instead of going issue by issue. It covers **every issue the list is showing**: the
selected area with its sub-areas, the years you picked and any other filter in force. Narrow
the list first and the run narrows with it.

What it wants is exactly what the one-issue add wants, over all those issues at once: the
stamps on their checklists that you do not hold and do not already want on the chosen terms.
Stamps on no checklist (extra entries, varieties, errors) are not wanted, and checklists that
span several issues are not part of the run. Specialised checklists are included only while
**Specialised** is switched on in the dialog.

The dialog asks the same questions as the one-issue add — **Want** (main stamps or
variants), **Terms** and **Priority** — once for the whole run. Before anything is written it
says how many issues the run covers, how many of them are missing something, how many have
no checklist and so add nothing, and how many wants it will create. Running it a second time
on the same terms creates nothing, and it never closes or changes a want you already have.

### Main stamps or variants

A set is wanted at one of two depths, and the dialog asks which at the top, under **Want**:

- **Main stamps** — one of each stamp, whichever variant. A variant on the checklist is wanted
  as the stamp it is a variant of, once; no variant gets a want of its own.
- **Variants** — every variant. A stamp that has variants gets **no** want: each of its
  variants gets one instead, **including variants the checklist does not list**. Where variants
  have variants of their own, only the ones with none below them are wanted, so a run at this
  depth always ends in wants on concrete variants.

A stamp with no variants is wanted in either mode — it is the main stamp and the concrete thing
at once. An error, a plate flaw, an overprint or a forgery is a stamp in its own right, not a
variant: it is wanted only when a checklist lists it, and never pulled in by either mode.

Every count in the dialog, and every rule above, is read at the chosen depth. *You hold it*
under **Variants** means a copy of that variant (a copy filed under the stamp above it, with
the variant not yet identified, holds none of them); under **Main stamps** a copy of any of its
variants holds it.

The dialog remembers the depth you last added wants at, so if you always work at one depth you
pick it once. Each run looks only at its own depth: running **Variants** and then **Main
stamps** over the same set leaves a want on the stamp beside the wants on its variants.

## Closing versus deleting

**Close** a want you have satisfied — it keeps the record that you were looking for it, and
you can reopen it if the copy turns out to be wrong. **Delete** is for a want you should
never have added; it cannot be undone.

## With an AI assistant

An assistant connected with a read-and-write token can keep this list for you: add wants on the
terms you give it, narrow or widen one, close and reopen one, and want everything a series — or a
whole area over some years — is still missing. Everything it writes is an ordinary want on this
screen, and you change or close it here. It never deletes a want. See
[Connecting an AI assistant](agent-api.md#what-it-can-do-and-what-it-will-not).
