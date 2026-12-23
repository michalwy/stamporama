# ADR-0011: Photo Storage Interface

## Status

Accepted. [ADR-0094](0094-several-copies-and-updates-without-a-stop.md) (#3442) amends decisions 8 and 9, each
as its note says: where the parts of a large upload wait, and where the index of the local cache is.
Decision 14 (#3579) takes back what decision 8 refused: the browser sends a file straight to storage.

## Context

Collectors want photos of their copies — most usefully during purchase-order intake,
when physical stamps are received and photographed as they are identified into lots
(#112). Each `Item` gets front/back reserved slots plus unlimited titled extras.
Storing image bytes raises a question the rest of the data model has not: **where do
the bytes live, and how are they served?**

The app is self-hosted (a single container plus an external Postgres). The obvious
first home for bytes is the local filesystem on a mounted volume. But the roadmap
(#138) plans a move to cloud object storage (**GCS**) for deployments that want it,
and #137 extends photos to the catalog level (`Stamp`). We do not want the GCS move to
force a data migration, rewrite every caller, or change the database schema. This ADR
fixes the storage seam now so the GCS binding is later purely additive.

## Decisions

### 1. A storage interface, filesystem-first

> Realised in #138; §7 below records the binding as built. The future tense in this
> section and §2 is the decision as taken, not the state of the code.

Photo bytes sit behind a `Storage` interface (`src/lib/storage/`) with
`put` / `get` / `delete` / `move` / `resolveUrl`. The only implementation in this issue
is `FilesystemStorage`, rooted at a configurable data directory
(`STAMPORAMA_DATA_DIR`, default `/data` in the container, `./.data` in dev). A future
`GcsStorage` is a drop-in second binding that does not touch callers.

Two seams are locked in so that GCS binding is additive, not a rewrite:

#### Seam 1 — async + streaming

Every method is `async` and works in terms of streams, never assuming an object fits
in a `Buffer`. The filesystem binding streams bytes to and from disk; the GCS binding
will stream to and from the network. No caller reads a whole image into memory.

#### Seam 2 — serving contract supports redirect, not just proxy

`resolveUrl` returns a **discriminated result**:

- `{ kind: "stream", object }` — the app must stream the bytes itself. The filesystem
  binding returns this; the collection-scoped serving route pipes the bytes through.
- `{ kind: "redirect", url }` — the app should send the client to a pre-authorized URL.
  A future GCS binding mints a short-lived **signed URL** so bytes bypass the app
  entirely.

The serving route handles both shapes. With signed URLs the collection-scoped auth
check runs when the URL is minted (short TTL), preserving the same authorization model.

### 2. Write-one, read-many

Every photo row records a `storageBackend` (`filesystem` today, defaulted). **Writes**
always target the single active/configured backend (`getActiveStorage`). **Reads**
dispatch per-photo by the recorded `storageBackend` (`getStorage`). So when GCS lands,
new photos write to GCS while existing photos keep streaming from the filesystem — no
forced migration, and photos on different backends coexist indefinitely.

### 3. Variant addressing

`sharp` produces two derivatives eagerly at upload time: a **full** copy downscaled to
2500px on the longest edge, and a **320px thumbnail**. Both are written up front (the
image is already decoded for the downscale, so the second derivative is nearly free)
which keeps the serving route a dumb byte stream. A photo/upload row persists a
`storageKey` **prefix**; the two variants hang under it as `<prefix>/{full,thumb}.<ext>`.
Permanent keys are `<collectionId>/<photoId>/…`; staging keys are `staging/<uploadId>/…`.
Changing the thumbnail dimensions later requires a one-off backfill script.

### 4. Eager, staged uploads with a change-set applied on Save

On drop, a file uploads immediately to a **staging area**: `sharp` runs, bytes are
written under a staging key, and a `PhotoUpload` row records the pending bytes — before
any `Photo` row exists. The dialog holds a pending **change-set** (staged uploads to
add, plus removals / role changes / reorders of committed photos) and applies it in one
logical action on Save: `Photo` rows are created from staged uploads (bytes moved to the
permanent key), removals/reorders applied. **Cancel** is a true discard — staged uploads
are simply left unreferenced, and no draft `Item` row is ever created.

### 5. Cleanup is explicit; nothing is orphaned

- **Byte cleanup on delete** — Prisma cascade removes `Photo` rows but not files.
  Deleting a photo deletes its `full` + `thumb` bytes; deleting an `Item` deletes all
  its photos' bytes first.
- **Orphan GC** — an hourly, idempotent in-process sweep (started from
  `instrumentation.ts` `register()`) deletes `PhotoUpload` rows older than a TTL
  (`STAMPORAMA_PHOTO_UPLOAD_TTL_HOURS`, default 3h) and their bytes. This is the only
  cleanup path for abandoned drops. No separate compose service — it reuses the app's DB
  and storage clients, so `docker-compose.prod.yml` stays untouched.

### 6. Owner-agnostic by design

The `Photo` model, storage interface, `sharp` processing, serving route, and upload UX
are built owner-agnostic so #137 can add a second owner (`stampId`) — making `Photo`
polymorphic — without reworking callers. The staging mechanism is likewise owner-agnostic
and is reused for stamp uploads.

**Realised in #137.** `Photo.itemId` became nullable and a nullable `stampId` was added, with
a DB `CHECK ((itemId IS NOT NULL) <> (stampId IS NOT NULL))` enforcing exactly one owner. The
old plain `(itemId, role)` unique was replaced by two *partial* unique indexes
(`WHERE itemId IS NOT NULL` / `WHERE stampId IS NOT NULL`) so each reserved role stays a
singleton per owner (a plain unique would let every stamp photo collide on `(NULL, ...)`).
Which slots an owner uses is a UI concern — copies use `front`/`back`, stamps use a single
`main`. The change-set apply / list / byte-cleanup logic is written once over a `PhotoOwner` and exposed
through per-owner wrappers. A copy photo can also be **promoted** to its stamp: the bytes are
duplicated to a fresh permanent key and an independent `Photo` row is created on the `Stamp`,
so the copy and stamp photos have fully independent lifecycles.

### 7. GCS binding — realised in #138

The planned `GcsStorage` binding (`src/lib/storage/gcs.ts`) landed exactly as the seams
anticipated — no schema change, no caller edits:

- **Selection.** `STAMPORAMA_STORAGE_BACKEND` (`filesystem` default, or `gcs`) chooses the
  active write backend via `getActiveStorage`. Reads still dispatch per-photo on the recorded
  `storageBackend`, so a deployment can flip to GCS and old filesystem photos keep serving.
- **Serving.** `resolveUrl` returns `{ kind: "redirect", url }` with a **v4 signed URL** (short
  TTL, `STAMPORAMA_GCS_SIGNED_URL_TTL_SECONDS`, default 300s). Collection-scoped auth runs in
  the serving route when the URL is minted; bytes then bypass the app. Decision 13 says for how long an
  address works since #3582.
- **Credentials.** Application Default Credentials — `GOOGLE_APPLICATION_CREDENTIALS` points at a
  mounted service-account key, which also signs the read URLs. Config: `STAMPORAMA_GCS_BUCKET`,
  optional `STAMPORAMA_GCS_KEY_PREFIX`. The GCS client is constructed lazily so a filesystem-only
  deployment never needs any of it.
- **Keys unchanged.** GCS object names are the same backend-agnostic keys (optionally under the
  prefix), so migration is a byte copy under the identical key plus a column flip.
- **Installer support.** `scripts/install.sh` has a photo-storage step: choosing GCS prompts for
  the bucket and host key path, writes the `STAMPORAMA_GCS_*` / credentials keys, and generates a
  `docker-compose.gcs.yml` overlay (added to `COMPOSE_FILE`) that bind-mounts the key read-only —
  so operators never hand-edit the managed compose files.
- **Boot visibility.** `instrumentation.ts` logs the active backend's non-secret config
  (`Storage.describe()`) and runs a cheap `healthCheck()` probe at startup — a probe write for
  filesystem, a `bucket.exists()` + credentials check for GCS — so a missing volume or an
  unreachable/misconfigured bucket surfaces in the logs immediately, not on the first upload. The
  probe is non-fatal: a failure is logged loudly but never aborts startup.
- **Optional migration.** `pnpm photos:migrate:gcs` (`scripts/migrate-photos-to-gcs.ts`) copies
  each stored file from disk to the bucket, checks the copy, flips the row's `storageBackend`, and —
  with `--delete-source` — removes the disk bytes so the `stamporama-data` volume can eventually be
  retired. Since #3457 it moves every kind of row that names a backend, not only photos, and
  `--verify` compares every row with what is stored. Idempotent (selects only rows still on
  `filesystem`); not required to enable GCS.

### 8. Large uploads chunk over HTTP; they do not upload straight to storage (#590)

> Revised by decision 14 (#3579): they do now, where the storage has a way in. What is described here
> stays as the way through the app, for a storage that has none and for a browser that cannot reach it.

> Amended by [ADR-0094](0094-several-copies-and-updates-without-a-stop.md) decision 10, which answers the
> reasoning below. Parts stay on local disk, except where a remote backend is used and the process that
> receives them leaves background work to another: then they are objects under `staging/` until the sheet
> is assembled (#3455). What is said below of parts never reaching a backend holds for every other
> arrangement.

A card scanned at 1200 dpi is 100–200 MB, and the request never reached the app: Cloudflare caps a
body at 100 MB and nginx defaults `client_max_body_size` to 1 MB, so `MAX_UPLOAD_BYTES` (200 MB) was
asking the operator's proxy for something most of them refuse.

The obvious fix — **signed upload URLs, bytes straight to the bucket** — is refused here, and seam 2
is why. `resolveUrl` exists precisely because *reads* can be redirected on one backend and must be
streamed on the other, and that fork is the app's to take, once, behind the interface. There is no
matching fork for writes, and there cannot be a useful one: the filesystem binding has no URL to
sign. A direct-to-storage upload path would therefore make large scans a feature of the **GCS
backend alone** — callers learning where the bytes go, which is the one thing this ADR exists to
prevent.

So chunking sits in the **HTTP layer**, above storage: an upload is opened, its pieces are written
to local disk, and finalize joins them and hands the result to the same function the single-request
route used to call. Three consequences.

The interface grows **neither `append` nor `compose`** — GCS composes (32 sources, chained) and a
filesystem appends, and the two share nothing but a name, so a method covering both would be a fork
wearing an abstraction's clothes.

**The parts are not storage objects at all.** They go under `STAMPORAMA_DATA_DIR/scan-uploads/`
whatever the active backend is, and only the assembled sheet is `put`. A chunk is written once, read
once and deleted, so routing it through a bucket would send a 200 MB card up as parts and pull it
straight back down seconds later to assemble it — 400 MB of transfer for bytes that never needed to
leave the machine. This is emphatically **not a cache of a remote object** (#591 is that, with its
own policy): these bytes were never remote, so there is nothing to invalidate or evict. Which is
also why `Storage` needs no notion of a temporary object: staging that is written, read and deleted
in one flow is not what the interface is for.

And it stays true that **both backends run the same upload code**, which is the property that made
the `Storage` seam worth having in the first place.

The mechanism, its retry rule and its sweep are in `docs/agents/storage-and-jobs.md`.

### 9. A remote backend is fronted by a size-bounded local cache (#591)

> Amended by [ADR-0094](0094-several-copies-and-updates-without-a-stop.md) decision 11: the index is read
> from the cache's own directory instead of a table, so each process describes only its own files
> (#3456). The paragraph on the table below is history.

With GCS selected, the app fetched back bytes it had written seconds earlier. A card scan is
assembled, written to the bucket, and the very next thing that happens is detection reading it to
propose the cut — 200 MB up and 200 MB down within seconds — and an offer's collages read the same
copy scans again on every regeneration. Nothing there is a correctness problem; it is bandwidth,
latency and per-operation cost paid repeatedly for bytes that were on the machine a moment earlier.

**The cache goes inside the interface**, wrapping a binding rather than sitting beside one, because
this ADR's whole point is that callers never learn where the bytes are. `getStorage` and
`getActiveStorage` hand out the wrapped binding; nothing above them changed.

**A size cap, not a TTL.** The objects are immutable under their key — a photo variant, a sheet's
`original` and `view` are written once and never modified — so staleness, the job a TTL exists to
do, does not arise and there is nothing to invalidate. What is left to protect is disk, which a TTL
cannot bound (twenty cards at 200 MB inside one hour is 4 GB whatever the TTL says) and a cap bounds
by construction. Least-recently-used then happens to keep exactly the right objects, the access
pattern being *written a moment ago* or *read a moment ago*.

**It serves work, not delivery**, and that line decides every call site rather than being judged one
at a time. A read that feeds an operation populates; a read delivering bytes to a client does not.
The serving route is the case to watch — it runs once per thumbnail per list view, so populating
from it would evict the handful of large objects the cache exists for — and seam 2's redirect is the
same answer reached from the other side: the app never sees those bytes, and nothing server-side
wanted them. It is expressed as a **required argument** on `put` and `get` (`StorageAccess`), not a
default and not a property of the key: a new call site has to answer it, every answer is greppable,
and one function (`readFullBytes`) legitimately gives both answers over the same photo depending on
whether it is composing a collage or filling a ZIP.

**A no-op on the filesystem backend.** Those bytes are already local, so a cache there would be a
second copy of every object on the same disk — doubling the storage figure the collector reads. The
default deployment must not pay for a problem it does not have, which is the same instinct that made
the GCS client lazy in decision 7.

**Global cache, per-collection clearing.** One cap for the instance (`STAMPORAMA_STORAGE_CACHE_MAX_MB`,
default 2048 MB), because the resource is a single disk: a per-collection cap makes the total
*N* × cap, and partitioning a fixed one reserves space for a collection nobody is touching. Clearing
is still per collection and needs no partitioning to be, since keys are already collection-scoped
(decision 3) — it is a delete by prefix.

**The index is a table** (`storage_cache_entry`), so the cache survives a restart; anything else
throws away the 200 MB the next detection immediately re-fetches. A row per access is affordable
precisely because only work populates, so accesses are few and large. **Row and file are allowed to
drift**: a row whose file is gone is a miss, a file with no row is garbage the sweep collects, and
no cache failure is ever allowed to reach a caller.

**This is not #590's chunk staging**, and the two must not be merged by anyone who sees local copies
of bytes twice. A chunk was never remote — it is written once, read once and deleted, never reaches
a backend at all, and its lifecycle is explicit — so it has nothing to invalidate, evict or keep
warm. Every object here is a copy of something that still exists remotely and can be discarded at
any moment, which is what makes a cap, an LRU and delete-through meaningful.

The mechanism, its cap and its sweep are in `docs/agents/storage-and-jobs.md`.

### 10. The interface gains `copy`, and get-then-put survives only across backends (#1134)

Decision 1 above lists the interface as `put` / `get` / `delete` / `move` / `resolveUrl`, and that
sentence is the decision as it was taken in #112 rather than the live method set — read it with the
note at the head of that section. **`copy(fromKey, toKey)` was added in #1134**, and this section is
why. It is stated without an ordinal deliberately: `describe` and `healthCheck` arrived with the
binding in #138 (§7), so counting from decision 1's five makes `copy` the sixth of a list that was
never the live set, and the live set is **eight**. An ordinal here is a count that goes stale in
prose while the interface it describes moves (#1162).

**The gap it closes was a cost, not a missing feature.** Promoting a copy photo to its stamp (#137)
duplicates the bytes, and with no `copy` on the interface the one caller that needs one reached for
`get` then `put`: every variant streamed down from the backend and back up to it, **through the
application process**. #347 then propagates the promotion up the variant tree, once per photoless
ancestor, so a copy identified to a variant under an umbrella under an issue cost **6 downloads and
6 uploads** of two images — measured, not estimated, against `origin/main` before the change.

**The backend could already do it and was not being asked.** `GcsStorage.move` has always been
`file.move()`, a server-side copy followed by a delete, because GCS has no atomic rename — so the
client's object copy was a capability this project already depended on. `copy` is that operation
without the delete; on the filesystem it is `copyFile`. The same tree now costs **6 server-side
copies and no transfer at all**.

Three things are decided with it:

- **`copy` is defined *within one backend*, and the streaming path is kept for the case it cannot
  reach.** Write-one/read-many (decision 2) means a photo's recorded `storageBackend` is routinely
  not the active write backend, and there is no server-side path between two of them. That fallback
  is **live code with a live case**, and is commented as such where it is written so a later reader
  does not delete it as a leftover.
- **The ancestor walk stops multiplying the byte movement.** The first duplicate is made from the
  copy photo's own bytes; **every later target is copied from that first duplicate**, which is
  byte-identical and already on the active write backend. Within one backend this changes nothing —
  each target is a server-side copy either way — but across backends it pays the stream **once for
  the whole promotion** instead of once per ancestor: 2 uploads and 4 server-side copies, where it
  used to be 6 uploads.
- **`copy` takes no `StorageAccess`.** That argument (decision 9) exists so a caller says whether
  bytes crossing the process are wanted by the server or by a browser; a server-side copy crosses
  the process with nothing. So what the local cache does about its own entries is the cache's
  decision, and it is asymmetric on purpose: the **source keeps** its cached copy, because unlike a
  `move` the object it copies is still there — and it is the object most likely to be wanted again
  in the next second, being copied once per ancestor — while the **destination's is dropped**,
  anything held under a key that has just been written being stale. Nothing is populated: a copy is
  not an operation over the image, and the destination's first read is a thumbnail on its way to a
  browser, which is exactly the read that must not populate.

**Independence is untouched and was the constraint throughout** (#137): each target still gets a
new `Photo` row with its own `storageKey` and its own lifecycle, and deleting either photo still
never affects the other. A server-side copy makes sharing a key tempting and cheap; it is still
wrong, and the promotion test asserts four distinct prefixes rather than trusting the sentence.

### 11. A third binding, for any S3-compatible storage (#3580)

Decided with the owner, 2026-12-22. Most object storage other than Google's speaks the S3 protocol,
hosted or run at home, and `S3Storage` (`src/lib/storage/s3.ts`, backend `s3`) opens all of it with one
binding. **Disk and Google Cloud Storage stay**, and the interface, its callers and the schema do not
change. Its settings are the general ones (`STAMPORAMA_S3_*`): an address, a region, a bucket and a key.

- **It is written for the protocol's common part, not for one store.** Compatible stores agree on the
  plain calls and differ on the rest, so it uses no ACL, tag, policy or version, deletes one object at a
  time, and switches off the checksum headers the client would add. `Content-MD5` is what they all check,
  so every `put` and every part carries it, and damaged bytes are refused where they arrive.
- **A stream goes up in parts of 8 MB**, three at once, because the protocol wants a length beforehand
  and nothing may hold a card scan whole. The object appears when the last part has arrived; a stream
  that breaks leaves nothing.
- **The official AWS SDK** (`@aws-sdk/client-s3` with its presigner), not requests signed here: the
  signature is security code, and the client brings retries. It is released almost daily, so it is
  reviewed by a person in one group with the other cloud client.
- **The bucket is part of the path** when an address is given, which a store at home answers to without
  a DNS entry per bucket.

A direct upload from the browser (#3579) adds methods of its own to the interface, for this binding and
the filesystem's: decision 14.

### 12. Files move between any two backends, compared by MD5 (#3581)

Decided with the owner, 2026-12-22: going back to where the files came from is as important as going
there. `pnpm files:move --from … --to …` does what decision 7's command did for one direction, which
stays under its old name.

- **A copy is compared with its original by MD5, not by size alone.** The interface has `stat`: a file's
  size, and its MD5 where the backend knows it. Google's store does, an S3-compatible one does for an
  object that came in one request, a disk does not. Whatever is not known, or disagrees, is settled by
  reading the bytes.
- **`put` may be told what is in a stream.** The S3 binding then sends a large one in a single request
  with its length and `Content-MD5`, and the store knows the MD5 afterwards. In parts it would not, and
  every later comparison would read the file back.
- **What is there already is not sent again.** So `--copy-only` can do the bulk of the work beforehand,
  pointing no row anywhere, and the move itself sends only what is new. The copies of a row that the app
  deletes between the two runs stay at the target, named by nothing.
- **The source is only read** unless `--delete-source` is given, so a key that may only read is enough.
- **It is run by one person at a time.** Two runs in the same direction do each other no harm in a
  bucket; onto a disk, both may write one file at once.

### 13. A signed address is the same for four hours, and the browser keeps the picture (#3582)

Decided with the owner, 2026-12-22. An address signed anew for each view is a new picture to the browser,
so every visit to a list downloaded every thumbnail again.

- **The moment an address is signed for is rounded down to a window of four hours**
  (`src/lib/storage/signed-address.ts`), so within it every copy of the app hands out the same one, with
  nothing shared between them.
- **The configured lifetime is the least an address works.** It is added to the window: with the default
  300 seconds an address works for between five minutes and four hours and five minutes. That is the
  price: one that is copied, or whose share link is withdrawn meanwhile, opens the file until then.
- **Objects are stored with `Cache-Control: private, max-age=86400`**: the browser may keep them and a
  shared cache may not. A file never changes under its key.
- **The app is still asked for every picture**, and its redirect is not kept, so access is checked every
  time, as before.
- **Files stored in a bucket before this have no such header.** Google's default for them is
  `private, max-age=0`, so the browser asks about each again. `pnpm files:move` writes the header at the target.

Files on disk are served by the app as they were.

### 14. A storage may have a way in for the browser (#3579)

Accepted by the owner, 2026-12-22, as step two of
[ADR-0099](0099-pictures-go-to-storage-and-are-worked-on-in-the-background.md). Decision 8 refused it because
the filesystem has no address to sign, so large scans would have worked on one storage only. That reason is
gone: **what a storage offers is a way in, and a signed address is one kind of it.**

- **`Storage.uploads` is optional** (`PartUploads`). It begins a file, says where part *n* goes, says which
  parts it holds, puts them together and gives up. The S3 binding answers with a signed address for each part.
  The filesystem answers with none, and the part then goes to a route of the app, which writes it into its
  place in the one file. Google Cloud Storage has no way in here, and its files go through the app as before.
- **Nobody but the storage says which parts it holds.** The page is not believed and the row does not count
  them, so an upload goes on where it stopped, whoever asks and whichever copy of the app answers.
- **An address is for one part, of one length, for 15 minutes.** The length is signed with it, so nobody can
  put more there than they said. Before the parts are put together the app compares the length of each, and
  afterwards it reads the first bytes: a file that is not a picture goes no further.
- **Parts are 8 MB in an S3-compatible store**, where no proxy is in the way, and
  `STAMPORAMA_UPLOAD_CHUNK_KB` on a disk, where one may be, with the same way back to 512 KB (#3592). The
  first goes alone until it is known to get through, then three at once.
- **A browser that cannot reach the store is not an error.** A bucket has to be told to accept the app's
  pages (CORS), and one that was set up before this was not. The page then sends the file through the app,
  a photo in the one request it always was, and the log says what to set.
- **What is given up is cleared by the app**: with the upload, by the sweep, with the collection. A bucket
  rule that ends unfinished uploads after a day catches the rest, such as an upload begun a moment before the
  process was killed.

The address of the finished file is the one an unsaved upload always had, so everything after it, the jobs of
ADR-0099 and the sweep included, is as it was. A card scan's original is copied inside the storage and not
sent there a second time.

## Consequences

- Self-hosted deployments must mount a writable volume at `STAMPORAMA_DATA_DIR`
  (documented in `docker-compose.prod.yml` and the installer). Losing that volume loses
  the images; operators should back it up alongside the database.
- The upload transport is a **route handler** (`api/collections/[collectionId]/photos/…`),
  not a server action, consistent with the app's existing binary/multipart boundaries;
  `src/app/actions/` stays JSON-shaped.
- Adding GCS (#138) was a new `Storage` implementation plus a registry entry and a config
  switch for the active write backend — no schema change, no data migration, no caller
  edits, exactly as the seams intended (see decision 7).
