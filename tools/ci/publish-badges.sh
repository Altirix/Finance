#!/usr/bin/env bash
# Puts the badge files of a folder on the badges branch, which holds nothing else. Makes the
# branch, with no history, the first time. Run by the badges job of .github/workflows/ci.yml.
# Usage: tools/ci/publish-badges.sh <folder of badge files>
# Needs GH_TOKEN (contents: write) and GITHUB_REPOSITORY.
set -euo pipefail

src=$(cd "$1" && pwd)
branch=badges

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -C "$work" init -q
# gh hands GH_TOKEN to git: the token is never written into an address or a git config file.
gh auth setup-git
git -C "$work" remote add origin "https://github.com/${GITHUB_REPOSITORY}.git"
git -C "$work" config user.name 'github-actions[bot]'
git -C "$work" config user.email '41898282+github-actions[bot]@users.noreply.github.com'

# Asked first, so a failed fetch stops here and is not taken for a missing branch.
if [ -n "$(git -C "$work" ls-remote --heads origin "$branch")" ]; then
  git -C "$work" fetch -q --depth 1 origin "$branch"
  git -C "$work" checkout -q -B "$branch" FETCH_HEAD
else
  git -C "$work" checkout -q --orphan "$branch"
fi
cp "$src"/*.json "$work"/
git -C "$work" add -- '*.json'
if git -C "$work" diff --cached --quiet; then
  echo 'The badges have not changed.'
  exit 0
fi
git -C "$work" commit -q -m "Badges of ${GITHUB_SHA:-HEAD}"
git -C "$work" push -q origin "HEAD:$branch"
echo "Published to the $branch branch."
