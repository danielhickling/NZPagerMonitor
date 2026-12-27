# Build 20261227-026 — FRU callsigns, priority colours and station cover

Apply the application-only update from **Settings → System → Update**.
There is no need to reimport an existing ambulance reference, rebuild LINZ
or change SDR settings.

## Ambulance headers and priority

Clean NZ POCSAG messages with an alphabetic callsign ending in FRU are
recognised alongside the existing digit-containing callsigns. The optional
local reference continues to supply code descriptions, subject to its
existing permissions, provenance and exact/component lookup rules. No
clinical code meanings are bundled or inferred.

In a recognised ambulance header, the received priority word and any
explicit priority digit are highlighted automatically. This is available
even if the code reference is disabled. Custom highlights remain effective
elsewhere in the message. The highlight does not derive a clinical priority
from a determinant code.

## Station cover

A complete message of the form `EXAM561 K25 to SAMPLE TOWN` receives a
station-cover summary. The actual received appliance identifier and station
name are retained. Other K-code meanings are not inferred. This is a
display annotation, not a verified appliance location.

## Scope and verification

The feed, search, archive and expanded message use the same row presentation.
Existing historical messages benefit without a database rewrite. Original
messages, notification content, map coordinates, aliases and receiver
configuration are unchanged. Source-level tests use synthetic examples for
FRU header recognition, priority spans, highlight interaction, colour
contrast and K25 recognition.
