'use client'
import type { ListViewClientProps } from 'payload'

import { Button, Gutter, useDrawerSlug, useModal } from '@payloadcms/ui'
import { useCallback, useEffect, useMemo, useState } from 'react'

import type { StoredEntry } from './entry.js'
import type { FilterField, ListQuery } from './filters.js'

import { useAuditApi } from './api.js'
import { AuditDetails } from './AuditDetails.js'
import { actorName, formatTime, recordName, zoneName } from './entry.js'
import { FilterBar } from './FilterBar.js'
import { fromSearchParams, stringifyQuery, toSearchParams, toWhere } from './filters.js'
import { actionLabel, contextLabel, resultLabel } from './labels.js'
import styles from './styles.module.css'

const PAGE_SIZE = 20

interface ListBody {
  docs: StoredEntry[]
  totalDocs: number
  totalPages: number
}

/** The Audit log page: every entry, filterable, with a details panel and a CSV download. */
export function AuditLogList({ collectionSlug }: Pick<ListViewClientProps, 'collectionSlug'>) {
  const { base, get } = useAuditApi()
  const drawerSlug = useDrawerSlug('audit-details')
  const { closeModal, openModal } = useModal()
  const [query, setQuery] = useState<ListQuery | null>(null)
  const [zone, setZone] = useState('')
  const [body, setBody] = useState<ListBody>({ docs: [], totalDocs: 0, totalPages: 1 })
  const [state, setState] = useState<'error' | 'loading' | 'ready'>('loading')
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState<null | number>(null)

  // Times depend on the browser, so the query and the zone are set after mount.
  useEffect(() => {
    setQuery(fromSearchParams(new URLSearchParams(window.location.search), new Date()))
    setZone(zoneName())
  }, [])

  const update = useCallback((next: ListQuery) => {
    setQuery(next)
    setSelected(null)
    const search = toSearchParams(next).toString()
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${search ? `?${search}` : ''}`,
    )
  }, [])

  const queryText = useMemo(
    () =>
      query
        ? stringifyQuery({
            depth: 0,
            limit: PAGE_SIZE,
            page: query.page,
            sort: '-createdAt',
            where: toWhere(query),
          })
        : null,
    [query],
  )

  useEffect(() => {
    if (queryText === null) {
      return
    }
    const controller = new AbortController()
    setState('loading')
    get<ListBody>(`/${collectionSlug}?${queryText}`, controller.signal)
      .then((result) => {
        setBody(result)
        setState('ready')
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          setState('error')
        }
      })
    return () => controller.abort()
  }, [collectionSlug, get, queryText, reload])

  const open = (index: number) => {
    setSelected(index)
    openModal(drawerSlug)
  }

  const addFilter = (field: FilterField, value: string) => {
    if (!query) {
      return
    }
    closeModal(drawerSlug)
    update({ ...query, filters: [...query.filters, { field, op: 'is', value }], page: 1 })
  }

  if (!query) {
    return (
      <Gutter>
        <div className={styles.page}>
          <h1 className={styles.heading}>Audit log</h1>
        </div>
      </Gutter>
    )
  }

  const entry = selected === null ? undefined : body.docs[selected]
  const csv = `${base}/${collectionSlug}/export.csv?${stringifyQuery({ where: toWhere(query) })}`

  return (
    <Gutter>
      <div className={styles.page} data-audit-screen>
        <h1 className={styles.heading}>Audit log</h1>
        <p className={styles.muted}>Every change, refused action and sign-in. Kept permanently.</p>
        <FilterBar onChange={update} query={query} zone={zone} />
        <div className={styles.toolbar}>
          <Button buttonStyle="secondary" onClick={() => setReload((n) => n + 1)} size="medium">
            Refresh
          </Button>
          <a className={styles.download} download href={csv}>
            Download CSV
          </a>
          <span aria-live="polite" className={styles.muted}>
            {state === 'ready' ? `${body.totalDocs} entries` : ''}
          </span>
        </div>
        {state === 'error' && <p role="alert">The audit log could not be loaded.</p>}
        <div className={styles.scroll}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>Audit log entries</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Action</th>
                <th scope="col">Record</th>
                <th scope="col">Actor</th>
                <th scope="col">Context</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {body.docs.map((doc, index) => (
                <tr className={styles.row_clickable} key={doc.id} onClick={() => open(index)}>
                  <td>
                    <button className={styles.linkButton} onClick={() => open(index)} type="button">
                      {formatTime(doc.createdAt)}
                    </button>
                  </td>
                  <td>{actionLabel(doc.action)}</td>
                  <td>{recordName(doc)}</td>
                  <td>{actorName(doc)}</td>
                  <td>{contextLabel(doc.context)}</td>
                  <td>{resultLabel(doc.result)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {state === 'ready' && body.docs.length === 0 && (
          <p>No entries match. Try a wider date range or fewer filters.</p>
        )}
        <div className={styles.toolbar}>
          <Button
            buttonStyle="secondary"
            disabled={query.page <= 1}
            onClick={() => update({ ...query, page: query.page - 1 })}
            size="medium"
          >
            Previous page
          </Button>
          <span>
            Page {query.page} of {Math.max(1, body.totalPages)}
          </span>
          <Button
            buttonStyle="secondary"
            disabled={query.page >= body.totalPages}
            onClick={() => update({ ...query, page: query.page + 1 })}
            size="medium"
          >
            Next page
          </Button>
        </div>
        {entry && (
          <AuditDetails
            collectionSlug={collectionSlug}
            entry={entry}
            hasNext={selected !== null && selected < body.docs.length - 1}
            hasPrevious={selected !== null && selected > 0}
            onFilter={addFilter}
            onNext={() => setSelected((at) => (at === null ? at : at + 1))}
            onPrevious={() => setSelected((at) => (at === null ? at : at - 1))}
            slug={drawerSlug}
          />
        )}
      </div>
    </Gutter>
  )
}
