# ADR-0097: Several Workers Share the Background Work

## Status

Accepted (#3531) and implemented, by the issues of the milestone *Several workers at once*: decisions 1 to 5
and 7 to 9 in #3533 to #3537, 6 and the end of the second lease in #3538 and, for Allegro, in #3539, the
figures for an autoscaler (decision 10) in #3540, and the number of workers in the shipped compose file, with
what each costs and brings, in #3541.

The owner decided on 2026-12-22 that several workers of one installation work at the same time, and that
this is done now: one person must not hold up another, an autoscaler has to be able to help by adding
workers, and no worker stands idle as a mere reserve. How it is done was chosen in #3531 without the
owner. **Amended by #3724 (the owner, 2026-12-28): no fixed number of jobs for a collection, but fairness between
collections; one that works alone gets every worker.** That changes decision 3, the end of *Consequences* about
one collection, and what decision 10 counts. Amends ADR-0094 (decisions 4, 6 and 7, its last consequence,
and its rejected alternative *Several workers at once from the first day*) and ADR-0018 (decisions 2 and 3).

## Context

One process does all the background work, the one that holds the lease `background-work` (ADR-0094
decision 6). A second worker waits for it to stop. So work waits in one line for the whole installation,
whoever it belongs to, and adding workers changes nothing but the memory in use.

The lease carries more than it seems to. It is what makes a `running` row somebody's or nobody's: rows go
back to their queue when a process **gains** the lease, because no other can be at work then. With
several at work that moment never comes, and each job has to say for itself whether it is being done.

What there is today, read from the code on 2026-12-22. *Safe twice* means that a second run, after the
first or beside it, changes nothing for the worse; #3450 made that so for every queue.

**Queues**

| Job | Claimed by | After its process dies | Side by side |
| --- | --- | --- | --- |
| Listing images of an offer, and the photo of a captioned Facebook lot drawn from them | `queued` → `running` on the offer's row | drawn again from the start; the images are replaced as a whole | different offers, yes; the two photos of one offer, in order |
| Card scan prepared | `queued` → `preparing` | prepared again; the sheet and *done* are one transaction | different collections, yes; within one, in order: cards are numbered, a back joins its front, and a scan is compared with those before it |
| AI read of a tile, of a tile's condition, of a photo from the phone | `startedAt` on the read's row, asked again before each paid request | read again, and the interrupted request is paid for twice | yes, within what one key is asked at once (4 and 1 kept for a tile somebody asked for; 2; 4) |
| Catalogue fill with AI | `startedAt` on the run | goes on where it stopped: a batch leaves the run as it is recorded | one per collection |
| Rounds of an AI batch | nothing: it looks for a collection with something due | goes on; a batch taken by the provider is never sent again | one per collection |
| Mail to the collector | `queued` → `sending`, the attempt counted | sent again under the same idempotency key | possible, but all of it goes through one account at the provider |
| Delcampe's categories, *Read it now* | a lease of its own (#3453) | the next pass reads what is missing | no: one slow walk through somebody else's site |

**Scheduled passes**, each on a timer of the process that holds the lease: the hourly sweeps (unsaved
photos and scans, images of closed offers, retained scans, photos of departed copies, link visits,
feedback pictures), the value snapshots, the auction reminder, the pruning of job timings, Delcampe's
categories once a day, and Allegro's sync and event poll. All are safe twice. Two of them guard more
than that: the reminder claims the day in the transaction that queues the mail, and Allegro's two claim
the collection for as long as it is read, without renewing the claim, and take it from anybody after ten
minutes.

**One-time passes**, when the lease is gained: Facebook post texts and titles, recorded piece values, and
the hashes of old scans. All look for what is still missing and do that.

**In every process**, about the process itself: the sweep of its local cache and the event-loop sample.

## Decisions

### 1. Every process that works takes jobs, and each job is claimed on its own

A claim is a row of the `lease` table, one per job in hand: its name is the queue, the collection and the
job, its holder a name that no other claim has, its end by the database's clock. It is written in the transaction
that moves the job from *queued* to *running*, so no job says *running* without one.

- **Taking a job is a look and then a conditional write.** The look reads across collections, the write
  acts for the job's own (ADR-0095). Whoever loses the race looks again at once; today some queues
  answer "nothing to do" then. A job whose row somebody else has locked is passed over, never waited for.
- **A process renews all its claims with one statement** every 10 seconds, for 30, and counts on none for
  its last 5 (the times of ADR-0094's lease). It deletes a claim after the job's outcome is written.
- **A job whose claim has ended goes back to its queue.** Every working process looks for such jobs as it
  polls. The write is conditional on the very claim it read, so a job taken again in the meantime stays
  where it is.
- **A claim does not promise that a job runs once.** A process can stall past its end and finish anyway.
  So the rule of #3450 stands for every job: what it writes at its end is conditional on the row still
  being the one it claimed, and an AI read asks before each paid request.

No table is added and no column: `lease` already says who holds what and until when, belongs to the
installation, and is known to the restricted database role.

### 2. A job that keeps killing its worker is given up

With one process, a scan too large for its memory stops one process again and again. With several it would
go round and stop them all, and hold up everybody that way. A claim's `term` counts how often the job was
taken since it last ended properly; giving a job back at a stop deletes the claim and so does not count.
**A job whose process has died in the middle three times is not given to a fourth:** it ends as failed, in
words that say so, and can be started again by hand where its queue offers that.

### 3. What must not run beside each other shares a lane

A lane is a set of jobs of one queue of which only so many may be in hand, in all processes together:

| Queue | Lane | At most |
| --- | --- | --- |
| Listing images, Facebook lot photo | the offer | 1 |
| Card scans | the collection's card (the whole collection until #3724) | 1 |
| Catalogue fill; rounds of a batch | the collection | 1 each |
| Mail | the installation | 1 |
| Delcampe's categories | the installation | 1 |

*Amended (#3724; the owner, 2026-12-28).* **A lane is for what would come out wrong side by side, never a
share of the workers.** AI reads had lanes of their collection too (4 of tiles and 1 more for a tile somebody
asked for, 2 of conditions, 4 of phone photos), so that one key was not asked more at once than one process
had asked it, and so had the work on pictures (2) and the card scans (1). With them another worker brought a
collection nothing, and its long queue did not count as work for one (decision 10), so none was added. Those
lanes are gone.

- **What protects an AI key is the provider's own answer.** An account's limits differ and change, so no number
  here fits all. A key that is asked more than its account allows is told when to come back (`retry-after`): the
  read waits until then without losing a try, and so do the collection's other reads in that queue. Six workers
  with 30 reads at once ask a few hundred times a minute, and the smallest account that pays may ask 4,000 times.
- **The month's limit is asked before each request, as before.** The reads that are out when it is reached still
  finish, so it can be passed by what they cost: cents, and a few more with more workers.
- **A card's number is given as its scan is taken**, not when it is ready, and the order's fronts whose uploads
  were opened before it get theirs with it. So the numbers keep the order in which the files were chosen, also
  when a later one arrives first. A scan that never becomes a card leaves its number unused, and one that is
  prepared again keeps it.
- **A scan waits only for its own card**: a back for its front, and a second scan of one side for the first.
- **Of two alike in preparation at once, one becomes the card and the other is held** and names it (#3273). Each
  writes what it looks like on its row, under a lock of the collection's, before it goes on.

The place in a lane is counted in the claim's transaction, under a lock on the queue's jobs of that
collection. It ends with the transaction and is tried, not waited for: a process that stands still in the
middle of a claim holds up those jobs and nothing else. A job whose claim has ended keeps its place until it
is back in its queue, so that the next one of the lane never overtakes it (added with #3535, which found it).

The offer's lane needs no count: an offer has at most one row for each of its two photos, and taking one
passes over an offer whose other is running (#3534).

### 4. People take turns

Within a queue the next job belongs to, in this order:

1. what somebody asked for, before what waits by itself (AI reads of tiles only, as today; since
   ADR-0100 the class of the job, in every queue, with a limit on how long that holds others back);
2. the person with the fewest jobs of this queue in hand, in all processes;
3. of those, the person this process has served least recently;
4. within a person, their collections by the same two rules;
5. the job that has waited longest.

So whoever has one job waiting is behind at most one job of each other person, however long the others'
queues are, and somebody who is alone has every worker, since #3724 for one collection as well. The second
rule reads the queue, and since #3724 it is asked again as the job is claimed: processes that look at the same
moment see the same, and would all serve the same person. Until then the lanes hid that. The
third is kept in the process's memory: a restart forgets it, and that costs somebody one turn.

### 5. How much one process does at once does not change

One scan, one offer's images, up to five tile reads, and so on, as today. The heavy work is bounded by
memory: a worker that prepares a large card scan takes about 420 MB. **Capacity grows by adding workers,
not by making one do more**, so a worker's memory can be planned for. The slots of a process and the
lanes of the installation are two limits, and both hold.

### 6. A scheduled pass belongs to whoever takes it when it is due

A pass has a lease of its own. Every working process asks for it, and the one that gets it runs the pass,
renewing meanwhile. At the end it sets the lease's end to the time the pass is **next due**, counted from
its start. So a pass runs once per interval however many processes there are, different passes run in
different processes, one whose process died is begun again half a minute later, and a restart no longer
repeats an hourly pass that has just run.

*As built (#3538): a process that is told no asks again when the lease ends, not every 30 seconds. A pass is
then on time, also one that is due every minute, and a process that has nothing to do asks twice per pass
and interval. A pass that took longer than its interval lets the turns go by that it took, as it did when
one process's timer made it.*

**The one-time passes** take a lease in turn: a process that finds one taken waits for it and then runs it
itself, which is one query when nothing is missing. It takes no jobs before those that are waited for
today are done.

*As built (#3538): **mail** is a shared queue whose lane is the installation's and holds one, and people take
turns in it. Delcampe's pass on request needs no claim: its own lease (#3453) keeps it to one, whichever
process takes it.*

**Allegro is read one connection at a time, and different connections side by side.** Its two passes go
through the collections one after another today, so somebody's long list of orders holds up everybody
after them. Each collection becomes due by itself, with a lease of its own, and a process reads a few of
them at once. The claim on the collection's sync state stays, because *Sync now* is a request and takes
no lease. What is asked of Allegro, and how often, does not change.

*As built (#3539): the lease is `pass/<id>/<collection>`, and a process reads up to three accounts at once in
each of the two passes. The claim is renewed by whoever holds it, *Sync now* too, and is then only as long
as a lease, so an account whose process died is read again within half a minute and not after ten. The row
needed no column for that: a claim has always ended ten minutes after its `startedAt`, for older versions
too, so `startedAt` is written as far back as leaves it half a minute.*

### 7. Beside a version that knows one lease only

Such a version puts **every** running job back when it gains `background-work`. It must not gain it while
others are at work, and they must not work while it does.

So the processes that share the work hold `background-work` **together**: they take and renew it under one
name of a holder, `shared:<generation>`, instead of the id of a process. To the older version it is
somebody else's lease, which it waits for as it always did, and while an older version holds it the newer
ones wait. No change to the older version is needed. The **generation** is a number in the code, raised by
a change after which two versions must not share the work; processes of different generations then keep
each other out in the same way. Most updates do not raise it, and the old and the new version work side by
side.

Each working process also has a row that says it is there. The last one to stop sees that no other is
left and ends the shared lease, so the next version does not wait for it.

A running job with no claim at all was taken by an older version. It goes back to its queue when a process
begins to share the work, as today.

### 8. A stop hands back the jobs, and there is no work to hand over

A process told to stop takes no more jobs, finishes what it has within the time of ADR-0094 decision 4,
puts the rest back conditional on its own claims, and deletes them. It tells the others of each job that
is done or back, so they take those at once, and what had waited for their lane. After a
kill the claims end by themselves, within 30 seconds, and nothing else waits meanwhile. Removing a worker
is therefore safe at any moment.

### 9. Every working process hears of new work

Each of them listens on a connection of its own (ADR-0094 decision 7). A process that queues work looks at
the queue itself, if it works and has a slot free, and tells the others; the ones that find nothing left
go back to waiting. The poll stays the guarantee. `STAMPORAMA_BACKGROUND_JOBS=off` means what it means now.

### 10. The number an autoscaler reads

For each queue, from the database at the moment of asking:

- **waiting**: jobs another worker could start now. Not among them: what is not due yet, a back whose
  front is on its way, AI reads that are paused, and whatever would find its lane full. A worker added for
  those would stand idle. One collection's long queue counts in full since #3724;
- **oldest**: for how long the first of them has been able to start, in seconds;
- **in hand**: live claims.

A worker answers them at `/metrics` on its own port, next to the health addresses, as plain text in the
Prometheus format. They are counts, and name nobody. Every worker gives the same answer, since it is
the installation's and not its own. The advice that goes with them: add a worker while the oldest job has
waited longer than somebody should, take one away when nothing has waited for a while, and never go below
one, because the scheduled passes need somebody to take them.

*As built (#3540): the three are `stamporama_queue_waiting_jobs`, `stamporama_queue_oldest_waiting_seconds` and
`stamporama_queue_jobs_in_hand`, each with the queue's id. A job that is tried again counts from when it was
due. One that had to wait for its lane counts from when it was queued, because nothing records when the place
came free, so the age jumps for the moment before it is taken: act on an age that lasts. A dead process's jobs
are in hand until they are back in their queue. Where a figure cannot be read there is no answer at all, for a
missing queue would look like an empty one. The worker reads them at most every five seconds.*

*One figure to go by (#3595): `stamporama_workers_wanted`, how many workers could be busy now, and the advice is
to follow that instead of the oldest wait. The wait is 0 as soon as every job is in hand, so it calls the
workers that are busy too many. The plain sum of the jobs asks for too many: one worker does five reads of card
pieces at once. So for each queue it is waiting plus in hand, divided by what one worker does at once and
rounded up, and of the queues the largest, since a worker does them side by side. The queues that work on
pictures are added together, because there it is the cores that are short. It may be one too low for a moment:
one of the five places for reading pieces takes only what somebody looks at (ADR-0100), and the figure counts it as any
other.*

The history of these figures is another matter and stays with #3509, which writes them down every five
minutes. It reads them from the same function. An autoscaler does not read the history: it is five minutes
old.

### One process, nothing set

It takes every job, every pass and every lane by itself, with the same slots as today, and has nobody to
wait for: restarted, it holds the shared lease at once, where today it waits for its predecessor's to end
after a kill. The cost is one or two small statements every ten seconds.

### In steps

The mechanism comes first, with the AI's live reads on it. **What has not moved yet stays with one process**, under a
second lease that one of the sharing processes holds and that works as `background-work` did. Each
later step moves a queue or the passes, and #3538, the last of them, removed that lease. Each step raises the
generation, so no version meets another that moved less.

None of the steps needs a migration.

### Tested together

`tests/several-copies/` (ADR-0094 decision 15) then has to show, on the built app: two workers with jobs in
hand at the same time and no job done twice; one person's long queue beside another's single job; a
worker killed and a worker stopped in the middle of a job while the other carries on; a worker added
under load taking its share; and this version beside the previous release.

## Consequences

- Two people no longer wait for each other, except for a free slot, and there each waits a turn, not a
  queue.
- **One collection gained less than two, until #3724.** Its card scans were prepared one after another and its AI
  reads kept to the key's number. Both spread over all workers now, as its listing images did from the start.
- Copies of the app that serve pages and have `STAMPORAMA_BACKGROUND_JOBS` unset all work, where so far one
  did. Whoever runs workers sets it to `off` there; the documentation says so.
- Every working process keeps one more database connection than its pool, to listen.
- Workers read files that others wrote: they share the data directory, or photos are in cloud storage and
  the processes that serve pages have background work off (ADR-0094 decision 10). Nothing new.
- The names in `lease` carry meaning, and no foreign key ties a claim to its job. A claim left over by a
  deleted job ends by itself, and ended claims are pruned.
- After a kill, somebody waits up to half a minute for the job that was in hand. Everybody else waits for
  nothing.
- An update that raises the generation leaves the new workers waiting until the last old one has stopped,
  as today. The old ones work until then.

## How it was checked

The claims, lanes, turns, the shared lease and the return of ended claims were run as SQL against
PostgreSQL 16, with times shortened: five workers, four collections of three people, 250 jobs, a worker
killed or made to stand still in the middle of about one job in fifteen, three runs. Every job was written
once, no lane was exceeded, and nothing was left claimed. A job ran beside itself only where a worker had
stood still past the end of its claim, and there the late result was refused. Giving a job up (decision 2)
did not come up. That was a model, not the app: the issues bring the tests.

What the app does was measured in #3541, with its image and the shipped compose files on a machine of 4 cores
that also ran the database, one run each. Four people sent a card scan each (189 MB, 9921 × 14031 pixels) and
asked for the images of eight offers each (four photos in one), first the one, then the other, then both at once:

| | 1 worker | 2 workers | 3 workers |
|---|---|---|---|
| Four card scans | 17.8 s | 10.0 s | 10.2 s |
| Images of 32 offers | 36.9 s | 29.1 s | 24.6 s |
| Both at once | 40.9 s | 29.1 s | 30.5 s |
| Memory of each, nothing to do | 220 MB | 220 MB | 220 MB |
| Memory of each, at most | 800 MB | 740 MB | 730 MB |
| Database connections, `app` included, at most | 16 | 22 | 28 |

Memory goes with what one worker does and not with their number, so each needs the same room. One scan took
420 MB, one offer's images after another 680 MB, and a few seconds after the last job each worker was back at
about 200 MB. On one machine the second worker is worth having and the third is not, because preparing one
picture already uses several cores. Work that waits for somebody else's answer, as AI reads do, needs none, and
workers on another machine bring cores of their own.

## Alternatives considered

- **Columns on each queue's table** (whose, until when) instead of rows of `lease`. It is where one would
  look first, and the job and its claim could never part. It needs a migration of nine tables, which would
  wait for the ones already queued (#3467 to #3473), and nine places to renew. If the names in `lease`
  prove a nuisance, a table of claims can follow later without changing anything decided here.
- **A lease per process and the process's id on each job.** Fewer rows to renew, but the same columns on
  the same tables, and a job could not be lost without the whole process.
- **`FOR UPDATE SKIP LOCKED` held while the job runs**, so that a dead process's jobs are free at once. It
  keeps a transaction and a connection open for minutes per job, and a connection pooler or a network
  break ends the claim without the worker knowing. ADR-0094 turned an advisory lock down for the same
  reason. A lock that ends with the claim's short transaction (decision 3) has neither trouble.
- **A queue library on PostgreSQL, or a broker.** The rows are also what the screens show (ADR-0018
  decision 1), and every rule here about lanes, turns and money would still have to be written. A broker is
  one more service in every installation.
- **A fixed share per worker**, by collection or by kind of work. Nothing to claim, but a worker whose
  share is empty stands idle, and every change in their number moves the shares.
- **One process that hands jobs out to the others.** It has to be replaced when it dies, which is the
  single lease again.
- **First come, first served, with more workers.** Simpler, and one person's hundred offers would still
  fill every worker.
