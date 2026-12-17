import type { Change } from './types.js'

export const SECRET_KEYS: readonly string[] = [
  'password',
  'hash',
  'salt',
  'resetPasswordToken',
  'resetPasswordExpiration',
  '_verificationToken',
  'apiKey',
  'apiKeyIndex',
  'enableAPIKey',
  'sessions',
  'loginAttempts',
  'lockUntil',
]

export const MAX_VALUE_CHARS = 10_000

const BOOKKEEPING_KEYS: readonly string[] = [
  'id',
  'createdAt',
  'updatedAt',
  '_status',
  'versionNumber',
  'deletedAt',
]

export interface DiffOptions {
  ignore?: readonly string[]
  labels?: Record<string, string>
  secrets?: readonly string[]
}

/** Deep copy of `value` with secret keys removed at any depth. Never mutates the input. */
export function redactSecrets(value: unknown, secrets: readonly string[] = SECRET_KEYS): unknown {
  const blocked = new Set<string>([...SECRET_KEYS, ...secrets])
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(walk)
    }
    if (node !== null && typeof node === 'object') {
      if (node instanceof Date) {
        return new Date(node.getTime())
      }
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(node)) {
        if (!blocked.has(key)) {
          out[key] = walk(child)
        }
      }
      return out
    }
    return node
  }
  return walk(value)
}

/** Cut values whose JSON form is longer than MAX_VALUE_CHARS. */
export function clip(value: unknown): { truncated: boolean; value: unknown } {
  const json = JSON.stringify(value)
  if (typeof json === 'string' && json.length > MAX_VALUE_CHARS) {
    return { truncated: true, value: json.slice(0, MAX_VALUE_CHARS) }
  }
  return { truncated: false, value }
}

const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 0)

const fingerprint = (value: unknown, secrets: readonly string[]): string | undefined =>
  JSON.stringify(redactSecrets(value === undefined ? null : value, secrets))

export function diffFields(
  before: null | Record<string, unknown>,
  after: Record<string, unknown>,
  options: DiffOptions = {},
): Change[] {
  const labels = options.labels ?? {}
  const skip = new Set<string>([...(options.ignore ?? []), ...BOOKKEEPING_KEYS])
  const secrets = [...SECRET_KEYS, ...(options.secrets ?? [])]
  const secretSet = new Set(secrets)

  const keys = [...Object.keys(after)]
  if (before) {
    for (const key of Object.keys(before)) {
      if (!keys.includes(key)) {
        keys.push(key)
      }
    }
  }

  const changes: Change[] = []
  for (const key of keys) {
    if (skip.has(key)) {
      continue
    }
    const label = labels[key] ?? key
    const prior = before ? before[key] : undefined
    const next = after[key]

    if (secretSet.has(key)) {
      const changed = before ? fingerprint(prior, []) !== fingerprint(next, []) : !isEmpty(next)
      if (changed) {
        changes.push({ kind: 'secret', label, path: key })
      }
      continue
    }

    if (before === null) {
      if (isEmpty(next)) {
        continue
      }
    } else if (fingerprint(prior, secrets) === fingerprint(next, secrets)) {
      continue
    }

    const a = clip(redactSecrets(prior === undefined ? null : prior, secrets))
    const b = clip(redactSecrets(next === undefined ? null : next, secrets))
    const change: Change = {
      after: b.value,
      before: a.value,
      kind: 'field',
      label,
      path: key,
    }
    if (a.truncated || b.truncated) {
      change.truncated = true
    }
    changes.push(change)
  }
  return changes
}
