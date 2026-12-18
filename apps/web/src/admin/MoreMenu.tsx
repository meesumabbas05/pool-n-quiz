import { useEffect, useRef } from 'preact/hooks'

/**
 * A compact "More" menu for a table row: a native details/summary (keyboard and screen-reader
 * support for free) whose panel is fixed under the summary so the table's scroll box cannot clip it.
 * Closes on Escape (focus returns to the summary), on a click outside, on scroll/resize, and after
 * any item inside is pressed.
 */
export function MoreMenu({ children }: { children: preact.ComponentChildren }) {
  const ref = useRef<HTMLDetailsElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  const close = () => {
    if (ref.current) ref.current.open = false
  }
  useEffect(() => {
    const away = (e: Event) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) close()
    }
    document.addEventListener('click', away)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('click', away)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [])

  return (
    <details
      class="more"
      ref={ref}
      onToggle={() => {
        const d = ref.current
        const p = panel.current
        if (!d?.open || !p) return
        const r = d.getBoundingClientRect()
        p.style.top = `${Math.round(r.bottom + 4)}px`
        p.style.insetInlineEnd = `${Math.max(8, Math.round(document.documentElement.clientWidth - r.right))}px`
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && ref.current?.open) {
          close()
          ref.current.querySelector('summary')?.focus()
        }
      }}
    >
      <summary>More</summary>
      <div class="menu" role="group" aria-label="More actions" ref={panel} onClick={close}>
        {children}
      </div>
    </details>
  )
}
