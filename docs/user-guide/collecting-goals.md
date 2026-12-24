# Collecting goals and condition priorities

A **collecting goal** says what you collect and to what standard: a part of the catalogue — say,
*Poland 1918–1939* — the conditions you want it in and in what order of preference, and from what
value a copy needs a certificate. A goal is a rule, not a list you maintain: nothing is assigned to
it and nothing has to be closed. What it says about a stamp is worked out from the copies you hold
each time it is read, so an edit applies at once and one copy can serve several goals.

Goals are defined in two places:

- **Settings → Intake → Condition priorities** holds the orders of preference among the conditions.
- **Settings → Intake → Certificate requirements** holds sets of certificate requirements that
  several goals can share.
- **Collection → Goals** (the screen's title is **Collecting goals**) holds the goals themselves.

Defining a goal does not change any stamp or copy. A collection with no goal works exactly as
before.

## Condition priorities

A set of condition priorities is a named order of preference that a goal can use — *Mint first*,
*Used only*. Several goals can share one. The page is a list of your sets beside the selected one;
**Add priorities** starts a new one, and a row can be dragged to change the order sets are offered
in.

In a set, the collection's conditions are arranged in **tiers**, best first:

- Drag a condition from **Left out** onto the list — between two tiers to give it a tier of its own,
  or onto a tier to give it **equal standing** with the conditions already there. A tier can hold
  several conditions: neither is better than the other.
- Drag a condition back to **Left out**, or press its **×**, to take it off the list. A copy in a
  condition that is left out does not count for a goal that uses the set.
- Each tier has buttons to move it up or down and to **merge it with the tier above**.
- The **Good enough** line is dragged between tiers, or stepped with its arrows. A copy in a tier
  above the line is good enough. A copy in a tier below it still counts as held, but the goal keeps
  looking for a better one. On a new set the line stands after the last tier, so every condition on
  the list is good enough; it stays after the last tier as you add tiers, until you move it.

Everything that is dragged also has a button, so the editor works from the keyboard and on a touch
screen. Conditions marked **Price column only** are never offered: no copy is ever in one.

A set that a goal uses **cannot be deleted** — the Delete button says which goals use it. Choose
other priorities on those goals first. Editing a set changes what every goal that uses it reads,
straight away.

## Certificate requirements

A set of certificate requirements is a named list of rows — *from a catalogue value, one of these
certificate statuses* — that a goal can use instead of its own rows: *Standard certificates*,
*Expensive only*. The page is a list of your sets beside the selected one; each row shows its
requirements and how many goals use it. **Add set** starts a new one, and a row can be dragged to
change the order sets are offered in. The rows mean exactly what a goal's own rows mean (see
*Certificate requirements* in the goal editor below).

A set is **shared**: editing it changes what every goal that uses it reads, straight away. A set
that a goal uses **cannot be deleted** — the Delete button says which goals use it.

## The Goals screen

