#!/bin/sh
# One backup: the database first, then the files, so every document in the dump has its file.
# Usage: backup.sh [--new]   --new starts a fresh backup folder after an earlier one was lost.
set -eu
set -o pipefail
umask 077

state=/state
work=/work
new=false
case ${1:-} in
  '') ;;
  --new) new=true ;;
  *) echo "backup: unknown option $1" >&2; exit 64 ;;
esac

started=$(date +%s)
connected=env
local_problem=other
before=
snapshot_count() {
  restic snapshots --quiet --no-lock --host relio --json 2> /dev/null | grep -o '"short_id"' | wc -l | tr -d ' '
}
ok=false
offsite=off
problem=
reason=
said=
[ -z "${BACKUP_OFFSITE_REPOSITORY:-}" ] || offsite=failed
# What is kept, here and in the place chosen in the app. The last 10 backups however close together, and one an hour for
# the two days before the newest, so a backup made before a change is not replaced by the next one that day. Older than
# that: one a day for 14 days, one a week for 8 weeks, one a month for 12 months. Unchanged data is stored once, so the
# extra backups of a day cost only what changed between them.
keep='--keep-last 10 --keep-within-hourly 48h --keep-daily 14 --keep-weekly 8 --keep-monthly 12'
# shellcheck source=apps/backup/offsite-lib.sh
. offsite-lib.sh

finish() {
  if [ "$ok" = false ]; then
    history.mjs local "$started" "$local_problem" '' '' || true
  elif [ "$offsite" != off ]; then
    if [ "$offsite" = failed ]; then problem=${problem:-other}; fi
    history.mjs offsite "$started" "$problem" "$before" "$connected" || true
  fi
  rm -rf "$state/running" "$work" "$offsite_dir/backup.conf" ${said:+"$said"}
  printf '{"finishedAt":"%s","ok":%s,"offsite":"%s"%s%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$ok" "$offsite" "${problem:+,\"offsiteProblem\":\"$problem\"}" "${reason:+,\"offsiteReason\":\"$reason\"}" > "$state/status.tmp"
  chmod 644 "$state/status.tmp"
  mv "$state/status.tmp" "$state/status.json"
}

exec 9> "$state/lock"
flock -n 9 || { echo 'backup: another backup or a restore is running' >&2; exit 75; }

case ${BACKUP_PASSWORD:-} in
  '' | change-me*) local_problem=password; finish; echo 'backup: set BACKUP_PASSWORD in .env. Make one with: openssl rand -hex 32' >&2; exit 78 ;;
esac
export RESTIC_PASSWORD="$BACKUP_PASSWORD" RESTIC_REPOSITORY=/backups

trap finish EXIT
trap 'exit 1' INT TERM
# Left by a test file that asked for a copy at once. This run is that copy.
rm -f "$state/run-now"

people=$(psql -qAtX -c 'select exists (select from people)')
if [ "$people" = f ]; then
  # An empty backup would become the latest one, which is what a restore reads.
  trap - EXIT
  echo 'backup: Nothing to back up yet'
  exit 3
fi

if ! restic cat config --quiet > /dev/null 2>&1; then
  if [ -e /backups/config ]; then
    local_problem=password
    echo 'backup: the backup folder cannot be opened. Check BACKUP_PASSWORD.' >&2
    exit 1
  fi
  if [ -e "$state/repository-created" ] && [ "$new" = false ]; then
    local_problem=missing
    echo 'backup: earlier backups are missing from BACKUP_DIR. Reconnect the disk, or run backup.sh --new to start again.' >&2
    exit 1
  fi
  restic init --quiet
fi
: > "$state/repository-created"
# Left by a backup that was cut off. Locks still in use are kept.
restic unlock --quiet

# While this exists the app deletes no files.
: > "$state/running"
chmod 644 "$state/running"
mkdir -p "$work"
local_problem=local
pg_dump --format=custom --compress=0 --no-owner --no-privileges --file="$work/relio.dump"
psql -qX -v ON_ERROR_STOP=1 -c "\copy (select sha256, deleted_at from deletion_log) to '$work/deletions.csv' csv"
restic backup --quiet --host relio --exclude '*.partial' "$work" /documents
rm -f "$state/running"

