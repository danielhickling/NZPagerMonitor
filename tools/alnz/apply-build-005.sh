#!/usr/bin/env bash
# Guarded in-place upgrade from the ALNZ 004 runtime files.
set -euo pipefail
umask 077
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
target=$(realpath "${1:-$HOME/pagermonitor}")
mode=${2:-apply}
manifest="$root/tools/alnz/build-005-files.tsv"
hash() { sha256sum "$1" | cut -d' ' -f1; }
fail() { echo "ERROR: $*" >&2; exit 1; }
verify() {
  while IFS=$'\t' read -r old new rel; do
    [[ -f "$root/$rel" && "$(hash "$root/$rel")" == "$new" ]] || fail "Release file differs: $rel"
    if [[ "$old" == - ]]; then
      [[ ! -e "$target/$rel" && ! -L "$target/$rel" ]] || fail "Unexpected existing file: $rel"
    else
      [[ -f "$target/$rel" && ! -L "$target/$rel" && -O "$target/$rel" ]] || fail "Missing or unexpected target: $rel"
      [[ "$(hash "$target/$rel")" == "$old" ]] || fail "Live file differs from build 004: $rel"
    fi
  done < "$manifest"
}
[[ "$mode" == apply || "$mode" == --check ]] || fail 'Usage: apply-build-005.sh /path/to/pagermonitor [--check]'
[[ "$(id -u)" != 0 ]] || fail 'Run as the normal PagerMonitor service user, not root.'
verify
echo 'Runtime source matches build 004.'
[[ "$mode" == --check ]] && exit 0
for cmd in node npm python3 sqlite3 sudo systemctl curl tar; do command -v "$cmd" >/dev/null || fail "Missing $cmd"; done
[[ "$(systemctl show -p WorkingDirectory --value pagermonitor)" == "$target/backend" ]] || fail 'Service working directory differs.'
[[ "$(systemctl show -p User --value pagermonitor)" == "$(id -un)" ]] || fail 'Service uses a different user.'
systemctl is-active --quiet pagermonitor || fail 'PagerMonitor is not running.'
[[ -f "$target/backend/.env" && -f "$target/backend/data/pagermonitor.db" && -d "$target/frontend/dist" ]] || fail 'Expected standard installation paths.'
# Never source a dotenv file as shell code. This installer supports the known DB paths.
cd "$target/backend"
node - <<'JS'
const e = require('dotenv').parse(require('fs').readFileSync('.env'));
if ((e.DB_PATH || './data/pagermonitor.db') !== './data/pagermonitor.db' ||
    (e.ARCHIVE_PATH && e.ARCHIVE_PATH !== './data/archive.db') ||
    (e.PORT && e.PORT !== '3000')) {
  console.error('Nonstandard DB/archive/port. Ask for an adapted installer.'); process.exit(1);
}
JS
linz="$target/backend/data/linz/nz_addresses.db"
[[ -f "$linz" && -O "$linz" && ! -L "$linz" ]] || fail 'Expected local LINZ address database.'
[[ -d "$target/frontend/node_modules" && -d "$target/backend/node_modules/better-sqlite3" ]] || fail 'Dependencies not installed.'
sudo -v
stage=$(mktemp -d "$HOME/ALNZ_build005_stage.XXXXXX")
backup=$(mktemp -d "$HOME/ALNZ_build005_backup.XXXXXX")
stopped=0
patched=0
starting=0
cleanup() {
  rc=$?
  trap - EXIT
  rm -rf -- "$stage"
  if (( rc != 0 )); then
    echo "Installer failed. Backup directory: $backup" >&2
    if (( stopped && ! starting )); then
      if (( patched )); then
        while IFS=$'\t' read -r old new rel; do
          if [[ "$old" == - ]]; then rm -f -- "$target/$rel" || exit 1
          else cp -p -- "$backup/source/$rel" "$target/$rel" || exit 1; fi
        done < "$manifest"
        if [[ -d "$backup/dist" ]]; then
          rm -rf -- "$target/frontend/dist"
          mv -- "$backup/dist" "$target/frontend/dist" || exit 1
        fi
      fi
      sudo systemctl start pagermonitor || true
      echo 'Original source restored (if changed); attempted to restart the original service.' >&2
    elif (( starting )); then
      echo 'The new service has been started. Do not restore individual database files while it is running. Inspect service status and ask for assistance.' >&2
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT
echo 'Running release tests with the Pi SQLite driver...'
ALNZ_TEST_SQLITE_MODULE="$target/backend/node_modules/better-sqlite3" bash "$root/tests/alnz/run.sh"
echo 'Building the new frontend in staging; live reception continues.'
mkdir "$stage/frontend"
tar -C "$target/frontend" --exclude='./node_modules' --exclude='./dist' -cf - . | tar -C "$stage/frontend" -xf -
ln -s "$target/frontend/node_modules" "$stage/frontend/node_modules"
while IFS=$'\t' read -r old new rel; do
  if [[ "$rel" == frontend/* ]]; then cp -- "$root/$rel" "$stage/$rel"; fi
done < "$manifest"
(cd "$stage/frontend" && npm run build)
[[ -s "$stage/frontend/dist/index.html" ]] || fail 'Frontend did not build.'
verify
sudo -v
echo 'Stopping PagerMonitor briefly for a consistent backup and upgrade.'
sudo systemctl stop pagermonitor
stopped=1
# Use SQLite backup, including committed WAL contents, instead of copying open files.
for name in pagermonitor archive; do
  db="$target/backend/data/$name.db"
  if [[ -f "$db" ]]; then
    sqlite3 -readonly "$db" ".backup '$backup/$name.db'"
    [[ "$(sqlite3 -readonly "$backup/$name.db" 'PRAGMA quick_check;')" == ok ]] || fail "Backup check failed: $name"
  fi
done
# Add an ordinary secondary index; address rows and existing indexes are
# unchanged. This is transactional and avoids scanning millions of records.
echo 'Ensuring the LINZ road-name index exists.'
sqlite3 -batch -bail "$linz" 'PRAGMA busy_timeout=10000; CREATE INDEX IF NOT EXISTS ix_road ON addresses(road_key);'
[[ "$(sqlite3 -readonly "$linz" "SELECT name FROM pragma_index_info('ix_road')")" == road_key ]] || fail 'Unexpected LINZ road-name index.'
while IFS=$'\t' read -r old new rel; do
  if [[ "$old" != - ]]; then
    mkdir -p "$backup/source/$(dirname "$rel")"
    cp -p -- "$target/$rel" "$backup/source/$rel"
  fi
done < "$manifest"
verify
patched=1
while IFS=$'\t' read -r old new rel; do
  cp -- "$root/$rel" "$target/$rel"
done < "$manifest"
mv -- "$target/frontend/dist" "$backup/dist"
mv -- "$stage/frontend/dist" "$target/frontend/dist"
starting=1
sudo systemctl start pagermonitor
for i in $(seq 1 60); do
  if systemctl is-active --quiet pagermonitor && curl -fsS --max-time 2 http://127.0.0.1:3000/health >/dev/null; then
    echo "Build 005 installed. Private backup: $backup"
    echo 'Hard-refresh the browser. No messages were deleted by the installer.'
    exit 0
  fi
  sleep 2
done
fail 'New service did not pass its health check. Inspect journalctl -u pagermonitor.'
