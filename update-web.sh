#!/usr/bin/env bash
# Native/systemd NZ update. The web backend restarts the service after this succeeds.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
source "$root/tools/nz/update-common.sh"
normal_user
need git flock timeout node npm python3 sqlite3 sudo systemctl tar curl
lock_updates
assert_nz_checkout "$root"
assert_service "$root"
sudo -n -l /usr/bin/systemctl restart pagermonitor >/dev/null 2>&1 || die 'Configure the scoped passwordless service restart first.'
old=$(git_at "$root" rev-parse HEAD)
expected="${1:-}"
[[ "$#" -le 1 && ( -z "$expected" || "$expected" =~ ^[a-f0-9]{40}$ ) ]] || die 'Usage: bash update-web.sh [expected-commit]'
echo "► Fetching only NZPagerMonitor/main…"
# Fetch this ref only, without rebasing, resetting, or updating OS/SDR packages.
timeout 120s git -C "$root" -c core.hooksPath=/dev/null fetch --no-tags --no-recurse-submodules origin refs/heads/main ||
  die 'Git fetch failed. No update installed.'
new=$(git_at "$root" rev-parse FETCH_HEAD)
[[ "$new" =~ ^[a-f0-9]{40}$ ]] || die 'Invalid fetched commit.'
[[ -z "$expected" || "$new" == "$expected" ]] || die 'NZ main changed since the check. Refresh first.'
if [[ "$old" == "$new" ]]; then echo 'Already up to date.'; exit 0; fi
git_at "$root" merge-base --is-ancestor "$old" "$new" || die 'NZ history is not a fast-forward. No update installed.'
# No ignored runtime files can become tracked via this updater.
while IFS= read -r -d '' file; do
  case "$file" in
    backend/data/linz/*.py|backend/data/si_streets.json|backend/data/gasilska_regija.json) ;;
    backend/data/*|*/.env|.env|.env.*|*/.env.*|*service-account*.json|*.db|*.db-*|*.sqlite*|*/node_modules/*|frontend/dist/*)
      [[ "$file" == *.env.example ]] || die "Refusing update touching runtime/secret path: $file" ;;
  esac
done < <(git_at "$root" diff --no-renames --name-only -z "$old" "$new")
# Staging and backups are siblings of the checkout, on the same filesystem.
parent=$(dirname "$root")
stage=$(mktemp -d "$parent/.nz-update-stage.XXXXXX")
backup=$(mktemp -d "$parent/.nz-update-backup.XXXXXX")
merged=0
swapping=0
cleanup() {
  rc=$?
  trap - EXIT
  if (( rc != 0 )); then
    echo "Update failed. Private backup directory: $backup" >&2
    if (( swapping )); then
      for rel in backend/node_modules frontend/node_modules frontend/dist; do
        if [[ -e "$backup/$rel" ]]; then
          rm -rf -- "$root/$rel"
          mv -- "$backup/$rel" "$root/$rel" || { echo "Manual recovery needed: $rel" >&2; exit 1; }
        fi
      done
    fi
    if (( merged )); then
      # This is only executed on failure before a new service has been started.
      # The working tree was checked clean; restore its exact previous commit.
      git -C "$root" -c core.hooksPath=/dev/null reset --hard "$old" ||
        { echo "Manual source recovery needed to $old." >&2; exit 1; }
    fi
  fi
  rm -rf -- "$stage"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# The maintained source tree currently contains only ordinary files. Do not
# install symlinks or submodules which could redirect accesses to local data.
if git_at "$root" ls-tree -r "$new" | awk '$1 == "120000" || $1 == "160000" {found=1} END {exit !found}'; then
  die 'Target contains a symlink or submodule; review over SSH.'
fi
git_at "$root" archive "$new" | tar -x -C "$stage"
[[ -f "$stage/NZ_BUILD" && -f "$stage/tools/nz/update-common.sh" ]] || die 'Target does not contain NZ updater metadata.'
copy_config "$root" "$stage"
stage_build "$root" "$stage"
echo '► Backing up active and archive SQLite databases (including committed WAL data).'
backup_db "$root" "$backup"
cp -p -- "$root/backend/.env" "$backup/backend.env"
printf '%s\n' "$old" > "$backup/previous-commit"
assert_nz_checkout "$root"
[[ "$(git_at "$root" rev-parse HEAD)" == "$old" ]] || die 'Checkout moved during build.'
# Protect ignored files, e.g. live .env, LINZ indexes, local DBs, from overwrite.
git -C "$root" -c core.hooksPath=/dev/null merge --ff-only --no-overwrite-ignore "$new"
merged=1
swapping=1
for rel in backend/node_modules frontend/node_modules frontend/dist; do
  # When dependencies were reused, keep the existing directory.
  [[ ! -L "$stage/$rel" ]] || continue
  [[ -d "$stage/$rel" ]] || die "Missing staged $rel"
  mkdir -p "$backup/$(dirname "$rel")"
  [[ -d "$root/$rel" ]] || die "Missing installed $rel"
  mv -- "$root/$rel" "$backup/$rel"
  mv -- "$stage/$rel" "$root/$rel"
done
echo "✓ NZ Build $(cat "$root/NZ_BUILD") deployed at $new"
echo "Private backup: $backup"
echo 'Application files installed. Service restart required to complete update.'
