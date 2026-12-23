# ADR-0095: Collection Isolation Enforced by the Database

## Status

Accepted (#3442), and carried out by the issues of the milestone *Collection isolation in the database*: the
suite at the app's edge (#3461), the handles and the direct test (#3462), every module with its tables
(#3462 to #3473), the step that makes the app's role (#3474), and the app connecting as it (#3475).

The owner decided on 2026-12-21 that the database itself keeps one collection's data from another
(row-level security), that this lands module by module and the app switches to a restricted role
last, that the app's role is separate from the role that migrates and has no `TRUNCATE`, that role
names come from the installation's configuration, and that every step is safe for an installation
that changes nothing. The mechanism was chosen in #3442 without the owner. Builds on ADR-0092 (the
module map) and ADR-0094 (migrating is a step of its own).

## Context

One installation holds the collections of several accounts. What keeps them apart is the app alone:
every query carries a filter on the collection, and every address is checked against its owner. One
forgotten filter, one hand-written statement or one relation followed without a thought is enough to
show somebody else's rows. The app also connects as the role that owns the schema, so a defect that
lets a caller shape a statement could change or drop tables.

The schema, counted on 2026-12-21, has 219 tables:

| Tables | How they belong to a collection |
| --- | --- |
| 103 | carry `collectionId`; in three of them it may be empty |
| 94 | reach a table with `collectionId` in one step |
| 9 | reach one in two steps; none needs more |
| 1 | `Collection` itself |
| 2 | `Photo`, which belongs to one of five kinds of owner, each an optional reference, and `PhotoCover`, which belongs to a photo |
| 10 | are the installation's own |

About 380 files import the database client, 33 statements in 15 files are written by hand, and nine
triggers run with the rights of whoever fired them. This cannot be one change.

## Decisions

### 1. A policy on every table that holds a collection's data

A transaction says which collection it acts for with a setting that ends with it,
`stamporama.collection_id`, and the policy `collection_scope`, for reading and for writing, compares
the row with it:

- a table with `collectionId` compares the column with
  `(SELECT current_setting('stamporama.collection_id', true))`;
- `Collection` compares its `id`;
- a table that belongs through its parent has an `EXISTS` on the parent, in one or two steps;
- `Photo` is visible when its owner is, whichever of the five it has, and `PhotoCover` when its photo
  is.

With nothing set, the comparison is not true, and a session reads no row and writes none.

The setting is asked for in a sub-select of its own, in these policies and in those of decision 3, since
#3565: PostgreSQL works that out once per statement, where a bare call is made for every row. The price is
that the planner estimates without knowing which collection it is, which the app's own filter tells it.

`collectionId` is **not** added to the child tables as a rule. It is added to one where a
measurement on a large collection shows that the `EXISTS` makes a list slow; `Photo` and the
catalogue numbers and prices are the likely ones. That is a new column filled from what is there, so
nothing is lost, and it takes a release of its own before the policy relies on it (ADR-0094,
decision 13).

The three tables where `collectionId` may be empty belong to somebody other than a collection. OAuth
codes and grants belong to a person, and an empty one means that the connection is not tied to one
collection: their policy compares the person. Feedback reports belong to whoever runs the
installation: their policy allows sending one, and reading them only to the administration (decision
3).

The app's own filters stay. The policy is the net under them, and a query that names its collection
is also the one the planner estimates well.

### 2. Enabled, not forced, so it can land module by module

Row-level security is enabled and not forced: it binds every role except the owner of the tables,
and the app connected as the owner until the last step. So a module's policies can go in with an
ordinary release and change nothing for the app, while the tests of that module run as a role they do
bind. Modules follow the layers of `src/lib/modules.ts`, lowest first, one migration each.

**What can notice earlier** is any *other* role of the server that reads these tables without owning
them, being a superuser or having `BYPASSRLS`: from a module's release on it reads no rows. `pg_dump`
run as such a role stops with an error instead of writing an incomplete file. A backup made as the
owner or as a superuser is not affected. The release notes of the first such release say this.

### 3. The ways through

Some reads are legitimately not "one collection". Each has a named policy of its own for reading
only. There is no blanket way through: no role with `BYPASSRLS`, no `SECURITY DEFINER` function.

| Policy | Reaches | Set by | For |
| --- | --- | --- | --- |
| `person_scope` | a person's own `Collection` rows, their OAuth codes and grants | the person's id | the list of collections, finding the one an address names, what a connected app may reach |
| `credential` | the one row whose stored hash is the one presented | the hash | a shared link, an extension token, an OAuth code or token, a one-time file link. Knowing the secret is the permission, and the row found says which collection to act for |
| `background_work` | `Collection` ids, and the queue tables | a named task | finding the next job, and which collections a sweep has to visit. Claiming and doing the work is then done acting for that collection |
| `administration` | `Collection` rows and feedback reports | a named task | the administrator's lists. Figures such as storage are measured one collection at a time |

Writing always acts for one collection, apart from the installation's own tables and a person's own
connections. A new collection gets its id first and is created acting for it.

### 4. The installation's own tables

`User`, `Session`, `Account`, `Verification`, `OAuthClient`, `InstanceSettings`, `DelcampeCategory`,
`StorageCacheEntry`, `BackgroundJobRun` and `EventLoopSample`, with the tables ADR-0094 adds for the
lease and the counters, ADR-0096's `SpentGrant` and the `QueueDepthSample` of #3509, have no row-level
security. The list, with the reason for each, lives beside the test that checks it: **a table has a
policy or a place on the list**, and a migration that adds a table gives it one of the two in the same change.

### 5. Handles instead of one client

At the end there is no client that "just queries". Code asks for one of:

- `collectionDb(collectionId)`: acts for one collection, and the only one that writes its rows;
- `personDb(userId)`, `credentialDb(hash)` and `instanceTaskDb(task)`: the ways through;
- `prisma`: the installation's own tables only, and its type offers nothing else.

A handle sets its setting with `set_config(…, true)` as the first statement of a transaction, so it
cannot outlive it on a pooled connection, with or without a connection pooler. One operation made
straight on a handle is a short transaction of its own; `handle.$transaction(…)` runs several in one.

**The collection is always named by the caller, in code.** It is never taken from an ambient context
such as `AsyncLocalStorage`: Prisma joins the `findUnique` calls of one moment into one statement
whoever made them, so an ambient collection could be applied to another caller's query.

While the modules were being moved, `prisma` still reached everything, and a test held the list of
those that used it for a collection's tables. The list is gone since #3473.

### 6. Triggers and hand-written statements

The triggers that number stamps (they update the collection's row), record a copy's change of location
(they insert history and read location names), fill search names and mark AI-filled data run under the
caller's rights and stay so. Each is tested as the restricted role, and so is each of the hand-written
statements.

Foreign keys are checked as the owner of the tables. The policies therefore do not stop a row of one
collection from pointing at a row of another; checking an id that came from outside remains the app's
work, and the isolation tests cover it.

### 7. Two roles, named by the installation

- **The migrating role** owns the schema. `DATABASE_URL` names it, as today.
- **The app's role** may read, insert, update and delete rows. It creates, alters and drops nothing,
  has no `TRUNCATE`, and the policies bind it.

The migration step creates the app's role and checks what it holds. Its name is derived from the
database's (`<database>_app`), because several installations may share one server, or set by the
installation; its password is derived from the migrating role's. An installation that wants to make
the role itself gives the app its own connection string instead. No migration file names a role.

**An installation whose database account may not create roles keeps working.** The step says what was
not done and how to make the role by hand, the app goes on with the one role it has, and it says so
in its log at the start. The policies then bind nobody, which is how it is today.

**The step also gives the app's role the right to connect to the database**, by name (#3462). PostgreSQL
lets every role connect until an installation takes that back (`REVOKE CONNECT … FROM PUBLIC`), and in
one that has, a role without a right of its own is refused at the door. Only the database's owner or a
superuser can give it; where the migrating role is neither, the step says so and names the statement. It
belongs to the step and not to a migration, because a migration would have to name the role.

**How the step works** (#3474). It marks a role it makes with a comment, and changes the password of no
other, so a role that happens to have the name keeps its own. It refuses a role that is a superuser, has
`BYPASSRLS`, may create roles or databases or replicate, owns a table, is a member of one that does, or is
used by another database of the server. Then it gives what is missing, connects as the role and checks
both what it may do and what it may not. **What it refuses stops the update only when the installation
chose the role**; one that set nothing is updated as before and told. The password reaches the server
as a SCRAM verifier, so no log of statements holds it, and where `DATABASE_URL` has no password there is
nothing to work one out from, and the role has to be made by hand. To a role made by hand the step gives
the rights too, since it is the owner's to give them.

The app's role may read Prisma's `_prisma_migrations` and not write it: whether the app is ready is
answered from it.

**How the app chooses** (#3475). Each process settles it once, with its first query, and says it in the log:

- It tries the role, with the checks of the step. One that passes is used. One that may do **more** than it
  should is used too, with a warning, because the owner of the tables may do more still.
- Where there is no such role, or it cannot be used, it connects as the user in `DATABASE_URL`, with a
  warning. **A role the installation chose is not given up like that**: one named by
  `STAMPORAMA_APP_DATABASE_URL` is used or none is, and one named by `STAMPORAMA_APP_DATABASE_ROLE` that is
  there and cannot be used likewise. Such a process is not ready, says why, and goes on trying.
- **It does not settle while the migration step is to come or at work.** A copy may start before the step
  (ADR-0094 decision 3), and one that settled then would stay the owner until its next start. A step that is
  to come is known by a migration that is missing; where none is and there is no role, there is nothing to
  wait for, and a role made later is found at the next start.
- `STAMPORAMA_CONNECT_AS_OWNER=on` returns to the user in `DATABASE_URL`, whatever else is set. It changes
  nothing in the database.

The step does not take the right to connect away from the server's other roles. That would cut off a
backup or a monitoring account that worked yesterday; the documentation recommends it for a shared
server.

### 8. Order

1. A test suite that holds the app at its edge: a second account with a collection of its own asks for
   everything of the first through every route, action, connected-app operation and shared page. It
   needs no policy and starts at once. It has a completeness check: a new route or operation that is
   in none of its lists fails it.
2. The handles, the direct test of the database as the restricted role, and the first small module.
3. The remaining modules, lowest layer first.
4. The step that creates and checks the app's role, without using it.
5. The app connects with that role. This is last, in a release of its own, and one setting returns to
   the owner's connection (`STAMPORAMA_CONNECT_AS_OWNER`).

A leak found on the way is reported to the owner privately and fixed before it is described.

## Consequences

- Every operation on a handle becomes a transaction, which adds round trips, and its queries share one
  connection instead of running side by side. Reads that belong together therefore share one
  transaction. The largest lists are measured before and after each module, and the numbers are in its
  pull request.
- Tests need two clients: the app's handles, and the owner's for building fixtures across collections.
- Migrations keep working as they do, because the owner is not bound. A migration that rewrites a
  collection's rows needs no setting.
- The app still holds the owner's connection string in its environment when the role is derived. What
  is gained is that a defect in a query cannot cross collections or touch the schema. Whoever wants
  more gives the owner's string to the migration step only.
- Sharing a collection between people, should it ever come, adds a way through for its members and
  changes nothing else here.

## Alternatives considered

- **One change for all tables.** 219 tables in one release, with every query of the app: nothing could
  be tested in parts, and nothing could be returned in parts.
- **`collectionId` on every table first.** 103 tables filled and kept in step by hand or by triggers,
  for a policy that is cheaper only where a list is long.
- **`FORCE ROW LEVEL SECURITY`.** It would bind the owner, so the first module would break the app that
  still connects as the owner, and every migration after it.
- **An ambient collection** set once per request (decision 5).
- **A schema or a database per collection.** Hundreds of tables for each collection, migrations run once
  for each, and accounts, sign-in and connected apps still shared.
