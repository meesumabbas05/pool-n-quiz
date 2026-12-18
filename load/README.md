# Load test (Stage G3)

k6 drives complete candidates through the callable functions: **one VU = one candidate**
(`per-vu-iterations`, 1 iteration per VU), from `getQuizPublic` and `startAttempt` through one
`saveAnswer` per question to `submitAttempt`. Answers are random. Identities (phone, name,
father's name) are unique per VU and per run.

Files:

- `load/seed.mjs`: creates an admin, a quiz (2 categories, English), imports a bank and opens the
  quiz, using the Admin SDK and the real callables. The **last stdout line** is
  `{"slug":"...","quizId":"..."}`; progress goes to stderr.
- `load/k6/attempt.js`: the test.

## Smoke run on the emulators (50 candidates)

Needs [k6](https://k6.io/docs/get-started/installation/) (`brew install k6`).

```sh
# terminal 1: emulators (build functions first; leave running)
pnpm emulators

# terminal 2
export FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
SLUG=$(node load/seed.mjs | tail -1 | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).slug')
k6 run -e BASE_URL=http://127.0.0.1:5001/demo-quiz/asia-south1 -e SLUG=$SLUG \
       -e VUS=50 -e RAMP_SEC=10 -e THINK_MS=200 load/k6/attempt.js
```

k6 exits non-zero when a threshold is missed. Fifty candidates from one machine do not reach the
default start limit (300 per minute per IP), so nothing needs raising for the smoke.

### Settings (k6 `-e NAME=value`)

| Name       | Default                                                | Meaning                                                                      |
| ---------- | ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `BASE_URL` | emulator `http://127.0.0.1:5001/demo-quiz/asia-south1` | Functions base. Staging: `https://asia-south1-<project>.cloudfunctions.net`  |
| `SLUG`     | none (required)                                        | Quiz slug printed by `seed.mjs`                                              |
| `VUS`      | 1000                                                   | Candidates                                                                   |
| `RAMP_SEC` | 60                                                     | Candidate n starts at (n-1)/VUS of this time, so starts are spread evenly    |
| `THINK_MS` | 3000                                                   | Mean think time before each answer, each one randomised to 50 %-150 %        |
| `WARMUP`   | 1                                                      | `0` skips the warm-up candidate that `setup()` runs (not counted in metrics) |

`seed.mjs` options by environment: `QUESTIONS_PER_CANDIDATE` (default 20), `DURATION_MIN`
(default 30).

## Full run against staging (1,000 candidates)

1. Deploy staging as in `docs/runbook.md`. For the test, raise the start limit (next section)
   and set `CANDIDATE_MIN_INSTANCES` to 2-5 so the first seconds are not all cold starts.
2. Seed the quiz with Application Default Credentials and the project's web API key:
   ```sh
   gcloud auth application-default login
   FIREBASE_WEB_API_KEY=<web api key> node load/seed.mjs --project <staging-project-id> | tail -1
   ```
3. Run it (a 1,000-candidate run with 3 s think time takes about 20 questions x 3 s = 1-2 minutes
   per candidate plus the 60 s ramp):
   ```sh
   k6 run -e BASE_URL=https://asia-south1-<staging-project-id>.cloudfunctions.net \
          -e SLUG=<slug> -e VUS=1000 -e RAMP_SEC=60 load/k6/attempt.js
   ```
4. Afterwards: delete the load-test quiz in the admin screen (or leave it; it is its own quiz) and
   put `CANDIDATE_MIN_INSTANCES` and `START_RATE_LIMIT_PER_MIN` back.

Run k6 from a machine with a good connection (not the phone hotspot you will use on the day); the
numbers measure the backend plus the path from that machine.

## One IP, the start limit, and why it matters (R-D-L5)

All VUs share one IP, exactly like a venue on one Wi-Fi. `startAttempt` is limited per client IP
(`START_RATE_LIMIT_PER_MIN`, default 300 per minute, split over `RATE_LIMIT_SHARDS` counter
documents). 1,000 candidates started over 60 s is about 1,000 starts per minute from one IP, so the
default would refuse most of them with `rate_limited` and the test would show failures that are the
limiter doing its job. **Do not weaken the default.** Raise it only for the test, and for the real
event if the venue shares one IP:

- Emulators: write `functions/.env.demo-quiz` containing `START_RATE_LIMIT_PER_MIN=5000`, run
  `pnpm emulators` (the build copies `functions/.env*` next to the bundle).
- Staging or production: `functions/.env.<project-id>` with the same line, then deploy functions.
  The limit is read on each request, so a deploy is needed only to change it.

Pick a value comfortably above the expected starts per minute (candidates / ramp minutes).
`ANSWER_RATE_LIMIT_PER_MIN` is per attempt, not per IP, and needs no change.

## Thresholds (declared in `options.thresholds`, k6 exits non-zero if missed)

| Threshold                           | Meaning                                                                            |
| ----------------------------------- | ---------------------------------------------------------------------------------- |
| `save_answer_duration` p(95) < 1000 | 95 % of `saveAnswer` calls finish in under 1 s (the NFR). Only saveAnswer is timed |
| `http_req_failed` rate < 0.01       | under 1 % of HTTP requests answered with an error status or no answer              |
| `attempts_submitted` rate > 0.99    | at least 99 % of candidates got through every step and ended `submitted`           |

## Reading the results

- `attempts_submitted`: `X out of 1000`. Anything below 100 % needs an explanation: a candidate
  stops at its first failed call. Run k6 with `--http-debug=summary` on a small `VUS` to see the
  error body (`rate_limited`, `INTERNAL`, `UNAVAILABLE`, `deadline_passed` ...).
- `save_answer_duration`: `med` is the typical answer save; `p(95)` and `max` show the tail. A tail
  that grows during the ramp and shrinks afterwards points at cold starts (raise
  `CANDIDATE_MIN_INSTANCES`) or too few instances (raise `CANDIDATE_MAX_INSTANCES`).
- `http_req_failed` by cause: look at the Cloud Functions logs (Logs Explorer, resource
  `Cloud Run Revision`, severity ERROR) for the same time window.
- Cloud Run (the 2nd gen backend) console: instance count and request latency per function.
- A failed run on a cold deployment followed by a clean second run means warm-up, not capacity.

## Tuning knobs (functions environment, candidate callables only)

Read when the functions are deployed. They apply to `getQuizPublic`, `startAttempt`,
`getCurrentQuestion`, `saveAnswer`, `submitAttempt` and `logTabEvent`; admin callables keep the
global `FN_MIN_INSTANCES` / `FN_CONCURRENCY` defaults.

| Variable                  | Default | Use                                                                   |
| ------------------------- | ------- | --------------------------------------------------------------------- |
| `CANDIDATE_MIN_INSTANCES` | 0       | Warm instances per function. Costs money while idle; 2-5 on event day |
| `CANDIDATE_MAX_INSTANCES` | 100     | Scale-out ceiling per function (raised to the minimum if lower)       |
| `CANDIDATE_CONCURRENCY`   | 80      | Requests one instance handles at once; lower it if CPU-bound, never 0 |

Invalid values (blank, negative, fractions, text, 0 for max or concurrency) fall back to the
defaults. See `.env.example`.

## Cold starts and the first burst

On the emulators, the first 50-candidate run on a freshly started emulator failed almost entirely
(`Transaction lock timeout` in `startAttempt`, p95 save about 20 s) while the same run on a warm
emulator was clean: cold function workers plus a quiz that is not yet locked made the first starts
overlap and hold locks on each other. The script's `setup()` therefore runs one warm-up candidate
(`WARMUP=0` disables it). On the real event, do the same: open the quiz and run one test attempt
before the link goes out (`docs/runbook.md`, event-day checklist), and keep a few warm instances.

## Expected Firestore cost of a 1,000-candidate run

From the requirements: about 30 reads and 30 writes per 20-question attempt, so 1,000 candidates
cost about 30,000 reads and 30,000 writes. Assumed prices (Blaze, list prices; check the current
page for `asia-south1` before relying on them): reads $0.06 per 100,000, writes $0.18 per 100,000,
deletes $0.02 per 100,000, free quota 50,000 reads, 20,000 writes and 20,000 deletes per day.

| Item      | Count  | Cost before free quota | After the daily free quota  |
| --------- | ------ | ---------------------- | --------------------------- |
| Reads     | 30,000 | $0.018                 | $0 (under 50,000)           |
| Writes    | 30,000 | $0.054                 | $0.018 (10,000 over 20,000) |
| **Total** |        | **about $0.07**        | **about $0.02**             |

Add the grading pass (one read per attempt, one write per attempt) and the admin results reads:
a few thousand more operations, still cents. Cloud Functions invocations are about 23,000 (1,000
x 23 calls) against 2 million free per month; compute and networking at this size are also cents.
Expect the whole 1,000-candidate run to cost well under one US dollar. Repeated test runs add up
linearly (each run is another 30,000 + 30,000 operations), and the free quota is per day and per
project, so a staging project that is also used for other work shares it.
