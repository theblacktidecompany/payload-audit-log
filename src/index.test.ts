import type { CollectionConfig, Config, PayloadRequest } from 'payload'

import { Kind, parse } from 'graphql'
import { describe, expect, it, vi } from 'vitest'

import type { AuditEntry } from './types.js'

import { payloadAuthFieldNames, visiblePrevious } from './hooks.js'
import { auditLogPlugin, SECRET_MASK, writeAuditEvent } from './index.js'

const read = () => true

const payloadOf = () => {
  const create = vi.fn().mockResolvedValue({})
  const error = vi.fn()
  return { create, error, payload: { create, logger: { error } } }
}

const baseConfig = (): Config =>
  ({
    collections: [
      {
        slug: 'posts',
        fields: [{ name: 'title', type: 'text', label: 'Headline' }],
        versions: { drafts: true },
      },
      { slug: 'pages', fields: [] },
      { slug: 'users', auth: true, fields: [] },
    ],
  }) as unknown as Config

type Hook = (args: Record<string, unknown>) => unknown

const build = (
  extra: Partial<Parameters<typeof auditLogPlugin>[0]> = {},
  config = baseConfig(),
) => {
  const out = auditLogPlugin({ collections: ['posts', 'users'], read, ...extra })(config) as Config
  const find = (slug: string) => out.collections?.find((c) => c.slug === slug) as CollectionConfig
  return { find, out }
}

const reqOf = (
  payload: unknown,
  o: { data?: unknown; method?: string; routesApi?: string; url?: string; user?: unknown } = {},
): PayloadRequest =>
  ({
    context: {},
    data: o.data,
    headers: new Headers(),
    method: o.method,
    payload: o.routesApi
      ? { ...(payload as Record<string, unknown>), config: { routes: { api: o.routesApi } } }
      : payload,
    payloadAPI: 'REST',
    url: o.url,
    user: o.user,
  }) as unknown as PayloadRequest

const postsCollection = {
  slug: 'posts',
  fields: [{ name: 'title', type: 'text', label: 'Headline' }],
  versions: { drafts: true },
}

describe('plugin config', () => {
  it('adds the collection and hooks only the listed collections', () => {
    const { find, out } = build()
    expect(find('audit-events')).toBeDefined()
    expect(find('posts').hooks?.afterChange).toHaveLength(1)
    expect(find('posts').hooks?.afterDelete).toHaveLength(1)
    expect(find('pages').hooks).toBeUndefined()
    expect(out.hooks?.afterError).toHaveLength(1)
  })

  it('makes the collection read-only to everyone but the read option', () => {
    const { find } = build({ slug: 'trail' })
    const access = find('trail').access!
    expect(access.create!({} as never)).toBe(false)
    expect(access.update!({} as never)).toBe(false)
    expect(access.delete!({} as never)).toBe(false)
    expect(access.read).toBe(read)
    expect(find('trail').defaultSort).toBe('-createdAt')
    expect(find('trail').admin?.useAsTitle).toBe('resourceTitle')
  })

  it('puts beforeOperation first, ahead of app hooks, and appends afterOperation', () => {
    const appHook = vi.fn()
    const afterHook = vi.fn()
    const config = baseConfig()
    config.collections![0].hooks = { afterOperation: [afterHook], beforeOperation: [appHook] }
    const { find } = build({}, config)
    const hooks = find('posts').hooks!.beforeOperation!
    expect(hooks).toHaveLength(2)
    expect(hooks[1]).toBe(appHook)
    const afterHooks = find('posts').hooks!.afterOperation!
    expect(afterHooks).toHaveLength(2)
    expect(afterHooks[0]).toBe(afterHook)
  })

  it('pushes intent entries per collection and pops the matching entry', async () => {
    const { find } = build()
    const before = find('posts').hooks!.beforeOperation![0] as unknown as Hook
    const after = find('posts').hooks!.afterOperation![0] as unknown as Hook
    const afterUsers = find('users').hooks!.afterOperation![0] as unknown as Hook
    const req = reqOf({})
    const args = { draft: true, unpublishAllLocales: true }
    const result = await before({ args, collection: { slug: 'posts' }, operation: 'update', req })
    expect(result).toBe(args)
    await before({ args: {}, collection: { slug: 'users' }, operation: 'updateByID', req })
    await before({ args: {}, collection: { slug: 'posts' }, operation: 'restoreVersion', req })
    expect(req.context.auditIntentStack).toEqual([
      {
        collection: 'posts',
        intent: { draft: true, restoreVersion: false, unpublish: true },
        operation: 'update',
      },
      {
        collection: 'users',
        intent: { draft: false, restoreVersion: false, unpublish: false },
        operation: 'updateByID',
      },
      {
        collection: 'posts',
        intent: { draft: false, restoreVersion: true, unpublish: false },
        operation: 'restoreVersion',
      },
    ])
    await afterUsers({ args: {}, collection: { slug: 'users' }, operation: 'updateByID', req })
    await after({ args: {}, collection: { slug: 'posts' }, operation: 'restoreVersion', req })
    await after({ args, collection: { slug: 'posts' }, operation: 'updateByID', req })
    expect(req.context.auditIntentStack).toEqual([])
  })

  it('registers the list view and History tab, and omits them when off', () => {
    const on = build()
    expect(on.find('audit-events').admin?.components?.views?.list).toEqual({
      Component: 'payload-audit-log/client#AuditLogList',
    })
    const edit = on.find('posts').admin?.components?.views?.edit as unknown as Record<
      string,
      unknown
    >
    expect(edit.auditHistory).toEqual({
      Component: {
        clientProps: { auditSlug: 'audit-events' },
        path: 'payload-audit-log/client#RecordHistory',
      },
      path: '/history',
      tab: { href: '/history', label: 'History' },
    })
    expect(on.find('pages').admin).toBeUndefined()

    const off = build({ historyTab: false, listView: false })
    expect(off.find('audit-events').admin?.components).toBeUndefined()
    expect(off.find('posts').admin).toBeUndefined()
  })

  it('hands a custom audit slug to the History tab', () => {
    const { find } = build({ slug: 'trail' })
    const edit = find('posts').admin?.components?.views?.edit as unknown as Record<
      string,
      { Component: { clientProps: { auditSlug: string } } }
    >
    expect(edit.auditHistory.Component.clientProps.auditSlug).toBe('trail')
  })

  it('returns the config unchanged when disabled', () => {
    const config = baseConfig()
    expect(auditLogPlugin({ collections: ['posts'], enabled: false, read })(config)).toBe(config)
  })

  it('appends afterError and auth hooks, keeping existing ones', () => {
    const existing = vi.fn()
    const config = { ...baseConfig(), hooks: { afterError: [existing] } } as unknown as Config
    const { find, out } = build({}, config)
    expect(out.hooks?.afterError).toHaveLength(2)
    expect(out.hooks?.afterError?.[0]).toBe(existing)
    expect(find('users').hooks?.afterLogin).toHaveLength(1)
    expect(find('users').hooks?.afterLogout).toHaveLength(1)
    expect(find('posts').hooks?.afterLogin).toBeUndefined()
  })
})

