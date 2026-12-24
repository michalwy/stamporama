# ADR-0101: What the Background Jobs Do Now Is Written Down

## Status

Accepted (#3636) and implemented by it. That there is such a table, what may never be in it and that a program
beside the app may read it is the owner's decision (2026-12-24), recorded in the issue. How it is built was chosen
in it without the owner.

## Context

The administrator's panel counted what waits in a queue and what is in hand, and the job runs say how long a
finished job took. Nobody could see which jobs run at this moment, which come next, and in what order. The
tables of the queues do not say it either: some keep no time at which a job began, a claim says who has a job and
not since when, and nothing at all tells a scheduled pass that runs from one that is due later.

A monitoring program may want to show the same. It must not get at the tables of the collections for that.

## Decisions

### 1. One table with the latest picture, and no history

`background_jobs_now` has a row for each process that works, with what it has in hand, and one row, `queues`, with
what stands in the queues. Each is written over every ten seconds. A process says what it runs because only it
knows; whichever process is first when it is due reads the queues, for all.

A picture is one JSON value, so a reader never sees half of one, and it costs two small updates every ten
seconds. Rows for each job would be deleted and written anew all day.

### 2. It says nothing of what a job is about

Only what `jobs-now-rules.ts` has: the job's name, its kind, state, place, class, when it was asked for, when it
began, until when it is put off, and which attempt it is. **No name of a person or a thing, no address, text, file
name or error, no parameter, and no identifier** of a job, a thing, a person or a collection. A check on the table
refuses any text that is not in the form of a name of a job, a class or a time, and a test holds the picture to
its fields. So the table can be opened to a program that may read nothing else.

It still tells something: in an installation of one person, a job is that person's.

### 3. The place is found by the code that takes the jobs

`firstInLine` (`platform/turns.ts`) asks `inTurn`, which chooses a worker's next job, again and again, as if a
place came free after each. So classes, raised jobs, turns between people and a queue's own order count as they
do in fact. It is what would be taken if nothing new came. What a process remembers of whom it has served, and
which lanes are full, are left out: the real order can differ by a turn.

### 4. Ten of a queue one by one, and all of them counted

A long queue is thousands of rows. The counts are of all the jobs that wait, lanes or not, unlike the figures for
an autoscaler (ADR-0097, decision 10), which are of those another worker could start.

### 5. Three states

`running`, `waiting` (it starts as soon as there is a place) and `later`: put off after an attempt until a time,
or on hold while something else has to change first, which has no time. On hold are the AI reads that a limit, a
setting or a key keeps back, a back whose front is still on its way, a photo that is made of others which are being
made, a catalogue fill of which it is not known whether a batch went out, and all mail while no provider is set up.

A job asked for ahead of time is left out until its time has come, because such a time can say something about
people. A scheduled pass is in the picture only while it runs. What waits in a closed collection is left out,
because none of it is taken.

### 6. Old is said, not hidden

The picture carries the time it was read, by the database's clock. A process that has said nothing for as long as
a lease lasts, half a minute, is gone, and its row counts no more; one that stops takes its row with it. When a
queue cannot be read, or nothing works any more, the row of the queues is not written, and grows old.

The two passes that write the picture run every ten seconds, so they leave no run on record and are not in it
(`unrecorded` in `platform/jobs.ts`).

## What was not taken

- **Reading it from the queues when somebody looks.** It cannot say what runs and since when, and a reader beside
  the app would have to read the tables of the collections.
- **A column in the claims.** A claim is held by a name and says nothing else; passes have none that says they run.

## Consequences

- One new table, nothing else in the schema. The previous release does not know it. While both versions work, what
  the previous one runs is missing from the picture.
- A new queue says what stands in it (`standing` in its spec), or it does not compile.
- What is seen is up to ten seconds old, and a job of a few seconds may never be seen. It is among the runs on
  record afterwards.