before=$(snapshot_count) || before=
# shellcheck disable=SC2086
restic forget --quiet --host relio --group-by host $keep --prune
# Reads a different part each day, and all of it within four weeks.
part=$(( $(date +%-d) % 28 + 1 ))
restic check --quiet --read-data-subset "$part/28"
ok=true
history.mjs local "$started" '' "$before" '' || true
before=
started=$(date +%s)
echo 'backup: local copy done'

# The copy away from this server. What .env names wins over what was chosen in the app.
chosen=false
if [ "$offsite" = off ]; then
  code=0
  offsite_settings "$offsite_dir/backup.conf" || code=$?
  [ "$code" != 1 ] || exit 0
  offsite=failed
  if [ "$code" != 0 ]; then problem=other; echo 'backup: the place chosen in the app cannot be read. Check that ENCRYPTION_KEY is the one the app uses.' >&2; exit 1; fi
  connected=$offsite_connected
  chosen=true
  export RCLONE_CONFIG="$offsite_dir/backup.conf"
  BACKUP_OFFSITE_REPOSITORY=$offsite_repository
fi
export RESTIC_REPOSITORY="$BACKUP_OFFSITE_REPOSITORY" RESTIC_FROM_REPOSITORY=/backups RESTIC_FROM_PASSWORD="$BACKUP_PASSWORD"
said=$(mktemp)

copy() {
  if [ "$chosen" = true ]; then
    # Asked first and briefly, because restic keeps trying a sign-in that was turned away, and hides why.
    code=0
    timeout 60 rclone --retries 1 --low-level-retries 2 --contimeout 15s --timeout 30s lsf --max-depth 1 relio: > /dev/null 2> "$said" || code=$?
    # 3 means the folder is not there yet.
    [ "$code" = 0 ] || [ "$code" = 3 ] || return 1
  fi
  code=0
  # restic alone keeps trying an unreachable target for 15 minutes.
  timeout 120 restic cat config --quiet > /dev/null 2> "$said" || code=$?
  # 10 means there is no repository yet. Anything else is a real problem.
  if [ "$code" = 10 ]; then restic init --quiet --copy-chunker-params 2> "$said" || return 1
  elif [ "$code" != 0 ]; then echo 'backup: the off-site target cannot be opened' >&2; return 1
  fi
  restic copy --quiet --host relio 2> "$said"
}
# A place that cannot be reached is tried three times. A sign-in, a full disk or a switched-off API will not mend itself.
try=1
until copy; do
  problem=$(offsite_problem "$said")
  offsite_said "$problem" "$said"
  case $problem in unreachable | other) [ "$try" -lt 3 ] || exit 1 ;; *) exit 1 ;; esac
  try=$((try + 1))
  sleep 20
done
problem=
reason=

if [ "$chosen" = true ]; then
  # A target in .env is left alone, so that it can refuse deletion. This one is kept to the same rule as the local copy.
  before=$(snapshot_count) || before=
  # shellcheck disable=SC2086
  restic forget --quiet --host relio --group-by host $keep --prune 2> "$said" || { problem=$(offsite_problem "$said"); offsite_said "$problem" "$said"; exit 1; }
  # Once a week a different thirteenth is read back, so all of it within a quarter.
  week=$(date +%G-%V)
  if [ "$(cat "$state/offsite-checked" 2> /dev/null)" != "$week" ]; then
    if ! restic check --quiet --read-data-subset "$(( $(date +%-V) % 13 + 1 ))/13" 2> "$said"; then
      problem=$(offsite_problem "$said")
      [ "$problem" != other ] || problem=damaged
      offsite_said "$problem" "$said"
      exit 1
    fi
    echo "$week" > "$state/offsite-checked"
  fi
fi

bytes=$(restic stats --quiet --no-lock --mode raw-data --json 2> /dev/null | sed -n 's/.*"total_size":\([0-9]*\).*/\1/p') || bytes=
# How many backups are kept there, for the app to show beside the size.
copies=$(restic snapshots --quiet --no-lock --host relio --json 2> /dev/null | grep -o '"short_id"' | wc -l | tr -d ' ') || copies=
printf '{"at":"%s","bytes":%s,"copies":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${bytes:-null}" "${copies:-null}" > "$state/offsite.tmp"
chmod 644 "$state/offsite.tmp"
mv "$state/offsite.tmp" "$state/offsite.json"
offsite=ok
echo 'backup: off-site copy done'
