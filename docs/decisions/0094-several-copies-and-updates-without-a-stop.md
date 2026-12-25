# ADR-0094: Several Copies of the App, and Updates Without a Stop

## Status

Accepted (#3442) and implemented, by the issues of the milestone *Several copies and updates without a
stop*: decision 1 in #3448, 2 to 4 in #3447, 5 and 12 in #3459, 6 in #3450, 7 in #3454, 8 in #3452 and
#3453, 9 in #3445, #3449 and #3451, 10 in #3455, 11 in #3456, 13 in #3446 and 14 in #3458. #3460 runs it
all together (*Tested together*, below).

The owner decided on 2026-12-21 that what assumes one process is dealt with first, that updates keep
downtime to a minimum, that migrations are a step of their own rather than part of the start, that
nothing built now may block running on several servers later, and that every change is safe for an
installation that changes nothing. The mechanism was chosen in #3442 without the owner. Amends
ADR-0018 (decisions 2, 3 and 6, and its consequence on replicas) and ADR-0011 (decisions 8 and 9).

Amended by [ADR-0097](0097-several-workers-share-the-background-work.md) (#3531 to #3538): several workers
share the work, each job and each pass under a claim of its own, instead of one process at a time. **That
replaces decision 6**, and with it what decisions 4, 5 and 7 say of *the holder* and *the lease*.

## Context

An installation runs one process, which serves requests and does the background work. Updating it
means stopping it and starting the new version. This is what tied the app to one process, read from
the code on 2026-12-21:

- **The start migrates.** The compose file's command is
  `sh -c "pnpm prisma:migrate:deploy && pnpm start"`. Two copies starting at once race, and a
  migration that fails shows only after the old version has been stopped.
- **The server never hears the stop.** The shell, or the `pnpm` script, stays in front of the server
  and does not pass `SIGTERM` on. Measured with the image's own scripts: a stop takes the full ten
  seconds and ends in a kill, which cuts off requests and jobs. The same server started by `node`
  directly stops in 0.4 seconds.
- **Nothing says "ready".** The health check fetches `/`, which answers before the database does.
- **A start takes over running jobs.** Each queue puts its `running` rows back to `queued` at the
  start (ADR-0018 §3), which steals live jobs from another copy. The periodic passes guard against
  overlap within one process only, and four one-time data passes run at every start.
- **State in one process's memory:** the app's rate limits (`rate-limit.ts`) and the sign-in
  library's own, the progress of generating offers and of AI reads, and Allegro connections being
  made.
- **Work inside a request's process:** filling catalogue data with AI, identifying a photo, sending
  the rounds of an AI batch and *Read it now* for Delcampe's categories. It runs there even with
  `STAMPORAMA_BACKGROUND_JOBS=off`, is lost when that process stops, and two processes can do it
  twice.
- **Files on one machine:** the parts of a card scan (ADR-0011 §8), and an index of the local cache
  that is a table (ADR-0011 §9), so it names files another copy may not have.
- **Refreshing the Allegro access token takes no lock.** Two refreshes at once can send the same
  refresh token twice, and any refusal marks the connection as needing to be made again. One process
  can do this today: the sync, the event poll and a person's action each refresh for themselves.

## Decisions

### 1. Migrating is a step, and a command of the image

`pnpm migrate` applies the migrations and exits. The shipped compose file runs it as a one-shot
`migrate` service, and `app` starts only once that has succeeded. A process that serves requests
never migrates.

An installation whose own start command still says `pnpm prisma:migrate:deploy && pnpm start` keeps
working: both commands stay in the image. It gets neither the separate step nor the clean stop until
its start command changes.

### 2. The image starts the server directly

The image's default command is `node node_modules/next/dist/bin/next start`, with no shell and no
package manager in front, so the server receives `SIGTERM`.

### 3. Two health addresses

Both need no sign-in and say only the status:

- `GET /api/health/live`: `200` while the process answers. It reads nothing.
- `GET /api/health/ready`: `200` once the database answers and holds every migration this build
  ships, `503` until then. Migrations the build does not know do not make it unready, because of
  decision 13.

File storage is not part of readiness: a bucket that is slow for a minute must not take every copy
out of service at once. The compose file's health check uses the ready address.

### 4. A clean stop

On `SIGTERM` the server accepts no new connections, finishes the requests in hand and exits, which
Next.js does by itself once the signal arrives. Background work stops claiming, gives the job in
hand a limited time to finish, puts an unfinished one back in its queue, and gives the lease back
(decision 6). The shipped files allow 30 seconds to the app and 40 to a separate worker.

This is a courtesy, not the guarantee. A killed process does none of it, and what recovers its jobs
is still the requeue.

### 5. One process by default, a separate worker by choice

With `STAMPORAMA_BACKGROUND_JOBS` unset, one process serves requests and does the background work,
as today. An installation that wants them apart sets it to `off` for the processes that serve, and
runs the same image with the worker's command. The worker runs the same job list, answers the two
health addresses, and is ready whether or not it holds the lease, so a new one can start before the
old one stops.

A separate worker by default was not chosen: it is one more container and more memory for every
installation, and only one that runs several copies gains by it.

### 6. One process works at a time, under a lease

*Replaced by ADR-0097. It stays here as the reason for what followed.*

A row in the database says which process does the background work: a random id of the process, a term
number that grows by one with each new holder, and an end time by the **database's** clock. The
holder renews it every 10 seconds for 30. Another process takes it when it has ended or was given
back.

- Queues, periodic passes and one-time passes run only in the holder.
- `running` rows go back to `queued` **when a process gains the lease**, never at a plain start.
- A holder that cannot renew stops claiming before its time ends. It asks for the lease again only
  when it has no job in hand.
- A process that is not ready (decision 3) does not ask for it. A new version started before its
  migrations have run would otherwise take the work from the old one and fail at it (#3460).
- A one-time pass at the start therefore runs in one process, and another copy may serve requests
  before it has finished. Code has to accept a row such a pass has not reached yet (decision 13).

The lease does not promise that a job runs exactly once: a process can stall, lose the lease and
finish anyway. It does not have to promise it, because ADR-0018 §3 already demands that a job can be
run again.

Two jobs are about the process they run in, not about the installation, and run in every process
outside the lease: the sweep of the local cache, and the sample of how long the event loop was
blocked, which also has to say which process it measured.

### 7. A process that queues work wakes the one that does it

`kick()` starts the work at once when its own process holds the lease. Otherwise it sends a
PostgreSQL notification, which the holder listens for on a connection of its own. The existing poll
stays as the guarantee: a connection pooler that drops notifications costs seconds, not work.

### 8. Work a request starts is queued or claimed

The four kinds of work named in the context become rows: queued for the background process, or
claimed before they start so a second process leaves them alone. A page that waited for the result
reads the row. Whatever a job needs later (the picture to identify, for example) is stored with it.

*The AI's work is three queues (#3452): the batch worker, which alone sends the rounds of a batch and
collects them, the catalogue fill's and the photo's. Money decides how each is taken over.*

- *A **batch** is a row before it is sent (`sending`), written in the transaction that takes what it
  carries out of its queue, and learns the provider's id after it. The provider has no key that would
  make sending twice harmless, so the SDK's own retries are off for it, and a batch whose answer nobody
  saw is looked for in the provider's list after three minutes, when no request for it can still be on
  its way. It is recognised by the ids of its requests. Found, it goes on; not there under the same key,
  it was never taken and what it carried waits again; not there and the key has been replaced since, or
  no working key for 29 days, nobody can tell: it ends as failed, says so, and is not repeated.*
- *A **single request** cannot be looked up: its answer goes to the connection that asked and nowhere
  else. A photo whose read was cut off is therefore read again from the start, as a tile's is, at most
  three times.*

### 9. What a request relies on is in the database

- **Rate limits.** The app's fixed windows are counted with one `INSERT … ON CONFLICT DO UPDATE` and
  the database's clock. The sign-in library uses its own database storage.
- **Progress** of generating offers and of AI reads is a row, written by whichever process does the
  work and read by whichever answers the poll. *What an AI read is doing is a column of the read's own
  queue row, so whoever has claimed the read is the only one to write it (#3451).*
- **Allegro connections being made** are rows with the ten-minute life they have now. They were kept
  in memory on purpose, so that as few secrets as possible reach a table: the device code is
  therefore sealed with the installation's secret key, the `state` is stored as a hash and stays
  bound to the session (#2745), and a finished or expired row is deleted.
- **Refreshing a token** happens under a lock on the connection's row, and whoever waited for the
  lock uses the token the other has just stored.

**In each process's memory on purpose**, because a second copy costs little or nothing: the
sold-price ratio cache (another copy may show a figure up to five minutes old), the pause between
feedback notifications (at worst one more per copy), Delcampe's category cache (compared with a stamp
on each read), parsed fonts and ornaments, database and storage clients, and Next.js's own cache.

### 10. The parts of a card scan (changes #590)

ADR-0011 §8 keeps the parts of an upload on local disk whatever the storage backend. Its reasons,
taken one by one:

- *No uploads straight to the bucket, because the filesystem backend has nothing to sign.* **Stands.**
  The parts still come through the app, and both backends run the same upload code.
- *The storage interface gains neither `append` nor `compose`.* **Stands.** Parts are ordinary
  objects, put, read and deleted. They are joined where the scan is prepared, by streaming them into
  one local file, so nothing holds the card whole.
- *Routing a part through a bucket moves 400 MB for bytes that never needed to leave the machine.*
  **True only while one machine receives the parts and prepares the scan.** Behind several copies,
  one part can reach one machine and the next another, and the scan is prepared on a third. Then
  the bytes do have to leave the machine, and the transfer is the price of having no shared disk.
- *Storage needs no notion of a temporary object.* **It has one already:** photos dropped into a form
  and not saved yet are staged under a prefix of their own and swept after a set time. Parts use the
  same.

So local disk stays the rule. Parts go through storage only when the backend is a remote one **and**
the process that receives them leaves the background work to another
(`STAMPORAMA_BACKGROUND_JOBS=off`). The upload's row records where its parts are, so an upload begun
under one arrangement is finished under it. An installation of one process keeps today's path and
pays nothing. Several copies that each do the background work, or several copies on the filesystem
backend, need one data directory between them; the documentation says so. Implemented in #3455.

### 11. The local cache's index belongs to its directory

ADR-0011 §9 put the index of the local cache of remote objects in a table so that it survives a
restart. The files survive a restart too. The index is therefore read from the directory: size and
last use are properties of the files, and the cache sets the time of last use itself instead of
relying on the file system to do it. Each process keeps, bounds and sweeps its own directory. The
table `storage_cache_entry` stays, unused; dropping it is a destructive migration and waits for the
owner's decision. Implemented in #3456.

### 12. Configuration from the environment, two writable places

Everything an installation sets comes from the environment, the size of the database connection pool
included, because several copies share one server's connections. The app writes to
`STAMPORAMA_DATA_DIR` and to `.next/cache`, and nowhere else. The image check runs the image also as
an ordinary user on a read-only file system, so that this stays true.

With a remote backend nothing in the data directory has to outlive the container. Moving an existing
installation's files to such a backend therefore has to move every kind the app stores, not only
photos (implemented in #3457).

### 13. Expand first, contract later

During an update the old and the new version use one database, and a rollback runs the old version on
the new schema. So a release only adds: a new column has a default or may be empty, a new table is not
required by the old code, and nothing the previous release reads is renamed, narrowed or dropped. What
became unused is dropped in a later release, as a destructive migration with the owner's decision, as
today.

### 14. A page left open across an update

The build carries a deployment identifier, so a page from another version loads the new one at its next
navigation instead of mixing the two. A form or a button on such a page can still call an action the
server no longer knows. That gets one clear message, that Stamporama was updated and the page needs
reloading, instead of a general failure, and what was typed stays on the screen.

**Amended by #3661: such a page goes on saving.** Next.js makes the ids of the actions from a key it
invents for each build, so after an update the server knew none of them. The app gives it one key for
every build. That key is public on purpose: what an action may do is decided by the session and the
rights it checks. It would also encrypt what an inline action takes from its component, so there are no
inline actions. What the browser sends to each action is recorded in the repository, and a change an
older page cannot follow gets a new name for the action. The message stays for what still fails: an
action that is gone, and a part of the page's script the new version does not have. The page never
reloads by itself, and a save is never sent again by itself, since it may have run. When the page
is renewed after a save, an older page loads in full, and shows the new version. The first version with this
still refuses the pages opened before it, and so does going back to a version without it.

**Amended by #3666: no button of such a page takes away what another part of it holds**, a value shown
only once or text typed somewhere else. The button does its work, the page is not renewed, and the
message says that it has to be reloaded. With nothing to lose it loads the new version, as above.

### 15. Tested together

Each part has tests of its own. That they hold together is tested on the built app, in processes started
by the commands an installation uses (`tests/several-copies/`, #3460): two that serve and two workers on
one database, requests sent to either; a worker killed in the middle of a job; every copy replaced in turn
under load; and this version beside the previous release's published image, before, during and after the
migrations. It runs in CI with a time limit of its own, and the required integration check counts it.

## Consequences

- With one container, an update's downtime becomes the new version's start: migrations run while the
  old version still serves. With two copies behind a proxy that follows the ready address, there is
  none. Rolling one version out over another is the operator's business; the app provides the step,
  the addresses and the stop.
- Whoever maintains a compose file of their own has to copy the change to get the benefits. Release
  notes say what changes and that the old command still works.
- Requests under a rate limit write a row. The public pages and their photos are the busiest of them,
  and the pull request that moves the counters measures the cost.
- Several workers sharing the queues at once stay possible later: the claim is already a conditional
  update, and what would be missing is a lease per job instead of one for all.

## Alternatives considered

- **Redis, or a message broker**, for counters, progress and queues: one more service to run, secure
  and back up in every installation, for a load PostgreSQL does not notice (ADR-0018 §1).
- **A PostgreSQL advisory lock** instead of a lease row. It is tied to a connection: a pooler can share
  or drop it, and a connection that is half open keeps it after its holder has died.
- **Migrating at the start under a lock.** It removes the race and keeps the rest: a failed migration
  still shows after the old version has stopped, and every start waits for it.
- **Several workers at once from the first day.** The queues would need a lease per job, and every
  periodic pass a claim of its own. One worker is enough for the work there is.
- **A custom server around Next.js** for the stop. `next start` already finishes its requests once it
  receives the signal.
