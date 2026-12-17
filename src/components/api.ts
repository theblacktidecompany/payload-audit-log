'use client'
import type { ClientConfig } from 'payload'

import { useConfig } from '@payloadcms/ui'
import { useCallback } from 'react'

import { DEFAULT_SLUG } from '../types.js'

const LIST_COMPONENT = '@theblacktidecompany/payload-audit-log/client#AuditLogList'

/** The audit collection's slug: the one whose list view is the Audit log page, else the default. */
export function auditSlugOf(config: Pick<ClientConfig, 'collections'>): string {
  for (const collection of config.collections) {
    // The client config usually drops component paths, so this finds nothing there and the
    // default slug is used. It still covers configs that keep them.
    const admin = collection.admin as unknown as {
      components?: { views?: { list?: { Component?: unknown } } }
    }
    const component = admin?.components?.views?.list?.Component
    const path = typeof component === 'string' ? component : (component as { path?: string })?.path
    if (path === LIST_COMPONENT) {
      return collection.slug
    }
  }
  return DEFAULT_SLUG
}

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
  return { auditSlug: auditSlugOf(config), base, get }
}
