# NZ Pager Monitor — Build 20261226-014

## Scope

Build 014 adds a guided dependency update for **native Debian-family systemd
installs on arm64/amd64**. It does not change the host's installed packages,
kernel, Node.js, npm, Python, rtl_airband, remote clients, Docker, receiver
settings or SQLite data. Existing deployments start on their original system
tools. No new sudoers permission is required beyond the normal scoped
PagerMonitor service restart. The interactive operator needs permission to
refresh APT indexes using normal sudo. Do not grant the web service broad
APT, Git, compiler, filesystem or shell access via sudo.

The maintained runtime consists of:
- multimon-ng built from the highest stable numeric upstream tag
  (`X.Y.Z` or `vX.Y.Z`, no development branch or prerelease tags). The
  exact tag object and peeled commit are recorded. HTTPS Git transport
  and the official project are trusted; the script does not verify a
  separate maintainer tag signature.
- rtl_fm and rtl_test from the configured native `rtl-sdr` APT package
  candidate, with private `librtlsdr0` and `libusb-1.0-0` candidates.
  APT uses the host's configured trusted repositories and preferences.
  These are distribution candidates, not necessarily the newest upstream
  RTL-SDR source versions. The existing host USB/udev rules and other system
  dependencies are still required. No dpkg package installation is performed.

The stack is used only by the local PagerMonitor receiver processes. Other
applications and shell commands continue using system tools. The decoder
build and package downloads run as the service user; trusted upstream source
and packages execute with that user's ordinary permissions, not as root.

## Install Build 014 first

Already migrated hosts: **Admin → System → Update**, then refresh the browser.
For a new checkout, use the existing service and [NZ migration instructions](UPGRADE_010.md).
Connect via SSH as the same normal account that runs PagerMonitor and enter
your checkout (adjust the path to suit your installation).

```bash
cd ~/pagermonitor
bash tools/nz/update-dependencies.sh --check
```

Check mode queries upstream numeric tags and existing local APT indexes;
it does not download, compile, install, activate or refresh packages. Current
service and local receiver pipelines must be healthy. APT candidates are
validated against active and installed versions; a downgrade, moved tag,
unknown custom RTL binary, missing package or network error refuses the update.
The service and CLI should use the same normal PATH for original system tools.

### Apply the update

Prerequisites: current supported Node.js and existing application dependencies,
Git, curl, Bash, flock, standard Debian APT/dpkg tools, ldd, C compiler, make
and CMake. If missing, install the missing build tools using your usual
administrative process first (e.g. `sudo apt install build-essential cmake`).
The updater never installs build tools automatically.

```bash
cd ~/pagermonitor
bash tools/nz/update-dependencies.sh --apply
```

Review the confirmation and enter y. Only APT index refresh and the normal
systemd restart require sudo. APT refresh fails closed on repository errors.
The staging process may take several minutes and uses two build jobs. Existing
receivers remain running during staging. It downloads exact native package
versions from APT, verifies their identity, extracts them without maintainer
scripts, builds the decoder and gen-ng as the normal account, and checks:

1. Tag object/commit and reported decoder version/capability.
2. Real candidate decoder receiving local synthetic files via stdin using the
   same protocol options and shared line parser as the application. Verify
   exact CAPCODE, function, protocol and complete test payload for all three
   POCSAG rates, FLEX and FLEX_NEXT. Repeat with the previous generator if
   available. No RF transmission, playback, live database or paging content
   is involved.
3. Candidate SDR executable/library resolution and CLI, then compare device
   descriptor enumeration with the current runtime using a deliberately
   impossible device selector.
4. Atomic selection and service restart only after the above tests pass.
   Verify the expected application Git commit and runtime identity, and all
   configured local receiver pipelines continuously ready across six checks
   spaced five seconds apart. If activation fails, restore the previous
   selection, restart and verify its health.

Once already on Build 014, the optional combined application-and-dependencies
workflow is:

```bash
cd ~/pagermonitor
bash update.sh --with-dependencies
```

This installs the application normally, checks its startup commit, then
invokes dependency maintenance with its own confirmation. It intentionally
does not run from the web service, grant passwordless APT access, or update
dependencies silently with normal application code updates. Choosing not to
apply a dependency candidate does not undo a successful application update.
A matching managed stack is skipped without a dependency restart.

## Check and confirm

Admin → System → Update → Check dependencies displays the running runtime,
source tag/commit, managed package versions and actual executable paths.
The separate APT table still describes the underlying host packages; it will
not change merely because a private stack was selected.

This verifies local decoder functionality and pipeline health, not antenna
quality, a live on-air message rate or all possible protocol variants. After
activation, confirm authorised live reception with aggregate protocol counts
in the application. No synthetic test messages are inserted into the live DB.

## Rollback

The previous stack or original system tools is retained. To restore it:

```bash
cd ~/pagermonitor
bash tools/nz/update-dependencies.sh --rollback
```

This changes only the dependency selection and restarts PagerMonitor;
it does not revert the application, databases, aliases or receiver settings.
Old accepted stack directories are retained; there is no automatic pruning.
After an abrupt power failure during activation, the durable pending marker
prevents another update until rollback/recovery. It does not automatically
schedule another restart following a power loss. Use the rollback command even
if the service is stopped.

In an exceptional case where the selection file itself is damaged or the
rollback command cannot run, recover the original system dependency selection
from a local/SSH console as the service user, with other updates stopped:

```bash
cd ~/pagermonitor
mv ~/.local/state/nz-pager-monitor/dependencies/selection.json \
   ~/.local/state/nz-pager-monitor/dependencies/selection.json.recovery-$(date +%s)
sudo systemctl restart pagermonitor
sudo systemctl status pagermonitor --no-pager
```

The move retains the damaged pointer for inspection. It does not delete
the private stack directories. If the selection file is absent no move is
needed; the application uses system tools. Do not remove the actual system
decoder or its libraries while keeping them as a rollback target.

Dependency update logs and inventory are for the local administrator. Keep
local host details private when reporting problems. Build 014 does not yet
implement the separate per-protocol dead-air supervision planned for Build 015.
