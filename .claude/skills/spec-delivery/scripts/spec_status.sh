#!/usr/bin/env bash
# Preflight for spec-delivery: where is the spec, what are its ACs, and which PRs/branches already touch it.
# Usage: spec_status.sh <spec-id> [specs-dir]     e.g. spec_status.sh 0001        (run from the repo root)
# Needs: git with an `origin` remote; gh (optional, for PRs).
set -uo pipefail
export MISE_QUIET=1  # hide version-manager banners around gh

id="${1:?usage: spec_status.sh <spec-id> [specs-dir]}"
dir="${2:-docs/specs}"
num=$((10#${id//[!0-9]/}))      # 0001 -> 1
pad=$(printf '%04d' "$num")      # 1 -> 0001
tag="SPEC-$pad"

git fetch -q origin 2>/dev/null || echo "warn: git fetch failed; using cached refs"
base=$(git symbolic-ref -q --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)

echo "== $tag"
file=$(git ls-tree -r --name-only "$base" -- "$dir" 2>/dev/null | grep -E "/${pad}-[^/]*\.md$" | head -1)
src="$base"
if [ -n "$file" ]; then
  echo "spec: $file on $base"
else
  echo "spec: NOT on $base"
  # Look in the heads of open PRs.
  if command -v gh >/dev/null; then
    while read -r n head; do
      [ -z "$n" ] && continue
      git fetch -q origin "$head" 2>/dev/null
      f=$(git ls-tree -r --name-only "origin/$head" -- "$dir" 2>/dev/null | grep -E "/${pad}-[^/]*\.md$" | head -1)
      if [ -n "$f" ]; then
        echo "spec: $f in open PR #$n (branch $head) -> dependency"
        [ -z "$file" ] && { file="$f"; src="origin/$head"; }  # read the ACs from the first one; compare the others by hand
      fi
    done < <(timeout 30 gh pr list --state open --limit 50 --json number,headRefName -q '.[] | "\(.number) \(.headRefName)"' 2>/dev/null)
  fi
  [ -z "$file" ] && echo "spec: not found in open PRs either"
fi

if [ -n "$file" ]; then
  echo
  echo "== acceptance criteria ($src:$file)"
  git show "$src:$file" | grep -nE 'AC-[0-9]+' | grep -E '^\S+:\s*([0-9]+\.|-|\|)?\s*\**AC-[0-9]+' | cut -c1-220
fi

echo
echo "== PRs that mention $tag"
if command -v gh >/dev/null; then
  timeout 30 gh pr list --state all --limit 30 --search "$tag" --json number,state,title,headRefName \
    -q '.[] | "#\(.number) \(.state) \(.headRefName) :: \(.title)"' 2>/dev/null || echo "(gh failed)"
  for n in $(timeout 30 gh pr list --state all --limit 30 --search "$tag" --json number -q '.[].number' 2>/dev/null); do
    rows=$(timeout 30 gh pr view "$n" --json body -q .body 2>/dev/null | grep -E '^\|\s*AC-[0-9]+' | cut -c1-200)
    [ -n "$rows" ] && { echo "-- AC table in #$n"; echo "$rows"; }
  done
else
  echo "(gh not installed)"
fi

echo
echo "== remote branches named for the spec"
git branch -r 2>/dev/null | grep -iE "spec-?0*${num}([^0-9]|$)" || echo "(none)"
