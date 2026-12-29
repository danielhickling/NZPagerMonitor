# NZ Pager Monitor — change history

The project display name is NZ Pager Monitor.

## 20261229-034
- Add New Zealand — Auckland (NZST/NZDT) to the existing server timezone selector and en-NZ to the date/time locale selector. The IANA Pacific/Auckland zone follows daylight-saving changes automatically.
- Show the selected zone in the timezone preview; existing server formatting uses the configured timezone for supported notification timestamps and backup filenames. Feed and map timestamps retain browser-local time; no change to stored UTC timestamps, receiver configuration or existing regional selections.
- Test Auckland summer/winter formatting and both annual daylight-saving transitions.

## 20261229-033
- Replace the incorrect RTL-FM tuner bandwidth switch with an explicit, default-off Bias-T control. Never emit `-T 0`; enabled Bias-T emits only `-T` before stdout. Legacy bandwidth values are ignored at runtime and nonzero values are rejected on new saves.
- Validate RTL-FM frequency, modulation, sample/resample rate, gain, integer PPM, device, squelch and supported post-process options before saving and launching. Use common R820T gain suggestions, custom gains, and explicit automatic gain. Correct direct and offset tuning to `-E` options; unsupported Q-ADC rejected.
- Reject duplicate configured serial/index assignments and detected mixed assignments; resolve local multi-receiver serials from one USB enumeration. An unplugged/ambiguous receiver waits for its own identity instead of claiming another dongle; other receivers remain running.
- Apply corrected argument builder to standalone client software; update clients separately. Add configuration warnings, receiver isolation and compatibility tests. No message, database, LINZ or AI changes.

## 20261229-032
- Add platform-admin Settings → SDR → RF Diagnostics for local multi-dongle installations with unique serial numbers. Run an explicitly confirmed, bounded gain sweep or USB/sample-clock stability test on one selected receiver; other running pipelines are not intentionally stopped.
- Confirm device identity and exclusive release before capture, block overlapping SDR configuration and system web updates, support cancel and attempt restoration of the original pipeline with audio verification. Protocol supervision pauses during tests; the diagnostic receiver is not classified as failed merely for pausing.
- Show relative quiet power, local channel-to-noise margins, activity counts, spectrum summaries and waterfalls. Suggest a conservative gain only if every gain window contains sufficient identifiable activity; never change gain or infer RF PPM correction automatically. Retain only aggregate, last-job in-memory results, with JSON export.
- Add regression tests for actual RTL power CSV geometry, broadband interference, recommendation withholding, cancellation, failed/verified restoration, device identity and per-receiver pipeline isolation. No message, database, LINZ or dependency-installation changes.

## 20261227-031
- Recognise clean, complete NZ degrees/decimal-minutes GPS reports with an optional single syntactically recognisable callsign prefix. Convert the received coordinates directly without LINZ or AI.
- Retain standalone GPS and NZ coordinate bounds validation. Reject invalid minutes, unsupported callsign prefixes, incomplete or trailing-text coordinate reports instead of using those as street addresses.
- Add synthetic regression tests for both protocols, prefixed and standalone GPS, malformed reports and non-NZ scope. No database, receiver, notification or AI configuration changes.

## 20261227-030
- Recognise equivalent road-type abbreviations before the literal CENTRAL qualifier in NZ numbered address lookups, including compound FENZ and POCSAG units. Preserve the full road name, supplied number/unit and locality.
- Search canonical and older abbreviated LINZ keys together, never choose one when multiple records match. Retain existing exact unit and approximate parent-property handling; no road intersection or road-only lookup changes.
- Add synthetic address, FENZ parser and resolver tests. No AI acceptance policy, database schema, LINZ index rebuild or receiver configuration change.

