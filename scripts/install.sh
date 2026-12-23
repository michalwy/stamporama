#!/usr/bin/env bash
#
# Stamporama self-hosting installer.
#
# Downloads the production Docker Compose stack, interviews you for the required
# configuration, writes a local .env, and starts the app.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/michalwy/stamporama/main/scripts/install.sh | bash
#
# Re-running is safe: it re-runs the interview with your current .env values
# pre-filled as defaults, so you can adjust individual settings; only the keys
# you change are written and any other keys in .env are preserved.
#
# The interview uses whiptail (a native dialog UI, preinstalled on Raspberry Pi
# OS / Debian) when available, and falls back to a pure-bash arrow-key menu
# otherwise, so it works everywhere with no extra dependencies.

set -euo pipefail

REPO="michalwy/stamporama"
# The files are fetched at the newest published release (#3375): there is no moving git tag. Pin
# another ref with STAMPORAMA_REF=vX.Y.Z (or a branch).
BRANCH="${STAMPORAMA_REF:-$(curl -fsSIL -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest" | sed 's|.*/||')}"
case "$BRANCH" in ""|latest) echo "Could not find the newest release of ${REPO}; set STAMPORAMA_REF=vX.Y.Z." >&2; exit 1;; esac
RAW_BASE="https://raw.githubusercontent.com/${REPO}/${BRANCH}"
ENV_EXAMPLE=".env.prod.example"
APP_TITLE="Stamporama installer"

info() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!! \033[0m %s\n' "$*" >&2; }
err()  { printf '\033[1;31mxx \033[0m %s\n' "$*" >&2; }

die() {
  err "$*"
  exit 1
}

# Always restore the cursor, even if interrupted while a fallback menu is drawn.
restore_cursor() { printf '\033[?25h' >/dev/tty 2>/dev/null || true; }
trap restore_cursor EXIT INT TERM

# =============================================================================
# UI layer — whiptail when available, pure-bash fallback otherwise.
# All interaction goes through /dev/tty so it works under `curl ... | bash`.
# =============================================================================

have_whiptail() { [ -e /dev/tty ] && command -v whiptail >/dev/null 2>&1; }

# ui_prompt <var> <question> [default] — free-text input.
ui_prompt() {
  local __var="$1" question="$2" default="${3:-}"
  if have_whiptail; then
    local val
    val=$(whiptail --title "$APP_TITLE" --inputbox "$question" 12 78 "$default" \
      3>&1 1>&2 2>&3 </dev/tty) || die "Installation cancelled."
    printf -v "$__var" '%s' "$val"
  else
    fallback_prompt "$__var" "$question" "$default"
  fi
}

# ui_password <var> <question> — masked input.
ui_password() {
  local __var="$1" question="$2"
  if have_whiptail; then
    local val
    val=$(whiptail --title "$APP_TITLE" --passwordbox "$question" 12 78 \
      3>&1 1>&2 2>&3 </dev/tty) || die "Installation cancelled."
    printf -v "$__var" '%s' "$val"
  else
    fallback_prompt "$__var" "$question" ""
  fi
}

# ui_menu <var> <default_value> <question> <value1> <label1> <value2> <label2> ...
# Sets <var> to the chosen value.
ui_menu() {
  local __var="$1" default="$2" question="$3"
  shift 3
  local vals=() labels=()
  while [ "$#" -gt 0 ]; do
    vals+=("$1")
    labels+=("$2")
    shift 2
  done
  local n=${#vals[@]} i
  if have_whiptail; then
    local menu_args=()
    for ((i = 0; i < n; i++)); do menu_args+=("${vals[i]}" "${labels[i]}"); done
    local default_args=()
    [ -n "$default" ] && default_args=(--default-item "$default")
    local choice
    choice=$(whiptail --title "$APP_TITLE" --notags "${default_args[@]}" --menu "$question" 16 78 "$n" \
      "${menu_args[@]}" 3>&1 1>&2 2>&3 </dev/tty) || die "Installation cancelled."
    printf -v "$__var" '%s' "$choice"
  else
    local start=0
    for ((i = 0; i < n; i++)); do [ "${vals[i]}" = "$default" ] && start=$i; done
    local idx
    fallback_choose idx "$start" "$question" "${labels[@]}"
    printf -v "$__var" '%s' "${vals[idx]}"
  fi
}

# ui_confirm <question> — returns 0 for Yes, non-zero for No/cancel.
ui_confirm() {
  if have_whiptail; then
    whiptail --title "$APP_TITLE" --yesno "$1" 12 78 </dev/tty
  else
    fallback_confirm "$1"
  fi
}

# --- Pure-bash fallbacks -----------------------------------------------------

fallback_prompt() {
  local __var="$1" __question="$2" __default="${3:-}" __reply
  if [ -n "$__default" ]; then
    printf '%s [%s]: ' "$__question" "$__default" >/dev/tty
  else
    printf '%s: ' "$__question" >/dev/tty
  fi
  IFS= read -r __reply </dev/tty || __reply=""
  [ -n "$__reply" ] || __reply="$__default"
  printf -v "$__var" '%s' "$__reply"
}

# Arrow-key single-select menu; sets the named variable to the selected index.
# fallback_choose <var> <start_index> <title> <option> [<option> ...]
fallback_choose() {
  local __var="$1" __start="$2" __title="$3"
  shift 3
  local __opts=("$@")
  local __count=${#__opts[@]}
  local __sel="${__start:-0}" __key __rest __i __first=1
  [ "$__sel" -ge 0 ] && [ "$__sel" -lt "$__count" ] || __sel=0

  printf '\033[1m%s\033[0m\n' "$__title" >/dev/tty
  printf '\033[2m  (↑/↓ to move, Enter to select)\033[0m\n' >/dev/tty
  printf '\033[?25l' >/dev/tty

  while true; do
    if [ "$__first" -eq 1 ]; then
      __first=0
    else
      printf '\033[%dA' "$__count" >/dev/tty
    fi
    for __i in "${!__opts[@]}"; do
      if [ "$__i" -eq "$__sel" ]; then
        printf '\033[K\033[1;36m  ❯ %s\033[0m\n' "${__opts[$__i]}" >/dev/tty
      else
        printf '\033[K    \033[2m%s\033[0m\n' "${__opts[$__i]}" >/dev/tty
      fi
    done
    IFS= read -rsn1 __key </dev/tty || __key=""
    case "$__key" in
    $'\x1b')
      IFS= read -rsn2 __rest </dev/tty || __rest=""
      case "$__rest" in
      '[A') __sel=$(((__sel - 1 + __count) % __count)) ;;
      '[B') __sel=$(((__sel + 1) % __count)) ;;
      esac
      ;;
    'k' | 'K') __sel=$(((__sel - 1 + __count) % __count)) ;;
    'j' | 'J') __sel=$(((__sel + 1) % __count)) ;;
    '') break ;;
    esac
  done

  printf '\033[?25h' >/dev/tty
  printf '\033[1;36m  → %s\033[0m\n' "${__opts[$__sel]}" >/dev/tty
  printf -v "$__var" '%s' "$__sel"
}

# Yes/No via the arrow-key menu. Returns 0 for Yes, 1 for No.
fallback_confirm() {
  local __idx
  fallback_choose __idx 0 "$1" "Yes" "No"
  [ "$__idx" -eq 0 ]
}

# =============================================================================
# .env helpers
# =============================================================================

# Escape a value for a double-quoted value in a Compose-style .env file.
env_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\$/$$/g'
}

# Set KEY="value" in the .env file, replacing any existing line for KEY.
set_env() {
  local key="$1" value="$2" escaped
  escaped="$(env_escape "$value")"
  if grep -qE "^${key}=" .env; then
    grep -vE "^${key}=" .env >.env.tmp
    printf '%s="%s"\n' "$key" "$escaped" >>.env.tmp
    mv .env.tmp .env
  else
    printf '%s="%s"\n' "$key" "$escaped" >>.env
  fi
}

