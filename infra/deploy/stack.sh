#!/bin/sh
# docker compose for this server's stack, with the services its own .env asks for:
#   sh infra/deploy/stack.sh ps
#   sh infra/deploy/stack.sh logs worker
# WITH=backup adds a service that is not in COMPOSE_PROFILES, for one command.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
profiles=$(sed -n 's/^COMPOSE_PROFILES=\([^ #]*\).*/\1/p' "$here/.env" | tail -n 1)
# --profile on the command line would replace the ones in .env, not add to them.
export COMPOSE_PROFILES="$profiles${WITH:+,$WITH}"
exec docker compose -f "$here/compose.yml" --env-file "$here/.env" "$@"
