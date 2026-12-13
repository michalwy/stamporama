# ADR-0087: Collecting Goals — What Is Collected, and to What Standard, Is a Rule Read Live

## Status

Accepted; the model, the rules and the storage are implemented in #3124. The owner's decisions of
2026-12-13 are recorded in #3123 (rules 1 to 12 there) and are the source of every numbered section
below; the points this ADR settles beyond them are marked *(this ADR)*. The screens are the later
issues of the milestone *Collecting goals* (#3125 to #3132); retiring the want list is #3133 and is
**not** decided here — it was decided afterwards and is [ADR-0088](0088-wants-retired.md).

It **amends** [ADR-0032](0032-want-list.md) §2, §5, §6 and §9, and with §2 the rule #562 stated for
the intake step (*held copies are listed, never ranked*) — see §10. It sits on
[ADR-0031](0031-checklists.md) (a checklist's membership is required-ness; §11, the two kinds),
[ADR-0010](0010-stamp-subtype-variant-classification.md) §3 (a variant is another way of holding its parent), #661 (a
copy of a variant fills the checklist position above it) and [ADR-0070](0070-replacement-pairs.md) (the
replacement pair, which is unchanged).

## Context

The app records what is held and, as want rows, what is looked for. It could not say **what the
collector collects and to what standard**, so every judgement about a copy passing through his
hands was his alone: the intake step lists what is held and says nothing about whether the copy on
the scanner is the better one, and ADR-0032 §2 forbids the app from having an opinion — conditions
are a user-defined dictionary whose order is display order, and `U` against `MNG` is no scale.

Want rows did not fill the gap. A want is one stored row per stamp: it has to be created, reviewed
at every delivery and kept in step with Colnect, and the owner hardly uses them because of that
weight. Completeness can generate them (ADR-0032 §6), which only moves the weight.

What was missing is a **rule**: a named scope, the collector's own order of conditions, and a
certificate requirement that starts at a value. From the rule and the copies held, everything else
— what is missing, what is held below the standard, what lacks its certificate, which incoming copy
is worth swapping in — can be worked out when it is asked, with nothing created per stamp and
nothing to close.

## Decisions

### 1. A goal is a rule, and everything it says is derived

A **collecting goal** (nav label *Goals*) is a name over: scope lines (§4), the kinds of checklists
it counts (§5), a condition priority preset or none (§2), and a certificate ladder (§6). That is
all that is stored (`CollectingGoal`, `CollectingGoalScope`, `CollectingGoalCertStep`).

**A goal writes nothing but itself.** It creates no want, assigns no copy, stores no status and
closes nothing. What it says of a stamp or a copy is computed on read from the goal as it stands,
the checklists as they stand and the copies as they are held. Three things follow, and they are why
the shape was chosen:

- **An edit applies at once** — to a preset, a ladder, a line, a checklist's membership or kind, a
  price — and there is nothing to bring up to date. Open replacement pairs are records of a decision
  already taken and are never touched.
- **A stamp in two goals is served by one shared copy.** Membership is derived, so there is no
  "which goal owns this copy" to ask, and deleting a goal changes no copy.
- **Until a goal is defined, nothing in the app changes**: every read starts by loading the goals,
  and with none it stops there.

A goal can be **paused**: it keeps everything and says nothing, on every screen but its own.

Rejected: materialising *missing* as want rows (tens of thousands of rows to keep true); assigning
copies to a goal; presets hung on areas and inherited down the tree (the owner's first idea of the
same night, superseded by goals — one area collected two ways is inexpressible there).

### 2. Condition priorities are the collector's own ranking, kept as a preset

A **condition priority preset** (`ConditionPreset`, `ConditionPresetEntry`) is a named, reusable
order of the collection's conditions, as **tiers**. `rank` is the tier — 0 the highest — and
**entries of equal rank are of equal standing**: MH and MNG may share a tier, and a copy of the
same tier gives no reason to replace. A condition appears at most once on a preset.

A condition **not on the list is not comparable** — it is not the lowest tier, it has none. A
price-only condition (#2374) can never be on one: no copy can be in it. Conditions only — a
certificate is not part of a tier (§6).

The rules are pure, in `condition-preset-rules.ts`: the tier of a condition, the comparison of two
(*higher*, *same*, *lower*, *not comparable*), and what an editor may hand in. They read the stored
ranks as *distinct values in ascending order*, so a rank emptied by a deleted condition needs no
renumbering.

### 3. A preset has a *good enough* line, by default after the last tier

On or above the line: *held, not looking*. Below it: *held, looking for better*. With the default,
every condition on the list is good enough and a better copy is only proposed when one turns up at
intake. Stored as `goodEnoughRank` — the rank of the last tier that is good enough — with **null
for the default**, so *every listed condition is good enough* has one spelling and keeps meaning
that when a tier is added below. The line cannot sit above the first tier *(this ADR)*: a preset
whose every condition is not good enough says nothing a shorter list would not.

### 4. Scope is lines, and *except* lines always win

A **scope line** is an area with its sub-areas and an optional span of years, both ends included,
either end open. One area may carry several lines. A line marked ***except*** removes its range
from the goal whatever the other lines say; the order of the lines means nothing.

**A stamp belongs to a line** when **any** of its area links lies in the line's area subtree and its
**own issued year** falls in the span. It is the predicate the Copies and Stamps list filters use
(`list-area-year-filter.ts`, `areaSubtreeIds`) and is deliberately not a second one: a goal's stamps
are an ordinary filtered list. A stamp with no year is outside every span and matches only a line
that names no years. The rules are pure, in `collecting-goal-scope-rules.ts`.

A goal with no lines is storable and covers nothing *(this ADR)* — the editor may save a goal being
drafted.

### 5. Positions come from checklists; there is no variant depth

**A position of a goal is a stamp named on a checklist the goal counts, inside its scope** — and a
copy fills it **exactly as Completeness counts a copy** (#661): each counted checklist is asked with
its whole counting membership (`COUNTING_CHECKLIST_MEMBER`, ADR-0080), and the copy fills the
nearest stamp along its variant chain that the checklist names (`satisfiedMember`).

- **Which checklists count is stored on the goal**: `standard`, `specialised` or both; `standard`
  alone by default; at least one. **A scope line may state its own**, and the kinds of several lines
  a stamp is inside **add up**. An *except* line has no choice of its own — it removes a stamp
  whole. Being stored, the choice **never reads the per-browser *Show specialised checklists*
  switch** (ADR-0031 §11): a goal that changed with the browser would call the same stamp missing
  on the desk and fine on the phone.
- **There is no separate variant depth.** *Every variant separately* is a specialised checklist
  naming every variant; a standard one naming `226` is filled by any variant of it. With both kinds
  counted, a `226y` copy answers two positions — itself and the `226` above it — and the **finest**
  is the one nearest its own stamp.
- **The same stamp on several counted checklists is one position.** It is held when a copy answers
  it through any of them.
- **A stamp in scope that no counted checklist names** — itself or a stamp it is a variant of —
  **has no position**: it is not *missing* (ADR-0031 §3, membership is required-ness).
- *(this ADR)* **The scope is asked of the position's stamp, not of the copy's.** A checklist is
  first asked which member the copy fills, and only then is the goal asked whether that checklist
  counts for that member. So a variant that is itself outside the goal's years still fills the
  in-scope stamp above it where the checklist names only that stamp — and where a counted
  checklist names the out-of-scope variant too, the copy fills the variant *there*, as Completeness
  shows it, and does not fill the stamp above through that checklist.

The rules are pure, in `collecting-goal-position-rules.ts`.

### 6. Certificates are a ladder by value, apart from the condition list

A goal's **certificate ladder** is rows of *from this value, this certificate status*
(`CollectingGoalCertStep`); rows sharing a value are one step and mean **any** of their statuses.

- A status from the step reached **or a higher step** meets the requirement.
- A status that is on no step meets none; neither does no certificate.
- Below the lowest threshold nothing is required.
- **The order of the steps is the order of their values.** Nothing is read from the order of the
  certificate statuses, exactly as nothing is read from the conditions'.
- *(this ADR)* A threshold is an amount of zero or more, compared as *at or above*; a status may sit
  on several steps.

**The value compared with a threshold** is the catalogue value of the copy's stamp **in the copy's
own condition, without a certificate, as a single**, on the latest edition of the primary catalogue
of the stamp's area, in the collection's base currency. *Without a certificate* is what keeps the
requirement from depending on whether the copy has one; *in the copy's condition* is what makes an
MNH copy at 800 require a certificate while a used one of the same stamp at 20 does not. Value
modifiers, the format and a copy's fault discount do not move it.

It is **not a second implementation**: `getGoalThresholdValues` reads it through
`getBulkQuickCatalogPriceContext`, the bulk shape of the reader behind the *Set condition* step's
catalogue value field (#593), so the figure a threshold is compared with is the figure that field
shows.

*Amended 2026-12-13 (the owner, #3207):* where the latest edition records nothing for the stamp in
that condition, the newest older edition that records anything answers — the rule copy valuation
reads a copy's figure by (`pickCatalogCellFor`) — and the value is shown as that edition's. A new
edition added before its figures are typed in no longer leaves every requirement *not checked*.

**No value reads *requirement not checked*, never zero** — no primary catalogue, nothing recorded
in that condition, a mark saying the catalogue gives no price (#1615), or no rate to the base
currency. **An umbrella with no price of its own** in the condition takes the **lowest of its
variants' values** in that condition, each read the same way — as an unsettled copy under an
umbrella takes the lowest of the main type and its variants (#2873). *(Amended 2026-12-13, the
owner, #3145: this ADR first read such an umbrella as *not checked*, and a goal's ladder then never
spoke about stamps whose variants are priced.)* Only variant edges are walked (ADR-0010 §3); with no
variant priced either, the umbrella is *not checked*.

Rejected: certificates inside the condition list as *condition + certificate* pairs (the list grows
to conditions × statuses, and cheap stamps are forever below the first entry).

### 7. A copy is judged on two readings, and ranked by the tier first

1. **The tier** of its condition on the goal's preset (§2).
2. **The certificate requirement** at the copy's value (§6).

**Two copies are ranked by the tier first; within one tier, a copy that meets the requirement beats
one that does not.** A copy in a finer condition that lacks the certificate its value calls for
therefore ranks **above** a worse copy — it is the copy to keep and to have certified, and it goes on
*To certify*. *(Amended 2026-12-13, the owner, #3145. This section first put the certificate step
before the tier, as rule 2 of #3123 reads to the letter — "always loses to a copy that meets the
requirement" — which ranked a finer copy lacking its certificate below a worse one needing none.)*
The tier first, for every pair, is also what keeps the order transitive: a rule ranking the finer
copy above a worse one *needing none* but below a worse one *certified* would go round in a circle
(finer › worse-needing-none › worse-certified-at-a-lower-tier › finer). A copy without the required
certificate **still counts** — the stamp is not missing — and reads as its own status, because the
remedy is often expertising the copy held rather than replacing it.

**A copy marked *keep this one* ranks above every copy that is not** (amended with the above): with
the tier first, any other place for a kept copy — which reads *fine* whatever its tier — would make
the order circular. Between kept copies the tier decides, one off the list (no tier) last.

A position reads, from the best copy held for it: ***missing***, ***without the required
certificate***, ***below the line*** or ***fine***.

Settled here *(this ADR)*, as the readings the rules need:

- **A copy whose condition is off the preset's list does not fill the position** — the goal says
  nothing about that condition — so with only such copies the position reads *missing*, and the
  copies are returned alongside so a screen can say *not on this goal's list* rather than show
  nothing.
- **A goal with no preset** is *collected, no condition preference*: every condition counts, there
  is no tier and no line, and only the certificate step can part two copies.
- ***Not checked* is never held against a copy**: a copy with no value stands in the group that
  meets the requirement, with the fact stated.
- **Copies of different formats are not compared** — a block is neither a better nor a worse single
  — and neither is a copy with a candidate set (#1651), which is counted as Completeness counts it
  and never ranked. **A position's status reads the copies of every format together**: a stamp held
  as a block is held.
- A **stronger certificate at the same tier** is of equal standing: a remark for a screen, not a
  reason to replace. Faults do not move a tier.
- **Taking a suggested replacement does not touch the replaced copy's sale offers** (the owner,
  2026-12-13, #3145, confirming what #3127 built): recording the pair and the copies' dispositions is
  all it writes.

The rules are pure, in `collecting-goal-judging-rules.ts`.

### 8. Which copies are *held in the collection*

The copies a goal reads are **counted copies only** — `heldCopiesWhere`'s exclusions: no piece, none
sold, traded away or disposed of, none whose candidates span several variant trees — marked ***In
collection***, **delivered or being sorted with *to collection* chosen**, and **not already the old
side of an open replacement pair**. A copy on its way is not among them: the *You hold* line lists
it, and it is judged when it arrives. Moot pairs are closed before the read
(`closeMootReplacements`, `replacements.ts`'s convention), so a pair whose new copy has left does
not keep the old one out.

### 9. *Keep this one* is a marker on the copy

`Item.keepThisOne` is the collector's own word that this copy stays, **the only exception to a
goal's rules**: a marked copy reads *fine*, gets no replacement proposal and no *To certify* entry,
**in every goal**. It is on the copy and not on a goal because it says something about the piece of
paper. *(this ADR)* It also makes a copy whose condition is off the list count: the collector has
said the position is filled.

It replaces the want as the place an exception lived: a closed want forgot its exception, a marker
does not.

### 10. What this amends

- **ADR-0032 §2 and #562 — *conditions are listed, never ranked*.** A ranking now exists, **but only
  where the collector stated one** — a preset — **and only inside a goal that names it**. A tier is
  a fact about a condition *on one preset*, never about the condition. **Nothing may be derived from
  `StampCondition.sortOrder` or from the order of certificate statuses**, and **no global *best
  first* order of copies is built from presets**: the same condition is higher on one preset and
  lower on another. Everything outside a goal — the want's acceptance sets, the *You hold* line,
  every list — stays as §2 has it.
- **ADR-0032 §9 — *a profile is seeded, never referenced*.** A goal **references** its preset. The
  reason §9 seeds does not apply: a seeded want is a stored record that a later edit would silently
  rewrite, while everything that follows from a preset is derived and nothing is written from it.
  The cost is the in-use rule: **a preset a goal names cannot be deleted**, paused goals included.
- **ADR-0032 §6 — *completeness is a generator, not a source*.** A goal **is** a live source, by
  design. The want list stays a list of explicit rows; **goals never read or write wants**, and
  nothing new is built on wants (the owner, 2026-12-13: separate now, remove at the end — #3133).
- **ADR-0032 §5 — *no price on a want*.** A certificate threshold is an amount the collector types —
  but once, as one rule on a goal, not a number on each of thousands of rows that goes stale.
- **#3017 — the certificate folded under *More details*.** The certificate field is shown outright
  when the stamp's value reaches a goal's threshold; that is #3126's to build.

### 11. Storage

One additive migration (`20261213120000_collecting_goals`): five tables and one column, nothing
backfilled, nothing dropped.

- Every table is scoped by `collectionId`, its own or its parent row's, in every read and write,
  and goes with its collection.
- Deleting an **area** takes its scope lines, a **condition** its preset entries, a **certificate
  status** its ladder rows (`ON DELETE CASCADE`). A goal left with no lines covers nothing; a
  ladder step left with no status is gone.
- `collecting_goal.presetId` is `ON DELETE NO ACTION`, not `RESTRICT`: a preset in use is refused,
  while deleting the whole collection — one statement cascading to both — still works (the reason
  every reference to a `ScanningProfile` is declared the same way; `admin.md`, deleting a
  collection).
- What Prisma's schema cannot say is in the migration as `CHECK`s: a rank and a threshold are not
  negative, a line's span is the right way round, a goal counts at least one kind of checklist, a
  line's own choice is both flags or neither, and an *except* line has none.
- A preset entry counts as a record a condition is used by (`conditionRecordUses`), so a condition
  on a preset cannot be made a price column only (#2374).

### Amendment (2026-12-13, #3146): completeness is a goal's

**The Completeness screen and `get_completeness_report` count only a collecting goal, or one of its
lines**, by the goal's own reading (the board's); an area that no goal covers has no completeness
(the owner: "Kompletność powinna być tylko dla Goals i ewentualnie lini z niej. Dla obszarów bez
Goals nie ma potrzeby kompletności."). #2266's report over any area and years, counting copies by
conditions and disposition chips chosen on the screen, is removed. Per-checklist completeness
elsewhere — the issue rows, the issue page's card, a purchase's or lot's set figures — is not that
report and is unchanged.

### Amendment (2026-12-13, #3156): the Overview's coverage is per goal

**The Overview's *Coverage by area* tile is replaced by a *Collecting goals* tile** — each goal's
positions held of all its positions, the board's figures, worst-covered first — on the owner's
"Tak" when asked whether that tile should move to goals as well. Its per-area checklist roll-up is
removed.

### Amendment (2026-12-13, #3171): certificate requirement sets, shared by reference

**A goal's certificate ladder (§6) may come from a named set** (`CertificatePreset`,
`CertificatePresetStep`), defined once in Settings → Intake → *Certificate requirements*, because
most goals ask for the same certificates (the owner: "w większości przypadków będą takie same").
**A set is shared by reference**, like a condition priority preset (§2): editing it changes what
every goal that names it reads, at once, and a set a goal names cannot be deleted (`NO ACTION`)
— the owner's choice on a decision card, "Tak, zestaw wspólny", over copying a set's rows into each
goal. A goal names a set (`certPresetId`), or keeps **its own rows**, possibly none; **never both**:
with a set its own rows are emptied on save, and every read resolves one ladder in one function
(`goalLadderRows`). The migration is additive — existing goals keep their own rows and read exactly
as before; nothing is converted (the owner approved the mockup saying so, 2026-12-13).

### Amendment (2026-12-13, #3173): formats are a second axis

**A goal may collect each stamp in one or more formats** — *the whole of Poland in pairs*, *in
singles* (the owner: "To powinna być dodatkowa oś"). Formats were ignored by goals until then: any
copy of any format filled a stamp's one position. The owner's decisions, one card each:

- **A goal lists format rows, and each row is a position of its own per stamp** ("Pozycje z
  formatami równoważnymi"). A row may hold several **equivalent** formats — *Horizontal pair or
  Vertical pair*, *Single or Margin copy* — any of which fills it. A format is in one row of a goal
  at most (a `NULLS NOT DISTINCT` unique index, the single included). The default, ***Any format***
  (`byFormat` false), is the behaviour before this amendment, so every existing goal reads exactly
  as it did. A copy fills a row only when its format is in the row: a block fills no pair or single
  row unless a row names it. A piece format (`pieceKind`, ADR-0076) is never offered — a cover
  counts towards no stamp — and a format a goal collects cannot be deleted.
- **A scope line may state its own rows**, defaulting to *as the goal*, as with checklist kinds
  ("Tak, jak checklisty"): a line ticks which of the goal's rows apply to it, the rows of several
  lines a stamp is inside **add up**, and an *except* line still removes the stamp whole.
- **The certificate threshold of a pair or a block is the single's value**, as before ("Wartość
  singla, jak dziś").

A position is therefore a stamp **in a row** (`stampId`, `rowId`; `rowId` null under *Any
format*). Inside a row, copies are compared across its formats by §7's reading; across rows,
never. Under *Any format* copies still compare within one format only. A copy held in a format no
row there collects belongs to no goal (the *outside goals* count), and its stamp's row says so in
grey (*Not this goal's format*). Every read counts positions: the board's figures, the Goal filter
(which gains a format row choice for a goal with two rows or more), the goal page's *By format*,
Completeness (a format choice beside the goal and line), and the agent API's `formats` and
`format` parameters. The migration is additive (`20261213180000_goal_formats`).

## Consequences

- The reads are **batched over the stamps asked for and never a query per stamp**
  (`collecting-goal-reads.ts`): the goals, the area tree, the variant chains, the memberships along
  them, the stamps' areas and years, the copies, the catalogue values. A whole goal is read from the
  copies — bounded by what the collector holds — rather than from its positions, which may be tens
  of thousands and nearly all simply missing.
- A goal's figures can differ from one checklist's card on the issue page in one case, and
  by design: the same stamp on two counted checklists is one position, held when a copy answers it
  through either.
- The standard a goal applies is only as good as the checklists and the prices: a stamp on no
  counted checklist is never missing, and a stamp with no price is never asked for a certificate.
  Both are stated on screen rather than guessed at.
- Wants and goals coexist until #3133. Nothing reads both.

## Still open

- **Retiring the want list** (#3133) needs the owner's decisions on three guardrails, recorded
  there: the destructive migration, the tests of the feature, and the Colnect Wish list sync.
- A ladder step limited to some conditions (*a certificate only for mint with gum*) is left out:
  the value being read in the copy's own condition covers the common case.
- Themes that are not areas — a checklist spanning issues, a tag — are not scope lines yet.
