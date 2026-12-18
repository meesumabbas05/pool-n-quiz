import { render } from 'preact'
import { lazy, Suspense } from 'preact/compat'
import { isCandidatePath } from './candidate/route.js'
import './theme.css'
import { Home } from './Home.js'

// Admin code (Firebase SDK, forms) lives in its own chunk and is never loaded on /q/*.
const AdminApp = lazy(() => import('./admin/AdminApp.js'))
// The candidate screens are a chunk of their own too, so the entry stays tiny and /admin never fetches them.
const CandidateApp = lazy(() => import('./candidate/CandidateApp.js'))

export function App() {
  if (location.pathname === '/admin' || location.pathname.startsWith('/admin/')) {
    return (
      <Suspense fallback={<p>Loading…</p>}>
        <AdminApp />
      </Suspense>
    )
  }
  if (isCandidatePath(location.pathname)) {
    return (
      <Suspense fallback={null}>
        <CandidateApp path={location.pathname} />
      </Suspense>
    )
  }
  return <Home />
}

render(<App />, document.getElementById('app')!)
