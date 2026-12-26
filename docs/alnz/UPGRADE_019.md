# Build 019 — System Update changelog and restart recovery

## Update

Open **Settings → System → Update**, then choose **Update Now**. Retain the
receiver dependency checkbox if you also want the available receiver updates.
An older running release does not yet know about the new changelog or restart
retry control; after the service returns, refresh the browser if needed.

## Changelog

The update screen shows the running NZ build, checked candidate commit and
candidate build. The changelog card previews newer numbered release notes
since the running build, newest first, plus the installed release notes.
Several skipped releases are included, up to 20 releases with bounded
descriptions. Use the GitHub link for the complete history if the preview is
limited. If the installed build is not in the candidate's history, the
latest release alone is labelled as such. A same-numbered-build commit change
may not have additional numbered release notes.

The server reads the exact GitHub candidate SHA checked by the NZ updater,
from the public NZ repository's `NZ_BUILD` and
`docs/alnz/CHANGELOG_ALNZ.md`; no arbitrary URL or browser-side Git credentials
are used. Notes are displayed as plain text (not executable HTML).
A notes download is optional and cannot relax or block the separate
fast-forward, source, SQLite backup or staging checks. If GitHub raw content
is unavailable, the installed notes remain available when the committed local
history can be read. The ordinary status-bar check does not download notes.

For future releases, add a new descending `## YYYYMMDD-NNN` heading and
bullet list to the changelog, and update `NZ_BUILD` to the same build number.
Changelog-only changes do not guarantee a new numbered release.

## Restart confirmation

The synchronous systemctl restart helper runs inside the service's systemd
cgroup, so its termination during shutdown can be reported to the old Node
process before that process exits. The updater now retains its pending
restart journal when actual service shutdown is underway. Only startup of
the target commit confirms installation; then selected receiver dependency
maintenance resumes. Helper errors that occur while the service remains
running are reported, with bounded diagnostic text and no raw sudo output.

For recent (24-hour) legacy failures of the exact staged-restart form, the
new process can reconcile the earlier failure and continue maintenance only
if its startup identity and clean NZ checkout match the staged target.
Other failed jobs are not replayed. The update screen can offer **Retry
staged restart** if the exact previously staged source is on disk but not
running, the Git checkout is clean, the existing scoped restart permission
is available and the journal identifies a failed staged restart. This
retries only the service restart, not the application build or database
backup. No new sudo permission is required.

If the web service is unreachable, or the earlier installed version does
not have the retry button, check the service through your normal host
management interface (for example Cockpit's Services page). Do not replace
the database or rerun updates blindly. Genuine sudo restrictions or a
systemd service failing to start still require host administration.
The actual service running on the Pi should be confirmed after update in
**Settings → System → System Health**. A previously logged restart error
with the new build already running does not mean the installed application
was rolled back; it may mean the optional dependency phase did not resume.

The synthetic regression suite exercises the shutdown race, legacy
reconciliation, genuine failure and exact-target retry; live systemd behavior
on the actual installation still requires verification.
