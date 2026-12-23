# ALNZ changes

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
- Initial ALNZ source snapshot and regression suite.
