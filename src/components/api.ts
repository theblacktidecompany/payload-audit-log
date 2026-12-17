'use client'
import { useConfig } from '@payloadcms/ui'
import { useCallback } from 'react'

/** The REST base URL and a fetch that sends the admin's cookie. */
export function useAuditApi() {
  const { config } = useConfig()
  const base = `${config.serverURL ?? ''}${config.routes.api}`
  const get = useCallback(
    async <T>(path: string, signal?: AbortSignal): Promise<T> => {
      const response = await fetch(`${base}${path}`, { credentials: 'include', signal })
      if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}`)
      }
      return (await response.json()) as T
    },
    [base],
  )
  return { base, get }
}
