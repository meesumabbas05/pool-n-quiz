import { textAttrs } from '../script.js'
import { Fragment } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { formatRemaining } from './clock.js'
import { dobYears } from './dob.js'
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

const LOGO = 'Bahar-e-Danish'

/** Hero header: radial teal gradient, centred logo, title in white (language, identity and closed screens). */
function Hero({ title, lang }: { title?: string; lang?: Lang }) {
  return (
    <header class="cq-hero">
      <img src="/brand/logo-192.webp" width={96} height={96} alt={lang ? t(lang, 'brand') : LOGO} />
      {title && <h1 {...textAttrs(title)}>{title}</h1>}
    </header>
  )
}

/** Quiz bar: small logo, quiz title and, on question screens, the timer; optional gold progress bar. */
function Top({
  title,
  progress,
  lang,
  children,
}: {
  title?: string
  progress?: number
  lang?: Lang
  children?: preact.ComponentChildren
}) {
  return (
    <>
      <header class="cq-top">
        <div class="cq-top-in">
          <img
            src="/brand/logo-96.webp"
            width={38}
            height={38}
            alt={lang ? t(lang, 'brand') : LOGO}
          />
          <span class="t" title={title} {...textAttrs(title ?? '')}>
            {title}
          </span>
          {children}
        </div>
      </header>
      {progress !== undefined && (
        <div class="cq-progress" aria-hidden="true">
          <i style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </>
  )
}

/** A bar plus one white card: the layout of every plain message screen. */
function Plain({
  s,
  children,
  state,
}: {
  s: FlowState
  children: preact.ComponentChildren
  state?: preact.ComponentChildren
}) {
  return (
    <>
      <Top title={s.info?.title} />
      <div class="cq-in plain">
        <div class="cq-card cq-state">
          {state}
          {children}
        </div>
      </div>
    </>
  )
}

export function LoadingScreen({ lang }: { lang: Lang }) {
  return (
    <>
      <Hero lang={lang} />
      <div class="cq-in">
        <p role="status" class="cq-status">
          <span class="cq-spin" aria-hidden="true" />
          {t(lang, 'loading')}
        </p>
      </div>
    </>
  )
}

export function NotFoundScreen({ lang }: { lang: Lang }) {
  return (
    <>
      <Hero lang={lang} />
      <div class="cq-in">
        <div class="cq-card cq-state">
          <h1>{t(lang, 'notFound.title')}</h1>
          <p>{t(lang, 'notFound.body')}</p>
        </div>
      </div>
    </>
  )
}

/** Closed: the title and the message in every enabled language. */
export function ClosedScreen({ s }: { s: FlowState }) {
  const info = s.info!
  return (
    <div class="cq-closed">
      <Hero title={info.title} />
      <div class="cq-in">
        <div class="cq-card">
          {info.languages.map((l) => (
            <section key={l}>
              <InLang lang={l}>
                <p>{t(l, 'closed.notOpen')}</p>
              </InLang>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}

export function LanguageScreen({ flow, s }: Omit<P, 'lang'>) {
  const info = s.info!
  return (
    <>
      <Hero title={info.title} />
      <div class="cq-in">
        <div class="cq-card cq-lang">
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

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1)
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)

/** Date of birth: Day, Month (names in the page language) and Year selects, one error line below. */
function DobField({ flow, s, lang }: P) {
  const code = s.fieldErrors.dob
  const errKey = code ? (`err.${code}` as Key) : null
  const message = code ? (errKey && errKey in en ? t(lang, errKey) : t(lang, 'err.invalid')) : null
  const years = dobYears(flow.clock.now())
  const pick = (
    name: 'dobDay' | 'dobMonth' | 'dobYear',
    label: Key,
    options: { value: number; text: string }[],
  ) => (
    <select
      name={name}
      aria-label={t(lang, label)}
      value={s.identity[name]}
      autoComplete={
        name === 'dobDay' ? 'bday-day' : name === 'dobMonth' ? 'bday-month' : 'bday-year'
      }
      aria-invalid={code ? 'true' : undefined}
      aria-describedby={code ? 'err-dob' : undefined}
      onChange={(e) => flow.setIdentity({ [name]: (e.currentTarget as HTMLSelectElement).value })}
    >
      <option value="">{t(lang, label)}</option>
      {options.map((o) => (
        <option key={o.value} value={String(o.value)}>
          {o.text}
        </option>
      ))}
    </select>
  )
  return (
    <fieldset class="cq-field cq-dob">
      <legend class="lbl">{t(lang, 'field.dob')}</legend>
      <div class="cq-dob-row">
        {pick(
          'dobDay',
          'field.day',
          DAYS.map((n) => ({ value: n, text: String(n) })),
        )}
        {pick(
          'dobMonth',
          'field.month',
          MONTHS.map((n) => ({ value: n, text: t(lang, `month.${n}` as Key) })),
        )}
        {pick(
          'dobYear',
          'field.year',
          years.map((n) => ({ value: n, text: String(n) })),
        )}
      </div>
      {message && (
        <p class="cq-err" id="err-dob" role="alert">
          {message}
        </p>
      )}
    </fieldset>
  )
}

export function IdentityScreen({ flow, s, lang }: P) {
  const info = s.info!
  return (
    <>
      <Hero title={info.title} lang={lang} />
      <div class="cq-in">
        <form
          class="cq-card"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void flow.submitIdentity()
          }}
        >
          <p>
            <strong>{t(lang, 'identity.title')}</strong>
          </p>
          {FIELDS.map((f) => {
            const code = s.fieldErrors[f.key]
            const errKey = code ? (`err.${code}` as Key) : null
            const message = code
              ? errKey && errKey in en
                ? t(lang, errKey)
                : t(lang, 'err.invalid')
              : null
            return (
              <Fragment key={f.key}>
                <label class="cq-field">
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
                {f.key === 'fatherName' && <DobField flow={flow} s={s} lang={lang} />}
              </Fragment>
            )
          })}
          <button class="cq-btn" type="submit" disabled={s.starting}>
            {t(lang, s.starting ? 'starting' : 'start')}
          </button>
        </form>
      </div>
    </>
  )
}

export function BusyScreen({ flow, s, lang }: P) {
  return (
    <Plain s={s}>
      <p role="status" class="cq-status">
        {!s.busyExhausted && <span class="cq-spin" aria-hidden="true" />}
        {t(lang, s.busyExhausted ? 'busy.exhausted' : 'busy')}
      </p>
      {s.busyExhausted && (
        <button class="cq-btn" type="button" onClick={() => void flow.submitIdentity()}>
          {t(lang, 'retry')}
        </button>
      )}
    </Plain>
  )
}

export function PendingScreen({ flow, s, lang }: P) {
  return (
    <Plain
      s={s}
      state={
        <span class="mark" aria-hidden="true">
          ⏳
        </span>
      }
    >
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
    </Plain>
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
    <span class="cq-clock">
      <span class="lbl">{t(lang, 'timeLeft')}</span>{' '}
      <span class={`cq-time${ms <= 60_000 ? ' low' : ''}`}>{formatRemaining(ms)}</span>
    </span>
  )
}

export function QuestionScreen({ flow, s, lang }: P) {
  const q = s.question!
  return (
    <>
      <Top title={s.info?.title} progress={(q.index + 1) / q.count} lang={lang}>
        <Countdown flow={flow} deadlineAt={q.deadlineAt} lang={lang} />
      </Top>
      <div class="cq-in">
        <div class="cq-bar">
          <span class="cq-count" dir="ltr">
            {t(lang, 'progress', { n: q.index + 1, total: q.count })}
          </span>
        </div>
        <div class="cq-card">
          <p class="cq-qtext" {...textAttrs(q.view.text)}>
            {q.view.text}
          </p>
          {q.view.image && <img class="cq-img" src={q.view.image} alt="" />}
        </div>
        <ul class="cq-opts" role="radiogroup" aria-label={q.view.text}>
          {q.view.options.map((text, i) => (
            <li key={`${q.view.id}-${i}`}>
              <button
                type="button"
                role="radio"
                aria-checked={s.selected === i}
                class="cq-opt"
                {...textAttrs(text)}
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
      </div>
    </>
  )
}

export function SubmitScreen({ flow, s, lang }: P) {
  return (
    <Plain
      s={s}
      state={
        s.deadlineAt !== null ? (
          <Countdown flow={flow} deadlineAt={s.deadlineAt} lang={lang} />
        ) : null
      }
    >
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
    </Plain>
  )
}

export function DoneScreen({ flow, s, lang }: { flow: Flow; s: FlowState; lang: Lang }) {
  return (
    <Plain
      s={s}
      state={
        <span class="mark" aria-hidden="true">
          ✓
        </span>
      }
    >
      <h1>{t(lang, 'done.title')}</h1>
      <p>{t(lang, 'done.body')}</p>
      {s.submissionId && (
        <div class="cq-sid" role="group" aria-labelledby="cq-sid-lbl">
          <span class="lbl" id="cq-sid-lbl">
            {t(lang, 'done.submissionId')}
          </span>
          {/* an ID is Latin letters and digits whatever the page language: always left to right */}
          {/* two nowrap halves: the code can only break after the hyphen; the label reads it as one code */}
          <strong class="cq-sid-code" dir="ltr" lang="en" role="img" aria-label={s.submissionId}>
            {s.submissionId.split(/(?<=-)/).map((part, i) => (
              <span class="cq-sid-part" key={i}>
                {part}
              </span>
            ))}
          </strong>
          <span class="hint">{t(lang, 'done.keepId')}</span>
        </div>
      )}
      <button class="cq-btn alt" type="button" onClick={() => flow.newCandidate()}>
        {t(lang, 'done.newCandidate')}
      </button>
    </Plain>
  )
}

export function ErrorScreen({ flow, s, lang }: P) {
  const code = s.errorCode ?? 'generic'
  const key = `error.${code}` as Key
  return (
    <Plain
      s={s}
      state={
        <span class="mark bad" aria-hidden="true">
          !
        </span>
      }
    >
      <h1>{t(lang, 'error.title')}</h1>
      <p role="alert">{t(lang, key in en ? key : 'error.generic')}</p>
      <button class="cq-btn" type="button" onClick={() => void flow.retry()}>
        {t(lang, code === 'pending_rejected' || code === 'attempt_voided' ? 'retryCheck' : 'retry')}
      </button>
    </Plain>
  )
}
