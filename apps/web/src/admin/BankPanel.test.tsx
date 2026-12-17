import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/preact'
import { BankPanel } from './BankPanel.js'

const config = {
  categories: [
    { id: 'a', name: 'Fiqh', count: 3 },
    { id: 'b', name: 'Seerah', count: 2 },
  ],
  rules: { newNameOnSamePhone: 'auto' as const, autoNamesPerPhone: 3, defaultCountryCode: '92' },
}

describe('BankPanel (FR-3)', () => {
  it('shows active size vs count x names per phone and warns only for short banks', () => {
    const questions = [
      ...Array.from({ length: 9 }, () => ({ categoryId: 'a', active: true })),
      ...Array.from({ length: 5 }, () => ({ categoryId: 'b', active: true })),
      { categoryId: 'b', active: false },
    ]
    render(<BankPanel config={config} questions={questions} />)
    const fiqh = document.querySelector('[data-category="a"]') as HTMLElement
    const seerah = document.querySelector('[data-category="b"]') as HTMLElement
    expect(
      within(fiqh)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['Fiqh', '9', '9', '0', ''])
    expect(within(fiqh).queryByRole('status')).toBeNull()
    expect(
      within(seerah)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['Seerah', '5', '6', '1', 'Bank too small'])
    expect(screen.getAllByRole('status')).toHaveLength(1)
  })
})
