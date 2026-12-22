#!/usr/bin/env bash
# Copy every file of a GitHub release to the R2 download bucket (docs/12-dev-setup.md#r2-mirror).
#
# Usage: r2-mirror.sh <tag> files|latest|all
#   files   every file of the release to s3://$R2_BUCKET/releases/<tag>/<file>, the layout downloads.json expects
#   latest  the release's latest.json to the bucket root, where the updater reads it, and its NSIS setup
#           to latest/windows-x64-setup.exe, the website's download link. Run it only after `files`,
#           so the updater never sees a version whose installers are not there yet.
#   all     both, in that order
#
# Needs R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, GH_TOKEN and
# GITHUB_REPOSITORY. Uses the AWS CLI that GitHub's runners ship with (R2 speaks the S3 API).
set -euo pipefail

usage="usage: r2-mirror.sh <tag> files|latest|all"
tag="${1:?$usage}"
what="${2:?$usage}"
case "$what" in files | latest | all) ;; *)
  echo "$usage" >&2
  exit 2
  ;;
esac
: "${R2_ACCOUNT_ID:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}" "${R2_BUCKET:?}" "${GITHUB_REPOSITORY:?}"

export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION=auto
# Newer AWS CLIs add checksum headers by default; Cloudflare recommends only when required.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
endpoint="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
if [ "$what" = latest ]; then
  gh release download "$tag" --repo "$GITHUB_REPOSITORY" --dir "$dir" --pattern latest.json --pattern '*_x64-setup.exe'
else
  gh release download "$tag" --repo "$GITHUB_REPOSITORY" --dir "$dir"
fi
if [ -z "$(ls -A "$dir")" ]; then
  echo "::error::release $tag has no files"
  exit 1
fi

# A tag's files never change once published, so browsers and Cloudflare may keep them forever.
[ "$what" = latest ] || aws s3 cp "$dir" "s3://$R2_BUCKET/releases/$tag/" --recursive --endpoint-url "$endpoint" \
  --cache-control "public, max-age=31536000, immutable" --no-progress

if [ "$what" != files ]; then
  if [ ! -f "$dir/latest.json" ]; then
    echo "::error::release $tag has no latest.json"
    exit 1
  fi
  # Checked on every start: must never be cached long.
  aws s3 cp "$dir/latest.json" "s3://$R2_BUCKET/latest.json" --endpoint-url "$endpoint" \
    --content-type application/json --cache-control "no-cache" --no-progress
  # A fixed address for the website's download button. Short cache: it changes with every release.
  setup="$(find "$dir" -maxdepth 1 -name '*_x64-setup.exe' | head -n 1)"
  if [ -n "$setup" ]; then
    aws s3 cp "$setup" "s3://$R2_BUCKET/latest/windows-x64-setup.exe" --endpoint-url "$endpoint" \
      --content-disposition "attachment; filename=\"$(basename "$setup")\"" --cache-control "public, max-age=300" --no-progress
  fi
fi

echo "copied $what of $tag to R2 bucket $R2_BUCKET"
