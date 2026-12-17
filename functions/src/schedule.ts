import { onSchedule } from 'firebase-functions/v2/scheduler'
import { REGION } from './lib/firebase.js'
import { expireOverdueAttempts } from './lib/expiry.js'

/** D6: every minute, time out attempts that are more than 10 s past their deadline. */
export const expireAttempts = onSchedule(
  { schedule: 'every 1 minutes', region: REGION, minInstances: 0, timeoutSeconds: 120 },
  async () => {
    await expireOverdueAttempts(Date.now())
  },
)
