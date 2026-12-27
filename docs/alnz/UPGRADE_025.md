# Build 20261227-025 — NZ paging formats and event search

Apply the application-only update through **Settings → System → Update**.
The existing LINZ databases, reference import, aliases and receiver settings
stay in place. No SSH, dependency upgrades or index rebuilds are needed.

## Mapping

- Standalone NZ coordinates in degrees and decimal minutes are converted to
  decimal degrees, with strict degree/minute and regional validation. They
  are explicit received coordinates, not independently verified fixes.
- The known trailing Response # form is removed from the LINZ query after
  a labelled ambulance address, not from stored message text.
- Unit addresses first try the exact unit in LINZ. A unique main property
  may be displayed as approximate. If neither exists, a single-letter flat
  may match the equivalent numbered street suffix, also approximate, never
  an exact incident address. Ambiguous results are rejected.
- The FENZ parser recognises a compound unit address even after a building
  or hall number and may use the same approximate parent-property fallback.
- All NZ FLEX and POCSAG mapping is resolved on the local server, rather
  than an external browser fallback. A job-status report is not an address.
  Unverified multipart pages are withheld from manual re-geocoding.

These changes affect new incoming messages. For an older live-database row,
expand the row and use **Re-geocode** as a platform admin. Existing pins are
not bulk rewritten. Real LINZ matches still depend on the installed data;
syntactic improvements do not guarantee that a particular address exists.

## Ambulance code display

The recogniser accepts clean, explicit ambulance headers without an
address when a narrative is present. Joined priority/two-digit protocol
tokens are supported when the split is unambiguous (leading or trailing
zero in the two-digit protocol). Ambiguous joined tokens are not guessed.

A community CSV contains only the exact entries it lists. When the full
suffix combination is absent, its listed base can be displayed with
“base only; suffix unknown” if the CSV contains no independent suffix table.
This is not a full-code match. Prefer the supported community TXT file when
available: it retains separately listed suffix labels as well as exclusion
information. Where both are independently listed they remain explicitly
unverified components, not a verified exact full code. The public project
does not supply clinical labels; the existing local reference is used.
Private edition references continue to require exact full-code entries.

## Job milestones

A complete recognised NZ POCSAG job report is presented as a timeline in
feed, search and archive. The four recorded local times are Responded,
Located, Departed, and Destination. The elapsed intervals are response to
located, located to departed (on scene), departed to destination (transport),
and responded to destination (total). No dispatch timestamp is present, so
dispatch-to-arrival cannot be calculated. At most one midnight rollover is
inferred, and only within a 12-hour total; implausible ordering shows times
without elapsed intervals. No clinical or operational performance inference
is made. The original page is retained.

## FENZ event searches

In the feed, click an incident's event badge or type the full FENZ event
number (F and seven digits, with optional #) into the FENZ event filter.
This restricts currently loaded messages and updates with the live feed.
Click **Search history** (or press Enter) to find the same reference across
the live message database, with its normal paginated search. In Archive,
enter the same event number in the archive search box. Archive results and
export continue to use existing limits and organisation filters. The filter
does not change receiver capture, history storage, or notifications.

## Verification

Tests use fictional messages, addresses and reference labels; they cover
GPS bounds, form-tail handling, compound units, approximate fallback and
ambiguity rejection, code header recognition, base-only display, job
timestamps and SQLite FTS5 exact event matching. Actual host LINZ data is
not available in the development environment.
