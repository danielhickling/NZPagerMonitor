#!/usr/bin/env bash
# Old standalone clients may still have an upstream origin. Do not run an
# unverified automatic client upgrade on a remote receiver.
echo 'NZ Pager Monitor remote client updates are disabled pending a reviewed client migration. The native server updater does not update SDR clients.' >&2
exit 1
