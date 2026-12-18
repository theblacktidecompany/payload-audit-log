import { describe, expect, it } from 'vitest'

import {
  clip,
  diffFields,
  isSecretKey,
  MAX_VALUE_CHARS,
  redactSecrets,
  SECRET_KEYS,
  SECRET_MASK,
} from './changes.js'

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

  it('still compares top-level secret values exactly', () => {
    expect(diffFields({ otp: '123456' }, { otp: '123456' })).toEqual([])
    expect(diffFields({ otp: '123456' }, { otp: '654321' })).toEqual([
      { kind: 'secret', label: 'otp', path: 'otp' },
    ])
  })

  it('records nothing for an unchanged secret', () => {
    expect(diffFields({ password: 'same' }, { password: 'same' })).toEqual([])
  })

  it('supports extra options.secrets names', () => {
    const changes = diffFields(
      { customField: 'a' },
      { customField: 'b' },
      { secrets: ['customField'] },
    )
    expect(changes).toEqual([{ kind: 'secret', label: 'customField', path: 'customField' }])
  })

  it('records a secret key detected by word, such as verificationCode', () => {
    const changes = diffFields({ verificationCode: '123456' }, { verificationCode: '654321' })
    expect(changes).toEqual([
      { kind: 'secret', label: 'verificationCode', path: 'verificationCode' },
    ])
    expect(JSON.stringify(changes)).not.toMatch(/123456|654321/)
  })

  it('does not count nested secrets as a difference or store them', () => {
    expect(diffFields({ meta: { a: 1, hash: 'h1' } }, { meta: { a: 1, hash: 'h2' } })).toEqual([])
    const changes = diffFields({ meta: { a: 1, hash: 'h1' } }, { meta: { a: 2, hash: 'h2' } })
    expect(changes).toEqual([
      {
        after: { a: 2, hash: SECRET_MASK },
        before: { a: 1, hash: SECRET_MASK },
        kind: 'field',
        label: 'meta',
        path: 'meta',
      },
    ])
    expect(JSON.stringify(changes)).not.toMatch(/h1|h2/)
  })

  it('ignores nested secrets going from null or empty to set', () => {
    expect(diffFields({ a: { token: null } }, { a: { token: 'x' } })).toEqual([])
    expect(diffFields({ a: { token: '' } }, { a: { token: 'x' } })).toEqual([])
  })

  it('reports a non-secret change next to a nested secret change', () => {
    const changes = diffFields(
      { a: { name: 'old', token: null } },
      { a: { name: 'new', token: 'x' } },
    )
    expect(changes).toEqual([
      {
        after: { name: 'new', token: SECRET_MASK },
        before: { name: 'old', token: null },
        kind: 'field',
        label: 'a',
        path: 'a',
      },
    ])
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

describe('isSecretKey', () => {
  it('uses the exact default keys and exact extra names', () => {
    for (const key of SECRET_KEYS) {
      expect(isSecretKey(key)).toBe(true)
    }
    expect(isSecretKey('customField', ['customField'])).toBe(true)
    expect(isSecretKey('customfield', ['customField'])).toBe(false)
    expect(SECRET_KEYS).toHaveLength(11)
  })

  it.each([
    'password',
    'userPassword',
    'passcode',
    'passphrase',
    'twoFactorSecret',
    'otp',
    'totp',
    'hotp',
    'token',
    'apiToken',
    'accessToken',
    'refresh_token',
    'client-secret',
    'pin',
    'pinNumber',
    'mfaSecret',
  ])('detects the secret word in %s', (key) => {
    expect(isSecretKey(key)).toBe(true)
  })

  it.each([
    'verificationCode',
    'backupCodes',
    'otpCode',
    'authCode',
    'mfaCode',
    'recoveryCode',
    'resetCode',
    'securityCode',
    'confirmationCode',
    'oneTimeCode',
  ])('detects the qualified code word in %s', (key) => {
    expect(isSecretKey(key)).toBe(true)
  })

  it.each([
    'postalCode',
    'countryCode',
    'code',
    'zipcode',
    'barCode',
    'footprint',
    'spinner',
    'tokenizer',
  ])('does not falsely match %s', (key) => {
    expect(isSecretKey(key)).toBe(false)
  })
})

describe('redactSecrets', () => {
  it('masks nested secrets with SECRET_MASK without mutating the input', () => {
    const input = {
      data: { user: { name: 'n', password: 'p' } },
      list: [{ ok: 1, otpCode: '123456', salt: 's' }],
    }
    const copy = JSON.parse(JSON.stringify(input))
    const out = redactSecrets(input)
    expect(out).toEqual({
      data: { user: { name: 'n', password: SECRET_MASK } },
      list: [{ ok: 1, otpCode: SECRET_MASK, salt: SECRET_MASK }],
    })
    expect(input).toEqual(copy)
  })

  it('leaves null, undefined and empty string secret values as they are', () => {
    expect(
      redactSecrets({
        empty: '',
        nothing: null,
        password: '',
        salt: null,
        token: undefined,
      }),
    ).toEqual({ empty: '', nothing: null, password: '', salt: null, token: undefined })
  })

  it('masks whole non-string secret values and values at any depth', () => {
    expect(
      redactSecrets({
        nested: [{ password: [{ id: 's1' }] }],
        otp: 123456,
        twoFactorSecret: { a: 1 },
      }),
    ).toEqual({
      nested: [{ password: SECRET_MASK }],
      otp: SECRET_MASK,
      twoFactorSecret: SECRET_MASK,
    })
  })

  it('honours extra secret keys and uses eight asterisks', () => {
    expect(redactSecrets({ a: 1, customField: 't' }, ['customField'])).toEqual({
      a: 1,
      customField: SECRET_MASK,
    })
    expect(SECRET_MASK).toBe('********')
    expect(SECRET_MASK).toHaveLength(8)
  })
})
