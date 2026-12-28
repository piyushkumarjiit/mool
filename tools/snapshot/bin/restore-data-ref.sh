#!/usr/bin/env bash
set -euo pipefail

DATA_REF="${DATA_REF:-}"
if [ -z "$DATA_REF" ]; then
  exit 0
fi

if [ "${GITHUB_REF:-}" != "refs/heads/main" ]; then
  echo "error: data_ref is only allowed on refs/heads/main (got '${GITHUB_REF:-}')" >&2
  exit 1
fi

if [[ ! "$DATA_REF" =~ ^data-v[1-9][0-9]*$ ]]; then
  echo "error: invalid data_ref '${DATA_REF}'; expected ^data-v[1-9][0-9]*$" >&2
  exit 1
fi

if [ -z "${DATA_REF_NOTES+x}" ]; then
  echo "error: DATA_REF_NOTES must be set when DATA_REF is non-empty" >&2
  exit 1
fi

if [[ "$DATA_REF_NOTES" =~ Restored\ data/entries\ from\ ([^[:space:]]+) ]]; then
  orig_tag="${BASH_REMATCH[1]%.}"
  echo "error: ${DATA_REF} was itself a restore from ${orig_tag}; use ${orig_tag} instead" >&2
  exit 1
fi

if ! git merge-base --is-ancestor "refs/tags/${DATA_REF}" HEAD 2>/dev/null; then
  echo "error: refs/tags/${DATA_REF} is not an ancestor of HEAD" >&2
  exit 1
fi

git restore --source="refs/tags/${DATA_REF}" --worktree -- data/entries
