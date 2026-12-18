'use client'
import type { Change } from '../types.js'

import { SECRET_MASK } from '../changes.js'
import { valueText } from './entry.js'
import styles from './styles.module.css'
import { wordDiff } from './wordDiff.js'

const hasWords = (value: string): boolean => /\s/.test(value.trim())

function SideBySide({ after, before }: { after: string; before: string }) {
  const parts = wordDiff(before, after)
  return (
    <div className={styles.sideBySide}>
      <p className={styles.side}>
        {parts
          .filter((part) => part.type !== 'add')
          .map((part, index) =>
            part.type === 'remove' ? (
              <del className={styles.removed} key={index}>
                {part.text}{' '}
              </del>
            ) : (
              <span key={index}>{part.text} </span>
            ),
          )}
      </p>
      <p className={styles.side}>
        {parts
          .filter((part) => part.type !== 'remove')
          .map((part, index) =>
            part.type === 'add' ? (
              <ins className={styles.added} key={index}>
                {part.text}{' '}
              </ins>
            ) : (
              <span key={index}>{part.text} </span>
            ),
          )}
      </p>
    </div>
  )
}

const OPS = {
  added: 'added',
  edited: 'edited',
  moved: 'moved',
  removed: 'removed',
} as const

function blockText(change: Extract<Change, { kind: 'block' }>): string {
  const box = change.box as { label?: unknown; number?: unknown } | null | undefined
  const boxLabel =
    box && typeof box === 'object'
      ? [box.number, box.label]
          .filter((part): part is string => typeof part === 'string' && part.length > 0)
          .join(' ')
      : ''
  const heading = boxLabel || 'Block'
  const group =
    change.group && typeof change.group === 'object' && typeof change.group.name === 'string'
      ? `, ${change.group.name} ${String(change.group.index)}`
      : ''
  const op = OPS[change.op] ?? 'changed'
  const type = typeof change.blockType === 'string' && change.blockType ? change.blockType : 'block'
  return `${heading}${group}: ${op} ${type}`
}

function Item({ change }: { change: Change }) {
  if (change.kind === 'secret') {
    return (
      <span>
        {change.label}: {SECRET_MASK} → {SECRET_MASK}
      </span>
    )
  }
  if (change.kind === 'block') {
    return (
      <>
        <span>{blockText(change)}</span>
        {change.truncated && <span className={styles.note}> Shortened</span>}
      </>
    )
  }
  const { after, before } = change
  const sideBySide =
    typeof before === 'string' && typeof after === 'string' && (hasWords(before) || hasWords(after))
  return (
    <>
      {sideBySide ? (
        <>
          <span>{change.label}</span>
          <SideBySide after={after} before={before} />
        </>
      ) : (
        <span>
          {change.label}: {valueText(before)} → {valueText(after)}
        </span>
      )}
      {change.truncated && <span className={styles.note}> Shortened</span>}
    </>
  )
}

/** What changed, one line per change. Secret values are masked with asterisks. */
export function ChangeList({ changes }: { changes: Change[] }) {
  if (!Array.isArray(changes) || changes.length === 0) {
    return <p className={styles.muted}>No field changes.</p>
  }
  return (
    <ul className={styles.changes}>
      {changes.map((change, index) => (
        <li key={index}>
          <Item change={change} />
        </li>
      ))}
    </ul>
  )
}