describe('afterChange', () => {
  const run = async (
    extra: Partial<Parameters<typeof auditLogPlugin>[0]>,
    args: Record<string, unknown>,
    reqOpts: Parameters<typeof reqOf>[1] = {},
  ) => {
    const { create, payload } = payloadOf()
    const { find } = build(extra)
    const hook = find('posts').hooks!.afterChange![1 - 1] as unknown as Hook
    const req = reqOf(payload, reqOpts)
    await hook({ collection: postsCollection, req, ...args })
    return { create, payload, req }
  }

  it('writes once with req for draft to published', async () => {
    const { create, req } = await run(
      {},
      {
        doc: { id: 7, _status: 'published', title: 'B' },
        operation: 'update',
        previousDoc: { id: 7, _status: 'draft', title: 'A' },
      },
    )
    expect(create).toHaveBeenCalledTimes(1)
    const call = create.mock.calls[0][0]
    expect(call.req).toBe(req)
    expect(call.collection).toBe('audit-events')
    expect(call.data.action).toBe('published')
    expect(call.data.resourceId).toBe('7')
    expect(call.data.resourceTitle).toBe('B')
    expect(call.data.state).toEqual({
      after: { status: 'published', versionNumber: null },
      before: { status: 'draft', versionNumber: null },
    })
    expect(call.data.changes[0].label).toBe('Headline')
  })

  it('treats an empty previousDoc on create as null', async () => {
    const { create } = await run(
      {},
      { doc: { id: 1, _status: 'draft' }, operation: 'create', previousDoc: {} },
    )
    expect(create.mock.calls[0][0].data.action).toBe('draft_saved')
    expect(create.mock.calls[0][0].data.state.before).toBeNull()
  })

  it('redacts describe output and drops field changes whose path is a secret', async () => {
    const custom = [
      { after: 'new-pass', before: 'old-pass', kind: 'field', label: 'Password', path: 'password' },
      { after: '2', before: '1', kind: 'field', label: 'Pin', path: 'meta.pin' },
      {
        after: { meta: { salt: 's2' }, password: 'new-pass', text: 'new' },
        before: { meta: { salt: 's1' }, password: 'old-pass', text: 'old' },
        kind: 'field',
        label: 'Note',
        path: 'note',
      },
      {
        after: { apiKey: 'k2', text: 'b' },
        before: { apiKey: 'k1', text: 'a' },
        blockId: 'b1',
        blockType: 'text',
        box: { key: 'k', label: 'Box', number: '1' },
        group: null,
        kind: 'block',
        op: 'edited',
      },
    ]
    const { create } = await run(
      { describe: () => custom as never, secretFields: ['pin'] },
      { doc: { id: 1, title: 'B' }, operation: 'update', previousDoc: { id: 1, title: 'A' } },
    )
    const changes = create.mock.calls[0][0].data.changes
    expect(changes).toHaveLength(2)
    expect(changes[0]).toEqual({
      after: { meta: { salt: SECRET_MASK }, password: SECRET_MASK, text: 'new' },
      before: { meta: { salt: SECRET_MASK }, password: SECRET_MASK, text: 'old' },
      kind: 'field',
      label: 'Note',
      path: 'note',
    })
    expect(changes[1]).toMatchObject({
      after: { apiKey: SECRET_MASK, text: 'b' },
      before: { apiKey: SECRET_MASK, text: 'a' },
      kind: 'block',
    })
    const text = JSON.stringify(changes)
    expect(text).not.toContain('old-pass')
    expect(text).not.toContain('new-pass')
    expect(text).not.toContain('s1')
    expect(text).not.toContain('k1')
  })

  it('uses the top matching intent stack entry for its collection', async () => {
    const { find } = build()
    const before = find('posts').hooks!.beforeOperation![0] as unknown as Hook
    const after = find('posts').hooks!.afterOperation![0] as unknown as Hook
    const usersBefore = find('users').hooks!.beforeOperation![0] as unknown as Hook
    const { create, payload } = payloadOf()
    const req = reqOf(payload)
    await before({ args: {}, collection: { slug: 'posts' }, operation: 'restoreVersion', req })
    await usersBefore({
      args: { unpublishAllLocales: true },
      collection: { slug: 'users' },
      operation: 'update',
      req,
    })
    const hook = find('posts').hooks!.afterChange![0] as unknown as Hook
    await hook({
      collection: postsCollection,
      doc: { id: 1, _status: 'published', title: 'B' },
      operation: 'update',
      previousDoc: { id: 1, _status: 'published', title: 'A' },
      req,
    })
    expect(create.mock.calls[0][0].data.action).toBe('version_restored')
    await after({ args: {}, collection: { slug: 'posts' }, operation: 'restoreVersion', req })
  })

  it('uses describe when it returns a list and diffFields when undefined', async () => {
    const custom = [{ kind: 'secret', label: 'X', path: 'x' }]
    const used = await run(
      { describe: () => custom as never },
      { doc: { id: 1, title: 'B' }, operation: 'update', previousDoc: { id: 1, title: 'A' } },
    )
    expect(used.create.mock.calls[0][0].data.changes).toEqual(custom)
    const fallback = await run(
      { describe: () => undefined },
      { doc: { id: 1, title: 'B' }, operation: 'update', previousDoc: { id: 1, title: 'A' } },
    )
    expect(fallback.create.mock.calls[0][0].data.changes).toMatchObject([
      { after: 'B', before: 'A', kind: 'field', path: 'title' },
    ])
  })

  it('does nothing when auditSkip is set', async () => {
    const { create, payload } = payloadOf()
    const hook = build().find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    req.context.auditSkip = true
    await hook({
      collection: postsCollection,
      doc: { id: 1 },
      operation: 'create',
      previousDoc: {},
      req,
    })
    expect(create).not.toHaveBeenCalled()
  })

  it('logs instead of throwing when the entry cannot be built', async () => {
    const { error } = payloadOf()
    const { create, payload } = payloadOf()
    const cyclic: Record<string, unknown> = { id: 1, title: 'x' }
    cyclic.self = cyclic
    const hook = build({
      describe: () => {
        throw new Error('boom')
      },
    }).find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    await expect(
      hook({ collection: postsCollection, doc: cyclic, operation: 'create', previousDoc: {}, req }),
    ).resolves.toBeDefined()
    expect(create).not.toHaveBeenCalled()
    expect(payload.logger.error).toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('records a delete with the before state and no after state', async () => {
    const { create, payload } = payloadOf()
    const hook = build().find('posts').hooks!.afterDelete![0] as unknown as Hook
    const req = reqOf(payload)
    await hook({
      collection: postsCollection,
      doc: { id: 3, _status: 'published', title: 'T' },
      req,
    })
    const call = create.mock.calls[0][0]
    expect(call.req).toBe(req)
    expect(call.data).toMatchObject({
      action: 'deleted',
      changes: [],
      state: { after: null, before: { status: 'published' } },
    })
  })

  it('records only the name change when renaming an auth user', async () => {
    const { create, payload } = payloadOf()
    const { find } = build()
    const hook = find('users').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'users',
      auth: true,
      fields: [{ name: 'name', type: 'text' }],
    }
    await hook({
      collection,
      doc: { id: 1, name: 'B', email: 'a@example.com' },
      operation: 'update',
      previousDoc: {
        id: 1,
        name: 'A',
        email: 'a@example.com',
        hash: 'hash-value',
        lockUntil: null,
        loginAttempts: 0,
        resetPasswordToken: 'token-value',
        salt: 'salt-value',
        sessions: [{ id: 'session-1' }],
      },
      req,
    })
    const changes = create.mock.calls[0][0].data.changes
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ after: 'B', before: 'A', kind: 'field', path: 'name' })
  })

  it('drops every Payload auth field on rename and passes clean docs to describe', async () => {
    const { create, payload } = payloadOf()
    let seen:
      | {
          after: Record<string, unknown>
          before: null | Record<string, unknown>
          collection: string
        }
      | undefined
    const { find } = build({
      describe: (args) => {
        seen = args
        return undefined
      },
    })
    const hook = find('users').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'users',
      auth: { maxLoginAttempts: 5, useAPIKey: true, verify: true },
      fields: [{ name: 'name', type: 'text' }],
    }
    const authKeys = [
      'hash',
      'salt',
      'sessions',
      'resetPasswordToken',
      'resetPasswordExpiration',
      'resetPasswordRequestedAt',
      'loginAttempts',
      'lockUntil',
      '_verified',
      '_verificationToken',
      'apiKey',
      'apiKeyIndex',
      'enableAPIKey',
      'hasAPIKey',
    ]
    const previousDoc: Record<string, unknown> = { id: 1, name: 'A', email: 'a@example.com' }
    const doc: Record<string, unknown> = { id: 1, name: 'B', email: 'a@example.com' }
    for (const key of authKeys) {
      previousDoc[key] = `before-${key}`
      doc[key] = `after-${key}`
    }
    await hook({ collection, doc, operation: 'update', previousDoc, req })
    const changes = create.mock.calls[0][0].data.changes
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ after: 'B', before: 'A', kind: 'field', path: 'name' })
    expect(seen).toBeDefined()
    expect(seen!.before).toEqual({ id: 1, name: 'A', email: 'a@example.com' })
    expect(seen!.after).toEqual({ id: 1, name: 'B', email: 'a@example.com' })
    for (const key of authKeys) {
      expect(seen!.before).not.toHaveProperty(key)
      expect(seen!.after).not.toHaveProperty(key)
    }
  })

  it('records consumer sessions and sessionNotes fields on a non-auth collection', async () => {
    const { create, payload } = payloadOf()
    const hook = build().find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'posts',
      fields: [
        {
          name: 'sessions',
          type: 'array',
          fields: [{ name: 'value', type: 'text' }],
        },
        { name: 'sessionNotes', type: 'text' },
      ],
    }
    await hook({
      collection,
      doc: { id: 1, sessionNotes: 'new notes', sessions: [{ value: 's2' }] },
      operation: 'update',
      previousDoc: { id: 1, sessionNotes: 'old notes', sessions: [{ value: 's1' }] },
      req,
    })
    const changes = create.mock.calls[0][0].data.changes
    expect(changes).toHaveLength(2)
    expect(changes).toEqual(
      expect.arrayContaining([
        {
          after: [{ value: 's2' }],
          before: [{ value: 's1' }],
          kind: 'field',
          label: 'sessions',
          path: 'sessions',
        },
        {
          after: 'new notes',
          before: 'old notes',
          kind: 'field',
          label: 'sessionNotes',
          path: 'sessionNotes',
        },
      ]),
    )
  })

  it('records a consumer sessions field on an auth collection with useSessions false', async () => {
    const { create, payload } = payloadOf()
    const hook = build().find('users').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'users',
      auth: { useSessions: false },
      fields: [{ name: 'sessions', type: 'array', fields: [] }],
    }
    await hook({
      collection,
      doc: { id: 1, sessions: [{ value: 's2' }] },
      operation: 'update',
      previousDoc: { id: 1, sessions: [{ value: 's1' }] },
      req,
    })
    expect(create.mock.calls[0][0].data.changes).toEqual([
      {
        after: [{ value: 's2' }],
        before: [{ value: 's1' }],
        kind: 'field',
        label: 'sessions',
        path: 'sessions',
      },
    ])
  })

  it('ignores hidden API key secret fields on update', async () => {
    const { create, payload } = payloadOf()
    const { find } = build({ secretFields: ['secretHash', 'previousSecretHash'] })
    const hook = find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'api-keys',
      fields: [
        { name: 'secretHash', type: 'text', hidden: true },
        { name: 'previousSecretHash', type: 'text', hidden: true },
        { name: 'description', type: 'text' },
      ],
    }
    await hook({
      collection,
      doc: { id: 9, description: 'new' },
      operation: 'update',
      previousDoc: {
        id: 9,
        description: 'old',
        previousSecretHash: 's0',
        secretHash: 's1',
      },
      req,
    })
    const changes = create.mock.calls[0][0].data.changes
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({
      after: 'new',
      before: 'old',
      kind: 'field',
      path: 'description',
    })
    expect(JSON.stringify(changes)).not.toContain('secretHash')
  })

  it('ignores hidden fields present on both sides, including nested ones', async () => {
    const { create, payload } = payloadOf()
    const { find } = build()
    const hook = find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'posts',
      fields: [
        { name: 'title', type: 'text', label: 'Headline' },
        { name: 'secret', type: 'text', hidden: true },
        { type: 'row', fields: [{ name: 'rowHidden', type: 'text', hidden: true }] },
        { type: 'tabs', tabs: [{ fields: [{ name: 'tabHidden', type: 'text', hidden: true }] }] },
      ],
    }
    await hook({
      collection,
      doc: { id: 1, rowHidden: 'r2', secret: 's2', tabHidden: 't2', title: 'B' },
      operation: 'update',
      previousDoc: { id: 1, rowHidden: 'r1', secret: 's1', tabHidden: 't1', title: 'A' },
      req,
    })
    const changes = create.mock.calls[0][0].data.changes
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ after: 'B', before: 'A', kind: 'field', path: 'title' })
  })

  it('passes visible previous fields to describe and keeps after unchanged', async () => {
    const { create, payload } = payloadOf()
    let seen:
      | {
          after: Record<string, unknown>
          before: null | Record<string, unknown>
          collection: string
        }
      | undefined
    const { find } = build({
      describe: (args) => {
        seen = args
        return []
      },
    })
    const hook = find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'posts',
      fields: [
        { name: 'title', type: 'text', label: 'Headline' },
        { name: 'secret', type: 'text', hidden: true },
      ],
    }
    const doc = { id: 1, secret: 'new-secret', title: 'B' }
    await hook({
      collection,
      doc,
      operation: 'update',
      previousDoc: { id: 1, gone: 'x', secret: 'old-secret', title: 'A' },
      req,
    })
    expect(seen).toBeDefined()
    expect(seen!.before).toEqual({ id: 1, title: 'A' })
    expect(seen!.before).not.toHaveProperty('secret')
    expect(seen!.before).not.toHaveProperty('gone')
    expect(seen!.after).toEqual(doc)
    expect(seen!.after).not.toBe(doc)
    expect(seen!.collection).toBe('posts')
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('records no change for unchanged relationships between ids and populated docs', async () => {
    const { create, payload } = payloadOf()
    const hook = build().find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'posts',
      fields: [
        { name: 'author', type: 'relationship', relationTo: 'users' },
        { name: 'roles', type: 'relationship', hasMany: true, relationTo: 'roles' },
        { name: 'related', type: 'relationship', relationTo: ['users', 'teams'] },
        {
          name: 'relatedMany',
          type: 'relationship',
          hasMany: true,
          relationTo: ['users', 'teams'],
        },
        { name: 'cover', type: 'upload', relationTo: 'media' },
        {
          name: 'items',
          type: 'array',
          fields: [
            { name: 'reviewer', type: 'relationship', relationTo: 'users' },
            { name: 'tags', type: 'relationship', hasMany: true, relationTo: 'tags' },
          ],
        },
        {
          name: 'owner',
          type: 'group',
          fields: [{ name: 'user', type: 'relationship', relationTo: 'users' }],
        },
      ],
    }
    await hook({
      collection,
      doc: {
        id: 1,
        author: { id: 7, name: 'Ada' },
        cover: { id: 'm1', filename: 'a.png' },
        items: [
          {
            id: 'i1',
            reviewer: { id: 7, name: 'Ada' },
            tags: [{ id: 3, name: 'SME author' }],
          },
        ],
        owner: { user: { id: 7, name: 'Ada' } },
        related: { relationTo: 'users', value: { id: 7, name: 'Ada' } },
        relatedMany: [{ relationTo: 'users', value: { id: 7, name: 'Ada' } }],
        roles: [{ id: 3, name: 'SME author' }],
      },
      operation: 'update',
      previousDoc: {
        id: 1,
        author: 7,
        cover: 'm1',
        items: [{ id: 'i1', reviewer: 7, tags: [3] }],
        owner: { user: 7 },
        related: { relationTo: 'users', value: 7 },
        relatedMany: [{ relationTo: 'users', value: 7 }],
        roles: [3],
      },
      req,
    })
    expect(create.mock.calls[0][0].data.changes).toEqual([])
  })

  it('records relationship ids on both sides when a relationship changes', async () => {
    const { create, payload } = payloadOf()
    const hook = build().find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'posts',
      fields: [{ name: 'roles', type: 'relationship', hasMany: true, relationTo: 'roles' }],
    }
    await hook({
      collection,
      doc: {
        id: 1,
        roles: [
          { id: 3, name: 'SME author' },
          { id: 4, name: 'Other' },
        ],
      },
      operation: 'update',
      previousDoc: { id: 1, roles: [3] },
      req,
    })
    expect(create.mock.calls[0][0].data.changes).toEqual([
      { after: [3, 4], before: [3], kind: 'field', label: 'roles', path: 'roles' },
    ])
  })

  it('passes normalised before and after to describe', async () => {
    const { create, payload } = payloadOf()
    let seen:
      | {
          after: Record<string, unknown>
          before: null | Record<string, unknown>
          collection: string
        }
      | undefined
    const hook = build({
      describe: (args) => {
        seen = args
        return []
      },
    }).find('posts').hooks!.afterChange![0] as unknown as Hook
    const req = reqOf(payload)
    const collection = {
      slug: 'posts',
      fields: [
        { name: 'author', type: 'relationship', relationTo: 'users' },
        { name: 'roles', type: 'relationship', hasMany: true, relationTo: 'roles' },
        { name: 'related', type: 'relationship', relationTo: ['users', 'teams'] },
      ],
    }
    const doc = {
      id: 1,
      author: { id: 7, name: 'Ada' },
      related: { relationTo: 'users', value: { id: 7, name: 'Ada' } },
      roles: [{ id: 3, name: 'SME author' }],
    }
    await hook({
      collection,
      doc,
      operation: 'update',
      previousDoc: {
        id: 1,
        author: 7,
        related: { relationTo: 'users', value: 7 },
        roles: [3],
      },
      req,
    })
    expect(seen).toEqual({
      after: {
        id: 1,
        author: 7,
        related: { relationTo: 'users', value: 7 },
        roles: [3],
      },
      before: {
        id: 1,
        author: 7,
        related: { relationTo: 'users', value: 7 },
        roles: [3],
      },
      collection: 'posts',
    })
    expect(seen!.after).not.toBe(doc)
    expect(create).toHaveBeenCalledTimes(1)
  })
})

