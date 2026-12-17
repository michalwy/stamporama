#!/bin/sh
#
# Runs a command under a Node heap limit larger than the one Node would pick (#3352).
#
#   sh scripts/with-node-heap.sh <command> [args...]
#
# It is for the commands that type-check the whole program: `next build`, in its
# `Running TypeScript` step, and `tsc`. `package.json` uses it for `build` and `typecheck`, and
# `scripts/static-checks.sh` for its own `tsc`.
#
# With no limit given, Node picks one from the machine it runs on: about 4.1 GB on CI's runner. On
# 2026-12-17 the type check of this program needed more than that. `tsc` used 4,253 MB when nothing
# limited it, and `next build` died in `Static checks` with `JavaScript heap out of memory` at
# 4,075 MB: on some runs and not on others of the same tree, because that close to the limit the
# garbage collector decides.
#
# The limit is a ceiling and reserves nothing. It is appended, so it wins over a limit already in
# `NODE_OPTIONS`, and everything else in that variable is kept. The checks therefore run under one
# limit everywhere: a session whose environment allows more would otherwise pass a tree that CI
# then fails.
#
# **An out-of-memory failure here is answered with more heap, never by turning the build's type
# check off (#889).** How far this number can still rise while `Static checks` runs lint, the type
# check and the build at once is measured in `docs/agents/platform-test-performance.md`.
set -eu

export NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=6144"
exec "$@"
