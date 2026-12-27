# The administrator's panel

Whoever runs the instance has a panel at **`/admin`** for the instance as a whole: who has an
account, what they keep, how much storage it takes, and whether new accounts can be created.

## Who is an administrator

The administrators are named by whoever runs the instance: an account is an administrator when its
**email address is listed in `ADMIN_EMAILS`** in the instance's `.env` — several addresses separated
by commas, in any letter case. With the variable unset, nobody is an administrator. Being the first
or the oldest account makes no difference.

The instance never checks that someone owns the address they sign up with, so an administrator's
address cannot be used to **create** an account once the instance has any: the sign-up is refused,
even while registration is open. An administrator is therefore established in one of two ways:

- **On a new instance**, list your address in `ADMIN_EMAILS` and sign up with it as the first
  account.
- **On an instance that already has accounts**, the person signs up (or already has an account) with
  their address first, and whoever runs the instance then adds that address to `ADMIN_EMAILS` and
  restarts the app. A changed list takes effect when the app is restarted.

An administrator sees an **Admin** link at the top of the *Your Collections* page. Nobody else can
open `/admin` — for them the address does not exist.

## Accounts, collections and storage

The panel lists every account with its collections. Beside each collection is the number of stored
files and the space they take — photos, scans, album pictures, attachments — read from the storage
itself, on every backend the instance uses. An account's figure is the sum of its collections.
Reading every stored file takes a moment, so the list appears at once and the figures say
*measuring…* until they arrive.

An administrator sees that a collection exists and how large it is, **not what is in it**: the panel
opens nobody's collection.

## Deleting a collection or an account

Open the `⋮` menu on a row and choose **Delete collection…** or **Delete account…**, then type the
collection's name (or the account's email) to confirm.

- **Deleting a collection** removes everything in it — stamps, copies, offers, sales, purchases,
  albums — and its stored files. The account stays.
