#!/usr/bin/env bash
# Start a built release image the way an installation does, and fail unless it comes up (#2761).
#
#   scripts/ci/smoke-image.sh <image reference>
#
#   SMOKE_COMPOSE_FILE=<path>   another compose file than this checkout's, such as the previous release's
#   SMOKE_NETWORK=1             with docker-compose.network.yml, the database on a network of its own
#   SMOKE_WORKER=1              with docker-compose.worker.yml, the background work in a container of its own
#   SMOKE_READ_ONLY=1           as an ordinary user on a read-only file system, with only the data directory
#                               and `.next/cache` to write to
#   SMOKE_PREVIOUS=<image>      on a database that this image, the previous release's, has migrated
#   SMOKE_NO_ROLES=1            with a database user that may not create roles
#
# The image is run with docker-compose.prod.yml itself — its commands and its health check — against
# an empty PostgreSQL in the same compose project, so what is tested is what an installation runs:
# the entrypoint, the drop to the unprivileged user, the `migrate` step over every migration, and
# `next start`. It passes when the container is healthy, has not restarted, and the app's
# process belongs to `node`. Then it is stopped (#3447): the server must end by itself within
# SMOKE_STOP_WITHIN seconds (default 10; it has nothing in hand), rather than be killed once the
# compose file's grace period is over. With a worker both containers have to pass all of it, and the
# background work has to be in the worker and nowhere else (#3459). The `migrate` step has to have made
# the app's own database role and found it right (#3474), and each container has to be connected as it
# (#3475), or, where the role could not be made, as the user in DATABASE_URL. On a failure the containers'
# logs are printed; they hold nothing but this throwaway instance's own output.
#
# A release runs it on the image it pushed by digest, before the version tag is put on it, and
# `image.yml` by hand (.github/actions/start-image). Locally: build the image (`docker build -t stamporama:local .`) and pass that name.
set -euo pipefail

