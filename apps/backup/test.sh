#!/bin/sh
# Runs the backup and restore scripts against real Postgres, restic, an append-only rest-server,
# and S3 storage served by rclone, which stands in for the place chosen in the app.
# Usage: apps/backup/test.sh   Needs Docker. Removes everything it starts.
# RELIO_TEST_DIR names another folder for its files, when Docker cannot mount the one the code is in.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
# Beside the code, because Docker Desktop does not share the system's temporary folder.
tmp=$(mktemp -d "${RELIO_TEST_DIR:-$root}/backups.test.XXXXXX")
offsite=relio-test-offsite
cloud=relio-test-cloud
key_id=relio-test-key-id
secret=relio-test-secret-key-0001
app_key=an-app-key-of-enough-length-00000001
passed=0

write_env() {
  cat > "$tmp/env" <<ENV
POSTGRES_PASSWORD=test
APP_PASSWORD=unused
BACKUP_PASSWORD=${1:-a-test-password-of-enough-length-0001}
BACKUP_DIR=$tmp/backups
BACKUP_OFFSITE_REPOSITORY=${2:-}
ENCRYPTION_KEY=$app_key
${3:-}
ENV
}
stack() { p=$1; shift; docker compose --progress quiet -p "relio-test-$p" --env-file "$tmp/env" -f "$root/docker-compose.yml" "$@"; }
cleanup() {
  docker rm -fv "$offsite" "$cloud" >/dev/null 2>&1 || true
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
# The settings as the app writes them (s3Settings), encrypted as the app encrypts them (encryptText).
choose() {
  settings=$(printf '[offsite]\ntype = s3\nprovider = Other\nendpoint = http://%s:9000\nregion = us-east-1\naccess_key_id = %s\nsecret_access_key = %s\nno_check_bucket = true\n\n[relio]\ntype = alias\nremote = offsite:%s/relio\n' "${4:-$cloud}" "$key_id" "$2" "$3")
  stored=$(stack "$1" run --rm -T --no-deps -e SETTINGS="$settings" --entrypoint node restore --input-type=module -e "
    import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto'
    const salt = randomBytes(16), iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(hkdfSync('sha256', process.env.ENCRYPTION_KEY, salt, 'relio', 32)), iv)
    const text = Buffer.concat([cipher.update(process.env.SETTINGS), cipher.final()])
    process.stdout.write(Buffer.concat([salt, iv, cipher.getAuthTag(), text]).toString('base64'))")
  sql "$1" -c "delete from backup_destination; insert into backup_destination (provider, detail, encrypted_settings, test_requested_at) values ('s3', '$3', '$stored', now())"
}
send_test() { stack "$1" run --rm -T --no-deps backup offsite-test.sh; }
tested() { sql "$1" -c "select coalesce(test_problem, 'ok') from backup_destination where tested_at >= test_requested_at"; }
# What is in the cloud, seen with the storage's own keys rather than through Relio.
cloud() { tool a "RCLONE_CONFIG=/dev/null RCLONE_CONFIG_C_TYPE=s3 RCLONE_CONFIG_C_PROVIDER=Other RCLONE_CONFIG_C_ENDPOINT=http://$cloud:9000 RCLONE_CONFIG_C_ACCESS_KEY_ID=$key_id RCLONE_CONFIG_C_SECRET_ACCESS_KEY=$secret rclone $*"; }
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
case $(status a) in *'"ok":true,"offsite":"failed","offsiteProblem":"signIn","offsiteReason":"'*'"}') pass 'and the local copy still counts' ;; *) fail "status: $(status a)" ;; esac

# The place chosen in the app, which .env no longer names.
docker rm -fv "$offsite" >/dev/null
write_env
docker run -d --name "$cloud" --network relio-test-a_default --memory 128m --entrypoint rclone relio-backup:latest serve s3 --addr :9000 --auth-key "$key_id,$secret" /srv >/dev/null
tries=0
until cloud mkdir c:relio-copy >/dev/null 2>&1; do tries=$((tries + 1)); [ "$tries" -lt 20 ] || fail 'the stand-in storage did not start'; sleep 1; done

