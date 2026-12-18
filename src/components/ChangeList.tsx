'use client'
import type { Change } from '../types.js'

import { SECRET_MASK } from '../changes.js'
import { valueText } from './entry.js'
import { fieldLabel } from './labels.js'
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

function boxHeading(box: unknown): string {
  if (!box || typeof box !== 'object' || Array.isArray(box)) {
    return ''
  }
  const { label, number } = box as { label?: unknown; number?: unknown }
  return [number, label]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' ')
}

function validGroup(group: unknown): { index: number; name: string } | null {
  if (!group || typeof group !== 'object' || Array.isArray(group)) {
    return null
  }
  const { name, index } = group as { index?: unknown; name?: unknown }
  if (typeof name !== 'string' || typeof index !== 'number') {
    return null
  }
  return { name, index }
}

function groupText(group: unknown): string {
  if (!group || typeof group !== 'object') {
    return ''
  }
  const { name, index } = group as { index?: unknown; name?: unknown }
  return typeof name === 'string' ? `, ${name} ${String(index)}` : ''
}

function moveText(change: Extract<Change, { kind: 'block' }>): null | string {
  const fromBox = change.fromBox
  const fromBoxValid =
    Boolean(fromBox) &&
    typeof fromBox === 'object' &&
    !Array.isArray(fromBox) &&
    typeof (fromBox as { number?: unknown }).number === 'string' &&
    (fromBox as { number: string }).number.length > 0
  const fromGroupValid = change.fromGroup === null || validGroup(change.fromGroup) !== null
  if (fromBoxValid || fromGroupValid) {
    const box = fromBoxValid ? fromBox : change.box
    const group = fromGroupValid ? change.fromGroup : change.group
    return `from ${boxHeading(box) || 'Block'}${groupText(group)}`
  }
  const { from, to } = change
  if (
    typeof from === 'number' &&
    typeof to === 'number' &&
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from > 0 &&
    to > 0 &&
    from !== to
  ) {
    return `from position ${from} to ${to}`
  }
  return null
}

function blockText(change: Extract<Change, { kind: 'block' }>): string {
  const heading = boxHeading(change.box) || 'Block'
  const group = groupText(change.group)
  const op = OPS[change.op] ?? 'changed'
  const type = typeof change.blockType === 'string' && change.blockType ? change.blockType : 'block'
  const line = `${heading}${group}: ${op} ${type}`
  const move = moveText(change)
  if (!move) {
    return line
  }
  if (change.op === 'moved') {
    return `${line} ${move}`
  }
  if (change.op === 'edited') {
    return `${line}, moved ${move}`
  }
  return line
}

function FieldValue({ after, before, label }: { after: unknown; before: unknown; label: string }) {
  const sideBySide =
    typeof before === 'string' && typeof after === 'string' && (hasWords(before) || hasWords(after))
  if (sideBySide) {
    return (
      <>
        <span>{label}</span>
        <SideBySide after={after} before={before} />
      </>
    )
  }
  return (
    <span>
      {label}: {valueText(before)} → {valueText(after)}
    </span>
  )
}

const SKIPPED_BLOCK_FIELDS = new Set(['blockId', 'blockType', 'id'])

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function BlockFields({ after, before }: { after: unknown; before: unknown }) {
  if (!isPlainObject(before) || !isPlainObject(after)) {
    return null
  }
  const keys = [...Object.keys(after)]
  for (const key of Object.keys(before)) {
    if (!keys.includes(key)) {
      keys.push(key)
    }
  }
  const changed = keys.filter((key) => {
    if (SKIPPED_BLOCK_FIELDS.has(key)) {
      return false
    }
    return JSON.stringify(before[key]) !== JSON.stringify(after[key])
  })
  if (changed.length === 0) {
    return null
  }
  return (
    <ul className={styles.blockFields}>
      {changed.map((key) => (
        <li key={key}>
          <FieldValue after={after[key]} before={before[key]} label={fieldLabel(key)} />
        </li>
      ))}
    </ul>
  )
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
        {change.op === 'edited' && <BlockFields after={change.after} before={change.before} />}
      </>
    )
  }
  const { after, before } = change
  return (
    <>
      <FieldValue after={after} before={before} label={change.label} />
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
