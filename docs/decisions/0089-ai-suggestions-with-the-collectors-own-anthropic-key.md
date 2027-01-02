# ADR-0089: AI Suggestions Call Anthropic With the Collector's Own Key, Sealed, Under a Monthly Limit

## Status

Accepted, implemented in #3180 (settings, key, limit, ledger); #3181 (the tile shortlist) and #3182
(card counts, hit rate) build on it. Decided by the owner on 2026-12-13 after the assistant pilot of
#3158. It adds **one runtime dependency** (`@anthropic-ai/sdk`), **two tables** and one migration that
touches nothing existing. Amended by #3268 (§9), #3269 (§10), #3266 (§11), #3265 (§12), #3267 (§13), #3270 (§14) and #3271 (§15).

## Context

Identifying card-scan tiles is the slowest step after a scan. In the #3158 pilot a model reading a
tile against the collection's own catalogue, through the agent API, put the right stamp in a
five-row shortlist on every one of 36 tiles (tree top-1 97%, exact top-1 89%). The collector
identifies right after uploading scans, so the shortlist is worth most when it is **already there**
when a tile is opened — which an assistant in another window cannot do, and the app itself can.

That means the app calls a model provider on its own, for the first time. Three questions follow:
whose account pays, where its credential lives, and what stops the bill.

## Decision

### 1. Anthropic's Messages API, through the official SDK