## 20261227-029
- Distinguish real address fallback attempts and synthetic model tests, actual inference requests, evidence-preserving repairs, unique matches, runtime errors and skipped requests.
- Break rejected attempts down by original LINZ ambiguity/unavailability, no usable proposal, unchanged formatting, invalid address, changed evidence, and repaired-address no match/ambiguity/unavailability/non-exact result. Record original matches and discarded in-flight results separately.
- Add a platform-admin-only aggregate metrics endpoint and Refresh activity button, with immediate counter refresh after the fictional test. No addresses, model output or error text retained in diagnostics.
- Existing local-only transport, resource/time limits, LINZ uniqueness and evidence validation, notification independence and no historical queue are unchanged. No model downloads or database changes.

## 20261227-028
- Recognise clean NZ FLEX FENZ incident-type-first dispatch formats with one complete FENZ incident ID, without a parenthesised appliance prefix. Apply existing numbered-address and locality/cross-street rules; continue to require a unique offline LINZ match and do not substitute an intersection for a failed explicit numbered address.
- Recognise abbreviated NZ POCSAG ambulance Ref job status reports with optional Unit prefix and optional receipt milestone. Show five or six reported milestones and dispatch-based intervals; never fabricate a receipt time. Preserve older formats and existing corruption, incomplete-message and rollover checks.
- Keep the additional ambulance status form out of NZ address extraction. Regression tests include hyphenated numbered address lookup, ambiguous/unmatched LINZ results, prefixless incident validation and dispatch-only timelines. No database rebuild, schema or receiver changes.

## 20261227-027
- Support complete abbreviated NZ POCSAG ambulance Ref status reports: Received, Dispatched, Responded, Located, Departed and Destination. Preserve the reference and literal reported times.
- Show dispatch-to-arrival, on-scene and transport in the compact summary; expanded rows show each milestone, elapsed intervals, dispatch-to-destination and receipt-to-destination. Keep older four-milestone Job # reports working without inventing dispatch times.
- Retain bounded midnight-rollover and invalid/ambiguous timestamp handling; exclude Ref status reports from NZ address extraction. No raw message, database schema, LINZ data, reference or receiver setting changes.
- Add synthetic regression coverage for both formats, zero-minute intervals, reported dispatch vs response, rollover, malformed reports and geocoding exclusion.

## 20261227-026
- Recognise alphabetic FRU callsigns in clean NZ ambulance POCSAG headers, retaining strict priority/code recognition and existing local reference matching.
- Automatically highlight literal received priority words and optional priority digits in NZ ambulance rows, with readable colours and existing custom highlighting elsewhere. This is independent of optional reference display.
- Display a K25 station-cover summary for recognised complete NZ pager messages, preserving the received appliance identifier and destination. Do not infer other K-code meanings.
- Apply these display-only changes in feed, search and archive. No code-table distribution, data migration, mapping, dependency or receiver changes. Add regression tests.

## 20261227-025
- NZ geocoding: parse standalone degrees/decimal-minutes coordinates with minute and NZ-region checks; remove known response-form metadata after a labelled ambulance address. Do not treat unit job-status reports as addresses.
- FENZ compound addresses following a building number are evaluated first. Exact units take precedence; a uniquely matched parent is an approximate property reference. In POCSAG and FENZ, a single-letter flat with no exact unit or parent can try the matching lettered street number, explicitly approximate. Ambiguity remains unmapped; no LINZ database rebuild.
- Keep NZ pager map resolution on the local server, including historical re-geocode. Prevent browser fallback from sending NZ pager address queries to external services. Withhold manual re-geocode for unverified multipart records.
- Recognise clean address-less NZ ambulance reports with explicit callsign, priority, code and narrative, and unambiguous directly joined two-digit protocol forms. Preserve received priority and unknown suffixes. Show known code components in CSV community imports without fabricating a suffix; TXT preserves independent suffix descriptions, private exact matching and blocked-key rejection unchanged.
- Display recorded Responded, Located, Departed and Destination milestones, elapsed response-to-located, on-scene, transport and total intervals. The dispatch time is not in these reports. Infer at most one plausible midnight rollover, otherwise withhold elapsed times. No changes to raw messages or clinical priority.
- Add clickable FENZ event IDs, exact feed filter, exact-token live-history search and archive search. Do not match partial or longer IDs, aliases or other protocols. Respect existing organisation filters and pagination/limits.
- Add source-level regression and synthetic SQLite coverage. No new dependencies, database migration, or SDR settings changes.

