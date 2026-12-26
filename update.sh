#!/usr/bin/env bash
# Manual equivalent of Admin → System Update; optional separate private dependency maintenance.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
source "$root/tools/nz/update-common.sh"
[[ "$#" -eq 0 || ( "$#" -eq 1 && ( "$1" == --server || "$1" == --with-dependencies ) ) ]] || die 'Usage: bash update.sh [--server|--with-dependencies]'
with_dependencies=${1:-}
bash "$root/update-web.sh"
expected=$(git_at "$root" rev-parse HEAD)
sudo -n /usr/bin/systemctl restart pagermonitor
health_check "$expected" || die 'New service did not confirm the expected Git commit. Check journalctl; keep the backup.'
echo "✓ NZ Pager Monitor is running at $expected"

if [[ "$with_dependencies" == --with-dependencies ]]; then
  bash "$root/tools/nz/update-dependencies.sh" --apply
fi
