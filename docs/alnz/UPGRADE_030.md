# Build 20261227-030 — Central-qualified NZ street names

Install the application-only update in **Settings → System → Update**.

The numbered address lookup now treats a known road-type abbreviation
before the explicit CENTRAL qualifier as equivalent to its full form,
for example ST CENTRAL / STREET CENTRAL. All supplied address evidence
is preserved: the house number, unit, road qualifier and locality. The
qualifier is not removed or substituted for a different direction.

Both full and abbreviated road keys are queried in existing indexes, so
there is no rebuild or schema migration. Multiple matching address
records are still ambiguous. For compound units, an exact unit takes
precedence; the existing unique parent-property fallback remains labelled
approximate. Missing and ambiguous parent properties are not guessed.
Road-only and intersection matching are not changed.

For already stored unmapped messages, expand the row and use Re-geocode.
New incoming messages use the revised lookup automatically. Actual
address availability and locality matches depend on the installed LINZ
dataset, which is not available in the development environment.

Synthetic tests cover parsing, exact units, legacy index keys, unique
parent matches and ambiguity rejection. No changes to AI, SDR, source
messages or stored coordinates.
