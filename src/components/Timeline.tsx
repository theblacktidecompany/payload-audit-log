'use client'
import type { StoredEntry } from './entry.js'

import { ChangeList } from './ChangeList.js'
import { actorName, formatTime } from './entry.js'
import { actionLabel, resultLabel } from './labels.js'
import styles from './styles.module.css'

/** Entries as a list, newest first as given, each with its changes. */
export function Timeline({ entries }: { entries: StoredEntry[] }) {
  return (
    <ol className={styles.timeline}>
      {entries.map((entry) => (
        <li className={styles.timelineItem} key={entry.id}>
          <span
            aria-hidden="true"
            className={`${styles.dot} ${styles[`dot_${entry.result}`] ?? ''}`}
            title={resultLabel(entry.result)}
          />
          <div className={styles.timelineBody}>
            <p className={styles.timelineHead}>
              <strong>{actionLabel(entry.action)}</strong>
              {entry.result !== 'success' && (
                <span className={styles.note}> ({resultLabel(entry.result)})</span>
              )}
              <span className={styles.muted}> by {actorName(entry)}</span>
            </p>
            <time className={styles.muted} dateTime={entry.createdAt}>
              {formatTime(entry.createdAt)}
            </time>
            <ChangeList changes={entry.changes} />
          </div>
        </li>
      ))}
    </ol>
  )
}
