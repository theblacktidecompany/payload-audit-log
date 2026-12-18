import type { Access, CollectionConfig, Config, Plugin } from 'payload'

import type { Change } from './types.js'

import { auditEventsCollection, HISTORY_VIEW_COMPONENT } from './collection.js'
import {
  afterChangeHook,
  afterDeleteHook,
  afterErrorHook,
  afterLoginHook,
  afterLogoutHook,
  afterOperationHook,
  intentHook,
  writeAuditEvent,
} from './hooks.js'
import { warnIfNoTransactions } from './transactions.js'
import { DEFAULT_SLUG } from './types.js'

type EditViews = NonNullable<
  NonNullable<NonNullable<CollectionConfig['admin']>['components']>['views']
>['edit']

export interface AuditLogPluginOptions {
  admin?: CollectionConfig['admin']
  apiKeyCollections?: string[]
  /**
   * The URL path prefix of the app's own custom API endpoints, for example
   * `'/api/custom'`. REST requests whose path starts with it are recorded with
   * context `'api'`, shown as "Custom API". Local API calls (`payload.create`
   * and so on) are always recorded with context `'system'`. Default `null`: no
   * request gets `'api'`.
   */
  apiPrefix?: null | string
  authCollections?: string[]
  collections: string[]
  describe?: (args: {
    after: Record<string, unknown>
    before: null | Record<string, unknown>
    collection: string
  }) => Change[] | undefined
  enabled?: boolean
  historyTab?: boolean
  listView?: boolean
  read: Access
  resourceKey?: (doc: Record<string, unknown>, collection: string) => null | string
  resourceTitle?: (doc: Record<string, unknown>, collection: string) => null | string
  secretFields?: string[]
  slug?: string
  versionField?: null | string
}

export function auditLogPlugin(options: AuditLogPluginOptions): Plugin {
  return (config: Config): Config => {
    if (options.enabled === false) {
      return config
    }
    const slug = options.slug ?? DEFAULT_SLUG
    const existing = config.collections ?? []
    const authCollections =
      options.authCollections ??
      existing.filter((c) => options.collections.includes(c.slug) && c.auth).map((c) => c.slug)
    const hookOptions = {
      slug,
      apiKeyCollections: options.apiKeyCollections ?? [],
      apiPrefix: options.apiPrefix ?? null,
      authCollections,
      collections: options.collections,
      describe: options.describe,
      resourceKey: options.resourceKey,
      resourceTitle: options.resourceTitle,
      secretFields: options.secretFields ?? [],
      versionField: options.versionField ?? null,
    }

    const collections = existing.map((collection): CollectionConfig => {
      const audited = options.collections.includes(collection.slug)
      const isAuth = authCollections.includes(collection.slug)
      if (!audited && !isAuth) {
        return collection
      }
      const hooks = { ...collection.hooks }
      if (audited) {
        hooks.beforeOperation = [intentHook(), ...(hooks.beforeOperation ?? [])]
        hooks.afterOperation = [...(hooks.afterOperation ?? []), afterOperationHook()]
        hooks.afterChange = [...(hooks.afterChange ?? []), afterChangeHook(hookOptions)]
        hooks.afterDelete = [...(hooks.afterDelete ?? []), afterDeleteHook(hookOptions)]
      }
      if (isAuth) {
        hooks.afterLogin = [...(hooks.afterLogin ?? []), afterLoginHook(hookOptions)]
        hooks.afterLogout = [...(hooks.afterLogout ?? []), afterLogoutHook(hookOptions)]
      }
      const next: CollectionConfig = { ...collection, hooks }
      if (audited && options.historyTab !== false) {
        const admin = collection.admin ?? {}
        next.admin = {
          ...admin,
          components: {
            ...admin.components,
            views: {
              ...admin.components?.views,
              edit: {
                ...admin.components?.views?.edit,
                auditHistory: {
                  Component: { clientProps: { auditSlug: slug }, path: HISTORY_VIEW_COMPONENT },
                  path: '/history',
                  tab: { href: '/history', label: 'History' },
                },
              } as EditViews,
            },
          },
        }
      }
      return next
    })

    return {
      ...config,
      collections: [
        ...collections,
        auditEventsCollection({
          slug,
          admin: options.admin,
          apiKeyCollections: hookOptions.apiKeyCollections,
          collections: hookOptions.collections,
          listView: options.listView,
          read: options.read,
        }),
      ],
      hooks: {
        ...config.hooks,
        afterError: [...(config.hooks?.afterError ?? []), afterErrorHook(hookOptions)],
      },
      onInit: async (payload) => {
        await config.onInit?.(payload)
        await warnIfNoTransactions(payload)
      },
    }
  }
}

export { writeAuditEvent }
export { diffFields, isSecretKey, redactSecrets, SECRET_KEYS, SECRET_MASK } from './changes.js'
export { appendOnlySQL, dropAppendOnlySQL } from './postgres.js'
export { HEADER_ALLOW_LIST } from './request.js'
export type * from './types.js'
export { DEFAULT_SLUG } from './types.js'