describe('visiblePrevious', () => {
  it('returns a new object without absent or hidden keys and does not mutate the input', () => {
    const previousDoc = { id: 1, gone: 'x', secret: 's', title: 'A' }
    const doc = { id: 1, secret: 's2', title: 'B' }
    const fields = [{ name: 'secret', type: 'text', hidden: true }]
    const snapshot = { ...previousDoc }
    const result = visiblePrevious(previousDoc, doc, fields)
    expect(result).toEqual({ id: 1, title: 'A' })
    expect(result).not.toBe(previousDoc)
    expect(previousDoc).toEqual(snapshot)
  })

  it('drops a hidden named tab without recursing into it', () => {
    const previousDoc = { id: 1, inside: 'keep', meta: { a: 1 } }
    const doc = { id: 1, inside: 'next', meta: { a: 2 } }
    const fields = [
      {
        type: 'tabs',
        tabs: [
          { name: 'meta', fields: [{ name: 'inside', type: 'text', hidden: true }], hidden: true },
        ],
      },
    ]
    expect(visiblePrevious(previousDoc, doc, fields)).toEqual({ id: 1, inside: 'keep' })
  })

  it('recurses into an unnamed group but not a named group', () => {
    const fields = [
      { type: 'group', fields: [{ name: 'unnamedSecret', type: 'text', hidden: true }] },
      {
        name: 'named',
        type: 'group',
        fields: [{ name: 'namedSecret', type: 'text', hidden: true }],
      },
    ]
    const previousDoc = {
      id: 1,
      named: { value: 1 },
      namedSecret: 'b',
      unnamedSecret: 'a',
    }
    const doc = { id: 1, named: { value: 2 }, namedSecret: 'd', unnamedSecret: 'c' }
    expect(visiblePrevious(previousDoc, doc, fields)).toEqual({
      id: 1,
      named: { value: 1 },
      namedSecret: 'b',
    })
  })
})

