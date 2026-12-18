import type { PayloadRequest } from 'payload'

import { describe, expect, it } from 'vitest'

import { SECRET_MASK } from './changes.js'
import {
  actorOf,
  contextOf,
  HEADER_ALLOW_LIST,
  requestIdOf,
  requestInfoOf,
  sanitizeRequestPath,
} from './request.js'

interface FakeOptions {
  adminRoute?: string
  api?: 'GraphQL' | 'local' | 'REST'
  headers?: Record<string, string>
  method?: string
  url?: string
  user?: Record<string, unknown>
}

const fake = (o: FakeOptions = {}): PayloadRequest =>
  ({
    context: {},
    headers: o.headers ? new Headers(o.headers) : undefined,
    method: o.method,
    payload: o.adminRoute ? { config: { routes: { admin: o.adminRoute } } } : { config: {} },
    payloadAPI: o.api ?? 'REST',
    url: o.url,
    user: o.user,
  }) as unknown as PayloadRequest

const opts = { apiKeyCollections: ['api-clients'] }

describe('actorOf', () => {
  it('is system with no user', () => {
    expect(actorOf(fake(), opts)).toEqual({
      id: null,
      name: null,
      type: 'system',
      collection: null,
      email: null,
      keyName: null,
      roles: [],
    })
  })

  it('reads a user with string roles', () => {
    const actor = actorOf(
      fake({ user: { id: 7, name: 'Ann', collection: 'users', email: 'a@b.c', roles: ['admin'] } }),
      opts,
    )
    expect(actor).toEqual({
      id: '7',
      name: 'Ann',
      type: 'user',
      collection: 'users',
      email: 'a@b.c',
      keyName: null,
      roles: ['admin'],
    })
  })

  it('reads roles from slug and name objects, else empty', () => {
    const roles = (r: unknown) =>
      actorOf(fake({ user: { id: 1, collection: 'users', roles: r } }), opts).roles
    expect(roles([{ slug: 'ed' }, { name: 'Boss' }, 3, {}])).toEqual(['ed', 'Boss'])
    expect(roles('admin')).toEqual([])
    expect(roles(undefined)).toEqual([])
  })

  it('treats api key collections as api_key with keyName', () => {
    const actor = actorOf(
      fake({ user: { id: 'k1', collection: 'api-clients', title: 'CI' } }),
      opts,
    )
    expect(actor.type).toBe('api_key')
    expect(actor.keyName).toBe('CI')
    expect(actor.name).toBe('CI')
    expect(actor.id).toBe('k1')
  })

  it('treats the Payload api-key strategy as api_key outside apiKeyCollections', () => {
    const actor = actorOf(
      fake({
        user: {
          id: 'u1',
          name: 'CI bot',
          _strategy: 'api-key',
          collection: 'users',
        },
      }),
      opts,
    )
    expect(actor).toMatchObject({ name: 'CI bot', type: 'api_key', keyName: 'CI bot' })
  })
})

describe('sanitizeRequestPath', () => {
  it('strips query strings and fragments', () => {
    expect(sanitizeRequestPath('/api/posts?draft=true#top')).toBe('/api/posts')
    expect(sanitizeRequestPath('http://localhost:3000/admin/collections/posts?page=2#x')).toBe(
      'http://localhost:3000/admin/collections/posts',
    )
  })

  it('redacts the segment after reset and verify in paths and referers', () => {
    expect(sanitizeRequestPath('/admin/reset/abc123?x=1#frag')).toBe(`/admin/reset/${SECRET_MASK}`)
    expect(sanitizeRequestPath('/api/users/verify/def456?token=1')).toBe(
      `/api/users/verify/${SECRET_MASK}`,
    )
    expect(sanitizeRequestPath('http://localhost:3000/admin/reset/tok-9?x=1#frag')).toBe(
      `http://localhost:3000/admin/reset/${SECRET_MASK}`,
    )
  })

  it('leaves other paths and empty values unchanged', () => {
    expect(sanitizeRequestPath('/api/posts/1')).toBe('/api/posts/1')
    expect(sanitizeRequestPath('')).toBe('')
  })
})

describe('contextOf', () => {
  const o = { apiPrefix: '/api' }
  it('local is system', () => {
    expect(contextOf(fake({ api: 'local' }), o)).toBe('system')
  })
  it('GraphQL is graphql', () => {
    expect(contextOf(fake({ api: 'GraphQL', url: 'http://x/api/graphql' }), o)).toBe('graphql')
  })
  it('apiPrefix path is api', () => {
    expect(contextOf(fake({ url: 'http://x/api/posts' }), o)).toBe('api')
  })
  it('admin referer is admin', () => {
    const req = fake({
      headers: { referer: 'http://x/admin/collections/posts/1' },
      url: 'http://x/x',
    })
    expect(contextOf(req, { apiPrefix: null })).toBe('admin')
  })
  it('honours a custom admin route', () => {
    const req = fake({ adminRoute: '/cms', headers: { referer: 'http://x/cms/a' } })
    expect(contextOf(req, o)).toBe('admin')
    const other = fake({ adminRoute: '/cms', headers: { referer: 'http://x/admin/a' } })
    expect(contextOf(other, o)).toBe('rest')
  })
  it('bad referer is not admin; default is rest', () => {
    expect(contextOf(fake({ headers: { referer: 'not a url' } }), o)).toBe('rest')
    expect(contextOf(fake({ url: 'http://x/other' }), o)).toBe('rest')
  })
})

