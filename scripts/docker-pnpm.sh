#!/bin/sh
# `pnpm` inside the production image (#2761): runs a package.json script with `node --run`.
#
# The image ships a built app and its node_modules; nothing in it is installed at run time. The real
# pnpm, started through corepack, downloaded itself on every container start and then re-resolved
# and re-installed the dependencies — and since the app runs as the unprivileged `node` user (#2745)
# it could not write to the application directory, so the container never came up. An existing
# installation's compose file may still say `pnpm prisma:migrate:deploy && pnpm start`, and the docs
# say `docker compose exec app pnpm <script>`, so the name stays and this stands behind it: no
# download, no install, no write.
#
#   pnpm <script> [args...]       the package.json script, as `node --run` runs it
#   pnpm run <script> [args...]   the same
#   pnpm exec <command> [args...] a command from node_modules/.bin
set -eu

app_dir="${STAMPORAMA_APP_DIR:-/app}"

[ "${1:-}" != "run" ] || shift

case "${1:-}" in
  "" | -*)
    echo "pnpm: this image runs package.json scripts only: pnpm <script> [args...], or pnpm exec <command>." >&2
    exit 2
    ;;
  exec)
    shift
    [ $# -gt 0 ] || { echo "pnpm exec: no command given." >&2; exit 2; }
    PATH="$app_dir/node_modules/.bin:$PATH" exec "$@"
    ;;
  install | i | add | remove | rm | update | up | dlx)
    echo "pnpm $1: nothing is installed inside this image; its dependencies are baked in at build time." >&2
    exit 2
    ;;
esac

script="$1"
shift
cd "$app_dir"
exec node --run "$script" -- "$@"
