import { render } from 'preact'
import { lazy, Suspense } from 'preact/compat'

// Admin code (Firebase SDK, forms) lives in its own chunk and is never loaded on /q/*.
const AdminApp = lazy(() => import('./admin/AdminApp.js'))

export function App() {
  if (location.pathname === '/admin' || location.pathname.startsWith('/admin/')) {
    return (
      <Suspense fallback={<p>Loading…</p>}>
        <AdminApp />
      </Suspense>
    )
  }
  return <h1>Quiz</h1>
}

render(<App />, document.getElementById('app')!)
