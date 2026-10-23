#!/usr/bin/env bash
# Build a review package from the WORKING TREE (this plan forbids commits).
# Usage: worktree-package <repo> <out-file> [path ...]
# With no paths, includes every file changed under the given paths plus every
# untracked file in them. Tracked changes come from `git diff -U10`; untracked
# files are emitted as full-file diffs against /dev/null.
set -euo pipefail

repo="$1"; out="$2"; shift 2
paths=("$@")
if [ ${#paths[@]} -eq 0 ]; then paths=("."); fi

cd "$repo"

{
  echo "# Review package (working tree, no commits)"
  echo
  echo "## Tracked modifications"
  echo
  git diff -U10 -- "${paths[@]}" || true
  echo
  echo "## Untracked files (full contents)"
  echo
} > "$out"

while IFS= read -r -d '' file; do
  {
    echo "### NEW FILE: $file"
    echo
    git diff --no-index -U10 -- /dev/null "$file" || true
    echo
  } >> "$out"
done < <(git ls-files --others --exclude-standard -z -- "${paths[@]}")

echo "wrote $out"