describe('payloadAuthFieldNames', () => {
  const sorted = (names: Set<string>) => [...names].sort()

  it('returns an empty set without auth', () => {
    expect(payloadAuthFieldNames({})).toEqual(new Set())
    expect(payloadAuthFieldNames({ auth: false })).toEqual(new Set())
  })

  it('includes the local auth defaults for auth true and never email or username', () => {
    expect(sorted(payloadAuthFieldNames({ auth: true }))).toEqual(
      [
        'hash',
        'salt',
        'resetPasswordToken',
        'resetPasswordExpiration',
        'resetPasswordRequestedAt',
        'loginAttempts',
        'lockUntil',
        'sessions',
      ].sort(),
    )
  })

  it('adds API key fields when useAPIKey is set', () => {
    const names = payloadAuthFieldNames({ auth: { useAPIKey: true } })
    expect(names.has('enableAPIKey')).toBe(true)
    expect(names.has('apiKey')).toBe(true)
    expect(names.has('apiKeyIndex')).toBe(true)
    expect(names.has('hasAPIKey')).toBe(true)
  })

  it('adds verification fields when verify is set', () => {
    const names = payloadAuthFieldNames({ auth: { verify: true } })
    expect(names.has('_verified')).toBe(true)
    expect(names.has('_verificationToken')).toBe(true)
  })

  it('omits account lock fields when maxLoginAttempts is 0', () => {
    const names = payloadAuthFieldNames({ auth: { maxLoginAttempts: 0 } })
    expect(names.has('loginAttempts')).toBe(false)
    expect(names.has('lockUntil')).toBe(false)
  })

  it('omits sessions when useSessions is false', () => {
    const names = payloadAuthFieldNames({ auth: { useSessions: false } })
    expect(names.has('sessions')).toBe(false)
  })

  it('omits local fields when disableLocalStrategy is true', () => {
    expect(payloadAuthFieldNames({ auth: { disableLocalStrategy: true } })).toEqual(new Set())
  })

  it('includes local fields when disableLocalStrategy enables fields', () => {
    const names = payloadAuthFieldNames({
      auth: { disableLocalStrategy: { enableFields: true } },
    })
    expect(names.has('hash')).toBe(true)
    expect(names.has('salt')).toBe(true)
    expect(names.has('sessions')).toBe(true)
  })
})

