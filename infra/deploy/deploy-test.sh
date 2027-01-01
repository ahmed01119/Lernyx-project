#!/bin/sh
# Tries deploy.sh as on a server: a first version, a second, one that does not start, and one that is
# not in the branch. For CI, after the images are built; it takes ports 80 and 5000 and a folder.
set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
secret() { openssl rand -hex 32; }
say() { echo "== $*"; }
fail() {
  echo "FAILED: $*" >&2
  exit 1
}

docker run -d --name deploy-test-images -p 5000:5000 registry:2 > /dev/null

# GitHub, and the server's own copy of the code.
git clone -q --bare . "$work/github.git"
git -C "$work/github.git" update-ref refs/heads/develop "$(git rev-parse HEAD)"
git clone -q -b develop "$work/github.git" "$work/code"
server="$work/server"
git clone -q -b develop "$work/github.git" "$server"

# version <what the api's image does>: a new commit with images of its own.
version() {
  git -C "$work/code" -c user.name=test -c user.email=test@example.com \
    commit -q --allow-empty -m "$1"
  commit=$(git -C "$work/code" rev-parse HEAD)
  for app in api web backup; do
    to=localhost:5000/lernova-$app:$(echo "$commit" | cut -c1-12)
    if [ "$app$1" = apibroken ]; then
      printf 'FROM lernova-api:local\nCMD ["false"]\n' | docker build -q -t "$to" - > /dev/null
    else
      docker tag "lernova-$app:local" "$to"
    fi
    docker push -q "$to" > /dev/null
  done
}
publish() { git -C "$work/code" push -q origin HEAD:develop; }
deploy() { DEPLOY_TRIES=${TRIES:-36} sh "$server/infra/deploy/deploy.sh" "$1"; }
runs() {
  curl -fsS --retry 10 --retry-all-errors http://localhost/api/v1/health | grep -q "$(echo "$1" | cut -c1-12)" ||
    fail "$1 is not what answers"
}

sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(secret)/" \
  -e "s/^APP_DB_PASSWORD=.*/APP_DB_PASSWORD=$(secret)/" \
  -e "s/^JWT_SECRET=.*/JWT_SECRET=$(secret)/" \
  -e "s/^OTP_PEPPER=.*/OTP_PEPPER=$(secret)/" \
  -e "s/^DATA_ENCRYPTION_KEY=.*/DATA_ENCRYPTION_KEY=$(secret)/" \
  -e 's#^IMAGES=.*#IMAGES=localhost:5000/lernova#' \
  -e 's/^API_REPLICAS=.*/API_REPLICAS=2/' \
  -e 's/^COMPOSE_PROFILES=.*/COMPOSE_PROFILES=db,backup/' \
  -e "s/^BACKUP_PASSWORD=.*/BACKUP_PASSWORD=$(secret)/" \
  -e 's#^BACKUP_REPOSITORY=.*#BACKUP_REPOSITORY=/state/repo#' \
  infra/deploy/.env.example > "$server/infra/deploy/.env"

say 'the first version'
version first
first=$commit
publish
deploy "$first"
runs "$first"

say 'the second'
version second
second=$commit
publish
deploy "$second"
runs "$second"

say 'one that does not start: the second comes back'
version broken
broken=$commit
publish
if TRIES=6 deploy "$broken"; then fail 'a broken version passed'; fi
runs "$second"
[ "$(git -C "$server" rev-parse HEAD)" = "$second" ] || fail 'the files are not those of the second'

say 'back to the first, by hand'
deploy "$first"
runs "$first"

say 'one that is not in the branch'
version aside
if deploy "$commit"; then fail 'a commit outside the branch passed'; fi
runs "$first"
say 'all as it should be'
