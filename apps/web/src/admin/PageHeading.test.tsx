import { render, screen } from '@testing-library/preact'
import { describe, expect, it } from 'vitest'
import { PageHeading } from './PageHeading.js'

describe('PageHeading', () => {
  it('names the page in the h1 and puts the quiz title in a clamped subtitle with the full text on hover', () => {
    const title = 'A very long quiz title '.repeat(8).trim()
    render(<PageHeading name="Results" quizTitle={title} />)
    expect(screen.getByRole('heading', { name: 'Results' })).toBeTruthy()
    const sub = screen.getByText(title)
    expect(sub.getAttribute('title')).toBe(title)
    expect(sub.className).toContain('clamp2')
    expect(sub.getAttribute('dir')).toBe('ltr')
  })

  it('an Urdu quiz title is rtl', () => {
    render(<PageHeading name="Questions" quizTitle="اردو کوئز کا عنوان" />)
    const sub = screen.getByText('اردو کوئز کا عنوان')
    expect(sub.getAttribute('dir')).toBe('rtl')
    expect(sub.getAttribute('lang')).toBe('ur')
  })
})
