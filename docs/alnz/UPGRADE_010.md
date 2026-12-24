# NZ Pager Monitor Build 010 — GitHub system updates

The built-in updater now checks and installs only
[danielhickling/NZPagerMonitor](https://github.com/danielhickling/NZPagerMonitor),
branch **main**. It does not pull the original PagerMonitor repository or
update Debian packages, rtl-sdr, multimon-ng, or SDR settings. The status
check is server-side, so GitHub credentials stay on the Pi. Updates require a
clean NZ checkout, the expected latest commit and a fast-forward history.

## One-time migration of an existing Pi

The original manually patched installation has a different Git history.
**Do not change its origin and attempt git pull, force a reset, or use its
existing Update button.** This migration builds the maintained NZ checkout
in a new sibling directory, transfers private runtime data while the
service is stopped, and saves the entire original directory intact. The
existing service, URL, receiver configuration, aliases, users, message and
archive databases, LINZ indexes, and local configuration are retained.
Only the canonical source and frontend build replace the old application.
Custom source edits and unusual configuration paths require review;
the old directory remains available, not merged.

The instructions target the known native Raspberry Pi/systemd installation
at `~/pagermonitor`, port 3000, with standard local SQLite paths and both
LINZ indexes. Run as the current service user over SSH, not root.
Allow free disk space for the old installation plus the replacement.
Do not run another update or edit settings during migration.

### 1. Git access

A public repository can be cloned using HTTPS (no credential needed):

```bash
cd ~
git clone --branch main https://github.com/danielhickling/NZPagerMonitor.git NZPagerMonitor-new
```

If the repository is private, use a **read-only deploy key**, scoped to this
one repository. Generate it on the Pi as the service user; never upload the
private key or paste it into a chat. If the named key already exists,
inspect/reuse it rather than overwrite it.

```bash
mkdir -p ~/.ssh
chmod 700 ~/.ssh
ssh-keygen -t ed25519 -f ~/.ssh/nz_pagermonitor -C "NZ Pager Monitor read-only deploy key"
cat ~/.ssh/nz_pagermonitor.pub
```

For unattended access choose an empty passphrase for this dedicated
read-only deploy key; protect the private file with mode 600. In the GitHub
repository settings, choose **Deploy keys → Add deploy key** and paste
only the public key. Leave **Allow write access** unchecked. Verify GitHub's
SSH host-key fingerprint against its official documentation before accepting
it on the Pi:

https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints

```bash
ssh -i ~/.ssh/nz_pagermonitor -o IdentitiesOnly=yes -T git@github.com
```

GitHub may return exit code 1 with a successful authentication message
because it does not supply interactive shell accounts. Once authenticated:

```bash
cd ~
GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -i ~/.ssh/nz_pagermonitor' \
  git clone --branch main git@github.com:danielhickling/NZPagerMonitor.git NZPagerMonitor-new
```

Pick one clone method. Do not reuse a partially prepared directory. If a
public HTTPS installation is later made private, configure the key first,
then set the **already migrated NZ checkout** origin to
`git@github.com:danielhickling/NZPagerMonitor.git` and refresh the updater.

### 2. Verify and migrate

```bash
cd ~/NZPagerMonitor-new
cat NZ_BUILD
bash tools/nz/migrate-host.sh ~/pagermonitor --check
```

Only continue if the preflight passes and you are ready for a brief
reception interruption:

```bash
bash tools/nz/migrate-host.sh ~/pagermonitor
```

The script reuses existing dependencies if both package manifest and lock
file are identical, otherwise installs the locked dependencies in the new
checkout. It runs the synthetic suite and creates a production frontend
build while the old service remains active. It copies ignored runtime
data without replacing canonical Python/seed source, backs up the
stopped live/archive databases using SQLite's backup API, and checks
the copies before switching. The original directory is preserved at the
private backup location printed by the script. Source preparation failures
do not stop the old service; pre-start switch failures attempt to restore it.
If the new service starts but cannot confirm the expected Git commit, keep
both directories and inspect the service; do not copy databases over the
running service or discard new messages.

```bash
cd ~/pagermonitor
cat NZ_BUILD
git remote -v
git status --short
sudo systemctl status pagermonitor --no-pager
```

Hard-refresh the dashboard (Ctrl+F5), then go to Admin → System → Update.
The installed NZ build and latest NZ commit should be displayed. If they
match, it shows **Up to date**. Review the Feed and map and verify both
receivers are working. The initial migration needs to be done once;
future source updates can use **Update Now**.

### 3. Scoped restart permission (only if required)

Existing upstream installations may already have a passwordless restart
permission. Test without restarting:

```bash
sudo -n -l /usr/bin/systemctl restart pagermonitor
```

If it is denied and you want web updates, ask your system administrator to
grant only that exact service restart command using `visudo`. For example,
for service user `alarmnz`:

```bash
sudo visudo -f /etc/sudoers.d/nz-pagermonitor-update
```

Add this single line (replace the user name on other installations):

```text
alarmnz ALL=(root) NOPASSWD: /usr/bin/systemctl restart pagermonitor
```

No broad passwordless apt, make, or shell access is needed by this updater.
This does not remove any old rules; review those separately with your
administrator.

## Normal future updates

- The system update page queries the server's GitHub access as the
  platform administrator. It refuses other origins, uncommitted changes,
  non-main branches, unreachable/unauthorised remotes and changed commit
  selections. A different latest SHA is an update candidate, with the
  actual fast-forward check enforced before installation.
- Update Now requires confirmation and fetches only main. A fresh staging
  archive is built and tested before the live source changes. SQLite
  live/archive backups and the previous commit/dist (and replaced dependency
  directories, if any) are retained in a private sibling backup directory.
  Local configuration and LINZ datasets are not replaced. It does not run
  apt upgrade, the upstream installer, or rebuild the receiver software.
- The service restarts after successful deployment; the web page waits for
  a healthy server reporting the **new startup Git commit** before reloading.
  There is no automatic database rollback after a service restart. Keep
  the backup; post-start recovery requires checking schema and any newly
  received messages.
- For a manual native update on a migrated checkout: `cd ~/pagermonitor &&
  bash update.sh`. Do not use a bare `git pull` (it skips backup, build and
  validation). Do not use the old upstream web updater.
- Remote standalone client and Docker update actions are disabled for now.
  Older remote clients may still have the upstream updater. Their reception
  and existing settings are not changed; review/migrate them individually
  before enabling their update workflows.

## Verification

Build 010 has source-level synthetic tests for NZ Git status, exact source
guards, missing credentials/restart permissions, and migration data copying,
plus the existing decoder/geocoding/database/UI tests. A temporary Git and SQLite migration/update smoke test also passed with mocked service/build commands. The production Vite
build and actual service migration/update need validation on the Pi; there
is no live SSH connection from the development environment.
