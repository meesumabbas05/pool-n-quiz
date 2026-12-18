import { describe, expect, it, vi } from 'vitest'
import { refreshSession } from './session.js'

const user = (over: Record<string, unknown> = {}) => ({
  displayName: 'Sam',
  reload: vi.fn().mockResolvedValue(undefined),
  getIdToken: vi.fn().mockResolvedValue('t'),
  ...over,
})

describe('refreshSession (H7)', () => {
  it('reloads the user, forces a fresh token, then calls ensureAdmin with the display name', async () => {
    const order: string[] = []
    const u = user({
      reload: vi.fn(async () => void order.push('reload')),
      getIdToken: vi.fn(async () => void order.push('token')),
    })
    const ensure = vi.fn(async () => void order.push('ensure'))
    await refreshSession(u as never, ensure)
    expect(order).toEqual(['reload', 'token', 'ensure'])
    expect(u.getIdToken).toHaveBeenCalledWith(true)
    expect(ensure).toHaveBeenCalledWith('Sam')
  })

  it('uses an empty name when there is no display name', async () => {
    const ensure = vi.fn().mockResolvedValue(undefined)
    await refreshSession(user({ displayName: null }) as never, ensure)
    expect(ensure).toHaveBeenCalledWith('')
  })

  it('never throws: a failing reload or ensureAdmin is swallowed, ensureAdmin still runs', async () => {
    const ensure = vi.fn().mockRejectedValue(new Error('no'))
    const u = user({ reload: vi.fn().mockRejectedValue(new Error('offline')) })
    await expect(refreshSession(u as never, ensure)).resolves.toBeUndefined()
    expect(ensure).toHaveBeenCalled()
  })
})
