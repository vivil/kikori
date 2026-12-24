#!/usr/bin/env bash
# Runs a command that downloads something. Stops it when it takes too long, and starts it again.
#
#   bash .github/scripts/retry-download.sh <command> [argument...]
#
# A mirror can keep a connection open and send almost nothing. The time limits of apt do not end that,
# because they only count silence, not slowness. One job waited 40 minutes for the fonts, until its own limit.
# Exits with 1 when every attempt failed, so the tests never run without what they need.
#
# For apt-get, run the whole script with sudo. Without root, it cannot stop a process that runs as root.
set -uo pipefail

# Seconds for each attempt. Nearly all downloads take less than 30 seconds. The later limits are longer,
# so that a slow day still gets through: apt-get goes on from the part of a file that it already has.
read -ra limits <<< "${RETRY_LIMITS:-120 180 300 600}"
mirrors="${APT_MIRRORS_FILE:-/etc/apt/apt-mirrors.txt}"

for i in "${!limits[@]}"; do
  if timeout --kill-after=10 "${limits[$i]}" "$@"; then
    exit 0
  else
    code=$?
  fi
  reason="exit code $code"
  if [ "$code" -eq 124 ] || [ "$code" -eq 137 ]; then reason="stopped after ${limits[$i]} seconds"; fi
  echo "::warning::Attempt $((i + 1)) of ${#limits[@]} failed ($reason): $*"

  if [ "$i" -lt $((${#limits[@]} - 1)) ] && [ "$(id -u)" -eq 0 ]; then
    # The runner image lists several Ubuntu mirrors, and apt-get leaves the first one only after an error.
    # Slowness is not an error, so take the first one off the list, as long as another one is left.
    if [ -f "$mirrors" ] && [ "$(grep -c 'priority:' "$mirrors")" -gt 1 ]; then
      sed -i '0,/priority:/{/priority:/d}' "$mirrors"
    fi
    # Finishes the setup of packages if the attempt was stopped in the middle of it.
    dpkg --configure -a || true
  fi
done

echo "::error::The download failed ${#limits[@]} times. Run this job again: $*"
exit 1
