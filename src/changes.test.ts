import { describe, expect, it } from 'vitest'

import { clip, diffFields, MAX_VALUE_CHARS, redactSecrets, SECRET_KEYS } from './changes.js'

describe('diffFields', () => {
  it('reports changed top-level fields with labels', () => {
    const changes = diffFields(
      { slug: 'x', title: 'a' },
      { slug: 'x', title: 'b' },
      { labels: { title: 'Title' } },
    )
    expect(changes).toEqual([
      { after: 'b', before: 'a', kind: 'field', label: 'Title', path: 'title' },
    ])
  })

  it('uses the field name when there is no label', () => {
    const changes = diffFields({ slug: 'x' }, { slug: 'y' })
    expect(changes).toEqual([
      { after: 'y', before: 'x', kind: 'field', label: 'slug', path: 'slug' },
    ])
  })

  it('reports a nested array change as one change at the top-level path', () => {
    const changes = diffFields({ items: [{ a: 1 }, { a: 2 }] }, { items: [{ a: 1 }, { a: 3 }] })
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ kind: 'field', path: 'items' })
  })

  it('ignores bookkeeping fields and options.ignore', () => {
    const before = {
      id: 1,
      _status: 'draft',
      createdAt: 'a',
      deletedAt: null,
      note: 'n',
      updatedAt: 'a',
      versionNumber: 1,
    }
    const after = {
      id: 2,
      _status: 'published',
      createdAt: 'b',
      deletedAt: 'x',
      note: 'm',
      updatedAt: 'b',
      versionNumber: 2,
    }
    expect(diffFields(before, after, { ignore: ['note'] })).toEqual([])
  })

  it('records a changed secret without either value', () => {
    const changes = diffFields({ password: 'old-secret' }, { password: 'new-secret' })
    expect(changes).toEqual([{ kind: 'secret', label: 'password', path: 'password' }])
    const text = JSON.stringify(changes)
    expect(text).not.toContain('old-secret')
    expect(text).not.toContain('new-secret')
  })

  it('records nothing for an unchanged secret', () => {
    expect(diffFields({ password: 'same' }, { password: 'same' })).toEqual([])
  })

  it('supports extra options.secrets names', () => {
    const changes = diffFields({ token: 'a' }, { token: 'b' }, { secrets: ['token'] })
    expect(changes).toEqual([{ kind: 'secret', label: 'token', path: 'token' }])
  })

  it('does not count nested secrets as a difference or store them', () => {
    expect(diffFields({ meta: { a: 1, hash: 'h1' } }, { meta: { a: 1, hash: 'h2' } })).toEqual([])
    const changes = diffFields({ meta: { a: 1, hash: 'h1' } }, { meta: { a: 2, hash: 'h2' } })
    expect(JSON.stringify(changes)).not.toMatch(/h1|h2/)
  })

  it('reports every non-empty field on create', () => {
    const changes = diffFields(null, {
      id: 1,
      empty: '',
      emptyArr: [],
      emptyObj: {},
      nothing: null,
      password: 'pw',
      title: 'T',
    })
    expect(changes).toEqual([
      { kind: 'secret', label: 'password', path: 'password' },
      { after: 'T', before: null, kind: 'field', label: 'title', path: 'title' },
    ])
  })

  it('reports a removed key with after null, after-keys first', () => {
    const changes = diffFields({ a: 1, b: 2 }, { a: 1, c: 3 })
    expect(changes.map((c) => (c.kind === 'block' ? c.blockId : c.path))).toEqual(['c', 'b'])
    expect(changes[1]).toMatchObject({ after: null, before: 2 })
  })

  it('reports no change for a key absent before and null after', () => {
    expect(diffFields({ id: 1, title: 'x' }, { id: 1, subtitle: null, title: 'x' })).toEqual([])
    expect(diffFields({ title: 'x' }, { subtitle: null, title: 'x' })).toEqual([])
  })

  it('marks truncated when a side is clipped', () => {
    const big = 'x'.repeat(MAX_VALUE_CHARS + 5)
    const [change] = diffFields({ body: 'a' }, { body: big })
    expect(change).toMatchObject({ kind: 'field', truncated: true })
    const small = diffFields({ body: 'a' }, { body: 'b' })[0]
    expect(small).not.toHaveProperty('truncated')
  })
})

describe('clip', () => {
  it('passes short values through', () => {
    expect(clip({ a: 1 })).toEqual({ truncated: false, value: { a: 1 } })
  })

  it('cuts long values to the limit', () => {
    const result = clip('y'.repeat(MAX_VALUE_CHARS + 1))
    expect(result.truncated).toBe(true)
    expect(typeof result.value).toBe('string')
    expect((result.value as string).length).toBe(MAX_VALUE_CHARS)
  })

  it('keeps a value of exactly the limit', () => {
    const value = 'z'.repeat(MAX_VALUE_CHARS - 2)
    expect(clip(value).truncated).toBe(false)
  })
})

describe('redactSecrets', () => {
  it('strips nested secrets without mutating the input', () => {
    const input = { data: { user: { name: 'n', password: 'p' } }, list: [{ ok: 1, salt: 's' }] }
    const copy = JSON.parse(JSON.stringify(input))
    const out = redactSecrets(input)
    expect(out).toEqual({ data: { user: { name: 'n' } }, list: [{ ok: 1 }] })
    expect(input).toEqual(copy)
  })

  it('honours extra secrets and exposes the 12 default keys', () => {
    expect(redactSecrets({ a: 1, token: 't' }, ['token'])).toEqual({ a: 1 })
    expect(SECRET_KEYS).toHaveLength(12)
  })
})
