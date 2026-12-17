import { beforeEach, describe, expect, it } from 'vitest'
import { ensureUrduFont, URDU_FONT_CSS } from './font.js'

describe('Urdu web font (E1)', () => {
  beforeEach(() => document.head.replaceChildren())

  it('declares nothing until it is asked for', () => {
    expect(document.head.querySelector('style#urdu-font')).toBeNull()
  })

  it('injects the self-hosted @font-face once, with font-display: swap', () => {
    ensureUrduFont(document)
    ensureUrduFont(document)
    const styles = document.head.querySelectorAll('style#urdu-font')
    expect(styles).toHaveLength(1)
    expect(styles[0]!.textContent).toBe(URDU_FONT_CSS)
    expect(URDU_FONT_CSS).toContain('font-display:swap')
    expect(URDU_FONT_CSS).toContain("url('/fonts/noto-nastaliq-urdu-arabic-400.woff2')")
    expect(URDU_FONT_CSS).not.toMatch(/https?:/)
  })
})
