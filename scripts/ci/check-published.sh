#!/usr/bin/env bash
#
# Does a published name hold exactly the images that were started? (#3611)
#
#   scripts/ci/check-published.sh <image:tag> <image@sha256:digest>...
#
# A build is pushed by its digest and may be an index of its own, the image and its provenance; the
# published name is one index over all of them. So what is compared is the digest of every image and
# provenance record in it: all that was started has to be there, and nothing else.
set -euo pipefail

[ $# -ge 2 ] || { echo "usage: $0 <image:tag> <image@sha256:digest>..." >&2; exit 2; }
published=$1
shift

# What a reference holds, one digest a line: an index's entries, or a single image itself.
holds() {
  local raw
  raw=$(docker buildx imagetools inspect --raw "$1") || return 1
  if jq -e 'has("manifests")' >/dev/null <<<"$raw"; then
    jq -r '.manifests[].digest' <<<"$raw"
  else
    echo "${1##*@}"
  fi
}

started=
for reference in "$@"; do
  [[ "$reference" =~ @sha256:[0-9a-f]{64}$ ]] || { echo "$reference does not name a digest" >&2; exit 2; }
  digests=$(holds "$reference")
  started+=$digests$'\n'
done
started=$(sort -u <<<"${started%$'\n'}")
found=$(holds "$published" | sort -u)

if [ "$found" != "$started" ]; then
  echo "::error::$published does not hold exactly what was started" >&2
  diff <(echo "$started") <(echo "$found") >&2 || true
  exit 1
fi
echo "$published holds what was started:"
echo "$found"
