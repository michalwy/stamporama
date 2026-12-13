# ADR-0088: The Want List Is Retired — Collecting Goals Say What Is Looked For

## Status

Accepted; implemented in #3133. The owner decided it on 2026-12-13 (10:54 Europe/Warsaw): asked
whether the wants are removed now — deleting the want tables and their tests and switching off the
Wish list sync with Colnect — he answered **yes, remove everything**, and chose not to export the
wants first. The decision is recorded in his own words in #3133, *Decisions*, with the three
guardrails it crosses named one by one: a destructive migration, the removal of the feature's
tests, and a change to what is exchanged with Colnect.

It **supersedes** [ADR-0032](0032-want-list.md) as a feature: the want list and the named
acceptance profiles no longer exist. Two rulings of ADR-0032 are not about the feature and
**stand** — §1 below says which. It follows [ADR-0087](0087-collecting-goals.md), which left this
step open, and narrows [ADR-0042](0042-writing-to-colnect.md) by one list (§4).

## Context

A want was one stored row per stamp: created by hand or generated from a checklist's gaps, reviewed
at every delivery, closed or narrowed by a decision each time, and kept in step with a Colnect Wish
list that runs to tens of thousands of entries. ADR-0087 named that weight as the reason the owner
hardly used wants, and replaced the question they answered — *what am I looking for, and to what
standard* — with a **rule read live**: a collecting goal says what is missing, what is held below
the line and what lacks its certificate, with nothing created per stamp and nothing to close.

