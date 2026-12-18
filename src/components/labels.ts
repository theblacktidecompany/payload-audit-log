import type { Action, ActorType, Context, Result } from '../types.js'
import type { FilterField } from './filters.js'

export const ACTION_LABELS: Record<Action, string> = {
  created: 'Created',
  deleted: 'Deleted',
  draft_saved: 'Draft saved',
  login: 'Signed in',
  login_failed: 'Sign-in failed',
  logout: 'Signed out',
  promoted: 'Promoted',
  published: 'Published',
  restored_from_trash: 'Restored from trash',
  trashed: 'Moved to trash',
  unpublished: 'Unpublished',
  updated: 'Updated',
  version_restored: 'Version restored',
}

export const RESULT_LABELS: Record<Result, string> = {
  failed: 'Failed',
  refused: 'Refused',
  success: 'Success',
}

export const ACTOR_TYPE_LABELS: Record<ActorType, string> = {
  api_key: 'API key',
  system: 'System',
  user: 'User',
}

export const CONTEXT_LABELS: Record<Context, string> = {
  admin: 'Admin panel',
  api: 'Custom API',
  graphql: 'GraphQL',
  rest: 'REST API',
  system: 'System',
}

export const FIELD_LABELS: Record<FilterField, string> = {
  action: 'Action',
  actorEmail: 'Actor email',
  actorType: 'Actor type',
  context: 'Context',
  resourceKey: 'Record key',
  resourceType: 'Record type',
  result: 'Result',
}

/** The fixed choices for a filter field, or undefined when it takes free text. */
export const FIELD_OPTIONS: Partial<Record<FilterField, Record<string, string>>> = {
  action: ACTION_LABELS,
  actorType: ACTOR_TYPE_LABELS,
  context: CONTEXT_LABELS,
  result: RESULT_LABELS,
}

const lookup = (map: Record<string, string>, value: null | string | undefined): string =>
  value ? (map[value] ?? value) : ''

export const actionLabel = (value: null | string | undefined): string =>
  lookup(ACTION_LABELS, value)
export const resultLabel = (value: null | string | undefined): string =>
  lookup(RESULT_LABELS, value)
export const contextLabel = (value: null | string | undefined): string =>
  lookup(CONTEXT_LABELS, value)
export const actorTypeLabel = (value: null | string | undefined): string =>
  lookup(ACTOR_TYPE_LABELS, value)

/** A field key as sentence-case words: `imageAlt` becomes "Image alt", `url2` "Url 2". */
export function fieldLabel(key: string): string {
  const words = key
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  const text = words.join(' ')
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}
