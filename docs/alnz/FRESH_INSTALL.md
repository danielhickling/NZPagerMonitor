# NZ Pager Monitor — fresh installation (development instructions)

Release: ALNZ_PagerMonitor_20261224-008. Upstream application: 2.5.0.
Target: a **new** Raspberry Pi (Debian 13 arm64 / Pi 5), configured separately
from the working receiver. Commands are a manual installation guide, not a
verified end-to-end installer. The Build 008 controlled upgrade, regression checks and frontend compilation passed on the existing Pi; a new installation has not been independently commissioned.

Do not copy over an existing working installation, run the upstream update
scripts, delete your database, or use this as a live upgrade. Retain access to
your current receiver until a separate installation passes commissioning.
Only receive and process messages within your authorization. Restrict access
to the monitor and treat decoded messages, logs and location data as private.
This is not a validated emergency dispatch or life-safety system.

## 1. Prepare the fresh Pi

Log in as the normal service user (for example alarmnz), not root. The
previous working receiver used Node 20.19.2/npm 9.2.0, multimon-ng 1.3.1
(with FLEX_NEXT), Debian 13 and rtl-sdr 2.0.2. Confirm your installed versions
and FLEX_NEXT support rather than assume a distribution package has it.

```bash
sudo apt update
sudo apt install -y git unzip python3 sqlite3 nodejs npm build-essential pkg-config rtl-sdr multimon-ng
node -v
npm -v
multimon-ng -h
sudo timedatectl set-timezone Pacific/Auckland
```

If FLEX_NEXT is missing from Available demodulators, stop here: install a
reviewed multimon-ng build with FLEX_NEXT before commissioning. Do not enable
both FLEX and FLEX_NEXT for one stream. This release does not vendor decoder
binaries. The package installation needs access to the Debian repositories;
the following npm build also needs registry access. Check the npm output
for engine/dependency errors; the lockfiles are retained from the source export.

## 2. Obtain the release source

For a new development or fresh installation checkout, the private GitHub
repository is the canonical source. If your Git client has authorised access,
clone into a new directory:

```bash
cd ~
git clone https://github.com/danielhickling/ALNZPagerMonitor.git pagermonitor
cd ~/pagermonitor
bash tests/alnz/run.sh
```

Check the checked-out release against this guide. Alternatively, use the
matching numbered bundle as described below. Choose only one method.