The provider is Anthropic, called with `@anthropic-ai/sdk` (pinned exactly, as every dependency
here is). The SDK is the official client: typed requests and errors, retries with backoff on 429 and
5xx, timeouts. A hand-written `fetch` client would re-implement exactly those and drift from the
API. Models offered: **Claude Haiku 5.5** (the default, about 1.30 USD per 1000 tiles) and **Claude
Sonnet 5.6** (about 25 USD), the owner's choice to start cheap and move up only if the measured hit
rate asks for it (#3182). Ordinary requests, several tiles in parallel; no overnight Batch API — the
collector identifies minutes after the cut, not the next morning (owner, 2026-12-13).

**From Sonnet 5.5 to Sonnet 5.6 (#3439; owner, 2026-12-21).** Sonnet was 5.5 until then; 5.6 costs the
same per token and counts tokens the same way. A replaced model stays known (`REPLACED_AI_MODELS`) with
its label and prices, because the ledger, tiles' rows and batches still out name it; it is no longer
offered, and a collection that had chosen it reads with its successor (`currentAiModelId`) with no row
rewritten. Sonnet 5.6 can end an answer with `schema_enforcement_failed` — billed, but missing or
unfinished — so an answer is parsed only at `end_turn` and a tool call run only at `tool_use`; any other
stop is a read without an answer.

**A second read by Sonnet when Haiku is unsure (#3272; owner, 2026-12-15).** Haiku settles most
tiles at a fraction of the price; the hard ones are where Sonnet earns its price. So when the chosen
model's answer is unsure — **no row it called *most likely***, which includes *nothing fits* — the
tile is read once more, from the start, by Sonnet, and Sonnet's answer replaces the first one's AI
rows (ruled-out stamps stay out, as for any read). The likelihood word is the model's own, so this is
the model saying it is unsure, not the app guessing from the rows. One second read per read: the
second never escalates, and with Sonnet chosen there is nothing to escalate to. *Suggest again* on a
tile already read is read by the chosen model only — the collector asking again is not the model
being unsure, and it keeps the cost of a press where it was. The switch (*Ask Sonnet when Haiku is
unsure*, `AiSuggestionSettings.escalateWhenUnsure`) is **on by default**, the owner's decision. What
is sent is the same as for the first read (§3). Access is opened again before the second read, so
the switch, the key and the monthly limit are checked as before any call: past the limit the second
read is not made and the first answer stands; a second read that fails or does not answer leaves the
first answer standing too. Its ledger row is `purpose = "escalate"` at Sonnet's prices (about 0.025
USD a tile), so a month's tiles stay a count of `suggest` rows, the page shows the month's second
reads and their cost, and the hit rate (§8), scored on the tile's last read — the escalated one when
there was one — splits by the model whose rows the collector saw.

### 2. The collector's own key, in Settings, sealed

The key is the collector's own, created in the Anthropic Console, and the bill is theirs. It is
entered on **Settings → System → AI suggestions** and stored in `AiSuggestionSettings.apiKeySealed`
by `sealSecret()` under `STAMPORAMA_SECRET_KEY` — the Allegro client secret's mechanism
(ADR-0023), not a deployment variable (owner, 2026-12-13: a key changed in Settings needs no
change on the host). The rules are ADR-0023's:

- **write-only**: the key crosses from the browser once; no status, action or page returns it, not
  masked, not its last characters;
- **opened in one place**: `src/lib/ai-suggestions/access.ts` is the only module that calls
  `openSecret` on it, and only to build a client for a call about to be made;
- **per collection**, as every setting is.

Without a key the page offers *Add a key* and the rest of the app looks exactly as it did.

### 3. What is sent, and what never is

A tile read sends the tile's picture; the catalogue's area paths; the numbers, names, areas and
issues of the catalogue stamps its searches find (twenty rows a search) and of the issues it browses
(forty a browse, #3187), with the names of the checklists each found stamp is on (#3206); the
collector's own hint for that read, when they typed one (#3206); and the catalogue photos of at most ten stamps (`AI_VIEW_STAMPS_PER_TILE`,
#3181) — whether the model asked to look at them or a search narrow enough brought them (#3191). **Never** anything about buyers (but see *Buyers* below, #3269), contacts, prices, sales,
purchases or the collector's copies — not even how many copies of a stamp are held. The settings page says so in one
line. Anthropic does not train on API data.

A **translation suggestion** (§9, #3268) sends the collection's own texts to translate — each with
the kind of text it is and the languages wanted — and nothing else.

A **lot read** (§11, #3266) sends the lot's title and number, the platform's name, the seller's
description from the listing, at most six of the listing's photos (by their address, which the
provider fetches, or — uploaded in the app — scaled to 1568 px), the collector's grade names, and the
catalogue rows its searches find, as for a tile. Never the lot's figures (bids, ceiling), the seller
as a contact, or anything of the collector's copies.

A **catalogue fill** (§12, #3265) sends, for each stamp in the run, its own catalogue photo (scaled
to 600 px), its catalogue numbers, its issue's title, its area path and year, which of the four fields
to propose, and the collection's colour names. Nothing else of the stamp, its copies or its prices.

A **phone photo** (§13, #3267) sends exactly what a tile read sends, with the collector's photo
(cropped on the phone, scaled to 800 px) in place of the tile, and their hint. The prices, offers and
holdings the phone shows beside the answer are read on the instance and never sent.

A **certificate read** (§14, #3270) sends the certificate's photo (scaled to 1600 px) or PDF that the
collector picked, and the names and abbreviations of the collection's certificate kinds. Nothing of
the copy, its stamp, its value or its owner. The file is read once and not kept.

A **batched tile read** (§15, #3271) — a blind comparison or a no-hurry suggestion — sends exactly
what a live tile read sends, a round at a time. A comparison sends less: no ruled-out stamps, and
nothing of the identification it is scored against.

A **lot's photos** (§18, #3815; owner, 2027-01-02) are sent whole, each scaled to 2000 px, with the
catalogue's area paths; then, for the stamps the app could not settle itself, the same photo again with
what was read of each and the catalogue rows it could be. Never the price asked, the condition chosen, a
goal, a value or a copy: what the collector wants is worked out on the instance. A whole photo can show
more than stamps (a hand, a table, a seller's note), which a tile never does; the owner decided that.

**The tile's back (#3425; owner, 2026-12-20).** Until the condition mark check (§17) only a tile's
**front** was ever sent. The check sends the **back** too (800 px, as the front), when it is scanned
and the collection's *Send the back of a tile when scanned* is on — the owner's choice C of
2026-12-20, which amends this section. A back can carry an expert's pencil signature, a number or a
dealer's stamp; it is still only a picture of the piece. A condition read sends the tile's front
and/or back and its own fixed instructions, nothing else — not the mark, not the condition names, not
the catalogue. *Fill from names* sends the collection's condition names (and their translations),
abbreviations and symbols, nothing else.

**Buyers (#3269; owner, 2026-12-15).** "Never anything about buyers" now reads: **buyer message text
only, on the collector's press, no names or addresses**. Translating a buyer's message or drafting a
reply (§10) sends the words of the conversation log's messages — and nothing else of the contact or
the sale.

### 4. A monthly limit checked before every call, and a ledger it is checked against

Every billed call writes one `AiUsage` row — a key check, or one tile read with all its turns
summed — with its token counts and its cost at the list prices in `models.ts`, in micro-dollars,
rounded up; a tile read also its number of requests and how long it took (`turns`, `durationMs`,
#3191), which Settings shows as the month's typical read. Before a call, the month's sum (UTC calendar month, the provider's own billing period)
is compared with `monthlyLimitCents`; **at** the limit is over it. The starting limit is **5 USD**
(owner, 2026-12-13), editable on the page. It is the app's own fence; the collector is told to set
a spending limit in the Console as well, which the provider enforces whatever this app does.

### 5. A refused key is latched, a busy provider is not

Failures are classified by the SDK's typed errors, never by message text: 401/403 is `refused`,
402 is `billing`; both are latched on the settings row so the queue stops at once instead of asking
again per tile, and cleared by a call that works or a new key. 429, 5xx and connection failures are
`unavailable` and latch nothing.

### 6. The AI writes the shortlist and nothing else

What a read produces goes into the existing *It could be* list (`ScanTileCandidate`), marked as the
AI's; identifying stays the collector's click (#3181). Not for AI here, by the 2026-12-13 analysis
the owner agreed to: prices, offer texts sent to marketplaces, and verdicts on variants, watermarks
or forgeries.

### 7. A tile is read by a small tool loop over the collector's own catalogue (#3181)

The model is given the tile's picture, the catalogue's areas as paths in the catalogue's own order
(`Europe › Poland › Second Republic`, up to 400; #3187), and four tools: `search_catalogue`,
`browse_issues` and `view_stamps`, which are the Assistant's own `list_stamps`, `list_issues` and
`get_stamp_images` called in-process with the collection's context, and `submit_shortlist`, the
answer. It can write nothing; at most eight turns and a per-tile cost cap. Its answer is **checked
before it reaches the tile**: a ref it was not shown by a search or a browse is dropped (it cannot
suggest a stamp from memory), and so is a stamp the collector ruled out for
that tile (`ScanTileRuledOut`, written by ✕ and cleared by adding the stamp by hand). The answer
replaces only the tile's AI rows (`ScanTileCandidate.source = "ai"`, with rank, likelihood and
reason); the collector's own rows stay.

Considered and rejected: narrowing the catalogue in code first and only ranking a fixed candidate
list (the mockup's first wording). A collection's catalogue is not tagged by colour or design, so a
code narrowing would be a text search the model can do better itself, several ways in one read.

**Browsing issues (#3187).** Text search cannot reach a stamp whose entry has no words for its
design — most early stamps are an issue title and a catalogue number (the 1920 Polish uhlan, Fi 100,
is *Issue for the entire Territory after Currency Unification*) — and a span of years is too wide to
list stamp by stamp (Poland in 1920 is 801 stamps with variants). Issues are few: `browse_issues`
lists an area's issues in a span of years, forty at most, each with the refs of its first six main
stamps, flagged when one has no catalogue picture. Those refs count as shown, so the model can look
at them and shortlist them; the issue's name, searched, gives the rest. The browse sends no picture
and nothing about copies, so the ten-photo promise of §3 holds. An area may be named by its path or
its last part; the read resolves it to the area's id itself, so two areas of one name (*Officials*
under two countries) are told apart by their parents.

**Speed (#3191).** A read is mostly waiting on the model, a few seconds a turn, so the time a press
of *Suggest* waits is the number of turns, and the work is in cutting them and in not adding to
them. The model is told to make its independent calls in one turn — two searches, a search and a
browse — and the app answers a turn's calls side by side; a search that finds three stamps or fewer
brings their pictures with it (inside the same ten-stamp allowance, reserved synchronously so calls
answered together never pass it), saving the look the model would ask for next. The catalogue's
areas open the first message in a block of their own with a cache breakpoint, so from the second
tile of a collection they are read from the provider's cache with the instructions — three of the
four breakpoints a request may carry. While a tile is read the worker keeps a one-line account of
what it is doing (*searching “uhlan” in Poland, 1919–1921…*) in the app process, not the database:
it lives only as long as the read. The dialog follows its own tiles every second through a route
that reads just those tiles, rather than the whole order every four seconds, and shows that line.
Kept out: a lower effort or a smaller model (accuracy is the point of the read), and streaming (it
shortens nothing the collector waits for: the answer is one tool call at the end).

**The collector's hint, and tabs (#3206; owner decisions 2026-12-13).** *Suggest again* can carry
a line of the collector's own words — *only postage dues*, *from the 1970s* — for what they know
and the picture may not say. It is kept on the read (`scan_tile_suggestion.hint`, so the dialog can
quote it under the rows it produced) and never carried to another tile; a plain *Suggest again*
clears it. It goes to the model as a block of its own after the picture, normalised to one line of
at most 200 characters with the quotation marks stripped and then quoted, so it cannot close its
quotation; the instructions say a hint steers where the model looks and what it puts first but
changes no rule, tool or limit — the ten photos, the eight turns and the cost cap stay where they
are, because they are enforced by the app, not asked of the model. Separately, the model is asked
to notice a tab and its side, and each stamp a search returns names the collector's checklists it
is on, since a checklist (*with left tab*) often says what the catalogue entry does not.

The work is an in-process table queue (ADR-0018's shape, `scan_tile_suggestion`, one row per tile):
a front cut queues its open tiles when *When* is *after the cut*; four tiles are read at once, and a
fifth slot takes only a tile the collector asked about, so a press of *Suggest* never waits behind a
card being read (#3191); a tile opened in the dialog jumps the queue; only a tile still waiting is ever sent — one identified,
discarded or set aside meanwhile is skipped; a read blocked by the switch, the limit or a refused key is paused and resumes when that
changes; a busy provider is asked again a minute later, three times at most.

### 8. The hit rate is kept on the ledger, scored on the collector's own picks (#3182)

Every identification of a tile (all of them pass through `consumeTile`) and every correction of one
scores the tile's **last** finished read (a second read by Sonnet, #3272, when there was one) against the stamps the copy holds: `first`, `listed` or
`missed`, written as `outcome` on that read's `ai_usage` row. A suggestion is right when it is one of
the piece's stamps or the umbrella of one of them — the model is told to name the main stamp when
the picture cannot settle a variant — and a suggested variant is right only as itself. The settings
page counts the outcomes by the month of the read, beside that month's tiles and spend.

On the ledger rather than on `scan_tile_suggestion`, because deleting card scans deletes the tiles
and their reads, and the ledger row survives that (`tileId` is set null). The read keeps
`suggestedStampIds` because the tile's AI rows are gone by the time it is identified.

Considered and rejected: scoring against the AI rows still on the tile — the collector's ✕ would
then improve the score it is meant to measure.

### 9. Suggesting translations of the collection's texts (#3268; owner, 2026-12-15)

Where the collector translates their own texts — the gap editor under a title preview and its
popover, the 🌐 dialog of an area, issue, stamp or checklist name, and the Settings dictionaries'
*In other languages* — a violet **✦ Suggest** asks the model for the empty ones. One request per
press (at most forty texts), **Haiku 5.5** whatever the tile model is, its answer forced into a
schema by structured outputs (`output_config.format`), so it parses or fails, never half-reads. The
request carries each text, its kind in words (*a stamp's colour, as philatelic catalogues name
colours*) and the languages wanted, which are only ever the collection's own languages; nothing about
buyers, prices, sales or copies. The answer is checked (`translate-rules.ts`: only an id and language
that were asked, once, on one line) and **put into the field unsaved** — the collector's own save
writes it on the path a typed translation takes, so a suggestion is never a write of its own. A
field already filled is never changed. Each press is one ledger row, `purpose = "translate"`, inside
the monthly limit; a refused key is latched as for a tile (`structured-call.ts`, the shared shape of
a one-request use). The button shows only with a key saved and suggestions on (`aiActionsAvailable`,
which does not open the key). Considered and left out: a glossary of the collection's existing
translations of the same kind — the issue allowed it, but the kinds live in eleven tables and the
names are short enough that the kind and the philatelic instruction carry the consistency.

### 10. Translating a buyer's message and drafting a reply (#3269; owner, 2026-12-15)

Under an entry *From the buyer* in the conversation log (ADR-0073), **✦ Translate** puts the message
into the collection's language and **✦ Draft reply** writes a reply in the buyer's language from the
collector's optional instruction. The owner decided (2026-12-15, recorded in #3269) that the text of
buyer messages may go to Anthropic, **without names or addresses**; this amends §3. What a request
carries is built only from the entries' words (`buyer-message-rules.ts`, pure): an entry's `quote`,
or its `summary` when no quote was kept; for a draft, up to ten earlier entries to and from that
buyer (that sale's, when the entry has one) — **never a note**, which is the collector's own
remark — the instruction, normalised to one line with its quotation marks stripped, and two language
codes: the collection's language and the contact's `language`. Never the contact's name, full name,
e-mail, phone, Colnect id, notes or Facebook profiles, nor the entry's link or attachments, nor
anything of the sale; an integration test asserts the request body carries none of them. What the
message itself says is the message — a name the buyer wrote into it travels with it, as the owner's
decision allows. Each press is one request (`callStructured`, Haiku 5.5, structured output),
`purpose = "message"` on the ledger. **Nothing is stored and nothing is sent to the buyer** (#712
unchanged): the translation is shown under the entry; the draft is shown with *Copy* and what it says
in the collector's language, and the collector logs it as his own entry if he wants it kept.

### 11. Reading an auction lot into proposed lines (#3266; owner, 2026-12-15)

**✦ Read lot** proposes what an auction lot holds: one line per stamp of the collector's catalogue,
with a quantity and a grade only where the description or the photos state one (one grade, the
grades left open, or unknown). The owner chose it on 2026-12-15 (recorded in #3266), which records
his decision on what is sent (§3). Two places offer it, both only with a key saved and suggestions on:

- the Assistant's **capture window**, after *Save lot*: the capture now also reads the listing's
  description and up to six photo addresses (Allegro: the `Description` box or `itemprop`, the
  JSON-LD `image`; Philasearch: the description paragraph and the pictures in the lot's column), and
  sends them to the instance **only when the collector presses Read lot** — never with the save;
- the lot's **contents dialog** in the app, where the collector pastes the description and picks or
  pastes pictures, for a lot captured earlier or added by hand.

The read is the tile read's loop (§7) with the same three catalogue tools and an answer of its own,
`submit_lot` (`lot-read-rules.ts`, pure; `read-lot.ts`), at most ten turns and a cost cap of six cents
on Haiku. Its answer is checked as a tile's is: a line naming a stamp no search returned is dropped and
counted, grades are matched to the collection's by abbreviation or name, repeats are added up. The
proposal carries what the goals say of each stamp (`loadSearchStampGoals`, the Find window's own) and
the three-figure recommendation for the lines as read (`recommendBidForLines`, the lot screen's own),
computed on the instance — no price leaves it. **Save lines** writes the ticked lines as the lot's
lines, replacing any it had: the same write as `set_auction_lot_lines`, without the review marker,
since the collector pressed it (`replaceAuctionLotLines`). Cancelling writes nothing; nothing bids or
watches. Photos are passed by address (the Assistant downloads nothing; a picture the provider cannot
fetch makes the read go again without the page's photos, said on the proposal) or, uploaded, as bytes
for the one request; neither is stored, and the lot keeps no description. One ledger row,
`purpose = "lot"`, under the same monthly limit.

### 12. Filling empty catalogue fields from photos, through the Batch API (#3265; owner, 2026-12-15)

**Catalogue fill** (Settings → AI suggestions) reads each stamp's own catalogue photo and proposes the
fields the collector has left empty: **denomination, colour, design and inscriptions**. The owner
chose it on 2026-12-15 (recorded in #3265), which records his decision on what is sent (§3). The
rules, all from the issue:

- **Only empty fields** are asked for and kept (`catalogue-fill-rules.ts`, pure). *Design* is the
  stamp's `name`; the colour is a row of the collection's colour dictionary, matched by name, or
  nothing. *Inscriptions* is a new optional text attribute, `Stamp.inscriptions`, on the same terms as
  `denomination` (never translated, not inherited), searched where the name is.
- **Nothing is written until accepted.** Answers come back as `ai_catalogue_proposal` rows. The review
  screen shows each stamp's empty fields and the proposal, grouped by issue; the collector accepts per
  row, per issue or all, with the fields ticked (the colour unticked by default), or rejects, which
  writes nothing. Accepting writes only fields still empty — one filled by hand since the run is left
  alone — and lists them in `Stamp.aiFilledFields`, shown as ✦ AI beside the value. A database trigger
  takes a field off that list when any later write changes its value, whoever makes it.
- **Through the Message Batches API**, at half price, answered within a day; Haiku 5.5 by default,
  Sonnet 5.6 on the card for one run. A run is at most 1000 stamps (with a photo, an empty field, and no
  earlier proposal), sent as batches of 250; one run at a time.
- **The monthly limit stops a run before anything is sent**: the run's most it can cost (a generous
  per-request estimate, halved) plus this month's spend must fit under the limit, or the run is refused.
  When a batch is collected, one ledger row is written for it, `purpose = "catalogue"`, at the batch
  price.

The batch layer (`batches.ts`) knows nothing of what a request asks: it submits a run's requests as
an `ai_batch` row, and the batch worker looks at open batches once a minute; when the provider
says a batch has ended, each result goes to the purpose's handler by its `custom_id`, and the
proposals, the ledger row and the batch's `collected` status are written in one transaction, so a
restart collects a batch again rather than twice. A batch is collected with the key whatever the
switch says (its cost is already incurred); without a working key it waits, and says so. The blind
model comparison and no-hurry suggestions (§15, #3271) are its next purposes.

Since #3452 (ADR-0094 §8) a run being prepared is a row too (`ai_catalogue_fill_run`, with the stamps
still to be sent), taken by a worker of its own, so a run whose process stopped goes on after its last
batch. A batch is recorded before it is sent and never sent twice, and the month's limit is asked for
again before each one leaves: a run that no longer fits stops there, and the card says why.

### 13. "What stamp is this?" on the phone — a loose read (#3267; owner, 2026-12-15)

A phone screen (`phone/identify`) reads a photo the collector takes — cropped to the stamp on the
phone — with **the tile read itself**: `readTile` takes a picture instead of a tile id (a *loose*
read), with the same tools, the same ten-photo cap, the same shortlist rules and the same prompt, told
only that the piece is a phone photo. The owner chose it on 2026-12-15 (recorded in #3267), which
records what is sent (§3), and decided that each row shows **the collector's own prices** — the main
catalogue value and open offers — beside held and the goals' mark, all read on the instance.

The read is started by a route (a photo can pass a server action's body limit), runs in the
background and is kept in `ai_photo_read` (status, readout, hint, a 320 px WebP thumbnail) with its
shortlist in `ai_photo_read_candidate`, so the screen follows it and a reload shows it again; only the
collection's latest twenty are kept, and one left `reading` by a restart is shown as failed after five
minutes. Since #3452 (ADR-0094 §8) the row is a queue with a worker of its own, and a read cut off is
read again: the picture as it is sent waits in a staged upload, deleted when the read ends. No second read by Sonnet (§1's escalation is the tile queue's). One ledger row,
`purpose = "phone"`, under the same switch, key and monthly limit; the screen and its start-screen
row are offered only with a key saved and suggestions on. The AI identifies and writes nothing.

### 14. Reading a copy's certificate (#3270; owner, 2026-12-15)

A copy's page offers **✦ Read certificate**: the collector picks a photo or a PDF of the copy's
certificate, and the model proposes the **certificate status** — one of the collection's certificate
kinds, matched by name or abbreviation, or the words it read when none fits — and the certificate's
**expert, number, date and verdict**. The verdict is a closed set the owner chose: *genuine*, *with
remarks*, *forgery*. The four details are new optional columns on the copy
(`certificateExpert`, `certificateNumber`, `certificateDate`, `certificateVerdict` with a CHECK),
shown on the copy page and typed by hand in the copy dialog as well.

A photo is sent as one image with a schema-forced answer (`callStructured`). A PDF is sent as a
document with **citations** enabled, so each value can show the page and passage it was read from;
citations cannot be combined with `output_config.format`, so the PDF is asked for five fixed lines
(`Status:`, `Expert:`, `Number:`, `Date:`, `Verdict:`) which `readCitedAnswer` reads, a line taking
the citations of every text block it overlaps (`callCited`). Both go to Haiku 5.5 at medium effort.

The read is started by a route (a scanned PDF can pass a server action's body limit) and answered in
the same request; it writes nothing but one ledger row, `purpose = "certificate"`, under the same
switch, key and monthly limit. The dialog lists each field beside the copy's value, ticks those that
differ, and **only Accept writes** — the ticked fields, through the ordinary copy update, which checks
the status belongs to the collection and the date and verdict again. Cancel writes nothing. Keeping
the certificate file with the copy was not decided, so the file is not stored.

### 15. Tile reads through the Batch API: Compare on my tiles, and no hurry (#3271; owner, 2026-12-15)

Two uses of the tile read (§7) at the batch's half price, for work nobody is waiting on:

- **Compare on my tiles** (Settings → AI suggestions): a model (Haiku 5.5 or Sonnet 5.6) re-reads up
  to 500 identified tiles (default 100, newest first; consumed, with a copy and a front picture —
  the picture is read off the copy it became). The read is **blind**: the same prompt, tools and
  limits as a live read, with no ruled-out stamps (what the collector ruled out speaks of the answer)
  and nothing of the identification. Each answer is scored against the copy's stamp — or its pieces —
  with `readOutcome`, so a picked variant counts for its umbrella as in §8. The run shows hit rate
  (first right, on the list), reads with no answer apart, cost per 1000 tiles and the time from start
  to the last answer, beside the live hit rate of the last 90 days per model. **Nothing is written
  to the tiles**, and the live model is not changed (owner, in #3271). One run at a time; it can be
  stopped, and what was back stays scored.
- **Suggest for waiting tiles (no hurry)** (a card's ⋮): the tiles the live entry would send go
  through the batch instead. Each tile's read says `batched` until its answer arrives, and the answer
  is put on the tile by the same `applySuggestion` as a live read. A tile identified, set aside or
  asked about again meanwhile is left as the collector left it: the batch's answer is dropped (its
  cost still goes on the ledger). A no-hurry read keeps the collector's ✕ as a live read does.

A tile read is a tool loop and a batch answers one request, so **each batch round is one turn**. The
round's answers are collected by `TILE_BATCH_HANDLER` (inside `pollAiBatches`' transaction, kept on
the read); `advanceBatchReads` then takes each read a turn further — its tools answered in-process,
in the same order of checks as a live read (refusal, cut short, answer, turns, cost cap) — and sends
the next round, a batch per collection, purpose and model, at most 100 requests each. Between rounds
the read's conversation is kept in `ai_batch_read.conversation` with **every picture replaced by a
reference** to the tile or stamp it came from, read again when the next round is sent; a picture
deleted meanwhile becomes a line saying so. Picture bytes are never stored. The rounds are sent by the
batch worker alone since #3452 (ADR-0094 §8), each recorded before it leaves and never sent twice.

**Ledger.** One row per read when it ends, for all its rounds: `purpose = "compare"` (with no
`outcome`, so a comparison never enters the live hit rate or the month's tile count) or
`purpose = "suggest_batch"` (scored on identification like `suggest`, counted as a tile). Both count
against the monthly limit, which is checked **before** a run or a card is sent against its estimate —
each tile at the dearer of the collection's typical live read of that model and the list figure,
halved, plus a quarter — and before every later round (a blocked round waits and says why). The
estimate is shown before a comparison starts and in the card menu's hint.

Kept: `ai_compare_run` (model, tile count, estimate, status) and `ai_batch_read` (one per tile and
use: its turn, conversation, last answer, tokens, cost, shortlist, outcome), both additive and deleted
with the collection; a read goes with its tile.

### 16. Whole sets from the reads already made (#3411–#3413; owner, 2026-12-20)

The tile reads of §7 are also put together into sets, by plain code and with **no new call**: a
checklist run starts each tile on the first row of its read when the run can assign that stamp
(#3411); a card shows the sets its waiting tiles' first rows make, grouped by issue, and opens each as
that placed run on the issue's checklist holding most of the suggested stamps (#3412); the checklist
picker names the issue the ticked tiles' reads agree on (#3413). Only a run opened from one of those
AI actions is placed and put in catalogue order (#3417); a checklist the collector picks by hand
starts as it did before, in tick order (#3433, the owner, 2026-12-20). §6 stands: every tile is still
checked and *Identify* pressed by the collector, and a placement the AI was less than sure of is
flagged to check. Nothing more is sent to the provider and nothing is stored. The owner chose this
(option B of the 2026-12-20 analysis) over one joint read per set with the checklist's pictures
(option C: more pictures than §3 promises, a new ledger purpose) — left for later if the hit rate
shows sets placed wrongly — and over identifying without the collector (option D).

### 17. Checking the collector's condition marks, never grading (#3425–#3427; owner, 2026-12-20)

A scan cannot tell U from CTO, or MNH from MNG, so the AI **never grades** and never proposes a
condition. It catches the **obvious** slip in a condition marked on a tile before it reaches a copy:
a tile marked MNH with a clear postmark, one marked *on piece* with no piece.

- **Traits, not conditions.** Conditions are the collector's own vocabulary, so each says what it
  means for the piece in five columns on `stamp_condition` (postmark, on piece / cover, perfin, gum,
  hinge; `any` says nothing and never contradicts). *✦ Fill from names* proposes them once from the
  names, abbreviations and symbols (a small call that sends only those; price columns are left out),
  and the collector saves. The model is asked only **what it sees**, trait by trait: seen, how
  clearly, and where. It also names an overprint it told apart from a postmark — not a face value
  that is part of the design — and the screen shows that only under a tile whose marked condition
  expects no postmark (#3791; owner, 2027-01-01). It never sees the marked condition.
- **What is read and sent.** A separate, small structured read per waiting or parked tile, after a
  cut, a back pairing or a turn, or on *✦ Check marks* for an older card. It sends the front at 800 px
  and, when the back is scanned and *Send the back* is on, the back. That is the one change to §3,
  the owner's choice C. Nothing about copies, prices, purchases or buyers is sent. The read is kept
  per tile and keyed by the cut it read, so a re-cut or turned side is read again. A changed mark or
  expectation is compared **in code, at no cost**, on the server for the queue and in the browser for
  the screen.
- **The second opinion.** A contradiction is *hard* only where the trait is plain when present (a
  postmark on an unused mark, a piece where none was said, a hinge on never hinged, no gum where gum
  was said) and the model saw it clearly. A hard one is read again by Sonnet before the frame turns
  red, and stays amber when Sonnet disagrees. Weaker cases (*used, but no postmark seen*) are amber,
  and amber is hidden unless the collector asks for it. Tiles flagged only by these rules get the
  second read, so it costs little: about 0.0004 USD a tile, plus 0.008 USD for each second look.
- **Shown, answered, measured.** A red frame and chip on the tile, header chips, the *Likely mark
  mistakes* list (*Change to* a fitting condition, *Mark is right*, *Show*), a *Mistakes* side of the
  Marks filter, and a line under *Condition* in the identification dialog. *Mark is right* is kept per
  tile and trait. The first answer to a red frame is written on its ledger row (`changed` / `kept`),
  and Settings shows the month's **flag precision**: the share of answered red frames whose mark was
  changed. If it falls, the rules or the second opinion get stricter.
- **Not covered.** The condition of a copy already identified, and anything a scan cannot show
  (centring grades, faults).

### 18. Worth buying? — a lot read from photos (#3815–#3817; owner, 2027-01-02)

The collector takes a few photos of what somebody offers and is told which stamps the goals want, which
are better than the copy held, which to look at again, which are not needed, and whether the price asked
is worth it. The owner decided: a strong model reads the photos, **Claude Opus** to start with and never
the most expensive one; the price is there from the first version, compared with **both** what is needed
and the whole lot; **several photos** make one lot with one result; and every stamp of the result has its
Colnect link, so that it can be checked.

- **A model of its own.** Many small stamps on one phone photo ask more than a cut tile does, so the
  model is a second setting (`lotPhotoModel`) beside the tiles' (§1). Measured on 118 stamps of known
  identity in five composed photos, without the catalogue: every model found all of them; Opus named 114
  right, Sonnet 104, Haiku 60. A page of twenty took Opus 27 seconds and 0.10 USD.
- **The model describes, the app looks up.** A catalogue number from a model's memory is often one or two
  off, and a tool loop (§7) over sixty stamps would take many minutes. So one request lists the stamps
  with their place on the photo and what is printed on them; the app finds each in the catalogue
  (`lot-check-match.ts`: the face value decides first, then year, overprint, design and colour, each a
  weight); and only for what stays open does **one** second request choose from a short list, which also
  says what a photo cannot tell apart. Both have a schema, and only stamps from its own list count.
- **What a photo cannot show is said, not guessed.** Watermark, gum, gauge and most shades are not on it.
  A stamp therefore has *alternatives* (its variants, and those it cannot be told from) and a grade *as
  seen* from the postmark, unless the collector chose a condition for the lot. Where every alternative
  gives the same answer that is the answer; where they differ the stamp is to **check**, with the reason
  (`lot-check-verdict.ts`, pure). The AI is asked about none of this.
- **The same stamp on two photos counts once, and the result says so.** Two of one stamp on **one** photo
  are two stamps. On another photo it is taken for the same piece (never a cancelled one for an
  uncancelled one), marked as seen again, and the collector can say that it is another copy.
- **The price.** Each stamp's value is the bid recommendation's (`auction-lot-anchors.ts`), as a range
  where the grade or the variant is open. The answer says whether what is needed covers the price by
  itself, only the whole lot does, the price is above that but under the collector's walk-away figure, or
  it is too dear. Stamps without a value are counted beside it, never as nought.
- **Kept, and read in the background.** `lot_check` holds the terms, `lot_check_photo` is the queue (one
  job a photo, a claim each, ADR-0097), `lot_check_stamp` what was read, `lot_check_candidate` the stamps
  it could also be. Verdicts are **not** stored: they are worked out when the check is opened, so a copy
  bought since is in them. The latest twenty checks are kept with their photos, which are `Photo` rows.
- **A lot that is bought hands its photos on** (#3816). They move to the purchase, in the transaction that
  writes it, and are not copied: one picture has one place, the check goes on showing it, and deleting the
  check later takes nothing from the purchase. The purchase itself stays what the collector saves: the check
  only fills its form in.
- **A lot at an auction gets lines, not photos** (#3817). The recognised stamps become the lot's lines, in
  the grades each could be from the photo; what was not found in the catalogue is left out and counted. An
  auction lot holds no pictures of its own, so they stay with the check.
- **An assistant judges without a paid read.** An agent shown a photo sees it itself, so `judge_lot`
  takes the stamps described and answers the same verdict and price; the stored checks can be read and
  corrected. Starting a check, which spends the collector's key, stays in the app.

## Consequences

- A third party receives tile pictures and catalogue data when — and only when — the collector
  adds a key and leaves the switch on.
- The instance needs outbound HTTPS to the provider; nothing else in its deployment changes.
- Prices in `models.ts` are list prices copied by hand; when the provider changes them the ledger
  is wrong until they are updated, which is why the Console's own limit is recommended beside ours.
