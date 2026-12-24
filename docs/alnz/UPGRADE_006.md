# NZ Pager Monitor Build 006 — separate NZ POCSAG intersection parsing

This upgrade is for the matching Build 005 source. It retains the Build 004
FTS5 fix and Build 005 FENZ street-reference fallback. It uses the existing
LINZ road-section database; no new datasets or migrations are required.

After copying the release ZIP into the Pi service user's home directory:

```bash
cd ~
unzip ALNZ_PagerMonitor_20261224-006.zip -d ALNZ_PagerMonitor_20261224-006
cd ALNZ_PagerMonitor_20261224-006/pagermonitor
bash tools/alnz/apply-build-006.sh ~/pagermonitor --check
bash tools/alnz/apply-build-006.sh ~/pagermonitor
```

The installer tests, checks source hashes and stages a frontend build using
the installed dependencies. Only then does it briefly stop the service, take
private backups of message databases and changed source/dist, install the
updated files, start the service and check health. It does not clear messages,
modify the LINZ data, or change receiver/accounts/aliases/settings. On a
hash mismatch, stop rather than forcing an update. On success, Ctrl+F5 Chrome.

## What is recognised

NZ POCSAG only, with a labelled Flat/Unit field and two plausible road names
separated by & or /. Standard numbered/unit fields keep the existing parser.
The narrowly observed concatenation S/ST + CHRISTCHURCH CENTRAL is repaired;
other broken or ambiguous road names are not guessed. All candidate splits
are checked against exact locality and actual intersecting LINZ geometry.
The message is not modified. No reference to a private house number is created.

An unmatched junction stays unmapped; the browser does not send this new
intersection-shaped class of POCSAG message to Nominatim. Newly received
messages and manual Re-geocode use the new parser. Existing history is
not automatically re-geocoded. FENZ/FLEX code and approximate pins are unchanged.

To test offline without creating a live event, use Node to call parseLocation
and geocodeAddress. Use your own test message, and inspect results locally:

```bash
cd ~/pagermonitor/backend
node <<'JS'
const {parseLocation,geocodeAddress}=require('./src/utils/parseLocation');
const text='EXAM1 RED 1 ; Flat/Unit: /ALPHA RD & BETA ST EXAMPLE SUBURB EXAMPLE CITY';
const loc=parseLocation(text,'nz',null,'POCSAG1200');
console.log(loc.candidates);
geocodeAddress(loc.candidates || [],'nz',text).then(console.log);
JS
```

The synthetic test names above may not exist in the actual database; use
a known validated intersection. A successful result has provider
linz_road_intersection. Source-level tests including real synthetic geometry
passed; the live frontend build and deployment are checked by the installer.

## Source control

This is a historical, numbered installer for the matching ALNZ runtime.
The private GitHub main branch contains the published ALNZ changes with
verified source trees. Original release bundles retain their original
commit IDs; do not force-push or merge the old bundle over GitHub main.
See [NZ Pager Monitor Git workflow](../../README_ALNZ.md) for current development
instructions. The installer does not replace the running checkout's Git
history or publish any private runtime data.
