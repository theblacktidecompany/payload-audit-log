import { describe, expect, test } from 'vitest'

import { appendOnlySQL, dropAppendOnlySQL } from './postgres.js'

describe('appendOnlySQL', () => {
  test('defaults to audit_events and names the function and both triggers', () => {
    const sql = appendOnlySQL()
    const all = sql.join('\n')
    expect(sql[0]).toContain('CREATE OR REPLACE FUNCTION audit_log_append_only_audit_events()')
    expect(all).toContain('CREATE TRIGGER audit_log_immutable_audit_events')
    expect(all).toContain('BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW')
    expect(all).toContain('CREATE TRIGGER audit_log_no_truncate_audit_events')
    expect(all).toContain('BEFORE TRUNCATE ON audit_events FOR EACH STATEMENT')
    expect(all).toContain('EXECUTE FUNCTION audit_log_append_only_audit_events()')
  })

  test('raises check_violation with the exact message', () => {
    const all = appendOnlySQL('audit_events').join('\n')
    expect(all).toContain('Audit entries cannot be changed or deleted (audit_events.id = %).')
    expect(all).toContain("ERRCODE = 'check_violation'")
    expect(all).toContain('TG_LEVEL')
  })

  test('drops each trigger before creating it', () => {
    const sql = appendOnlySQL('log')
    const dropRow = sql.findIndex((s) =>
      s.startsWith('DROP TRIGGER IF EXISTS audit_log_immutable_log'),
    )
    const createRow = sql.findIndex((s) => s.startsWith('CREATE TRIGGER audit_log_immutable_log'))
    const dropTruncate = sql.findIndex((s) =>
      s.startsWith('DROP TRIGGER IF EXISTS audit_log_no_truncate_log'),
    )
    const createTruncate = sql.findIndex((s) =>
      s.startsWith('CREATE TRIGGER audit_log_no_truncate_log'),
    )
    expect(dropRow).toBeGreaterThan(0)
    expect(createRow).toBeGreaterThan(dropRow)
    expect(dropTruncate).toBeGreaterThan(createRow)
    expect(createTruncate).toBeGreaterThan(dropTruncate)
  })

  test.each(['Audit', 'audit-events', '1events', 'a b', 'a;drop', '', 'audit.events'])(
    'rejects the table name %j',
    (name) => {
      expect(() => appendOnlySQL(name)).toThrow(Error)
      expect(() => dropAppendOnlySQL(name)).toThrow(Error)
    },
  )
})

describe('dropAppendOnlySQL', () => {
  test('drops both triggers and the function, each with IF EXISTS', () => {
    const sql = dropAppendOnlySQL()
    expect(sql).toEqual([
      'DROP TRIGGER IF EXISTS audit_log_immutable_audit_events ON audit_events;',
      'DROP TRIGGER IF EXISTS audit_log_no_truncate_audit_events ON audit_events;',
      'DROP FUNCTION IF EXISTS audit_log_append_only_audit_events();',
    ])
  })
})
