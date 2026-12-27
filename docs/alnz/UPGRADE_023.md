# Build 20261227-023 — optional NZ Community Reference

## Install
Apply the application update in **Settings → System → Update**. No SSH,
dependency update or AI model changes are needed. The existing local reference
and enabled setting are preserved. Open **Settings → Site → MPDS Reference**
as a signed-in platform admin on a New Zealand site.

## Import a community reference privately
The application ships no RadioWiki code table. RadioWiki's [recorded revision
6930](https://www.radiowiki.org.nz/index.php?title=Ambulance_Chief_Complaint_Codes&oldid=6930)
was last updated 3 June 2026; this is not MPDS v15.0 or an official clinical
reference. Check that you have permission for private local storage/display
before importing. Do not distribute imported material in repository code,
backup archives or application packages.

1. Open the linked page, select **View source**, and copy the raw wiki source
   text from its source box (not the rendered page). Confirm its actual
   revision and change the version/source fields if using a different one.
2. In **NZ Community Reference — import wiki source**, paste the source text.
   Use **Preview import**. Review the accepted code/suffix counts and
   exclusions. The preview lists up to 100 excluded rows; reported line
   numbers refer to normalized parser input (preformatted tags may add lines).
3. Tick the permission/accuracy acknowledgement if appropriate and click
   **Import community reference**. Import replaces the existing reference
   atomically and disables the display.
4. Check specific codes in **Code lookup** and, if satisfactory, select
   **Enable interpretation**.

The parser accepts named wiki headings and literal preformatted blocks with
one code and description per line. Duplicate normalized keys, unclear
descriptions (including question marks), unsupported formats and ambiguous
protocol suffixes are excluded. Only individually listed suffixes within a
single numeric protocol section are accepted. Multiple aliases written as a
slash-separated suffix are not expanded. A full code explicitly excluded can
never receive a components-only fallback. No clinical validity or completeness
is implied by syntax validation. The reference is stored privately; the raw
source is not retained. The server does not visit the source website.

The existing exact-code UTF-8 CSV importer remains available and now supports
local RESP, RESPA, ECP and HCP codes. Select the actual reference type before
import; official/private exact-code matching is unchanged. As previously,
the source, edition, permission and actual clinical applicability are the
operator's responsibility.

## Display and category counts

The compact and expanded views in feed, search and archive show supported
reference entries only to platform administrators. Community data is clearly
marked unverified; where a base and suffix are individually listed, the
expanded view explicitly states that the full combination is not verified.
Unknown or excluded codes are not assigned guessed definitions. Priority and
raw paging text are unchanged. The standard MPDS letter expansions are
nonclinical labels, not a calculation of patient acuity.

With code interpretation enabled, the **Ambulance category** selector in
the feed groups recognised message headers by numeric MPDS protocol or local
code family. Counts represent the messages currently loaded in the browser
(including its paused snapshot, if paused); they are not historical totals or
deduplicated incidents. Labels are only used when the imported entries for a
category agree. Filtering is display-only and does not alter capture,
geocoding, storage or notifications. Other users cannot retrieve the reference.

This passive display is not a diagnosis, triage tool or dispatch instruction.
An exact listed code does not certify that the radio decode or description is
correct or current. No AI model generates determinant meanings.

## Verification
Local regression tests use fictional sample codes and descriptions to check
parser boundaries, conflict exclusion, local code format, components-only
matches, reference replacement, permissions, compatibility and message counts.
No full RadioWiki dataset or private dispatch content is included in the tests.
