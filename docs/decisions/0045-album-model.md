# ADR-0045: The Album Model — A Durable Printed Artefact With Content-Derived Page Identity

## Status

Accepted, implemented in #767. Decision 8 corrects #766 one commit after it landed. Decision 7's
*a block moves whole* is amended by #1497 for a chapter's first page. Decision 2 is amended by #1509:
checklists of one issue may print under the issue's heading (see the consequences), and by #3261: an
album takes its contents from a collecting goal, and from its area only while it has none. Decisions
1 and 2 are amended by #3262: an album is divided into chapters by area, and a sheet's range takes
its chapter's prefix. The design it applies is #755. The pieces it reads are #763 (stamp
size), #764 (stamp order within a checklist), #765 (the hawid box rule) and #766 (the album
template); the pieces it hands over to are #768 (the PDF, **ADR-0046**), #769 (the page editor, built — see the
consequences below), #770 (the cutting list) and #778 (printed pages, **ADR-0047**).

Decision 3's open half is now closed: #778 built the printed-page row and the divergence report, and
**ADR-0047** records what it settled — including that the comparison is per printed card rather than
against a whole-album shadow plan, which the sentence below about "diffing the live plan against
printed snapshots" reads as if it meant. It cascades; ADR-0047 §5 says why and what replaced it.

## Context

Every other list this app plans is a screen. An album is not: its pages are printed, mounted, and
glued into with material that does not come off again. Roughly 140 such pages already exist for this
collection, hand-written in AlbumEasy's language and filed in binders, and Stamporama's pages will be
filed beside them.

Two consequences follow, and every decision below is one of them applied:

- **A page's identity must not move when the collection grows.** A card in a binder cannot be
  renamed.
- **Anything printed from a derived figure is a derivation that has become a physical object.**

