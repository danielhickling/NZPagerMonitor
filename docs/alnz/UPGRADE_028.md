# Build 20261227-028 — additional FENZ dispatch and ambulance status formats

Install the application-only update through **Settings → System → Update**.

## FENZ

A clean NZ FLEX dispatch may begin with the incident type rather than a
parenthesised appliance list. The parser now recognises that form when
there is one complete FENZ incident ID, an eligible event type and no
visible corruption or multipart marker. Building names, the numbered
address, locality and cross streets are handled using the existing address
parser. Geographic lookup remains offline and requires a unique match.
A failed explicit numbered address is not replaced with a cross street or
a fabricated coordinate.

For a previously unmapped message in the live database, open the message
and use **Re-geocode** as a platform administrator. No historical pins are
bulk changed. The real installed LINZ dataset determines whether any
particular address resolves.

## Ambulance

Ref status reports can omit the Unit prefix and independently omit the
received timestamp. A prefixless report requires a recognisable callsign,
the full reference and the five labelled times Disp, Resp, Loc, Dep and
Dest. Complete six-time reports and the older four-time Job # format
remain accepted. The timeline shows the reported times and elapsed
intervals, including dispatch to arrival, on scene, transport and dispatch
to destination. Receipt-based intervals are displayed only when explicitly
reported. No receipt or dispatch time is guessed. The existing invalid-time,
ambiguity and midnight rollover checks remain effective.

The display applies to previously stored messages without rewriting them.
These status reports are excluded from NZ address extraction. No LINZ index
rebuild, MPDS reference import, receiver setting change or new dependency is
required. Tests use synthetic fixtures; live receiver and installed LINZ
address verification remain on the host.
