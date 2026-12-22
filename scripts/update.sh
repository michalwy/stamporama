#!/usr/bin/env bash
#
# Stamporama self-hosting updater.
#
# Updates the Docker Compose files to the latest release, pulls the image .env's TAG
# names (`latest` unless you pinned a version), migrates the database and restarts the
# stack. If the migration fails, the update stops there and the old version keeps running.
# Run from your Stamporama installation directory.
#
# Usage:
#   see README.md, "Self-hosting" (the one-liner resolves the newest release)
#
# Or, if already downloaded:
#   bash update.sh
#
# This is the update path for self-hosters (#2690, ADR-0083): Watchtower is gone. To update
# on a schedule, run a downloaded copy from the host's cron or a systemd timer — README.md,
# "Updating", has both. The first run on an installation that still had Watchtower switched
# on also switches it off and removes its container.

set -euo pipefail

REPO="michalwy/stamporama"
# The files are fetched at the newest published release (#3375): there is no moving git tag. Pin
# another ref with STAMPORAMA_REF=vX.Y.Z (or a branch).
BRANCH="${STAMPORAMA_REF:-$(curl -fsSIL -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest" | sed 's|.*/||')}"
case "$BRANCH" in ""|latest) echo "Could not find the newest release of ${REPO}; set STAMPORAMA_REF=vX.Y.Z." >&2; exit 1;; esac
RAW_BASE="https://raw.githubusercontent.com/${REPO}/${BRANCH}"

info() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31mxx \033[0m %s\n' "$*" >&2; }

die() {
  err "$*"
  exit 1
}

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$2" "$1"
  else
    die "Neither curl nor wget is available to download files."
  fi
}

get_env() {
  grep -E "^$1=" .env | tail -n1 | cut -d= -f2- |
    sed -e 's/^"//' -e 's/"$//' -e 's/\$\$/$/g'
}

compose() {
  local files
  files="$(get_env COMPOSE_FILE 2>/dev/null || true)"
  [ -n "$files" ] || files="docker-compose.prod.yml"
  COMPOSE_FILE="$files" docker compose "$@"
}

# Set KEY="value" in .env, replacing any existing line for KEY (as scripts/install.sh does).
set_env() {
  local key="$1" escaped
  escaped="$(printf '%s' "$2" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\$/$$/g')"
  grep -vE "^${key}=" .env >.env.tmp || true
  printf '%s="%s"\n' "$key" "$escaped" >>.env.tmp
  mv .env.tmp .env
}

# Watchtower was the `autoupdate` profile until #2690. Its container outlives the service's
# removal from docker-compose.prod.yml, so it is switched off here: the profile is dropped from
# COMPOSE_PROFILES (any other profile stays) and the installation's own Watchtower container is
# removed. Found by its compose labels, so a Watchtower that is not this installation's is left alone.
retire_watchtower() {
  local profiles kept="" p project ids
  profiles="$(get_env COMPOSE_PROFILES 2>/dev/null || true)"
  case ",${profiles}," in
  *,autoupdate,*)
    local IFS=","
    for p in $profiles; do
      [ "$p" = "autoupdate" ] || kept="${kept:+$kept,}$p"
    done
    unset IFS
    set_env COMPOSE_PROFILES "$kept"
    info "Watchtower auto-update is retired (unmaintained) - removed 'autoupdate' from COMPOSE_PROFILES."
    ;;
  esac
  project="$(compose config 2>/dev/null | sed -n 's/^name: *//p' | head -n1)" || project=""
  [ -n "$project" ] || return 0
  ids="$(docker ps -aq --filter "label=com.docker.compose.project=${project}" \
    --filter label=com.docker.compose.service=watchtower)"
  if [ -n "$ids" ]; then
    info "Removing this installation's Watchtower container"
    # shellcheck disable=SC2086 # one id per word
    docker rm -f $ids >/dev/null
  fi
}

# Set by migrate_database once the step has run: every service but the step.
others=""

# The new version's migrations, before anything is replaced (#3448, ADR-0094). A compose file of your
# own in COMPOSE_FILE, or one from an older STAMPORAMA_REF, migrates as its app starts, as it always
# did. Standard input is closed: this script may itself be read from it.
migrate_database() {
  local files services
  files="$(get_env COMPOSE_FILE 2>/dev/null || true)"
  case "${files:-docker-compose.prod.yml}" in *docker-compose.prod.yml*) ;; *) return 0 ;; esac
  services="$(compose config --services)" || return 1
  grep -qx migrate <<<"$services" || return 0
  info "Migrating the database"
  compose run --rm -T migrate </dev/null || return 1
  others="$(grep -vx migrate <<<"$services")"
}

# Where the step has just run, everything but the step is started, by name. A plain `up` would stop the app,
# run the step again and only then start the app: seconds more without an answer, for nothing (#3460).
restart_stack() {
  if [ -z "$others" ]; then
    compose up -d
    return
  fi
  # shellcheck disable=SC2086 # one service per word
  compose up -d --no-deps $others
}

main() {
  [ -f .env ] || die "No .env file found. Run this script from your Stamporama installation directory."

  info "Downloading latest docker-compose.prod.yml"
  download "${RAW_BASE}/docker-compose.prod.yml" "docker-compose.prod.yml"

  info "Downloading latest docker-compose.network.yml"
  download "${RAW_BASE}/docker-compose.network.yml" "docker-compose.network.yml"

  # Only where it is in use (#3459): an older STAMPORAMA_REF has no such file.
  case "$(get_env COMPOSE_FILE 2>/dev/null || true)" in *docker-compose.worker.yml*)
    info "Downloading latest docker-compose.worker.yml"
    download "${RAW_BASE}/docker-compose.worker.yml" "docker-compose.worker.yml"
    ;;
  esac

  retire_watchtower

  info "Pulling the image"
  compose pull

  migrate_database || die "The database could not be migrated (see above), so the update stops here. The app was not touched: the version that was running still is. Run this script again once the cause is gone."

  info "Restarting stack"
  restart_stack

  info "Update complete."
}

main "$@"
