import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { Change } from '../types.js'

import { SECRET_MASK } from '../changes.js'
import { ChangeList } from './ChangeList.js'

const block = (extra: Record<string, unknown>) =>
  ({
    blockId: 'b1',
    blockType: 'text',
    box: { key: 'b', label: '', number: 'Box 1.2' },
    group: null,
    kind: 'block',
    ...extra,
  }) as unknown as Change

const render = (changes: Change[]) => renderToStaticMarkup(createElement(ChangeList, { changes }))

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

  it('renders a move within a box with its positions', () => {
    const html = render([block({ from: 2, op: 'moved', to: 3 })])
    expect(html).toContain('Box 1.2: moved text from position 2 to 3')
  })

  it('renders a move from another box', () => {
    const html = render([
      block({
        from: 1,
        fromBox: { key: 'a', label: '', number: 'Box 1.1' },
        op: 'moved',
        to: 1,
      }),
    ])
    expect(html).toContain('Box 1.2: moved text from Box 1.1')
    expect(html).not.toContain('position')
  })

  it('renders a move from another box and group row', () => {
    const html = render([
      block({
        fromBox: { key: 'a', label: '', number: 'Box 1.1' },
        fromGroup: { name: 'Look-fors', index: 2 },
        group: { name: 'Look-fors', index: 1 },
        op: 'moved',
      }),
    ])
    expect(html).toContain('Box 1.2, Look-fors 1: moved text from Box 1.1, Look-fors 2')
  })

  it('renders a move between group rows of the same box', () => {
    const html = render([
      block({
        fromGroup: { name: 'Look-fors', index: 3 },
        group: { name: 'Look-fors', index: 1 },
        op: 'moved',
      }),
    ])
    expect(html).toContain('Box 1.2, Look-fors 1: moved text from Box 1.2, Look-fors 3')
  })

  it('keeps edited and adds the move', () => {
    const html = render([block({ from: 2, op: 'edited', to: 3 })])
    expect(html).toContain('Box 1.2: edited text, moved from position 2 to 3')
  })

  it('leaves added and removed unchanged', () => {
    const added = render([block({ from: 2, op: 'added', to: 3 })])
    expect(added).toContain('Box 1.2: added text</span>')
    expect(added).not.toContain('position')
    const removed = render([block({ from: 2, op: 'removed', to: 3 })])
    expect(removed).toContain('Box 1.2: removed text</span>')
    expect(removed).not.toContain('position')
  })

  it('renders a 0.1.0 moved entry exactly as before', () => {
    const html = render([block({ op: 'moved' })])
    expect(html).toContain('Box 1.2: moved text</span>')
  })

  it('keeps the 0.1.0 group text for a string index', () => {
    const html = render([block({ group: { name: 'Look-fors', index: '2' }, op: 'moved' })])
    expect(html).toContain('Box 1.2, Look-fors 2: moved text</span>')
  })

  it('falls back to the line without the move for a malformed fromBox', () => {
    const malformed = ['Box 1.1', [], { label: 'x' }, { number: 5 }]
    for (const fromBox of malformed) {
      const html = render([block({ fromBox, op: 'moved' })])
      expect(html).toContain('Box 1.2: moved text</span>')
      const withPositions = render([block({ from: 2, fromBox, op: 'moved', to: 3 })])
      expect(withPositions).toContain('moved text from position 2 to 3')
    }
  })

  it('ignores unusable positions', () => {
    const unusable = [
      { from: 2, to: 2 },
      { from: 0, to: 1 },
      { from: '2', to: '3' },
      { from: 1.5, to: 2 },
      { from: 2 },
    ]
    for (const positions of unusable) {
      const html = render([block({ ...positions, op: 'moved' })])
      expect(html).toContain('moved text</span>')
    }
  })

  it('shows the word diff of a changed text field in an edited block', () => {
    const html = render([
      block({
        after: {
          id: 'b1',
          blockType: 'text',
          body: 'the slow fox',
          caption: 'same',
        },
        before: {
          id: 'b1',
          blockType: 'text',
          body: 'the quick fox',
          caption: 'same',
        },
        op: 'edited',
      }),
    ])
    expect(html).toContain('Box 1.2: edited text')
    expect(html).toContain('Body')
    expect(html).toContain('<del')
    expect(html).toContain('quick')
    expect(html).toContain('<ins')
    expect(html).toContain('slow')
    expect(html).not.toContain('Caption')
    expect(html).not.toContain('>id<')
    expect(html).not.toContain('Block type')
  })

  it('shows before → after for a value without spaces', () => {
    const html = render([
      block({
        after: { level: 2 },
        before: { level: 1 },
        op: 'edited',
      }),
    ])
    expect(html).toContain('Level: 1 → 2')
  })

  it('lists a field present on one side only', () => {
    const html = render([
      block({
        after: { alt: 'x' },
        before: {},
        op: 'edited',
      }),
    ])
    expect(html).toContain('Alt: empty → x')
  })

  it('renders only the line for a non-object before', () => {
    const cases = [
      { after: { body: 'x' }, before: 'text' },
      { after: { body: 'x' }, before: null },
      { after: [1], before: { body: 'x' } },
    ]
    for (const fields of cases) {
      const html = render([block({ ...fields, op: 'edited' })])
      expect(html).toContain('edited text</span>')
      expect(html.split('<ul').length - 1).toBe(1)
    }
  })

  it('renders only the line when no block field changed', () => {
    const html = render([
      block({
        after: { id: 'b2', blockType: 'text' },
        before: { id: 'b1', blockType: 'text' },
        op: 'edited',
      }),
    ])
    expect(html.split('<ul').length - 1).toBe(1)
  })

  it('hides a secret masked on both sides and keeps Shortened', () => {
    const html = render([
      block({
        after: { body: 'a c', token: SECRET_MASK },
        before: { body: 'a b', token: SECRET_MASK },
        op: 'edited',
        truncated: true,
      }),
    ])
    expect(html).toContain('Shortened')
    expect(html).toContain('Body')
    expect(html).not.toContain('Token')
  })

  it('does not list fields for added or removed blocks', () => {
    for (const op of ['added', 'removed'] as const) {
      const html = render([
        block({
          after: { body: 'b' },
          before: { body: 'a' },
          op,
        }),
      ])
      expect(html.split('<ul').length - 1).toBe(1)
    }
  })
})
