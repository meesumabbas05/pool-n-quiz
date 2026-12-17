/** `/q/:slug` → slug, or null when the path is not a candidate quiz link. */
export function slugFromPath(path: string): string | null {
  const m = /^\/q\/([^/]+)\/?$/.exec(path)
  if (!m) return null
  try {
    return decodeURIComponent(m[1]!)
  } catch {
    return null
  }
}

export const isCandidatePath = (path: string): boolean => path === '/q' || path.startsWith('/q/')