Extract the release ZIP on your Windows computer. Copy its .bundle file to
the new Pi (for example use SCP with the Pi's actual username and IP).
From the Pi home directory, create a new Git checkout:

```bash
cd ~
git clone ALNZ_PagerMonitor_20261224-008.bundle pagermonitor
cd ~/pagermonitor
git checkout main
git log -2 --oneline
bash tests/alnz/run.sh
```

The clone must be into a new directory. Do not use this command to replace
an existing checkout. The package contains no live .env, databases or aliases.

## 3. Build dependencies and web interface

```bash
cd ~/pagermonitor/backend
npm ci --omit=dev
cd ~/pagermonitor/frontend
npm ci
npm run build
test -f dist/index.html
```

Stop if any command fails. The Build 008 frontend build succeeded during the live upgrade on the existing Pi; a fresh dependency installation has not been independently verified.
Do not run npm with sudo. Build the frontend before starting the server.

## 4. Set up offline New Zealand address data

Obtain the LINZ NZ Addresses and NZ Addresses Road Sections datasets as
CSV ZIP downloads, in WGS84/EPSG:4326. Upload the two archives to
~/pagermonitor/backend/data/linz/. These are not included in the release.
Their names in the example correspond to the previous working installation;
substitute your actual downloaded filenames.

```bash
cd ~/pagermonitor/backend/data/linz
python3 -m unittest -v test_nz_linz
python3 nz_linz.py build linz-lds-nz-addresses-CSV.zip nz_addresses.db
python3 nz_road_intersections.py build nz-road-sections.zip nz_road_sections.db
sqlite3 -readonly nz_addresses.db "PRAGMA quick_check;"
sqlite3 -readonly nz_road_sections.db "PRAGMA quick_check;"
```

Both checks should report ok. Build the databases as the normal service
user so that it can read them. Keep the LINZ attribution (CC BY 4.0).
Do not attempt to import ZIP files with a different CSV schema or projection.
The NZ forward-geocoding implementation is offline-only at country code nz;
the old OSM street download is not needed for this path. Exact-address
ambiguities and unsupported intersections intentionally remain unmapped
rather than guessing. Other application functions can still access the internet.

## 5. Create a private server configuration

On a NEW installation only, create backend/.env from the upstream template.
Initially disable the receiver to commission the web interface first.

```bash
cd ~/pagermonitor/backend
test ! -e .env && install -m 600 .env.example .env
nano .env
```

Set:
```ini
DISABLE_SDR=true
PORT=3000
HOST=0.0.0.0
DB_PATH=./data/pagermonitor.db
```

HOST=0.0.0.0 permits LAN access; use only on a restricted trusted network.
No public port forwarding. Prefer a secure VPN or TLS proxy if remote
access is needed. Do not enable public mode or external notification relays
by default. Keep any credentials out of Git and do not disclose journal
lines containing the initial generated administrator password.

Run the backend in the foreground for a first test:
```bash
cd ~/pagermonitor/backend
node src/index.js
```
Open http://<new-pi-ip>:3000 on your trusted LAN, log in with the initial
admin credentials shown locally in the console, and change the password.
Set Admin → Site Settings → Site name to NZ Pager Monitor. Save the name.
Set the Geocoding country code to nz and save.
Use the server-default timezone (Pacific/Auckland was set above) and the
browser-default date/time locale, since this imported UI does not offer
explicit NZ entries. Keep the browser/OS locale appropriate for NZ. Press
Ctrl+C in the terminal when done.

## 6. Commission the receivers

With the backend stopped, connect only the two authorized receivers and
verify their identities:
```bash
lsusb
timeout -s INT 10s rtl_test -d 0
timeout -s INT 10s rtl_test -d 1
```
A timeout after the requested duration is expected. Record the actual unique
serials; USB indexes can change. Do not rewrite EEPROMs as part of setup.
If an RTL device is busy or cannot be opened, diagnose USB permissions or
driver ownership before proceeding rather than run the backend as root.

Edit backend/.env and set DISABLE_SDR=false (SDR Control is hidden while it
is true). Set the initial single-receiver configuration as follows:
```ini
RTL_FM_FREQ=157.925M
RTL_FM_MODULATION=fm
RTL_FM_SAMPLE_RATE=22050
RTL_FM_GAIN=20.7
RTL_FM_PPM=0
RTL_FM_SQUELCH=0
MULTIMON_PROTOCOLS=POCSAG512 POCSAG1200 POCSAG2400 FLEX_NEXT
```
Adjust the initial device index to the correct connected receiver before
running. Restart the foreground backend, log in, go to Admin → SDR Control,
and enable Multiple SDR dongles. Select each physical receiver by its
unique serial. Configure one at 157.925M and the other at 157.950M,
both in single (rtl_fm) mode, FM, sample rate 22050, squelch 0, PPM 0,
and the protocols listed above. Start at gain 20.7 dB and tune each receiver
based on decode quality, not just signal level; this is not a measured
optimal gain. Apply & Restart Pipeline. The app stores these dongle
configurations in the local database.

Verify receipt of authorized test traffic, check the Feed, verify maps against
known test locations, and check for empty or garbled samples. Use a suitable
antenna for the frequency. A silent interval alone does not indicate failure.
Leave geocoding country nz and avoid the OSM download tool. Once verified,
stop the foreground process using Ctrl+C.

## 7. Install the service (fresh machine only)

Use a scoped systemd service running as the ordinary user, without adding
the broad passwordless sudo rule from the upstream installer.
If the service already exists, stop and plan a separate migration instead.

```bash
cd ~/pagermonitor
if systemctl cat pagermonitor.service >/dev/null 2>&1; then
  echo "Existing service detected — do not continue."
else
  cat > /tmp/alnz-pagermonitor.service <<SERVICE
[Unit]
Description=NZ Pager Monitor
After=network.target
Wants=network.target

[Service]
Type=simple
User=$(id -un)
Group=$(id -gn)
WorkingDirectory=$PWD/backend
EnvironmentFile=$PWD/backend/.env
ExecStart=$(command -v node) src/index.js
Restart=on-failure
RestartSec=10
UMask=0077

[Install]
WantedBy=multi-user.target
SERVICE
  sudo install -m 644 /tmp/alnz-pagermonitor.service /etc/systemd/system/pagermonitor.service
  rm /tmp/alnz-pagermonitor.service
  sudo systemctl daemon-reload
  sudo systemctl enable --now pagermonitor
fi
```

This example assumes the default home-directory checkout path without spaces
and a system-installed Node executable. Run as the normal service user.
Check service health, then after a planned reboot repeat the checks:
```bash
systemctl is-active pagermonitor
systemctl is-enabled pagermonitor
ps -eo pid,args | grep -E '[r]tl_fm|[m]ultimon-ng'
sudo journalctl -u pagermonitor -n 30 --no-pager
```
Review logs locally; redact credentials and message text before sharing.
Do not use the web updater or upstream update script on this custom build.
Build 004 repairs and maintains the external-content FTS5 index, including
Delete ALL live messages. The archive is intentionally retained.

## 8. Backups and upgrades

Set up local encrypted backups of the service user's live .env, both
SQLite databases using SQLite's .backup command or an application backup,
and any local alias/receiver settings. Retain the separately imported LINZ
indexes or their original archives. Test restoration on a separate machine.
Neither source Git nor this distribution is a substitute for live backups.
For a matching Build 007 installation, see [the Build 008 upgrade guide](UPGRADE_008.md). For older builds, use the matching staged upgrade sequence in the [release changelog](CHANGELOG_ALNZ.md).
