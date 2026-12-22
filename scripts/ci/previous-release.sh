#!/usr/bin/env bash
#
# The previous release's image, for the test of several copies (#3460): the one GitHub calls the
# latest release, pulled and named on stdout. On a tag's own run that is still the release before it,
# since a release is published after its checks.
#
# COPIES_PREVIOUS_IMAGE names another image, which is then taken as it is and not pulled.

set -euo pipefail

if [ -n "${COPIES_PREVIOUS_IMAGE:-}" ]; then
  echo "$COPIES_PREVIOUS_IMAGE"
  exit 0
fi

repository="michalwy/stamporama"
latest="$(curl -fsSIL --retry 5 --retry-all-errors -o /dev/null -w '%{url_effective}' "https://github.com/$repository/releases/latest")"
version="${latest##*/v}"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "previous-release: no version in $latest" >&2
  exit 1
fi

image="ghcr.io/$repository:$version"
for attempt in 1 2 3; do
  if docker pull --quiet "$image" >&2; then
    echo "$image"
    exit 0
  fi
  echo "previous-release: pulling $image failed (attempt $attempt of 3)" >&2
  sleep $((attempt * 5))
done
exit 1
