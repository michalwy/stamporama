#!/usr/bin/env bash
#
# Has a pull request's run tested exactly these files? (#3611)
#
#   scripts/ci/tested-tree.sh <full 40-character tree>
#
#   prints a run's id   a green run of ci.yml for a pull request ran every suite on this tree
#   prints nothing      there is none
#   exits 1             GitHub did not answer
#
# **The tree is the one the run had checked out**: the branch merged with `main` as it was at that
# moment, not the branch's head. GitHub does not keep it, so a pull request's run leaves it as the name
# of an artifact, `tested-tree-<tree>` (ci.yml, `Detect changes`). The artifact is made before the
# suites and proves nothing alone: the run has to be green and to have run every suite.
#
# **Only a pull request from a branch of this repository counts, never one from a fork**: a fork's run
# is somebody else's word. GitHub, not the artifact, says where the run came from.
#
# Needs GH_TOKEN (`actions: read`); GITHUB_REPOSITORY as GitHub sets it.
set -euo pipefail

[ $# -eq 1 ] && [[ "$1" =~ ^[0-9a-f]{40}$ ]] || { echo "usage: $0 <full 40-character tree>" >&2; exit 2; }
tree=$1
R=repos/${GITHUB_REPOSITORY:-michalwy/stamporama}

runs=$(gh api "$R/actions/artifacts?name=tested-tree-$tree&per_page=100" \
  --jq '[.artifacts[].workflow_run | select(.head_repository_id == .repository_id) | .id] | unique | reverse | .[]') ||
  { echo "::error::could not read who tested the tree $tree" >&2; exit 1; }

for id in $runs; do
  said=$(gh api "$R/actions/runs/$id" --jq '"\(.path) \(.event) \(.status) \(.conclusion)"') ||
    { echo "::error::could not read run $id" >&2; exit 1; }
  if [ "$said" != ".github/workflows/ci.yml pull_request completed success" ]; then
    echo "run $id had this tree, but is: $said" >&2
    continue
  fi
  status=0
  bash "$(dirname "$0")/ran-every-suite.sh" "$id" || status=$?
  case $status in
    0)
      echo "the pull request's run $id tested the tree $tree" >&2
      echo "$id"
      exit 0
      ;;
    3) ;;
    *) exit 1 ;;
  esac
done
echo "no pull request's run tested the tree $tree" >&2
