import { describe, expect, it } from 'vitest'

import { contextLabel, FIELD_OPTIONS, fieldLabel } from './labels.js'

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

describe('contextLabel', () => {
  it('labels the custom API context and its filter option', () => {
    expect(contextLabel('api')).toBe('Custom API')
    expect(contextLabel('system')).toBe('System')
    expect(FIELD_OPTIONS.context?.api).toBe('Custom API')
  })
})