[ $# -eq 1 ] || { echo "usage: $0 <image reference>" >&2; exit 2; }
image="$1"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
project="stamporama-smoke-$$"
# docker-compose.prod.yml names the image itself and takes only its tag from the environment. The copies
# below name the given image instead. Giving it a tag of ours would mean removing that tag at the end, and
# with it Docker removes an image that was pulled by digest, which the next run then does not find (#3525).
file="${SMOKE_COMPOSE_FILE:-$root/docker-compose.prod.yml}"
compose_image="$(sed -n 's/^ *image: *\(.*\):\${TAG:-latest}$/\1/p' "$file" | sort -u)"
[ -n "$compose_image" ] || { echo "smoke: could not read the image name from $file" >&2; exit 2; }
work="$(mktemp -d)"
timeout_s="${SMOKE_TIMEOUT:-240}"

files=(-f "$work/docker-compose.prod.yml")
[ -z "${SMOKE_NETWORK:-}" ] || files+=(-f "$work/docker-compose.network.yml")
[ -z "${SMOKE_WORKER:-}" ] || files+=(-f "$work/docker-compose.worker.yml")
files+=(-f "$work/smoke.yml")
[ -z "${SMOKE_READ_ONLY:-}" ] || files+=(-f "$work/read-only.yml")

# What the processes say that this waits for. The `says_…` lines are read by tests/fixtures/smoke-image-texts.ts,
# and the ordinary suites hold them against what is really said (#3574): one line each, in single quotes.
says_work='this process does background work'
says_role_made='made the app'\''s own database role "stamporama_app"'
says_role_there='the app'\''s own database role "stamporama_app" is there'
says_role_unchanged='the app'\''s own database role "stamporama_app" is there and has all it needs'
says_role_right='checked: it reads and writes rows, changes no table, and the policies bind it'
says_role_not_made='the app'\''s own database role was not made'
says_as_role='connected as the app'\''s own role "stamporama_app", whom the policies bind'
says_as_owner='connected as the user in DATABASE_URL, who owns the tables: there is no role "stamporama_app"'

services=(app)
[ -z "${SMOKE_WORKER:-}" ] || services+=(worker)

# TAG is one that does not exist, so a service that still asks for it fails rather than running `latest`.
compose() {
  TAG="none-$project" STAMPORAMA_DB_NETWORK="$project-db" STAMPORAMA_HTTP_PORT="${SMOKE_HTTP_PORT:-39417}" \
    docker compose -p "$project" --project-directory "$work" \
    "${files[@]}" "$@"
}

cleanup() {
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  [ -z "${SMOKE_NETWORK:-}" ] || docker network rm "$project-db" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

cp "$file" "$work/docker-compose.prod.yml"
cp "$root/docker-compose.network.yml" "$root/docker-compose.worker.yml" "$work/"
for copy in "$work"/docker-compose.*.yml; do
  sed "s|$compose_image:\${TAG:-latest}|$image|" "$copy" >"$copy.new" && mv "$copy.new" "$copy"
done
cat >"$work/smoke.yml" <<'YAML'
services:
  db:
    image: postgres:18-alpine
    environment:
      POSTGRES_USER: stamporama
      POSTGRES_PASSWORD: stamporama
      POSTGRES_DB: stamporama
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U stamporama -d stamporama"]
      interval: 2s
      timeout: 3s
      retries: 30
  app:
    depends_on:
      db:
        condition: service_healthy
    # The point of the run is whether it starts at all, so a crash must stay a crash.
    restart: "no"
    healthcheck:
      interval: 5s
      start_period: 5s
YAML
# An account of its own for the installation, as a database that others look after gives one.
if [ -n "${SMOKE_NO_ROLES:-}" ]; then
  cat >"$work/no-roles.sql" <<'SQL'
CREATE ROLE stamporama LOGIN PASSWORD 'stamporama';
CREATE DATABASE stamporama OWNER stamporama;
SQL
  sed -i 's|POSTGRES_USER: stamporama|POSTGRES_USER: postgres|; s|POSTGRES_DB: stamporama|POSTGRES_DB: postgres|' "$work/smoke.yml"
  sed -i 's|^    image: postgres:18-alpine$|&\n    volumes: ["./no-roles.sql:/docker-entrypoint-initdb.d/no-roles.sql:ro"]|' "$work/smoke.yml"
fi
# The step waits for the throwaway database. A release's file from before the step existed has none.
if grep -q '^  migrate:$' "$file"; then
  cat >>"$work/smoke.yml" <<'YAML'
  migrate:
    depends_on:
      db:
        condition: service_healthy
YAML
fi
if [ -n "${SMOKE_WORKER:-}" ]; then
  cat >>"$work/smoke.yml" <<'YAML'
  worker:
    restart: "no"
    healthcheck:
      interval: 5s
      start_period: 5s
YAML
fi
# Without root the entrypoint neither hands over the data directory nor changes the user. The volume
# starts as the image's own /data, which is `node`'s.
if [ -n "${SMOKE_READ_ONLY:-}" ]; then
  echo "services:" >"$work/read-only.yml"
  for service in migrate "${services[@]}"; do
    printf '  %s:\n    user: "1000:1000"\n    read_only: true\n' "$service" >>"$work/read-only.yml"
    [ "$service" != app ] || printf '    tmpfs: ["/app/.next/cache:uid=1000,gid=1000"]\n' >>"$work/read-only.yml"
  done
fi
# With the overlay the database is on the external network alone, so whatever is not attached to it
# cannot reach it.
if [ -n "${SMOKE_NETWORK:-}" ]; then
  sed -i 's|^    image: postgres:18-alpine$|&\n    networks: [db]|' "$work/smoke.yml"
  docker network create "$project-db" >/dev/null
fi
# Throwaway values for a throwaway instance; nothing here is used anywhere else.
cat >"$work/.env" <<'ENV'
DATABASE_URL=postgresql://stamporama:stamporama@db:5432/stamporama
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=smoke-test-only-auth-secret-0123456789abcdef
STAMPORAMA_SECRET_KEY=smoke-test-only-secret-key-0123456789abcdef
ENV

fail() {
  echo "smoke: $1" >&2
  echo "----- container logs -----" >&2
  compose logs --no-color --tail 200 >&2 || true
  exit 1
}

arrangement="docker-compose.prod.yml${SMOKE_NETWORK:+, network}${SMOKE_WORKER:+, worker}${SMOKE_READ_ONLY:+, read-only}${SMOKE_NO_ROLES:+, a user that may not create roles}${SMOKE_PREVIOUS:+, a database from $SMOKE_PREVIOUS}"
echo "smoke: starting $image ($arrangement)"
if [ -n "${SMOKE_PREVIOUS:-}" ]; then
  compose up -d --quiet-pull --wait db || fail "the database did not start."
  network="${project}_default"
  [ -z "${SMOKE_NETWORK:-}" ] || network="$project-db"
  # As its own compose file does it: a release from before `pnpm migrate` has the older command.
  migrate="if grep -q '\"migrate\":' package.json; then exec pnpm migrate; else exec pnpm prisma:migrate:deploy; fi"
  docker run --rm --network "$network" --env-file "$work/.env" "$SMOKE_PREVIOUS" \
    sh -c "$migrate" >"$work/previous.log" 2>&1 ||
    { cat "$work/previous.log" >&2; fail "the previous release did not migrate the database."; }
fi
compose up -d --quiet-pull || fail "docker compose up failed."

deadline=$((SECONDS + timeout_s))
for service in "${services[@]}"; do
  container="$(compose ps -a -q "$service")"
  [ -n "$container" ] || fail "the $service container was not created."
  while :; do
    read -r state health restarts < <(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}}' "$container")
    [ "$restarts" = "0" ] || fail "the $service container restarted."
    [ "$state" = "running" ] || fail "the $service container stopped (state $state)."
    [ "$health" != "healthy" ] || break
    [ "$SECONDS" -lt "$deadline" ] || fail "the $service container was not healthy after ${timeout_s}s (health $health)."
    sleep 3
  done

  # Nothing of it may run as root (#2745): every process belongs to `node`. Compared by number, because
  # `docker top` names users from the host's passwd, not the image's.
  node_uid="$(docker exec "$container" id -u node)"
  uids="$(docker top "$container" -eo pid,uid,args | awk 'NR > 1 && /next|worker/ { print $2 }' | sort -u | tr '\n' ' ')"
  [ "$uids" = "$node_uid " ] || fail "the $service process should belong to node (uid $node_uid), found uid: ${uids:-no process}"
done

echo "smoke: healthy, no restarts, running as node"

# The app's own database role (#3474). The step has connected as it before it says so.
says_connected="$says_as_role"
if ! grep -q '^  migrate:$' "$file"; then
  says_connected="$says_as_owner"
elif [ -n "${SMOKE_NO_ROLES:-}" ]; then
  says_connected="$says_as_owner"
  [[ "$(compose logs --no-color migrate)" == *"$says_role_not_made"* ]] || fail "the migrate step did not say: $says_role_not_made."
else
  # A previous release that makes the role itself leaves it there; before that, this step makes it.
  role_said="$says_role_made"
  if [ -n "${SMOKE_PREVIOUS:-}" ] && grep -qF '"stamporama_app"' "$work/previous.log"; then role_said="$says_role_there"; fi
  [[ "$(compose logs --no-color migrate)" == *"$role_said"*"$says_role_right"* ]] ||
    fail "the migrate step did not say: $role_said."
  # What an update without a change does.
  if [ -n "${SMOKE_PREVIOUS:-}" ]; then
    again="$(compose run --rm -T migrate </dev/null 2>&1)" || { echo "$again" >&2; fail "the migrate step failed when it was run again."; }
    [[ "$again" == *"$says_role_unchanged"*"$says_role_right"* ]] ||
      { echo "$again" >&2; fail "the migrate step changed the app's own database role when it was run again."; }
  fi
  echo "smoke: the app's own database role is there and right"
fi

# As whom each process is connected (#3475). It says so once the database has answered it, so by now.
for service in "${services[@]}"; do
  [[ "$(compose logs --no-color "$service")" == *"$says_connected"* ]] || fail "the $service did not say: $says_connected."
done
echo "smoke: every process is $says_connected"

# Which process does the background work (#3459). A compose file or an image from before the worker does it
# in the app and is not asked.
if [ -n "${SMOKE_WORKER:-}" ]; then
  until [[ "$(compose logs --no-color worker)" == *"$says_work"* ]]; do
    [ "$SECONDS" -lt "$deadline" ] || fail "the worker did not take up the background work."
    sleep 1
  done
  [[ "$(compose logs --no-color app)" != *"$says_work"* ]] || fail "the app does background work beside the worker."
  echo "smoke: the background work is the worker's"
fi

# A release's file from before #3447 starts the server through `pnpm`, which keeps the signal from it.
grep -q '^    stop_grace_period:' "$file" || { echo "smoke: this compose file has no clean stop, so none is checked"; exit 0; }

# The stop (#3447). 143 is a process that ended itself on SIGTERM; 137 is one that was killed.
stop_within="${SMOKE_STOP_WITHIN:-10}"
for service in "${services[@]}"; do
  container="$(compose ps -a -q "$service")"
  stop_began="$(date +%s%N)"
  compose stop "$service" >/dev/null 2>&1 || fail "docker compose stop $service failed."
  stop_ms=$((($(date +%s%N) - stop_began) / 1000000))
  exit_code="$(docker inspect -f '{{.State.ExitCode}}' "$container")"
  [ "$exit_code" != "137" ] || fail "the $service container did not stop by itself and was killed after ${stop_ms} ms."
  [ "$exit_code" = "143" ] || [ "$exit_code" = "0" ] || fail "the $service container stopped with exit code $exit_code."
  [ "$stop_ms" -le "$((stop_within * 1000))" ] || fail "the $service container took ${stop_ms} ms to stop; at most ${stop_within} s expected."
  echo "smoke: $service stopped by itself in ${stop_ms} ms (exit code $exit_code)"
done
