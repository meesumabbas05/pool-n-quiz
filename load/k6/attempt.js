// k6 load test: every VU is exactly one candidate taking a whole quiz through the callables.
//
//   k6 run -e BASE_URL=http://127.0.0.1:5001/demo-quiz/asia-south1 -e SLUG=<slug> \
//          -e VUS=50 -e RAMP_SEC=10 -e THINK_MS=200 load/k6/attempt.js
//
// Env: BASE_URL (functions base), SLUG, VUS (default 1000), RAMP_SEC (default 60),
//      THINK_MS (default 3000; each think time is THINK_MS +/- 50 %), WARMUP=0 to skip the
//      one warm-up candidate that setup() runs (not counted in the metrics).
// Callables use the callable protocol: POST ${BASE_URL}/<name>, body {"data": ...},
// answer in `result`, failures as HTTP error statuses with an `error` object.
import http from 'k6/http'
import { sleep } from 'k6'
import { Rate, Trend } from 'k6/metrics'

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:5001/demo-quiz/asia-south1').replace(
  /\/+$/,
  '',
)
const SLUG = __ENV.SLUG
const intEnv = (name, fallback, min) => {
  const raw = __ENV[name]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min)
    throw new Error(`${name} must be an integer >= ${min}, got "${raw}"`)
  return n
}
const VUS = intEnv('VUS', 1000, 1)
const RAMP_SEC = intEnv('RAMP_SEC', 60, 0)
const THINK_MS = intEnv('THINK_MS', 3000, 0)

const saveAnswerDuration = new Trend('save_answer_duration', true)
const attemptsSubmitted = new Rate('attempts_submitted')

export const options = {
  scenarios: {
    candidates: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1, // one iteration per VU: one VU is exactly one candidate
      maxDuration: '2h',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    save_answer_duration: ['p(95)<1000'],
    attempts_submitted: ['rate>0.99'],
  },
}

export function setup() {
  if (!SLUG) throw new Error('SLUG is required (the last line of `node load/seed.mjs`)')
  // One nonce per run, shared by all VUs, so identities are unique across runs.
  const nonce = Math.floor(Date.now() / 1000)
  // Warm-up: one complete candidate (VU number 0, no think time, not recorded in the metrics)
  // so cold function instances, caches and connections do not distort the ramp. Skipped
  // with WARMUP=0.
  if (__ENV.WARMUP !== '0') candidate(0, nonce, { record: false, thinkMs: 0 })
  return { nonce }
}

const letters = (n) => {
  let s = ''
  let v = n
  do {
    s = String.fromCharCode(97 + (v % 26)) + s
    v = Math.floor(v / 26)
  } while (v > 0)
  return s
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)

/** Unique per VU and per run: phone 0300 + 4 digits of the run + 3 digits of the VU. */
function identity(vu, nonce) {
  const run = String(nonce % 10000).padStart(4, '0')
  const who = `${cap(letters(vu))}${cap(letters(nonce % 100000))}`
  return {
    language: 'en',
    name: `Load${who}`,
    fatherName: `Father${who}`,
    phone: `0300${run}${String(vu % 1000).padStart(3, '0')}`,
  }
}

function call(name, data, tag) {
  const res = http.post(`${BASE_URL}/${name}`, JSON.stringify({ data }), {
    headers: { 'Content-Type': 'application/json' },
    tags: { callable: tag || name },
  })
  let result = null
  if (res.status === 200) {
    try {
      result = res.json('result')
    } catch {
      result = null
    }
  }
  return { res, result }
}

const think = (ms) => {
  if (ms > 0) sleep((ms * (0.5 + Math.random())) / 1000)
}

/** One candidate from getQuizPublic to submitAttempt. Returns true when it ended submitted. */
function candidate(vu, nonce, { record, thinkMs }) {
  const done = (ok) => {
    if (record) attemptsSubmitted.add(ok ? 1 : 0)
    return ok
  }
  const pub = call('getQuizPublic', { slug: SLUG })
  if (!pub.result || pub.result.open !== true) return done(false)

  const started = call('startAttempt', { slug: SLUG, ...identity(vu, nonce) })
  const s = started.result
  if (!s || s.status !== 'started' || !s.question) return done(false)

  const creds = { attemptId: s.attemptId, attemptToken: s.attemptToken }
  let question = s.question
  for (let k = 0; k < s.questionCount; k++) {
    think(thinkMs)
    const selectedIndex = Math.floor(Math.random() * question.options.length)
    const saved = call('saveAnswer', { ...creds, questionIndex: k, selectedIndex })
    if (record) saveAnswerDuration.add(saved.res.timings.duration)
    if (!saved.result) return done(false)
    if (k < s.questionCount - 1) {
      if (saved.result.status !== 'in_progress' || !saved.result.question) return done(false)
      question = saved.result.question
    } else if (saved.result.status !== 'last_answered') {
      return done(false)
    }
  }
  const finished = call('submitAttempt', creds)
  return done(!!finished.result && finished.result.status === 'submitted')
}

export default function (data) {
  // Ramp: VU n starts (n - 1) / VUS of the way through RAMP_SEC.
  if (RAMP_SEC > 0) sleep(((__VU - 1) / VUS) * RAMP_SEC)
  candidate(__VU, data.nonce, { record: true, thinkMs: THINK_MS })
}
