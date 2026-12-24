# ALNZ Build 007 — POCSAG junction improvements

For matching Build 006 runtime files only. Use the normal service user.

```bash
cd ~
unzip ALNZ_PagerMonitor_20261224-007.zip -d ALNZ_PagerMonitor_20261224-007
cd ALNZ_PagerMonitor_20261224-007/pagermonitor
bash tools/alnz/apply-build-007.sh ~/pagermonitor --check
bash tools/alnz/apply-build-007.sh ~/pagermonitor
```

Stop on a source hash mismatch. The installer runs regression tests, backs
up the live message databases and the three modified source files privately,
restarts the backend and checks its health. No new LINZ downloads, schema
changes or frontend rebuild. No messages or settings are cleared.

## Changes

- Missing second road suffix: try exact supported road types in the reported
  locality. Require a unique verified intersection.
- Locality boundaries: if the exact two-road lookup cannot find a junction,
  derive a unique district from named road sections in the reported locality.
  Require a unique geometrically confirmed junction within 500 m of one of
  those sections. Never combine a missing-suffix guess with district fallback.
- Ambiguous, corrupted or unverified matches remain unmapped. No private
  house-number placeholder is invented. The 500 m threshold is conservative
  and is not validated against the live Pi's data.
- Existing FENZ/FLEX and numbered POCSAG geocoding remain unchanged.
  Historical messages may be manually re-geocoded; no automatic backfill.

Test using a local Node call (does not insert an event):

```bash
cd ~/pagermonitor/backend
node <<'JS'
const {parseLocation,geocodeAddress}=require('./src/utils/parseLocation');
(async()=>{
 for(const address of ['ALPHA RD & BETA ST EXAMPLE SUBURB','ALPHA HWY & BETA EXAMPLE SUBURB']){
  const text='TEST ; Flat/Unit: /'+address;
  const loc=parseLocation(text,'nz',null,'POCSAG1200');
  console.log(await geocodeAddress(loc.candidates || [],'nz',text));
 }
})().catch(console.error);
JS
```

Replace the fictional road names with a known junction in your local index.
Providers: linz_road_intersection, linz_road_intersection_suffix,
linz_road_intersection_district. A null result means the junction could not
be verified under these rules.

## Private Git

From the clean private clone, fetch the bundle, fast-forward and push:

```bash
git fetch /path/to/ALNZ_PagerMonitor_20261224-007.bundle main:refs/remotes/alnz-release/main --tags
git switch main
git merge --ff-only refs/remotes/alnz-release/main
git push origin main
git push origin ALNZ_PagerMonitor_20261224-007
```

Keep live message data and settings out of Git.
