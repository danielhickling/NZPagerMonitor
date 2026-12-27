# Build 20261227-031 — callsign-prefixed GPS fixes

Install the application-only update from **Settings → System → Update**.

NZ FLEX and POCSAG messages containing an explicit complete pair of
degrees/decimal-minutes coordinates may start with a single callsign,
for example `EXAM1 41 02.250'S 173 01.500'E`. Callsign syntax must contain
a digit or end in FRU; the callsign itself is not independently verified.
The standalone coordinate-only format remains accepted.

The parser checks minute and NZ-region bounds and rejects malformed,
out-of-region or partial/trailing-text coordinate-shaped reports instead
of treating their numbers as street-address information. Valid reports
use their literal converted coordinates, not external searches, AI
inference or a fabricated address. A received GPS fix is not independently
verified as the actual incident location.

For a matching historical message, expand the message and choose
Re-geocode. New messages are handled automatically. No LINZ rebuild,
database migration, new dependency or receiver configuration change is
required. Tests use synthetic examples; real reception remains to be
verified on the host.
