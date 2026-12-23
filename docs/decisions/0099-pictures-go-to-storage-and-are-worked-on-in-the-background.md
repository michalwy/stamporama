# ADR-0099: Pictures Go to Storage and Are Worked on in the Background

## Status

Accepted. The owner accepted the way described here on 2026-12-22, after a 20 MB photo had stopped the app
twice over (#3573). Decisions 1 to 4 are #3577, decision 5 is #3578, decision 6 is #3579. How
each is built was chosen in those issues without the owner. All six are implemented. Amends ADR-0011 (how an upload is processed) and
ADR-0033 (where a card is cut).

## Context

A picture took one of several ways through the app, by what it was and where it was added:

- a card scan went up in parts, was joined on disk and prepared by a queue (#590, #1567);
- a photo of a copy, a stamp, an offer or a purchase was one request, held in memory whole and decoded in
  that request;
- proposing a cut, finding the piece under a click, cutting, turning a tile and pairing the backs again each
  decoded the whole scan in the request that asked for it.

So the process that serves everybody's pages did the heaviest work there is, at the moment somebody asked, as
often as they asked. The memory a decode takes is that of the pixels, not of the file: a 20 MB photo can take
most of a gigabyte. #3573 made the app do such decodes one at a time and refuse what does not fit. That keeps
it alive, and it still makes everybody wait, runs into the time a proxy allows, and gains nothing from a
worker of its own (ADR-0094).

## Decisions

### 1. A request puts a picture away and never decodes it

An uploaded photo is the body of its request and goes to storage as it comes in, a piece at a time. What is
checked on the way is its size and, from its first bytes, that it is a picture of a kind the app takes. It is
a row of `photo_upload`, like every unsaved upload, so what nobody comes back for is swept.

### 2. The work is a job: one table, one queue

`picture_job` holds what is wanted (`kind` and `input`), and later the result or why there is none. The queue
is a shared one (ADR-0097): any process that works takes from it, the app's own where there is no other. Two
at a time in a process and in a collection, so that a small photo does not wait behind a large card; how many
*large* decodes run at once is still the business of `decode-room.ts`.

The kinds are: make an uploaded photo's two sizes, propose a cut, find the piece under a point, cut, pair the
backs again, turn a tile. Preparing a card scan keeps its own queue, which goes one scan at a time in the
order they came.

### 3. The request waits for the answer, for a while

Whoever asks looks on, and the work nearly always takes a second or two. So the request asks for the job and
waits up to 20 seconds, less than any usual proxy allows, for its end. If that is not enough it answers with
the job's id, and the page asks again, by a route that waits in the same way. No screen had to learn a new
state, and nothing depends any more on how long a request may take.

What can be refused is refused before anything is queued, in the words the work would use.

### 4. A job ends in the transaction that writes what it made

A process can stand still, be thought gone, and finish after another has done its job. Both then try to end
it, and only the one it belongs to can: the other's transaction is undone with everything in it. So a cut is
made once and a photo is kept once, however often the work is done.

### 5. Looking closely at a scan reads pieces of it (#3578)

Zooming into a card scan decoded the scan for every view. Its preparation now also stores it in pieces, squares
of 2048 pixels at the scan's full size, and a view is put together from the few it shows. Tiles are still cut
from the original: the pieces are JPEGs, compressed a second time, good for looking and not for keeping.

- **The row says whether a scan has pieces** (`scan_sheet.piecesBytes`, `piecesOrientation`), so that whoever
  moves, counts or checks its files knows them without asking storage. A scan without them is read as before:
  one from before this, one with transparent parts, which a JPEG cannot show, and one whose pieces the server
  had no memory to make.
- **They are cut in the frame the file stores**, not upright. Turning a large scan upright holds all of it in
  memory (#3573), and a region is turned after it is taken as it always was.
- **They go when the scan goes.** A scan's files are deleted by its prefix, not from a list of their names.

A few pictures are still read whole in a request, and stay there:

| What | Its limit |
|---|---|
| A file attached to a conversation or a sale, for its thumbnail | 67 megapixels |
| A picture sent with feedback, made smaller for an agent | 10 MB, 67 megapixels |
| An album picture whose file says it lies on its side | 25 MB |
| A photo for the AI: a stamp to identify | 15 MB |
| A photo for the AI: a certificate | 10 MB |
| A photo for the AI: an auction lot | 5 MB each |

Each is one picture somebody sends now and then, nearly always a phone's photo, which is read in strips and
needs next to no memory. The rare one that has to be held whole waits its turn and is refused where it does not
fit (#3573). A job for each would mean storing the file, waiting for it and sweeping it, to protect the pages
from something that does not threaten them.

### 6. The file goes from the browser to storage where the storage can take it (#3579)

In parts, each to an address the app has signed, so that no size limit of a proxy stands in the way and no
byte passes through the app. ADR-0011's rule that callers never learn where bytes are stands: the way in
belongs to the storage interface, and a storage that has none is sent its files through the app, by the way of
decision 1.

This takes back what #590 decided against. Its reason was that large scans would then work on one kind of
storage only. They work on all of them here; what differs is who carries the bytes. How it is built is ADR-0011
decision 14: an S3-compatible storage and a disk have a way in, Google's has none. It is for photos and card
scans. Files attached to a sale, a conversation or a feedback report, and album pictures, go through the app.

## Consequences

- An installation whose web processes have the background work switched off
  (`STAMPORAMA_BACKGROUND_JOBS=off`) needs a process that has it on for photos and cuts too. It needed one for
  card scans before.
- Where one process does everything, nothing changes in how much memory it needs, and what changes for
  everybody else is that requests are not kept by it. A second process is what takes the decodes away from the
  pages.
- An uploaded photo is written to storage and read back once more than before.
- Work somebody asked for and then closed the page on is done all the same.
- A card scan takes more room in storage: about as much again as a JPEG of it, less beside a PNG. The storage
  total counts it.
- Scans already there are not cut into pieces afterwards. It would mean reading every one of them again, and
  most are finished with.

## Alternatives

- **Only more memory, and one decode at a time.** This is #3573, and it stays. It does not free the requests.
- **The page shows a state of its own while the work runs**, as it does for card scans being prepared. Right
  for work of minutes. For a second or two it would be five new states on screens where nothing is to be done
  meanwhile.
- **Decoding in a separate process next to each app process.** It would protect the app from a decode that
  runs out of memory, and it would be a third kind of process to run and watch, beside a worker that exists.
