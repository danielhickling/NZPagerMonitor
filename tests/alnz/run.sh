#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$(realpath "$0")")/../.."
root="$PWD"
echo '=== Backend/client JavaScript syntax ==='
while IFS= read -r -d '' file; do node --check "$file"; done < <(find backend/src backend/scripts client/src -name '*.js' -print0)
echo '=== Frontend JavaScript and module syntax (not JSX build) ==='
while IFS= read -r -d '' file; do node --check "$file"; done < <(find frontend/src frontend/scripts -type f \( -name '*.js' -o -name '*.mjs' \) -print0)
echo '=== Python syntax ==='
python3 - <<'PY'
import ast
from pathlib import Path
for path in Path('backend/data/linz').glob('*.py'):
    ast.parse(path.read_text(),filename=str(path))
print('Python sources parse successfully.')
PY
echo '=== FENZ location parser ==='
node --test tests/alnz/test_fenz.js
echo '=== NZ POCSAG intersections ==='
node --test tests/alnz/test_pocsag_intersections.js
echo '=== Private MPDS reference ==='
node --test tests/alnz/test_mpds_reference.js
echo '=== NZ incident formats, job timelines and event search ==='
node --test tests/alnz/test_nz_incident_formats.mjs
PYTHONDONTWRITEBYTECODE=1 python3 tests/alnz/test_fenz_event_search.py
echo '=== NZ received priority and station-cover display ==='
node --test tests/alnz/test_nz_message_display.mjs
echo '=== NZ local AI ==='
node --test tests/alnz/test_local_ai.js
echo '=== Message FTS maintenance ==='
node --test tests/alnz/test_message_fts.js
echo '=== FLEX_NEXT parser ==='
node tests/alnz/test_flex_next.js
echo '=== Offline LINZ address index ==='
(cd backend/data/linz && PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v test_nz_linz)
echo '=== NZ POCSAG unit property fallback ==='
PYTHONDONTWRITEBYTECODE=1 python3 tests/alnz/test_units.py
echo '=== FENZ resolver and intersections ==='
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$root/backend/data/linz" python3 tests/alnz/test_fenz.py
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$root/backend/data/linz" python3 tests/alnz/test_roads.py
echo '=== Build 009 regression checks ==='
node --test tests/alnz/test_build009.js
echo "=== Receiver health and persistence ==="
node --test tests/alnz/test_receiver_health.js
echo "=== RF commissioning diagnostics ==="
node --test tests/alnz/test_rf_diagnostics.js
echo "=== Per-protocol supervision ==="
node --test tests/alnz/test_protocol_supervision.js
echo '=== Consolidated system health ==='
node --test tests/alnz/test_system_health.js
echo '=== Map display ==='
node tests/alnz/test_display.mjs
echo '=== Feed pause and capcode entry ==='
node tests/alnz/test_ui_logic.mjs "$root/frontend"
echo '=== NZ Git updater and migration guards ==='
for file in update.sh update-web.sh client/update.sh tools/nz/update-common.sh tools/nz/migrate-host.sh tools/nz/update-dependencies.sh; do bash -n "$file"; done
node --test tests/alnz/test_nz_update.js
node --test tests/alnz/test_update_changelog.js
echo '=== Managed dependency maintenance ==='
node --test tests/alnz/test_dependency_maintenance.js
node --test tests/alnz/test_web_updates.js
echo "=== Validated RTL-FM options and serial assignments ==="
node --test tests/alnz/test_rtl_fm_config.js
echo '=== New Zealand regional settings ==='
node --test tests/alnz/test_nz_timezone.js
echo 'All source-level ALNZ regression checks passed.'
