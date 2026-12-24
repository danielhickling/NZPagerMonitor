# NZ Pager Monitor Build 009 — reception diagnostics and address improvements

This source release is for the matching Build 008 runtime. No production
database, aliases, receiver recordings, credentials, or LINZ data are included.
The upgrade adds nullable receiver/provenance columns to the live and archive
SQLite databases without deleting historical messages.

## Install on the existing Raspberry Pi

Download the release ZIP to your Windows PC, then in **Windows PowerShell**
(adjust the local path if needed):

```powershell
scp "C:\Temp\NZ_PagerMonitor_20261224-009.zip" SERVICE_USER@PI_IP:~/
```

Replace SERVICE_USER and PI_IP with the correct local account and address. Do not run Windows paths in a Pi shell.

On the Pi, as the normal service user:

```bash
cd ~
unzip NZ_PagerMonitor_20261224-009.zip -d NZ_PagerMonitor_20261224-009
cd NZ_PagerMonitor_20261224-009/pagermonitor
bash tools/alnz/apply-build-009.sh ~/pagermonitor --check
bash tools/alnz/apply-build-009.sh ~/pagermonitor
```

Stop if a hash check fails. The script runs synthetic regression tests using
the Pi's SQLite driver and builds the frontend in staging before stopping
reception. It makes private source/build and consistent SQLite backups and
checks the health endpoint after restarting. Do not use an upstream updater
or overwrite the live directory with a Git checkout. Hard-refresh Chrome.

## What's new

- Deduplication separates exact protocol, function bits and CAPCODE, and
  distinguishes multipart state. Updates are guarded against a database
  protocol/function mismatch. Existing mismatched historical records are
  not retroactively changed. Recurring test texts are eligible for exact
  dedup only, rather than fuzzy matching between changing sequence values.
- Local FLEX_NEXT, two-part FENZ messages: same receiver, frequency, CAPCODE,
  phase and bounded frame/time sequence, plus identical explicit incident
  identifier on both parts, are required by default. The first record remains
  in history; the second may contain joined text and both original raw lines.
  Missing or conflicting evidence leaves the pages separate. No raw RF
  link-layer reconstruction or repair of missing text is attempted.
- Optional `NZ_FLEX_MULTIPART_INFER=true` in backend/.env enables a stricter
  next-frame heuristic where only the second part contains an incident ID.
  Inferred rows are identified in the feed and export and are not automatically
  geocoded. Leave this off until you review representative pages. To disable
  all new multipart joining use `NZ_FLEX_MULTIPART=false`. Restart the service
  after changes. Remote client multipart reconstruction is not included.
- Feed Filter → Recurring test traffic: enter one or more CAPCODEs, for example
  a known network-test address. Only listed addresses with a whole-word test,
  testing, heartbeat, keepalive, poll or polling keyword are hidden. All records
  remain in the database; nonmatching pages on the same address remain visible.
  No addresses are preconfigured. This filter also applies to notifications
  generated through the normal feed fan-out.
- NZ POCSAG labelled, unnumbered street-only pages can use the exact same
  offline unique No. 1 or lowest plain positive LINZ address reference as FENZ.
  References are approximate, not incident addresses. Ambiguous matches, unit
  numbers, intersections, unsupported highways and explicit numbered addresses
  are not converted to a street-reference fallback.
- FENZ: recognise additional conservative road type abbreviations; existing
  exact LINZ constraints remain in place. No fuzzy facility-name or truncated
  locality guessing.
- Database Tools → Receiver decoding since server start: decoded/empty/suspect/
  multipart/joined/deduped/stored counters by source, frequency and protocol.
  These describe decoder output, not signal power or RF BER. Counters reset
  at server restart; tone-only messages may legitimately have no text.
- Database Tools → CSV export: effective current organization alias, receiver
  ID/name, recorded serial and frequency, coordinates, location precision and
  multipart status. Historical unknown values remain blank, not inferred from
  today's receiver tuning. A CSV may contain sensitive paging information;
  retain it privately and import text fields as text in spreadsheet software.
- Aliases → Unidentified CAPCODEs: platform administrator can review up to
  100 busiest codes missing from the active organization's aliases over the
  last seven days and select a code to add an alias manually.

## Verification and limitations

Source-level JavaScript/Python synthetic regression checks are available with
`bash tests/alnz/run.sh`. The Pi installer also builds the frontend with the
existing installed dependencies before making changes. This work does not
validate live RF conditions, reception quality, LINZ coverage, or accuracy of
any inferred multipart pair. Do not use the application as a substitute for
official dispatch information.

No historical records are automatically re-geocoded, relabelled or deleted.
