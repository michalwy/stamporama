# Stamporama Assistant (browser extension)

Platform-neutral MV3 extension shell (#253, part of #155). It matches marketplace catalog pages
against a Stamporama collection via the Colnect matcher endpoints (#250). Colnect DOM extraction is a
pluggable **platform module** added separately (#249); connection profiles (#251) say which instance
and collection a match is written to, and an instance registers itself into one (#252).

## Build

```bash
cd extension
pnpm install        # first time (from the repo root works too)
pnpm build          # → extension/dist (dev flavour — see below)
pnpm dev            # rebuild on change
pnpm typecheck
pnpm test
```

`node build.mjs --release` produces the flavour that goes to the store, into **`dist-release/`** — the two
flavours never share an output directory, so `dist/` is always the dev build and "Load unpacked"
cannot silently pick up a release build left behind by packaging. `pnpm pack:store` runs both steps.
The amber dev icons are generated once, from the release ones, by
`node extension/scripts/make-dev-icons.mjs` (run from the repo root — it borrows the app's `sharp`)
and are committed; regenerate them only if the real icons change.

## Two builds, two extensions

The unpacked dev build and the released build are **separate extensions**, on purpose (#254, #288):

| | Unpacked (`pnpm build`) | Released (`pnpm pack:store`) |
|---|---|---|
| Name | Stamporama Assistant (dev) | Stamporama Assistant |
| Icon | amber | blue |
| Extension ID | `idmgaeimkafaifpfbjonmjdfbmgffcbh` | `lhbaflbkfgahmcbgmlibleedmfcdjedf` (assigned by the store) |
| Identity from | `DEV_KEY` in `identity.mjs` | the store |

So you can run both in one browser: the amber one pointed at a dev instance, the blue one installed
from the store and pointed at the production collection. They cannot collide (Chrome refuses two
extensions with one ID) and cannot leak into each other — profiles and tokens live in per-extension
`chrome.storage.local`, so a dev profile is invisible to the released build.

`manifest.json` itself carries no `key` and no suffix; the dev flavour stamps its own in
(`build.mjs`), and the release flavour leaves the field empty because an uploaded package must not
claim an identity the store is about to assign. Nothing signs with the dev key — only its public
half exists, committed so every machine's unpacked build is the same extension.

## Load unpacked (Chrome)

1. `pnpm build`.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, choose
   `extension/dist`.
3. In Stamporama: **Settings → Assistant & API → Connect Stamporama Assistant**.
4. With that page still in front, click the extension's toolbar icon. That is the whole setup —
   the profile appears in **Options**, active, with nothing typed.

Adding a profile by hand (Options → *Add profile*: instance URL, collection id, token from
**Settings → Assistant & API → Generate token by hand**) still works, for a browser or a script that cannot
register.

Unpacked is the **development** path, and stays available alongside the store build — see *Two
builds, two extensions* above. For daily use, install from the store listing — below.

## Install for daily use (#288)

The Assistant is published as an **unlisted Chrome Web Store listing**: not searchable, installed
from a link, updated by the store.

<https://chromewebstore.google.com/detail/lhbaflbkfgahmcbgmlibleedmfcdjedf>

Click **Add to Chrome**, then connect it —
**Settings → Assistant & API → Connect Stamporama Assistant** in Stamporama, and click the toolbar icon
with that page in front.

There is no policy, profile or MDM anywhere in this, and nothing to set up per machine. Chrome
handles updates on its own.

> Self-hosting the extension was tried first (#254) and does not work: Chrome only force-installs
> from a non-store update URL on an enterprise-managed machine. See ADR-0017.

## Packaging (#288)

```bash
cd extension
pnpm pack:store --version 0.28.0   # → extension/dist-store/stamporama-assistant.zip
```

…or `pnpm assistant:zip --version 0.28.0` from the repo root. The version is stamped into the
archived manifest only; `manifest.json` in the repo keeps its placeholder, because the published
version always mirrors the app release — and the store rejects an upload whose version did not
increase. Omitting `--version` produces `0.0.0`.

The archive is written by hand (`archive.mjs` — a deterministic ZIP writer; `pack.mjs` — the CLI),
with no dependencies and no signing: the store signs. `pnpm test` reads the bytes back out of an
archive and pins the dev build's ID.

### Publishing

CI publishes on release tags — the release workflow starts a run on the tag once the GitHub Release is
published, and its `publish-extension` job builds the ZIP, exchanges the refresh
token for an access token, and calls `:upload` then `:publish` on `chromewebstore.googleapis.com`.
It needs repository **secrets** `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` and
repository **variables** `CWS_PUBLISHER_ID`, `CWS_EXTENSION_ID`.

It submits **only when something that ships actually changed**. The job asks the store, through
`:fetchStatus`, which version it already holds — the newer of the published and the in-review
revision — and diffs `extension/` between that release's tag and the one being built. Most releases
touch nothing here, and every submission costs a review the users wait through.

The diff covers only what the ZIP is built from: this README and the unit tests are excluded,
because they never reach `dist-release/` and so cannot change what a user installs.

Taking the baseline from the store rather than from "the previous tag" makes the check heal itself:
a release whose submission failed, or one cut while publishing was paused, is still picked up by the
next release. If the store reports a version no tag matches, the job warns and falls back to the
previous tag — publishing once too often is harmless, skipping is what loses a change.

The job only runs when the repository variable **`CWS_PUBLISH_ENABLED` is `true`**:

```bash
gh variable set CWS_PUBLISH_ENABLED --body 'true'    # or 'false' to pause publishing
```

Pausing exists because **the store refuses an upload while a previous version of the item is still
in review**, which would otherwise turn every app release red until the reviewers get to it. App
releases and store submissions run on different clocks, and the release must not wait on Google.

That is also why the job can be run by hand on a release tag:

```bash
gh workflow run CI --ref v0.37.0 -f extension_only=true
```

Only this job runs, and only for a tag whose Release is published, because the release has checked that
commit already (#3568). So a release cut while the switch was off, or a submission the store refused, is
retried without moving the tag. Without `extension_only` every suite runs first.

Three things have to be done by hand first, because the API can only update an item that exists:

1. **Create the listing.** Chrome Web Store developer account (one-off 5 USD) → new item → upload
   `dist-store/stamporama-assistant.zip` → fill the *Store listing* and *Privacy* tabs → set
   visibility to **Unlisted** → publish once. Both ids are then in the dashboard URL,
   `…/devconsole/<CWS_PUBLISHER_ID>/<CWS_EXTENSION_ID>/edit` — read them there rather than from
   *Account settings*, whose publisher id differs when the item belongs to a publisher group and
   would 404 the upload.
2. **Enable the API.** A Google Cloud project with the Chrome Web Store API enabled and an OAuth
   client (desktop app) for the same account that owns the listing.
3. **Mint a refresh token** once, interactively:

   ```bash
   CWS_CLIENT_ID='…' CWS_CLIENT_SECRET='…' node extension/scripts/cws-refresh-token.mjs
   ```

   It opens a one-shot loopback listener, prints the URL to approve, and exchanges the code Google
   redirects back with — the copy-the-code-from-the-page flow was removed in 2022, so a desktop
   client has no simpler route. The token is printed and never written to disk. **Push the OAuth
   consent screen to production** — left in *Testing* it expires every 7 days, and releases start
   failing for reasons that have nothing to do with the release.

Publishing keeps whatever visibility the dashboard has; changing visibility there means publishing
once by hand again. Every version goes through review, so a green job means *submitted*, not live.

## Connection profiles (#251)

A **profile** is one instance plus one collection — `{ name, apiBaseUrl, collectionId,
collectionName, token }`. A dev server and a production instance are separate profiles, and so are two
collections on the same instance. Only the **active** profile is ever contacted, and its
`apiBaseUrl` + token are what every request uses.

The target is never inferred: both instances are driven from the same browser on the same
`colnect.com` origin, so it has to be an explicit choice. That choice is:

- **persisted** in `chrome.storage.local` (the list under `profiles`, the choice under
  `activeProfileId`; #253's single-profile key is migrated on first read),
- **switchable from both surfaces** — Options creates, edits and deletes profiles; the Assistant
  window has a selector in its header, because that is where picking the wrong target costs
  something,
- **always visible** as the badge at the top of the Assistant window, and named again in every write
  confirm.

Each profile carries a **colour derived from its target** (`apiBaseUrl` + collection, hashed, then
de-collided across the stored set) rather than a configured one: the same instance always looks the
same, no two profiles look alike, and renaming a profile doesn't change how it looks. Two profiles
pointing at the same instance *and* collection are rejected — they would be indistinguishable in the
badge, which is the confusion profiles exist to prevent.

Switching profile is a real re-point: the results on screen, the cached stamp photos, and the
background's per-tab match cache all belong to the instance being left, so they are dropped and the
page is matched again against the new target.

## Registration (#252)

A profile is normally not typed in at all: the instance registers itself.

**Settings → Assistant & API** in Stamporama mints a short-lived, single-use code and exposes it, with the
instance's own origin and the current collection, as JSON in a hidden element
(`#stamporama-assistant-registration`). Clicking the toolbar icon on that page reads the payload,
`POST`s the code to `/api/assistant/register`, and stores the token it gets back as a profile — made
active, because registering is an explicit "talk to this one".

Three properties are the point:

- **Nothing is typed.** The `apiBaseUrl` is the origin that served the payload, so it cannot be wrong,
  and dev vs production separates itself: you register from each instance.
- **The long-lived token is never on the page** — only the one-time code is, for minutes, and it is
  redeemed server-side. Tokens are revocable per registration from the same screen.
- **The icon click is what grants access.** `activeTab` lets us read a page on an origin the
  extension does not otherwise script, so no instance origin has to be declared up front. (The
  redemption `fetch` runs in the background worker, CORS-exempt under the manifest's
  `host_permissions`.)

The extension reports the outcome by setting `data-registration-state` / `-message` on the payload
element, which the page renders as a success or error line — attributes rather than an event, because
the extension's world is isolated and the page owns that node.

Registering a target the extension **already has updates that profile in place**: same id, same name
if you renamed it, fresh token. That is deliberate — two profiles with one target are rejected
anyway, and re-registering is how a revoked or lost token is meant to be replaced.

## Scripting your own instance (#409)

Registering a profile also **registers a content script for that instance's origin**
(`chrome.scripting.registerContentScripts`, `src/background/instance-scripts.ts`). A self-hosted
instance has no origin the manifest could declare — it is whatever you run — so the set is
reconciled against the stored profiles instead: connecting an instance is what says "script this
origin", deleting the profile is what takes it back. `host_permissions` is already `http://*/*` +
`https://*/*`, so this costs no new permission prompt, and the pattern carries the **port**, so a dev
server on `:3002` is not the same target as one on `:3000`.

The reconcile hangs off `chrome.storage.local` changing rather than off each call site, so a
registration, a corrected URL and a deletion are one code path; it also runs at install and at
startup, since registered scripts survive a browser restart and the store may have been edited while
the extension was off. Newly registered origins are additionally injected into their **already-open
tabs**, because a freshly registered script only reaches documents loaded after it — being told to
reload the page you just connected from is the sort of step nobody remembers.

The script (`src/content/instance.ts`) does exactly one thing: carry a listing handoff. It reads no
instance data and holds no token.

### The handoff

It is the **registration contract again**, on a second element (`#stamporama-assistant-listing`): the
bulk listing workspace (#322/#407) writes the listing kit (#405) into it as JSON, the extension
answers by setting `data-*` attributes on the same node. Text in, attributes out — the page owns the
node and React re-renders it, so nothing else survives the round trip.

The toolbar click that grants `activeTab` for registration is unavailable here, and that is the whole
reason the origin is scripted: the click that starts a listing is on an offer card, not on the icon.

| | |
|---|---|
| In | `{ v: 1, requestId, task }` as the element's text |
| Out | `data-listing-state` = `running` \| `filled` \| `error`, `data-listing-message`, `data-listing-request`, and on success `data-listing-report` |

`requestId` is minted by the page and echoed back, so an answer says which handoff it answers rather
than leaving a leftover one to be read as the current one; a request already answered is ignored, so
the page re-rendering that node is not read as the collector asking again. `data-listing-report`
carries the module, the form URL and the `filled` / `skipped` lists field by field — the message
alone only counts them.

`<html>` additionally carries **`data-stamporama-assistant`** (the extension's version) on every
instance page the script runs on. Without it the page has no way to know the Assistant is installed
*and* scripting this origin, and **List via Assistant** would be a button that silently does nothing.

### What happens in between

The background worker (`src/background/listing.ts`) is the wiring `listing-run.ts` deliberately does
not contain — the part with a browser to drive, and the part a second marketplace reuses unchanged:

1. `resolveListingTarget(task)` → the module and the sale form's URL, or a refusal naming its reason.
2. Open the form in a tab **beside the workspace** (`openerTabId`, next index) and wait for it to
   load — with a 90 s cap, and a closed tab reported as such, since a promise that never settles
   leaves the offer card spinning for ever.
3. Ask the content script there to `fill` — DOM work, so it happens in the page — which runs
   `fillListing`, checks `isFormUrl` first, and **stops before submit**.
4. Report back onto the workspace's node.

The task is self-contained, so this needs no profile and makes no instance call: the origin that
wrote it is one the collector registered, and the form is filled from the payload alone. Storing the
listing URL and moving the offer Ready → Active is the page's own job (#407) — the extension reports,
the instance decides.

## The flow

On a Colnect stamp **list** page (a country/year list — cards are `div.pl-it`) the toolbar icon
carries a **badge counting the stamps that need action** — `auto` matches waiting to be written plus
the ones needing a decision. Amber means something needs deciding, green means everything is
unambiguous, and no badge means there is nothing to do on this page.

Producing that count matches the page against your instance as it loads (read-only — a dry-run never
writes). Turn **Match pages as they load** off in Options to keep the extension silent until you open
the window; the badge then just counts the stamps found on the page, in blue. Blue is also the
fallback when the instance can't be reached, so a missing badge never quietly means "offline".

Clicking the icon opens the Assistant as a **centred window** (920×760) rather than a toolbar popup —
a popup is capped at 800×600 and anchored to the icon, too cramped to compare an item against
candidate stamps. On a wide window each row shows the Colnect item and the stamp it resolved to
**side by side**. Clicking the icon again re-points and reloads the same window instead of opening a
second one — that click *is* the refresh gesture, so there is no rescan/re-match button.

The window reuses the load-time match when it is still current, so it opens instantly; otherwise it
extracts the page and **matches it** as a **dry-run** (sent in chunks, a few in flight at once, with
a progress bar) — so you land directly on the decisions. That call only reads: nothing is
written until you confirm. **Re-match** re-runs it; **Rescan** re-reads the page and matches again
after you navigate.

Both sides of a row use the **same layout** — label, then picture plus name / secondary line /
catalog numbers — so the Colnect item and your stamp can be read across, line against line, with the
two pictures meeting in the middle.

The Colnect catalog numbers are **marked by what each one means** for you: green = matched your
stamp (the evidence the match was made on), blue = you keep that catalog but your stamp has no number
for it (Colnect knows something you don't — the backfill of #280), red = your stamp has a different
number there, grey = a catalog you don't keep. A colour key sits above the results.

Each row also shows a **picture on both sides** (#282): the Colnect thumbnail and the stamp's own
photo from your collection. The Colnect one is captured from the already-rendered image in the page
(canvas → `data:` URL) rather than hotlinked, since the extension page is a different origin; the
Stamporama one is fetched with the Assistant token and shown via an object URL, because an
`<img src>` cannot carry an auth header. Either side simply shows nothing when there is no image (or
when Colnect serves its thumbnails from a CORS-less CDN, which taints the capture canvas).

Each item shows its Colnect side (name, item-ID, catalog codes) next to
the stamp it resolved to in your collection (name, year, area, catalog numbers). Results are grouped
so only what matters stays open:

- **Needs your decision** — ambiguous or conflicting, pick a stamp.
- **Will link automatically** — unambiguous, ready to write.
- **Already linked** / **Skipped** — folded away (click to expand).

Then **Write auto-matches** commits the unambiguous ones — sending back only the decisions still
owing a write, not the whole page again, so the cost is the size of what it writes rather than of
what you were reading — and **Use this** commits a specific
candidate; each is gated by an in-popup confirm naming the active profile and instance URL (a native
`confirm()` is avoided — it can dismiss an MV3 popup). Written items move to *Already linked*
immediately. **Rescan** re-reads the page after you navigate.

## Listing (#408)

A platform module has **two halves**, and the second one is optional:

| | Extraction (#249/#253) | Listing (#408) |
|---|---|---|
| Direction | reads a marketplace page | writes one |
| Interface | `matches(url)` + `extract(doc)` | `listing: { formUrl, isFormUrl, fill }` |
| Required | yes | no — a read-only module is a complete module |

A module without the listing half simply offers no **List via Assistant** (#407); the registry says
which modules carry which (`moduleReports()`), so a surface asking "can the Assistant post here?"
never consults a hard-coded list of ids.

The task a module fills from is the **listing kit** (#405) — the endpoint's payload unchanged,
mirrored by hand in `src/platform/listing.ts` the way `core/decisions.ts` mirrors the matcher
response. It says what the listing *holds* — catalog item-IDs, graded conditions, a quantity, a
price, the two texts, the photos in upload order — and never how a form is laid out. Mapping those
onto fields is the module's whole job, which is why Colnect's URL shape and field names appear
nowhere outside `src/platform/colnect/`.

Driving one is `src/platform/listing-run.ts`, and it is **two steps** because a navigation sits
between them:

1. `resolveListingTarget(task)` → the module that owns the platform and the sale form's URL.
2. `fillListing(task, doc, url)` on the page that lands there → a `ListingFillOutcome`.

Both are pure — no `chrome.*`, no fetch — so opening the tab and reporting back to the instance stay
in the wiring (`src/background/listing.ts` and the handoff above, #409), which is the part a second
marketplace reuses unchanged. Three things are
deliberate:

- **Nothing is submitted.** Filling stops before submit; the collector clicks the platform's own
  button, so nothing reaches a marketplace without a human look.
- **The page is checked first.** `isFormUrl` guards the fill, because the collector may have
  navigated on and filling a page that is not the sale form is worth refusing outright.
- **The outcome is a report, not a verdict.** `filled` and `skipped` both come back, each entry named
  for the collector rather than for the DOM. A field the task cannot answer — an unmapped condition
  above all — is a skip and not an error: the rest of the form is still filled.

Refusals name their own reason, and the three ways a task can fail to find a module — the platform
names none, the id is unknown here, the module only reads — are three different answers.

### Colnect's half (#410)

`src/platform/colnect/listing.ts`, against the form mapped in #402:

- **The komplet is declared in the URL**, not assembled in the form:
  `…/sell/new/category/stamps/item/<id>%2C<id>%2C…` over the copies' Colnect item-IDs (#247) in
  listing order. Ids are deduplicated — the form keys one fieldset per item, so two copies of one
  stamp cannot be declared twice; the copies that fall away are **named in the report**.
- **Filled**: each copy's condition (`new_sale[cond_20_<id>]`, translated through the collection's
  Colnect mapping, #404), the price, the number of sets, the short description and the private note.
- **Left exactly as served**: `expiry_date`, `auto_renewal_times`, `auto_renewal_days` — required,
  pre-filled, and matching nothing in Stamporama, so writing our own values would clobber the
  collector's defaults for no gain. `options[] = separate_listings` is likewise never touched, but a
  *ticked* one is reported: it splits the entry into one listing per item, moves pricing to the
  per-item fields and turns pictures off entirely.
- **An over-long text is neither written nor truncated.** Truncating mangles wording the collector
  chose, and assigning past `maxlength` in script is not refused the way a paste is — so the form
  would carry a value Colnect goes on to reject. The report gives both numbers and points at the
  counter in Stamporama (#403), which is where it is fixed.
- **Currency is a seller-level Colnect setting**, not a form field, so the offer's currency has
  nowhere to go here. That is what a platform locking its currency (#196) is for: the two are agreed
  once, in settings, rather than checked on every listing.

### Closing a Colnect sale (#729)

The way down, and deliberately **not** part of the listing half: nothing is filled and no form is
driven. An Active Colnect offer's **Close via Assistant** writes a `CloseTask` (`offerId`,
`collectionId`, the sale code `saleId`, a label) into a sixth handoff node,
`stamporama-assistant-colnect-close` (`src/core/colnect-close-handoff.ts`), after the collector
confirms in Stamporama.

- The worker (`src/background/colnect-close.ts`) finds a Colnect tab — an open one first, the same
  `colnect-tab.ts` the list apply and export use — and has its content script post
  `/<lang>/sell/close_sale` with `sale_id=<code>` on the collector's own session (ADR-0042).
- `src/platform/colnect/sale-close.ts` is the only place the request is built and the answer read:
  `200` + `OK` is closed, `404` is no such sale, anything else is not closed, with Colnect's own
  sentence quoted where it is a sentence.
- The answer comes back **in the same message**, not as progress notices — it is one request — and
  lands on the node as `closed` or `error`. The page withdraws the offer on `closed`; the extension
  never touches the offer.

### Reading the Colnect market (#2454)

A **read**, and the second thing after the list export that the Assistant fetches from Colnect rather
than drives. An offer on Colnect's **Check Colnect market** writes a `MarketTask` (`offerId`,
`collectionId`, the Colnect item ids with their catalogue labels) into a seventh handoff node,
`stamporama-assistant-colnect-market` (`src/core/colnect-market-handoff.ts`).

- The worker (`src/background/colnect-market.ts`) takes a tab from `colnect-tab.ts` and asks its
  content script for each item in turn; the content script fetches
  `/en/stamps/marketplace/item/<id>/sort/by_price`, every page of it, on the collector's own session —
  Colnect's anti-bot interstitial answers anything else — and parses it there, the worker having no
  DOM.
- `src/platform/colnect/market.ts` is the only reader, tested against markup copied from the live
  page: condition by grade number, price and currency off the `content` attributes, Colnect's own
  conversion marked, lots counted rather than read. A page that is not the market list is an error,
  never "no listings".
- The whole read goes back on the node (`data-market-result`) with `done`; the page records it. The
  extension decides nothing about it — which listings are the collector's own, or what a price is in
  the offer's currency, is the instance's to work out.

### Reading a stamp's Colnect picture (#3788)

Resting the pointer on a suggestion's *Photo* spot in the tile identify dialog asks for one page's
answer: the address of the picture on that stamp's page, and what the page says of its variants (#3812). A tenth handoff node,
`stamporama-assistant-colnect-photo` (`src/core/colnect-photo-handoff.ts`); the worker
(`src/background/colnect-photo.ts`) reads one stamp at a time through the market read's tab, and
`src/platform/colnect/photo.ts` is the only reader. The address goes back rather than the bytes, which
Colnect's picture server lets no other site read; the page draws it. `<html>` carries
`data-stamporama-assistant-colnect-photo` so that the page asks only a build that can answer.

## Find in Stamporama (#529)

The one gesture that is **not** a toolbar click: a selection on any page, right-clicked →
**Find "…" in Stamporama** (`contextMenus`, `contexts: ["selection"]`). The icon already means three
things decided by what the page *is*; this is decided by what was **pointed at**, which is a
different question and gets its own affordance.

It needs **no content script and no `activeTab`**: the selected text arrives inside the click
(`info.selectionText`), so it works on sites the extension otherwise never touches — which is the
whole point, since the marketplaces a collector browses mostly have no module here.

The click opens `search.html` in the shared Assistant window slot, carrying the selection as `?q=`.
The window is a read: `GET …/api/collections/<id>/search?q=` through the worker
(`background/search-client.ts`), bearer-token as every other instance call, and the instance answers
three groups — stamps, issues, copies — each row a **relative path** that the client turns into an
address against the origin the profile authenticated against, exactly as the offer lookup does
(#466). Nothing is written from this window.

The window then renders **four** sections, goal rows first: the stamps a collecting goal is still
looking for (#3131) are split out of the stamps group into a section of their own, and the *Stamps*
section is what is left. Split rather than highlighted — a row repeated in both would make the first
section a decoration — and a section rather than a chip, because a row found by scrolling past
twenty stamps is a row found too late.

A goal row is **one row per goal and stamp**, worded by the instance: the goal's name, what is held
and what would be better, and the certificate the goal asks for at the stamp's value. The statuses
drawn are *missing*, *no certificate* and *looking for better*, in that order across the whole
result; a goal content with what is held has no row. The held-copy count (#348 and #528's variant
descendants, never summed) rides on goal rows too: a stamp held below a goal's line *is* the upgrade
case. Nothing is judged in the extension, and an instance that sends no goal status gives no goal
rows. The window had a *want list* section until the want list was retired (#3133); a `wants` field
an older instance still sends is not read.

A **copy** row carries the inventory row's own disposition chips (#99/#550) — *In collection*, *For
sale*, *For trade*, in the app's order, wording and hues — because which piece this is answers only
half the question at an auction: whether it is a keeper, a duplicate already for sale or trade
material is the half that decides the bid, and reading it otherwise means opening the copy. All three
are independent flags and any number can show at once; none showing is a copy whose disposition was
never decided, which is what the app's row says too, so no *No disposition* chip is invented here.

The query is re-runnable in the box, because a selection is a proposal: it catches whatever the
mouse caught. The menu creation is `removeAll` + `create` on both `onInstalled` and `onStartup` —
Chrome persists context menus and refuses a duplicate id, so a plain `create` would make an update
the one event that breaks the entry.

## Layout

- `src/platform/` — the `PlatformModule` interface + registry; `colnect/` is the first module (#249),
  registered by the content bootstrap. It reads two page shapes: catalog **list** pages (`div.pl-it`
  cards) and a **single stamp's** page, where the minor-variant rows carry catalog codes in the same
  abbreviated form. The main stamp on that page is skipped — its codes are printed with full catalog
  names, which the abbreviation mapping (#248) can't key off. `listing.ts` is the listing half's
  contract + the mirrored task shape, `listing-run.ts` the neutral driver (#408), and
  `colnect/listing.ts` the Colnect sale form's URL shape and field names (#410) — the only file that
  knows either.
- `src/core/` — profile store + colour derivation (#251), the registration payload contract (#252),
  the listing handoff contract (#409), decision types, message contracts.
- `src/background/` — service worker + instance HTTP client (bearer-token, CORS-free background
  fetch) + the registration exchange (#252) + the instance-origin script registration and the
  listing run (#409).
- `src/content/` — two scripts. `index.ts` is the extractor bootstrap: it runs declaratively on
  `colnect.com` (for the badge), is injected on demand by the popup (covering tabs already open
  before an extension reload), and fills a sale form when the worker asks (#409). `instance.ts` runs
  on a registered instance's own origin and carries listing handoffs, nothing else.
- `src/popup/`, `src/options/` — the generic flow UI (with the target badge + profile selector) and
  the profile manager.
- `src/capture/`, `src/search/` — the two windows that are not the match window: one auction lot read
  off the page in front (#355), and "have I got this?" asked about selected text (#529). Each is its
  own entrypoint and its own HTML, sharing the match window's palette and profile badge and nothing
  else — three different questions, one window slot.

## Boundaries

Colnect DOM specifics live in `src/platform/colnect/` (#249). Packaging and distribution (#288) are
`archive.mjs` / `pack.mjs` plus the `publish-extension` CI job — see ADR-0017.
