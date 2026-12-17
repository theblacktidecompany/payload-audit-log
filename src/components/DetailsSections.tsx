'use client'
import type { ReactNode } from 'react'

import { toast } from '@payloadcms/ui'

import type { StoredEntry } from './entry.js'
import type { FilterField } from './filters.js'

import { ChangeList } from './ChangeList.js'
import { actorName, formatTime } from './entry.js'
import { actorTypeLabel, contextLabel, FIELD_LABELS } from './labels.js'
import styles from './styles.module.css'

export type OnFilter = (field: FilterField, value: string) => void

interface RowProps {
  children?: ReactNode
  copy?: boolean
  filter?: { field: FilterField; onFilter: OnFilter; value: string }
  label: string
  value?: null | number | string
}

function CopyButton({ label, value }: { label: string; value: string }) {
  return (
    <button
      aria-label={`Copy ${label}`}
      className={styles.iconButton}
      onClick={() => {
        navigator.clipboard
          .writeText(value)
          .then(() => toast.success(`${label} copied`))
          .catch(() => toast.error('Copy failed'))
      }}
      title={`Copy ${label}`}
      type="button"
    >
      <svg aria-hidden="true" focusable="false" height="14" viewBox="0 0 24 24" width="14">
        <path d="M8 3h11v13h-2V5H8zM5 7h10v14H5z" fill="currentColor" />
      </svg>
    </button>
  )
}

function Row({ children, copy, filter, label, value }: RowProps) {
  const shown = value === null || value === undefined || value === '' ? undefined : String(value)
  if (shown === undefined && !children) {
    return null
  }
  return (
    <div className={styles.row}>
      <dt>{label}</dt>
      <dd>
        <span className={styles.rowValue}>{children ?? shown}</span>
        {copy && shown && <CopyButton label={label} value={shown} />}
        {filter && (
          <button
            aria-label={`Filter by ${FIELD_LABELS[filter.field]} is ${filter.value}`}
            className={styles.iconButton}
            onClick={() => filter.onFilter(filter.field, filter.value)}
            title="Filter by this value"
            type="button"
          >
            <svg aria-hidden="true" focusable="false" height="14" viewBox="0 0 24 24" width="14">
              <path d="M3 4h18l-7 8v6l-4 2v-8z" fill="currentColor" />
            </svg>
          </button>
        )}
      </dd>
    </div>
  )
}

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>{title}</h3>
      {children}
    </section>
  )
}

const statusText = (state: StoredEntry['state']['after']): string =>
  state
    ? [state.status, state.versionNumber ? `v${state.versionNumber}` : ''].filter(Boolean).join(' ')
    : ''

/** The overview of one entry, as sections of labelled values. */
export function DetailsSections({ entry, onFilter }: { entry: StoredEntry; onFilter: OnFilter }) {
  const { actor, request } = entry
  const headers = Object.entries(request?.headers ?? {})
  const before = statusText(entry.state?.before ?? null)
  const after = statusText(entry.state?.after ?? null)
  return (
    <>
      <Section title="Change">
        <ChangeList changes={entry.changes} />
        {(before || after) && (
          <dl className={styles.list}>
            <Row label="State">{`${before || 'none'} → ${after || 'none'}`}</Row>
          </dl>
        )}
      </Section>
      <Section title="Record">
        <dl className={styles.list}>
          <Row
            filter={
              entry.resourceType
                ? { field: 'resourceType', onFilter, value: entry.resourceType }
                : undefined
            }
            label="Type"
            value={entry.resourceType}
          />
          <Row label="Title" value={entry.resourceTitle} />
          <Row copy label="ID" value={entry.resourceId} />
          <Row
            copy
            filter={
              entry.resourceKey
                ? { field: 'resourceKey', onFilter, value: entry.resourceKey }
                : undefined
            }
            label="Record key"
            value={entry.resourceKey}
          />
        </dl>
      </Section>
      <Section title="Identity">
        <dl className={styles.list}>
          <Row label="Name" value={actorName(entry)} />
          <Row
            filter={
              entry.actorEmail
                ? { field: 'actorEmail', onFilter, value: entry.actorEmail }
                : undefined
            }
            label="Email"
            value={entry.actorEmail ?? actor?.email}
          />
          <Row
            filter={{ field: 'actorType', onFilter, value: entry.actorType ?? actor?.type }}
            label="Actor type"
            value={actorTypeLabel(entry.actorType ?? actor?.type)}
          />
          <Row copy label="Actor ID" value={actor?.id} />
          <Row label="Collection" value={actor?.collection} />
          <Row label="Roles" value={actor?.roles?.join(', ')} />
        </dl>
      </Section>
      <Section title="Client">
        <dl className={styles.list}>
          <Row
            filter={{ field: 'context', onFilter, value: entry.context }}
            label="Context"
            value={contextLabel(entry.context)}
          />
          <Row label="IP address" value={request?.ip} />
          <Row label="Browser" value={request?.userAgent} />
          <Row
            label="Location"
            value={[request?.location?.city, request?.location?.country].filter(Boolean).join(', ')}
          />
        </dl>
      </Section>
      <Section title="Request">
        <dl className={styles.list}>
          <Row label="Time" value={formatTime(entry.createdAt)} />
          <Row label="Method" value={request?.method} />
          <Row label="Path" value={request?.path} />
          <Row label="Status" value={request?.status} />
          <Row copy label="Request ID" value={entry.requestId ?? request?.id} />
        </dl>
      </Section>
      <Section title="Headers">
        {headers.length === 0 ? (
          <p className={styles.muted}>No headers were kept.</p>
        ) : (
          <dl className={styles.list}>
            {headers.map(([name, value]) => (
              <Row key={name} label={name} value={value} />
            ))}
          </dl>
        )}
      </Section>
    </>
  )
}
