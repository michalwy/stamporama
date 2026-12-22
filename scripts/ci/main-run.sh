#!/usr/bin/env bash
#
# May a release trust what `main`'s own CI run found for this commit?
# (#3568, docs/agents/release-versioning.md)
#
#   scripts/ci/main-run.sh <full 40-character commit>
#
#   prints a run's id   that run is green and ran every suite, for exactly this commit
#   prints nothing      nobody checked the commit in full: there is no run, it was cancelled, or
#                       `Detect changes` skipped the suites. The release then runs them itself
#   exits 1             the run is red or still going, or GitHub did not answer: the release stops
#
# **Every suite means seen, not assumed.** A documentation change leaves `main` a green run in which
# nothing ran (#798), so the run's colour proves nothing: each suite's own job must be `success`,
# where `skipped` is not. A job renamed in ci.yml without being renamed here is not found, and the
# release then runs the suites itself: slower, never wrong. `tests/unit/main-run.test.ts` runs this
# script and holds the names to ci.yml.
#
# It waits for nothing: a release holds no runner while another run works (#3568).
#
# Needs GH_TOKEN (`actions: read`); GITHUB_REPOSITORY as GitHub sets it.
set -euo pipefail

fail() {
  echo "::error::$*" >&2
  exit 1
}

[ $# -eq 1 ] && [[ "$1" =~ ^[0-9a-f]{40}$ ]] || { echo "usage: $0 <full 40-character commit>" >&2; exit 2; }
sha=$1
R=repos/${GITHUB_REPOSITORY:-michalwy/stamporama}

# `Integration tests` is green only when every shard and the several copies are (ci.yml).
suites=("Static checks" "Unit tests" "Integration tests" "Extension checks")

line=$(gh api "$R/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=$sha&per_page=100" \
  --jq '.workflow_runs | sort_by(.run_started_at) | last | if . then "\(.id) \(.status) \(.conclusion)" else "" end') ||
  fail "could not read main's runs for $sha"
read -r id status conclusion <<<"$line"

if [ -z "$id" ]; then
  echo "main has no CI run for $sha" >&2
  exit 0
fi
[ "$status" = completed ] || fail "main's run $id for $sha is still $status: release once it is done"
case $conclusion in
  success) ;;
  cancelled | skipped)
    echo "main's run $id for $sha was $conclusion" >&2
    exit 0
    ;;
  *) fail "main's run $id for $sha is $conclusion" ;;
esac

passed=$(gh api --paginate "$R/actions/runs/$id/jobs?per_page=100" \
  --jq '.jobs[] | select(.conclusion == "success") | .name') ||
  fail "could not read the jobs of main's run $id"
for suite in "${suites[@]}"; do
  if ! grep -Fxq -- "$suite" <<<"$passed"; then
    echo "main's run $id is green, but did not run \"$suite\"" >&2
    exit 0
  fi
done

echo "main's run $id ran every suite on $sha" >&2
echo "$id"
