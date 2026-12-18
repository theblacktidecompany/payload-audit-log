---
'payload-audit-log': minor
---

- Block moves now say where the block came from. A move inside a box reads `Box 1.2: moved text from position 2 to 3`. A move from another box or group row reads `Box 1.2: moved text from Box 1.1`, and an edited block that also moved reads `edited text, moved from position 2 to 3`. The `block` change type gains two optional fields, `fromBox` and `fromGroup`, for the box and group row the block was in before. Entries written by 0.1.0 render as before.
- An edited block now lists the fields that changed inside it, under its line, with the same word-level diff used for other fields. Unchanged fields and the block's `id`, `blockId` and `blockType` are left out.
- Refused and failed GraphQL writes are now recorded with `context: 'graphql'`, following the same rules as REST, including `login_failed` for a failed GraphQL sign-in, which never stores the password. Read queries are not recorded. Local API calls that throw are still not recorded, because Payload does not run `afterError` hooks for them; the README explains how to write those entries yourself.
