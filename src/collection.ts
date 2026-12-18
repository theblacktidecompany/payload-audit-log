import type { Access, CollectionConfig, Field } from 'payload'

import type { Action, Context, Result } from './types.js'

import { auditEndpoints } from './endpoints.js'
import { DEFAULT_SLUG } from './types.js'

export const LIST_VIEW_COMPONENT = '@theblacktidecompany/payload-audit-log/client#AuditLogList'
export const HISTORY_VIEW_COMPONENT = '@theblacktidecompany/payload-audit-log/client#RecordHistory'

export interface AuditCollectionOptions {
  admin?: CollectionConfig['admin']
  apiKeyCollections?: string[]
  collections?: string[]
  listView?: boolean
  read: Access
  slug?: string
}

const ACTIONS: Action[] = [
  'created',
  'draft_saved',
  'published',
  'unpublished',
  'updated',
  'version_restored',
  'trashed',
  'restored_from_trash',
  'deleted',
  'promoted',
  'login',
  'login_failed',
  'logout',
]
const RESULTS: Result[] = ['success', 'refused', 'failed']
const ACTOR_TYPES = ['user', 'api_key', 'system']
const CONTEXTS: Context[] = ['admin', 'rest', 'graphql', 'api', 'system']

const select = (name: string, values: string[]): Field => ({
  name,
  type: 'select',
  index: true,
  options: values.map((value) => ({ label: value, value })),
  required: true,
})

const text = (name: string, index = true): Field => ({ name, type: 'text', index })

export function auditEventsCollection(options: AuditCollectionOptions): CollectionConfig {
  const admin: NonNullable<CollectionConfig['admin']> = {
    description:
      "Every change, refused action and sign-in, with who, how and what changed. Entries can't be changed.",
    useAsTitle: 'resourceTitle',
    ...options.admin,
  }
  if (options.listView !== false) {
    admin.components = {
      ...admin.components,
      views: {
        ...admin.components?.views,
        list: { ...admin.components?.views?.list, Component: LIST_VIEW_COMPONENT },
      },
    }
  }
  const slug = options.slug ?? DEFAULT_SLUG
  return {
    slug,
    access: {
      create: () => false,
      delete: () => false,
      read: options.read,
      update: () => false,
    },
    admin,
    defaultSort: '-createdAt',
    endpoints: auditEndpoints({
      slug,
      apiKeyCollections: options.apiKeyCollections ?? [],
      collections: options.collections ?? [],
      read: options.read,
    }),
    fields: [
      select('action', ACTIONS),
      select('result', RESULTS),
      select('actorType', ACTOR_TYPES),
      text('actorEmail'),
      select('context', CONTEXTS),
      text('resourceType'),
      text('resourceId'),
      text('resourceKey'),
      text('requestId'),
      text('resourceTitle', false),
      { name: 'actor', type: 'json' },
      { name: 'state', type: 'json' },
      { name: 'changes', type: 'json' },
      { name: 'request', type: 'json' },
      { name: 'error', type: 'json' },
    ],
    timestamps: true,
  }
}
