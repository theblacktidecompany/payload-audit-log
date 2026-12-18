import type { Access, PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { auditEventsCollection } from './collection.js'
import { EXPORT_SELECT, exportEndpoint, historyEndpoint } from './endpoints.js'

interface FakeOptions {
  find?: ReturnType<typeof vi.fn>
  findByID?: ReturnType<typeof vi.fn>
  query?: Record<string, unknown>
  routeParams?: Record<string, unknown>
  user?: null | Record<string, unknown>
}

const makeReq = (fake: FakeOptions = {}) => {
  const find = fake.find ?? vi.fn().mockResolvedValue({ docs: [], totalDocs: 0 })
  const findByID = fake.findByID ?? vi.fn().mockResolvedValue({ id: '1' })
  const req = {
    payload: { find, findByID },
    query: fake.query ?? {},
    routeParams: fake.routeParams ?? { id: '1', resource: 'posts' },
    user: fake.user === undefined ? { id: 'u1', collection: 'users' } : fake.user,
  } as unknown as PayloadRequest
  return { find, findByID, req }
}

const options = {
  slug: 'audit-events',
  apiKeyCollections: ['robots'],
  collections: ['posts'],
  read: () => true,
}

const NOT_FOUND = { message: 'Not found.' }

describe('history endpoint', () => {
  const handler = historyEndpoint(options).handler
  const withRead = (read: Access) => historyEndpoint({ ...options, read }).handler

  it('is a GET on /history/:resource/:id', () => {
    const endpoint = historyEndpoint(options)
    expect(endpoint.method).toBe('get')
    expect(endpoint.path).toBe('/history/:resource/:id')
  })

  it('404s for an unaudited collection', async () => {
    const { find, findByID, req } = makeReq({ routeParams: { id: '1', resource: 'pages' } })
    const res = await handler(req)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(findByID).not.toHaveBeenCalled()
    expect(find).not.toHaveBeenCalled()
  })

  it('404s for an anonymous caller without reading the record', async () => {
    const { find, findByID, req } = makeReq({ user: null })
    const res = await handler(req)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(findByID).not.toHaveBeenCalled()
    expect(find).not.toHaveBeenCalled()
  })

  it('404s for an API key user', async () => {
    const { find, findByID, req } = makeReq({ user: { id: 'r1', collection: 'robots' } })
    const res = await handler(req)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(findByID).not.toHaveBeenCalled()
    expect(find).not.toHaveBeenCalled()
  })

  it('404s for a user with the Payload api-key strategy', async () => {
    const { find, findByID, req } = makeReq({
      user: { id: 'u1', _strategy: 'api-key', collection: 'users' },
    })
    const res = await handler(req)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(findByID).not.toHaveBeenCalled()
    expect(find).not.toHaveBeenCalled()
  })

  it('404s when the user cannot read the record, without leaking the error', async () => {
    const findByID = vi.fn().mockRejectedValue(new Error('secret-detail Forbidden'))
    const { find, req } = makeReq({ findByID })
    const res = await handler(req)
    expect(res.status).toBe(404)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual(NOT_FOUND)
    expect(text).not.toContain('secret-detail')
    expect(find).not.toHaveBeenCalled()
  })

  it('404s when the record is null', async () => {
    const { find, req } = makeReq({ findByID: vi.fn().mockResolvedValue(null) })
    const res = await handler(req)
    expect(res.status).toBe(404)
    expect(find).not.toHaveBeenCalled()
  })

  it('reads the record with the caller access and returns entries newest first', async () => {
    const find = vi.fn().mockResolvedValue({ docs: [{ id: 'e1' }], totalDocs: 1 })
    const { findByID, req } = makeReq({ find, query: { limit: '5', page: '2' } })
    const res = await handler(req)
    expect(findByID).toHaveBeenCalledWith({
      id: '1',
      collection: 'posts',
      depth: 0,
      overrideAccess: false,
      req,
      trash: true,
    })
    expect(find).toHaveBeenCalledWith({
      collection: 'audit-events',
      depth: 0,
      limit: 5,
      overrideAccess: true,
      page: 2,
      sort: ['-createdAt', '-id'],
      where: {
        and: [{ resourceType: { equals: 'posts' } }, { resourceId: { equals: '1' } }],
      },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ docs: [{ id: 'e1' }], limit: 5, page: 2, totalDocs: 1 })
  })

  it('strips request details when read returns false', async () => {
    const docs = [
      {
        id: 'e1',
        action: 'updated',
        actor: { id: 'u1', type: 'user' },
        changes: [{ after: 'B', before: 'A', kind: 'field', label: 'Title', path: 'title' }],
        request: { headers: { 'user-agent': 'agent' }, ip: '1.2.3.4' },
        requestId: 'r1',
      },
    ]
    const find = vi.fn().mockResolvedValue({ docs, totalDocs: 1 })
    const read = vi.fn().mockResolvedValue(false)
    const { req } = makeReq({ find })
    const res = await withRead(read)(req)
    expect(res.status).toBe(200)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith({ req })
    expect(find).toHaveBeenCalledTimes(1)
    const body = await res.json()
    expect(body).toEqual({
      docs: [
        {
          id: 'e1',
          action: 'updated',
          actor: { id: 'u1', type: 'user' },
          changes: [{ after: 'B', before: 'A', kind: 'field', label: 'Title', path: 'title' }],
          requestId: 'r1',
        },
      ],
      limit: 20,
      page: 1,
      totalDocs: 1,
    })
    expect(body.docs[0]).not.toHaveProperty('request')
  })

  it('strips request details when read throws', async () => {
    const find = vi.fn().mockResolvedValue({
      docs: [{ id: 'e1', request: { ip: '1.2.3.4' }, requestId: 'r1' }],
      totalDocs: 1,
    })
    const read = vi.fn().mockRejectedValue(new Error('read failed'))
    const { req } = makeReq({ find })
    const res = await withRead(read)(req)
    expect(res.status).toBe(200)
    expect(read).toHaveBeenCalledWith({ req })
    expect(find).toHaveBeenCalledTimes(1)
    const body = await res.json()
    expect(body.docs).toEqual([{ id: 'e1', requestId: 'r1' }])
    expect(body.docs[0]).not.toHaveProperty('request')
  })

  it('keeps request details when read returns true and makes no extra find', async () => {
    const entry = {
      id: 'e1',
      action: 'updated',
      request: { ip: '1.2.3.4' },
      requestId: 'r1',
    }
    const find = vi.fn().mockResolvedValue({ docs: [entry], totalDocs: 1 })
    const read = vi.fn().mockResolvedValue(true)
    const { req } = makeReq({ find })
    const res = await withRead(read)(req)
    expect(res.status).toBe(200)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith({ req })
    expect(find).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ docs: [entry], limit: 20, page: 1, totalDocs: 1 })
  })

  it('keeps request details only on entries matching a Where read result', async () => {
    const where = { actorType: { equals: 'user' } }
    const pageDocs = [
      { id: 'e1', action: 'updated', request: { ip: '1.2.3.4' }, requestId: 'r1' },
      { id: 'e2', action: 'deleted', request: { ip: '5.6.7.8' }, requestId: 'r2' },
      { id: 'e3', action: 'created', request: { ip: '9.9.9.9' }, requestId: 'r3' },
    ]
    const find = vi
      .fn()
      .mockResolvedValueOnce({ docs: pageDocs, totalDocs: 3 })
      .mockResolvedValueOnce({ docs: [{ id: 'e1' }, { id: 'e3' }] })
    const read = vi.fn().mockResolvedValue(where)
    const { req } = makeReq({ find, query: { limit: '3', page: '2' } })
    const res = await withRead(read)(req)
    expect(res.status).toBe(200)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith({ req })
    expect(find).toHaveBeenCalledTimes(2)
    expect(find.mock.calls[1][0]).toEqual({
      collection: 'audit-events',
      depth: 0,
      limit: 3,
      overrideAccess: true,
      pagination: false,
      select: { id: true },
      where: { and: [where, { id: { in: ['e1', 'e2', 'e3'] } }] },
    })
    const body = await res.json()
    expect(body).toEqual({
      docs: [pageDocs[0], { id: 'e2', action: 'deleted', requestId: 'r2' }, pageDocs[2]],
      limit: 3,
      page: 2,
      totalDocs: 3,
    })
    expect(body.docs[0]).toHaveProperty('request')
    expect(body.docs[1]).not.toHaveProperty('request')
    expect(body.docs[2]).toHaveProperty('request')
  })

  it('strips request details when the Where query throws', async () => {
    const where = { actorType: { invalid: true } }
    const pageDocs = [
      { id: 'e1', action: 'updated', request: { ip: '1.2.3.4' }, requestId: 'r1' },
      { id: 'e2', action: 'deleted', request: { ip: '5.6.7.8' }, requestId: 'r2' },
    ]
    const find = vi
      .fn()
      .mockResolvedValueOnce({ docs: pageDocs, totalDocs: 2 })
      .mockRejectedValueOnce(new Error('invalid Where'))
    const read = vi.fn().mockResolvedValue(where)
    const { req } = makeReq({ find })
    const res = await withRead(read)(req)
    expect(res.status).toBe(200)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith({ req })
    expect(find).toHaveBeenCalledTimes(2)
    const body = await res.json()
    expect(body).toEqual({
      docs: [
        { id: 'e1', action: 'updated', requestId: 'r1' },
        { id: 'e2', action: 'deleted', requestId: 'r2' },
      ],
      limit: 20,
      page: 1,
      totalDocs: 2,
    })
    expect(body.docs[0]).not.toHaveProperty('request')
    expect(body.docs[1]).not.toHaveProperty('request')
  })

  it('skips the extra find when a Where is returned for an empty page', async () => {
    const where = { actorType: { equals: 'user' } }
    const find = vi.fn().mockResolvedValue({ docs: [], totalDocs: 0 })
    const read = vi.fn().mockResolvedValue(where)
    const { req } = makeReq({ find })
    const res = await withRead(read)(req)
    expect(res.status).toBe(200)
    expect(read).toHaveBeenCalledWith({ req })
    expect(find).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ docs: [], limit: 20, page: 1, totalDocs: 0 })
  })

  it.each([
    [undefined, 20],
    ['abc', 20],
    ['0', 1],
    ['-4', 1],
    ['500', 100],
    ['100', 100],
    ['7', 7],
  ])('clamps limit %s to %s', async (raw, expected) => {
    const { find, req } = makeReq({ query: raw === undefined ? {} : { limit: raw } })
    await handler(req)
    expect(find.mock.calls[0][0].limit).toBe(expected)
  })

  it.each([
    [undefined, 1],
    ['0', 1],
    ['-2', 1],
    ['1.5', 1],
    ['x', 1],
    ['3', 3],
  ])('normalises page %s to %s', async (raw, expected) => {
    const { find, req } = makeReq({ query: raw === undefined ? {} : { page: raw } })
    await handler(req)
    expect(find.mock.calls[0][0].page).toBe(expected)
  })
})

