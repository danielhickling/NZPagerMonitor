#!/usr/bin/env bash
# One-time migration from the manually patched upstream/ZIP installation.
# Run from a NEW, clean NZPagerMonitor clone, never the working live directory.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
source "$root/tools/nz/update-common.sh"
normal_user
need git flock timeout node npm python3 sqlite3 sudo systemctl curl
target=$(realpath "${1:-$HOME/pagermonitor}")
mode=${2:-apply}
[[ "$#" -le 2 && ( "$mode" == apply || "$mode" == --check ) ]] || die 'Usage: bash tools/nz/migrate-host.sh /path/to/pagermonitor [--check]'
[[ "$target" != "$root" && "$(dirname "$target")" == "$(dirname "$root")" ]] || die 'Use a separate sibling Git checkout next to the live installation.'
# SQLite CLI .backup filename quoting and the systemd unit are standard in this deployment.
[[ "$root" =~ ^[a-zA-Z0-9_./-]+$ && "$target" =~ ^[a-zA-Z0-9_./-]+$ ]] || die 'Nonstandard path; request an adapted script.'
lock_updates
assert_nz_checkout "$root"
assert_service "$target"
[[ "$(git_at "$root" rev-parse HEAD)" == "$(remote_sha "$root")" ]] || die 'New checkout is not current NZ main. Clone again or review before migration.'
[[ -f "$target/backend/data/linz/nz_addresses.db" && -f "$target/backend/data/linz/nz_road_sections.db" ]] || die 'Expected existing offline LINZ indexes.'
[[ ! -e "$root/backend/.env" && ! -e "$root/frontend/dist" && ! -e "$root/backend/node_modules" && ! -e "$root/frontend/node_modules" ]] || die 'Use a fresh NZ clone without previous migration attempts or generated dependencies.'
echo "✓ Source: $NZ_REPO/main, NZ Build $(cat "$root/NZ_BUILD")"
echo "✓ Live service and local data paths verified: $target"
if ! sudo -n -l /usr/bin/systemctl restart pagermonitor >/dev/null 2>&1; then
  echo 'NOTE: The web updater will require the documented scoped restart permission after migration.'
fi
[[ "$mode" != --check ]] || { echo 'Preflight passed. No files or service were changed.'; exit 0; }
echo 'Preparing NZ checkout while live reception continues.'
sudo -v
copy_config "$target" "$root"
stage_build "$target" "$root"
# The migrated checkout must have its own dependency directories even though
# unchanged dependencies could be reused while building.
for area in backend frontend; do
  if [[ -L "$root/$area/node_modules" ]]; then
    rm -- "$root/$area/node_modules"
    cp -a --reflink=auto "$target/$area/node_modules" "$root/$area/node_modules"
  fi
done
assert_nz_checkout "$root"
assert_service "$target"
expected=$(git_at "$root" rev-parse HEAD)
[[ "$expected" == "$(remote_sha "$root")" ]] || die 'NZ main changed during preparation. Leave live installation untouched.'
sudo -v
backup=$(mktemp -d "$(dirname "$target")/.nz-pre-git-backup.XXXXXX")
stopped=0
old_moved=0
new_moved=0
starting=0
cleanup() {
  rc=$?
  trap - EXIT
  if (( rc != 0 )); then
    echo "Migration failed. Backup location: $backup" >&2
    if (( stopped && ! starting )); then
      cd "$(dirname "$target")"
      if (( new_moved )); then mv -- "$target" "$root" || exit 1; fi
      if (( old_moved )); then mv -- "$backup/original" "$target" || exit 1; fi
      sudo systemctl start pagermonitor || true
      echo 'Original installation restored or left in place; attempted to restart it.' >&2
    elif (( starting )); then
      echo 'New service has been started; original checkout and data remain intact in the backup. Inspect logs before deciding how to recover. Do not overwrite a live database.' >&2
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
echo '► Stopping the service briefly for a consistent migration.'
# Set the flag first to attempt recovery even if systemctl returns an error.
stopped=1
sudo systemctl stop pagermonitor
if systemctl is-active --quiet pagermonitor; then die 'Service did not stop.'; fi
python3 "$root/tools/nz/copy-runtime-data.py" "$target" "$root"
backup_db "$target" "$root/backend/data"
[[ -s "$root/backend/data/linz/nz_addresses.db" && -s "$root/backend/data/linz/nz_road_sections.db" ]] || die 'LINZ data copy incomplete.'
assert_nz_checkout "$root"
# Do not overwrite/remove the original; keep source, .git, settings, databases and
# dependency directories together under one private backup.
cd "$(dirname "$target")"
mv -- "$target" "$backup/original"
old_moved=1
mv -- "$root" "$target"
new_moved=1
starting=1
sudo systemctl start pagermonitor
health_check "$expected" || die 'New service did not confirm the expected Git commit. Inspect systemctl and journalctl.'
echo "✓ NZ Git migration complete. Running $(cat "$target/NZ_BUILD") at $expected."
echo "Original installation (keep private): $backup/original"
echo 'Hard-refresh Chrome and open Admin → System Update.'