# Read a value back from .env (unquoted, $$ un-escaped to $).
get_env() {
  grep -E "^$1=" .env | tail -n1 | cut -d= -f2- |
    sed -e 's/^"//' -e 's/"$//' -e 's/\$\$/$/g'
}

gen_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 48
  else
    head -c 48 /dev/urandom | base64 | tr -d '\n'
  fi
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

# Run docker compose using the file list from .env's COMPOSE_FILE.
compose() {
  local files
  files="$(get_env COMPOSE_FILE)"
  [ -n "$files" ] || files="docker-compose.prod.yml"
  COMPOSE_FILE="$files" docker compose "$@"
}

# Append an overlay to the colon-separated COMPOSE_FILE list, if not already present.
add_compose_overlay() {
  local overlay="$1" files
  files="$(get_env COMPOSE_FILE)"
  [ -n "$files" ] || files="docker-compose.prod.yml"
  case ":$files:" in
  *":$overlay:"*) : ;; # already present
  *) files="${files}:${overlay}" ;;
  esac
  set_env COMPOSE_FILE "$files"
}

# Remove an overlay from the colon-separated COMPOSE_FILE list, if present.
remove_compose_overlay() {
  local overlay="$1" files out part
  files="$(get_env COMPOSE_FILE)"
  [ -n "$files" ] || return 0
  out=""
  local IFS=":"
  for part in $files; do
    [ "$part" = "$overlay" ] && continue
    out="${out:+$out:}$part"
  done
  set_env COMPOSE_FILE "$out"
}

# Watchtower was the `autoupdate` profile until #2690. Drop the profile from COMPOSE_PROFILES
# (any other profile stays) and remove this installation's Watchtower container, which would
# otherwise outlive the service's removal from docker-compose.prod.yml. scripts/update.sh does the same.
retire_watchtower() {
  local profiles kept="" p project ids
  profiles="$(get_env COMPOSE_PROFILES || true)"
  case ",${profiles}," in
  *,autoupdate,*)
    local IFS=","
    for p in $profiles; do
      [ "$p" = "autoupdate" ] || kept="${kept:+$kept,}$p"
    done
    unset IFS
    set_env COMPOSE_PROFILES "$kept"
    warn "Watchtower auto-update is no longer offered (it is unmaintained) and has been switched off."
    warn "Update with scripts/update.sh, by hand or on a schedule - see 'Updating' in README.md."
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

# Generate the GCS overlay (#138): bind-mounts the host service-account key into the app
# container read-only. The GCS settings themselves live in .env; only the mount is templated
# here because its source is a host path chosen during the interview.
write_gcs_overlay() {
  local key_path="$1"
  cat >docker-compose.gcs.yml <<EOF
# Generated by scripts/install.sh — Google Cloud Storage photo backend (#138).
# Mounts your service-account key into the app container read-only; the STAMPORAMA_GCS_*
# and GOOGLE_APPLICATION_CREDENTIALS settings live in .env. Re-run the installer to change.
services:
  app:
    volumes:
      - "${key_path}:/secrets/gcs-key.json:ro"
EOF
}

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
  compose run --rm -T migrate </dev/null
}

# =============================================================================

