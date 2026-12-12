# ADR-0086: The Agent API Moves Files Through One-Time Links, Not Through the Model

## Status

Accepted, implemented in #3107 (downloads: `export_catalogue`). Requested by the owner on
2026-12-12. It sits on [ADR-0050](0050-versioned-agent-api.md) (one registry, REST and MCP
generated from it) and adds **no dependency**, **one table** and one migration that touches nothing
existing. #3108 (uploads for `import_changes`) builds on the same links.

## Context

Everything the agent API answers is JSON read by a model, and every convention of the surface
follows from that: short rows, a hard page limit, a cursor (`agent-api.md`, *The conventions*). That
is right for *which of these twenty stamps*, and wrong for *every stamp of this area*: an area of
three thousand stamps is thirty calls of a hundred rows, every row paid for in context, and the
work in the other direction — a few thousand changes worked out by a program — has no way in at
all but a hundred items a call.

The data is not for the model. It is for the program the model runs: a script in a code tool that
matches catalogue numbers, or builds the rows to write back. So the question is how a file gets
between the instance and that program without passing through the conversation.

The program is handed an address and nothing else. It is not the MCP client: it does not hold the
connector's OAuth token, and a download tool cannot be told to send an `Authorization` header. So
whatever is built has to work from the address alone.

## Decision

### 1. An operation answers with an address, and the file moves outside the conversation

An operation that would answer with thousands of rows answers instead with `url`, `expiresAt` and
**how many rows of each kind the file holds**. The counts are what the model reads; the file is
what the program reads; and the counts are also how the program knows the file arrived whole.

### 2. The key in the address is the whole credential, so everything else about it is tight

A link (`AgentFileLink`; rules in the pure `agent-file-link-rules.ts`, rows in
`agent-file-links.ts`) is:

- **unguessable** — 32 random bytes, the Assistant token's own figure — and **stored only as its
  SHA-256**, so nothing read out of the database opens a file;
- **for one collection**, named by the link's row and by nothing in the request;
- **for one thing** — its `purpose`, with a `spec` only that purpose's reader reads;
- **good once** — claimed in a single `UPDATE … WHERE usedAt IS NULL AND expiresAt > now`, so of
  two requests following one address the database serves exactly one;
- **good for fifteen minutes**, and deleted when the next link is made after that.

It is followed at `/api/files/<key>`, **outside `/api/v1`**: that prefix takes a token and nothing
else, and this route takes no token. The route is rate limited per client address before the key
is looked at, answers `no-store`, refuses `HEAD` (Next would answer it by running `GET`, spending
the link on a request that takes no file) and is kept off the session proxy.

### 3. Asking for a link takes the permission the file's direction needs

Making a link is an ordinary operation behind the ordinary credential and the ordinary scope
check: a link to **read** needs `read`, a link to **write** will need `read_write` (#3108). The
operation that makes a download link declares `writes: false` although it is a `POST` — it writes
the link's row and nothing of the collection — and is a `POST` because each call mints a
credential, which a `GET` may be repeated into doing.

### 4. A download is written when the link is followed, and nothing is stored but the question

The link's `spec` is the selection, resolved to ids. The file is streamed from the database, a
batch of rows at a time, when the address is followed. Nothing is written to storage, so there is
no file to expire, to clean up after a link nobody followed, or to leave behind on a disk.

## Consequences

- The counts in an answer are of the moment the link was made. A catalogue edited in the quarter
  of an hour before the download shows in the file and not in the counts — said in the tool's
  description, and the reason the counts are described as *as counted when the link was made*.
- A download cut off half-way has spent its link. The tool makes another; nothing is resumable.
- **A link is not tied to the credential that asked for it.** A token revoked within the quarter
  of an hour stops minting, and does not kill the links already made. Tying them would mean
  carrying a credential's identity into every operation's context, for a window this short on a
  link that works once.
- The address is a secret for fifteen minutes and appears in the conversation. The tool's
  description says not to post it anywhere; the lifetime and the single use are what bound the
  damage if that is ignored.
- A new kind of file is a new `purpose` with its own reader. **It is never a second way to
  authorise the route**: the route trusts the link's row, and only that.

## Alternatives considered

- **Bigger pages.** The limit is not the problem; the model reading the rows is.
- **The token in the query string** (`/api/v1/…?token=`). It works from an address alone — and
  puts a credential that lasts until revoked, and that can write, into a URL that is logged and
  pasted. A link that reads one file once is the smallest thing that can be in that position.
- **Writing the file to the storage backend and linking to that.** A second copy of the catalogue
  at rest, a lifetime to enforce on it, and on cloud storage a signed URL with its own rules — for
  a file the database can produce on demand in a few seconds.
- **MCP resources or embedded file content.** They pass through the client and, in practice,
  through the model's context, which is the thing to avoid; and `/api/v1` would need a second
  mechanism anyway.
