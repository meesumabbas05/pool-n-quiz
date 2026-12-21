import { useState } from 'preact/hooks'
import { cloneElement, type ComponentChildren, type VNode } from 'preact'
import { LIMITS, type Lang, type QuizConfig } from '@quiz/shared'
import { toApiError } from './api-error.js'
import {
  ageLimitToSave,
  categorySum,
  emptyAgeLimit,
  emptyNumberErrors,
  FIELD_LABELS,
  messageFor,
  newCategoryId,
  sumMatches,
  type FieldError,
} from './quiz-form.js'

type Props = {
  mode: 'create' | 'edit'
  initial: QuizConfig
  /** True once the quiz has started: scoring and count fields become read-only. */
  locked: boolean
  onSave: (config: QuizConfig) => Promise<void>
}

const LANGS: { id: Lang; label: string }[] = [
  { id: 'ur', label: 'Urdu' },
  { id: 'en', label: 'English' },
  { id: 'ro', label: 'Roman Urdu' },
]

const LOCKED = 'Locked: attempts have started'

/** Small lock icon and reason next to a label whose field cannot be edited (docs/ui-audit.md A9). */
function LockNote({ why = LOCKED, id }: { why?: string; id?: string }) {
  return (
    <small class="lock-note" id={id} title={why}>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
        <path
          fill="currentColor"
          d="M8 1a3.5 3.5 0 0 0-3.5 3.5V6H4a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-.5V4.5A3.5 3.5 0 0 0 8 1Zm-2 3.5a2 2 0 1 1 4 0V6H6V4.5Z"
        />
      </svg>{' '}
      Locked<span class="sr-only">{why.replace(/^Locked/, '')}</span>
    </small>
  )
}

/** Number text box that keeps what the user typed ("0.") while reporting the parsed value. */
function NumberInput(props: {
  label: string
  value: number
  onChange: (n: number) => void
  readOnly?: boolean
  disabled?: boolean
  step?: string
  'aria-describedby'?: string
}) {
  const [text, setText] = useState(Number.isNaN(props.value) ? '' : String(props.value))
  // Re-sync when the parent changes the value to something the text no longer represents.
  const parsed = text.trim() === '' ? NaN : Number(text)
  const shown =
    Object.is(parsed, props.value) || parsed === props.value ? text : String(props.value)
  return (
    <input
      type="number"
      aria-label={props.label}
      aria-describedby={props['aria-describedby']}
      step={props.step ?? 'any'}
      value={Number.isNaN(props.value) && text.trim() === '' ? '' : shown}
      readOnly={props.readOnly}
      disabled={props.disabled}
      onInput={(e) => {
        const t = (e.currentTarget as HTMLInputElement).value
        setText(t)
        props.onChange(t.trim() === '' ? NaN : Number(t))
      }}
    />
  )
}

