import type { APIRequestContext, Page } from '@playwright/test'

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

import { devUser } from './helpers/credentials.js'

const listUrl = '/admin/collections/audit-events'

/** Signs in as the dev user, which the dev server creates on start. */
const signIn = async (request: APIRequestContext) => {
  const response = await request.post('/api/users/login', {
    data: { email: devUser.email, password: devUser.password },
  })
  expect(response.ok()).toBe(true)
}

/** Saves a draft of a new post, then publishes it. */
const publishedPost = async (request: APIRequestContext) => {
  const title = `E2E post ${Date.now()}`
  const created = await request.post('/api/posts?draft=true', {
    data: { _status: 'draft', title },
  })
  expect(created.ok()).toBe(true)
  const id = ((await created.json()) as { doc: { id: number | string } }).doc.id
  const published = await request.patch(`/api/posts/${id}`, {
    data: { _status: 'published', title },
  })
  expect(published.ok()).toBe(true)
  return { id, title }
}

test.describe.configure({ mode: 'serial' })

test.describe('the audit log', () => {
  let post: { id: number | string; title: string }

  test.beforeEach(async ({ page }) => {
    await signIn(page.request)
    post ??= await publishedPost(page.request)
  })

  const openPublishedRow = async (page: Page) => {
    await page.goto(listUrl)
    await expect(page.getByRole('heading', { name: 'Audit log', level: 1 })).toBeVisible()
    const row = page.getByRole('row').filter({ hasText: 'Published' }).first()
    await expect(row).toBeVisible()
    await row.getByRole('button').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    return dialog
  }

  test('lists a published post', async ({ page }) => {
    await page.goto(listUrl)
    await expect(
      page.getByText('Every change, refused action and sign-in. Kept permanently.'),
    ).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: 'Published' }).first()).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: 'Draft saved' }).first()).toBeVisible()
  })

  test('opens the details panel and shows valid JSON', async ({ page }) => {
    const dialog = await openPublishedRow(page)
    await expect(dialog.getByRole('heading', { name: 'Published', level: 2 })).toBeVisible()
    await dialog.getByRole('button', { name: 'JSON' }).click()
    const text = (await dialog.locator('[data-audit-json]').textContent()) ?? ''
    const parsed = JSON.parse(text) as { action: string }
    expect(parsed.action).toBe('published')
  })

  test('moves between rows with Next and Previous', async ({ page }) => {
    const dialog = await openPublishedRow(page)
    const heading = dialog.locator('[data-audit-details] h2')
    const first = await heading.textContent()
    await dialog.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(heading).not.toHaveText(first ?? '')
    await dialog.getByRole('button', { name: 'Previous', exact: true }).click()
    await expect(heading).toHaveText(first ?? '')
  })

  test("lists Published and Draft saved on the post's History tab", async ({ page }) => {
    await page.goto(`/admin/collections/posts/${post.id}`)
    await page.getByRole('link', { name: 'History' }).click()
    const history = page.locator('[data-audit-record-history]')
    await expect(history.getByText('Published').first()).toBeVisible()
    await expect(history.getByText('Draft saved').first()).toBeVisible()
  })

  test('downloads a CSV that starts with the header row', async ({ page }) => {
    await page.goto(listUrl)
    const link = page.getByRole('link', { name: 'Download CSV' })
    await expect(link).toBeVisible()
    const href = (await link.getAttribute('href')) ?? ''
    const response = await page.request.get(href)
    expect(response.ok()).toBe(true)
    expect(await response.text()).toMatch(/^time,action,result,actor_type,/)
    const download = page.waitForEvent('download')
    await link.click()
    expect((await download).suggestedFilename()).toMatch(/\.csv$/)
  })

  test('has no accessibility violations on the list and the details panel', async ({ page }) => {
    await page.goto(listUrl)
    await expect(page.getByRole('row').filter({ hasText: 'Published' }).first()).toBeVisible()
    const list = await new AxeBuilder({ page }).include('[data-audit-screen]').analyze()
    expect(list.violations).toEqual([])

    const dialog = await openPublishedRow(page)
    await expect(dialog.locator('[data-audit-details]')).toBeVisible()
    const details = await new AxeBuilder({ page }).include('[data-audit-details]').analyze()
    expect(details.violations).toEqual([])
  })
})
