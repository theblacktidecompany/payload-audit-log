import type { Config } from 'payload'

export const auditLogPlugin =
  () =>
  (config: Config): Config =>
    config
