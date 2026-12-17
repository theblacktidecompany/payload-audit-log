import type { CollectionConfig, Config, PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import type { AuditEntry } from './types.js'

import { auditLogPlugin, writeAuditEvent } from './index.js'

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
  o: { data?: unknown; method?: string; url?: string; user?: unknown } = {},
): PayloadRequest =>
  ({
    context: {},
    data: o.data,
    headers: new Headers(),
    method: o.method,
    payload,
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

  it('puts beforeOperation first, ahead of app hooks', () => {
    const appHook = vi.fn()
    const config = baseConfig()
    config.collections![0].hooks = { beforeOperation: [appHook] }
    const { find } = build({}, config)
    const hooks = find('posts').hooks!.beforeOperation!
    expect(hooks).toHaveLength(2)
    expect(hooks[1]).toBe(appHook)
  })

  it('stamps the intent and returns args unchanged', async () => {
    const { find } = build()
    const hook = find('posts').hooks!.beforeOperation![0] as unknown as Hook
    const req = reqOf({})
    const args = { draft: true, unpublishAllLocales: true }
    const result = await hook({ args, operation: 'updateByID', req })
    expect(result).toBe(args)
    expect(req.context.auditIntent).toEqual({ draft: true, restoreVersion: false, unpublish: true })
    await hook({ args: {}, operation: 'restoreVersion', req })
    expect(req.context.auditIntent).toEqual({
      draft: false,
      restoreVersion: true,
      unpublish: false,
    })
  })

  it('registers the list view and History tab, and omits them when off', () => {
    const on = build()
    expect(on.find('audit-events').admin?.components?.views?.list).toEqual({
      Component: '@theblacktidecompany/payload-audit-log/client#AuditLogList',
    })
    const edit = on.find('posts').admin?.components?.views?.edit as unknown as Record<
      string,
      unknown
    >
    expect(edit.auditHistory).toEqual({
      Component: {
        clientProps: { auditSlug: 'audit-events' },
        path: '@theblacktidecompany/payload-audit-log/client#RecordHistory',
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
    expect(entry.error.message).toContain('[redacted]')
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
    expect(text).toContain('[redacted]')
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
