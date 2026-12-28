# Stamporama

A self-hosted web application for stamp collectors.

Stamporama helps you manage your stamp collection, track trades and purchases, hunt for new stamps, and keep everything in one place.

## Features (planned)

- **Catalog** — stamps you own, by catalog number, series, topic, and country
- **Collection** — condition, acquisition details, storage locations, photos, duplicates for trade or sale
- **Trading** — agree on scope, track progress with other collectors
- **Purchases & Sales** — what you bought and sold, prices, profit/loss
- **Stamp hunting** — collecting goals, auction tracking, price history
- **Integrations** — Collnect, Delcampe

## Self-hosting

Install Docker, then run:

```sh
curl -fsSL "https://raw.githubusercontent.com/michalwy/stamporama/$(curl -fsSIL -o /dev/null -w '%{url_effective}' https://github.com/michalwy/stamporama/releases/latest | sed 's|.*/||')/scripts/install.sh" | bash
```

The installer downloads the compose files, walks you through environment configuration, and starts the stack. Stamporama will be available on port 3000.

To manage the running stack:

```sh
cd ~/stamporama
docker compose ps
curl -fsSL "https://raw.githubusercontent.com/michalwy/stamporama/$(curl -fsSIL -o /dev/null -w '%{url_effective}' https://github.com/michalwy/stamporama/releases/latest | sed 's|.*/||')/scripts/update.sh" | bash   # update (see Updating below)
docker compose down                                                                                   # stop
```

Uploaded photos — and the listing images generated for offers — are stored in the `stamporama-data` Docker volume (mounted at `/data`) by default. Back it up alongside your database — losing the volume loses the images.

The full-resolution photos of a copy that has left the collection — sold, traded away or marked no longer held — are reduced to a thumbnail and a smaller photo 90 days after it left; each collection can change or switch that off under Settings → Photos & storage, and `STAMPORAMA_DEPARTED_COPY_PHOTO_TTL_DAYS` sets the instance default.

If you put the app **behind a reverse proxy** — nginx, Caddy, a Cloudflare tunnel — there is one
thing worth knowing: a stockbook card scanned at 1200 dpi is 100–200 MB, and photos and card scans are
therefore uploaded in **chunks** so no single request carries the whole file. The proxy has to pass
the **chunk** size, not the file size. A chunk is 4 MB, and 512 KB where the proxy refuses that, which
every common default passes — so there is usually nothing to configure. Only a proxy that passes less
than 512 KB needs anything: set `STAMPORAMA_UPLOAD_CHUNK_KB` to match it.
Worth setting too: `STAMPORAMA_CLIENT_IP_HEADER`, naming the header your proxy sets to the
client's address, which the rate limits key on (see `.env.prod.example`). And if the buyers you send links
to should get another address than the one you work at, set `STAMPORAMA_CLIENT_LINKS_URL` to it.

Alternatively, photos can be stored in **Google Cloud Storage** — the installer asks for the bucket and service-account key and sets it up for you (or configure it by hand via the GCS section of `.env.prod.example`). Photos are served via short-lived signed URLs so bytes bypass the app. Switching is safe at any time — existing files keep serving from the volume while new ones are written to GCS.

Or in **any S3-compatible storage**, hosted or your own: the installer asks for its address, the bucket and an access key (by hand: the S3 section of `.env.prod.example`). The key needs to read, write, delete and list objects in that one bucket, and to list and abort its multipart uploads, and nothing more. Photos are opened by your browser straight from the storage, through short-lived signed URLs, so its address has to be reachable from where you use the app, and over `https://` when the app is. With either bucket such a URL stays the same for four hours, so that your browser can keep the pictures; one that somebody copies works for at most that long and the configured lifetime. Files stored before keep serving from where they are.

Your browser also **sends** photos and card scans straight to an S3-compatible storage, so no size limit of a proxy applies to them. For that the bucket has to accept requests from the app's pages. Set two things on it, in your storage's own console or with its command-line tool:

- a **CORS rule** with the app's address (`https://stamps.example.com`) as the allowed origin, `PUT` as the allowed method and `content-type` as the allowed header;
- a **lifecycle rule** that aborts incomplete multipart uploads after 1 day. The app clears up what it gives up; this catches what it could not.

```json
[{ "AllowedOrigins": ["https://stamps.example.com"], "AllowedMethods": ["PUT"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
```

Without the CORS rule files go through the app, as they do with Google Cloud Storage: card scans in chunks, a photo in one request, which your proxy has to pass. The app's log says when that happens and what is missing.

To retire the volume, or to change from one storage to another, move the old files across. `pnpm files:move` moves **every kind of file the app stores**, not only photos: photos, card scans, album ornaments and pictures, and the files kept with sales, conversations and feedback reports. The app can keep running meanwhile, and running the command again resumes it.

