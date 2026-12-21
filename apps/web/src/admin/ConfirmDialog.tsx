import { describeAction, MAX_REASON, type ConfirmState } from './results-actions.js'

const DESTRUCTIVE = new Set(['void', 'voidActive', 'voidAndGrant', 'disqualify', 'reject'])

/** The confirmation (with a reason box where the contract wants one) every mutating action goes through. */
export function ConfirmDialog(props: {
  state: ConfirmState
  onReason(reason: string): void
  onConfirm(): void
  onCancel(): void
}) {
  const { state } = props
  if (state.phase === 'idle') return null
  const view = describeAction(state.spec)
  const busy = state.phase === 'busy'
  const destructive = DESTRUCTIVE.has(state.spec.kind)
  return (
    <div class="overlay" role="presentation">
      <form
        class="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) props.onConfirm()
        }}
      >
        <h2 id="confirm-title">{view.title}</h2>
        <p>{view.body}</p>
        {view.reason !== 'none' && (
          <p>
            <label>
              {view.reasonLabel}
              <br />
              <textarea
                aria-label={view.reasonLabel}
                rows={3}
                cols={50}
                maxLength={MAX_REASON + 100}
                value={state.reason}
                disabled={busy}
                onInput={(e) => props.onReason((e.currentTarget as HTMLTextAreaElement).value)}
              />
            </label>
          </p>
        )}
        {state.error && (
          <p role="alert" class="error">
            {state.error}
          </p>
        )}
        <p class="actions">
          <button type="submit" class={destructive ? 'danger solid' : 'primary'} disabled={busy}>
            {busy ? 'Working…' : view.confirmLabel}
          </button>{' '}
          <button type="button" disabled={busy} onClick={props.onCancel}>
            Cancel
          </button>
        </p>
      </form>
    </div>
  )
}
