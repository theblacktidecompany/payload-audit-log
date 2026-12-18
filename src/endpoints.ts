import type { Access, Endpoint, PayloadRequest, Where } from 'payload'

export interface EndpointOptions {
  apiKeyCollections: string[]
  collections: string[]
  read: Access
  slug: string
}

export const EXPORT_LIMIT = 50_000
export const EXPORT_PAGE_SIZE = 1000
export const EXPORT_SELECT = {
  action: true,
  actorEmail: true,
  actorType: true,
  context: true,
  createdAt: true,
  request: true,
  requestId: true,
  resourceKey: true,
  resourceTitle: true,
  resourceType: true,
  result: true,
} as const
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100

export const CSV_HEADER = [
  'time',
  'action',
  'result',
  'actor_type',
  'actor_email',
  'context',
  'record_type',
  'record_key',
  'record_title',
  'request_id',
  'ip',
]

const notFound = (): Response => Response.json({ message: 'Not found.' }, { status: 404 })

const toInt = (value: unknown): number => {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  return /^-?\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN
}

const pageOf = (value: unknown): number => {
  const n = toInt(value)
  return Number.isSafeInteger(n) && n >= 1 ? n : 1
}

const limitOf = (value: unknown): number => {
  const n = toInt(value)
  return Number.isNaN(n) ? DEFAULT_LIMIT : Math.min(MAX_LIMIT, Math.max(1, n))
}

const text = (value: unknown): string => {
  if (value === null || value === undefined) {
    return ''
  }
  return typeof value === 'string' ? value : String(value as boolean | number)
}

const timeOf = (value: unknown): string => {
  if (value === null || value === undefined || value === '') {
    return ''
  }
  const date = new Date(value as Date | number | string)
  return Number.isNaN(date.getTime()) ? text(value) : date.toISOString()
}

export function csvCell(value: unknown): string {
  let cell = text(value)
  if (/^[=+\-@\t\r]/.test(cell)) {
    cell = `'${cell}`
  }
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}

export function csvRow(doc: Record<string, unknown>): string {
  return [
    timeOf(doc.createdAt),
    doc.action,
    doc.result,
    doc.actorType,
    doc.actorEmail,
    doc.context,
    doc.resourceType,
    doc.resourceKey,
    doc.resourceTitle,
    doc.requestId,
    asRecord(doc.request).ip,
  ]
    .map(csvCell)
    .join(',')
}

// Payload overwrites `routeParams.collection` with the endpoint owner's slug, so the
// audited collection travels in `:resource` instead.
export function historyEndpoint(options: EndpointOptions): Endpoint {
  return {
    handler: async (req: PayloadRequest) => {
      const resource = req.routeParams?.resource
      const id = req.routeParams?.id
      if (typeof resource !== 'string' || typeof id !== 'string') {
        return notFound()
      }
      if (!options.collections.includes(resource)) {
        return notFound()
      }
      const user = req.user as { _strategy?: unknown; collection?: unknown } | null | undefined
      if (!user) {
        return notFound()
      }
      const userCollection = typeof user.collection === 'string' ? user.collection : null
      const isApiKey =
        user._strategy === 'api-key' ||
        (userCollection !== null && options.apiKeyCollections.includes(userCollection))
      if (isApiKey) {
        return notFound()
      }
      try {
        const record = await req.payload.findByID({
          id,
          collection: resource,
          depth: 0,
          overrideAccess: false,
          req,
          trash: true,
        })
        if (!record) {
          return notFound()
        }
      } catch {
        return notFound()
      }
      const page = pageOf(req.query?.page)
      const limit = limitOf(req.query?.limit)
      const result = await req.payload.find({
        collection: options.slug,
        depth: 0,
        limit,
        overrideAccess: true,
        page,
        sort: ['-createdAt', '-id'],
        where: {
          and: [{ resourceType: { equals: resource } }, { resourceId: { equals: id } }],
        },
      })
      type AuditDoc = { id: number | string } & Record<string, unknown>
      const docs = result.docs as unknown as AuditDoc[]
      const withoutRequest = (doc: AuditDoc): AuditDoc => {
        const copy = { ...doc }
        delete copy.request
        return copy
      }
      let access: unknown
      try {
        access = await options.read({ req })
      } catch {
        access = false
      }
      if (!access) {
        return Response.json({
          docs: docs.map(withoutRequest),
          limit,
          page,
          totalDocs: result.totalDocs,
        })
      }
      if (typeof access !== 'object' || access === null || docs.length === 0) {
        return Response.json({ docs: result.docs, limit, page, totalDocs: result.totalDocs })
      }
      const ids = docs.map((doc) => doc.id)
      let allowedIds: Set<unknown>
      try {
        const matching = await req.payload.find({
          collection: options.slug,
          depth: 0,
          limit: docs.length,
          overrideAccess: true,
          pagination: false,
          select: { id: true },
          where: { and: [access as Where, { id: { in: ids } }] },
        })
        const matchingDocs = matching.docs as unknown as AuditDoc[]
        allowedIds = new Set(matchingDocs.map((doc) => doc.id))
      } catch {
        return Response.json({
          docs: docs.map(withoutRequest),
          limit,
          page,
          totalDocs: result.totalDocs,
        })
      }
      return Response.json({
        docs: docs.map((doc) => (allowedIds.has(doc.id) ? doc : withoutRequest(doc))),
        limit,
        page,
        totalDocs: result.totalDocs,
      })
    },
    method: 'get',
    path: '/history/:resource/:id',
  }
}

export function exportEndpoint(options: EndpointOptions): Endpoint {
  return {
    handler: async (req: PayloadRequest) => {
      const allowed = await options.read({ req })
      if (!allowed) {
        return Response.json({ message: 'Forbidden.' }, { status: 403 })
      }
      const raw: unknown = req.query?.where
      const where =
        raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Where) : undefined
      const docs: Record<string, unknown>[] = []
      let truncated = false
      let page = 1
      while (docs.length < EXPORT_LIMIT) {
        const result = await req.payload.find({
          collection: options.slug,
          depth: 0,
          limit: EXPORT_PAGE_SIZE,
          overrideAccess: false,
          page,
          req,
          select: EXPORT_SELECT,
          sort: ['-createdAt', '-id'],
          where,
        })
        if (typeof result.totalDocs === 'number' && result.totalDocs > EXPORT_LIMIT) {
          truncated = true
        }
        const pageDocs = result.docs as unknown as Record<string, unknown>[]
        const room = EXPORT_LIMIT - docs.length
        if (pageDocs.length > room) {
          docs.push(...pageDocs.slice(0, room))
          truncated = true
          break
        }
        docs.push(...pageDocs)
        if (pageDocs.length < EXPORT_PAGE_SIZE) {
          break
        }
        page += 1
      }
      const lines = [CSV_HEADER.join(','), ...docs.map((doc) => csvRow(asRecord(doc)))]
      const headers: Record<string, string> = {
        'Content-Disposition': `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`,
        'Content-Type': 'text/csv; charset=utf-8',
      }
      if (truncated) {
        headers['X-Truncated'] = 'true'
      }
      return new Response(`${lines.join('\r\n')}\r\n`, { headers })
    },
    method: 'get',
    path: '/export.csv',
  }
}

export function auditEndpoints(options: EndpointOptions): Endpoint[] {
  return [historyEndpoint(options), exportEndpoint(options)]
}
