# Platform: Prisma, the database and migrations

The extended client, the generated client, PostgreSQL, hand-written migrations, triggers, checking a migration against the schema, and how the database keeps one collection's rows from another. Split out of [`platform.md`](platform.md) (#2700).

## The client and the schema folder

- **The Prisma CLI's update check is off**, in the image (`Dockerfile`) and for every command that reads `prisma.config.ts`: a self-hosted app does not call out on its own.
- **`prisma` is an *extended* client, and `PrismaClient` no longer names its type** (#1357, ADR-0055). `db.ts` puts one `query` extension over `$allModels`: every write's payload has the whitespace around its strings removed on the way in (`prisma-text-trim.ts`, pure). The field the collector types into applies the same rule on blur (`shared/text-input.tsx`), but the field cannot answer for a form submitted before it was blurred, for a CSV import, for a Colnect list or for the agent API — so the guarantee lives where every write passes. It walks the **write payload only** — never a `where`, a `select`, an `orderBy` or a `cursor`, which are the caller's question — and inside it descends through **Prisma's own write operators and nothing else**: an object whose keys are *all* operators is an instruction and is walked, anything else is a `Json` column's value and is left alone. That test is what keeps `AlbumPrintedPage.snapshot` untouched, and it has to stay untouched because `album-divergence.ts` compares a stored sheet against a freshly computed one and a trimmed string inside it would report the card as diverged forever. `tests/unit/prisma-text-trim.test.ts` reads the schema (all of `prisma/`, through `tests/fixtures/prisma-schema.ts`) and fails if the four `Json` columns, the six `String[]` id columns, or the absence of a column named like a Prisma operator ever changes. **The type consequence is the one to know before you write a helper**: an extended client is not assignable to `PrismaClient` or to `Prisma.TransactionClient`, so `db.ts` exports **`Db`** and **`DbTransaction`** and every helper taking a client or a transaction takes those. The compiler finds each one, which is how the 37 call sites were converted; reach for the Prisma-shipped names and you will get a wall of `user.findUnique` incompatibility rather than a plain message.
- **The schema is a folder, one file per module** (#3305, ADR-0092). `prisma.config.ts` sets `schema: "prisma"`, so Prisma reads every `.prisma` file under `prisma/`: `prisma/schema.prisma` keeps the generator and the datasource and nothing else, and the models live in `prisma/models/<module>.prisma`, named after the modules of `src/lib/modules.ts`. **A new table goes in the file of the module that mainly writes it, an enum beside its main user**; relations across files need nothing special. `migrations/` stays beside `schema.prisma`, where Prisma expects it. Anything that names the schema names the folder — `--to-schema prisma`, never `prisma/schema.prisma`, which alone is a schema with no models and diffs as *drop every table*. A test that reads the schema as text reads it through `tests/fixtures/prisma-schema.ts`; `tests/unit/prisma-schema-layout.test.ts` holds the folder's shape.
- Prisma with PostgreSQL (minimum **version 15** — migrations use `NULLS NOT DISTINCT`; see ADR-0006). Treat schema changes as product decisions.

- **The Prisma client is generated, not committed, and the commands that need it are what generate it** (#791, #862). `src/generated/prisma/` is gitignored, so nothing in git ever creates it, and without it `pnpm typecheck` fails in over a thousand places — `Cannot find module '../../src/generated/prisma/client'` once, and then every inferred type downstream of it collapsing to `implicitly has an 'any' type`. Three sessions in one day each read that as their own change breaking the tree and went looking in their diff, which is the honest reaction to the symptom and the wrong one. `pnpm typecheck`, `pnpm test:unit` and `pnpm test:integration` each run `scripts/ensure-prisma-client.sh` as a pre-script, and `pnpm check:static` runs it from its serial prelude; it generates the client when it is missing or older than any schema file under `prisma/` or `pnpm-lock.yaml`, and costs 0.01 s when it is current. So the commands the *Testing Direction* section of AGENTS.md tells you to run cannot see a missing or stale client. It is deliberately **not** a `prebuild` or `prelint` pre-script: `scripts/static-checks.sh` runs lint, typecheck and build concurrently, and a `prisma generate` rewriting the client while `tsc` reads it is the same race that file documents for Next's route types.

- **`pnpm install` is not what guarantees the client, and in a spawned worktree it is usually not what generates it either** (#862). #791 added a root `postinstall`, which fixes the fresh-*clone* case and does not cover the fresh-*worktree* case that nearly every session here is in. A spawned worktree arrives with `node_modules` **already populated** — the harness copies it from the main checkout rather than installing — while the generated client sits *outside* `node_modules`, because Prisma 7's generator writes to `output = "../src/generated/prisma"`, so the copy does not bring it along. Whether the session's own `pnpm install` repairs that is then decided by something with nothing to do with the client: pnpm skips every lifecycle script when it considers an install up to date, so a copied `node_modules` that already matches `pnpm-lock.yaml` gives `Already up to date` in a fifth of a second, no `postinstall`, and no client. Twelve worktrees created together on 2026-09-07 were checked: all twelve had `node_modules`, none had a client. That branch was masked only while the main checkout was *behind* the lockfile, which is what forced every copy to be stale and every session's install to be a real one. **That masking ended on 2026-09-07**, and it did not take a `pnpm install` to end it: pnpm 11 reconciles `node_modules` to the lockfile before running *any* package script, so a `pnpm slot release` in the main checkout — expected to be a no-op — performed a 62-package install and levelled the checkout with the lockfile. There was therefore never a command to avoid, and the condition is live rather than latent: a worktree spawned from that checkout now copies a `node_modules` that already matches, its install is a 200 ms no-op, and it gets no client. That is why the guarantee does not live in the install. The `postinstall` stays, because it still earns its keep on a real clone, and its `prisma/schema.prisma` guard is load-bearing rather than defensive: the Dockerfile's `deps` stage installs from `package.json` and the lockfile alone — `prisma/` arrives a stage later — so an unguarded `prisma generate` would fail the image build in a layer that has no schema to generate from. Copying the schema into that layer is the tempting fix and the wrong one: it would invalidate the install cache on every migration.

- **Rebasing onto a `main` that carries a migration leaves the client *stale* rather than missing, and that is the dangerous shape** (#862). A missing client is loud — one `Cannot find module` and a landslide of `implicitly has an 'any' type`. A stale one compiles, and its tests pass against a schema the branch no longer declares. The rebase rewrites a schema file under `prisma/` and leaves it newer than the generated client, so `scripts/ensure-prisma-client.sh` catches it and the next `pnpm typecheck`, `pnpm test:unit` or `pnpm test:integration` regenerates before it runs. Anything that does not go through those — `pnpm exec tsc` by hand, the dev server, a script — still needs `pnpm prisma:generate` from you. `pnpm install` will not do it: it skips lifecycle scripts whenever it thinks it is up to date, which after a rebase it usually does.

- Bumping the bundled `postgres:` image to a new major breaks the dev stack: the `db_data` volume keeps the old cluster and 18+ images relocated the data directory. It needs a dump/restore, never just a tag change — follow `docs/development/postgres-upgrade.md`. Production uses an external database and is unaffected.

## Writing a migration

- **A migration that has been written is never edited — a correction is a new migration.** Not only once it has shipped: an applied migration's checksum lives in `_prisma_migrations`, so touching the file breaks `migrate deploy` on every database that already ran it, starting with the local e2e one, and the only way out is a reset. That the file is still uncommitted, or was written five minutes ago in the same session, changes nothing — the rule has no exception, because the exception is exactly the case where somebody's database has already applied it. Fixing a column in the migration that introduced it is a second migration that drops and re-adds it, with a comment saying why; where the table is new in the same batch there is no data to carry, and saying so in the comment is what stops a later reader looking for the backfill.

- **One session at a time writes a migration.** A migration is a timestamped file, and nothing about working on a branch keeps two of them apart: two sessions each add one, each runs the suite against its own database, each branch is green, and the two only ever meet once both are in one tree — where `migrate deploy` applies them in filename order, an order neither author ran. If that order is wrong, or the two touch the same column, the fix cannot be an edit, because the rule above has no exception: it is a *third* migration correcting the pair, written by whoever notices, which is strictly more work than not having written them in parallel. Per-worktree slots do not help here and are not meant to — they give each worktree its own database, which isolates the *state*, not the *ordering*, and two isolated databases is exactly how both branches came to be green. So a task that adds a migration runs alone; a task without one parallelises freely, which is nearly all of them.

- **Expand first, contract later: the previous release has to work on the new schema** (#3446, [ADR-0094](../decisions/0094-several-copies-and-updates-without-a-stop.md) decision 13). The rules are in [*Expand first, contract later*](#expand-first-contract-later) below; read them before writing a migration.

- A data migration that **renumbers a column covered by a unique index must drop that index first**. PostgreSQL checks unique *indexes* immediately — only a unique *constraint* declared `DEFERRABLE` can be deferred, and Prisma writes indexes — while the order rows are updated in is unspecified, so a renumbering that shifts values along an existing sequence transiently duplicates one and fails on whichever row it happens to reach first. It is the classic `UPDATE … SET n = n + 1` collision, and it fails *sometimes*: green on one database and red on another. Nothing in the suite can catch it either, because integration tests run `migrate deploy` against a fresh database, where the table the migration rewrites is empty. `20260814210000_scan_batch_on_purchase` has the hazard and shipped with it deliberately — the whole scan-ingest track (#566–#587) releases together, so no database ever holds the intermediate state, and every fresh deploy renumbers an empty table. Do not copy the shape from it.

- **`rate_limit_window` and `rate_limit` are UNLOGGED tables** (#3449), which only their migration says: Prisma cannot express it and `prisma migrate diff` does not report it. A count is worthless after a crash, and requests of one page queue for the same row, so none of them should wait for the disk. Nothing whose loss matters may be made so.

## Triggers in the database

- **The schema has four sets of triggers, and all live only in their migrations** — nowhere in `src/`, and `prisma migrate diff` sees none of them.
  - **A stamp's short number** (#1574, ADR-0062). `stamp_allocate_stamp_no` fills `Stamp.stampNo` from `Collection.nextStampNo` on every insert and `stamp_keep_stamp_no` refuses an update that changes it; both are plpgsql in `20261003220000_stamp_short_numbers`. Prisma knows the column as `@default(dbgenerated())`, which only makes it optional in a create — the column has no SQL default, and `prisma migrate diff` reports nothing for it.
  - **A copy's location history** (#2277, ADR-0074). `item_record_location_move` (`20261031120000_item_location_moves`) writes an `ItemLocationMove` after every insert of an `item` and every update changing `locationId` or `locationRef` — **so code that moves copies records nothing itself**, it only names what is moving them: `setMoveSourceTx(tx, …)` (`location-moves.ts`) inside the same `$transaction`, before the write. The setting is transaction-local (`set_config(…, true)`), so outside a transaction it ends with its own statement and the move is recorded as `other`; a new way of moving copies that forgets to name itself shows up as *Other change* on the copy, never as a refused save.
  - **A name folded for search** (#3274). `search_name_fill` sets `searchName` to `search_fold(name)` before every insert or update of `stamp`, `issue`, `stamp_translation` and `issue_translation` (`20261216110000_catalogue_search_fold`) — **the app never writes the column**. `search_fold` (SQL, built-in functions only) must fold exactly as `foldSearchText` (`src/lib/search-fold.ts`) does; changing either is a new migration replacing the function and re-filling the four columns, and `tests/integration/catalogue-search-fold.test.ts` compares the two character by character.
  - **The collection of a stamp's and an issue's rows** (#3464, ADR-0095 decision 1). `stamp_row_collection` and `issue_row_collection` set `collectionId` to the parent's before every insert, and before an update of the parent or of the column, in the eight tables below (`20261222091000_collection_of_stamp_and_issue_rows`) — **the app never writes the column**, and a copy of a row cannot carry a wrong one along. `item_row_collection` does the same for three tables of a copy's (#3466) and `offer_row_collection` with `offer_set_row_collection` for four of an offer's (#3468), `sale_row_collection` with `sale_line_row_collection` for three of a sale's (#3469), and `trade_row_collection`, `auction_sale_row_collection` and `auction_lot_row_collection` for a trade's link, a followed lot and its lines (#3470); the photo of a Facebook lot has the offer's (#3472). The column is `NOT NULL` in all twenty-two (`20261222125000_child_rows_kept_by_their_own_collection`, #3521, and `20261223010000_offer_sale_and_auction_rows_kept_by_their_own_collection`, #3549), and Prisma knows it as `@default(dbgenerated())`, as `stampNo`.

## Indexes for relation tables

- **A relation table read from the side its key does not lead with gets an index leading with that side** (#3364). Prisma writes every relation filter (`some`, `none`, a filter through a to-one) as a correlated `EXISTS`, and PostgreSQL either hashes it once or runs it **once per row** — its choice, made from estimates, and one that flips when a clause is added (#3274 flipped the Copies search's). Run per row with no index for the lookup, each row reads the whole table: `issue_member`, keyed `("issueId", "stampId")`, had none for *the issues of this stamp*, and a search took 10 s where 0.1 s was due. So a join table carries an index for **each** direction it is filtered from, whatever today's plan does, and a slow list is read with `EXPLAIN ANALYZE` for `SubPlan` nodes whose `loops` is in the thousands over a `Seq Scan` — `auto_explain` on the throwaway e2e database prints the plans of what the app itself sends. **A to-many relation's foreign key gets an index too, a self-relation's included** (#3401): `stamp."parentId"` had none, so every *variants of this stamp* lookup was a sequential scan of `stamp` — 365 of them in one run of the Listing probe on test data, none with the index. Count them with `pg_stat_user_tables.seq_scan` before and after a run (`pg_stat_force_next_flush()` first).

## Reading very many rows

- **A read of tens of thousands of rows has the database hand them over as one JSON text** (#3759): `json_agg` in a `$queryRaw`, as `readStamps` and `readPrices` in `item-valuation.ts` do. Taking each row off the wire, and more so each joined relation Prisma nests into it, is processor time in the one process that answers everybody; the JSON costs about a tenth. Only for a read whose size follows the collection; look up a small table (editions, areas) once rather than joining it to every row. It asks for **only the rows that can change the answer**: a copy is valued at its own condition, so `readPrices` takes each stamp with its copies' conditions, and every condition for a piece alone (#3772). A raw query goes through the collection's handle like any other read (*Acting for one collection*).

## Checking a migration against the schema

- **`prisma format` is not used here, and running it once costs you the diff you were reading** (#840). On a clean tree at `7637244` it rewrote what was then the single `prisma/schema.prisma` with **1238 insertions and 975 deletions**, none of them semantic: the file is hand-aligned and carries long prose comments above most models, and the formatter re-columnises every field block it meets. Nothing warns, because nothing is wrong — the command did what it is for. What it costs is the thing you were about to check: the twelve lines of the model you just added are now somewhere inside a two-thousand-line reformat, and the only honest way back is `git checkout -- prisma/` and aligning the new block by hand. Align by hand from the start instead. **The figures are dated on purpose** — the schema grows, so re-measure rather than quoting them; the issue that produced this bullet recorded 1302/974 five weeks earlier, and the shape of the finding, not the number, is what carries.

- **`prisma migrate diff` is the only check this project has that a hand-written migration matches the schema — and it is read by grepping for your own table, never for emptiness** (#840). Every migration here is written by hand and no script, test or CI job verifies any of them against the schema in `prisma/`, so this command is not one option among several. But on a clean tree it already reports **about a dozen tables** (fourteen when this was written; eleven at #3133, which dropped four of them), so *"the diff is not empty"* carries no information at all and *"my table is not in the diff"* carries all of it. Read it that way and it works; read it for silence and it can only ever tell you that this project has a schema.

  **The invocation is not the one the Prisma documentation leads with, and the obvious one fails.** `--from-migrations` needs `datasource.shadowDatabaseUrl` in `prisma.config.ts`, which is not set and is not being set — so on Prisma 7 it exits with that message rather than a diff. What works is to deploy the migrations to a throwaway database and diff *that* against the schema, which is the same comparison by a different route:

  ```
  PATH="$HOME/.orbstack/bin:$PATH" pnpm e2e:db:up      # docker, per platform-slots-and-docker.md
  eval "$(scripts/dev-slot.sh env)"
  PGPASSWORD=stamporama createdb -h localhost -p "$STAMPORAMA_E2E_DB_PORT" -U stamporama stamporama_shadow
  DATABASE_URL="postgresql://stamporama:stamporama@localhost:$STAMPORAMA_E2E_DB_PORT/stamporama_shadow" \
    pnpm exec prisma migrate deploy
  DATABASE_URL="postgresql://stamporama:stamporama@localhost:$STAMPORAMA_E2E_DB_PORT/stamporama_shadow" \
    pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma
  ```

  **Deliberately not a `package.json` script** (#840 asked). It would have to own a database and a URL, which `scripts/e2e-db.sh` already owns and which is the only reason that file exists; a second entry point into the same Compose project is how the two drift apart. The value the script was for — running it the same way twice — is what writing the invocation down here buys instead.

- **What those tables are, and why the count is the wrong thing to remember** (#840). Two kinds, and neither is a reason to ignore a hit:

  - **Six are structural and permanent**: `item_stamp` (#744), `location` (#2235), `platform_category_lesson`, `stamp_catalog_price`, `stamp_format_factor` and `collecting_goal_format` (#3173) (nine until #3133 dropped the want and acceptance-profile tables, four of which carried one), each reported as a *removed unique index*. They are the `NULLS NOT DISTINCT` indexes of ADR-0006 — which is also why this project requires PostgreSQL 15+ — and Prisma's schema language cannot express one, so the migration creates it and the schema cannot declare it. `SELECT c.relname FROM pg_index x JOIN pg_class c ON c.oid = x.indrelid WHERE x.indnullsnotdistinct` re-derives the list against any database, which is the answer to keep; `item_stamp` was added by #744 and `location_sibling_code_key` by #2235 — an expression index on `lower("code")` as well — and any future index of the same kind joins them.
  - **Six are ordinary pre-existing drift** that nobody has closed: an index Prisma would name differently (`allegro_category_parameter_memory`), a `DEFAULT 'EUR'` the schema does not declare (`collection.baseCurrency`), an index in the database and not in the model (`contact.defaultDelcampeListingProfileId`), a foreign key the migration wrote without `ON UPDATE CASCADE` (`issue.collectionAreaId`), and `DEFAULT ARRAY[]::text[]` on four scalar-list columns (`lot_builder_preset`, `offer_photo_entry`). Every one is expressible in the schema, so every one is closeable — by a *new* migration, never an edit.

  **The list above is evidence, not a lookup table.** It was taken at `7637244` (and the structural half re-derived at #744) and the second kind grows whenever a hand-written migration says something the model does not; a reader who treats it as exhaustive and finds a fifteenth table will conclude they have real drift, and a reader who treats it as a permitted-noise list will wave through their own. Neither is what it is for. **Nothing about a difference being old makes it noise** — the only question the command answers is whether *your* table is in the output, and the structural ones above are the only entries where the answer "yes, and it is fine" is structural rather than a judgement.

## The order of a list

- **A list read with `skip` and `take` is ordered by the row's `id` last** (#3594, #3600), or by another
  unique column: PostgreSQL gives rows that are equal in the order no order of their own, so one may be on
  two pages or on none.

## Expand first, contract later

During an update the old and the new version can use one database at the same time, and a rollback
runs the old version on the new schema (#3446, [ADR-0094](../decisions/0094-several-copies-and-updates-without-a-stop.md)
decision 13). So **a release only adds to the schema, and what became unused is dropped in a later
release**. The question to ask of each statement is: *does the code of the last published release
still read and write this correctly once it has run?*

| The change | How it is written |
| --- | --- |
| A new column | It may be empty or has a `DEFAULT`: the old version's inserts do not name it. `stamp."aiFilledFields"` (default empty) and `album."goalId"` (nullable) are both right. |
| A new column every row must have | Add it with a `DEFAULT`, fill the rows there are, then `SET NOT NULL`, as `purchase."statusChangedAt"` was. Without the default, the old version cannot save a row. |
| A new table | The old version neither reads nor writes it, so a row it saves has no counterpart there. The new code reads "no row" as an ordinary answer: an album with no `album_chapter` row is one chapter of its own area. |
| A new foreign key | `ON DELETE SET NULL` or `CASCADE`. One that restricts refuses a delete the old version allows. |
| A rename | Three steps over at least two releases: add the new column and copy the values; a release that writes both and reads the new one, accepting it empty; a later release drops the old one. `album_text_block."afterAlbumEntryId"` was renamed in place, which is **not** done any more: the old version names its columns in every read, so every read of the table fails. A changed type is a rename. |
| A new `CHECK`, `NOT NULL` or unique index | It holds for what the previous release **still writes**, not only for the rows in the table. If that release can write something it refuses, first ship the code that no longer does, and add the constraint a release later. Widening a `CHECK` (`ai_usage_purpose_check`) is safe. |
| A new value in a status, a kind or a PostgreSQL enum | The old version will read it. Say what it does with it: a text status its code does not know is usually passed over, while a value its Prisma enum lacks (`ItemLocationMoveSource`) makes the whole read fail. Where it fails, the release that knows the value comes before the one that writes it. |
| A dropped table, column or value | Only when the previous release already neither reads nor writes it, and with the owner's decision recorded in the issue, as for every destructive migration ([`merge-checklist.md`](merge-checklist.md) § 2). *Unused in this branch* is not enough: `want` and its tables were dropped in the same change that removed the code, so the release before it could not run on the new schema. |

- **Rows written between the migration and the end of the old version are the old version's rows.** A
  backfill in the migration does not reach them. Either the database fills the column itself, as the
  triggers for `stamp."stampNo"` and `"searchName"` do, or the new code accepts the column empty.
- **Code accepts a row that a data pass has not reached yet.** A pass at the start (`bootJob`, such as
  `scan-hash-backfill`) runs beside the requests, and another copy may already be serving. A missing
  value reads as *not known yet*, never as an error or as a fact: a scan with no hash shows no
  duplicate warning. A pass can be run again and passes over what is done, because an old version may
  add rows after it.
- **A pull request with a migration says so in its body**: that the previous release works on the new
  schema, or why it cannot ([`merge-checklist.md`](merge-checklist.md) § 2). A release that needs a
  stop after all says so in its notes ([`release-versioning.md`](release-versioning.md) § *When an
  update needs a stop*).

There is no automatic check: this is a rule for the author, and the line in the pull request is what
shows it was applied. Migrations written before #3446 do not all follow it and are not corrected.

## Acting for one collection

The database itself keeps one collection's rows from another (#3462,
[ADR-0095](../decisions/0095-collection-isolation-in-the-database.md)): the tables that hold a
collection's data have row-level security, and the code of every module goes through the handles (#3463 to #3473). A
transaction says whom it acts for, and one that has not said so reads no guarded row and writes none.
**The app connects as a restricted role, which the policies bind** (#3475), and as the owner of the tables,
whom no policy binds, where an installation has no such role. So a mistake here is a screen without its rows
in one installation and nothing at all in another, and the tests run the app as both.

| Code asks for (`src/lib/db-handles.ts`) | It reaches | Policy |
| --- | --- | --- |
| `collectionDb(collectionId)` | one collection's rows, to read and to write | `collection_scope` |
| `personDb(userId)` | the rows of a person's own collections, and nothing inside them; reading. The reports about the app they have sent signed in, with their pictures; reading (#3638). The conversation about those, to read and to add to, with what an answer does to the report (#3639). And the apps they have connected by signing in, with their codes and the collections each reaches; to read and to write | `person_scope`, and for what is only added or changed `person_adds` and `person_changes` |
| `credentialDb(hash)` | the row whose stored hash it is; reading. The links of an offer's specification, a sale's choice, a proposal, a trade and a Facebook post, the record of every link given out, an Allegro sign-in on its way back, the extension's tokens and registration codes, the codes and tokens of connected apps, and one-time file links | `credential` |
| `instanceTaskDb("background_work")` | the rows that wait for the background work, in every collection; reading | `background_work` |
| `instanceTaskDb("administration")` | every collection's row, reading; and what people report about the app, to read and to write | `administration` |
| `instanceTaskDb("feedback")` | nothing; it adds a report, which anybody may send | `feedback` |
| `inTurnFor(work)` | one collection after another in one transaction: an account deleted with all its collections; a mail queued for a collection with what it writes on somebody's reports (#3643) | `collection_scope` |
| `prisma` | the installation's own tables, and its type offers no others | none |

- **The caller names the collection, always.** Never take it from an ambient context: Prisma joins the
  `findUnique` calls of one moment into one statement, whoever made them. A handle does not ask whether
  the collection is the caller's either; that check stays where it is.
- **Whose a collection is, is asked in one place**: `assertCollectionOwner(ownerId, collectionId)` of
  `collection-owner.ts`, or `ownedCollection` where a refusal is not that error (#3564). Every function that
  takes a collection's id from outside calls it, whoever called it before, and never compares `ownerId` in a
  copy of its own. **Within one request the database is asked once** for the same person and collection, in a
  page, a server action and a route alike; another person, another collection and the next request ask anew,
  and a refusal is not remembered. Its answer carries the base currency, which never changes; nothing that
  can change may join it. Inside a transaction pass `tx`: it then asks there, every time. Background work is
  no request's, also when a request woke it (`outsideRequest`, which every job runs in).
- **An id alone does not say whose a record is.** Under a policy there is no row to look the collection
  up in, so a function that takes a record's id takes the collection's id with it, from the caller
  (`updateListPresetView`), and a queue passes a message about with its collection (`QueuedMail`).
- **The filter on `collectionId` stays in the query.** The policy is the net under it, and the planner
  estimates well with it.
- **One operation on a handle is a transaction of its own**: four round trips where `prisma` made one.
  Reads that belong together go into one `handle.$transaction(async (tx) => …)`, one after another. A
  list of queries is refused there, since each would run in a transaction of its own before it. A
  transaction has one connection, so two or three reads that each take long are quicker beside one
  another, each on the handle (`readStampMarketEvidence`, #3465). So is a select with some thirty
  relations: Prisma reads them one after another on that connection (`completeItemRows`, #3466).
- **Two columns are compared through the handle's own field names** (`collectionDb(id).auctionLot.fields.myBid`,
  `outcomeWhere`): `fields` is the one thing on a handle's model that asks the database nothing.
- **Inside a handle's transaction use `tx` and nothing else.** Another handle, or `prisma`, waits for a
  second connection while the first is held; when every connection of the pool is held that way, nobody
  goes on. So a helper called in there takes the transaction, and one that is called alone as well takes
  `db: DbTransaction = collectionDb(collectionId)` (`enqueueMail`).
- **A handle's transaction may take ten minutes** where Prisma's own ends after five seconds, because
  what was a plain query before must not start to fail when it is slow. Give `timeout` where a tighter
  limit is meant.
- **A new collection gets its id first** (`randomUUID()`) and is created acting for it
  (`createCollection`).
- **Work found across collections is done for one.** `instanceTaskDb("background_work")` says which
  message is next; claiming, sending and marking it goes through `collectionDb` (`mail/messages.ts`), and
  so with the next card scan to prepare (`scan-uploads.ts`), the next photos of an offer to make
  (`claimNextOfferPhotoGeneration`), the next photo of a Facebook lot (`facebookLotPhotoJobs`) and the
  Allegro accounts to read (`collectionsReadOnAllegro`, #3472). A pass over every collection lists them that way and then takes them
  one by one (`recordValueSnapshots`, `gcStaleUploads`, `sweepShareLinkVisits`, `runAuctionReminders`).
- **A link is found by its hash and acted on for its collection** (`verifyOfferSpecificationShareToken`,
  #3468; `verifySaleShareToken`, `verifyProposalShareToken`, #3469; `verifyTradeShareToken`, #3470;
  `verifyFacebookPostPreviewToken`, #3472):
  `credentialDb(hash)` reads the one row and nothing beside it, and what the page shows and saves goes
  through `collectionDb` for the collection that row names. So is an Allegro sign-in, by the hash of the
  `state` the browser brings back (`findCodeFlow`). A link that was replaced is found the same way
  in `share_link`, so a visit to it is still recorded (`recordShareLinkVisit`).
- **A row found before anybody knows the collection says it itself**: a run in a queue, a link by its hash.
  Its parent cannot be asked, being nobody's until a collection is named, and a policy on the parent that
  let it through would ask the child in turn, which PostgreSQL refuses as endless. So such a table has the
  parent's `collectionId` in a column that a trigger writes (`offer_row_collection`, #3468;
  `sale_row_collection`, #3469; `trade_row_collection`, #3470). A new one may be empty until the release
  after the one that brings it has made it `NOT NULL`, as #3549 did for these.

**What is closed is not acted for** (#3485, [ADR-0098](../decisions/0098-closing-restoring-and-deleting-collections-and-accounts.md)):
an archived collection, one that is to be deleted, and a deleted account with its collections.

- **There is nothing to add to a new read or write.** `collectionDb` and `personDb` end with a `ClosedError`,
  which says what is said of a collection that is not there; lists read through `personDb` and
  `instanceTaskDb("background_work")` leave closed ones out. The isolation suite asks every entry with the
  caller's own collection closed, too.
- **Where a request comes in with something other than a slug**, a token or a link, wrap the first read in
  `unlessClosed(…)` and answer its `null` as you answer an unknown one. A job lets the error through:
  `sharedQueue` puts the job back, to wait for a restore.
- **A pass over many collections goes through them with `forEachNotClosed(rows, work)`** (#3716): one that is
  closed after the list was read is gone past, and does not end the pass for the rest.
- **`CLOSED_TOO` is for deleting, restoring and bookkeeping**, never for showing a collection or working on
  it. A file that uses it goes on the list in `tests/unit/closed-too.test.ts`, with the reason.
- **A statement by hand across collections needs `CLOSED_TOO`** (the type offers `$queryRaw` with nothing
  less) and leaves the closed ones out by itself: `EXCEPT SELECT "id" FROM "closed_collection"`. That view is
  the only definition of *closed*; never ask the dates one by one.
- **Nothing outside asks about the dates on `user` either**: `auth-deleted.ts` has the condition, and gives the
  sign-in library a client that finds no session of a deleted account.

**The app's own role** (#3474, ADR-0095 decision 7) is made and checked by `pnpm migrate`
(`scripts/migrate/app-role.ts`), after the migrations; which role it is, and how to connect as it, is worked
out in `src/lib/platform/app-role.ts` and nowhere else. **As whom a process connects** is settled once, by its
first query (`src/lib/platform/database-connection.ts`, #3475; `databaseConnection()` in `db.ts`), and said in
the log as `[database] connected as …`.

- **A migration does nothing for it.** A new table is the role's through the default rights the step sets,
  and a table another account made through the next run. A sequence (`serial`) is not covered, and there
  is none: a migration that brings the first has to extend the step.
- **The step asks before it gives**, so a second run writes nothing, and it changes the password only of a
  role that carries its mark, a comment on the role. Whoever adds a right adds the question with it.
- **Nothing the step says or sends holds a password**: a statement carries the SCRAM verifier, and an error
  is reported by its message alone.
- **A refused role stops the update only where the installation chose it** (`STAMPORAMA_APP_DATABASE_ROLE`,
  `STAMPORAMA_APP_DATABASE_URL`). One that set nothing is updated without the role.
- **The step and the app ask the same questions** of a role, in `app-role-check.ts`. A new right goes there.
- **Every connection of the app goes through `databaseConnection()`**, also one that is not Prisma's
  (`wakeups.ts`). `DATABASE_URL` itself is for `migrate`, the tests and the owner's fallback.
- **Nobody settles for the owner while `migrate` is to come or at work**: a copy may start before it
  (ADR-0094), and would then stay the owner until its next start. The app sees it by the migrations that are
  missing and by the connection named `stamporama migrate`, which the step keeps open for all of its work.
- **A role that may do too much is used, with a warning**: the owner may do more still.
- `sayWhoConnects` runs apart from the start and asks until there is an answer, so nothing waits for it.

- **An app connected by signing in belongs to a person** (#3473), because one connection may reach several of
  their collections. Its token is found by its hash, says whose it is, and is used acting for that person;
  what the app then asks for is read acting for the collection it names. What has expired, a code, a link or
  an import, is swept when the same person or collection next makes one.
- **A report about the app belongs to no collection**: `feedback` can add one and read none, so its id is
  made before the row (`storeReport`), and `administration` reads and changes them. Who sent one signed in
  reads it through `personDb` (#3638), adds to its conversation there and nowhere else, as `reporter` only, and
  updates the report in the same transaction (#3639). The tables like this
  are in `TABLES_OF_THE_ADMINISTRATION`.

**A migration that adds a table brings its protection**, in the same file:

- the policy, written as below, and a row for each of the two collections in
  `tests/integration/isolation/world.ts` (most tables fill themselves); **or**
- for a table that belongs to the installation and to no collection, its place and its reason in
  `INSTALLATION_TABLES` (`tests/fixtures/table-isolation.ts`).

A table where one kind of statement is closed on purpose says why in `COMMANDS_WITHOUT_A_POLICY`.

```sql
ALTER TABLE "sidebar_pin" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sidebar_pin"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));

-- A table without the column belongs through its parent:
--  USING (EXISTS (SELECT 1 FROM "issue" p WHERE p."id" = "issueId"
--                 AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
```

- `ENABLE`, never `FORCE`, which would bind the owner and with it every migration and the app of today.
- `current_setting(…, true)`: without the `true` a session that has said nothing gets an error, not
  nothing.
- **In a sub-select of its own, `(SELECT current_setting(…, true))`, in every policy** (#3565): PostgreSQL
  then asks once per statement. Called in the open it asks for every row it reads, which was two thirds of
  what the policies cost a search. `table-isolation.test.ts` says which policy does not. The migrations before
  `20261223020000_policies_that_ask_once` have the old form; do not copy from them.
- **A link between two rows belongs to one of them**, the parent that is the module's own (#3463): a tag
  on a copy to the tag, a fault on a copy to the fault, a stamp on a checklist to the checklist, a stamp
  in an issue to the issue, an area on a stamp to the stamp, a stamp a copy holds or may be to the copy, a
  condition in a preset to the preset, a step of a certificate ladder to its goal, a stamp noted or a
  supply bought to the purchase, what was taken of a batch of supplies to the batch, a tag, a fault or a
  possible stamp of a scan tile to the tile, a stamp in a followed lot to the lot, a stamp wanted or a copy
  kept out of a trade to the trade, a checklist in an album to the album, a stamp or a picture on a printed
  card to the card. The policy asks that parent alone, so whoever writes the link
  checks that the other end is the same collection's, as before.
- **A photo belongs where its owner does** (#3467): one of five, a copy, a stamp, a scan tile, an offer or
  a purchase (`photo_owner_xor`), and the policy asks whichever it has. A new kind of owner comes with its
  branch in that policy, in the migration that adds the column; `table-isolation.test.ts` compares the two.
- **A policy through the parent is slow where many rows of the child are read** (#3464): PostgreSQL runs its
  `EXISTS` once for each row, or reads the whole parent first, and the cost it then expects can switch
  compiling (`JIT`) on, which takes longer than the query. On 20,000 stamps the search went from 100 to 336
  ms. **A handle turns that compiling off** in the statement that says whom it acts for (#3521): it took 0.8
  s of a count of 1 s, and gained nothing in the longest reads. And twenty-two tables have the parent's
  `collectionId` in a column of their own, kept by triggers, and **their policies compare that column and
  never ask the parent** (#3521, #3549): `stamp_translation`, `stamp_collection_area`,
  `stamp_catalog_number`, `stamp_catalog_price`, `stamp_unsettled_price`, `issue_translation`,
  `issue_catalog_number`, `issue_member`; of a copy's `item_stamp`, `item_platform_exclusion` and
  `item_variant_history`; of an offer's `offer_set`, `offer_set_item`, `offer_photo_generation`,
  `offer_specification_share_token` and `facebook_lot_photo`; of a sale's `sale_line`, `sale_line_item` and
  `sale_share_token`; and `trade_share_token`, `auction_lot` and `auction_lot_line`.
  `collection-of-child-rows.test.ts` holds them to it. A column has a release of its own before a policy
  relies on it, and before it is `NOT NULL` (decision 1): one that a module adds now is written by its
  trigger, and its policy goes through the parent until then. A table joins them on a measurement as the
  restricted role, never as a rule: an area's translations, catalogues and vendors, and the stamps a copy
  may be, are few and stay with their parent.
- A way through is a policy of its own, `FOR SELECT`, called what the table above calls it.
- No policy, and no other statement of a migration, names a role: an installation chooses the names.
- A view needs `security_invoker`, and no function is `SECURITY DEFINER`: both would read as the owner. A
  trigger runs as whoever set it off, in the transaction that says whom it acts for, so it reads and writes
  under the same policies and needs nothing of its own (`item_record_location_move`, #3466).
- `prisma migrate diff` sees none of this. The tests below do.

**What holds it:**

- `tests/integration/table-isolation.test.ts` asks the database for every table there is. One with
  neither a policy nor a place on a list fails, and so does one whose policy covers only some
  statements. Then a restricted role tries every table that has a policy, acting for one collection, a
  person, a task and nobody. **Read a failure there as a hole in the policy, not in the test**: the
  sentence says who reached what.
- `tests/integration/database-handles.test.ts` runs the handles and the moved code on a database whose
  owner is no superuser and to which nobody else may connect.
- `tests/integration/restricted-role-*.test.ts` runs the whole integration suite a second time, with the
  app's code connected as the restricted role and the tests' own rows made by the owner of the tables. **A new
  test file goes on one of their lists**, or says in `tests/unit/restricted-role-lists.test.ts` why it runs
  once. A test that passes in the ordinary run and fails in this one has found code that reads or writes a
  guarded row without saying whom it acts for, or for another collection than the row's.
- **A test makes and reads its rows with `prisma` of `tests/integration/owner-db.ts`**, which has every table;
  the app's own offers the installation's only. What is under test is never handed the test's client.
- `tests/unit/table-isolation-lists.test.ts` holds the source to what the type of `prisma` cannot see: a
  statement written by hand, the client handed on whole, for which the file has its reason in `WHOLE_CLIENT`,
  and a collection's rows asked for through a relation of a user or a client.
- `tests/integration/app-role.test.ts` runs the step that makes the app's role, and every kind of role it
  refuses.
