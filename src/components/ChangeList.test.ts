import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { Change } from '../types.js'

import { SECRET_MASK } from '../changes.js'
import { ChangeList } from './ChangeList.js'

describe('ChangeList', () => {
  it('renders a secret change as masked before and after values', () => {
    const changes = [{ kind: 'secret', label: 'Password', path: 'password' }] as Change[]
    const html = renderToStaticMarkup(createElement(ChangeList, { changes }))
    expect(html).toContain(`Password: ${SECRET_MASK} → ${SECRET_MASK}`)
    expect(html).not.toContain('changed')
  })

  it('renders a safe fallback line for a block change without a box', () => {
    const malformed = [
      { blockId: 'b1', blockType: 'text', group: null, kind: 'block', op: 'edited' },
    ] as unknown as Change[]
    const html = renderToStaticMarkup(createElement(ChangeList, { changes: malformed }))
    expect(html).toContain('Block')
    expect(html).toContain('edited text')
  })

  it('renders a safe fallback line for a malformed box and group', () => {
    const malformed = [
      {
        blockId: 'b1',
        blockType: 'text',
        box: {},
        group: {},
        kind: 'block',
        op: 'added',
      },
    ] as unknown as Change[]
    const html = renderToStaticMarkup(createElement(ChangeList, { changes: malformed }))
    expect(html).toContain('Block')
    expect(html).toContain('added text')
  })
})
