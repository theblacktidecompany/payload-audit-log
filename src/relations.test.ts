import { describe, expect, it } from 'vitest'

import { normaliseRelations } from './relations.js'

describe('normaliseRelations', () => {
  it('reduces single relationships and uploads to ids and leaves missing values alone', () => {
    const fields = [
      { name: 'author', type: 'relationship', relationTo: 'users' },
      { name: 'cover', type: 'upload', relationTo: 'media' },
      { name: 'bare', type: 'relationship', relationTo: 'users' },
      { name: 'empty', type: 'relationship', relationTo: 'users' },
      { name: 'undefined', type: 'relationship', relationTo: 'users' },
      { name: 'missing', type: 'relationship', relationTo: 'users' },
    ]
    const doc = {
      id: 1,
      author: { id: 7, name: 'Ada' },
      bare: 5,
      cover: { id: 'm1', filename: 'a.png' },
      empty: null,
      extra: { nested: true },
      undefined,
    }
    const result = normaliseRelations(doc, fields)
    expect(result).toEqual({
      id: 1,
      author: 7,
      bare: 5,
      cover: 'm1',
      empty: null,
      extra: { nested: true },
      undefined,
    })
    expect(result).not.toHaveProperty('missing')
  })

  it('reduces hasMany arrays and leaves non-arrays untouched', () => {
    const fields = [
      { name: 'roles', type: 'relationship', hasMany: true, relationTo: 'roles' },
      { name: 'bare', type: 'relationship', hasMany: true, relationTo: 'roles' },
      { name: 'notArray', type: 'relationship', hasMany: true, relationTo: 'roles' },
      { name: 'empty', type: 'relationship', hasMany: true, relationTo: 'roles' },
    ]
    const doc = {
      bare: [3, '4'],
      empty: null,
      notArray: 'x',
      roles: [
        { id: 3, name: 'SME author' },
        { id: 4, name: 'Other' },
      ],
    }
    expect(normaliseRelations(doc, fields)).toEqual({
      bare: [3, '4'],
      empty: null,
      notArray: 'x',
      roles: [3, 4],
    })
  })

  it('reduces polymorphic single and hasMany relationships and leaves malformed values', () => {
    const fields = [
      { name: 'related', type: 'relationship', relationTo: ['users', 'teams'] },
      { name: 'relatedMany', type: 'relationship', hasMany: true, relationTo: ['users', 'teams'] },
      { name: 'malformed', type: 'relationship', relationTo: ['users', 'teams'] },
      {
        name: 'malformedMany',
        type: 'relationship',
        hasMany: true,
        relationTo: ['users', 'teams'],
      },
    ]
    const doc = {
      malformed: { relationTo: 'users' },
      malformedMany: 'plain',
      related: { relationTo: 'users', value: { id: 7, name: 'Ada' } },
      relatedMany: [
        { relationTo: 'users', value: { id: 7, name: 'Ada' } },
        { relationTo: 'teams', value: 9 },
        'unexpected',
      ],
    }
    expect(normaliseRelations(doc, fields)).toEqual({
      malformed: { relationTo: 'users' },
      malformedMany: 'plain',
      related: { relationTo: 'users', value: 7 },
      relatedMany: [
        { relationTo: 'users', value: 7 },
        { relationTo: 'teams', value: 9 },
        'unexpected',
      ],
    })
  })

  it('walks into arrays and named groups', () => {
    const fields = [
      {
        name: 'items',
        type: 'array',
        fields: [
          { name: 'reviewer', type: 'relationship', relationTo: 'users' },
          { name: 'tags', type: 'relationship', hasMany: true, relationTo: 'tags' },
        ],
      },
      {
        name: 'owner',
        type: 'group',
        fields: [
          { name: 'user', type: 'relationship', relationTo: 'users' },
          { name: 'avatar', type: 'upload', relationTo: 'media' },
        ],
      },
    ]
    const doc = {
      items: [
        {
          id: 'i1',
          reviewer: { id: 7, name: 'Ada' },
          tags: [
            { id: 3, name: 'SME author' },
            { id: 4, name: 'Other' },
          ],
        },
        {
          id: 'i2',
          reviewer: 8,
          tags: [],
        },
      ],
      owner: {
        avatar: { id: 'm2', filename: 'b.png' },
        user: { id: 7, name: 'Ada' },
      },
    }
    expect(normaliseRelations(doc, fields)).toEqual({
      items: [
        { id: 'i1', reviewer: 7, tags: [3, 4] },
        { id: 'i2', reviewer: 8, tags: [] },
      ],
      owner: { avatar: 'm2', user: 7 },
    })
  })

  it('walks flat fields inside unnamed groups, rows and collapsibles', () => {
    const fields = [
      {
        type: 'group',
        fields: [{ name: 'flatGroup', type: 'relationship', relationTo: 'users' }],
      },
      {
        type: 'row',
        fields: [{ name: 'flatRow', type: 'relationship', relationTo: 'users' }],
      },
      {
        type: 'collapsible',
        fields: [{ name: 'flatCollapsible', type: 'relationship', relationTo: 'users' }],
      },
    ]
    const doc = {
      flatCollapsible: { id: 3, name: 'C' },
      flatGroup: { id: 1, name: 'A' },
      flatRow: { id: 2, name: 'B' },
    }
    expect(normaliseRelations(doc, fields)).toEqual({
      flatCollapsible: 3,
      flatGroup: 1,
      flatRow: 2,
    })
  })

  it('walks named and unnamed tabs', () => {
    const fields = [
      {
        type: 'tabs',
        tabs: [
          {
            name: 'meta',
            fields: [{ name: 'editor', type: 'relationship', relationTo: 'users' }],
          },
          {
            fields: [{ name: 'flatTab', type: 'relationship', relationTo: 'users' }],
          },
        ],
      },
    ]
    const doc = {
      flatTab: { id: 6, name: 'F' },
      meta: { editor: { id: 5, name: 'E' } },
    }
    expect(normaliseRelations(doc, fields)).toEqual({
      flatTab: 6,
      meta: { editor: 5 },
    })
  })

  it('walks inline blocks and leaves unknown block types unchanged', () => {
    const fields = [
      {
        name: 'layout',
        type: 'blocks',
        blocks: [
          {
            slug: 'hero',
            fields: [
              { name: 'image', type: 'relationship', relationTo: 'media' },
              { name: 'cta', type: 'relationship', relationTo: 'links' },
            ],
          },
        ],
      },
    ]
    const doc = {
      layout: [
        {
          blockType: 'hero',
          cta: { id: 4, label: 'Go' },
          image: { id: 'm1', url: '/a.png' },
        },
        {
          blockType: 'unknown',
          image: { id: 'm2', url: '/b.png' },
        },
      ],
    }
    expect(normaliseRelations(doc, fields)).toEqual({
      layout: [
        { blockType: 'hero', cta: 4, image: 'm1' },
        { blockType: 'unknown', image: { id: 'm2', url: '/b.png' } },
      ],
    })
  })

  it('resolves blockReferences and string block slugs from the blocks argument', () => {
    const fields = [
      {
        name: 'sections',
        type: 'blocks',
        blockReferences: ['quote'],
      },
      {
        name: 'refs',
        type: 'blocks',
        blocks: ['quote'],
      },
    ]
    const blocks = [
      {
        slug: 'quote',
        fields: [{ name: 'source', type: 'relationship', relationTo: 'users' }],
      },
    ]
    const doc = {
      refs: [{ blockType: 'quote', source: { id: 8, name: 'Grace' } }],
      sections: [{ blockType: 'quote', source: { id: 7, name: 'Ada' } }],
    }
    expect(normaliseRelations(doc, fields, blocks)).toEqual({
      refs: [{ blockType: 'quote', source: 8 }],
      sections: [{ blockType: 'quote', source: 7 }],
    })
  })

  it('does not mutate the input and returns a deep copy', () => {
    const fields = [
      { name: 'author', type: 'relationship', relationTo: 'users' },
      {
        name: 'items',
        type: 'array',
        fields: [{ name: 'reviewer', type: 'relationship', relationTo: 'users' }],
      },
    ]
    const doc = {
      id: 1,
      author: { id: 7, name: 'Ada' },
      extra: { nested: { list: [1, 2] } },
      items: [{ id: 'i1', reviewer: { id: 8, name: 'Grace' } }],
    }
    const snapshot = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>
    const result = normaliseRelations(doc, fields)
    expect(doc).toEqual(snapshot)
    expect(result).not.toBe(doc)
    expect(result.extra).not.toBe(doc.extra)
    expect(result.items).not.toBe(doc.items)
  })
})
