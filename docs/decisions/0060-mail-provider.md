# ADR-0060: Mail Goes Out Through a Provider Chosen at Deployment, Resend First

## Status

Accepted and implemented in #1372. The collector settled on 2026-09-29 that mail goes through an
external provider's API rather than SMTP, behind an abstraction with Resend as its first
implementation, chosen at deployment rather than in Settings; that a failed send is retried in the
background and only the final failure is reported; and that the recipient is always the account's own
address. On the same day he chose that opening Settings → Email is what takes an undelivered-mail
notification away. Refs ADR-0011 (the storage backend, the model for *chosen at deployment*),
ADR-0018 (in-process table-queued jobs), #367 (the notification centre), #1373 (the first feature
that sends mail).

## Context

The app sent no email of any kind. Reminders about watched auctions ending that day (#1373) need the
instance to send mail, and later reminders and reports will too, so sending is a capability of its
own with its own configuration and failure modes.

Three things shape it. It is **self-hosted**: whatever carries the mail belongs to the operator, and a
key to it is their secret. A reminder that fails to arrive **looks exactly like having no reminder**,
so a failure has to be said somewhere the collector will see it. And a provider's outage of a few
minutes is ordinary, so one failed request must not be the end of a message.

## Decision

### 1. An HTTP provider behind `MailProvider`, not SMTP

`src/lib/mail/provider.ts` is the whole seam: `send({ to, subject, text, idempotencyKey })` resolves
with the provider's id or throws `MailSendError`, whose message is written for the collector and
carries the provider's own words. Callers never learn which service carried a message. SMTP was
rejected as the way in and as a fallback beside a provider: a transactional API reports a refusal as
a sentence at request time — *the domain is not verified* — where SMTP defers much of it to a bounce
the app would never read.

**Resend is the one implementation** (`resend.ts`): one `POST /emails` over plain `fetch`. No SDK — the
whole API used is that call, and a client library would be a dependency kept current for a body of
four fields. Another provider is another implementation and one more name in `MAIL_PROVIDERS`, in an
issue of its own.

### 2. Chosen at deployment, never in Settings

`STAMPORAMA_MAIL_PROVIDER` names the provider and its own settings sit beside it
(`STAMPORAMA_RESEND_API_KEY`, `STAMPORAMA_RESEND_FROM`), exactly as `STAMPORAMA_STORAGE_BACKEND` and
the GCS settings do. All optional: without them the instance sends nothing, `enqueueMail` writes no
row, the worker does nothing, and Settings → Email says mail is not configured. A provider named with
its settings missing is reported as *not usable* with what is missing, in Settings and in the boot
log, rather than half-working. The installer asks for all three. Settings shows the provider and the
sender and **never the key**: the summary handed to the screen (`summarizeMailConfig`) has no field
that could hold it.

### 3. One table is the queue and the record; retries over about an hour

`MailMessage` follows ADR-0018: a feature queues a row, the in-process worker (`mail/worker.ts`,
started from `instrumentation-node.ts`) claims a due one with a conditional update, and the row is
also what Settings reads. What it adds is time: a failed attempt goes back to `queued` with a later
`nextAttemptAt`, and the worker's poll is what brings it round. Attempts start at 0, 1, 5, 15, 30 and
60 minutes (`retry-rules.ts`) — a blip is caught early, a longer outage late, and a real
misconfiguration is still reported the same morning. **Every failure is retried**, a refusal included:
a key or sender fixed within the hour should still deliver.

A send that succeeds on a retry raises nothing. After the sixth failure the row is `failed` and
reported. Each attempt carries its own idempotency key, `mail-<id>-<attempt>`: per attempt so a retry
after the operator fixed something is a new request rather than a replay of a remembered refusal, and
a restart mid-attempt gives the attempt number back (`putMailBack`) so the repeat goes under
the same key and is not sent twice.

### 4. Only the final failure is a notification, and opening Settings → Email reads it

The notification centre (#367) has no table of its own — every group is a derivation — so a failed
row with no `seenAt` is the derivation: the `mail-undelivered` group, `warning`, pointing at
Settings → Email. Opening that page sets `seenAt` on every failed message of the collection, as opening
an offer reads its bidding notice (#481). The rows stay on the page — the ones still being retried and
the ones given up on in the last 30 days, each with the provider's last error.

### 5. The recipient is the account's address, read when sending

There is no recipient column and no *send to* setting. A message goes to the collection owner's
account email as it stands at the moment of the attempt, so a changed address is where the next
attempt goes; `sentTo` records where it went.

### 6. The test message skips the queue

**Send a test message** is sent at once through the same provider, so its answer — delivered to the
address shown, or the provider's own error — appears beside the button. It writes no `mail_message` row.

### 7. One line for each attempt, without its recipient (#3628)

Whoever runs an installation could not say how many mails went out, of which type, and how many the
provider refused: `mail_message` has a row for each message, not for each attempt, keeps a refusal only
as a sentence, and the test message left nothing. So **each attempt to hand a mail to the provider
leaves a row in `mail_attempt`**, the test message's too:

| Column | What |
| --- | --- |
| `id` | random, made for the row and used nowhere else |
| `at` | the time, cut to the minute |
| `type` | the type of mail, from a closed list (`MAIL_TYPES`): `auction-reminder`, `test-message`, `feedback-news` |
| `collectionId` | the collection |
| `outcome` | `sent` (the provider accepted it) or `failed` |
| `reason` | of a failure: `limit-day`, `limit-month`, `refused` (everything else the provider answers, too many calls at once included), `no-answer` |
| `anotherAttempt` | of a failure: whether another attempt follows |
| `usedToday` | how much of the day's allowance the provider says is used, where it says so |

- **Never in it**: an address, a name, an account, a language, the subject, the text, a link, the message's
  or the provider's identifier, the provider's own words, or a hash of any of these. What is said about it
  is that **a row does not name the recipient**. *No personal data* would be wrong: a collection has one
  owner, and the mail goes to them.
- **Kept for 30 days and then deleted** (the owner, 2026-12-24), by the pass that removes job timing. It
  goes with its collection, like everything of a collection's.
- **Written after the outcome of the message is stored, and apart from it.** A failure to store the outcome
  puts the message back in the queue; a failure to write this row is an error in the log and nothing more.
- **No row where the provider was never asked**: an account without an address, an instance without a
  provider.
- `mail_message` keeps the type as well, so that a retry knows it. It is empty on a message from before
  this, which can only be the auction reminder.
- The reason comes from the provider's side of the seam as a word beside the sentence (`MailSendError`).
  Resend names the two limits (`daily_quota_exceeded`, `monthly_quota_exceeded`) and says the used part of
  the day's allowance in `x-resend-daily-quota`, on its free plan only.

**Accepted gaps, all rare.** Two rows `sent` for one mail, when two processes had it in hand, or one stopped
before it stored the outcome and the attempt was repeated under the same key; no row, when a process
stopped between the two writes; and a failure that says another attempt follows, when the next one finds
nothing to send. `no-answer` does not say that the mail did not go out.

### 8. Mail about a report goes last, says nothing of it, and is asked about once more (#3643)

Somebody who sent a report about the app gets a mail when they are written to and when it is done (the owner,
2026-12-25). It is the first mail that is about a person and not about a collection, and the first that others
must not wait for.

- **It is derived from the rows.** A pass finds who has news that nobody told them and queues one mail for all of
  it, 15 minutes after the oldest. What was told is marked in the same transaction. Rejected: queuing it where a
  comment is written, since a comment or a status can come into the database another way.
- **It has no word of the report or of the answer**, in the subject neither. It names each report by its number, its
  kind and when it was sent, and links to it (#3687; the owner, 2026-12-26); the screen asks for signing in. Until then
  it only counted them, and its reader could not tell which it was about.
- **The queue stays a collection's.** The mail is queued for the report's collection while it is the sender's and
  open, otherwise for the first one they have. Somebody without one gets none: rejected was a second queue, or one
  without a collection, for a case that hardly occurs.
- **Other mail goes first**: these have the class `housekeeping` in the queue and all others `soon`. All mail goes
  through one account at the provider, whose allowance for a day can run out, so at most 20 of them go out in a
  day (UTC), and none for the rest of it once the provider has refused any mail with `limit-day`.
- **A type may have a keeper** (`mail/keepers.ts`), which is asked before the provider is and told when the message
  has ended. This one takes the mail back when there is nothing left to tell, when the person gets no mails, or
  when the day has no room; then its row is deleted, and in the last case what it told is news again and goes with
  the next one. Rejected: leaving it in the queue until the next day, where it would grow old beside newer news.
- **What became of the newest news is kept on the report**, and nothing else is: due, sent, not sent and why, or not
  known, and when. That somebody turned the mails off, has no address or has no collection is **one word**,
  `no-mails`. `mail_message."lastFailure"` keeps the reason of the last failure as a word for this, beside the
  provider's sentence. It is about the moment it was decided, it is in no log and no metric, and it goes with the
  report.

## Consequences

- A feature that sends mail calls `queueMail(collectionId, { type, subject, text })`, which returns null and
  queues nothing on an instance without a provider. It asks `isMailConfigured()` first and says so
  where it is switched on, rather than being switchable and then doing nothing.
- Mail is plain text. HTML is a field to add to `OutgoingMail` when something needs it.
- Resend only sends from a domain verified in its dashboard; until one is, it sends only to the Resend
  account's own address. The installer, `.env.prod.example` and the README say so, and a wrong sender
  shows Resend's own refusal on the test button.
- Settings → Email is an entry of the *System* group (ADR-0059, #1469), beside Assistant & API.
- The features that send mail are the morning auction reminder (#1373) and the mail about somebody's reports
  (#3643, §8). The reminder was the first. It queues through
  `enqueueMail` inside its own transaction (the optional `db` argument), so the claim that makes it
  once a day and the message it queues are written together or not at all.
