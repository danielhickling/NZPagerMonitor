# ALNZ PagerMonitor — development baseline

**Release identifier:** ALNZ_PagerMonitor_20261223-003
**Upstream project:** [Dj3ky/PagerMonitor](https://github.com/Dj3ky/PagerMonitor) (MIT; original LICENSE preserved)  
**Imported application versions:** frontend, backend and SDR client 2.5.0  
**Snapshot:** source supplied by the operator on 23 December 2026.

This is the local ALNZ source baseline, not an upstream Git fork with inherited
Git history and not a production installation package. It deliberately does
not modify or deploy to the live Raspberry Pi. The follow-up Git archive identifies upstream HEAD as
`d87a22d2a8764ea31f36903a3878484421e3213a` (fix logout mechanism). Its five
tracked resources are restored unchanged. The ALNZ repository starts at our
custom source snapshot, not at that upstream commit.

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

## Fresh installation

All five missing tracked upstream resources have now been restored:
the root, backend and client example environment files and the two
Slovenian reference JSON files. See [ALNZ fresh-install guide](docs/alnz/FRESH_INSTALL.md)
for a controlled, manual setup of a new Raspberry Pi using the local
source, the lockfiles, and the separately obtained LINZ data. The guide
does not grant passwordless sudo or replace an existing service.

This is now a complete source baseline with respect to the five previously
missing resources, not a tested standalone installer. Installation still
requires Debian and npm dependencies, a supported decoder, separately
imported LINZ data, new credentials, and receiver configuration. No database,
aliases, recordings, credentials, generated frontend bundle or machine-specific
environment file are included. Upstream application version remains 2.5.0;
the ALNZ release tag identifies our build.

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

The local repository preserves the ALNZ root commit, the restored-resource
commit, the FENZ road-type hotfix and all three release tags.
No remote is configured and nothing is pushed to public GitHub. If publishing
a private remote in future, maintain original MIT attribution, review the
inherited GitHub release workflows, and compare upstream changes deliberately
rather than merging automatically. The original README/INSTALL/CHANGELOG are
retained as upstream reference, not instructions to update our live Pi.

**Do not run upstream `git pull`, `update.sh`, or the web updater on the
working receiver as a way to install this source snapshot.** Do not overwrite
the original Pi repository, databases or .env. Prepare a controlled installer/upgrade and test it
on a separate checkout. Keep the live configuration and database outside
Git. No emergency dispatch or life-safety dependency should rely on this
unvalidated monitor.

## Build 003 live hotfix

Only the NZ FLEX FENZ parser has a runtime change. GLD expands to GLADE.
See [ALNZ changelog](docs/alnz/CHANGELOG_ALNZ.md). On the matching live source,
the optional `tools/alnz/apply-fenz-glade.sh` script checks the old and new
parser hashes, saves a private copy and replaces only that parser. No
database or UI build changes; a planned service restart is required to
load the parser. Do not use the full source archive to overwrite a live Pi.
