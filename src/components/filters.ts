export type FilterField =
  'action' | 'actorEmail' | 'actorType' | 'context' | 'resourceKey' | 'resourceType' | 'result'

export interface Filter {
  field: FilterField
  op: 'is' | 'is_not'
  value: string
}

export interface ListQuery {
  filters: Filter[]
  /** ISO time, or '' for no lower bound. */
  from: string
  page: number
  /** ISO time, or '' for no upper bound. */
  to: string
}

export const FILTER_FIELDS: FilterField[] = [
  'action',
  'result',
  'actorEmail',
  'actorType',
  'context',
  'resourceType',
  'resourceKey',
]

const DAY = 24 * 60 * 60 * 1000
const DEFAULT_DAYS = 7

const OPERATORS = { is: 'equals', is_not: 'not_equals' } as const

export function toWhere(query: ListQuery): { and: Record<string, unknown>[] } {
  const and: Record<string, unknown>[] = []
  if (query.from) {
    and.push({ createdAt: { greater_than_equal: query.from } })
  }
  if (query.to) {
    and.push({ createdAt: { less_than_equal: query.to } })
  }
  for (const filter of query.filters) {
    and.push({ [filter.field]: { [OPERATORS[filter.op]]: filter.value } })
  }
  return { and }
}

export function toSearchParams(query: ListQuery): URLSearchParams {
  const params = new URLSearchParams()
  if (query.from) {
    params.set('from', query.from)
  }
  if (query.to) {
    params.set('to', query.to)
  }
  for (const filter of query.filters) {
    params.append('f', `${filter.field}:${filter.op}:${filter.value}`)
  }
  if (query.page > 1) {
    params.set('page', String(query.page))
  }
  return params
}

const parseFilter = (raw: string): Filter | undefined => {
  const first = raw.indexOf(':')
  const second = raw.indexOf(':', first + 1)
  if (first < 0 || second < 0) {
    return undefined
  }
  const field = raw.slice(0, first)
  const op = raw.slice(first + 1, second)
  if (!(FILTER_FIELDS as string[]).includes(field) || (op !== 'is' && op !== 'is_not')) {
    return undefined
  }
  return { field: field as FilterField, op, value: raw.slice(second + 1) }
}

/** Reads a query from the URL. With no range given it is the last 7 days up to `now`. */
export function fromSearchParams(params: URLSearchParams, now: Date): ListQuery {
  const to = params.get('to') ?? now.toISOString()
  const from = params.get('from') ?? new Date(now.getTime() - DEFAULT_DAYS * DAY).toISOString()
  const page = Number.parseInt(params.get('page') ?? '', 10)
  const filters = params
    .getAll('f')
    .map(parseFilter)
    .filter((filter): filter is Filter => filter !== undefined)
  return { filters, from, page: Number.isSafeInteger(page) && page >= 1 ? page : 1, to }
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** An ISO time as the local `YYYY-MM-DD` a date input shows. */
export function toDateInput(iso: string): string {
  const date = new Date(iso)
  if (!iso || Number.isNaN(date.getTime())) {
    return ''
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** A date input value as the ISO time of the start or end of that local day. */
export function fromDateInput(value: string, edge: 'end' | 'start'): string {
  const [year, month, day] = value.split('-').map(Number)
  if (!year || !month || !day) {
    return ''
  }
  const date =
    edge === 'start'
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999)
  return date.toISOString()
}

const encodeValue = (value: unknown): string => encodeURIComponent(String(value))

const flatten = (value: unknown, key: string, out: string[]): void => {
  if (value === undefined || value === null) {
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => flatten(item, `${key}[${index}]`, out))
  } else if (typeof value === 'object') {
    for (const [name, item] of Object.entries(value)) {
      flatten(item, `${key}[${encodeURIComponent(name)}]`, out)
    }
  } else {
    out.push(`${key}=${encodeValue(value)}`)
  }
}

/**
 * A tiny bracket-style query string writer, the shape Payload's REST API reads. It stands in for
 * `qs-esm`, which the package does not depend on.
 */
export function stringifyQuery(query: Record<string, unknown>): string {
  const out: string[] = []
  for (const [name, value] of Object.entries(query)) {
    flatten(value, encodeURIComponent(name), out)
  }
  return out.join('&')
}
