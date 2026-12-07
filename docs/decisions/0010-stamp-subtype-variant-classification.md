# ADR-0010: Stamp Subtype — Classifying Child Stamps (Variant vs. Distinct Entry)

## Status

Accepted

## Context

ADR-0002 modelled variants as a self-referencing tree on a single `Stamp` table
(`parentId`), and ADR-0007 §2 encoded variant certainty purely by **tree level**: an
`Item` linked to a base stamp (`parentId = null`) means "I own this stamp but don't
know which variant"; an `Item` linked to a child row means an identified variant.

That structural rule — *any* base stamp with children is an "unknown variant"
umbrella — is baked into the UI and valuation:

- `SelectableStampNode` marks `depth === 0 && hasChildren` as "— unknown variant"
  and makes it selectable as such (`src/app/c/[collectionSlug]/inventory/selectable-stamp-node.tsx`).
- ADR-0007 §7 values an unknown-variant copy as the **lowest** catalog price among
  the base stamp's children, flagged uncertain.

The assumption "has children ⇒ is an unknown-variant umbrella" is wrong. Children of
a base stamp come in two philatelic flavours:

- **Real variants** — `2 → 2a, 2b` (colour, perforation, paper, watermark…). Here
  the base `2` legitimately *is* an abstract umbrella: owning `2` without knowing the
  variant is meaningful, and lowest-child valuation is correct.
- **Distinct entries** — `2 → 2 B1, 2 B2` (errors, plate flaws, overprints). These are
  their own fully-identified collectibles, nested under `2` only for catalog
  adjacency. The base `2` is a concrete, priced stamp in its own right and must
  **not** be treated as an unknown variant.

The distinction is a property of the **child's relationship to its parent**, not of
the parent alone — a parent can have *both* kinds of children at once
(`2 → 2a, 2b` variants **and** `2 B1` error). So the classification must live on the
child, and "the parent is an unknown-variant umbrella" becomes: *the parent has at
least one variant-kind child*.

See #6 (original variant discussion) and ADR-0002 / ADR-0007 for prior model.

## Decisions

### 1. A per-collection `StampSubtype` dictionary

