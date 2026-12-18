import type { Payload } from 'payload'

import config from '@payload-config'
import { GRAPHQL_POST } from '@payloadcms/next/routes'
import { getPayload, handleEndpoints } from 'payload'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

import type { Change } from '../src/types.js'

import { createRequest } from './helpers/createRequest.js'
import { stopTestDb } from './payload.config.js'

interface Entry {
  action: string
  actor: Record<string, unknown>
  changes: Record<string, unknown>[]
  context?: string
  error: { message?: string; name?: string; status?: null | number } | null
  id: number | string
  request: Record<string, unknown>
  requestId: string
  result: string
}

interface HistoryBody {
  docs: Entry[]
}

let payload: Payload
let counter = 0

const unique = (prefix: string) => `${prefix}-${Date.now()}-${(counter += 1)}`

const entriesFor = async (id: number | string, resourceType = 'posts'): Promise<Entry[]> => {
  const { docs } = await payload.find({
    collection: 'audit-events',
    limit: 100,
    sort: ['createdAt', 'id'],
    where: {
      and: [{ resourceType: { equals: resourceType } }, { resourceId: { equals: String(id) } }],
    },
  })
  return docs as unknown as Entry[]
}

const signedInUser = async () => {
  const email = `${unique('u')}@example.com`
  const created = await payload.create({
    collection: 'users',
    data: { email, password: 'test-password' },
  })
  return { ...created, collection: 'users' as const, email }
}

beforeAll(async () => {
  payload = await getPayload({ config })
})

afterAll(async () => {
  try {
    await payload?.destroy()
  } finally {
    await stopTestDb()
  }
})

describe('audit entries from the local API', () => {
  test('a draft then a publish give draft_saved then published', async () => {
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'draft', title: unique('draft') },
      draft: true,
    })
    await payload.update({
      id: post.id,
      collection: 'posts',
      data: { _status: 'published' },
    })
    const entries = await entriesFor(post.id)
    expect(entries.map((e) => e.action)).toEqual(['draft_saved', 'published'])
    expect(entries.every((e) => e.result === 'success')).toBe(true)
  })

  test('a title update records a field change with old and new', async () => {
    const before = unique('before')
    const after = unique('after')
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: before },
    })
    await payload.update({ id: post.id, collection: 'posts', data: { title: after } })
    const entries = await entriesFor(post.id)
    const update = entries[entries.length - 1]
    expect(update.result).toBe('success')
    const change = (update.changes as Change[]).find(
      (c) => c.kind === 'field' && c.path === 'title',
    )
    expect(change).toMatchObject({ after, before, kind: 'field' })
  })

  test('a user create never stores the password', async () => {
    const password = unique('pw-secret')
    const user = await payload.create({
      collection: 'users',
      data: { email: `${unique('p')}@example.com`, password },
    })
    const entries = await entriesFor(user.id, 'users')
    expect(entries.length).toBeGreaterThan(0)
    const text = JSON.stringify(entries)
    expect(text).not.toContain(password)
    expect(text).not.toContain('"hash"')
  })

  test('a user rename records only the name change', async () => {
    const email = `${unique('rename')}@example.com`
    const user = await payload.create({
      collection: 'users',
      data: { name: 'Before', email, password: 'test-password' },
    })
    await payload.update({ id: user.id, collection: 'users', data: { name: 'After' } })
    const entries = await entriesFor(user.id, 'users')
    const latest = entries[entries.length - 1]
    expect(latest).toBeDefined()
    expect(latest.changes).toHaveLength(1)
    expect(latest.changes[0]).toMatchObject({
      after: 'After',
      before: 'Before',
      kind: 'field',
      path: 'name',
    })
  })

  test('a user rename after login records only the name change with populated roles', async () => {
    const role = await payload.create({
      collection: 'roles',
      data: { name: unique('role') },
    })
    const email = `${unique('login-rename')}@example.com`
    const user = await payload.create({
      collection: 'users',
      data: {
        name: 'Before',
        email,
        password: 'test-password',
        roles: [role.id],
      },
    })
    await payload.login({
      collection: 'users',
      data: { email, password: 'test-password' },
    })
    await payload.update({ id: user.id, collection: 'users', data: { name: 'After' } })
    const entries = await entriesFor(user.id, 'users')
    const latest = entries[entries.length - 1]
    expect(latest).toBeDefined()
    expect(latest.changes).toHaveLength(1)
    expect(latest.changes[0]).toMatchObject({
      after: 'After',
      before: 'Before',
      kind: 'field',
      path: 'name',
    })
  })

  test('trash then restore give trashed then restored_from_trash', async () => {
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: unique('trash') },
    })
    await payload.update({
      id: post.id,
      collection: 'posts',
      data: { deletedAt: new Date().toISOString() },
    })
    await payload.update({
      id: post.id,
      collection: 'posts',
      data: { deletedAt: null },
      trash: true,
    })
    const actions = (await entriesFor(post.id)).map((e) => e.action)
    expect(actions.slice(-2)).toEqual(['trashed', 'restored_from_trash'])
  })

  test('json fields round-trip on this adapter', async () => {
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: unique('json') },
    })
    const [entry] = await entriesFor(post.id)
    const found = (await payload.findByID({
      id: entry.id,
      collection: 'audit-events',
    })) as unknown as Entry
    expect(Array.isArray(found.changes)).toBe(true)
    expect(found.actor).toMatchObject({ type: 'system' })
    expect(found.request).toBeTypeOf('object')
  })
})

