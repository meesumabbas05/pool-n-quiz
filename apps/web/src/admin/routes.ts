export type Route =
  | { page: 'redirect'; to: string }
  | { page: 'signin' }
  | { page: 'signup' }
  | { page: 'list' }
  | { page: 'new' }
  | { page: 'edit'; quizId: string }
  | { page: 'link'; quizId: string }
  | { page: 'import'; quizId: string }
  | { page: 'questions'; quizId: string }
  | { page: 'results'; quizId: string }

/** Maps an /admin/* path to a page, applying the signed-in guard. */
export function resolveRoute(path: string, signedIn: boolean): Route {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path
  if (p === '/admin/signin' || p === '/admin/signup') {
    if (signedIn) return { page: 'redirect', to: '/admin' }
    return { page: p === '/admin/signin' ? 'signin' : 'signup' }
  }
  if (!signedIn) return { page: 'redirect', to: '/admin/signin' }
  if (p === '/admin') return { page: 'list' }
  if (p === '/admin/quizzes/new') return { page: 'new' }
  const m = /^\/admin\/quizzes\/([^/]+)\/(edit|import|questions|link|results)$/.exec(p)
  if (m) {
    return {
      page: m[2] as 'edit' | 'import' | 'questions' | 'link' | 'results',
      quizId: decodeURIComponent(m[1]!),
    }
  }
  return { page: 'redirect', to: '/admin' }
}
