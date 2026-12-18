import { useEffect, useState } from 'preact/hooks'
import { formatRemaining } from './clock.js'
import type { Flow, FlowState } from './flow.js'
import { en } from './i18n/en.js'
import { LANGUAGE_NAMES, dirOf, t, type Key } from './i18n/index.js'
import type { Identity, Lang } from './types.js'

type P = { flow: Flow; s: FlowState; lang: Lang }

/** Content in a given language (own dir and lang attributes), used where several languages show at once. */
export function InLang({ lang, children }: { lang: Lang; children: preact.ComponentChildren }) {
  return (
    <div lang={lang} dir={dirOf(lang)} class={lang === 'ur' ? 'ur' : undefined}>
      {children}
    </div>
  )
}

export function LoadingScreen({ lang }: { lang: Lang }) {
  return <p role="status">{t(lang, 'loading')}</p>
}

export function NotFoundScreen({ lang }: { lang: Lang }) {
  return (
    <>
      <h1>{t(lang, 'notFound.title')}</h1>
      <p>{t(lang, 'notFound.body')}</p>
    </>
  )
}

/** Closed: the title and the message in every enabled language. */
export function ClosedScreen({ s }: { s: FlowState }) {
  const info = s.info!
  return (
    <div class="cq-closed">
      <h1>{info.title}</h1>
      {info.languages.map((l) => (
        <section key={l}>
          <InLang lang={l}>
            <p>{t(l, 'closed.notOpen')}</p>
          </InLang>
        </section>
      ))}
    </div>
  )
}

export function LanguageScreen({ flow, s }: Omit<P, 'lang'>) {
  const info = s.info!
  return (
    <>
      <h1>{info.title}</h1>
      <div class="cq-lang">
        {info.languages.map((l) => (
          <button
            key={l}
            type="button"
            class={l === 'ur' ? 'cq-btn alt ur' : 'cq-btn alt'}
            lang={l}
            dir={dirOf(l)}
            onClick={() => flow.chooseLanguage(l)}
          >
            {LANGUAGE_NAMES[l]}
          </button>
        ))}
      </div>
    </>
  )
}

const FIELDS: {
  key: keyof Identity
  label: Key
  required: boolean
  type: string
  ltr: boolean
  english?: boolean
  auto: string
}[] = [
  {
    key: 'name',
    label: 'field.name',
    required: true,
    type: 'text',
    ltr: false,
    english: true,
    auto: 'name',
  },
  {
    key: 'fatherName',
    label: 'field.fatherName',
    required: true,
    type: 'text',
    ltr: false,
    english: true,
    auto: 'off',
  },
  { key: 'phone', label: 'field.phone', required: true, type: 'tel', ltr: true, auto: 'tel' },
  {
    key: 'backupPhone',
    label: 'field.backupPhone',
    required: false,
    type: 'tel',
    ltr: true,
    auto: 'off',
  },
  { key: 'email', label: 'field.email', required: false, type: 'email', ltr: true, auto: 'email' },
]

export function IdentityScreen({ flow, s, lang }: P) {
  const info = s.info!
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void flow.submitIdentity()
      }}
    >
      <h1>{info.title}</h1>
      <p>{t(lang, 'identity.title')}</p>
      {FIELDS.map((f) => {
        const code = s.fieldErrors[f.key]
        const errKey = code ? (`err.${code}` as Key) : null
        const message = code
          ? errKey && errKey in en
            ? t(lang, errKey)
            : t(lang, 'err.invalid')
          : null
        return (
          <label class="cq-field" key={f.key}>
            <span class="lbl">
              {t(lang, f.label)}
              {!f.required && <span class="opt"> ({t(lang, 'optional')})</span>}
            </span>
            <input
              name={f.key}
              type={f.type}
              inputMode={f.type === 'tel' ? 'tel' : undefined}
              autoComplete={f.auto}
              class={f.ltr ? 'ltr' : undefined}
              dir={f.ltr || f.english ? 'ltr' : undefined}
              lang={f.english ? 'en' : undefined}
              value={s.identity[f.key]}
              required={f.required}
              aria-invalid={code ? 'true' : undefined}
              aria-describedby={code ? `err-${f.key}` : undefined}
              onInput={(e) =>
                flow.setIdentity({ [f.key]: (e.currentTarget as HTMLInputElement).value })
              }
            />
            {message && (
              <p class="cq-err" id={`err-${f.key}`} role="alert">
                {message}
              </p>
            )}
          </label>
        )
      })}
      <button class="cq-btn" type="submit" disabled={s.starting}>
        {t(lang, s.starting ? 'starting' : 'start')}
      </button>
    </form>
  )
}