- **Deleting an account** removes every collection it owns the same way, and the account itself with
  its sign-in, its Assistant tokens and its connected apps. The [feedback reports](#feedback-reports) it sent go
  too, each with its conversation and its pictures.

Photos and card scans that were dropped there and not saved yet go too. If a stored file cannot be deleted
just then, the panel says so, and the instance tries again every hour.

**Neither can be undone.** An administrator cannot delete their own account from the panel.

## Closed collections and deleted accounts

A collection can also be **archived**, and an account **deleted with a way back**. Nothing in the app does
that yet; it is there for whoever runs the instance and for what comes next. From that moment it is
closed: nobody opens the collection, it is on no list, its shared links answer as if they had never been,
the browser extension and connected apps do not reach it, and nothing works on it in the background. A
deleted account cannot sign in, and all its collections are closed with it. What is listed on a marketplace
stays listed there.

The panel shows such a row with the day on which it **will be deleted for good: 30 days after it was
closed**. Until then an administrator can open the `⋮` menu and choose **Restore**. A collection comes back as
it was. An account comes back with its collections; its person signs in again and connects their apps
again.

After 30 days the instance deletes it by itself, with everything in it and its stored files, and writes to
its log what it has deleted. An account takes the [feedback reports](#feedback-reports) it sent along; until then
they are kept, and *Restore* brings them back as they were. A row that says *Being deleted for good* can no longer be restored.

**Delete collection…** and **Delete account…** above do not wait: they delete at once, closed or not.

## Registration of new accounts

The switch at the top opens or closes registration, at once and without a restart. Until an
administrator has used it, the instance follows `STAMPORAMA_ALLOW_REGISTRATION` from its `.env`
(closed by default); from the first use on, the switch decides. An instance with no account at all
always lets the first one be created. See [Authentication](authentication.md).

An instance whose people [sign in somewhere else](authentication.md#when-you-sign-in-somewhere-else) has no
such switch: accounts are made there.

## Feedback reports

This section is shown only where [in-app feedback is turned on](feedback.md#turning-it-on)
(`STAMPORAMA_FEEDBACK=on`); it is off by default. Reports sent earlier are kept while it is off.

Under the accounts is the list of reports sent with [Send feedback](feedback.md) — from inside
the app and from pages shared with customers. It opens on the **new** ones; the chips above the list
switch to *Triaged*, *In progress*, *Waiting on the sender*, *Resolved*, *Dismissed* or *All*. Under a status, *The
sender wrote last* says that there is something new to read.

**To find the report somebody asks about**, type its [number](feedback.md#the-number-of-a-report), such as 4W8PM, above
the list and choose **Find**. It looks through every report, whatever its status and however old. If two have the
same number, you see both. **Show all** goes back to the list.

Click a report to read it in full, with everything that was sent with it (the screen's address, the
version, the browser, the window, any script errors) and who sent it — the account, or the contact a
visitor chose to leave. One that [a collector's assistant sent](feedback.md#through-your-assistant) says
*Sent by an assistant (MCP)* in place of the page. **Pictures** sent with it are shown as thumbnails above those details; click
one to open it at full size in a new tab. There you set:

- its **status** — *New*, *Triaged* (it has an issue or an answer), *In progress*, *Waiting on the sender*,
  *Resolved* (done) or *Dismissed*;
- the **GitHub issue** it became, as a link;
- the **commit that fixes it**, with the commit's time (`git show -s --format=%cI <commit>` prints it): both or
  neither;
- a **note** of your own, never shown to the sender.

**To delete a report for good**, open the `⋮` menu on its row and choose **Delete report…**. Its conversation and
its pictures go with it, and it cannot be undone. Use it when a visitor asks for their report to be removed: a report
sent without an account stays until you delete it.

**A report is deleted with the account that sent it.** When that account has been deleted and can still be restored,
the report says *Will be deleted with its account on* and the day, in the list and when you open it. Keep what you
still need of it in an issue. Reports of accounts that an older version deleted no longer say who sent them: they show
*Deleted account* and stay until you delete them.

**To write to the sender**, fill in *Comment for the sender* and save. The status then changes to *Waiting on the
sender*, unless you choose another, and their answer gives the report back the status it had. They read your
comment as an answer from *Support*, without your name. When you accept a report, say what happens next; when you
dismiss one, say why. The conversation is shown under the report. Only a report sent signed in has one: nobody can
be asked about one from a visitor of a shared page, or from an account that no longer exists.

**A resolved report with a fix** is told to its sender as *fix ready* until your installation runs a version that has
that commit, and as *done* from then on. *Fix* among the details says which it is. One resolved without a fix, or in an
installation built without the time of its own commit, is done at once. The sender can reopen a done or
dismissed report within 30 days, with a reason. It is then *New* again, and its fix is forgotten.

A report you close — *Resolved* or *Dismissed* — **keeps its pictures for 90 days** and then loses
them; the report, its status, link and note stay. The clock runs from the day you closed it;
editing its note or link later does not change that. If the report is opened again it keeps its pictures, and the
90 days start anew when it is next closed. For a report closed in a version that did not yet record the closing
date, they run from its last change. A report that is still open keeps its
pictures however old it is.

An agent connected to the instance as an administrator can do the same through the admin tools
`list_feedback`, `get_feedback`, `get_feedback_attachment` (one of a report's pictures, which the
agent sees as a picture), `update_feedback` and `comment_feedback` ([Agent API](agent-api.md)), offered while in-app
feedback is on.

## Background jobs

At the bottom of the panel is the work the server does by itself: photo generation, mail, card scan
preparation, uploaded photos and cuts, AI suggestions, the hourly sweeps, the Allegro and Delcampe passes.

First comes **what it does now**, renewed about every ten seconds: how many jobs run, wait and are put off,
and one row for each that runs and for the first ten of every queue.

- **State** — *running*; *waiting*, when it starts as soon as there is room for it; *later*, when it was
  tried and is tried again at the time shown, or is *on hold* because something else has to change first: an AI
  read while the month's limit is reached, the back of a card whose front is still being sent;
- **Place** — where it stands in its own queue. Queues do not wait for each other;
- **Class** — who waits for it: *interactive* is somebody looking at the screen, *soon* somebody who wants the
  result later, *background* and *housekeeping* nobody;
- **Queued for**, **Running for** and which **Attempt** it is.

A row does not say whose job it is or what it is about. A pass that is not running is not listed.

Below it is a table of the runs, with one row per job:

- **Last run** and its **duration**, marked *failed* when it failed;
- **Runs 24 h**, **Average** and **Longest** — the runs of the last 24 hours. The two jobs that read
  Allegro run once for each connected account;
- **Failures** in the last 24 hours and the **last error**;
- **Queued** — how many jobs wait, for a job that works through a queue;
- **Can start** — how many of those another [worker](../../README.md#more-than-one-worker)
  would begin at once, and for how long the first of them has been waiting for one. The others are not due
  yet or wait for their turn, and another worker would not help them;
- **In hand** — how many are being done now.

Above both, **At work** says how many processes share this work now: one for an installation in one
container, and one for each worker where there are [several](../../README.md#more-than-one-worker). One
that was killed counts for up to half a minute more. None means that nothing in the table is being done:
start a worker, or take `STAMPORAMA_BACKGROUND_JOBS=off` away from `app`.

**Event loop** says how long the server was at most unable to answer anyone in the
last five-minute sample, and the longest such pause in the last 24 hours. A long pause while a job
ran is that job slowing the app for everyone. If the installation runs several processes, each takes
its own samples and the figures are of whichever was sampled last or was blocked longest.

Every run is kept for 30 days and then removed. The figures are read when the page is opened. Times
are UTC. An assistant connected as an administrator reads the same figures, and every run, with the
admin tools `get_job_timing` and `list_job_runs` ([Agent API](agent-api.md)).
