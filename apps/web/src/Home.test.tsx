import { render, screen } from '@testing-library/preact'
import { describe, expect, it } from 'vitest'
import { Home } from './Home.js'

describe('Home (the bare site address)', () => {
  it('tells candidates to use their QR code or quiz link, in English and Urdu', () => {
    render(<Home />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome to the quiz')
    expect(screen.getByText(/scan the QR code or open the quiz link/i)).toBeTruthy()
    const ur = screen.getByText(/کیو آر کوڈ/)
    expect(ur.closest('[lang="ur"]')?.getAttribute('dir')).toBe('rtl')
  })

  it('links organisers to the admin sign-in', () => {
    render(<Home />)
    expect(screen.getByRole('link', { name: /organisers: sign in/i }).getAttribute('href')).toBe(
      '/admin',
    )
  })
})