main() {
  info "Stamporama self-hosting installer"

  # --- Preflight -----------------------------------------------------------
  command -v docker >/dev/null 2>&1 || die "Docker is not installed. See https://docs.docker.com/engine/install/"
  if ! docker compose version >/dev/null 2>&1; then
    die "Docker Compose v2 is not available. Install the Compose plugin: https://docs.docker.com/compose/install/"
  fi
  if ! docker info >/dev/null 2>&1; then
    die "Cannot talk to the Docker daemon. Is it running, and do you have permission?"
  fi

  # --- Install directory ---------------------------------------------------
  local target_dir
  ui_prompt target_dir "Where should Stamporama be installed?" "./stamporama"
  [ -n "$target_dir" ] || target_dir="./stamporama"
  mkdir -p "$target_dir"
  cd "$target_dir"
  info "Using $(pwd)"

  # --- Fetch deployment files ---------------------------------------------
  info "Downloading docker-compose.prod.yml"
  download "${RAW_BASE}/docker-compose.prod.yml" "docker-compose.prod.yml"
  info "Downloading docker-compose.network.yml"
  download "${RAW_BASE}/docker-compose.network.yml" "docker-compose.network.yml"

  local is_reconfigure=0
  if [ -f .env ]; then
    is_reconfigure=1
    info "Existing .env found — its current values are offered as defaults."
  else
    info "Downloading ${ENV_EXAMPLE}"
    download "${RAW_BASE}/${ENV_EXAMPLE}" "${ENV_EXAMPLE}"
    cp "${ENV_EXAMPLE}" .env
  fi

  # The background work in a container of its own (#3459) is not offered here, and kept where somebody
  # has added it: the steps below write the COMPOSE_FILE list anew.
  local has_worker=0
  case "$(get_env COMPOSE_FILE)" in *docker-compose.worker.yml*)
    has_worker=1
    info "Downloading docker-compose.worker.yml"
    download "${RAW_BASE}/docker-compose.worker.yml" "docker-compose.worker.yml"
    ;;
  esac

  # Default for a question: current .env value when reconfiguring, else the fallback.
  dflt() {
    local existing=""
    [ "$is_reconfigure" -eq 1 ] && existing="$(get_env "$1")"
    [ -n "$existing" ] && printf '%s' "$existing" || printf '%s' "${2:-}"
  }

  # --- Interview -----------------------------------------------------------
  local database_url auth_url http_port secret secret_mode
  local db_mode db_default existing_secret net_name db_hint

  db_default="port"
  if [ "$is_reconfigure" -eq 1 ]; then
    case "$(get_env COMPOSE_FILE)" in *"docker-compose.network.yml"*) db_default="network" ;; esac
  fi

  ui_menu db_mode "$db_default" "How does the app reach your PostgreSQL database?" \
    port    "Published host port (or host.docker.internal)" \
    network "Shared Docker network — no exposed DB port"

  if [ "$db_mode" = "network" ]; then
    ui_prompt net_name \
      "Name of the shared Docker network your PostgreSQL container is attached to" \
      "$(dflt STAMPORAMA_DB_NETWORK stamporama)"
    [ -n "$net_name" ] || net_name="stamporama"
    set_env STAMPORAMA_DB_NETWORK "$net_name"
    set_env COMPOSE_FILE "docker-compose.prod.yml:docker-compose.network.yml"
    if ! docker network inspect "$net_name" >/dev/null 2>&1; then
      if ui_confirm "The Docker network '$net_name' does not exist yet. Create it now? You will still need to attach your PostgreSQL container to it."; then
        docker network create "$net_name" >/dev/null
        info "Created network '$net_name'. Attach Postgres: docker network connect $net_name <postgres-container>"
      else
        warn "Create it and attach PostgreSQL before starting: docker network create $net_name"
      fi
    fi
    db_hint="Use your PostgreSQL container name as the host and its internal port (5432), e.g. postgresql://user:pass@my-postgres:5432/stamporama"
  else
    set_env COMPOSE_FILE "docker-compose.prod.yml"
    db_hint="If PostgreSQL runs on this host outside Docker, use host.docker.internal as the host."
  fi
  [ "$has_worker" -eq 0 ] || add_compose_overlay "docker-compose.worker.yml"

  ui_prompt database_url "External DATABASE_URL

