'use client'
import { Button } from '@payloadcms/ui'
import { useEffect, useState } from 'react'

import type { HistoryPage, StoredEntry } from './entry.js'

import { DEFAULT_SLUG } from '../types.js'
import { AuditApiError, useAuditApi } from './api.js'
import styles from './styles.module.css'
import { Timeline } from './Timeline.js'

const PAGE_SIZE = 20

interface Props {
  /** The audit collection's slug. Defaults to the plugin's default. */
  auditSlug?: string
  collection: string
  id: number | string
}

/** The timeline of one record, 20 at a time. */
export function HistoryPanel({ id, auditSlug = DEFAULT_SLUG, collection }: Props) {
  const { get } = useAuditApi()
  const [entries, setEntries] = useState<StoredEntry[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [state, setState] = useState<'error' | 'loading' | 'ready'>('loading')

  useEffect(() => {
    const controller = new AbortController()
    setState('loading')
    get<HistoryPage>(
      `/${auditSlug}/history/${encodeURIComponent(collection)}/${encodeURIComponent(String(id))}?page=${page}&limit=${PAGE_SIZE}`,
      controller.signal,
    )
      .then((body) => {
        setEntries((current) => (page === 1 ? body.docs : [...current, ...body.docs]))
        setTotal(body.totalDocs)
        setState('ready')
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return
        }
        if (error instanceof AuditApiError && error.status === 404) {
          setEntries([])
          setTotal(0)
          setState('ready')
          return
        }
        setState('error')
      })
    return () => controller.abort()
  }, [auditSlug, collection, get, id, page])

  if (state === 'error') {
    return <p role="alert">The history could not be loaded.</p>
  }
  if (state === 'loading' && entries.length === 0) {
    return <p className={styles.muted}>Loading history…</p>
  }
  if (entries.length === 0) {
    return <p>No history yet. Changes appear here from now on.</p>
  }
  return (
    <div data-audit-history>
      <Timeline entries={entries} />
      {entries.length < total && (
        <Button
          buttonStyle="secondary"
          disabled={state === 'loading'}
          onClick={() => setPage((current) => current + 1)}
          size="medium"
        >
          Load more
        </Button>
      )}
    </div>
  )
}
