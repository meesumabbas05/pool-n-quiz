import { onRequest } from 'firebase-functions/v2/https'

export const health = onRequest({ region: 'asia-south1' }, (_req, res) => {
  res.json({ ok: true })
})