describe('onInit', () => {
  it('runs the existing onInit first, then probes transactions', async () => {
    const order: string[] = []
    const config = { ...baseConfig(), onInit: () => void order.push('existing') } as Config
    const { out } = build({}, config)
    const payload = {
      db: {
        beginTransaction: () => {
          order.push('probe')
          return Promise.resolve(null)
        },
        rollbackTransaction: vi.fn(),
      },
      logger: { warn: vi.fn() },
    }
    await out.onInit?.(payload as never)
    expect(order).toEqual(['existing', 'probe'])
    expect(payload.logger.warn).toHaveBeenCalledTimes(1)
  })

  it('leaves onInit alone when disabled', () => {
    const { out } = build({ enabled: false })
    expect(out.onInit).toBeUndefined()
  })
})

describe('afterError', () => {
  const runError = async (
    reqOpts: Parameters<typeof reqOf>[1],
    error: { status?: number } & Error,
    slug = 'posts',
    extra: Partial<Parameters<typeof auditLogPlugin>[0]> = {},
  ) => {
    const { create, payload } = payloadOf()
    const { out } = build(extra)
    const hook = out.hooks!.afterError![0] as unknown as Hook
    const req = reqOf(payload, reqOpts)
    await hook({
      collection: { slug, versions: slug === 'posts' ? { drafts: true } : false },
      context: {},
      error,
      req,
    })
    return { create, payload }
  }

  const withStatus = (message: string, status?: number, name = 'Forbidden') =>
    Object.assign(new Error(message), { name, status })

  it('writes refused without req for a 403 POST', async () => {
    const { create } = await runError(
      { data: { title: 'x' }, method: 'POST', url: 'http://h/api/posts' },
      withStatus('nope', 403),
    )
    expect(create).toHaveBeenCalledTimes(1)
    const call = create.mock.calls[0][0]
    expect('req' in call).toBe(false)
    expect(call.data).toMatchObject({
      action: 'draft_saved',
      changes: [],
      error: { name: 'Forbidden', message: 'nope', status: 403 },
      resourceId: null,
      result: 'refused',
    })
  })

  it('ignores GET', async () => {
    const { create } = await runError(
      { method: 'GET', url: 'http://h/api/posts' },
      withStatus('x', 403),
    )
    expect(create).not.toHaveBeenCalled()
  })

  it('ignores other collections and missing methods', async () => {
    expect(
      (await runError({ method: 'POST', url: 'http://h/api/pages' }, withStatus('x', 403), 'pages'))
        .create,
    ).not.toHaveBeenCalled()
    expect(
      (await runError({ url: 'http://h/api/posts' }, withStatus('x', 403))).create,
    ).not.toHaveBeenCalled()
  })

  it('maps statuses and takes the id from the path', async () => {
    const failed = await runError(
      { data: {}, method: 'PATCH', url: 'http://h/api/posts/12' },
      withStatus('db', 500),
    )
    expect(failed.create.mock.calls[0][0].data).toMatchObject({
      resourceId: '12',
      result: 'failed',
    })
    const none = await runError(
      { data: {}, method: 'DELETE', url: 'http://h/api/posts/12' },
      new Error('x'),
    )
    expect(none.create.mock.calls[0][0].data).toMatchObject({ action: 'deleted', result: 'failed' })
    expect(none.create.mock.calls[0][0].data.error.status).toBeNull()
    const locked = await runError(
      { data: {}, method: 'PATCH', url: 'http://h/api/posts/1' },
      withStatus('l', 423),
    )
    expect(locked.create.mock.calls[0][0].data.result).toBe('refused')
  })

  it('stores the email of a failed login and never the password', async () => {
    const { create } = await runError(
      {
        data: { email: 'a@b.co', password: 'hunter2-secret' },
        method: 'POST',
        url: 'http://h/api/users/login',
      },
      withStatus(
        'The email or password provided is incorrect: hunter2-secret',
        401,
        'AuthenticationError',
      ),
      'users',
    )
    const entry = create.mock.calls[0][0].data
    const text = JSON.stringify(entry)
    expect(entry.action).toBe('login_failed')
    expect(entry.result).toBe('refused')
    expect(entry.actorType).toBe('system')
    expect(text).toContain('a@b.co')
    expect(text).not.toContain('hunter2-secret')
    expect(entry.error.message).toContain(SECRET_MASK)
    expect('req' in create.mock.calls[0][0]).toBe(false)
  })

  it('redacts a password echoed in a validation error, including custom secrets', async () => {
    const { create } = await runError(
      {
        data: { nested: { pin: 'zz-9911' }, password: 'Pa55word!x' },
        method: 'PATCH',
        url: 'http://h/api/posts/1',
      },
      withStatus(
        'The following field is invalid: password "Pa55word!x" / pin zz-9911',
        400,
        'ValidationError',
      ),
      'posts',
      { secretFields: ['pin'] },
    )
    const text = JSON.stringify(create.mock.calls[0][0].data)
    expect(text).not.toContain('Pa55word!x')
    expect(text).not.toContain('zz-9911')
    expect(text).toContain(SECRET_MASK)
  })

  it('masks OTP, code and secret word values echoed in an error', async () => {
    const { create } = await runError(
      {
        data: {
          backupCodes: ['backup-one', 'backup-two'],
          password: 'Password-1',
          twoFactorSecret: 'Secret-2',
          verificationCode: '123456',
        },
        method: 'PATCH',
        url: 'http://h/api/posts/1',
      },
      withStatus(
        'Invalid values: Password-1, Secret-2, 123456, backup-one, backup-two',
        400,
        'ValidationError',
      ),
    )
    const text = JSON.stringify(create.mock.calls[0][0].data)
    for (const secret of ['Password-1', 'Secret-2', '123456', 'backup-one', 'backup-two']) {
      expect(text).not.toContain(secret)
    }
    expect(text).toContain(SECRET_MASK)
  })

  it.each([
    'first-register',
    'forgot-password',
    'logout',
    'refresh-token',
    'reset-password',
    'unlock',
  ])('skips the auth operation %s', async (operation) => {
    const { create } = await runError(
      { method: 'POST', url: `http://h/api/users/${operation}` },
      withStatus('nope', 400),
      'users',
    )
    expect(create).not.toHaveBeenCalled()
  })

  it('finds auth operations under a custom routes.api prefix', async () => {
    const { create } = await runError(
      { method: 'POST', routesApi: '/v1/cms-api', url: `http://h/v1/cms-api/users/login` },
      withStatus('bad login', 401),
      'users',
    )
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].data).toMatchObject({
      action: 'login_failed',
      result: 'refused',
    })
  })

  it('stores only the cause message for database query errors without params', async () => {
    const hash = 'pbkdf2-sha256-v1:salt-hash-value'
    const error = Object.assign(
      new Error(`Failed query: insert into users ... params: ${hash}, more-secret`),
      { cause: new Error('UNIQUE constraint failed: users.email'), params: [hash] },
    )
    const { create } = await runError(
      { data: {}, method: 'PATCH', url: 'http://h/api/posts/1' },
      error,
    )
    const stored = create.mock.calls[0][0].data.error
    expect(stored.message).toBe('UNIQUE constraint failed: users.email')
    expect(JSON.stringify(create.mock.calls[0][0].data)).not.toContain(hash)
  })

  it('uses the generic message for database query errors without a cause', async () => {
    const { create } = await runError(
      { data: {}, method: 'PATCH', url: 'http://h/api/posts/1' },
      new Error('Failed query: update users set hash = ? params: abc, def'),
    )
    expect(create.mock.calls[0][0].data.error.message).toBe('Database query failed.')
  })

  it('caps stored error messages at 1000 characters after redaction', async () => {
    const prefix = 'x'.repeat(1200) + 'secret-value'
    const { create } = await runError(
      { data: { password: 'secret-value' }, method: 'PATCH', url: 'http://h/api/posts/1' },
      withStatus(prefix, 500),
    )
    const message = create.mock.calls[0][0].data.error.message
    expect(message).toHaveLength(1000)
  })
})

