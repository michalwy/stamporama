# Albums — history

**The rules as they stand are in [`albums.md`](albums.md).** This file is the decision history and
the reasoning behind them, moved here unchanged from `albums.md` (#2979). Read it only when you are
about to change one of those rules or one of them looks wrong, and search it for the issue number
the rule names. When a rule changes, update `albums.md` and add the reasoning here.

Printed album pages: what a page is, and what its boxes are cut from. The design was decided in
**#755** — read that issue before anything here, it is the reasoning this file only summarises — and
is being built out in #763–#771 and #777/#778. The model itself is **ADR-0045** (#767); printed
pages are **ADR-0047** (#778); pages without stamps are **ADR-0058** (#1429); the cutting list they
all feed is #770, below.

The rule that runs through all of it: **an album is a durable, printed object, and the app's job is
to plan it, not to render it once.** Pages get glued into. Two things paper cannot take back:

- a page's identity must not move when the collection grows (hence a **catalog range**, `PL 303–309`,
  never a page number — a number is a position, and a position moves);
- a hawid cut to the wrong size is gone.

## Count something in the sources before you write the code

`~/Documents/AlbumEasy` holds the collector's own albums — roughly 140 printed, mounted pages across
six areas, written by hand in AlbumEasy's language. **It is the ground truth for this whole track,
and the issues are downstream of it.**

That reads backwards at first, which is why it is stated here: an issue looks like a specification
and a folder of `.txt` files looks like background. On this track it is the other way round. The
issues were written *from* those pages, so where the two disagree the pages are what actually exists,
and the issue is a paraphrase that lost something.

Two decisions in #767 were built wrong from confident issue text and put right by **counting**, not
by reasoning about it:

- #766 modelled the page as fixed columns with content flowing down one and into the next.
  `grep -c '^PAGE_COLUMN_START'` across the sources gives **35**, with **35** `PAGE_COLUMN_NEXT` and
  **35** `PAGE_COLUMN_STOP` — every region a pair, never three — and `PL-1933.txt` opens **six on a
  single page**. Not a page mode: two short checklists placed side by side, repeatedly, down a page.
- The album title was built as an unconditional running head. Every area's `PAGE_START_GROUP` carries
  one `HEADER` except **DA**, which carries none — and sets `PAGE_SET_VERTICAL_POS(30)` where PL sets
  `(20)`, the 10 mm being exactly the head it is not printing. Hence `printTitle`.

Neither was settled by argument. Both took one `grep -c` against a corpus that was sitting right
there. When an issue and the sources could disagree — page geometry, headings, what is printed where
— count first.

**#769 counted again and it moved two decisions.** Over his own six areas
(`DA DE-BM DE-BY DR PL "PL-ON GG"`, excluding `examples/`):

- **`PAGE_VSPACE` — 480**, over **198** `PAGE_START(` pages. Extra vertical space is by a long way
  the hand correction he actually makes, about 2.4 a page, which is why it is the first of #769's
  five and the one with real rails around it. Values cluster on multiples of five.
- **All 18 negative `PAGE_VSPACE` are in the six `_*.txt` running-head includes** — `-6`, a white
  spacer image, `-18.5`, then `PAGE_TEXT_CENTRE(HEADER 18 …)`: the head construction `printTitle`
  already models. **Not one is in page content.** So a space correction may be negative but the
  layout floors a block's lead at zero: closing a gap is something he does, overlapping two blocks
  is not.
- **`PAGE_TEXT_PARAGRAPH_START` — 0**, and **`PAGE_TEXT(` — 0**. All 21 paragraph blocks in the
  corpus are in AlbumEasy's own `examples/`. The **free text block is an invention**, and both
  `album-corrections.ts` and the migration say so where somebody would otherwise assume it was
  measured like everything else here.
- **`PAGE_BREAK` — 0.** AlbumEasy paginates by hand, so his 198 `PAGE_START(` *are* the breaks. The
  forced break and the forced no-break have no corpus either.

One thing the count turned up that #769 did **not** build: several of those `PAGE_VSPACE` sit
**between a heading and its boxes**, inside a `PAGE_COLUMN_START` pair. #779 took it up and it became
a layout rule rather than a third correction — see *Blocks sharing a band line their mounts up*
below, including how the first count of it came out wrong.

Note that the defaults in `DEFAULT_ALBUM_PRESET` (#766) and the packing rules in `album-layout.ts`
(#767) are all measured from these files, and each says which line it came from. Anything added later
should be able to do the same, or should say plainly that it is an invention.

## Hawid stock and the box rule (#765, corrected by #793)

`HawidStrip` is a collection-level dictionary — two heights, the stock length a strip is sold at, an
optional label, a drag order — shaped and placed like `StampFormat`, edited in **Settings → Hawid stock**.
Nothing is seeded and nothing is backfilled.

**A strip is named after the stamp it takes, so it carries two heights, and confusing them is what
#793 was.** `heightMm` is the number printed on the packet: a `26 mm` packet accepts a 26 mm stamp
and is itself about 30 mm tall, because the welded border is part of the product. `totalHeightMm` is
that outer height — what a ruler laid against the strip reads. The field is stored rather than the
border because the total is the figure a collector can establish without inferring anything; the
border is derived (`hawidStripBorderMm`) and both are shown on the row.

Reading one number as both got both jobs wrong at once. A 26 mm stamp with 4 mm of clearance demanded
a *label* of 30 and so skipped the packet it belongs in, and the box was then drawn 4 mm shorter than
the mount about to be glued down — the page-disagrees-with-the-desk failure this rule exists to
prevent, arrived at from the inside.

**A total of 0 means "not measured yet",** which is what the migration left every existing row at.
The border differs by product and cannot be derived, so `hawidStripTotalHeightMm` falls back to the
packet number: the arithmetic that ran before #793, unchanged, until the collector types a figure.
Guessing it would invent the one number the module exists to keep honest, so the dictionary says
`outer height not measured` on the row instead.

**A strip is its packet number and its label (#796).** Once a strip carried two figures the packet
number stopped identifying a product: the border differs by product line, so two mounts both marked
26 mm can be 30 mm and 31 mm tall, and the old one-row-per-height key turned the second away. The key
is `(collectionId, heightMm, label)`, a hand-written `NULLS NOT DISTINCT` index — Prisma cannot say
it, so the schema carries no `@@unique`. Why these, and not the other two the issue weighed:

- **Not the outer height.** `(heightMm, totalHeightMm)` lets in a row that differs by a tenth of a
  millimetre of border, which is likelier a typo than a second product — and both rows would still
  read `26 mm` on a cutting line.
- **Not nothing.** Dropping the key lets an accidental double entry through silently, and two
  identical names on a cutting list are a trip to the drawer with no way to choose.
- **The label, because it is what every surface names a strip by** — `hawidStripLabel`, the cutting
  list, the editor, a box's description. The rule the collector meets is therefore one they can read:
  a second 26 mm strip is welcome under a different label, and a second with the same label, or with
  none, is refused by `HawidStripTakenError`, whose message says to label it. An unlabelled strip
  beside a labelled one of the same number is allowed: `26 mm` and `26 mm (Hawid 264)` are different
  lines. Labels are compared as typed (trimmed), not case-folded.
- **The cutting list groups by the same key**, plus stock length for snapshots (`stripKey`). By
  height alone it would add two products into one figure. The consequence worth knowing: a label
  renamed after a card was printed makes that card's strip read *not in your stock any more*. That
  is the identity applied, not a defect — guessing which row the old name became is exactly the
  remapping the list refuses.

The selection rule is untouched: of two equally short strips the earlier row still wins.

`src/lib/hawid.ts` is the rule, and it is **pure**: no Prisma, no rendering. Four surfaces will draw
from it — the page plan (#767), the PDF (#768), the editor canvas (#769) and the cutting list (#770)
— and the only way four surfaces agree on a millimetre is that none of them does the arithmetic.
`src/lib/hawid-stock.ts` is the Prisma side and the rule knows nothing about it.

What the rule says, and why each half is the way it is:

- **Height comes out of the drawer, and it is the strip's own height.** The stamp plus the
  template's vertical clearance must fit inside a strip's **total** height; the shortest strip in
  stock that takes it wins, and the box is drawn **at that total** — that is the piece of hawid that
  ends up on the card. Not the stamp's height plus a margin, and not the packet number: hawid is sold
  as strips of a fixed height that are cut across, so a box drawn at a height no strip has is a page
  that disagrees with the piece on the desk. Short means the outer height too, since that is the
  material being spent; ties go to the earlier strip in the collector's order, so two callers cannot
  resolve one stamp two ways.
- **The template's vertical clearance is not redundant and is not the strip's border.** It is how
  much room the collector wants around the stamp, and it keeps working the way it reads: raise it to
  8 mm and a 26 mm stamp moves off the 26 mm packet (30 mm of strip) onto the 30 mm one (34 mm),
  which is a deliberately roomier mount rather than an accident of arithmetic.
- **Width is the cut,** and is continuous: the stamp plus the template's horizontal margin.
- **A strip must also be long enough** for the box's width. A 210 mm strip cannot yield a 240 mm
  piece however tall it is, and a cutting list must not ask for a cut nobody can make.
- **Oversize is an answer.** A stamp no strip is tall enough for gets a box of its own size plus the
  margins and **no strip** — those go in a pocket, and #770 says so rather than naming a strip that
  does not exist.
- **An empty stock makes every box oversize.** Deliberately: that is a collection which has not
  described its drawer, and it should look unplanned rather than silently take AlbumEasy's global
  4 mm — the single global adjustment this whole rule exists to replace.

Millimetres are rounded to a tenth **before** any comparison. `23.9 + 0.1` is not `24` in binary
floating point, and the strip that mismatch picks is a taller one: material spent on an arithmetic
artefact.

The clearances themselves are **not** here — they belong to the album template (#766) and are passed
in. The rule takes plain numbers on purpose; it is unit-tested on plain numbers in
`tests/unit/hawid.test.ts`.

**A box's outline lies inside the box** (#1466, decided with the collector on 2026-09-29). Its outer
edge is the box's size and its full weight is taken from the inside, so a hawid cut to the box covers
the whole line. Before, the line was centred on the edge and half of it showed around the mount.
`album-box-outline.ts` places it — the stroke's path is the box inset by half the weight, a weight
heavier than the box capped at a solid box — and both the PDF and the canvas stroke what it returns.
It is paint: box sizes, the plan and the strips do not read it, no template value changed, and so a
printed card does not report it. Rejected: the outline outside the box (the boxes would take more
room and the plan would move).

**Printed pages laid out before #793 will diverge, and that is correct.** A snapshot (#778) froze the
heights it was printed with, so a live page now reports `boxes would now be cut to a different size`
against it. Those pages *were* laid out on the wrong figure; the report's existing wording covers the
cause without change, and nothing about a printed sheet is rewritten.

## The album template (#766)

`AlbumTemplate` is a collection-level **render preset** — page, spacing, hawid clearances, a face and
size per type role, box treatment, photos, and four texts — edited in **Settings → Album templates**, beside
the stock. It is `CollageTemplate`'s analogue and follows #307/#308's decisions rather than parallel
ones.

`src/lib/album-template-rules.ts` is the pure half: bounds, parsing, `AlbumRenderPreset` — the type
an `AlbumTemplate` is *plus an id and a name* — and `renderAlbumText`, which is where a blank
template renders blank rather than falling back to a generated listing title. That last one sits here
rather than in the plan because the plan is not its only caller: the template's own preview (#795)
renders the same four texts before any album exists, and the blank-template guard is exactly the sort
of half that gets left out of a second renderer. #767's `Album` embeds the same preset, and that
shared type is the only thing keeping the two field lists in step.

**It stays a shared type — never a shared row, never a foreign key.** The duplicated columns are the
design, not an oversight waiting to be normalised: choosing a template copies it, so editing one
cannot reach into a page already in a binder. That is #308's rule, and paper is why it is stricter
here.

The defaults are **measured, not invented**: `DEFAULT_ALBUM_PRESET` is the geometry of the
collector's own AlbumEasy sources — A4, 10 mm margins, `ALBUM_PAGES_SPACING (1.0 6.0)`, and
`STAMP_BOXES_SIZE_ADJUST(4)` split across the two clearances that single global figure becomes.

### The preview beside the fields (#795)

Thirty-odd numbers, none of which showed what it did until an album was generated and a PDF produced
— *"the flow of setting up a page template is practically impossible to get through"*. The preview
**adds no capability**; it makes an existing one usable, and that is the whole measure of it: can he
change a number and see it.

`album-preview-sample.ts` is the sample and is pure; `album-preview.ts` is the server side;
`album-template-preview.tsx` is the panel. What is worth not re-deriving:

- **It draws through `AlbumPageCanvas` and plans through `planAlbumPages`**, and every millimetre on
  it comes from one of the two. This is `hawid.ts`'s rule at its sharpest — four surfaces agree on a
  millimetre only because none of them does its own arithmetic — and here it is sharper still,
  because the collector is about to change a number *because of* what this sheet shows him. **A
  preview that disagreed with the PDF would be worse than no preview: it would be a confident wrong
  answer.**
- **The canvas grew a second shape rather than a set of no-op handlers.** `AlbumPageCanvasStatic`
  (`interactive: false`) has none of the six callbacks and draws no grab cursors, no drop marks and
  no handles. A canvas handed six functions that do nothing still *promises* what a gesture will do,
  on a surface where nothing happens — and the editor's own props stay required, so a forgotten
  handler there is still a type error.
- **`liveSheet` takes `AlbumSheetSource`, a four-member subset of `AlbumPlanContext`.** The editor
  passes a whole context; the preview has a preset, fabricated entries and no row anywhere. Stating
  what a sheet is actually built from beat implementing three resolvers nothing would ever call — a
  half-implemented interface reads as *this cannot be asked* where the truth is *nothing asks*.
- **The sample stops at `planAlbumPages`; a real album goes through `planAlbumFrom`.** Not a
  difference in geometry: what `planAlbumFrom` adds is notes, corrections and stepping over printed
  cards, and a preset has none of the three. It also buys the thing that makes the sample checkable —
  `planAlbumFrom` is unreachable from `test:unit` (Prisma), so a sample that needed it would have had
  its two-page claim pinned against a *second* reference that agrees with the app today. That is the
  measurement-against-the-wrong-reference family this file already carries three examples of.
- **The sample states its own chapters** rather than being grouped by year at runtime. It is fixed
  data; grouping it again would be a second answer to a question that has none.
- **Every figure in the sample was counted, and this file is why.** It is the one part of #795 that
  would otherwise have been entirely invented, so it is not: all eighteen stamps are the collector's
  own, at the sizes he measured, under the headings he wrote, cited line by line from `PL-1950.txt`
  and `PL-1951.txt`. The second sheet reproduces one of his printed pages — `1951, 15 XI` puts the
  two Festiwal Muzyki Polskiej stamps and the Zjazd PZF block on one card, which is where they are in
  his binder. *Eight definitives fill a row* is then a claim about real Liberation advances at a real
  mount size on real A4, which is the only version of that claim worth making.
- **They were chosen for six properties, and the unit suite pins each one rather than a snapshot**:
  four mount heights (23/26/32/45 — a page of one size selects one strip and says nothing about the
  vertical clearance), a souvenir sheet no strip fits, a run of eight that fills a row and starts a
  second, two pairs of short checklists that band at a ceiling of two and stack at one, a heading
  long enough to wrap inside a band, and two chapters — which is how it is two sheets without any
  pagination being built for it. Measured with the **shipped** measurer, not the layout suite's
  arithmetic stand-in.
- **The souvenir sheet closes the second chapter, and that is arithmetic.** In 1950 it spilled the
  sample onto a third page and left the whole of 1951 unseen behind a preview that draws two.
- **The sample states every size and carries no corrections**, so no box is inherited, unmeasured or
  hand-corrected. Those flags are facts about a collection's data (#763) or one collector's page
  (#769), and a *template* preview showing one would report a problem nobody can fix from that
  dialog. On a real album they are real and are shown.
- **`albumPlanContext` takes a preset override**, which is the whole of the real-album path: the
  album is re-planned in memory under the dialog's preset. It is substituted before anything is
  resolved, because the clearances are read once into `margins` — swapping the preset afterwards
  gives the new faces with the old box heights.
- **Redraws as you type, and that was measured before it was promised.** Planning the sample — 18
  boxes through the hawid rule, four texts rendered, the page packed against real advances — is
  **1.2 ms** warm and about 30 ms on the first call while fontkit parses a face. The cost of a
  keystroke is the round trip, not the planning, so the request is debounced (260 ms) rather than the
  redraw made explicit.
- **It goes through the same parser a save goes through**, so it can never draw a page the template
  would refuse to store. The name is the one field it stands in for: a template being written has no
  name yet, and the running head prints the **album's** name anyway — the same stand-in
  `ALBUM_PREVIEW_CONTEXT` already gives the four text builders.
- **Beside the fields, not behind a tab**, for #815's reason: the right-hand column is a piece of A4.
  A preview behind a tab is one nobody looks at *while typing*, which is the only moment it is worth
  anything.
- **The fields are a floor and every rem past it is the sheet's** (#978). #795 shipped a 76 rem
  dialog with a fixed 22 rem sheet; #978 raised it to `min(96vw, 92rem)` × `min(100vh - 4rem, 70rem)`
  on the user's *bigger*. The fields keep the ~800 px (49.5 rem) they had at 52 rem, and the preview
  column grows from 22 rem to 38 rem (A4 at ~76%) into whatever is left — so a narrower window takes
  its width out of the sheet, never out of the three-column grid. At the 70 rem ceiling a sheet at
  38 rem fits the preview's scroll area whole. The two-sheet limit and the zoom rule did not move —
  a bigger window, not a different preview. **#1453 took the caps off**; see below.
- **The fields stay uncontrolled.** The preview reads the same `FormData` the save reads, so there is
  no second copy of the preset that could disagree with what a save would store. The dialog only
  counts changes — from the fields' own `onChange` *and* from the four text builders, which are React
  state written into hidden inputs and fire no `input` event of their own.

### The whole window, and a choice of fit (#1453)

Raised by the collector on 2026-09-28: with the sections and the marks, the preview had become the
way the dialog is used, and at 38 rem a millimetre's gap was still hard to see. What is worth not
re-deriving:

- **The dialog is `DIALOG_MAX_WIDTH` × `DIALOG_MAX_HEIGHT`**, the Measure and mark window's size
  (#1388), for the same both-dialogs reason as ever (#1215). The fields keep their 49.5 rem floor and
  **the sheet has no ceiling** — #978's 92 rem stopped it at A4 ~76% on the one monitor that had
  room for it at 1:1. `ALBUM_PREVIEW_MAX_ZOOM` (never larger than life) still holds.
- **The body does not scroll; the fields do, in their own column.** The form is the body's height
  exactly, so the preview's column is the whole of it and the frame the sheets are drawn in is the
  room on screen, measured by a `ResizeObserver` in both directions — not `dialogHeight - 15rem`,
  the estimate it replaced, which no longer had a figure to be written against. Anything above the
  fields (an album's own explanation) is the form's `intro`, in the fields' column, so it takes no
  height from the sheet. The section list scrolls on its own too, for a window too short for eight
  tabs.
- **Two fits, chosen beside the sheet and remembered** (`localStorage`, one key for both dialogs, as
  the section is). *Whole page* fits width and height; *Page width* fits the width alone and
  scrolls. Asked before it was built, because on a landscape monitor they disagree: fitted whole, an
  A4 sheet on a 1080-line screen is bounded by the height and comes out ~525 px wide — *narrower*
  than #978's column — while fitted to the width it is 1:1 and takes the foot of the page, and a
  footer's or a bottom margin's mark, out of view. The collector chose both. *Whole page* is the
  default, since a mark is only useful in view. The arithmetic is `album-preview-fit.ts`, pure, in
  the unit suite.
- **The notes under the sheet keep their own height**; the frame is what gives way to a line
  appearing there. A *Not redrawn* line therefore shrinks a whole-page sheet by a line's height while
  it shows — accepted rather than reserving an empty line under every sheet.

### The same preview on the Settings page (#1474)

The Album templates page is *list beside preview* (ADR-0059 §5): the templates on the left, the
selected one's page on the right, *Edit…* opening the editor above. What is worth not re-deriving:

- **It is the editor's preview component, not a second one.** `AlbumTemplatePreviewPanel` takes a
  `subject`: the editor's form, or a stored template's id. The stored one is planned by
  `albumTemplateStoredPreviewAction` through the same `planPreview` the form's action uses, from
  `albumRenderPreset` of the row — and the editor's fields start at exactly those values, which its
  parser returns unchanged, so the two sheets cannot differ. A client-built `FormData` of the stored
  template was the alternative and was not taken: it would be a second encoding of the form's fields
  (the checkboxes' `on`, the hidden texts) to keep in step with the first.
- **The fit is read through the hydration-safe store** (`usePersistentString`), not while
  initialising. The panel used to mount only inside a dialog opened by a click; on the Settings page
  it is rendered on the server too, where a stored *Page width* would have failed to hydrate.
- **The page redraws a template when its stored values change**, not only when another is chosen:
  its `revision` is the row itself, so a saved edit, refreshed onto the page, redraws the sheet under
  the same id.
- **Duplicate was added here** (settled with the collector on 2026-09-29): the issue assumed it
  already existed. The copy takes `albumRenderPreset` of the source — never the row's id or
  timestamps — under the first free *(copy)*, *(copy 2)*, … name (`template-copy-name.ts`, pure and
  case-blind, for the collage and ref card pages to reuse).

### Sections, and the preview marking the field in hand (#1431)

#795 made the numbers visible; it still left thirty-odd of them in one column, and a changed gap of a
millimetre is easy to miss on a redrawn sheet. Settled with the collector against a wireframe on
2026-09-28: the values in **eight sections** listed on the left, one shown at a time, and the preview
**marking what the field under the pointer (or, failing that, in focus) controls** before anything
is changed. `album-field-marks.ts` is the pure half — the sections and the marks — and is what the
unit suite checks. What is worth not re-deriving:

- **A hidden section stays mounted.** The fields are uncontrolled and a save reads the whole form's
  `FormData`; a section taken out of the document would be values the save silently stops sending.
  `hidden`, never a conditional render.
- **Every preset value is in exactly one section, and has a mark case.** The suite fails on a value
  no section holds, and `albumFieldMarks`'s switch is exhaustive over `keyof AlbumRenderPreset`, so a
  value added by a later issue is a type error until someone decides where it goes and what it
  marks. That is the issue's "new values go into these sections and get their own markings", made
  something the tree enforces rather than something a session remembers.
- **A mark reads the placed geometry; it never places anything.** Every distance starts on an edge
  the plan (`album-layout.ts`) or the frame (`album-frame.ts`) put on the sheet — the top of a
  heading, the bottom of a row's labels, the outer rule's inside — so the ornament outlines, for one,
  are the frame's own matrices applied to the drawing's `viewBox`. The suite plans the sample with the
  shipped measurer and asserts each distance **touches** the edge it claims, not merely that its
  length is right: a line of the right length laid near the wrong gap passes a length check.
- **A distance is drawn at the value's length from its anchor, not measured between two things.**
  With the content justified (#1419), the gap between two series is the value *plus* the spread; a
  line spanning the whole gap and labelled with the value would be wrong on exactly the pages that
  are not full.
- **A value that does nothing on this sheet marks nothing** — the gap between double rules on a
  single rule, the space above a title set into the frame line, the pairing gap where nothing pairs.
  The two hawid clearances outline the boxes: they are added to a stamp that is not on the sheet, and
  the vertical one then rounds up to a strip, so no line on the page is that value.
- **The marks are read off the sheet on screen, in the preset it was drawn with**, not off the value
  being typed. While a newer sheet is being planned the old one stays up (faded), and a mark worked
  out from the new value would land on a page set in the old one.
- **The unsaved-change dots compare `readAlbumPresetFields` of the form now against the same read
  taken as it opened** — the strings a save would send, so a value typed away and back is clean
  again. Counted a frame after the change, because the four texts reach their hidden inputs only
  once React has rendered.
- **The last section open is a browser preference** (`localStorage`, one key for both dialogs), read
  while initialising: the dialog only mounts after a click, so no server render can disagree.
- **The section list is taken out of the fields' 49.5 rem, never out of the sheet's.** One section is
  a screenful at most, so the grid can spare it, and the sheet keeps every rem the window gives it.

### Fonts are a fixed set (`src/lib/album-fonts.ts`)

A face is a **family and a style** — the unit `ALBUM_DEFINE_FONT("Arial Bold Italic")` names — so
there are no per-role weight columns. Two families ship: Liberation, metrically compatible with the
Times New Roman and Arial roughly 200 already-printed pages are set in, and Noto. #768 embedded the
bytes (`src/fonts/album/`) and verified the coverage — see the PDF section below; the Greek and
Cyrillic question this file recorded as open is answered, and one small real gap replaced it.

There is deliberately **no mono face**. The case for one is aligning columns of catalog numbers, and
it fails on the material: text faces already advance digits equally (Arial 1139, Times 1024 units),
catalog numbers are not pure digits, and labels are centred under boxes of differing widths. Note
also that pdf-lib exposes no OpenType feature selection, so `tnum` is unreachable — a face's default
figures are the figures you get.

Type sizes are in **points**, geometry in millimetres. Points is what type is set in and what a PDF
is drawn in; millimetres is what gets cut.

### The texts reuse the offer vocabulary, scoped per role

No album-only token engine exists. The four texts are `{token}` templates over
`src/lib/offer-title-template.ts`, and what the album needed was added *there*: `{issueDate}` as a
stamp fact beside `{denomination}`, and `{albumName}` / `{checklistName}` / `{pageRange}` on
`ListingTemplateContext` exactly as `{offerUrl}` rides there.

The vocabulary is exposed as **four per-role lists** (`ALBUM_CHAPTER_TOKENS`,
`ALBUM_CHECKLIST_TOKENS`, `ALBUM_BOX_LABEL_TOKENS`, `ALBUM_FOOTER_TOKENS`), not one. A flat list
would offer a footer `{checklistName}` and a chapter heading `{pageRange}`; on an offer that is a
puzzled collector, on an album it is a gap printed on a mounted card.

Two role decisions worth keeping:

- A **chapter is a year group**, so its heading names the year and the area and nothing issue-scoped
  — including where a year group happens to hold one issue. A heading whose shape changes with the
  data produces a printed run nobody can account for.
- A **box label names a catalogue slot**, not an owned copy, so condition, location and copy number
  are absent. Its default is `{catalog::}`: the empty vendor list means the area's primary catalogue
  and the empty flags mean no prefixes, because a page is already one area and one catalogue.

`{issueDate}` resolves the **earliest** date among the stamps in scope, and precision is not
earliness — an absent month or day sorts last within its year rather than first. Its format is a
token argument (`roman` default, `numeric`, `iso`) rather than a setting: Roman month numerals are a
convention nothing else in the codebase produces, and a per-collection setting is what that turns
into if it is left implicit.

## Stamp size (#763)

A box needs a size, and a size is a `Stamp` attribute — catalogue identity, not condition — resolved
through `src/lib/stamp-size.ts`. A stamp stating no size of its own borrows a checklist neighbour's
**at read time**, and anything drawn from a borrowed figure has to say so: a collector cutting to an
inherited number as if it had been measured is the failure this whole track is arranged against.

An assistant reads and writes sizes too (#1415): `get_stamp_size` reports the same `stated` /
`inherited` resolution per checklist, and its writes are `writeMeasuredStampSize` and the preset
apply, unchanged — see `agent-api.md`, *Stamp sizes and presets*.

## The album and its page plan (#767, ADR-0045)

`Album` is anchored on a `CollectionArea`, carries a name, a language and the 51 render columns
copied from a template, and holds `AlbumEntry` rows — **checklists** (#531, ADR-0031), gathered from
that area's subtree in catalog order. A checklist with no issue has no area and cannot be gathered;
it is added by hand, and that is the only exception in the model.

Read **ADR-0045** before changing any of this. What follows is the map, not the reasoning.

### The four things that are easy to undo by accident

- **There is no `albumTemplateId`.** The duplicated render columns are #308's rule at its strictest —
  see below.
- **There is no live-page table**, and **no live-versus-live comparison anywhere.** `planAlbum` runs
  on read; only a printed page is ever a row. A live page reshuffling harms nothing — that is what
  makes it live — so the only comparison with a customer is against paper, and that is the printed
  section below. (An early draft of #767 asked for a refresh report; the bullet was rewritten, the
  screen has none, and the diff was written in #778 against the ranked-kinds spec instead.)
- **A page has no number.** `AlbumPlan` states only the order of an array. A number is a position,
  and a position moves.
- **`Album.language` is not decoration.** The plan depends on it: headings wrap, and wrapping moves
  where a block stops fitting.

### `album-layout.ts` is the geometry, and it is the only geometry

Pure millimetres — no Prisma, no PDF library, no React. The PDF (#768) and the editor canvas (#769)
draw the same plan, and anything either of them computes for itself is what lets the screen and the
paper disagree. `album-plan.ts` is the Prisma side: it resolves sizes (#763), boxes them (#765),
renders the texts in the album's language, and names each page.

Four packing rules, none invented — all four read off the collector's own ~140 AlbumEasy pages,
which is the standard #766's defaults were measured to:

- a **chapter is a year and it starts a page**, its heading printed once (one `HEADER 24 "<year>"`
  per file, however many `PAGE_START(` it holds);
- the **footer is on every sheet**, and the **running head is a choice** (`printTitle`): PL, DE-BM,
  DE-BY and DR print the album's name at the top of every page; **DA prints none** and starts its
  content at 30 mm where PL starts at 20;
- a **block moves whole**, and only a block taller than a page splits. A block's height includes its
  own lead and never changes when it moves — collapse that lead at the top of a page and "does not
  fit, so move it" stops being well-defined, because the block would shrink on the way;
- blocks stack in **bands**, and a band is not a column — see below.

### A band is not a column, and #766's `columns` was wrong about this

`blocksPerBand` / `blockGapMm` replaced #766's `columns` / `columnGapMm` one commit after they
landed (`20260906120000_album_bands`, a new migration — never an edit). The correction matters
because `PAGE_COLUMN_START` in the AlbumEasy sources reads exactly like a page column mode until you
count them: **35** active regions, every one closed by exactly one `PAGE_COLUMN_NEXT` and one
`PAGE_COLUMN_STOP` — always a pair — and `PL-1933.txt` opens **six on a single page**. He is putting
two short checklists side by side, several times down a page, and running full width everywhere else.

So: consecutive blocks share a band when each one's **natural width** (its boxes on a single line)
fits the share it would get, up to the ceiling. The ceiling is a ceiling, not a target. Nothing ever
overflows sideways, no block continues into a neighbour, and a paired band that will not fit an empty
page is **unpaired** rather than allowed to make the page worse.

### Blocks sharing a band line their mounts up (#779)

The first rows of the blocks in a band start **under the tallest heading among them**, and their
mounts are **centred on one line** — the rule a row already applies to its own mounts, one level up.
`alignBandMounts` in `album-layout.ts`; the space it adds is `MeasuredBlock.alignMm`.

**The issue asked for a third space correction and suggested the rule might replace it; the sources
answered, and not the way the issue expected.** #769's note, and #779 after it, read these
`PAGE_VSPACE` as *space under the shorter heading*, counted six, and inferred an align-to-the-tallest-
heading rule. Recounted:

- **Ten, not six.** The first count ran a pipeline over file names, and `PL-1952 PRL.txt` has a space
  in it — the same trap the recount fell into on its first try. It also missed three in `PL-1933.txt`
  that have no heading inside the pair at all (the headings there are a pair of their own above).
- **The job is mostly the mounts, not the headings.** On every page whose printed PDF exists —
  `PL-1933` three times, `PL-1947`, `PL-1948`, `PL-1952 PRL` — the two mounts' **centres** are level.
  `PL-1933.txt:32/51/67` are 3, 1.5 and 1 mm beside mounts 6, 3 and 2 mm taller: exactly half. In
  `PL-1948` both headings wrap to two lines and the shorter mount still drops 5 mm.
- **The heading half is real but rarer**: `PL-1950.txt:25`, two mounts of one size, 4 mm under a
  one-line heading beside one that wraps; `:33` is both halves at once (9 mm).
- **Two match neither** — `PL-1946.txt:93` (7 mm where the rule gives 4) and `PL-1950.txt:108` (7 where
  it gives 3). Neither has a PDF. They are left to the block's own *space before*; the user chose the
  rule without a third correction (2026-09-15).

What is worth not re-deriving:

- **Measured from the automatic lead, not the corrected one.** A correction stays a delta on top of
  the aligned layout: 5 mm more before one block moves that block, and does not drag its neighbour's
  mounts down with it.
- **Part of the block's height, and so of the band's.** "It goes into the plan, not the drawing": a
  band the alignment makes too tall moves whole or unpairs like any other, and a block placed alone —
  including one a band gave up on — is measured afresh with none.
- **Only blocks with boxes take part.** A note beside a checklist has no mount to line up, and pushing
  the checklist's boxes under the note's text spends paper on nothing.
- **A printed card does not report it.** The divergence report compares facts, not coordinates (the
  same reason a row break set later is not reported); a card reprinted afterwards comes out aligned.

### Text measurement is a port, and the client may not have one

`AlbumTextMetrics` is injected and `album-metrics.ts` is the one implementation. The obligation is
sharper than "share it": **the client does not measure, because the client is not a planner.** #769's
canvas draws a server-computed plan and its corrections are deltas — dragging shows a geometric
offset on an existing plan, and the re-plan happens server-side on release. The browser's
`measureText` never enters the picture.

Since #768 that implementation measures the **embedded faces' own advances**; #767's estimated table
is gone, and it is not coming back. It reproduces pdf-lib's `CustomFontEmbedder.widthOfTextAtSize`
exactly — the sum of the glyphs' `advanceWidth` over `unitsPerEm`, times the size — which is also
what pdf-lib writes into the document's `W` array and therefore what a printer advances by. Two
details are copied from that function rather than improved on: the **raw** advances rather than the
run's positioned ones (pdf-lib draws glyph ids in a plain show-text operator, so nothing kerns on
the paper), and `layout()` with no feature list.

The ground-truth check survives and is now made against real glyphs: the three headings the collector
left on one line measure 124.7, 147.0 and 164.4 mm inside his 190 mm content width, and the one he
broke by hand with a literal `\n` measures 211.5.

`albumBaselineOffsetMm` sits beside the port rather than in it. The layout never asks where the ink
inside a line falls — it reserves whole lines — but both renderers must agree, and a renderer that
works the offset out for itself is a renderer that can work it out differently. Reading the face for
*that* is safe in a way reading it for the 1.2 line height would not be: it moves ink inside a band
whose height is already fixed, so no page break can depend on it.

### A page range is written out in full

`PL 303-309`, not `PL 303-09`. The one place the app does not apply `formatCatalogRange`'s
shortening (#400), and #767 does name that module for this — the deviation is deliberate and decided
with the collector: the range is printed onto a card filed beside 140 that write the span out.
The **separator stays the app's hyphen**, though: his own sources use an en dash in
`PAGE_START(303–309)` and that was put to him too — one mark across the footer, offer titles and lot
names beat matching a dash at 8 pt. Only the shortening is the album's own. Both were asked and
answered; neither is an oversight to fix.

### The seam #778 picked up

A block already on paper names its sheets in `AlbumBlockSpec.printedPageIds` — a **list**, because a
checklist too tall for a page is split across two or three cards and all of them are in the binder —
and the planner steps over it whole. Two consequences are deliberate: a stamp on a printed page is
not in the live plan at all, and a stamp that **joins** a checklist whose page is printed appears
**nowhere** rather than being appended to the next live page. That silence is the state the
continuation page answers, and inventing a home for the stamp would hide the thing the collector
needs to be told.

### Two sharp edges worth knowing

- A chapter is **grouped** by `Issue.year` but its default heading is `{year}`, which resolves from
  the **stamp's** own `issuedYear` (#766 chose that token). They agree on ordinary data and can
  disagree on odd data; `{issueYear}` is available if that ever bites.
- Chapters are **runs** of consecutive entries sharing a year, not year buckets. Reordering entries
  so years interleave produces two chapters headed 1938 rather than silently pulling them back
  together: a layout that re-sorts what the collector arranged is one they cannot predict, and this
  one is printed.

### The album's name is suggested from its area, and the suggestion declines the roll-up (#797)

`suggestAlbumName` (`src/lib/album-name.ts`) offers the create dialog a name built from the chosen
area and the album's language. Two decisions in it are worth more than the six lines of code:

- **It reads the area's *own* name — `areaOwnTitleName`, not `buildAreaTitleMap`.** The map rolls a
  blank-`titleName` area up to a public parent, which is what an auto-generated listing title wants:
  a grouping level is deliberately invisible to a buyer. An album is the other case. The collector
  *picked* that area, so naming their binder after a parent they did not choose is a substitution,
  not a fallback — and it prints at the top of every page. Both readings live in `area-vendor.ts`
  over one shared per-node resolver (`statedTitleName`), so they cannot drift apart on the language
  fallback while disagreeing on the walk, which is the only thing they are meant to disagree about.
  The `{area}` **token** in an album's printed texts still rolls up (`title-copy.ts`), and that is
  consistent: the token is a label about the stamps on a page, not the name of the thing chosen.
- **The language chooses the spelling; it is never appended.** No `(polski)` on a running head. Where
  a translation exists the language is already what the name *says*, and where none does an appended
  tag would decorate a name that had not changed. The cost is that two albums on one untranslated
  area in two languages are suggested one string and the second is refused by
  `@@unique([collectionId, name])` — a clear refusal in that one case, against a parenthesis on
  everybody's pages.

The suggestion is **derived, not synced**: `AlbumForm` renders the suggestion until the collector
types and their own text afterwards, with no effect writing into the input. That is what makes "a
typed name is never overwritten" unreachable rather than merely unlikely — an effect keyed on the
area would have to be *argued* not to fire. #797 also lifted the whole form to controlled for this;
the posted field names stayed `name`, `collectionAreaId`, `language`, `templateId`, so
`actions/albums.ts` never learned about any of it.

### An existing album is offered the translated name, never given it (#1311)

`albumNameState` (`album-name.ts`) reads #797's rule the other way round: an album whose name is
**still** `areaOwnTitleName(areas, area, null)` — the default-language name #797 suggested — is either
a **gap** (the area has no name in the album's language: the running head is flagged, #1308) or a
**suggestion** (it has one, and it differs). Anything else is the collector's name and gets neither.

- **Offered, not applied.** #797's "a name is never silently replaced" stands. The album screen and the
  page editor show `album-name-suggestion.tsx`; accepting goes through
  `acceptAlbumNameSuggestionAction`, which **re-establishes the offer on the server** and refuses a
  name the album is no longer offered.
- **The count before the rename is #1215's**: `countAlbumRenameDivergence` is two printed reports,
  the second under `albumPlanContext`'s override with the new name (`AlbumPlanOverride` now carries a
  name beside the preset). The running head is on every card, so a rename diverges every card that
  printed a title; `countNewlyDivergingSheets` still leaves out a card already out of date.
- **A dismissal stores the offered name** (`Album.dismissedNameSuggestion`), not a flag. The same
  translation stays away; a different one is a new offer without anything having to clear the flag.
- Resolved in the album's **effective** language — null for the collection's default, exactly as
  `makeTitleCopyMapper` normalises it — so an album in the default language is never offered anything.

### The album screen: a summary, three tabs, chapters (#1430)

The album's own screen was one narrow column — header, every entry, standing paragraphs, every
sheet — with the things to fix before printing scattered through the sheet rows. It is now the full
window: the actions in the header (*Page editor* primary), a **summary strip**, and **Sheets**
(default) / **Entries** / **Printed cards** tabs, sheets and entries grouped into collapsible
chapters. Settled with the collector against a wireframe. What is worth not re-deriving:

- **Every figure is the page editor's, counted off the sheet as the editor draws it.**
  `albumSheetSummaries` (`album-editor.ts`) draws each live sheet through `liveSheet` — the same call
  `getAlbumEditorData` makes for its album-wide *untranslated* figure — and each card from its
  snapshot, and returns per sheet a **sketch** (the thumbnail) and its **attention** counts. The box
  flags come from `album-box-flag.ts`, which the canvas's `boxFlag` now delegates to: one flag per
  box, *unmeasured* before *oversize* before *inherited*. `albumPlanOverview`'s own
  `oversizeCount`/`inheritedSizeCount` count those independently (an unmeasured box is also stripless)
  and are **not** what the screen shows. The strip is arithmetic over the rows
  (`albumScreenSummary`, `album-screen-view.ts`), so a row, the strip and the editor cannot disagree.
  The integration tests pin the untranslated sum against the editor's.
- **A printed card carries no attention.** The *before printing* flags are about paper not yet cut;
  a card reports through the divergence report instead, which is where *Out of date* comes from.
- **The thumbnail is a reduction of the drawing, measured on the server.** One bar per printed line,
  as wide as the line's own ink via `albumTextMetrics.measureMm` and centred as both renderers centre
  it — the client does not measure (ADR-0045 §7) — and one rect per box, amber where the editor would
  flag it. A tenth of a millimetre is the precision; a sheet is a few hundred bytes.
- **Chapters are the plan's runs, not year buckets** (`albumChapterRuns`): interleaved years make two
  chapters on paper and two here. A run's id is its year, then `~2` for a later run of the same year;
  sheets and entries share ids, which is how an Entries chapter heading shows its sheets' attention
  and how one folded set covers both tabs.
- **The view is URL state**: `tab`, `sheets` (all / attention / live / printed), `cards` (all /
  diverged — the Printed cards tab needed a filter for its summary figure to open onto) and `closed`
  (folded chapter ids; open is the default). Defaults are left out of the address.
- **The standing paragraphs became hints** (dotted text with a `Tooltip`) and user-guide text. The
  *print at 100 %* reminder stays visible beside *Download PDF*.
- **The thumbnail opens its sheet in the page editor** (#1489), a printed card too (the editor draws
  it read-only), as an ordinary `Link` so a new tab can take it. Every way into the editor from this
  screen carries the screen's view in **one** parameter, `view` (`ALBUM_VIEW_PARAM`), holding the
  screen's own query: the editor keeps its other parameters as it moves between sheets, so the view
  survives that, and its links back re-read it through `parseAlbumScreenView`
  (`albumScreenReturnHref`) so nothing but a view is ever carried. One parameter rather than the
  screen's own: `sheets` in the editor's address would be a filter where the PDF reads it as a range.
  Browser Back needed none of this — the view was already the address.

## An album on a collecting goal (#3261)

Albums were built on areas (#767) before collecting goals existed (#3124, ADR-0087). The owner's
remark of 2026-12-15 — goals are the more natural source, and a goal's page should show its albums
— became the milestone *Albums by goal*: #3261 (this), #3262 (chapters by area), #3263 (the goal
page's Albums card), #3264 (the assistant's reads). The analysis weighed three shapes:

- **A — the album names a goal** (built). One nullable column, optional years for volumes, the area
  kept for the name and the page-range prefix.
- **B — the album names scope lines.** Rejected: the goal editor replaces a goal's lines on every
  save (`writeGoalRows`), so a line's id is not an identity an album could hold.
- **C — derived albums shown on the goal page only.** Rejected: nothing to print from, and the
  durable object is the album.

What was decided on the way, and why:

- **"Names at least one stamp inside the goal", not "its issue is in a goal area".** A goal is
  defined over stamps (areas a stamp is linked to, its own issued year), and asking stamps is what
  lets a checklist spanning issues be gathered at all. The cost is that an issue's checklist with no
  stamps on it yet is not a candidate — it names nothing the goal could recognise. An album with no
  goal still gathers by the issue's area, so the two rules differ exactly there, and the integration
  suite pins both (`Republic 1938 unfilled`).
- **The album's years read the stamp's `issuedYear`, as a scope line's do** — not `Issue.year`, which
  is what chapters are grouped by (the sharp edge noted under *The album and its page plan*). One
  reading of "years" across the goal and the album was worth more than agreeing with the chapter
  grouping; a stamp with no year is outside every span.
- **Whole checklists.** The backlog manager's reading, recorded in the issue: a checklist partly
  inside the goal is gathered whole. Cutting a checklist to the goal would make an album entry
  something other than a checklist and break ADR-0045 §2's unit.
- **The album's own kinds replace the goal's and every line's.** The owner's decision was "default
  to the goal's, changeable per album"; a per-album choice that still deferred to lines would be a
  third level nobody could predict from the screen.
- **Only *outside the goal*, no "added by hand" chip.** The mockup drew both. There is no stored fact
  saying how an entry arrived, and the two cases need the same thing from the collector — look, and
  remove or leave — so one derived mark covers them. Storing the origin would be a column kept true
  by every write for the sake of a second label.
- **`NO ACTION` rather than `RESTRICT`** on `album.collectionAreaId`. `RESTRICT` is checked
  immediately, row by row, and deleting a collection cascades to its areas and its albums in one
  statement — the order between them is the database's. `NO ACTION` is checked at the end of the
  statement, when both are gone. Prisma's `Restrict` would have written `RESTRICT`.
- **No Unlink.** The issue asks for Link only. Deleting the goal is the one way back, and it is
  honest about what it does; an Unlink button is a small follow-up if it is ever missed.
- **Link asks first.** It changes what *Gather* means for the album from then on, so it is a
  confirm dialog that says what it adds and what it leaves, not a one-click chip.

## Chapters by area (#3262)

The second piece of *Albums by goal*. A goal of several areas makes an album of several areas, and
the owner's coming goal — *German occupations*: Luxembourg, Alsace, Lorraine, Ostland, Ukraine — has
two areas numbered 1-16 in the same catalog. One prefix for the album would print two cards called
`1-16`; one run of years would interleave Alsace 1940 with Lorraine 1940. His decision of
2026-12-15: the goal's areas become the album's chapters, each with its own title page ("każda
powinna mieć własną stronę tytułową" … "to mogą być rozdziały").

What was decided on the way, and why:

- **The word *chapter* changes owner; the code's names do not.** The layout has called a year group
  a chapter since #767 (`AlbumChapterSpec`, `chapterKey`), and `chapterHeadingKey` is stored in
  every printed card's snapshot. Renaming them would touch every card on paper for the sake of a
  word. So the area chapter travels beside the year as `section`, and only what a person reads was
  renamed: the template's *Chapter heading* labels are *Year heading*, the album screen counts *year
  groups*. The issue allowed the rename on the condition that no existing album prints differently;
  it changes labels and messages only.
- **Two tables, not the "new table and a nullable column" the issue sketches.** A merged chapter
  holds several areas, in order; that is a child table (`album_chapter_area`) or an array column
  with no foreign keys. Keys won: deleting an area must not leave a chapter naming nothing.
- **Derived, never stored** (the issue). An entry's chapter is the chapter naming the deepest area
  above its own. The cost is that an entry's area must be known for an entry with no issue — a
  checklist spanning issues — and the reading taken is its first stamp's primary area.
- **No chapter rows means one chapter, and none of the new rules.** The issue's *every existing album
  plans and prints exactly as before* was taken literally: with no rows the planner does not ask the
  stamps for a sheet's prefix, makes no title page and sorts nothing. Linking an album writes no rows
  for the same reason. The alternative — one row per existing album — would have turned on
  `sheetPrefix` for albums whose sub-areas carry prefixes of their own and changed live ranges
  nobody asked to change.
- **A sub-area's own prefix applies per sheet, and only when every numbered stamp on the sheet
  agrees** (the issue's `DE-UA-AL 1-12`). A mixed sheet stays under the chapter's: a range is one
  prefix and two endpoints, and a sheet of two posts has no honest one-prefix name but its chapter's.
- **Entries no chapter covers print after the last chapter**, their sheets under their stamps' shared
  prefix or else the album's. They exist — a goal gains a line after the album was made; an entry is
  added by hand — and the alternatives were worse: refusing to gather them breaks *gathering is
  additive*, and making a chapter silently puts a title page in the binder's plan unasked. *Make
  chapters for them* is the collector's one press.
- **Gathering still appends.** The issue says new checklists are gathered "into their chapter in
  catalog order, not at the album's end". With the chapter derived, an appended entry already prints
  inside its chapter; within it, it lands after the ones the chapter holds — the same thing an
  album has always done within itself (ADR-0045 §6: the collector's order is total, and inserting
  into it would overrule a hand order). Several gathered at once arrive in catalog order.
- **A merged chapter is put in catalog order, once, at the merge** (the issue: "a merged chapter
  orders by year, as an album does today"). Two chapters merged without it would read *Alsace 1940,
  1941, Lorraine 1940, 1941* — two chapters minus their title pages. The sort overrides a hand order
  inside the merged chapter, and only there: the merged entries are re-dealt into the places they
  already held, so every other chapter's order is untouched. It is one write, not a rule the planner
  applies on read — after it the order is the collector's again.
- **A merged chapter's prefix is the deepest area its areas share**, and its title page names each
  area on its own line. Merging Alsace and Lorraine under a common parent with a prefix gives ranges
  under the parent's; where they share none, the first numbered stamp's, as an album with no area
  prefix always did.
- **Title-page texts are written once.** The year span is the span the chapter held when the page
  was made. Rewriting it as the chapter grows would overwrite the collector's own edits to a page he
  can edit freely — and would make a printed title page diverge on every acquisition.
- **A chapter with no entries gets no title page yet.** It would be made without its years, and a
  title page in front of nothing is a sheet nobody asked for. It is made with the first gather that
  puts an entry in the chapter.
- **The symbol is usually left out.** The issue asks for "the area's symbol"; in the owner's data a
  symbol is a flag emoji, and no album face carries those glyphs — the page would open with a
  missing-glyph box. `albumFaceCovers` asks the face; a symbol it can print is printed. The place for
  a coat of arms is a picture from the library, by hand, which is what his own title pages carry.
- ***No title page* keeps the page.** The switch stops planning it; ticking it again brings back the
  page as edited. Deleting it would lose edits to save a row. Removing the page in the editor is the
  explicit way to lose it, and that turns the switch off so the page is not made again behind the
  collector's back.
- **A printed title page is always planned, and outlives its chapter's changes.** A merge or split
  remakes the *un-printed* title pages of the chapters it changed (their texts name the old
  chapter); a printed one stays in the plan and a new one is made beside it, and the divergence
  report carries the difference. *No title page* and *Remove chapter* are refused while the page is
  on a card: both would take a card in the binder out of the plan.
- ***Remove chapter* is not in the issue.** It was added because the area-delete refusal needs a way
  out — an empty area that is a chapter could otherwise never be deleted — and because a chapter
  made by *Make chapters for them* needs an undo. Removing the last chapter returns the album to the
  implicit one, which is also the only way back from a split of an old album.
- **An area a chapter names cannot be deleted.** The key cascades (a whole-collection delete must
  pass, as with `album.collectionAreaId`), so the refusal is in `deleteCollectionArea`. Letting the
  row go would silently re-derive every entry of that chapter into a parent's chapter or none.
- **Snapshots do not store `section`.** A card records what is on paper; which chapter the sheet was
  in is a fact about the album, and storing it would make every card *differ* after a reorder that
  changed nothing on it. What a chapter change does to a card — a new prefix, a year no longer
  shared — is already what the divergence report compares.
- **Chapters… saves each gesture.** There is no draft: a merge re-sorts entries and remakes title
  pages, and a dialog holding five such changes unsaved would have to preview all of it. Each
  gesture is one small transaction with one refusal message.
- ***New album* shows the chapters read-only.** The mockup draws them as chips with prefixes; merging
  before anything is gathered would need the album's entries to say what the merge means.

## The PDF (#768, ADR-0046)

`src/lib/album-pdf.ts` draws the plan and **decides nothing**. Three kinds of arithmetic and no
others: millimetres to points, the plan's top-left origin to the PDF's bottom-left one, and centring
an already-wrapped line with the measurer the plan wrapped with. A fourth kind belongs in
`album-layout.ts`; anything worked out here is something #769's canvas can work out differently.

pdf-lib 1.17.1 with `@pdf-lib/fontkit`, and the choice was **settled on printed paper before the
work started** rather than argued — a 150 mm and a 200 mm rule both measured true, boxes measured
true, a JPEG scaled to its box and not to its own pixels, diacritics through embedded TTFs with
subsetting on. PDFKit does not need evaluating again. One constraint came out of it and is
load-bearing: **pdf-lib exposes no OpenType feature selection**, so `tnum` is unreachable and a
face's default figures are the figures you get.

The bytes are in `src/fonts/album/` — 24 files, 8.7 MB, one per face id, opened by
`album-font-bytes.ts`, which is the **one** module that opens a font file and is what keeps the
measurer and the embedder on the same glyphs. Read that directory's README before touching them: it
carries the provenance, and two things that are easy to get wrong. **Liberation Sans Narrow is not
OFL** — it exists only as 1.07.x under GPL v2 with the Red Hat font exception, and shipping it was
decided rather than assumed. And #766's open coverage question is **closed by measurement**:
Liberation Serif and Sans 2.1.5 carry Greek and Cyrillic in full, checked against the collection's
whole language set (#777 — album languages, not platform languages) in
`tests/unit/album-fonts.test.ts`. One real gap remains, pinned there rather than discovered on a
card: Liberation Sans Narrow has no `ẞ`.

A **continued block is marked `[2]`, `[3]`, …** in its repeated heading, from the second sheet on.
His own pages append `(cd.)`; a number was chosen instead because `(cd.)` cannot say *which*
continuation, and bracketed digits need no per-language table — which an album carrying its own
language would otherwise have forced, that or a fifth template field.

**The mark is made in `album-layout.ts`, and this is the part to get right.** That module leaves
*how a continuation is marked* to the renderer, and the obvious reading — append it while drawing —
is wrong: the plan would have measured the unmarked heading and the drawing would put ink outside
the width the layout reserved, exactly where headings are longest, since a heading that fills its
block is the one most likely to be continued. So the string the plan measures **is** the string
that gets printed: page one charges the unmarked heading and pages two onward the marked one
(`albumContinuationHeading`, `measureHeading`), each measured as its page is made. Nothing is
circular — whether the block splits at all is settled before any mark exists. `AlbumPlacedBlock`
carries `part: number` in place of `continued`, which is the ordinal the mark is written from.

The position selector is **for live plans only**, and `album-print-rules.ts` says so: a position
means something only against the plan that produced it, so it is never stored, and #778's *reprint
this card* must reach for the printed page's catalog range instead.

Three more rules worth not re-deriving:

- A face this build no longer ships is **refused by name** when drawing, and **fallen back on** when
  measuring. The asymmetry is the point: a screen is a derivation and re-renders, a card is glued
  into a binder.
- A photo **fits, never crops**, and comes through `src/lib/storage/` as a `work` read. One that
  cannot be read leaves an empty mount and logs — refusing the sheet would cost the other forty
  boxes on it.
- Sheets are chosen by **position** (`?sheets=2-4`), which is a request and not an identity. A page
  is named by its catalog range and never numbered; these numbers are typed by the listing on
  screen, are true only for it, and are printed onto nothing.

**Nothing is stored.** The file is composed on demand from a plan that is itself a derivation, so
there is nothing to go stale and nothing to sweep. If one is ever kept it is generated bytes and
takes a TTL, per `storage-and-jobs.md`.

And the part server-side composition cannot fix: **the sheet must be printed at 100% / Actual
size**. Printers cannot print to the edge, so the dialog defaults to *Fit to page* and shrinks
everything by a few percent, and a card printed that way looks entirely normal. It is said in
`docs/user-guide/albums.md`, on the download's own tooltip, and in ADR-0046. Measuring on a screen
proves nothing — a viewer applies its own zoom.

### What re-reading the geometry turned up

#768 was told to construct the rare shapes deliberately rather than trust #767's green suite, and it
found a third bug of the same family. **"Taller than an entire page" was measured against the page
being filled.** On a chapter's first page that is short by the year heading, so a 252 mm checklist
met a 235 mm chapter page and was *split across two cards and marked Continued* on a template whose
ordinary page holds 260 mm — a block that moves whole by the stated rule. It is now measured against
`fullContentHeightMm`, an ordinary empty page, and the chapter heading gets the sheet it was
entitled to.

The shapes are in `tests/unit/album-layout.test.ts` under "on the rare shapes": a block spanning
three pages (not two — #767's splitter was wrong only from three), a chapter heading alone on its
sheet, a single oversize mount that fits nothing and must be placed overhanging, and a band unpaired
because its second block is taller than any page. Note while you are there that a band is as tall as
its **tallest** block and never the sum, so unpairing can only ever help when the *first* block
alone fits the space left.

### The shape all three bugs had

Worth stating, because #769, #770 and #778 are all about to write code of the same kind. The three
bugs this module has shipped are one bug:

- a splitter that closed over its **caller's** page variable rather than the page it had just
  filled;
- a template field read from the schema rather than from the **page frame** that was supposed to
  carry it;
- *taller than an entire page* measured against **the page being filled** rather than an ordinary
  empty one.

Each is **a measurement taken against the wrong reference, where the wrong reference is the common
case and the right one is rare.** The first page of a split is the caller's page; an ordinary page is
a full-height page; the two agree on every input anyone would think to test. A suite built from
realistic pages therefore stays green over all three, and none of them was found by running the
tests. So when you take a figure off something here, name what it is a figure *of* — and then build
the input where the two disagree.

The consequence of the third fix was **a year heading alone on a sheet**, wherever the chapter's
first page was short by that heading and the block under it needed a full one. #768 called that the
price of "a block moves whole" and left it alone. **#1497 reversed it** once the collector had it in
front of him: on a chapter's first page the block now starts under the year and splits — see *A
chapter's first page, and the card that carries the year* below. The measurement itself was not
touched, and must not be: the split under the year is its own rule (`underYear` in
`planAlbumPages`), so "taller than an entire page" still means an ordinary empty page, and the
partly-filled-page test in `tests/unit/album-layout.test.ts` is what tells the two apart.

### The second family: re-emitting what a printed sheet already holds

#778 shipped two bugs and they are **not** the measurement family above. Their shape is *the live
plan producing again something a printed sheet already accounts for*:

- a printed sheet was **filed twice** when the entries had been reordered after printing, so one card
  in the binder was listed twice, drawn twice and reprintable twice;
- a chapter whose first block is on paper **printed its year again** on a live sheet, so an album
  with every chapter printed was a run of blank year-headed cards filed in front of the real ones.

Both were unreachable until a sheet could actually be printed, which is why #767's suite was green
over them, and both look correct in isolation — the sheet really is where that block is, the chapter
really does start there.

**So: anything that steps over printed sheets must ask what they already account for.** The list so
far is position, chapter heading and stamps, and it is not obviously closed. #769's canvas and #770's
cutting list both step over them, so both should be built against an album with **every page
printed** and one whose entries were **reordered after printing** — the two inputs that separate
"stepped over" from "left out".

## Printed pages (#778, ADR-0047)

The comparison against paper, and everything a card in a binder knows about itself. **Read ADR-0047
before changing any of it**; what follows is the map.

### A printed page is a stored result, not a flag

`AlbumPrintedPage.snapshot` keeps what went onto the paper — the resolved texts already wrapped, the
placed box geometry in millimetres, the stamps and their order, the catalog range, the strip each box
was cut from, the `Photo.id` each mount printed, and the **render preset the sheet was set under**. A
renderer drawing it resolves nothing.

A `frozen` boolean on the recompute path is the bug this exists to prevent: it stops the *layout*
being re-planned while every text and every dimension goes on resolving live, so renaming an issue
would quietly change what a reprint produces. The point is that a reprint a year later is the same
sheet.

Two things fall out of that and are easy to undo:

- the **strip is copied**, not referenced — the stock is the one thing read live (#765), and a drawer
  changes;
- `album-pdf.ts` takes an `AlbumRenderPreset` **per sheet**. A card is set in the faces and margins it
  was printed in, which an album that has since changed template no longer names anywhere.

`album_printed_page_stamp` beside it is an **index derived from that snapshot in the same
transaction**, written from nowhere else. It exists because the planner asks *is this block on paper*
on every read, and answering that from the snapshots would load a few hundred pages of geometry to
look at a list of ids.

It is keyed `(page, entry, stamp)`, and that reads like defensive over-keying until you know the fact
about how he collects that it is there for: **a stamp can be on two checklists of one issue** — basic
and specialized, perforated and imperforate (ADR-0031) — and an album gathers both from the same
area. Two such checklists on one sheet is **two boxes on the card**, so it is two rows here, and the
first version of this key refused to store that sheet at all.

The same fact reaches past this table. **The unit on a card is a box, and a box is a slot, not a
stamp**: anything that counts what a card needs — #770's cutting list above all — counts boxes, or it
tells the collector to cut too few hawids and he finds out at the desk with the card in front of
him.

### The gestures, and which of them takes a position

Marking printed is a **deliberate act**; generating a PDF marks nothing. It takes positions in the
listing on screen plus `albumPlanFingerprint` of that listing, and is refused against a plan that has
moved — which is what keeps a position meaningful only against the plan that produced it.
**Reprinting takes the card's own id**, never a position; ADR-0046 §7 says why, and it is the trap
this issue was warned about.

The fingerprint covers **composition only** — the sheets, their order, and whose stamps are on each.
Not the texts, the geometry or the range: none of those changes *which card a position names*, and a
refusal the collector cannot account for is one they learn to click through.

A block's sheets go onto paper **whole or not at all**. The listing carries `runWith` so the
collector is told which sheets go together up front, and the refusal names the ones **missing from
the selection** rather than the run alone — it is not a normalisation waiting to happen, so it has to
hand back something actionable.

### `album-printed-pages.ts` reads; `album-printing.ts` writes

They are two modules on purpose. The planner reads the index, and the writer plans; one module for
both would be a cycle between two `src/lib` modules — the kind that passes every test and throws at
module initialisation in the real app (`docs/agents/platform.md`).

### The divergence report is per card, not per album

`getAlbumPrintedReport` re-plans **each printed card's own entries on fresh paper**, through the same
`albumPlanContext` the live plan uses, and diffs that against the snapshots with the pure
`album-divergence.ts`.

The obvious reading of ADR-0045 §3 — re-plan the whole album as if nothing were printed — **cascades**:
one stamp joining an early checklist re-flows every later sheet, and the report then names a dozen
cards for one acquisition. That is the failure the issue exists to prevent, arriving by a different
door. Per-card is also what the planner actually does: a printed sheet is a page boundary and the
plan resumes on fresh paper after it, so a card's content never re-flows across its edge.

Three things the reference has to get right, each of which is a measurement against the correct
reference where the wrong one is the common case:

- it **excludes stamps on other printed cards**, or a card would report its own continuation as
  missing from it, for ever;
- it **excludes stamps waiting on an open continuation**, because that divergence is answered;
- it carries the **chapter heading iff the card carried one**, or every chapter's first card would
  report its own year as newly arrived.

Cards are grouped by **a block that spans sheets**, not by a checklist two sheets share — the
difference *is* the continuation page. The signal is the snapshot's own block `part` (1, 2, 3 for a
split; back to 1 for a continuation), not the index's `part` column, which is offset so an entry's
cards stay in filing order.

The kinds are ranked `stamps`, `size`, `text`, `page` (a free page's arrangement, #1429), `template`, `photo`, and **`photo` is last on
purpose**: a picture arriving after a card was printed is real and low-value, and one bulk scanning
session would otherwise bury every genuine finding. The comparison is over **facts, not
coordinates**, and the footer is suppressed when the stamps are what changed — it names the range, so
it changes by arithmetic.

### What a card may carry

Only what stays true of the **objects** it describes. Nothing that is a function of what the collector
owns — a completion count, a valuation, an owned/wanted marker — because every acquisition would then
register as a divergence on every page carrying it.

The distinction is *printed onto the card*, not *shown about the card*, and it is as easy to misapply
in the other direction: the inherited-size, oversize and untranslated flags on the album screen and in #769's editor
have the same staleness property and are shown deliberately, because they are shown on screen before
printing and never reach the paper.

### The two answers, and the third act that is not one

- **A continuation page** — `AlbumEntry.continuesPrintedPageId`. Its stamps are *derived* (the entry's
  stamps on no sheet yet), not frozen, so a second arrival before printing lands on the continuation
  still on screen. Cleared when the continuation is itself marked printed: the choice is per
  divergence, not a setting.
- **A reprint** — `reprintingAt`. The card leaves the printed index and re-plans in full; the row
  survives to say a superseded card is still in the binder, and is discarded only when every **stamp**
  it holds is on a card not itself awaiting one — which is what makes it work when the replacement
  comes out as two sheets. A reprint nobody finishes stays that way **indefinitely and without
  nagging**. An open continuation on the card **folds away with it** by construction (the entry plans
  live and whole, and a continuation block is only emitted for an entry with something on paper); the
  flag is left standing so that cancelling restores exactly what was there.
- **Un-printing** is neither, and is loud: it throws the stored result away and says first what will
  change, from the server's account of *that* card.

### What building this turned up in the layout

Both reachable only once a sheet could actually be printed, and both now pinned in
`tests/unit/album-layout.test.ts`:

- **A sheet is filed exactly once**, where its first block puts it. Reordering entries after printing
  separates a sheet's blocks, and #767 then emitted that card twice — listed twice, drawn twice,
  reprinted twice. There is no arrangement that makes a reordered printed sheet read correctly; there
  is one that keeps it a single card.
- **A chapter whose year is on a printed card does not print it again.** Otherwise an album with
  every chapter printed is a run of blank sheets each headed with a year. #778 asked this of the
  chapter's first **block**, and #1498 found it wrong exactly where the year stood alone ahead of that
  block: marking the series dropped the year's sheet and the year reached no card at all. It is asked
  of the **card** now — below.

## A chapter's first page, and the card that carries the year (#1497, #1498)

Two issues settled with the collector on 2026-09-30, one about packing and one about paper, built
together because the second's case is what the first leaves behind. ADR-0045 §7 and ADR-0047 §4 carry
the amendments; what is worth not re-deriving:

- **Under the year, a block starts rather than moves** (#1497). `underYear` in `planAlbumPages` is a
  chapter's first page with the heading placed and no block yet. A single-band unit that does not fit
  there splits from there (`splitBlockAcrossPages`, `[2]` marks and all) — also one a full page would
  hold whole — as long as `startsHere`: its lead, heading and first row fit. A block with no rows (a
  note, an empty checklist) cannot start and moves. Anything already on the page, a note included,
  makes it an ordinary page again.
- **A keep-together outranks it** (settled 2026-09-30): a unit of more than one band that a full page
  holds moves whole off the year, as before. A pair that does not fit is unpaired and the rule applied
  to its first block — its first rows have to match for the pair to be as short as its taller block,
  or `alignBandMounts` makes it taller than any page and it unpairs by the old rule, which is how the
  first version of that test passed on the old code too.
- **Whether a year prints is a fact about a card** (#1498). `AlbumChapterSpec.headingOnPaper` and
  `headingCardId` are the caller's answers; the layout no longer looks for an opener. `planAlbumFrom`
  answers from `album_printed_page.chapterHeadingKey` — an index over the snapshot, like the stamp
  rows, written from `snapshotChapterHeadingKey` at marking and back-filled from the snapshot JSON by
  the migration. A card of one of the chapter's own blocks with that key answers it; so does a card
  with the key and nothing else, which the index claims in `byChapterHeading` (or it would read as
  orphaned) and the plan files at the head of the chapter.
- **The year's sheet is live until it is itself printed.** It is in no `runWith` (no block is on it),
  so marking the series never takes it along; `yearSheetApart` on the listing is what the dialog says
  before a mark, and `yearAlone` is how both screens and *Printed cards* name it, having no range.
- **Its reprint and its report.** A year card awaiting reprint is discarded when another card carries
  the same key — not at the next mark of anything, which the stamp-less rule in
  `discardCoveredReprints` would otherwise have done. The report compares it against the chapter's
  heading planned alone (a chapter of no blocks), and says so when no checklist of that year is left.
- **Keys are chapter keys, so two runs of one year share one.** An album reordered so 1938 appears
  twice hands year cards to the runs in turn; it is the same imprecision chapters already have (*Two
  sharp edges worth knowing*, above).

## Checklists printed within their issue (#1509)

Settled with the collector on 2026-09-30; ADR-0045's consequences carry the rule. An entry prints
`own`, `within` or `within-subheading` (`album-print-mode.ts`), null following a default derived on
read. What is worth not re-deriving:

- **Counted before it was built.** His sources set exactly this: `STAMP_H1 12` over the issue and
  `STAMP_H2 10` (Arial Italic) per variety — **44** of them, 30 in `DA.txt`, 37 with `3` under
  themselves (6 with `5`, one `1.5` between the lines of a two-line one). `PL-1945.txt:178` is the textbook case (Westerplatte, its imperforate under a
  sub-heading) and `PL-ON GG.txt:121` the one continued sheet: `(cd)` on the H1, the H2 repeated. The
  sub-heading became a **sixth type role** with its own space above and below (the collector's choice
  over reusing the heading's), and every existing row was migrated to those `STAMP_H2` figures, which
  `parseAlbumSnapshot` gives an older card too — so the migration reports nothing.
- **The issue heading is a band prefix, not a block.** `AlbumBlockSpec.group` names the run; the
  heading is measured into the height of the band under it (`MeasuredBand.prefix`), set across the
  full content width, and placed by `placeBand` / the splitter before the band's blocks. That is what
  keeps it off a sheet's foot with no rule of its own: it moves whole with the band, and `startsHere`
  under a year counts it. A separate heading block with a keep-with-next would have needed the
  keep-together fallback taught never to drop it.
- **A block's height does change when it moves, and only upward.** A run's later checklist measures
  with its own lead at the foot of a sheet and with the repeated heading on a fresh one. That is safe
  where the opposite (shrinking) would oscillate: it did not fit, so it moves, and on the fresh sheet
  it is measured again — splitting there if it must. `keepTogether` measures its bands against a
  simulated run (`RunView`) so a unit spanning two runs heads each.
- **Blocks pair only within a run** (`measureBand`'s group-key check). The heading is full width, so a
  stranger beside a run's checklist would sit under a heading that is not its own.
- **Notes and free pages are transparent to runs**; an ungrouped entry — another issue, or one of this
  issue printed `own` — ends one. Runs reset per chapter.
- **Marks are the collector's "both, each its own".** The issue heading carries the run's sheet
  (`IssueRun.sheets`, cards in the binder counted once each via `printed`); a split checklist's
  sub-heading carries its own part. A card's reference starts its run from the card's recorded
  `groupPart` (`AlbumBlockGroup.sheetsBefore`), or the reference would read `[2]` as unmarked.
- **The reference plans a card in the mode it printed**, from its snapshot's `printMode`, unless the
  entry has an explicit mode now. A default is a derivation — a checklist gathered later can move it —
  and "not reported as diverged by this change alone" is the issue's requirement; an explicit mode is
  the collector changing the card and is reported. A card stored before #1509 records no mode and
  reads `own`.
- **Headings are no longer one per headed block.** `AlbumEditorBlock.headingIndex` / `issueHeadingIndex`
  say where a block's texts are in the sheet's `headings`; the canvas's heading-to-block walks read
  them. Anything new that indexes `headings` by counting headed blocks is the bug.
- **The issue heading renders over every checklist of the issue in the album**, so every run of it —
  live or a card's reference — reads one string, even with a stamp-level token in the template.
- **The sample page's run is a chapter of its own** (#1518). His 1950–1951 pages print none and
  neither sheet had the 80–115 mm one needs, so `PL-1945.txt:178` — Westerplatte, 374a/374b under the
  issue heading, XXII under its `STAMP_H2` — is a 1945 chapter ahead of both, and the preview draws
  **three** sheets (`ALBUM_PREVIEW_SHEETS`, which a real album's preview shares). The collector chose
  that over splitting a 1950–1951 issue his pages never split, and over dropping 1950. The sample
  states no mode: `albumPreviewChapters` runs `albumEffectivePrintModes` over its entries and builds
  the blocks the way `entryBlock` does, so it shows what an album does with such an issue.
- **The code's names are not the collector's** (#1517). The role the code calls `heading` — and the
  `checklistTemplate` text it prints — is the **issue heading** on screen: the top heading of every
  series, a checklist printed as its own issue included (even one spanning issues). The role the code
  calls `subheading` is the **checklist heading**: a checklist's name under its issue. Only the
  labels moved; the columns, the role keys and `within-subheading` kept their names, so nothing saved
  changed. A new label for either role takes the screen's name, never the code's.

## The page editor (#769)

Where the collector overrules the layout. `album-corrections.ts` is the pure vocabulary and the one
piece of arithmetic; `album-editor.ts` builds the sheet a canvas draws; `page-canvas.tsx` draws it and
`page-editor.tsx` is the screen. The corrections themselves are three columns on `album_entry`, an
`album_box_adjustment` row per box and an `album_text_block` row per note
(`20260906170000_album_corrections`).

**Every correction is a delta, and that is not a style.** ADR-0045 §3 is the reason: a live page has
no row, and its identity is derived from its own contents, so anything keyed on a position would be
undone by the next stamp bought. A delta hangs on an entry, a block or a stamp — all three are rows —
and the automatic layout goes on running underneath it, which is what makes a correction survive a
re-flow. There is deliberately **no save-the-page action anywhere**, because there is no page to save.

Six things worth not re-deriving:

- **A box correction is millimetres on the *stamp*, applied before `hawid.ts` runs**, never on the
  box the rule produced. A hawid box's height is the height of the shortest strip in the drawer the
  piece fits into; correcting the finished box would draw one at a height no strip has, which is
  exactly the failure #765 exists to prevent. So the height moves in **strip steps** and the width,
  which is the cut, moves continuously — and raising past the tallest strip, or widening past a
  strip's stock length, makes the box a pocket. The screen says so, because a drag that asked for
  2 mm and got 5 looks like a bug otherwise. Pinned in `tests/unit/album-corrections.test.ts`.
- **The key is `(albumEntryId, stampId)`, because a box is a slot and not a stamp** (ADR-0047 §2). A
  stamp can be on two checklists of one issue, and an album gathers both, so keying on the album and
  the stamp would let one correction silently move two boxes.
- **`avoid` is a preference and `always` is not.** A forced break is something the packer can always
  honour; *keep with the block above* is honoured by making the unit that moves whole bigger
  (`keepTogether`), and a run of them taller than a sheet has no arrangement that satisfies it — so
  the packer **drops** the preference rather than looking for one. That is also why `avoid` needed a
  look-ahead at all: this packer never goes back for what it has already placed. **A dropped
  preference is reported**, on the block and on the sheet: a constraint dropped silently is one the
  collector finds out about with the card in his hand, which is the same argument the inherited-size
  and oversize flags are shown under. `AlbumPlacedBlock.separated` is read off the **page** — a block
  that got what it asked for has the block it wanted above it, so the sheet is not empty under it —
  rather than off the packer's branches, so every way the preference can be dropped arrives the same
  way. A continuation sheet of a split block is excluded: nothing was separated that anybody asked to
  keep together.
- **`breakInside: avoid` — *keep this checklist whole on one card* — is deliberately not built.** It
  is a different control rather than a narrower reading of the pair above, the issue does not ask for
  it, and #768 already made a split block legible with the `[2]` marks. If it is wanted it will be
  asked for after a split series comes off a printer, which is the right moment to design it.
- **A note is anchored to an entry, not positioned among them, and the anchor carries a side.**
  *After X* and *before Y* are one gap today and two different ones the moment the album is
  reordered, and a note that **opens a chapter** is the case that separates them: written as *after
  1949's last checklist* it slides into the middle of 1949 the first time a gathered checklist is
  dragged in there. Null + `before` is the head of the album, null + `after` is the end of it, and
  both are steadier than naming the first or last checklist. `SET NULL` is what a removed anchor
  does — a note that jumps to the head is loud and one drag from being right, where a note deleted
  with its anchor is the collector's own words gone. (The side arrived one migration later,
  `20260906180000_album_text_block_side`, which also renamed the column rather than leaving a name
  that lies half the time.)
- **The gesture reads as a sequence; the model stays an anchor.** Dropping a note's heading on a
  block files it *before that block*, which is what a collector expects from dragging — and it is
  also what makes the note travel when that block is later dragged somewhere else, which a position
  in a shared ordering space would not.
- **A note on a card may be edited and may not be deleted**, and the asymmetry is the point rather
  than an oversight. Editing is the same shape as renaming an issue: the snapshot cannot change, the
  live row goes on being live, and #778 reports the difference (`album-divergence.ts` names it *a
  note* rather than *a checklist heading*, which needed `kind` on the comparable block). Deleting
  would take the card's own account of the note away with it, and `diffAlbumPlanPages` now reports
  a note on a card that the album no longer has — the one thing that could otherwise vanish into
  silence, since a note carries no stamps for the stamp rules to catch.
- **A live note at a chapter's head does not decide its year.** It sits in front of a printed first
  block and was on no card; when #769 read the chapter's *opener* off the blocks, taking the note for
  it would have printed the year a second time in front of the card that carries it — ADR-0047 §4's
  family arriving through the editor. Since #1498 no block decides it: the plan asks whether a card
  carries the year (below), and a note in front changes nothing.
- **A note names its own sheet** (`album_text_block.printedPageId`), the same seam
  `AlbumEntry.continuesPrintedPageId` is, and the *index* answers which sheet that is
  (`AlbumPrintedIndex.byTextBlock`) so a reprint brings the note back with the checklist beside it.
  Two smaller consequences fall out and are easy to lose: a sheet carrying nothing but a note has no
  stamp rows, so it would read as **orphaned** without being claimed in the index, and it joins no
  card group in the divergence report without `printedCardGroups` being told about it. Both are
  handled; a third of the same shape is what to look for next.

**A row break is a box's, not a position's** (#1214). `album_row_break` is presence-only and keyed
`(entry, stamp)`; `album-plan.ts` puts it on the box as `rowBreakBefore`, and `measureBlock` closes the
row in front of that box. Four things worth not re-deriving:

- **Its own table, not a column on `album_box_adjustment`.** That row is *this piece of hawid is a
  different size*: both deltas zero deletes it and *undo every box correction* clears the entry's
  rows. Either rule would silently take a break with it.
- **It only adds a row.** The break is a second reason to open a row and never a reason to keep one
  open, so the row after it is packed by the same width test and still wraps. On a block's first box
  it changes nothing — the editor's `rowBreakable` is false there, and the tab and checkbox are not
  offered, so neither promises a break the layout would ignore. `rowBreakable` indexes the **block's**
  boxes, not the sheet's: the second sheet of a split checklist opens on a box that is not the
  block's first, and a break on it is real.
- **Natural width is the widest hand-broken row.** Band pairing refuses a block that would have to
  *wrap* to fit its share, and a row the collector ended himself is not a wrap. So a checklist broken
  five and five can now pair where the same ten on one line could not. That is the rule read
  honestly, and it is pinned in `tests/unit/album-layout.test.ts`; do not "fix" it back to the sum.
- **A stamp that leaves the checklist leaves its row behind, inert** — the same as a box correction.
  The plan reads breaks only for the stamps a block holds, so the page is right; a stamp that later
  rejoins gets its break back. A cascade from `checklist_stamp` was the obvious alternative and is
  wrong here: `putStampOnChecklists` rewrites a stamp's memberships by delete-and-insert on every stamp
  edit, so it would wipe every break on the stamp whenever the stamp was saved.

A printed card is untouched: the snapshot stores placed geometry and copies box fields by name, so no
flag reaches it, and the divergence report compares facts rather than coordinates, so a break set
later is not reported against a card. The PDF needs nothing — it draws the plan.

**A series on its own line is the row break one level up** (#1421). `bandBreakBefore` is a presence-only
column on `album_entry` and `album_text_block`, and `measureBand` ends a band's run at a block carrying
it, exactly where it already ended one at `breakBefore: always`. Three things worth not re-deriving:

- **It removes one pairing and adds nothing else.** The block opens the next band, where the block
  *after* it may still pair with it; it is not a page break, so a block that no longer fits once it
  has moved down goes to the next sheet whole by the ordinary rule — no branch of the packer knows
  about it beyond `measureBand`.
- **Offered only where it means something**, as `rowBreakable` is: `AlbumPlacedBlock.beside` records
  that `placeBand` put a block beside another, and the editor's `bandBreakable` is *beside, or already
  set* (so it can be set back), never on a continuation sheet and never on paper. `beside` rides into
  a new card's snapshot with the other placement facts; nothing compares it.
- **The canvas tab sits on the block's own top-left corner** — its heading's, else its first box's —
  with #1214's visual language: a bracket when set, a hollow or filled square on the selected block.
  The write sends the one field, for the reason every canvas gesture here does.

A printed card is untouched for the row break's reasons, and the reference a card is compared against
carries the flag like any other correction, so only a change of *facts* on the card — a series pushed
off it — would be reported.

**A reorder is carried in state and drawn; the mark and the drop read one function** (#816). The
three millimetre gestures ride in `CanvasDrag` and the canvas draws them, but reordering was held in
a `useRef` — which by design does not re-render, so between press and release nothing knew a drag was
happening and nothing could be drawn. It is `useState` now, and deliberately **not** folded into
`CanvasDrag`: that shape is millimetres already moved, it has a second writer (a figure typed in the
panel), and it is read on release to commit a number, none of which a reorder has. What the mark
means is `src/lib/album-drag.ts`, pure and unit-tested, and it is the **same** `insertBefore` the
screen writes the order with — a mark under the pointer is a promise about what the drop will do, and
the only way that promise stays true is for the drawing and the writing to read one function. Three
things fall out of it and are the whole of the visual language: **insert-before, never swap**, so the
mark is a bar in the gap in front of the target rather than a second highlighted box (two boxes lit as
if they exchanged places would teach a rule the app does not follow, and the collector would predict
the wrong result every time and be right about the picture); **a note is filed, not positioned**, so
carrying one shades the block it would be filed against instead of drawing it a slot in a sequence it
is not in — deliberately the *less* specific mark, since a note dropped on one filed elsewhere joins
that anchor without promising a place among its new siblings; and **no mark means nothing happens**,
which is what a box carried over another block's boxes and a checklist carried onto a note both get.
The canvas also sets `user-select: none` **always** rather than only while carrying: it is a drawing
surface and not a document — a press-and-move over it selected the catalog numbers under the boxes —
every word on it exists as a row elsewhere, and a rule that only holds during a gesture is one more
thing to keep in step.

**The client does not measure.** `album-editor.ts` ships the *results* of measuring — the wrapped
lines, each run's band, its line height and its `albumBaselineOffsetMm` — and the canvas positions
what the renderer positioned. The one thing that is genuinely the browser's is centring an
already-wrapped line with `text-anchor="middle"`, which is a **paint** difference: `cssStack` names
the metric twin of each embedded face first, and nothing about where a block breaks depends on it.
Dragging is a geometric offset and typing feeds the same offset; both commit server-side, which
re-plans.

The sheet is drawn in **literal ink and paper** rather than semantic tokens, and the box flags with
it. That is `ui-patterns.md`'s stated exception — the reading label on a scan (#598) — for the same
reason: everything inside the frame has to stay legible over white paper and printed ink in either
theme, and a token that inverts would make dark mode mean a black album page. Everything outside the
frame is tokens.

**The screen is a workbench and takes the window** (#815). It shipped inside a `maxWidth: 84rem` with
its three columns each capped at `maxHeight: 42rem` — the only such width cap in the application, on
the one screen whose whole subject is looking at a sheet of paper at 1:1, and three constants that
had to be kept in step to stay level. Both are gone. The root is the shape every other screen here
has (`padding: 2rem`) turned into a **column**, and the card takes what the heading leaves —
`flex: 1` with a floor, the card spelling the lot builder (`offers/lot-builder`) and the Copies list
share — the card, not the root around it, as the next paragraph explains. **The columns then have no height of their own**: stretched to one card, they
cannot disagree about how tall they are, and each scrolls its own contents — the sheet list, the
canvas (297 mm of paper never fits a window) and the inspector. What is deliberately kept is the
`48rem` **measure on the explanatory paragraph**: a line length limit on prose is a different job
from a cap on a layout, and sweeping it away with the cap would be the same mistake in the other
direction. The 13rem and 20rem side columns are column widths, likewise kept.

**`height: 100vh`, not `minHeight` — and the floor was never the thing that made the page scroll.**
The first cut of the above wrote `minHeight: 100vh`, the shape every other screen here has, and
reported the floor as the deliberate degradation for a short window. On this screen that produced the
opposite of a workbench: the whole page scrolled and the sheet list and the inspector went with it,
which is the amendment the user filed against #815 after looking at it. **A floor leaves the column's
height indefinite, and `flex: 1` in an indefinite column has no space to distribute once its content
passes the floor** — so the card sized to its own content instead, and its content is a sheet of A4 at
1:1, 1122 px. The `24rem` floor
had nothing to do with it and could not have: it only bites below a window of about 580 px, and the
card was three times that. **The lesson generalises past this screen: `minHeight: 100vh` and
`height: 100vh` are not a strict/lenient pair. One of them hands a flex child a share of the window
and the other hands it nothing**, and the difference is invisible until a child is taller than the
window. **Which one a screen wants is decided by what scrolls on it** (#838). Where the regions scroll
*themselves*, as here, the root takes `height`. Where the **document** scrolls and the parts that must
stay put pin with `position: sticky` — every list screen, and the lot builder, whose proposal is a
hundred copy rows under a sticky area rail and a sticky figures band (#358) — the root keeps
`minHeight`: a card taller than the window is the design there, not the bug, and `height` would clip
it. The lot builder was once cited here as this screen's precedent and filed as carrying the same trap;
it carries the list screens' construction instead, and says so beside its root. The floor stays,
lowered to `18rem` so the exception is rarer still (below roughly 480 px of window), and the overflow
now goes to `overflow: auto` **on the screen's own column** rather than to the document: the app
sidebar stays put, and the browser never grows a second scrollbar beside the canvas's own.

**The canvas viewport centres `safe`ly** (#820). It is a centred flex container that also scrolls,
and that pair is a trap: a sheet wider than the viewport — a narrow window at 150% or 200% — is
pushed out on *both* sides, and only the right side can be reached, because a scroll container will
not scroll to a negative position. The left edge of the page was simply unreachable. `justify-content:
safe center` falls back to start alignment exactly when centring would overflow and leaves a sheet
that fits centred, so it costs nothing in the ordinary case. It is the only scroll container in the
application that centres its content on the overflowing axis; there is nothing else to fix here, but
it is the shape to recognise if another screen ever grows one.

### A stamp's size, set from a box (#1309)

The editor flagged inherited and missing sizes (#763) and could not settle one. `StampSizeSection` in
`page-editor.tsx` now does, for one box, and a block's heading or a shift-click selection does it for a
group. **Nothing new decides a size**; what is worth not re-deriving is which existing piece each half
is and why:

- **The size is the stamp's, never a box correction.** It goes to `Stamp.widthMm` / `heightMm` and so
  reaches every album; #769's `album_box_adjustment` is untouched and stays a separate panel section.
  The write is followed by `router.refresh()`, which *is* the re-plan — the client does not plan, so
  there is no preview of the new page to draw.
- **One box writes one stamp, through `writeMeasuredStampSize`** — measured, preset or typed alike.
  Its `confirm` gate is *replacing a size asks first* (#1290), and there is no *measured* flag to tell
  the three apart (#763). The variant subtree is deliberately **not** written here: that is the apply
  dialog's rule (ADR-0048 §7), and it is reached from a group.
- **Measuring opens `PhotoMeasureDialog`, not a copy of it.** The photos come from
  `getStampSizeSources` (`stamp-measured-size.ts`): the stamp's own, then `listStampCopyPhotos`, and
  only those with a `measureFrame` — a photo whose scale cannot be known would open with no tools, so
  offering it as *measure on this* would be the panel promising a scale. `unmeasurable` counts the rest
  so the panel can say which reason it is (no photo, or no frame).
- **A group is #806's dialog with a `{ kind: "stamps" }` subject**, so the preview, the unchecked
  overwrite box, the subtree and *the written count matches the preview* are that dialog's and its
  integration suite's, not re-proved here. A block means **its boxes on this sheet**
  (`blockBoxesOnSheet`, the canvas's cursor walk), read literally from the issue's *a checklist's
  stamps on the page* — a checklist split across sheets gives each sheet's part, not the checklist.
- **A selection is a list of slots, a write is a set of stamps.** `album-selection.ts` (pure, unit
  tested) keeps `box` for exactly one and `boxes` for two or more, so the handles, the row-break tab
  and measuring stay single-box without every reader counting; `sizeSubjectStampIds` collapses a
  stamp's two boxes (two checklists of one issue, ADR-0047 §2) to one write. Shift-click selects and
  lifts nothing, or the press would start a reorder. A printed sheet ignores the modifier and shows
  its read-only panel, so nothing here is offered on paper.

### Untranslated texts: the flag was built, and nothing it could see was printed (#1308)

#769 shipped the fallback flag through `templateFallbacks`, and it worked — for **entity tokens on a
copy**. The default album texts are `{year}`, `{year}, {issueDate}. {checklistName}`, `{catalog::}`
and `{pageRange}`, and the running head is `Album.name`: the only words a default sheet prints were
a **container fact** and a plain column, neither of which can report a fallback. So on the
collector's albums the flag had nothing to say, which is indistinguishable from a flag that is not
there. Count what the templates actually print before trusting a feature that inspects them.

- **`{checklistName}` is translated** (`checklist-name.ts`): the checklist's own translation
  (`ChecklistTranslation`, a `TranslatableEntity` now), else — while its name is still its issue's
  name, which `ensureIssueChecklist` makes it — the **issue's** translation, else a gap against the
  issue (following it) or the checklist (named by hand). The issue first because it is the
  translation that also reaches listings; the checklist's own wins so nothing typed is ignored.
- **Container facts report through the context**: `ListingTemplateContext.fallbacks` carries the rows
  for `{albumName}` / `{checklistName}`, and `resolvePlaceholder` reports them through the same walk as
  any token — so a group that resolved to an earlier alternative flags nothing. `textGaps` has to pass
  the **values** too: a token that renders empty reports nothing, and a walk without the values is
  exactly that (the first cut shipped it, and the integration test caught it).
- **The running head is flagged as the area's gap** (`AlbumPlanContext.titleGaps`), only while the
  name is still the area's default-language name — filling it offers the rename (#1311), it does not
  perform one. **Notes are not flagged**: they print the collector's words verbatim and cannot fall
  back.
- **The album-wide figure** (`AlbumEditorData.untranslated`) draws every live sheet through `liveSheet`
  without pictures and counts placed texts, so the number and the dotted outlines are one claim.
  Printed cards are left out: a translation filled in later is their divergence, not their gap.

### The box gaps in the page editor (#836)

`boxGapXMm` / `boxGapYMm` are the one pair of preset values settable from the editor, in the sheet's
own panel (nothing selected). **Only these two, and that is a decision rather than a start**: a gap
is the one preset number judged by *looking at the page* — page size, faces, point sizes and texts
are read and typed, and have **Page template…** (#1215) for that. The other thirty-odd numbers do not
follow them here; if a general editor beside the sheet is ever wanted it is its own issue.

What is worth not re-deriving:

- **The same album copy, through a narrower write.** `updateAlbumBoxGaps` writes the two columns and
  nothing else, not `updateAlbumPreset` with a preset built from the editor's read — that would put
  back any value changed under *Page template…* in another tab since. The template is not read and
  not touched, as in #1215.
- **The same count before the save.** `updateAlbumBoxGapsAction` counts over the album's current
  values with the two gaps substituted, answers `confirm` exactly as `updateAlbumPresetAction` does,
  and a printed card reports the new gap as a `template` divergence. Rows re-fill under a gap, so a
  card set under the old one no longer matches the plan: there was no reason for a gap to skip it.
- **One parser.** `parseAlbumBoxGaps` is what `parseAlbumRenderPreset` itself reads the gaps with, so
  the editor cannot accept a figure the template form would refuse.
- **In the sheet's panel, not beside the zoom.** The zoom row changes how the sheet is looked at and
  stores nothing; a gap is stored, re-plans every sheet and may ask about printed cards first.
- **Typed, never dragged, and no preview.** Every other correction here is a geometric offset the
  canvas can draw before release. A gap re-fills rows — a box moves up a row or onto the next sheet —
  which no offset on the current plan depicts, and a mark promising what the drop does not do is
  what #816 took out of this screen. The client does not plan, so the re-plan on save is the preview.
- **Saved when focus leaves the pair**, or on Enter — not when it moves between the two fields, which
  would save half an edit and could raise the printed-cards question mid-typing.
- A printed sheet shows its own read-only panel, so the fields are not on it; an album with every
  sheet on paper has them only under *Page template…*, which is the honest place for a change that
  can only produce divergence.

### Stamp photos from the page editor (#1307)

`printPhotos` is the second preset value the sheet's panel sets, for #836's reason: whether a page
prints its photos is judged by looking at it. **It is the printed setting, not a view** — the PDF
reads the same column — and **only on or off**: `photoOpacityPercent` stays under *Page template…*.

- **The same door as the gaps.** `updateAlbumPrintPhotos` writes one column and
  `updateAlbumPrintPhotosAction` counts over the album's current values with that one substituted,
  answering `confirm` as #836 does. A card reports the switch as a `template` divergence and keeps
  the value it was set under.
- **The canvas follows at once, which moved the gate.** `liveSheet` used to ship `photoId` only when
  the album printed photos, so switching them on had nothing to draw until the re-plan came back. It
  now ships the id always, and `page-canvas.tsx` draws it only when **the sheet's preset** prints
  photos — the editor hands the canvas its sheet with the switch's state in the preset, and puts it
  back when a save is cancelled or refused. The template preview (#795) is gated the same way, by the
  preset being edited.
- **A printed card is gated by its own preset**, as the PDF already was. Before this a card set
  without photos was drawn on screen with them, because the snapshot records the picture each mount
  had whether or not it printed — a small disagreement between the screen and the paper that moving
  the gate closed.
- **Saved on the click**, where a gap waits for focus to leave: a switch has no half-typed state.

### Where a sheet puts its content (#1419)

`verticalPlacement` is a preset value — `top` | `center` | `justify` | `center-justify`, confirmed with
the collector against a sketch of all four — and `pagePlacement` on `album_entry` and
`album_text_block` overrides it for one sheet. `albumBandOffsetsMm` and `albumEffectivePlacement` in
`album-layout.ts` are the rule; `placeContent` applies it as a sheet is emitted. What is worth not
re-deriving:

- **Only the leftover moves, after packing.** A sheet is filled exactly as before and the space left
  at its foot is then spent, band by band. So no placement can move a block onto another sheet, `top`
  is byte-for-byte the old plan, and the four options are four drawings of one plan. Packing against a
  placement would have made "does not fit, so move it whole" depend on it.
- **The unit that moves is a band, not a block.** Blocks sharing a band move together, or #779's
  mount alignment would come apart under `justify`. Each sheet's share of a split block is a band of
  that sheet (`openBand` in the splitter) — the one caller that is easy to leave out, and the unit
  suite has a case that fails without it.
- **The body is `content`, and the frame never moves**: the running head, the chapter heading (the
  body of a chapter's first sheet starts under it) and the footer. A block's lead stays part of its
  height (ADR-0045 §7), so "the first series at the top" means where `top` puts it.
- **One band has no gap between series**, so `justify` acts as `top` and `center-justify` as `center`
  — the issue's rule, and `AlbumPlannedPage.placement` records the placement *as it acted*.
- **The override is on the block that opens the sheet**, never on the sheet, for ADR-0045 §3's
  reason: a live sheet has no row. `page.blocks[0]` is the opener — the first block placed, which is
  the left one of a band. A block that stops opening a sheet stops placing one; a split block opens
  each of its continuation sheets too, and they share its override. The editor's sheet panel names the
  opener so the collector knows what the choice travels with.
- **A printed card is compared on its placement as it acted, not on the preset word.**
  `verticalPlacement` is left out of the preset comparison (`COMPARED_ELSEWHERE` in
  `album-divergence.ts`) and `AlbumComparablePage.placement` is compared instead, as a `template`
  divergence. Otherwise a card holding one series, or opened by a block with its own override, would
  report an album change that moves nothing on it — and #1215's count would say so before the save.
- **A card stored before #1419 reads as `top`.** `parseAlbumSnapshot` fills the preset value and the
  page's placement in rather than bumping `ALBUM_SNAPSHOT_VERSION`: the reading is certain, and a
  version bump would refuse every card already in a binder.
- **Not previewed on the canvas before the save**, as the gaps are not (#836): the leftover is the
  server's to measure, and the re-plan on save is the preview. The PDF and the canvas both draw the
  placed plan, and the integration suite reads a mount's translation back out of the PDF's content
  stream to hold them to it.

### The gap between a box and its label (#1420)

`labelGapMm` is an ordinary spacing value in the preset — template and album columns, parsed at
`MIN_SPACING_MM`–`MAX_SPACING_MM` like its neighbours. What is worth not re-deriving:

- **Today's gap was 0, and the default is 0.** A label's rect has always started on the row's mount
  band edge; the air a reader sees above the letters is the face's own leading. So "tighten it on a
  crowded page" has no room below the default. Asked on 2026-09-28, the collector chose **0–100 mm,
  like the other spacing values, over a negative floor** that would let a label reach into the mount.
- **It is per row, on `MeasuredRow.labelGapMm`, and only where the row prints a label.** A row whose
  labels are all blank (or `labelPosition: "none"`) reserves nothing, for the same reason a blank
  label reserves no line. Row height, the above/below placement and #779's band alignment all read
  that one figure, so a labelled mount beside an unlabelled one still centres.
- **It is layout, so it re-plans.** Rows grow, and a series can move to the next sheet; a printed
  card reports it as a `template` divergence through the ordinary preset comparison.
- **A card stored before #1420 reads as 0** — `parseAlbumSnapshot` fills it in, as it does
  `verticalPlacement` (#1419). Without that every older card would report `Label gap (mm)` as changed
  (`undefined !== 0`) the moment the build shipped.

### The space around the page headings (#1426)

`titleSpaceAboveMm` / `titleSpaceBelowMm` and `chapterSpaceAboveMm` / `chapterSpaceBelowMm` are
ordinary spacing values — template and album columns, `MIN_SPACING_MM`–`MAX_SPACING_MM`. What is
worth not re-deriving:

- **The chapter heading had no space of its own; it borrowed the checklist heading's.** The issue
  read it as fixed, and it was not: `headingSpaceAboveMm` / `headingSpaceBelowMm` moved both. The
  collector chose four new values over two (2026-09-28), so the chapter heading is now decoupled. The
  migration copies each row's own heading figures into its chapter columns and then drops the column
  default, so nothing moves and every writer states all four. `DEFAULT_ALBUM_PRESET` gives 8/5, the
  heading's own defaults.
- **The title's space is part of the frame** (`pageFrame`), so it comes off every sheet, not only a
  chapter's first — a page's content height has to be the same on every page. A title that is not
  printed reserves none of it, as a blank chapter heading reserves none of its own.
- **It composes with #1419 without a line of its own.** The headings are the frame and never move;
  `content` already starts under the chapter band, space below included, so placement spends the
  leftover inside that.
- **A card stored before #1426 reads its chapter values from its own heading values**, and its title
  values as 0 — `parseAlbumSnapshot` fills them in, as it does #1419's and #1420's. Filling the
  chapter values with the defaults instead would report a change on every card whose album had moved
  its heading space.

### The page frame and its corner ornaments (#1427, ADR-0057)

The frame is **paint, not layout**: `borderGapMm`, `frameOrnament` and `frameOrnamentSizeMm` move no
block, so none of them re-plans a sheet — they still report on a printed card, as template values.
What is worth not re-deriving:

- **`album-frame.ts` places the whole frame, for the PDF and the canvas alike.** Before #1427 each drew
  the double rule itself and they disagreed (1.2 mm on paper, 1 mm on screen) — the preview's
  confident-wrong-answer family, sitting in plain sight in the one piece of paint nobody measured.
  Anything added to the frame goes there, never into either renderer.
- **The drawing carries its alignment**, decided with the collector against his `Classic` frame: the
  ornament's (0, 0) sits on the frame's centre line (midway between a double rule's pair), the longer
  side of its `viewBox` is the size, it is **mirrored** (not rotated) at the other corners, and the
  rules stop at the far edges of its `viewBox`. So a built-in has to run an arm along each axis right
  out to its `viewBox` edge — `tests/unit/album-ornament.test.ts` pins that for every built-in, and it
  caught the vine's leaf spilling past its own frame while the set was being drawn.
- **An upload is read once into four-command outlines** (`album-ornament-svg.ts`) and never parsed
  again; both renderers draw the outlines, so nothing uploaded reaches a browser as markup. The reader
  refuses what it would have to guess at (text, `<use>`, gradients, transparency, dashes, clipping) by
  name — widen it only with a renderer for the thing, not by passing it over.
- **A printed card copies the drawing** (`AlbumPageSnapshot.frameOrnament`); the preset keeps only the
  name, which is what `presetDifferences` compares. The name must stay a primitive: that comparison is
  `!==`, and an object in the preset would report every card diverged on every read.
- **Uploads are immutable and deletion is refused while a template or album names one.** A live sheet
  naming one that is nonetheless gone draws without it on screen and is **refused** by the PDF, the
  face rule (ADR-0046 §5) applied to corners.
- **Existing rows were migrated to `none`**, and a card stored earlier reads as `none` at 1.2 mm; a
  **new** template (and an album made without one) starts with the Rosette at 25 mm — his
  `Classic.txt` is `IMAGE_SCALE(0.12)` of a 212 px corner, 25.4 mm.

### The album title in the frame line (#1428)

`titlePlacement` (`below-frame` | `in-frame`) and `titleFrameGapMm` are template values. The one part
of the frame that is **layout**, so it is split along the line #1427 drew: `pageFrame` in
`album-layout.ts` places the title, and `albumFrame` breaks the rule around the rectangle it is handed.
What is worth not re-deriving:

- **The gap is measured, not invented.** His `_*.txt` includes lay a `white.jpg` over the rule
  (`STAMP_ADD_IMG (73.0 10.0 …)`), each sized by hand per title, so the width in the source is not the
  gap. Measured off the printed `PL-1928.pdf` at 600 dpi instead: the rule stops 67.0 mm apart around a
  57.1 mm *Rzeczpospolita Polska* — **5 mm** each side, the default. The title's ink is centred on the
  pair's midline to within 0.25 mm, which is what "centred on `albumFrameCentreMm`" reproduces.
- **The title's rectangle is exactly its widest line**, centred on the sheet (not the content area —
  the frame is symmetric about the sheet). The renderers centre each line inside it as always; the frame
  reads the same rectangle, so the gap and the letters cannot disagree. A printed card stores the
  rectangle in `page.title`, so a reprint breaks the rule where the card did.
- **Where the content starts was the collector's call** (2026-09-28): the top margin, unless the title
  reaches below it — then under the title with `titleSpaceBelowMm`. Built as the floor
  `max(marginTop, titleBottom + spaceBelow)` rather than the conditional jump, so the content never moves
  a whole spacing value for a tenth of a millimetre of title. `titleSpaceAboveMm` is not read.
- **`albumTitleInFrame` is the one predicate**, shared by the plan and the frame: `in-frame` **and** a
  rule with weight. No rule — ornaments alone included — places the title below exactly as before.
- **A frame of rules alone turns into `paths`** when broken: one open stroke per rule from the gap round
  to the gap, mitred, so its corners meet as the rectangle's did. Separate lines would leave butt-ended
  notches at the corners. Without a gap it is still `rects`, byte for byte what it was.
- **Divergence is the ordinary preset comparison** — the labels derive to *Title placement* and *Title
  frame gap (mm)*. A card stored before #1428 reads `below-frame` and 5, the migration's values.

### The footer placed on its own (#1457)

`footerPlacement` (`inside-frame` | `in-frame` | `below-frame`), `footerOffsetMm` and
`footerFrameGapMm` are template values, in the *Frame* section. Raised because the only way to print
the footer below the frame was a bottom margin smaller than the frame's inset, and #1419's placement
then spread the content down to the frame: the footer was the foot of the content, so moving it moved
the content area. What is worth not re-deriving:

- **The offset is measured from the frame's line, not from the margin** — the collector's call on
  2026-09-28, asked as the one open point of the issue. Inside: up from the inner rule's inside
  (`albumFrameInnerEdgeMm`) to the footer's foot. Below: down from the outer rule's outside
  (`albumFrameOuterEdgeMm`) to its head. In the line it is not read. So a margin moves the content and
  never the footer.
- **One rule for the content's foot, whatever the placement**: `min(bottom margin, footer's head)`.
  Inside the frame that is the footer "reserving its own height" — today's case, the footer's head
  above the margin; below the frame and in the line it is only a guard, and the content area is the
  page less its margins. A footer inside the frame that sits in the margin takes nothing.
- **Today reproduced by migrating a per-row offset**, not by a special case: the migration gives each
  template and album `marginBottomMm − innerEdge` (rounded to hundredths, floored at 0), which puts
  the footer's foot back on the bottom margin. `albumFooterOffsetFromMarginMm` is the same arithmetic,
  and `parseAlbumSnapshot` gives a card stored before #1457 its offset through it from the card's own
  preset — a constant would report a divergence on every card whose album has another margin. A row
  that used the smaller-margin workaround gets 0 and re-plans (its footer comes inside the frame): its
  live pages were the ones the issue says are wrong, and its printed cards do not move.
- **No rule means the margin, as before**, whichever placement: `albumHasRule` is the one predicate —
  ornaments alone are not a line, as for the title.
- **In the frame line the footer's rectangle is its text's width**, centred on the sheet, and only the
  plan's `finish` can know it — the text names the page's range, rendered after the page is closed.
  `albumPlacedFooter` (`album-layout.ts`) is the one function both finishes (`album-plan.ts`,
  `album-preview.ts`) render through; inside and below it keeps the content-wide band byte for byte.
  The renderers hand the **rendered** footer to `albumFrame`, never the plan's band, and a printed
  card's is its snapshot's.
- **A rule broken at top and bottom is two strokes** (`brokenRule` in `album-frame.ts`), down the right
  side and up the left, each with its corners mitred. The walk starts after the first gap, so with
  only the top broken it is still #1428's single stroke, point for point.
- **Divergence is the ordinary preset comparison** — *Footer placement*, *Footer offset (mm)*,
  *Footer frame gap (mm)*.

### The side panel's words (#1459)

The panel had grown a paragraph under every control, several saying the same thing, and a 20rem
column in which the controls were lost among the text. It now follows the album screen's rule (#1430):
**at most one short line under a control**, and only where the control's name does not already say
it; the rest is a hover away and in `docs/user-guide/albums.md`. What is worth not re-deriving:

- **Two shapes carry it, both in `editor-styles.tsx`.** `Hint` is the one line — dotted, with a
  `Tooltip`, when it has `more` — and `PanelHeading`'s `scope` puts a *This sheet* / *Whole album* tag
  on a section's heading, with the scope's own tooltip. The tag is the one fact the paragraphs mostly
  existed to state; only the placement (`sheet`) and the two preset values (#836, #1307; `album`)
  carry one, because only there is the reach a choice between the two. A new control here adds a
  `Hint`, not a paragraph.
- **The line kept visible is the one whose absence leads to a wrong action**, and that was the test
  for each: the placement's *one band, no gap to share* (else the select looks broken — it then takes
  the line, and the opener's name moves to the tooltip), *boxes may move to another row or sheet*,
  *the height moves in strip steps*, *written onto the stamp* (a size is not a box correction), *not a
  page break*, and the two reasons measuring is not offered (#1309).
- **The printed-card note is said once**, under the album-wide controls, and only when the album has
  a card in the binder (`printedCards`, off the sheet list). The save asks before any card would
  diverge, so the line is the standing half of what the confirm says.
- **Translation rows are stacked in the side panel only** (`TranslationGapsPanel`'s `stacked`): the
  owner and the full default text on one wrapping line, the input at the panel's width below. The
  offer dialogs keep the one-line row, which has the width for it.

### Download and Mark printed from the editor (#1487)

The editor's header offers the open sheet's PDF and *Mark printed…*, the two gestures that follow a
correction. Three things worth not re-deriving:

- **The editor sends what the album screen sends.** `getAlbumEditorData` carries each sheet's
  `runWith` and the plan's `fingerprint` off the same `albumPlanOverview` the album screen lists
  from, and both screens use one `MarkPrintedDialog`. The integration test pins the editor's runs
  and fingerprint against the overview's, asked from the **middle** sheet of a three-sheet run.
- **After marking, the editor goes to the card by its id (`?card=`), never by its position.**
  A position is only true of the plan it was read from, and marking re-plans. The case #1487 met — a
  year heading alone ahead of the run, dropped once the chapter's first block was on paper, so every
  later sheet moved up one — is gone (#1498 keeps that sheet), and the rule stays: it was never about
  that one case. `markAlbumPagesPrinted` returns each card's id with the position it was marked from;
  `?card=` resolves it the way `?page=` resolves a free page.
- **A download waits for a save on its way.** A typed figure commits on blur, and the blur comes
  before the click, so a click that lands while `isPending` is held and made again once the save has
  landed. Otherwise the PDF would be the plan from before the correction just made.

## Pages without stamps (#1429, ADR-0058)

A title page, a section divider, a map, a page of notes: `AlbumFreePage` filed like a note, and
`AlbumFreePageElement` rows — pictures and texts — placed on it in millimetres. **Read ADR-0058
first.** `album-free-page.ts` is the pure vocabulary (bounds, the 300 dpi rule, centring, parsing);
`album-layout.ts` places the sheet (`placeFreePage`); `album-pictures.ts` is the library;
`free-page-panels.tsx` is the editor's side. What is worth not re-deriving:

- **No title-page kind.** The collector wanted *any page without stamps* (2026-09-28); a title page is
  one use of it. Nothing on the model says what a page is for.
- **Filed like a note, laid out as a sheet.** A `page` block is never packed: it closes the page being
  filled and gets paper of its own — **unless nothing is on that page yet**, so a year heading waiting
  for its chapter's first checklist is kept open rather than emitted alone in front of the free page.
  That condition is the one the unit suite breaks on (`tests/unit/album-free-page.test.ts`), with four
  failures, if it is made unconditional. It shares a band with nothing (`measureBand`), a keep-together
  cannot cross it (`keepTogether`), and its card never carries its chapter's year — its
  `chapterHeadingKey` is null whatever it prints (#1498), because a free page at a chapter's head is
  not the card that carries the year.
- **Within one slot a free page goes outside the notes** (`slotBlocks` in `album-plan.ts`): before an
  entry it comes first, after an entry last, so a note stays beside its checklist.
- **The chapter heading is the page's own statement** (`AlbumFreePageSpec.chapterHeading`), resolved in
  `album-plan.ts` from the run of entries the anchor is in, rather than read off the chapter in the
  layout. That is what lets a card's reference re-plan the free page **alone**: planned inside a chapter
  whose heading waits for a first block, the reference came out two sheets against a card of one.
- **Positions are stored; only the width is.** The one exception on the track to *corrections are
  deltas*, and it is ADR-0045 §3 holding: the position is on the free page, a row. Heights are the
  plan's — a text's lines, a picture's `aspect` (resolved in the plan context from the library).
- **A text's face is a role, its size its own.** `AlbumPlacedText.sizePt` / `align` are optional and
  absent on everything the layout sets itself; `albumPlacedTextFace` and `albumLineStartMm` are what
  both renderers read, and the canvas anchors `start` / `middle` / `end` at the same x. Typed line breaks
  are kept (`wrapAlbumFreeText`); an empty paragraph is an empty line.
- **The library, not a copy per element** (decided 2026-09-28). Immutable; `NO ACTION` from both the
  element and `album_printed_page_picture` — not `RESTRICT`, which would fail a collection delete
  mid-cascade. The snapshot references pictures by id for that reason and copies nothing.
- **An SVG the reader refuses is rasterised, not refused** (decided 2026-09-28). `readOrnamentSvg`
  first; on `AlbumOrnamentSvgError` `sharp` draws it at 4000 px on the long side and `rasterReason`
  keeps the reader's `reason` phrase. Only a file `sharp` cannot draw either is refused. The browser is
  served `albumDrawingSvg` for a vector — outlines written back, never the upload — and the raster
  bytes for the rest, through one route.
- **On a card, coordinates are facts** (`compareFreeElements` in `album-divergence.ts`) — the opposite
  of every other sheet. Words are `text`; the arrangement is the new kind `page` (decided 2026-09-28),
  after `text` and before `template`. A text that only re-broke must not read the same on both sides of
  the message, hence `quoted` showing line breaks as ` / `.
- **Never orphaned, and discardable.** `AlbumPrintedIndex.byFreePage` claims the card; `printedCardGroups`
  gives it a group of its own; `discardCoveredReprints` discards a stamp-less card when nothing names it
  any more — which also closed the same gap for a card holding only a note, where a reprint had stayed
  pending for ever.
- **Left off the cutting list**, live and printed (`albumCutSheets`), and absent from the template
  preview (`freePages: []` in `sampleSheetSource`).
- **The editor goes to a new page by id** (`?page=<id>`, resolved in `getAlbumEditorData`): its position
  is the re-plan's to decide, and an effect waiting for the refreshed list to name it is what the lint
  rule refused.

## The cutting list (#770)

What the collector cuts for a card, and what the album still needs bought. `album-cutting-list.ts`
is pure and does **no box arithmetic** — every width and strip height arrives already decided, by
`hawid.ts` for a live sheet and from the snapshot for a printed one — so what is in there is
counting, grouping and packing. `album-cutting.ts` is the Prisma side and does one thing beyond
reading rows: a snapshot calls the strip's stock length `lengthMm`, and that field name is the only
adaptation in the file.

It prints through the browser (`@media print`, `globals.css`), like the packing list (#643) and the
sorting slips (#565). ADR-0046's argument for a server-composed PDF is about a card whose boxes get
cut to; nobody measures a list.

Four things decided here that are worth not re-deriving:

- **The strip count is packed, not divided.** `packStrips` is first-fit-decreasing over the pieces.
  Total width over stock length under-counts — a piece cannot span two strips, so four 120 mm pieces
  need four 210 mm strips and not the three `ceil(480/210)` gives — and under-counting is the one
  direction a shopping list must never be wrong in.
- **An unmeasured box is uncuttable and does not reach the cuts.** This is the trap. A stamp nothing
  on its checklist has measured gets a *degenerate* box — the clearances and nothing else — and a
  degenerate box is **small**, so the rule finds it the shortest strip in the drawer. Read as an
  ordinary cut it is a plausible instruction to take 2 mm off the 21 mm strip. It goes in the
  no-hawid section beside the oversize pieces, for a different stated reason.
- **The demand is two figures, never summed, printed cards first.** *Marking printed* and *mounting*
  are two moments and the collector marks a sheet **as it leaves the printer** — asked and answered —
  so a card being on paper says nothing about whether its hawid has been cut. Neither single total is
  the answer: one over everything counts material mounted a year ago, one over the live sheets alone
  leaves out the run he is about to sit down with. Each printed sheet therefore carries the minute it
  went onto paper, which is as far as the model honestly goes — **the album records printing, not
  mounting**, and a rule deciding *these are mounted and those are not* would be the app inventing a
  fact it does not hold. Do not "simplify" this into one number; the two-figure shape is the finding.
- **A printed card's strip is flagged, never remapped.** A copied strip (ADR-0047 §1) can name a
  height the drawer no longer holds. The row still states what was cut — nothing reaches backwards
  into a card already made — and carries `inStock: false`, so a line the collector cannot act on says
  so. Substituting today's nearest height would be the list inventing a cut nobody made.
- **The per-sheet lists and the album demand are allowed to disagree**, and this is stated in the
  module because it looks like a bug and somebody will try to fix it: summing every sheet's cuts does
  not give the shopping list. A sheet's list is a *record for one card*; the album demand is about
  *work left*, so printed cards sit in a figure of their own. Reconciling them means either dropping
  printed cards from their own cutting lists — the one thing the snapshot keeps `sizeSource` and the
  copied strip for — or counting a card's hawid into a shopping list twice.
- **A printed card whose snapshot cannot be read is named, not dropped.** Nothing may re-derive its
  boxes from live data (ADR-0047 §1), so the honest answer is a sheet with no cuts and a sentence
  saying why. A card listed as needing nothing is worse, because only one of the two gets looked at.

It has its own route rather than a section of the album screen, and the reason is not that the album
screen prints badly: the cutting list is a **working document read at a different moment and in a
different place** — at the desk, with scissors, away from the surface where entries are dragged
around. Same reason a packing list hangs off a sale rather than living on it. And it carries **no
toggles or filters**, like every other print sheet here: paper cannot say which state a control was
in when it was printed, so both demand figures are always on the page.

The mapping from a plan page to a cutting sheet is in the **pure** module (`albumCutSheets`) rather
than in the Prisma one, and deliberately: it is where *stepping over printed sheets* is answered, and
that answer has to be reachable from a test that constructs an album with every page printed and one
whose entries were reordered after printing. Both are in `tests/unit/album-cutting-list.test.ts`,
built on `planAlbumPages` with stand-in snapshots, and neither is reachable through Prisma in a unit
test. The list reads the plan's own sequence and never rebuilds one from the printed index, which is
what keeps a reordered printed card one card.

## Configuration is seeded, never referenced

Choosing a template on an album copies its values onto the album (#308's rule, #766). It matters
more here than anywhere: editing a template must not reach back into a page that is already in the
binder. The hawid stock is the deliberate exception and is read live — it is a statement about a
drawer, and a drawer changes; what must not change under a printed page is the album's own frozen
plan (#767).

### The album's copy is edited in place (#1215)

**Page template…** on the album screen edits every one of the album's preset columns, for that album
only. Reseeding stays, and is the other act: it overwrites all forty values at once, which is exactly
what a one-margin correction must not do. `updateAlbumPreset` writes `albumRenderPreset(...)` to the
album row and reads, names and touches no template — ADR-0045 §4 in the other direction.

What is worth not re-deriving:

- **One form, two owners.** `AlbumPresetForm` (`settings/album-templates-panel.tsx`) is the template
  dialog's field set; the album dialog passes `name={null}` and `previewAlbumId`. A second list of
  thirty-odd fields would be the drift `AlbumRenderPreset` exists to prevent, so the form's field
  list also moved into the pure module (`readAlbumPresetFields`) and the parser split in two:
  `parseAlbumTemplateInput` is now the name plus `parseAlbumRenderPreset`. An album cannot be given a
  figure its template would refuse, and its preview draws only what a save would store.
- **The preview is pinned to the album**, with no sample and no picker: the values in the form belong
  to that album. It goes through `albumTemplateAlbumPreview` unchanged — live sheets only, printed
  ones stepped over and counted — and the preview action's name fallback covers the missing name
  field, which it was written for.
- **The count before a save is sheets that match *today* and would not afterwards**, decided with the
  collector on 2026-09-13. A sheet already reporting something (a picture, an earlier change) is not
  counted: this change does not mark it out of date for the first time, and a figure including it
  would say *this change* about cards it has nothing to do with. A change back to the printed values
  counts nothing either. The rule is `countNewlyDivergingSheets`, pure and unit-tested; *matches* is
  the screen's own *Still matches* — no divergences and not awaiting a reprint.
- **It is two full reports, not a comparison of presets.** `countAlbumPresetDivergence` runs
  `getAlbumPrintedReport` as the album stands and again with the new values substituted through
  `albumPlanContext`'s override. A clearance changes a card through its box sizes and strips as well
  as through the preset itself, and only the report knows which — a preset diff would be a second
  answer to the question the report already answers.
- **The acknowledgement is enforced on the server.** `updateAlbumPresetAction` takes the figure the
  collector confirmed, counts again, and answers `confirm` with the current figure unless it is zero
  or equal. A dialog forgetting to ask cannot save silently, and a card marked printed in another tab
  between the question and the answer is asked about again.
- **Reseeding gives no such warning.** It predates this and was left as it is; the count is this
  issue's, attached to this dialog.
- **#836 was not absorbed, and landed as the narrower door beside it** — see *The box gaps in the
  page editor* below. Both places write the same two columns on the album, and #836 goes through
  the same count: a gap is not different.