describe('export endpoint', () => {
  const run = async (
    docs: Record<string, unknown>[],
    query?: Record<string, unknown>,
    totalDocs = docs.length,
  ) => {
    const find = vi.fn().mockImplementation((args: { limit?: number; page?: number }) => {
      const limit = args.limit ?? 1000
      const page = args.page ?? 1
      const start = (page - 1) * limit
      return Promise.resolve({ docs: docs.slice(start, start + limit), totalDocs })
    })
    const { req } = makeReq({ find, query })
    const res = await exportEndpoint(options).handler(req)
    return { find, req, res, text: await res.text() }
  }

  it('is a GET on /export.csv', () => {
    const endpoint = exportEndpoint(options)
    expect(endpoint.method).toBe('get')
    expect(endpoint.path).toBe('/export.csv')
  })

  it('403s when read is false', async () => {
    const find = vi.fn()
    const { req } = makeReq({ find })
    const res = await exportEndpoint({ ...options, read: () => false }).handler(req)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ message: 'Forbidden.' })
    expect(find).not.toHaveBeenCalled()
  })

  it('passes req to read and allows a Where result', async () => {
    const read = vi.fn().mockResolvedValue({ actorType: { equals: 'user' } })
    const find = vi.fn().mockResolvedValue({ docs: [] })
    const { req } = makeReq({ find })
    const res = await exportEndpoint({ ...options, read }).handler(req)
    expect(res.status).toBe(200)
    expect(read).toHaveBeenCalledWith({ req })
  })

  it('writes the header row, headers and CRLF lines', async () => {
    const { res, text } = await run([
      {
        action: 'updated',
        actorEmail: 'a@b.c',
        actorType: 'user',
        context: 'admin',
        createdAt: '2026-12-17T10:00:00+02:00',
        request: { ip: '1.2.3.4' },
        requestId: 'r1',
        resourceKey: 'k',
        resourceTitle: null,
        resourceType: 'posts',
        result: 'success',
      },
    ])
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="audit-log-\d{4}-\d{2}-\d{2}\.csv"$/,
    )
    expect(res.headers.get('X-Truncated')).toBeNull()
    expect(text).toBe(
      'time,action,result,actor_type,actor_email,context,record_type,record_key,record_title,request_id,ip\r\n' +
        '2026-12-17T08:00:00.000Z,updated,success,user,a@b.c,admin,posts,k,,r1,1.2.3.4\r\n',
    )
  })

  it('queries with the caller access, select, 1000-row pages and the where from the query', async () => {
    const where = { action: { equals: 'login' } }
    const { find, req } = await run([], { where })
    expect(find).toHaveBeenCalledWith({
      collection: 'audit-events',
      depth: 0,
      limit: 1000,
      overrideAccess: false,
      page: 1,
      req,
      select: EXPORT_SELECT,
      sort: ['-createdAt', '-id'],
      where,
    })
    expect(EXPORT_SELECT).toEqual({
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
    })
  })

  it('reads following pages until the end', async () => {
    const docs = Array.from({ length: 1500 }, (_, i) => ({ requestId: `r${i}` }))
    const { find, text } = await run(docs)
    expect(find).toHaveBeenCalledTimes(2)
    expect(find.mock.calls[1][0].page).toBe(2)
    expect(text).toContain('r1499')
  })

  it('ignores a where that is not an object', async () => {
    const { find } = await run([], { where: 'nope' })
    expect(find.mock.calls[0][0].where).toBeUndefined()
  })

  it('escapes quotes and commas', async () => {
    const { text } = await run([{ resourceTitle: 'He said "hi", then left' }])
    expect(text).toContain('"He said ""hi"", then left"')
  })

  it('quotes cells with CR or LF', async () => {
    const { text } = await run([{ resourceTitle: 'a\nb' }])
    expect(text).toContain('"a\nb"')
  })

  it('guards against formula injection', async () => {
    const { text } = await run([
      { actorEmail: '=cmd()', resourceKey: '+1', resourceTitle: '-2,x', resourceType: '@sum' },
      { actorEmail: '\tx', resourceKey: 'ok' },
    ])
    expect(text).toContain("'=cmd()")
    expect(text).toContain("'+1")
    expect(text).toContain('"\'-2,x"')
    expect(text).toContain("'@sum")
    expect(text).toContain("'\tx")
    expect(text).not.toMatch(/,=cmd/)
  })

  it('truncates above 50,000 rows and sets X-Truncated', async () => {
    const docs = Array.from({ length: 50_001 }, (_, i) => ({ requestId: `r${i}` }))
    const { find, res, text } = await run(docs)
    expect(find).toHaveBeenCalledTimes(50)
    expect(find.mock.calls.every((call) => call[0].limit === 1000)).toBe(true)
    expect(res.headers.get('X-Truncated')).toBe('true')
    expect(text.split('\r\n')).toHaveLength(50_002)
    expect(text).not.toContain('r50000')
  })

  it('does not truncate at exactly 50,000 rows', async () => {
    const docs = Array.from({ length: 50_000 }, (_, i) => ({ requestId: `r${i}` }))
    const { res } = await run(docs)
    expect(res.headers.get('X-Truncated')).toBeNull()
  })
})

describe('collection config', () => {
  it('includes both endpoints', () => {
    const config = auditEventsCollection({ ...options })
    const paths = (config.endpoints || []).map((e) => `${e.method} ${e.path}`)
    expect(paths).toContain('get /history/:resource/:id')
    expect(paths).toContain('get /export.csv')
  })
})
