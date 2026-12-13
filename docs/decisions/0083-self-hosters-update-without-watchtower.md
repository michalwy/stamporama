# ADR-0083: Self-Hosters Update With `update.sh`, Not Watchtower

## Status

Accepted on 2026-11-22 (#2690). The section below is the decision that stands.

This record first described how a published release reached the owner's own instance from this
repository (#2689, #2697, #2721). That part was superseded on 2026-12-11 (#3016): a release is
finished when the tag's run is green and the GitHub Release is published, and deployment happens
outside this repository. Its details were removed from this public repository on 2026-12-13
(#3152); they stay in the git history.

## Other self-hosters (2026-11-22, #2690)

The owner's own update path was never meant for anyone else. Everyone else who self-hosts was still
offered Watchtower — the `autoupdate` profile in `docker-compose.prod.yml`, a menu in
`scripts/install.sh`, a line in `README.md`. The owner left the choice between removing that option
and replacing it to the thread, as an infrastructure decision rather than a product one.

### Decision

**Watchtower is removed, and `scripts/update.sh` is the documented update path** — run by hand, or
from the host's cron or a systemd timer, which `README.md` (*Updating*) shows. Nothing new is
shipped to run it.

1. **`docker-compose.prod.yml` has no `watchtower` service and no
   `com.centurylinklabs.watchtower.enable` label.** The label goes too: it only ever meant "a
   Watchtower may update me", and without it a Watchtower left running — this installation's or one
   kept for other applications in label mode — no longer touches the app.
2. **An `.env` that still says `COMPOSE_PROFILES=autoupdate` keeps starting.** Compose accepts a
   profile no service uses, so `docker compose up -d` brings the app up as before. The one thing it
   cannot do is stop the old Watchtower container, which compose then reports as an orphan; it can no
   longer update the app (point 1), but it keeps polling. So **`scripts/update.sh` and
   `scripts/install.sh` retire it**: they drop `autoupdate` from `COMPOSE_PROFILES`, keeping any other
   profile, and remove the installation's own Watchtower container — found by its compose project and
   service labels, so nobody else's is touched. Not `--remove-orphans`, which would also remove any
   container an operator added to the project by hand.
3. **`scripts/install.sh` asks no update question** and points at `update.sh` in its summary;
   `.env.prod.example` no longer carries `STAMPORAMA_UPDATE_INTERVAL` or
   `STAMPORAMA_DOCKER_API_VERSION`, and an existing `.env` that has them is unaffected.
4. **`update.sh` keeps following `.env`'s `TAG`**: `latest` moves with each release, a pinned version
   stays put. That is the self-hoster's switch between "update me" and "leave me alone".

### Why not replace it with something automatic

- **A maintained Watchtower fork** carries the same weaknesses that made the owner leave it: it polls,
  holds the Docker socket, takes no backup before the migrations run and has no health gate — and it
  is one more third party with root-equivalent access to every self-hoster's host.
- **An installer-made cron job or systemd timer** would have `install.sh` write outside its
  directory, as root, in a way that differs between distributions — and make an unattended update,
  with its migrations and no backup, the default rather than a choice. The documented recipe is one
  step for those who want it, and the warning to back up first sits beside it.
- **A general update script with a backup, a health gate and a rollback** would be the real
  improvement, but making one that fits every installation is its own piece of work — a backlog
  idea, not this issue.

### Consequences

- **Self-hosters who had automatic updates no longer get them** until they schedule `update.sh`.
  The installer and the first `update.sh` run say so.
- **Nothing cleans old images any more** (Watchtower's `WATCHTOWER_CLEANUP` did); `docker image
  prune` is the self-hoster's, as for any other Compose application.
- **The app container is recreated once** by the first `up -d` with the new compose file, because
  its labels changed.
