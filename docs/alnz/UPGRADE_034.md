# NZ Pager Monitor 20261229-034 — New Zealand regional settings

Install using **Settings → System → Update**. An application-only update is
sufficient. Then open **Settings → Site → Site Settings → Regional settings**:

- Date & time locale: **en-NZ — English (New Zealand)**
- Server timezone: **New Zealand — Auckland (NZST/NZDT)**
- Time format: choose 24-hour or 12-hour according to preference.

Click **Save regional settings**. The selected IANA timezone is
`Pacific/Auckland`, which automatically follows New Zealand Standard Time
(UTC+12) and New Zealand Daylight Time (UTC+13); no seasonal manual adjustment
is needed. The timezone preview includes a zone abbreviation or offset.

This setting uses the existing server notification-date formatter and backup
filename timestamp formatter. Browser feed/map timestamps continue to use the
browser's local timezone, as before. The locale controls the date/time format,
not the timezone. Neither setting changes the OS timezone, stored message
timestamps, radio configuration, or other regional settings automatically.
Existing values remain unchanged until the administrator saves a selection.
