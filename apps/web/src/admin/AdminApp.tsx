import { lazy, Suspense } from 'preact/compat'
import { useEffect, useState } from 'preact/hooks'
import { onAuthStateChanged, signOut, type User } from 'firebase/auth'
import { auth } from './firebase.js'
import { resolveRoute } from './routes.js'
import { SignIn, SignUp } from './Auth.js'
import { QuizList } from './QuizList.js'
import { EditQuiz, NewQuiz } from './QuizEditor.js'
import { QuestionBank } from './QuestionBank.js'
import { QuizLink } from './QuizLink.js'
import { navigate, usePath } from '../router.js'

// The import wizard (and SheetJS, which it loads on demand) is only fetched on its own route.
const ImportPage = lazy(() => import('./ImportWizard.js').then((m) => ({ default: m.ImportPage })))
// Results (grading UI, export, drawer) and SheetJS for the XLSX export stay out of the main admin chunk.
const ResultsRoute = lazy(() =>
  import('./ResultsPage.js').then((m) => ({ default: m.ResultsPage })),
)

const STYLE = `.error{color:#b00020}.badge{background:#eee;border-radius:4px;padding:0 .4em;font-size:.85em}
.sum.bad{color:#b00020}.sum.ok{color:#1b6e2d}.note{color:#555}form label{display:block;margin:.4em 0}
fieldset{margin:1em 0}.category{margin:.3em 0}.badge.warn{background:#fde7e9;color:#b00020}
.correct{background:#d6f5dc}table{border-collapse:collapse}td,th{padding:.2em .5em;text-align:start}`

/** Entry point of the lazily loaded /admin chunk. */
export default function AdminApp() {
  const path = usePath()
  // undefined = auth state not known yet
  const [user, setUser] = useState<User | null | undefined>(undefined)
  useEffect(() => onAuthStateChanged(auth, setUser), [])

  const route = user === undefined ? null : resolveRoute(path, user !== null)
  useEffect(() => {
    if (route?.page === 'redirect') navigate(route.to, true)
  }, [route?.page === 'redirect' ? route.to : null, path])

  if (!route || route.page === 'redirect') return <p>Loading…</p>

  return (
    <main
      style={`max-width:${route.page === 'results' ? '96rem' : '48rem'};margin:0 auto;padding:1rem`}
    >
      <style>{STYLE}</style>
      {user && (
        <p>
          {user.displayName ?? user.email}{' '}
          <button type="button" onClick={() => signOut(auth)}>
            Sign out
          </button>
        </p>
      )}
      {route.page === 'signin' && <SignIn />}
      {route.page === 'signup' && <SignUp />}
      {user && route.page === 'list' && <QuizList uid={user.uid} />}
      {route.page === 'new' && <NewQuiz />}
      {route.page === 'edit' && <EditQuiz quizId={route.quizId} />}
      {route.page === 'questions' && <QuestionBank quizId={route.quizId} />}
      {route.page === 'link' && <QuizLink quizId={route.quizId} />}
      {route.page === 'results' && (
        <Suspense fallback={<p>Loading…</p>}>
          <ResultsRoute quizId={route.quizId} />
        </Suspense>
      )}
      {route.page === 'import' && (
        <Suspense fallback={<p>Loading…</p>}>
          <ImportPage quizId={route.quizId} />
        </Suspense>
      )}
    </main>
  )
}
