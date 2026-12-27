#!/bin/sh
# Runs backup.sh daily at BACKUP_AT. A run missed while the server was off happens at the next
# start, and a failed one is tried again after an hour.
set -eu

case ${BACKUP_AT:-02:30} in
  [01][0-9]:[0-5][0-9] | 2[0-3]:[0-5][0-9]) at=${BACKUP_AT:-02:30} ;;
  *) echo 'backup: BACKUP_AT must be a time such as 02:30' >&2; exit 78 ;;
esac
case ${BACKUP_PASSWORD:-} in '' | change-me*) exec backup.sh ;; esac
status=/state/status.json

due() {
  [ -e "$status" ] || return 0
  [ ! -e /state/run-now ] || return 0
  now=$(date +%s)
  last=$(stat -c %Y "$status")
  if grep -qE '"ok":false|"offsite":"failed"' "$status"; then [ $((now - last)) -ge 3600 ]; return; fi
  slot=$(date -d "$(date +%Y-%m-%d) $at" +%s)
  [ "$now" -ge "$slot" ] || slot=$((slot - 86400))
  [ "$last" -lt "$slot" ]
}

# Answers "Send a test file" in the app within seconds, also while a backup runs.
while :; do
  offsite-test.sh || true
  sleep 5
done &
watcher=$!
control.mjs &
control=$!
trap 'kill "$watcher" "$control" 2> /dev/null; exit 0' INT TERM
echo "backup: daily at $at"
while :; do
  pause=15
  if due; then
    code=0
    backup.sh || code=$?
    # 3: nothing to back up yet.
    [ "$code" != 3 ] || pause=900
  fi
  sleep "$pause" &
  wait $!
done
