# NZ Pager Monitor — Build 20261227-022: private MPDS reference

## Update and enable

Use **Settings → System → Update** to install the application-only update.
No terminal commands, Ollama changes, decoder changes, or database migration
are required. Go to **Settings → Site → MPDS Reference** on an installation
whose geocoding country is New Zealand. This page is restricted to a signed-in
platform administrator.

By default, the reference is empty and interpretation is off. You may
enable interpretation with an empty reference to display the literal code
components, without claiming clinical meanings. For example the format
`17B04G` is separated into the protocol component `17`, letter `B`,
determinant component `04` and suffix `G`. No clinical definitions are
implied, even when the transmitted text contains a priority colour.

## Preparing a permitted reference

Use **Download CSV template** for a header-only file. Obtain an appropriate
reference yourself, with permission to store and display it on the
installation. Match its edition and deployment context to the messages.
The project does not distribute a determinant-code table, and cannot verify
the clinical correctness or licensing of an imported spreadsheet.

The CSV columns are:

```csv
code,protocol_label,level_label,determinant_label,suffix_label
```

Each row represents one **exact complete determinant code**, including the
suffix if present. Use the actual reference's wording. Leave any unavailable
description blank rather than making it up (at least one description per
row is required). Do not add a suffix description to a code with no suffix.
Supply the true reference edition and source in the web form; tick the permission
checkbox only if authorised to store/display that data.

Formatting rules:

- UTF-8 CSV (a BOM and CRLF line endings are accepted).
- Exactly the five named columns, in any order; quote values containing commas
  or literal double quotes using CSV quoting.
- One line per entry, no embedded line breaks or control codes.
- Up to 5,000 entries and 512 KiB CSV input; 180 characters maximum per label.
- Compact codes with one or two protocol digits (nonzero), a supported
  level letter A–E or O, two determinant digits and an optional one-to-four
  letter suffix. Leading protocol zeros and case are normalized for lookup;
  duplicate normalized codes are rejected. This is a syntax filter, not
  proof that a code exists or is valid in a particular edition.
- A suffix-specific match must exist explicitly; no substitution of a
  suffix-free code for a suffixed one.

Click **Import reference**. The entire file must validate before replacing
the previous table. Import disables interpretation until the operator
checks the edition/source and explicitly enables it again. Use **Exact
code lookup** to inspect entries without entering any live medical messages.
An incorrect or incomplete reference can be replaced or removed through
the web interface; removing it does not delete any pager messages.

## Display and safety boundaries

- Only the known clean POCSAG ambulance format (unit, explicit received
  priority, determinant, and final `Flat/Unit:` address field) is eligible.
  Other protocols, ambiguous headers, partial/corrupt messages, alternative
  local codes and unknown formats are left alone. There is no inference
  from narrative text, CAP code, or alleged patient acuity.
- The feed, search and archive use the same display component. The original
  pager message and received priority are preserved. The compact view shows
  code and any supplied reference labels; the expanded row shows individual
  components, edition/source and missing-reference status. Historical rows
  are read against the active reference, which may not be the historical
  incident-time edition.
- Only authenticated **platform administrators** can retrieve/display the
  reference. No whole reference or derived labels are added to public or
  ordinary organisation feed APIs, WebSockets, notifications, map popups,
  CSV message exports, remote client payloads or AI requests. The reference
  is kept in the local database and authenticated browser memory, not
  browser persistent storage. The browser checks for reference revision
  changes periodically and when returning to the tab, and after a local
  import/enable/remove. A failed check hides the reference.
- Main-database backups include the imported reference. Protect these
  backups; never commit reference data, private database files or pager
  logs to the public GitHub repository. Deleting the active reference
  does not erase copies already contained in backups.
- This is a passive reference aid only. A decoded paging message is not a
  clinical assessment and this display must not be used to make patient
  care or dispatch decisions. Exact code matching does not certify the
  original radio decode, current clinical situation, priority policy, or
  the accuracy of the supplied reference. No clinical inference is made by
  Ollama; ordinary AI-assisted address repair is unchanged.

## Verification

Synthetic tests cover CSV quoting, schema and bounds, normalized duplicate
codes, atomic import/replacement, empty reference, explicit header detection,
rejection of malformed/partial messages, exact suffix matches, and private
display integration. No actual licensed reference or clinical table is
included in tests. Review the results on your own installation before use.
