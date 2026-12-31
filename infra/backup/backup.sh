#!/bin/sh
# Backups (M12.2, D126; docs/guides/backups.md). Everything leaves this machine encrypted: restic does
# the encrypting, the storing and the deleting of old copies.
#
#   backup.sh loop            what the `backup` service runs: all of the below, on a clock
#   backup.sh copy            the database and the files, now
#   backup.sh closures        the list of accounts their owners closed
#   backup.sh drill           restores the newest copy beside the real database, and checks it
#   backup.sh list            the copies there are
#   backup.sh restore [run]   puts a copy back (infra/deploy/restore.sh does the steps around it)
set -eu
# A dump cut short must not pass for a whole one.
set -o pipefail

: "${DATABASE_MIGRATION_URL:?}" "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD:?}"
: "${MEDIA_STORAGE_DIR:?}" "${BACKUP_STATE_DIR:?}"
export TZ="${TZ:-Africa/Cairo}"
KEEP_DAYS=30
SCRATCH_DB=lernova_restore_check
HOST=lernova
DB=$DATABASE_MIGRATION_URL

say() { echo "$(date '+%F %T') $*"; }
die() {
  say "ERROR: $*" >&2
  exit 1
}
now() { date +%s; }
# Notes the time in a file, whole: the worker reads them (backup-watch.ts).
mark() {
  now > "$BACKUP_STATE_DIR/.$1"
  mv "$BACKUP_STATE_DIR/.$1" "$BACKUP_STATE_DIR/$1"
}
# Cleared by the step itself, so that one run by hand clears it too.
worked() { rm -f "$BACKUP_STATE_DIR/failed-$1"; }
sql() { psql "$DB" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
# The same server, another database.
db_url() { echo "$DB" | sed -E "s#(://[^/]+/)[^?]*#\1$1#"; }
db_name() { echo "$DB" | sed -E 's#.*://[^/]+/([^?]*).*#\1#'; }

# Only a storage that is there and empty is set up. A wrong password or no network must not look like
# an empty one.
prepare() {
  code=0
  restic cat config > /dev/null 2>&1 || code=$?
  case $code in
    # What a run that was killed left behind, after half an hour.
    0) restic unlock --quiet ;;
    10)
      say 'First use of this storage: setting it up'
      restic init > /dev/null
      ;;
    *) die "the storage did not open (restic $code)" ;;
  esac
}

# snapshot <tag> [run]: the newest copy of a kind, or that of one run, as "id run".
snapshot() {
  restic snapshots --json --host "$HOST" --tag "$1${2:+,run-$2}" |
    jq -r 'sort_by(.time) | last | select(. != null)
      | "\(.id) \(.tags[] | select(startswith("run-")) | ltrimstr("run-"))"'
}

# Folders are copied from the inside, so that they can be put back anywhere.
copy_files() {
  (cd "$MEDIA_STORAGE_DIR" && restic backup --quiet --host "$HOST" --tag "files,run-$1" .)
}

closures() {
  prepare
  # Ids and times only: what a restore needs to not bring back somebody who left. With a line of
  # names on top, since restic refuses an empty file and there may be nobody.
  restic backup --quiet --host "$HOST" --tag "closures,run-$(now)" \
    --stdin-filename closures.csv --stdin-from-command -- \
    psql "$DB" -X -q -v ON_ERROR_STOP=1 -c "copy (select id, coalesce(closed_at, deleted_at)
      from users where closed_at is not null or deleted_at is not null) to stdout csv header"
  worked closures
}

copy() {
  prepare
  run=$(now)
  say "Copying (run $run)"
  # The database first: a file added since is one too many, but none it speaks of is missing.
  # Not compressed here, so that restic finds what did not change since yesterday.
  restic backup --quiet --host "$HOST" --tag "database,run-$run" \
    --stdin-filename database.dump --stdin-from-command -- \
    pg_dump "$DB" --format=custom --compress=0
  # 3: a file could not be read, most often one deleted meanwhile. Once more, then it is an error.
  copy_files "$run" || copy_files "$run"
  closures
  restic forget --quiet --host "$HOST" --group-by host,paths \
    --keep-within "${KEEP_DAYS}d" --prune --max-unused 0
  mark last-copy
  worked copy
  say 'Copied'
}

drop_scratch() { sql -c "drop database if exists $SCRATCH_DB with (force)" > /dev/null; }

