# ALNZ PagerMonitor — development baseline

**Release identifier:** ALNZ_PagerMonitor_20261223-001  
**Upstream project:** [Dj3ky/PagerMonitor](https://github.com/Dj3ky/PagerMonitor) (MIT; original LICENSE preserved)  
**Imported application versions:** frontend, backend and SDR client 2.5.0  
**Snapshot:** source supplied by the operator on 23 December 2026.

This is the local ALNZ source baseline, not an upstream Git fork with inherited
Git history and not a production installation package. It deliberately does
not modify or deploy to the live Raspberry Pi. The last previously observed
upstream commit was `d87a22d` (fix logout mechanism); the exact current Pi
HEAD was not included with the source export, so it is not asserted as the
parent of this new root commit.

## What is preserved

- Native Raspberry Pi backend, web frontend and optional remote SDR client.
- Stable serial-based dual-dongle support and FLEX_NEXT parser compatibility.
- Existing NZ FLEX and POCSAG parsing, LINZ offline exact-address index helpers,
  FENZ code extraction, embedded coordinate validation and road-junction
  lookup (FENZ geocoding revision 003).
- ALNZ map expiry/latest-RIC/incident grouping and protocol filtering.
- Live-feed pause/resume and CAPCODE list entry fixes.
- Original package manifests, backend/frontend lockfiles, source assets,
  install and update scripts, documentation, license and upstream workflows.

The application source is preserved as exported; no application behavior was
changed while creating this baseline. The Git ignore rules now explicitly
retain only Python source files in the LINZ runtime directory. Superseded
installation backups and stale source copies were removed from this clean
snapshot, not from the Pi or original archive.

## Current development and verification

Run the dependency-free regression checks from the root on a development
machine with Node.js and Python 3:

```bash
bash tests/alnz/run.sh
```

Includes backend/client syntax, JavaScript/module syntax, Python syntax,
FLEX_NEXT and POCSAG parser compatibility, FENZ parser, offline LINZ address
and road index fixtures, map display and feed pause/CAPCODE logic. These are
source and synthetic data checks, **not** a production RF or browser test.
A full Vite build and backend installation require the npm dependencies.

## Missing upstream resources — outstanding before clean installation

The operator's export intentionally excluded all environment files and runtime
data, including these public **tracked examples/resources** referenced by the
original scripts:

- `.env.example`
- `backend/.env.example`
- `client/.env.example`
- `backend/data/si_streets.json`
- `backend/data/gasilska_regija.json`

The example templates are needed for the original clean-install paths. The
Slovenian reference data is not required for the ALNZ offline NZ lookup,
but should be restored from the matching upstream snapshot for completeness.
Do not fabricate these or copy actual .env files. From the **existing Pi
checkout**, export only the matching Git HEAD versions (not live files):

```bash
cd ~/pagermonitor
git rev-parse HEAD
git archive --format=tar.gz \
  --output="$HOME/ALNZ_PagerMonitor_Upstream_Resources_001.tar.gz" \
  HEAD -- .env.example backend/.env.example client/.env.example \
  backend/data/si_streets.json backend/data/gasilska_regija.json
```

If a path does not exist at HEAD, report that rather than exporting private
files. A fresh ALNZ installer will additionally need the NZ-specific setup
instructions, separately imported LINZ address and road ZIPs, new user
credentials and receiver settings. The uploaded snapshot intentionally
includes no database, aliases, recordings, credentials, generated bundle or
machine-specific environment file. The application remains at upstream
version 2.5.0; the separate ALNZ tag identifies our specific development build.

## Known issue to fix next

The original FTS5 external-content message deletion code remains in
`backend/src/routes/admin.js`, `backend/src/services/database.js` and
`backend/src/services/archive.js`. The earlier manual purge addressed the
live database but the exported source still directly deletes from
`messages_fts`. A future revision should implement safe, transactional
FTS5 maintenance for single deletion, bulk deletion and archiving, with
synthetic SQLite tests. Do not rely on the delete-all button being repaired
by this baseline.

## Version control and upgrades

The new repository contains a local ALNZ root commit and the release tag.
No remote is configured and nothing is pushed to public GitHub. If publishing
a private remote in future, maintain original MIT attribution, review the
inherited GitHub release workflows, and compare upstream changes deliberately
rather than merging automatically. The original README/INSTALL/CHANGELOG are
retained as upstream reference, not instructions to update our live Pi.

**Do not run upstream `git pull`, `update.sh`, or the web updater on the
working receiver as a way to install this source snapshot.** Do not overwrite
the original Pi repository, databases or .env. First finish the missing
tracked resources, prepare a controlled installer/upgrade, and test it
on a separate checkout. Keep the live configuration and database outside
Git. No emergency dispatch or life-safety dependency should rely on this
unvalidated monitor.
