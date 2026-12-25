# In-app feedback

*Send feedback* (#2720): where it is offered, what a report carries, where it is read. Read this
before touching `src/lib/feedback*.ts`, `src/app/feedback/`, `/api/feedback` or the admin MCP tools.
The triage persona is [`feedback-triage.md`](feedback-triage.md); the panel is [`admin.md`](admin.md).

- **It is the installation's setting, off by default** (#3477; the owner, 2026-12-21).
  `STAMPORAMA_FEEDBACK=on`, read per call by `feedbackEnabled()` (`feedback-setting.ts`, pure, server
  side only; components are handed the answer); not a switch on the panel. **Off:** the sidebar's icon
  is a plain link to the project's new-issue page (`SidebarFeedback`, `NEW_ISSUE_URL`), with nothing
  filled in; the shared pages keep their *Source code* link and show nothing in the entry's place;
  `POST /api/feedback` answers `403` before it reads anything, the session included; the panel leaves
  its section out; and no feedback tool is offered through MCP, neither the administrator's four
  nor a collector's own three (`operationsForMcpCaller`). **Nothing is deleted by turning it off**, and
  the picture sweep goes on.
  Everything below is about an installation that has it on. A new way in asks the setting, which
  `tests/unit/feedback-setting.test.ts` holds.
- **Two entry points, one dialog, two names** (#3642; the owner, 2026-12-25). Inside a collection it is the
  sidebar's *Send feedback* (an icon in the footer row and on the rail), signed in. On the five pages shared with a
  customer — `/p`, `/s`, `/t`, `/spec`, `/fb` — it is `SharedPageFeedback`, *Report a problem*: one muted, non-printing
  line at the foot of the page, in the page's language (`feedback-labels.ts`: en, pl, de, English
  otherwise), for a visitor with no account. **Discreet is the owner's word** (2026-11-27): the page
  is the seller's document for their buyer and the link is not part of it. It is not on the dead-link
  notices, and `/o/…` is a signed-in redirect, not a shared page. The contact field is offered only
  to somebody without an account in that browser; a collector is reachable through theirs, and the server
  keeps no contact of a signed-in sender. The dialog's title is `labels.entry[place]`.
- **The dialog is portalled to `<body>`** (#2725). The sidebar that opens it is `position: sticky`,
  its own stacking context, so drawn in place the dialog ranked only within the sidebar and the
  stamp cards of the main column painted over its fields (v1.4.0). `FeedbackDialog` returns
  `createPortal(<DialogShell …>, document.body)` for every entry point, shared pages included;
  `tests/unit/feedback-dialog-portal.test.ts` holds it there.
- **`POST /api/feedback` takes a request with no session, on purpose**, and that is bounded three
  ways: an anonymous request must name a shared page **whose link this instance issued** (#3342:
  `isIssuedSharedPageToken` in `feedback-shared-page.ts` looks the token up with each kind's own
  reader, untouched, before the route is redacted; an expired or locked link still counts, an unknown
  one is `401`, as is any other page); `rate-limit.ts` allows
  five an hour per address and sixty an hour for all anonymous senders together (`429`); and the
  message is capped at 4,000 characters, context trimmed. A hidden field a person never sees is
  answered `200` and stored nowhere. A signed-in sender has thirty an hour.
  **Everything that can refuse without the body does so before reading it** (#2746): no
  `Content-Length` is `411`, a declared length over `MAX_FEEDBACK_REQUEST_BYTES` is `413`, an
  anonymous request without the `x-feedback-shared-page` header (`FEEDBACK_SHARED_PAGE_HEADER`, sent
  by the shared pages' dialog) is `401`, and the rate limits answer `429` — all unread. The body is
  then read from the stream by `readBoundedBody` (`bounded-body.ts`) with a hard cap of the declared
  length, so a body that sends more than it said is cut off at `413`, not buffered; never
  `request.json()` or `request.formData()` on the raw request. The header decides nothing alone:
  the body's route must still be a shared page. Its value is the page's path (#3632), for a proxy that has
  to tell which link a report belongs to; the route here only asks whether it is there. The address the limits key on is `clientAddress`'s
  (`STAMPORAMA_CLIENT_IP_HEADER`, #2747; `docs/architecture/overview.md` § *Behind a reverse proxy*).
- **A picture is decoded with a pixel ceiling** (#3342): `prepareConversationAttachment` — the reader
  of feedback, conversation and sale attachments — passes `limitInputPixels:
  ATTACHMENT_MAX_INPUT_PIXELS` (2^26, about 67 megapixels, so a 50-megapixel phone photo passes) to
  `sharp`; a larger picture is refused as unreadable. The owner's own scan and photo pipelines keep
  `sharp`'s default, since a high-resolution scan sheet is legitimately larger.
- **Pictures ride along, from anyone who may send** (#2727; the owner, 2026-11-28): images only —
  PNG, JPEG, WebP, read from the bytes (`sniffFeedbackAttachment`, the conversation log's reader with
  PDF refused) — **at most 5 per report, 10 MB each and 20 MB together** (#3642), for an anonymous visitor of a shared page as
  for a signed-in collector. The rules are `feedback-attachment-rules.ts` (pure; the dialog checks
  count, size and declared type as files are added, the route checks them again, the bytes are the
  server's); the dialog takes them from a picker or **pasted anywhere in it**. The request is then
  `multipart/form-data` — the report as JSON in `report`, the files in `file` — and a report without
  pictures may still be plain JSON. A refused picture refuses the whole report (`400` too many,
  `413` too large, alone or together, `422` not a picture), and nothing is stored. The answer's `problem`
  names the limit that was passed, and the dialog says it in its own language (`refusedSentence`), stays
  open and keeps the text and the pictures. **`/api/feedback` is out of the
  proxy's matcher** (`src/proxy.ts`): Next buffers a body for the proxy only up to
  `proxyClientMaxBodySize`, 10 MB by default, and hands the route the cut copy — every other
  upload is kept off it by its `multipart/form-data` type since #2735
  ([`platform-auth.md`](platform-auth.md)). The rows are
  `FeedbackAttachment`, shaped like a sale's files and prepared by the same
  `prepareConversationAttachment` (thumbnail, cleaned name), but **owned by no collection**: bytes
  under `feedback/<uuid>/`, written before the rows and removed on a failure, not counted in any
  collection's storage. The cascade from a report drops rows only — and nothing deletes a report
  today; whatever starts to must delete the bytes. **A closed report loses its pictures after 90
  days** (#3365; the owner, 2026-12-17): `purgeClosedFeedbackPictures` (`feedback.ts`), hourly from
  `instrumentation-node.ts`, deletes the bytes and thumbnail and then the row of every picture whose
  report is `resolved` or `dismissed` and was last updated before `closedFeedbackPictureCutoff`
  (`feedback-attachment-rules.ts`, `CLOSED_FEEDBACK_PICTURE_DAYS`). There is no closing date, so
  `updatedAt` is the clock — a later note or link restarts it, which errs on keeping; a picture whose
  bytes could not be deleted keeps its row for the next pass. The report is untouched. A constant,
  not a setting, like the visit sweep's. The panel shows them through
  `/api/admin/feedback-attachments/<id>` (an administrator's session, `404` for anyone else);
  `get_feedback` lists them, and **`get_feedback_attachment` answers with the picture itself**, an
  MCP `image` block — as it came when it is at most 1568 px and 3.5 MB, otherwise a WebP fitted
  inside 1568 px — so the triage persona can look at a screenshot.
- **A share link's token never reaches the table.** `redactRoute` (`feedback-rules.ts`) replaces it
  with `[token]` and drops the query before anything is stored — the token is a credential, and a
  report is read by more people than the link was sent to. Which kind of page it was is `sharedPage`.
  `tests/unit/feedback-rules.test.ts` and the integration test both assert the secret is gone.
- **Context is flat text columns, not one `Json`**: `route`, `appVersion` (the server's own), `userAgent`,
  `viewport`, `language`, `timeZone`, `theme`, `recentErrors` (the page's last five script errors,
  remembered by `feedback-context.ts` from the moment a screen carrying the entry point is drawn). A
  `Json` column would also have to be added to the list `tests/unit/prisma-text-trim.test.ts` pins.
- **The dialog names everything that rides along** (#3641): `attached` in `feedback-labels.ts`, one
  sentence for a signed-in sender, one for a visitor of a shared page, who is not told of an account
  or a collection, and one for somebody signed in there, whose account the server records (#3642). A field added to `feedback-context.ts` or to `createFeedbackReport` goes into both,
  in all three languages, and into the user guide; `tests/unit/feedback-rules.test.ts` holds it.
- **And shows every value on request** (#3642): `sentAlong` (`feedback-sent-along.ts`, pure), drawn by
  `sent-along.tsx`. It reads the browser's fields with `readFeedbackContext`, which the server stores by, so
  the list is what will be stored, a shared page's address without its token included; the context is gathered
  once, as the dialog opens, and that is what is sent. What the server adds comes from the page as
  `FeedbackServerAdds`: the collection's layout, or `sharedPageFeedbackAdds()` on a shared page, which reads the
  session as the route does. The integration test compares the list with a stored report, column by column.
- **The collection is resolved from the slug for the sender's own account**, so a report cannot be
  attached to somebody else's collection. `userId` and `collectionId` go null when either is deleted:
  a report outlives both.
- **Reading everybody's and updating are an administrator's, checked in `feedback.ts`** whichever surface asks —
  the panel's server action or the MCP tools. Status is `new` / `triaged` / `resolved` / `dismissed`;
  `issueUrl` must be `https://github.com/<owner>/<repo>/issues/<n>`.
- **The admin MCP tools are a second list, `ADMIN_OPERATIONS`, not part of `OPERATIONS`**
  (`agent-api/admin-registry.ts`): `list_feedback`, `get_feedback`, `get_feedback_attachment`,
  `update_feedback`. They are about
  the instance, not the token's collection, so they are **not on `/api/v1` and not in its OpenAPI
  document**; `/api/mcp` adds them for a credential whose account is an administrator
  (`operationsForMcpCaller`). For anyone else they do not exist — absent from `tools/list`, and a
  call by name answers as any unknown tool does. The scope check is the ordinary one: a `read`
  credential is refused on `update_feedback`. `get_feedback` returns ids, never a name or an address,
  and says only `contactGiven` — the persona works towards public issues.
- **A collector's assistant sends reports and reads the collector's own** (#3638): `send_feedback`,
  `list_my_feedback` and `get_my_feedback` (`operations/my-feedback.ts`, a list of their own,
  `REPORTER_OPERATIONS`), for every account, on `/api/mcp` only and with no `collection`.
  - **Sending is the dialog's own way in**: `sendFeedbackReport` stores and notifies, and
    `countSignedInFeedback` is one count for both. What both need goes in `feedback.ts`, never in the route.
  - **The mark is the server's**: `source` `mcp`, from `FeedbackSender.through`, never from the call. Such a
    report has `route` `MCP_FEEDBACK_ROUTE`, no collection and no browser data; the panel says *Sent by an
    assistant (MCP)*.
  - **Pictures**: the dialog's rules, and 6,000,000 bytes together before base64
    (`MAX_MCP_FEEDBACK_BYTES`), so that a call fits into 8 MiB. One refused refuses the report.
  - **One's own reports are those sent signed in**, whichever way. Another's id, an administrator's call
    included, is answered as an unknown one. A connection that reaches some
    collections sees all of them. The issue, the note and the collection are never in an answer.
  - **The sender is told a status in other words** (`reporterStatus`): `new`, `accepted`, `done`, `closed`.
    `done` means settled; no text says that a change is in the version in use, which the app cannot know.
  - `comments`, `canComment`, `canReopen`, `reopenUntil` and `lastCommentBy` stand empty until #3639.
  - **A `read` connection can use all three, sending included** (the owner, 2026-12-25): the collector talks
    to whoever runs the app and changes nothing in a collection. `send_feedback` still says `writes: true`,
    so `readOnlyHint` is false and a client can ask first; `readScopeSuffices` is what lets it through.
- **One thing leaves the instance, and it carries nothing** (#2721). After a report is stored,
  `sendFeedbackReport` calls `fireFeedbackNotification()` (`src/lib/feedback-notify.ts`): `POST FEEDBACK_NOTIFY_URL`
  with `authorization: Bearer FEEDBACK_NOTIFY_TOKEN`, `anthropic-version: 2023-06-01`,
  `content-type: application/json` and the body **exactly `{}`** — a claude.ai routine's API trigger,
  which refuses a body with a `text` field (403 *this project is paused*). The routine answers
  "New in-app feedback." in the project and the coordinator starts the triage
  ([`feedback-triage.md`](feedback-triage.md)). The rules, each held by
  `tests/unit/feedback-notify.test.ts`: it is **not awaited and cannot throw**, so a report is
  stored and answered whatever the trigger does; **at most one fire per 5 minutes** (#3342) (in memory, per
  process — the claim is taken before the request, so a trigger that is down is not hammered);
  **both settings or nothing**, silently; `https` only; a five-second timeout; and **the log line is
  the status code or the error's name — never the token, the address or the response body**. Not
  fired for a refused request or a filled hidden field. Do not add report content to the body: the
  triage reads reports through the admin tools, and the trigger would refuse it anyway.
- **The two settings belong to the installation's `.env`**; how they get there on the owner's
  instance is the deployment's business, outside this repository (#3016).
