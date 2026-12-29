# Build 032 — RF receiver commissioning

Update from **Settings → System → Update**, using the NZ Pager Monitor repository.
The standard application update performs its existing checks and restarts the
service. This release does not require a separate dependency update.

## Run the diagnostic

1. Open **Settings → SDR → RF Diagnostics** as a platform administrator.
2. Select a local receiver by frequency and USB serial number. The first
   release requires a running multi-dongle installation with unique serials
   and stable device indexes; remote, legacy single-dongle, airband and
   special direct/offset/Bias-T modes are not supported.
3. Select **Gain sweep** (14.4 / 20.7 / 32.8 dB) or **USB stability /
   sample-clock PPM estimate**. Start with the one-minute test, then repeat
   for five or ten minutes per stage, especially on a quiet channel.
4. Confirm the interruption. The selected receiver cannot decode paging
   traffic during the test; any pages transmitted during this window may be
   missed. Other running dongles continue receiving. Automatic recovery of
   unrelated pipelines that fail during the test is deferred; protocol
   supervision pauses during the diagnostic. Do not unplug devices.
5. Wait for **Original reception restored and audio verified**. Cancel to
   stop the capture and attempt restoration sooner. A browser disconnect
   does not stop the job; the result remains available until the next run
   or service restart. If restoration is not verified, check SDR Control,
   reconnect the original receiver as necessary and restart reception.

The gain sweep uses the current configured PPM and one-second FFT records
from a 300 kHz band around the selected frequency with its center offset to
avoid placing the assigned channel at DC. The chart compares each bin's
95th percentile with its quiet 20th percentile; the waterfall shows
relative excess across time. Quiet channel power and local margins use
linear-power averages within ±7.5 kHz and neighbouring ±9–11.5 kHz bins.
The recommendation uses the median of records with at least 6 dB local
margin, requires at least five qualifying records at every gain, and
chooses the lowest gain within 1 dB of the best median. This is a heuristic,
not calibrated dBm, BER, verified decoding or identical traffic between
stages. Broad interference alone is not a reason to increase gain.
Apply any suggestion manually through SDR Control, then use Receiver Health
to validate actual decoder output and suspected corruption over time.

The clock test reports the cumulative sample-clock estimate and reported
sample loss from rtl_test. This is not a calibrated RF frequency-offset
measurement and does not set PPM. Verify against an accurate RF reference.

Only one job at a time is supported. The platform-admin API accepts fixed
test types, durations and the selected local source ID, never a command,
filesystem location or arbitrary scan frequency. Spectrum data are compact,
in memory only, and can be exported as JSON. No raw IQ/audio or decoded
message payloads are retained by the feature. No database migration, sudo,
or dependency downloads are needed. The active managed rtl_power is used
when available; otherwise the system executable is used.

Validation: synthetic parser, lifecycle and isolation tests; comparison
against a previously captured four-dongle gain sweep. Real-time USB
hardware operation must be verified on the installation.