Add a per-collection configurable set, the same shape and lifecycle as
`StampCondition` (ADR-0007 §3, #93) and `CertificateStatus` (#94): seeded with
sensible defaults, then fully user-editable (add / rename / reorder / delete) via a
settings panel alongside Conditions and Certificate statuses.

Each row carries:

- `name` — display label (e.g. "Colour variety", "Error").
- `actsAsVariant` `Boolean` — **the behavioural switch**. `true` means a child of
  this subtype makes its parent an unknown-variant umbrella and participates in
  lowest-child valuation and any-variant completeness. `false` means the child is a
  distinct concrete entry that leaves the parent untouched.
- `isDefault` `Boolean` — **exactly one** default per collection. The default subtype
  is assigned to a newly created child stamp.
- `sortOrder` `Int`.

Putting `actsAsVariant` on the dictionary row (rather than hard-coding a single magic
"variant" entry) is deliberate: philately has *several* variant-like categories
(colour, perforation, paper…) and *several* distinct-entry categories (error, plate
flaw, overprint). The behaviour is a property of the category, so it is normalised
onto the category.

**Default set seeded into every collection** (all editable):

| name               | actsAsVariant | isDefault |
| ------------------ | ------------- | --------- |
| Variant            | true          | **true**  |
| Colour variety     | true          | false     |
| Perforation variety| true          | false     |
| Paper variety      | true          | false     |
| Watermark variety  | true          | false     |
| Print variety      | true          | false     |
| Error              | false         | false     |
| Plate flaw         | false         | false     |
| Overprint          | false         | false     |

The generic **"Variant"** is kept as the seeded default: it is the type assigned to
new children and the backfill target for existing children (see §4), preserving
today's behaviour 1:1. It is an ordinary editable row, not a system sentinel.

### 2. `Stamp.subtypeId` — nullable FK, meaningful only for children

`Stamp` gains a nullable `subtypeId` FK to `StampSubtype`. It classifies a child
relative to its parent, so it is meaningful only when `parentId != null`; a top-level
stamp keeps `subtypeId = null`. A new child is created with the collection's default
subtype. `null` means "unclassified / not a variant" — there is no hidden
`null ⇒ variant` rule.

### 2a. `Stamp.actsAsVariantOverride` — per-stamp tri-state override

The subtype's `actsAsVariant` is the *default* behaviour for its category, but an
individual child may need to deviate (e.g. one colour-variety row that should not act
as a variant, or one otherwise-distinct entry that should). `Stamp` therefore gains a
nullable `actsAsVariantOverride Boolean?`:

- `null` (default) — **inherit** from the subtype's `actsAsVariant`.
- `true` — force acts-as-variant.
- `false` — force not-a-variant.

The **effective** value used everywhere behaviour keys off `actsAsVariant` is:

```
effectiveActsAsVariant(child) = child.actsAsVariantOverride ?? child.subtype.actsAsVariant
```

Like `subtypeId`, the override is meaningful only for children; a top-level stamp
keeps it `null`. Surfaced in the create/edit UI as three choices: **Use subtype
setting** (null), **Acts as variant** (true), **Not a variant** (false), defaulting to
"Use subtype setting".

### 3. Behaviour keys off the effective `actsAsVariant`, not tree shape

Every rule below uses `effectiveActsAsVariant(child)` (§2a: the child's override when
set, otherwise its subtype's `actsAsVariant`), never the subtype's raw flag alone and
never tree shape.

- **Unknown-variant umbrella:** a stamp is an unknown-variant umbrella ⇔ it has at
  least one child with `effectiveActsAsVariant = true`. This replaces the
  `depth === 0 && hasChildren` rule in `SelectableStampNode` and drives the
  "— unknown variant" label, its selectability in pickers, and the `hasVariants`
  flag in `searchStampsForPicker` (`src/lib/stamps.ts`).
- **Valuation (revises ADR-0007 §7):** the lowest-child catalog price is taken only
  over children with `effectiveActsAsVariant = true`. A stamp with children that are
  *all* non-variant (e.g. `2 → 2 B1, 2 B2`) is valued by **its own** catalog price
  and is **not** flagged uncertain. A mixed parent keeps unknown-variant valuation
  over its variant children only.
- **Completeness (revises ADR-0002 §6):** wherever a base stamp is considered
  satisfiable by "any variant", that means any child with
  `effectiveActsAsVariant = true`. Non-variant children never satisfy the parent's
  slot on their own.

### 3a. An umbrella that can also be the main type (#2873, 2026-12-07)

Some catalogues price a stamp that has variants as a stamp in its own right (Fischer 768
beside its variant 768a). `Stamp.canBeMainType` (default false) lets a copy filed on such
an umbrella be the **main type** (`Item.asMainType`): not an unknown variant, valued by
the umbrella's own price, and satisfying its checklist entry. An **unsettled** copy keeps
§3's unknown-variant treatment, valued by the umbrella's separate unsettled price when
recorded, else the cheapest of the main type and its variants. New copies default to the
main type; turning the flag on changes no existing copy. With the flag off, §3 holds
unchanged.

### 4. Exactly-one-default invariant, enforced in DB + app

- A **partial unique index** on `(collectionId) WHERE is_default` guarantees at most
  one default per collection at the storage layer.
- App logic guarantees at least one: setting a new default clears the previous one in
  the same transaction; the last remaining subtype, or the current default, cannot be
  deleted or un-defaulted without promoting another. `subtypeId` uses
  `onDelete: Restrict` (a subtype in use by any stamp cannot be deleted) — mirror the
  behaviour already used for in-use conditions/certificate statuses.

### 5. Seed runs in the migration, for existing collections too

The default set must reach **existing** collections, not only ones created after this
ships. The hand-written migration therefore:

1. creates `stamp_subtype` and its partial unique index;
2. adds the nullable `stamp.subtype_id` column + FK;
3. inserts the default set for **every existing collection**;
4. backfills every existing child (`parent_id IS NOT NULL`) to that collection's
   default ("Variant") row — preserving current unknown-variant behaviour exactly.

The collection-creation path also seeds the set for future collections
(`seedDefaultSubtypes`, run inside the creation transaction like
`seedDefaultConditions`). The canonical list lives in TypeScript
(`DEFAULT_STAMP_SUBTYPES`) and is **replicated by hand** in the migration SQL; the two
must be kept in sync.

### 6. The default subtype is the *unmarked* case — it renders nothing (#338–#340)

Once a subtype became visible outside the edit form — a chip on the lists and pickers (#340), a
`{subtype}` token in listing texts (#339) — the question was what to show for the majority of child
stamps, which sit on the default "Variant".

The answer is **nothing**. The `isDefault` row is the one assigned automatically to every new child,
so it carries no information a reader did not already have from the tree; badging every variant
"Variant" and printing it in every listing title is noise proportional to the size of the collection.
Only non-default subtypes (`Error`, `Overprint`, `Plate flaw`) render. A base stamp has no subtype at
all and likewise renders none.

Two properties make this cheap rather than a special case:

- **One rule, two surfaces.** The chip and the token drop the default for the same reason, so what a
  row shows and what a listing prints never disagree.
- **The collector controls it**, without a second setting: *which* subtype is default is already an
  editable choice (Settings → Subtypes), so a collection that wants "Variant" spelled out just makes
  something else the default.

The read models still report the subtype **as stored** (`{ name, isDefault }`, via `subtypeLabel`);
the default-drops rule lives in the rendering surface, not in the query. `toTitleCopy` is the one
place that applies it early — it resolves `{subtype}` to null for the default *before* the
translation lookup, so a missing translation on the default subtype is never reported as a gap to
fill (#299): there is no token output to translate.

The subtype's `name` is therefore user-visible text in a listing, which makes it translatable on the
same terms as a condition or an issue name — `StampSubtypeTranslation(stampSubtypeId, language,
name?)`, one column because a subtype has no abbreviation. See *Per-language entity text* in
`docs/architecture/overview.md`.

## Schema sketch

```prisma
model StampSubtype {
  id            String   @id @default(cuid())
  collectionId  String
  name          String
  actsAsVariant Boolean  @default(true)
  isDefault     Boolean  @default(false)
  sortOrder     Int

  collection   Collection                @relation(fields: [collectionId], references: [id], onDelete: Cascade)
  stamps       Stamp[]
  translations StampSubtypeTranslation[] // per-language `name` (#338)

  @@map("stamp_subtype")
  // Partial unique index (one default per collection) written by hand in migration SQL:
  //   CREATE UNIQUE INDEX stamp_subtype_one_default
  //     ON stamp_subtype (collection_id) WHERE is_default;
}

model Stamp {
  // ... existing fields ...
  subtypeId             String?
  actsAsVariantOverride Boolean? // null = inherit subtype.actsAsVariant; true/false = force
  subtype               StampSubtype? @relation(fields: [subtypeId], references: [id], onDelete: Restrict)
}
```

## Consequences

- ADR-0002 §3/§4 (variant certainty is *only* tree level) and ADR-0007 §2/§7
  (any-children ⇒ unknown variant; lowest-child valuation) are **revised** by this
  ADR. Those documents should cross-reference ADR-0010.
- The structural shortcut `depth === 0 && hasChildren` disappears from the client;
  the umbrella decision now needs each child's `subtype.actsAsVariant`, so list/picker
  queries must select it.
- Valuation domain logic (`src/lib/valuation.ts`) filters children by `actsAsVariant`
  before taking the lowest price; keep this out of UI components per the architecture
  rules.
- Users gain a third settings dictionary; the settings area grows a Subtypes panel.
- Migration is a **data migration** (seeds + backfill across all collections), heavier
  than the schema-only migrations so far. Seeded rows may use `gen_random_uuid()::text`
  ids in raw SQL; mixed cuid/uuid string ids in one table are functionally fine.
- `docs/user-guide/` (stamps / inventory) must explain subtypes and the
  variant-vs-distinct-entry distinction when the feature lands.
```