## 20261227-024
- Simplify Settings → Site → MPDS Reference: select a CSV or supported community TXT file and click Import reference. The action confirms permission, validates before replacing the active reference, and enables display immediately. No mandatory metadata or separate checkbox for community files.
- Default to an unverified community reference, record the local filename and unspecified edition instead of inventing provenance. Optional advanced details retain support for a private versioned CSV. TXT imports preserve independent suffixes and exclusions; CSV imports contain exact listed entries.
- Show import success/counts or validation errors beside the button; refresh and verify the saved revision. Preserve previous references when validation fails. The existing private API routes remain compatible.
- No new dependencies, database schema changes, receiver changes or external code-table distribution.

## 20261227-023
- Add a private NZ Community Reference import workflow: copy source text from a permitted wiki reference, preview accepted entries and exclusions, then import and explicitly enable. Label community descriptions unverified; preserve source and revision. Nothing is fetched from RadioWiki or bundled in the public repository.
- Exclude duplicate, unclear and unsupported code/qualifier rows. For community data only, independently listed base and protocol-specific suffix descriptions can be shown with an explicit components-only warning; excluded full keys never fall back. Private references still require an exact full code.
- Recognise RESP, RESPA, ECP and HCP codes in clean NZ ambulance POCSAG headers, including concatenated priority and local code. Add feed-only category filtering and loaded-message counts (not unique incidents), gated on private reference display.
- Existing private references are compatible; no database schema, SDR, AI, LINZ, notification or raw message changes. Expanded regression coverage with fictional reference data.

## 20261227-022
- Add an opt-in, NZ platform-admin-only MPDS reference page. Recognise the literal protocol, level, determinant and suffix components of known NZ ambulance POCSAG headers; preserve the priority exactly as received and do not infer clinical urgency.
- Add a private versioned CSV importer and blank template, source/edition and permission confirmation, exact code lookup, validation of the entire file (including duplicate normalized codes), atomic replacement, and removal. Ship an empty reference with display disabled. Replacement disables display until explicitly re-enabled.
- Show the original code and reference descriptions (when an exact full, suffix-inclusive entry is available) beside unchanged message text in feed, search and archive rows. No base-code substitution, generated clinical meanings or externally distributed reference data. Display is restricted to the authenticated platform administrator; no reference in public feed, notification, CSV message export, map or AI payloads.
- Add regression tests for false positives, corrupt/malformed headers, exact code matching, imports and privacy gates. No changes to SDR reception, LINZ, Ollama, message storage schema or notification rules.

## 20261227-021
- Accept normal commas between alphabetic address words from the local AI model, normalizing them to spaces before evidence comparison and offline LINZ lookup. Keep numeric punctuation, changed house/unit numbers, added/changed locality, injected content and ambiguous or absent LINZ results rejected.
- Align the local model prompt with the successful Raspberry Pi diagnostic, using plain address data and a separate fictional example. Add regression coverage for the observed Ollama JSON response, the synthetic test, and the unique-match requirement on live messages.
- App-only correction; no Ollama reinstall, model download, receiver setting, database migration or permission change. Repeat the local AI test before enabling.

## 20261227-020
- Add opt-in NZ local Ollama assistance under Settings → Site → AI Geocode, replacing inherited cloud controls for the NZ geocoding country. Retain prior legacy settings but do not use or probe those providers in NZ forward geocoding.
- Try a constrained formatting repair only after ordinary NZ geocoding fails for eligible numbered FLEX or POCSAG address fields. Reject changed numbers, spelling, locality, partial messages, ambiguous/unavailable LINZ results and unsupported formats; accept only unique offline LINZ matches.
- Label AI-assisted pins as unverified approximate references; never replace existing mapped coordinates with AI, never include the inferred location in external notification links, and clear the pin when the underlying message changes.
- Keep AI outside the normal notification path, with resource/maintenance skips, one in-flight job, bounded timeouts, a rate limit and cooldown. Add runtime status, aggregate counters and synthetic testing without sending actual pager content.
- Document one-time local-only Ollama setup, small-model choices and limitations; add regression tests. No MPDS interpretation, historical bulk enrichment, automatic Ollama downloads or new privileged commands from the web UI.

