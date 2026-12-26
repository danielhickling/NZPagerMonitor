#!/usr/bin/env bash
# Shared safeguards for native NZ Git deployments. Source from Bash.
NZ_REPO='danielhickling/NZPagerMonitor'
NZ_HTTPS="https://github.com/$NZ_REPO.git"
NZ_SSH="git@github.com:$NZ_REPO.git"
export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false SSH_ASKPASS=/bin/false
export GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -i ~/.ssh/nz_pagermonitor'
export NO_COLOR=1 FORCE_COLOR=0
umask 077

die() { echo "ERROR: $*" >&2; exit 1; }
need() { for cmd in "$@"; do command -v "$cmd" >/dev/null || die "Missing $cmd"; done; }
normal_user() { [[ "$(id -u)" != 0 ]] || die 'Run as the normal service user, not root.'; }
git_at() { git -C "$1" "${@:2}"; }
assert_nz_checkout() {
  local root="$1" url top status
  top=$(git_at "$root" rev-parse --show-toplevel 2>/dev/null) || die 'Not a Git checkout. See the NZ migration guide.'
  [[ "$(realpath "$top")" == "$(realpath "$root")" ]] || die 'Not a standalone NZ checkout.'
  url=$(git_at "$root" remote get-url origin 2>/dev/null) || die 'No Git origin. See the NZ migration guide.'
  [[ "$url" == "$NZ_HTTPS" || "$url" == "$NZ_SSH" ]] || die 'Origin is not NZPagerMonitor; refusing to fetch or update.'
  [[ "$(git_at "$root" rev-parse --abbrev-ref HEAD)" == main ]] || die 'Checkout must be on main.'
  [[ -f "$root/NZ_BUILD" ]] || die 'NZ build metadata is missing.'
  status=$(git_at "$root" status --porcelain --untracked-files=normal) || die 'Could not verify Git checkout status.'
  [[ -z "$status" ]] || die 'Local source changes or untracked files; review over SSH. No reset or stash was performed.'
}
remote_sha() {
  local out sha ref
  out=$(timeout 30s git -C "$1" ls-remote --exit-code origin refs/heads/main 2>/dev/null) || die 'Cannot read NZPagerMonitor/main. Check GitHub access.'
  read -r sha ref <<< "$out"
  [[ "$sha" =~ ^[a-f0-9]{40}$ && "$ref" == refs/heads/main ]] || die 'Invalid NZ remote head.'
  printf '%s\n' "$sha"
}
assert_service() {
  local root="$1"
  [[ "$(systemctl show -p WorkingDirectory --value pagermonitor)" == "$root/backend" ]] || die 'Unexpected service working directory.'
  [[ "$(systemctl show -p User --value pagermonitor)" == "$(id -un)" ]] || die 'Unexpected service user.'
  [[ "${2:-}" == allow-inactive ]] || systemctl is-active --quiet pagermonitor || die 'PagerMonitor is not running. Inspect service before migration/update.'
  [[ -f "$root/backend/.env" && ! -L "$root/backend/.env" && -f "$root/backend/data/pagermonitor.db" && ! -L "$root/backend/data/pagermonitor.db" && -d "$root/frontend/dist" ]] || die 'Expected normal local .env, database and frontend build.'
  [[ ! -L "$root/backend/data" ]] || die 'Data directory symlink needs a separately reviewed migration.'
  [[ -d "$root/backend/node_modules/dotenv" ]] || die 'Existing dotenv dependency is missing.'
  # Never source a dotenv file as shell code.
  (cd "$root/backend" && node - <<'JS'
const fs = require('fs');
const e = require('dotenv').parse(fs.readFileSync('.env'));
if ((e.DB_PATH || './data/pagermonitor.db') !== './data/pagermonitor.db' ||
    (e.ARCHIVE_PATH && e.ARCHIVE_PATH !== './data/archive.db') ||
    (e.PORT && e.PORT !== '3000') ||
    (e.FCM_SERVICE_ACCOUNT_PATH && e.FCM_SERVICE_ACCOUNT_PATH !== './fcm-service-account.json')) {
  console.error('Nonstandard DB/archive/port/FCM configuration. Ask for an adapted migration/update.');
  process.exit(1);
}
JS
  ) || die 'Unsupported service configuration.'
}
lock_updates() {
  mkdir -p "$HOME/.local/state/nz-pager-monitor"
  exec 9>"$HOME/.local/state/nz-pager-monitor/update.lock"
  flock -n 9 || die 'Another NZ update or migration is running.'
  # A durable web job reserves the update workflow across a service restart.
  # The internal child receives its fixed job ID from the coordinator.
  node - "$HOME/.local/state/nz-pager-monitor/dependencies/web-job.json" <<'JS' || die 'A web update is running or its state requires recovery.'
const fs=require('fs');
try {
  const job=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
  if (!/^[a-f0-9]{24}$/.test(job.id)||!['app-staging','app-restart','queued','staging','activating','rolling-back','done','failed','rolled-back'].includes(job.phase)) process.exit(1);
  if (!['done','failed','rolled-back'].includes(job.phase)&&job.id!==process.env.NZ_WEB_JOB_ID)process.exit(1);
} catch(e){if(e.code!=='ENOENT')process.exit(1);}
JS
}
copy_config() {
  local from="$1" to="$2" f rel
  # Only configuration, not old application source. The Git checkout must ignore it.
  for f in "$from/.env" "$from/backend/.env" "$from/backend/fcm-service-account.json" "$from/client/.env" "$from/frontend"/.env*; do
    [[ -f "$f" ]] || continue
    rel="${f#"$from/"}"
    [[ "$rel" != *.example ]] || continue
    [[ ! -L "$f" ]] || die "Config symlink needs review: $rel"
    [[ ! -e "$to/$rel" ]] || die "Unexpected existing configuration in staging: $rel"
    mkdir -p "$to/$(dirname "$rel")"
    cp -p -- "$f" "$to/$rel"
  done
}
stage_build() {
  local old="$1" stage="$2" area
  for area in backend frontend; do
    if [[ -d "$old/$area/node_modules" ]] &&
       cmp -s "$old/$area/package.json" "$stage/$area/package.json" &&
       cmp -s "$old/$area/package-lock.json" "$stage/$area/package-lock.json"; then
      echo "► Reusing matching installed $area dependencies in staging."
      ln -s "$old/$area/node_modules" "$stage/$area/node_modules"
    elif [[ "$area" == backend ]]; then
      echo '► Installing backend dependencies in staging.'
      (cd "$stage/backend" && npm ci --omit=dev --no-audit --no-fund)
    else
      echo '► Installing frontend dependencies in staging.'
      (cd "$stage/frontend" && npm ci --include=dev --no-audit --no-fund)
    fi
  done
  echo '► Running NZ source regression tests.'
  ALNZ_TEST_SQLITE_MODULE="$stage/backend/node_modules/better-sqlite3" bash "$stage/tests/alnz/run.sh"
  echo '► Building frontend in staging.'
  (cd "$stage/frontend" && npm run build)
  [[ -s "$stage/frontend/dist/index.html" ]] || die 'Frontend build failed.'
}
backup_db() {
  local old="$1" backup="$2" db name
  [[ "$backup" =~ ^[a-zA-Z0-9_./-]+$ ]] || die 'Unsupported backup path.'
  for name in pagermonitor archive; do
    db="$old/backend/data/$name.db"
    if [[ -e "$db" ]]; then
      [[ -f "$db" && ! -L "$db" ]] || die "Unexpected database path: $name"
      sqlite3 -readonly "$db" ".timeout 15000" ".backup '$backup/$name.db'"
      [[ "$(sqlite3 -readonly "$backup/$name.db" 'PRAGMA quick_check;')" == ok ]] || die "Database backup failed integrity verification: $name"
    elif [[ "$name" == pagermonitor ]]; then
      die 'Missing live database.'
    fi
  done
}
health_check() {
  local expected="$1" i
  for i in $(seq 1 60); do
    if systemctl is-active --quiet pagermonitor &&
       curl -fsS --max-time 2 http://127.0.0.1:3000/health |
       node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{try{const h=JSON.parse(s);process.exit(h.ok && h.gitHash===process.argv[1]?0:1)}catch{process.exit(1)}})' "$expected"; then
      return 0
    fi
    sleep 2
  done
  return 1
}
