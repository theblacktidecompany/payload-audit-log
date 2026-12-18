'use client'
import { Gutter, useDocumentInfo } from '@payloadcms/ui'

import { HistoryPanel } from './HistoryPanel.js'
import styles from './styles.module.css'

/**
 * The History tab on an audited record's edit view. The edit view's props carry no collection or
 * id for a client component, so both come from the document info the admin already provides.
 */
export function RecordHistory({ auditSlug }: { auditSlug?: string }) {
  const { id, collectionSlug } = useDocumentInfo()
  return (
    <Gutter>
      <div className={styles.page} data-audit-record-history>
        <h2 className={styles.heading}>History</h2>
        {collectionSlug && id !== undefined && id !== null ? (
          <HistoryPanel auditSlug={auditSlug} collection={collectionSlug} id={id} />
        ) : (
          <p>No history yet. Changes appear here from now on.</p>
        )}
      </div>
    </Gutter>
  )
}
