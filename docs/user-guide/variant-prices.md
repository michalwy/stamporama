# Variant prices

A stamp whose specific variant you have not identified is valued at the **lowest** catalog
price among its variants, and — when you list it — offered under that same variant. That
answer is only as good as the prices behind it: a tree with three of eight variants priced
answers a question about three variants while looking like an answer about the stamp.

The **variant price grid** is where those prices are filled in — a whole tree in one pass,
laid out the way a printed catalogue lays it out. An [AI assistant](agent-api.md) with a
read-and-write token can fill and clear the same cells for you, from a catalogue page in front of it.

## The grid

Rows are the stamp tree, indented exactly as the Issues list draws it. Columns are your
conditions, each headed by its coloured condition chip. Cells are the prices. A single line
above the grid reminds you that each cell is saved as you leave it; the **ⓘ** beside it holds
the typing rules below in short.

Above the grid you choose three things once, for the whole grid:

| Control | What it fixes |
| --- | --- |
| **Catalog edition** | which catalogue and which year — and with it the currency |
| **Certificate** | *None* by default, which is what a printed catalogue quotes |
| **Format tabs** | *Single*, or one of your formats (pair, block of four…) — a format of kind *On cover* or *On piece* is not one: a cover's value is its valuation method's |

Typing:

- The **first cell takes the cursor** as soon as the grid appears, so you can start typing
  without reaching for the mouse.
- **Tab** moves down a condition column, and on to the top of the next column at the end of
  one — the way a column of variants is filled in from a catalogue that lists them down the
  page, and the same movement the stamp editor's price grid uses. **Shift+Tab** goes back.
  Off the **last** cell it lands on **Done**, so a whole grid can be typed through without
  focus ever leaving the dialog.
- **Enter** saves the cell and closes the grid. It is the way out of a grid you opened to
  fill one gap. If the figure is refused, the grid stays open with the message on the cell.
- There is **no Save**. Each figure is written when you leave the cell — **Done** only
  closes the grid, exactly as Enter on a cell does.
- **Clearing a cell removes the price.** An empty cell records nothing — it is not a zero.
- **Type `-` or `?` where the catalogue gives no price** — see below.

### When the catalogue gives no price

A catalogue often lists a stamp and still prints no price for it: **—** where the stamp does not
exist in that condition, and **?** where its price cannot be determined, usually for a great rarity.
Type the same thing into the cell:

| You type | The cell shows | It means |
| --- | --- | --- |
| `-` | — | **does not exist** in this condition |
| `?` | ? | **not determinable** — no price can be stated |

Both are shown muted, and both are different from an empty cell, which still means *not entered
yet*. Clearing the cell takes it back to empty; typing a figure over it replaces it, and `-` or `?`
over a figure replaces the figure, as any edit does.

Neither counts as a missing price, because there is nothing to enter:

- the **worklist** below, unpriced counts, *unpriced* filters and *no value* marks leave them out,
  and a listing is not held up by a variant that is marked;
- an **umbrella** is worth the lowest of the variants that **have** a price — a marked variant does
  not stand in its way. An umbrella none of whose variants has a price and every one of which is
  marked takes their state with a `≈`: **—** when all of them do not exist, otherwise **?**;
- a **copy** whose price is marked says so where its value would be — *does not exist* or *not
  determinable* — in the Copies list, on the copy's page, in offers and in auction lots, instead of
  showing an empty value. A total leaves such copies out and says how many: *2 copies with no
  catalogue price*.

On a format tab, an empty cell whose single is marked shows the same mark, greyed: a block of a
stamp that does not exist does not exist either.

The same `-` and `?` work wherever a single catalogue value is typed — the **Set catalog value**
dialog, a card-scan tile's catalogue value, the offer's catalogue values, an issue run, and the
stamp's own **Prices** tab.

On a format tab, a greyed, dashed cell shows what that format would be worth from the
single's price and this issue's multiplier. Nothing is stored until you type over it;
clearing it again goes back to the derived figure.

