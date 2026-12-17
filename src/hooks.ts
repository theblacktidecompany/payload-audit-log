import type { CollectionConfig, Config, Payload, PayloadRequest } from 'payload'

import type { Intent } from './intent.js'
import type { Action, Actor, AuditEntry, Change, Result } from './types.js'

import { diffFields, redactSecrets, SECRET_KEYS } from './changes.js'
import { classifyWrite, stateOf } from './classify.js'
import { intentOf, popIntent, pushIntent } from './intent.js'
import { actorOf, contextOf, requestInfoOf } from './request.js'
import { DEFAULT_SLUG } from './types.js'

type Doc = Record<string, unknown>
type CollectionHooks = NonNullable<CollectionConfig['hooks']>
type AfterChangeHook = NonNullable<CollectionHooks['afterChange']>[number]
type AfterDeleteHook = NonNullable<CollectionHooks['afterDelete']>[number]
type AfterLoginHook = NonNullable<CollectionHooks['afterLogin']>[number]
type AfterLogoutHook = NonNullable<CollectionHooks['afterLogout']>[number]
type AfterOperationHook = NonNullable<CollectionHooks['afterOperation']>[number]
type BeforeOperationHook = NonNullable<CollectionHooks['beforeOperation']>[number]
type AfterErrorHook = NonNullable<NonNullable<Config['hooks']>['afterError']>[number]

export interface HookOptions {
  apiKeyCollections: string[]
  apiPrefix: null | string
  authCollections: string[]
  collections: string[]
  describe?: (args: { after: Doc; before: Doc | null; collection: string }) => Change[] | undefined
  resourceKey?: (doc: Doc, collection: string) => null | string
  resourceTitle?: (doc: Doc, collection: string) => null | string
  secretFields: string[]
  slug: string
  versionField: null | string
}

const MAX_ERROR_MESSAGE_CHARS = 1000
const GENERIC_DATABASE_ERROR = 'Database query failed.'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const REFUSED_STATUSES = new Set([400, 401, 403, 423])
const AUTH_OPERATION_SEGMENTS = new Set([
  'first-register',
  'forgot-password',
  'login',
  'logout',
  'me',
  'refresh-token',
  'reset-password',
  'unlock',
  'verify',
])
const SKIPPED_AUTH_OPERATIONS = new Set([
  'first-register',
  'forgot-password',
  'logout',
  'refresh-token',
  'reset-password',
  'unlock',
])

export async function writeAuditEvent(
  payload: Payload,
  entry: AuditEntry,
  options: { req?: PayloadRequest; slug?: string } = {},
): Promise<void> {
  try {
    await payload.create({
      collection: options.slug ?? DEFAULT_SLUG,
      data: {
        ...entry,
        actorEmail: entry.actor.email,
        actorType: entry.actor.type,
        requestId: entry.request.id,
      } as never,
      depth: 0,
      overrideAccess: true,
      ...(options.req ? { req: options.req } : {}),
    })
  } catch (error) {
    payload.logger.error({ err: error, msg: 'payload-audit-log: could not write an audit entry' })
  }
}

const str = (value: unknown): null | string => (typeof value === 'string' && value ? value : null)

function labelsOf(collection: { fields?: unknown[] }): Record<string, string> {
  const labels: Record<string, string> = {}
  for (const field of collection.fields ?? []) {
    const { name, label } = field as { label?: unknown; name?: unknown }
    if (typeof name === 'string' && typeof label === 'string') {
      labels[name] = label
    }
  }
  return labels
}

function titleOf(doc: Doc, collection: string, options: HookOptions): null | string {
  if (options.resourceTitle) {
    return options.resourceTitle(doc, collection)
  }
  return str(doc.title) ?? str(doc.name) ?? str(doc.email) ?? str(doc.filename)
}

function hasDrafts(collection: { versions?: unknown }): boolean {
  const versions = collection.versions as { drafts?: unknown } | false | undefined
  return Boolean(versions && versions.drafts)
}

function isSecretPath(path: string, secrets: Set<string>): boolean {
  return path
    .split('.')
    .map((segment) => segment.replace(/\[\d+\]/g, ''))
    .some((segment) => secrets.has(segment))
}

function prepareDescribedChanges(changes: Change[], secretFields: string[]): Change[] {
  const secrets = new Set<string>([...SECRET_KEYS, ...secretFields])
  const out: Change[] = []
  for (const change of changes) {
    if (change.kind === 'field') {
      if (isSecretPath(change.path, secrets)) {
        continue
      }
      out.push({
        ...change,
        after: redactSecrets(change.after, secretFields),
        before: redactSecrets(change.before, secretFields),
      })
    } else if (change.kind === 'block') {
      const next = { ...change }
      if ('after' in change) {
        next.after = redactSecrets(change.after, secretFields)
      }
      if ('before' in change) {
        next.before = redactSecrets(change.before, secretFields)
      }
      out.push(next)
    } else {
      out.push(change)
    }
  }
  return out
}

