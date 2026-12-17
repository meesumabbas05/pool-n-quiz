import { useMemo } from 'preact/hooks'
import { functions } from '../firebase-core.js'
import { createCandidateApi } from './api.js'
import { createFlow } from './flow.js'
import { NotFoundScreen } from './screens.js'
import { QuizView } from './QuizView.js'
import { slugFromPath } from './route.js'
import { createAttemptStore } from './store.js'

function Quiz({ slug }: { slug: string }) {
  const flow = useMemo(
    () =>
      createFlow({
        slug,
        api: createCandidateApi(functions),
        store: createAttemptStore(slug, window.localStorage),
      }),
    [slug],
  )
  return <QuizView flow={flow} />
}

/** Entry point of the lazily loaded candidate chunk, mounted for /q/:slug. */
export default function CandidateApp({ path }: { path: string }) {
  const slug = slugFromPath(path)
  if (slug === null) {
    return (
      <div class="cq" lang="en" dir="ltr">
        <NotFoundScreen lang="en" />
      </div>
    )
  }
  return <Quiz slug={slug} />
}
