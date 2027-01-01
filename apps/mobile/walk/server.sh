#!/usr/bin/env bash
# A server to try the app against, on a Mac of GitHub: PostgreSQL, Redis, LiveKit and the API, all
# new and empty. server.sh <folder>; writes <folder>/env, then <folder>/ready.
set -euo pipefail
dir=$1
root=$(cd "$(dirname "$0")/../../.." && pwd)
mkdir -p "$dir"
cd "$root"

pnpm --filter api build &
build=$!
HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install --quiet postgresql@18 redis livekit
wait "$build"

export PATH="$(brew --prefix postgresql@18)/bin:$PATH"
initdb -D "$dir/data" -U edu --auth=trust --encoding=UTF8 >/dev/null
pg_ctl -D "$dir/data" -l "$dir/postgres.log" -o '-p 5434 -c listen_addresses=127.0.0.1' -w start
createdb -h 127.0.0.1 -p 5434 -U edu edu
redis-server --port 6379 --bind 127.0.0.1 --save '' --daemonize yes >/dev/null
# Sound and picture on the Mac's own address: the app's WebKit offers no loopback one of its own.
node_ip=$(ipconfig getifaddr en0 || ipconfig getifaddr en1 || echo 127.0.0.1)
nohup livekit-server --dev --bind 0.0.0.0 --node-ip "$node_ip" >"$dir/livekit.log" 2>&1 &

cat >"$dir/env" <<'ENV'
export DATABASE_MIGRATION_URL=postgres://edu@127.0.0.1:5434/edu
export REDIS_URL=redis://127.0.0.1:6379
ENV
# shellcheck disable=SC1091
source "$dir/env"
pnpm --filter api db:migrate
psql "$DATABASE_MIGRATION_URL" -q -c "alter role edu_app login password 'walk'"

export DATABASE_URL=postgres://edu_app:walk@127.0.0.1:5434/edu
export JWT_SECRET=walk-only-jwt-secret-0123456789abcdef
export OTP_PEPPER=walk-only-otp-pepper-0123456789abcdef
export DATA_ENCRYPTION_KEY=walk-only-data-key-0123456789abcdef
export COOKIE_SECURE=false MEDIA_STORAGE_DIR="$dir/media"
export LIVEKIT_URL=ws://localhost:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret
(cd apps/api && exec nohup node dist/main) &

for _ in $(seq 60); do
  curl -fs http://localhost:3000/api/v1/health >/dev/null && { touch "$dir/ready"; break; }
  sleep 1
done
wait
