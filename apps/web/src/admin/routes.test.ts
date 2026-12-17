import { describe, expect, it } from 'vitest'
import { resolveRoute } from './routes.js'

describe('resolveRoute', () => {
  it('redirects signed-out visits of any other /admin route to /admin/signin', () => {
    for (const p of [
      '/admin',
      '/admin/',
      '/admin/quizzes/new',
      '/admin/quizzes/x/edit',
      '/admin/quizzes/x/import',
      '/admin/quizzes/x/questions',
      '/admin/quizzes/x/link',
      '/admin/quizzes/x/results',
      '/admin/zzz',
    ]) {
      expect(resolveRoute(p, false)).toEqual({ page: 'redirect', to: '/admin/signin' })
    }
  })

  it('shows sign-in and sign-up when signed out', () => {
    expect(resolveRoute('/admin/signin', false)).toEqual({ page: 'signin' })
    expect(resolveRoute('/admin/signup', false)).toEqual({ page: 'signup' })
  })

  it('sends signed-in users away from sign-in and sign-up', () => {
    expect(resolveRoute('/admin/signin', true)).toEqual({ page: 'redirect', to: '/admin' })
    expect(resolveRoute('/admin/signup', true)).toEqual({ page: 'redirect', to: '/admin' })
  })

  it('maps the signed-in pages', () => {
    expect(resolveRoute('/admin', true)).toEqual({ page: 'list' })
    expect(resolveRoute('/admin/', true)).toEqual({ page: 'list' })
    expect(resolveRoute('/admin/quizzes/new', true)).toEqual({ page: 'new' })
    expect(resolveRoute('/admin/quizzes/abc123/edit', true)).toEqual({
      page: 'edit',
      quizId: 'abc123',
    })
    expect(resolveRoute('/admin/quizzes/abc123/import', true)).toEqual({
      page: 'import',
      quizId: 'abc123',
    })
    expect(resolveRoute('/admin/quizzes/abc123/questions/', true)).toEqual({
      page: 'questions',
      quizId: 'abc123',
    })
    expect(resolveRoute('/admin/quizzes/abc123/link', true)).toEqual({
      page: 'link',
      quizId: 'abc123',
    })
    expect(resolveRoute('/admin/quizzes/abc123/other', true)).toEqual({
      page: 'redirect',
      to: '/admin',
    })
    expect(resolveRoute('/admin/nope', true)).toEqual({ page: 'redirect', to: '/admin' })
  })
})

describe('results route', () => {
  it('maps /admin/quizzes/:id/results to the results page', () => {
    expect(resolveRoute('/admin/quizzes/q%201/results', true)).toEqual({
      page: 'results',
      quizId: 'q 1',
    })
    expect(resolveRoute('/admin/quizzes/q1/results/', true)).toEqual({
      page: 'results',
      quizId: 'q1',
    })
  })
})
