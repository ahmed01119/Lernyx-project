#!/bin/sh
# Puts a version on this server (M12.6; docs/guides/launch.md). Run by .github/workflows/deploy.yml
# over SSH, or by hand from the repository's folder on the server:
#   sh infra/deploy/deploy.sh <commit>
# An older commit goes back to it. If the new version does not come up, the one before it is put back.
# The database's changes stay: each version's changes must let the version before it keep working (15.2).
set -eu

say() { echo "$(date '+%F %T') $*"; }
die() {
  say "ERROR: $*" >&2
  exit 1
}
stack() { sh infra/deploy/stack.sh "$@"; }
setting() { sed -n "s/^$1=//p" infra/deploy/.env | tail -n 1; }
set_to() {
  if grep -q "^$1=" infra/deploy/.env; then
    # Written over, not replaced: the file keeps its owner and who may read it.
    changed=$(sed "s|^$1=.*|$1=$2|" infra/deploy/.env)
    printf '%s\n' "$changed" > infra/deploy/.env
  else
    printf '%s=%s\n' "$1" "$2" >> infra/deploy/.env
  fi
}

# The files and the images of one version, together.
choose() {
  git checkout -q --detach "$1"
  tag=$(echo "$1" | cut -c1-12)
  for app in api web backup; do
    set_to "$(echo "$app" | tr a-z A-Z)_IMAGE" "$images-$app:$tag"
  done
  set_to APP_VERSION "$tag"
}

ask() { stack exec -T proxy wget -q -T 5 -O - "$1" 2> /dev/null; }

# Up, and answering as the version it should be.
start() {
  stack exec -T redis redis-cli del worker-alive > /dev/null 2>&1 || true
  stack up -d --remove-orphans || return 1
  # Caddy reads its file when it starts, and only then.
  if [ "$1" = proxy ]; then stack up -d --no-deps --force-recreate proxy || return 1; fi
  tries=0
  until
    ask http://api:3000/api/v1/health | grep -q "\"version\":\"$tag\"" &&
      ask http://api:3000/api/v1/health/ready > /dev/null &&
      ask http://web:4000/healthz > /dev/null &&
      # The worker says so once a minute.
      ask http://api:3000/api/v1/health/worker > /dev/null
  do
    tries=$((tries + 1))
    [ "$tries" -lt "${DEPLOY_TRIES:-36}" ] || return 1
    sleep 5
  done
}

# In a function, read whole before it runs: the checkout below replaces this very file.
main() {
  cd "$(dirname "$0")/../.."
  [ -f infra/deploy/.env ] || die 'infra/deploy/.env is missing'
  echo "${1:-}" | grep -Eq '^[0-9a-f]{12,40}$' || die 'usage: deploy.sh <commit>'
  exec 9> infra/deploy/.deploying
  flock -n 9 || die 'another deploy is running'

  env=$(setting APP_ENV)
  images=$(setting IMAGES)
  [ -n "$images" ] || die 'IMAGES is empty in infra/deploy/.env'
  if [ "$env" = production ]; then
    branch=main
    for needed in scan backup; do
      case ",$(setting COMPOSE_PROFILES)," in
        *",$needed,"*) ;;
        *) die "production needs $needed in COMPOSE_PROFILES" ;;
      esac
    done
  else
    branch=develop
  fi

  git fetch -q origin "+refs/heads/$branch:refs/remotes/origin/$branch"
  new=$(git rev-parse --verify -q "$1^{commit}") || die "no such commit: $1"
  git merge-base --is-ancestor "$new" "origin/$branch" || die "$1 is not in $branch"
  # Empty on the first deploy, when the .env still has the example's `dev`.
  old=$(git rev-parse --verify -q "$(setting APP_VERSION)^{commit}") || old=

  say "Deploying $new${old:+ in place of $old}"
  trap '[ -z "$old" ] || choose "$old"' EXIT
  choose "$new"
  # Everything slow, or likely to fail, while the site is still up.
  stack pull -q
  if [ -n "$old" ]; then
    if [ "${SKIP_BACKUP:-}" != yes ]; then
      case ",$(setting COMPOSE_PROFILES)," in
        *,backup,*)
          stack run --rm --no-deps backup copy ||
            die 'no copy could be made, so nothing was changed. SKIP_BACKUP=yes goes on without one'
          ;;
      esac
    fi
    stack run --rm --no-deps migrate || die 'the database changes failed; the site was not touched'
  fi
  trap - EXIT

  proxy=
  if [ -n "$old" ] && ! git diff --quiet "$old" "$new" -- infra/deploy/Caddyfile; then proxy=proxy; fi
  if start "$proxy"; then
    say "Running: $tag"
    # Old images fill the disk. This version's and the one before it stay.
    before=$(echo "$old" | cut -c1-12)
    docker image ls --format '{{.Repository}}:{{.Tag}}' |
      grep "^$images-" | grep -v -e ":$tag\$" -e ":${before:-$tag}\$" |
      while read -r image; do docker image rm "$image" > /dev/null || true; done
    exit 0
  fi

  stack ps >&2 || true
  stack logs --tail 40 migrate api web worker proxy >&2 || true
  [ -n "$old" ] || die 'it did not come up'
  say "It did not come up. Going back to $old" >&2
  choose "$old"
  start "$proxy" || die 'the version before it did not come up either: THE SITE IS DOWN'
  die "the site is back on $old"
}

main "$@"