describe('intent stack through the real hooks', () => {
  test('a nested update during restoreVersion keeps version_restored for the post', async () => {
    const email = `${unique('nested')}@example.com`
    const user = await payload.create({
      collection: 'users',
      data: { name: 'before', email, password: 'test-password' },
    })
    const originalTitle = unique('v1')
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: originalTitle },
    })
    await payload.update({ id: post.id, collection: 'posts', data: { title: unique('v2') } })

    const versions = await payload.findVersions({
      collection: 'posts',
      limit: 10,
      sort: '-createdAt',
      where: { parent: { equals: post.id } },
    })
    const target = versions.docs.find((version) => {
      const data = (version as unknown as { version?: { title?: unknown } }).version
      return data?.title === originalTitle
    })
    expect(target).toBeDefined()

    await payload.restoreVersion({
      id: target!.id,
      collection: 'posts',
      context: { auditNestedEmail: email, auditNestedUserId: user.id },
    })

    const postEntries = await entriesFor(post.id)
    expect(postEntries[postEntries.length - 1]?.action).toBe('version_restored')
    const userEntries = await entriesFor(user.id, 'users')
    expect(userEntries[userEntries.length - 1]?.action).toBe('updated')
    const updatedUser = await payload.findByID({ id: user.id, collection: 'users' })
    expect(updatedUser.name).toBe('nested-update')
  })

  test('unpublishAllLocales records unpublished', async () => {
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: unique('unpublish') },
    })
    await payload.update({
      id: post.id,
      collection: 'posts',
      data: {},
      unpublishAllLocales: true,
    })
    const entries = await entriesFor(post.id)
    expect(entries[entries.length - 1]?.action).toBe('unpublished')
  })
})

describe('reset password token redaction', () => {
  test('a failed reset over REST never stores the reset token in any entry', async () => {
    const email = `${unique('reset')}@example.com`
    const user = await payload.create({
      collection: 'users',
      data: { email, password: 'test-password' },
    })
    await payload.forgotPassword({ collection: 'users', data: { email }, disableEmail: true })
    const userDoc = (await payload.findByID({
      id: user.id,
      collection: 'users',
      overrideAccess: true,
      showHiddenFields: true,
    })) as unknown as { resetPasswordToken?: unknown }
    const token = typeof userDoc.resetPasswordToken === 'string' ? userDoc.resetPasswordToken : ''
    expect(token).toBeTruthy()

    const response = await handleEndpoints({
      config: payload.config,
      request: new Request('http://localhost:3000/api/users/reset-password', {
        body: JSON.stringify({ password: 'x', token }),
        headers: {
          'Content-Type': 'application/json',
          referer: `http://localhost:3000/admin/reset/${token}`,
        },
        method: 'POST',
      }),
    })
    expect(response.status).toBe(400)

    const { docs } = await payload.find({
      collection: 'audit-events',
      limit: 1000,
      overrideAccess: true,
      pagination: false,
    })
    expect(docs.length).toBeGreaterThan(0)
    expect(JSON.stringify(docs)).not.toContain(token)
  })
})

const patch = async (id: number | string, title: string) => {
  const email = `${unique('w')}@example.com`
  await payload.create({ collection: 'users', data: { email, password: 'test-password' } })
  const { token } = await payload.login({
    collection: 'users',
    data: { email, password: 'test-password' },
  })
  expect(token).toBeTruthy()
  return handleEndpoints({
    config: payload.config,
    request: new Request(`http://localhost:3000/api/posts/${id}`, {
      body: JSON.stringify({ title }),
      headers: { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' },
      method: 'PATCH',
    }),
  })
}

describe('a save that fails over REST', () => {
  test.each([
    ['boom', 'a beforeChange hook throws'],
    ['boom-late', 'an afterChange hook throws after the audit entry is written'],
  ])('title %s (%s) rolls back and leaves one failed entry', async (title) => {
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: unique('ok') },
    })
    const before = await entriesFor(post.id)
    expect(before).toHaveLength(1)

    const response = await patch(post.id, title)
    // Not 401 or 403: the request is signed in and reaches the throwing hook.
    expect(response.status).toBe(500)

    const fresh = (await entriesFor(post.id)).slice(before.length)
    expect(fresh.filter((e) => e.result === 'success')).toHaveLength(0)
    expect(fresh).toHaveLength(1)
    expect(fresh[0].result).toBe('failed')
    expect(fresh[0].error?.message).toContain(title)
    expect(fresh[0].request).toMatchObject({ method: 'PATCH' })

    const stored = await payload.findByID({ id: post.id, collection: 'posts' })
    expect(stored.title).not.toBe(title)
  })
})