export function QuizForm({ mode, initial, locked, onSave }: Props) {
  const [config, setConfig] = useState<QuizConfig>(initial)
  const [errors, setErrors] = useState<FieldError[]>([])
  const [banner, setBanner] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const patch = (p: Partial<QuizConfig>) => setConfig((c) => ({ ...c, ...p }))
  const age = config.ageLimit ?? emptyAgeLimit()
  const patchAge = (p: Partial<typeof age>) => patch({ ageLimit: { ...age, ...p } })
  const sum = categorySum(config.categories)
  const matches = sumMatches(config)
  const frozen = locked

  const errs = (field: string) =>
    errors
      .filter((e) => e.field === field)
      .map((e) => (
        <p class="error" data-field={field} key={e.code}>
          {messageFor(e.code)}
        </p>
      ))

  async function submit(e: Event) {
    e.preventDefault()
    if (!matches || saving) return
    const empty = emptyNumberErrors(config)
    if (empty.length > 0) {
      setErrors(empty)
      setBanner('Some fields need fixing.')
      setSaved(false)
      return
    }
    setErrors([])
    setBanner(null)
    setSaved(false)
    setSaving(true)
    try {
      await onSave({ ...config, ageLimit: ageLimitToSave(config.ageLimit) })
      setSaved(true)
    } catch (err) {
      const api = toApiError(err)
      if (api.code === 'validation_failed') {
        setErrors(api.errors)
        setBanner('Some fields need fixing.')
      } else if (api.code === 'slug_taken') {
        setErrors([{ field: 'slug', code: 'slug_taken' }])
      } else if (api.code === 'locked_fields') {
        const names = api.fields.map((f) => FIELD_LABELS[f] ?? f).join(', ')
        setBanner(`These fields are locked because attempts have started: ${names}.`)
      } else if (api.code === 'unknown' || api.code === 'internal') {
        setBanner('Could not save. Check your connection and try again.')
      } else {
        setBanner(`Could not save (${api.code}).`)
      }
    } finally {
      setSaving(false)
    }
  }

  const field = (
    label: string,
    input: ComponentChildren,
    errorField?: string,
    lockedField?: string | false,
    describedBy?: string,
  ) => {
    // The lock reason is read with the field: aria-describedby points at the note (or at an
    // existing explanation such as the slug note), and the note sits inside the label row.
    const lockId = `lock-${label.replace(/\W+/g, '-').toLowerCase()}`
    const shown = lockedField
      ? cloneElement(input as VNode<Record<string, unknown>>, {
          'aria-describedby': describedBy ?? lockId,
        })
      : input
    return (
      <div class={lockedField ? 'field locked' : 'field'}>
        <label>
          <span class="lbl-row">
            <span>{label}</span>
            {lockedField && <LockNote why={lockedField} id={describedBy ? undefined : lockId} />}
          </span>{' '}
          {shown}
        </label>
        {errorField && errs(errorField)}
      </div>
    )
  }

  return (
    <form onSubmit={submit} noValidate>
      {frozen && (
        <p class="note">
          Duration, question counts, categories, marks and the default country code are locked
          because attempts have started. Negative marking can still change.
        </p>
      )}

      <fieldset>
        <legend>Basics</legend>
        {field(
          'Title',
          <input
            maxLength={LIMITS.title}
            value={config.title}
            dir="auto"
            onInput={(e) => patch({ title: e.currentTarget.value })}
          />,
          'title',
        )}
        {field(
          'Link name (slug)',
          <input
            aria-label="Link name (slug)"
            value={config.slug}
            readOnly={mode === 'edit'}
            onInput={(e) => patch({ slug: e.currentTarget.value })}
          />,
          'slug',
          mode === 'edit' && 'Locked: the link never changes',
          'slug-note',
        )}
        {mode === 'edit' ? (
          <p class="note" id="slug-note">
            The quiz link never changes after creation.
          </p>
        ) : (
          <p class="note">The quiz will be available at /q/{config.slug || 'your-link-name'}.</p>
        )}
        {field(
          'Duration (minutes)',
          <NumberInput
            label="Duration (minutes)"
            value={config.durationSec / 60}
            readOnly={frozen}
            onChange={(m) => patch({ durationSec: Math.round(m * 60) })}
          />,
          'durationSec',
          frozen && LOCKED,
        )}
        {field(
          'Questions per candidate',
          <NumberInput
            label="Questions per candidate"
            value={config.questionsPerAttempt}
            readOnly={frozen}
            onChange={(n) => patch({ questionsPerAttempt: n })}
          />,
          'questionsPerAttempt',
          frozen && LOCKED,
        )}
      </fieldset>

      <fieldset>
        <legend>Languages</legend>
        {LANGS.map((l) => (
          <label key={l.id}>
            <input
              type="checkbox"
              checked={config.languages.includes(l.id)}
              onChange={(e) =>
                patch({
                  languages: LANGS.map((x) => x.id).filter((id) =>
                    id === l.id ? e.currentTarget.checked : config.languages.includes(id),
                  ),
                })
              }
            />{' '}
            {l.label}
          </label>
        ))}
        {errs('languages')}
      </fieldset>

      <fieldset>
        <legend>Categories</legend>
        {frozen && (
          <p class="note">
            <LockNote />
          </p>
        )}
        {config.categories.map((c, i) => (
          <div class="category" key={c.id}>
            <input
              aria-label={`Name for category ${i + 1}`}
              placeholder="Category name"
              maxLength={LIMITS.categoryName}
              value={c.name}
              dir="auto"
              readOnly={frozen}
              onInput={(e) => {
                const name = e.currentTarget.value
                patch({
                  categories: config.categories.map((x, j) => (j === i ? { ...x, name } : x)),
                })
              }}
            />
            <NumberInput
              label={`Count for category ${i + 1}`}
              value={c.count}
              readOnly={frozen}
              step="1"
              onChange={(count) =>
                patch({
                  categories: config.categories.map((x, j) => (j === i ? { ...x, count } : x)),
                })
              }
            />
            {!frozen && (
              <button
                type="button"
                aria-label={`Remove category ${i + 1}`}
                onClick={() => patch({ categories: config.categories.filter((_, j) => j !== i) })}
              >
                Remove
              </button>
            )}
            {errs(`categories[${i}].name`)}
            {errs(`categories[${i}].count`)}
            {errs(`categories[${i}].id`)}
          </div>
        ))}
        {!frozen && (
          <button
            type="button"
            onClick={() =>
              patch({
                categories: [...config.categories, { id: newCategoryId(), name: '', count: 1 }],
              })
            }
          >
            Add category
          </button>
        )}
        <p data-testid="category-sum" class={matches ? 'sum ok' : 'sum bad'}>
          Categories total: {Number.isNaN(sum) ? '?' : sum} of{' '}
          {Number.isNaN(config.questionsPerAttempt) ? '?' : config.questionsPerAttempt}
          {matches ? ' — matches' : ' — must be equal to save'}
        </p>
        {errs('categories')}
      </fieldset>

      <fieldset>
        <legend>Rules and scoring</legend>
        {field(
          'New name on the same phone',
          <select
            value={config.rules.newNameOnSamePhone}
            onChange={(e) =>
              patch({
                rules: {
                  ...config.rules,
                  newNameOnSamePhone: e.currentTarget.value as 'auto' | 'approval',
                },
              })
            }
          >
            <option value="auto">Allow automatically</option>
            <option value="approval">Hold for approval</option>
          </select>,
          'rules.newNameOnSamePhone',
        )}
        {field(
          'Names per phone allowed automatically',
          <NumberInput
            label="Names per phone allowed automatically"
            value={config.rules.autoNamesPerPhone}
            step="1"
            onChange={(n) => patch({ rules: { ...config.rules, autoNamesPerPhone: n } })}
          />,
          'rules.autoNamesPerPhone',
        )}
        {field(
          'Default country code',
          <input
            aria-label="Default country code"
            value={config.rules.defaultCountryCode}
            readOnly={frozen}
            onInput={(e) =>
              patch({ rules: { ...config.rules, defaultCountryCode: e.currentTarget.value } })
            }
          />,
          'rules.defaultCountryCode',
          frozen && LOCKED,
        )}
        {field(
          'Marks per question',
          <NumberInput
            label="Marks per question"
            value={config.marksPerQuestion}
            readOnly={frozen}
            onChange={(n) => patch({ marksPerQuestion: n })}
          />,
          'marksPerQuestion',
          frozen && LOCKED,
        )}
        <div class="field">
          <label>
            <input
              type="checkbox"
              aria-label="Negative marking"
              checked={config.negativeMarking.enabled}
              onChange={(e) =>
                patch({
                  negativeMarking: { ...config.negativeMarking, enabled: e.currentTarget.checked },
                })
              }
            />{' '}
            Negative marking
          </label>
        </div>
        {field(
          'Penalty per wrong answer',
          <NumberInput
            label="Penalty per wrong answer"
            value={config.negativeMarking.penalty}
            disabled={!config.negativeMarking.enabled}
            onChange={(n) => patch({ negativeMarking: { ...config.negativeMarking, penalty: n } })}
          />,
          'negativeMarking.penalty',
        )}
        <div class="field">
          <label>
            <input
              type="checkbox"
              aria-label="Shuffle options"
              checked={config.display.shuffleOptions}
              onChange={(e) =>
                patch({ display: { ...config.display, shuffleOptions: e.currentTarget.checked } })
              }
            />{' '}
            Shuffle options
          </label>
        </div>
        {field(
          'Auto-submit after tab switches (0 = off)',
          <NumberInput
            label="Auto-submit after tab switches (0 = off)"
            value={config.display.autoSubmitAfterSwitches}
            step="1"
            onChange={(n) => patch({ display: { ...config.display, autoSubmitAfterSwitches: n } })}
          />,
          'display.autoSubmitAfterSwitches',
        )}
        {LANGS.filter((l) => config.languages.includes(l.id)).map((l) => (
          <div class="field" key={l.id}>
            <label>
              <span>Tab warning text ({l.label})</span>{' '}
              <textarea
                aria-label={`Tab warning text (${l.label})`}
                dir={l.id === 'ur' ? 'rtl' : 'ltr'}
                maxLength={LIMITS.tabWarning}
                value={config.display.tabWarningText[l.id] ?? ''}
                onInput={(e) =>
                  patch({
                    display: {
                      ...config.display,
                      tabWarningText: {
                        ...config.display.tabWarningText,
                        [l.id]: e.currentTarget.value,
                      },
                    },
                  })
                }
              />
            </label>
            {errs(`display.tabWarningText.${l.id}`)}
          </div>
        ))}
        {errs('display.tabWarningText')}
      </fieldset>

      <fieldset>
        <legend>Age limits</legend>
        <p class="note">
          Candidates outside these ages can still take the quiz. Their results are flagged.
        </p>
        {field(
          'Minimum age',
          <NumberInput
            label="Minimum age"
            value={age.minAge ?? NaN}
            step="1"
            onChange={(n) => patchAge({ minAge: Number.isNaN(n) ? null : n })}
          />,
          'ageLimit.minAge',
        )}
        {field(
          'Maximum age',
          <NumberInput
            label="Maximum age"
            value={age.maxAge ?? NaN}
            step="1"
            onChange={(n) => patchAge({ maxAge: Number.isNaN(n) ? null : n })}
          />,
          'ageLimit.maxAge',
        )}
        {field(
          'Age measured on',
          <input
            type="date"
            aria-label="Age measured on"
            value={age.asOf ?? ''}
            onInput={(e) => patchAge({ asOf: e.currentTarget.value || null })}
          />,
          'ageLimit.asOf',
        )}
        {errs('ageLimit')}
      </fieldset>

      {banner && (
        <p role="alert" class="error">
          {banner}
        </p>
      )}
      {saved && <p role="status">Saved.</p>}
      <button type="submit" disabled={!matches || saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}
