# NZ Pager Monitor — Build 20261226-015

Build 015 adds an end-to-end **web-managed update workflow** to the
existing native NZ Git updater and Build 014 private receiver runtime.

## Upgrade from Build 014

1. Sign in as a platform administrator.
2. Open **Admin → System → Update**, select **Refresh** and then **Update Now**.
3. Let the application restart; the previous build's update button only
   installed the application, so this first upgrade does not run the new
   dependency workflow automatically.
4. Reload the page if needed. Select **Update dependencies** to run the
   first complete receiver-maintenance job from the browser.
5. Check the job result, then open **Check dependencies** to see the
   current binary paths, decoder version and managed SDR library manifest.

For future application updates, leave **Include receiver dependency
updates** enabled (the default). Use **Update dependencies** at any time,
even when the application is current. Progress is retained if you close
the browser or leave the System page. The next visit shows the latest job.

## What happens

- Application updates use the existing checked NZ Git origin, pinned target
  commit, clean checkout, staging/tests, frontend build and private SQLite
  backup. Only the established scoped passwordless
  `/usr/bin/systemctl restart pagermonitor` is needed to restart the service.
  The new service must confirm the staged commit before starting receiver
  maintenance.
- Receiver dependency maintenance runs asynchronously as the service user,
  not root. It selects the latest stable numeric tag from the official
  multimon-ng repository and exact native package candidates for rtl-sdr,
  librtlsdr0 and libusb-1.0-0. It refreshes its own APT cache using configured
  host repository and trust settings, not the global APT index. No dpkg
  install, host package upgrade or package maintainer scripts are run.
- Staging keeps the existing receivers running. The candidate must pass
  synthetic POCSAG 512/1200/2400, FLEX and FLEX_NEXT tests through the
  application's parser, library resolution and USB descriptor comparison.
  A matching managed stack needs no restart.
- Activation changes the private runtime selection, then restarts local
  receiver pipelines without restarting the web service. All configured
  local pipelines must report ready for six consecutive checks spaced five
  seconds apart. If that fails, restore the previous selection and verify
  it. A power interruption during activation boots the previous runtime
  and the job attempts recovery rather than blindly using the candidate.
- **Restore previous runtime** is a deliberate receiver rollback. It does
  not change Git commits or restore an old message database. A failed
  application startup is not covered by automatic dependency rollback.

## Requirements and limits

Supported: native Debian-family arm64/amd64, normal non-root service
account, standard NZ Git/systemd installation, an enabled local receiver,
the existing build tools (git, cmake, C compiler, make, dpkg/apt tools),
working configured APT sources, network access to the repositories, and
sufficient private disk space. All required local receiver pipelines must
be ready before a dependency candidate is installed. Unknown/custom system
RTL executables or downgraded candidates are refused. A repository failure
leaves the existing runtime unchanged. System package manager permissions
are not expanded; a missing prerequisite or one-time initial host setup
still needs an administrator.

Private state lives under
`~/.local/state/nz-pager-monitor/dependencies/` for the service user.
The latest job is retained in `web-job.json`; logs are bounded and available
only through the platform-admin interface. Candidate and previous
stacks are kept for recovery; periodic disk-space review is recommended.

The update is user-triggered; it is not an unattended OS upgrade. Remote
SDR clients, Docker deployments, rtl_airband executable/libraries and
other host processes are not updated by this feature. Receiver readiness
does not prove actual radio coverage, correct payloads or independent
per-protocol dead-air supervision. Monitor authorised live reception
after an update.

## Recovery

If preparation fails, read the progress log and correct the reported
prerequisite before retrying. A failed candidate normally reports
**Candidate rejected; previous runtime restored** if receiver health
checks passed after rollback. If health cannot be confirmed, investigate
the receiver configuration/USB hardware. Select **Restore previous
runtime** when a previous stack is available.

If the web service cannot start or its journal is corrupted, use the
separate administrative recovery procedure in
[Build 014](UPGRADE_014.md) and the [NZ Git setup guide](UPGRADE_010.md).
Do not delete live databases, alter sudoers broadly, or remove the
selection or job journal during active maintenance. The console tools
refuse to overlap an active web job.

## Validation

Source regression tests include durable job state, restart continuation,
candidate rollback, interrupted activation, no-change behavior, manual
runtime rollback, malformed journal rejection, rootless APT configuration
and mutual exclusion with maintenance scripts. Native package downloads,
compilation, USB activation and actual RF reception still require acceptance
testing on the target installation.
