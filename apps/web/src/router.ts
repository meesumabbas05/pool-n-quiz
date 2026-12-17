import { useEffect, useState } from 'preact/hooks'

/** Client-side navigation without a router library (keeps the bundle small). */
export function navigate(to: string, replace = false) {
  if (replace) history.replaceState(null, '', to)
  else history.pushState(null, '', to)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const on = () => setPath(location.pathname)
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])
  return path
}

/** Click handler for <a href> that navigates in-app. */
export function link(e: MouseEvent) {
  const a = e.currentTarget as HTMLAnchorElement
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  navigate(a.getAttribute('href') ?? '/')
}
