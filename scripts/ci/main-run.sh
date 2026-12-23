#!/usr/bin/env bash
#
# Which run tested the commit a release is about to ship?
# (#3568, #3611, docs/agents/release-versioning.md)
#
#   scripts/ci/main-run.sh <full 40-character commit>
#
#   prints a run's id   that run is green and ran every suite: `main`'s own for this commit, or the
#                       pull request's that had exactly the same files (scripts/ci/tested-tree.sh)
#   prints nothing      nobody tested them. The release then runs the suites itself
#   exits 1             `main`'s run is red or still going, or GitHub did not answer: the release stops
#
# `main`'s run is asked first, and a red one is never outvoted by a green pull request.
# `tests/unit/main-run.test.ts` runs this script.
#
# It waits for nothing: a release holds no runner while another run works (#3568).
#
# Needs GH_TOKEN (`actions: read`, `contents: read`); GITHUB_REPOSITORY as GitHub sets it.
set -euo pipefail

fail() {
  echo "::error::$*" >&2
  exit 1
}

[ $# -eq 1 ] && [[ "$1" =~ ^[0-9a-f]{40}$ ]] || { echo "usage: $0 <full 40-character commit>" >&2; exit 2; }
sha=$1
R=repos/${GITHUB_REPOSITORY:-michalwy/stamporama}
here=$(dirname "$0")

line=$(gh api "$R/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=$sha&per_page=100" \
  --jq '.workflow_runs | sort_by(.run_started_at) | last | if . then "\(.id) \(.status) \(.conclusion)" else "" end') ||
  fail "could not read main's runs for $sha"
read -r id status conclusion <<<"$line"

if [ -z "$id" ]; then
  echo "main has no CI run for $sha" >&2
else
  [ "$status" = completed ] || fail "main's run $id for $sha is still $status: release once it is done"
  case $conclusion in
    success)
      ran=0
      bash "$here/ran-every-suite.sh" "$id" || ran=$?
      case $ran in
        0)
          echo "main's run $id ran every suite on $sha" >&2
          echo "$id"
          exit 0
          ;;
        3) ;;
        *) exit 1 ;;
      esac
      ;;
    cancelled | skipped) echo "main's run $id for $sha was $conclusion" >&2 ;;
    *) fail "main's run $id for $sha is $conclusion" ;;
  esac
fi

tree=$(gh api "$R/git/commits/$sha" --jq .tree.sha) || fail "could not read the tree of $sha"
exec bash "$here/tested-tree.sh" "$tree"