function databaseErrorMessage(error: Error): string {
  const candidate = error as unknown as {
    cause?: unknown
    message?: unknown
    params?: unknown
    query?: unknown
  }
  const message = typeof candidate.message === 'string' ? candidate.message : ''
  const isQueryError =
    'query' in candidate || 'params' in candidate || message.startsWith('Failed query:')
  if (!isQueryError) {
    return message
  }
  const cause = candidate.cause
  if (cause !== null && typeof cause === 'object') {
    const causeMessage = (cause as { message?: unknown }).message
    if (typeof causeMessage === 'string' && causeMessage) {
      return causeMessage
    }
  }
  return GENERIC_DATABASE_ERROR
}

function pathSegmentsOf(req: PayloadRequest, pathname: string): string[] {
  const configured = req.payload?.config?.routes?.api ?? '/api'
  const withSlash = configured.startsWith('/') ? configured : `/${configured}`
  const prefix = withSlash.replace(/\/+$/, '')
  let relative = pathname
  if (prefix && (pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    relative = pathname.slice(prefix.length)
  }
  return relative.split('/').filter(Boolean)
}

export function intentHook(): BeforeOperationHook {
  return ({ args, collection, operation, req }) => {
    try {
      const flags = args as unknown as { draft?: unknown; unpublishAllLocales?: unknown }
      const intent: Intent = {
        draft: flags.draft === true,
        restoreVersion: operation === 'restoreVersion',
        unpublish: flags.unpublishAllLocales === true,
      }
      pushIntent(req, { collection: collection.slug, intent, operation })
    } catch {
      // stamping is best effort
    }
    return args as never
  }
}

export function afterOperationHook(): AfterOperationHook {
  return ({ collection, req, result }) => {
    try {
      popIntent(req, collection.slug)
    } catch {
      // popping is best effort
    }
    return result
  }
}

export function afterChangeHook(options: HookOptions): AfterChangeHook {
  return async ({ collection, doc, operation, previousDoc, req }) => {
    const slug = collection.slug
    if (slug === options.slug || req.context?.auditSkip === true) {
      return doc
    }
    try {
      const after = doc as Doc
      const previous =
        operation === 'create' || !previousDoc || Object.keys(previousDoc as Doc).length === 0
          ? null
          : (previousDoc as Doc)
      const action = classifyWrite({
        doc: after,
        hasDrafts: hasDrafts(collection),
        intent: intentOf(req, slug),
        operation,
        previous,
      })
      const described = options.describe?.({ after, before: previous, collection: slug })
      const changes = described
        ? prepareDescribedChanges(described, options.secretFields)
        : diffFields(previous, after, {
            ignore: options.versionField ? [options.versionField] : [],
            labels: labelsOf(collection),
            secrets: options.secretFields,
          })
      await writeAuditEvent(
        req.payload,
        {
          action,
          actor: actorOf(req, { apiKeyCollections: options.apiKeyCollections }),
          changes,
          context: contextOf(req, { apiPrefix: options.apiPrefix }),
          error: null,
          request: requestInfoOf(req, null),
          resourceId: String(after.id),
          resourceKey: options.resourceKey?.(after, slug) ?? null,
          resourceTitle: titleOf(after, slug, options),
          resourceType: slug,
          result: 'success',
          state: {
            after: stateOf(after, options.versionField),
            before: stateOf(previous, options.versionField),
          },
        },
        { slug: options.slug, req },
      )
    } catch (error) {
      req.payload.logger.error({ err: error, msg: 'payload-audit-log: afterChange failed' })
    }
    return doc
  }
}

export function afterDeleteHook(options: HookOptions): AfterDeleteHook {
  return async ({ collection, doc, req }) => {
    const slug = collection.slug
    if (slug === options.slug || req.context?.auditSkip === true) {
      return doc
    }
    try {
      const before = doc as Doc
      await writeAuditEvent(
        req.payload,
        {
          action: 'deleted',
          actor: actorOf(req, { apiKeyCollections: options.apiKeyCollections }),
          changes: [],
          context: contextOf(req, { apiPrefix: options.apiPrefix }),
          error: null,
          request: requestInfoOf(req, null),
          resourceId: String(before.id),
          resourceKey: options.resourceKey?.(before, slug) ?? null,
          resourceTitle: titleOf(before, slug, options),
          resourceType: slug,
          result: 'success',
          state: { after: null, before: stateOf(before, options.versionField) },
        },
        { slug: options.slug, req },
      )
    } catch (error) {
      req.payload.logger.error({ err: error, msg: 'payload-audit-log: afterDelete failed' })
    }
    return doc
  }
}

function authEntry(
  options: HookOptions,
  req: PayloadRequest,
  slug: string,
  action: 'login' | 'logout',
  user: Doc | null | undefined,
): AuditEntry {
  const subject = user ?? (req.user as Doc | null | undefined) ?? null
  const actor = actorOf(
    { user: subject ? { collection: slug, ...subject } : null } as unknown as PayloadRequest,
    {
      apiKeyCollections: options.apiKeyCollections,
    },
  )
  return {
    action,
    actor,
    changes: [],
    context: contextOf(req, { apiPrefix: options.apiPrefix }),
    error: null,
    request: requestInfoOf(req, null),
    resourceId:
      typeof subject?.id === 'string' || typeof subject?.id === 'number'
        ? String(subject.id)
        : null,
    resourceKey: null,
    resourceTitle: subject ? str(subject.email) : null,
    resourceType: slug,
    result: 'success',
    state: { after: null, before: null },
  }
}

export function afterLoginHook(options: HookOptions): AfterLoginHook {
  return async ({ collection, req, user }) => {
    try {
      await writeAuditEvent(
        req.payload,
        authEntry(options, req, collection.slug, 'login', user as Doc),
        {
          slug: options.slug,
          req,
        },
      )
    } catch (error) {
      req.payload.logger.error({ err: error, msg: 'payload-audit-log: afterLogin failed' })
    }
    return user
  }
}

export function afterLogoutHook(options: HookOptions): AfterLogoutHook {
  return async ({ collection, req }) => {
    try {
      await writeAuditEvent(req.payload, authEntry(options, req, collection.slug, 'logout', null), {
        slug: options.slug,
        req,
      })
    } catch (error) {
      req.payload.logger.error({ err: error, msg: 'payload-audit-log: afterLogout failed' })
    }
  }
}

/** Every non-empty string found under a secret key, at any depth. */
function secretValues(data: unknown, secrets: Set<string>): string[] {
  const found: string[] = []
  const walk = (node: unknown, secret: boolean): void => {
    if (typeof node === 'string') {
      if (secret && node) {
        found.push(node)
      }
    } else if (Array.isArray(node)) {
      node.forEach((child) => walk(child, secret))
    } else if (node !== null && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) {
        walk(child, secret || secrets.has(key))
      }
    }
  }
  walk(data, false)
  return found
}

