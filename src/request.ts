import type { PayloadRequest } from 'payload'

import type { Actor, Context, RequestInfo } from './types.js'

import { SECRET_MASK } from './changes.js'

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

const capped = (value: null | string | undefined): null | string =>
  value === null || value === undefined ? null : value.slice(0, MAX_HEADER_CHARS)

/** Strip query and fragment, and redact reset and verify tokens from a stored path or referer. */
export function sanitizeRequestPath(value: string): string {
  const cut = value.search(/[?#]/)
  const clean = cut === -1 ? value : value.slice(0, cut)
  if (!clean) {
    return clean
  }
  const origin = /^[a-z][a-z\d+\-.]*:\/\/[^/]*/i.exec(clean)?.[0] ?? ''
  const pathname = origin ? clean.slice(origin.length) || '/' : clean
  const segments = pathname.split('/')
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index]
    if (segment !== 'reset' && segment !== 'verify') {
      continue
    }
    const next = segments[index + 1]
    if (next && next !== SECRET_MASK) {
      segments[index + 1] = SECRET_MASK
    }
  }
  return `${origin}${segments.join('/')}`
}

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
  const isKey =
    str(user._strategy) === 'api-key' ||
    (collection !== null && options.apiKeyCollections.includes(collection))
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
      const safe = name === 'referer' ? sanitizeRequestPath(value) : value
      headers[name] = safe.slice(0, MAX_HEADER_CHARS)
    }
  }
  const forwarded = req.headers?.get('x-forwarded-for')
  const last = forwarded?.split(',').pop()?.trim().slice(0, MAX_ID_CHARS)
  const rawPath = pathOf(req)
  return {
    id: requestIdOf(req),
    headers,
    ip: last || null,
    location: {
      city: capped(req.headers?.get('cloudfront-viewer-city')),
      country: capped(req.headers?.get('cloudfront-viewer-country')),
    },
    method: req.method ?? null,
    path: rawPath === null ? null : sanitizeRequestPath(rawPath),
    status,
    userAgent: capped(req.headers?.get('user-agent')),
  }
}