Nothing in the codebase had this shape. The collage track (#307/#310) is the nearest analogue — a
template seeded onto a thing, a pure planner separate from its renderer — and this ADR reuses those
patterns without reusing their reasoning, because a collage is regenerated freely and an album page
is not.

## Decisions

### 1. A page's identity is its catalog range, never a number

A page is called `PL 303-309`, derived from the primary-catalog numbers of the stamps that landed on
it. There is deliberately no page number anywhere in the model — `AlbumPlan` states only the order of
an array.

A number is a *position*. Inserting one stamp early in an album shifts every page after it, so under
numbering, one acquisition would invalidate the label on every card already in the binder. A range is
derived from a page's own contents, so an insertion disturbs the one card it lands on.

This pays a second time in #778: a page that has been printed and later gains stamps can be answered
with a **continuation page** carrying its own range (`PL 305a-305c`) filed straight after the sheet it
continues. Nothing renumbers, because nothing was ever numbered.

**The endpoints are written out in full** — `PL 303-309`, not `PL 303-09`. This is the one place the
app does not apply `formatCatalogRange`'s shortening (#400), which #767 named for it. The shortening
is right wherever a range is read on a screen; here it is printed onto a card filed beside 140
hand-written ones that all write the span out, and a sheet reading `PL 303-09` would announce itself
as coming from somewhere else. It is the same argument that chose Liberation over any other font
(`album-fonts.ts`), one layer up.

**Amended by #3262: the prefix is the chapter's.** The prefix was the album's area's, one for the
whole album. An album on a goal holds several areas, and two of them can be numbered alike in one
catalog — Alsace and Lorraine are both Michel 1-16 — so one prefix would name two different cards
`1-16`, which is the one thing a content-derived identity must never do. In an album divided into
chapters (decision 2, as amended) a sheet's range is written under **its chapter's** prefix —
`DE-EL 1-16`, `DE-LO 1-16` — and a sheet whose numbered stamps all carry one prefix of their own
takes that one (`DE-UA-AL 1-12` for a sheet of a local post in the chapter *Ukraine*). A mixed sheet
stays under its chapter's. **An album that is one chapter keeps the album's own prefix on every
sheet, as before**, and its stamps are not asked.

### 2. A page's content is a checklist, not an issue

Entries are `Checklist` rows (#531, ADR-0031), gathered from the album's area subtree in catalog
order. A checklist is what counts as one complete unit — basic against specialized, perforated
against imperforate — and that is exactly what a card is laid out for. An issue is a publication
event whose variant tree would burst the card.

Every slot on a checklist gets a box whether or not a copy is owned, which is what makes a page
double as a want list.

One exception, and it is stated on screen rather than left to be discovered: a checklist with no
issue (`issueId` null — one that spans issues) has no area and therefore cannot be gathered. Those
are added by hand.

**Amended by #3261: the entries are gathered from a collecting goal** (the owner, 2026-12-15). An
area says where a stamp was issued; a goal (ADR-0087) says what is collected — *Poland to 1939* is
three areas with years of their own, less an exception — and that is what a binder is made of. So an
album names a goal (`Album.goalId`) and gathers **the checklists that name at least one stamp inside
the goal**: inside one of its lines and no *except* line, inside the album's own optional span of
years (`yearFrom`, `yearTo`, which only narrow the goal and are what makes one goal several volumes),
and of a kind that counts — the goal's kinds, a line's own where it states them, or the album's own
where the album states them (`countStandard`, `countSpecialised`; null is *as the goal*). Three
things follow from asking a goal rather than an area:

- **A checklist is still gathered and printed whole**, also where only some of its stamps are the
  goal's. The checklist stays the unit a card is laid out for; a goal chooses checklists, it does not
  cut them.
- **A checklist that spans issues is gathered like any other**, because it is asked which stamps it
  names and no longer which area its issue is in. The exception above stands only for an album with
  no goal.
- **The per-browser *Show specialised checklists* switch is not read.** What an album on a goal
  gathers is stored — on the goal, its lines and the album — so two browsers gather the same.

Gathering stays **additive and the collector's own press of a button**. An entry the album would not
gather today — the goal lost a line, the album's years or kinds changed, the entry was added by hand
— is **kept and marked *outside the goal***, never removed: a printed card may carry it, and an
entry is a decision about a card.

**The area stays, with a narrower job.** `Album.collectionAreaId` remains required: it suggests the
album's name and gives a page range its prefix (decision 1), and it is what the album gathers from
while it has no goal — **which is every album that existed before #3261**. No migration and no read
links an album to a goal; the collector links each one himself (**Link**, offered where a goal has a
line covering the album's area), and linking only adds the goal's checklists the album lacks, so no
printed card changes. Deleting a goal unlinks its albums (`ON DELETE SET NULL`) and they gather from
their area again, every entry kept; pausing a goal changes nothing about an album. A new album on a
goal is made on the deepest area holding all of the goal's own lines.

**Amended by #3262: the album is divided into chapters by area** (the owner, 2026-12-15: the goal's
areas become the album's chapters, each with its own title page). A year is not enough to organise
an album of several areas: the years of one must not interleave with another's. So an album holds an
ordered list of **chapters**, each one area or several merged (`AlbumChapter`, `AlbumChapterArea`),
and:

- **An entry's chapter is derived, never stored** — the chapter naming the deepest area on the way up
  from the area the entry's issue is filed in. Nothing is written when an issue moves or a chapter
  is merged, and no entry can disagree with its area.
- **The album prints chapter by chapter**, in the chapters' order; inside one, entries keep the
  collector's own order (decision 6 stands, within a chapter). **A chapter starts a sheet**, and
  **years are headings inside it**, starting again in every chapter. What decision 7 and the layout
  call a *chapter* — a run of entries sharing a year — is from here on a **year group** in everything
  a person reads; the code and the printed cards keep its name (`chapterKey`), and the chapter by
  area travels beside it as `section`.
- **A chapter opens with a title page** — a page without stamps anchored to the chapter (ADR-0058 §1
  as amended), made once with the area's name in the album's language and its span of years, and the
  collector's to edit from then on. *No title page* is a choice per chapter.
- **A new album on a goal starts with one chapter per line of the goal**; a line on a grouping area
  (no issues filed in it) gives one per area directly under it. The collector reorders, merges and
  splits them (**Chapters…**); a merged chapter is put in catalog order — by year — as an album on
  one area is.
- **An album with no chapter rows is one chapter of its own area, and nothing about it changes**:
  the entries in their stored order, one prefix, no title page made. That is every album that existed
  before #3262, with no backfill, and an album just linked to a goal — so linking still changes no
  card. Dividing it is the collector's own step.
- **Entries no chapter covers** — gathered after the goal gained a line, or added by hand — are kept
  and print after the last chapter, as *outside the goal* entries are kept: gathering stays additive.
- **Chapters change only live pages.** A printed card keeps its snapshot (ADR-0047), which does not
  record its chapter; what a chapter change does to it — another prefix, a year heading — is reported
  against paper like any other change.

An area a chapter names cannot be deleted, for the reason below.

**And the area can no longer be deleted from under an album.** The foreign key used to cascade, so
deleting an area silently deleted its albums and, with them, the record of every printed card —
the one thing this model exists to keep. It is refused now, with the albums named
(`deleteCollectionArea`; the key is `NO ACTION`, so deleting a whole collection still takes both).

### 3. A live page is a derivation and is not stored

`planAlbum` runs on read. Nothing about a live page is written to the database, and there is no
`album_page` table in this ADR's migration.

The alternative — materialising the plan and rewriting it — was rejected for the reason #755 rejected
a `frozen` boolean: it makes the plan a cache, and a cache of a derivation goes stale silently. It
would also blur the one distinction the whole design rests on, that a **live page is a plan and only
a printed page is a record**. #778 introduces a page row, and it introduces it for printed pages,
where a row is the right shape because a row is what a snapshot is.

What makes this work is that **every correction that survives a re-flow hangs on an entry, a block or
a stamp, never on a page** — extra space before a block, a box's size delta, stamp order within a
block, a forced break. And nothing *could* hang on a page: a page's identity is derived from its
contents and moves when they do, so a row keyed on it would not be an anchor but a bug waiting for
the collector to insert a stamp.

**There is deliberately no live-versus-previous-live diff.** An earlier draft of #767 asked for one
("a refresh reports what it changed") and the phrase was the flaw: that comparison has no customer,
because a live page reshuffling harms nothing — that is what makes it live. The only comparison
anyone can act on is against paper, and that is #778's divergence report, diffing the live plan
against printed snapshots.

That comparison is **#778's to write**, and #767 ships no part of it. One was written here and then
removed on purpose: #778 has since specified that divergences are reported *in kinds* — text,
structure, size, template — and that a photo added after printing must rank below the first three, or
one bulk scanning session buries every genuine finding. A diff written before that spec would be
reshaped by it, and shipping it early would leave #778 half-rewriting a module everyone assumed was
settled here.

Two notes to save re-deriving it. Pages must be paired **by their contents, not by their names**: a
page's range is derived from its contents, so the moment a page changes at all its identity changes
too, and identity-matching would report every real change as one page removed and another added.
Pairing by greatest shared-stamp overlap works, with pages carrying no stamps paired positionally
since they are indistinguishable. And a page that merely *moved* must be reported as nothing at all —
position is not identity here either, which is the second dividend of decision 1.

Two consequences worth stating. Pages are matched **by their contents** and not by their names, so a
page that merely moved is reported as nothing at all — position is not identity here either. And the
album re-plans on every read: pure arithmetic over a few thousand stamps, the same work the PDF does
to render, and cheaper than the staleness a materialised cache would earn.

### 4. The template's values are copied onto the album, never referenced

`Album` carries the 40 render columns of `AlbumTemplate` and no `albumTemplateId`. This is #308's
rule, and it matters more here than anywhere it has been applied before: editing a template must not
be able to reach into a page that is already in a binder with stamps glued to it.

The duplicated column list is the design, not a normalisation waiting to be tidied away.
`AlbumRenderPreset` in `src/lib/album-template-rules.ts` is what keeps the two lists in step, and it
stays a shared **type** — never a shared row, never a foreign key.

The copy is the album's own data, so it is **editable in place** (#1215): the album's values dialog
writes the album's columns and nothing else. That is this decision holding in the other direction —
the album does not reach back into the template any more than the template reaches into the album —
and it needs no link to either. A printed page keeps the preset it was set under (ADR-0047), so the
edit re-plans live pages and is reported against paper like any other change.

The hawid stock (#765) is the deliberate exception and is read live. It is a statement about a
drawer, and a drawer changes; what must not change under a printed page is the page.

### 5. The album is printed in one language, and it is the album's own

`Album.language` is a non-null ISO 639-1 code. Not the render's, and not the template's, for a reason
stronger than tidiness: **the page plan depends on it.** Headings are longer in some languages,
longer headings wrap, and wrapping changes where a block stops fitting — so the same content does not
break onto pages the same way in Polish and in German. A language chosen at render time would make a
page's catalog-range identity not a property of the album at all, which defeats the stability the
identity exists for.

Not nullable: the collection's default is a real code and is what a new album starts at, so a null
would be a second way of saying what `Collection.defaultLanguage` already says. #777 widens
`getCollectionTranslationContext` to the union of platform and album languages, so an album in a
language nothing is sold in still gets an input in every entity dialog.

### 6. Two levels of order, both editable, and the override is total

`AlbumEntry.sortOrder` is the order the album prints its checklists in, seeded in catalog order.

`AlbumEntryStampOrder` is this album's order for one entry's stamps, overriding the checklist's
collection-wide order (#764). It is written for **every** stamp of the entry or for none: a sparse
override cannot define an order — a stamp placed third with nothing else stated leaves the rest
unanswered — so the first reorder writes the whole list, and the presence of rows is itself what the
page editor (#769) reads to say whether a block is following the checklist's order or the album's.

An entry that agrees with its checklist keeps no rows at all, so an album that has never disagreed is
indistinguishable from one that never could.

### 7. One geometry, two renderers, and one measurer under both

`src/lib/album-layout.ts` is pure millimetre geometry — no Prisma, no PDF library, no React — exactly
as `collage-layout.ts` is pure of `sharp`. The PDF (#768) and the editor canvas (#769) draw the same
plan. Any arithmetic that appears in either of them is arithmetic that lets the screen and the paper
disagree.

The plan needs to measure text, and the layout module may not own the fonts. It therefore takes an
`AlbumTextMetrics` port, and `src/lib/album-metrics.ts` is the **one** implementation both renderers
must use. A canvas that measures with the browser's own `measureText` is the same bug as a renderer
doing its own arithmetic, one level down.

That implementation was an **estimate** until #768, which embedded the faces and replaced the table
with their real advances in place, exactly as this ADR anticipated. It was safe in the meantime for
one reason and one only — nothing could be printed before #768 existed, so every page it had planned
was a live page and re-flowed. See ADR-0046 §4 for what it measures now and why the measurer and the
PDF cannot disagree.

The obligation that comes with the port is stronger than "there should be one implementation": the
**client is not allowed to measure at all, because the client is not a planner.** #769's canvas draws
a plan computed on the server and its corrections are deltas; dragging shows a geometric offset
applied to an already-computed plan, and the re-plan happens server-side when the drag is released.
So the browser's `measureText` never enters the picture and there is nothing for it to disagree with.

Four packing rules, all of them read off the collector's own pages rather than invented:

- **A chapter is a year and it starts a page**, its heading printed once at the head of it. Every
  `PL-19xx.txt` carries exactly one `HEADER 24 "<year>"` however many `PAGE_START(` it holds.
- **The footer is on every sheet, and the running head is a choice.** PL, DE-BM, DE-BY and DR print
  the album's name at the top of every page from `PAGE_START_GROUP`; **DA prints none**, and starts
  its content at 30 mm where PL starts at 20 because it is not spending those millimetres on a head.
  Hence `printTitle`.
- **A block moves whole.** Only a block taller than an entire page is split, and its continuation is
  marked. A block's height includes its own lead and does not change when it moves — collapsing that
  lead at the top of a page would make "does not fit, so move it" ill-defined, since the block would
  shrink on the way and might then have fitted where it was.

  **Amended by #1497: a chapter's first page is the exception.** It is the one page short by a
  heading, and moving a block whole off it left the year alone on a card of its own exactly where a
  card is easiest to save. So on a chapter's first page, with nothing under the year yet, a block
  that does not fit in full **starts there anyway** — its heading and first row under the year, the
  rest on the sheets after it, marked `[2]`, `[3]` as any split is — and that holds also for a block
  that would have fitted a full page whole. Only when not even its heading and first row fit does the
  year stay alone on its sheet. Two limits, both settled with the collector on 2026-09-30: a page
  that already holds something is not this page, so a block that does not fit there moves whole as
  always; and a **keep-together** unit (#769) that a full page can hold still moves whole off the
  year, since starting its first block there would part it from the one that asked to stay with it.
  A paired band that does not fit under the year is unpaired first and the rule applied to its first
  block, as pairing must never make a page worse. **This reverses the outcome #768 settled** (see the
  consequences): #768 made such a block move whole; it now starts under the year. It does not reverse
  #768's fix — "taller than an entire page" is still measured against an ordinary empty page, and the
  split under the year is a rule of its own rather than that measurement going wrong again. Cards
  already printed do not change; live sheets re-plan.
- **Blocks stack in bands, and a band is not a column.** See decision 8.

### 8. Blocks share bands; the page is never divided into columns

#766 shipped `columns` (1–6) and `columnGapMm`, modelling a page split into fixed columns with
content flowing down one and into the next. Building the packer against the source material showed
that the collector does not do this, and the evidence is not ambiguous: his files hold **35** active
`PAGE_COLUMN_START` regions, every one closed by exactly one `PAGE_COLUMN_NEXT` and one
`PAGE_COLUMN_STOP` — always a pair, never three — and `PL-1933.txt` opens **six of them on a single
page**. It is not a page mode. It is two short checklists put side by side, several times down a page,
with everything else full width.

The columns were therefore replaced, one commit later, by `blocksPerBand` and `blockGapMm`
(`20260906120000_album_bands`, a new migration rather than an edit):

- A **band** is a horizontal slice of the page. Consecutive blocks share one when each block's
  **natural width** — its boxes on a single line — fits the share it would get, up to the ceiling.
- The ceiling is a **ceiling, not a target**. One block per band is the ordinary page; pairing is the
  exception.
- A block that does not fit simply does not pair — it takes the next band. **Nothing ever overflows
  sideways**, and no block continues into a neighbour.
- A paired band too tall for an empty page is **unpaired** and its blocks tried singly, so pairing can
  never make a page worse.
- Blocks sharing a band **line their mounts up** (#779): the first rows start under the tallest
  heading and their mounts are centred on one line. Counted off the same sources — every
  `PAGE_VSPACE` inside a `PAGE_COLUMN_START` pair moves a mount to that position — and part of each
  block's measured height, so the band is packed with it.

A block only joins a band if it fits *without wrapping*: a block that would have to wrap to be paired
is a block the pairing has made worse.

## Consequences

- An album is operational data and gets its own nav screen under **Collection**; the template stays in
  **Settings**, beside the hawid stock.
- #778 introduced printed pages through that channel and changed one thing about it:
  `AlbumBlockSpec.printedPageId` became `printedPageIds`, an ordered **list**, because a checklist
  too tall for a page is split across two or three sheets and all of them are in the binder
  (ADR-0047 §4). The deliberate silence stands and is what the continuation page answers — a stamp
  that joins a checklist whose card is printed appears **nowhere** until the collector gives it a
  home. Two corrections came with it, both reachable only once a sheet could actually be printed: a
  sheet is filed **once** however the entries have since been reordered, and a chapter does not print
  its year a second time — asked, since #1498, of whether a printed card carries the year rather than
  of whether the chapter's first block is on paper (ADR-0047 §4).
- #768 replaced `album-metrics.ts` in place, and — re-reading this geometry under a renderer's
  premise, which is what the issue asked for — corrected one thing in `album-layout.ts`: *taller than
  an entire page* was measured against the page being filled rather than against an ordinary empty
  one, so a block that fits a sheet whole was split across two when it met a chapter's first page,
  which is short by the year heading. Decision 7's third packing rule is what it now obeys. Nothing
  else in `album-layout.ts` moved, and no other file did. See ADR-0046. **#1497 has since reversed the
  outcome on that page** — the block starts under the year rather than moving whole — by an exception
  stated in decision 7, not by undoing the measurement.
- #769 attaches its relative corrections to entries and stamps, which survive a re-flow, rather than
  to pages, which are not rows. It is built: three columns on `album_entry` (space before, space
  after, where a page may break above it), an `album_box_adjustment` row per **box** — keyed
  `(entry, stamp)`, because a box is a slot and one stamp can have two of them (ADR-0047 §2) — and an
  `album_text_block` row per note, **anchored to an entry and to a side of it** rather than positioned
  among them, for this decision's own reason — *after X* and *before Y* being one gap today and two
  different ones once the album is reordered, which is what a note opening a chapter needs. Two things it settled that are easy to undo. A box correction is
  millimetres on the **stamp**, applied before `hawid.ts` runs, so the height still comes out of the
  drawer and moves in strip steps; correcting the finished box would draw one at a height no strip
  has. And *keep with the block above* is a **preference** the packer honours by enlarging the unit
  that moves whole, dropped when no sheet could hold the run — a single-pass packer never goes back
  for what it has placed — and **reported** when it is dropped, since a constraint that fails quietly
  is one the collector meets with the card already in his hand. `docs/agents/albums.md` carries the rest, including the counts that decided
  the space rails and the fact that the free text block is an invention rather than something read
  off the sources.
- #1214 added the one correction inside a block: **a new row of boxes starts at this stamp**. It is an
  `album_row_break` row keyed `(entry, stamp)` like a box correction, and for this decision's reason —
  a break stored at a position in the block would move to another stamp the first time one is added
  in front of it. Its own table rather than a column on `album_box_adjustment`, because that row is
  about the piece of hawid and is deleted and cleared by rules a break must not share. A break only
  adds a row — the row after it still wraps where the width runs out — and a block's natural width,
  which decides band pairing, is its widest hand-broken row.
- #1419 added a sheet's **vertical placement** — a template value copied onto the album (decision 4),
  and an override for one sheet. The override is the first correction that is *about a sheet*, and it
  still hangs on a block for decision 3's reason: `pagePlacement` on the entry or note that **opens**
  the sheet, so it follows that content through a re-flow. The placement only spends the space the
  packing left at a sheet's foot, so it never changes which block is on which sheet.
- #1421 added **start on its own line**: `bandBreakBefore` on the entry or note, which stops that block
  sharing a band with the block before it. It is the band-level twin of #1214's row break — on the
  block for decision 3's reason, it only removes one pairing (the block after it may still pair with
  it), and it is not a page break: a block that no longer fits once it has moved down goes to the next
  sheet whole, by the ordinary rule.
- #1429 added **pages without stamps** ([ADR-0058](0058-album-free-pages.md)): an `album_free_page`
  row filed before or after an entry exactly as a note is, and laid out as a sheet of its own rather
  than packed. What is on it is the one thing on this track stored as a **position** — millimetres from
  the sheet's corner — and that is decision 3 holding rather than broken: the position is on the free
  page, which is a row, and no re-flow moves it. The page itself is still filed by an anchor.
- #1509 lets **several checklists of one issue print as subsets of it**, and amends decision 2 without
  undoing it: a block is still a checklist, but an entry now says how it prints relative to its issue
  — `own` (a block under its own heading, every entry before #1509), `within` (under the issue's
  heading, no heading of its own) or `within-subheading` (under the issue's heading, its name as a
  sub-heading, a sixth type role). The rule, settled with the collector on 2026-09-30:
  - **The mode is on the album entry** (`album_entry.printMode`), not the checklist, so one checklist
    can be grouped in one album and printed alone in another. Null follows a **default derived on
    read** (`album-print-mode.ts`) — one checklist of an issue in the album prints `own`; several print
    the one named after the issue `within` and the rest `within-subheading`. Derived, not stored, for
    decision 3's reason: it moves as checklists are gathered, and a stored default would go stale. A
    checklist spanning issues is always `own`.
  - **The issue heading is always the issue's title**, rendered with the checklist heading's template
    in the album's language, and **only neighbours share it**: consecutive entries of one issue in the
    two `within` modes are one run; another issue between them prints it again. Nothing is reordered —
    a layout that re-sorts what the collector arranged is one he cannot predict (decision 6).
  - **It is packed as part of the band under it**, set across the full width, so it moves with that
    band and is never alone at a sheet's foot; blocks pair only within one run. A run continuing on
    the next sheet repeats it marked `[2]`, `[3]` by the run's sheets, cards in the binder counted; a
    split checklist's sub-heading carries its own part (both marked, the collector's choice).
  - **Printed cards do not change and are not reported by the defaults.** A card records each block's
    mode and run sheet (`AlbumPlacedBlock.printMode`, `groupPart`, `groupHeading`); its reference is
    planned in the mode the card printed unless the collector has since set one, and a card stored
    before #1509 reads as `own` throughout. Setting a mode is a change like any other and is reported.
- Anyone reaching for a foreign key from `album` to `album_template`, or for an `album_page` table
  holding live pages, is undoing decisions 4 and 3 rather than tidying up. Read this file first.
