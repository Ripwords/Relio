#!/bin/sh
# When the app asked for it, sends a small file to the place chosen there and deletes it again,
# then records how that went. After a good one, a copy that is missing or failed is made at once.
set -eu
umask 077
# shellcheck source=apps/backup/offsite-lib.sh
. offsite-lib.sh

state=/state
# Quiet while the database is down or not yet set up.
asked=$(psql -qAtX -F ' ' -c "select test_requested_at, extract(epoch from connected_at)::bigint from backup_destination
  where test_requested_at is not null and (tested_at is null or tested_at < test_requested_at)" 2> /dev/null) || exit 0
[ -n "$asked" ] || exit 0
connected=${asked##* }
requested=${asked% *}

settings=$offsite_dir/test.conf
said=$(mktemp)
trap 'rm -f "$settings" "$said"' EXIT
problem=
reason=
name=relio-test-$(date +%s).txt
send() {
  date | timeout 90 rclone --config "$settings" --retries 1 --low-level-retries 2 --contimeout 15s --timeout 30s rcat "relio:$name" &&
    timeout 60 rclone --config "$settings" --retries 1 --low-level-retries 2 --contimeout 15s --timeout 30s deletefile "relio:$name"
}
if ! offsite_settings "$settings"; then problem=other
elif ! send 2> "$said"; then
  problem=$(offsite_problem "$said")
  offsite_said "$problem" "$said"
fi
echo "backup: off-site test ${problem:-ok}"

# Not recorded when the destination was changed meanwhile: the answer would be about the old one.
psql -qX -v ON_ERROR_STOP=1 -c "update backup_destination set tested_at = now(), test_problem = nullif('$problem', ''), test_reason = nullif('$reason', '') where test_requested_at = '$requested'" > /dev/null
[ -z "$problem" ] || exit 0
arrived=0
[ ! -e "$state/offsite.json" ] || arrived=$(stat -c %Y "$state/offsite.json")
if [ "$arrived" -lt "$connected" ] || grep -q '"offsite":"failed"' "$state/status.json" 2> /dev/null; then : > "$state/run-now"; fi
