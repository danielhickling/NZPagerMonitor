# Build 20261227-029 — local AI rejection diagnostics

Install the application-only update via **Settings → System → Update**.
Do not reinstall Ollama, change the selected model, or change receiver or
LINZ settings just to investigate the counters.

Open **Settings → Site → AI Geocode**. Run **Test local model** with the
existing fictional address, then allow normal reception to continue.
Use **Refresh activity** to retrieve the counters without another model
request or modifying the configuration. The fictional test automatically
refreshes activity. Counters restart when the service restarts; earlier
aggregate failures cannot be retroactively classified.

## Interpreting the results

- Real address attempts may stop at the original LINZ precheck without
  calling the model. An already matched original address is not attributed
  to the AI. Original ambiguity or unavailability remains a rejection.
- The model may return no usable proposal, unchanged formatting, an invalid
  address, or changed address evidence. These outcomes are separately
  counted, without storing the underlying address or model output.
- An evidence-preserving repair can still fail to find an address in the
  installed LINZ database, produce multiple matches, or fail the exact
  lookup requirements. None of these creates a pin.
- A passed synthetic test means only that the model repaired the fictional
  format in the expected way. It does not query LINZ or count as a match.
- Skips include the original shared busy, resource, maintenance and rate
  limits. There is no backlog or replay. Activity is cumulative since
  service start, including any in-flight request.

All counters are in-memory aggregates exposed only to the platform
administrator. The metrics endpoint does not call Ollama. The existing
acceptance rules, local-only model transport, timeout, rate and resource
limits, notification behaviour and geocoding integrations are unchanged.
No live accuracy or improvement to match rate is asserted by this release;
the breakdown is intended to identify the next corrective action.

Automated tests exercise each reason with synthetic address and lookup
fixtures, successful/failed test separation, runtime errors, and
snapshot privacy and isolation. The installed Ollama/LINZ environment
must be assessed on the receiver host.
