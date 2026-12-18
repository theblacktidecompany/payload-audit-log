import type { Action, StateAt } from './types.js'

export interface WriteFacts {
  doc: Record<string, unknown>
  hasDrafts: boolean
  intent: { draft: boolean; restoreVersion: boolean; unpublish: boolean }
  operation: 'create' | 'update'
  previous: null | Record<string, unknown>
}

const isEmpty = (value: unknown): boolean => value === null || value === undefined || value === ''

export function classifyWrite(facts: WriteFacts): Action {
  const { doc, hasDrafts, intent, operation, previous } = facts

  if (intent.restoreVersion) {
    return 'version_restored'
  }

  if (operation === 'create') {
    return hasDrafts && doc._status === 'draft' ? 'draft_saved' : 'created'
  }

  const wasTrashed = !isEmpty(previous?.deletedAt)
  const isTrashed = !isEmpty(doc.deletedAt)
  if (!wasTrashed && isTrashed) {
    return 'trashed'
  }
  if (wasTrashed && !isTrashed) {
    return 'restored_from_trash'
  }

  if (intent.unpublish) {
    return 'unpublished'
  }
  if (hasDrafts && doc._status === 'published' && !intent.draft) {
    return 'published'
  }
  if (hasDrafts) {
    return 'draft_saved'
  }
  return 'updated'
}

export function stateOf(
  doc: null | Record<string, unknown>,
  versionField: null | string = null,
): null | StateAt {
  if (!doc) {
    return null
  }
  const version = versionField ? doc[versionField] : null
  return {
    status: typeof doc._status === 'string' ? doc._status : null,
    versionNumber: typeof version === 'number' ? version : null,
  }
}