drill() {
  prepare
  found=$(snapshot database)
  [ -n "$found" ] || die 'there is no copy to try'
  id=${found% *} run=${found#* }
  say "Trying to restore run $run"
  drop_scratch
  sql -c "create database $SCRATCH_DB"
  trap drop_scratch EXIT
  scratch=$(db_url "$SCRATCH_DB")
  restic dump "$id" database.dump |
    pg_restore --exit-on-error --no-owner --dbname "$scratch"
  # Every row of these that was there ten minutes before the copy must be in it.
  for table in users courses payment_requests exam_attempts; do
    count="select count(*) from $table where created_at < to_timestamp($run - 600)"
    live=$(sql -c "$count")
    kept=$(psql "$scratch" -X -q -At -v ON_ERROR_STOP=1 -c "$count")
    [ "$kept" -ge "$live" ] || die "$table: $kept in the copy, $live in the database"
    say "$table: $kept"
  done
  drop_scratch
  trap - EXIT
  # Reads back a part of everything stored, and checks how it hangs together.
  restic check --quiet --read-data-subset=5%
  mark last-drill
  worked drill
  say 'The copy can be restored'
}

list() {
  restic snapshots --json --host "$HOST" --tag files |
    jq -r 'sort_by(.time)[] | "\(.tags[] | select(startswith("run-")) | ltrimstr("run-"))  \(.time[0:16])Z"'
}

restore() {
  want=${1:-latest}
  [ "$want" = latest ] && want=
  # The files are copied last, so a run that has them is whole.
  files=$(snapshot files "$want")
  [ -n "$files" ] || die "no such copy: ${1:-latest}"
  run=${files#* }
  data=$(snapshot database "$run")
  [ -n "$data" ] || die "run $run has no database"
  [ "$(psql "$(db_url postgres)" -X -At -c "select 1 from pg_roles where rolname = 'edu_app'")" = 1 ] ||
    die 'the role edu_app is missing: see infra/postgres/init/01-app-role.sh'

  say "Restoring run $run"
  name=$(db_name)
  admin=$(db_url postgres)
  exists=$(psql "$admin" -X -At -c "select 1 from pg_database where datname = '$name'")
  if [ "$exists" = 1 ] &&
    [ "$(sql -c "select count(*) from pg_tables where schemaname = 'public'")" != 0 ]; then
    # Nothing is deleted: what is there now moves aside.
    old="${name}_before_$(now)"
    psql "$admin" -X -q -v ON_ERROR_STOP=1 -c "alter database \"$name\" rename to \"$old\""
    say "The database that was here is now \"$old\". Delete it by hand once all is well."
    exists=
  fi
  [ "$exists" = 1 ] || psql "$admin" -X -q -v ON_ERROR_STOP=1 -c "create database \"$name\""
  restic dump "${data% *}" database.dump |
    pg_restore --exit-on-error --no-owner --dbname "$DB"
  restic restore "${files% *}" --quiet --target "$MEDIA_STORAGE_DIR"

  # Who closed their account since then, or came back.
  list=$(snapshot closures)
  if [ -z "$list" ] || [ "${list#* }" -lt "$run" ]; then
    die 'the database and the files are back, but there is no list of closed accounts since that copy'
  fi
  # Read whole before anything is changed: a list cut short would open accounts that are closed.
  left=$(restic dump "${list% *}" closures.csv)
  {
    printf '%s\n' 'begin; create temp table left_since (id uuid primary key, closed_at timestamptz);'
    printf '%s\n' '\copy left_since from stdin csv header'
    printf '%s\n' "$left"
    printf '%s\n' '\.'
    printf '%s\n' 'update users u set closed_at = l.closed_at from left_since l
      where l.id = u.id and u.deleted_at is null and u.closed_at is distinct from l.closed_at;'
    printf '%s\n' 'update users u set closed_at = null where u.closed_at is not null and u.deleted_at is null
      and not exists (select 1 from left_since l where l.id = u.id); commit;'
  } | sql
  say "Closed accounts are as they were on $(date -d "@${list#* }" '+%F %T')"
  say 'Restored'
}

# due <file> <seconds>: whether that long has passed since the time in the file.
due() {
  [ -f "$BACKUP_STATE_DIR/$1" ] || return 0
  [ $(($(now) - $(cat "$BACKUP_STATE_DIR/$1"))) -ge "$2" ]
}

# Each step in a shell of its own, so that one that fails neither ends the loop nor goes on halfway.
# It is tried again in an hour.
attempt() {
  "$0" "$1" || {
    mark "failed-$1"
    say "$1 failed; trying again in an hour"
  }
}
rested() { due "failed-$1" 3600; }

loop() {
  say "Every night at 3 ($TZ), to ${RESTIC_REPOSITORY%%:*}"
  while :; do
    # At 3 in the morning, or whenever the last one is more than a day old.
    if rested copy && { due last-copy 90000 || { [ "$(date +%H)" = 03 ] && due last-copy 72000; }; }; then
      attempt copy
    elif rested closures && due last-closures 3600; then
      attempt closures
      mark last-closures
    fi
    if [ -f "$BACKUP_STATE_DIR/last-copy" ] && rested drill && due last-drill 2592000; then
      attempt drill
    fi
    sleep 300
  done
}

case "${1:-}" in
  loop | copy | closures | drill | list) "$1" ;;
  restore) restore "${2:-latest}" ;;
  *) die 'one of: loop, copy, closures, drill, list, restore [run]' ;;
esac