```bash
docker compose exec app pnpm files:move --from filesystem --to s3 --dry-run   # what would move
docker compose exec app pnpm files:move --from filesystem --to s3             # copy, compare each copy, keep the originals
docker compose exec app pnpm files:move --verify                              # compare every row with what is stored; changes nothing
```

`--from` and `--to` each take `filesystem` (the volume), `gcs` or `s3`, in any direction, so the way back is the same command. The settings of both have to be in `.env` until the move is over. Each copy is compared with its original by checksum, and what is already there is not sent again. With `--copy-only` files are copied and compared and the app keeps using the originals: do that first when there is a lot to copy, and the move that follows takes a fraction of the time. `--verify --content` with `--from` and `--to` compares all the copies with the originals once more. (`pnpm photos:migrate:gcs`, the older command, is the same as `--from filesystem --to gcs`.)

`--verify` lists every file that is missing or not of the expected size and ends with an error if there is one; the size of a thumbnail or a preview is not recorded, so for those it checks that the file is there and not empty. Once it reports that everything is there and nothing is on disk, no stored file is left that only the volume has. `--delete-source` deletes each original as soon as its copy has been checked, for when the disk is short. What the command leaves on the volume can go: photos dropped into a form and not saved yet, the parts of a card scan still being uploaded or waiting to be prepared, and the local cache. Let scans in progress finish first.

The instance can also **send you email** — reminders and reports as features arrive that use it. It
is optional and off until a provider is chosen: the installer asks, or set it by hand in the mail
section of `.env.prod.example`. Resend is the one provider so far, and it only sends from an address
on a domain you have verified with Resend. Mail only ever goes to your own account address; check it
with **Settings → Email → Send a test message** — see [Email](docs/user-guide/email.md).

**In-app feedback is off by default**: the sidebar links to this project's issue page. If you want
the people who use your installation to send reports to *you*, set `STAMPORAMA_FEEDBACK=on` in `.env`;
an administrator then reads them at `/admin` — see [Sending feedback](docs/user-guide/feedback.md).

**Stamporama sends its authors nothing.** If you want to hear of errors without reading the log, the app can
report its own to an error tracker of yours that takes what PostHog takes: `STAMPORAMA_TELEMETRY` and the three
settings beside it, off by default. It can also count there which features are used (`all` in place of `errors`),
with a switch in each collection. What a report and a count hold stands beside them in `.env.prod.example`.