## 20261226-019
- Display NZ release changes in Settings → System → Update: candidate build, all newer numbered releases since the running build (bounded preview), installed notes and a link to the full commit-pinned changelog. Missing or unverified notes never block update checks.
- Correct false restart failure reporting when systemd stops its own synchronous restart helper. Preserve the durable restart marker during shutdown; confirm the exact staged commit on startup before optional dependency maintenance. Reconcile recent matching legacy restart errors only after checkout verification.
- Add a guarded web retry for a genuinely failed restart of the exact clean staged checkout, without repeating the build or backup. Keep existing scoped sudo permission and maintenance safety checks. Show safe diagnostic reasons without exposing raw sudo output.
- Correct setup navigation wording to Settings and extend deterministic updater/changelog regression tests. No RF, geocoding, message storage or receiver-dependency changes.

## 20261226-018
- Add platform-admin System Health dashboard combining existing receiver/protocol diagnostics, decoder quality, actual automatic receiver respawns, uptime, host CPU/memory/temperature/power, live/database filesystem capacity, installed dependency inventory, web update result and aggregate geocoding outcomes.
- Add transition-based configurable health alerts and restoration notices through existing SMTP, Web Push/FCM, Discord and explicitly selected webhook integrations. External alerts off by default; authenticated account/organisation scope, destination reapproval, durable deduplication and rate limits. No paging content or address data in health notifications.
- Add a background read-only SQLite quick check of live/archive databases, scheduled daily with a manual web action. No database repairs or new schema. Unknown measurements and maintenance suppress inappropriate recovery/outage notifications.
- Add health condition, persistence, notification routing, synthetic SQLite and integration tests. No change to RF frequencies, decoding formats, geocoding rules, existing pager notifications or updater permissions.

## 20261226-017
- Add opt-in local protocol supervision by receiver identity, tuned frequency and decoder protocol. Treat FLEX_NEXT as FLEX; record accepted decoder activity ahead of deduplication, feed filters and storage.
- Add a platform-admin supervision page with independent timeouts, live status, last decode, durable outage/restoration history and timed maintenance pause. Automatic web maintenance suspension and fresh grace after pauses or pipeline restarts.
- Add live browser status-bar warnings and restoration notices using existing sounds; no changes to external notification integrations or remote client dead-air supervision.
- Optional targeted rtl_fm restart is disabled by default, limited to one request per outage, at least 30 minutes between requests and three per receiver per rolling 24 hours. Persist reservations before recovery, cancel when traffic or maintenance intervenes, retire superseded child callbacks and preserve the other receiver during normal targeted recovery.
- Add deterministic supervision tests and a mocked dual-receiver pipeline test. No schema migration, new package dependency, frequency change or manual SSH step.

## 20261226-016
- Recognise multimon-ng's documented-in-source informational help exit status 2 during receiver dependency preflight and candidate verification. Require a valid numeric version, demodulator list and usage banner; preserve all downgrade and activation gates.
- Add real subprocess fixture tests for older and current help formats, exit statuses and malformed output. No receiver configuration, database or permission changes.

## 20261226-015
- System Update page supports application + receiver dependency updates by default, dependency-only updates and previous-runtime restoration. Background jobs and bounded progress logs persist independently of the browser and across the application service restart.
- Refresh a private APT index/cache under the service account, with host-configured sources and trust, authentication enforced and OS update/install hooks disabled. No new sudo permission or OS package upgrade.
- Retain Build 014 decoder/parser, library and USB checks. Activate within the running service by restarting local receiver pipelines; confirm sustained readiness or restore the previous runtime. Interrupted activation boots the previous runtime and recovers through its journal.
- Reserve the maintenance lock across workflow stages; reject overlapping local receiver configuration changes. Existing interactive rescue commands remain supported. No change to remote receiver clients, Docker, RF configuration or message database.
- Independent per-protocol supervision and unrecognised-decoder diagnostics remain separate planned work.