const gql = async (
  query: string,
  variables?: Record<string, unknown>,
  token?: string,
): Promise<Response> =>
  GRAPHQL_POST(config)(
    new Request('http://localhost:3000/api/graphql', {
      body: JSON.stringify({ query, variables }),
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `JWT ${token}` } : {}),
      },
      method: 'POST',
    }),
  )

const tokenFor = async () => {
  const user = await signedInUser()
  const email = String(user.email)
  const { token } = await payload.login({
    collection: 'users',
    data: { email, password: 'test-password' },
  })
  expect(token).toBeTruthy()
  return { email, token: String(token) }
}

describe('a write that fails over GraphQL', () => {
  test('an unauthenticated update is refused and recorded', async () => {
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: unique('gql-refused') },
    })
    const before = await entriesFor(post.id)
    expect(before).toHaveLength(1)

    await gql(
      `mutation { updatePost(id: ${JSON.stringify(post.id)}, data: { title: "changed" }) { id } }`,
    )

    const fresh = (await entriesFor(post.id)).slice(before.length)
    expect(fresh).toHaveLength(1)
    expect(fresh[0]).toMatchObject({
      context: 'graphql',
      request: { method: 'POST' },
      result: 'refused',
    })
  })

  test('a signed-in update whose beforeChange throws is recorded as failed', async () => {
    const { token } = await tokenFor()
    const originalTitle = unique('gql-ok')
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: originalTitle },
    })
    const before = await entriesFor(post.id)
    expect(before).toHaveLength(1)

    await gql(
      `mutation { updatePost(id: ${JSON.stringify(post.id)}, data: { title: "boom" }) { id } }`,
      undefined,
      token,
    )

    const fresh = (await entriesFor(post.id)).slice(before.length)
    expect(fresh.filter((entry) => entry.result === 'success')).toHaveLength(0)
    expect(fresh).toHaveLength(1)
    expect(fresh[0].result).toBe('failed')
    expect(fresh[0].error?.message).toContain('boom')
    expect(fresh[0].request).toMatchObject({ method: 'POST' })

    const stored = await payload.findByID({ id: post.id, collection: 'posts' })
    expect(stored.title).toBe(originalTitle)
  })

  test('a failed login leaves a login_failed entry and never stores the password', async () => {
    const { email } = await tokenFor()
    const password = unique('wrong-password')

    await gql(
      `mutation { loginUser(email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)}) { token } }`,
    )

    const { docs } = await payload.find({
      collection: 'audit-events',
      limit: 1000,
      overrideAccess: true,
      pagination: false,
    })
    const entries = docs as unknown as Entry[]
    const failed = entries.find(
      (entry) => entry.action === 'login_failed' && entry.actor?.email === email,
    )
    expect(failed).toBeDefined()
    expect(failed?.result).toBe('refused')
    expect(JSON.stringify(docs)).not.toContain(password)
  })

  test('a refused read query adds no entry', async () => {
    const before = (
      await payload.find({ collection: 'audit-events', limit: 1, overrideAccess: true })
    ).totalDocs

    await gql('query { Posts { docs { id } } }')

    const after = (
      await payload.find({ collection: 'audit-events', limit: 1, overrideAccess: true })
    ).totalDocs
    expect(after).toBe(before)
  })

  test('a mutation validation error adds no entry', async () => {
    const before = (
      await payload.find({ collection: 'audit-events', limit: 1, overrideAccess: true })
    ).totalDocs

    await gql('mutation { updatePost(data: { title: "x" }) { id } }')

    const after = (
      await payload.find({ collection: 'audit-events', limit: 1, overrideAccess: true })
    ).totalDocs
    expect(after).toBe(before)
  })
})

describe('transactions probe', () => {
  test('does not warn on the dev app, which has transactions on', async () => {
    const { warnIfNoTransactions } = await import('../src/transactions.js')
    const warn = vi.spyOn(payload.logger, 'warn')
    await warnIfNoTransactions(payload)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('GET /api/audit-events/history/:resource/:id', () => {
  test('returns the post entries for a signed-in user', async () => {
    const user = await signedInUser()
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: unique('hist') },
    })
    await payload.update({ id: post.id, collection: 'posts', data: { title: unique('hist2') } })
    const path = `/audit-events/history/posts/${post.id}`
    const collection = payload.collections['audit-events'].config
    const handler = collection.endpoints
      ? collection.endpoints.find((e) => e.path === '/history/:resource/:id')
      : undefined
    expect(handler).toBeDefined()
    const req = await createRequest(payload.config, `http://localhost:3000/api${path}`)
    req.user = user
    req.routeParams = { id: String(post.id), resource: 'posts' }
    const response = await handler!.handler(req)
    const body = (await response.json()) as HistoryBody
    expect(response.status).toBe(200)
    expect(body.docs.map((d) => d.action)).toEqual(['published', 'created'])
  })

  test('is 404 without a signed-in user', async () => {
    const post = await payload.create({
      collection: 'posts',
      data: { _status: 'published', title: unique('anon') },
    })
    const request = new Request(`http://localhost:3000/api/audit-events/history/posts/${post.id}`)
    const response = await handleEndpoints({ config: payload.config, request })
    expect(response.status).toBe(404)
  })
})
