# Build 20261227-027 — abbreviated ambulance job timeline

Install the application-only update through **Settings → System → Update**.

The NZ POCSAG timeline previously recognised only a complete four-milestone
`Unit: ... Job #... Responded: ... Located: ... Departed: ... Destination: ...`
report. It now also recognises the six-milestone abbreviated form with
`Ref:`, `Rec'd:`, `Disp:`, `Resp:`, `Loc:`, `Dep:`, and `Dest:`.

The feed shows dispatch-to-arrival, on-scene and transport intervals when
available. Expand the message for all six reported times, time since the
previous recorded milestone, dispatch-to-arrival, dispatch-to-destination and
receipt-to-destination. The original report and reference identifier remain
unchanged. Older Job # messages retain the previous response-to-arrival
display, since they do not report dispatch time.

Times are read from the message, not independently verified. At most one
midnight rollover is inferred for a sequence of up to 12 hours; ambiguous
sequences show timestamps without elapsed durations. Invalid times, incomplete
formats and unverified multipart messages are not interpreted. Reference
identifiers are preserved as text rather than used to infer dates for each
milestone. The summary does not assess clinical or operational performance.

NZ Ref status reports are not treated as address information. Existing
messages receive the new display when viewed, without rewriting the database
or changing existing map pins. No new dependencies, receiver configuration,
LINZ rebuild, or MPDS reference import is required.