backup a >> "$tmp/log" 2>&1
case $(status a) in *'"ok":true,"offsite":"off"}') pass 'with nothing chosen there is no off-site copy' ;; *) fail "status: $(status a)" ;; esac

choose a "$secret" relio-copy
send_test a >> "$tmp/log" 2>&1
same 'a test file reaches the place chosen in the app' ok "$(tested a)"
same 'and is deleted again' '' "$(cloud lsf -R c:relio-copy)"
holds 'and a first copy is asked for at once' tool a 'test -e /state/run-now'
backup a >> "$tmp/log" 2>&1 || { cat "$tmp/log"; fail 'copy to the place chosen in the app'; }
case $(status a) in *'"ok":true,"offsite":"ok"}') pass 'the copy goes there' ;; *) fail "status: $(status a)" ;; esac
holds 'the newest off-site snapshot can be read without writing live data' tool a 'read-test.sh'
same 'the test leaves records alone' 'four one three' "$(names a)"
holds 'history records both copies and a successful read' tool a 'node -e "const h=require(\"/state/history.json\"); if(![\"local\",\"offsite\",\"read\"].every(k=>h.some(r=>r.kind===k && r.ok)))process.exit(1)"'
refused 'a wrong password cannot pass the read test' 'failed' tool a 'BACKUP_PASSWORD=wrong read-test.sh'
holds 'a failed read is recorded separately' tool a 'grep -q password /state/history.json'
case $(tool a 'cat /state/offsite.json') in '{"at":"20'*'Z","bytes":'[1-9]*'}') pass 'with its time and size recorded' ;; *) fail "offsite.json: $(tool a 'cat /state/offsite.json')" ;; esac
holds 'the request for a copy is used up' tool a 'test ! -e /state/run-now'
holds 'part of it was read back this week' tool a 'test "$(cat /state/offsite-checked)" = "$(date +%G-%V)"'
if cloud cat c:relio-copy/relio/data | grep -aq 'Private Name'; then fail 'it is encrypted there'; else pass 'it is encrypted there'; fi
here() { tool a "RESTIC_REPOSITORY=/backups RESTIC_PASSWORD=\$BACKUP_PASSWORD restic $*"; }
count() { "$1" snapshots --json | tr ',' '\n' | grep -c '"short_id"'; }
there() { tool a "export RCLONE_CONFIG=/run/offsite/t.conf RESTIC_PASSWORD=\$BACKUP_PASSWORD; . offsite-lib.sh; mkdir -p /run/offsite; offsite_settings \$RCLONE_CONFIG && restic -r rclone:relio: $*"; }
same 'it holds the same backups as the local copy' "$(count here)" "$(count there)"
# Every run copies a new backup there. Without pruning, the two runs below would leave two more there than here.
kept=$(count here)
add_document a five
backup a >> "$tmp/log" 2>&1
backup a >> "$tmp/log" 2>&1
same 'and is pruned by the same rule' "$(count here)" "$(count there)"
# One a day would have kept only the first and the newest of them all.
same 'backups made on the same day are all kept' "$((kept + 2))" "$(count here)"
# A long run of them is still trimmed: the last 10, the first ever, and one more when the run crosses the hour.
burst=$(tool a 'eval "$(grep "^keep=" /usr/local/bin/backup.sh)"; export RESTIC_REPOSITORY=/tmp/burst RESTIC_PASSWORD=x; restic init -q; mkdir /tmp/d
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14; do echo $i > /tmp/d/f; restic backup -q --host relio /tmp/d; done
  restic forget -q --host relio --group-by host $keep --prune; restic snapshots --json | tr "," "\n" | grep -c short_id')
case $burst in 1[0-2]) pass 'and a burst of them is trimmed to the newest' ;; *) fail "a burst of 14 left $burst" ;; esac

