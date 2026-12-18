const TABLE_NAME = /^[a-z_][a-z0-9_]*$/

function checked(table: string): string {
  if (!TABLE_NAME.test(table)) {
    throw new Error(`Invalid table name "${table}". Use lowercase letters, digits and underscores.`)
  }
  return table
}

/**
 * SQL that makes the audit table append-only in Postgres: UPDATE, DELETE and TRUNCATE raise a
 * check_violation. Run the statements in order, for example in a migration.
 */
export function appendOnlySQL(table = 'audit_events'): string[] {
  const name = checked(table)
  const fn = `audit_log_append_only_${name}`
  const rowTrigger = `audit_log_immutable_${name}`
  const truncateTrigger = `audit_log_no_truncate_${name}`
  return [
    `CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_LEVEL = 'ROW' THEN RAISE EXCEPTION 'Audit entries cannot be changed or deleted (${name}.id = %).', COALESCE(OLD.id::text, 'n/a') USING ERRCODE = 'check_violation'; END IF; RAISE EXCEPTION 'Audit entries cannot be changed or deleted (${name}.id = %).', 'n/a' USING ERRCODE = 'check_violation'; END; $$;`,
    `DROP TRIGGER IF EXISTS ${rowTrigger} ON ${name};`,
    `CREATE TRIGGER ${rowTrigger} BEFORE UPDATE OR DELETE ON ${name} FOR EACH ROW EXECUTE FUNCTION ${fn}();`,
    `DROP TRIGGER IF EXISTS ${truncateTrigger} ON ${name};`,
    `CREATE TRIGGER ${truncateTrigger} BEFORE TRUNCATE ON ${name} FOR EACH STATEMENT EXECUTE FUNCTION ${fn}();`,
  ]
}

/** SQL that removes what `appendOnlySQL` installed. */
export function dropAppendOnlySQL(table = 'audit_events'): string[] {
  const name = checked(table)
  return [
    `DROP TRIGGER IF EXISTS audit_log_immutable_${name} ON ${name};`,
    `DROP TRIGGER IF EXISTS audit_log_no_truncate_${name} ON ${name};`,
    `DROP FUNCTION IF EXISTS audit_log_append_only_${name}();`,
  ]
}