describe('afterError over GraphQL', () => {
  const fieldsOf = (query: string) => {
    const document = parse(query)
    return document.definitions.flatMap((definition) => {
      if (definition.kind !== Kind.OPERATION_DEFINITION) {
        return []
      }
      return definition.selectionSet.selections.flatMap((selection) =>
        selection.kind === Kind.FIELD ? [selection] : [],
      )
    })
  }

  const runGql = async (
    query: string,
    originalError: unknown,
    opts: {
      extra?: Partial<Parameters<typeof auditLogPlugin>[0]>
      fieldKey?: string
      message?: string
      noNodes?: boolean
      noPath?: boolean
      path?: null | unknown[]
      variables?: unknown
    } = {},
  ) => {
    const { create, error: logError } = payloadOf()
    const { out } = build(opts.extra)
    const collections: Record<string, { config: unknown }> = {}
    for (const collection of out.collections ?? []) {
      collections[collection.slug] = { config: collection }
    }
    const payload = { collections, config: out, create, logger: { error: logError } }
    const hook = out.hooks!.afterError![0] as unknown as Hook
    const req = reqOf(payload, {
      data: { query, variables: opts.variables },
      method: 'POST',
      url: 'http://localhost:3000/api/graphql',
    })
    const graphReq = req as unknown as { payloadAPI: string }
    graphReq.payloadAPI = 'GraphQL'
    const fields = fieldsOf(query)
    const field = opts.fieldKey
      ? fields.find((node) => (node.alias?.value ?? node.name.value) === opts.fieldKey)
      : fields[0]
    const key = field ? (field.alias?.value ?? field.name.value) : 'missing'
    const error = {
      name: 'GraphQLError',
      message:
        opts.message ?? (originalError instanceof Error ? originalError.message : 'GraphQL error'),
      nodes: opts.noNodes === true ? undefined : field ? [field] : [],
      originalError,
      ...(opts.noPath === true ? {} : { path: 'path' in opts ? opts.path : [key] }),
    }
    await hook({ context: {}, error, req })
    return { create, payload, req }
  }

  it('records a refused update without req', async () => {
    const { create } = await runGql(
      'mutation { updatePost(id: 7, data: { title: "x" }) { id } }',
      Object.assign(new Error('nope'), { name: 'Forbidden', status: 403 }),
    )
    expect(create).toHaveBeenCalledTimes(1)
    const call = create.mock.calls[0][0]
    expect('req' in call).toBe(false)
    expect(call.data).toMatchObject({
      action: 'draft_saved',
      context: 'graphql',
      error: { name: 'Forbidden', status: 403 },
      resourceId: '7',
      resourceType: 'posts',
      result: 'refused',
    })
  })

  it('evaluates an aliased update from variables', async () => {
    const { create } = await runGql(
      'mutation ($id: Int!, $data: PostUpdateInput!) { renamed: updatePost(id: $id, data: $data, draft: false) { id } }',
      new Error('nope'),
      { fieldKey: 'renamed', variables: { id: 7, data: { _status: 'published' } } },
    )
    expect(create.mock.calls[0][0].data).toMatchObject({
      action: 'published',
      resourceId: '7',
      result: 'failed',
    })
  })

  it('records a failed update with no status', async () => {
    const { create } = await runGql(
      'mutation { updatePost(id: 1, data: { title: "x" }) { id } }',
      new Error('boom'),
    )
    expect(create.mock.calls[0][0].data).toMatchObject({
      error: { name: 'Error', status: null },
      result: 'failed',
    })
  })

  it('stores the email of a failed login and never the password', async () => {
    const { create } = await runGql(
      'mutation { loginUser(email: "a@b.c", password: "hunter2") { token } }',
      Object.assign(new Error('The email or password provided is incorrect: hunter2'), {
        name: 'AuthenticationError',
        status: 401,
      }),
    )
    const entry = create.mock.calls[0][0].data
    const text = JSON.stringify(entry)
    expect(entry).toMatchObject({
      action: 'login_failed',
      actor: { type: 'system', email: 'a@b.c' },
      error: { name: 'AuthenticationError', status: 401 },
      result: 'refused',
    })
    expect(text).not.toContain('hunter2')
    expect(entry.error.message).toContain(SECRET_MASK)
  })

  it('redacts a secret inside data echoed in the message', async () => {
    const { create } = await runGql(
      'mutation ($data: PostUpdateInput!) { updatePost(id: 1, data: $data) { id } }',
      Object.assign(new Error('invalid value zz-9911'), {
        name: 'ValidationError',
        status: 400,
      }),
      { extra: { secretFields: ['pin'] }, variables: { data: { pin: 'zz-9911' } } },
    )
    const text = JSON.stringify(create.mock.calls[0][0].data)
    expect(text).not.toContain('zz-9911')
    expect(text).toContain(SECRET_MASK)
  })

  it('maps delete, create and restoreVersion mutations', async () => {
    const deleted = await runGql('mutation { deletePost(id: "9") { id } }', new Error('nope'))
    expect(deleted.create.mock.calls[0][0].data).toMatchObject({
      action: 'deleted',
      resourceId: '9',
    })
    const created = await runGql(
      'mutation { createPost(data: { _status: "published", title: "x" }) { id } }',
      new Error('nope'),
    )
    expect(created.create.mock.calls[0][0].data.action).toBe('created')
    const restored = await runGql(
      'mutation { restoreVersionPost(id: 1) { id } }',
      new Error('nope'),
    )
    expect(restored.create.mock.calls[0][0].data.action).toBe('version_restored')
  })

  it('writes nothing for queries, skipped mutations and malformed errors', async () => {
    const skipped = [
      'query { Posts { docs { id } } }',
      'mutation { logoutUser }',
      'mutation { updatePage(id: 1, data: { title: "x" }) { id } }',
    ]
    for (const query of skipped) {
      const { create } = await runGql(query, new Error('nope'))
      expect(create).not.toHaveBeenCalled()
    }

    const nested = await runGql('mutation { updatePost(id: 1) { id } }', new Error('nope'), {
      path: ['updatePost', 'author'],
    })
    expect(nested.create).not.toHaveBeenCalled()

    const noNodes = await runGql('mutation { updatePost(id: 1) { id } }', new Error('nope'), {
      noNodes: true,
    })
    expect(noNodes.create).not.toHaveBeenCalled()

    const noPath = await runGql('mutation { updatePost(id: 1) { id } }', new Error('nope'), {
      noPath: true,
    })
    expect(noPath.create).not.toHaveBeenCalled()

    const own = await runGql(
      'mutation { updateAuditEvent(id: 1, data: { action: "x" }) { id } }',
      new Error('nope'),
      { extra: { collections: ['posts', 'users', 'audit-events'] } },
    )
    expect(own.create).not.toHaveBeenCalled()
  })
})

