# payload-audit-log

An audit log for Payload CMS 3. The plugin records every successful change and every sign-in and
sign-out, and records refused and failed REST and GraphQL writes, in an `audit-events` collection
that can be read but not changed. Local API calls that throw are not recorded. It also adds an Audit
log page to the admin panel, a History tab to each audited record, and a JSON History endpoint and
CSV export.

## Install

```sh
bun add payload-audit-log
```

## Usage

Add the plugin to your Payload config:

```ts
import { auditLogPlugin } from 'payload-audit-log'
import { buildConfig } from 'payload'

export default buildConfig({
  collections: [
    // your collections
  ],
  plugins: [
    auditLogPlugin({
      collections: ['posts', 'pages'],
      read: ({ req }) => Boolean(req.user),
    }),
  ],
})
```

`collections` and `read` are required. `read` is a Payload access function: it controls who can read
the audit entries in the admin panel and through the API and CSV export. The audit collection
always refuses create, update and delete.

### Options

| Option              | Type                                                                   | Default                                   | Description                                                                                                                                                                                                                                                                                                           |
| ------------------- | ---------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `collections`       | `string[]`                                                             | required                                  | Slugs of the collections to audit.                                                                                                                                                                                                                                                                                    |
| `read`              | `Access`                                                               | required                                  | Payload access function for reading audit entries.                                                                                                                                                                                                                                                                    |
| `admin`             | `CollectionConfig['admin']`                                            | Payload defaults                          | Admin options merged into the audit collection's admin config. The plugin's defaults set a description and `useAsTitle: 'resourceTitle'`.                                                                                                                                                                             |
| `apiKeyCollections` | `string[]`                                                             | `[]`                                      | Collections whose documents are API keys. Their users are recorded with actor type `api_key`, and they never receive History.                                                                                                                                                                                         |
| `apiPrefix`         | `null \| string`                                                       | `null`                                    | The URL prefix of your own custom API endpoints, for example `/api/custom`. REST requests whose path starts with it are recorded with context `api`, shown as "Custom API" in the admin. Do not set it to Payload's own REST route (`/api`), or every REST request becomes `api`. When `null`, no request gets `api`. |
| `authCollections`   | `string[]`                                                             | Audited collections with `auth: true`     | Auth collections to record sign-in and sign-out for. Defaults to every collection in `collections` that has auth enabled.                                                                                                                                                                                             |
| `describe`          | `(args: { after; before; collection }) => Change[] \| undefined`       | The built-in field diff                   | Returns your own readable change list for a record. Returning `undefined` falls back to the built-in `diffFields`. See [describe](#describe).                                                                                                                                                                         |
| `enabled`           | `boolean`                                                              | `true`                                    | Set to `false` to disable the plugin entirely.                                                                                                                                                                                                                                                                        |
| `historyTab`        | `boolean`                                                              | `true`                                    | Adds the History tab to audited records' edit views. Set to `false` to leave the edit views unchanged.                                                                                                                                                                                                                |
| `listView`          | `boolean`                                                              | `true`                                    | Uses the Audit log page as the audit collection's list view. Set to `false` to use Payload's default list view.                                                                                                                                                                                                       |
| `resourceKey`       | `(doc: Record<string, unknown>, collection: string) => null \| string` | No key (`null`)                           | Computes a stable business key for a record, such as its slug or order number, stored as `resourceKey`.                                                                                                                                                                                                               |
| `resourceTitle`     | `(doc: Record<string, unknown>, collection: string) => null \| string` | `title`, `name`, `email`, then `filename` | Computes the display title for a record, stored as `resourceTitle`.                                                                                                                                                                                                                                                   |
| `secretFields`      | `string[]`                                                             | `[]`                                      | Extra field names treated as secrets in addition to `SECRET_KEYS`. See [Secret handling](#secret-handling).                                                                                                                                                                                                           |
| `slug`              | `string`                                                               | `'audit-events'`                          | Collection slug for the audit entries. For Postgres, the table name is this slug with dashes replaced by underscores.                                                                                                                                                                                                 |
| `versionField`      | `null \| string`                                                       | `null`                                    | Name of a field holding a numeric version, recorded in `state.before.versionNumber` and `state.after.versionNumber`. The field is also ignored when diffing changes.                                                                                                                                                  |

An app can skip recording a single operation by passing `context: { auditSkip: true }` to that
Payload call. `auditSkip` is read from `req.context`, so pass it per call rather than setting it on a
shared `req`.

Requests authenticated with Payload's built-in API key strategy (`req.user._strategy === 'api-key'`)
are recorded with actor type `api_key` and `keyName` from the user's name or title, even when their
collection is not listed in `apiKeyCollections`. Such callers never receive History.

## What's recorded

Each entry is stored in the audit collection. The collection has these columns:

| Field           | Type   | Content                                                                   |
| --------------- | ------ | ------------------------------------------------------------------------- |
| `action`        | select | What happened. See [Actions](#actions).                                   |
| `result`        | select | `success`, `refused` or `failed`. See [Results](#results).                |
| `actorType`     | select | `user`, `api_key` or `system`.                                            |
| `actorEmail`    | text   | The actor's email address, when there is one.                             |
| `context`       | select | `admin`, `rest`, `graphql`, `api` or `system`. See [Contexts](#contexts). |
| `resourceType`  | text   | The audited collection's slug.                                            |
| `resourceId`    | text   | The record's ID.                                                          |
| `resourceKey`   | text   | The value from the `resourceKey` option.                                  |
| `resourceTitle` | text   | The value from the `resourceTitle` option, or the default title.          |
| `requestId`     | text   | The request's `x-request-id` header, or a generated UUID.                 |
| `createdAt`     | date   | When the entry was written.                                               |
| `updatedAt`     | date   | Payload timestamp. Entries cannot be updated through Payload.             |

These fields hold JSON:

| Field     | Content                                                                                                                                                                                                                                                                                             |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `actor`   | `{ id, collection, email, name, keyName, type, roles }`. `roles` is a list of strings taken from the user's `roles` field.                                                                                                                                                                          |
| `state`   | `{ before, after }`, each `{ status, versionNumber }` or `null`. `status` is `_status`; `versionNumber` comes from `versionField`.                                                                                                                                                                  |
| `changes` | A list of changes. A field change is `{ kind: 'field', path, label, before, after, truncated? }`; a secret change is `{ kind: 'secret', path, label }`; a block change records `op` (`added`, `edited`, `moved`, `removed`) with its block and position. See [describe](#describe) for every field. |
| `request` | `{ id, headers, ip, location: { country, city }, method, path, status, userAgent }`. See [Request details](#request-details).                                                                                                                                                                       |
| `error`   | `{ name, message, status }` for failed and refused actions, or `null` for a success.                                                                                                                                                                                                                |

Deleted records have an empty `changes` list and `state.after` is `null`.

### Actions

| Action                | Meaning                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `created`             | A record was created.                                                                                              |
| `draft_saved`         | A draft was created or saved on a collection with drafts enabled.                                                  |
| `published`           | A record on a collection with drafts was published.                                                                |
| `unpublished`         | A record was unpublished.                                                                                          |
| `updated`             | A record was updated without a draft, publish or trash transition.                                                 |
| `version_restored`    | A previous version was restored.                                                                                   |
| `trashed`             | A record was moved to the trash.                                                                                   |
| `restored_from_trash` | A record was restored from the trash.                                                                              |
| `deleted`             | A record was deleted.                                                                                              |
| `promoted`            | Available for apps that write their own entries with `writeAuditEvent`; the plugin does not produce it on its own. |
| `login`               | A user signed in.                                                                                                  |
| `login_failed`        | A sign-in attempt failed.                                                                                          |
| `logout`              | A user signed out.                                                                                                 |

### Results

| Result    | Meaning                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| `success` | The action completed and was saved.                                                                         |
| `refused` | The action was rejected before it completed, with status 400, 401, 403 or 423 (validation, auth or access). |
| `failed`  | The action raised any other error.                                                                          |

Refused and failed entries are written for REST and GraphQL requests. GraphQL entries have
`context: 'graphql'`, follow the same rules, and are matched by mutation name; read queries and the
auth mutations other than login are not recorded. Local API calls (`payload.create`,
`payload.update` and so on) that throw are not recorded, because Payload does not run `afterError`
hooks for them: the error goes to the caller, who can write an entry with `writeAuditEvent`.

### Contexts

| Context   | Label       | Meaning                                                                                   |
| --------- | ----------- | ----------------------------------------------------------------------------------------- |
| `admin`   | Admin panel | A REST request sent from the admin panel (its referer is under the admin route).          |
| `rest`    | REST API    | Any other REST request.                                                                   |
| `graphql` | GraphQL     | A GraphQL request.                                                                        |
| `api`     | Custom API  | A REST request whose path starts with `apiPrefix`.                                        |
| `system`  | System      | A Local API call (`payload.create`, `payload.update` and so on), or work with no request. |

The admin shows the label; the stored value and the CSV export use the context value.

### Request details

`request.headers` holds only these headers, never `authorization`, `cookie` or `set-cookie`:

`user-agent`, `referer`, `accept-language`, `x-forwarded-for`, `cloudfront-viewer-country`,
`cloudfront-viewer-city`, `x-request-id`.

Header values are cut at 1,000 characters. `request.ip` is the last `x-forwarded-for` entry, trimmed
and cut at 255 characters. `request.location` uses the CloudFront viewer headers. Change values
whose JSON form is longer than 10,000 characters are cut and marked with `truncated: true`.

## Secret handling

These keys are treated as secrets by default, at any depth in the data and in changes:

`password`, `hash`, `salt`, `resetPasswordToken`, `resetPasswordExpiration`, `_verificationToken`,
`apiKey`, `apiKeyIndex`, `enableAPIKey`, `loginAttempts`, `lockUntil`.

On collections with `auth` enabled, the fields Payload adds for the collection's auth settings
(`hash`, `salt`, `sessions`, `resetPasswordToken`, `resetPasswordExpiration`,
`resetPasswordRequestedAt`, `loginAttempts`, `lockUntil`, `_verified`, `_verificationToken`,
`apiKey`, `apiKeyIndex`, `enableAPIKey`, `hasAPIKey`) are left out of change lists altogether.
`email` and `username` are recorded as usual.

The exact names match case-sensitively. Beyond that list, any key whose words (split on camelCase,
`_` and `-`, lowercased) include one of these words is also treated as a secret:

`password`, `passcode`, `passphrase`, `secret`, `otp`, `totp`, `hotp`, `token`, `pin`.

A key containing the word `code` or `codes` is also treated as a secret when its words include one
of: `verification`, `verify`, `otp`, `auth`, `mfa`, `2fa`, `backup`, `recovery`, `reset`,
`security`, `confirmation`, `one`. So `verificationCode`, `backupCodes` and `otpCode` are masked,
while `postalCode`, `countryCode` and a bare `code` are not. A bare `code` is not masked by
default; add it with `secretFields: ['code']` if your app uses that field name. Word matching is by
whole word only, so `footprint` does not match `otp` and `tokenizer` does not match `token`.

Add your own keys with the `secretFields` option; these names match exactly, like `SECRET_KEYS`.
Secret values are never stored in plain text in any field, including the JSON fields. Every
non-empty secret value is replaced by the mask `********` (`SECRET_MASK`), which is always eight
asterisks so it never reveals the secret's length. `null`, `undefined` and `''` stay as they are.

- A changed top-level secret is recorded only as `{ kind: 'secret', path, label }`. The entry says
  that it changed, not what it changed to. History renders it as `Label: ******** → ********`, and
  the stored change never contains either value.
- Secret keys are kept in nested data in change values, with their non-empty values replaced by
  `********`. The History tab and the JSON view show `********` for secret values at any depth.
- String values found under secret keys in the request data are replaced with `********` in
  `error.name` and `error.message`, so a validation error cannot echo a password, OTP, code or
  token.

`SECRET_KEYS`, `SECRET_MASK`, `isSecretKey`, `redactSecrets` and `diffFields` are exported if you
need the same behaviour in your own code.

Stored `request.path` values and `referer` headers strip the query string and fragment, and replace
the path segment after `/reset/` and after `/verify/` with `********`, so reset and verification
tokens never reach request fields. Failed auth operations `forgot-password`, `reset-password`,
`refresh-token`, `logout`, `unlock` and `first-register` are not recorded at all; a failed `login` is
still recorded as `login_failed`.

History checks that the reader can read the record, but change values were captured with the
writer's access. A reader without field-level read access to a field can still see that field's
before and after values in History. Apps that use field-level read access on audited collections
should pass `secretFields` or a `describe` that leaves those fields out.

## Transactions

Success entries are written inside the save's transaction. If the save fails and rolls back, its
"success" entry rolls back with it, so no false success entry is left behind. Refused and failed
entries are written by a config `afterError` hook in their own transaction, outside the save, for
REST requests only.

The rollback guarantee holds only when the database adapter runs transactions:

- **SQLite:** pass `transactionOptions: {}` to `sqliteAdapter`.
- **MongoDB:** use a replica set. A standalone MongoDB has no transactions.
- **Postgres:** transactions are on by default.

The plugin checks the adapter at startup and logs a warning when transactions are off. It cannot
detect a standalone MongoDB, because the driver hands back a session ID anyway; the first
transaction then fails at runtime. Use a replica set with MongoDB to keep the guarantee.

## Postgres append-only trigger

On Postgres you can make the audit table append-only at the database level. `appendOnlySQL` returns
the statements that install triggers rejecting `UPDATE`, `DELETE` and `TRUNCATE` with a
`check_violation` error. `dropAppendOnlySQL` returns the statements that remove them.

The table name follows the collection slug with dashes turned into underscores:
`audit-events` becomes `audit_events`. Pass the table name to both functions; it may contain only
lowercase letters, digits and underscores.

Run the statements in a Payload migration:

```ts
import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'
import { sql } from '@payloadcms/db-postgres'
import { appendOnlySQL, dropAppendOnlySQL } from 'payload-audit-log'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const statement of appendOnlySQL('audit_events')) {
    await db.execute(sql.raw(statement))
  }
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  for (const statement of dropAppendOnlySQL('audit_events')) {
    await db.execute(sql.raw(statement))
  }
}
```

This is optional. The plugin works on Postgres, SQLite and MongoDB without it.

## describe

Use `describe` to turn a record change into a change list that your editors can read. It receives
the document after the change (`after`), the document before it (`before`, or `null` on create) and
the collection slug. Return a list of `Change` objects, or `undefined` to use the built-in
`diffFields`.

In `before` and `after`, relationship and upload values are IDs at any depth, whether or not the
saved document was populated: an array of IDs for `hasMany`, and `{ relationTo, value }` with an
ID for polymorphic fields. The built-in diff compares the same values, so an unchanged
relationship is never recorded as a change. Payload's own auth fields are left out of both, as
described under [Secret handling](#secret-handling).

```ts
auditLogPlugin({
  collections: ['posts'],
  describe: ({ after, before, collection }) => {
    if (collection !== 'posts') {
      return undefined
    }
    const changes = []
    if (before?.title !== after.title) {
      changes.push({
        kind: 'field' as const,
        path: 'title',
        label: 'Title',
        before: before?.title ?? null,
        after: after.title,
      })
    }
    return changes
  },
  read: ({ req }) => Boolean(req.user),
})
```

A change is one of:

- `{ kind: 'field', path, label, before, after, truncated?: true }` for a changed value.
- `{ kind: 'secret', path, label }` for a changed secret. History shows `Label: ******** → ********`
  and the values are never stored.
- `{ kind: 'block', op, blockId, blockType, box, group, before?, after?, from?, to?, fromBox?, fromGroup?, truncated?: true }`
  for a block that was added, edited, moved or removed. `op` is `'added'`, `'edited'`, `'moved'` or
  `'removed'`; `box` is `{ key, label, number }` and identifies the block's position; `group` is
  `{ index, name }` or `null`; `from` and `to` are the block's 1-based positions before and after when
  a block moves; `fromBox` (a `BlockRef`) and `fromGroup` (`{ index, name }` or `null`) are the box and
  group row the block was in before, present only when they differ from `box` and `group`.

Return `[]` when nothing changed; returning `undefined` is treated as "use the default diff". The
built-in diff is also exported as `diffFields(before, after, options)`.

## Writing your own entries

The plugin never writes the `promoted` action by itself. Apps that copy or promote records between
environments record it with `writeAuditEvent`. The helper takes the Payload instance, a complete
`AuditEntry`, and an optional options object:

```ts
import type { Payload, PayloadRequest } from 'payload'

import type { AuditEntry } from 'payload-audit-log'
import { writeAuditEvent } from 'payload-audit-log'

export async function recordPromotion(payload: Payload, req: PayloadRequest): Promise<void> {
  const entry: AuditEntry = {
    action: 'promoted',
    result: 'success',
    error: null,
    actor: {
      id: '42',
      name: 'Editor',
      type: 'user',
      collection: 'users',
      email: 'editor@example.com',
      keyName: null,
      roles: ['editor'],
    },
    context: 'admin',
    resourceType: 'pages',
    resourceId: '123',
    resourceKey: 'about-us',
    resourceTitle: 'About us',
    state: {
      before: null,
      after: { status: 'published', versionNumber: 3 },
    },
    changes: [
      {
        kind: 'field',
        path: 'title',
        label: 'Title',
        before: 'About Us',
        after: 'About us',
      },
    ],
    request: {
      id: req.headers.get('x-request-id') ?? 'promotion-1',
      headers: {},
      ip: null,
      location: { city: null, country: null },
      method: req.method ?? null,
      path: req.url ? new URL(req.url).pathname : null,
      status: null,
      userAgent: req.headers.get('user-agent'),
    },
  }

  await writeAuditEvent(payload, entry, { req })
}
```

The `actor` value is written in full because the plugin does not export an actor helper. Use the
same field names as the exported `AuditEntry` type: `id` and `email` are strings or `null`, and
`roles` is a string array.

When to pass `req`:

- Inside your app's own save or transaction, pass `req` in the options object. The entry then commits
  or rolls back together with that work.
- From a script or job with no request, leave `req` out: `await writeAuditEvent(payload, entry)`.

If you customised the audit collection's `slug` option, pass the same slug to the helper so the
entry goes into the right collection:

```ts
await writeAuditEvent(payload, entry, { slug: 'activity-log' })
```

Pass both `req` and `slug` when you need them together. `writeAuditEvent` itself never throws. When
it cannot write an entry, it logs the failure with `payload.logger.error`. But on Postgres, when a
`req`-bound write fails, the database aborts the surrounding transaction, so the app's own save then
fails as well.

## Screens

The plugin registers client components from `payload-audit-log/client`:

- **Audit log page.** The audit collection's list view, at `/admin/collections/<slug>`. It lists
  every entry newest first, 20 per page, with filters for action, result, actor email, actor type,
  context, record type and record key, plus a date range (last 7 days by default) and a Download CSV
  link. Selecting a row opens a details panel with the entry's overview, the change list, the
  record's history, the raw JSON, and Next and Previous buttons to move through the current page.
  Set `listView: false` to keep Payload's default list view.
- **History tab.** Added to the edit view of every audited collection at `/history`. It shows the
  timeline of that record's entries, 20 at a time with a Load more button. The History link is
  offered for every audited record; a record the signed-in user cannot read has no entries. Set
  `historyTab: false` to leave edit views unchanged. History shows who did what and the change list
  to everyone who can read the record, but leaves out request details (IP address, browser,
  location, headers) for callers without audit-log read access (the plugin's `read` option).
  Callers with that access see the full entry.

`AuditLogList` and `RecordHistory` are exported from `./client` if you want to mount them yourself.

## Endpoints

The audit collection serves two endpoints under your Payload API prefix:

- **History:** `GET /api/<slug>/history/<collection>/<id>?page=&limit=` returns
  `{ docs, limit, page, totalDocs }`. `limit` defaults to 20 and is capped at 100. It requires a
  signed-in user. API-key users, collections not in `collections`, and records the caller cannot
  read get a 404, not entries.
- **CSV export:** `GET /api/<slug>/export.csv?<where query>` returns the current view as CSV, with
  columns `time`, `action`, `result`, `actor_type`, `actor_email`, `context`, `record_type`,
  `record_key`, `record_title`, `request_id`, `ip`. It requires the `read` option to pass. It returns
  at most 50,000 rows and adds the header `X-Truncated: true` when it cuts the list. Cells that start
  with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with an apostrophe to guard against
  formula injection.

## Exports

From the package root:

- `auditLogPlugin` and the `AuditLogPluginOptions` type.
- `writeAuditEvent(payload, entry, options)` to write an entry yourself.
- `diffFields`, `redactSecrets`, `isSecretKey`, `SECRET_KEYS` and `SECRET_MASK`.
- `appendOnlySQL` and `dropAppendOnlySQL`.
- `HEADER_ALLOW_LIST` and `DEFAULT_SLUG`.
- Types: `Action`, `Result`, `ActorType`, `Context`, `Actor`, `StateAt`, `RequestInfo`, `BlockRef`,
  `Change` and `AuditEntry`.

From `./client`: `AuditLogList` and `RecordHistory`.

## Compatibility

- Payload `^3.90.0`, `@payloadcms/ui` `^3.90.0` and React `^19.0.0` are peer dependencies.
- Postgres, SQLite and MongoDB.
- The admin screens use React 19 and `@payloadcms/ui`.

## License

MIT
