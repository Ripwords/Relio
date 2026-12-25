#!/bin/sh
# Restores the database and the documents, then deletes again what the owner deleted later.
set -eu
set -o pipefail
umask 077

usage() {
  cat <<'TEXT'
Usage: docker compose run --rm restore [options]
  --list          Show the backups and stop
  --snapshot ID   Restore this backup instead of the latest
  --offsite       Read from BACKUP_OFFSITE_REPOSITORY instead of BACKUP_DIR
  --force         Replace a database that already holds data
TEXT
}

snapshot=latest
repository=/backups
force=false
list=false
while [ $# -gt 0 ]; do
  case $1 in
    --list) list=true ;;
    --snapshot) snapshot=${2:?--snapshot needs an ID}; shift ;;
    --offsite) repository=${BACKUP_OFFSITE_REPOSITORY:?is not set in .env} ;;
    --force) force=true ;;
    --help) usage; exit 0 ;;
    *) usage >&2; exit 64 ;;
  esac
  shift
done
stop() { echo "restore: $1" >&2; exit 1; }

export RESTIC_REPOSITORY="$repository" RESTIC_PASSWORD="${BACKUP_PASSWORD:?is not set in .env}"
restic cat config --quiet > /dev/null || stop 'the backup cannot be opened. Check BACKUP_DIR or the off-site settings, and BACKUP_PASSWORD.'
if [ "$list" = true ]; then exec restic snapshots --host relio --compact; fi

work=/work
target=$PGDATABASE
staging=${target}_restoring
replaced=${target}_replaced
export PGOPTIONS='-c client_min_messages=warning'
admin() { PGDATABASE=postgres psql -qAtX -v ON_ERROR_STOP=1 "$@"; }
query() { psql -qAtX -v ON_ERROR_STOP=1 "$@"; }

exec 9> /state/lock
flock -n 9 || stop 'a backup is running. Try again when it has finished.'
trap 'rm -rf "$work"' EXIT
trap 'exit 1' INT TERM
mkdir -p "$work"

[ "$(admin -c "select count(*) from pg_stat_activity where datname = '$target'")" = 0 ] ||
  stop 'the app is running. Stop it first: docker compose stop web backup'

: > "$work/current.csv"
for table in $(query -c "select quote_ident(tablename) from pg_tables where schemaname = 'public'"); do
  [ "$(query -c "select exists (select from public.$table)")" = t ] || continue
  [ "$force" = true ] || stop 'this database already holds data. Nothing was changed. To replace it, add --force.'
  if [ "$table" = deletion_log ]; then
    query -c "\copy (select sha256, deleted_at from deletion_log) to '$work/current.csv' csv"
  fi
done

echo "restore: reading backup $snapshot"
restic dump --host relio "$snapshot" /work/relio.dump > "$work/relio.dump"
restic dump --host relio latest /work/deletions.csv > "$work/latest.csv"

# Built beside the current database, which stays untouched until everything has worked.
admin -c "drop database if exists $staging" -c "create database $staging template template0"
# Its errors can quote rows, so only the start of each is shown.
pg_restore --exit-on-error --no-owner --no-privileges --dbname="$staging" "$work/relio.dump" 2> "$work/errors" || {
  grep -oE '^pg_restore: error: [^:]*' "$work/errors" >&2 || true
  stop 'the database could not be restored. Nothing was changed.'
}
deleted=$(PGDATABASE=$staging query <<SQL
create temp table later (sha256 text, deleted_at timestamptz);
\copy later from '$work/latest.csv' csv
\copy later from '$work/current.csv' csv
begin;
create temp table final as select sha256, max(deleted_at) as deleted_at from later group by sha256;
with gone as (
  delete from documents d using final f where d.sha256 = f.sha256 and d.received_at < f.deleted_at returning 1
) select count(*) from gone;
insert into deletion_log (sha256, deleted_at)
  select sha256, deleted_at from final f where not exists (select from documents d where d.sha256 = f.sha256)
  on conflict (sha256) do update set deleted_at = greatest(deletion_log.deleted_at, excluded.deleted_at);
commit;
\copy (select sha256 from deletion_log l where not exists (select from documents d where d.sha256 = l.sha256)) to '$work/remove.txt'
\copy (select sha256 from documents) to '$work/expected.txt'
SQL
)

restic restore --quiet --host relio --verify --target /documents "$snapshot:/documents" > /dev/null
while read -r hash; do rm -f "/documents/$hash"; done < "$work/remove.txt"
chown -R 1000:1000 /documents
chmod 700 /documents
missing=0
while read -r hash; do [ -e "/documents/$hash" ] || missing=$((missing + 1)); done < "$work/expected.txt"

admin -c "drop database if exists $replaced"
admin -c "begin" -c "alter database $target rename to $replaced" -c "alter database $staging rename to $target" -c "commit"
admin -c "drop database $replaced"

echo "restore: done. $(wc -l < "$work/expected.txt" | tr -d ' ') documents, $deleted removed again because they were deleted later."
[ "$missing" = 0 ] || echo "restore: $missing documents have no file in this backup" >&2
echo 'restore: start the app with: docker compose up -d'
echo 'restore: documents open only with the ENCRYPTION_KEY they were added with'