A stamp's prices on cover and on piece — Michel's ⊠ EF, MeF, MiF and *Bfst*, Fischer's ⊠ or FP, FW,
FM — are **columns**, conditions you mark [*Price column only*](collections.md#price-column-only-conditions):
type the catalogue's row straight across, and fill a whole column from another with **Fill from another
condition** below. Which column each valuation method reads is chosen under **Settings → Valuation
methods**; see [Prices on cover and on piece](inventory.md#prices-on-cover-and-on-piece).

### Filling a certificate from None

When the **Certificate** you have chosen carries a percentage (set on the status in
[Settings → Conditions](collections.md#certificate-statuses), and shown beside its name in the
select), a **Fill from None at 120%** button appears next to the select. One press fills every
**empty** cell on screen — this edition, this format tab, every row you can type in — with the
same stamp and condition's **None** price at that percentage, and saves each one as typing it
would.

- A cell **already priced** for that certificate stays as it is — and so does one marked `—` or `?`.
- A cell whose **None** price is empty stays empty.
- A cell whose **None** price is marked `—` or `?` gets the same mark: a stamp with or without a
  certificate is the same stamp, so if it does not exist, or cannot be priced, neither can the
  certified one.
- Locked **umbrella** rows are skipped, as Tab skips them.
- Results are rounded to two decimal places, and they are ordinary prices: changing the None
  price afterwards does not change them.

It fills one certificate at a time — choose the next one in the select and press again.

### Filling one condition from another

Catalogues often price a set's stamps one by one in one condition only — say **MNH** — and give
just the whole set's price in another — **MH**. Each stamp's MH price is then its MNH price times
*set MH ÷ set MNH*. **Fill from another condition**, beside the Certificate select, does that sum
for you. Choose:

- **From** — the condition whose prices you have (MNH), and **To** — the one to fill (MH).
- **Factor from** — either **Set prices**: type the whole set's price in each condition and the
  grid shows the factor they give, or **Factor**: type it yourself, as a number (`0.333`) or a
  percentage (`33.3%`).

Example: a set costs **30** in MNH and **10** in MH, so the factor is **×0.333** — every MH price is
a third of the MNH one. A stamp at MNH 4.50 gets MH 1.50.

The button then says what it is about to do — *Fill 12 empty MH cells from MNH ×0.333* — and one
press fills them, on this edition, certificate and format tab, saving each one as typing it would.

- A cell **already priced** in the target condition stays as it is, so a price copied from the
  catalogue is never replaced — and so does one marked `—` or `?`.
- A cell whose **source** condition has no price stays empty, and so does one whose source is marked
  `—` or `?`: a stamp that does not exist in one condition says nothing about its price in another.
- Locked **umbrella** rows are skipped, as Tab skips them.
- Results are rounded to two decimal places, and they are ordinary prices: changing a source
  price afterwards does not change them. The set prices are only used to work the factor out and
  are not stored.
- A factor of zero or less, or a set price of zero, is refused and nothing is filled.

It needs at least two condition columns, so a grid narrowed to one copy does not offer it.

### Umbrella rows

A row marked *umbrella* has variants of its own, so its value **is** the lowest of theirs.
Its cells are read-only and show that figure with a `≈` — computed, not recorded — taken
over the edition you have chosen above the grid. Tab skips them.

You may still price an umbrella directly, and such a price overrides the rolled-up one. Use
the padlock on the row to turn its cells back into inputs; the cell then prints the recorded
figure plainly, with no `≈`. Locking the row again changes nothing that is stored — it just
puts the rolled-up figure back on screen.

### An umbrella that is also the main type

An umbrella whose stamp has **Can also be the main type** ticked (see
[Inventory](inventory.md#an-umbrella-that-is-also-the-main-type)) is a stamp of its own, so its row,
labelled **main type**, takes its prices like any other row: they are the **main type's** prices.
Beneath it sits a row named **unsettled**, the price of a copy not yet settled between the main type and its variants —
a catalogue such as Michel prints a lower figure for a variant it cannot determine. Leave it empty
and such a copy is worth the cheapest of the main type and its variants.

### When a priced stamp gets its first variant

A set is often entered from a general catalogue first, its stamps priced, and the variants
added later from a specialised one. The stamp then becomes an umbrella while still carrying
the prices entered earlier — and those would override the value rolled up from its new
variants. So the app asks, the moment a stamp with prices of its own gets its first variant:

- **Keep prices** leaves them as the umbrella's recorded price, overriding the rollup.
- **Clear prices** removes all of them — every edition, condition, certificate and format — so
  its value becomes the lowest of its variants'.
- **Cancel** adds no variant; the dialog you were in stays open as you left it.

The question says how many prices the stamp has and in which catalogue editions. It comes from
every way a stamp gets a variant: *Add child stamp*, *Add variant range…*, the variant tree,
*Reassign to another parent…*, and editing a child so that its subtype makes it a variant. One operation
asks once, however many variants it adds; a variant tree that gives several priced stamps their
first variants asks once for all of them. A stamp that is already an umbrella, or has no prices,
is not asked about. An assistant adding variants through the agent API is not asked either: the
prices stay, and its answer says so.

## Where to open it

- **An issue** — its `⋮` menu on the Issues list → **Price variants…**, beside the format
  multipliers. The whole issue's tree, in one grid.
- **A stamp** — the **Price variants** button on the worklist below, on an offer's *Items*
  card, or on a listing blocker naming an unpriced variant. Opening it over any stamp of a
  tree shows the **whole tree**, since that is what the value is read from.
- **A card-scan tile** — identifying a tile as a stamp that has variants of its own shows a
  price field per variant in the dialog itself, and **Full grid…** in that section's heading opens
  this grid. See
  [Pricing an umbrella's variants](purchases.md#pricing-an-umbrellas-variants-while-identifying).

Opened **from an offer** — the *Items* card or a listing blocker — or **from a card-scan
tile**, the grid is narrowed to the copy in hand: its condition alone, at its certificate and its
format. Those two
controls are gone, and chips next to the stamp's name show what it is scoped to — the
condition in its colour, the certificate (*No cert.* when none) and the format; the catalog edition
is still yours to choose. It is one cell per row, because that is the one cell the listing is
blocked on.

It is narrowed in **rows** too: you get the stamp being listed and the variants under it,
not everything hanging off the top of its tree. Listing `Mi·NL 175E` shows `175E`, `175Ea`
and `175Eb` — not `175`, `175A`, `175C` and `175D` beside them. Those are perfectly good
stamps; they are simply not what this listing is waiting on. The rest of the tree's prices
are filled in from the Issues list or from the worklist below, where the whole grid is
drawn.

## The worklist

**Variant prices**, under **Catalog → Stamps** in the sidebar, lists every stamp whose
variants are not fully priced, widest gap first. Each row says how many of its variants
have no price and how many cells that comes to, and opens the grid over that tree.

A variant counts as unpriced only at the conditions **your collection actually holds or
lists at** — those are named above the list. A collection that has never owned a used copy
is not missing a used price.

Two more things the list deliberately does *not* count:

- An **intermediate** node — one with variants of its own — is an umbrella too, so an empty
  one is not a gap.
- A variant priced only in an **older edition** still counts as priced. It has a figure;
  asking for it again on every new edition would leave every tree incomplete for ever.
- A cell marked **—** or **?** is not a gap: the catalogue gives no price there, so there is
  nothing to enter.

## Why a listing needs the whole tree

A catalogue value may be an estimate and is marked as one. A sale may not: it attaches to
one specific catalogue entry, and while any variant is unpriced there is nothing to say
which one is cheapest. So an offer holding such a copy is refused with its own reason,
naming the variants that want a price and linking straight into this grid.
