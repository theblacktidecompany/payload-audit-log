export const DEFAULT_SLUG = 'audit-events'

export type Action =
  | 'created'
  | 'deleted'
  | 'draft_saved'
  | 'login'
  | 'login_failed'
  | 'logout'
  | 'promoted'
  | 'published'
  | 'restored_from_trash'
  | 'trashed'
  | 'unpublished'
  | 'updated'
  | 'version_restored'

export type Result = 'failed' | 'refused' | 'success'

export type ActorType = 'api_key' | 'system' | 'user'

export type Context = 'admin' | 'api' | 'graphql' | 'rest' | 'system'

export interface Actor {
  collection: null | string
  email: null | string
  id: null | string
  keyName: null | string
  name: null | string
  roles: string[]
  type: ActorType
}

export interface StateAt {
  status: null | string
  versionNumber: null | number
}

export interface RequestInfo {
  headers: Record<string, string>
  id: string
  ip: null | string
  location: { city: null | string; country: null | string }
  method: null | string
  path: null | string
  status: null | number
  userAgent: null | string
}

export interface BlockRef {
  key: string
  label: string
  number: string
}

export type Change =
  | {
      after: unknown
      before: unknown
      kind: 'field'
      label: string
      path: string
      truncated?: true
    }
  | {
      after?: unknown
      before?: unknown
      blockId: string
      blockType: string
      box: BlockRef
      from?: number
      fromBox?: BlockRef
      fromGroup?: { index: number; name: string } | null
      group: { index: number; name: string } | null
      kind: 'block'
      op: 'added' | 'edited' | 'moved' | 'removed'
      to?: number
      truncated?: true
    }
  | { kind: 'secret'; label: string; path: string }

export interface AuditEntry {
  action: Action
  actor: Actor
  changes: Change[]
  context: Context
  error: { message: string; name: string; status: null | number } | null
  request: RequestInfo
  resourceId: null | string
  resourceKey: null | string
  resourceTitle: null | string
  resourceType: null | string
  result: Result
  state: { after: null | StateAt; before: null | StateAt }
}