The list shows one row per goal: its name, **Paused** on a goal that is paused, and under the name
the standard it holds copies to — its condition priorities, its certificate requirements (the
set's name, *Own certificate requirements* or *No certificate asked for*) and the kinds of checklist it counts. The
goal's four figures stand at the row's end (see *The goal board* below). The scope and the
certificate rows are on the goal's own page, not on the row. Drag a row by its grip to change the
order goals are listed in. **Add goal** starts a new one.

- **Click a row** to open the goal's page.
- The row's **⋮** has **Edit** (the goal editor, in a window), **Pause** / **Resume** and
  **Delete**.
- **Pause** keeps the goal and silences it: it says nothing on any other screen until you press
  **Resume**. Pausing takes effect at once, without Save. An album made from the goal is not
  affected: it gathers the same whether the goal is paused or not.
- **Delete** removes the goal with its scope lines and certificate requirements. No stamp or copy
  changes. An [album](albums.md) made from the goal keeps every entry and every printed card, and
  gathers from its area again.

### The goal's page

A goal's page reads; it changes nothing by itself. **Edit** opens the goal editor, **Pause** /
**Resume** sits beside it, **Delete** is in the **⋮**, and **Pin** puts the goal at the top of the
sidebar.

- **Progress** — the goal's four figures as large tiles with their share of the positions and a bar
  of the shares. Each tile opens the Stamps list narrowed to those stamps. A goal collected in
  two or more format rows adds **By format**: each format row with its own positions, bar and figures, each figure
  opening the Stamps list narrowed to that row. A goal of two or more scope lines (not counting *except* lines)
  adds **By scope line**: each line with its own positions, bar and figures; its name opens the
  Completeness screen for that line. A stamp that two lines hold counts in both.
- **Scope** — every line: its area, years, the checklists it counts, its formats (for a goal
  collected in formats) and **Except**; and how many stamps in scope are named on no counted
  checklist.
- **Standard** — the format rows, the condition priorities with their tiers and the *good enough*
  line, the kinds of checklist, and the certificate requirements as a table.
- **Albums** — where the goal is mounted: one row for each [album made from the
  goal](#albums-made-from-a-goal), in the order of their years, with its years, language, entries
  and sheets (*38 · 31 printed*). The album's name opens it. A row says what the album is waiting
  for: **N new checklists to gather** when the goal names checklists the album does not hold yet,
  and **N entries outside the goal** when it holds entries it would not gather today. Both open the
  album's Entries tab, and both are the figures that tab shows.
  - **Stamps of the goal in no album** counts the goal's stamps that none of these albums names —
    the years between two volumes, say — and **Open the Stamps list** lists exactly those stamps.
    Only albums made from this goal count: an album gathered from an area, or made from another
    goal, does not fill the gap. The line is absent when every stamp is in an album.
  - **+ New album for this goal** opens *New album* on the Albums screen with this goal chosen.
  - A goal with no album says so in one line, with the same button.

### The goal editor

The editor is a wide window in two columns: on the left the goal's settings (name, checklists,
formats, condition priorities, certificate requirements), on the right its **Scope**, with the count
of positions beside the heading. A goal of many lines keeps the window's size: the lines scroll, and
**Add line** stays under them. The ⓘ beside a heading explains it, and **Edit in Settings** opens the
screen where the sets a field offers are kept. Closing the window with changes not saved asks first; **Delete** and **Pause** / **Resume** are at its foot.

- **Name.**
- **Condition priorities** — one of your sets, or **Collected, no condition preference**: every
  condition counts alike and no copy is ever *below the line*.
- **Checklists** — **Standard**, **Specialised** or both; at least one, and Standard alone on a new
  goal. The goal's positions are the stamps these checklists name. This is the goal's own setting:
  it does not follow the **Show specialised checklists** switch.
- **Scope** — one or more lines, a row each. **Add line**, under the last one, puts the next line
  where the button was, ready for its area. A line is an **area**, picked from the area tree (search it, or
  open a branch to go deeper), which covers every area under it, and
  optionally **years** written the way the lists' year filter takes them: a year (`1928`), a decade
  (`1920s`) or a span with either end open (`1918-1939`, `1944-`, `-1918`). Leave the years empty
  for all years. A stamp belongs to the goal when it is inside at least one line and inside no
  **Except** line; the order of the lines means nothing. A line can count other checklists than the
  goal does: press **As the goal** in its **Counts** column and tick its own under the line. The
  column then names them, and **As the goal** under the line puts it back.
- **Formats** — **Any format** (every goal's default): a stamp held in any format is held, once.
  **In these formats**: a list of format rows, and **each row is a position of its own for every
  stamp** — *Single* and *Horizontal pair or Vertical pair* make each stamp two positions. A row
  may hold several formats that count alike (**+ or…**); any of them fills it. A format can be in
  one row only, and covers and pieces are not offered. A copy fills a row only when its format is
  in it: a block of four fills neither a single nor a pair row. With two rows or more, a line can
  collect only some of them, ticked in the same place as its checklists (**Counts**). The certificate
  requirements read a pair's or a block's value as the single's. A format a goal collects cannot be
  deleted until the goal no longer names it.
- **Certificate requirements** — choose **No certificate asked for**, one of your sets (its rows
  are shown, and are changed in Settings), or **Own for this goal…** to give this goal rows of its
  own. Own rows chosen while a set was picked start as a copy of the set's. **Save as a set…** turns
  the own rows into a new set and picks it for the goal. Goals made before sets existed keep their
  rows as their own. Each row is *from a value, one of these certificate statuses*. The
  value is the stamp's catalogue value in the copy's condition, without a certificate, in the
  collection's base currency, from the area's main catalogue. When that catalogue's newest edition
  has no figure for the stamp in that condition yet — say you added next year's edition and have not
  typed its prices in — the newest older edition that has one is used, and the value is shown as
  that edition's (*1,400 PLN (2026 edition)*, with the older-edition warning on *To certify*). A
  *—* or *?* on the newest edition that records anything still means no value. Several statuses on one row mean any of them. A status asked for from
  a higher value also satisfies the rows below it. Below the lowest value nothing is required, and a
  stamp with no catalogue value is *not checked* rather than failed. A stamp whose variants carry
  the prices and it none of its own (an umbrella) is valued at its cheapest variant in that
  condition.
- **Copy requirements from another goal** replaces the rows with another goal's; they are yours to
  change afterwards, and nothing is saved until you press Save.

### What the editor tells you about the scope

In the Scope heading and under the lines the editor counts what the lines, as they stand in the editor, would make — before
you save:

- **Positions** — how many stamps the goal consists of: the stamps in scope that a counted
  checklist names — for a goal collected in formats, each once in every format row it is collected
  in, with the stamps behind them beside. A variant under a listed stamp is not a position of its own; a copy of it fills
  the listed stamp's position, as on the Completeness screen.
- **Stamps named on no counted checklist** — stamps that are in scope but are no part of the goal,
  because no checklist of a counted kind names them or a stamp they are a variant of. It is how a gap
  in the checklists shows. The figure is given for the goal and under each line, and each opens
  the **Stamps** list on exactly those stamps, before the goal is saved too. The list says **On no
  counted checklist** above its rows; press it to take the filter off.
- **Stamps with no year** — under a line that names years: how many stamps of its area have no year
  and therefore fall outside the line.

## Albums made from a goal

A goal says what you collect, and an [album](albums.md) is where it goes onto paper. **Collection →
Albums → + New album** asks for a goal and gathers the checklists that name the goal's stamps —
every line with its own years, less the *Except* lines, by the kinds of checklist the goal and its
lines count. An album may narrow the goal to **years of its own**, so one goal can fill several
volumes, and may count **checklist kinds of its own**.

- **Editing the goal never moves an album's entries.** What the goal gains waits behind the album's
  *Gather new checklists (N)*; what it loses stays in the album, marked *outside the goal*, until
  you remove it there.
- An album you made on an area before can be **linked** to a goal that covers that area, from the
  Albums list. Nothing is linked for you.
- The goal's page lists its albums on the **Albums** card, with what each is waiting for and the
  goal's stamps that are in none of them ([The goal's page](#the-goals-page)).
- See [What an album on a goal gathers](albums.md#what-an-album-on-a-goal-gathers).

## Deleting what a goal names

- Deleting an **area** deletes the scope lines that name it; the confirmation says which goals lose
  how many lines.
- Deleting a **condition** takes it out of the tiers it stands in; the confirmation names the sets
  and the tiers.
- Deleting a **certificate status** deletes the requirement rows that ask for it; the confirmation
  names the goals and the values.

## Where a goal speaks

- **When you take a copy in** — on every row of the identify screen, and under the *You hold* line
  of the condition step: whether the stamp is missing, whether the piece is better than what you hold, and
  whether its value calls for a certificate. See *What your goals say* in
  [Purchases](purchases.md).
- **On the copies of an order** — each copy's row reads *now → with this copy*, such as *Below
  line → Fine*: what keeping the copy would do to the goal. See *What each copy would change in
  your goals* in [Purchases](purchases.md).
- **On Inventory → Replacements** — *Suggested* (a better copy outside the collection, or a stamp
  of a goal held only outside it), *To certify* (copies in the collection whose value calls for a
  certificate they lack) and a hint on the stacks of the duplicate review. See *What your goals
  suggest about your stock* in [Inventory](inventory.md).
- **On the Goals screen and the goal's page** — the board: for each goal, how many of its positions are *fine*,
  *below the line*, *without the required certificate* and *missing*. See *The goal board* below.
- **On Completeness** — how complete each goal is, or one of its lines, counted by the goal's own
  rules; completeness exists only for goals. See [Completeness](collections.md#completeness).
- **On the lists** — a *Goal* filter on Copies, Stamps and Issues, and a goal mark on
  every stamp and copy a goal covers. See *Narrowing a list to a goal* and *The goal mark* below.
- **On the area tree and the year column** beside the lists and in the copy and stamp pickers —
  a ◎ on the areas and years your goals cover, and a switch to show only those. See *Goals on the
  area and year filters* below.
- **On the Goals screen** — above the list, how many copies marked *In collection* belong to no
  goal: either a goal is missing, or the copies belong in stock. The link opens the copies in the
  collection; nothing is changed for you.
- **Before you buy or swap** — on the lines of an auction lot and on the receive side of a trade:
  whether the line would fill a gap or beat the copy you hold, and whether it has the certificate
  the goal asks for. See *What your goals say about a line* in [Auctions](auctions.md).
- **In the browser Assistant** — *Find in Stamporama* lists the stamps a goal is still looking
  for. See *Your goals are looking for* in [the Assistant](assistant.md).
- **Through your AI assistant** — a connected assistant can read your goals: what each is missing
  or holds below the line, your *To certify* list, and what an offered stamp in a stated condition
  would do for each goal. It can also create and change goals and the sets of condition
  priorities and certificate requirements they use, but never delete one. See *What it can do* in
  [Connecting an AI assistant](agent-api.md).
- **On the phone** — the same answer on a search hit, a browsed stamp and the stamp's screen, with
  what the goal's certificate thresholds ask for per condition before you buy. See *What your goals
  say* in [Stamporama on a phone](phone.md).
- **On a copy** — the *Keep this one* marker (see [Inventory](inventory.md)).

## The goal board

On the Goals screen every goal's row carries four figures (its page shows them as tiles), counted over its positions — the stamps its
counted checklists name inside its scope:

- **fine** — you hold a copy that is good enough, with the certificate its value calls for (or you
  marked the copy *Keep this one*);
- **below the line** — you hold a copy, in a condition under the goal's *good enough* line: held,
  and still looking for better;
- **without the required certificate** — you hold a copy whose value calls for a certificate it
  does not have;
- **missing** — nothing in the collection fills the position. A copy in a condition the goal's
  priorities leave out does not fill it.

A position is read from its best copy. The condition ranks first: a copy in a finer condition is the
better one even when it lacks the certificate its value calls for — the position then reads *without
the required certificate*, and the copy is on *To certify*. Between copies of the same tier, the one
with the certificate asked for ranks above. A copy you marked *Keep this one* ranks above the rest. Click a figure to open the Stamps list narrowed to exactly those stamps; *of N
positions* opens all of them. A paused goal keeps its figures here.

## Narrowing a list to a goal

Copies, Stamps and Issues have a **Goal** choice at the top of the area panel, shown
once you have a goal. Pick a goal, and optionally a status — *Any status*, *Missing*, *Below the
line*, *Without the required certificate*, *Fine*:

- **Stamps** lists the goal's positions with that status.
- **Issues** lists the issues that hold one of them.
- **Copies** lists the copies of those stamps, a variant's copy included when it fills the
  position. The other filters keep working: add *In collection* to see the copies the goal reads,
  or leave it off to find a copy in stock for a missing position.

For a goal collected in two format rows or more, a third choice, **Format in the goal**, narrows to
one row: the pairs still missing, say. Without it a stamp is listed when any row reads the status.

The goal's page can open these lists narrowed once more, to the stamps **in no album of the goal**
(its *Albums* card). While that is in force the panel shows a further choice, **Albums of the
goal**; set it to *In an album or not* to see the whole goal again. It combines with the status:
*Missing* and *In no album of the goal* are the stamps you neither hold nor have a page for.

The figures on the board and these lists are one reading, so a figure of 14 opens 14 stamps. The
choice lives in the address like area and year, is not saved in a filter preset, and is not
carried from one list to the next. Area and years narrow further beside it.

## Goals on the area and year filters

The area tree and the year column beside Copies, Stamps and Issues show what your goals cover
with a **◎** before a row's count:

- **solid** — the area, with everything under it, is wholly in a goal (every year, nothing taken
  out by an *except* line); or every stamp, copy or issue listed under that year is in a goal;
- **faint** — partly: only some years, only some areas under it, a piece taken out by an *except*
  line, or for a year only some of what is listed. The parents of a goal's area carry the faint mark,
  so you can find the goal's areas in a closed tree.

Hover a mark for the detail: the goal and its years for an area, *38 of 119 in goals* for a year.
With *this area only* chosen beside the tree, an area's mark speaks for the stamps filed on that
area alone, as its count does. The year marks follow what the list shows, so a goal of every year
in one country marks only the years that country's stamps have.

**Only areas and years in goals**, under the *Goal* choice, narrows both columns to what your
goals cover: the tree keeps the goals' areas and the areas leading to them, the year column the
years with something in a goal (it says *Goal years only*). It changes what the two columns show,
not the list — use the *Goal* choice to narrow the list. What you have selected stays visible. The
switch is remembered in this browser.

The marks speak for every active goal, or for the one goal picked in the *Goal* choice. Without
an active goal nothing is drawn. The copy and stamp pickers show the area marks and the switch; their
year column has no marks.

## The goal mark

A stamp or copy that a goal covers carries a **goal mark**: *Fine*, *Below
line*, *No cert.* or *Missing* — the worst of its goals when several cover it, with `+1` for each
further goal. It appears on the Stamps list, in the issue tree, on the Copies list and on the
stamp's and the copy's pages. The copies of a purchase show what each copy would change instead
(*now → with this copy*, see [Purchases](purchases.md)). A stamp no goal has a position for carries no mark, and a collection
without goals shows none anywhere.

Hover it for each goal's say: the copy that serves the goal, the tier it holds in the goal's
condition priorities, what would be better (for a missing stamp, what the goal is looking for), and
what the goal's certificate rule asks at this value. On a copy's row the mark is ringed when **that
copy** is the one the goal reads; otherwise the panel names the copy that is. Clicking the mark
opens the goal's stamps with that status in a new tab.

For a goal collected in formats each row is read apart, and the hover names the row beside the
goal. Where the rows read differently the mark says which, such as *Missing: pair*. A copy's row
reads only the format row the copy is in; a copy in a format no goal collects there carries a grey
**Not this goal's format** instead, and counts among the copies outside goals.
