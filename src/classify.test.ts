import { describe, expect, it } from 'vitest'

import type { WriteFacts } from './classify.js'

import { classifyWrite, stateOf } from './classify.js'

const facts = (over: Partial<WriteFacts> = {}): WriteFacts => ({
  doc: {},
  hasDrafts: false,
  intent: { draft: false, restoreVersion: false, unpublish: false },
  operation: 'update',
  previous: {},
  ...over,
})

describe('classifyWrite', () => {
  it('rule 1: restore intent is version_restored', () => {
    expect(
      classifyWrite(
        facts({
          intent: { draft: false, restoreVersion: true, unpublish: true },
          operation: 'create',
        }),
      ),
    ).toBe('version_restored')
  })

  it('rule 2: create with drafts on and draft status is draft_saved', () => {
    expect(
      classifyWrite(
        facts({ doc: { _status: 'draft' }, hasDrafts: true, operation: 'create', previous: null }),
      ),
    ).toBe('draft_saved')
  })

  it('rule 2: create otherwise is created', () => {
    expect(classifyWrite(facts({ operation: 'create', previous: null }))).toBe('created')
  })

  it('rule 2: create of a published doc with drafts off is created', () => {
    expect(
      classifyWrite(facts({ doc: { _status: 'published' }, operation: 'create', previous: null })),
    ).toBe('created')
  })

  it('rule 2: create with drafts on and published status is created', () => {
    expect(
      classifyWrite(
        facts({
          doc: { _status: 'published' },
          hasDrafts: true,
          operation: 'create',
          previous: null,
        }),
      ),
    ).toBe('created')
  })

  it('rule 3: deletedAt set is trashed', () => {
    expect(
      classifyWrite(
        facts({ doc: { deletedAt: '2026-01-01T00:00:00Z' }, previous: { deletedAt: null } }),
      ),
    ).toBe('trashed')
  })

  it('rule 3: null previous counts as not trashed', () => {
    expect(
      classifyWrite(facts({ doc: { deletedAt: '2026-01-01T00:00:00Z' }, previous: null })),
    ).toBe('trashed')
  })

  it('rule 3: deletedAt cleared is restored_from_trash', () => {
    expect(
      classifyWrite(
        facts({ doc: { deletedAt: null }, previous: { deletedAt: '2026-01-01T00:00:00Z' } }),
      ),
    ).toBe('restored_from_trash')
  })

  it('rule 3: empty string deletedAt counts as empty', () => {
    expect(
      classifyWrite(
        facts({ doc: { deletedAt: '' }, previous: { deletedAt: '2026-01-01T00:00:00Z' } }),
      ),
    ).toBe('restored_from_trash')
  })

  it('rule 4: unpublish intent is unpublished', () => {
    expect(
      classifyWrite(
        facts({
          doc: { _status: 'draft' },
          hasDrafts: true,
          intent: { draft: false, restoreVersion: false, unpublish: true },
        }),
      ),
    ).toBe('unpublished')
  })

  it('rule 5: drafts on and published status is published', () => {
    expect(classifyWrite(facts({ doc: { _status: 'published' }, hasDrafts: true }))).toBe(
      'published',
    )
  })

  it('rule 5: intent.draft with published status is draft_saved', () => {
    expect(
      classifyWrite(
        facts({
          doc: { _status: 'published' },
          hasDrafts: true,
          intent: { draft: true, restoreVersion: false, unpublish: false },
        }),
      ),
    ).toBe('draft_saved')
  })

  it('rule 6: drafts on is draft_saved', () => {
    expect(classifyWrite(facts({ doc: { _status: 'draft' }, hasDrafts: true }))).toBe(
      'draft_saved',
    )
  })

  it('rule 6: saving a draft on a published record is draft_saved', () => {
    expect(
      classifyWrite(
        facts({
          doc: { _status: 'draft' },
          hasDrafts: true,
          intent: { draft: true, restoreVersion: false, unpublish: false },
          previous: { _status: 'published' },
        }),
      ),
    ).toBe('draft_saved')
  })

  it('rule 7: otherwise updated', () => {
    expect(classifyWrite(facts())).toBe('updated')
  })
})

describe('stateOf', () => {
  it('returns null for a null doc', () => {
    expect(stateOf(null)).toBeNull()
  })

  it('reads status and ignores the version number without a field', () => {
    expect(stateOf({ _status: 'draft', version: 3 })).toEqual({
      status: 'draft',
      versionNumber: null,
    })
  })

  it('reads the version number from the given field', () => {
    expect(stateOf({ _status: 'published', rev: 4 }, 'rev')).toEqual({
      status: 'published',
      versionNumber: 4,
    })
  })

  it('gives null for a missing status or non-numeric version', () => {
    expect(stateOf({ rev: '4' }, 'rev')).toEqual({ status: null, versionNumber: null })
  })
})
