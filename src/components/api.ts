'use client'
import { useConfig } from '@payloadcms/ui'
import { useCallback } from 'react'

/** A failed audit API request, keeping the HTTP status for callers. */
export class AuditApiError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`Request failed with status ${status}`)
    this.name = 'AuditApiError'
    this.status = status
  }
}

/** The REST base URL and a fetch that sends the admin's cookie. */
export function useAuditApi() {
  const { config } = useConfig()
  const base = `${config.serverURL ?? ''}${config.routes.api}`
  const get = useCallback(
    async <T>(path: string, signal?: AbortSignal): Promise<T> => {
      const response = await fetch(`${base}${path}`, { credentials: 'include', signal })
      if (!response.ok) {
        throw new AuditApiError(response.status)
      }
      return (await response.json()) as T
    },
    [base],
  )
  return { base, get }
}
