'use client'
import { Button, Drawer, Pill, useModal } from '@payloadcms/ui'
import { useState } from 'react'

import type { StoredEntry } from './entry.js'
import type { FilterField } from './filters.js'

import { DetailsSections } from './DetailsSections.js'
import { actorName, formatTime } from './entry.js'
import { HistoryPanel } from './HistoryPanel.js'
import { actionLabel, resultLabel } from './labels.js'
import styles from './styles.module.css'

interface Props {
  /** The audit collection's slug. */
  collectionSlug: string
  entry: StoredEntry
  hasNext: boolean
  hasPrevious: boolean
  onFilter: (field: FilterField, value: string) => void
  onNext: () => void
  onPrevious: () => void
  /** The drawer's modal slug. */
  slug: string
}

const pillStyle = { failed: 'error', refused: 'warning', success: 'success' } as const

/** The panel for one entry: overview, raw JSON, and the record's history. */
export function AuditDetails({
  slug,
  collectionSlug,
  entry,
  hasNext,
  hasPrevious,
  onFilter,
  onNext,
  onPrevious,
}: Props) {
  const { closeModal } = useModal()
  const [tab, setTab] = useState<'history' | 'overview'>('overview')
  const [json, setJson] = useState(false)
  const canShowHistory = Boolean(entry.resourceType && entry.resourceId)

  return (
    <Drawer slug={slug} title="Audit entry">
      <div className={styles.details} data-audit-details>
        <div className={styles.detailsNav}>
          <Button buttonStyle="secondary" disabled={!hasPrevious} onClick={onPrevious} size="small">
            Previous
          </Button>
          <Button buttonStyle="secondary" disabled={!hasNext} onClick={onNext} size="small">
            Next
          </Button>
          <Button buttonStyle="secondary" onClick={() => closeModal(slug)} size="small">
            Close
          </Button>
        </div>
        <div className={styles.detailsHeader}>
          <h2 className={styles.heading}>{actionLabel(entry.action)}</h2>
          <Pill pillStyle={pillStyle[entry.result] ?? 'light'} size="small">
            {resultLabel(entry.result)}
          </Pill>
          <p className={styles.muted}>
            <time dateTime={entry.createdAt}>{formatTime(entry.createdAt)}</time> by{' '}
            {actorName(entry)}
          </p>
        </div>
        {entry.result !== 'success' && (
          <div className={styles.errorBox} data-audit-error>
            <strong>{entry.result === 'refused' ? 'Refused' : 'Failed'}</strong>
            <p>{entry.error?.message ?? 'No reason was recorded.'}</p>
          </div>
        )}
        <div className={styles.switches}>
          <div aria-label="Panel" className={styles.switch} role="group">
            <button
              aria-pressed={tab === 'overview'}
              onClick={() => setTab('overview')}
              type="button"
            >
              Overview
            </button>
            {canShowHistory && (
              <button
                aria-pressed={tab === 'history'}
                onClick={() => setTab('history')}
                type="button"
              >
                History
              </button>
            )}
          </div>
          {tab === 'overview' && (
            <div aria-label="Format" className={styles.switch} role="group">
              <button aria-pressed={!json} onClick={() => setJson(false)} type="button">
                Structured
              </button>
              <button aria-pressed={json} onClick={() => setJson(true)} type="button">
                JSON
              </button>
            </div>
          )}
        </div>
        {tab === 'history' && entry.resourceType && entry.resourceId ? (
          <HistoryPanel
            auditSlug={collectionSlug}
            collection={entry.resourceType}
            id={entry.resourceId}
            key={`${entry.resourceType}/${entry.resourceId}`}
          />
        ) : json ? (
          // A scrollable region needs the keyboard to reach it.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          <pre className={styles.json} data-audit-json tabIndex={0}>
            {JSON.stringify(entry, null, 2)}
          </pre>
        ) : (
          <DetailsSections entry={entry} onFilter={onFilter} />
        )}
      </div>
    </Drawer>
  )
}