$db_hint" "$(dflt DATABASE_URL "")"
  [ -n "$database_url" ] || die "DATABASE_URL is required."
  set_env DATABASE_URL "$database_url"

  ui_prompt auth_url \
    "Public URL where this deployment will be reachable (BETTER_AUTH_URL)" \
    "$(dflt BETTER_AUTH_URL http://localhost:3000)"
  set_env BETTER_AUTH_URL "$auth_url"

  ui_prompt http_port "Host port to expose the app on" "$(dflt STAMPORAMA_HTTP_PORT 3000)"
  set_env STAMPORAMA_HTTP_PORT "$http_port"

  existing_secret="$(dflt BETTER_AUTH_SECRET "")"
  if [ -n "$existing_secret" ]; then
    ui_menu secret_mode keep "Authentication secret (BETTER_AUTH_SECRET)" \
      keep   "Keep the current secret" \
      auto   "Generate a new strong secret" \
      manual "Enter my own"
  else
    ui_menu secret_mode auto "Authentication secret (BETTER_AUTH_SECRET)" \
      auto   "Auto-generate a strong secret (recommended)" \
      manual "Enter my own"
  fi
  case "$secret_mode" in
  keep)
    info "Keeping the existing auth secret."
    ;;
  auto)
    set_env BETTER_AUTH_SECRET "$(gen_secret)"
    info "Generated a new auth secret."
    ;;
  manual)
    ui_password secret "Enter BETTER_AUTH_SECRET (at least 32 random characters)"
    [ ${#secret} -ge 32 ] || die "BETTER_AUTH_SECRET must be at least 32 characters."
    set_env BETTER_AUTH_SECRET "$secret"
    ;;
  esac

  # --- Credential encryption key (#476) -----------------------------------
  # Encrypts stored third-party credentials at rest — today the Allegro client secret and OAuth
  # tokens (ADR-0023).
  #
  # Deliberately **not** a menu, unlike the auth secret above. Rotating this one is not a harmless
  # hardening step: every stored marketplace connection is sealed under it, so a new key silently
  # turns them all into "needs reconnecting". So the installer only ever *ensures* a key exists —
  # it generates one on a fresh install and on an upgrade that predates the variable, and never
  # touches an existing one. Rotating is an explicit edit of .env, which is the friction it
  # deserves.
  #
  # Generated even for someone who will never connect Allegro: it costs nothing, and it means the
  # feature works the day they try it instead of failing on a variable they have to read about.
  if [ -n "$(get_env STAMPORAMA_SECRET_KEY)" ]; then
    info "Keeping the existing credential encryption key."
  else
    set_env STAMPORAMA_SECRET_KEY "$(gen_secret)"
    info "Generated a credential encryption key (STAMPORAMA_SECRET_KEY)."
  fi

  # --- Updates (#2690, ADR-0083) -------------------------------------------
  # No question any more: the Watchtower option is gone, because Watchtower is unmaintained.
  # Updating is scripts/update.sh, by hand or from the host's cron or a systemd timer (README.md,
  # "Updating"). An installation that had it switched on is switched off here, and its container is
  # removed before the stack starts.
  retire_watchtower

  # --- Photo storage backend (#138) ---------------------------------------
  # Runs after the DB-mode step so it appends to the COMPOSE_FILE list that step just set
  # (base, or base:network) without clobbering it.
  local storage_mode storage_default
  storage_default="filesystem"
  if [ "$is_reconfigure" -eq 1 ]; then
    case "$(get_env STAMPORAMA_STORAGE_BACKEND)" in gcs | s3) storage_default="$(get_env STAMPORAMA_STORAGE_BACKEND)" ;; esac
  fi

  ui_menu storage_mode "$storage_default" "Where should uploaded photos be stored?" \
    filesystem "Local disk (the stamporama-data Docker volume)" \
    gcs        "Google Cloud Storage bucket (served via signed URLs)" \
    s3         "S3-compatible storage, hosted or your own (served via signed URLs)"

  if [ "$storage_mode" = "gcs" ]; then
    local gcs_bucket gcs_key_path gcs_prefix gcs_ttl
    ui_prompt gcs_bucket "GCS bucket name (STAMPORAMA_GCS_BUCKET)" \
      "$(dflt STAMPORAMA_GCS_BUCKET "")"
    [ -n "$gcs_bucket" ] || die "A bucket name is required for GCS storage."

    ui_prompt gcs_key_path "Absolute path on THIS host to the service-account key JSON.
It is mounted read-only into the container and also signs the read URLs." \
      "$(dflt STAMPORAMA_GCS_KEY_HOST_PATH "")"
    [ -n "$gcs_key_path" ] || die "A service-account key path is required for GCS storage."
    [ -f "$gcs_key_path" ] || warn "No file at $gcs_key_path yet — create it before starting, or the container will fail to mount it."

    ui_prompt gcs_prefix "Optional object-key prefix inside the bucket (blank for none)" \
      "$(dflt STAMPORAMA_GCS_KEY_PREFIX "")"
    ui_prompt gcs_ttl "Shortest signed-URL lifetime in seconds" \
      "$(dflt STAMPORAMA_GCS_SIGNED_URL_TTL_SECONDS 300)"
    [ -n "$gcs_ttl" ] || gcs_ttl="300"

    set_env STAMPORAMA_STORAGE_BACKEND "gcs"
    set_env STAMPORAMA_GCS_BUCKET "$gcs_bucket"
    set_env STAMPORAMA_GCS_KEY_PREFIX "$gcs_prefix"
    set_env STAMPORAMA_GCS_SIGNED_URL_TTL_SECONDS "$gcs_ttl"
    set_env GOOGLE_APPLICATION_CREDENTIALS "/secrets/gcs-key.json"
    # Installer bookkeeping only (unused by the app): remembers the host key path so a
    # reconfigure run can pre-fill it and regenerate the mount overlay.
    set_env STAMPORAMA_GCS_KEY_HOST_PATH "$gcs_key_path"

    write_gcs_overlay "$gcs_key_path"
    add_compose_overlay "docker-compose.gcs.yml"
    info "Photos will be stored in gs://${gcs_bucket} (existing filesystem photos keep serving)."
  elif [ "$storage_mode" = "s3" ]; then
    local s3_endpoint s3_region s3_bucket s3_key_id s3_secret s3_existing_secret s3_prefix s3_ttl
    ui_prompt s3_endpoint "Address of the storage (STAMPORAMA_S3_ENDPOINT), e.g. https://storage.example.com.
Your browser opens photos from it, so it must be reachable from there too. Blank for Amazon S3." \
      "$(dflt STAMPORAMA_S3_ENDPOINT "")"
    case "$s3_endpoint" in "" | http://* | https://*) ;; *) die "The storage address must begin with https:// or http://." ;; esac

    ui_prompt s3_region "Region (STAMPORAMA_S3_REGION), if your storage has them" \
      "$(dflt STAMPORAMA_S3_REGION "us-east-1")"
    ui_prompt s3_bucket "Bucket name (STAMPORAMA_S3_BUCKET)" \
      "$(dflt STAMPORAMA_S3_BUCKET "")"
    [ -n "$s3_bucket" ] || die "A bucket name is required for S3 storage."

    ui_prompt s3_key_id "Access key ID (STAMPORAMA_S3_ACCESS_KEY_ID).
The key must be able to read, write, delete and list objects in this bucket and to list and abort its
multipart uploads, and needs nothing else." \
      "$(dflt STAMPORAMA_S3_ACCESS_KEY_ID "")"
    [ -n "$s3_key_id" ] || die "An access key ID is required for S3 storage."
    s3_existing_secret="$(get_env STAMPORAMA_S3_SECRET_ACCESS_KEY || true)"
    if [ -n "$s3_existing_secret" ]; then
      ui_password s3_secret "Secret access key (STAMPORAMA_S3_SECRET_ACCESS_KEY). Leave blank to keep the current one."
      [ -n "$s3_secret" ] || s3_secret="$s3_existing_secret"
    else
      ui_password s3_secret "Secret access key (STAMPORAMA_S3_SECRET_ACCESS_KEY)."
    fi
    [ -n "$s3_secret" ] || die "A secret access key is required for S3 storage."

    ui_prompt s3_prefix "Optional object-key prefix inside the bucket (blank for none)" \
      "$(dflt STAMPORAMA_S3_KEY_PREFIX "")"
    ui_prompt s3_ttl "Shortest signed-URL lifetime in seconds" \
      "$(dflt STAMPORAMA_S3_SIGNED_URL_TTL_SECONDS 300)"
    [ -n "$s3_ttl" ] || s3_ttl="300"

    set_env STAMPORAMA_STORAGE_BACKEND "s3"
    set_env STAMPORAMA_S3_ENDPOINT "$s3_endpoint"
    set_env STAMPORAMA_S3_REGION "$s3_region"
    set_env STAMPORAMA_S3_BUCKET "$s3_bucket"
    set_env STAMPORAMA_S3_ACCESS_KEY_ID "$s3_key_id"
    set_env STAMPORAMA_S3_SECRET_ACCESS_KEY "$s3_secret"
    set_env STAMPORAMA_S3_KEY_PREFIX "$s3_prefix"
    set_env STAMPORAMA_S3_SIGNED_URL_TTL_SECONDS "$s3_ttl"
    # A docker-compose.gcs.yml stays: files already in Google Cloud Storage are still read from there.
    info "Photos will be stored in the bucket ${s3_bucket} (existing photos keep serving from where they are)."
  else
    set_env STAMPORAMA_STORAGE_BACKEND "filesystem"
    remove_compose_overlay "docker-compose.gcs.yml"
    info "Photos will be stored in the local stamporama-data volume."
  fi

  # --- Mail to the collector (#1372) --------------------------------------
  # Optional: an instance without a provider simply sends no mail. Resend is the one provider this
  # version knows; it only sends from an address on a domain verified in the Resend dashboard.
  local mail_mode mail_default
  mail_default="none"
  if [ "$is_reconfigure" -eq 1 ]; then
    case "$(get_env STAMPORAMA_MAIL_PROVIDER)" in resend) mail_default="resend" ;; esac
  fi

  ui_menu mail_mode "$mail_default" "Should Stamporama be able to send you email (reminders, reports)?" \
    none   "No — send no mail" \
    resend "Yes, through Resend (resend.com; needs an API key and a verified domain)"

  if [ "$mail_mode" = "resend" ]; then
    local resend_key resend_from existing_key
    existing_key="$(get_env STAMPORAMA_RESEND_API_KEY || true)"
    if [ -n "$existing_key" ]; then
      ui_password resend_key "Resend API key (STAMPORAMA_RESEND_API_KEY). Leave blank to keep the current one."
      [ -n "$resend_key" ] || resend_key="$existing_key"
    else
      ui_password resend_key "Resend API key (STAMPORAMA_RESEND_API_KEY), from resend.com/api-keys.
