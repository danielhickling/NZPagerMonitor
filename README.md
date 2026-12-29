# NZ Pager Monitor

Real-time POCSAG and FLEX pager reception, message history and geographic display
adapted for authorised New Zealand paging networks.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![SQLite](https://img.shields.io/badge/SQLite-FTS5-003B57?logo=sqlite&logoColor=white)](https://sqlite.org)
[![NZ build](https://img.shields.io/badge/NZ%20build-20261229--034-blue)](docs/alnz/CHANGELOG_ALNZ.md)

**Current NZ Pager Monitor release: 20261229-034** · Imported upstream application version: 2.5.0

[Build 034: New Zealand regional settings](docs/alnz/UPGRADE_034.md) — select Auckland time (NZST/NZDT, automatic daylight saving) and New Zealand date/time locale.

[Build 033: SDR configuration and reliability](docs/alnz/UPGRADE_033.md) — validated RTL-FM options, safe Bias-T controls and serial-aware receiver recovery.

NZ Pager Monitor is an independently maintained customisation of
[Dj3ky/PagerMonitor](https://github.com/Dj3ky/PagerMonitor), rather than a
GitHub fork inheriting the upstream Git history. It retains the original
receiver, Node.js backend, React web interface and SQLite storage while
adding NZ-specific decoding and address handling.

The canonical repository is [NZPagerMonitor](https://github.com/danielhickling/NZPagerMonitor).
Historical release filenames and internal compatibility identifiers may still
contain ALNZ; existing installations do not need to be renamed or rebuilt
to use the new display name.

[Fresh Raspberry Pi setup](docs/alnz/FRESH_INSTALL.md) ·
[NZ Git migration and system updates](docs/alnz/UPGRADE_010.md) ·
[release changelog](docs/alnz/CHANGELOG_ALNZ.md) ·
[Upstream feature reference](README_UPSTREAM.md)

## Build 032: RF receiver commissioning

**Settings → SDR → RF Diagnostics** runs a temporary, per-receiver gain sweep
(14.4, 20.7 and 32.8 dB) or USB/sample-clock stability test from the web
interface. For a multi-receiver installation with unique USB serial numbers,
the selected receiver is intentionally paused while the others continue
reception. The job runs server-side, supports cancellation, and attempts to
restore and verify the original decoder pipeline. View spectrum and waterfall
summaries, relative noise/channel margins and a conditional gain suggestion;
export the last result as JSON. No gain or PPM changes are automatic.
See [Build 032](docs/alnz/UPGRADE_032.md).

## Build 031: callsign-prefixed GPS fixes

Recognise clean NZ POCSAG and FLEX reports containing a single callsign
followed by a complete degrees/decimal-minutes coordinate pair. Convert
the explicit reported coordinates directly, retaining the existing
NZ bounds checks and rejecting malformed coordinate reports.
See [Build 031](docs/alnz/UPGRADE_031.md).

## Build 030: Central-qualified NZ street names

Numbered address lookups now recognise equivalent road-type spellings
before the literal Central road qualifier, such as ST CENTRAL and STREET
CENTRAL. Retain the unit, house number, qualifier and locality and search
existing LINZ indexes without rebuilding. Exact/ambiguous match handling
is unchanged. See [Build 030](docs/alnz/UPGRADE_030.md).

## Build 029: local AI rejection diagnostics

Separate real-address fallback attempts from synthetic model tests. Show
actual model requests, accepted formatting repairs, original lookup blocks,
unchanged or invalid proposals and LINZ outcomes. Refresh aggregate activity
without calling the model or changing saved settings. No change to the
address acceptance policy. See [Build 029](docs/alnz/UPGRADE_029.md).

## Build 028: additional FENZ dispatch and ambulance status formats

Recognise clean NZ FLEX FENZ dispatches beginning with an incident type
instead of an appliance list, when a complete incident reference is present.
Extract the reported numbered address for offline LINZ lookup. Ambulance
Ref timelines can now omit the Unit prefix and/or receipt time, preserving
actual timestamps and showing dispatch-based intervals. See
[Build 028](docs/alnz/UPGRADE_028.md).

## Build 027: abbreviated ambulance job timelines

Recognise the six-milestone NZ ambulance `Unit: … Ref: … Rec'd: … Disp: …`
status format alongside the existing four-milestone Job # format. Expand
a message to see reported times and elapsed intervals, including actual
reported dispatch-to-arrival where dispatch is supplied. See
[Build 027](docs/alnz/UPGRADE_027.md).

## Build 026: ambulance callsigns, priority highlighting and station cover

Recognise alphabetic First Response Unit (FRU) callsigns in clean NZ POCSAG
ambulance headers, and retain the existing private MPDS reference lookup.
Colour the received priority text automatically, without changing the
original priority or the rest of the message. Recognise complete K25 station
cover messages using the received appliance and station names. See
[Build 026](docs/alnz/UPGRADE_026.md).

## Build 025: NZ paging format, event search and ambulance job timeline

Handle explicit standalone degrees/decimal-minutes GPS fixes, trim known
ambulance response-form fields from address queries, and recognise compound
FENZ unit addresses following building numbers. Exact LINZ matching remains
preferred; missing units may map to a clearly labelled approximate parent
property (a lettered street-number suffix is considered only if the parent
does not exist). Keep NZ pager mapping on the offline server.

The feed now has an exact FENZ event filter and **Search history** action;
the archive search accepts the same event numbers. Recognise clean
address-less ambulance reports and unambiguous joined priority/code
formats. Show reported job milestone times and elapsed intervals, without
inventing a dispatch time. Community CSV lookup may show the known base
code when its suffix is missing; TXT imports retain separately listed
suffixes. See [Build 025](docs/alnz/UPGRADE_025.md).

## Build 024: simplified ambulance reference import

Open **Settings → Site → MPDS Reference**, choose a CSV or supported
community TXT file and click **Import reference**. That action confirms
permission, validates the file, replaces the local reference and enables
interpretation. No mandatory edition/source fields, separate permission
checkbox or enable step for community files. Actual reference details may
be supplied optionally; unknown edition information is recorded as
unspecified. Unverified labels stay private and clearly identified.
See [simple import instructions](docs/alnz/UPGRADE_024.md).

## Build 023: NZ ambulance community reference (historical workflow)

The private **Settings → Site → MPDS Reference** page now accepts a
user-supplied, permission-confirmed copy of RadioWiki source text or a
versioned CSV. Preview exclusions before importing; duplicate codes and
uncertain descriptions are omitted. Community matches are labelled unverified,
and independently listed base/suffix components are never shown as an exact
full-code match. The public repository does not include the code table.
RESP, RESPA, ECP and HCP headers are supported alongside MPDS. The feed has
a category filter with counts of currently loaded messages, not incident
counts or historical statistics. See [community setup](docs/alnz/UPGRADE_023.md).

## Build 022: private, versioned MPDS reference

Open **Settings → Site → MPDS Reference** (NZ platform administrators).
Optionally recognise the determinant-code components in known NZ ambulance
POCSAG headers in the feed, search results and archive. Import an authorised
CSV with exact full codes, version and source to display supplied descriptions
beside the unchanged original messages. Unrecognised or unmatched codes and
suffixes are never guessed. The reference is initially empty, display is
disabled by default, and no clinical code table is bundled.

The reference lives in the private local settings database and is available
only to the signed-in platform administrator. It is not sent to notification
services, public feeds, remote receivers or AI. This is a display aid, not
clinical advice, dispatch prioritisation or a diagnosis. Existing receiver,
LINZ and local AI settings are unchanged.

See the [MPDS setup and CSV format guide](docs/alnz/UPGRADE_022.md).

## Build 021: local AI address punctuation compatibility

Accept ordinary commas between alphabetic address components in local AI
formatting repairs (for example, `12 Example Rd, Testville`). Normalize them
before evidence comparison and LINZ lookup. Numeric punctuation, extra
localities, changed address evidence and unknown results remain rejected.
Simplify the local model prompt and test the observed Ollama response.
Existing Ollama installation, model, settings and receiver configuration are
unchanged. Install through **Settings → System → Update**, then repeat
the fictional test under **Settings → Site → AI Geocode**.

## Build 020: optional local AI address assistance

Open **Settings → Site → AI Geocode** with New Zealand selected as the
geocoding country. The NZ-specific panel replaces the inherited cloud
provider options for NZ. Optional Ollama address-format assistance runs
only after the existing NZ parsers and offline LINZ cannot map an eligible
numbered address. A constrained, evidence-preserving repair must produce a
unique local LINZ address match; resulting pins are explicitly approximate.
No raw pager narrative is sent to the model, and inference does not delay
normal reception or notifications. Disabled by default; no database schema
change. No new dependency is installed by the web updater.

See the [one-time local Ollama setup and limitations](docs/alnz/UPGRADE_020.md).

## Build 019: update changelog and service restart confirmation

Open **Settings → System → Update** for a changelog preview of every newer
numbered build since the running release, newest first, plus the installed
release notes and a full GitHub changelog link. The preview is read from the
exact candidate commit on the canonical public NZ repository; it is optional
and never bypasses or blocks normal update validation.

Fix the misleading restart error when systemd terminates its synchronous
restart helper while shutting down Pager Monitor. Startup of the intended
commit confirms the update and resumes selected receiver maintenance. Recent
matching legacy restart errors can be reconciled automatically. A verified
staged application that genuinely has not restarted can be retried from the
System Update page, using the existing narrowly scoped restart permission.
No change to receiver configuration, database, or sudoers is required.

See the [Build 019 update guide](docs/alnz/UPGRADE_019.md).

## Build 018: consolidated system health and notifications

Open **Settings → System → System Health** for receiver and per-protocol
supervision, decoder quality, restart counts, application and dependency
versions, host temperature, CPU, memory, disk and Pi power status, aggregate
geocoding results, and read-only SQLite quick checks. The dashboard refreshes
automatically; unavailable measurements are not treated as healthy.

External health notifications are **disabled by default**. A platform
administrator can choose event categories, thresholds and explicitly approved
destinations: their account email, registered browser/Android devices,
organisation Discord integration or one existing organisation webhook. Alerts
contain health metadata only, not decoded pager messages or addresses.
Outage/restoration transitions and delivery results are retained in bounded
history; intentional stops and web maintenance do not trigger outage alerts.

See the [Build 018 health setup and limitations](docs/alnz/UPGRADE_018.md).
Install using **Settings → System → Update** on a canonical NZ installation.

## Build 017: independent protocol supervision

**Settings → SDR → Protocol Supervision** monitors accepted decoder output for
each configured local receiver, frequency and protocol independently. FLEX_NEXT
is counted as FLEX; a POCSAG message cannot reset a FLEX timer. Duplicate,
filtered and accepted empty/tone pages still count as decoder activity.

All rules are disabled on upgrade. Enable only the protocols expected to
carry regular traffic on each receiver, and choose a suitable timeout (5–10,080
minutes). The live status bar and browser sounds indicate an outage and
restoration. Supervision history persists across service restarts, with up to
200 recent events retained for 30 days.

Optional, rate-limited restart applies only to the affected local rtl_fm
receiver (one request per outage, at least 30 minutes apart and no more
than three requests in 24 hours). Automatic restart is off by default. Web
updates automatically suspend supervision; a timed maintenance pause is
also available. No remote or voice/airband receiver is automatically restarted
by this feature. Existing source-wide Dead Air checks remain independent.

Silence is not proof of an RF fault. See the [Build 017 setup and limitations](docs/alnz/UPGRADE_017.md).

## Build 016: dependency update help-probe compatibility

Fix receiver maintenance failing immediately after the private APT refresh
with `multimon-ng failed (2)`. Upstream multimon-ng 1.3.1 and 1.6.1
intentionally exit with code 2 for `-h`. The updater now recognises that
informational exit only when the actual version, demodulator list and usage
banner are present. All candidate version, downgrade, synthetic decoder,
library and receiver activation checks remain enabled. Update through the
System page, leaving receiver dependencies selected.

## Build 015: full application and receiver updates from the web interface

On supported native Debian-family arm64/amd64 installations, open
**Settings → System → Update**. **Update Now** updates the NZ application and,
by default, its receiver dependencies. Leave **Include receiver dependency
updates** checked. **Update dependencies** also works when the application
is already current; **Restore previous runtime** reverses a receiver
dependency activation. No separate SSH command is required for routine
updates.

The server retains progress in a private journal, so closing the browser
does not stop maintenance. The application update is staged and backed up,
then the service restarts and resumes the dependency phase. Dependency
preparation uses an unprivileged, private APT index/cache with the host's
configured repositories and trust settings, plus the latest stable numeric
multimon-ng tag from its official repository. The existing reception continues
during preparation. The candidate must pass the Build 014 synthetic POCSAG
and FLEX/FLEX_NEXT decoder-to-parser checks, native library resolution and
USB enumeration; then only local receiver pipelines restart. The previous
runtime is restored automatically if pipeline health verification fails.
An interrupted activation starts the previous runtime rather than trusting an
unverified candidate.

No system packages are installed or upgraded; no additional sudo permission
is needed. The existing scoped service restart permission remains necessary
for application updates. Remote clients, Docker, rtl_airband binaries and
system-wide libraries remain unchanged. The checks are not a live RF test.

See [Build 015 web update and recovery guide](docs/alnz/UPGRADE_015.md).
[Build 014 interactive maintenance](docs/alnz/UPGRADE_014.md) remains an
optional console recovery workflow.

## Build 013: FLEX_NEXT decoder compatibility

Support the timestamped [multimon-ng 1.6.1 FLEX_NEXT output format](https://github.com/EliasOenal/multimon-ng/blob/1.6.1/demod_flex_next.c#L44-L52)
as well as the older format. The previous parser discarded the new records.
Supported pages retain the existing FLEX protocol label, primary CAPCODE and
raw decoder line; numeric, short/tone and group pages are recognised. Mark
incomplete link fragments as partial and do not auto-geocode them. Existing
POCSAG handling and receiver settings are unchanged. No dependency upgrade
or historical message backfill is performed. Install via the NZ System Update.

## Build 012: receiver health and dependency preflight

Settings → SDR → Receiver Health displays local pipeline status, configured
receiver identity, host health and historical aggregate decoder counts, including
empty/suspect/duplicate records and watchdog/failure events. Hourly counters
persist across process restarts and retain up to 168 UTC-hour buckets, bounded
to 50,000 rows. They contain no message text or CAPCODEs and are not RF BER or
signal-strength measurements. A quiet channel is not treated as a fault.

Settings → System → Update → Check dependencies shows executable paths, installed
versions where reported, cached distribution package candidates and whether
the installed multimon-ng advertises FLEX_NEXT. This preflight is read-only and
does not refresh package lists, install packages or grant privileges. Actual
dependency maintenance is available from the System Update page in Build 015. See the
[Build 012 guide](docs/alnz/UPGRADE_012.md).

## Build 011: numbered state-highway intersections

NZ POCSAG intersection messages now recognise explicit numbered state
highways, such as `SH 30`, `SH30`, `STATE HIGHWAY 30` and lettered routes
such as `SH 2A`. Either road can be a numbered highway, with the original
reported locality retained. The existing LINZ junction geometry and
ambiguity checks are unchanged. Ordinary numbered/unit addresses and
FLEX/FENZ are unaffected. If already migrated to NZ Git, install through
Settings → System → Update; otherwise follow the one-time migration guide.

## Build 010: NZ Git updates

Settings → System → Update now checks and installs only the maintained
NZPagerMonitor main branch, with server-side Git access, a clean checkout
requirement, fast-forward protection, staged builds/regression tests and
SQLite backups. Existing manually patched installations require the
[one-time NZ Git migration](docs/alnz/UPGRADE_010.md). No OS or receiver
software upgrades occur. Remote client and Docker automatic updates remain
disabled pending separate validation.

## Build 009 improvements

Protocol-aware retransmission deduplication, conservative local FLEX_NEXT
multipart joining, optional scoped test-traffic filtering, exact offline
POCSAG street references, additional FENZ street abbreviations, receiver
diagnostics, expanded CSV export and unidentified CAPCODE review.
See the [Build 009 guide](docs/alnz/UPGRADE_009.md) for safeguards, configuration
and installation. The synthetic suite passed; the live Pi and production
frontend build still require validation.

## What is different from upstream PagerMonitor?

The NZ Pager Monitor refinements below are relative to the application's imported upstream
snapshot, not a claim that every feature is absent from all newer upstream
releases.

| Area | NZ Pager Monitor behaviour |
| --- | --- |
| **FLEX decoding** | Recognises multimon-ng `FLEX_NEXT` output and normalises it to the existing FLEX message model. Retains POCSAG 512, 1200 and 2400 support. |
| **NZ offline geocoding** | Uses local Land Information New Zealand (LINZ) address and road-section indexes for NZ server-side forward geocoding. No Nominatim, HERE or AI service is required for this lookup path. |
| **FENZ dispatch formats** | Extracts address candidates from structured NZ Fire and Emergency messages; handles event codes, appliance lists, street abbreviations, cross streets and supported embedded coordinates. |
| **POCSAG dispatch formats** | Separately parses NZ `Flat/Unit:` fields, ordinary addresses, road junctions, omitted street suffixes and unit/property references. |
| **Intersection lookup** | Validates intersections against LINZ road geometry, not just street name similarity. Rejects conflicting junctions. |
| **Location accuracy** | Identifies street reference and main-property fallback pins as approximate; prevents an approximate result replacing a verified pin. |
| **Feed and map filters** | Separates FLEX and POCSAG (including baud-specific filters), allows marker expiry and latest-per-RIC or incident-reference grouping, and preserves a frozen feed while paused. |
| **CAPCODE input** | Corrected multi-code entry with commas, newlines and paste; preserves leading zeroes. |
| **SQLite maintenance** | Repairs and maintains external-content FTS5 search indexes on message changes, deletion and archiving. Delete ALL live messages retains archives, aliases and configuration. |
| **Deployment** | Numbered NZ Pager Monitor releases, hash-guarded upgrades, database backups, staged frontend builds where needed, service health checks and synthetic regression tests. |

The upstream serial-based multiple-SDR configuration, authenticated web
interface, aliases, groups, message highlighting, filtering, WebSocket
feed, archive and optional remote receiver client are retained.

## New Zealand location handling

Set the geocoding country to **nz** in Admin → Site Settings.
For the header and browser tab, set **Site name** to **NZ Pager Monitor**
and save the site settings. This is a configurable display name, so no
service restart or database migration is needed.

### FLEX / FENZ

- Recognise common FENZ incident prefixes and road types, including GLD/GLADE
  and LINE.
- Separate numbered addresses, cross-street fields and supported embedded XY
  coordinates from other incident information. Validate coordinates against
  local road data rather than accepting damaged data blindly.
- Resolve cross-street-only incidents to a unique verified road junction.
- Where a clean street-only message omits the house number, use an exact,
  unique No. 1 LINZ address or the lowest unique plain positive house
  number on that road in the reported locality. Label the result as an
  **approximate street reference**, not the incident address.
- Refuse this fallback for unmatched explicit house numbers or ambiguous
  locations.

### POCSAG / ambulance-style addresses

- Preserve original message text while interpreting the labelled
  `Flat/Unit:` address separately from the medical or dispatch text.
- Normalise common numbered-address formats and street abbreviations.
- Resolve road pairs separated by `&` or `/` using local road geometry.
- Check recognised suffixes when the second street type is omitted, only
  in the stated locality and only for a unique verified intersection.
- If an explicit road pair cannot be matched in the reported suburb, permit
  a unique district-level junction within 500 metres of a named road
  section associated with that locality. Do not combine this fallback
  with suffix inference.
- Look up an individual flat/unit first. If LINZ has no exact unit, allow
  a unique main-property lookup in the same locality. For example, a
  fictional `25 /100 EXAMPLE ROAD EXAMPLE SUBURB` can be mapped to the
  main property at number 100 if the unit is missing. The original unit
  number remains in the message.

A missing or ambiguous result stays unmapped by the offline resolver.
Approximate references are marked separately in the UI and are excluded
from heat density and precise notification coordinates. New messages and
manual Re-geocode use updated lookup rules; existing history is not
automatically re-geocoded.

## Typical receiver and software setup

```text
RTL-SDR receivers → rtl_fm → multimon-ng → Node.js / SQLite
                                      └→ indexed LINZ geocoding
                                                   ↓
                                         WebSocket → web dashboard
```

The application supports a Linux host with an RTL-SDR receiver, a compatible
multimon-ng build, Node.js, Python and SQLite. The browser interface uses
React and Vite. Choose appropriate receiver and decoder settings for your
authorised local service; installation-specific tuning and hardware
identifiers should be kept in private configuration. The native deployment
runs under systemd as a non-root service user.

## Installation and updates

### New Raspberry Pi

Use the [fresh-install guide](docs/alnz/FRESH_INSTALL.md). It covers
dependencies, authorised source access, frontend compilation, private
configuration, LINZ indexes, serial-based dual receivers and systemd.

For NZ offline mapping, obtain the separately licensed LINZ **NZ Addresses**
and **NZ Addresses: Road Sections** datasets as WGS84 (EPSG:4326) CSV ZIP
exports. The included Python helpers build local SQLite indexes; the
datasets and generated databases are not part of this repository.

### Existing NZ Pager Monitor installation

For Build 010, use the [NZ Git migration and update guide](docs/alnz/UPGRADE_010.md).
The old upstream checkout and all private runtime data are backed up during
the one-time migration. Once the canonical NZ checkout is installed, use
Settings → System → Update (or the guarded `bash update.sh` over SSH).

**Do not change an old upstream checkout's origin and pull/reset, overwrite
a running receiver, or use an upstream update script.** GitHub is the source
of truth for the application, not a backup of receiver settings or messages.

## Verification

Run the NZ Pager Monitor source and synthetic regression suite from a clean development
checkout:

```bash
bash tests/alnz/run.sh
```

The checks cover parser scope, FLEX_NEXT, offline address and junction
resolution, unit/property fallback, SQLite FTS5 maintenance, map accuracy
and grouping, feed pause and CAPCODE entry. See
[test results](docs/alnz/TEST_RESULTS.txt).

The regression tests confirm synthetic source behaviour, not an independently
validated dispatch system. Commission each deployment privately before use.

## Documentation

- [Fresh installation](docs/alnz/FRESH_INSTALL.md)
- [NZ Pager Monitor change history](docs/alnz/CHANGELOG_ALNZ.md)
- [Upgrade 004](docs/alnz/UPGRADE_004.md) · [005](docs/alnz/UPGRADE_005.md) · [006](docs/alnz/UPGRADE_006.md) · [007](docs/alnz/UPGRADE_007.md) · [008](docs/alnz/UPGRADE_008.md) · [009](docs/alnz/UPGRADE_009.md) · [010](docs/alnz/UPGRADE_010.md)
- [Source provenance and Git workflow](README_ALNZ.md)
- [Imported upstream feature reference](README_UPSTREAM.md)
- [Original upstream changelog](CHANGELOG.md)

The upstream installation and Docker documents are retained as reference.
NZ-specific changes are commissioned on the native Raspberry Pi/systemd
deployment; the upstream container and remote-client workflows have not
been separately revalidated for this release.

## Privacy and intended use

Only receive, process and retain traffic within your authorisation. Restrict
the web interface and database to authorised users and keep raw messages,
addresses, aliases, credentials, environment files and receiver-specific
configuration out of Git. NZ backend lookup uses local indexes, but map
tiles, notifications and other optional application features may still
require network access.

PagerMonitor is a monitoring and analysis tool, not a certified emergency
dispatch or life-safety system. Approximate points are references, not
verified incident locations.

## Attribution and licence

Based on [Dj3ky/PagerMonitor](https://github.com/Dj3ky/PagerMonitor), MIT;
original copyright and [LICENSE](LICENSE) retained. NZ Pager Monitor development
is maintained in this repository.

Address and road-section data: **Toitū Te Whenua Land Information New Zealand
(LINZ)**, NZ Addresses and NZ Addresses: Road Sections, CC BY 4.0. Dataset
attribution is retained in the local indexes; obtain the original data
separately from the LINZ Data Service.
