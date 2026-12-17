import { describe, expect, test } from 'vitest'

import type { ListQuery } from './filters.js'

import {
  fromDateInput,
  fromSearchParams,
  stringifyQuery,
  toDateInput,
  toSearchParams,
  toWhere,
} from './filters.js'

const now = new Date('2026-12-17T12:00:00.000Z')

const base: ListQuery = {
  filters: [],
  from: '2026-12-01T00:00:00.000Z',
  page: 1,
  to: '2026-12-10T23:59:59.999Z',
}

describe('toWhere', () => {
  test('maps is to equals and is_not to not_equals', () => {
    const where = toWhere({
      ...base,
      filters: [
        { field: 'action', op: 'is', value: 'published' },
        { field: 'result', op: 'is_not', value: 'success' },
      ],
    })
    expect(where.and).toContainEqual({ action: { equals: 'published' } })
    expect(where.and).toContainEqual({ result: { not_equals: 'success' } })
  })

  test('turns the date range into createdAt bounds', () => {
    const where = toWhere(base)
    expect(where.and).toContainEqual({ createdAt: { greater_than_equal: base.from } })
    expect(where.and).toContainEqual({ createdAt: { less_than_equal: base.to } })
  })

  test('leaves out an empty bound', () => {
    const where = toWhere({ ...base, from: '', to: '' })
    expect(where.and).toEqual([])
  })
})

describe('search params', () => {
  test('round-trip', () => {
    const query: ListQuery = {
      ...base,
      filters: [
        { field: 'action', op: 'is', value: 'published' },
        { field: 'resourceKey', op: 'is_not', value: 'a:b|c d' },
      ],
      page: 3,
    }
    const params = new URLSearchParams(toSearchParams(query).toString())
    expect(fromSearchParams(params, now)).toEqual(query)
  })

  test('round-trips empty bounds', () => {
    const query: ListQuery = { ...base, from: '', to: '' }
    const params = toSearchParams(query)
    expect(params.has('from')).toBe(true)
    expect(fromSearchParams(new URLSearchParams(params.toString()), now)).toEqual(query)
  })

  test('the default range is the last 7 days, open-ended', () => {
    const query = fromSearchParams(new URLSearchParams(), now)
    expect(query.to).toBe('')
    expect(query.from).toBe('2026-12-10T12:00:00.000Z')
    expect(query.filters).toEqual([])
    expect(query.page).toBe(1)
  })

  test('ignores filters it does not know and bad pages', () => {
    const params = new URLSearchParams('f=nope:is:x&f=action:maybe:x&f=action:is:login&page=zero')
    const query = fromSearchParams(params, now)
    expect(query.filters).toEqual([{ field: 'action', op: 'is', value: 'login' }])
    expect(query.page).toBe(1)
  })
})

describe('stringifyQuery', () => {
  test('writes nested objects and arrays with bracket keys', () => {
    const text = stringifyQuery({ limit: 20, where: { and: [{ action: { equals: 'a b' } }] } })
    expect(decodeURIComponent(text)).toBe('limit=20&where[and][0][action][equals]=a b')
  })

  test('skips undefined values', () => {
    expect(stringifyQuery({ a: undefined, b: 1 })).toBe('b=1')
  })
})

describe('date inputs', () => {
  test('a day string becomes the local start or end of that day', () => {
    const start = new Date(fromDateInput('2026-12-05', 'start'))
    const end = new Date(fromDateInput('2026-12-05', 'end'))
    expect([start.getFullYear(), start.getMonth(), start.getDate(), start.getHours()]).toEqual([
      2026, 11, 5, 0,
    ])
    expect([end.getDate(), end.getHours(), end.getMinutes()]).toEqual([5, 23, 59])
  })

  test('toDateInput reverses it', () => {
    expect(toDateInput(fromDateInput('2026-12-05', 'start'))).toBe('2026-12-05')
    expect(toDateInput('')).toBe('')
  })
})
