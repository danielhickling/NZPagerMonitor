# ALNZ Build 008 — POCSAG unit property fallback

For matching Build 007 runtime files. Copy the ZIP into the Pi service
user's home and run:

```bash
cd ~
unzip ALNZ_PagerMonitor_20261224-008.zip -d ALNZ_PagerMonitor_20261224-008
cd ALNZ_PagerMonitor_20261224-008/pagermonitor
bash tools/alnz/apply-build-008.sh ~/pagermonitor --check
bash tools/alnz/apply-build-008.sh ~/pagermonitor
```

Stop on a hash mismatch. The installer tests and builds the frontend in
staging, backs up source/dist and live message databases, then briefly
restarts the service and checks health. Hard-refresh the browser after
success. No messages, aliases, receiver settings or LINZ data are altered.

## Lookup rules

NZ POCSAG, labelled Flat/Unit fields only. For example, an explicit
unit '25 /1228' is first looked up as '25/1228'. Only if LINZ returns
not_found (not ambiguous) is the exact main address '1228' tried in the
same reported locality. A single verified parent address receives an
approximate property marker. The original message text remains unchanged.
No broad location search, fuzzy matches, guessed house numbers or unit
substitution. Existing FENZ/FLEX and ordinary numbered addresses retain
their lookup behavior. Ambiguous exact units or parent addresses stay
unmapped. No new database migration required. New messages and manual
Re-geocode use the updated logic, no automatic historical backfill.

Test the parser and offline resolver without inserting an event:

```bash
cd ~/pagermonitor/backend
node <<'JS'
const {parseLocation,geocodeAddress}=require('./src/utils/parseLocation');
const text='TEST ; Flat/Unit:25 /1228 ALPHA RD EXAMPLE SUBURB';
const loc=parseLocation(text,'nz',null,'POCSAG1200');
geocodeAddress(loc.candidates || [],'nz',text).then(console.log);
JS
```

Replace the fictional address with a known local test address. A matched
unit has provider linz; a matched main property has provider
linz_unit_reference. The latter is approximate and must not be used as an
exact dispatch location. The production data and live Pi are not included
in the synthetic tests.

## Private Git

From the clean private clone, fetch the included bundle, fast-forward and push:

```bash
git fetch /path/to/ALNZ_PagerMonitor_20261224-008.bundle main:refs/remotes/alnz-release/main --tags
git switch main
git merge --ff-only refs/remotes/alnz-release/main
git push origin main
git push origin ALNZ_PagerMonitor_20261224-008
```

Keep private logs, data and credentials out of Git.