describe('auth hooks', () => {
  it('writes login with req and the user from the args', async () => {
    const { create, payload } = payloadOf()
    const hook = build().find('users').hooks!.afterLogin![0] as unknown as Hook
    const req = reqOf(payload)
    await hook({ collection: { slug: 'users' }, req, user: { id: 5, email: 'u@x.co' } })
    const call = create.mock.calls[0][0]
    expect(call.req).toBe(req)
    expect(call.data).toMatchObject({
      action: 'login',
      actor: { id: '5', type: 'user', email: 'u@x.co' },
      resourceId: '5',
      resourceType: 'users',
      result: 'success',
    })
  })

  it('writes logout with req', async () => {
    const { create, payload } = payloadOf()
    const hook = build().find('users').hooks!.afterLogout![0] as unknown as Hook
    const req = reqOf(payload, { user: { id: 5, collection: 'users', email: 'u@x.co' } })
    await hook({ collection: { slug: 'users' }, req })
    expect(create.mock.calls[0][0].data).toMatchObject({ action: 'logout', resourceId: '5' })
    expect(create.mock.calls[0][0].req).toBe(req)
  })
})

describe('writeAuditEvent', () => {
  it('logs a throwing create and does not rethrow', async () => {
    const create = vi.fn().mockRejectedValue(new Error('db down'))
    const error = vi.fn()
    await expect(
      writeAuditEvent(
        { create, logger: { error } } as never,
        {
          actor: { email: null },
          request: { id: 'r' },
        } as unknown as AuditEntry,
      ),
    ).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledTimes(1)
  })
})