write_env '' "s3:http://$cloud:9000/relio-copy/relio" "AWS_ACCESS_KEY_ID=$key_id
AWS_SECRET_ACCESS_KEY=$secret"
docker network connect relio-test-b_default "$cloud"
restore b --force --offsite > "$tmp/log-b" 2>&1 || { cat "$tmp/log-b"; fail 'restore from the cloud copy alone'; }
same 'a new server restores from the cloud copy alone, with the keys in .env' 'five four three' "$(names b)"
same 'and every file is intact' 3 "$(files b)"
write_env
restore b --force --offsite > "$tmp/log-b" 2>&1 || { cat "$tmp/log-b"; fail 'restore from the place chosen in the app'; }
same 'afterwards it restores from the place chosen in the app' 'five four three' "$(names b)"
sql b -c 'delete from backup_destination'
refused 'with nowhere to read from, it says what to set' 'use --from google' restore b --force --offsite
refused 'an unknown place to sign in to is refused' Usage restore b --from icloud

# The service as it runs every day: it notices the request, sends the file, then makes the copy.
before=$(tool a 'cat /state/offsite.json')
choose a "$secret" relio-copy
stack a up -d --no-deps backup >/dev/null 2>&1
tries=0
until [ "$(tested a)" = ok ]; do tries=$((tries + 1)); [ "$tries" -lt 40 ] || fail 'the running service answers a request for a test file'; sleep 1; done
pass 'the running service answers a request for a test file'
tries=0
until [ "$(tool a 'cat /state/offsite.json')" != "$before" ]; do tries=$((tries + 1)); [ "$tries" -lt 60 ] || fail 'and then makes the copy that was asked for'; sleep 1; done
pass 'and then makes the copy that was asked for'
case $(tool a 'cat /state/offsite.json') in *'"bytes":'[1-9]*',"copies":'[1-9]*'}') pass 'and counts what is kept there' ;; *) fail "offsite.json: $(tool a 'cat /state/offsite.json')" ;; esac
same 'what is pruned from Google Drive is deleted for good, not moved to its trash' false "$(tool a '. offsite-lib.sh; printf %s "$RCLONE_DRIVE_USE_TRASH"')"
holds 'and this rclone knows that setting' tool a 'rclone help flags drive-use-trash | grep -q RCLONE_DRIVE_USE_TRASH || rclone help backend drive | grep -q RCLONE_DRIVE_USE_TRASH'
holds 'the web user can confirm the password over the shared socket without persisting it' stack a exec -T -u 1000:1000 backup node -e '
  const path = "/password"
  const authorization = require("crypto").createHmac("sha256", process.env.ENCRYPTION_KEY).update("control:" + path).digest("hex")
  require("http").request({ socketPath: "/state/control.sock", method: "POST", path, headers: { authorization } }, res => {
    let text = ""
    res.on("data", data => { text += data })
    res.on("end", () => { if (JSON.parse(text).password !== process.env.BACKUP_PASSWORD) process.exit(1) })
  }).end()'
stack a rm -sf backup >/dev/null 2>&1

choose a wrong-secret-key-000000001 relio-copy
send_test a >> "$tmp/log" 2>&1
same 'keys the storage turns away are a sign-in problem' signIn "$(tested a)"
same 'and what the storage said is kept for the app to show' t "$(sql a -c 'select test_reason is not null from backup_destination')"
refused 'and stop the copy at once, named in one line' 'backup: off-site: signIn: ' backup a
case $(status a) in *'"ok":true,"offsite":"failed","offsiteProblem":"signIn","offsiteReason":"'*'"}') pass 'while the local copy still counts' ;; *) fail "status: $(status a)" ;; esac
choose a "$secret" no-such-bucket
send_test a >> "$tmp/log" 2>&1
same 'a bucket that is not there is named as that' notFound "$(tested a)"
choose a "$secret" relio-copy relio-test-nowhere
send_test a >> "$tmp/log" 2>&1
same 'storage that cannot be reached is named as that' unreachable "$(tested a)"
sql a -c 'delete from backup_destination'
docker rm -fv "$cloud" >/dev/null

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

if grep -E "Private Name|a-test-password|$secret|$app_key" "$tmp/log" "$tmp/log-b"; then fail 'logs hold nothing private'; else pass 'logs hold nothing private'; fi
echo "$passed checks passed"
