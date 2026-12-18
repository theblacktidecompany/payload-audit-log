---
'payload-audit-log': patch
---

Fix false changes when a document is saved without touching its relationships or auth data.

- Relationship and upload values are compared and stored by ID. `previousDoc` holds IDs while the saved document holds populated documents, so an unchanged relationship used to be recorded as a change. Both sides, and the `before`/`after` passed to `describe`, now hold IDs: an array of IDs for `hasMany`, and `{ relationTo, value }` with an ID for polymorphic fields, inside groups, arrays, blocks, tabs and rows too.
- Payload's own auth fields on auth collections (`hash`, `salt`, `sessions`, `resetPasswordToken`, `resetPasswordExpiration`, `resetPasswordRequestedAt`, `loginAttempts`, `lockUntil`, `_verified`, `_verificationToken`, `apiKey`, `apiKeyIndex`, `enableAPIKey`, `hasAPIKey`) are left out of change lists. Only the fields Payload adds for the collection's `auth` settings are removed. `sessions` is no longer treated as a secret name, so an app's own `sessions` field elsewhere is recorded normally.