describe('requestIdOf', () => {
  it('uses a trimmed x-request-id header, capped at 255', () => {
    expect(requestIdOf(fake({ headers: { 'x-request-id': '  abc ' } }))).toBe('abc')
    expect(requestIdOf(fake({ headers: { 'x-request-id': 'a'.repeat(300) } }))).toHaveLength(255)
  })
  it('is stable within a request and differs across requests', () => {
    const a = fake()
    const first = requestIdOf(a)
    expect(requestIdOf(a)).toBe(first)
    expect(a.context.auditRequestId).toBe(first)
    expect(requestIdOf(fake())).not.toBe(first)
  })
  it('creates context when missing', () => {
    const req = { payloadAPI: 'local' } as unknown as PayloadRequest
    expect(typeof requestIdOf(req)).toBe('string')
    expect(req.context.auditRequestId).toBeDefined()
  })
})

describe('requestInfoOf', () => {
  it('keeps only allow-listed headers', () => {
    const req = fake({
      headers: {
        authorization: 'Bearer s',
        cookie: 'a=b',
        'set-cookie': 'c=d',
        'user-agent': 'UA',
        'x-other': 'z',
      },
    })
    const info = requestInfoOf(req, 200)
    expect(info.headers).toEqual({ 'user-agent': 'UA' })
    expect(info.userAgent).toBe('UA')
  })

  it('never keeps authorization, cookie or set-cookie', () => {
    const info = requestInfoOf(
      fake({ headers: { authorization: 'x', cookie: 'y', 'set-cookie': 'z' } }),
      null,
    )
    expect(Object.keys(info.headers)).toEqual([])
    expect(HEADER_ALLOW_LIST).not.toContain('authorization')
    expect(HEADER_ALLOW_LIST).not.toContain('cookie')
    expect(HEADER_ALLOW_LIST).not.toContain('set-cookie')
  })

  it('has the exact allow-list', () => {
    expect(HEADER_ALLOW_LIST).toEqual([
      'user-agent',
      'referer',
      'accept-language',
      'x-forwarded-for',
      'cloudfront-viewer-country',
      'cloudfront-viewer-city',
      'x-request-id',
    ])
  })

  it('caps header values at 1000 chars', () => {
    const info = requestInfoOf(fake({ headers: { referer: 'r'.repeat(2000) } }), 200)
    expect(info.headers.referer).toHaveLength(1000)
  })

  it('caps user agent and location values at 1000 chars', () => {
    const info = requestInfoOf(
      fake({
        headers: {
          'cloudfront-viewer-city': 'c'.repeat(2000),
          'cloudfront-viewer-country': 'k'.repeat(2000),
          'user-agent': 'u'.repeat(2000),
        },
      }),
      200,
    )
    expect(info.userAgent).toHaveLength(1000)
    expect(info.location.city).toHaveLength(1000)
    expect(info.location.country).toHaveLength(1000)
  })

  it('redacts reset tokens in the stored referer and path', () => {
    const token = 'reset-token-123'
    const info = requestInfoOf(
      fake({
        headers: { referer: `http://localhost:3000/admin/reset/${token}?x=1#frag` },
        url: `http://localhost:3000/api/users/verify/${token}?a=b#frag`,
      }),
      200,
    )
    expect(info.headers.referer).toBe(`http://localhost:3000/admin/reset/${SECRET_MASK}`)
    expect(info.path).toBe(`/api/users/verify/${SECRET_MASK}`)
    expect(JSON.stringify(info)).not.toContain(token)
  })

  it('takes the last x-forwarded-for entry, trimmed and capped', () => {
    const info = requestInfoOf(fake({ headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2 ' } }), 200)
    expect(info.ip).toBe('2.2.2.2')
    const long = requestInfoOf(fake({ headers: { 'x-forwarded-for': 'a'.repeat(400) } }), 200)
    expect(long.ip).toHaveLength(255)
  })

  it('reads location from CloudFront headers, else nulls', () => {
    const withLoc = requestInfoOf(
      fake({ headers: { 'cloudfront-viewer-city': 'Pune', 'cloudfront-viewer-country': 'IN' } }),
      200,
    )
    expect(withLoc.location).toEqual({ city: 'Pune', country: 'IN' })
    expect(requestInfoOf(fake({ headers: {} }), 200).location).toEqual({
      city: null,
      country: null,
    })
  })

  it('fills method, path, status and id', () => {
    const info = requestInfoOf(fake({ method: 'POST', url: 'http://x/api/posts?a=1' }), 201)
    expect(info).toMatchObject({ method: 'POST', path: '/api/posts', status: 201 })
    expect(info.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('does not throw with no headers, user, method or url', () => {
    const req = fake({ api: 'local' })
    expect(() => actorOf(req, opts)).not.toThrow()
    expect(() => contextOf(req, { apiPrefix: null })).not.toThrow()
    const info = requestInfoOf(req, null)
    expect(info).toMatchObject({
      headers: {},
      ip: null,
      method: null,
      path: null,
      status: null,
      userAgent: null,
    })
  })
})
