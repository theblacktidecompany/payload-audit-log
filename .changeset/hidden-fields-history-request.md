---
'payload-audit-log': patch
---

Fix two problems found in 0.2.1:

- Editing a record no longer logs false changes to hidden fields. Payload reads the previous document with hidden fields but the saved one without them, so renaming a user was recorded as a password change, and editing an API key's description as a secret rotation. Hidden fields (and any field the saved document does not include) are now left out of `before` before the change list is built, so both the built-in diff and your `describe` callback get clean input.
- History no longer shows request details to everyone who can read the record. Entries still show who did what and the change list, but `request` (IP address, browser, location, headers) is left out for callers without audit-log read access (the plugin's `read` option). `requestId` is kept. Callers with that access still get the full entry.
