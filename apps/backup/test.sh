#!/bin/sh
# Runs the backup and restore scripts against real Postgres, restic and an append-only rest-server.
# Usage: apps/backup/test.sh   Needs Docker. Removes everything it starts.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
# Beside the code, because Docker Desktop does not share the system's temporary folder.
tmp=$(mktemp -d "$root/backups.test.XXXXXX")
offsite=relio-test-offsite
passed=0

write_env() {
  cat > "$tmp/env" <<ENV
POSTGRES_PASSWORD=test
APP_PASSWORD=unused
BACKUP_PASSWORD=${1:-a-test-password-of-enough-length-0001}
BACKUP_DIR=$tmp/backups
BACKUP_OFFSITE_REPOSITORY=${2:-}
ENV
}
stack() { p=$1; shift; docker compose --progress quiet -p "relio-test-$p" --env-file "$tmp/env" -f "$root/docker-compose.yml" "$@"; }
cleanup() {
  docker rm -fv "$offsite" >/dev/null 2>&1 || true
  for p in a b; do stack "$p" --profile restore down -v --remove-orphans >/dev/null 2>&1 || true; done
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

pass() { passed=$((passed + 1)); echo "ok   $1"; }
fail() { echo "FAIL $1"; exit 1; }
same() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1: expected '$2', got '$3'"; fi; }
# The command must fail, and say why.
refused() {
  name=$1; why=$2; shift 2
  if "$@" > "$tmp/out" 2>&1 || ! grep -q -- "$why" "$tmp/out"; then cat "$tmp/out"; fail "$name"; fi
  pass "$name"
}
holds() { name=$1; shift; if "$@"; then pass "$name"; else fail "$name"; fi; }

sql() { p=$1; shift; stack "$p" exec -T postgres psql -U relio -d relio -qAt -v ON_ERROR_STOP=1 "$@"; }
tool() { p=$1; shift; stack "$p" run --rm -T --no-deps --entrypoint sh restore -c "$*"; }
backup() { p=$1; shift; stack "$p" run --rm -T --no-deps backup backup.sh "$@"; }
restore() { p=$1; shift; stack "$p" run --rm -T restore "$@"; }
start() {
  stack "$1" up -d --wait postgres >/dev/null 2>&1
  cat "$root"/apps/web/db/migrations/*.sql | sql "$1"
}
person=00000000-0000-4000-8000-000000000001
# Stands in for an encrypted document: a file named after a hash, and its row.
add_document() {
  hash=$(printf %s "$2" | shasum -a 256 | cut -d' ' -f1)
  tool "$1" "printf %s '$2' > /documents/$hash && chown 1000:1000 /documents/$hash && chmod 600 /documents/$hash"
  sql "$1" -c "insert into documents (person_id, year, sha256, mime, size_bytes, file_name) values ('$person', 2026, '$hash', 'image/png', 1, '$2')
    on conflict do nothing; delete from deletion_log where sha256 = '$hash'"
}
purge_document() {
  hash=$(printf %s "$2" | shasum -a 256 | cut -d' ' -f1)
  sql "$1" -c "insert into deletion_log (sha256) values ('$hash'); delete from documents where sha256 = '$hash'"
  tool "$1" "rm /documents/$hash"
}
names() { sql "$1" -c "select string_agg(file_name, ' ' order by file_name) from documents"; }
files() { tool "$1" 'cd /documents && for f in *; do [ "$(sha256sum < "$f" | cut -d" " -f1)" = "$f" ] || echo damaged; done; ls | wc -l' | tr -d ' '; }
status() { tool "$1" 'cat /state/status.json'; }
snapshot() { tool "$1" 'RESTIC_REPOSITORY=/backups RESTIC_PASSWORD=$BACKUP_PASSWORD restic snapshots --json' | tr ',' '\n' | sed -n 's/.*"short_id":"\([^"]*\)".*/\1/p' | sed -n "${2}p"; }

write_env
docker compose --env-file "$tmp/env" -f "$root/docker-compose.yml" build -q backup
start a

backup a > "$tmp/out" 2>&1 || true
holds 'an empty database is not backed up' grep -q 'Nothing to back up' "$tmp/out"
holds 'and leaves no status' tool a 'test ! -e /state/status.json'

sql a -c "insert into people (id, name, role) values ('$person', 'Private Name', 'taxpayer')"
for d in one two three; do add_document a $d; done
backup a > "$tmp/log" 2>&1 || { cat "$tmp/log"; fail 'first backup'; }
case $(status a) in '{"finishedAt":"20'*'Z","ok":true,"offsite":"off"}') pass 'status after a good backup' ;; *) fail "status: $(status a)" ;; esac
holds 'the running marker is gone' tool a 'test ! -e /state/running'
first=$(snapshot a 1)

