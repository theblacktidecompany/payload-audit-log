# payload-audit-log

## 0.2.3

### Patch Changes

- 17a425a: Fix false changes when a document is saved without touching its relationships or auth data.

  - Relationship and upload values are compared and stored by ID. `previousDoc` holds IDs while the saved document holds populated documents, so an unchanged relationship used to be recorded as a change. Both sides, and the `before`/`after` passed to `describe`, now hold IDs: an array of IDs for `hasMany`, and `{ relationTo, value }` with an ID for polymorphic fields, inside groups, arrays, blocks, tabs and rows too.
  - Payload's own auth fields on auth collections (`hash`, `salt`, `sessions`, `resetPasswordToken`, `resetPasswordExpiration`, `resetPasswordRequestedAt`, `loginAttempts`, `lockUntil`, `_verified`, `_verificationToken`, `apiKey`, `apiKeyIndex`, `enableAPIKey`, `hasAPIKey`) are left out of change lists. Only the fields Payload adds for the collection's `auth` settings are removed. `sessions` is no longer treated as a secret name, so an app's own `sessions` field elsewhere is recorded normally.

## 0.2.2

### Patch Changes

- 9a0e21f: Fix two problems found in 0.2.1:

  - Editing a record no longer logs false changes to hidden fields. Payload reads the previous document with hidden fields but the saved one without them, so renaming a user was recorded as a password change, and editing an API key's description as a secret rotation. Hidden fields (and any field the saved document does not include) are now left out of `before` before the change list is built, so both the built-in diff and your `describe` callback get clean input.
  - History no longer shows request details to everyone who can read the record. Entries still show who did what and the change list, but `request` (IP address, browser, location, headers) is left out for callers without audit-log read access (the plugin's `read` option). `requestId` is kept. Callers with that access still get the full entry.

## 0.2.1

### Patch Changes

- 212f690: The `api` context is now labelled "Custom API" instead of "Local API" in the Audit log page, its context filter, the entry details and the History tab. It marks REST requests under the `apiPrefix` option; Local API calls are recorded as `system`. The stored value is still `api`, so existing entries need no change. The README documents each context.

## 0.2.0

### Minor Changes

- e8471b7: - Block moves now say where the block came from. A move inside a box reads `Box 1.2: moved text from position 2 to 3`. A move from another box or group row reads `Box 1.2: moved text from Box 1.1`, and an edited block that also moved reads `edited text, moved from position 2 to 3`. The `block` change type gains two optional fields, `fromBox` and `fromGroup`, for the box and group row the block was in before. Entries written by 0.1.0 render as before.
  - An edited block now lists the fields that changed inside it, under its line, with the same word-level diff used for other fields. Unchanged fields and the block's `id`, `blockId` and `blockType` are left out.
  - Refused and failed GraphQL writes are now recorded with `context: 'graphql'`, following the same rules as REST, including `login_failed` for a failed GraphQL sign-in, which never stores the password. Read queries are not recorded. Local API calls that throw are still not recorded, because Payload does not run `afterError` hooks for them; the README explains how to write those entries yourself.

## 0.1.0

### Minor Changes

- First release: audit entries with change lists, refused and failed actions, Audit log page, record History tab, Postgres append-only SQL.