function redactText(text: string, values: string[]): string {
  let out = text
  for (const value of [...values].sort((a, b) => b.length - a.length)) {
    out = out.split(value).join('[redacted]')
  }
  return out
}

export function afterErrorHook(options: HookOptions): AfterErrorHook {
  const audited = new Set([...options.authCollections, ...options.collections])
  const secrets = new Set([...options.secretFields, ...SECRET_KEYS])
  return async ({ collection, error, req, result }) => {
    try {
      const method = req.method?.toUpperCase()
      const slug = collection?.slug
      if (
        !method ||
        SAFE_METHODS.has(method) ||
        !slug ||
        !audited.has(slug) ||
        slug === options.slug
      ) {
        return
      }
      const status =
        typeof (error as { status?: unknown }).status === 'number'
          ? (error as unknown as { status: number }).status
          : typeof (result as { status?: unknown } | undefined)?.status === 'number'
            ? (result as unknown as { status: number }).status
            : null
      const outcome: Result = status !== null && REFUSED_STATUSES.has(status) ? 'refused' : 'failed'

      const data = (req.data ?? {}) as Doc
      let pathname = ''
      try {
        pathname = req.url ? new URL(req.url).pathname : ''
      } catch {
        pathname = ''
      }
      const segments = pathSegmentsOf(req, pathname)
      const at = segments.indexOf(slug)
      const next = at >= 0 ? (segments[at + 1] ?? null) : null
      if (
        options.authCollections.includes(slug) &&
        next !== null &&
        SKIPPED_AUTH_OPERATIONS.has(next)
      ) {
        return
      }
      const isAuthOp = next !== null && AUTH_OPERATION_SEGMENTS.has(next)
      const resourceId = next !== null && !isAuthOp ? decodeURIComponent(next) : null

      let action: Action
      let actor: Actor
      const system = actorOf({} as PayloadRequest, { apiKeyCollections: [] })
      if (options.authCollections.includes(slug) && next === 'login') {
        action = 'login_failed'
        actor = { ...system, email: str(data.email) }
      } else {
        actor = actorOf(req, { apiKeyCollections: options.apiKeyCollections })
        if (method === 'DELETE') {
          action = 'deleted'
        } else if (method === 'POST' && next === null) {
          action = hasDrafts(collection) && data._status !== 'published' ? 'draft_saved' : 'created'
        } else {
          action = classifyWrite({
            doc: data,
            hasDrafts: hasDrafts(collection),
            intent: intentOf(req, slug),
            operation: 'update',
            previous: null,
          })
        }
      }

      const values = secretValues(data, secrets)
      const rawMessage = databaseErrorMessage(error)
      await writeAuditEvent(
        req.payload,
        {
          action,
          actor,
          changes: [],
          context: contextOf(req, { apiPrefix: options.apiPrefix }),
          error: {
            name: redactText(error.name, values),
            message: redactText(rawMessage, values).slice(0, MAX_ERROR_MESSAGE_CHARS),
            status,
          },
          request: requestInfoOf(req, status),
          resourceId,
          resourceKey: null,
          resourceTitle: null,
          resourceType: slug,
          result: outcome,
          state: { after: null, before: null },
        },
        { slug: options.slug },
      )
    } catch (hookError) {
      req.payload.logger.error({ err: hookError, msg: 'payload-audit-log: afterError failed' })
    }
  }
}
