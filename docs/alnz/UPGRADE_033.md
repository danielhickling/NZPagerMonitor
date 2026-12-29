# NZ Pager Monitor 20261229-033 — SDR configuration and reliability

Install from **Settings → System → Update** using the application's existing
NZ update workflow. No dependency update is required specifically for this fix.
Confirm the displayed NZ build afterwards. Keep custom data and settings backed up.

## Why `-T 0` was wrong

On the supported Osmocom-style RTL-FM CLI, `-T` is a standalone option to
enable Bias-T antenna power. It is not a tuner bandwidth option. The extra
`0` can be interpreted as an output filename, preventing the sample stream
from reaching multimon-ng. It may have created an untracked `backend/0` file.
Do not use `-T 0` to disable power.

Existing saved tunerBandwidth values are ignored when launching, including 0.
The UI removes the old setting on save. Any nonzero legacy bandwidth setting
is unsupported and cannot be submitted as a new setting. The old global
environment key is retained for compatibility but does not control power.

In Settings → SDR → Pipeline Control, **Bias-T antenna power** defaults to
Off. Leave it Off unless the receiver and attached active antenna or amplifier
are explicitly compatible with Bias-T. Enabled power is per local dongle,
uses the single `-T` flag, and requires supported receiver hardware and an
RTL-FM executable that implements the switch. The setting does not verify
that physical antenna power is actually present or absent.

## Four-channel receiver setup

Keep each receiver's previously established frequency and gain. The values
obtained during commissioning are starting points, not universal tuner settings.

| Frequency | Gain | Sample rate | PPM | Squelch | Bias-T |
|---|---:|---:|---:|---:|---|
| 157.850 MHz | 20.7 dB | 22050 | 0 | 0 | Off |
| 157.925 MHz | 32.8 dB | 22050 | 0 | 0 | Off |
| 157.950 MHz | 14.4 dB | 22050 | 0 | 0 | Off |
| 157.975 MHz | 20.7 dB | 22050 | 0 | 0 | Off |

Use FM modulation, unique USB serials, existing protocol selections, and leave
direct/offset tuning disabled for ordinary VHF paging. Do not change PPM based
on sample-clock testing alone. The gain suggestion list reflects common
R820T/R820T2 gain steps; other tuners may differ. Enter `auto` for automatic
gain (omits `-g`), or a numeric gain including 0 dB (preserves existing numeric
behavior). The setting is not a measurement of actual tuner gain.

Invalid options are rejected before launching. A non-22050 Hz resulting audio
rate, non-FM modulation, nonzero squelch or nonstandard gain step produces
a warning on local save. The Q-ADC direct sampling setting is not supported
portably and is rejected; if using specialized SDR hardware, use a compatible
receiver instead.

## USB recovery

Serial-identified local receivers do not fall back to a numeric device when
the serial is missing or duplicated. A waiting receiver is shown as stopped
with its reason, and retries independently. Its configured frequency is not
assigned to another receiver. The application resolves the currently detected
USB index from the serial at startup and retry. If legacy index-only or
airband assignments prevent safe recovery, use Restart after reconnecting;
use unique serials on all local receivers. A numeric-only assignment cannot
provide physical identity across USB reorderings.

The standalone remote client includes the corrected argument builder and
missing/ambiguous serial protection when its software is updated separately.
The full batch-allocation/recovery logic is specific to the local server.
Existing remote installations using older binaries must be upgraded before
using the corrected advanced options.

After the update verify the active command ends with `- | multimon-ng ... -`,
does not contain `-T 0`, and that all running receivers retain the intended
frequency and gain. A USB-only check can confirm pipelines but is not proof
of signal quality. Allow normal traffic to establish decode performance.
