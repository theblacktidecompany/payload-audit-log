import type { Payload } from 'payload'

export const NO_TRANSACTIONS_WARNING =
  'Audit log: the database adapter is running without transactions. A save that fails after its audit entry is written can leave a "success" entry behind. Turn transactions on (SQLite: transactionOptions: {}; MongoDB: a replica set).'

/**
 * Probes the adapter once and warns when it has no transactions (`beginTransaction` gives no id,
 * or throws). Never throws. MongoDB without a replica set still hands out an id here and only
 * fails on its first operation, so that case is not detected.
 */
export async function warnIfNoTransactions(payload: Payload): Promise<void> {
  try {
    let id: null | number | string | undefined
    try {
      id = (await payload.db.beginTransaction()) as null | number | string | undefined
    } catch {
      payload.logger.warn(NO_TRANSACTIONS_WARNING)
      return
    }
    if (id === null || id === undefined) {
      payload.logger.warn(NO_TRANSACTIONS_WARNING)
      return
    }
    try {
      await payload.db.rollbackTransaction(id)
    } catch {
      // The probe transaction is empty; a failed rollback changes nothing.
    }
  } catch {
    // The probe must never stop startup.
  }
}
