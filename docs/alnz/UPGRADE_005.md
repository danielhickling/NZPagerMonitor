# NZ Pager Monitor Build 005 - street references and LINE road suffix

Install only over the matching Build 004 source. This release retains the FTS5
repair, uses the existing LINZ data and keeps messages, archives, settings,
aliases and accounts intact.

After copying the ZIP into the Pi service user's home directory:

```bash
cd ~
unzip ALNZ_PagerMonitor_20261224-005.zip -d ALNZ_PagerMonitor_20261224-005
cd ALNZ_PagerMonitor_20261224-005/pagermonitor
bash tools/alnz/apply-build-005.sh ~/pagermonitor --check
bash tools/alnz/apply-build-005.sh ~/pagermonitor
```

The installer stops on an unexpected source hash. Run as the usual service
user, not root. It tests, stages the frontend using the existing dependencies,
then briefly stops the service, backs up both message databases and the old
source/dist, ensures the LINZ road-name index exists, installs the updated code
and restarts PagerMonitor. The LINZ index is additive only (no address rows
are changed), may use some disk space and take a short time to build, and does
not require a new dataset. The rollback for pre-start errors leaves that
ordinary additional index in place. No message purge or retroactive geocoding
occurs. Once installed, Ctrl+F5 in Chrome.

## Geocoding behavior

- Recognises LINE in NZ FENZ numbered, road-only and cross-street locations.
- Validated exact address / XY / intersection behavior is unchanged.
- Only a clean FENZ FLEX road-only message can use an approximate street
  reference. One exact road and one exact locality group must match.
- Choose No. 1 if it exists, otherwise the lowest available unique plain positive
  house number in that locality. Units, suffix-only numbers and ranges are
  not considered. Ambiguous or missing records remain unmapped. Never
  substitute for a failed explicit numbered address.
- All references remain clearly marked approximate on the map; they are not
  incident addresses. Do not use them for emergency navigation or dispatch.
- This release does not implement the proposed bounding-cross-street midpoint.
- The fallback is on by default; ALNZ_FENZ_ROAD_REFERENCE=false in backend/.env
  disables it. POCSAG address extraction is unchanged.

To test the exact offline street reference without inserting a live message:

```bash
cd ~/pagermonitor/backend/data/linz
python3 - <<'PY'
from nz_fenz_geocode import street_reference
print(street_reference('nz_addresses.db', ['EXAMPLE LINE EXAMPLE LOCALITY EXAMPLE CITY']))
PY
```

Replace the synthetic road and locality with the test query you want. A matched
result contains approximate=True and provider=linz_road_reference. Inspect
the result locally, not externally. No full live Pi installation was performed
by the developer; source-level tests passed and the installer validates the
frontend build on the target machine before stopping PagerMonitor.

## Source control

This is a historical, numbered installer for the matching ALNZ runtime.
The private GitHub main branch contains the published ALNZ changes with
verified source trees. Original release bundles retain their original
commit IDs; do not force-push or merge the old bundle over GitHub main.
See [NZ Pager Monitor Git workflow](../../README_ALNZ.md) for current development
instructions. The installer does not replace the running checkout's Git
history or publish any private runtime data.