A key with sending access is enough."
    fi
    [ -n "$resend_key" ] || die "A Resend API key is required to send mail through Resend."

    ui_prompt resend_from "Sender address (STAMPORAMA_RESEND_FROM), e.g. Stamporama <stamps@example.com>.
Its domain must be verified at resend.com/domains, or Resend refuses to send." \
      "$(dflt STAMPORAMA_RESEND_FROM "")"
    [ -n "$resend_from" ] || die "A sender address is required to send mail through Resend."

    set_env STAMPORAMA_MAIL_PROVIDER "resend"
    set_env STAMPORAMA_RESEND_API_KEY "$resend_key"
    set_env STAMPORAMA_RESEND_FROM "$resend_from"
    info "Mail will be sent through Resend from ${resend_from}. Send a test from Settings → Email."
  else
    set_env STAMPORAMA_MAIL_PROVIDER ""
    info "No mail provider: the instance will send no mail."
  fi

  # --- Launch --------------------------------------------------------------
  info "Pulling images..."
  if ! compose pull 2>/dev/tty; then
    local tag
    tag="$(get_env TAG)"
    [ -n "$tag" ] || tag="latest"
    die "Could not pull ghcr.io/michalwy/stamporama:${tag}.

This usually means no Docker image has been published yet.
Images are built and pushed automatically when a release tag (v*) is pushed to GitHub.

