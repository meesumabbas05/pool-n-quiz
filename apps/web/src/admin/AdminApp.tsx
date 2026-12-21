import { ensureUrduFont } from '../candidate/font.js'
import { lazy, Suspense } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { onIdTokenChanged, signOut, type User } from 'firebase/auth'
import { auth } from './firebase.js'
import { ensureAdmin } from './api.js'
import { refreshSession } from './session.js'
import { resolveRoute } from './routes.js'
import { SignIn, SignUp } from './Auth.js'
import { QuizList } from './QuizList.js'
import { EditQuiz, NewQuiz } from './QuizEditor.js'
import { QuestionBank } from './QuestionBank.js'
import { QuizLink } from './QuizLink.js'
import { link, navigate, usePath } from '../router.js'
import './admin.css'

// The import wizard (and SheetJS, which it loads on demand) is only fetched on its own route.
const ImportPage = lazy(() => import('./ImportWizard.js').then((m) => ({ default: m.ImportPage })))
// Results (grading UI, export, drawer) and SheetJS for the XLSX export stay out of the main admin chunk.
const ResultsRoute = lazy(() =>
  import('./ResultsPage.js').then((m) => ({ default: m.ResultsPage })),
)

/** Entry point of the lazily loaded /admin chunk. */
export default function AdminApp() {
  const path = usePath()
  // Arabic-script free text (quiz titles, questions) is set in Nastaliq; the files load only when it is shown.
  useEffect(() => ensureUrduFont(), [])
  // undefined = auth state not known yet
  const [user, setUser] = useState<User | null | undefined>(undefined)
  // onIdTokenChanged fires on token refreshes too, with the same User object, so a counter forces
  // the re-render that re-reads user.emailVerified (e.g. after the invited person set a password).
  const [, setTokenTick] = useState(0)
  const restored = useRef<string | null>(null)
  useEffect(
    () =>
      onIdTokenChanged(auth, (u) => {
        setUser(u)
        setTokenTick((n) => n + 1)
        if (!u) restored.current = null
        else if (restored.current !== u.uid) {
          // Session restored (page load): refresh the account and co-admin flags once.
          restored.current = u.uid
          void refreshSession(u, ensureAdmin)
        }
      }),
    [],
  )

  const route = user === undefined ? null : resolveRoute(path, user !== null)
  useEffect(() => {
    if (route?.page === 'redirect') navigate(route.to, true)
  }, [route?.page === 'redirect' ? route.to : null, path])

  if (!route || route.page === 'redirect') {
    return (
      <div class="adm">
        <Bar />
        <Loading />
      </div>
    )
  }

  const kind = route.page === 'signin' || route.page === 'signup' ? ' auth' : ''
  return (
    <div class="adm">
      <Bar user={user} />
      <main class={`adm-main${route.page === 'results' ? ' wide' : ''}${kind}`}>
        {route.page === 'signin' && <SignIn />}
        {route.page === 'signup' && <SignUp />}
        {user && route.page === 'list' && <QuizList uid={user.uid} verified={user.emailVerified} />}
        {route.page === 'new' && <NewQuiz />}
        {route.page === 'edit' && user && <EditQuiz quizId={route.quizId} uid={user.uid} />}
        {route.page === 'questions' && <QuestionBank quizId={route.quizId} />}
        {route.page === 'link' && <QuizLink quizId={route.quizId} />}
        {route.page === 'results' && (
          <Suspense fallback={<Loading />}>
            <ResultsRoute quizId={route.quizId} />
          </Suspense>
        )}
        {route.page === 'import' && (
          <Suspense fallback={<Loading />}>
            <ImportPage quizId={route.quizId} />
          </Suspense>
        )}
      </main>
    </div>
  )
}

function Loading() {
  return (
    <p class="adm-loading" role="status">
      <span class="adm-spin" aria-hidden="true" />
      Loading…
    </p>
  )
}

/** Teal top bar: small logo, product name, and (when signed in) the admin's name with Sign out. */
function Bar({ user }: { user?: User | null }) {
  return (
    <header class="adm-bar">
      <div class="adm-bar-in">
        <a class="adm-brand" href="/admin" onClick={link}>
          <img src="/brand/logo-96.webp" width={38} height={38} alt="Bahar-e-Danish" />
          <span>
            Bahar-e-Danish
            <small>Quiz Admin</small>
          </span>
        </a>
        {user && (
          <div class="adm-who">
            <span class="who-name" dir="auto" title={user.displayName ?? user.email ?? ''}>
              {user.displayName ?? user.email}
            </span>
            <button type="button" onClick={() => signOut(auth)}>
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
