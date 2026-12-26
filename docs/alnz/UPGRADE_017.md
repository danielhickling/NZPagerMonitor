# Build 017 — Protocol Supervision

## Update

Use **Admin → System → Update → Update Now**. Routine native Debian-family
updates do not require SSH. The new supervision setting is stored in the
existing SQLite settings table; no database schema changes are necessary.
Your receiver frequencies, decoder selection, aliases, existing Dead Air
rules, LINZ indexes and feed filters are not changed. Receiver dependencies
remain selectable through the existing managed updater.

## Configure

1. Open **Admin → SDR → Protocol Supervision** as a platform administrator.
2. Find the receiver and tuned frequency that should carry the protocol.
3. Enable supervision for that protocol and set its timeout in minutes.
   Start conservatively: for a regular FLEX channel, 30–60 minutes is a
   reasonable trial setting, not a guarantee about network activity. Configure
   POCSAG512/1200/2400 independently only if that rate is expected regularly.
4. Leave **Auto restart** off initially. Click **Save settings**.
5. Observe last accepted decode, status, and supervision history. Shorten the
   timeout only if normal traffic patterns justify it.

All rules start disabled, with a default 60-minute timeout. Rules are tied
to receiver source identity, tuned frequency string and protocol. For multiple
dongles, use unique configured serials; duplicate source IDs are not
independently identifiable. A retune creates a different supervision identity.
A scanning rtl_fm receiver is tracked as a combined tuned-frequency
configuration, not an individual scanned channel.

## What the statuses mean

- **Disabled** — no silence alerts; last accepted output can still be tracked.
- **Awaiting decode** — the receiver audio pipeline is running and the
  startup/resumption grace period is active.
- **Receiving** — at least one accepted decode during the current monitoring
  period, not yet overdue.
- **Overdue** — no accepted decode within the configured timeout.
- **Pipeline not ready** — existing pipeline watchdog handles transport
  failure; the protocol timer does not create a second silence alarm.
- **Paused** — web maintenance or user pause is suspending supervision.

The service checks every 10 seconds. A fresh monitoring grace period applies
after startup, receiver restart, pause or changed rule. A previously raised
outage is not falsely marked restored by a restart or pause; an accepted
decode from the same identity/protocol clears it. An outage can also be
cleared by disabling its rule. Changing the timeout alone does not clear an
unresolved outage.

The service tracks parser-accepted records, including duplicates, accepted
empty/tone pages and incomplete records. This is a decoder-activity test, not
an RF signal strength, verified payload quality, network coverage or delivery
guarantee. Quiet traffic can legitimately cause an overdue notice. A corrupt
record accepted by the parser can count as activity. Do not rely on this
feature as a safety-critical communications availability monitor.

Live connected browsers show overdue and restoration notices in the status
bar and use the existing alert/chime sounds (subject to browser audio
permissions). History preserves up to 200 events for 30 days. No CAPCODEs,
message bodies or RF recordings are stored by supervision. External
email, webhook, push and remote SDR client notifications are unchanged.

## Optional recovery

After observing normal traffic, you may enable automatic restart for a rule
on an ordinary local rtl_fm receiver. Recovery restarts only that receiver
and its decoder, not the host or a different receiver. The normal pipeline
watchdog remains active and can still handle unrelated transport failures.

Automatic recovery is deliberately conservative: one request per outage,
at least 30 minutes between requests and at most three per receiver in a
rolling 24 hours. A skipped request is not endlessly retried while the same
outage remains open. The reservation is persisted before recovery, and a
storage failure blocks recovery. The history records restart requests or
unavailable/skipped recovery; it does not claim RF reception was restored.
Only a new accepted decode establishes restoration. If the device serial
no longer resolves to the running USB index, optional recovery is cancelled.
Voice/airband and remote sources are not eligible for automatic recovery.

Use **Pause supervision** for planned maintenance, with an optional timed
resume or manual **Resume**. Reception continues. Web update jobs pause
supervision automatically. For manual command-line maintenance, pause first
from the web page. Previously unresolved outages remain recorded and can be
reviewed on resume.

## Verification

The source-level regression suite includes clock-controlled tests for
independent receiver/protocol timers, maintenance, restart durability and
limits, validation and storage failure, and a mocked dual-receiver targeted
restart with stale-child detection. Run `bash tests/alnz/run.sh`.
The real RF hardware and production browser should still be verified after
updating. Do not enable automatic restart until the local receiver works as
expected.
