#!/bin/sh
# Read every byte of the latest off-site snapshot as a stream. No extraction, database import or pruning.
set -eu
umask 077
. offsite-lib.sh
exec 9> /state/lock
flock -n 9 || exit 75
start=$(date +%s)
said=$(mktemp)
problem=other
connected=env
finish_read() {
  history.mjs read "$start" "$problem" '' "$connected"
  rm -f "$said" "$offsite_dir/read.conf"
  if [ -n "$problem" ]; then echo 'backup: restore test failed' >&2; fi
}
trap finish_read EXIT
export RESTIC_PASSWORD="${BACKUP_PASSWORD:?}"
if [ -n "${BACKUP_OFFSITE_REPOSITORY:-}" ]; then
  export RESTIC_REPOSITORY="$BACKUP_OFFSITE_REPOSITORY"
else
  export RCLONE_CONFIG="$offsite_dir/read.conf" RESTIC_REPOSITORY="$offsite_repository"
  offsite_settings "$RCLONE_CONFIG"
  connected=$offsite_connected
fi
code=0
restic dump --host relio latest / > /dev/null 2> "$said" || code=$?
if [ "$code" = 0 ]; then problem=
elif [ "$code" = 12 ]; then problem=password; exit 1
else problem=$(offsite_problem "$said"); exit 1
fi
