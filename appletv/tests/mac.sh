#!/bin/sh
# Pushes this branch with a Mac run, waits for it, and fetches what it saw into the folder given.
#   sh tests/mac.sh "commit message" folder
set -e
git add -A . ../.github
git commit -q -m "$1 [simulator]" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -q
sleep 8
id=$(gh run list --branch "$(git branch --show-current)" --limit 1 --json databaseId --jq '.[0].databaseId' 2>/dev/null)
echo "run $id"
gh run watch "$id" --interval 20 > /dev/null 2>&1 || true
gh run view "$id" --json jobs --jq '.jobs[]|select(.conclusion!="skipped")|"\(.name): \(.conclusion) \(.startedAt) -> \(.completedAt)", (.steps[]|select(.conclusion=="failure")|"  failed: \(.name)")' 2>/dev/null
rm -rf "$2"; mkdir -p "$2"
gh run download "$id" -n simulator -D "$2" 2>/dev/null || true
grep -hE "FOCUS|error:|Test Case.*(passed|failed)" "$2/remote.log" 2>/dev/null | cut -c1-240 || true
