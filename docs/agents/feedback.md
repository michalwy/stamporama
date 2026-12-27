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
  its section out; and no feedback tool is offered through MCP, neither the administrator's
  nor a collector's own (`operationsForMcpCaller`). **Nothing is deleted by turning it off**, and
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
  collection's storage. The cascade from a report drops rows only, so a report is deleted in one way
  (*Deleting a report*, below). **A closed report loses its pictures after 90
  days** (#3365; the owner, 2026-12-17): `purgeClosedFeedbackPictures` (`feedback.ts`), hourly from
  `instrumentation-node.ts`, deletes the bytes and thumbnail and then the row of every picture whose
  report is `resolved` or `dismissed` and was closed before `closedFeedbackPictureCutoff`
  (`feedback-attachment-rules.ts`, `CLOSED_FEEDBACK_PICTURE_DAYS`). **The clock is `closedAt`** (#3703), so a
  later note, link or comment does not restart it, and closing the report again does; one closed before
  #3639 has no such date and counts from `updatedAt`. A picture whose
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
  attached to somebody else's collection. `collectionId` goes null when the collection is deleted: a report
  outlives it, but not its sender's account (*Deleting a report*, below).
- **Reading everybody's and updating are an administrator's, checked in `feedback.ts`** whichever surface asks —
  the panel's server action or the MCP tools. Status is `new` / `triaged` / `in_progress` / `waiting` /
  `resolved` / `dismissed` (*The conversation, and the fix*, below);
  `issueUrl` must be `https://github.com/<owner>/<repo>/issues/<n>`.
- **The admin MCP tools are a second list, `ADMIN_OPERATIONS`, not part of `OPERATIONS`**
  (`agent-api/admin-registry.ts`): `list_feedback`, `get_feedback`, `get_feedback_attachment`,
  `update_feedback`, `comment_feedback`. They are about
  the instance, not the token's collection, so they are **not on `/api/v1` and not in its OpenAPI
  document**; `/api/mcp` adds them for a credential whose account is an administrator
  (`operationsForMcpCaller`). For anyone else they do not exist — absent from `tools/list`, and a
  call by name answers as any unknown tool does. The scope check is the ordinary one: a `read`
  credential is refused on `update_feedback` and `comment_feedback`. `get_feedback` returns ids, never a name or an address,
  and says only `contactGiven` — the persona works towards public issues.
- **A collector's assistant sends reports, reads the collector's own and writes about them** (#3638, #3639):
  `send_feedback`, `list_my_feedback`, `get_my_feedback`, `comment_on_my_feedback` and `reopen_my_feedback` (`operations/my-feedback.ts`, a list of their own,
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
    collections sees all of them, and with an external provider so does one that names none here (#3670), which
    has these five tools and nothing else → [`agent-api.md`](agent-api.md). The issue, the note and the collection are never in an answer.
  - **The sender is told a status in other words** (`reporterStatus`, `feedback-lifecycle.ts`): `new`, `accepted`,
    `in_progress`, `waiting`, `fix_ready`, `done`, `closed`; and who wrote an entry as `you` or `support`,
    never which administrator, which is not even kept.
  - **A `read` connection can use them all, writing included** (the owner, 2026-12-25): the collector talks
    to whoever runs the app and changes nothing in a collection. Those that write still say `writes: true`,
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

## The number

What people call a report (#3687; the owner, 2026-12-26): five characters, `4W8PM`. `feedback-number.ts`, server side.

- **It is worked out from the report's id, never stored or counted**: so old reports have one, and it says nothing of
  how many there are. People have been told these numbers, so **the rule never changes**; the unit test pins three.
- **Two reports can share one.** A search shows every match (`listFeedbackReports` with `number`, for the panel and
  `list_feedback`), and links, routes and tools take the id. The number opens nothing.
- **It is wherever a person meets a report**: the thanks after sending, *My feedback*, the mail, the panel, and `number`
  in every tool's answer. A new place that names a report names it so.
- **A visitor is told the number and never the id** (`POST /api/feedback`). Those thanks are its only place, so they
  stay until closed (`untilClosed` in `toast-provider.tsx`).

## My feedback

The sender's own screen (#3640; the owner, 2026-12-25): `/c/<slug>/feedback` and `/<reportId>` under it.

- **It decides nothing itself.** It reads what the collector's tools read (`agentOwnReportRow`, `agentOwnReportDetail`,
  through `/api/my-feedback`) and writes through `feedback-conversation.ts`. What may be done with a report comes
  with it (`canComment`, `canReopen`, `reopenUntil`). A rule about own reports goes there, never into the screen.
- **The reports are the person's**, so the list is the same in every collection of theirs, closed ones apart, and
  the routes name no collection. An administrator sees only their own here, too; everybody's are on the panel.
- **The words are the owner's**: `feedback-reporter-words.ts` (pure), held by a unit test. Only *Waiting on you*
  stands out, in amber. *Closed without change* refers to the conversation only where support wrote something.
- **Three ways in**: the sidebar beside *Send feedback*, the bell's group *Question about your feedback*, and *See
  your report* in the thanks after sending, for which `POST /api/feedback` tells a signed-in sender the report's id.
  Shared pages have none, nor have the phone screens.
- **With an external provider the list says that it holds what was sent from here**: the same account may be used
  in other installations.
- **After the 30 days** the form opens filled in with a text that names the old report (`followUpMessage`).

## The conversation, and the fix

Built by #3639; the rules are pure, in `feedback-lifecycle.ts`, and every writer goes through them.

- **A report sent signed in has a conversation** (`feedback_comment`): entries by the `reporter` and by `support`, at
  most 4,000 characters, added and never changed. An anonymous one has none, nor has one whose account is
  gone: no comment, and never `waiting`.
- **`standingAfter` is the one place where a status or a fix changes what else is on the row.** An administrator's
  comment (`updateFeedbackReport` with `comment`; the panel and `comment_feedback`) sets `waiting` unless a status is
  named; `statusBeforeWaiting` keeps what it interrupted, a closed status included, and the sender's answer
  gives that back (`standingAfterAnswer`).
- **What the sender writes is `feedback-conversation.ts`**, for any surface: `commentOnOwnReport` while the report is
  open, `reopenOwnReport` within `FEEDBACK_REOPEN_DAYS` (30) once it is not. It answers an outcome, which the
  surface puts in words. It counts with reports against the hour (`countSignedInFeedback`), but only what is
  not refused, and it fires the notification as a report does.
- **A person's own rows are written through `personDb`**: they may add an entry as `reporter` and update their
  report, so that the entry and the status it changes are one transaction. The policies are `person_adds` and
  `person_changes`; which columns an answer touches is this module's to keep, not the policy's.
- **Every write lands on the row as it was read** (`asRead`, `untilWritten`): an answer and an administrator's change
  that meet do not undo each other. The panel sends the status and the fix only when they were changed, for
  the same reason.
- **`resolved` is `fix_ready` for the sender until the fix is here.** A fix is a commit on `main` and its
  committer time, both or neither. `main` takes rebase merges only, so a build has every commit that is not
  younger than its own, whose time the release bakes in as `STAMPORAMA_COMMIT_DATE` (`getAppCommitDate`). A build that
  does not know it, and a resolution without a fix, are done at once.
- **`doneAt` says that a report is done here, and the row alone decides what is told**, so every process answers
  the same. `markDeliveredFixes` sets it: `feedback-fixes-at-start`, once when a process begins to work, and
  `feedback-fixes`, hourly. It is not taken back on an older build.
- **The 30 days run from `doneAt`, or from `closedAt` for a dismissed report.** One closed by a version before
  #3639 has neither and cannot be reopened. The pictures' 90 days always run from `closedAt`.
- **What is resolved and then is not forgets its fix**: when its sender reopens it, and when an administrator sets
  another status, unless they name a fix with it. A question only interrupts, and keeps it.

## Mail about a report

Built by #3643 (the owner, 2026-12-25; [ADR-0060](../decisions/0060-mail-provider.md) §8): `feedback-news-rules.ts`
(pure: what is news, the words), `feedback-news.ts` (who gets it, what is written down), `feedback-news-sweep.ts`
(the pass, every five minutes).

- **Two things are news**: an entry by `support` that the sender has not answered, and `doneAt`. *Fix ready* is none,
  nor is any other status. **It follows from the rows alone** (`newsOf`), so whoever writes a comment or a status has
  nothing to call, and must not.
- **One mail for all of it**, 15 minutes after the oldest. `feedback_comment."toldAt"` and `doneToldAt` are written in
  the transaction that queues it, also for what is settled without a mail; a report done again is told again,
  because `doneAt` is then later. Everything about one person holds the lock on their `user` row, as the deletion
  does.
- **It names each report by number, kind and when it was sent, says what happened and links to it** (#3687; the owner,
  2026-12-26). **Not a word of the report or of the answer** goes into the subject or the text. The time is in the
  zone stored with the report, otherwise in UTC, and the zone is named. At most `NEWS_REPORTS_NAMED` (10), the newest
  first; the rest are counted.
- **It is asked once more before it goes** (`feedbackNewsKeeper`): answered, deleted, turned off, or no room today, and
  it is taken back.
- **What became of the newest news is `newsMail`, `newsMailAt` and `newsMailReason`** on the report. `no-mails` never says
  whether the switch is off, the address is missing or there is no collection; do not tell them apart, there or in a
  log. While the mail is in the queue `newsMailId` names it, and `newsMailAt` is the moment written on all it tells.
  **They are written by hand**, because `updatedAt` must not move. No screen or tool shows them yet.
- **The switch** is `user."feedbackMail"`, on at the start, on *My feedback* where the installation sends mail and takes
  feedback (`getFeedbackMailSetting`). It is the person's, for all their collections.
- **Without a provider nothing is settled**: what happens meanwhile is told once there is one.

## Deleting a report

- **A report goes with the account that sent it** (#3652; the owner, 2026-12-25), whichever way the account is
  deleted for good: thirty days after it was closed (`admin-due-deletion.ts`) or at once from the panel
  (`deleteAccountAsAdmin`). Its conversation and pictures go too. Until then nothing is deleted, so a restored
  account has its reports as they were. A deleted collection takes none.
- **Reports are deleted by `deleteReportRows` alone** (`feedback-deletion.ts`), acting for the administration: it
  writes the pictures' folders to `deleted_feedback_files` in the transaction that deletes the rows, and the files
  go afterwards, from every storage, as a collection's do ([`storage-and-jobs.md`](storage-and-jobs.md) §
  *Deleting, copying and retention*). `userId` stays `ON DELETE SET NULL`: a cascade would forget the files. So
  **whoever deletes a `user` row deletes its reports first**, with that row locked, or one being sent meanwhile
  stays behind without its sender.
- **An administrator can delete one report** (`deleteFeedbackReportAsAdmin`), on the panel only, from the row's `⋮`:
  for a visitor who asks, and for the reports without a sender. Those that lost their account before #3652 are
  left as they are, and no migration may delete them.
- **A report whose sender's account is closed says when it goes**: on the panel's list, in the dialog, and as
  `deletedWithAccountFrom` in `get_feedback`.
