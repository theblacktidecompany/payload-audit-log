'use client'
import { Button } from '@payloadcms/ui'
import { useId, useState } from 'react'

import type { Filter, FilterField, ListQuery } from './filters.js'

import { FILTER_FIELDS, fromDateInput, toDateInput } from './filters.js'
import { FIELD_LABELS, FIELD_OPTIONS } from './labels.js'
import styles from './styles.module.css'

interface Props {
  onChange: (query: ListQuery) => void
  query: ListQuery
  zone: string
}

const describe = (filter: Filter): string => {
  const options = FIELD_OPTIONS[filter.field]
  const value = options?.[filter.value] ?? filter.value
  return `${FIELD_LABELS[filter.field]} ${filter.op === 'is' ? 'is' : 'is not'} ${value}`
}

/** The filter chips, the add-filter form and the date range. */
export function FilterBar({ onChange, query, zone }: Props) {
  const id = useId()
  const [adding, setAdding] = useState(false)
  const [field, setField] = useState<FilterField>('action')
  const [op, setOp] = useState<Filter['op']>('is')
  const [value, setValue] = useState('')
  const options = FIELD_OPTIONS[field]

  const add = () => {
    const trimmed = value.trim()
    if (!trimmed) {
      return
    }
    onChange({ ...query, filters: [...query.filters, { field, op, value: trimmed }], page: 1 })
    setValue('')
    setAdding(false)
  }

  return (
    <div className={styles.filterBar}>
      {query.filters.length > 0 && (
        <ul aria-label="Active filters" className={styles.chips}>
          {query.filters.map((filter, index) => (
            <li className={styles.chip} key={`${describe(filter)}-${index}`}>
              <span>{describe(filter)}</span>
              <button
                aria-label={`Remove filter: ${describe(filter)}`}
                className={styles.iconButton}
                onClick={() =>
                  onChange({
                    ...query,
                    filters: query.filters.filter((_, at) => at !== index),
                    page: 1,
                  })
                }
                type="button"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.toolbar}>
        <Button buttonStyle="secondary" onClick={() => setAdding((open) => !open)} size="medium">
          Add filter
        </Button>
        {query.filters.length > 0 && (
          <Button
            buttonStyle="secondary"
            onClick={() => onChange({ ...query, filters: [], page: 1 })}
            size="medium"
          >
            Clear filters
          </Button>
        )}
        <div className={styles.field}>
          <label htmlFor={`${id}-from`}>From</label>
          <input
            id={`${id}-from`}
            onChange={(event) =>
              onChange({ ...query, from: fromDateInput(event.target.value, 'start'), page: 1 })
            }
            type="date"
            value={toDateInput(query.from)}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor={`${id}-to`}>To</label>
          <input
            id={`${id}-to`}
            onChange={(event) =>
              onChange({ ...query, page: 1, to: fromDateInput(event.target.value, 'end') })
            }
            type="date"
            value={toDateInput(query.to)}
          />
        </div>
        <span className={styles.muted}>Times in {zone}</span>
      </div>
      {adding && (
        <form
          className={styles.toolbar}
          onSubmit={(event) => {
            event.preventDefault()
            add()
          }}
        >
          <div className={styles.field}>
            <label htmlFor={`${id}-field`}>Filter field</label>
            <select
              id={`${id}-field`}
              onChange={(event) => {
                setField(event.target.value as FilterField)
                setValue('')
              }}
              value={field}
            >
              {FILTER_FIELDS.map((name) => (
                <option key={name} value={name}>
                  {FIELD_LABELS[name]}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-op`}>Filter operator</label>
            <select
              id={`${id}-op`}
              onChange={(event) => setOp(event.target.value as Filter['op'])}
              value={op}
            >
              <option value="is">is</option>
              <option value="is_not">is not</option>
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-value`}>Filter value</label>
            {options ? (
              <select
                id={`${id}-value`}
                onChange={(event) => setValue(event.target.value)}
                value={value}
              >
                <option value="">Choose…</option>
                {Object.entries(options).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`${id}-value`}
                onChange={(event) => setValue(event.target.value)}
                type="text"
                value={value}
              />
            )}
          </div>
          <Button buttonStyle="primary" disabled={!value.trim()} onClick={add} size="medium">
            Apply
          </Button>
        </form>
      )}
    </div>
  )
}
