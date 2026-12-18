import { describe, expect, it } from 'vitest'
import { scriptOf, textAttrs } from './script.js'

describe('scriptOf (first letter decides)', () => {
  it('detects Arabic-script text (Urdu), including presentation forms', () => {
    expect(scriptOf('جنرل نالج کوئز')).toBe('arabic')
    expect(scriptOf('ݐ test')).toBe('arabic') // U+0750 block
    expect(scriptOf('\uFB56 x')).toBe('arabic') // U+FB50 block
    expect(scriptOf('\uFE8E')).toBe('arabic') // U+FE70 block
  })
  it('treats Latin text as latin, also with digits, marks or Arabic words later on', () => {
    expect(scriptOf('General Knowledge Quiz')).toBe('latin')
    expect(scriptOf('Quiz 2 کوئز')).toBe('latin')
    expect(scriptOf('Pakistan ka sab se uncha pahar')).toBe('latin')
  })
  it('skips leading digits, spaces and punctuation', () => {
    expect(scriptOf('  (1) پاکستان')).toBe('arabic')
    expect(scriptOf('  7. What?')).toBe('latin')
  })
  it('falls back to latin when there is no letter', () => {
    expect(scriptOf('')).toBe('latin')
    expect(scriptOf('123 ?!')).toBe('latin')
  })
})

describe('textAttrs', () => {
  it('gives rtl and lang ur for Arabic script, ltr and lang en for Latin', () => {
    expect(textAttrs('کوئز')).toEqual({ dir: 'rtl', lang: 'ur' })
    expect(textAttrs('Quiz')).toEqual({ dir: 'ltr', lang: 'en' })
  })
})
