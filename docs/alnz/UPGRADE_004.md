# ALNZ build 004 — upgrading an existing receiver

This guarded upgrade targets the user's existing build 003 runtime, not a fresh install.
It keeps the existing SDR settings, aliases, configuration, users, both SQLite
databases, and LINZ source data. It migrates the message tables and repairs an
out-of-sync FTS5 search index. It does **not** delete any messages on installation.

Run as the normal service user. Transfer the release ZIP from Windows using scp
or WinSCP. Extract to a new folder under your home directory:

```bash
cd ~
unzip ALNZ_PagerMonitor_20261223-004.zip -d ALNZ_PagerMonitor_20261223-004
cd ALNZ_PagerMonitor_20261223-004/pagermonitor
bash tools/alnz/apply-build-004.sh ~/pagermonitor --check
bash tools/alnz/apply-build-004.sh ~/pagermonitor
```

The first command with --check reads source files only. If the installer reports
a mismatched live file, stop and ask for an adapted upgrade; do not force it.
The second command runs source tests and a staged frontend build using existing
dependencies. This must succeed before it stops PagerMonitor. It takes private
SQLite backups of the live and archive DBs, checks them, copies only the files
in its runtime manifest, installs the new frontend, and starts the service.
There is a short interruption in reception. A pre-start installation failure
attempts to restore the original source and restart the old service. If new
startup or migration fails, do not overwrite the databases or forcibly restart:
retain the backup and ask for assistance. Check the local journal for the cause.

```bash
systemctl is-active pagermonitor
curl -fsS http://127.0.0.1:3000/health
sudo journalctl -u pagermonitor --since '5 minutes ago' --no-pager
```

Do not share live message text, secrets, or database backups.

## Road-only mapping
The default-enabled fallback is scoped to clear NZ FENZ FLEX dispatches with a
street and locality but no explicit house number, usable intersection or XY.
A unique exact LINZ address at number 1 becomes an **approximate street reference**,
never an asserted incident address. If number 1 is absent, ambiguous or the
message is malformed, it stays unmapped. Precise results take precedence.
Approximate pins have a dashed border and question mark, and are excluded from
heatmap density and notification coordinate patches. POCSAG extraction is unchanged.
Existing history is not automatically re-geocoded. To disable the fallback, add
`ALNZ_FENZ_ROAD_REFERENCE=false` to backend/.env and restart PagerMonitor.

## Delete ALL
The original code did not maintain the FTS5 external-content index after message
text changes (e.g., clearer retransmissions), and deleted the search index and
message rows separately. Build 004 adds transactional steady-state maintenance
and checks/rebuilds the index when needed. Ordinary SQLite integrity_check alone
does not necessarily detect this index mismatch.

After the upgrade, Ctrl+F5 in Chrome. Use Admin → database tools → Delete ALL
live messages permanently, then confirm. This removes the live messages and
associated notes; the archive, aliases, users, receiver settings, and other
configuration are preserved. Connected browser tabs refresh and the feed begins
receiving new messages immediately. No separate archive purge is included.
A physical disk/database corruption is a different issue; do not force deletion
if the upgraded service reports an error. Keep the installer backup.

## Source control
The bundle contains main and the historical ALNZ tags. In your existing private
Git clone, import the bundle and fast-forward main to the new tag, after ensuring
your working tree is clean. Do not push local runtime data or credentials.

```bash
git fetch /path/to/ALNZ_PagerMonitor_20261223-004.bundle main:refs/remotes/alnz-release/main --tags
git switch main
git merge --ff-only refs/remotes/alnz-release/main
git push origin main
git push origin ALNZ_PagerMonitor_20261223-004
```

The installer intentionally does not change the live checkout's Git history.
