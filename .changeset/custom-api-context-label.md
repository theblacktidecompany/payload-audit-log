---
'payload-audit-log': patch
---

The `api` context is now labelled "Custom API" instead of "Local API" in the Audit log page, its context filter, the entry details and the History tab. It marks REST requests under the `apiPrefix` option; Local API calls are recorded as `system`. The stored value is still `api`, so existing entries need no change. The README documents each context.
