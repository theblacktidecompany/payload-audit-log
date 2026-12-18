import type { AuditEntry } from '../types.js'

/** An audit entry as the REST API returns it. */
export type StoredEntry = {
  actorEmail?: null | string
  actorType?: string
  createdAt: string
  id: number | string
  requestId?: null | string
} & {
  request?: AuditEntry['request']
} & Omit<AuditEntry, 'request'>

export interface HistoryPage {
  docs: StoredEntry[]
  limit: number
  page: number
  totalDocs: number
}

const zone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Local time with the zone, for example "17 Dec 2026, 14:03:09 GMT+1". */
export function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  return date.toLocaleString(undefined, {
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    month: 'short',
    second: '2-digit',
    timeZoneName: 'short',
    year: 'numeric',
  })
}

export const zoneName = zone

/** Who did it, in words. */
export function actorName(entry: StoredEntry): string {
  const actor = entry.actor
  if (actor?.type === 'system' || entry.actorType === 'system') {
    return 'System'
  }
  if (actor?.type === 'api_key') {
    return actor.keyName ?? 'API key'
  }
  return actor?.name || actor?.email || entry.actorEmail || 'Unknown'
}

/** The record an entry is about, in words. */
export function recordName(entry: StoredEntry): string {
  const title = entry.resourceTitle || entry.resourceKey || entry.resourceId
  return [entry.resourceType, title].filter(Boolean).join(' · ')
}

/** A value for people: text as is, everything else as JSON. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return 'empty'
  }
  return typeof value === 'string' ? value : JSON.stringify(value)
}
