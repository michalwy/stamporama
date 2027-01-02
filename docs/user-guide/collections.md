# Collections

A **collection** is the top-level organizing unit in Stamporama. All your stamps, catalog entries, and related data live inside a collection. You can own multiple collections — one for each theme, country, or whatever grouping makes sense for you.

## Creating a collection

1. Open the **Your Collections** page at `/collections` — **All collections** at the bottom of a collection's sidebar. (Signing in opens the collection you used last; see [Where signing in takes you](authentication.md#where-signing-in-takes-you).)
2. Click **New collection**.
3. Enter a name (up to 100 characters).
4. Select a **base currency** (EUR, USD, GBP, PLN, CHF, CZK, DKK, SEK, or NOK). This is the currency used for all reports, valuations, and price summaries. It cannot be changed after creation.
5. Click **Create collection**.

Stamporama generates a URL-friendly slug from the name automatically (e.g. "Polish Definitive Stamps" becomes `polish-definitive-stamps`). If you already have a collection with the same slug, a numeric suffix is added (`-2`, `-3`, …).

After creation, you are taken directly to the new collection.

### When you sign in somewhere else

In an instance where you [sign in somewhere else](authentication.md#when-you-sign-in-somewhere-else), a new
collection is started there and finished here. **New collection** takes you to that place, where the
collection's address is chosen. It sends you back to a form that shows the address, already settled, and
asks for the rest: the name, unless it was settled there too, the base currency, and whether to start with
sample data. If the button is missing, your instance does not say where a collection is started: ask whoever looks
after it.

The link you come back with is for you alone, works for ten minutes and creates one collection. When it is
no good, nothing is created and the page says why:

- **it is not valid**, or **it has ended** — start again from your account;
- **it is for another account** — sign in with that one, or start again from yours;
- **it has been used already** — the collection is there; start again to create another;
- **you already have a collection at this address** — start again and choose another address. An address only
  has to be different from those of your own collections;
- **it cannot be checked at the moment** — the place you sign in at does not answer. Try again in a minute.

## Viewing your collections

The **Your Collections** page lists all collections you own, sorted by creation date. Click any collection name to open it. The collection you open is the one signing in takes you to next time. With an account from somewhere else, the list may be [the one in your account](authentication.md#when-you-sign-in-somewhere-else) instead.

## Navigating inside a collection

Once inside a collection at `/c/[slug]`, the left sidebar shows:

- The collection name, at the top, with the [Action items](action-items.md) bell beside it and the
  button that [folds the sidebar to icons](#folding-the-sidebar)
- **Pinned**, above everything else, once you have pinned something — the screens you use nearly all
  the time and the records you are working on for weeks, always in view while the sections below
  stay folded. They sit in a framed panel of their own, so the entries under it are plainly not
  pinned. See [Pinned](#pinned) below
- **Dashboard**, first in the list — the [work waiting on you](dashboard.md) across the collection
- **Overview**, above the sections — the one screen about the collection as a whole — with
  [Collection structure](overview.md#collection-structure), its breakdown, indented beneath it
- Five **sections**, each one a heading you can fold away: **Catalog** (Issues, Stamps and the
  variant-price worklist under it, Checklists, then Areas), **Collection** (Inventory, Completeness, [Goals](collecting-goals.md), then
  Locations and Albums), **Selling** (the Offers group, the Marketplaces group, Sales), **Intake** (Intake
  documents, Auctions, and [Worth buying?](ai-suggestions.md#checking-a-lot-at-the-desk) where AI
  suggestions are on) and **Partners** (Trades, Contacts, Colnect — the screens that serve buying
  and selling alike). A subject read through more than one screen carries the extra ones indented
  under it: **Stamps** and **Offers** are themselves the list you open every day,
  with **Variant prices** and the **Lot builder** / **Series from singles** / **Listing** beneath them,
  while **Auctions** and **Marketplaces** are names over their entries rather than screens of their
  own. Each section carries a quiet colour of its own — its heading, the icons of its entries, the
  line beside its indented ones, the entry names themselves in a quieter shade of it, a hairline
  running from the section's name to the edge of the sidebar, and the highlight on the screen you
  are currently on — so the five blocks stay apart at a glance while the names still read as plain
  text. A highlighted row with a
  coloured bar down its left edge always means *this is the screen you are on*; **Overview** and the
  footer, belonging to no section, use the app's own teal for it
- Sections open and close on their heading. **The section holding the screen you are on is open and
  the others are closed**, so arriving anywhere shows that screen's neighbours and nothing else;
  click any heading to open or close it and the choice is remembered for that collection, on that
  browser. A closed heading whose section holds the current screen is shown in the accent colour, so
  a folded section still says where you are. Every screen keeps its own address either way — a
  bookmark or a shared link opens it whatever is folded
- A **row of icons in the footer**, from left to right: **All collections** (back to the
  collection picker), **Settings**, **Phone screens**, the **theme** (its icon shows the mode in
  force — a sun for Light, a moon for Dark, both for Auto — and a click switches to the next one),
  **Send feedback** — or **Report an issue on GitHub**, where the installation takes no
  [in-app feedback](feedback.md) — **My feedback**, the [reports you sent](feedback.md#my-feedback), where it does,
  and **Sign out**, with **Account** before it where you
  [sign in somewhere else](authentication.md#when-you-sign-in-somewhere-else). Hover an icon for its name. There is no quick-switch
  dropdown for collections: changing collection is a rare enough act that it does not need a
  permanent control in the sidebar's most prominent row
- The running app version, shown in muted text at the bottom of the sidebar (and again at the foot of the Settings navigation). Where the build was stamped with one, the **release date** follows it — `v0.68.0 · 2026-08-07` — and hovering the date gives the full time in your own time zone. A build made outside the release process (a local development run) shows the version alone. Beside it, **Source code** opens the program's source in a new tab, followed by the installation's [privacy policy and terms](share-links.md#privacy-policy-and-terms) where it has them

### Pinned

Hover over any entry of the sidebar — a sub-entry such as *Prepare*, *Facebook* or *Lot Builder*
included — and a **pin** appears at its end: click it and the entry is added to **Pinned** at the
top of the sidebar, in a framed panel above *Dashboard*. A record can be pinned too, from its own screen: an opening balance, a purchase,
an offer, a Facebook post, an issue or a contact has a **Pin to sidebar** button in its
header, and a sale a **pin** beside its name. A pinned record shows its list's icon and the name it goes by, such as *Opening balance #3 ·
Klaser 1*; rename the record and the pin follows the next time you open it.

- **Click** a pinned entry to open it. It is highlighted when you are on it, exactly as the same
  entry is in its own section — and it stays in its section too, so a section always reads complete.
- **Drag** pinned entries up and down to put them in the order you want.
- **Unpin** with the pin that appears when you hover over a pinned entry, or with the same pin on the
  entry in its section, or with **Unpin** on the record's screen.

*Jump to…* and **Pinned** **stay at the top of the sidebar** while you scroll the rest of the menu,
so they are always in view, folded column included. With many pins, Pinned stops growing at
about two fifths of the window's height and its entries scroll inside the panel, leaving room for
the menu below.

Pins belong to the collection and are kept on the server, so they are the same on every device you
sign in from. Pinned starts empty — nothing is pinned for you. A pinned record that is deleted
disappears from Pinned by itself; one that is only closed — a sold offer, a completed purchase —
stays until you unpin it. The phone screens have no sidebar and are not affected.

### Folding the sidebar

The button at the top right of the sidebar, beside the bell, **folds it to a narrow column of
icons**, giving the screen beside it the width; the same button at the top of the folded column
opens it whole again. `⌘\` (`Ctrl+\` on Windows and Linux) does the same from anywhere.

The folded column keeps everything within one click:

- the collection's initial at the top — hover it for the name;
- a **magnifier** for [Jump to…](quick-jump.md), opening the field beside the column (⌘K opens it
  too), and the [Action items](action-items.md) bell;
- your **pinned** entries, each as its icon — a pinned record as its kind's icon;
- **Dashboard** and **Overview**;
- **one icon per section**. Click it and the section's entries open beside the column, sub-entries
  included, in the section's colour; choose one to go there and the panel closes. Click outside it
  or press Escape to close it without choosing;
- **All collections**, **Settings**, **Phone screens**, the **theme**, **Send feedback**
  (or **Report an issue on GitHub**), **My feedback** and **Sign out** at the bottom — the same icons as the whole sidebar's footer row. The app version is
  in the whole sidebar only.

Hover any icon for its name. The icon of the screen you are on is highlighted — or, for a screen
inside a section, that section's icon.

Whether the sidebar is folded is remembered **on this browser**, for every collection, since how
much room it may take depends on the screen in front of you. Until you choose, a **narrow window**
(below 1100 pixels wide) shows the sidebar folded and a wider one shows it whole; once you have
folded or unfolded it yourself, your choice stays at every width. The phone screens have no sidebar
and are not affected.

## Settings

**Settings**, in the sidebar's footer, is where the things you set up once live — the dictionaries,
the templates, the marketplaces' connections. A screen you work in every day has its own place in
the sidebar instead.

Down the left of the Settings screen is a list of its entries, one per thing you set up, in groups
named and coloured like the sidebar's sections, so you look for a setting under the part of the app
it serves:

- **General** — Collection (currency, default language and home market) and
  Photos & storage (the storage figures and how long generated images and finished scans are kept).
- **Catalog** — Catalogs, Conditions, Certificate statuses, Faults, Formats, Valuation methods,
  Subtypes, Attributes, Size presets and Duplicate numbers.
- **Collection** — Scanners, Tags, Album templates, Hawid stock, Corner ornaments and Ref card
  templates.
- **Selling** — Collage templates, Carriers, Packing supplies, Envelopes, Buyer messages, Platforms, Allegro,
  Delcampe, Facebook and Philasearch.
- **Intake** — [Condition priorities](collecting-goals.md#condition-priorities), Bid recommendation and Auction reminder.
- **Partners** — Colnect.
- **System** — Assistant & API, [AI suggestions](ai-suggestions.md), [Email](email.md).

Every group is always open; on a short window the list scrolls on its own. The running app version
is the last line under it.

Each page starts the same way: the group it belongs to, its title, and an **ⓘ** that says in one
line what the page is for — hover it. Where one thing has several parts they are tabs across the top
of its page: **Formats** has *Formats* and *Multipliers*, and **Attributes** has a tab for each of
its four lists.

The plain forms — **Collection**, **Photos & storage**, **Valuation methods**, **Bid
recommendation**, **Duplicate numbers** and **Philasearch** — use the whole width of the window. Each setting is a **card** — its name, one
short line saying what it is, and its control — and the cards sit side by side, two or three to a
row depending on how wide the window is, so no field is ever stretched across the screen. Where a
setting has more to say, an **ⓘ** beside its name says it when you hover it, and this guide says the
rest. Two things stay apart from the cards: the **duplicate report** runs across the page under the
Duplicate numbers card, and **Philasearch** is its [platform](platforms.md)'s settings, under a row
of the platform's figures.

Every page has an address of its own, and so does each tab — `settings?tab=formats&part=multipliers`
— so a bookmark opens exactly what you were looking at. Addresses saved before the entries were
split keep working: they open the entry that inherited the content, or, where one page became
several, the first of them (`?tab=conditions` opens Conditions, `?tab=albums` opens Album templates).

### Finding a setting

A setting is not always on a page named after it — how long images are kept is on **Photos &
storage**, the base currency on **Collection** — so above the list is a **Find a setting…** field.
Type part of a name and the list narrows to the entries that have it, each showing under it the
field, section or tab that matched: *currency* leaves **Collection** with *Base currency* under it,
*multipliers* leaves **Formats** with its *Multipliers* tab. Several words narrow further, and the
entry's own name counts, so *allegro profiles* finds Allegro's listing profiles rather than
Delcampe's. A few settings are also found by a word the page does not use — *retention* finds both
periods on Photos & storage.

Click a match to open its page at it: on the right tab, scrolled to the field, which is marked for a
moment. **Enter** opens the first match. **Escape** clears the field and brings the whole list back.
The search stays while you move between pages, so you can try the next match.

The search looks at what a page shows as it opens — its section headings and its fields — and not
inside dialogs or at the rows of a list: *Mint Never Hinged* is one of your conditions, not a
setting, so it finds nothing here.

### Pages with a list

The dictionaries in Settings — the **Catalog** group's Catalogs, Conditions, Certificate statuses,
Formats (and its Multipliers), Subtypes, the four Attributes lists and Size presets, and beside them
Scanners, Tags, Hawid stock, Corner ornaments, Carriers, Packing supplies, Condition priorities and the token list on
Assistant & API — are a **list beside the selected row's detail**. The list is on the left; click a row and its fields open on the right, where
you change them in place:

- **Save** writes the change; **Revert** appears once you have changed something and puts the fields
  back as they were; **Delete** removes the row, after asking.
- **Add** — at the top right of the page, *Add condition*, *Add format* and so on — opens an empty set
  of fields in the same place. Once it is added, the new row is selected, ready for the next change;
  **Cancel** leaves without adding.
- **Nothing is lost by accident.** Click another row, *Add*, another tab or another Settings entry
  while a change is not saved and you are asked first whether to discard it. Closing or reloading the
  window asks too.
- **The selected row is part of the page's address**, so a reload keeps it and a bookmark or a link
  opens that very condition or format. With no row chosen, the first one is shown.
- The list keeps what it did before: **drag a row** to reorder where the order matters, the badges on
  the rows, the subtypes' default radio. What a page used to explain in a paragraph above its list is
  now behind the **ⓘ** beside the list and beside the fields it concerns.
- **A row with nothing to edit** — an uploaded corner ornament, an Assistant token — shows what it
  is in the pane, with **Delete** (or, for a token, **Revoke**) and no Save.
- **Translations are fields in the pane.** Once a platform lists in — or an album is printed in — a
  language other than your collection's [default language](#default-language), the pane grows an
  **In other languages** block: a line per language, with a box for each text that can be translated
  (a condition's *Abbreviation* and *Name* side by side). A blank box falls back to the text above,
  shown greyed inside it, and the translations are saved with the rest of the row.

#### Loading the standard catalogs

**Settings → Catalogs → Load standard catalogs** saves typing in the usual catalogues one by one. It
offers **Fischer**, **Michel**, **Scott**, **Stanley Gibbons** and **Yvert et Tellier**, each with its
abbreviation and its main books in the currency they are priced in — no editions and no prices, so you
then add the years you own (**Add edition** on a book).

- Everything you do not have yet is ticked. Untick a vendor to leave it out, or click its row to open
  its books and choose among them; the foot of the window counts what is ticked. **Load** adds it.
- **What you already have stays as it is.** A vendor whose name or abbreviation is already in your
  collection is marked *Already in your collection* and cannot be ticked — books it lacks are added by
  hand. Once all five are there, the button is greyed out.
- What was loaded are ordinary vendors and books: rename them, add to them or delete them as any other.

## Filtering the Issues, Stamps, and Copies lists

The **Issues**, **Stamps**, and **Copies** (inventory) lists share the same three-column layout:

- **Area tree** (left) — filter to an area and its sub-areas. Each area carries a **count** of how many rows selecting it would show, counted against everything else on the screen — the search box, the year, the other filters — but not against the area filter itself, so the number always says what clicking it would give you. With **include sub-areas** on, a parent's count covers its whole subtree; switch it off and each area counts only what is filed on it directly. With no year selected, an area's count is exactly what the years under it add up to. Areas with nothing in them show **0** rather than an empty space. Nodes with children can be collapsed or expanded, and the whole column can be hidden/shown with the **◂** / **▸** toggle in its header; both are remembered between visits. Clicking the area you already have selected does nothing — to widen the list again, use **All areas** at the top.
- **Year filter** (middle) — the years present in the current results, listed oldest to newest, each with a count of how many items fall in that year. Click a year to narrow the list to it, and **All years** to clear — clicking the year you already have selected does nothing, so a stray second click cannot silently widen the list back to everything. Items with no year appear under a **No year** entry.
  - **The years are grouped into decades** — *1940s*, *1950s* — each with the total of its years' counts, so a collection spanning eighty years shows nine rows rather than eighty. The **▸** arrow beside a decade opens it to show its years, indented under it with their own counts; the arrow again closes it. Only years that have items appear, and a decade with none is not shown. Decades start closed, except the one holding the year you have selected (or any part of the range): it is opened for you, and its name is marked to show the selection is inside. Which decades you have opened yourself is remembered in this browser between visits. **Clicking a decade's name selects the whole decade** — *1970s* gives 1970–1979, exactly as typing 1970 and 1979 into the **From** and **To** fields would — and the decade's row is then highlighted as a selected year is. Shift-clicking a decade's name stretches the range from the year already selected to the near end of that decade: from 1945, Shift-clicking *1970s* gives 1945–1970. **All years**, the **From** / **To** fields and **No year** stay outside the decades, at the top and bottom of the column.
  - **A range of years** — post-war Poland 1945–1960, the inter-war years — is chosen in either of two ways, and the two follow each other. **Shift-click** a second year to select every year between it and the year already selected; Shift-click again to move the far end. Or type into the **From** and **To** fields at the head of the column: the range is taken when you leave the field (Tab, Enter or a click elsewhere), and the column highlights the years inside it. Both ends are included, so 1945–1960 holds 1945 and 1960. One end may be left empty: **From 1945** alone means 1945 onwards, **To 1918** alone up to 1918. A range typed backwards is put the right way round. While a range is in force the column's head shows it (*1945–1960*, *1945 onwards*, *Up to 1918*) with **✕**, which clears it back to *All years* — as does clicking **All years**, and a plain click on any year narrows back to that one year. Items with **no year** are outside every range; **No year** is still selectable on its own. The list, its counts and the area tree's counts follow the range as they follow a single year, and a range is carried between lists, remembered and kept in the page URL exactly as a year is (below). On the issue list the year comes from the issue's year; on the stamp and copies lists it comes from each stamp's own issue year. The counts update as you change the area filter, search, or the other filters. Use the **◂** / **▸** toggle in the panel header to hide or show this column — the choice is remembered between visits.
  - **By number instead of by year** — the **By year** / **By number** switch at the top of the column turns it into ranges of catalogue numbers: *1–99*, *100–199*, *200–299*…, each with its count, and the **▸** arrow opens one into its tens (*100–109*, *110–119*…). Everything works as it does for the years: click a range to narrow the list to it, Shift-click another to stretch the range, or type into **From** and **To**, which now take catalogue numbers; **All numbers** clears it.
    - The number is the one the list is sorted by: that of the **primary catalogue of the stamp's own area**. Stamps of several areas are counted together, so choose an area in the tree for the ranges to follow one catalogue page by page.
    - A variant goes with its number — *12a* is in the range that holds 12. **Numbers with letters in front** have ranges of their own after the plain ones: *Bl 1–99* for souvenir sheets, *P 1–99* for postage dues. To type such a range, write the letters too: *Bl 3* in **From**.
    - Stamps without a catalogue number are under **No number** at the end.
    - On the **issue list** an issue is in every range it reaches: with its own number, with the range it declares (*95–104*), and with each of its stamps. An issue of 95–104 is therefore counted under *1–99* and under *100–199*, and a hundred's count can be lower than the sum of its tens.
    - The list is narrowed by years **or** by numbers, not both: switching clears the range in force. The switch is remembered in this browser between visits, for every list and picker with this column, and a chosen range of numbers is carried between lists, remembered and kept in the page URL as a year is.
- **List** (right) — the issues, stamps, or copies themselves, with the toolbar for search, sort, and the list-specific filters above it.
- **Goal** — once you have [collecting goals](collecting-goals.md), a **Goal** choice at the top of the area tree narrows the list to one goal's stamps, and optionally to those that are missing, below the line, without the required certificate or fine. It is kept in the page address beside area and year, is not part of a saved filter preset and is not carried from list to list. The stamps and copies a goal covers also carry a **goal mark**. See [Collecting goals](collecting-goals.md).

A **Search areas…** box sits under the area tree's header, above the tree. Typing narrows the tree to the areas whose name — or whose title name — contains what you typed, ignoring case and accents, so `gdansk` finds *Gdańsk* and `lodz` finds *Łódź*. Each match is shown under the branch it belongs to: the areas above it stay in the tree, **dimmed**, so you can see where it sits (and they can still be clicked). Collapsed branches open for the search and fold back when it is cleared. The **↑** / **↓** keys move through the matches — the one in hand is outlined, and the first match is in hand as soon as you type — and **Enter** selects it, exactly as clicking it would. **Esc** empties the box before it closes anything else, so inside a picker the first Esc clears the search and only the next one closes the picker. Searching never changes which area is selected: an area selected before you searched stays selected while the search hides it, and clearing the box brings the whole tree back with the same selection. The same box is on every area tree — the lists, the pickers, the bulk listing workspace and the lot builder.

The area tree's header carries a **＋** button: it opens the same **Add area** dialog the Areas screen uses, so a country or a period you have just realised is missing can be added without leaving the list. Whatever area is selected is pre-filled as the new area's **parent**, so with *Poland* selected the **＋** starts you on a sub-area of Poland; with **All areas** selected it starts a top-level area. Everything else in the dialog behaves exactly as it does on the Areas screen — the new area inherits the numbering and price sources of the parent you picked, and you can change the parent in the dialog itself. The new area appears in the tree straight away, and your current area selection is left alone: a brand-new area holds nothing, so jumping the list onto it would only empty the screen you were working in. The same **＋** is on the area tree inside the pickers — the **Browse…** stamp picker, **Add set** on an offer, **Add copies** on a trade and **Attach existing copies…** on a purchase lot — so a country you meet halfway through picking can be added there. The Add area dialog opens on top of the picker, **Esc** closes one of them at a time, and when it closes the picker is exactly as you left it: the same ticks, the same search and filters, the same scroll position. The **bulk listing workspace** and the **lot builder** do not have it — there the area tree narrows what you are working on rather than describing your collection.

Each issue also carries its own **number** (`#12`), shown at the start of its chip row. It is the
collection's own sequential number for the issue — never reused — and typing `iss 12` in the
sidebar's **Jump to…** box goes straight to it ([Quick jump](quick-jump.md)).

So does **every stamp**, variants included: its number (`#901`) is shown in grey before its catalog
numbers — on its row in the Issues tree, on the Stamps list, in the stamp pickers and on the
[stamp page](detail-pages.md#the-stamp-page). Unlike a catalog number it is the same whichever
catalog you read and never repeats between areas, so it is the one way to name a stamp that cannot
be mistaken. A new stamp takes the next number when it is created, a deleted stamp's number is never
given to another, and the number never changes. Typing `st 901` in **Jump to…** opens the stamp's
page. A stamp picker's search — and **Find in Stamporama** and the [phone's search](phone.md#finding-a-stamp)
— finds it by `#901` or `st 901` too, at the top of whatever else the text matches; a bare `901` is
read as a catalog number only. The stamps you already had were numbered once, area by area in catalog order, so the numbers
read in a sensible order from the start.

The **Issues** list's toolbar is laid out in four groups, always in the same order: the **search** box; the **filters** — the catalog number search, the issue's tags and the **Show specialised checklists** chip; the **view** — the sort and its direction, **Checklists** (*Tree* or *Flat*) and **Price for … as …**; and the actions, **+ Add issue** and **Import CSV**, at the right end. In a narrower window the toolbar moves a whole group onto the next line rather than splitting one.

On the **Issues** list, the toolbar's search box matches the issue's own number (`12`), the issue name, the name of any stamp in it, and catalog numbers — both the issue's own range numbers and its stamps'. Catalog numbers may be typed the way they are printed, with the catalog abbreviation and country prefix and in any spacing: `Mi PL 200`, `MiPL200`, `PL200`, and `200` all find the same issue, and `Fi BL31` finds a Fischer block. Leading a search with a catalog abbreviation narrows the catalog-number part of the match to that catalog. This is the same reading of a catalog number as the dedicated **catalog number** filter next to it, which searches catalog numbers only. Both look only in the catalogues ticked in that filter ([Which catalogues a number is searched in](#which-catalogues-a-number-is-searched-in)).

`#12`, written with the `#` the way an issue row shows its number, finds issue 12 and nothing else; a bare `12` is also read as a catalog number and an issue name, and finds all of them.

**Beside the box, a control picks which fields it searches**: *Issue number*, *Issue name*, *Stamp name* and *Catalogue number*. All are ticked to begin with, and the control reads **All fields**; untick the ones you do not mean and the box matches only what is left — with only *Stamp name* ticked, `birds` finds the issues holding a stamp named so, and not an issue that merely has the word in its own name. **All fields** at the top of its list ticks them all again; **Only**, shown at the right of a field as you point at it, ticks that field alone and leaves the list open. One field always stays ticked. While the search is narrowed the control is drawn in the accent colour and names the one field ticked, or how many are (*2 fields*), so a search that finds nothing because of it shows why at a glance. `#12` is still the issue's number whatever is ticked, and a catalog number typed with a catalog abbreviation is still narrowed to that catalog within *Catalogue number*. The choice is remembered for this list in each collection, and is not part of the page address. The **Browse…** stamp picker's own search keeps searching every field.

**Text in double quotes is matched exactly**, as on the [Copies list](inventory.md): `"Rocket"` finds the issue or stamp named *Rocket* and not *Rockets*, and `"200"` with *Catalogue number* ticked finds the issues holding number 200 and not 200a or 1200 — `"Mi 200"` still narrows that to Michel. Letter case does not matter, `"#12"` is still issue 12, and a search only partly in quotes is plain text. Expanding an issue shows the stamps that matched exactly.

When an issue is on the list **because of a stamp inside it** — the search or the catalog-number filter did not match the issue's own name, year, number or declared range, or the search is narrowed to fields the issue's own header does not answer — expanding that issue shows **only the stamps that matched**, and the stamps they hang under. Everything else in the tree is hidden, not greyed out: an issue with forty variants would otherwise bury the three you were looking for. The **Browse…** stamp picker narrows its trees the same way, on the same rule ([Adding a copy](inventory.md)). The variants that survive open by themselves, so a match never sits behind a collapsed arrow. Ancestors are kept because a variant is read through them — `309AP` on its own is a number nobody can place — so a matching variant always arrives with its `309` above it.

An issue that matched **on its own** — its name, its year, its number or its declared range — shows its whole tree, since every stamp under it belongs to what you asked for. And when nothing inside an issue matches after all, the tree is shown whole rather than empty. If both the search box and the catalog-number filter are set, a variant has to satisfy both, exactly as the issue itself did. While **Reorder** is on, this narrowing is put away along with the **Checklist** filter, for the same reason.

On the **Stamps** list, the toolbar's search box matches the stamp's name, its issue's name, its catalog numbers, its denomination and its perforation. **Beside the box, a control picks which of those fields it searches** — *Stamp name*, *Issue name*, *Catalogue number*, *Denomination* and *Perforation* — the same control as on the [Copies list](inventory.md). All are ticked to begin with, and the control reads **All fields**; untick the ones you do not mean and the box matches only what is left — with only *Stamp name* ticked, `Chopin` finds the stamps named so and not every stamp of an issue whose name mentions him. **All fields** at the top of its list ticks them all again; **Only**, shown at the right of a field as you point at it, ticks that field alone and leaves the list open, and one field always stays ticked. While the search is narrowed the control is drawn in the accent colour and names the one field ticked, or how many are (*2 fields*), so a search that finds nothing because of it shows why at a glance. The area and year counts follow the narrowed search too. The choice is remembered for this list in each collection and is not part of the page URL: it is how the box reads what you type, not a filter on the stamps. The separate **catalog number** filter beside it is unaffected by the fields, and the stamp pickers keep searching every field. Both read catalogue numbers only in the catalogues ticked in the catalog filter ([Which catalogues a number is searched in](#which-catalogues-a-number-is-searched-in)).

**Text in double quotes is matched exactly** on the Stamps list too: `"200"` with *Catalogue number* ticked finds the stamps numbered 200 and not 200a or 1200, and `"11½"` with *Perforation* ticked finds that perforation and not `11½ : 12`. Letter case does not matter, and a search only partly in quotes is plain text. It works as on the [Copies list](inventory.md).

**Names are matched without caring about case, accents or punctuation.** `lodz` finds *Łódź*, `zazolc gesla jazn` finds *Zażółć, gęślą jaźń!* and `cafe muller` finds *Café Müller* — in a stamp's or an issue's name and in their translations, on the Stamps, Issues and Copies lists, in the stamp and issue pickers, in the Assistant's search window and in the search AI Suggest runs over your catalogue. What you typed is still matched as typed too, so nothing that was found before stops being found. A misspelling is not forgiven: the letters have to be the same once the accents are gone.

All filtering and sorting happens on the server, and the active area, year, search, and sort are kept in the page URL so a view can be bookmarked or shared. Whatever sort you pick (name, year, issue date, …), items that share the same sort value are then ordered by their **primary catalog number**, so a run of same-year issues still reads in catalog order rather than an arbitrary one. Catalog numbers read the way the catalogue arranges them: numerically (1, 2, 10 — not 1, 10, 2), a number before its lettered variants (200, 200a, 200b), and each family written with a letter prefix as its own block after the basic numbering — the plain numbers first, then Bl 1, Bl 2, Bl 10, then D1, then P1, P2, P15. A number with no digits in it at all, such as a bare Roman numeral, has no place on that scale and sorts last. The **Copies** list sorts by those same catalogue keys — catalog number, issue date, stamp name and issue name — and also by date added, copy number, catalog value and cost; copies equal on the sort follow by catalog number, then copy number, and copies with nothing to sort by come last either way (see [Filters and sorting](inventory.md#filters-and-sorting)). The **area** and **year** selections — a year, *No year* or a range of years — are also remembered per collection and shared across these three lists — and the [Completeness](#completeness) screen: pick an area and year on one list and they carry over when you switch to another, and they are restored when you come back after visiting an unrelated page. The catalogues a number is searched in are one choice for the whole collection — see [Which catalogues a number is searched in](#which-catalogues-a-number-is-searched-in). Other filters (search, catalog number, sort, and the copies-only filters) stay per list. When you add an issue while a year is selected, the new issue's year is pre-filled to match; a range names no single year, so it pre-fills nothing.

### Which catalogues a number is searched in

A catalogue number is searched only in the catalogues **ticked beside the box**. On the **Issues** and **Stamps** lists that control sits in the **Catalog** filter, between the word *Catalog* and the number box; on every other list whose search box matches catalogue numbers — **Copies**, **Offers**, **Sales** — it sits after the box's own fields control while *Catalogue number* is one of the ticked fields. The pickers that find a stamp, an issue, a copy or an offer by its number carry it beside their search box too: the stamp search and **Browse…** when adding a copy, **Attach existing copies…** on a purchase lot, **Add set** on an offer, **Add copies** on a sale and on a trade, **Add to offer**, **Add a line** on a sale, the post's and the proposal's **Add lots**, and the sample-copy search of a title template.

The control lists every catalogue your areas use, each with its name and abbreviation (*Michel (Mi)*). **All are ticked to begin with**, and it reads **All catalogues**; untick the ones you do not search in and it names the ones left (*Mi, Fi*), drawn in the accent colour, so a search that finds nothing because of it shows why at a glance. **All catalogues** at the top of its list ticks them all again; **Only**, shown at the right of a catalogue as you point at it, ticks that catalogue alone and leaves the list open, and one always stays ticked. A catalogue an area takes up later starts ticked.

**It is one choice for the whole collection.** Untick Scott in the stamp picker and it is unticked on the Copies list, the Stamps list and every other list and picker too, and it stays so after a reload. With Michel and Fischer ticked, `200` finds the Mi 200 and the Fi 200 and not the Scott 200 — everywhere.

- **A typed catalogue abbreviation still wins.** `Sc 200` searches Scott even while Scott is unticked, as it always narrowed the number to Scott.
- **It narrows the search only.** The catalogue chips on the rows, sorting by catalogue number and the catalogue columns are unchanged.
- **Reset filters leaves it alone**, and it is not part of the page address or of a [filter preset](filter-presets.md): it decides how a number is read, not which rows a view shows.
- The [phone](phone.md) screens and the [agent API](agent-api.md) keep searching every catalogue. The [quick-jump box](quick-jump.md) jumps by a record's own number and never reads a catalogue number, so the choice does not come into it.
- With only one catalogue in your areas there is nothing to choose, and no control is drawn.

## Copies held, on the catalog lists

Wherever a stamp is listed — the **Issues** list stamp tree, the **Stamps** list, and the stamp
pickers — a green badge sits beside its catalog numbers when you hold copies of it, so you can see
what you already own without opening anything.

The badge itself is one number — *“2 copies”* — followed by **three dots, always in the same
places**: *in collection*, *for sale*, *for trade*, each in the colour the copy rows use for it —
green, blue, violet. A **filled** dot means some copy carries that disposition; a faint **empty
circle** means none does. So the position tells you which disposition a dot stands for, and
*filled, empty, filled* reads as in collection and for trade, not for sale. The dots say only *that*
a disposition is there, never how many copies carry it. Copies with no disposition fill no dot, so a
badge whose copies carry none shows three empty circles.

**Rest the pointer on the badge for the breakdown.** A small panel opens listing each disposition
with its figure, and the variants' share of it in a column of its own. Under each disposition it
lists **which copies** those are — one line per combination of condition, certificate and format you
hold, with how many: *MNH · Sig. · HPair 1*. A plain single copy with no certificate shows only its
condition, so *MNH 2* means two ordinary MNH singles; a certificate or a format is named only when
there is one. Conditions and certificates carry their usual abbreviations and colours, the lines
follow the order your conditions, certificates and formats have in **Settings**, and the copies held
under variants stay in their own *+N* beside each line rather than being added in. The dispositions are markers,
not slices — one copy can be both in the collection and for sale — so they are listed under the
total rather than dividing it, and they will often add up to more (or, for copies carrying none,
less) than the number of copies. That is exactly why they are not printed next to the total on the
row: side by side they read as parts of it, and they are not.

**Click the badge to open the copies.** On the **Issues** list and the **Stamps** list the click
opens the same read-only **View copies** window that the row's **⋮** menu opens, listing every copy
behind the number. Hovering is the preview; clicking is the way in. In the stamp **pickers** and on
the **detail pages** there is no such window to open, so the badge there previews on hover only and
is not clickable.

Three rules worth knowing:

- **A stamp you own none of shows no badge.** Most of a catalog is stamps you do not have yet, so a
  “0” on every row would be pure noise. The badge only ever means *you have some*.
- **The count is that stamp's own copies.** A copy filed under a variant belongs to the variant's
  badge, not its parent's — in the issue tree the child's badge is right underneath, so counting it
  twice would be misleading. What the variants hold is a **second number in the same badge**:
  *“3 (+2) copies”* — the 3 are this stamp's, the *(+2)* are held of everything below it that counts
  as a **variant** of it, at any depth. Children that are distinct entries — errors, plate flaws,
  overprints, anything whose [subtype](stamps.md) is not marked as acting as a variant — are left
  out of it: those are their own thing to collect rather than another way of holding this stamp. A
  variant filed *under* such a child still counts, being a variant all the same. The two numbers are
  never added together, and a base stamp whose copies are all filed under specific variants reads
  *“0 (+2) copies”* — the one case where the badge shows a zero, because it is telling you about
  something you do hold.
- **Sold copies are not counted**, matching the **View copies** popup the badge sits beside: what
  the badge says and what the popup lists are always the same set. Neither are copies you no longer
  hold — marked [no longer held](inventory.md#copies-you-no-longer-hold), or *Not delivered /
  missing* or *Damaged* — since the badge answers *how many of this do I have*. Copies still on
  their way to you *are* counted — they are bought and yours; see
  [Delivery state](inventory.md#delivery-state).

To see the copies themselves, use **View copies** in the row's **⋮** menu.

## Row actions

Every list row across the app — stamps, issues, inventory copies, areas and more — keeps its actions behind a single **⋮** button at the right of the row. Click it to open a menu of that row's actions (for example **Edit**, **Add copy**, **View copies**, **Show valuation**), with the destructive **Delete** set apart in red at the bottom. Opening the row's own page is not in the menu: **click the row** itself — see [Detail pages](detail-pages.md#opening-one). Section-level buttons such as **+ Add area** stay in place above their lists. The dictionaries in Settings are the exception: a row there has no menu, because clicking it opens everything it can do beside the list — see [Pages with a list](#pages-with-a-list).

The menu always opens fully inside the window. On a row near the bottom of the window it opens **upwards**, and when the window is too short to show a long menu whole on either side, the menu **scrolls inside itself** — scroll it with the wheel to reach the last entries. The same holds for every other dropdown and popover in the app: the filter dropdowns, the *Copy as…* menu, the bid recommendation, the action items panel and the rest.

A few of the most-repeated actions are also reachable **without opening the menu**: small icon buttons sit just left of the **⋮**, dimmed until you hover the row, which brings them up to full strength. They are always there — so you can aim straight at the one you want — and they are shortcuts only — every one of them is still in the menu, which stays the complete list of what the row can do. Each list promotes the actions it is most worked with:

- an issue row on the **Issues** list — pencil (Edit), plus (Add stamp), copy (Add copy)
- a stamp row inside the issue tree — pencil (Edit), ruler (Add variant range…), copy (Add copy). **Add child stamp** is in the **⋮** menu: when a catalogue splits a stamp it usually splits it into a whole lettered run, so the range is the one you reach for while working through an issue and the one-at-a-time version is the exception
- a row on the flat **Stamps** list — pencil (Edit), copy (Add copy). There is no **Add child stamp** here: variants are added from the issue tree, where you can see the stamp they belong under.
- a row on the **Copies** list — pencil (Edit), stamp (Edit stamp), and both offer icons (Add to offer, Add to new offer). You will see fewer of them on screens that offer the copy fewer actions — the copies popup, for instance, shows none, since it is read-only; clicking a row there still opens the copy's page.
- a row on the **Offers** list — pencil (Edit) and the sell icon (Sell). There is no icon for opening the offer, because clicking the row already does that, and none for the platform listing, which the row shows as a labelled **Listing** link of its own.
- a row on the **Purchases** list — pencil (Edit), and only that: the row opens the purchase on its own click, and deleting one is never a single click.
- a lot on the **Auction lots** list — the circular arrow (Bid unchanged) and the contents icon (Describe contents / Contents), which are the two halves of a watchlist pass. When there is a new figure to record you type it straight into the row, so the bid-filling entries stay in the menu. A greyed-out icon still says why when you hover it — for example, there is no bid to confirm as unchanged until one has been recorded.

**The caret and the checkbox at the front of a row are easy to hit.** You do not have to land on the
little arrow or the box itself: anywhere in the strip they sit in — the full height of the row, from
its left edge to the start of what follows — expands the row or ticks it, and hovering there lights
the arrow or the box to show it. A click there only expands or ticks; it never also opens the row.
This holds on every list and list-shaped dialog with a caret or a checkbox: issues and the stamps in
their trees, copies and their group rows, offers, a purchase's lots and the issue groups inside
them, the sets and lines of an offer or a sale, auction lots, areas, locations and the pickers.

Lists whose menus hold nothing worth promoting keep the plain **⋮**. The **Sales** list is the one such: viewing a sale is the row's own click, its transaction link is already on the row as a labelled **Transaction** chip, and deleting is destructive.

The arrow appears on rows **inside** the detail pages too — the stamps of an issue, a stamp's variants and issues, the copies listed on either — so reaching a record's own screen is the same gesture wherever you meet that record.

Hovering tells you what each one is. Icons come from one set app-wide, so the same picture always
means the same thing: a pencil edits in place, a bin deletes, a circular arrow re-generates
something the app wrote, a globe opens per-language texts, a caret expands or collapses. They are skipped by **Tab**, which keeps one keyboard stop per row: the **⋮** menu, where the same actions live.

## Default language

**Settings → Collection** carries a **Default language** — the language the names and title names you
type into Stamporama are written in. It starts as **English** and only matters once you write in
another language: a platform that lists in one, or an [album](albums.md) printed in one. Anything set
to your default language needs no translations at all, so it never adds fields anywhere. See
[Platforms → Listing language](platforms.md#listing-language) for how translations work.

The languages you can type translations for are never configured anywhere — they are simply the ones
you are **using**, whether on a platform or in an album, minus your default. Add an album in Danish
and every dialog that translates text grows a Danish entry; delete the last Danish album and it goes
away again.

Changing it later does not rewrite anything — your existing text stays exactly as typed; you are only
telling Stamporama what language that text is in.

## Home market

**Settings → Collection** also carries a **Home market** — the country whose auction results your
valuations rest on unless an area says otherwise. It starts as **Poland**. A result whose seller,
auction house or platform has no [market](contacts.md#market) set counts as sold in the home market,
so nothing changes until you start telling Stamporama where results come from. See
[Markets — which results count](#markets--which-results-count).

## Counting of use

Whoever runs your Stamporama can have it count which features are used, to learn what is worth working
on. Only then does **Settings → Collection** carry a **Counting of use** switch. It starts **on**; switch it
**off** and nothing done in this collection is counted from that moment.

A count says what was done and roughly how much, such as *offers were prepared, 6 to 20 of them*, and
whether you did it in the app or an assistant did it for you. It never holds a name, a title, a price or
anything else you typed, and the collection stands in it under a code instead of its name. The code is
the same each time, so the counts of one collection can be told from another's.

The switch is for one collection. It does not cover reports of errors, or counts that belong to no
collection.

## Organizing collecting areas

Areas are managed on the **Areas** screen, in the sidebar's **Catalog** section, where they form a tree: an area can have sub-areas nested underneath it. Two options control how that tree behaves. (Areas used to live under Settings, and then in the **Collection** section; the screen's address never changed with the second move, and the old Settings address still works and takes you to the screen.)

### The area dialog

The **Add area** and **Edit area** dialogs are the same form, and so is the one the **＋** on the area
tree opens. It is laid out in two columns so that everything is in view at once:

- **On the left, the area itself** — its **Name** with its **Symbol** beside it, the **Parent area**,
  the **Title name** (with its translations button), the **Description**, **Can hold issues**, and
  under **Offers** the **Forbidden symbols** setting.
- **On the right, its catalogue settings** — **Numbering**, **Price sources** and **Valuation**
  (anchoring markets, and in the Edit dialog how covers and fragments are valued and whether the
  stamps are still valid for postage), in that order, each described below.

**Cancel** and **Save** sit across the bottom. No field carries a sentence of explanation under it:
rest the pointer on the **ⓘ** beside a label or a section title to read what it does. Only a warning
that something is missing — a top-level area with no valuing volume — stays in view. Only the
**Name** is required.

### Grouping-only areas

Some areas exist only to organize the ones inside them — for example a **Europe** node that groups individual countries but never holds issues of its own. In the **Add area** / **Edit area** dialog, the **Can hold issues** checkbox controls this:

- **Leave it checked** (the default) for a normal area that holds issues and stamps.
- **Uncheck** it for a grouping-only area. Grouping-only areas are shown with a **Grouping** badge in the area list, and they cannot be picked as the area for an issue — in the **Add issue** and **Move to another area** dialogs they appear for context but are not selectable; you choose one of the real areas nested inside them instead. Catalog settings (the area prefix, the numbering vendors, the price sources and both primaries) still pass down to their children as before.

You cannot mark an area as grouping-only while issues or stamps are still assigned directly to it — move those into a child area first.

### Area symbol

The **Symbol** box in the **Add area** / **Edit area** dialog, beside the name, holds the area's
symbol — usually its flag as an emoji, `🇵🇱` for Poland. It is optional and empty until you fill it
in, existing areas included, and it is the same in every language. It feeds the `{areaSymbol}` token
in [templates](platforms.md#listing-templates). A sub-area does **not** take its parent's symbol, so
give one to every area whose listings should show it — `Second Republic` as well as `Poland`.

### Anchoring markets

The **Valuation** section of the **Add area** / **Edit area** dialog sets the area's **Anchoring
markets** — the countries whose auction results its market value and bid recommendations rest on.
Leave it blank to inherit from the area above (the placeholder shows what that is), or the
[home market](#home-market) when nothing above sets any. See
[Markets — which results count](#markets--which-results-count).

### Forbidden symbols

The **Forbidden symbols** setting, under **Offers** in the **Add area** / **Edit area** dialog, says whether this area's
stamps **may carry forbidden symbols** — a swastika, a portrait of Hitler — that a platform such as
Facebook punishes on a photo. On a platform that [covers symbols](offers.md#covering-symbols), only the
photos of copies from an area with this **on** have to be checked before the offer can be marked
Ready; copies from Poland or the Netherlands then need nothing marked at all.

- **Same as parent** (the default) follows the area above, and the option names what that is —
  *Same as parent (on)*. A top-level area that says nothing reads **Not set (off)**.
- **On** or **Off** sets it here, and every sub-area that says nothing follows it — so turning it on
  for the Third Reich covers the Generalgouvernement beneath it, and a sub-area can still be set
  **Off** again, or a sub-area of Poland **On**.

Every area starts **off**: turn it on for the areas that need it. A copy carrying several stamps is
asked about when any of its stamps is in an area with it on, and so is a stamp filed under several
areas when any of them has it. The setting decides only what is asked: a cover you have drawn on a
photo is applied whatever its area says, and the photos of other areas can still be covered from
the offer.

### Catalog settings: numbering and price sources

The **Add area** / **Edit area** dialog asks two separate questions about catalogs, in two sections, because they really are separate: *whose numbers your stamps here carry* and *which catalogues price them*. A Michel volume can do both, one, or neither, and an area may well record Michel numbers without owning a single Michel volume.

**Numbering** starts with the **area prefix** — one box, used for **every** vendor. Setting `PL` on Poland is all it takes for `Mi·PL 200`, `Fi·PL 200` and `Yt·PL 200`; there is no need to repeat it per catalog. Under it is one row per vendor whose numbers this area uses. Vendors are ticked for you from the price sources below, and you can **add one that has no book here** from the **+ Add a vendor…** list — picking a vendor adds its row at once. The rows have one line of column names above them, and each row has:

- an optional **prefix box** that overrides the area prefix for that one vendor. Leave it blank and it shows the inherited value as a placeholder, which is what it will use;
- a **no space** checkbox, for a prefix typed in that row's box that joins the number directly (see below);
- a **none** checkbox for the vendor whose numbers carry no prefix at all here — the exception that stops the area prefix reaching it;
- a **radio** marking the vendor that **leads** the numbering. That is the one whose number sorts your issues and stamps into catalogue order, whose chip is highlighted, and which names a stamp when it is referred to by its number.

**Price sources** lists the catalogue volumes whose prices apply here, with a radio in the **Values** column marking the **valuing volume** — the one a copy's catalogue value is read from. Picking a volume from **+ Add a catalogue…** adds it at once. Attach **none** and the area uses its parent's whole list, which is the usual thing for a leaf: the volumes are declared once, on the country, and every period underneath just uses them. Attach any and you are stating this area's price sources completely.

Everything on both sections **inherits down the tree**. What is inherited rather than set here shows as a placeholder in a box, or as a grey row tagged **inherited** where an entry of this area's own would stand — the leading vendor, the parent's price sources and the valuing volume. What is inherited always follows the **Parent area** currently picked in the dialog: change the parent from Poland to Germany and the placeholders switch to Germany's values straight away, and pick **None (top-level)** and they empty. Clearing a field hands it back to the parent — it never stores a blank. The area rows on the list show the same picture: the prefix in force, the leading vendor and the other vendors as chips, and the valuing volume, each in *italics* when it comes from an ancestor. So a leaf that declares nothing still tells you what it is using and where it came from, without opening the dialog.

One rule is worth knowing because it looks surprising the first time: the resolution stops at the **nearest area that says anything**. If Poland sets `PL` and excepts Fischer (no prefix), and General Government below it sets `GG` and says nothing about Fischer, then Fischer under General Government is `GG` — the nearer area decided, for every vendor it did not except itself. To keep the Fischer exception there, repeat it there.

### Prefixes joined to the number

A prefix is normally followed by a space: `PL 123`. Some catalogue sections write theirs straight onto the number instead — Michel's German service stamps are `DR D12`, Polish postage dues `PL TP W1`. For those, tick **No space before the number** beside the prefix: set the prefix to `DR D`, tick the box, and a stamp numbered `12` reads `Mi·DR D12`. The box sits beside every place a prefix is typed — the **area prefix**, each vendor's own prefix box (**no space**), and an issue's prefix override — and stays greyed out while its prefix box is blank, since there is nothing to join.

The joining travels with the prefix: an area below that sets no prefix of its own inherits `DR D` *and* the missing space together, while an area or issue that sets its own prefix sets its own joining. The joined form is the number everywhere it appears — the chips and labels, the Colnect search (sent as `DR D12`, nothing to delete by hand) and Colnect matching, offer titles and texts, album page ranges, catalog import, and the collection's search (`DR D12` finds the stamp). Duplicate detection is unchanged: a second `12` in the same area and catalogue is flagged as before. Every existing prefix keeps its space until you tick the box. Stamps you recorded the old way round — prefix `DR` and number `D12` — are left as they are; move them over by hand.

### Custom order

Within each level of the tree, areas can be arranged in whatever order you like instead of alphabetically. Grab the **⠿** handle at the left of an area row and drag it up or down to reposition it among its siblings; the new order is saved immediately and is used everywhere the area tree appears (filters, pickers, and the management list). Reordering only moves an area among the siblings under the same parent — to move it under a different parent, use **Edit** and change its parent area. New areas are added at the end of their group.

## Moving an issue to another area

An issue can be moved to a different collecting area after it is created. Open the issue's **⋮** menu on the **Issues** list and choose **Move to another area…**, then pick the target area from the tree and click **Move**. The issue's whole **stamp tree moves with it** — its stamps are re-tagged to the new area (a stamp that also belongs to another issue still in the old area keeps its place there too). Grouping-only areas are shown but can't be chosen as the destination.

Catalog numbers are never lost in a move: catalogs belong to the collection, not to a single area. If the area you pick does not list one of the catalogs the issue uses, the dialog shows a short warning naming those catalogs — the move is still allowed, and the numbers stay attached. To have the new area display them, add the missing catalog(s) to that area on the **Areas** screen.

## Overriding an issue's catalog prefix

Catalog numbers are stored bare (`200`) and shown with the prefix your **area** sets (`Mi·PL 200`) — the area's own prefix, or a per-vendor exception to it, inherited down the area tree from [the **Areas** screen](#catalog-settings-numbering-and-price-sources). Some issues legitimately number under a different prefix than the area they sit in — a special or commemorative sub-catalog that does not follow the country's ordinary numbering.

The **Add issue** and **Edit issue** dialogs therefore give every catalog a small **prefix** box, in front of its **First** / **Last** range — which is exactly where the prefix appears when the number is printed. Its placeholder shows the prefix the area supplies, so leaving it **blank means "use the area's"**, which is what every ordinary issue does. Type something into it and that issue's stamps carry it instead, for that one catalog: enter `SP` on the Michel row and its stamps read `Mi·SP 200` while the rest of the area keeps `Mi·PL`. Each catalog is overridden separately; the ones you leave blank are unaffected. The **no space** box beside each prefix box joins that override straight onto the number — `DR D` ticked reads `Mi·DR D12` — exactly as on an area ([Prefixes joined to the number](#prefixes-joined-to-the-number)).

The override is the number's real identity, not a display trick, so it follows everywhere the number goes: the catalog chips on the **Issues**, **Stamps** and **Copies** lists, the stamp picker (including its search — `Mi SP 200`, `SP200` and `200` all find the stamp), generated listing titles and descriptions, derived offer-set and auction-lot names, the packing list, [duplicate detection](duplicate-catalog-numbers.md), and Colnect matching. Two stamps numbered `200` under different prefixes are two different catalog numbers, so they no longer collide.

Clearing the box hands the issue back to its area's prefix. Moving an issue to another area **keeps** its override — an explicit choice is not undone by a move.

## Generating an issue's stamps from its catalog range

Most issues are a run of consecutively numbered stamps, so the **Add issue** dialog can create them for you from the numbers you type. Each catalog row under **Catalog numbers** has one field for them and its own **Assign to stamps** box, and a ticked box means "generate this issue's stamps from this catalog's numbers". There is no separate switch to turn the feature on: the ticks *are* the decision, and nothing ticked means the issue is created empty, ready for stamps added by hand.

### Writing the numbers

Type the numbers the way the catalog prints them: a range with a dash, several ranges separated by commas.

| You type | Stamps created | Series range recorded |
| --- | --- | --- |
| `2820-2822` | `2820`, `2821`, `2822` | 2820–2822 |
| `2823a, 2823b` | `2823a`, `2823b` | 2823 |
| `2895A-2897A, 2895B-2897B` | `2895A`, `2896A`, `2897A`, `2895B`, `2896B`, `2897B` | 2895–2897 |
| `3025-3027, BL48` | `3025`, `3026`, `3027`, `BL48` | 3025–3027 |

The third row is the case a single range cannot express: one series printed in two variants, six stamps in all. The fourth is a series issued with a souvenir block. Stamps are created **in the order you typed them**.

A range can vary the **number** (`2820-2822`) or the **suffix** (`423a-423c`, `423A-423C`, `12I-12III`), never both at once. Suffixes run over lowercase letters, uppercase letters and Roman numerals, and both ends of one range have to be the same kind. Uppercase letters and Roman numerals overlap on `I V X L C D M`, and the tie is settled for the **pair**: `423C-423F` is four lettered stamps because `F` spells no numeral, while `12I-12V` stays the five numerals it reads as. Where both readings hold — `423C-423D` — the numerals win; write those two out (`423C, 423D`) if you meant letters.

The **series range** the issue records is worked out for you, and is deliberately not the same thing as the stamps: **suffixes are dropped and the prefix is kept**, from the lowest number to the highest. That is the range you see on the issue row and search by, while the stamps keep their full numbers. A line under the field shows both, so you can check what you are about to create before you save.

A range can only ever be *one* numbering, so when you mix them — an ordinary run plus a block — the range follows the **ordinary numbering** and the block still becomes a stamp; it just doesn't stretch the range. It is the same rule the app uses when it [notices an issue's stamps have outgrown its range](#keeping-an-issues-catalog-range-in-step-with-its-stamps). A catalog whose numbers are *only* blocks records a block range (`BL48-BL50`).

Each range may be plain numbers, share a prefix, use a letter or roman suffix sequence, or be Roman numerals in its own right (`100`, `BL120-BL123`, `423a-423c`, `12I-12II`, `I-VIII`). No number may appear twice, and at most 50 stamps can be created at once.

### The ticks

The boxes tick themselves as you type, so ordinarily you only read them:

- The **primary** catalog's box ticks as soon as what you have entered can generate stamps at all — a single number (`200`) counts. It unticks again if you clear or break what you typed, or go past the 50-stamp limit.
- Every **other** catalog ticks once the primary is ticked and its own numbers come to the same count, since stamps are matched across catalogs by position. A catalog whose numbering doesn't line up one-to-one stays unticked and simply contributes no numbers; fill those in later on the stamps themselves.

Tick or untick a box yourself and that catalog is left alone from then on — further typing will not tick it back. Use it to leave a catalog out of an otherwise matching set, or to create the issue with no stamps at all despite a complete set of numbers.

If a generated number would duplicate one already in the collection, a warning appears in that catalog's field — see [Duplicate catalog numbers](duplicate-catalog-numbers.md). You can also [add more numbers later](#adding-a-stamp-range-to-an-existing-issue).

## Auto-filling a secondary catalog's range when creating an issue

When the primary catalog spans a run of stamps — say Fischer `100-103` — entering just a **single number** for another catalog completes it to the same span when you leave the field: type Michel `200` and it becomes `200-203`, four stamps matching Fischer. It only ever fires on a lone number, so a list of ranges you composed yourself is never rewritten, and you can overwrite the result whenever a catalog's numbering doesn't line up one-to-one.

## Importing a catalog from a CSV

When you already have a country's issues written down — a spreadsheet, a list you typed from a printed catalogue — you can load the whole thing at once instead of adding issues one at a time. **Import CSV** sits in the **Issues** toolbar, next to **+ Add issue**.

**What the file looks like.** One row per issue: its **year**, its **name**, and the **catalog numbers** that issue covers. The numbers are written [exactly the way the **Add issue** dialog takes them](#writing-the-numbers) — `2820-2822`, `2895A-2897A, 2895B-2897B`, `3025-3027, BL48` — so an imported issue gets the same stamps that dialog would have created. The first row is read as the **header**; commas, semicolons and tabs are all understood, so a spreadsheet saved by a Polish Excel works as-is. Only the numbers column is required: a file of nothing but years and numbers is a perfectly ordinary catalogue listing.

There is **no fixed set of column names** — you say which column is which in the dialog — so you can import a file you wrote for yourself, in your own language, without renaming anything.

The dialog walks four steps:

1. **The file, and where it goes.** Pick a file from disk, or paste the rows straight into the box below — they are two ways in to the same import, and everything after this point is identical. Choose the **area** the issues belong to: the file itself carries no country, so one import fills one area, a file per country. The dialog names the catalog those numbers will be filed under — the area's **primary catalog**, with its prefix, so you can see that `200` will become `Mi·PL 200` before anything is read. An area with no primary catalog set cannot take an import; set one first on [the **Areas** screen](#catalog-settings-numbering-and-price-sources).
2. **Which column is which.** Every column the file has is listed with the first few values under it, and three boxes below assign **catalog numbers** (required), **year** and **issue name** (both optional). Familiar header names are pre-selected as a starting point — always worth a glance, never a rule.
3. **What this would do.** One line per row of the file, each naming its outcome before anything is written:
   - **New issue** — nothing in the collection holds these numbers, so the issue is created with all its stamps.
   - **Fill** — the numbers belong to an issue you already have. Only the **missing** numbers are added, and an **empty** name or year is filled in from the file. Anything already filled is left exactly as it is.
   - **Already holds all of these** — you have imported this row before, and it changes nothing.
   - **Skipped**, with the reason: numbers that don't parse, an impossible year, numbers spread across **two** existing issues (an import never merges issues), a number an earlier row of the same file already claimed, or a row asking for more than 200 stamps — which is nearly always a mis-mapped column.

   A skipped row never blocks the rest of the file. On a very long file the table draws the first thousand rows, but the counts above it cover every row and **every skipped row is listed** however far down it sits.
4. **Import.** Rows are written one at a time, so a row that fails partway through the file doesn't undo the ones before it or stop the ones after. The result names what happened: issues created, issues filled in, stamps created, rows already imported, rows skipped, and — separately — any row that failed while being written, with its line number.

The preview and the import are the same reading of your collection, taken twice: what the preview promises is what the import does. If something changed in the collection while the preview was on screen, the import re-judges it rather than writing on an old answer.

Numbers that would duplicate one you already hold are the ordinary **Fill** case here, not a warning — that is what makes re-running the same file safe. A number held by a stamp that sits on **no** issue is skipped instead, since there is nothing to fill in.

## Adding a stamp range to an existing issue

You can bulk-add stamps to an issue after it was created, the same way they are generated when you first create one. Open the issue's **⋮** menu on the **Issues** list and choose **Add stamp range…**. Tick the catalog(s) you want and enter the numbers for each in [the same notation](#writing-the-numbers) the create dialog uses (`100-105`, or `2895A-2897A, 2895B-2897B`); the dialog shows how many stamps will be created, with a short preview. Entering a lone number for a secondary catalog completes it to the primary's span, exactly as on the create form. When more than one catalog is selected, each must come to the same number of stamps, since they are matched by position. Click **Add stamps** and the new stamps join the issue as additional root nodes, alongside anything already there.

If you already know how big the stamps are — a new run of overprints on a design you have measured before — choose a [size preset](#size-presets) under **Size** in the same dialog. Every stamp the dialog creates is given that width and height, and the preview line says so (*Will create 20 stamps (1, 2, 3…), each 25 × 30 mm.*). There is nothing to confirm: the stamps are all new, so no size you entered earlier can be replaced. **Clear** takes the choice back. Leave **Size** at *No size* and the stamps are created without one, as they always were. A stamp already in the collection is never given the size, even one whose catalog number the range repeats.

If a generated catalog number would duplicate one already in the collection, the dialog surfaces a warning naming the collisions. In a collection set to **block** duplicates (see [Duplicate catalog numbers](duplicate-catalog-numbers.md)) this prevents the add until you resolve it; in a collection set to **warn**, it is advisory and you can add anyway.

If the added stamps fall **outside the issue's declared catalog range**, a follow-up prompt appears right away showing the proposed widened range (for example, `Mi 100–105 → 100–110`) and asks you to choose **Widen range** or **Keep as-is** — the same decision offered when adding a single stamp. Keeping it as-is leaves the range warning on the issue row, which you can act on later.

An expanded issue stands apart from the issues around it: its row and everything under it, down to **+ Add stamp**, sit on one faintly tinted block with a coloured bar down its left edge and a little space above and below, and the issue's row stays tinted for as long as it is open. In a long list you can always tell where one issue's stamps end and the next issue begins. The **stamp picker** draws an expanded issue the same way.

To add a **single** stamp instead, expand an issue row on the **Issues** list (the **caret**) and click the **+ Add stamp** button pinned at the bottom of its stamp tree — the same action as **Add stamp** in the issue's **⋮** menu, opening the Add stamp dialog with the issue already filled in. (An empty issue shows an **Add one** link in the same place.)

#### Putting the stamps in your own order

The stamps in an issue are listed in the order they were added, and you can change it by hand. At the foot of the stamp tree — next to **+ Add stamp** on the **Issues** list, and at the bottom of the **Stamps** card on the issue's [detail page](detail-pages.md) — is a **Reorder** button. (A stamp's own [detail page](detail-pages.md#the-stamp-page) carries one too, over the variants under it.) Click it and every stamp grows a **grip** on its left; drag a stamp by its grip to a new place and a line shows where it will land. Click **Done reordering** to go back to the normal tree.

A stamp only moves **among its own siblings**: a root stamp among the issue's other root stamps, a variant among the variants of the same parent. Dragging a stamp carries its variants with it. Moving a stamp *out* of its parent is a different thing — see [Filing a stamp under a different one](#filing-a-stamp-under-a-different-one) below.

Two things to know:

- The order is the **issue's own**. A stamp that also belongs to another issue keeps its own place there.
- The issue's **checklists follow it**: a checklist without an order of its own reads its stamps in the order the issue's tree reads, top to bottom — a stamp, then its variants under it, then the next stamp — so reordering the issue reorders them too, on album pages and everywhere else a checklist's order is read. One you have given an order of its own keeps it. See [Managing an issue's checklists](#managing-an-issues-checklists).
- New stamps **join at the end** of the level they are added to, whether you add one at a time or a whole range. Stamps that arrive from another issue (through **Move to another issue…** or a merge) also land at the end, keeping the order they had among themselves.

While **Reorder** is on, the **Checklist** filter is put away: dragging inside a tree that is only showing some of its stamps would move one past a sibling you cannot see.

#### Selecting stamps across the tree

Every stamp in an expanded tree on the **Issues** list has a **checkbox** beside its caret. Tick as many as you like, in as many issues as you like — a bar under the toolbar counts them (*3 stamps selected*) and has a **Clear** link.

**A ticked stamp brings everything below it** — all its variants and child stamps, at any depth, a plate flaw filed under it as much as a variant. Tick `309` and `309A`, `309AP` and `309APa` are selected with it: their boxes show ticked and cannot be unticked on their own, and resting the pointer on one says why. When the stamps you ticked carry others, the bar says how many that makes in all (*12 with their variants and child stamps*) — that is the number anything done to the selection will reach. Ticking a stamp whose child you had already ticked takes that tick over, so unticking the parent clears the whole branch.

The selection **survives filtering**. Search, change the area or the year, or narrow a tree with its **Checklist** chips, and ticked stamps the list is no longer showing stay ticked: the bar then reads *2 of 5 ticked stamps in view*, says the others come back when the filter is released, and only the stamps in view count. **Clear** unticks all of them, hidden ones included. Collapsing an issue or a stamp is not a filter — what is ticked under it still counts.

The selection is **cleared when you leave the Issues list** for another screen. A stamp that is deleted drops out of it by itself. While **Reorder** is on the checkboxes are put away; the ticks stay.

The selection is what bulk actions on stamps act on — see [Applying a size to stamps you select](#applying-a-size-to-stamps-you-select).

#### Moving a stamp to another issue

**Move to another issue…** in a stamp's **⋮** menu on the **Issues** list moves it, with its variants and child stamps, to another issue of the same area. It lands at the end of the new issue's top level, its own branch below it in the order it had.

**Its checklist places move with it.** The stamp and its variants leave every checklist of the issue they left, and the stamp joins the new issue's [standard checklist](#standard-and-specialised-checklists) at its end — the first one, or one started for it and named after the issue when the issue has none. A variant joins it too only if it was on a standard checklist before; one that was on none, or only on a specialised one, joins none. A [checklist that spans several issues](#checklists-that-span-several-issues) is not the old issue's, and keeps the stamp wherever it goes.

Stamps moved before this was so had stayed on their old issue's checklists, counted in a set of an issue they were no longer in. They were cleaned up by the same rule when the app was updated; the release note says how to see, before updating, which stamps that took off which checklists.

#### Filing a stamp under a different one

Sometimes a stamp turns out to be filed in the wrong place: it sits at the top level of its issue but is really a sub-variant of another stamp there, or it hangs under the wrong base. **Reassign to another parent…** in the stamp's **⋮** menu on the **Issues** list fixes that. Pick the stamp it should hang under from the issue's own tree — indented, so you can see the shape you are joining — or **No parent (top level)** to bring it back out.

Only where the stamp sits changes. It keeps its catalog numbers, its name and its subtype, and every copy, offer and checklist entry that names it is untouched. Its own sub-stamps come with it, and it lands at the end of its new level, where you can drag it into place with **Reorder**.

Two things it will not offer you: the stamp itself, and anything already hanging below it — a stamp cannot be filed under its own variant. A stamp with no subtype yet gets the collection's default one when it becomes a variant, since that is what any child stamp carries; one that already has a subtype keeps it.

The parent must be a stamp of the **same issue**. To file a stamp under one in a *different* issue, first **Move to another issue…**, then reassign it there — two steps, each of which you can see the result of.

Everything the tree decides follows immediately: which stamp counts as a variant of which, what a [checklist](#checklists) counts as held, and which catalog value rolls up to the parent. Both the old parent and the new one are right the next time you look at them.

To nest a *new* stamp **under an existing one**, use **Add child stamp** in that stamp's **⋮** menu — on the Issues list or in the Stamps card of the [issue's own page](detail-pages.md#the-issue-page) — or **Add variant** on the stamp's own [detail page](detail-pages.md#the-stamp-page), which opens the same dialog. The dialog starts from the parent: its catalog numbers are copied in as a starting point, and the **Year** is pre-filled from the **parent stamp's own year** rather than the issue's — a variant or reprint is usually dated from the node it hangs under. (A root-level stamp still starts from the issue's year.) After you save, the parent node **opens by itself** so the new child is visible instead of hiding behind a collapsed arrow.

#### Adding a range of variants

When the catalogue splits one stamp into a lettered run — `240a` through `240f` — adding them one at a time is six passes through the same dialog for six stamps that differ in one character. **Add variant range…** in the stamp's **⋮** menu (on the Issues list or on the [issue's own page](detail-pages.md#the-issue-page)), or **Add range** on the [stamp's own page](detail-pages.md#the-stamp-page), creates the whole run in one save.

There is one field of numbers, and it is for your area's **primary catalog** only — its label names it (*Variant numbers · Fischer*): a second catalogue's variant lettering rarely runs alongside the first's, so filling it in from a range would be guesswork. Fill the other catalogues in per stamp afterwards, the way you always did.

Beside the field, choose how the numbers are read. The dialog always opens on **Suffixes**:

- **Suffixes** — every piece is added to the base stamp's own number, digits or not. Under `240`:
  - `a-f` → `240a` … `240f`
  - `a, c, e` → `240a`, `240c`, `240e`
  - `A-F` → `240A` … `240F`
  - `I-III` → `240I`, `240II`, `240III`

  and under `88B`, `x2, z2, y3` → `88Bx2`, `88Bz2`, `88By3`.
- **Full numbers** — every piece is a whole catalogue number, taken as written: `240a-240f`, or `240a, 240c`. Use this when the base stamp has no number in the primary catalogue; under **Suffixes** such a stamp has nothing to add the suffixes to, and the dialog says so.

Suffix ranges run over the same sequences the rest of the app knows — lowercase letters, uppercase letters and Roman numerals — under [the same rules](#writing-the-numbers) the issue's own range field follows, so `A-F` under `240` is `240A` … `240F`. A range whose ends differ only in a trailing number runs that number: `x2-x4` under `88B` is `88Bx2`, `88Bx3`, `88Bx4`. Any other range is refused. A **single** suffix is taken literally instead of enumerated, so a base that is itself a variant takes whatever its catalogue prints: `P` under `309A` is `309AP`.

Some catalogues print the suffix apart from the base number — `88B T.I` rather than `88BT.I`. Under **Suffixes**, tick **Space before suffix** under the field and every suffix in the run is joined to the base number with one space: `T.I, T.II, T.III` under `88B` gives `88B T.I`, `88B T.II`, `88B T.III`, and `a-c` gives `88B a`, `88B b`, `88B c`. The box starts the way you last left it. **Full numbers** are written exactly as typed, so the box is not offered there.

While the field is empty, the line under it gives examples. Once you type, that line becomes the preview: the numbers as chips, exactly as they will be saved for the choice you made (*2 variants: 112a 112b*), with any number already in the collection marked amber. The button says how many it adds (*Add 2 variants*).

Pick the **Subtype** every stamp in the run should carry (*Subtype · for all*) — it starts on the one you used last, exactly as the single add dialog does. The same [duplicate check](duplicate-catalog-numbers.md) the other range dialog runs reports under the field (*112b already exists.*).

Each variant comes out the way one added through the single dialog does: the base stamp as its parent, that subtype, the **base stamp's** year, no name, and — because a variant is not part of the issue's set — no [checklist](#checklists) tick. Everything else is filled in by editing the variants themselves.

#### Entering a whole variant tree

A catalogue often splits a stamp several levels deep — a watermark, under it the perforations, under each of those the colours — and irregularly: one watermark has three perforations, the other none. Building that with **Add variant range…** means one dialog for every variant that has variants of its own. **Enter variant tree…** in the stamp's **⋮** menu on the [issue's own page](detail-pages.md#the-issue-page), or **Enter tree** on the [stamp's own page](detail-pages.md#the-stamp-page), types the whole tree at once.

Write **one variant per line — its suffix only — and indent it under the variant it belongs to**:

```
X
  A
    a
    b
  B
  C
    a
Y
```

Under `123` that is `123X`, `123XA`, `123XAa`, `123XAb`, `123XB`, `123XC`, `123XCa` and `123Y`: **a variant's number is its parent's number with its suffix appended**. Indent with spaces or tabs — the first indented line sets how much one level is, so a tree pasted with four spaces reads the same as one typed with two. **Tab** and **Shift+Tab** indent and outdent the line you are on (or every line you have selected). Blank lines are ignored, and you can paste a tree prepared elsewhere or copied from a catalogue.

Beside the text, a **preview** draws the tree as it will be: every variant's full number, whether it is **new** or already **exists**, and its kind, with the number of variants that will be created. Numbers are in your area's **primary catalog**, as in the range dialog.

**The kind — watermark, perforation, colour: the [subtype](#stamp-subtypes) — is not typed.** Choose it from the dropdown on the variant in the preview. Choosing one also gives it to that variant's new siblings that have none yet, so a level's kind is chosen once; each can then be changed on its own. The kinds stay with their variants while you go on editing the text, and a line you add to a level whose kind is set starts with that kind. A variant left on **Default** gets the collection's default subtype, as any new child stamp does.

**The text opens with the stamp's variants already in it**, and only lines that are not there yet are created — nothing is duplicated. Nothing already there is renamed or deleted from here either: removing a line leaves that variant exactly as it is (the preview shows it as **kept**), and deleting a variant stays with its own **⋮** menu. A variant whose number is not its parent's number plus a suffix — or that has no number in the primary catalog — cannot be written as a line, so it appears only in the preview, kept.

**The order of the lines is the variants' order** under each parent — the order the issue's tree, the catalogue-number grid and the stamp's page show. A new line goes where you put it among its siblings, and moving existing lines around reorders those variants.

Mistakes are shown before anything is saved, each with its line number: a line indented more than one level below the line above it, an indentation that lines up with no level, and a suffix used twice among siblings (which would give two variants one number). The same [duplicate check](duplicate-catalog-numbers.md) as the range dialog runs over the new numbers. **Add** stays unavailable while any mistake remains, and saving is all or nothing: the whole tree is created, or nothing is. At most 200 variants can be added in one go.

Each new variant comes out the way one added through the single dialog does: its parent's year, no name, filed under the same issue, and no [checklist](#checklists) tick.

### Issue and stamp names in other languages

The **Add issue** / **Edit issue** and **Add stamp** / **Edit stamp** dialogs each grow a 🌐 button beside their **Name** field, on the same terms as everything else translatable: only once a platform lists in — or an album is printed in — a language other than your collection's [default language](#default-language), one entry per language, blanks falling back to the name you typed, and everything written when you save the issue or stamp itself. They feed the `{issueName}` and `{name}` tokens in [listing titles](platforms.md#listing-templates).

Stamp names are the largest set of text to translate and every entry is typed by hand, so treat it as something you fill in for the stamps you actually list, not a job to finish up front — an untranslated stamp simply lists under its default name.

### Colnect ID

The **Add stamp** and **Edit stamp** dialogs include a **Colnect** field in the catalog-numbers section, filled in like any other number. It holds the stamp's [Colnect](https://colnect.com) Marketplace **item-ID** — the number in a catalog page's address (`…/stamps/stamp/123456-…`). It is an external reference, not a catalog number, so it has no vendor prefix and is not checked for duplicates; leave it blank if you don't use Colnect. When a stamp has one, a small dashed **Colnect** tag, with an open-in-new-tab icon, appears next to the stamp's catalog numbers — on the **Stamps** list, on the stamps inside an issue on the **Issues** list, on the copy rows in **Inventory**, and on the lines of an auction sale's lots. Click it to open that stamp's page on colnect.com in a new tab; hover it to see the recorded item-ID. The ID itself is not printed on the row, so it doesn't crowd out the catalog numbers.

When a stamp has **no** item-ID yet, the same tag appears with a **magnifying-glass** icon instead of the open-in-new-tab arrow: there is no page to open, so it runs a **search** on colnect.com for the stamp's catalog number instead. What it searches for is exactly what [clicking the catalog chip copies](inventory.md#copying-a-catalog-number) — the area prefix and the number, without your catalog's abbreviation (`PL 3690`), since Colnect knows country codes but not your abbreviations. Hover it to see the query. It is the quickest way to find the item and record its ID, after which the tag turns back into the ordinary catalog link. A stamp with no catalog number at all has nothing to search by, so no tag appears.

## The Colnect page

**Settings → Colnect** (under *Partners*) has five tabs under a strip of figures, and under that
strip a row of the [platform](platforms.md)'s own figures (see [The platform in
figures](platforms.md#the-platform-in-figures)):

- **Catalogs** — which of your catalogs each Colnect abbreviation means; see [Colnect catalog
  mapping](#colnect-catalog-mapping). The page opens on this tab.
- **Conditions** — which of Colnect's grades each of your conditions means; see [Colnect condition
  mapping](#colnect-condition-mapping).
- **Attributes** — what Colnect calls your colours, watermarks, papers, printing methods and issue
  formats; see [Colnect attribute mapping](#colnect-attribute-mapping).
- **List sync** — what each of Colnect's own lists mirrors here; see [Colnect list
  sync](#colnect-list-sync).
- **Platform** — the Colnect platform's own settings; see [Colnect platform](#colnect-platform).

The strip above the tabs says where each stands — how many catalogs are mapped, how many of your
conditions have a grade, how many attribute values still have no Colnect word, and which lists are
set to sync — and clicking a figure opens its tab. The attribute figure opens the Attributes tab
narrowed to the values still without a word, and it is the same number the tab's **Without a
Colnect word** filter shows.

Explanations sit behind the ⓘ beside a list or a field rather than on the page; this guide has the
rest.

## Colnect platform

Every collection has one **Colnect** [platform](platforms.md), configured on the **Platform** tab of
**Settings → Colnect**. It starts switched off; switch it on when you start selling on Colnect.

The tab offers only what selling on Colnect uses — the [platform's settings](platforms.md#the-platforms-settings)
less four:

- **Platform** — switched on, market and notes.
- **Offers and sales** — currency, listing language, minimum price, free extras, *refresh quick
  buys after*, the message to the buyer and the shipping options.
- **Listing texts** — the title, description, private note and photo tile label templates, and the
  limits on the description and the private note (Colnect caps both at 100 characters).
- **Photos** — all of them: the limits, cover symbols, sides, collage template, single photos and
  series grouping.

Left out: the **default listing type** and **default starting price**, because Colnect sells at a
fixed price only; the **description format**, because Colnect's short description is plain text —
a Colnect offer's always is; and the **max title**, because Colnect's sale form has no title. The
title template stays: it names the offer and its sets here, and the message to the buyer lists items
by it.

Offers on it are what the [listing checks](offers.md#what-the-assistant-cant-post) in the bulk
listing workspace test against what Colnect's sale form needs — an item-ID on every stamp, a grade for
every condition, and sets that are interchangeable — before you hand one to the Assistant. Offers on
any other platform are checked against nothing and listed by hand. The mappings in the other tabs are
the collection's and work whether or not the platform is switched on.

## Colnect catalog mapping

Colnect catalog pages list numbers under Colnect's own catalog abbreviations (`Mi`, `Sn`, `Yt`, `Sg`, `AFA`, `Pol`…), which don't all match yours — notably Colnect's `Pol` is **Fischer**, which you may abbreviate `Fi`. The **Catalogs** tab of **Settings → Colnect** records, per collection, which local catalog each Colnect abbreviation means.

You only need a mapping where the abbreviations **differ**. Any Colnect abbreviation without one automatically maps to a local catalog whose abbreviation is spelled the **same** (case-insensitive) — so `Mi` → your Michel needs none. Anything still unmatched is simply **ignored**, never an error. Each mapping is a Colnect abbreviation plus the local catalog it points to; an abbreviation can be mapped only once per collection. (This mapping is preparation for future Colnect number-matching; on its own it changes nothing about your stamps.)

The tab is a [list beside the selected mapping's detail](#pages-with-a-list): pick a mapping on the left to change its **Colnect abbreviation** or the **local catalog** it maps to, and **Save**; **Delete** removes it. **Add mapping**, at the top right, opens an empty one in the same place — it waits until the collection has a catalog to map to.

## Colnect condition mapping

Your [conditions](#stamp-conditions) are your own — the names, abbreviations and order you chose. Colnect's sale form instead offers a **fixed list of five grades**, the same under every item. Listing a copy there means translating between the two, so the **Conditions** tab of **Settings → Colnect** records it once.

Every one of your conditions gets a row, with a picker holding Colnect's five grades:

| Colnect grade |
| --- |
| MNH - Mint Never Hinged |
| MH - Mint Hinged |
| MNG - Mint No Gum |
| U - Used |
| CTO - Cancelled To Order |

Pick the one each condition means; each change saves on the spot, so there is nothing to submit. Leave a condition on **— not mapped —** when you never list it on Colnect — a First Day Cover has no grade there, and that is a legitimate blank rather than a mistake. Unlike the catalog mapping there is **no automatic fallback**: nothing is guessed from a name or an abbreviation, because a wrong grade on a listing you publish is worse than one you fill in yourself. A copy whose condition is unmapped simply cannot be listed on Colnect, and the [bulk listing workspace says so](offers.md#what-the-assistant-cant-post) before you start filling a form. The line above the list counts how many of your conditions have a grade.

## Colnect attribute mapping

The **Attributes** tab of **Settings → Colnect** says what Colnect calls each of your
[colours, watermarks, papers and printing methods](#filling-attributes-from-colnect). Colnect prints
them as words of its own — *Carmine*, *Grey Red* — so this is a field rather than a picker: type the
word as Colnect prints it beside your value, and it saves when you leave the field or press Enter.
A blank field is the unmapped state.

The tab shows **one list at a time**; pick it with **List** above the rows. **Without a Colnect
word** narrows every list to the values still blank, with the number of them beside it — the same
number the summary strip shows, and clicking that figure opens the tab already narrowed. **Fill
matching** fills in every blank value of the list shown with the value's own name, where no other
value in that list has already taken the word; you correct the ones that are not right. Nothing is
ever created from a Colnect page: a Colnect word that maps to none of your values is reported, and
the Assistant fills in the rest.

The last list is your [issue formats](#issue-formats): what Colnect prints as a stamp's
**Format** — *Souvenir Sheet*, *Miniature Sheet*. **Fill matching** gets most of them right, since
*Souvenir sheet* and Colnect's *Souvenir Sheet* are the same word. Colnect's **Stamp** means an
ordinary stamp, which is no issue format, so it is never mapped: the field refuses it, and a page
saying *Stamp* leaves the stamp's issue format as it is.

## Colnect list sync

Colnect keeps four lists of its own — **Collection**, **Swap**, **Wish** and **Sell** — and an exchange usually starts from one of them: a possible partner opens your Swap list to see whether there is anything they want. That only works if the list still says what you actually hold for trade. Colnect offers no way to push your data there, but it does **export** a list as a CSV file, so keeping the two in step is a loop: export the list, load it here, look at what differs, and fix whichever side is wrong.

The **List sync** tab of **Settings → Colnect** is where you say what each of those lists is supposed to mirror. Three of the four are listed, whether or not you have set them up — the **Wish** list is not synced:

| Colnect list | Mirrors, by default | Source of truth |
| --- | --- | --- |
| Collection | Copies in the collection | Stamporama |
| Swap | Copies for trade | Stamporama |
| Sell | Copies for sale | Stamporama |

**Mirrors** is which of your own things the list stands for. The three predicates all count copies **in hand** — delivered and not disposed of — because a copy you have already sold is not on offer, and a Colnect list still naming it is exactly the discrepancy worth seeing.

**Source of truth** is which side wins when the two disagree, and therefore what gets proposed about an item that is on Colnect but not here: with **Stamporama**, removing it there; with **Colnect**, flagging a copy you already hold so that this side matches — nothing is ever created here from a Colnect row.

The **Wish** list stays on Colnect only. It used to mirror the want list, which [collecting goals](collecting-goals.md) replaced: a goal is a rule about a whole scope, not a list of stamps, so there is nothing here for Colnect's Wish list to be compared with. Stamporama no longer reads it, compares it or proposes changes to it, and what you keep there is yours to edit on Colnect.

**Sync** switches a list on. A list left off is simply never compared, and switching it off later parks it without forgetting how you set it up. Each control saves on the spot, so there is nothing to submit, and the line above the lists counts how many are synced. A list switched on appears on the **[Colnect](colnect-lists.md)** screen, which is where the export is loaded and the differences are read.

Comparison is by **[Colnect ID](#colnect-id)**: a stamp that carries one can be found in an export, and a stamp that does not is not comparable at all — it is neither a match nor a difference. Filling those IDs in is what the [Assistant](assistant.md) is for.

Custom Colnect lists are not offered yet; the three standard ones above are.

## Connecting the browser extension

The **Stamporama Assistant** browser extension matches marketplace catalog pages against your stamps. **Settings → Assistant & API** connects it, and there is nothing to type: click **Connect Stamporama Assistant**, then — with that page still in front — click the Assistant icon in your browser toolbar. The page hands the extension this instance's address, this collection, and a one-time code; the extension trades the code for its own access token and reports back on the page. Because the page is served *by* the instance, the address is always right, which is also how your test server and your everyday one stay apart without you having to remember which is which.

The one-time code lives for about five minutes and works once. If you wait too long, or want a fresh one, click **Start again**. Connecting the same instance and collection again refreshes that extension profile in place with a new token — that is how you recover from a token you revoked or lost, and it keeps whatever you named the profile.

Below the tokens, **Connected apps** lists the apps that signed in to your account themselves — Claude added as a connector, for one — with which collections each reaches, what it may do and when it was last used. The list is your account's, so it is the same in every collection's Settings. In a row's `⋮` menu, **Change access** switches an app between *All collections* and *Only selected collections* and ticks or unticks them, and **Disconnect** cuts it off at once. See [Connecting an AI assistant](agent-api.md).

### Assistant tokens

### Filling in catalog numbers from Colnect

A Colnect page usually lists more catalogs than you keep numbers for. When an item is matched to one of your stamps, the Assistant can **fill in the catalogs your stamp has no number for** — the **Fill missing catalog numbers** switch in the Assistant window (and in its Options), on by default.

- Only **missing** catalogs are filled. A number you already have is **never** overwritten or changed.
- Where Colnect prints a **different** number for a catalog you already have, it is only **reported** — shown against the stamp, never written.
- The **country prefix is stripped** on the way in, because your area already supplies it: Colnect's `Mi: PL 3690` is stored as `3690` under an area whose Michel prefix is `PL`. When the prefix Colnect prints is **not** the one your area sets — or your area sets none for that catalog — the number is **skipped and reported** rather than stored with a country code inside it. Numbers with no prefix at all (`BL132`, `3706-3711`, `ATM2.2x`) are stored exactly as printed.
- A fill that would create a [duplicate catalog number](duplicate-catalog-numbers.md) follows your collection's setting: **blocked** and reported under *Block*, added with a warning naming the other stamp under *Warn*.

Everything is shown before anything is written: proposed additions appear as dashed `+ Sn·PL 3382` chips under the stamp, and anything deliberately not added is listed with its reason. Nothing is written until you press **Write** (or **Use this** on a stamp you picked). Stamps that were **already linked** to that Colnect item are filled too, so revisiting a page you matched months ago picks up catalogs Colnect has added since.

### Assistant tokens

The same screen lists every connection as a **token**, whether it came from registering or was generated by hand, as a [list beside the selected token's details](#pages-with-a-list): what it is for, what it may do, when it was made and when it was last used, and **Revoke**. Revoking one stops that extension immediately. You only need **Generate token**, at the top right of the page, for something that cannot register itself — a script, or a browser without the extension — in which case copy the **Collection ID** shown above the list and the token into the extension's options; the token is shown **only once**, in a window of its own, so if you lose it, revoke it and generate a new one. In the extension, a token belongs to a **profile**: one Stamporama instance plus one collection. If you run more than one instance, or match against more than one collection, connect once per combination and switch between them — the extension only ever talks to the **active** profile, and names it, in its own colour, above every match it is about to write. Each token says what it may do — **read only**, or **read and write** — and what it was minted for; both are shown on its row and in its details, and [the Assistant page](assistant.md#tokens-and-what-each-one-may-do) covers the choice. Anything that can write is worth treating like a password; revoke any you no longer use.

## Merging two issues

Two issues in the same area can be merged into one — useful when the same set was entered twice or a split turned out to be unnecessary. Open the **⋮** menu of the issue you want to **remove** and choose **Merge into another issue…**, then pick the target issue to keep. The dialog reports how many stamps will move and warns if any catalog number appears in both issues (advisory only — the merge is still allowed).

On **Merge**, every stamp under the source issue — including its nested children, whose tree structure is preserved — is reassigned to the target as root nodes, and the now-empty source issue is deleted. Inventory copies are unaffected: they reference the stamp, which now belongs to the target. **This cannot be undone**, so the confirmation names the source issue that will be deleted.

If the merged-in stamps push the target issue's **declared catalog range** beyond its bounds, the same **Widen range / Keep as-is** prompt appears immediately after the merge, so you can decide whether to extend the target's declared range to cover them.

## Duplicate issue names

When you type a name in the **Add issue** dialog, Stamporama checks whether an issue with that same name already exists **in the selected area** (the check ignores case and surrounding spaces). If one does, a small **⚠ warning icon** appears inside the name field; hover it to see a tooltip naming the existing issue(s) and their year. The warning never blocks you — the same name can legitimately repeat, so you can create the issue anyway if the duplicate is intentional. The check is per area only: the same name in a different area (for example, the same series name across two countries) is not flagged.

## Editing an issue's catalog numbers in one grid

Numbers generated when an issue is created are only the start. To add a **second catalog** to an issue that already has its stamps, or to correct a run of numbers that came out wrong, open the issue's **⋮** menu on the **Issues** list and choose **Edit catalog numbers…** — or press **Catalog numbers** at the top of the issue's own page. You no longer have to open each stamp in turn.

The grid has **one row per stamp of the issue, variants included**, indented and in the same order as the issue's stamp tree, and **one column per catalog** the stamp form offers for the issue's area, with the area's leading catalog first. A column header shows the catalog and the prefix its numbers carry here (`Mi·PL`); hover it for the catalog's full name. A stamp on none of the issue's checklists is marked *extra*.

It types the way the [variant price grid](variant-prices.md#the-grid) does:

- The **first cell takes the cursor** as soon as the grid appears.
- **Tab** moves **down a catalog column**, and on to the top of the next column at the end of one, so a whole catalog's numbers are entered in one pass. **Shift+Tab** goes back. Off the **last** cell it lands on **Done**.
- **Enter** saves the cell and closes the grid. If the number is refused, the grid stays open with the message on the cell.
- There is **no Save**. Each number is written when you leave the cell; **Done** only closes.
- **Clearing a cell removes that catalog's number** from the stamp.

A number **repeated within one catalog** in the issue is marked in amber, and hovering it names the other stamps that carry it. It is still saved — a repeat is usually a typo, but not always. In a collection set to **block** [duplicate catalog numbers](duplicate-catalog-numbers.md), a number another stamp already carries is refused instead, exactly as it is in the stamp form.

The issue's **declared range follows the numbers**: every number you save recomputes that catalog's range from the issue's checklist stamps — see the next section.

## Keeping an issue's catalog range in step with its stamps

An issue can declare a **catalog number range** per catalog (a **First** and optional **Last**, e.g. `100`–`105`). Stamporama checks whether the stamps on the issue's **checklists** still fit inside that declared range and flags it when one **extends beyond** it. Only stamps on a checklist count — optional extras such as blocks or varieties never widen the range. When an issue carries several checklists, all of them are read together: an issue publishes one range of numbers however many sets are collected inside it. Only **standard** checklists count here, whether or not specialised ones are shown: the declared range is stored with the issue, and what it says must not depend on which screen it was last edited from (see [Standard and specialised checklists](#standard-and-specialised-checklists)).

**When you add a stamp** that is on a checklist and whose catalog number falls outside the issue's declared range, the **Add stamp** dialog shows the proposed widened range (for example, `Mi 100–105 → 100–106`) and asks you to choose before saving:

- **Widen the issue's declared range to cover this stamp** — the range is updated as part of adding the stamp.
- **Keep this stamp outside the declared range** — the stamp is added and the range is left as-is.

You cannot save the stamp until you pick one, so the decision is never made for you.

**On an existing issue**, the same situation is surfaced after the fact:

- The affected **catalog-number chip** on the **Issues** list turns to a warning colour. Hover it to see the widened range being proposed.
- The issue's **⋮** menu always offers **Recompute declared range…**, which re-runs the check against every stamp currently attached to the issue. The dialog lists each affected catalog as *current → proposed* and lets you **edit the proposed First/Last by hand** before committing; nothing is written until you press **Apply range**. When every declared range already covers its checklist stamps, the dialog says so and there is nothing to apply.
- You can also do it from the **Edit issue** dialog: the same suggestion appears under **Catalog numbers** with an **Apply** button that fills in the widened First/Last; save the issue to keep it.

The check only ever suggests **widening** a range, never narrowing it — a range that is broader than the checklist stamps you have entered so far is normal while an issue is still being filled in, so it is never flagged. Comparison stays within the **same numbering family** as the range: for a plain numeric range like `100–105`, a block (`BL12`) or sheetlet (`Ark. 103`) that belongs to the same issue is a different family and is left alone, whereas a range written as `BL17–BL18` **is** extended by `BL19`.

The **basic numbering takes precedence**. If a range was declared in a special numbering — for example a block range `BL1–BL3` — and a checklist stamp with the basic numbering (a plain number like `200`) is added, the series **adopts the basic numbering**: the proposal replaces the block range with the basic one (`BL1–BL3 → 200`) rather than extending it.

**The [catalog-number grid](#editing-an-issues-catalog-numbers-in-one-grid) does not propose — it recomputes.** There you are editing the very numbers the range summarises, so each number you save sets that catalog's range to the lowest–highest of the checklist stamps' numbers, with no question asked: it **widens**, it **narrows**, it **appears** for a catalog the issue had no range for, and it **goes away** once no checklist stamp carries a number in that catalog. The family rules are the ones above — basic numbering first, then the range's own family, then a family every number shares (`Bl5`–`Bl7`). Numbers spread over several families with no range to choose between them leave the range as it was, for you to declare. Extras on no checklist never count, and an issue with no checklist stamps at all keeps whatever range it has.

## Checklists

A **checklist** is a named list of stamps that counts as one complete set. Most issues need exactly one — the issue *is* the set — and that is how Stamporama behaves out of the box: the issue's row shows one count and one catalog-value total, exactly as before checklists existed.

Some publications are collected more than one way, and those need several:

- a **basic** set beside a **specialized** one that adds varieties, tabs and perforation types;
- **perforated** beside **imperforate**, printed by the catalog as two series in one block;
- the **tabbed** stamps as the goal, with the plain ones as background — or both, separately.

Each checklist has its own completeness and its own catalog value (the issue's row adds them up with each stamp counted once — see [What the issue row shows](#what-the-issue-row-shows)), and its own **order** — the sequence the set reads in, which starts as the catalog's and is yours to change.

### Standard and specialised checklists

Every checklist has a **type**:

- **Standard** — a set you collect in everyday work: a series, a series perforated and imperforate as two checklists. Every checklist you had before types existed is standard, and a new one is standard unless you choose otherwise.
- **Specialised** — a finer goal, used mostly for building albums or completing a specialised collection: one checklist holding every colour variant of one particular stamp, say.

Specialised checklists are many and rarely needed day to day, so **only standard checklists are shown and counted until you switch them on**. The switch is the **Show specialised checklists** chip, offered wherever checklists are listed or chosen — the **Issues** list's toolbar, the stamp picker, an issue's page and its checklists editor, the **Checklists** screen, **Add to checklist…**, the **Entries** of an [album](albums.md) that has no collecting goal, the offer generator, the lot builder, **Series from singles** and the **Completeness** screen. It is **one setting**: turning it on or off in any of those places does it everywhere, and it is remembered for this collection in this browser.

**With it off**, specialised checklists are absent everywhere checklists are listed, offered or counted: the issue rows' badges, totals and stamp chips, the tree's branches (a stamp that is only on specialised checklists sits under **Not on a checklist**), the issue page's cards and completeness grids, the set completeness on the **Copies** list and in a purchase, the **Overview**'s progress, the stamp form's **Counts towards** boxes, the run-of-tiles checklist choice, the sets the offer generator, the lot builder and **Series from singles** build from, **Gather new checklists** on an album that has no collecting goal (an album on a goal gathers by the kinds stored with the goal and the album, whatever the switch says), the **Checklists** screen and the **Completeness** screen.

**With it on**, they appear everywhere too, each marked with a small **specialised** badge — or *(specialised)* after its name where only text fits — so the two kinds stay apart.

**What already uses a specialised checklist keeps working with the switch off.** An album entry built on one stays in its album and is printed, and a run of tiles identified on one goes on. The entry's own screen names the checklist and marks it *specialised*. Saving a stamp while the switch is off leaves its places on specialised checklists exactly as they were — the form could not show them, so it does not change them.

You set the type when you add a checklist, beside its name, and can change it later: an issue's checklists editor shows the type under the name, and the checklist's **⋮** menu offers **Make specialised** or **Make standard** — in that editor and on the **Checklists** screen alike. Changing it moves nothing else: its stamps, its order and everything built on it stay as they are.

### Managing an issue's checklists

Open **Checklists…** from the issue's **⋮** menu, or **Manage…** on the **Checklists** card of the issue's own detail page — both open the same editor, on the issue's first checklist. A checklist's branch on the Issues list opens it too, with that checklist picked: **Edit checklist…** in the branch's **⋮** menu.

The editor is one dialog in two halves. **On the left**, the issue's checklists; **on the right**, the one you picked — its name, its type and its stamps. **Every change is saved as you make it** — a tick, a drag, a type, the checklists' order; a name or a translation when you leave its field — so there is nothing to save at the end, only **Close**.

The list on the left is wide enough for a checklist's name of ordinary length — *Six Year Reconstruction Plan* — to read whole beside its stamp count; a longer name is cut short, and shows in full when you point at it.

On the left you can:

- **Add** a checklist with **+ Add checklist**. It appears at the end of the list as *New checklist*, picked at once, with an empty name field and the type **Standard**. It is saved the moment you give it a name; until then you can already choose its type and tick its stamps, and **⋮ → Discard** drops it. An issue with no checklist yet opens with the list empty and **+ Add checklist** as the one thing to do.
- **Reorder** them by dragging the ⠿ grip. The order matters: the **first** checklist is the one the issue's row shows, and the one a new stamp joins by default — the first **standard** one, since a specialised checklist is never what *the issue's set* means. With specialised checklists switched off, reordering the ones shown leaves the hidden ones where they were. The **Show specialised checklists** chip above the list is the same switch as everywhere else.
- Open a checklist's **⋮** for **Apply size…**, **Make specialised** / **Make standard**, or **Delete**. Deleting one leaves the stamps in the issue — only the goal goes, along with its completeness figures. If the checklist is in an [album](albums.md), the confirmation names the album: it loses its card for the checklist.

On the right:

- **Name** — *Basic set*, *Imperforate*, *With tabs*. A checklist cannot be left without one: clearing the field puts the name back.
- **Translate** the name with the 🌐 button beside it. It is what an [album](albums.md#the-language-is-the-albums-own-and-it-changes-the-plan) printed in that language calls the checklist. A checklist still named after its issue needs nothing here: it uses the issue's own translation unless you give it one of its own.
- **Type** — [**Standard** or **Specialised**](#standard-and-specialised-checklists).
- **Stamps**, in **one list**. At the top, the stamps on the checklist **in the order the set reads**, numbered, each with the ⠿ grip to drag it and a tick to take it off. Below them, under **Not on this checklist**, the rest of the issue's stamp tree, indented as on the issue's own rows and unticked; **ticking one puts it at its place in the issue's order** — or, on a checklist with an order of its own, at the end. A stamp that is on the checklist but has a variant that is not stays in the tree, dimmed and ticked, so the variant reads under the number it hangs from. Every row carries the same catalog-number chips the issue's own rows do — `Mi·PL 200` rather than a bare `200`, so a stamp listed in three catalogs reads as three labelled numbers instead of three anonymous ones. Anything left unticked is an extra the issue holds but no set counts.

  **A checklist follows the issue's stamp order** until you give it one of its own: its stamps read as the issue's tree reads, top to bottom — a stamp, then its variants under it — keeping only the ones on the checklist, and when you [reorder the issue](#putting-the-stamps-in-your-own-order) the checklist reorders with it. **Dragging a stamp by its ⠿ grip gives the checklist an order of its own**: **Own order** then shows beside *Stamps*, the issue's reordering no longer moves it, and **Follow the issue's order** beside it puts it back. Give one its own order where the set is laid out differently from the issue — a specialised checklist arranged by colour, say. Every screen that lists the checklist follows its order, whichever way it gets it — an [album](albums.md) page, the copies an intake creates from a whole set, the lines an auction lot or a trade takes it as, the stamps a set is still missing.

Names are **labels, not identifiers**: the same name may repeat freely across issues, and *Imperforate* on two different series is two unrelated checklists that never meet on one screen. Within **one** issue a repeated name is allowed too, but the field shows a **⚠** saying so — two checklists called the same thing read alike everywhere they are listed, and you can still save it if that is what you meant.
- **Reorder** them by dragging the ⠿ grip. The order matters: the **first** checklist is the one the issue's row shows, and the one a new stamp joins by default — the first **standard** one, since a specialised checklist is never what *the issue's set* means. With specialised checklists switched off, reordering the ones shown leaves the hidden ones where they were.

### Putting a stamp on a checklist

The **Add stamp** and **Edit stamp** dialogs carry a **Counts towards** list with one box per checklist of the issue — tick as many as apply. Specialised checklists are among them only while they are switched on, marked **specialised**. On an issue that has no standard checklist yet, the list is a single **Required for completeness** box; ticking it starts the issue's set, named after the issue.

Leave every box clear for an extra the issue holds but no set counts.

### Which checklists a stamp is on

On the **Issues** list, when an issue carries **more than one** checklist, every stamp row of its expanded tree names the checklists that stamp is on, as small rounded chips right after its title — one per checklist, none for a stamp on none of them. Each checklist has **its own colour**, taken from its place in the issue's order of checklists, so it is the same colour every time you open the issue; the **Checklist** filter chips and the branch headings below wear the same colours. A long name is shortened on the chip; hover it for the whole name. An issue with a single checklist shows no such chips — they would say the same thing on every row. The **stamp picker** — the browser you reach from identifying a tile, a purchase order's intake or a lot's composition — names them on its stamp rows the same way.

### Checklists as branches

The **Checklists** control in the Issues list's toolbar decides how an expanded issue's checklists show its stamps. It applies to every issue and is remembered.

- **Tree** (the default) — each checklist is a **branch** under the issue, collapsed when the issue opens, so you see the sets first. A branch's heading names the checklist in its colour, with its stamp count and how complete it is (stamps held over stamps on it, in any condition, and how many complete sets — the figure the issue's own page shows) and, at its right end, what the checklist is worth by the catalogue — the same total the issue's page gives that checklist, with the same `~` when part of it is an estimate and the same warning when it is partial or uses older-edition prices. A checklist with nothing priced shows no value, and **Not on a checklist** never does. The value is the checklist's own: a search narrowing the list does not change it, any more than it changes how complete the checklist is. Click the heading to open it. A stamp on two checklists appears under both. Under a stamp on the checklist hang **all its variants**, at any depth: those on the checklist are drawn as usual, those not on it — on no checklist, or on another one — dimmed, so at the checklist you can see whether the stamp has variants at all. They still open and keep their menu, and they do not add to the branch's count or completeness. Stamps on no checklist and not hanging under a stamp on one get a branch of their own, **Not on a checklist**, shown only when there are any. A branch you open stays open until you collapse the issue. While a search narrows the list, the branches holding a match start open and the others are left out.
- **Flat** — every stamp in one run, with the **Checklist** filter chips described below.

An issue with **one** checklist is drawn as branches in **Tree** mode too — the checklist's branch, then **Not on a checklist** — whenever there are stamps that are not on the checklist and do not hang under a stamp that is, so a checklist of two stamps in an issue of forty is found at a glance. When every stamp is on the checklist or is a variant of one that is, there is nothing to set apart and the stamps sit straight under the issue. In **Flat** mode an issue with one checklist always lists its stamps straight under it.

A checklist's branch has its own **⋮** menu with the issue's actions that make sense for one checklist, each acting on **that checklist's stamps** only:

- **Add stamp** and **Add stamp range…** add the new stamps to the issue **and to this checklist** (rather than the issue's first one).
- **Add copy** offers only this checklist's stamps to pick from; **View copies** and **View offers** list the copies and offers of its stamps; **Show valuation** opens its own valuation.
- **Price variants…** and **Edit catalog numbers…** open the grids over this checklist's stamps, with any stamp they hang under for context. **Price variants…** also brings each stamp's **variants**, at any depth, whether or not they are on the checklist — a stamp with variants takes its value from them, so without them it could not be priced. They are priced as on the issue's whole grid. Errors, plate flaws and other entries filed under a stamp are not variants and stay off unless the checklist lists them.
- **Apply size…** works on this checklist, as from the issue's checklists editor.
- The checklist's own: **Edit checklist…**, which opens the issue's checklists editor with this checklist picked — its name and translations, its type, its stamps and their order — and **Delete checklist**, which asks first and says what uses it.

What belongs to the issue as a whole — moving or merging it, recomputing its declared range, its format multipliers, editing or deleting it, opening its page — stays on the issue's own row. While **Reorder** is on, the tree is shown whole, without branches.

The **stamp picker** groups an expanded issue's stamps the same way, with the same **Checklists** control beside its filter box — one choice for both, so switching it in either place switches it in the other. Its branches carry no **⋮** menu, the picker being for choosing a stamp; where the picker offers a checklist as a whole — **Its stamps, in turn** while identifying a run of tiles, **+ Whole checklist** while adding a set to a lot — that button sits on the checklist's branch heading.

### Showing one checklist at a time

When an issue carries **more than one** checklist, expanding its row in **Flat** mode puts a **Checklist** filter above the stamp tree — and the same control sits in the header of the **Stamps** card on the issue's detail page. On the Issues list each chip wears its checklist's colour. Every checklist the issue carries is there **by name, as its own chip**, so you can see what you are choosing between before you choose: click one and the tree narrows to the stamps on it, click a second and it shows the stamps on either.

A stamp that is not on the picked checklists disappears, with two exceptions, both drawn dimmed. A **parent whose variant did make the cut stays**: `309AP` on its own is a number nobody can place, so the `309` it hangs under remains as context — visibly not part of the set, but there to read the numbering off. And a stamp that made the cut **keeps its variants** below it, so you can see what varieties it has; the ones the picked checklists list are drawn as usual. This is exactly what a checklist's branch shows in **Tree** mode.

Click the picked chips off again to get the whole tree back; nothing picked means *no filter*, not *nothing*, which is why there is no **All** chip to hunt for. The choice is not remembered — it is a way of looking at one issue for a moment, not a setting.

The same filter sits in the **stamp picker** — the browser you reach from a purchase order's intake or an auction lot's composition — above each expanded issue's tree in **Flat** mode. When it empties the tree, the row says so rather than looking like an empty issue.

An issue with a single checklist gets no filter: there is nothing to choose between. The one exception is the issue's detail page after you click that checklist on its **Checklists** card — the filter then appears with it picked, so the way back to the whole tree stays in sight.

### What the issue row shows

- **One checklist** — the row is unchanged: `12/14` (stamps on the checklist over stamps in the issue) and the set's catalog-value total beside it.
- **Several** — the badge reads `3 checklists`; hover it to see each name, its size and its total. The row deliberately does not grow a line per set. It still shows **one** catalog-value total beside the badge: the stamps on all its checklists, **each counted once** even when two checklists both list it. Two checklists with no stamp in common — *Imperforate (A)* at ~180 PLN and *Perforated (B)* at 120 PLN — read `~ 300.00 PLN`. The total counts the stamps the issue's completeness count does, so while [specialised checklists](#standard-and-specialised-checklists) are not shown, a stamp only they list is not in it.

The issue's own **detail page** is where several checklists get room: a **Checklists** card listing them all — click one to narrow the stamp tree to it, or **Manage…** to open the same editor as the row's **⋮ → Checklists…** — and one completeness grid and one catalog-value card each. See [The issue page](detail-pages.md#the-issue-page).

### Checklists that span several issues

Some sets are not one issue's: a thematic set, a definitive series printed over several years and several issues, *all Grosik 1928–1932*. Those live on the **Checklists** screen, in the **Catalog** section of the sidebar. It lists only the checklists that span issues — an issue's own checklists stay on the issue.

- **New checklist** starts one, names it and sets its [type](#standard-and-specialised-checklists). The **Show specialised checklists** chip beside it decides whether the specialised ones are listed; each row's **⋮** menu can **Make specialised** or **Make standard**. The same ⚠ as on an issue warns when the name is already taken by another checklist on this screen; you can still save it.
- **Adding stamps.** On the **Issues** list, tick the stamps on the expanded trees — across as many issues and areas as you like — and choose **Add to checklist…** in the selection bar. Pick the checklist, or **New checklist…** to start one from the ticked stamps. Only the stamps you ticked join, **not the variants a tick brings along**: a copy of a variant already counts for the stamp it is a variant of, so the set lists `309` and a `309A` in your album fills it. Stamps already on the checklist are left where they are, and new ones go after them.
- **Stamps and order…** in a row's **⋮** menu lists what is on the checklist, each stamp with its catalogue numbers and the issue it comes from. Drag the ⠿ grip to set the order the set reads in, or take a stamp off with **−**. Each change is saved as you make it.
- Each row shows the checklist's **size**, how many **issues** it reaches, how **complete** it is (stamps held over stamps on it, in any condition, and how many complete sets) and its **catalogue value** — read exactly as an issue's checklist is. Each stamp is priced on the leading catalogue of **its own area**; when those catalogues are in different currencies, the total is given in your base currency.
- **Add to album…** puts the checklist into an [album](albums.md) as one card, at the end. An album with no collecting goal gathers only its own area's checklists, so this is how one spanning issues gets in; an album on a goal gathers it itself where it names a stamp of the goal.
- **Apply size…** writes a width and height onto every stamp on it, as from an issue's checklist.
- **Delete** asks first and names the albums the checklist is in. The stamps stay in their issues.
- Drag the ⠿ grip on the list to put the checklists in your own order.

A checklist spanning issues is also offered when a ticked run of scan tiles is identified as a set: it appears on the row of every issue it reaches.

### Elsewhere

- **Purchase intake** and **auction lot composition** offer a *whole set* button per checklist rather than one *whole issue* — the button names the goal it will add.
- The stamp list and the issue's stamp tree show a stamp **in bold** when it is on at least one checklist.
- A stamp's own detail page names the checklists counting it, under each issue it belongs to.

## Completeness

**Completeness**, in the **Collection** section of the sidebar, says how complete one of your
[collecting goals](collecting-goals.md) is — *how much of Poland 1918–1939, to my standard, do I
hold?* Completeness exists only for goals: an area that no goal covers has none, because without a
goal nothing says what you are collecting there or to what standard. With no goal yet, the screen
says so and links to **Goals**.

- **Goal** — pick one of your goals; the first is shown to begin with. A paused goal can be picked
  too.
- **Line** — for a goal of several scope lines, the whole goal or one of its lines (*Poland
  1918–1939*); an *except* line is not offered, as it is not a part of the goal.

The choice is kept in the page address, so a view can be bookmarked or shared.

**Everything is counted by the goal's own rules** — the stamps its counted checklists name in its
scope are its positions, and a position is **held** when a copy in the collection fills it: a copy in
a condition the goal's priorities leave out does not, and copies for sale or on their way do not. It
is the same reading as the goal board on the Goals screen, so the figures agree with it.

**The summary** gives **Positions held** — held over all the goal's positions, each stamp once
however many checklists name it, with the percentage (rounded down, so it reads 100% only when
nothing is missing) — and **Complete checklists**, those of the goal's checklists held whole. Below
them, the board's four figures: *fine*, *below the line*, *without the required certificate* and
*missing*; for the whole goal each opens the Stamps list narrowed to those stamps.

**Incomplete checklists** lists the checklists the goal counts that still miss a position, **closest
to complete first** — *11/12* before *1/2*, and of two at the same share, the one with fewer missing.
Each row names the issue and the checklist (or the checklist alone, for one that spans issues), the
issue's year, positions held over positions on it and how many are missing; the name opens the
issue. Open a row with its arrow to see the **missing stamps** by catalogue number, in the
checklist's own order.

A copy of a variant counts for the stamp it is a variant of, as everywhere.

## Catalogs

**Settings → Catalogs** keeps the catalogues your stamps are numbered and priced in, three levels
deep: a **vendor** (*Michel*, abbreviated *Mi*), the **catalog names** it publishes (*Michel
Deutschland*, each with the currency its prices are in), and the **editions** of each you price from
(*2024*). They are one tree on the left of the page, each level indented under the one it belongs to,
and any of them can be selected and edited on the right.

- **Add vendor** is the page's button at the top right.
- A selected vendor's pane has **Add catalog name**, and a selected catalog name's has **Add
  edition** — an addition always happens under the item it belongs to.
- Deleting a vendor deletes its catalog names and editions with it, and deleting a catalog name its
  editions; you are told so before anything goes.

### How far a catalogue overstates

Catalogues overstate what stamps actually fetch, and by very different amounts — a Michel figure ten
times the realised price is nothing unusual, while Fischer typically runs two to five times. The app
learns this from the results you record (see [Estimated value](#estimated-value) and the
[bid recommendation](auctions.md#why-percent-of-catalogue-is-not-one-of-these)), and a catalog name's
pane has two lines about it:

- **Manual percentage** — your own estimate of what stamps sell for, as a percent of the catalogue
  price: `10` for "Michel runs ten times high", `40` for two and a half times. With `15`, a stamp at
  4.00 in the catalogue is estimated at 0.60. Leave it blank for none. It is used only while this
  catalogue has **fewer than three results** of its own; until then it stands in for the single
  collection-wide *Catalogue fallback* percentage, which is what a catalogue with none still uses. Left
  blank, the catalogue uses its **vendor's** percentage, if the vendor has one; the field then shows it
  as a hint (*10 (Michel)*).
- **Learned percentage** — what this catalogue's own recorded results say, in the same unit, with how
  many results it comes from: *55% of the catalogue price, from 26 results*. Under it stands whether it
  is used: *Used instead of a manual percentage* once there are three results, *Not used yet: it takes 3
  results* before that. *No recorded results yet* when there are none.

This used to be a **factor** you divided the catalogue price by. The figures you had typed were carried
over with the same meaning: a factor of 15 is now 6.67%, and no estimate changed. If you had typed 15
meaning 15%, type `15` again.

A **vendor** has a **Manual percentage** too: set it once (`10` on Michel) and every catalogue of that
vendor without one of its own uses it. A catalogue's own percentage always wins over its vendor's. An
[AI assistant](agent-api.md) connected to Stamporama can read these percentages and set them for you.

**Results from another catalogue are never used.** A stamp whose catalogue has too few results and no
manual percentage (its own or its vendor's) does not borrow the ratio learned from your other catalogues — your
Fischer results say nothing about how far Michel overstates. It takes the *Catalogue fallback*
percentage instead, and every Estimated value resting on it is marked in amber — on the offer, on the
Listing row and in *Apply pricing*'s preview (*Estimated is a fallback*) — as the sign to set a
percentage here.

A stamp's catalogue is the one its catalogue value is read in — its area's valuing volume.

## Stamp conditions

Each collection keeps its own list of **conditions** — the grades used when valuing stamps (for example Mint Never Hinged, Mint Hinged, Used, or Cancelled to Order). Manage them from **Settings → Conditions**.

- Every new collection starts with a default set: **MNH**, **MH**, **MNG**, **U**, **CTO**, and **FDC**. These are ordinary conditions — rename, reorder, or delete any of them.
- **Add** a condition with a full name (e.g. "Mint Never Hinged") and a short abbreviation (e.g. "MNH").
- Give a condition its catalogue **symbol** — `**` for MNH, `*` for MH, `(*)` for no gum — in the
  **Symbol** box beside the abbreviation. It is optional and empty until you fill it in, including on
  the default conditions, and it is the same in every language. It feeds the `{conditionSymbol}`
  token in [templates](platforms.md#listing-templates); a condition without one prints nothing there.
- Give each condition a **colour**, so its chip stands out wherever copies are listed — see [Condition and certificate colours](#condition-and-certificate-colours) below.
- Tick **Price column only** for a condition the catalogues price but no copy is ever in — the cover
  columns, such as Fischer's **FP**, **FW** and **FM** or Michel's ⊠ **EF**, **MeF** and **MiF**. Such a
  condition keeps everything a condition has — name, abbreviation, symbol (⊠), translations, colour,
  its place in the order — and its row says *Price column*. See
  [Price-column-only conditions](#price-column-only-conditions) below.
- **Reorder** conditions by dragging rows; the order controls how conditions are listed elsewhere in the app.
- **Delete** a condition you no longer need. A condition that is already used by catalog prices cannot be deleted — remove those prices first.

Certificate and guarantee status is tracked as a separate dimension, not as part of condition — see below. They are managed side by side: **Settings → Conditions** and **Settings → Certificate statuses**.

### Price-column-only conditions

A cover is used, and its franking is read off what is on it, so a copy is never *in* a cover column.
A condition marked **Price column only** is therefore:

- **a column on every price surface** — the stamp's price grid, the variant price grid, the checklist
  price table, the **Price for** switcher on the Stamps and Issues lists, the format multipliers, and
  **filling one condition from another**, which works to and from it as for any condition;
- **in no picker that sets a condition** — not in identification, a copy's **Edit** dialog, bulk edit,
  offers, trade or auction lines, marks on scan tiles, price
  observations, or the [Colnect condition mapping](#colnect-condition-mapping) — and not in the **Copies** list's
  condition filter, since no copy can have one.

A condition that anything already uses — a copy, a trade or auction
line, an offer, a price observation, a marked scan tile, a Colnect mapping — **cannot be marked**: the
save is refused and the message says what uses it and how many. Catalogue prices and multipliers do
not count, since they are what a price column is for. Unticking the box is always allowed.

Which price column a cover is valued from is not the condition's to say: each valuation method is told
under **Settings → Valuation methods** (below).

### Valuation methods

How a cover, a fragment or any piece carrying stamps is valued from its stamps' prices — see
[What a piece carrying several stamps is worth](inventory.md#what-a-piece-carrying-several-stamps-is-worth).
The **Default method** — the one a piece is valued by where no area and no copy sets its own, *Michel*
to start with — is a row across the top of the page. Under it is a card for each method, listing the
prices it reads with a condition picker beside each; each card is as tall as its list:

| Method | Prices it reads |
| --- | --- |
| **Michel** | Used, Cover EF, Cover MeF, Cover MiF, On piece, Never hinged |
| **Fischer** | Used, Cover ⊠, On piece |
| **Fischer FP/FW/FM** | Used, FP, FW, FM, On piece |
| **Sum of used** | Used |

Choose for each the condition you type that price in — usually your ordinary *U* for **Used**, your
*MNH* for **Never hinged** (Michel's rule for stamps still valid for postage reads it), and
[price-column-only conditions](#price-column-only-conditions) for the cover prices. Any condition can
be chosen, and one condition can serve several methods. A price left at **Not set up** is shown amber;
a piece valued by that method goes without it, says so in its value, and links back here. Nothing is
set up for you, and nothing is moved or worked out when you choose: the prices already in a condition
are what the method reads from then on. Deleting a condition leaves its prices not set up.

### Conditions in other languages

Once a platform lists in — or an album is printed in — a language other than your collection's [default language](#default-language), the **Name** and **Abbreviation** fields are labelled with your default language (e.g. *Name — English (en)*) and the condition's pane grows an **In other languages** block: a line per language, headed by the language's name, with an **Abbreviation** box under the default abbreviation and a **Name** box under the default name — nothing sits under **Symbol**. The two are kept apart on purpose, since abbreviations like `MNH` are often left exactly as they are while the full name is translated. A blank box always falls back to the default text, which it shows greyed, so a title never ends up with a gap. The translations are saved together with the condition, so **Revert** — or discarding the change when you leave the row — drops them too.

These feed the `{condition}` and `{conditionAbbr}` tokens in [listing titles](platforms.md#listing-templates).
The **Symbol** has no translations — `**` reads the same in every language.

## Certificate statuses

Each collection keeps its own list of **certificate statuses** — the certificate or guarantee status used when valuing stamps (for example Certificate or Guarantee). This is an independent dimension from condition, so a stamp's grade and its certificate status are recorded separately rather than combined. Manage them in **Settings → Certificate statuses**.

- Certificate status is **optional**: leaving no status selected means the stamp has none, so there is no "None" entry to manage. New collections start with an empty list — add the statuses you use.
- **Add** a status with a full name (e.g. "Certificate") and a short abbreviation (e.g. "Cert").
- Give each status a **colour**, exactly as a condition takes one — see [Condition and certificate colours](#condition-and-certificate-colours).
- Give each status a **price against no certificate** — a whole percentage such as 110 for a signature, 120 for a guarantee or 150 for a photo attest. It is what a copy with that certificate is worth against the plain catalogue price, and the catalogue value grids use it to [fill certificate prices from the None price](#filling-certificate-prices-from-the-none-price). An auction lot's [bid recommendation](auctions.md#where-each-lines-figure-comes-from) uses it too, for a line whose certificate has no price of its own. It is optional: a status without one is simply left out of that fill, and derives no recommendation. The list shows the percentage beside the status's abbreviation.
- **Reorder** statuses by dragging rows; the order controls how statuses are listed elsewhere in the app.
- **Delete** a status you no longer need. A status that is already used by catalog prices cannot be deleted — remove those prices first.

Certificate statuses translate exactly like [conditions](#conditions-in-other-languages) — an **Abbreviation** and a **Name** box per language in the status's pane, feeding the `{certificate}` and `{certificateAbbr}` title tokens.

## Condition and certificate colours

A condition and a certificate status each carry a **colour**, so the chips they draw across the app can be told apart at a glance instead of reading as one grey line. Pick one in the **Colour** field of the condition's or status's pane: a row of swatches, with a dashed **No colour** swatch at the front.

- The colour shows on the **Copies** list, on duplicate and grouped rows, on a copy's own page, on trade receive lines, on auction lot composition lines and on an offer's **Items** rows — everywhere the condition or the status is already drawn as a chip. It does not change listing text, prices, or anything that leaves the app.
- **No colour is a real choice.** An entry with no colour keeps the plain grey chip, which is what makes a coloured one stand out: colouring everything says as much as colouring nothing.
- The default conditions arrive **already coloured** — mint grades in green, teal and amber, used in blue, CTO in violet and FDC in orange — and existing collections were given the same colours, so nothing has to be set up before this is worth anything. Change any of them; they are ordinary conditions.
- Adding a new condition or status offers the first colour nobody is using yet, so a growing list stays distinguishable without picking one each time.
- The swatches are a fixed set of ten. The app decides what each one looks like on the light and the dark theme, which is what keeps your choice legible in both.

## Stamp subtypes

Stamps can be nested: a base stamp (for example catalog number **2**) can have child stamps under it. Those children come in two philatelic flavours, and the difference matters for how the base stamp is valued and counted:

- **Variants** — colour, perforation, paper or watermark differences (**2a**, **2b**). Here the base **2** legitimately stands for "I own this stamp but don't know which variant", so owning it without a precise variant is meaningful.
- **Distinct entries** — errors, plate flaws or overprints (**2 B1**). These are their own fully-identified collectibles, nested under **2** only for catalog adjacency; the base **2** stays a concrete stamp in its own right.

Each collection keeps its own list of **subtypes** that records this distinction. Manage them from **Settings → Subtypes**. Each subtype carries an **Acts as variant** switch — turn it **on** for variant-like categories and **off** for distinct entries.

- Every new collection starts with a default set: **Variant**, **Colour variety**, **Perforation variety**, **Paper variety**, **Watermark variety** and **Print variety** (acts as variant), plus **Error**, **Plate flaw**, **Overprint** and **Forgery** (distinct entries). These are ordinary rows — rename, reorder, or delete any of them.
- **Add** a subtype with a name (e.g. "Colour variety") and choose whether it acts as a variant.
- **Select the default** with the radio button on the left of each row. Exactly one subtype is always the default; it is the one assigned to newly created child stamps. Choosing a new default clears the old one. The default carries a **Default** tag.
- **Acts as variant** is a switch in the subtype's pane, saved with its name; the rows that act as a variant carry a **Variant** tag.
- **Reorder** subtypes by dragging rows.
- **Delete** a subtype you no longer need. The current default cannot be deleted — pick another default first — and a subtype already assigned to stamps cannot be deleted either.

### Recording a forgery

A forgery is recorded as a **child stamp of the stamp it imitates**, on the **Forgery** subtype. Identifying a forgery is the same work as identifying a variant — you compare a run of details — so there is no separate place to put one: add it under the genuine stamp exactly as you would add a variant, and pick **Forgery** as its subtype.

Because **Forgery** is a distinct entry rather than a variant, the genuine stamp is left alone. Owning a forgery never completes a set for you, it is never taken as the cheapest price of the genuine stamp, and a photo of it cannot be carried up onto the genuine stamp the way a variant's photo is — see [promoting a copy photo to its stamp](#promoting-a-copy-photo-to-its-stamp), which walks up through variants only.

The verdict is the identification itself. A copy you have decided is a forgery is simply moved onto the forgery stamp, which records the change with a date and a note the way any variant identification does. There is nothing else to fill in — no authenticity field, no examination log — and deciding a copy is *ordinary* leaves no trace, because a copy sitting under the genuine stamp already says so.

To help decide, add **reference photos** to the stamps: a picture of a genuine copy on the genuine stamp, a picture of a known forgery on the forgery stamp, each with its [source](#stamp-photos) noted. While identifying — a card-scan tile, or **Identify variant** on a copy — **compare** lays your piece over any of them; see [Comparing a piece with a reference](purchases.md#comparing-a-piece-with-a-reference).

A forgery is ordinary stock from there on. It can be valued, stored, put in an album and deliberately sold as a forgery.

**Forgery** is an ordinary row like every other subtype — rename it, reorder it, or delete it if you never record forgeries. Nothing in the app looks for it by name.

### Assigning a subtype to a child stamp

Subtypes attach to **child** stamps only (a stamp nested under a parent); top-level stamps are never classified. When you add or edit a child stamp, the form shows two extra fields:

- **Subtype** — which category this child is. New children start on the collection's default subtype; change it here.
- **Acts as variant** — a per-stamp override with three choices:
  - **Use subtype setting** (default) — follow whatever the chosen subtype says.
  - **Acts as variant** — force this child to count as a variant, whatever its subtype.
  - **Not a variant** — force this child to be a distinct entry, whatever its subtype.

Use the override for the odd child that does not follow its category — for example a single colour-variety row you want treated as a distinct entry. Left on **Use subtype setting**, the child simply inherits its subtype.

The **Subtype** dropdown remembers the last subtype you saved in this collection and starts there next time, so entering a run of plate flaws or colour varieties means picking the category once. If that subtype is later deleted, the dropdown falls back to the collection default.

### Where subtypes are shown

A stamp's subtype appears as a small grey tag beside its catalog numbers on the **Issues** list, the **Stamps** list, the **Copies** list, and in the stamp pickers — so you can tell an **Error** from an **Overprint** without opening either.

**The collection's default subtype is never shown.** Most child stamps are ordinary variants, and tagging every one of them "Variant" would be a column of noise. Only the non-default subtypes get a tag. If you would rather see a particular subtype called out everywhere, make a *different* subtype the default — whichever one carries the radio button is the one that stays silent.

### Subtypes in other languages

Subtypes translate exactly like [conditions](#conditions-in-other-languages) — a **Name** box per listing language in the subtype's pane, saved together with the subtype. These feed the `{subtype}` token in listing titles, descriptions, and private notes, so a Polish listing reads "Nadruk" where an English one reads "Overprint". Leave a language blank to fall back to the name above.

The token follows the same rule as the tag: a stamp on the collection's **default** subtype renders `{subtype}` as empty, so ordinary variants do not pick up a redundant word in their listing title.

## Stamp attributes

A catalogue states a handful of facts about every stamp beyond its number: what it is denominated, how it is perforated, its colour, its watermark, its paper and how it was printed. The app keeps six such attributes on a stamp — **denomination**, **perforation**, **colour**, **watermark**, **paper** and **printing method** — and the last four are chosen from lists the collection keeps. Manage those four lists under **Settings → Attributes**, one tab each; the [size presets](#size-presets) are an entry of their own beside it.

- **Nothing here is required.** A stamp that states no colour simply has none, so there is no default entry and a new collection starts with every list empty. Add the values your catalogues actually use; the demo collection comes with a representative set.
- **Add** an entry with a name — *Carmine*, *Lozenges*, *Thin paper*, *Photogravure*. **Reorder** entries by dragging rows; the order is the order they are offered in. **Delete** an entry you no longer need — one already assigned to stamps cannot be deleted until those stamps are changed.
- All four lists sit in one entry because they are one subject, set up in one sitting.

Denomination and perforation are not lists. They are recorded on each stamp **as printed** — `10 gr`, `1 zł`, `50 h`; `11½`, `11½:12`, `comb 11½ x 11`, `imperf` — because they are facts about that one stamp rather than a vocabulary shared across many, and they are never translated.

Beside the six, a stamp can also record its **inscriptions** — the words printed on it, as printed (`POCZTA POLSKA`, `REPUBLIQUE FRANCAISE`). It is a text box on the same terms as denomination: optional, never translated, not inherited. The Stamps list's search finds a stamp by its inscriptions wherever it searches names. An [AI catalogue fill](ai-suggestions.md#filling-empty-catalogue-fields-from-photos) can propose it, with the denomination, colour and name, from the stamp's photo; a value you accepted from it shows **✦ AI** on the stamp's page until you edit it.

### Recording attributes on a stamp

The stamp form — the one the Issues list, the Variants card and the stamp page's **Edit** all open — carries all six on its own **Attributes** tab, beside **Details**: two text boxes for denomination and perforation, a dropdown for each of the four lists with an empty choice at the top, and the [size](#the-stamps-size) boxes beside them. Every field is optional and empty is the normal state, so nothing here has to be filled in to save a stamp. The tab is grouping only — the form saves as a whole, so what you type here goes in with the **Save** on any tab.

- A dropdown appears **only once its list has entries**. A collection that has never set up watermarks sees no watermark dropdown, and adding the first entry under **Settings → Attributes** makes it appear.
- The attributes belong to the stamp, not to the copy: they say what the catalogue printed, while a copy records its condition, format and where it is filed.
- **Nothing is inherited and nothing is remembered.** A variant is its own stamp, so it states its own values or none — a `240a` does not pick up `240`'s colour. And unlike the subtype, the values are not carried over from the last stamp you added: colour and denomination differ from stamp to stamp *within* one series, so a remembered value would be wrong nearly every time. Adding a [range of variants](#adding-a-range-of-variants) likewise sets none of them — a range types the skeleton, and the detail comes from editing each stamp.
- The stamp's own page shows what it states on an **Attributes** card ([the stamp page](detail-pages.md#the-stamp-page)).
- Perforation and watermark are the two the [intake measuring tools](purchases.md#pieces-you-cannot-identify-from-the-picture) compare against: the [perforation read off the scan](purchases.md#the-perforation-read-off-the-scan), or a gauge you take on the piece, marks the shortlisted stamps whose perforation it fits, and the watermark you can see narrows the same list. The comparison reads the figures with or without the type beside them (`comb`, `harrow` or `line`). That only works on stamps that state them, which is the practical reason to fill these two in first.

### The stamp's size

A stamp also has a physical size, and it is kept where the rest of its catalogue facts are: **Width
(mm)** and **Height (mm)** on the same **Attributes** tab, and a **Size** row on the stamp's own
page reading `21.5 × 25 mm`. Millimetres to a tenth, which is what a catalogue prints. Both are
optional like everything else here, and both follow the same rules as the six above — they belong to
the stamp rather than to the copy, and nothing is inherited from a parent stamp.

The size is what album pages are laid out from — a mount is cut from a hawid strip to the stamp's
own dimensions — so it is worth having on the stamps you mount; until then it is simply another
catalogue fact.

There are two ways not to type it, both of them offers rather than actions:

- **Measured on the scan.** With a scanned piece beside the form — creating or editing a stamp from
  inside an [identification](purchases.md#identifying-stamps-intake) — the viewer's
  [**Size** tool](purchases.md#measuring-on-the-scan) draws a box around the stamp and reads its
  width and height with the scanning profile on the measuring bar. Press **Use as size** to take it.
- **From the tile's crop**, marked **estimate**. The crop a tile was cut to is the stamp *plus
  whatever slack the cut carried*, so its dimensions are a good first guess and a poor fact. It is
  offered pre-computed and labelled, and it is written only when you press **Use as size** — a size
  nobody looked at becomes a wrongly cut hawid, and the material does not come back.

Both offers name the scanning profile they were taken with, because a measurement is only as good as
the scale it was converted through — switch it on the measuring bar before taking the figure if the
card was scanned with something else. A size taken from a measurement records that profile, and the
stamp's page shows it beside the size (*21.5 × 25 mm — measured with Epson V600, 1200 dpi
(calibrated)*). Typing a different figure afterwards, or applying a preset over it, drops the record:
the profile describes a measurement, not a figure you typed.

A stamp you did not measure while identifying it can still be measured afterwards, on a photo of a
copy: **Measure and mark** under any enlarged photo of the copy or the stamp — from its page, a
list or a picker alike — then the
**Size** tool, correct the width and height if the box landed a fraction off, then **Set as the
stamp's size**. A stamp that already states a size is not changed until you have seen that size and
confirmed replacing it. See
[Measuring and marking a photo](detail-pages.md#measuring-and-marking-a-photo).

**A stamp that states no size borrows one when something needs to draw it.** For laying out an album
page, a stamp with no size of its own uses the nearest stamp of the same checklist that has one, in
catalog order — a series is printed on one press at one size, so this is right far more often than it
is wrong. Nothing is written by that: the stamp still states no size, the page says which boxes came
from a borrowed figure, and typing a real size on the stamp ends the borrowing for it. The stamp's
own page and the lists show only what the stamp itself states.

### Size presets

The two ways of not typing a size both need the stamp in front of you, scanned. Often neither is
available and you know the figure anyway: a new run of overprints is the same impression as the base
issue you measured years ago, so there is nothing left to measure — but it is its own checklist, so
there is no neighbour to borrow from either, and every stamp in it would otherwise sit sizeless while
you lay out the page.

A **size preset** is that pair of millimetres, saved under a name you choose. Keep them under
**Settings → Size presets**.

- **Add** a preset with a **Width (mm)** and a **Height (mm)**. Both are required — unlike a stamp,
  which is free to state half a size, a preset is a complete one. Millimetres to a tenth, and a comma
  works as a decimal point.
- The **Name** is optional — *Germania*, *Small definitives*. The pair of numbers is what identifies
  a preset, so two presets can never hold the same width and height; try to save one that is already
  on the list and you are told which pair it is rather than shown a failed save. The name is there so
  you can recognise it.
- **Correct** a preset by selecting it — the figures as well as the name. Stamps you have
  already sized from it keep the numbers they hold: a preset is *copied* onto a stamp, never linked
  to it, so a later correction does not travel. Fix those on the stamps themselves, or by applying
  the corrected preset over them again.
- **Reorder** by dragging rows. That order is the order they are offered in, and it is yours — the
  list deliberately does not shuffle itself to put the last-used one on top, because a list that
  moves cannot be found by muscle memory.
- **Delete** one you no longer want. **This is always safe**: nothing points at a preset, so no stamp
  can be left dangling by removing one, and every stamp sized from it keeps its size. It is unlike
  the four lists above, where an entry in use cannot be deleted at all.

Nothing is set up here to begin with, in a new collection or in the demo one. An empty list is a
collection that has not needed one — a preset is a millimetre somebody measured, and the app inventing
one would be a figure you might cut a mount to.

#### Using a preset on one stamp, and saving one from it

Beside a stamp's **Width (mm)** and **Height (mm)** on its **Attributes** tab sit two controls.

- **Fill from a preset** opens the collection's presets in your order, with a field on top to narrow
  them — type part of a name (*germ*) or of the figures (*25*, *25x30*, *25 × 30*, *21,5*). Choosing
  one **fills the two fields and nothing else**: the size is stored when you save the stamp, like
  every other field on the tab, and you can still change it before you do.
- **Save as preset** saves whatever is in the two fields at that moment as a new preset, with no
  name, and says so in a note at the top of the screen — its **Name it** link goes to
  **Settings → Attributes**. It is available only when both fields hold a whole, readable size; half
  a size is something a stamp may state, never a preset. If that pair is already a preset you are
  told so, and nothing is duplicated.

That is the one place a preset is saved from on purpose. A figure measured on the scan or taken from
the tile's crop becomes a preset by the same route — press **Use as size** first, so it is in the
fields, then **Save as preset** — which means an estimate can only become a preset after you have
accepted it as this stamp's size.

#### Giving a new range of stamps a preset

When you add a range of stamps to an issue with **Add stamp range…**, the dialog has a **Size** control with the same filterable list: choose a preset and every stamp it creates is born with that size. See [Adding a stamp range to an existing issue](#adding-a-stamp-range-to-an-existing-issue).

#### Applying a size to an issue or a checklist

For a series already entered — forty overprints of one design — open **⋮ → Apply size…** on the
issue's row in the Issues list, or on a checklist's **⋮** in that issue's **Checklists…** editor.

1. Type the **Width (mm)** and **Height (mm)**, or press **Fill from a preset** to fill both from the
   same filterable list. A size that occurs in this one series and nowhere else needs no preset:
   type it and apply it. Nothing is saved as a preset — typing a size here never adds one to the
   list. Change either figure after filling them from a preset and it is the figures you typed that
   are written.
2. Read the counts before anything is written: *17 stamps have no size and will get 25 × 30 mm. 3
   stamps already state a size and will be left as they are.* A stamp stating only a width or only a
   height counts as stating a size, and the sentence says how many of those there are.
3. Press **Apply to 17 stamps**, or press Enter. A note says what was written. Enter applies the
   dialog as it stands: it never ticks **Overwrite those too**, it does nothing while the button is
   unavailable, and inside the open preset list it chooses a preset rather than applying.

What it reaches, and what it leaves alone:

- **Every stamp in the issue or on the checklist, with all its variants and child stamps** at any
  depth — `309`, `309A`, `309AP`, `309APa`, and a plate flaw under `309` too. A size is a fact about
  the paper, so a child filed as its own entry takes it just as a variant does. The counts include
  them.
- **A stamp that already states a size is skipped.** Tick **Overwrite those too** to replace them as
  well — for a series whose earlier figure was wrong. The box is **unticked every time the dialog
  opens**, and the counts and the button change as you tick it. Overwriting cannot be undone.
- **Cancel writes nothing.** Nor does typing a size or choosing a preset: only the **Apply** button,
  or Enter, writes.
- **The size is copied.** Correcting or deleting a preset later leaves these stamps as they are.
- **A typed size is written exactly as a preset's is** — the same stamps, the same counts, the same
  rounding to a tenth. The only difference is where the figures came from.
- There is no way to *clear* sizes in bulk; a size is cleared on the stamp itself.

#### Applying a size to stamps you select

Some stamps share a size without sharing an issue or a checklist — a handful from two issues printed on the same press. [Select them on the Issues list](#selecting-stamps-across-the-tree), then press **Apply size…** on the selection bar.

It is the same dialog as from an issue's row — type the size or fill it from a preset — with the same counts, the same **Overwrite those too** box — unticked every time — and the same button naming how many stamps will be written. Everything under **What it reaches** above holds, and the counts are over **the stamps you ticked and everything they carry**: tick `309` and its variants are counted and written with it, which is the number the bar already showed you.

Only the ticked stamps **in view** are included — ticks a filter is hiding are left out, and the button is not on the bar while none are in view. After the size is applied the selection is cleared.

### Attributes on the lists

Wherever stamps are listed — the **Stamps** list and the **Issues** list's stamp tree — the attributes a stamp states are printed on a muted line under its chips, in the order a catalogue prints them: `10 gr · 11½ · Carmine · Thin paper`. A stamp that states none shows nothing at all rather than a row of dashes. Rest the pointer on a value to be told which attribute it is.

The point of the line is to tell `240a` from `240b` at a glance, without opening either.

The **Stamps** list toolbar also carries a filter for each of the four lists — *All colours*, *All watermarks*, *All papers*, *All printing methods* — each taking several values at once, because the question asked of a list is routinely a group of them ("the carmine shades"). Ticking values in two of them narrows to stamps that satisfy both. The filters narrow **on the server**, they are kept in the page URL so a narrowed view survives a reload and can be shared, and the year counts beside the list follow them. A filter is absent while its list has no entries.

Denomination and perforation get no filter of their own — they are free text, so the toolbar's **search** box matches them instead, alongside the stamp name, issue name and catalog numbers — or on its own, with only *Denomination* or *Perforation* ticked beside the box ([Filtering](#filtering-the-issues-stamps-and-copies-lists)).

### Attributes in other languages

The four lists translate exactly like [subtypes](#subtypes-in-other-languages) — a **Name** box per listing language in the entry's pane, saved together with the entry, so a Polish listing can read *karminowy* where an English one reads *Carmine*. Leave a language blank to fall back to the name above.

### Filling attributes from Colnect

The four lists carry one more field, on the **Attributes** tab of **Settings → Colnect** rather than
here: what Colnect calls each value (see [Colnect attribute mapping](#colnect-attribute-mapping)). With that mapping in place the [Assistant](assistant.md#when-colnect-knows-what-the-stamp-is)
fills a matched stamp's attributes straight off its Colnect catalogue page — the fastest way to get
these six filled in on a collection of any size. Denomination and perforation need no mapping.

### Attributes in listing titles and descriptions

All six are available as tokens in [listing texts](platforms.md#listing-templates) — `{denomination}`, `{perforation}`, `{color}`, `{watermark}`, `{paper}` and `{printing}` — so a title can say `Mi·PL 240 10 gr carmine perf 11½` without any of that having been typed into the stamp's name. A stamp that states nothing for an attribute renders the token empty and takes the separator around it with it, exactly as `{format}` does for a single, so putting one in a template costs nothing on the stamps you have not filled in yet.

The four list ones use the language of the platform being listed on, and the title preview marks one that has no translation yet so you can fill it in from there. Denomination and perforation are printed as recorded in every language.

## Issue formats

A copy's [format](inventory.md#pairs-blocks-and-other-multiples) says how *your piece* was cut or kept — a single, a pair, a block of
four, a cover. A stamp's **issue format** says something else: the form the stamp itself was
**issued** in — a souvenir sheet, a miniature sheet, a tête-bêche pair, a booklet pane. That is
catalogue identity, the same for every copy of the stamp, and it is what catalogues and buyers name.

Manage the list under **Settings → Issue formats**, beside **Attributes**. A new collection starts
with *Souvenir sheet* (Bl), *Stamp from a souvenir sheet* (exBl), *Miniature sheet* (MS),
*Tête-bêche* (TB), *Se-tenant* (ST), *Booklet* (MH), *Booklet pane* (HBl), *Stamp from a booklet*
(exMH), *Coil stamp* (Coil), *Postal stationery* (PS) and *FDC*, the first ten each in a colour of
its own and FDC in the neutral chip.

- **No issue format means an ordinary stamp.** There is no *Stamp* entry and none is needed, just as
  there is no *Single* format. Every stamp you had before the list existed reads as an ordinary stamp
  until you set one.
- **Add**, **rename** and **recolour** an entry in its pane — a name, an abbreviation and a colour;
  the colour is the one its chip is drawn in. **Reorder** by dragging rows; the order is the order the
  stamp form offers them in. Each row says how many stamps use it, and one in use cannot be deleted
  until those stamps are changed.
- The name and the abbreviation translate like a [condition's](#conditions-in-other-languages) — a
  box per listing language, each falling back to the text above on its own.
- *Stamp from a souvenir sheet* and *Stamp from a booklet* are there because catalogues list a stamp
  taken out of a sheet or a booklet separately: a copy of it is a copy of a stamp of its own, not of
  the sheet.

Set it on the stamp form's **Details** tab, in the **Issue format** dropdown, which reads
**— (stamp)** when empty. A stamp has at most one. Nothing is inherited: a variant of a souvenir
sheet states its own issue format, as it states its own attributes. The stamp's page shows it at the
top of its **Attributes** card. Valuation, holdings and copy formats do not read it.

### The issue format chip

A stamp with an issue format shows its abbreviation — *Bl*, *MS*, *HBl* — as a chip in the
format's own colour, right after its catalogue numbers, with the full name on hover. It is on every
row that shows the stamp or a copy of it: the Stamps list and each issue's stamp tree, the Copies
list and its duplicate groups, the stamp pickers and copy pickers, offers, the Lot builder and
Facebook posts, sales, trades, purchases and auction lots, and the line at the top of the
stamp's and the copy's own pages. A cover or other piece carrying
[several stamps](inventory.md#covers-fragments-and-other-pieces-carrying-several-stamps) shows each
stamp's own chip beside that stamp's number.

- **An ordinary stamp shows no chip**, so the rows stay light; only the stamps issued in a form of
  their own stand out.
- **It is not the copy's format chip.** A copy's format — *Blk4*, a block of four — sits further
  down, in grey, among the copy's condition and certificate; the issue format sits with the
  catalogue numbers, in colour, because it is part of which stamp this is.
- **Recolour an issue format** in **Settings → Issue formats** and its chip changes colour on every
  screen.

The [Assistant](assistant.md#colnects-words-and-yours) fills it from a stamp's Colnect page, from
what Colnect prints as its **Format**, once you have said in **Settings → Colnect → Attributes** what
Colnect calls each of your issue formats.

A listing text names it with `{issueFormat}` or `{issueFormatAbbr}` — see
[listing templates](platforms.md#listing-templates) — so a buyer searching for *souvenir sheet* or
*Block* finds the listing. On an ordinary stamp both print nothing.

### Entries that are not part of the series

Catalogues price some pieces as a whole: postal stationery, or an FDC with a set. Catalogue such a
piece as an **ordinary entry in its issue**, with its own numbers and prices, and give it the issue
format *Postal stationery* or *FDC*. Your piece is then an ordinary copy of that entry.

Each issue format has a **Counts towards the series** switch in **Settings → Issue formats**. It is
off for *FDC* and *Postal stationery* and on for every other value. An entry whose issue format does
not count:

- **stays in its issue**, marked by its chip, and can be held, valued and offered;
- **is valued from its own catalogue prices** — with no price it has no value, and nothing is added up
  from the stamps of the issue;
- **is left out of the series**: an issue with all its stamps and no FDC reads as complete, the set's
  price does not include it, and it never makes or breaks a
  complete set, Series from singles or free extras. Album pages built from a checklist do not print a
  box for it.

Turning the switch on again puts the entry back exactly where it was: it stays ticked in the
checklist's editor all along.

### Filtering by issue format

Wherever stamps or copies are filtered by what they are, an **issue format** dropdown sits beside the
other filters: tick one or more values and the list keeps the stamps — or the copies of the stamps —
in any of them. **Stamp (none)** is a value of its own, for the ordinary stamps, so *only the souvenir
sheets*, *everything but the souvenir sheets* (tick *Stamp (none)* and the rest) and *souvenir sheets
and miniature sheets* can all be asked.

- **A copy is filtered by its stamp's issue format.** A cover or other piece carrying
  [several stamps](inventory.md#covers-fragments-and-other-pieces-carrying-several-stamps) matches
  when **any** of them does: a cover bearing a souvenir sheet is found by *Souvenir sheet*.
- **Lists:** the Issues list (an issue is kept when it holds a stamp in a ticked format; its stamp
  tree opens whole), the Stamps list, the Copies list and its Structure view and the listing workspace (an offer is kept when every copy in it passes, as with the
  area and the year).
- **Builders:** the [Lot builder](offers.md#building-a-bulk-lot), whose [saved
  criteria](offers.md#saved-criteria) remember it, and Series from singles.
- **Pickers:** the stamp picker, the copies of a new offer, Compose set, Attach copies on a purchase,
  a sale's Add copies and Add free extras, and the trade copy picker.

On the lists it stays in the address, and the Copies list remembers it between visits like its other
filters; a picker's own filter starts empty each time it opens, except *Attach copies*, which
remembers all of its filters.

## Tags

The six attributes above are what the *catalogue* says about a stamp. A **tag** is what **you** say
about it — *to check*, *for expertising*, *birds*, *from the box grandfather left* — a short label
you type into the issue's, the stamp's or the copy's edit dialog, where a name you have not used yet
becomes a new tag when you save.

Tags are their own subject and have their own page: see [Tags](tags.md).

## Carriers

The post offices and couriers you post with, and what each of their services costs you — your
**rate list** — kept under **Settings → Carriers** as a tree beside the selected item's detail, the
way [Catalogs](#pages-with-a-list) is: each carrier with its services indented under it. A carrier
is a name and a **tracking address** — the page where it looks a parcel up, written with `{code}`
where the tracking number goes:

`https://emonitoring.poczta-polska.pl/?numer={code}`

Leave the address blank for a carrier with no tracking page worth linking to; sales still record
their tracking numbers, they simply aren't links.

Select a carrier and press **Add service** to add one of its services: a **name** — *List polecony
ekonomiczny* — and **what it costs you** to send by it, with its currency. Where you have named
[packing supplies](#packing-supplies), a service also lists the ones a parcel sent this way usually
takes — *C6 envelope × 1, Transport card A6 × 2*. Service names are unique within their carrier. Tick **Priority
service** on those that are: the [envelope](sales.md#addressing-the-envelope) of a sale sent by one is printed
with the priority mark.

**Postage stamps** says whether the letters of a service are franked with stamps: *Not used*, *On letters
within the country* or *On letters abroad*. A sale sent by such a service
[suggests which stamps to stick on](sales.md#franking-the-letter). Leave it at *Not used* for what is paid at
the counter or online.

Carriers and their rate lists belong to the **collection**, never to a platform: the same Poczta
Polska carries an Allegro parcel and a Delcampe one, tracks both at the same address and charges you
the same for both. What a platform has is its [shipping options](platforms.md#shipping-options) — what
buyers there choose from, at the price *they* pay — each linked to a service here. Choosing an option
on a sale fills in the postage with its service's cost and the sale's
[packing supplies](sales.md#packing-supplies) with its service's list, all still editable on the
sale; changing a cost or a list never touches a sale already recorded. The service's carrier is the
sale's **default** carrier — each sale records the carrier that actually took its parcel when you
mark it sent, and shows its [tracking number as a link](sales.md#tracking-the-shipment) from there.

A carrier with services, or one a sale names, can't be deleted; nor can a service a platform's
option is linked to — unlink it there first — or one a sale was [sent as](sales.md#sent-as), which
is a record of how that parcel went: rename it instead.

The shipping methods kept per platform before this were moved over on their own: each became that
platform's shipping option, at the same amount as its buyer price, and each distinct method became a
service — under the carrier the method named, or under a carrier called **Unassigned** for you to
sort into real ones. Where one carrier ended up with two services of the same name at different
costs, each name carries its cost after it.

## Packing supplies

The envelopes, transport cards and the like you pack parcels with, kept under **Settings → Packing
supplies** as a [list beside the selected supply's detail](#pages-with-a-list). A supply is just a
**name** — *C6 envelope*, *Transport card A6* — and there is no price to type: what a supply costs
comes from the purchases you buy it on, as [packing-supply lines](purchases.md#packing-supplies).
A supply nobody has bought yet says *never bought* on its row.

**Envelope size** makes a supply an envelope that a sale can [address](sales.md#addressing-the-envelope):
C6, DL, C5, C4, or another size typed in millimetres. Leave it at *None* for everything else.

A supply that has been bought can't be deleted — its order lines are its stock — and neither can one
used on a sale or [outside sales](purchases.md#using-supplies-outside-sales). What you have on
hand, and what it is worth, is on the [Packing supplies](purchases.md#the-packing-supplies-screen)
screen under Selling.

## Envelopes

How the [address on a sale's envelope](sales.md#addressing-the-envelope) is printed, under **Settings →
Envelopes**. Set it once; each field is saved as you leave it.

**Settings for** chooses between **All envelopes** and one size: C6, DL, C5, C4 and the sizes of your own
[packing supplies](#packing-supplies). A size follows the settings for all envelopes until you change one for
it; the card then says *Own for C5*, and **Use the common setting** goes back. A dot marks a size that has
settings of its own. What you change while [printing](sales.md#addressing-the-envelope) comes on top, for that
print. Your address, your country and the labels are the same for every size.

- **My address** — printed top left, line by line as you type it, without the country. **My country** is
  beside it; it starts as your [home market](#home-market). **Print my address** says whether a print
  starts with your address on it.
- **Names of the countries** — on a letter abroad, in your country's language and in English, or in English
  only. Two languages are the safer choice: your own post may ask for its own language, and every post on the
  way reads English.
- **Place of the buyer's address** — how far it is from the right and from the bottom edge. It is anchored in
  the bottom right corner and grows up and to the left with more and longer lines. It starts at 15 mm and
  20 mm; the post keeps the lowest 15 mm clear.
- **Place of my address** — how far it is from the left and from the top edge, 10 mm each to begin with. Both
  places hold for every envelope; a [label](sales.md#addressing-the-envelope) has margins of its own.
- **Text size** — one for the buyer's address and one for yours, in five steps from small to largest. The list says
  each in points on a C6. On every envelope the text also grows with the envelope: on a C5 it is
  about 1.4 times as large as on a C6. On a label it is as large as the label allows, up to its usual size.
- **Priority mark** — printed **for a priority service**, always or never, and where it stands: from the left
  and the top edge. You say which services are priority ones under [Carriers](#carriers).
- **Labels on a sheet** — the A4 sheet of labels you use for envelopes too wide for the printer: 4, 8 or 10.
- **Move the print** — how far to move it right and down, in millimetres, where your printer puts it a
  little off; a minus moves it left or up.
- **Test print** — shows your envelope with a made-up recipient and a cross, as the settings place them, and
  prints it. Drag an address or the priority mark there to move it: its place is saved as you let go. Measure the cross from the left
  and the top edge: what it is off by goes into **Move the print**. See
  [the print window](sales.md#the-print-window) for the paper to choose.

## Collage templates

Offer photos put several stamps on one image. How many fit sensibly is a property of **stamp size**, not of the platform: many small definitives sit comfortably where only a few large commemoratives do. Rather than setting those numbers by hand on every offer, keep them as named, reusable **collage templates** under **Settings → Collage templates**.

The page lists your templates on the left, each with a one-line note of its grid, gap and strip.
Select one and the right-hand side shows its values and **a preview of the collage it lays out**.
**Add template** is at the top of the page; each row's **⋮** has **Edit…**, **Duplicate** (a copy
under a *(copy)* name, every value carried over) and **Delete**. The selected template is part of
the address, so a link or a reload opens the same one.

### The preview

The preview draws one image of the template on **numbered placeholder stamps** — no photos, so it
works for a template no offer has used yet — with the gap, the label strips and the background as
set. A paired template shows each stamp's **front** and **back** side by side in its cell. The
placeholders are all one size: a real collage keeps each stamp's true size, so a page of mixed stamps
packs a little differently, but the grid, the spacing, the strip and the colour are exactly what a
rendered collage gets — the preview is laid out by the same rules the collage is.

**Stamps** above the drawing sets how many placeholders it lays out, from one up to a full image. It
starts at a full image, and it is the way to see the **Grid** choice: at a full image a fixed and an
automatic grid are the same picture, and the difference only shows with fewer stamps — four under a
3 × 3 are a row of three and one trailing on the fixed grid, and a 2 × 2 on the automatic one. It
shows the **Shape** the same way: six stamps under an automatic 3 × 3 come out three across on
**Landscape** and two across on **Portrait**. The count belongs to the preview and is never saved.

**Edit…** opens the template in a window with the fields on the left and the same preview on the
right, redrawn as you type. A value that could not be saved — a blank number, one out of range —
leaves the last drawing up and says what is wrong beneath it; nothing changes until you **Save**.

### What a template holds

- **Grid** — how the two numbers below are read. **Fixed grid** fills every row to the number of columns you typed and leaves the last row as short as it needs to be. **Automatic** treats them as limits only and arranges each collage from however many stamps it actually holds: under a 3 × 3 template, four stamps come out 2 × 2 and five come out 3 + 2, instead of a full row with one stamp trailing under it. Pick automatic when your offers vary in size, which is most of them — it is what saves editing the template between listings. Templates you made before this existed are on the fixed grid.
- **Shape** (automatic grid only) — the overall shape each automatic collage aims at: **Landscape** (4:3 to 16:9), **Portrait** (3:4 to 9:16) or **Square** (5:4 to 4:5). Any shape inside the range counts as equally good, and one outside it is chosen only when the stamps or the limits leave nothing inside worth having — a single tall stamp is still a tall image, and two rows at most cannot make nine stamps upright. **Landscape** is the default and suits most platforms, since a listing image is looked at on a monitor; **Portrait** suits Facebook, whose feed shows upright images larger — give the template your Facebook platform uses a portrait shape. Every template made before this setting existed is on **Landscape**. The shape is copied onto an offer with the rest of the template, where it can be changed for that listing.
- **Front and back in one cell** — whether each cell holds a stamp's *two* scans side by side, under one label, instead of a single scan. Off by default. It changes what a cell holds, never the grid: a 3 × 3 template still fits nine stamps to an image, each one twice as wide. See [paired front and back](offers.md#paired-front-and-back) for what it does to a listing.
- **Rows** and **Columns** (**Max rows** / **Max columns** on the automatic grid) — the collage's capacity. Their product is how many stamps go on one image in either grid.
- **Gap (% of stamp)** — the spacing between stamps, used between columns and rows alike and around the whole collage.
- **Label strip (% of image)** — the height of the strip drawn below each stamp for its labels, and with it the size of the label text. Takes tenths (`1.5`, or `1,5`), because the difference between a readable caption and one shouting over the stamps is well under a whole percent; **1–2%** is the usual range. Set it to **0** for no strip.
- **Background** — the canvas colour behind the stamps, which is also what the label strip is drawn on. A new template starts on **black**: a scan carries its own pale margins, so on a white canvas the stamps' edges dissolve into the background and the collage reads as stamps floating in nothing. Pick any colour you like — the label text flips between white and black on its own so the captions stay readable — and a template you already made keeps the colour it was made with.

A few things are worth knowing:

- **Both sizes are shares, not pixels.** You cannot know in advance how many pixels a scan will
  have, nor how far a platform's size limit will shrink the finished image — so a strip measured in
  pixels comes out unreadable on one listing and enormous on the next.
- **They are shares of different things, and deliberately so.** The gap is a share of the *stamp's*
  height, because spacing between stamps belongs to the stamps. The label strip is a share of the
  *finished image's* longest edge, because every photo of a listing is scaled to the same platform
  limit before it goes up — so a 1.5% strip writes a label of the same size on a full page of stamps,
  on a single stamp, and on a close-up of one perforation. Measured against the stamp instead, the
  close-up would carry a caption a third of the size of the one beside it.
- **The strip alone decides how big the label text is.** It is never sized to the words, so a stamp
  with a long catalog number does not get a smaller caption than the one next to it. Text with
  nowhere left to go is cut with an ellipsis, so if your labels come out shortened, lower the strip
  percentage: a smaller strip means smaller text, and smaller text means more of it fits under the
  stamp.
- **Rows × columns is a maximum, not a frame.** A set of four copies under a 5 × 4 template produces a one-row image sized to its contents, not a padded 5 × 4 canvas.
- **Choosing a template on an offer copies its values onto that offer.** The offer does not follow the template afterwards, so editing or deleting a template never changes the look of offers you have already prepared — exactly like the description template on a platform.
- **Pairing only refines a listing that already photographs both sides.** The template says how the two scans are arranged; the offer (and the platform it was created on) says which sides are photographed at all. A paired template turns a listing set to *Front and back* into *Front and back, paired* and leaves a *Front only* or *Back only* one exactly as it was — it never quietly adds the other side.

A template says nothing about what a platform will accept (how many photos, how large a file); those limits belong to the [platform itself](platforms.md#offer-photos).

Set one of these as a platform's **collage template** and every new offer on that platform starts with its numbers already filled in; you can still adjust them per offer with the **⚙** button in the offer's Photos card ([Offers → Photo settings](offers.md#photo-settings)).

New collections start with no templates — add the ones that match the material you actually sell.

## Ref card templates

The other named dictionary of render numbers, and the only thing it has in common with collage
templates is the shape: **Settings → Ref card templates** holds the sizes of the blank ref cards printed from
the Locations screen, in millimetres. See
[Printing blank ref cards → Card formats](locations.md#card-formats) for what each measurement means
and how the sheet uses it.

The page lists your templates on the left, each with its size, its ref size and its top padding.
Click one and the right side shows **its card**: one card at its own proportions, carrying a sample
ref, drawn by the same rules the sheet prints with — only enlarged to fit, and the line under it says
by how much. Its measurements are above it. The selected template is in the page's address, so a
reload or a bookmark comes back to it.

**Edit…** above the card, or in a template's **⋮**, opens the editor: the name and the four
measurements on the left, the same card on the right, redrawn as you type. A value the template
could not be saved with — a field left empty, or a ref that no longer fits on the card — leaves the
last card drawn and says why beneath it. **Add template** at the top of the page starts a new one
from the built-in card's measurements. Each template's **⋮** has *Edit…*, **Duplicate** — a copy of
all four measurements, named *… (copy)* — and *Delete*. A template you add or duplicate is the one
shown next.

The difference worth knowing here: a collage template is **copied** onto an offer when you pick it,
while a ref card template is read as the sheet prints and copied nowhere. Nothing about a printed
sheet is recorded, so editing or deleting one of these changes only what you print next.

## Ref numbering

**Settings → Ref numbering** holds the **stockbook schemes** a location can number its refs by: refs
of the form *prefix-page-strip*, such as `K1-3-5` for strip 5 of page 3. Describe each make of
stockbook once — *Stockbook, 16 cards* — and every stockbook of that make picks it. See
[Stockbook refs](locations.md#stockbook-refs) for how a stockbook location uses one.

A scheme has a **name**, the number of **strips per page** (one number for the whole stockbook) and,
optionally, the number of **cards**. A card has two pages, so 16 cards are 32 pages; leave Cards empty
for no limit. The editor shows the refs the numbers make as you type them; the rest is behind its ⓘ. A location may also skip schemes and carry its own numbers (see [Stockbook refs](locations.md#stockbook-refs)), and its prefix is optional.

The page lists your schemes on the left. Click one and the right side draws its first two pages and
its last, with sample refs on the strips, and names the locations that use it with their prefixes.
**Add scheme** starts a new one; each scheme's **⋮** has *Edit…* and *Delete*.

A scheme is **used, not copied**: a location points at it, so editing one changes what every
location using it suggests from then on. Refs already written on copies stay as they are. A scheme
a location still uses cannot be deleted — the message names the locations to switch first.

There is no scheme for the ordinary running counter (`A1`, `A2`, …): it has no settings, and every
location without a scheme uses it.

## Hawid stock

**Settings → Hawid stock** is the list of hawid strips you actually own: the **stamp
height** printed on the packet, the strip's own **outer height**, how long one strip is **as sold**
(210 mm, usually), and an optional label for the packet you reach for.

Two heights, because a packet is named after the stamp it takes and not after itself. A packet marked
26 mm accepts a 26 mm stamp and is about 30 mm tall — the welded border is part of the product. Type
the packet number in the first field and lay a ruler against the strip for the second.

It is there because an album page's box is a *piece of hawid*, not the stamp plus a few millimetres.
Hawid comes as strips of a fixed height that you cut across, so the two sides of a box are not the
same kind of number:

- **The height is chosen from the drawer.** The stamp plus the album template's vertical clearance
  has to fit inside a strip's *whole* height, and the box is drawn at that whole height — that is the
  piece that ends up on the card. Anything else would draw a page that disagrees with the piece lying
  next to it.
- **The width is the cut.** It is the stamp plus the template's horizontal margin, to a tenth of a
  millimetre.
- **A stamp taller than every strip gets no strip at all.** A block, a souvenir sheet or a cover is
  drawn at its own size plus the margins and marked as a pocket — because that is where it goes, and
  a cutting list naming a strip you cannot buy is worse than one saying *pocket*.

**The outer height may be left blank** on a packet you have not measured. The row then says *outer
height not measured* and its boxes are planned at the packet number, which is a border too short —
nothing is guessed on your behalf, because a guessed millimetre is a hawid cut wrong. Strips added
before this field existed all start out that way, so pages keep the sizes they had until you fill
them in.

The page is a [list beside the selected strip's detail](#pages-with-a-list); each row says whether the
strip has been measured. Drag the rows to set the order. It matters in one place: where two strips
are equally short, the one nearer the top is used.

**Two packets with the same stamp height can both be in the stock** — two brands of 26 mm mount
whose borders differ, say — **as long as their labels differ.** The label is what tells them apart
on a cutting list, where a strip reads *26 mm (Hawid 264)*. A second strip with the same stamp height
and the same label, or a second one with no label, is refused with a note saying so: give it a label
of its own, such as the product number on the packet. One unlabelled strip beside labelled ones of
the same height is fine.

**An empty stock is a real state, not an error.** Until you add a strip, every box is planned as a
pocket. That is what an undescribed drawer honestly comes to; the alternative would be pages quietly
laid out to a size nobody chose, and hawid cut to a wrong size does not come back.

The stock is read as a page is planned and copied nowhere, so editing it changes the *next* plan.
Pages you have already printed are paper.

## Album templates

**Settings → Album templates** holds everything about how an album *looks*, so a new album
is not an evening of retyping page sizes and font names.

The page lists your templates on the left, each with its page size, how many checklists may share a
band and its title face. Click one and the right side shows **its page** — the same drawing the
editor shows, over the sample page or one of your albums — with its main values above it: the page,
the margins, the frame, the checklists per band, the faces of the album title and the box labels,
and whether photos print. The selected template is in the page's address, so a reload or a bookmark
comes back to it.

**Edit…** above the page opens the full editor. **Add template** at the top of the page starts a new
one, and each template's **⋮** has *Edit…*, **Duplicate** — a copy of every value, named
*… (copy)*, which is then selected — and *Delete*. A template you add or duplicate is the one shown
next.

The editor is split into sections, listed down its left side, and shows one at a time:

- **Page** — size and the four margins, and where a page that is not full puts its series.
- **Frame** — the page frame: no rule, one or two, with its weight, its inset and the white between
  two rules, and an optional **corner ornament** at a size you set — a built-in one or your own SVG.
  The frame is drawn in the margin and never moves a series; see *The page frame* in the albums
  guide. The **album title** can be printed below the frame or set **in the frame line**, which
  breaks around it with the gap you set on each side — that one does move series, because the title
  stops taking a line of its own. The **footer** can sit inside the frame, in its bottom line or below
  it, at an offset from the frame you set; the margins, not the footer, decide the space the series
  are spread over.
- **Headings** — whether the album title is printed as a **running head** on every page (your
  Polska, Bohemia, Bayern and Deutsches Reich pages carry one and your Dansk pages do not, and the
  ones that do not get those millimetres back for content), and the space **above and below the
  album title**, **above and below a year heading**, above and below an **issue heading** — the
  top heading of every series — and above and below a **checklist heading** — the name a checklist
  prints under its issue heading, when an album prints several checklists of one issue together (see
  [Several checklists of one issue](albums.md#several-checklists-of-one-issue)).

  The page headings' space starts where it always was: none around the album title, which sits on
  the top margin with the content straight under it, and for the year heading the issue
  heading's figures, which it shared until it had its own. Existing albums and templates were given
  exactly that, so nothing moved; from now on changing an issue heading's space leaves the
  year heading where it is. Neither is decoration: more room around a heading is less room for
  the series under it, so a series can move to the next sheet. An album title that is not printed,
  or a blank year heading, reserves none of its space. With the content placed centred or
  justified, the headings stay at the top and the placed content starts under the space below them.
- **Boxes & spacing** — how many checklists may share one horizontal **band** and the gap between two
  that do, the space between boxes across a row and between rows, where a box's label sits and the
  space **between a box and its label**, and the outline around a mount.

  The label gap starts at 0 — the label set right on the edge of the box, as every page was before
  the value existed — and applies on whichever side the label sits. It is layout, not decoration: a
  larger gap makes each labelled row taller, so a series can move to the next sheet. A row whose
  boxes print no label reserves nothing for it.

  The outline is drawn **inside** the box: its outer edge is exactly the box's size, and a heavier
  line narrows the space inside rather than making the box bigger. So a hawid cut to the box's size
  covers the whole line, and none of it shows around the mount — for every style and weight.

  A band is a slice of the page. Normally one checklist takes the full width; where two short ones
  would both fit, they can sit side by side, which is what your own pages do a few times per page.
  It is a ceiling and not a frame — the page is never divided into fixed columns and nothing ever
  runs off the side of one.
- **Hawid** — what a box adds to the stamp. Two numbers rather than one, because the two axes are
  different: the vertical clearance is added *before a strip is chosen* (the stamp plus it has to
  fit inside a strip's whole outer height), while the horizontal margin is the cut. Raise the
  vertical one to move a stamp deliberately onto the next packet up. Together they replace
  AlbumEasy's single global 4 mm.
- **Type** — a face and a size for each of the six roles: album title, year heading, issue
  heading, checklist heading, box label, footer. Sizes are in **points**, the unit type is set in. The
  checklist heading starts as Liberation Sans Italic at 10 pt with 6 mm above and 3 mm below — the
  `STAMP_H2` headings of your own pages — and every existing template and album was given exactly
  that. The sample page shows one on its 1945 sheet.
- **Photos** — whether a box prints the photo it has, and at what opacity.
- **Texts** — the year heading, the issue heading, the box label and the footer. A checklist
  heading prints the checklist's name alone, so it has no text of its own here.

Every value shows its unit beside it — **mm** for anything on the paper, **pt** for type, **%** for
the photos' opacity. A section holding a value you have changed but not yet saved carries a **dot**
in the list, so you can see what a save will send before you press it; change a value back and its
dot goes. The dialog reopens on the section you had open last, so coming back to adjust the spacing
does not start from *Page* again.

A template is **copied** onto an album when the album is made. To change one album's values
afterwards, edit them from that album — **Page template…** on its screen
([Albums](albums.md#the-albums-own-page-template)) — rather than here: that changes the album alone,
and editing a template here never reaches an album that already exists.

### The page beside the fields

The dialog draws the page those numbers produce, next to the fields, and redraws it as you type —
while you type, not only once you leave the field. Nothing on it can be clicked or dragged — it is a
picture of a sheet, not the page editor.

**The dialog takes the whole window**, less a narrow margin, and every bit of room past what the
fields need goes to the page; resize the browser and the page follows. The fields scroll on their
own, so the page stays where it is while you work down a section. **Fit**, above the page, chooses
how large it is drawn:

- **Whole page** — the whole sheet in view, as large as it fits. Every mark is on screen without
  scrolling to it, which is why this is where it starts.
- **Page width** — as wide as the space beside the fields, scrolling down the sheet. Larger on a wide
  screen, at the cost of the foot of the page being out of view until you scroll to it.

Either way the page is never drawn larger than life, and the choice is remembered in this browser,
for a template in Settings and an album's own values alike.

**It marks what the field in hand controls.** Point at a field, or click into it, and the page shows
what that value moves, before you change anything:

- a **distance** — a margin, a gap, a space above or below — is drawn as a dimension line with its
  value, starting from the edge it is measured from: the top margin from the top of the sheet, the
  space below a heading from under that heading, the gap between rows from the bottom of a row's
  labels;
- an **element** — the frame, the corner ornaments, a kind of heading, the box labels, the boxes —
  is outlined, every one of it on the sheet, so a face chosen for the issue headings is seen to
  reach all of them.

The marks are read off the page as it is drawn, the same placement the page editor and the PDF use,
so what is marked is exactly what the value moves. A value that does nothing on the sheet shown
marks nothing: the white between double rules on a single rule, the space above an album title set
into the frame line, the gap between two checklists sharing a band on a sheet where none do. The
two hawid clearances are added to the stamp before a box is cut, and the stamp is not on the sheet
to measure from, so they outline the boxes they size.

It is drawn the same way the printed card is: the same box rule, the same packing, the same type
measured against the same embedded faces. So a change you can see here is a change that will be on
the paper, which is the only thing that makes the preview worth consulting.

By default it draws a **sample page** — three sheets, 1945, 1950 and 1951, built out of your own
AlbumEasy files. The stamps are yours at the sizes you measured, under the headings you wrote, chosen
so that every setting in the dialog does something visible: five different mount heights so the
vertical clearance has some boxes to move and not others, the run of eight Bierut definitives that
fills a row and starts a second, two short checklists sharing a band in 1950 and 1951, a heading long
enough to wrap, and the Zjazd PZF souvenir sheet, which no strip is tall enough for and which comes
out as a pocket. The 1945 sheet is Westerplatte printed as two checklists of one issue — the issue
heading, 374a and 374b straight under it, then the imperforate XXII under a checklist heading of its
own — so both headings' settings have something to move. The 1951 sheet is one of your own printed
pages, block and all. Pointed at one of your albums, the preview draws its first three sheets.

It is still a *sample*: nothing on it is a copy you own, and none of it is in any album.

You can point it at one of your own albums instead, from the list above the sheet. That draws that
album's stamps under the template you are editing — **nothing is written to the album**, and it keeps
its own values as always. Pages of it that are already printed are not drawn: a card in a binder is
set in the template it was printed under, and showing it under a different one would be showing you a
sheet that exists nowhere.

Two things it will tell you that are worth knowing before you print anything:

- **No hawid stock described** — then every box is a pocket and the vertical clearance changes
  nothing, because the box rule has no drawer to choose a strip from. Describe your stock above and
  the boxes take their real heights.
- **Not redrawn** — a field is currently something the template could not be saved with (a margin
  wider than the page, a type size out of range). The last good sheet stays on screen; fix the field
  named and it redraws.

### The fonts are a fixed set

You pick from the faces the app itself ships and embeds, not from the fonts installed on a machine.
AlbumEasy can name "Times New Roman" because it runs on your desktop; these pages are built on the
server, and a font name there gives you a PDF that is right on one machine and wrong on the next.

Two families are available. **Liberation** matches Times New Roman and Arial *metrically* — the same
widths, so a page set in it lines up with the pages you have already printed and filed. **Noto** is
there for an album that is not continuing an existing binder. Each comes in regular, bold, italic and
bold italic, and a "face" is one of those combinations, exactly as `ALBUM_DEFINE_FONT` names them.

### The texts are templates, not sentences

The four texts are written with the same `{token}` placeholders as your listing titles and
descriptions — `{catalog::}` for a bare catalogue number, `{year}`, `{checklistName}`, `{pageRange}`.
That is what lets one template serve an album in any language: the tokens resolve against the
album's own language when its pages are planned, so nothing here is ever a translated string.

Each text is offered only the tokens its own place on the page can answer. A year heading is a
*year group*, so it can name the year and the area and nothing else; a footer can name the page and
the album but not a checklist. The point is that an unresolvable token on an album page is not a
puzzling preview — it is a gap printed on a card that is already in a binder.

`{issueDate}` is the catalogue's own date for the earliest stamp on a checklist. Bare, it reads
`22 VII` — the Roman month your existing headings use — so `{year}, {issueDate}. {checklistName}`
prints *1952, 22 VII. Uchwalenie Konstytucji PRL.* Write `{issueDate:numeric}` for `22.07` or
`{issueDate:iso}` for `1952-07-22`.

### Choosing a template copies it

This is the part worth being clear about. Starting an album from a template **copies** its values
onto the album. The album does not point back at the template, so editing or deleting one later
never changes an album that already exists — and can never change a page that is already printed,
mounted and glued into. If you want an existing album to follow a change, you change that album.

The albums themselves live outside Settings, under **Collection → Albums** — see
[Albums](albums.md). A template is configuration; an album is a binder being filled.

## Corner ornaments

**Settings → Corner ornaments** lists the corner ornaments you have uploaded for album page
frames, each with a small drawing, and shows the selected one large beside the list, drawn as it
prints. **Upload SVG…** at the top right of the page adds one and selects it (the template's own
ornament field has the same button). **Delete**, in the selected ornament's pane, is refused while a
template or an album still uses it — you are told which. There is nothing else to edit: an ornament
is the drawing its file was read into. Printed cards keep the corners they were printed with either way. How to draw
one so the rules meet it is in the albums guide, under *The page frame*.

## Stamp photos

Alongside the photos you attach to an individual owned **copy** (see [Inventory → Photos](inventory.md#photos)), you can attach photos to the **stamp itself** — a representative or reference image of the catalog stamp (or variant). Stamp photos live at the catalog level, so they are shared context for every copy of that stamp rather than a record of one physical piece.

Open a stamp's **Add** or **Edit** dialog; the photo editor sits at the bottom of the first tab. Unlike a copy — which has separate **front** and **back** slots — a stamp has a single **main** photo slot (★), plus unlimited **titled extras** that you can drag to reorder. Mark a photo as main with the **★** button on its card; only one photo can be main at a time. Drop files on the **＋ Add photos** area or click to browse; the first photo you add becomes the main one automatically. Accepted formats are **JPEG, PNG, and WebP**, up to **200 MB** each.

Every card also has a **🔗 source** button at the right of its footer, beside the title. Use it to record **where the picture came from** — the auction, Colnect page or forum thread you took a screenshot from, or a book citation typed in as text. It is most useful on **reference photos**: a picture of a genuine stamp added as an extra, or a picture on a forgery's own stamp, is worth little once you can no longer say where you found it. Click the button to type or change the source (Enter or clicking away finishes; clear the text to remove it); hover it to read the source back. The button is tinted while a photo has one. Anything up to 2,000 characters is accepted, and nothing checks that it is a link. The source is saved with the rest of the dialog, and nothing else in the app reads it.

Saved stamp photos appear as a single thumbnail at the left of the stamp's row. When a stamp has more than one photo, a counter and **‹ / ›** controls step through them in place, and the **main** photo carries a **★** corner badge to set it apart from extras. Click the thumbnail to view it full-size.

They also show up on the **Issues** list: expand an issue to see each stamp's photos under its row, and the collapsed issue row shows the **main photos of the stamps on its [checklists](#checklists)** — a quick visual summary of the issue. Where there is more than one, the counter and **‹ / ›** controls step through them. Click the thumbnail to view it full-size.

### Promoting a copy photo to its stamp

If you have already photographed one of your copies and want to reuse that image as the stamp's reference photo, you don't have to upload it again. Open the copy's **Edit** dialog, and on each saved photo use the **⬆** (promote to stamp) button. Choose where it should land on the stamp — as the **Main** photo or an **Extra** with an optional title — and confirm. The popover names the stamp the photo goes to.

The photo always goes to the stamp chosen **in the dialog**. If you have changed the copy's stamp in the same edit and not saved yet, the promotion waits for **Save changes**: the popover says *when you save*, the photo's ⬆ button stays highlighted, and the promotion is carried out together with the save — after the copy has moved to its new stamp. **Cancel** drops it, so a stamp the copy does not end up on is never changed. Open the ⬆ popover again and choose **Don't promote** to take a waiting promotion back. With no stamp change pending, the promotion happens at once.

Promotion makes an **independent copy** of the photo on the stamp: the image bytes are duplicated, so the new stamp photo and the original copy photo have completely separate lives. Deleting or replacing one never affects the other. (A copy must be identified to a stamp for its photos to be promotable.)

If the stamp is a **variant** with a parent above it, promotion also walks **up the tree**: every ancestor that has no photo at all gets its own independent copy, in the same slot you picked. Photographing a copy of `3a` therefore also gives `3` — and its parent, and so on — a picture, which is usually what you want while the tree is still empty. The walk stops at the first ancestor that already has a photo: an existing picture is never replaced, and nothing above it is touched either.

Only stamps whose **subtype acts as a variant** carry the photo upwards. A colour, perforation, paper or watermark variant is the same stamp pictured, so its photo speaks for the parent; an error, plate flaw or overprint is a picture of *that* peculiarity, so it stays on its own stamp. The walk ends at the first such node — the ancestors above it are reached through it, so they are no better represented. (Whether a subtype counts as a variant is set in **Settings → Subtypes**, and a single stamp can override it in its own form.)

The **first** promotion happens on its own: when a copy gets its **front** photo and its stamp has no photo yet, that front is promoted automatically as the stamp's **Main** image. This only applies to copies with **no physical format** — a pair or a block pictures a multiple, not the single catalog stamp, so it is never picked automatically (you can still promote it by hand). So a stamp usually gets its reference picture from the first copy you photograph, and you only reach for the **⬆** button to add more or override it. When you identify a copy from a card scan, the identify screen also lets you replace the stamp's photo with the piece in hand — see [Purchases → A better picture for the stamp](purchases.md#a-better-picture-for-the-stamp).

### Photo storage used

**Settings → Photos & storage** shows the **total space used by every photo and file in the collection** — copy, stamp and purchase photos, card scans, the listing images generated for offers, album pictures, and the files attached to [conversation entries](sales.md#the-conversation-with-the-buyer) and sales. Thumbnails and previews are counted too. Use it to keep an eye on how much storage your images are taking.

The figure is measured where the files are stored each time you open the page, so in a large collection it can take a moment to appear. If the storage cannot be read just then, the card says so and offers **Try again**.

It also drops on its own: a week after an offer's sale is delivered, or the offer withdrawn, its generated listing images are deleted, since they can always be made again from the copies' scans (see [when the listing is over](offers.md#when-the-listing-is-over)). Nothing you uploaded yourself is ever removed this way.

### Local cache

If the person running this Stamporama stores photos in the cloud rather than on the server's own disk, a second card appears beside the figure above: **Local cache**.

It is the copies Stamporama keeps on the server's disk so it does not have to fetch the same files back from cloud storage over and over while it works — the card scan it has just received and is about to cut, the copy scans it composes into a listing image every time you press Regenerate. Files on their way to your browser are never cached; only files the *server* is working on.

Two things about it are worth knowing, and the card says both — the second on its face, the first behind its **ⓘ**:

- **It is not your data, and it is not part of the figure above.** Everything in the cache also exists in cloud storage. Emptying it costs nothing but a little time the next time those files are needed, which is why there is a plain **Clear this collection's copies** button and no confirmation.
- **It is instance-wide.** The cache is shared by every collection on this Stamporama, and its size limit is set by whoever runs it, so the figure is shown as *used of limit* for the whole instance, with your collection's share of it named beside. It looks after itself: once it reaches the limit, the least recently used copies are dropped automatically.

### Scanning profiles

**Settings → Scanners** lists the scanners you measure scans with. A **scanning profile** is a scanner
at one resolution — *Epson V600, 1200 dpi* — and it is what the ruler, the size tool and the
perforation gauge in the [tile viewer](purchases.md#measuring-on-the-scan) convert with. Every
collection starts with one, called *Scanner*, at **1200 dpi**, and it is the **default**: what a new
scan is offered, what a photo is measured with when it does not say what it was scanned with, and what
photos you add to a copy are [given as their scale](inventory.md#a-photos-scale) unless you choose
another — which is what lets offer collages draw every stamp at the same scale. A photo that was
**never given a scale** — every photo added before scales existed — is taken at the default profile
whenever a collage is drawn, so **changing the default changes their scale too**, and marks the offer
images it affects **Out of date**. A photo marked **No scale** is not. On the one scanner you always use, you can leave
it alone. A collection that measured at another resolution before profiles existed has that
resolution as its first profile instead, so nothing measures differently until you calibrate.

The page is a [list beside the selected scanner's detail](#pages-with-a-list): its name and
resolution, edited in place, and its **Calibration** underneath. **Add scanner** for another scanner,
or for the same scanner at another resolution — each is calibrated on its own. **Make default**, at
the top of a scanner's pane, changes what new scans are offered; the default carries a *Default* tag
in the list, and an uncalibrated scanner an *Uncalibrated* one.

**Why calibrate.** A scanner rarely delivers exactly the resolution it is set to. A nominal 1200 dpi
may really be 1195 across the glass and 1198 along it — the sensor sets one and the motor that
carries it sets the other — and on a 25 mm stamp that is the few tenths of a millimetre by which
measurements come out too large. A calibrated profile measures with its real resolution, each axis on
its own, so a line along the width reads the across figure and a perforation run down a vertical edge
is gauged with the along figure.

**How to calibrate.** Scan a good ruler on that scanner at the profile's resolution — one lying left
to right and one top to bottom. They can be on one scan, or on two when a ruler does not fit your
scanner's bed both ways: one scan with the ruler across the glass and another with it along. Select
the scanner and choose **Calibrate…** under **Calibration** in its pane; the calibration opens in a
window of its own.

- **On one scan** — leave **One scan** chosen and pick the scan with **Ruler scan…**.
- **On two scans** — choose **A scan per axis**, then pick the left-to-right ruler's scan with
  **Across scan…** and the top-to-bottom one's with **Along scan…**. Each scan shows only the stretch
  marked on it.

The scans stay in your browser; only the result is saved. With **Across** chosen, click one tick of
the left-to-right ruler and then another at least **100 mm** further on — zoom with the wheel and drag
to move the picture between the two clicks, so each end sits exactly on its tick — and type the true
length between them. Do the same with **Along** on the top-to-bottom ruler. The effective resolution
appears underneath with how far each axis is from nominal; **Save calibration** keeps both axes at
once. A calibration is always both axes: with two scans, both are loaded and marked in the same
sitting, and **Save calibration** stays unavailable until both stretches are marked. A ruler lying a
little askew is fine, on either scan — the two stretches are solved together — but a result more than
**3%** from nominal is refused as a probable mistake: a length typed wrong, or a stretch counted from
the wrong tick. Clicking a stretch that already has both ends moves the nearer one.

**Changing a profile's resolution removes its calibration**, since at another resolution the scanner
is off by a different amount — the pane says so under the field; **Remove calibration**, beside
**Calibrate again…**, does the same on purpose. Renaming keeps it.

**A profile in use cannot be deleted** — the default, one a scan was taken with, one a stamp's
size was measured with, or one a photo was [given as its scale](inventory.md#a-photos-scale). The top of the scanner's pane says what uses it, and **Delete** stays
unavailable — its tooltip says why — until nothing does.

Nothing reads a resolution out of a scan's own file, deliberately: an image's stated resolution is
frequently left over from an earlier edit and simply wrong, and perforation 11½ and 12 differ by less
than 4%. A measurement taken at the wrong scale looks exactly like a right one, so Stamporama would
rather be told than guess — and every reading it gives you names the profile it was taken with.

### How long closed listings keep their images

Beside the storage figures, **Settings → Photos & storage** has **Keep closed listings' images** — the setting that decides how fast that figure comes back down. It is the answer to what the total above it is made of: generated listing images are what Stamporama deletes on a schedule, and the two settings below it are the only other things it ever lets go of — a [card scan](#how-long-finished-batches-keep-their-card-scans) only if you ask, and the [full-size photos of a copy that has left](#how-long-copies-that-have-left-keep-their-full-photos).

There are three answers:

- **Follow this instance** — no opinion of your own; the collection uses whatever the person running this Stamporama configured, or a week if they configured nothing. This is how every collection starts.
- **Delete after a number of days** — your own period. **0** means the images go at the next sweep, as soon as the sale is delivered or the listing withdrawn, which is the choice for a collection that is short of disk.
- **Keep for ever** — nothing is ever swept. Sensible for an archive of finished work, if you have the room.

For a sold offer the period is counted from its sale being marked **Delivered**, not from the sale: an unpaid order or a returned parcel brings the offer back, and its images would only be made again. A sale never marked Delivered keeps its offers' images.

Whichever you pick, the line underneath states in plain words what will actually happen, including what "follow this instance" currently works out to.

Two collections on one Stamporama are swept on their own terms, so a collection you are actively selling from and one you are keeping as a record do not have to share a number. And whatever the setting, only *generated* images go — your own uploads, the copies' scans and the whole photo plan stay, so **Regenerate** brings the images back whenever you want them.

### How long finished batches keep their card scans

Directly below it sits **Keep card scans of finished batches**, the same three answers about a very different kind of file.

When you scan a stockbook card and cut it into tiles ([scan a card, cut it into stamps](purchases.md#scan-a-card-cut-it-into-stamps)), Stamporama keeps the scan at full size so you can draw the cut again if it came out wrong, and once more in small squares, so that zooming into it is quick. The storage figure counts both. Once every tile on the card has become a copy or been discarded, that batch can never be cut again — and the scan, which is the biggest file this app stores, has nothing left to do but sit there.

This setting can have it deleted after a while. **It is off unless you switch it on**, and that is deliberate: a listing's generated images can always be made again, but a card scan cannot — the stockbook has been taken apart, and there is nothing left to scan. So Stamporama will not delete one on a timer you never asked for.

If you do switch it on, the batch itself stays exactly where it is: the tiles, the copies they became, the discards and their notes are all untouched, and the batch line simply adds **scan deleted**. What you lose is the ability to re-cut that card — Stamporama says so plainly instead of failing on a file that is not there, and the **Re-cut** button stops being offered.

To get rid of a finished card now rather than on a schedule — the scan and the batch line together, keeping the copies — delete it yourself: see [deleting the scan of a finished card](purchases.md#deleting-the-scan-of-a-finished-card).

Worth knowing before you pick a number: the mistake this protects against is a box that clipped a stamp's perforation by a few pixels, which is easy to miss while reviewing the cut and usually noticed later, looking at the copy's own photo — while the parcel is still on the desk. A period measured in weeks covers that. After it, the answer is to re-photograph that one stamp, which is cheap, because the copy's ref says which box it is in.

### How long copies that have left keep their full photos

Last comes **Keep full photos of copies that have left**. A copy has left when it is **sold**, **given away in a trade**, or **marked no longer held**. Once it has been gone long enough, its photos are **reduced**: the thumbnail stays as it was, and each full-size photo is replaced by a smaller one, about 1000 pixels on its long side — large enough to open and see the stamp and its perforation, and a small part of a scan's size. Everything that showed the photo — the copy's page, the sale, an earlier offer, a trade — then shows the smaller one.

The same three answers again, with **90 days** as the default when neither you nor the person running this Stamporama has set another:

- **Follow this instance** — 90 days unless the instance says otherwise.
- **Delete after a number of days** — your own period, counted from the day the copy left: the sale's date, the trade's closing, or the day you marked it no longer held. **0** reduces at the next sweep.
- **Keep for ever** — nothing is ever reduced.

A copy that comes back before the period ends — its sale cancelled, say — is yours again and keeps its full photos. One that comes back later keeps the smaller photo: **a reduced photo cannot be brought back to full resolution.** Only the copy's own photos are reduced — its scans and the pictures uploaded to it; a listing's own images follow the setting above, and a photo something else still uses keeps its full size.

The copy's page says when its photos were reduced, under its Photos card.


## Catalog prices

Catalog prices are recorded per stamp, per **catalog edition** (a specific year of a catalog), and — because the same stamp is worth different amounts depending on its physical grade and whether it carries an expert certificate — per **condition** and **certificate status** (the two dimensions from **Settings → Conditions**).

Open a stamp's **Edit** dialog and switch to the **Prices** tab. For each catalog edition you get a small grid: **conditions are rows**, and **certificate statuses are columns** (with a **None** column for "no certificate"). Fill in a price in whichever cells you have data for — for example MNH / None and MNH / Certificate can hold different prices for the same edition. The currency is fixed by the catalog and shown next to each edition. **Tab** moves down the current certificate column through every condition, then jumps to the top of the next column, so you can key in a whole column of prices without reaching for the mouse (**Shift+Tab** goes back).

### Filling certificate prices from the None price

A catalogue often prints only one price per condition, which goes into the **None** column. When your certificate statuses carry a [percentage](#certificate-statuses), each certificate column shows it under its heading (`Gu 120%`), and each editable edition has a **Fill certificates** button beside its name. One press fills every **empty** certificate price of that edition, on the format tab that is open, from the same condition's **None** price at that status's percentage — `1600.00` with a guarantee at 120% gives `1920.00`.

- A price **already entered stays as it is** — it may be the catalogue's own printed certificate price.
- A status **without a percentage** stays empty; the fill never assumes 100%.
- A condition **without a None price** is left alone.
- Results are rounded to **two decimal places**, half up.
- The filled prices are **ordinary prices**: edit them like any other, and they are saved with the stamp. Changing the None price later does not change them.

The [variant price grid](variant-prices.md#filling-a-certificate-from-none) has the same fill, for the certificate chosen above it.

If the collection has no conditions yet, the Prices tab prompts you to add some first (in **Settings → Conditions**), since every price belongs to a condition.

### Which price the lists show

The item list and the issues list each show a **single price column**. Because a stamp now has many prices, a **"Price for …" selector** above the list chooses which **condition** the column reflects (certificate status = None). Your choice is remembered per collection in your browser; the default is the first condition in your list. On the issues list the selector also drives the prices shown for each stamp when you **expand an issue** — switching the condition updates both the issue totals and the individual member-stamp prices.

**Unknown-variant stamps roll their price up from their variants.** A stamp that has variant children (an "unknown variant" umbrella — see [Inventory → unknown variant](inventory.md)) but no price of its own borrows the **lowest** price among its variant children (compared in the collection currency), exactly like a copy's catalog value does. Such a rolled-up price is shown as an estimate — prefixed with **~** and set in muted italics — because it is inferred rather than recorded. This applies at any depth of the variant tree. The estimate also feeds the **issue total**: when the total includes one or more rolled-up members it carries a **~** marker (hover it to see how many stamps were estimated). A stamp that has its own recorded price always uses that price and is never an estimate.

### Adding a missing catalog value from the issues list

Expand an issue and a member stamp that has **no price for the condition the list is currently showing** gets a **+ catalog value** link where its price would be — the same affordance an unpriced copy has on the [Inventory list](inventory.md#adding-a-catalog-value). It opens the same dialog — the stamp, its catalog numbers, its issue and area, any prices already recorded, and one input per catalog active on the stamp's area with the primary catalog focused — but pre-set to the condition in the **"Price for …"** selector (certificate status = None), so what you type is exactly what the row then shows. Switch the selector first if you want to price a different condition. Each catalogue is one row showing the edition the value goes into and the **last recorded** price for the same condition from an earlier edition; click that figure, or **Copy to …** beside an earlier price in the list of recorded prices, to copy it into the field for the current edition, then **Save**. Save and the list refreshes: the price replaces the link, and the issue total takes it in.

### The Valuation dialog

Each stamp, issue and **copy** row's **⋮** actions menu has a **Show valuation** action that opens the **Valuation** dialog — for a single stamp, or, on an issue row, for the whole issue's required stamps. From a row on the **Copies** list it opens for the stamp that copy is of, read-only: close it and you are back on the list where you were. A **piece carrying several stamps** is a copy of none of them, so its row opens a window of its own instead — the value you recorded on the piece, and the sum of its stamps as a suggestion — described in [What a piece carrying several stamps is worth](inventory.md#what-a-piece-carrying-several-stamps-is-worth); the rest of this section is about the stamp window. An **auction lot's composition lines** offer it too, so a stamp's record can be checked while a bid ceiling is being decided — see [Auction tracking](auctions.md#checking-what-a-stamp-is-worth-from-the-line). The data is loaded on demand when you open the dialog. It has five kinds of section, each in the same collapsible box and each on the same grid — **conditions as rows, certificate statuses as columns**:

- **Market value** (open by default, first) — what these have actually fetched at auction, rather than what a catalog lists them at. Same grid as the sections below it, so a median and a list price can be read against each other cell for cell. See [Market value](#market-value) below.
- **Estimated value** (open by default, second) — what a stamp with **no** recorded result is likely worth: its catalog value times the realization ratio the app has learned from the results you *have* recorded. An estimate, never a measurement, and labelled as one. See [Estimated value](#estimated-value) below.
- **What I paid** (open by default, third) — what the copies of this stamp you **still hold** cost you, in the collection currency. Each cell is the **average** cost of the copies at that condition and certificate status; hover it for the range, the counts, and when the most recent of them was bought. Copies are counted three ways under the figure, and the difference matters:
  - **priced** — the copies whose cost is settled. These are the only ones the average is over.
  - **pending** — copies sitting in a purchase lot that is still **open**, so their share of what the order cost has not been worked out yet (see [Closing a lot](purchases.md#closing-a-lot)). They are never averaged in, and never at zero. Beside their count stands their **estimated** cost, marked `~` in muted italics — the average of what their purchase orders estimate them at (see [Cost-basis](inventory.md#cost-basis)) — and a cell with no priced copy shows that estimate in the figure's place. Close the lot and they become priced.
  - **no cost** — copies with nothing recorded: added by hand, or dropped from a closed lot.

  A cell can show a **—** with counts under it: that means you hold copies at that condition but none of them has a settled cost yet, nor an estimate. Sold copies and ones you no longer hold are not counted — this answers *what did what I have cost me*. Nor are copies from an [opening balance](purchases.md#opening-balances): their cost is an opening value, what you said the stamps were worth rather than a price anybody paid, and one of them would bend the average. Copies are counted for **that stamp exactly**: an unknown-variant umbrella does not borrow its variants' copies, the same rule the copies-held badge follows. This section appears for a stamp, not for an issue's checklist.
- **Average across all catalogs** (open by default) — a grid with **conditions as rows and certificate statuses as columns** (plus a **No cert.** column for prices recorded without a certificate). For a stamp, each cell is the mean price for that condition/certificate, taking each catalog's newest edition and converting to the collection currency. For an issue, each cell is the average of the catalogs' required-stamps totals for that condition/certificate. Only catalogs that price **every** required stamp (for that cell) are averaged; a catalog that prices some but not all is excluded — hover the **⚠** to see which catalogs and how many they price. If no catalog prices all required stamps for a cell, it reads **incomplete** (hover for details). Averages are always shown in the **collection currency**.
- **Catalog breakdown** (collapsed by default, one expandable section each) — for a stamp, one section per **catalog edition**; for an issue, one section per catalog. Each shows the same conditions × certificate-status grid: the recorded price for a stamp, or the required-stamps total for an issue (with a **⚠** when the catalog does not price every required stamp).

Certificate columns are shared across all the grids — the market and what-I-paid grids included, so a certificate that appears only in an auction result, or only on a copy you own, still gets a column everywhere and the columns line up.

The dialog opens at a fixed size: the toolbar stays pinned at the top and the sections scroll beneath it, so expanding or collapsing a section never resizes the window.

Two toggles control the catalog sections (they never change the averages, the market value section, nor what you paid — neither a hammer price nor a purchase cost has a catalog edition, and both are worked out in the collection currency to begin with):

- **Editions** — *Latest only* (default) shows just each catalog's newest edition; *All editions* shows every recorded edition.
- **Currency** — *Catalog* (default) shows prices in each catalog's own currency; *Collection* converts them to the collection currency.

## Staleness warnings

Because prices are edition-specific, a recorded price becomes **stale** when a newer edition of the same catalog is added but has no price yet:

Because prices are edition-specific, a recorded price becomes **stale** when a newer edition of the same catalog is added but has no price yet:

- **In the item list**, a stamp shows a small **⚠** icon next to its price when the displayed price comes from an edition that is no longer the newest for that catalog. Hover it for details.
- **In the issues list**, individual stamps show the same **⚠** icon when expanded, and the issue's required-stamps total reflects the mix of editions:
  - **all required stamps priced on the current edition** — the total uses those prices, no warning;
  - **none priced on the current edition** — the total falls back to older-edition prices and shows a **⚠** (hover: "Older-edition prices");
  - **some on the current edition, some not** — the total counts **only** current-edition prices, and a **⚠** flags that it is partial (hover shows how many stamps are priced on the current edition, priced only on an older edition, or unpriced).
- **Wherever a copy's catalogue value is shown** — the Copies list and a copy's page, the holdings summary and the Overview, a new offer's copies, an offer's price table and its sets, the Listing screen's Catalogue column, auction lots and their lines, and a trade's lines and balance — the same **⚠** marks a figure read from an older edition. On a total (a set, an offer, a lot, the holdings) it shows when **any** copy behind the total is read from an older edition, and its hover says how many. The **Set catalog value** window marks each recorded price on an older edition in its list of all recorded prices.
- **In the Prices tab**, a price cell on an older edition is highlighted with a small **⚠** button when the same condition/certificate cell on the newest edition is still empty. Clicking it copies the price into the newest edition's matching cell as a starting point — adjust the value if needed and save. The older edition's price is kept as history; nothing is deleted.

The warning clears once the newest edition has its own price.

## Market value

The catalog says what a stamp is *listed* at. **Market value** says what one has actually fetched — worked out from the closed auction lots you have recorded (see [Auctions](auctions.md)) and from the [price observations](#price-observations) you record from other people's auctions. It is the first section of the [Valuation dialog](#the-valuation-dialog), above the cross-catalog average. The figures themselves are never typed in and nothing is stored: change a lot's final price, or correct an observation, and the next time you open the dialog the figures follow.

Neither of the dialog's toggles touches it. There are no editions to choose between — a hammer price belongs to the day it was struck, not to a published book — and every figure is already in the collection currency, converted at the rate frozen on each lot when it closed, or on each observation for the day of its sale.

### For a single stamp

The grid is the dialog's own: **conditions as rows, certificate statuses as columns**, each cell the **median** of what that condition and certificate has fetched.

**The figure's colour is its confidence** — green for high, amber for medium, grey for low — worked out from how many results there are, how recent they are, how closely they agree, and how many had to be carved out of a mixed lot. It rides on the amount rather than as a badge beside it so that every price in a column starts and ends in the same place and the column can be read down at a glance. It is a note about the evidence, never a rule: nothing in the app refuses to show a figure because its confidence is low.

**Hover a figure** and a small panel gives the rest of it, one fact per line: the confidence spelled out with its score out of 100, the median, the mean, the range, how many results (and how many of those came out of a mixed lot), the span of dates they cover, and the catalog price for the same cell with what fraction of it the market paid. Hovering a set's total gives the same panel, with its coverage on it.

**Click a figure** and the results behind it open under the table — for a lot of yours, the lot, the sale it was in, the day it closed, and what it contributed, each linking straight to itself on its sale's screen; for a price observation, where it was sold and when, linking to the address you recorded. One cell at a time; clicking it again closes it. Where a lot held several of something, or held other stamps too, the list says so: a mixed lot's hammer price is divided between its stamps in proportion to their catalog values, and the number of results arrived at that way is stated at the bottom.

**Multiples get their own grid.** A market value hangs off the physical format as well — a pair does not fetch what a single does — so each format that has results is a separate table under its own heading, the single first. Where you have only ever recorded singles, there is just the one table and no heading.

### For a checklist

Opened from an issue row, the same grid totals the **set**: each cell is the medians of the checklist's stamps added together. A set's worth is the sum of its members' worth, so these are the same figures you would see opening each stamp on its own.

Under each total is its **coverage** — *"7 of 40"*, in amber whenever it is not all of them — which is what a set gets instead of a confidence badge. Averaging forty confidence scores would describe nothing in particular; how much of the set is actually behind the number is the thing you need to know, and only a count can say it. Stamps with no results contribute nothing and nothing is estimated for them. Hover for the wording in full.

Set totals do not expand: a set's evidence is every lot of every member, which is a list to read one stamp at a time.

### What this deliberately does not do

- **A cell with no results is empty**, showing the same **—** an unpriced catalog cell shows. Nothing is estimated *into this figure* from a neighbouring condition or from a similar stamp. An empty cell means nothing has been recorded, which is not the same as the stamp being worth nothing — and it is what the [Estimated value](#estimated-value) section below answers, separately and labelled as an estimate.
- **Won, lost and merely observed lots all count.** A price someone else paid is as real as one you paid, and a lot added purely to watch what it fetched is a first-class way of building this up.

A stamp — or a set — with no results at all shows a short note saying where the figures would come from, rather than an empty section.

### Price observations

An auction you did not take part in still tells you what a stamp fetched — an aggregator such as Philasearch publishes realised prices with the catalog number, the condition and the date. **Price observations** are where those go. Each is a fact about the market, not something you did: it is never a lot, a sale or a purchase, and it never appears on the watchlist, in exposure or in your purchase history.

They are listed in the **Market value** section of a stamp's Valuation dialog, under the grid. **Record a price** opens a small form; each row's **⋮** menu has **Edit** and **Delete**. An observation holds:

- **Condition, certificate and format** — what the listing says was sold. A condition left as *Not established*, or a certificate ticked *Not established*, makes it a hint (below).
- **Price, currency and whether it is the hammer or all-in**, with the **buyer's premium** (percentage and lot fee) it was subject to. Picking an **auction house** that has terms of its own fills in its premium and currency; they are copied onto the observation, so a house changing its terms later re-prices nothing you recorded.
- **The day it sold**, the **auction house** (none for a marketplace seller), the **platform**, the **auction**, the **lot** and its **address**.

**What counts.** Market value stays on hammer prices, so an all-in price is reduced by its premium first; with no premium the two are the same. A price in another currency is converted at the **ECB reference rate of the day it sold** — the last one published on or before it — fetched when you record it and kept from then on. An observation counts only when it is an **exact** match: the stamp itself (not one with variants where none is named), an established condition and an established certificate. Exact observations count in the stamp's market value beside your own lots — in its median, its confidence and its sample — and in the realization ratio behind [Estimated value](#estimated-value) and the bid recommendations.

**Hints.** An observation that is not exact, whose rate for the day could not be read, or that was sold in a market that does not anchor the stamp's area (see below), is listed under **Hints — not counted in the market value**, saying why. It never enters a figure. A price recorded on a stamp that has variants is always a hint — record it on the variant when the listing says which. A missing rate is read again when you edit the observation.

Each row shows the price **as observed** (hover it for the other of hammer and all-in, the premium and the rate of the day) and **as counted** — the hammer in your collection currency.

**One lot, one observation.** A result whose address, or whose lot number in the same auction at the same house (or on the same platform, when there is no house), is already recorded is refused with *This lot is already recorded*, so a result read twice cannot count twice. One with neither an address nor a lot number is never treated as a repeat. An [AI assistant](agent-api.md#what-it-can-do-and-what-it-will-not) can record observations for you, a page of results at a time.

### Markets — which results count

Prices differ between markets: a German auction is good evidence for German material — the Reich,
Danzig, the occupations, the plebiscites — and only a hint for Polish. So every result has a
**market**, the country it was sold in, and every area says which markets **anchor** its valuations.

- **Where a result's market comes from.** You never type it on a result. A price observation takes
  the market of its auction house, or of its platform when there is no house; one of your own lots
  takes the market of its sale's seller, or of the sale's platform. Set it once on the
  [contact](contacts.md#market) and every result already recorded follows. A result whose contacts
  have none counts as your [home market](#home-market).
- **Which markets count for an area.** Set **Anchoring markets** in the area's **Valuation** section on
  the Areas screen — country codes such as `DE, AT, CH`. Sub-areas inherit the whole list from the
  nearest area above that sets one; an area with none set anywhere above it anchors on the home
  market. A stamp is judged by its primary area.
- **What happens to the rest.** Results from other markets are **hints**: shown, never counted — not
  in the median, the sample, the confidence, the realization ratio behind
  [Estimated value](#estimated-value) and the bid recommendations, nor any total. A lot holding stamps
  from two areas is still split as one lot; each stamp's share then counts or not by its own area.
- **Every figure says what it stands on.** A market value's hover lists its results by market
  (*Markets: 3 PL · 1 not known*) and how many from other markets were left out (*Not counted: 2 DE*).
  Under the grid, your own lots from other markets are listed as **Lots from other markets — not
  counted**, and observations from other markets appear among the hints, *sold in DE, which does not
  anchor this area*. A line under them says which markets the stamp's area counts. The same counts
  appear in the [bid recommendation's evidence](auctions.md#what-a-lot-is-worth-bidding), and
  `recommend_bid` lists the results it used with their source and market.

### The market total on the summary bar

Wherever the [holdings summary bar](inventory.md) appears, a **Market value** line sits between catalog value and purchase cost. Each copy you still hold is valued at the median for its own condition, certificate and format, in the collection currency.

Its coverage is always stated: *"from 14 of 112 copies · 98 with no auction results"*. This matters more than the figure. Market value only exists where lots have been recorded, so on most collections it covers a small slice — and a total built from a slice must never read as what the collection is worth. Copies whose key has no results contribute nothing at all; no catalog-derived stand-in is used, and the [Estimated value](#estimated-value) section never feeds this line. Copies you no longer hold are excluded, exactly as they are from the other two figures.

## Estimated value

Most stamps have never come up at an auction you recorded, so [Market value](#market-value) has nothing to say about them. **Estimated value** answers the question anyway, and says out loud that it is answering it differently: it is the stamp's **catalog value times the realization ratio** the app has learned from the results you *have* recorded — your own closed lots and your exact [price observations](#price-observations) alike — the same arithmetic behind the [bid recommendation](auctions.md#what-a-lot-is-worth-bidding) on the auction lots screen, which is why the two screens now agree instead of appearing to contradict each other.

It is the second section of the [Valuation dialog](#the-valuation-dialog), directly under Market value. Read-only, worked out when you open the dialog, stored nowhere. Neither of the dialog's toggles touches it: a ratio is a plain fraction with no catalog edition attached.

Every figure is prefixed **≈** and set in muted italics — the mark this app uses everywhere for *inferred, not recorded*.

### Where each row's number comes from

Beside each condition, the row states the **bucket** the ratio was learned from, the percentage and how many results stand behind it — *"Polska Ludowa, MNH, 1946–1950 · 41% · n = 6"*. That is deliberate and it is the point of the section: the ratio is learned per condition (see [the ladder](auctions.md#where-each-lines-figure-comes-from)), so two rows of the same grid can be extrapolated from two different samples, and a number without its bucket is unarguable.

**Click a figure** and the results the *bucket* was learned from open under the table, newest first: which stamp, at what condition, on what date, and what fraction of catalog it fetched — your lots each a link to the lot, your price observations each named by where they sold. These are other stamps' results — that is what a bucket is.

Between the stamp's own area and the whole collection, the ratio can come from **every result valued in the same catalogue** — *"Michel / Online results · 12% · n = 5"* — since catalogues overstate by very different amounts and are kept apart before they are mixed.

When the catalogue has too few results of its own and you have given it a [manual percentage](#how-far-a-catalogue-overstates), the row uses it and says so in amber: *"Michel / Online — your percentage · 10% · your estimate, not evidence"* — or *"your percentage from Michel"* when it is the vendor's. The whole collection's results are used only for a stamp read in no catalogue; a stamp in a catalogue never borrows another catalogue's ratio. With no manual percentage and nothing learned, the row falls back to the **percentage of catalog value** set in the collection's bid settings, again in amber: *"No recorded results · policy, not evidence"*. Those are the cases where knowing which you are looking at matters most.

### What it will not do

- **A cell that has a measured median is left empty here.** The measurement is one section up; printing an estimate of the same cell beside it would invite reading the difference between the two as a signal, and it is not one.
- **A cell with no catalog value is empty.** There is nothing to multiply.
- **No confidence badge and no colour.** Confidence scores the results recorded for that exact key, and an estimated cell has none by definition — a badge would make the estimate look measured. The bucket and its count are this figure's evidence, and they are already on the row.
- **It never reaches a total.** The holdings summary bar's Market value line, the collection value and the checklist set totals stay measurement-only. A ratio resolves for very nearly every stamp, so letting it into a total would turn *what these have fetched* into *catalog value times a constant* for most of the collection while still carrying the measured figure's name.

### For a checklist

Opened from an issue row, the same grid totals the set, with its own **coverage** count under each figure. The two coverage counts are complementary: a stamp with a measured median at a key is counted by Market value and not here, so *"7 of 40"* above and *"5 of 40"* below means twelve of the forty have any figure at all. A set total does not expand, and where its members were extrapolated from different buckets the row says how many rather than naming one of them.

## URL structure

Collection URLs follow the pattern `/c/[slug]/...`. The slug is unique per user, so two users can independently have a collection named "Airmail" without conflict.
