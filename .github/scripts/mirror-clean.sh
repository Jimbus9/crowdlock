#!/usr/bin/env bash
# Makes the copy of `main` that goes to Nostr (.github/workflows/mirror.yml).
#
# Seven commits from 17 and 18 November 2026 carry a personal email address.
# GitHub keeps them (its releases are immutable and point at them); a Nostr copy
# can't be taken back, so there they carry the no-reply address instead. Nothing
# else changes: same files, messages and dates. The IDs of the commits after
# them do change. The same input always gives the same IDs, so each new copy
# carries on from the last one.
#
# Changing this file's rules would change every ID after that, and the mirror
# would then refuse the update.
#
# usage: mirror-clean.sh <a clone, on main, that can be rewritten>
set -euo pipefail
cd "$1"

export NOREPLY="208629010+Jimbus9@users.noreply.github.com"
export FILTER_BRANCH_SQUELCH_WARNING=1
files_before="$(git rev-parse 'main^{tree}')"
count_before="$(git rev-list --count main)"

git filter-branch -f --env-filter '
case "$GIT_COMMIT" in
  cdf1f7e4a66a*|2ee252c0b4ba*|faf5b70f3a14*|d9b3d835a38c*|437afc0d49cb*|7935bbc3d1a3*|b7ad8055ae4f*)
    export GIT_AUTHOR_EMAIL="$NOREPLY" GIT_COMMITTER_EMAIL="$NOREPLY" ;;
esac' -- main > /dev/null

if [ "$(git rev-parse 'main^{tree}')" != "$files_before" ] || [ "$(git rev-list --count main)" != "$count_before" ]; then
  echo "::error::The cleaned copy doesn't match main. Nothing was published."
  exit 1
fi

# Any other personal address stops here, before it is public for good. The
# address itself isn't printed: this log is public too.
bad="$(git log main --format='%h%x09%ae%n%h%x09%ce' | grep -viE '@users\.noreply\.github\.com$|	noreply@(github|anthropic)\.com$' | cut -f1 | sort -u || true)"
if [ -n "$bad" ]; then
  echo "::error::These commits carry an email address that isn't a no-reply one, so nothing was published (IDs are the cleaned copy's):" $bad
  exit 1
fi
echo "Cleaned copy: $count_before commits, newest $(git rev-parse --short main)."
