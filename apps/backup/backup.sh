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

ok=false
offsite=off
[ -z "${BACKUP_OFFSITE_REPOSITORY:-}" ] || offsite=failed

finish() {
  rm -rf "$state/running" "$work"
  printf '{"finishedAt":"%s","ok":%s,"offsite":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$ok" "$offsite" > "$state/status.tmp"
  chmod 644 "$state/status.tmp"
  mv "$state/status.tmp" "$state/status.json"
}

exec 9> "$state/lock"
flock -n 9 || { echo 'backup: another backup or a restore is running' >&2; exit 75; }

case ${BACKUP_PASSWORD:-} in
  '' | change-me*) finish; echo 'backup: set BACKUP_PASSWORD in .env. Make one with: openssl rand -hex 32' >&2; exit 78 ;;
esac
export RESTIC_PASSWORD="$BACKUP_PASSWORD" RESTIC_REPOSITORY=/backups

trap finish EXIT
trap 'exit 1' INT TERM

people=$(psql -qAtX -c 'select exists (select from people)')
if [ "$people" = f ]; then
  # An empty backup would become the latest one, which is what a restore reads.
  trap - EXIT
  echo 'backup: Nothing to back up yet'
  exit 3
fi

if ! restic cat config --quiet > /dev/null 2>&1; then
  if [ -e /backups/config ]; then
    echo 'backup: the backup folder cannot be opened. Check BACKUP_PASSWORD.' >&2
    exit 1
  fi
  if [ -e "$state/repository-created" ] && [ "$new" = false ]; then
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
pg_dump --format=custom --compress=0 --no-owner --no-privileges --file="$work/relio.dump"
psql -qX -v ON_ERROR_STOP=1 -c "\copy (select sha256, deleted_at from deletion_log) to '$work/deletions.csv' csv"
restic backup --quiet --host relio --exclude '*.partial' "$work" /documents
rm -f "$state/running"

restic forget --quiet --host relio --group-by host --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
# Reads a different part each day, and all of it within four weeks.
part=$(( $(date +%-d) % 28 + 1 ))
restic check --quiet --read-data-subset "$part/28"
ok=true
echo 'backup: local copy done'

[ "$offsite" != off ] || exit 0
export RESTIC_REPOSITORY="$BACKUP_OFFSITE_REPOSITORY" RESTIC_FROM_REPOSITORY=/backups RESTIC_FROM_PASSWORD="$BACKUP_PASSWORD"
code=0
# restic alone keeps trying an unreachable target for 15 minutes.
timeout 120 restic cat config --quiet > /dev/null || code=$?
# 10 means there is no repository yet. Anything else is a real problem.
if [ "$code" = 10 ]; then restic init --quiet --copy-chunker-params
elif [ "$code" != 0 ]; then echo 'backup: the off-site target cannot be opened' >&2; exit 1
fi
restic copy --quiet --host relio
offsite=ok
echo 'backup: off-site copy done'