# Deleted after the first backup, and deleted then added again.
purge_document a two
purge_document a three
add_document a three
add_document a four
backup a >> "$tmp/log" 2>&1

start b
restore b > "$tmp/log-b" 2>&1 || { cat "$tmp/log-b"; fail 'restore the latest'; }
same 'the latest backup holds what was there' 'four one three' "$(names b)"
same 'and every file is intact' 3 "$(files b)"
same 'files belong to the web user' '1000:1000 700' "$(tool b "stat -c '%u:%g %a' /documents")"

refused 'a database with data is not overwritten' 'already holds data' restore b
same 'and is left as it was' 'four one three' "$(names b)"

restore b --force --snapshot "$first" > "$tmp/log-b" 2>&1 || { cat "$tmp/log-b"; fail 'restore the first'; }
same 'an older backup does not bring back a deleted document' 'one three' "$(names b)"
same 'and its deletion is remembered' 1 "$(sql b -c 'select count(*) from deletion_log')"
holds 'nor its file' tool b "test ! -e /documents/$(printf two | shasum -a 256 | cut -d' ' -f1)"

# Known only to the database being replaced.
purge_document b one
restore b --force > "$tmp/log-b" 2>&1
same 'a deletion since the last backup is kept too' 'four three' "$(names b)"

stack b exec -T postgres psql -U relio -d relio -c 'select pg_sleep(60)' >/dev/null 2>&1 &
sleeper=$!
sleep 3
refused 'a database in use is not replaced' 'app is running' restore b --force
sql b -c "select from (select pg_terminate_backend(pid) from pg_stat_activity where query like '%pg_sleep%' and pid <> pg_backend_pid()) t" >/dev/null
wait "$sleeper" || true
refused 'an unknown option is refused' Usage restore b --frce
refused 'a snapshot that does not exist is refused' 'no matching ID' restore b --force --snapshot 00000000
same 'and changes nothing' 'four three' "$(names b)"

docker run -d --name "$offsite" --network relio-test-a_default --memory 128m -e OPTIONS='--append-only --no-auth' restic/rest-server:0.14.0 >/dev/null
write_env '' "rest:http://$offsite:8000/relio"
backup a >> "$tmp/log" 2>&1 || { cat "$tmp/log"; fail 'off-site backup'; }
case $(status a) in *'"ok":true,"offsite":"ok"}') pass 'status after an off-site copy' ;; *) fail "status: $(status a)" ;; esac
docker network connect relio-test-b_default "$offsite"
restore b --force --offsite > "$tmp/log-b" 2>&1 || { cat "$tmp/log-b"; fail 'restore from off-site'; }
same 'the off-site copy restores' 'four three' "$(names b)"
refused 'the off-site copy cannot be deleted' 403 tool a 'RESTIC_REPOSITORY=$BACKUP_OFFSITE_REPOSITORY RESTIC_PASSWORD=$BACKUP_PASSWORD restic forget latest --prune'

docker rm -fv "$offsite" >/dev/null
docker run -d --name "$offsite" --network relio-test-a_default --memory 128m -e OPTIONS=--append-only restic/rest-server:0.14.0 >/dev/null
refused 'an off-site target that turns the sign-in away is an error' 'cannot be opened' backup a
case $(status a) in *'"ok":true,"offsite":"failed"}') pass 'and the local copy still counts' ;; *) fail "status: $(status a)" ;; esac

write_env
mv "$tmp/backups" "$tmp/unplugged"
refused 'a missing backup folder is an error, not a fresh start' 'Reconnect the disk' backup a
case $(status a) in *'"ok":false,"offsite":"off"}') pass 'and is reported' ;; *) fail "status: $(status a)" ;; esac
backup a --new >> "$tmp/log" 2>&1 || { cat "$tmp/log"; fail 'a new folder can be started on purpose'; }
pass 'a new folder can be started on purpose'

stack a stop postgres >/dev/null 2>&1
refused 'a database that is down is an error' 'could not translate\|refused' backup a
case $(status a) in *'"ok":false,"offsite":"off"}') pass 'and is reported' ;; *) fail "status: $(status a)" ;; esac

write_env change-me-run-openssl-rand-hex-32
refused 'the example password is refused' 'set BACKUP_PASSWORD' stack a run --rm -T --no-deps backup

if grep -E 'Private Name|a-test-password' "$tmp/log" "$tmp/log-b"; then fail 'logs hold nothing private'; else pass 'logs hold nothing private'; fi
echo "$passed checks passed"
