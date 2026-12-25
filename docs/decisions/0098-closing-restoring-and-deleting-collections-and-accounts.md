# ADR-0098: Closing, Restoring and Deleting Collections and Accounts

## Status

Accepted and implemented (#3485). The owner decided on 2026-12-22 what is restorable and for how long, that
deleting an account deletes its collections after a clear warning and a confirmation, and that the
administrator's panel keeps deleting at once. How it is built was chosen in #3485 without the owner.

## Context

Until now a collection or an account was deleted in one way: by an administrator, at once and for good. A
person who is to delete their own needs a way back from a mistake, and an installation may have to close a
collection for a while. Both need a state the app did not have: *there, and closed*.

A closed collection has to be closed everywhere. More than a thousand routes, pages, actions and operations
of connected apps reach collections, and so do the background work, the browser extension and pages shared by
link. One that forgets to ask shows somebody a collection that its owner has deleted.

Deleting later is also deleting unattended. Nobody sees a list and types a name, so what is due, and what
belongs to it, has to be certain without anybody looking. And files cannot be rolled back: they are on
several storages, any of which may be out of reach just then.

## Decisions

### 1. Closed is a date on the row, and one view says what it means

| Row | Mark | What it means | Restorable |
| --- | --- | --- | --- |
| `collection` | `archivedAt` | closed, due after 30 days | yes |
| `collection` | `deletionRequestedAt` | closed, due with the job's next run | no |
| `user` | `deletedAt` | closed with every collection it owns, due after 30 days | yes |
| both | `deletionStartedAt` | its rows are being deleted | no |

A collection of a deleted account carries no date of its own, so restoring the account needs to put nothing
back, and a collection that was archived before stays archived.

The view `closed_collection` is the one definition, for the app and for a statement written by hand. **It
holds whoever has written the date**: nothing else is stored, copied or cached. A date in the future closes
too, because whoever wrote it meant to close; it is only not due (decision 4). The collection's address and
the account's email stay taken until the row is gone.

### 2. The handles refuse what is closed, so no caller has to ask

Everything that reads or writes a collection goes through `db-handles.ts` and says whom it acts for
(ADR-0095). That statement now asks as well: the function `act_for` makes the setting and answers whether the
collection or the person is closed, in the same round trip.

- `collectionDb` and `personDb` end with a `ClosedError` for a closed one. Its words are those for a
  collection that does not exist, and where a request comes in it is answered as one.
- `personDb` leaves a person's closed collections out of their list, and `instanceTaskDb("background_work")`
  leaves them out of everything it finds.
- `CLOSED_TOO`, a second argument, is the way past this. It is for deleting, restoring and bookkeeping; each
  file that uses it is listed with its reason in `tests/unit/closed-too.test.ts`.

This could not be left to a policy. The app may connect as the owner of the tables, whom no policy binds,
and deleting has to reach the very rows that everybody else must not.

**A person is asked about where a session is looked for or made**: the sign-in library finds no session of a
deleted account, and makes none, whichever way the person came. With an external provider the person is
known and refused; they get no other account. Marking an account also ends its sessions and its connected
apps; those are not brought back, everything else is.

**Background work waits.** A job whose collection is closed is not found. One that is being done fails at its
next question and goes back in its queue. Nothing is sent to a marketplace or withdrawn from one because of
a mark: what is listed there stays listed.

### 3. Marking, restoring and starting are each one conditional update

All of them write to the same row and ask about the same columns, so of a restore and a start that meet, the
second waits for the first and then finds its condition no longer true. One of them wins, whichever is first.
Once a deletion has started nothing is restored: rows may be gone already. An interrupted one is finished by
the next run.

### 4. The database says what is due

The clock is the database's. Due is an archived collection or a deleted account whose date is at least 720
hours old, and a collection whose deletion was asked for. It is asked again at every step, the last time by the
statement that locks the row, so a list read a moment earlier deletes nothing. A date in the future is not
due.

### 5. Rows first, each collection by itself, and a note of the files

The job `due-deletion` runs every hour, in one process at a time. For each collection it deletes the rows as the
panel does, and in the same transaction writes to `deleted_collection_files` whose files are left. An
account's collections go one by one and its own row last, in a statement that asks whether a collection is
still there: the cascade would take one along without a note.

What nobody has saved yet, photos and the parts of a card scan, waits under the identifier of its upload and
not under the collection's. Those identifiers are in the note.

**Files are deleted only for an identifier from that table** that is whole, whose collection is not there, and
only under that very name. **The note goes when every storage has confirmed that nothing is left**, and not
before half an hour has passed: whatever was being prepared when the collection was closed may have written a
file since. Until then each run tries again.

One that fails holds up no other. The log names by its identifier everything that was deleted and everything
that was not.

### 6. The panel's own deletion stays as it is

It is at once and for good, after typing the name, and does not go through the marks. It writes the same note
of the files (#3571), so what it could not delete, and what somebody was uploading meanwhile, goes with the
job's next runs. The panel also shows
what is closed, with the day it will be deleted, and offers *Restore*.

## Consequences

- A new entry of the app is closed for a closed collection without a line of its own. The isolation suite
  asks each one, as it does for another account's collection.
- Every transaction of a handle asks one more question of the database, some twenty microseconds.
- A read written by hand across collections (`$queryRaw`) is not filtered by a handle. The type offers it only
  with `CLOSED_TOO`, and the statement leaves out `closed_collection` itself.
- A release from before this one does not know the dates. During an update to this version, and after going
  back from it, what is marked is open there. Nothing is deleted by it.
- A connected app that was given chosen collections keeps the ones that are closed, and reaches them again
  after a restore.
- Reports about the app stayed when an account was deleted, without its name. **Changed by #3652** (the owner,
  2026-12-25): they are deleted with the account, in the transaction that deletes its row, and
  `deleted_feedback_files` remembers their pictures as `deleted_collection_files` does a collection's files.

## Alternatives considered

- **A check at each entry.** There are more than a thousand, and the next one forgets.
- **Row-level policies that hide what is closed.** They do not bind the owner of the tables, and a closed
  collection has to be deleted and restored by somebody.
- **Moving a closed collection's rows elsewhere.** Restoring would be as large and as risky as deleting.
- **Dates on the collections of a deleted account.** Restoring would have to know which of them had one before.
- **Deleting files first.** A failure in the rows would leave a collection without its pictures.
