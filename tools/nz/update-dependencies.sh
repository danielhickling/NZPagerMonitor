#!/usr/bin/env bash
# Interactive recovery or internal web staging, never run as root.
# Only the APT index refresh and existing scoped service restart use sudo.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
source "$root/tools/nz/update-common.sh"
normal_user
need node git flock timeout systemctl curl dpkg dpkg-query apt-cache apt-get dpkg-deb
[[ "$#" -le 1 ]] || die 'Usage: bash tools/nz/update-dependencies.sh [--check|--apply|--rollback]'
mode=${1:---check}
[[ "$mode" == --check || "$mode" == --apply || "$mode" == --rollback || "$mode" == --web-stage ]] || die 'Unknown dependency maintenance option.'
lock_updates
assert_nz_checkout "$root"
if [[ "$mode" == --rollback ]]; then assert_service "$root" allow-inactive
else assert_service "$root"; fi
if [[ "$mode" != --check && "$mode" != --web-stage ]]; then
  [[ -t 0 && -t 1 ]] || die 'Run dependency maintenance from an interactive local or SSH console.'
  sudo -n -l /usr/bin/systemctl restart pagermonitor >/dev/null 2>&1 || die 'Configure the existing scoped service restart permission first.'
fi
if [[ "$mode" == --apply ]]; then
  need cmake cc make ldd
  echo 'This will refresh trusted APT indexes, stage the latest stable multimon-ng tag'
  echo 'and native SDR package candidates privately, test them and restart PagerMonitor.'
  echo 'No OS packages will be installed or downgraded. Reception pauses during restart.'
  read -r -p 'Proceed [y/N]? ' answer
  [[ "$answer" =~ ^[Yy]([Ee][Ss])?$ ]] || { echo 'Cancelled.'; exit 0; }
  # Apt refresh, not an OS package installation. Fail on any repository error.
  sudo /usr/bin/apt-get -o APT::Update::Error-Mode=any -o Acquire::AllowInsecureRepositories=false -o Acquire::AllowDowngradeToInsecureRepositories=false update
elif [[ "$mode" == --web-stage ]]; then
  need cmake cc make ldd
elif [[ "$mode" == --rollback ]]; then
  read -r -p 'Restore the previous dependency stack and restart PagerMonitor [y/N]? ' answer
  [[ "$answer" =~ ^[Yy]([Ee][Ss])?$ ]] || { echo 'Cancelled.'; exit 0; }
fi
node "$root/tools/nz/dependency-maintenance.js" "$mode"