ADR-0087 kept the two apart on purpose (*goals neither read nor write wants*) so that goals could
be built screen by screen without touching a working feature. With the board, the Goal filter, the
goal mark, the intake hint, the phone, auction and trade lines, the extension and the agent API all
reading goals (#3124 to #3132), every surface a want used to speak on had a goal speaking beside
it. Two answers to one question, side by side and never merged, is the state that step was meant to
end.

## Decisions

### 1. The feature is removed whole; two of its rulings stay

Removed: the `Want` model and its three acceptance tables, `AcceptanceProfile` and its three, the
Wants screen and its navigation entry, Settings → Acceptance profiles, the want chip on every row
that carried one, the *Wants* card on the stamp's and the copy's pages, the want review at delivery,
the gap generator (*Add missing to want list…*) behind the Issues list and the completeness card,
the Overview's *Open wants* tile, the phone's *Wanted* mark and *Wants* section, and the *want
list* section of the extension's search window.

Nothing replaces any of them one for one. What a goal says is already drawn on the same rows (the
goal mark, the goal chip on a line, the phone's *Goals* section, the extension's goal rows), and
that was the condition for removing the other voice, not a thing to rebuild.

Two rulings of ADR-0032 were never about wants and are still cited in code under that number:

- **§2 — conditions are not a quality scale.** `StampCondition` has no rank and its order is
  display order. A goal's ranking is the collector's own, kept in a condition priority preset
  (ADR-0087 §2); nothing else may compare two conditions.
- **§7's reading of delivery — a copy still in the post is bought, not yet held.** The
  delivery-state split (held / to sort / ordered / in transit, `delivery-state.ts`) is read by
  counts, completeness and the agent API's holdings, none of which have anything to do with wants.

The key a want was written in — a stamp with a condition, a certificate status and a format, where
a null certificate **is** *no certificate* and a null format **is** a single — is also still in
use: a trade's receive line and an auction lot line are written in it (ADR-0039, ADR-0021). The
shape that names an arriving copy in it survives as `ArrivingCopy` (`src/lib/arriving-copy.ts`).

### 2. The eight tables are dropped, and the wants are not exported

Migration `20261213140000_retire_wants` drops `want`, `want_condition`,
`want_certificate_status`, `want_format`, `acceptance_profile`, `acceptance_profile_condition`,
`acceptance_profile_certificate_status` and `acceptance_profile_format`, and nothing else. It is
destructive and deliberately so: the owner was offered an export first and declined it. The rows
are gone with the tables; a backup taken before the release is the only way back.

**Nothing else in the database is rewritten.** Three kinds of row are left where they are, each
unreachable rather than deleted, because deleting them would be a second destructive act nobody
asked for:

- saved filter presets of the Wants list (`list_preset` rows for a list that no longer exists) —
  no screen asks for them;
- sidebar pins pointing at `/wants` — the sidebar leaves out a pin whose screen it no longer has;
- the Colnect rows of §4.

The *screen state* part of a filter preset (`local`), which only the Wants list used, is kept as a
mechanism: it is generic, tested, and a saved preset may still carry the field.

### 3. *What is this checklist missing* is still answered, by the completeness rule

The gap generator wrote wants; the question underneath it — which stamps of a checklist are not
held — is asked by the agent API's `find_checklist_gaps` and stays. It now reads
`getIssueChecklistGaps` (`src/lib/checklist-gaps.ts`): per checklist, the checklist as listed,
*held* decided by the completeness card's own predicate with a variant's copy filling the position
above it (#661). The tool and the card therefore cannot disagree, which they could while the
generator carried its own reading of *held*. `alreadyWanted` is gone from its answer.

The agent API loses its six want operations — `list_wants`, `match_wants`, `create_want`,
`update_want`, `preview_missing_wants`, `add_missing_wants`. What the collector is looking for is
asked of the goal reads (#3132), which are still reads only.

### 4. Colnect's Wish list is no longer synced — switched off in code, not in data

The Wish list was the one Colnect list that mirrored wants (`wants_open`), with Colnect as the side
that wins and a bulk *adopt into wants* to catch up. A goal is a rule over a scope and not a list
of stamps, so nothing here stands for a wish list any more, and deriving one from goals to push to
Colnect is a new feature the owner has not asked for.

So the app **stops reading, comparing and writing the Wish list**: Settings lists three lists
(Collection, Swap, Sell), the report draws nothing for it, an import, a local fix and an apply run
refuse it, the extension's refresh has no list to name, and the adopt is removed. This narrows what
ADR-0042 allows to be written to a Colnect account by one list, and is a change to what is
exchanged with an external marketplace — which is why the owner's decision names it.

It is done **in code**: every read and write of a list mapping goes through one predicate
(`syncedColnectListWhere`) that leaves `lt = 4` out. A mapping, snapshot, accepted difference or
done mark stored for the Wish list stays in the database untouched. That keeps the migration to
the eight tables the decision names, and it means the collector's Wish list on Colnect is exactly
as he left it — nothing is removed there.

A list that is still synced but stores a predicate this build no longer has is shown as switched
off on its default and is put right by the next write, rather than failing the screen.

### 5. Tests of the feature are removed with it

The unit and integration tests whose subject was a want, an acceptance profile, the gap generator,
the want operations or the Wish adopt are deleted. Tests of something that stays lose only their
want fixtures and assertions; the gap tests were rewritten against `getIssueChecklistGaps`, and the
Colnect suites gained tests that the Wish list is refused whatever a stored row says. No threshold,
lint rule or type check was loosened.

## Consequences

- One answer to *what am I looking for*: the goals. A stamp outside every goal's scope is no longer
  flagged anywhere as looked for; widening a goal, or adding one, is how it becomes so.
- There is no per-stamp urgency (a want's priority) and no per-stamp note about what is sought. If
  either is missed it is a goal feature to design, not a table to bring back.
- An extension released before this change still shows *None of these are on your want list.* in
  its search window until it is updated; it reads an absent `wants` field as empty and is otherwise
  unaffected.
- Building anything on the Wish list again — reading it, or publishing a goal's gaps to it — needs
  the owner's word, as any change to what is sent to Colnect does.

## Still open

- Whether the orphaned rows of §2 and §4 should be deleted by a later migration. They cost nothing
  and are invisible; removing them is a destructive migration of its own and waits for a decision.
