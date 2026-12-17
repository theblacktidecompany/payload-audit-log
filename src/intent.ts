import type { PayloadRequest } from 'payload'

import type { WriteFacts } from './classify.js'

export type Intent = WriteFacts['intent']

export interface AuditIntentEntry {
  collection: string
  intent: Intent
  operation: string
}

export const NO_INTENT: Intent = { draft: false, restoreVersion: false, unpublish: false }

const stackOf = (req: PayloadRequest, create: boolean): AuditIntentEntry[] => {
  if (!req.context) {
    if (!create) {
      return []
    }
    req.context = {}
  }
  const existing = req.context.auditIntentStack
  if (Array.isArray(existing)) {
    return existing as AuditIntentEntry[]
  }
  if (!create) {
    return []
  }
  const stack: AuditIntentEntry[] = []
  req.context.auditIntentStack = stack
  return stack
}

export function pushIntent(req: PayloadRequest, entry: AuditIntentEntry): void {
  stackOf(req, true).push(entry)
}

export function popIntent(req: PayloadRequest, collection: string): void {
  const stack = stackOf(req, false)
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index]?.collection === collection) {
      stack.splice(index, 1)
      return
    }
  }
}

export function intentOf(req: PayloadRequest, collection: string): Intent {
  const stack = stackOf(req, false)
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index]?.collection === collection) {
      return stack[index]?.intent ?? NO_INTENT
    }
  }
  return NO_INTENT
}