## 20261226-014
- Native, operator-triggered dependency maintenance with official upstream stable numeric multimon-ng tag selection, exact source object verification, package-candidate checks, unprivileged source build and extraction of native SDR APT candidates into a private service-user stack.
- Shared live/offline decoder line parser; exact synthetic file-to-parser POCSAG 512/1200/2400, FLEX and FLEX_NEXT gate, library resolution and descriptor enumeration checks. No RF transmit or real traffic test fixtures.
- Atomic active/previous selection with durable pending marker, startup identity confirmation, all-local-pipeline health verification and restoration on failed activation; no host package or data rollback.
- Read-only browser inventory reports active managed stack. Interactive SSH check/apply/rollback and optional application-plus-dependency workflow. No new web sudo, unattended upgrades, rtl_airband/client/Docker changes or full OS upgrade.
- Web-based dependency orchestration was added in Build 015; independent protocol supervision remains planned separately.

## 20261225-013
- Accept the multimon-ng 1.6.1 timestamped FLEX_NEXT record format alongside the legacy format. Recognise ordinary alphanumeric, numeric, short/tone and group pages; retain the primary CAPCODE, original decoder line and FLEX protocol label.
- Key local multipart handling by decoder format/mode rather than timestamp and keep incomplete decoder-link fragments out of inferred joining and automatic geocoding.
- Synthetic parser and multipart regression tests; no POCSAG, receiver settings, dependency or database schema changes. Dead-air supervision is unchanged; dependency installation remains a separate planned release.

## 20261225-012
- Platform-admin Receiver Health dashboard: current local/remote receiver status, host temperature/memory/disk/power availability, historical hourly decoder output and failure/watchdog aggregates.
- Add a bounded, additive SQLite diagnostics table with 30-second flushes, shutdown flush and seven-day retention; no historical message backfill or message deletion.
- Separate intentional pipeline stops from unexpected failure events.
- Read-only dependency inventory in System Update: current executable path/ownership, version reporting, cached distribution package candidates, FLEX_NEXT capability.
- No host package installation, privileged helper or upstream version polling in this build. The existing application updater is unchanged.

## 20261224-011
- Support explicit numbered state highways on either side of NZ POCSAG road intersections: SH 30, SH30, STATE HIGHWAY 30 and lettered routes.
- Keep highway-shaped intersections on the offline server, retain exact locality and unique junction verification, and do not guess missing highway numbers. No LINZ reimport or DB migration is required.
- Add parser, protocol-scope, frontend guard and end-to-end synthetic LINZ geometry tests. Existing FLEX/FENZ and ordinary numbered/flat/unit address parsing remain unchanged.

## 20261224-010
- Native System Update and status bar now use only danielhickling/NZPagerMonitor/main. The backend checks Git using the service account, not a browser-side upstream GitHub request.
- Guarded one-time migration into a canonical NZ checkout with the old installation preserved, and staged native fast-forward updates with SQLite backups and startup commit verification.
- Application updates no longer run OS/decoder upgrades. Disable unvalidated standalone remote client and Docker update paths to prevent upstream pulls.
- Add NZ build identity, repository links, setup documentation and synthetic source/backup-copy guards. Pi migration and production build validation pending.

## 20261224-009
- Protocol/function-aware deduplication with a database identity guard and original receiver provenance for revised decodes.
- Conservative local FLEX_NEXT two-part FENZ joining with matching explicit incident identifiers; opt-in next-frame inference is labelled and not auto-geocoded.
- Opt-in CAPCODE plus test-keyword feed filtering; retained original database records.
- Exact offline NZ POCSAG street-only reference fallback and additional FENZ road suffix variants.
- Receiver diagnostics, organization-aware CSV alias export, receiver metadata and location precision, and unidentified CAPCODE review.
- Additive live/archive database migrations, source hash-guarded updater, and synthetic regression checks; live Pi and production frontend build pending installation.

