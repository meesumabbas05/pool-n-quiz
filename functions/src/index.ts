import { onRequest } from 'firebase-functions/v2/https'
import { normalizePhone } from '@quiz/shared'

export const health = onRequest({ region: 'asia-south1' }, (_req, res) => {
  res.json({ ok: true })
})

/** Runtime reference to @quiz/shared so the bundle must inline it (not a function endpoint). */
export const sharedProbe = normalizePhone
