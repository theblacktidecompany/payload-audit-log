import type { CollectionConfig, Config, Payload, PayloadRequest } from 'payload'

import type { CollectionLike, MutationTarget } from './graphql.js'
import type { Intent } from './intent.js'
import type { Action, Actor, AuditEntry, Change, Result } from './types.js'

import { diffFields, isSecretKey, redactSecrets, SECRET_MASK } from './changes.js'
import { classifyWrite, stateOf } from './classify.js'
import { argumentValues, failedMutationOf, mutationTargets } from './graphql.js'
import { intentOf, popIntent, pushIntent } from './intent.js'
import { normaliseRelations } from './relations.js'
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

// Mirrors Payload's getBaseAuthFields so a consumer field of the same name on a non-auth
// collection, or `sessions` when useSessions is false, is kept.
export function payloadAuthFieldNames(collection: { auth?: unknown }): Set<string> {
  const names = new Set<string>()
  const auth = collection.auth
  if (!auth) {
    return names
  }
  const config = (auth === true ? {} : auth) as {
    disableLocalStrategy?: { enableFields?: unknown } | boolean
    maxLoginAttempts?: unknown
    useAPIKey?: unknown
    useSessions?: unknown
    verify?: unknown
  }
  if (config.useAPIKey) {
    names.add('enableAPIKey')
    names.add('apiKey')
    names.add('apiKeyIndex')
    names.add('hasAPIKey')
  }
  const disableLocal = config.disableLocalStrategy
  const localEnabled =
    !disableLocal ||
    (typeof disableLocal === 'object' &&
      disableLocal !== null &&
      Boolean(disableLocal.enableFields))
  if (localEnabled) {
    names.add('hash')
    names.add('salt')
    names.add('resetPasswordToken')
    names.add('resetPasswordExpiration')
    names.add('resetPasswordRequestedAt')
    if (config.verify) {
      names.add('_verified')
      names.add('_verificationToken')
    }
    if (
      config.maxLoginAttempts === undefined ||
      (typeof config.maxLoginAttempts === 'number' && config.maxLoginAttempts > 0)
    ) {
      names.add('loginAttempts')
      names.add('lockUntil')
    }
    if (config.useSessions !== false) {
      names.add('sessions')
    }
  }
  return names
}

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

function isSecretPath(path: string, secretFields: readonly string[]): boolean {
  return path
    .split('.')
    .map((segment) => segment.replace(/\[\d+\]/g, ''))
    .some((segment) => isSecretKey(segment, secretFields))
}

