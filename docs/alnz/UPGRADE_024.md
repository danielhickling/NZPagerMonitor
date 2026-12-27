# Build 20261227-024 — simple ambulance reference import

Update through **Settings → System → Update** (application only). No SSH,
receiver dependency update or AI changes are required.

1. Open **Settings → Site → MPDS Reference**, as a platform administrator
   with New Zealand selected as the geocoding country.
2. Choose your permitted CSV or supported community TXT file.
3. Click **Import reference**. It confirms permission to privately store
   and display the reference, replaces the existing reference, and enables
   interpretation in a single action.

The result is displayed beside the button and the reference status refreshes.
An invalid file is rejected before the active reference is replaced. The
default reference type is Community (unverified); its edition is unspecified
and the source identifies the local filename. Expand **Reference details
(optional)** to specify actual provenance or select a private edition CSV
(which requires accurate edition and source). The original private import
and community preview/import API routes retain their prior semantics.

CSV must be UTF-8 and contain the supported five columns (a blank template
is available under optional details). Community TXT must contain supported
wiki-source headings and preformatted blocks. TXT imports additionally
preserve separately listed suffixes and exclusion information; the CSV
format contains exact listed entries only. Duplicate or uncertain community
TXT keys are excluded and counts reported; invalid CSV rejects the file.
Maximum file size: 512 KiB, maximum 5,000 entries (including suffix entries).

Existing reference data and enabled state are preserved when updating the
application. New imports replace the entire previous reference. Disable
interpretation or remove the local reference at any time. Reference data
is private to the installation and available only to signed-in platform
administrators. No data is published to the repository, sent to external AI,
added to notifications, or written into original pager messages.

Community code descriptions are not an official clinical reference. A
successful import validates data format, not clinical accuracy or currency.
No missing code meaning is inferred.

## Verification

Regression tests cover simple CSV import without metadata, atomic failure,
authorisation, exact private-reference compatibility, community TXT suffix
and exclusion handling, and the simplified UI integration. Fixtures contain
fictional descriptions only.