## 20261224-008
- NZ POCSAG Flat/Unit addresses support a unique main property reference when the exact unit is absent from LINZ. Exact units have priority; ambiguous or missing properties remain unmapped. No changes to the LINZ schema or FENZ geocoding.
- Persist approximate property coordinates using the existing accuracy flag; prevent replacement of verified pins and retry on a clearer retransmission when the previous approximation has been cleared.
- Label approximate POCSAG properties separately from FENZ street references; keep new unit lookup traffic server-side.
- Guarded upgrade from Build 007 with staged frontend build.

## 20261224-007
- For NZ POCSAG junction messages with an omitted second street suffix, resolve exact stem-plus-known-type candidates within the reported locality, requiring a single geometrically verified intersection. Never combine suffix inference and broader-locality fallback.
- When explicit road names have no exact locality match, infer a single district from the named road sections tagged with the reported locality. Accept only a unique district-level junction within 500 m of such a section.
- Distinguish suffix and district results in the offline provider field. Original FENZ/FLEX and numbered POCSAG geocoding remain unchanged.
- Backend-only guarded upgrade from Build 006; existing LINZ indexes and message data retained.

## 20261224-006
- Separate NZ POCSAG intersection parser for unnumbered Flat/Unit fields with two named roads separated by ampersand or slash. Repair only the observed S/ST joined to CHRISTCHURCH CENTRAL; do not infer other missing suffixes.
- Resolve all plausible road/locality splits through the existing offline LINZ road geometry; reject ambiguous results. No numbered/unit address, FLEX or FENZ fallback changes.
- For NZ POCSAG junction-shaped messages, suppress the browser geocoding fallback; clearer retransmission can retry the offline resolver if the message remains unmapped.
- Source tests include end-to-end Node-to-Python geometry with synthetic data, original FENZ tests, and browser guard checks. No new LINZ data or database schema changes.

## 20261224-005
- Recognise the NZ road suffix LINE in the FENZ parser, including numbered addresses, street-only references and complete cross-street pairs. The correction does not infer a damaged incident ID.
- If No. 1 is absent, use the lowest unique plain positive house number on the exact road in one matching locality. Refuse multiple road/locality groups, duplicate lowest numbers and units/ranges as reference candidates. Store the same approximate-location flag and use location-neutral labels. No numbered-address or POCSAG fallback changes.
- Add a secondary road-name index to existing and newly built LINZ indexes for efficient exact-name lookup; no address rows are edited or removed.
- Guarded 004-to-005 upgrade with staged frontend build, message DB backups and service health check.

## 20261223-004
- Clean NZ FLEX FENZ street-only dispatches can receive an exact LINZ No. 1 street reference. It is explicitly approximate, not an incident address. No fallback for unmatched explicit numbers, intersections or coordinate-bearing messages. POCSAG address extraction is unchanged.
- Maintain the SQLite external-content FTS5 index on message edits, deletes and archive transfers; check and rebuild stale indexes on startup and before destructive live-message purges.
- Preserve aliases, configuration, users, archived messages and message IDs; refresh connected feeds after a purge.
- Track approximate pins through storage, archive and map display; prefer precise pins for the same incident and omit reference points from heat density and notification coordinates.
- Guarded build-003-to-004 upgrade, with source hash checks, staged frontend build, database backups and service health check. Live Pi installation and full Vite build are not verified here.

## 20261223-003
- NZ FLEX FENZ: accept GLD and GLADE road types in numbered addresses,
  road-only candidates and complete cross-street pairs.
- Expand GLD to GLADE before the existing exact LINZ lookup, without changing
  Python address or road indexes. Preserve the raw decoded message.
- Regression checks cover capitalisation, duplicate roads, an unknown road
  suffix, numbered addresses and the NZ FLEX protocol boundary.
- A hash-guarded, single-file hotfix script allows installation on the
  matching running baseline, with a timestamp-independent private backup.
  No automatic service restart, dependency build or data migration.
- Operator verified the underlying exact intersection on their own LINZ
  road-section database. The actual updated live service is not tested here.

## 20261223-002
- Restore the five missing tracked upstream resources; add fresh-install guide.

## 20261223-001
- Initial source snapshot and regression suite.
