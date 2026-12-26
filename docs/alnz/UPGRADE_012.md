# NZ Pager Monitor Build 20261225-012

Install through **Admin → System → Update** on an already migrated NZ Git
checkout. Use the existing guarded native updater, which stages the frontend,
runs the synthetic regression suite and backs up the database. If not migrated,
follow [Build 010's migration guide](UPGRADE_010.md).

## Receiver Health

Open **Admin → SDR → Receiver Health** (platform administrators only).

- Current local pipeline status is reported from the running process and
  audio-stream watchdog, not from the time since a paging message was received.
  Gain/PPM fields are the arguments supplied to the receiver process, not
  measurements. A configured serial is not proof that it is currently attached.
- Remote receiver status is the latest client report. Missing data stays
  unavailable; local host metrics do not describe a remote machine.
- Select the last 24 or 168 UTC-hour buckets (including the current partial
  hour). Counts are logged before deduplication. Empty tone-only pages can be
  valid, and the suspect count is a text-quality heuristic, not RF BER.
  Pipeline failure events are counted separately from decodes and may include
  multiple events per restart.
- History begins when this build runs; legacy messages are not backfilled.
  Aggregate counters flush every 30 seconds and on orderly shutdown. Abrupt
  loss of power can lose recent unflushed counters. A storage failure is
  displayed and must not prevent normal reception.
- A separate `receiver_hourly` table in the live SQLite database has up to
  168 hourly buckets and 50,000 rows. It contains receiver metadata and counts,
  not paging text or CAPCODEs. Retention deletes only diagnostic rows.
  Normal message purge and archive functions are unchanged.
- Temperature and Raspberry Pi undervoltage/throttling readings may be
  unavailable if the host or container does not expose the relevant tools.

## Dependency inventory

Open **Admin → System → Update → Check dependencies**.

The read-only preflight distinguishes the executable actually found on the
service's PATH from its distribution package. This matters when an executable
was installed from source. It reports the decoder's advertised FLEX_NEXT
capability and installed/cached package versions where available. The package
cache may be stale; it is not a claim about the latest upstream version.
No network refresh, package installation, binary replacement, privilege
changes or host upgrade happens in this release.

Keep the inventory private if sharing screenshots: paths may reveal the host
configuration. Use it to confirm the supported dependency maintenance path
before introducing Build 014's maintenance workflow. See [Build 014](UPGRADE_014.md).

## Verification

Run `bash tests/alnz/run.sh` for the source and synthetic tests. The native
updater will stage a production frontend build before altering live files.
Hardware and live reception need a local acceptance check after installation.
