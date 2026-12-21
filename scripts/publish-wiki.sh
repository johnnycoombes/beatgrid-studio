#!/usr/bin/env bash
# Publish docs/wiki/*.md to the GitHub Wiki:
#   https://github.com/johnnycoombes/beatgrid-studio/wiki
# Prerequisite: Click "Create the first page" -> "Save page" once at:
#   https://github.com/johnnycoombes/beatgrid-studio/wiki/_new

set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WIKI_SRC="${ROOT}/docs/wiki"
WIKI_URL="https://github.com/johnnycoombes/beatgrid-studio.wiki.git"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

echo "==> Cloning GitHub Wiki repository..."
git clone "${WIKI_URL}" "${TMP_DIR}"

echo "==> Syncing Markdown pages from docs/wiki..."
cp "${WIKI_SRC}"/*.md "${TMP_DIR}/"

cd "${TMP_DIR}"
git add -A
if git diff --cached --quiet; then
  echo "==> Wiki is already up to date."
else
  git commit -m "Publish Beatgrid Studio Wiki pages"
  git push origin HEAD
  echo "==> Wiki published to https://github.com/johnnycoombes/beatgrid-studio/wiki"
fi
