import type { PayloadRequest } from 'payload'

import type { Actor, Context, RequestInfo } from './types.js'

export const HEADER_ALLOW_LIST: readonly string[] = [
  'user-agent',
  'referer',
  'accept-language',
  'x-forwarded-for',
  'cloudfront-viewer-country',
  'cloudfront-viewer-city',
  'x-request-id',
]

const MAX_HEADER_CHARS = 1000
const MAX_ID_CHARS = 255

const str = (value: unknown): null | string => (typeof value === 'string' ? value : null)

const rolesOf = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return []
  }
  const roles: string[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      roles.push(item)
    } else if (item && typeof item === 'object') {
      const { name, slug } = item as { name?: unknown; slug?: unknown }
      const label = str(slug) ?? str(name)
      if (label) {
        roles.push(label)
      }
    }
  }
  return roles
}

const pathOf = (req: PayloadRequest): null | string => {
  if (!req.url) {
    return null
  }
  try {
    return new URL(req.url).pathname
  } catch {
    return null
  }
}

export function actorOf(
  req: PayloadRequest,
  options: { apiKeyCollections: readonly string[] },
): Actor {
  const user = req.user as null | Record<string, unknown> | undefined
  if (!user) {
    return {
      id: null,
      name: null,
      type: 'system',
      collection: null,
      email: null,
      keyName: null,
      roles: [],
    }
  }
  const collection = str(user.collection)
  const name = str(user.name) ?? str(user.title)
  const isKey = collection !== null && options.apiKeyCollections.includes(collection)
  return {
    id: typeof user.id === 'string' || typeof user.id === 'number' ? String(user.id) : null,
    name,
    type: isKey ? 'api_key' : 'user',
    collection,
    email: str(user.email),
    keyName: isKey ? name : null,
    roles: rolesOf(user.roles),
  }
}

export function contextOf(req: PayloadRequest, options: { apiPrefix: null | string }): Context {
  if (req.payloadAPI === 'local') {
    return 'system'
  }
  if (req.payloadAPI === 'GraphQL') {
    return 'graphql'
  }
  const path = pathOf(req)
  if (options.apiPrefix && path !== null && path.startsWith(options.apiPrefix)) {
    return 'api'
  }
  const referer = req.headers?.get('referer')
  if (referer) {
    const adminRoute = req.payload?.config?.routes?.admin ?? '/admin'
    try {
      if (new URL(referer).pathname.startsWith(adminRoute)) {
        return 'admin'
      }
    } catch {
      // a malformed referer is not admin
    }
  }
  return 'rest'
}

export function requestIdOf(req: PayloadRequest): string {
  if (!req.context) {
    req.context = {}
  }
  const existing = req.context.auditRequestId
  if (typeof existing === 'string' && existing) {
    return existing
  }
  const header = req.headers?.get('x-request-id')?.trim().slice(0, MAX_ID_CHARS)
  const id = header || crypto.randomUUID()
  req.context.auditRequestId = id
  return id
}

export function requestInfoOf(req: PayloadRequest, status: null | number): RequestInfo {
  const headers: Record<string, string> = {}
  for (const name of HEADER_ALLOW_LIST) {
    const value = req.headers?.get(name)
    if (value !== null && value !== undefined) {
      headers[name] = value.slice(0, MAX_HEADER_CHARS)
    }
  }
  const forwarded = req.headers?.get('x-forwarded-for')
  const last = forwarded?.split(',').pop()?.trim().slice(0, MAX_ID_CHARS)
  return {
    id: requestIdOf(req),
    headers,
    ip: last || null,
    location: {
      city: req.headers?.get('cloudfront-viewer-city') ?? null,
      country: req.headers?.get('cloudfront-viewer-country') ?? null,
    },
    method: req.method ?? null,
    path: pathOf(req),
    status,
    userAgent: req.headers?.get('user-agent') ?? null,
  }
}
