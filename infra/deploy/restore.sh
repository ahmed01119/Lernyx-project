#!/bin/sh
# Puts a backup back (M12.2; docs/guides/backups.md). Run on the server, from the repository root:
#   sh infra/deploy/restore.sh [run]     `run` is a number from `backup.sh list`; without it, the newest
# The site is down while it works. A database that is there already is renamed, not deleted.
set -eu
cd "$(dirname "$0")/../.."
stack() { WITH=backup sh infra/deploy/stack.sh "$@"; }
# With a managed database it is not ours to start.
db=$(stack config --services | grep -x postgres || true)

if [ "${CONFIRM:-}" != yes ]; then
  printf 'The site goes down and its data becomes that of the copy. Type RESTORE to go on: '
  read -r answer
  [ "$answer" = RESTORE ] || exit 1
fi

stack stop proxy web api worker backup
# shellcheck disable=SC2086 # nothing when empty
stack up -d --wait $db redis
stack run --rm --no-deps backup restore "${1:-latest}"
# The copy may be older than the code.
stack run --rm --no-deps migrate
# Before anyone gets in: accounts closed long enough ago are erased again.
stack run --rm --no-deps api node dist/cli/erase-closed.js
# What Redis remembers is about the data that was here before.
stack exec -T redis redis-cli flushall
stack up -d
echo 'Done. Open the site and look before you tell anyone.'