export function BusyScreen({ flow, s, lang }: P) {
  return (
    <>
      <p role="status">{t(lang, s.busyExhausted ? 'busy.exhausted' : 'busy')}</p>
      {s.busyExhausted && (
        <button class="cq-btn" type="button" onClick={() => void flow.submitIdentity()}>
          {t(lang, 'retry')}
        </button>
      )}
    </>
  )
}

export function PendingScreen({ flow, s, lang }: P) {
  return (
    <>
      <h1>{t(lang, 'pending.title')}</h1>
      <p>{t(lang, 'pending.body')}</p>
      <button
        class="cq-btn"
        type="button"
        disabled={s.checking}
        onClick={() => void flow.checkPending()}
      >
        {t(lang, s.checking ? 'pending.checking' : 'pending.check')}
      </button>
    </>
  )
}

function Countdown({ flow, deadlineAt, lang }: { flow: Flow; deadlineAt: number; lang: Lang }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => {
      tick((n) => n + 1)
      flow.checkDeadline() // the one-shot timer can be throttled or missed in a background tab
    }, 1000)
    return () => clearInterval(id)
  }, [flow])
  const ms = flow.clock.remainingMs(deadlineAt)
  return (
    <span>
      {t(lang, 'timeLeft')}{' '}
      <span class={`cq-time${ms <= 60_000 ? ' low' : ''}`}>{formatRemaining(ms)}</span>
    </span>
  )
}

export function QuestionScreen({ flow, s, lang }: P) {
  const q = s.question!
  return (
    <>
      <div class="cq-bar">
        <span dir="ltr">{t(lang, 'progress', { n: q.index + 1, total: q.count })}</span>
        <Countdown flow={flow} deadlineAt={q.deadlineAt} lang={lang} />
      </div>
      <p class="cq-qtext">{q.view.text}</p>
      {q.view.image && <img class="cq-img" src={q.view.image} alt="" />}
      <ul class="cq-opts" role="radiogroup" aria-label={q.view.text}>
        {q.view.options.map((text, i) => (
          <li key={`${q.view.id}-${i}`}>
            <button
              type="button"
              role="radio"
              aria-checked={s.selected === i}
              class="cq-opt"
              disabled={s.saving || s.submitting}
              onClick={() => flow.select(i)}
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
      {s.saveError && (
        <p class="cq-err" role="alert">
          {t(lang, 'error.generic')}
        </p>
      )}
      <button
        class="cq-btn"
        type="button"
        disabled={s.saving || s.submitting}
        onClick={() => void flow.next()}
      >
        {t(lang, s.submitting ? 'submitting' : s.saving ? 'saving' : 'next')}
      </button>
      <p class="cq-small">{t(lang, 'skipHint')}</p>
    </>
  )
}

export function SubmitScreen({ flow, s, lang }: P) {
  return (
    <>
      {s.deadlineAt !== null && (
        <div class="cq-bar">
          <Countdown flow={flow} deadlineAt={s.deadlineAt} lang={lang} />
        </div>
      )}
      <h1>{t(lang, 'submit.title')}</h1>
      <p>{t(lang, 'submit.body')}</p>
      {s.saveError && (
        <p class="cq-err" role="alert">
          {t(lang, 'error.generic')}
        </p>
      )}
      <button
        class="cq-btn"
        type="button"
        disabled={s.submitting}
        onClick={() => void flow.submit()}
      >
        {t(lang, s.submitting ? 'submitting' : 'submit')}
      </button>
    </>
  )
}

export function DoneScreen({ flow, lang }: { flow: Flow; lang: Lang }) {
  return (
    <>
      <h1>{t(lang, 'done.title')}</h1>
      <p>{t(lang, 'done.body')}</p>
      <button class="cq-btn alt" type="button" onClick={() => flow.newCandidate()}>
        {t(lang, 'done.newCandidate')}
      </button>
    </>
  )
}

export function ErrorScreen({ flow, s, lang }: P) {
  const code = s.errorCode ?? 'generic'
  const key = `error.${code}` as Key
  return (
    <>
      <h1>{t(lang, 'error.title')}</h1>
      <p role="alert">{t(lang, key in en ? key : 'error.generic')}</p>
      <button class="cq-btn" type="button" onClick={() => void flow.retry()}>
        {t(lang, code === 'pending_rejected' || code === 'attempt_voided' ? 'retryCheck' : 'retry')}
      </button>
    </>
  )
}
