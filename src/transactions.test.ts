import type { Payload } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { NO_TRANSACTIONS_WARNING, warnIfNoTransactions } from './transactions.js'

const fake = (begin: () => Promise<unknown>, rollback = vi.fn().mockResolvedValue(undefined)) => {
  const warn = vi.fn()
  const payload = {
    db: { beginTransaction: vi.fn(begin), rollbackTransaction: rollback },
    logger: { warn },
  } as unknown as Payload
  return { payload, rollback, warn }
}

describe('warnIfNoTransactions', () => {
  it('warns when beginTransaction gives null', async () => {
    const { payload, rollback, warn } = fake(() => Promise.resolve(null))
    await warnIfNoTransactions(payload)
    expect(warn).toHaveBeenCalledExactlyOnceWith(NO_TRANSACTIONS_WARNING)
    expect(rollback).not.toHaveBeenCalled()
  })

  it('warns when beginTransaction throws', async () => {
    const { payload, warn } = fake(() => Promise.reject(new Error('no connection')))
    await warnIfNoTransactions(payload)
    expect(warn).toHaveBeenCalledExactlyOnceWith(NO_TRANSACTIONS_WARNING)
  })

  it('stays quiet and rolls the probe back when there is an id', async () => {
    const { payload, rollback, warn } = fake(() => Promise.resolve('tx-1'))
    await warnIfNoTransactions(payload)
    expect(warn).not.toHaveBeenCalled()
    expect(rollback).toHaveBeenCalledExactlyOnceWith('tx-1')
  })

  it('swallows a rollback that throws', async () => {
    const { payload, warn } = fake(
      () => Promise.resolve(7),
      vi.fn().mockRejectedValue(new Error('rollback failed')),
    )
    await expect(warnIfNoTransactions(payload)).resolves.toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })
})