**If other people use your installation**, or open the links you send them, you may have to tell them how
you handle personal data. Stamporama has no such text of its own: put yours on a web page and set
`STAMPORAMA_PRIVACY_POLICY_URL`, and `STAMPORAMA_TERMS_URL` for terms of use, in `.env`. The app then links
to them — see [Privacy policy and terms](docs/user-guide/share-links.md#privacy-policy-and-terms).

Stamporama also has a few **phone screens** for use away from the desk — at a fair, or handling the
day's sales — added to an Android phone's home screen as an icon. The phone works online against
your own server, so the server needs **one HTTPS address reachable from outside home, the same on
the desk and on the phone** — see [Stamporama on a phone](docs/user-guide/phone.md).

There is also the **Stamporama Assistant**, a Chrome extension that matches Colnect catalog pages against your collection while you browse, marks your own marketplace listings with the offer they are here, records a Delcampe order as a sale from the screen you pack it on, and — the only things anywhere here that write to Colnect — applies a Colnect list difference for you and closes a Colnect listing when you withdraw its offer (ADR-0042). It installs from an unlisted Chrome Web Store listing in one click and updates itself from there — see the [user guide](docs/user-guide/assistant.md).

Not to be confused with it, the instance can also be handed to an **AI assistant** — Claude, or anything else that speaks MCP (revision `2026-07-28`) — at `/api/mcp`, so that you can ask about your collection in ordinary words; `/api/v1` is the same surface over plain HTTP for a script. It connects either by **signing in**, which is how Claude adds the instance as a *connector* from its `/api/mcp` address alone and where you choose **all your collections or a selection of them**, or through a token you make in **Settings → Assistant & API** for **one collection** — and is either **read only** or **read and write**; read only is the setting to start from. A writing token can draft, price and title a listing, build and balance a trade, or enter a purchase — its header, empty lots and expenses, and its seller as a new contact — but only inside Stamporama, and it never touches the copies themselves. Two things are absent rather than switched off: it **never publishes to a marketplace** and it **never reaches a counterparty** — putting an offer in front of the public, and anything a trading partner would see, stay with you. What it can do grows each release, and the assistant reads the current list itself — see [Connecting an AI assistant](docs/user-guide/agent-api.md).

If you sell on **Delcampe**, listings go up as an uploaded file rather than through an API — the app
builds that file, one CSV plus the pictures it names, for a batch of prepared offers, and reads
Delcampe's own export of your active items back — which is what moves those offers to *active* with
a link to each listing, and what tells you when one has come down. The sale at the end of that is
recorded from Delcampe's own **My Sold Items** screens, where the Assistant marks each order with
whether you have written it down yet and records the ones you have not; see
[Delcampe](docs/user-guide/delcampe.md). Each row points back at the offer through this instance's
own address, so `BETTER_AUTH_URL` has to be right for the export to run. Naming a platform as
Delcampe switches one piece of outbound traffic on: once a day the instance reads Delcampe's own
published category list, so an upload row's category number arrives with a name on it. It ships with
that list already read, needs no credentials, and instances that do not sell on Delcampe never make
the request.

If you sell in **Facebook groups** — by auction or as quick buys — Facebook is one platform and your
groups sit under it; whether a new offer is an auction or a quick buy, the post templates for each,
the note on shipping and payment, and auction defaults are set once for Facebook and followed by
every group, which can set any of them custom for itself. Facebook has no API for group posts, so an
offer there is prepared as a kit — the post's text and photos — that you paste by hand, alone or as
lots of one post, each lot's text in the post or, where a group asks for it, in its one photo's
caption. On an auction you type the highest bid while it runs, and when it ends the winner
and the price; on a quick buy the buyer and the price — either records the sale — see
[Facebook](docs/user-guide/facebook.md).

If you sell on **Allegro**, the instance can also talk to Allegro's own API using an application you
register yourself — see [Allegro](docs/user-guide/allegro.md): it keeps a worklist of what has sold
and is still to be written down, and marks your auctions as in active bidding within minutes of the
first bid. It needs one extra environment variable, `STAMPORAMA_SECRET_KEY`, which encrypts the
stored credentials at rest. The same key seals the partner link on a trade, so a link you generated
can be read back later instead of only once; without it links still work, they just cannot be shown
again.

### Updating

`scripts/update.sh` is how an installation is updated: it fetches the release's compose files, pulls
the image `.env`'s `TAG` names — `latest`, unless you pinned a version — migrates the database and
restarts the stack. Run it from the installation directory whenever a release comes out, or let the host run it on a
schedule. Keep a copy of the script in the installation directory for that:

```sh
cd ~/stamporama
curl -fsSL "https://raw.githubusercontent.com/michalwy/stamporama/$(curl -fsSIL -o /dev/null -w '%{url_effective}' https://github.com/michalwy/stamporama/releases/latest | sed 's|.*/||')/scripts/update.sh" -o update.sh
```

then either a **cron** line (`crontab -e`, as a user who may run `docker`) — every night at 04:00:

```cron
0 4 * * * cd "$HOME/stamporama" && bash update.sh >> update.log 2>&1
```

or a **systemd timer** — two files under `/etc/systemd/system/`, then
`sudo systemctl enable --now stamporama-update.timer`:

```ini
# stamporama-update.service
[Unit]
Description=Update Stamporama
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
WorkingDirectory=/home/pi/stamporama
ExecStart=/bin/bash update.sh
```

```ini
# stamporama-update.timer
[Timer]
OnCalendar=*-*-* 04:00
Persistent=true

[Install]
WantedBy=timers.target
```

The release's database migrations run **before the app is replaced**, while the version you have goes on
serving. If one fails, the update stops there and says so, and your version keeps running; the error
above the message is what to put in an issue. Nothing takes a backup first — **back up your database
before an update**, or schedule the update after your nightly backup. A scheduled update with a pinned
`TAG` changes nothing but the compose files.

Make the backup as the database user in your `DATABASE_URL`, or as a superuser. The database keeps the
collections apart by itself, so any other user, [the app's own](#the-apps-own-database-role) included, sees
no rows in most tables, and `pg_dump` run as one stops with an error.

A migration that failed is not tried again by itself. Once its cause is gone, say so with
`docker compose run --rm migrate pnpm exec prisma migrate resolve --rolled-back <name of the migration>`,
and update again.

`docker compose ps -a` shows the step as a second container, `migrate`, which has exited with `0`; that
is how it should look. If an overlay of your own gives `app` something it needs to reach the database —
a network, `extra_hosts`, a `DATABASE_URL` — give the same to `migrate`.

### The app's own database role

The user in `DATABASE_URL` owns the tables, which it has to: updates change them. The app needs much
less, so after the migrations `migrate` makes a second role for it, and **the app connects as that role**. It
may read and write rows and do nothing else, and the database keeps it to one collection at a time, so a
mistake in the app can neither show one collection's rows to another nor change a table. For most
installations there is nothing to set.

- **Its name** is the database's with `_app` after it, such as `stamporama_app`, or what
  `STAMPORAMA_APP_DATABASE_ROLE` in `.env` says.
- **Its password** is worked out from the one in `DATABASE_URL`, so there is none to keep. It is never
  shown, and when you change the one in `DATABASE_URL`, the next `migrate` changes this one too.

**The log says which one it is**, once, as `app` and `worker` start:

```
[database] connected as the app's own role "stamporama_app", whom the policies bind.
```

Where there is no such role, or `migrate` refused it, the app connects as the user in `DATABASE_URL`, as
older releases do, and a warning in the same place says so and why. Everything works; what is missing is
the database's own protection. Only with [accounts from an external provider](#accounts-from-an-external-provider)
is the role a must: without it the app is never ready.

**If your database user may not create roles**, `migrate` says so and the update goes on. To have the role
anyway, make it by hand, as an administrator of the database server, in `psql`:

```sql
CREATE ROLE stamporama_app LOGIN;
\password stamporama_app
```

and give its connection string in `.env`: that of `DATABASE_URL` with this user and password.

```sh
STAMPORAMA_APP_DATABASE_URL=postgresql://stamporama_app:its-password@host:5432/stamporama
```

**`migrate`, `app` and `worker` each need this setting**, as they have it when all three read the same `.env`.
Where you give each its own environment, or something else makes the role with a password of its own, `migrate`
alone is not enough: the app then does not know the password, and connects as the user in `DATABASE_URL`.

`docker compose run --rm migrate` gives the role its rights and checks it. It never changes the password
of a role you made. **With this setting the app connects as that role or not at all**: if it cannot, the app is
not ready and the log says why. `app` and `worker` then have no need of `DATABASE_URL`, which only `migrate`
uses, so an arrangement that keeps the owner's password from them is possible.

**What it refuses**: a role that is a superuser, has `BYPASSRLS`, may create roles or databases or
replicate, owns tables, or is used by another database of the server, and a member of one that does. Such a
role is left as it is. A role you named in one of the two settings and that cannot be used ends `migrate` with an
error, and the version you have keeps running; if you set neither, the update goes on without the role.

**To go back** to the user in `DATABASE_URL`, whatever the reason, set this in `.env` and run
`docker compose up -d`. It changes nothing in the database, and taking it out again brings the role back.

```sh
STAMPORAMA_CONNECT_AS_OWNER=on
```

The release before the app had this role connects as that user anyway, so going back to it needs no setting.

#### Questions to ask before the update

These questions only read. Ask them as the user in `DATABASE_URL`, with `psql` and that connection string:

```sql
-- 1. May this user create the app's role? If not, and the role is not there: see above.
SELECT current_user AS "user", rolsuper OR rolcreaterole AS "may create roles",
       EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_database() || '_app') AS "the role is there"
FROM pg_roles WHERE rolname = current_user;

-- 2. Who is connected now, and as whom? Before the update the app is the user in DATABASE_URL.
SELECT usename AS "user", application_name AS "program", count(*) AS "connections"
FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1, 2 ORDER BY 1, 2;

-- 3. Which roles may read these tables, or only some columns of them, and of how many tables?
--    One that is not bound sees every row, one that is sees none.
SELECT r.rolname AS "role", r.rolcanlogin AS "may log in", count(*) AS "tables",
       bool_and(r.rolsuper OR r.rolbypassrls OR pg_has_role(r.oid, c.relowner, 'USAGE')) AS "sees every row"
FROM pg_roles r JOIN pg_class c ON has_any_column_privilege(r.oid, c.oid, 'SELECT')
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND r.rolname !~ '^pg_'
GROUP BY 1, 2 ORDER BY 1;
```

What to look for:

- **A backup or a report that runs as a role which does not see every row.** `pg_dump` ends with an error
  there, and a report is empty. That has been so since 1.56 and does not change now.
- **Rules about who may connect.** A `pg_hba.conf` or a connection pooler that lists users by name has to let
  the app's role in too. If it does not, the app goes on as the user in `DATABASE_URL` and says so.
- **A limit on connections** for the user in `DATABASE_URL` (`CONNECTION LIMIT`) does not hold for the new role.

**If the server is shared with others**, know that PostgreSQL lets every role of a server connect to every
database of it until you take that back. `migrate` does not, because a backup or a monitoring account may
rely on it. It gives the app's role a right of its own, so afterwards you can, as the database's owner; give
the right by name to whoever else needs it:

```sql
REVOKE CONNECT ON DATABASE stamporama FROM PUBLIC;
```

Several installations can share one server: each has its own database, and so its own role.

**A backup names the role** in the rights it holds, and a server that has no such role reports an error for
each of them when the backup is restored there. Restore with `pg_restore --no-privileges`, or let the errors
pass; the next `migrate` makes the role and gives it its rights again. **Run it before the app**, as an update
does: until it has, the app is connected as the user in `DATABASE_URL`.

### Background work in a container of its own

One container serves the pages and does the work behind them: listing images, uploaded photos, card
scans, mail, marketplace reads, AI suggestions, nightly sweeps. **For most installations that is the right way**, and
nothing needs to be set. A second container, `worker`, can take the work over. It is worth having when

- pages get slow while a large card scan is prepared or many listing images are drawn, which a machine
  with few cores is likelier to show, or
- you run [several copies](#several-copies-and-updates-nobody-notices) of `app` and want the work apart
  from them.

What it costs is memory. Measured with card scans of 189 MB and four photos in a listing image:

| At most | One container | `app` with a worker | `worker` |
|---|---|---|---|
| Nothing to do | 350 MB | 350 MB | 220 MB |
| One card scan | 650 MB | 430 MB | 420 MB |
| Four people's card scans and listing images at once | 1000 MB | 450 MB | 800 MB |

To switch it on, add its file to `COMPOSE_FILE` in `.env` and start the stack again; the installer does
not ask about it, and `update.sh` keeps it up to date from then on:

```sh
cd ~/stamporama
curl -fsSLO "https://raw.githubusercontent.com/michalwy/stamporama/$(curl -fsSIL -o /dev/null -w '%{url_effective}' https://github.com/michalwy/stamporama/releases/latest | sed 's|.*/||')/docker-compose.worker.yml"
# in .env, after the files already named there:
#   COMPOSE_FILE=docker-compose.prod.yml:docker-compose.worker.yml
docker compose up -d
```

Taking the file out of `COMPOSE_FILE` and running `docker compose up -d --remove-orphans` goes back to
one container. No work is lost either way: what waits is in the database.

### More than one worker

Workers share the work: each takes what the others have not, so several people's work is done at the same
time, and nobody waits behind somebody else's hundred offers. One worker keeps up with most installations;
add another when work waits too long. Say how many in `.env` and start the stack again:

```sh
# in .env, with docker-compose.worker.yml in COMPOSE_FILE as above:
#   STAMPORAMA_WORKERS=2
docker compose up -d
```

That restarts `app` too, a few seconds without an answer. To change the number later without restarting
anything, change it in `.env` and run `docker compose up -d --no-recreate worker`. `update.sh` keeps to it.
Any number will do as long as one is left: what a worker had in hand, the others take over at once when it is
stopped, and within a minute when it is killed. The [administrator's panel](docs/user-guide/admin.md#background-jobs)
says under *Background jobs* how many processes are at work.

What another worker brings depends on the machine. On one with 4 cores, which ran the database too, four
people waited this long for

| | 1 worker | 2 workers | 3 workers |
|---|---|---|---|
| a card scan each | 18 s | 10 s | 10 s |
| the images of 8 offers each | 37 s | 29 s | 25 s |
| both at once | 41 s | 29 s | 30 s |

So on one small machine a second worker helps and a third hardly does: drawing pictures already uses several
cores. What each of them costs is the last column of the table above, and up to 11
[database connections](#several-copies-and-updates-nobody-notices).

People take turns, and somebody who is alone gets every worker: the card scans and AI reads of one collection
are spread over all of them. A few things stay one at a time by their nature, however many workers there are:
the scans of one card, the messages sent by mail, and each pass that comes round by the clock.

**How many workers there should be** can be read from any one of them, by you or by an autoscaler: `/metrics`
on its port (3001) answers, in the format of Prometheus and for the installation as a whole,

| Figure, for each `queue` | What it says |
|---|---|
| `stamporama_queue_waiting_jobs` | How many jobs another worker could start now. Those that are not due yet, are paused, or wait for others of their collection are not counted: they would not start any sooner |
| `stamporama_queue_oldest_waiting_seconds` | For how long the first of those has been able to start |
| `stamporama_queue_jobs_in_hand` | How many jobs are being done, by all workers together |

and one figure made of these, without a `queue`: **`stamporama_workers_wanted`, how many workers could be busy
now**. It knows that one worker does several AI reads at once and different kinds of work side by side, and
that each job on pictures has use for several cores. It is 0 when there is nothing to do.

- **Add a worker** when `stamporama_workers_wanted` has been above the number you have for half a minute or so.
  Most work is over sooner. Set a highest number too, by the cores and the memory there are: a hundred offers
  waiting for their images could keep a hundred workers busy.
- **Take one away** when it has been below for five minutes or so, and keep one: the passes that come round by
  the clock are in no queue.
- The figures of the queues say what the work is. A single high wait means little: a scan that was behind
  another counts its whole wait in the moment before it is taken.
- All workers say the same, so take the highest answer, never the sum. The figures are read anew every five
  seconds at most, however often you ask.

They name nobody, and only workers have these figures; `app` can have [others](#figures-of-the-mcp-endpoint).
There is no reason to let anyone outside reach a worker's port.

### Figures of the MCP endpoint

A monitoring system that reads Prometheus' format can see how the tools do that a connected assistant calls. Give
`app` a port for it in `.env`, `STAMPORAMA_METRICS_PORT=9464`, and it answers `/metrics` there. Without the
setting there is no such port and nothing is counted. The figures are sent nowhere: something of yours has to read
them.

| Figure | What it says |
|---|---|
| `mcp_tool_calls_total`, for each `tool`, `outcome` and `reason` | How many calls have ended, and how. `ok`: the tool did what was asked. `refused`: it said no, for the `reason` beside it, such as `invalid-input`. `failed`: anything else, and worth a look at the server's log |
| `mcp_tool_call_duration_seconds`, for each `tool` | How long they took, as a histogram |
| `mcp_requests_refused_total`, for each `reason` | How many requests were turned away before any tool: `no-token`, `wrong-token`, `too-many-calls`, `not-post`, `unavailable` when the app could not check the token, and `other` |

- Each process counts for itself and begins at 0 when it starts, so add up the answers of several copies of `app`.
- A tool that does not exist, or that the caller may not use, is `other`.
- They hold no name, no collection and nothing that anybody sent. Where few people use your installation, a count
  and its time can still point to one of them.
- Do not publish the port: who reaches it needs no sign-in. Something in the same Docker network can read it as it is.

### Several copies, and updates nobody notices

One container stops for a few seconds in each update. If that is too much, or one machine is not enough,
run several copies of `app` behind a proxy of your own; this section says what they need. The compose
files here start one copy, and a stack of your own starts several.

**All processes**, `app` and `worker` alike, need

- **the same version, the same database and the same `.env`**, the secrets in it included;
- **the same data directory** (`STAMPORAMA_DATA_DIR`), as the two containers above have. Only with photos
  in cloud storage and `STAMPORAMA_BACKGROUND_JOBS=off` for every process that serves pages may each have
  a directory of its own;
- **enough database connections.** Each process opens up to `STAMPORAMA_DATABASE_POOL_SIZE` of them (10
  unless you set it), and one more if it can do background work, which every process can unless
  `STAMPORAMA_BACKGROUND_JOBS` is `off` in it. So `app` and `worker` take up to 21, and three copies of
  `app` with two workers up to 52; PostgreSQL allows 100 unless told otherwise.
  Set it to no less than 5, or people wait for each other's pages.

**The proxy** sends requests to the copies whose `/api/health/ready` answers `200`, and to no others. Any
copy can answer any request, so nobody has to be kept on the same one. `/api/health/live` says only that a
process is up; use it to decide on a restart.

**To update**, with the old copies serving all the while:

1. Run `pnpm migrate` once, from the new image.
2. Start the new copies. Each becomes ready by itself, and until the migration has run none does.
3. Take an old copy out of the proxy, then stop it with `SIGTERM` and allow it 30 seconds: it finishes the
   requests it has. A copy that is stopped while the proxy still sends it requests refuses them.
4. Workers the same way: start the new one, then stop the old one and allow it 40 seconds. If a release
   changed how work is shared, a new worker is ready but does nothing until the last old one has stopped.

Old and new copies work beside each other for as long as that takes, as long as you **go from one release
to the next**: each version is tested beside the release before it. When you skip releases, or a release's
notes say so, stop the old copies first. Going back one release works too, on the database as it is.

How the processes that do background work share it, and how many of them there should be, is
[above](#more-than-one-worker); copies of `app` that do it as well share it in the same way.

Everything else is yours to arrange: the proxy and its certificates, where the copies run, the database and
its backups.

### Accounts from an external provider

An installation keeps its own accounts: people sign in with an address and a password it stores. **For an
installation that stands alone that is the right way**, and nothing needs to be set.

The other way is for an installation that belongs to a larger setup with a sign-in of its own, where a
person has one account for several applications. It then takes its people from one OpenID Connect
provider, and has no passwords, no registration and no way to change a name or an address. **A provider
alone is not enough for it**: signing in there lets nobody in here who does not own a collection yet, and
a collection is created only with a grant the provider signs, and an assistant or a script reaches one only
with an access token it signs
([ADR-0096](docs/decisions/0096-accounts-from-an-external-identity-provider.md)).

What the provider needs:

- the authorization code flow with PKCE and a client secret, the scopes `openid email profile`, and ID
  tokens signed with a key it publishes, with `email` and `email_verified`;
- two addresses registered for this app: `<your address>/api/auth/callback/oidc` for signing in and
  `<your address>/signed-out` for signing out;
- for new collections, a page of its own that decides who may have one and then sends the browser to
  `<your address>/collections/new?grant=…` with a signed grant for that person and that address, valid for
  ten minutes at most and good once. What the grant contains is in
  [ADR-0096, decision 6](docs/decisions/0096-accounts-from-an-external-identity-provider.md#6-creating-a-collection-needs-a-grant);
- for assistants and the API, access tokens it signs, each for one person, for `<your address>/api/mcp` or
  `<your address>/api/v1`, living an hour at most and saying which collections it reaches and whether it may
  write ([ADR-0096, decision 7](docs/decisions/0096-accounts-from-an-external-identity-provider.md#7-tokens-for-mcp-and-the-api)).
  An app such as Claude finds the provider through this installation and signs in there, so the provider has
  to be an authorization server such an app can use. The browser extension needs nothing of this.

What goes into `.env`, beside a correct `BETTER_AUTH_URL`:

| Setting | Meaning |
|---|---|
| `STAMPORAMA_IDENTITY_SOURCE` | `external`; `local`, or nothing, is an installation with accounts of its own |
| `STAMPORAMA_OIDC_ISSUER` | the provider's issuer address, exactly as its tokens state it; `https` |
| `STAMPORAMA_OIDC_CLIENT_ID`, `STAMPORAMA_OIDC_CLIENT_SECRET` | this app's credentials there; the second is a secret |
| `STAMPORAMA_OIDC_ACCOUNT_URL` | where a person looks after their account; *Account* leads there |
| `STAMPORAMA_OIDC_NEW_COLLECTION_URL` | optional: where *New collection* leads |
| `STAMPORAMA_OIDC_COLLECTIONS_URL` | optional: where the provider's side lists all of a person's collections, for when several installations share it; *All collections* leads there in place of the app's own list ([ADR-0096, decision 8](docs/decisions/0096-accounts-from-an-external-identity-provider.md#8-what-the-screens-show)) |
| `STAMPORAMA_OIDC_API_AUDIENCE` | optional: one more audience accepted on access tokens, for assistants and scripts that reach this installation at another address |

With a wrong setting the app does not start, and the log names the setting. It never falls back to
passwords. A provider that is away is no such mistake: people who are signed in notice nothing, and
others can sign in as soon as it is back.

**The app also has to connect as [its own database role](#the-apps-own-database-role)**, whom the database
keeps to one collection at a time. Without it, or with `STAMPORAMA_CONNECT_AS_OWNER=on`, such an installation
never answers that it is ready, and does no background work.

**Do not switch over an installation that has accounts.** They cannot be reached while the provider is
the source, and nothing carries them over. Nothing is lost either: they are back when the setting is
taken out again.

### If you keep a compose file of your own

`docker-compose.prod.yml` is updated for you. A compose file you wrote yourself keeps working as it
is, `pnpm prisma:migrate:deploy && pnpm start` included, but this much is worth copying from it, with
the image, the environment and the networks your `app` has. Only `pnpm migrate` makes
[the app's own database role](#the-apps-own-database-role):

```yaml
  migrate:
    image: ghcr.io/michalwy/stamporama:latest
    command: pnpm migrate
    env_file: [.env]
    restart: "no"

  app:
    # … what you have, and:
    command: node node_modules/next/dist/bin/next start
    stop_grace_period: 30s
    depends_on:
      migrate:
        condition: service_completed_successfully
    healthcheck:
      test: ["CMD-SHELL", "node -e \"fetch('http://localhost:3000/api/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))\""]
```

- **`migrate`**: brings the database to the version of the image and exits. Update with
  `docker compose pull && docker compose run --rm migrate && docker compose up -d --no-deps app`, and a
  migration that fails leaves the old version running instead of an app that does not start.
- **`command`, with `node …`**: the server itself then hears that the container is being stopped.
  With `pnpm start` it does not, so every stop and update waits ten seconds and ends in a kill, which
  cuts off whatever was being saved or worked on.
- **`stop_grace_period`**: how long Docker lets it finish. An idle server stops in about a second; one
  with background work in hand takes up to twenty more, and puts what is left back in its queue. After
  a kill or a power cut the new container serves pages at once and takes up the background work within
  half a minute.
- **`healthcheck`**: the container is *healthy* once the database answers and has every migration of
  this version, instead of as soon as a page is served.

For a [worker](#background-work-in-a-container-of-its-own) add this, with the volumes, environment and
networks your `app` has, and `STAMPORAMA_BACKGROUND_JOBS: "off"` in `app`'s own `environment`:

```yaml
  worker:
    image: ghcr.io/michalwy/stamporama:latest
    command: node build/worker.mjs
    env_file: [.env]
    stop_grace_period: 40s
    deploy:
      replicas: 1   # or more
    depends_on:
      migrate:
        condition: service_completed_successfully
    healthcheck:
      test: ["CMD-SHELL", "node -e \"fetch('http://localhost:3001/api/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))\""]
```

It serves no pages, only the two addresses below and
[`/metrics`](#more-than-one-worker), on port 3001 (`STAMPORAMA_WORKER_PORT`).

A proxy or a monitor can ask the same two addresses; neither needs signing in, and neither says more
than its status:

| Address | `200` when | Otherwise |
|---|---|---|
| `/api/health/live` | the server answers | no answer |
| `/api/health/ready` | the database answers and has every migration of this version | `503`; the reason is in the server's log |

**The server's log names no names.** What people typed is left out of it: an error is written with its type, its
code and its place in the program, and a collection, a copy or an account by its identifier. What a library
prints is written without its text, as a line that begins with `[library]`. So a log can be shown to somebody
who looks into a problem. Two things to look through first: the output of the `migrate` container after a
failed update, and a log written with `STAMPORAMA_ALLEGRO_DEBUG=1`, which holds whole listings.

There is no built-in auto-updater any more: Watchtower, which the `autoupdate` profile used to
start, is unmaintained (its repository was archived in December 2025), and it was removed in #2690 —
[ADR-0083](docs/decisions/0083-self-hosters-update-without-watchtower.md) records why. An `.env` that still says
`COMPOSE_PROFILES=autoupdate` keeps working; the next `update.sh` or installer run switches the
profile off and removes the leftover Watchtower container.

## Development

Prerequisites: Docker, Node.js 24+, pnpm. Self-hosting against an external database requires **PostgreSQL 15+** (the bundled containers use Postgres 18).

Node 24 rather than 22 because of how you get pnpm, not because of the application: pnpm 12 runs on
Node 18 and up, but the `packageManager` pin in `package.json` is honoured by **corepack**, and
corepack could not launch pnpm 12 until 0.35. The whole Node 22 line ships corepack 0.34.x. If you
reach pnpm some other way — a standalone install, `pnpm/action-setup`, your own shim — Node 22 is
still fine. What corepack 0.34 does on a pnpm 12 pin is worth recognising, because it does not
mention versions at all: `Cannot find module '…/corepack/v1/pnpm/12.3.4/bin/pnpm.cjs'`, which reads
as a corrupt download. pnpm 12 renamed that entry point to `bin/pnpm.mjs` and corepack 0.34 knows
only the old name (#1050).

> **Upgrading a local stack created before Postgres 18?** The dev `db_data` volume holds a
> Postgres 16 cluster that Postgres 18 cannot read, and the 18+ images moved the data directory
> to `/var/lib/postgresql/<major>/docker`. Dump before switching, then restore into a fresh
> volume — see [Upgrading the local Postgres major version](docs/development/postgres-upgrade.md).
> Production is unaffected: it uses an external database, not this container.

**Run the standard local stack** (built image, `next start`):

```sh
docker compose up --build
```

App is available at <http://localhost:3000>.

**Run with hot-reload** (mounts source, `pnpm dev`):

```sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

**Run checks** — in a fresh clone or worktree, `pnpm install` first:

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test:integration   # starts its own throwaway Postgres via docker-compose.e2e.yml
```

`pnpm test:integration` needs `docker` on your `PATH`. If it is not there the script says so and
stops, and prints the `PATH` it was given — because *absent from this shell's PATH* and *not
installed* are different things, and a shell inherits its `PATH` from whatever started it, which
can be older than your current configuration. Check in a shell you opened yourself before
concluding Docker is missing (#933).

The Prisma client under `src/generated/prisma/` is generated rather than committed, and nothing in
git creates it: without it `pnpm typecheck` fails in hundreds of places that are perfectly correct,
which reads as a broken tree rather than a missing step. `pnpm typecheck`, `pnpm test:unit` and
`pnpm test:integration` each generate it for you when it is missing or out of date, so there is no
extra step to remember — including after editing a schema file under `prisma/`, and after rebasing onto a
branch that changed one. (`pnpm lint` is the one above that never needs it.)

`pnpm install` also generates it, through a `postinstall` script, but do not rely on that: pnpm skips
lifecycle scripts whenever it decides an install is already up to date, which is exactly what happens
in a worktree that arrives with `node_modules` already populated (#862). Run `pnpm prisma:generate`
by hand if you need the client for anything else — the dev server, or `tsc` invoked directly.

**Working in more than one git worktree?** Every host port this project pins is derived from a
*slot* — a small integer belonging to the worktree — so a second worktree can run the integration
suite, or its own stack, without fighting the first one for a port. The main worktree is slot 0 and
needs nothing configured: 3000 for the app and 5433 for the test database, as above. Each linked
worktree takes the next free number on first use and records it in its own (untracked) `.env.slot`,
shifting every port by ten per slot — slot 1 is 3010 and 5443, slot 2 is 3020 and 5453, and so on.

```sh
pnpm slot            # every worktree, its slot and its ports
pnpm e2e:db:down     # stop this worktree's test database
```

A new worktree carries no `node_modules` and no generated Prisma client, so run `pnpm install` in
it before anything else.

Removing the worktree releases the number; `pnpm slot release` releases it without.

## License

Stamporama is free software, licensed under the
[GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). If you run a modified
version as a network service, the AGPL requires you to offer its source to that service's users: the
app's **Source code** links go to the address in `src/lib/source-code.ts`, so point it at yours.

Versions already published under the MIT license stay available under MIT.

**Third-party fonts** in [`src/fonts/album`](src/fonts/album/README.md) are not covered by the
license above; each keeps its own, with its text beside it. Liberation Serif, Liberation Sans and the
Noto fonts are under the SIL Open Font License 1.1. Liberation Sans Narrow is under the GNU General
Public License version 2 with a font exception, and is shipped as a separate work beside the program.
