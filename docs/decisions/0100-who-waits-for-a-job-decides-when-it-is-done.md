# ADR-0100: Who Waits for a Job Decides When It Is Done

## Status

Accepted (#3623) and implemented by it. The issue sets the four classes, the order and the limits; how each
is built was chosen in it without the owner. Amends ADR-0097: decision 3 (the place kept in a lane), decision
4 (whose turn it is) and decision 10 (what the kept place means for the figures).

## Context

The background queues took the job that had waited longest, fairly between people (ADR-0097). Only the AI
reads of card pieces knew that some jobs are waited for and others are not. So somebody who pressed Generate
on one offer waited behind the two hundred offers they had asked for a minute earlier, and a reading of a
piece's condition that a person wanted stood behind those that were queued after a cut, in case.

## Decisions

### 1. Every job has a class, by who waits for it

| Class | Who waits | In the `priority` column |
| --- | --- | --- |
| `interactive` | a person looks at the screen until it is done | 10 |
| `soon` | a person wants what it makes, but does not look at the screen for it | 5 |
| `background` | nobody | 0 |
| `housekeeping` | nobody, and nobody would miss it for a day | -5 |

**It is who waits for this job, not what kind of job it is.** One offer's images are `interactive` when
somebody pressed Generate on that offer and `soon` when they asked for many at once. So the class is given
when the job is queued, and each kind has a default. It is a required field of every entry of the job registry
(`platform/jobs.ts`), so a job without one does not compile.

| Queue | Classes |
| --- | --- |
| Pictures, card scans, photos from the phone | `interactive` |
| Listing images | `interactive` for one offer, `soon` for many and for what a change asks for by itself; a Facebook lot's photo the same, by whether a page shows it |
| AI reads of card pieces | `interactive` when asked for on the piece, `soon` for a whole card, `background` after a cut |
| AI reads of conditions | `soon` when asked for or after a change to that piece, `background` after a cut or a pairing |
| Catalogue fill, rounds of a batch, mail, Delcampe's categories | `soon` |

The scheduled passes are `background` where what they bring is wanted the same day (marketplace reads,
reminders) and `housekeeping` where they clean up or write figures down. They are in no queue, so for them
the class only says what they are.

### 2. A higher class goes first, in everybody's queues

The class comes before the turns people take: inside a class they take turns as before. A job that is under
way is never stopped for a higher one.

Asking again for a job that waits **raises** it to the higher of the two classes and never lowers it. What is
given back to its queue, or tried again, keeps its class: it is a column of the row.

### 3. Nobody waits for ever

Higher classes may hold back the **next** job of a class for 10 minutes (`soon`), an hour (`background`) or a
day (`housekeeping`). A job that has waited for half of that is raised: it goes before the higher ones. The
other half is for the jobs that are still being done at that moment and for the other classes raised with it.

**A process never takes two raised jobs in a row** while something of a higher class waits, so the person at
the screen is behind one of them at most. Of several overdue classes it takes the one it raised least
recently. Which it was is kept in the process's memory, like whom it served last.

The limit is about the next job in line. A long line of `soon` jobs takes as long as it takes.

### 4. Places are kept for what somebody looks at

The place the reads of card pieces keep, in a process and in a lane, is for `interactive` jobs, and the lower
classes together never have more than the others. An overdue job may have a kept place when the ordinary ones
are full of `interactive` ones, since with a stream of those no other would come free.

### 5. Long work that nobody waits for is cut short

The hourly pass that reduces the photos of copies that have left takes 200 photos at most, and the rest an
hour later. It had no limit, and after an import of old sales it could
keep a process's cores busy for hours beside the listing images. A photo it could not reduce does not count,
so a broken one never keeps the others waiting.

### 6. Where the order matters, it wins

Card scans of a collection are numbered in the order they came (ADR-0097, decision 3), and all of them are of
one class. A queue whose jobs must be done in order has one class.

## What was not taken

- **A queue, or workers, for each class.** Idle workers for the high classes, and more to set up for somebody
  who runs the app on one machine.
- **Stopping a lower job for a higher one.** A reading or an image is a matter of seconds to a minute, and a
  paid reading that is stopped is paid for twice.
- **A score that grows with the time waited.** One number for class and age says nothing about how long
  anybody waits at most. A limit per class does.

## Consequences

- Three tables get a `priority` column with the default 5 (the reads of a piece's condition, the listing images and the
  Facebook lot photos); nothing else changes in the schema. The previous release ignores the column, and what
  it queues is `soon`. The reads of card pieces had the column already, and their numbers stay.
- The holder of a claim says the class of its job after the process, so every process can count the lower ones
  in a lane. A claim of a release from before that says none, and counts as a lower one.
- With several processes each keeps its own account of what it raised. So several raised jobs may be taken at
  about the same moment, one in each.
- The figures for an autoscaler are counted by the same rules, except that an overdue job may have a kept
  place: that is one job, and only while the lane is full of others.
