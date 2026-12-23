#!/usr/bin/env bash
# Apply only the FENZ road-type hotfix from ALNZ build 003, not a full upgrade.
set -euo pipefail
umask 077
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
relative=backend/src/utils/nzFenzGeocode.js
source_file="$root/$relative"
target="${1:-$HOME/pagermonitor}/$relative"
old_hash=65490d566ad625b6a43e137688dc3fe07f5234baa139ac2bbb4ca16376853a18
new_hash=4ad8045c60470d06992885238f512c75b6bf30a18ed3b7ed2c28f725edd44da2
hash() { sha256sum "$1" | cut -d' ' -f1; }
[[ -f "$source_file" && -f "$target" && ! -L "$target" && -O "$target" ]] || {
    echo 'Expected a regular target owned by the service user. No changes made.' >&2; exit 1;
}
[[ "$(hash "$source_file")" == "$new_hash" ]] || { echo 'Unexpected source hash; no changes made.' >&2; exit 1; }
current=$(hash "$target")
if [[ "$current" == "$new_hash" ]]; then
    echo 'The hotfix is already installed. No files changed.'; exit 0
fi
[[ "$current" == "$old_hash" ]] || {
    echo 'Live parser differs from the expected build 002 source. No files changed.' >&2
    echo "Actual SHA256: $current" >&2; exit 1
}
node --check "$source_file"
backup=$(mktemp -d "$HOME/ALNZ_FENZ_GLADE_003_backup.XXXXXX")
cp -p -- "$target" "$backup/nzFenzGeocode.js"
[[ "$(hash "$backup/nzFenzGeocode.js")" == "$old_hash" ]]
temp=$(mktemp "$(dirname "$target")/.nzFenzGeocode.XXXXXX")
trap 'rm -f -- "$temp"' EXIT
cp -- "$source_file" "$temp"
chmod --reference="$target" "$temp"
[[ "$(hash "$temp")" == "$new_hash" ]]
# Refuse to overwrite if the live source changed during staging.
[[ "$(hash "$target")" == "$old_hash" ]]
mv -f -- "$temp" "$target"
echo 'FENZ GLD/GLADE hotfix installed. No database, settings or other files changed.'
echo "Backup: $backup/nzFenzGeocode.js"
echo 'Restart PagerMonitor at a suitable time to load the new parser:'
echo '  sudo systemctl restart pagermonitor'
echo 'If necessary, restore the backup to the original parser path and restart again.'