function prepareDescribedChanges(changes: Change[], secretFields: string[]): Change[] {
  const out: Change[] = []
  for (const change of changes) {
    if (change.kind === 'field') {
      if (isSecretPath(change.path, secretFields)) {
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

function collectHiddenFields(fields: unknown[], hidden: Set<string>): void {
  for (const field of fields) {
    if (field === null || typeof field !== 'object') {
      continue
    }
    const candidate = field as {
      fields?: unknown
      hidden?: unknown
      name?: unknown
      tabs?: unknown
      type?: unknown
    }
    if (typeof candidate.name === 'string' && candidate.hidden === true) {
      hidden.add(candidate.name)
    }
    if (candidate.type === 'row' || candidate.type === 'collapsible') {
      if (Array.isArray(candidate.fields)) {
        collectHiddenFields(candidate.fields, hidden)
      }
    } else if (candidate.type === 'tabs') {
      if (Array.isArray(candidate.tabs)) {
        for (const tab of candidate.tabs) {
          if (tab === null || typeof tab !== 'object') {
            continue
          }
          const entry = tab as { fields?: unknown; hidden?: unknown; name?: unknown }
          if (typeof entry.name === 'string') {
            if (entry.hidden === true) {
              hidden.add(entry.name)
            }
          } else if (Array.isArray(entry.fields)) {
            collectHiddenFields(entry.fields, hidden)
          }
        }
      }
    } else if (candidate.type === 'group' && typeof candidate.name !== 'string') {
      if (Array.isArray(candidate.fields)) {
        collectHiddenFields(candidate.fields, hidden)
      }
    }
  }
}

function hiddenFieldNames(fields: undefined | unknown[]): Set<string> {
  const hidden = new Set<string>()
  collectHiddenFields(fields ?? [], hidden)
  return hidden
}

export function visiblePrevious(previousDoc: Doc, doc: Doc, fields: undefined | unknown[]): Doc {
  const hidden = hiddenFieldNames(fields)
  const out: Doc = {}
  for (const [key, value] of Object.entries(previousDoc)) {
    if (!(key in doc) || hidden.has(key)) {
      continue
    }
    out[key] = value
  }
  return out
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
          : visiblePrevious(previousDoc as Doc, after, collection.fields)
      const config = (req.payload as { config?: Config } | undefined)?.config
      const blocks = config?.blocks
      const authFields = payloadAuthFieldNames(collection)
      const stripAuth = (record: Doc | null): Doc | null => {
        if (!record) {
          return null
        }
        const out: Doc = {}
        for (const [key, value] of Object.entries(record)) {
          if (!authFields.has(key)) {
            out[key] = value
          }
        }
        return out
      }
      const previousForDiff = stripAuth(
        previous ? normaliseRelations(previous, collection.fields, blocks) : null,
      )
      const afterForDiff = stripAuth(normaliseRelations(after, collection.fields, blocks))!
      const action = classifyWrite({
        doc: after,
        hasDrafts: hasDrafts(collection),
        intent: intentOf(req, slug),
        operation,
        previous,
      })
      const described = options.describe?.({
        after: afterForDiff,
        before: previousForDiff,
        collection: slug,
      })
      const changes = described
        ? prepareDescribedChanges(described, options.secretFields)
        : diffFields(previousForDiff, afterForDiff, {
            ignore: [
              ...(options.versionField ? [options.versionField] : []),
              ...hiddenFieldNames(collection.fields),
            ],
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
function secretValues(data: unknown, secretFields: readonly string[]): string[] {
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
        walk(child, secret || isSecretKey(key, secretFields))
      }
    }
  }
  walk(data, false)
  return found
}

function redactText(text: string, values: string[]): string {
  let out = text
  for (const value of [...values].sort((a, b) => b.length - a.length)) {
    out = out.split(value).join(SECRET_MASK)
  }
  return out
}

interface ErrorEntryArgs {
  action: Action
  actor: Actor
  error: unknown
  resourceId: null | string
  secretSource: unknown
  slug: string
  status: null | number
}

async function writeErrorEntry(
  options: HookOptions,
  req: PayloadRequest,
  { slug, action, actor, error, resourceId, secretSource, status }: ErrorEntryArgs,
): Promise<void> {
  const values = secretValues(secretSource, options.secretFields)
  const rawMessage = databaseErrorMessage(error as Error)
  const rawName =
    error !== null && typeof error === 'object' ? (error as { name?: unknown }).name : undefined
  const name = typeof rawName === 'string' ? rawName : ''
  const outcome: Result = status !== null && REFUSED_STATUSES.has(status) ? 'refused' : 'failed'
  await writeAuditEvent(
    req.payload,
    {
      action,
      actor,
      changes: [],
      context: contextOf(req, { apiPrefix: options.apiPrefix }),
      error: {
        name: redactText(name, values),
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
}

export function afterErrorHook(options: HookOptions): AfterErrorHook {
  const audited = new Set([...options.authCollections, ...options.collections])
  const targetCache = new WeakMap<object, Map<string, MutationTarget>>()
  const targetsFor = (req: PayloadRequest): Map<string, MutationTarget> => {
    const config = req.payload?.config
    if (!config || typeof config !== 'object' || !Array.isArray(config.collections)) {
      return new Map()
    }
    const cached = targetCache.get(config)
    if (cached) {
      return cached
    }
    const collections = (config.collections as unknown as CollectionLike[]).filter(
      (collection) => audited.has(collection.slug) && collection.slug !== options.slug,
    )
    const targets = mutationTargets(collections)
    targetCache.set(config, targets)
    return targets
  }

  return async ({ collection, error, req, result }) => {
    try {
      if (!collection && req.payloadAPI === 'GraphQL') {
        const failed = failedMutationOf(error)
        if (!failed) {
          return
        }
        const target = targetsFor(req).get(failed.name)
        if (!target) {
          return
        }

        const body = (req.data ?? {}) as { variables?: unknown }
        const args = argumentValues(failed.args, body.variables)
        const rawData = args.data
        const data: Doc =
          rawData !== null && typeof rawData === 'object' && !Array.isArray(rawData)
            ? (rawData as Doc)
            : {}
        const source = (error as { originalError?: unknown }).originalError ?? error
        const status =
          source !== null &&
          typeof source === 'object' &&
          typeof (source as { status?: unknown }).status === 'number'
            ? (source as { status: number }).status
            : null
        const slug = target.collection
        const collectionConfig = (
          req.payload as unknown as {
            collections?: Record<string, { config?: { versions?: unknown } } | undefined>
          }
        ).collections?.[slug]?.config
        const drafts = hasDrafts(collectionConfig ?? {})
        const system = actorOf({} as PayloadRequest, { apiKeyCollections: [] })
        const actor: Actor =
          target.op === 'login'
            ? { ...system, email: str(args.email) }
            : actorOf(req, { apiKeyCollections: options.apiKeyCollections })
        const action: Action = (() => {
          switch (target.op) {
            case 'create':
              return drafts && data._status !== 'published' ? 'draft_saved' : 'created'
            case 'delete':
              return 'deleted'
            case 'duplicate':
              return 'created'
            case 'login':
              return 'login_failed'
            case 'restoreVersion':
              return 'version_restored'
            case 'update':
              return classifyWrite({
                doc: data,
                hasDrafts: drafts,
                intent: { draft: args.draft === true, restoreVersion: false, unpublish: false },
                operation: 'update',
                previous: null,
              })
          }
        })()
        const resourceId =
          (target.op === 'update' || target.op === 'delete') &&
          (typeof args.id === 'string' || typeof args.id === 'number')
            ? String(args.id)
            : null

        await writeErrorEntry(options, req, {
          slug,
          action,
          actor,
          error: source,
          resourceId,
          secretSource: args,
          status,
        })
        return
      }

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

      await writeErrorEntry(options, req, {
        slug,
        action,
        actor,
        error,
        resourceId,
        secretSource: data,
        status,
      })
    } catch (hookError) {
      req.payload.logger.error({ err: hookError, msg: 'payload-audit-log: afterError failed' })
    }
  }
}
