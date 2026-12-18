import { useEffect, useReducer } from 'preact/hooks'
import './candidate.css'
import type { Flow } from './flow.js'
import { ensureUrduFont } from './font.js'
import { dirOf, t } from './i18n/index.js'
import {
  BusyScreen,
  ClosedScreen,
  DoneScreen,
  ErrorScreen,
  IdentityScreen,
  LanguageScreen,
  LoadingScreen,
  NotFoundScreen,
  PendingScreen,
  QuestionScreen,
  SubmitScreen,
} from './screens.js'
import { attachTabListeners } from './tabs.js'
import { createWakeLock } from './wakelock.js'
import type { Lang } from './types.js'

/** Renders a flow and wires the page's visibility/focus events and the Urdu font to it. */
export function QuizView({ flow }: { flow: Flow }) {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const off = flow.subscribe(() => rerender(0))
    void flow.init()
    const detach = attachTabListeners(document, window, {
      leave: () => flow.tabLeave(),
      back: () => flow.tabBack(),
      reset: () => {},
    })
    return () => {
      off()
      detach()
      flow.dispose()
    }
  }, [flow])

  const s = flow.state()
  // keep the screen on during the quiz so it turning off is not counted as leaving (E7.7)
  const holdScreen = s.screen === 'question' || s.screen === 'submit'
  useEffect(() => {
    if (!holdScreen) return
    const lock = createWakeLock()
    void lock.acquire()
    return () => void lock.release()
  }, [holdScreen])
  const lang: Lang = s.lang ?? 'en'
  const info = s.info
  const needsUrdu =
    s.lang === 'ur' ||
    ((s.screen === 'language' || s.screen === 'closed') && !!info?.languages.includes('ur'))
  useEffect(() => {
    if (needsUrdu) ensureUrduFont()
  }, [needsUrdu])
  useEffect(() => {
    if (info) document.title = info.title
  }, [info])

  // the picker and the closed screen show several languages at once, so the page itself stays neutral
  const multi = s.screen === 'language' || s.screen === 'closed'
  const pageLang: Lang = multi ? 'en' : lang
  const warning = info?.tabWarningText?.[lang] || t(lang, 'tab.warning')
  const props = { flow, s, lang }

  return (
    <div class="cq" lang={pageLang} dir={dirOf(pageLang)}>
      {s.reconnecting && (
        <div class="cq-banner" role="status">
          {t(lang, 'reconnecting')}
        </div>
      )}
      {s.tabWarning && (
        <div class="cq-banner warn" role="alert">
          <span>{warning}</span>
          <button type="button" onClick={() => flow.dismissTabWarning()}>
            {t(lang, 'tab.dismiss')}
          </button>
        </div>
      )}
      {s.screen === 'loading' && <LoadingScreen lang={lang} />}
      {s.screen === 'not_found' && <NotFoundScreen lang={lang} />}
      {s.screen === 'closed' && <ClosedScreen s={s} />}
      {s.screen === 'language' && <LanguageScreen flow={flow} s={s} />}
      {s.screen === 'identity' && <IdentityScreen {...props} />}
      {s.screen === 'busy' && <BusyScreen {...props} />}
      {s.screen === 'pending' && <PendingScreen {...props} />}
      {s.screen === 'question' && s.question && <QuestionScreen {...props} />}
      {s.screen === 'submit' && <SubmitScreen {...props} />}
      {s.screen === 'done' && <DoneScreen flow={flow} s={s} lang={lang} />}
      {s.screen === 'error' && <ErrorScreen {...props} />}
    </div>
  )
}
