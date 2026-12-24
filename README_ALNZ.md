# NZ Pager Monitor — source provenance and Git workflow

For the current release, features and installation links, see the
[main project README](README.md). See the [release changelog](docs/alnz/CHANGELOG_ALNZ.md)
for the individual numbered revisions.

## Imported source

NZ Pager Monitor (originally ALNZ PagerMonitor) began as an operator-supplied custom source snapshot
from 23 December 2026. The upstream project is
[Dj3ky/PagerMonitor](https://github.com/Dj3ky/PagerMonitor), MIT.
The imported backend, frontend and SDR client declare application version 2.5.0.
The supplied upstream export identified commit
`d87a22d2a8764ea31f36903a3878484421e3213a` (fix logout mechanism).
This repository does not claim to inherit that commit's Git ancestry.
See [source baseline metadata](docs/alnz/SOURCE_BASELINE.json) and
[restored upstream resources](docs/alnz/UPSTREAM_RESOURCES.json).

The imported source includes the original license, dependencies, example
environment files and optional features. The development baseline also
preserves the operator's NZ decoding/address improvements, map selection
and feed input fixes. Later builds add further LINZ resolution safeguards,
SQLite FTS5 maintenance and controlled upgrades.

## Repository and release history

The GitHub repository
[danielhickling/NZPagerMonitor](https://github.com/danielhickling/NZPagerMonitor)
is now the canonical development source. The repository has been renamed to NZPagerMonitor. Historical release filenames
and internal compatibility identifiers retain ALNZ, but the project display
name is NZ Pager Monitor. Builds 004 through 008 were
published as fast-forward commits with verified tree hashes. GitHub assigned
new commit IDs, so the original distributed bundle commit IDs and local
release tags do not necessarily match the remote commits.

Use a fresh authenticated clone or a clean checkout already following
GitHub main for development. Do **not** force-push original release bundles
over the current remote history. Build 010 supports guarded native system updates after a one-time migration
into a clean canonical NZ checkout. See [the migration/update guide](docs/alnz/UPGRADE_010.md). Do not use a Git reset or upstream updater to overwrite the live receiver.

No private message data, local aliases, LINZ CSV archives or generated
indexes, credentials, or running-service settings belong in Git. Maintain
separate private operational backups and preserve upstream attribution.

## Development and testing

```bash
bash tests/alnz/run.sh
```

Source tests use synthetic fixtures. Run a frontend production build when
changing JSX or shared display modules. Review the per-build upgrade
manifest and test on a separate installation before changing a running
receiver. See the [fresh setup guide](docs/alnz/FRESH_INSTALL.md) and
[Build 009 upgrade guide](docs/alnz/UPGRADE_009.md).
