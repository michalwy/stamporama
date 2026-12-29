# Collecting Goals, Condition Priorities and Certificate Ladders

What the collector collects and to what standard, read live — the model, the rules and the reads
(#3124; [ADR-0087](../decisions/0087-collecting-goals.md); the owner's decisions are in #3123), and
the two screens that define them (#3125). The screens that *read* goals are the later issues of the
milestone *Collecting goals*; add their rules here as they land.

## What it is

- **A collecting goal (nav label *Goals*) is a rule, and everything it says is derived.** Stored:
  the goal (`CollectingGoal`), its scope lines (`CollectingGoalScope`), its certificate ladder
  (`CollectingGoalCertStep`), and the reusable **condition priority presets** and **certificate
  requirement sets** it may name (`ConditionPreset`, `ConditionPresetEntry`; `CertificatePreset`,
  `CertificatePresetStep`, #3171). **A goal writes nothing but itself** — no copy
  assignment, no stored status, nothing to close — so an edit applies at once, one copy serves
  several goals, and **a collection with no goal reads exactly as before** (every read loads the
  goals first and stops with none). A paused goal says nothing on any screen but its own.
- **Goals replaced the want list**, which was retired in #3133 (the owner, 2026-12-13; ADR-0088):
  no want, acceptance profile or Colnect Wish sync exists any more, and nothing here derives a list
  of wanted stamps to store or to send anywhere.
- **The per-browser *Show specialised checklists* switch is never read** in this area: a goal counts
  by the kinds stored on it and on its lines.
- **An album may take its contents from a goal** (#3261; `albums.md`, *An album on a collecting
  goal*): `Album.goalId`, `SET NULL`. The goal still writes nothing — the album gathers the
  checklists naming the goal's stamps on the collector's own press — and it reads the scope through
  the rules here (`resolveGoalScope`, `checklistKindsFor`). **Deleting a goal unlinks its albums**
  (every entry kept; they gather from their area again — the delete dialog says so) and **pausing
  one changes nothing about an album**: `album-goal.ts` loads paused goals like any other.
- **Nothing is derived from `StampCondition.sortOrder` or from the order of certificate statuses.** A
  ranking exists only on a preset and only inside a goal that names it; **no global *best first*
  order of copies is built from presets** (ADR-0087 §10, amending ADR-0032 §2).

## Where each rule lives

Each rule has one pure module (no Prisma, `test:unit`); a screen calls it and never restates it.

| Rule | Module |
| --- | --- |
| Tiers, ties, the *good enough* line, comparing two conditions, *not comparable* off the list | `condition-preset-rules.ts` |
| The ladder: the step a value reaches, whether a status meets it, *not checked* | `collecting-goal-certificate-rules.ts` |
| Scope: lines, *except* lines, years, which checklist kinds apply to a stamp | `collecting-goal-scope-rules.ts` |
| Positions: what a goal consists of, which a copy answers, the finest | `collecting-goal-position-rules.ts` |
| Judging: the tier then the certificate step (`ranksAbove`), a position's status, comparing two copies, *keep this one* | `collecting-goal-judging-rules.ts` |
| The mark of a position (the copy serving it, the tier held, what would be better), the board's figures, the Goal filter's status choice and its URL parameters | `collecting-goal-mark-rules.ts` |
| Formats (#3173): the row a copy's format fills, a line's rows, comparing only within a row, a row's name and short name, a position's key | `collecting-goal-format-rules.ts` |

Storage is `condition-presets.ts` and `collecting-goals.ts` (owner-checked, a name clash and a
preset in use are their own errors); the server actions are `actions/condition-presets.ts` and
`actions/collecting-goals.ts`; the reads are `collecting-goal-reads.ts`.

## The rules, briefly

- **Preset.** Equal `rank` is one tier; a condition off the list has **no** tier and is **not
  comparable**; a price-only condition (#2374) is refused, and a condition on a preset cannot be made
  one (`conditionRecordUses`). `goodEnoughRank` null is the default — after the last tier. **A preset
  a goal names cannot be deleted** (paused goals included; the foreign key is `NO ACTION` so a whole
  collection still deletes).
- **Scope.** A stamp is in a line when **any** of its area links is in the line's area subtree and
  its **own issued year** is in the span — the list filters' predicate (`list-area-year-filter.ts`,
  `areaSubtreeIds`), never a second one. No year matches only a line with no years. An *except* line
  always wins. Checklist kinds: the line's own or the goal's; several matching lines add up.
- **Positions.** A position is a stamp a counted checklist names, in scope. **Count exactly as
  Completeness does**: ask each checklist with its whole counting membership
  (`COUNTING_CHECKLIST_MEMBER`, over very many `readSeriesMembers`), take `satisfiedMember` along the copy's variant chain, and only then
  ask the goal whether that checklist counts for that stamp. Never narrow a membership to the goal
  before `satisfiedMember` — it would let a copy fill a stamp above a member the checklist names.
  One stamp on several counted checklists is one position; a stamp on none has none and is never
  *missing*.
- **Ladder.** A status from the step reached or a higher one meets it; a status on no step and no
  certificate meet nothing; below the lowest threshold nothing is required. **The value compared**
  is `getGoalThresholdValues`: the stamp's catalogue value in the copy's condition, **without a
  certificate, as a single**, primary catalogue's latest edition, in base currency — read through
  `getBulkQuickCatalogPriceContext`, the reader behind the *Set condition* field (#593). Do not write
  a second reader. **Where the latest edition records nothing at that key, the newest older edition
  that records anything answers** (`pickCatalogCellFor`, copy valuation's rule; the owner,
  2026-12-13, #3207), and its year travels as `valueEdition` (`getGoalThresholdReadings`) to every
  place that shows the amount: the mark's panel, *To certify* (with `StalePriceIcon`), the phone, the
  agent API. A mark on the newest edition that records anything is still *no value*. **An umbrella with no price of its own** takes the lowest of its variants' values
  in that condition (variant edges only, `umbrellaVariantValues`; #3145). No value is *not checked*,
  never zero, and never held against a copy.
- **Judging.** **The tier first, then the certificate step within a tier** (the owner, 2026-12-13,
  #3145, amending rule 2 of #3123): a finer copy lacking its certificate ranks above a worse one,
  reads *without the required certificate* and is on *To certify*. A *keep this one* copy ranks
  above every copy not kept. **One order, `ranksAbove`** (`collecting-goal-judging-rules.ts`): the
  position's status, `servingCopy`, the stock suggestions and `rankedBest` all ask it, and
  `compareCopies` states it per format — never restate it. Copies of different formats, a copy with
  a candidate set, and a condition off the list are **not compared**. A position reads *missing*,
  *without the required certificate*, *below the line* or *fine*, from the best copy of any format.
  A copy off the list does not fill the position (it is returned, flagged `offList`). Taking a
  suggested replacement does not touch the replaced copy's offers (confirmed, #3145).
- ***Keep this one*** is `Item.keepThisOne`: the copy reads *fine*, and gets no replacement proposal
  and no *To certify* entry, in every goal. Set with `setItemKeepThisOne`.
- **Held in the collection** (`loadHeldCopies`): `anyHeldCopiesWhere`'s exclusions, *In collection*,
  `delivered` or `to_sort`, and not the old side of an open replacement pair — after
  `closeMootReplacements`. A copy on its way is not held for a goal.

## The reads

All in `collecting-goal-reads.ts`, **batched over the stamps asked for — never a query per stamp**.
Ask once for a whole page of rows and index the answer.

- `getGoalsCoveringStamps(owner, collection, stampIds)` — per stamp, the goals with something to
  say: `inScope`, and `positionIds`, the positions a copy of that stamp answers, **finest first**.
- `readGoalsForStamps(…)` — the same, plus each of those positions' status and held copies, judged.
  What a hint, a mark or a list row needs.
- `getGoalPositions(owner, goalId)` / `readGoal(owner, goalId)` — a whole goal: its positions, and
  with `readGoal` their statuses and copies. `readGoal` starts from the copies held, not from the
  positions.
- `getHeldCopiesForPositions(owner, goalId, positionIds)` — the copies for given positions.
- `getGoalThresholdValues(owner, collection, [{ stampId, conditionId }])` — the values, keyed by
  `thresholdKey`.

Paused goals are left out of the first two unless `includePaused` is passed.


## The two editors (#3125) and the Goals screen (#3170)

- **Settings → Intake → *Condition priorities*** (`settings/condition-priorities-panel.tsx`, entry
  key `condition-priorities`) is the Settings list-beside-detail (`settings/list-detail.tsx`). A
  preset is saved whole, through one hidden field carrying a **canonical** value
  (`tiersForSaving`) — that is how `DetailForm` measures *unsaved*.
- **Settings → Intake → *Certificate requirements*** (`settings/certificate-requirements-panel.tsx`,
  entry key `certificate-requirements`, #3171) is the same list-beside-detail for certificate
  requirement sets: name and ladder (the ladder editor is `goals/certificate-ladder-editor.tsx`,
  shared with the goal dialog), the row's ladder summary and goal count, Delete refused while a goal
  names the set. **A set is shared by reference** (the owner, 2026-12-13; ADR-0087 amendment): a
  goal names it (`certPresetId`) **or** keeps its own `CollectingGoalCertStep` rows, never both —
  **every read gets the ladder from `goalLadderRows`** (`collecting-goals.ts`), the one resolver;
  `CollectingGoalData.ladder` is already resolved, with `certPresetId` / `certPresetName` beside it.
- **The Goals screen** (`goals/`, sidebar *Goals* in Collection, title *Collecting goals*) is **the
  app's standard list**, not list-beside-detail (the owner, 2026-12-13, #3170): one full-width row
  per goal (`goals-panel.tsx`) — grip (the shared `reorder-list` kit), name, *Paused*, **one meta
  line of names only** (`goalStandardSummary`: preset · certificate requirements · checklist kinds;
  **never the scope or the ladder rows on the row**, the owner), the board chips at the end, a `⋮`
  (Edit, Pause/Resume, Delete). **A row click opens the goal's page, never the editor.**
- **The goal's page** `goals/[goalId]` (`goal-detail-panel.tsx`) **reads**: band (name, meta tag,
  Pin — record kind `goal` —, Edit, Pause/Resume, `⋮` Delete), *Progress* (`GoalProgressTiles`),
  *Scope* (every line, the uncounted figure), *Standard* (tiers with the *good enough* line, kinds,
  the ladder). It reads through the list's own queries (`useCollectingGoals`, `useGoalBoard`), so a
  save in the dialog shows at once.
- **The editor is `GoalFormDialog`** (`goal-form-dialog.tsx`), opened by *Add goal*, the row's
  *Edit* and the page's *Edit*: at most 100rem wide (#3257), **fixed height** of at most 48rem, the
  goal's single settings in a narrow left column and **the scope alone on the right** (#3617, the
  owner, 2026-12-24: a box the height of the window put *+ Add line* a screen away from the lines).
  A line is one row; what it counts apart from the goal opens under it from its *Counts* column.
  **The button that adds a row stands where the row will appear** (`AddRowButton`), the new row takes
  the focus, and when the lines overflow only they scroll, the button staying under them. The
  certificate rows take their own height, with no box.
  Explanations are `InfoHint`s. *Certificate requirements* is a picker (#3171): *No certificate
  asked for*, the sets (shown read-only), *Own for this goal…* (the rows editor, seeded from the set
  it leaves, with *Save as a set…* creating a set and picking it); the draft keeps `certSource` so
  *Own* left empty and *None* measure the same. The draft lives in state; *unsaved* is the name plus
  `draftFingerprint` (no row keys, sets in one order) against the value the dialog opened with, and
  closing with a change asks first.
- **Every editing rule is a pure module**, tested without a screen: the tier moves in
  `condition-preset-edits.ts` (the draft's line is *the count of tiers above it*; after the last
  tier is the stored default, null), the goal draft and its reading into the stored shape in
  `collecting-goal-draft.ts` (years and thresholds stay text until read), the rows' wording and the
  delete notes in `collecting-goal-summaries.ts`. A screen draws; it does not restate a rule.
- **Every drag has a button** (add, ×, move tier, merge with the tier above, step the line): the
  tiers editor uses native drag and drop, which a keyboard and a touch screen do not have.
- **The counters** are `getGoalScopeCounters` (`collecting-goal-reads.ts`), asked through
  `getGoalScopeCountersAction` for the scope **as it stands in the editor**, saved or not: positions
  (the goal's own `loadGoalPositions`), stamps in scope that answer no position (`loadAnswers` over
  the in-scope stamps, asked `ASKED_AT_ONCE` at a time), and per line with years the stamps of its
  area with no year. Only stamps that count towards a series are counted (#2470). Do not count a
  scope any other way.
- **The uncounted figure opens the Stamps list on exactly those stamps** (#3619, the owner,
  2026-12-24): the *gap filter* (`noChecklist=…`, `collecting-goal-gap-rules.ts`) carries the scope
  itself, saved or not, and the line asked about. The figure and the list are one read
  (`readScopeGap`); never narrow one without the other. Like the Goal filter it is neither
  remembered nor in a saved preset.
- **Deleting says what goes with it.** A preset in use is refused before the click (`disabledHint`
  naming the goals) and again by the server. The delete dialogs of an area, a condition and a
  certificate status add `areaDeleteNote` / `conditionDeleteNote` / `certificateStatusDeleteNote`,
  computed from `useCollectingGoals` / `useConditionPresets` (`shared/use-collecting-goals.ts`,
  react-query keys `collectingGoalsKey` / `conditionPresetsKey` — invalidate both after a write to
  either list: a goal's row names its preset and a preset's row counts its goals).
- **The goal's checklist ticks never read the *Show specialised checklists* cookie** (ADR-0031 §11).

## The hint at intake (#3126)

- **One pure function decides it**: `goalHint` (`collecting-goal-hint-rules.ts`) over the rules of
  #3124, for **one goal at the finest position** the stamp answers (`positionIds[0]`), and
  `goalHintText` writes it. A screen draws the answer; it never restates an outcome. The table of
  outcomes is in the tests, row by row (`tests/unit/collecting-goal-hint-rules.test.ts`).
- **One read per step or run**: `getIntakeGoalHints(owner, collection, stampIds)` — the goals that
  speak, each stamp's value **in every condition** (so the hint follows the pick without another
  read), the catalogue's currency and rate (so a figure typed in the step counts before it is
  saved), and the held copies of the position with `hasFaults`. Empty after one query when the
  collection has no goal. Client side: `useIntakeGoalHints` (key `goalHintsKey`), drawn by
  `IntakeGoalHintLines` (`purchases/[purchaseId]/intake-goal-hints.tsx`).
- **What is compared**: the best held copy of the piece's own format (`bestCopy`); copies already
  the old side of an open pair are not read at all; a copy another row of the pass replaces is
  passed as `beingReplaced`; **the other rows of the same stamp already marked *In collection*
  stand as held copies** with no `itemId` (the best of the batch), once they have a condition.
- **The buttons are the form's own.** *To collection* turns the *In collection* chip on
  (`toggleIdentifyDisposition`); *Replace #N* calls the form's `chooseReplaces` — the value the
  *Replaces* button holds, written as the same pair on submit; with several replaceable copies it
  opens that button's picker (`ReplacesButton.openSignal`); *Compare* opens the existing comparison.
  *Replace* is offered only against a copy the picker offers (`replaceable`: a saved copy of the
  very stamp in hand, and the form has a *Replaces* button) and only when the swap worsens no other
  goal the stamp has a position in (`others`). ***Keep mine*** is the one write of its own:
  `setItemKeepThisOneAction` on the held copy, then the hints are re-read.
- **Nothing is written by a hint that is only shown**, and the remembered disposition is not
  touched.
- **The threshold value of the piece**: the figure typed in the step × the catalogue's rate while no
  certificate is chosen (the field is the price *with* the chosen certificate otherwise), else the
  value on file for the picked condition (`incomingThresholdValue`). A run row reads the value on
  file.

## The stock work lists (#3127)

- **Pure rules**: `collecting-goal-suggestion-rules.ts` — `positionSuggestions` (one position of
  one goal: *replace* per format against the best collection copy of the **same stamp**, never
  against a kept copy, never one that stands worse or uncomparable in another goal the old copy
  serves; *to collection* when nothing in the collection fills the position and nothing is on its
  way out of it), `certifyReading` (*to certify* / *not checked* / nothing) and `rankedBest` (the
  duplicate review's hint: empty where the goal tells no two copies apart).
- **One read**: `readGoalsStock` (`collecting-goal-reads.ts`) files every copy in hand —
  `anyHeldCopiesWhere`, delivered or being sorted — under the positions it answers in every active
  goal, with its `place`: `collection`, `stock`, or `being_replaced` (the old side of an open pair).
  `getGoalWorklists` (`collecting-goal-worklists.ts`) derives the three lists from it, signs a row
  with every goal that suggests the same pair or copy, cuts each list at `WORKLIST_LIMIT` (the
  totals are returned) and loads pictures only for the copies on a row (`loadReplacementCopies`).
- **Nothing is stored.** A row leaves when the pair is recorded, the copy is moved, or the held
  copy is marked *keep this one*. Do not add a table of suggestions or of dismissals: *Keep mine*
  is the dismissal, and it is the copy's marker.
- **The writes are existing ones**: `acceptGoalReplacement` = `recordReplacement` (its refusals
  are the action's) then `updateItem` with `REPLACING_DISPOSITION`; `moveCopyToCollection` =
  `updateItem` with the same three flags. Neither touches where a copy lies or an offer.
- **`countCollectionCopiesOutsideGoals`**: copies marked *In collection* whose stamp is in no
  goal's scope and answers no goal's position — paused goals included; null with no goal. Shown on
  the Goals screen as a count with a link to the copies in the collection.

## The board, the Goal filter and the goal mark (#3128)

One reading three ways: all three are `positionStatus` over the same copies filed by the same
rule (`readGoalsWhole` / `readGoalsForStamps`), so a figure and the list it opens agree **by
construction**. Do not compute a status anywhere else.

- **The board** — `getGoalBoard` (every goal, paused included; the positions, #3634, and the copies
  each read once for all, `loadPositionsOfScopes`):
  positions and the four figures (`boardCounts`). Drawn on each row of the Goals screen
  (`GoalBoardFigures`, `goals/goal-board-figures.tsx`) and as tiles on the goal's page; a figure links to the Stamps list with
  `goalListHref`, which sets area and year to `all` outright — the lists remember the last area
  and year, and a figure counted over the whole goal must open the whole goal.
- **The Goal filter** — `goal` and `goalStatus` in the address (`GOAL_PARAM`,
  `GOAL_STATUS_PARAM`, `readGoalFilter`), beside the rail's area and year and, like them, not part
  of a saved filter preset (#2535). **Not remembered** between lists. The control heads the area
  panel (`goals/goal-filter-control.tsx`, `ListFilterSidebar`'s `goalFilterCollectionId`) and is
  absent while the collection has no goal.
  - **Resolved inside each read, never by a route**: `collecting-goal-filter.ts` turns the filter
    into stamp ids — `withGoalStamps` in `shell/stamp-reads.ts` and `shell/issue-reads.ts`,
    `withGoalFilter` (first of `withDerivedFilters`) in `holdings/copy-list.ts` — so rows, counts,
    facets and select-all narrow identically. It loads
    `collecting-goal-reads.ts` **on demand** (`await import`): that module reads through
    `stamps.ts`, `pricing.ts` and `replacements.ts`, and a static import from the lists' modules
    would close the circle at module load.
  - **Stamps**: the positions. **Issues**: issues holding one, as a member or on a checklist of
    their own. **Copies**: the copies of the stamps that fill a kept position — the position and
    the variants under it whose copy answers it (`goalFilterCopyStampIds`) — a narrowing by the
    copy's stamp, so every other filter keeps working beside it (*In collection* gives the copies
    the goal reads). Completeness has no Goal filter: it **is** a goal's (§ *Completeness*).
  - A goal of another collection, or one deleted since the link was made, keeps **nothing**; it
    never falls back to every stamp. A paused goal still answers.
  - **`goalAlbum=none` keeps the positions in no album of the goal** (#3263; `GOAL_ALBUM_PARAM`,
    `GoalFilter.noAlbum`): `filterPositionsOf` drops, after the status, every position whose stamp
    is a counting member of a checklist held by an album **with that `goalId`**
    (`goalAlbumStampIds`, `album-goal.ts`). An album with no goal or on another goal does not
    count. The control shows its select (**Albums of the goal**) only while the choice is in force
    — it is reached from the goal page's Albums card, not picked from a bare list.
  - Known limit: the filter is an id list in `IN (…)`. A goal of tens of thousands of positions
    under *any* or *missing* is a large list; if that becomes slow, move the scope predicate into
    SQL rather than adding a cache.
- **The goal mark** — `GoalMark` (`goals/goal-mark.tsx`): Stamps rows, the issue tree, Copies rows and duplicate stacks, the
  stamp's and the copy's pages. `getGoalMarks` reads active goals only, per stamp at the **finest**
  position its copy answers; `goalMarkReading` gives the status, the serving copy (`servingCopy`:
  standing, then tier, then the oldest; every format together), the tier, what would be better and
  the certificate requirement at this value.
  - **One read for the rows on screen**: the component's loader gathers the stamps asked for
    within `GATHER_MS` into one `getGoalMarksAction` call. Never add a per-row read, and do not
    put the mark into the lists' own row reads — a list without goals must cost what it did.
  - Keyed under `["inventory", collectionId, "goal-marks", …]`, so whatever refreshes the Copies
    list refreshes the marks; the goals query's `dataUpdatedAt` is in the key, so an edited goal
    does too. With no active goal nothing is asked.
  - On a copy's row pass `itemId`: the chip is ringed when that copy is the one serving a goal.
  - New surfaces that list stamps or copies reuse `GoalMark` / `getGoalMarks`; they do not
    restate the reading.
  - **The browser extension** (#3131) draws goal rows in its *Find in Stamporama* window from what
    the search endpoint sends: `loadSearchStampGoals` (`collection-search-goals.ts`) over
    `getStampGoalSayings` (`goals/stamp-goal-sayings.ts` — the marks plus the certificate rule's
    values, batched for a page of stamps), worded by `stampGoalSections` (`goals/stamp-goal-words.ts`;
    both out of the phone's files since #3318). The extension holds no rule; see
    `extension.md`.
  - **A line that is not a copy yet** (#3130) — an auction lot line, a trade's receive line — is
    `GoalLineMark` (`goals/goal-line-mark.tsx`): the stamp's `GoalMark` while the line's condition
    is open, and once it is settled the **intake hint's rule** (`goalHint`, #3126) over the line as
    the incoming copy (`collecting-goal-line-rules.ts`: `goalLineAnswer`, `goalLineReadings`,
    `loudestLineReading`, `goalLineChipText`, `goalLineText`). One read per page
    (`collecting-goal-line-reads.ts`, through `getIntakeGoalHints`), under the inventory key like
    the marks. A line states no faults and offers no action; nothing a line says moves a figure.
  - **A copy on a purchase** (#3391; the owner, 2026-12-18) wears `GoalChangeMark`
    (`goals/goal-change-mark.tsx`) instead of the mark, through `InventoryItemRow`'s `goalMark`:
    *now → with this copy*. Both sides are `positionStatus` over `judgeCopy` — the mark's reading —
    without and with the copy (`goalChangeReadings`, `collecting-goal-change-rules.ts`), in the
    copy's format row; **now never counts the copy itself**, even once it is *In collection*. One
    read per purchase (`getPurchaseCopyGoals` in `collecting-goal-line-reads.ts`, through
    `getIntakeGoalHints`), under the inventory key. Only the purchase screen's `CopyRow`; Sort mode,
    the Copies list and the copy page keep the mark. A several-stamp copy or one with candidates in
    several trees keeps `GoalMark`.
  - **The agent API** (#3132) reads the same things and decides nothing: the two vocabularies,
    `goals` on `get_stamp` / `get_copy` / `list_holdings` (`getGoalMarks`), `list_goal_positions`
    (the Stamps list under the Goal filter, with `getGoalPositionMarks` — the mark of each position
    asked, paused goals included), `list_goal_to_certify` (`getGoalToCertifyList`: the work list's
    rows uncut, without pictures) and `match_goals` (`goalLineReadings` over `getIntakeGoalHints`).
    Since #3177 (the owner, 2026-12-13) it also **creates and edits** goals, presets and sets and
    orders them, through the editors' own domain calls — never deleting one; see `agent-api.md`,
    *The collecting goals, read* and *written*.
  - **The phone** (#3129) does exactly that: `phone-goals.ts` reads `getGoalMarks` and
    `getStampGoalSayings`, `goals/stamp-goal-words.ts` words them (`phone-goal-view.ts` the row chip), and the statuses' colours are
    `GOAL_STATUS_CHIP` here in the rules, shared with the desk's chip. See `phone.md`, *What the
    goals say*.

## The goal page's Albums card (#3263)

- **Where the goal is mounted**: `GoalAlbumsCard` (`goals/[goalId]/goal-albums-card.tsx`) under
  Scope and Standard — a row per album with that `goalId` (years order: `yearFrom` nulls first,
  `yearTo`, name), its years, language, entries, sheets, and the two signals. It reads; every
  figure links to the screen that owns it.
- **Every figure is that screen's own, by that screen's rule — never a second count**
  (`goal-albums.ts`): *waiting* and *outside* are `albumGathersChecklist` over the album's own
  years and kinds (`readGoalAlbumRows` in `album-goal.ts` — what `getAlbumGathering` gives the
  album's Entries tab); sheets are `albumPlanOverview(planAlbum(…))`; **Stamps of the goal in no
  album** is `goalFilterPositions` with `noAlbum`, deduplicated by stamp — the list its link opens.
  `tests/integration/goal-albums.test.ts` pins each against its screen's read.
- **Two reads, because they cost differently.** `getGoalAlbums` takes a fixed number of queries
  whatever the number of albums (the goal's checklists are loaded once and filtered per album in
  memory) — **never add a query per album there**. `getGoalAlbumSheets` plans each album: a live
  sheet is a derivation and exists nowhere else (ADR-0045 §3), so it is asked apart and the card
  draws *…* until it answers.
- **Keyed under `collectingGoalsKey`** with `staleTime: 0`: a goal's save re-reads it, and an album
  changes on other screens, so coming back reads again.
- **+ New album for this goal** is a link to the Albums screen with `?newAlbumGoal=<id>`
  (`NEW_ALBUM_GOAL_PARAM`): the page checks the id is one of the collection's goals, the panel
  opens *New album* with it chosen and drops the parameter from the address. Hidden for a goal with
  no line of its own (`albumAreaForGoal` would refuse it). The gap line is hidden at zero and for a
  goal with no album, which says so instead.

## Completeness (#3146)

- **Completeness exists only for collecting goals** (the owner, 2026-12-13: "Kompletność powinna
  być tylko dla Goals i ewentualnie lini z niej"): the `/completeness` screen and
  `get_completeness_report` count **a goal, or one of its own lines** (not an *except* line); an
  area no goal covers has no completeness. #2266's area report — area and year rail, condition and
  disposition chips, the specialised switch — is gone.
- **One reading**: `readGoalCompleteness` (`collecting-goal-reads.ts`) is `readGoalsWhole` for the
  goal, narrowed to the line by `lineHolds` over the positions' scope stamps; the sums are
  `goalCompleteness` (`completeness-screen-rules.ts`) — a position **held** when it reads anything
  but *missing*, counted once in the summary and on every checklist naming it. The figures are
  the board's by construction; do not count a goal's completeness any other way.
- **The goal page's *By scope line*** (#3259) is `getGoalLineBoard`: the same line reading for every
  own line over one read of the goal, so each row equals the Completeness screen for that line. Shown
  for two or more own lines; *By format* for two or more format rows. A line's figures are not links
  (a line has no list filter); its name opens Completeness for the line.
- The Overview's *Collecting goals* tile (#3156) reads the same figures from `getGoalBoard`
  (held = positions − *missing*), worst-covered first; see `docs/agents/overview.md`.
- `completeness-screen.ts` adds the checklists' names and issues and the missing stamps of one
  checklist by catalogue number (loaded when a row is opened). A checklist spanning issues is a
  row too, with no issue. The address carries `goal` (the lists' `GOAL_PARAM`) and `line`; with
  neither, the first goal, whole. Null from the reads for a goal or line not the collection's.
- Scope lines carry their `id` (`GoalScopeLine.id`); the agent vocabulary publishes it as
  `lineId` on each `scope` entry, which is what `line` takes.

## Goals on the side facets (#3169)

- **Pure rules**: `collecting-goal-facet-rules.ts` — `speakingGoals` (the goal chosen in the Goal
  filter, paused or not, else every active goal), `areaGoalMarks` (from the lines and the tree
  only: *full* = the area and everything under it wholly in one goal for every year; *part* =
  anything less, parents of a goal's area included; an `own` reading beside the `subtree` one for
  the *this area only* scope), `goalAreaIdsToShow`, `countGoalMark` / `goalYearsToShow` for years.
- **Year marks are counted, not derived**: the Stamps, Issues and Copies year facets carry
  `goalCount`, the rows of the year inside a speaking goal's scope — `speakingGoalScopes` and the
  scope written as a `where` (`collecting-goal-facet-where.ts`: `stampInGoalScopeWhere`,
  `issueInGoalScopeWhere` — an issue by its own area and year), the Copies list by `stampInScope` in
  memory. Absent while no goal speaks, and then nothing is drawn or narrowed. Do not derive a
  year's mark from the lines: an every-year line would light every year.
- **Client**: `useGoalFacets` / `GoalFacetMarkIcon` / `GoalsOnlyToggle`
  (`goals/goal-facet-marks.tsx`), wired in `ListFilterSidebar` — `goalFilterCollectionId` brings
  them with the Goal filter, `goalMarksCollectionId` alone on the pickers (area marks only; their
  year facets are counted in the browser). *Only areas and years in goals* is a per-browser flag
  (`stamporama:facets-goals-only`) that narrows what the facets **draw**, never the list, and never
  hides a selected area or year. With marks drawn the counts take one width so the marks align (the
  owner, 2026-12-13).

## Formats as a second axis (#3173)

- **A goal is *Any format* (`formats` null, `byFormat` false) or a list of format rows**; each row
  is a position of its own per stamp, filled by any of its formats (`CollectingGoalFormatRow`,
  `CollectingGoalFormat`; the single is `formatId` null). A format is in one row at most (the
  migration's `NULLS NOT DISTINCT` index; `normalizeFormatRows`), a piece format never, and a format
  a goal collects cannot be deleted (`isFormatInUse`). Row ids survive an edit when handed back, so
  a link narrowed to a row (`goalFormat`, `GOAL_FORMAT_PARAM`) stays good.
- **A position is a stamp in a row**: `positionKey(stampId, rowId)`; `rowId` null under *Any
  format*. `formatRowOf(formats, formatId)` is the row a copy fills — `undefined` when the goal does
  not collect that format, which is how a block in a goal of singles and pairs is left out.
  `formatRowsFor(scope, stamp)` is the rows applying to a stamp: the union of its lines' choices
  (`lineFormatRows`; *as the goal* is every row).
- **Compare only within a row** (`sameFormatClass`): `compareCopies`, `bestCopy`, the replacement
  pairs and the duplicate stacks' best are per row; under *Any format* still per format, as before.
- **Every read is per row**: `readGoalsForStamps().positions` maps a position to one reading per
  row and `.outside` keeps the copies in no applying row; the board carries `stamps` and `rows`;
  `goalFilterPositions` / `goalFilterCopyWhere` narrow to a row; the marks carry `rowId`,
  `rowName`, `rowShortName`, `rowFormatIds`, and `otherFormats` per stamp (the copy row's grey *Not
  this goal's format*); `goalMarkRowSuffix` names rows on a chip (*Missing: pair*) only when the
  rows read differently. Completeness takes a row (`format` in the address; every row when absent).
- **The certificate threshold of any format is the single's value** (the owner, 2026-12-13).
- **Agent API**: the vocabulary's `formats` rows (`name` is the formats joined with " or ", the
  single spelled `(single)`), `list_goal_positions` and `get_completeness_report` take `format`
  (`resolveGoalRow`: required for a goal with two rows or more, refused on *Any format*).
