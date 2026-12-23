#!/usr/bin/env bash
#
# Did a run of ci.yml run every suite? (#3568, #3611, docs/agents/release-versioning.md)
#
#   scripts/ci/ran-every-suite.sh <run id>
#
#   exits 0   every suite's own job is `success`
#   exits 3   one was skipped, failed or is not there
#   exits 1   GitHub did not answer
#
# **Every suite means seen, not assumed.** A documentation change leaves a green run in which nothing
# ran (#798), and so does a merge whose tree a pull request tested, so the run's colour proves nothing:
# each suite's own job must be `success`, where `skipped` is not. A job renamed in ci.yml without
# being renamed here is not found, and the suites then run once more: slower, never wrong.
# `tests/unit/main-run.test.ts` holds the names to ci.yml.
#
# Needs GH_TOKEN (`actions: read`); GITHUB_REPOSITORY as GitHub sets it.
set -euo pipefail

[ $# -eq 1 ] && [[ "$1" =~ ^[0-9]+$ ]] || { echo "usage: $0 <run id>" >&2; exit 2; }
id=$1

# `Integration tests` is green only when every shard and the several copies are (ci.yml).
suites=("Static checks" "Unit tests" "Integration tests" "Extension checks")

passed=$(gh api --paginate "repos/${GITHUB_REPOSITORY:-michalwy/stamporama}/actions/runs/$id/jobs?per_page=100" \
  --jq '.jobs[] | select(.conclusion == "success") | .name') ||
  { echo "::error::could not read the jobs of run $id" >&2; exit 1; }
for suite in "${suites[@]}"; do
  if ! grep -Fxq -- "$suite" <<<"$passed"; then
    echo "run $id did not run \"$suite\"" >&2
    exit 3
  fi
done
