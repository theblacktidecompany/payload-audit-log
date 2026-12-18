import { describe, expect, it } from 'vitest'

import { fieldLabel } from './labels.js'

describe('fieldLabel', () => {
  it('humanises field keys', () => {
    expect(fieldLabel('imageAlt')).toBe('Image alt')
    expect(fieldLabel('look_fors')).toBe('Look fors')
    expect(fieldLabel('caption')).toBe('Caption')
    expect(fieldLabel('url2')).toBe('Url 2')
    expect(fieldLabel('título')).toBe('Título')
    expect(fieldLabel('imageÁlt')).toBe('Image ált')
    expect(fieldLabel('')).toBe('')
  })
})
