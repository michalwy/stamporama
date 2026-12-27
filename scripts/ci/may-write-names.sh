#!/usr/bin/env bash
#
# May this release run still write the names of its version?
# (#3693, docs/agents/release-versioning.md)
#
#   scripts/ci/may-write-names.sh <X.Y.Z> <full 40-character commit>
#
#   exits 0   yes: the version has no tag, or its tag is on this commit, and nothing newer is published
#   exits 1   no, and it says why; or GitHub did not answer, which is never a yes
#
# GitHub lets the failed jobs of a run be started again for 30 days, and `Gate`, being green, does not run
# again with them. In that time the same number may have been released from another commit, or a newer
# version may be out. So every job of `release.yml` that writes a name asks here first.
#
# "Newer" is read from the list of Releases and not from the "latest" mark: that mark is one of the names
# this protects. A tag without a Release is not newer: it is a number that was lost.
#
# Needs GH_TOKEN (`contents: read`); GITHUB_REPOSITORY as GitHub sets it.
set -euo pipefail

fail() {
  echo "::error::$*" >&2
  exit 1
}

[ $# -eq 2 ] && [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$2" =~ ^[0-9a-f]{40}$ ]] ||
  { echo "usage: $0 <X.Y.Z> <full 40-character commit>" >&2; exit 2; }
version=$1
sha=$2
R=repos/${GITHUB_REPOSITORY:-michalwy/stamporama}

# Only a 404 means that there is no such tag.
if said=$(gh api "$R/git/ref/tags/v$version" --jq .ref 2>&1); then
  tagged=$(gh api "$R/commits/v$version" --jq .sha) || fail "could not read which commit v$version is on"
  [ "$tagged" = "$sha" ] ||
    fail "v$version was released from another commit, $tagged, not from this run's $sha. This job wrote nothing. Do not re-run this run again"
elif ! grep -q "HTTP 404" <<<"$said"; then
  fail "could not read whether v$version has a tag: $said"
fi

# The newest hundred. Drafts and prereleases are nobody's newest version.
published=$(gh api "$R/releases?per_page=100" --jq '.[] | select((.draft or .prerelease) | not) | .tag_name') ||
  fail "could not read the published Releases"
newest=$({ grep -Ex 'v[0-9]+\.[0-9]+\.[0-9]+' <<<"$published" || true; echo "v$version"; } | sort -V | tail -n1)
[ "$newest" = "v$version" ] ||
  fail "$newest is published, so v$version no longer gets its names: they would lead people back to an older version. This job wrote nothing. Release the next version instead"

echo "v$version may have its names: its number is this commit's, and nothing newer is published."
