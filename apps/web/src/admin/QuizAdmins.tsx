import { useEffect, useState } from 'preact/hooks'
import { doc, onSnapshot } from 'firebase/firestore'
import { sendPasswordResetEmail } from 'firebase/auth'
import { addQuizAdmin, removeQuizAdmin } from './api.js'
import { toApiError } from './api-error.js'
import { auth, firestore } from './firebase.js'
import { toQuizRow, type QuizRow } from './quiz-doc.js'
import { messageFor } from './quiz-form.js'

/** Where invited admins sign in, for the "we emailed them" message. */
const signInUrl = () => `${window.location.origin}/admin`

type Note =
  | { kind: 'ok'; text: string }
  | { kind: 'mail-failed'; email: string; text: string }
  | { kind: 'error'; text: string }

function failureText(err: unknown): string {
  const e = toApiError(err)
  const code = e.errors[0]?.code ?? e.code
  if (code === 'owner_only') return 'Only the creator can add or remove admins.'
  return code === 'unknown' ? 'Action failed. Try again.' : messageFor(code)
}

/**
 * Stage H4 "Quiz admins" card on the quiz's edit page. The creator and every co-admin see the
 * list; only the creator gets the add box and the Remove buttons.
 */
export function QuizAdminsCard({ quizId, uid }: { quizId: string; uid: string }) {
  const [row, setRow] = useState<QuizRow | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Note | null>(null)
  const [removing, setRemoving] = useState<{ uid: string; email: string } | null>(null)

  useEffect(
    () =>
      onSnapshot(
        doc(firestore, 'quizzes', quizId),
        (s) => setRow(s.exists() ? toQuizRow(s.id, s.data() ?? {}) : null),
        () => setRow(null),
      ),
    [quizId],
  )

  if (!row) return null
  const isOwner = row.ownerUid === uid

  async function sendLink(to: string, added: string) {
    try {
      await sendPasswordResetEmail(auth, to)
      setNote({
        kind: 'ok',
        text: `${added} was added. We emailed them a link to set their password; they then sign in at ${signInUrl()}.`,
      })
    } catch {
      setNote({
        kind: 'mail-failed',
        email: to,
        text: `${added} was added, but we could not send the password email.`,
      })
    }
  }

  async function add(e: Event) {
    e.preventDefault()
    if (busy || email.trim() === '') return
    setBusy(true)
    setNote(null)
    try {
      const r = await addQuizAdmin(quizId, email)
      setEmail('')
      // A new account, or one whose email is not verified yet, must set a password through the link.
      if (r.created || !r.verified) await sendLink(r.email, r.email)
      else {
        setNote({
          kind: 'ok',
          text: `${r.email} was added. They can sign in at ${signInUrl()} with their existing password.`,
        })
      }
    } catch (err) {
      setNote({ kind: 'error', text: failureText(err) })
    } finally {
      setBusy(false)
    }
  }

  async function confirmRemove() {
    if (!removing) return
    setBusy(true)
    setNote(null)
    try {
      await removeQuizAdmin(quizId, removing.uid)
      setNote({ kind: 'ok', text: `${removing.email} was removed.` })
    } catch (err) {
      setNote({ kind: 'error', text: failureText(err) })
    } finally {
      setRemoving(null)
      setBusy(false)
    }
  }

  return (
    <section aria-label="Quiz admins" class="quiz-admins">
      <h2>Quiz admins</h2>
      <ul class="admin-list">
        <li>
          {row.ownerEmail ? (
            <>
              <span class="who" dir="ltr">
                {row.ownerEmail}
              </span>
              <span class="badge">Creator</span>
            </>
          ) : (
            <span class="who">Creator</span>
          )}
        </li>
        {row.admins.map((a) => (
          <li key={a.uid}>
            <span class="who" dir="ltr">
              {a.email || a.uid}
            </span>
            {!a.verified && <span class="badge warn">Waiting for them to set their password</span>}
            {isOwner && !a.verified && (
              <button
                type="button"
                class="small"
                disabled={busy}
                onClick={() => void sendLink(a.email, a.email)}
              >
                Send the link again
              </button>
            )}
            {isOwner && (
              <button
                type="button"
                class="small"
                disabled={busy}
                onClick={() => setRemoving({ uid: a.uid, email: a.email || a.uid })}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>

      {isOwner ? (
        <form class="add-admin" onSubmit={add}>
          <label>
            Admin email
            <input
              type="email"
              value={email}
              autoComplete="off"
              placeholder="name@example.com"
              onInput={(e) => setEmail(e.currentTarget.value)}
            />
          </label>
          <button type="submit" disabled={busy || email.trim() === ''}>
            Add admin
          </button>
        </form>
      ) : (
        <p class="note">Only the creator can add or remove admins.</p>
      )}

      {note?.kind === 'error' && (
        <p role="alert" class="error">
          {note.text}
        </p>
      )}
      {note?.kind === 'ok' && (
        <p role="status" class="notice">
          {note.text}
        </p>
      )}
      {note?.kind === 'mail-failed' && (
        <p role="alert" class="error">
          {note.text}{' '}
          <button type="button" class="small" onClick={() => void sendLink(note.email, note.email)}>
            Send the link again
          </button>
        </p>
      )}

      {removing && (
        <div class="overlay" role="presentation">
          <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="rm-admin-title">
            <h2 id="rm-admin-title">Remove admin</h2>
            <p>
              <span dir="ltr">{removing.email}</span> will lose access to this quiz at once.
            </p>
            <p class="dialog-acts">
              <button type="button" onClick={() => setRemoving(null)} disabled={busy}>
                Cancel
              </button>{' '}
              <button
                type="button"
                class="danger"
                onClick={() => void confirmRemove()}
                disabled={busy}
              >
                Remove
              </button>
            </p>
          </div>
        </div>
      )}
    </section>
  )
}
