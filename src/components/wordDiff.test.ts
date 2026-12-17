import { describe, expect, test } from 'vitest'

import { wordDiff } from './wordDiff.js'

describe('wordDiff', () => {
  test('equal strings are one same run', () => {
    expect(wordDiff('a b c', 'a b c')).toEqual([{ type: 'same', text: 'a b c' }])
  })

  test('marks a replaced word as removed then added', () => {
    expect(wordDiff('the quick fox', 'the slow fox')).toEqual([
      { type: 'same', text: 'the' },
      { type: 'remove', text: 'quick' },
      { type: 'add', text: 'slow' },
      { type: 'same', text: 'fox' },
    ])
  })

  test('handles additions at the end and removals at the start', () => {
    expect(wordDiff('b c', 'c d')).toEqual([
      { type: 'remove', text: 'b' },
      { type: 'same', text: 'c' },
      { type: 'add', text: 'd' },
    ])
  })

  test('ignores differences in whitespace only', () => {
    expect(wordDiff('a  b\n c', 'a b c')).toEqual([{ type: 'same', text: 'a b c' }])
  })

  test('empty sides', () => {
    expect(wordDiff('', 'a b')).toEqual([{ type: 'add', text: 'a b' }])
    expect(wordDiff('a b', '')).toEqual([{ type: 'remove', text: 'a b' }])
    expect(wordDiff('', '')).toEqual([])
  })

  test('very long inputs fall back to a whole replace', () => {
    const long = Array.from({ length: 2000 }, (_, i) => `w${i}`).join(' ')
    const other = Array.from({ length: 2000 }, (_, i) => `x${i}`).join(' ')
    expect(wordDiff(long, other)).toEqual([
      { type: 'remove', text: long },
      { type: 'add', text: other },
    ])
  })
})
