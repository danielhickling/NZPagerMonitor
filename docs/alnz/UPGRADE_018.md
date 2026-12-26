# Build 018 — System Health

## Upgrade

From an installation already following `danielhickling/NZPagerMonitor/main`,
open **Settings → System → Update** and install the new application release.
The existing receiver dependency option remains available; there is no new
SSH command, sudo permission, package dependency or database schema migration.
Existing receiver configurations, aliases, messages and location rules are
unchanged. External health notifications begin disabled.

## Dashboard

Open **Settings → System → System Health** as a platform administrator.
The service samples health every minute and the page polls every ten seconds.
The first sample may be unavailable briefly after service startup.

- Local receiver pipeline status, configured tuning and gain, actual automatic
  respawns in the last 15 minutes and since startup.
- Independent per-protocol supervision from Build 017. Configure which
  protocols are normally active under **Settings → SDR → Protocol Supervision**.
  Quiet traffic alone is not evidence of interference.
- Recent decoder counts and suspected corruption by source/protocol, and
  existing diagnostics in 24-hour hourly buckets. Corruption is a heuristic,
  not measured bit error rate, RSSI or a count of every missed page.
- Application version and NZ build, uptime, host CPU usage, memory, disk,
  temperature and Raspberry Pi power/throttle flags where supported.
- Receiver executable versions and distribution package inventory. These are
  cached APT candidates, not a live upstream update check.
- Geocoder lookup outcomes since service start: successful, approximate,
  unresolved and exceptions. Includes manual/repeated lookups, but excludes
  coordinates extracted directly from messages. An unresolved lookup is not
  necessarily a geocoding fault.
- Latest web-update result and read-only remote receiver status.

## Enable notifications

1. Configure the desired existing integrations and your platform administrator
   account email or registered push devices first.
2. Choose the categories and threshold values in **System notification
   settings**.
3. Select the destinations you want: your account email through configured
   SMTP, your registered browser/Android push devices using the existing
   Web Push/FCM setup, your organisation's existing Discord service and/or
   one enabled existing organisation webhook.
4. Save the settings to approve those destinations. Use **Send test
   notification** to verify acceptance by the selected services (the test
   works even with automatic alerts disabled).
5. Enable external system health alerts and save again.

The owner is the saving platform administrator and their organisation.
Another administrator must explicitly adopt the configuration. The owner
must remain a platform administrator. Changed Discord or webhook URL/secret
requires reapproval; notifications do not follow HTTP redirects. SMTP
requires verified TLS (STARTTLS for non-implicit TLS). Browser push requires
a supported secure origin and a registered subscription; native push requires
the existing valid FCM setup. Delivery uses up to eight most recent
subscriptions of each push type. Webhook events have type `system_health`
and use the existing HMAC signature convention if a secret is configured.

Default thresholds:

| Condition | Initial threshold |
| --- | --- |
| Local pipeline not running when expected | 2 minutes |
| Protocol silence | Each enabled Build 017 rule's own timeout |
| Suspected corruption | 25%, at least 50 records in the approximate 15-minute window |
| Automatic respawns | 3 in 15 minutes |
| CPU temperature | 80 °C |
| Free disk space | 10% |
| Pi power | Current undervoltage or throttling |
| SQLite | Explicit quick-check failure/corruption |
| Web update | Latest failed or rolled-back maintenance job |

Host conditions are debounced over samples; brief transients may not alert.
Quality recovery uses hysteresis and requires sufficient new samples.
Unknown values are not proof of recovery. Disabled or no-longer-configured
receivers do not generate a false restoration. Web maintenance suspends
health transitions; the deliberate local SDR stop disables receiver alerts.
Remote clients are displayed but do not participate in local health alerts.

Notifications are separate from pager-message notifications and filters.
They contain aggregate health metadata, not decoded message bodies, CAPCODEs,
addresses or receiver logs. The dashboard records conditions even if external
notifications are disabled. Automatic notifications are transition-based,
batched, capped to 12 batches per rolling hour and 12 events per batch.
Tests are limited to one per minute. Records suppressed by rate limits are
not replayed; no automatic retry. Restoration notices apply to a previous
reserved alert attempt in the same saved settings revision, not proof of
delivery. A save starts a new revision and does not retrospectively notify
existing conditions. History retains at most 200 events for 30 days.
An accepted delivery means the downstream service accepted the request,
not that the recipient read it. A reserved record can remain if the process
stops during delivery.

## Database checks

The health service starts a separate read-only SQLite worker after startup
and once daily thereafter, with a 30-second timeout. **Run quick check**
requests a check from the web page, limited to one attempt every five
minutes. Results distinguish OK, explicit corruption, unavailable and an
archive that is not present. It does not repair files or perform a complete
FTS index consistency check. Backup and existing FTS maintenance remain
separate. A timeout or busy database is unavailable rather than proof of
corruption. Checks cover the configured live and archive databases, not
the offline LINZ indexes.

## Limitations

The monitor runs in the Pager Monitor service. It cannot report an outage
if the whole host, application, network or persistent settings store is
unavailable. Use an independent external monitor for that purpose. The
health dashboard is not a life-safety or guaranteed delivery system.
If a measurement or the alert store is unavailable, the monitor avoids
sending speculative or repeated alarms. Receiver RF performance and real
delivery through the configured notification services must be verified on
the actual installation; synthetic tests do not prove live reception.