If this is a fresh install before the first release, you can:
  1. Wait for a release to be tagged, then re-run this installer.
  2. Build the image locally and push it to GHCR yourself.

If a release does exist and you still see this error, the GitHub package
may be set to private. Make it public at:
  https://github.com/michalwy/stamporama/pkgs/container/stamporama"
  fi
  migrate_database || die "The database could not be migrated (see above), so the app was not started. Check DATABASE_URL and that PostgreSQL is running, then re-run this installer: your answers are kept."
  info "Starting stack..."
  compose up -d

  print_summary
}

print_summary() {
  local url port
  port="$(get_env STAMPORAMA_HTTP_PORT || true)"
  url="$(get_env BETTER_AUTH_URL || true)"
  echo >/dev/tty
  info "Stamporama is starting."
  echo "  Directory:   $(pwd)" >/dev/tty
  echo "  Config:      $(pwd)/.env" >/dev/tty
  [ -n "$url" ] && echo "  App URL:     ${url}" >/dev/tty
  [ -n "$port" ] && echo "  Local port:  ${port}" >/dev/tty
  echo >/dev/tty
  echo "Useful commands (run from $(pwd)):" >/dev/tty
  echo "  View logs:   docker compose logs -f" >/dev/tty
  echo "  Update:      curl -fsSL ${RAW_BASE}/scripts/update.sh | bash" >/dev/tty
  echo "               (or on a schedule - see 'Updating' in README.md)" >/dev/tty
  echo "  Stop:        docker compose down" >/dev/tty
  echo >/dev/tty
  if [ "$(get_env STAMPORAMA_STORAGE_BACKEND)" = "gcs" ]; then
    echo "Uploaded photos are stored in Google Cloud Storage (gs://$(get_env STAMPORAMA_GCS_BUCKET))." >/dev/tty
    echo "Check the backend + health probe in the logs: docker compose logs app | grep '\[storage\]'" >/dev/tty
    echo "Move files stored on disk to the bucket: docker compose exec app pnpm files:move --from filesystem --to gcs" >/dev/tty
    echo "Check that all of them are there:        docker compose exec app pnpm files:move --verify" >/dev/tty
  elif [ "$(get_env STAMPORAMA_STORAGE_BACKEND)" = "s3" ]; then
    echo "Uploaded photos are stored in the S3-compatible bucket $(get_env STAMPORAMA_S3_BUCKET)." >/dev/tty
    echo "Let your browser send files straight there: give the bucket a CORS rule, see README.md." >/dev/tty
    echo "Check the backend + health probe in the logs: docker compose logs app | grep '\[storage\]'" >/dev/tty
    echo "Move files stored on disk to the bucket: docker compose exec app pnpm files:move --from filesystem --to s3" >/dev/tty
    echo "Check that all of them are there:        docker compose exec app pnpm files:move --verify" >/dev/tty
  else
    echo "Uploaded photos are stored in the 'stamporama-data' Docker volume." >/dev/tty
    echo "Back it up alongside your database — losing it loses the images." >/dev/tty
  fi
  echo >/dev/tty
  if [ "$(get_env STAMPORAMA_MAIL_PROVIDER)" = "resend" ]; then
    echo "Mail goes out through Resend from $(get_env STAMPORAMA_RESEND_FROM)." >/dev/tty
    echo "Send a test from Settings → Email; the boot log says the same: docker compose logs app | grep '\[mail\]'" >/dev/tty
    echo >/dev/tty
  fi
  # Mentioned, never switched on here (#3477): a report is worth sending only where somebody reads it.
  if [ -z "$(get_env STAMPORAMA_FEEDBACK || true)" ]; then
    echo "In-app feedback is off: the app links to the project's issue page instead." >/dev/tty
    echo "To collect reports here, set STAMPORAMA_FEEDBACK=on in .env and run: docker compose up -d" >/dev/tty
    echo >/dev/tty
  fi
  # Worth saying out loud, because it is the one file whose loss silently breaks something that
  # still looks intact in a restored database (#476).
  echo "Your .env holds STAMPORAMA_SECRET_KEY, which encrypts stored marketplace credentials." >/dev/tty
  echo "Back it up too — a database restored without it keeps everything except those connections." >/dev/tty
}

main "$@"
