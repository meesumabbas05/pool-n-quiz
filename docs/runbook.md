# Runbook for the owner (Stage G5)

Everything below is run from the repo root unless it says otherwise. Replace `<project>` with your
Firebase project id (for example `my-quiz-prod`). Nothing here is run by the build or the tests.
The names of the services and console screens follow Google's current console; if a label has moved,
the command-line alternative given next to it is the stable one.

Tools: Node 22 or newer, `pnpm` (see `packageManager` in `package.json`), `firebase-tools` (comes
with `pnpm install`; run it as `pnpm exec firebase ...`), and the Google Cloud CLI `gcloud` for the
backup roles and restore. k6 only for load tests (`load/README.md`).

## 1. Create the Firebase project

1. Firebase console > Add project. Pick a project id you can type (`<project>`). Google Analytics
   is not needed.
2. Upgrade to the **Blaze** plan (Project settings > Usage and billing). Cloud Functions 2nd gen,
   Cloud Scheduler and Cloud Storage backups all need it. Set a budget alert (Billing > Budgets)
   at, for example, USD 10; a 1,000-candidate event costs cents (see section 12).
3. Build > Firestore Database > Create database. Edition: Standard, mode: **production**, location:
   **asia-south1 (Mumbai)**. The location cannot be changed later.
4. Build > Authentication > Get started > Sign-in method > enable **Email/Password** only. Leave
   email link off.
5. Project settings > General > Your apps > Add app > Web. Copy the config values (`apiKey`,
   `authDomain`, `projectId`, `appId`); they go into step 3.
6. Build > Hosting > Get started (just creates the site).
7. Point the repo at the project (this edits `.firebaserc`; commit it only if you want the id in the
   repo):
   ```sh
   pnpm exec firebase login
   pnpm exec firebase use --add     # choose <project>, alias "default"
   ```

Cloud Functions need these Google APIs; the first `firebase deploy` offers to enable them
(Cloud Functions, Cloud Build, Artifact Registry, Cloud Run, Eventarc, Pub/Sub, Cloud Scheduler).
Say yes. For the backup (section 6) also enable `firestore.googleapis.com` and
`cloudscheduler.googleapis.com`.

## 2. Install and check the code

```sh
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint && pnpm test      # all must pass before any deploy
```

## 3. Environment variables

### Web (build time, browser-visible)

Create `apps/web/.env.local` (git-ignored) with the values from step 1.5:

```
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=<project>.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=<project>
VITE_FIREBASE_APP_ID=...
```

`pnpm build:prod` fails if any is missing and strips the emulator code. Never deploy the output of
plain `pnpm build` (that is the emulator bundle). The hosting `predeploy` hook already runs
`build:prod`.

### Functions (deploy time, server side)

Create `functions/.env.<project>` (git-ignored; `functions/.env` also works). The build copies it
into `functions/deploy/`, which is where Firebase reads it. All are optional; defaults in brackets.
The full list with explanations is in `.env.example`.
**Never put secrets in `functions/.env*`** (these files are deployed with the code and read by anyone with
access to the functions); use Secret Manager for any secret.

```
# Rate limits (read on every request)
START_RATE_LIMIT_PER_MIN=300        # startAttempt per client IP per minute  [300]
RATE_LIMIT_SHARDS=10                # counter documents per IP per minute    [10]
ANSWER_RATE_LIMIT_PER_MIN=120       # saveAnswer + logTabEvent per attempt   [120]
# Scaling (read at deploy time)
FN_MIN_INSTANCES=0                  # all functions                          [0]
FN_CONCURRENCY=80                   # all functions                          [80]
CANDIDATE_MIN_INSTANCES=0           # candidate callables only               [0]
CANDIDATE_MAX_INSTANCES=100         # candidate callables only               [100]
CANDIDATE_CONCURRENCY=80            # candidate callables only               [80]
# Backup (read when the schedule runs)
BACKUP_BUCKET=<project>-backups     # bucket name or gs://name; unset = no backup
# App Check (read at deploy time)
ENFORCE_APP_CHECK=false             # see section 7
```

Changing a value means redeploying functions (`pnpm exec firebase deploy --only functions`).

## 4. Deploy

Order matters the first time: rules and indexes first, so the functions never run against closed
rules or a missing index.

```sh
pnpm build:prod                                          # builds shared, functions bundle and web
pnpm exec firebase deploy --only firestore:rules,firestore:indexes
pnpm exec firebase deploy --only functions
pnpm exec firebase deploy --only hosting
```

- `firestore:indexes` also applies the **TTL policy** on `rateLimits.expireAt` (declared in
  `firestore.indexes.json`) and the composite index on `attempts(status, deadlineAt)`. The index
  takes a few minutes to build; `expireAttempts` fails until it is ready. Check:
  `pnpm exec firebase firestore:indexes` or Firestore console > Indexes. The TTL policy shows under
  Firestore > TTL.
- `firebase deploy --only functions` runs the `predeploy` hooks in `firebase.json` (builds shared and
  the functions bundle into `functions/deploy/`) and uploads that folder.
- The first deploy creates two Cloud Scheduler jobs: `expireAttempts` (every minute) and
  `dailyFirestoreExport` (02:00 Asia/Karachi).
- The site is at `https://<project>.web.app`; candidate links are `https://<project>.web.app/q/<slug>`.
- Never run any of this with `--project demo-quiz`; that id is the offline emulator project.

## 5. Create the first admin

Admin sign-up is open (Decision 6: email and password only): open
`https://<project>.web.app/admin/signup`, enter name, email and password. That creates the Auth user
and `admins/{uid}` through `ensureAdmin`. Every admin sees only their own quizzes.

Because sign-up stays open until you close it, **anyone who finds `/admin/signup` can create an
admin account** (they see only their own quizzes, never yours). **Turn public sign-up off once the
first admin exists:** Firebase console > Authentication > Settings > User actions > untick "Enable
create (sign-up)". Existing admins can still sign in, and the app keeps working with it off: new
admins are added by a quiz creator (section 5a), and the sign-up page then says "New admin accounts
are by invitation only. Ask a quiz creator to add your email."

Then, in the admin screens: create the quiz, import questions (CSV or Excel), check the bank-size
warning, set windows or open it by hand, download the QR code.

## 5a. Co-admins on a quiz

Only a quiz's creator can add or remove co-admins (Decision 10). A co-admin can do everything the
creator can on that quiz except archive or unarchive it and manage admins. A co-admin's quiz also
shows in their own `/admin` list with a "Shared with you" badge.

- **Add:** open the quiz > Edit > "Quiz admins" card > type the person's email > "Add admin". If the
  email has no account yet, the server creates one (no password) and the page sends them Firebase's
  "set your password" email; only the owner of that inbox can get in. If sending fails, press "Send
  the link again". If they already have an account, they just sign in at `/admin` as usual.
- **Remove:** the same card > "Remove" next to their email > confirm. They lose access at once (the
  next read or call is refused). Their account and sign-in are not deleted.
- A co-admin's access starts only once their email is **verified**. Completing the set-password
  link verifies it; until then the card shows "Waiting for them to set their password" and the owner
  can press "Send the link again". This stops someone who registered that email first from
  getting in. The owner never needs a verified email.
- Adding an email whose **existing account is not yet verified** takes that account back: the server
  sets a new random password on it and signs out its sessions, so the person must use the emailed
  link to set a password. This also applies to a real admin who signed up themselves and never
  verified their email: they must do the same reset (the link goes to their own inbox). It stops
  someone who registered the email first, or changed the account's email, from keeping access. A
  co-admin must also sign in with the very email the creator invited.
- Removing a co-admin does not remove copies they made: a quiz they duplicated before being removed
  stays theirs.
- A quiz can have at most 20 co-admins. Adding is an addition: the creator stays the creator.
- The reset email: Firebase console > Authentication > Templates > Password reset. You can edit the
  subject and text there, and set the sender name to "Bahar-e-Danish" (Customize > sender name).
  The link opens Firebase's own page where the person picks a password.
- Deploy `firestore.rules` and the functions together with the web build: the rules and the
  `addQuizAdmin` / `removeQuizAdmin` callables are part of this feature.

## 6. Daily backup

`dailyFirestoreExport` runs every day at 02:00 Pakistan time and starts a managed export of the whole
database to `gs://<BACKUP_BUCKET>/firestore/<YYYY-MM-DD>`. If `BACKUP_BUCKET` is unset it logs a
warning and does nothing.

One-time setup (run with `gcloud` authenticated as a project owner; `gcloud auth login` and
`gcloud config set project <project>` first):

```sh
PROJECT=<project>
BUCKET=$PROJECT-backups
gcloud services enable firestore.googleapis.com cloudscheduler.googleapis.com

# 1. The bucket: same region as the database, uniform access, no public access.
gcloud storage buckets create gs://$BUCKET --location=asia-south1 \
  --uniform-bucket-level-access --public-access-prevention

# 2. Optional: delete exports after 30 days.
cat > /tmp/lifecycle.json <<'JSON'
{"rule":[{"action":{"type":"Delete"},"condition":{"age":30}}]}
JSON
gcloud storage buckets update gs://$BUCKET --lifecycle-file=/tmp/lifecycle.json

# 3. The service account that runs the function. 2nd gen functions run as the default compute
#    service account unless you set another one.
PROJECT_NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
SA=$PROJECT_NUMBER-compute@developer.gserviceaccount.com

# 4. IAM role 1: lets the function's service account call the Firestore export API.
gcloud projects add-iam-policy-binding $PROJECT \
  --member=serviceAccount:$SA --role=roles/datastore.importExportAdmin

# 5. IAM role 2: lets the Firestore service agent write the export files into the bucket.
gcloud storage buckets add-iam-policy-binding gs://$BUCKET \
  --member=serviceAccount:service-$PROJECT_NUMBER@gcp-sa-firestore.iam.gserviceaccount.com \
  --role=roles/storage.admin

# 6. Google's scheduled-export guide also grants the calling account storage access on the bucket.
gcloud storage buckets add-iam-policy-binding gs://$BUCKET \
  --member=serviceAccount:$SA --role=roles/storage.admin
```

This follows Google's scheduled-export guide. The roles, in words: **Cloud Datastore Import Export
Admin** (`roles/datastore.importExportAdmin`) on the project for the service account that runs the
function, and **Storage Admin** (`roles/storage.admin`) on the bucket for the Firestore service agent
(`service-$PROJECT_NUMBER@gcp-sa-firestore.iam.gserviceaccount.com`), because the export runs as
that agent and writes the files. If the agent does not exist yet, run one manual export first (the
console's Import/Export page or `gcloud firestore export`) so Google creates it.

Then set `BACKUP_BUCKET=<project>-backups` in `functions/.env.<project>` and redeploy functions.

Prove it works **before the event**: Cloud Scheduler console > `firebase-schedule-dailyFirestoreExport-asia-south1`
> Force run (or `gcloud scheduler jobs run firebase-schedule-dailyFirestoreExport-asia-south1 --location=asia-south1`).
Then:

```sh
gcloud storage ls gs://$BUCKET/firestore/                  # a folder dated today (Pakistan time)
gcloud firestore operations list                           # state SUCCESSFUL
```

Logs: Cloud Logging, filter `resource.labels.function_name="dailyFirestoreExport"`. "Firestore
export failed" lines mean the call was refused (almost always IAM or the API not enabled); the job
shows as failed in Cloud Scheduler, which is the signal to look.

## 7. App Check (optional)

The functions can refuse requests without a valid App Check token (`ENFORCE_APP_CHECK=true`). **The
web app in this repository does not obtain App Check tokens yet**, so turning enforcement on would
make every candidate call fail. Leave it `false` unless a later change adds the App Check client
(reCAPTCHA Enterprise or v3) to `apps/web` and you have tested it on staging with real phones.
Until then the protection against abuse is the per-IP and per-attempt rate limiting.

## 8. Staging dry run with about 20 real phones

Use a separate Firebase project (`<project>-staging`; same steps 1 to 6, a second `.env` file
`functions/.env.<project>-staging`, and `pnpm exec firebase use --add` with alias `staging`). Deploy with
`pnpm exec firebase deploy --project <project>-staging`.

Checklist (tick every line):

- [ ] Admin sign-up and sign-in work; the quiz is created with the real languages and categories.
- [ ] Real question file imported; bank-size warning understood; one question of each language looks
      right on a phone (Urdu text is right-to-left, options readable).
- [ ] QR code scans from another phone's camera and opens `/q/<slug>`.
- [ ] 20 phones, mixed Android and iPhone, on mobile data and on the venue Wi-Fi, take the quiz at
      the same time. Each answer shows the next question in about a second.
- [ ] Two candidates on one phone number with different names (the second goes through or waits
      for approval, as the quiz rule says).
- [ ] A candidate refreshes the page mid-quiz: same question, timer unchanged.
- [ ] A candidate switches apps/tabs: the warning appears; with auto-submit set, it submits.
- [ ] One candidate lets the timer run out: attempt becomes `timed_out`.
- [ ] A stuck candidate (clears browser data mid-quiz) sees `attempt_in_progress_elsewhere`; admin
      voids the attempt and grants one extra attempt; the candidate can restart.
- [ ] Results: grade, filter, shortlist, same-phone view, attempt detail, export CSV and Excel.
- [ ] The backup ran (section 6) and a **restore into the staging project** worked (section 10).
- [ ] The k6 run below finished with all thresholds green.

### k6 against staging

```sh
gcloud auth application-default login
# Raise the start limit and keep a few instances warm for the test (functions/.env.<staging>):
#   START_RATE_LIMIT_PER_MIN=5000
#   CANDIDATE_MIN_INSTANCES=3
pnpm exec firebase deploy --only functions --project <project>-staging
FIREBASE_WEB_API_KEY=<staging web api key> node load/seed.mjs --project <project>-staging | tail -1
k6 run -e BASE_URL=https://asia-south1-<project>-staging.cloudfunctions.net \
       -e SLUG=<slug from seed> -e VUS=1000 -e RAMP_SEC=60 load/k6/attempt.js
```

Green means: `save_answer_duration` p(95) under 1,000 ms, `http_req_failed` under 1 %, and
`attempts_submitted` above 99 %. More on reading the numbers and on cold starts is in
`load/README.md`. Afterwards put the staging limits back.

## 9. Event day

### Before (the day before and the morning of)

- [ ] Production deployed from a clean checkout of the tested commit; `pnpm test` was green on it.
- [ ] `functions/.env.<project>`: `START_RATE_LIMIT_PER_MIN` set above the expected starts per minute
      (venue Wi-Fi: see section 11); `CANDIDATE_MIN_INSTANCES=3` (or more); `BACKUP_BUCKET` set.
      Functions redeployed.
- [ ] Last night's backup exists in the bucket (section 6).
- [ ] Quiz configuration final; bank checked; scoring fields are locked after the first attempt.
- [ ] Open the quiz (manual switch or window). A complete test attempt yourself, with a
      throwaway phone number, is a good smoke check of the whole path (open, start, answer, submit);
      it is not needed to lock the quiz. Then void or ignore it (`voidAttempt` with a reason; it is
      audit-logged).
- [ ] Print or display the QR code and the short link. Test it with a phone that is not on your Wi-Fi.
- [ ] Admin page open on a laptop with a power cable, signed in; a second admin signed in on a phone.

### During

- [ ] Open the quiz at the announced time (or let the window do it) and watch the candidates arrive.
- [ ] Watch the **Pending names** queue (a new name on a phone that already has names waits for
      approval); approve or reject quickly so candidates are not waiting. Candidates see "waiting".
- [ ] A candidate stuck on another device or with cleared browser data: results page > the attempt >
      **Void attempt** (reason required) > **Grant extra attempt**. The candidate starts again.
- [ ] Watch Cloud Functions logs for ERROR lines (Logs Explorer, severity ERROR). A few
      `rate_limited` answers for a candidate are normal; many mean `START_RATE_LIMIT_PER_MIN` is too low:
      raise it and redeploy functions (takes a few minutes; candidates retry).
- [ ] Do not edit scoring fields after the first attempt (they are locked anyway).
- [ ] Close the quiz when time is up (manual switch, or the window ends). Running attempts continue
      until their own timer and are timed out automatically (every minute, 10 s grace).

### After

- [ ] Wait until the last timer has run out plus 2 minutes; then results page > **Recalculate / open
      results** (this runs `gradeQuiz`). Check that the count of attempts matches what you expect.
- [ ] Review same-phone groups, disqualify cheaters (reason required; reversible), set the shortlist.
- [ ] **Export** results and the shortlist to CSV and Excel; store the files outside Firebase too.
- [ ] Trigger a backup now (Cloud Scheduler > Force run) so the final state is saved.
- [ ] Put `CANDIDATE_MIN_INSTANCES` back to 0 and redeploy (idle warm instances cost money), set the
      start limit back to the default.
- [ ] Optionally disable new admin sign-ups again (section 5).

## 10. Restore from a backup

A restore **adds the backup's documents into the live database, overwriting any with the same path;
it does not delete documents that are not in the backup.** For a clean state, restore into a new,
empty Firestore database or project, or delete the affected collections first.

```sh
# Which backups exist
gcloud storage ls gs://<project>-backups/firestore/
# A dated folder contains <date>.overall_export_metadata
gcloud storage ls gs://<project>-backups/firestore/2026-12-21/

# Restore the whole database
gcloud firestore import gs://<project>-backups/firestore/2026-12-21 --project <project>
# Follow it
gcloud firestore operations list --project <project>
```

Notes: the date is Pakistan time (an export at 02:00 on the 21st is in `2026-12-21`). To restore only
some collections add `--collection-ids=quizzes,...` (subcollections come with their parent
collection group name in the export; check what you need first). Restoring into another project:
grant that project's Firestore service agent read access on the bucket, and use `--project`. Take a
fresh export before restoring over live data. Auth users are **not** part of a Firestore export; they
are not lost on a restore, but if the Firebase project itself is deleted, admins sign up again.

## 11. Venue Wi-Fi

- A venue's Wi-Fi usually gives every phone the **same public IP**. `startAttempt` is limited per IP
  (`START_RATE_LIMIT_PER_MIN`, default 300 per minute) so that a hundred candidates scanning the QR
  at once do not get `rate_limited`; for 1,000 starting within a minute raise it to 5,000 before the
  event. The default is a safe floor for abuse, not a venue number.
- Ask the venue for a connection that holds the expected number of phones (many routers drop
  clients above about 50 to 100). Have a plan B: candidates on mobile data also work, and each phone
  then has its own IP.
- Each saved answer is one small request; the quiz tolerates short drops (the page retries and the
  server timer keeps running), but a Wi-Fi outage longer than the quiz time loses the attempt.
- Test the real network with the staging dry run, not only from your office.

## 12. Cost of an event

About 30 reads and 30 writes of Firestore per 20-question attempt (requirements), so 1,000
candidates are about 30,000 reads and 30,000 writes. Assumed prices (US list prices, Blaze; to be checked on the
current pricing page for asia-south1 / Mumbai): reads USD 0.06 per 100,000, writes USD 0.18 per
100,000, daily free quota 50,000 reads and 20,000 writes. That is about **USD 0.07** before the free
quota and about **USD 0.02** after it (the extra 10,000 writes), plus about 23,000 function calls
(free tier is 2 million a month). Warm instances (`CANDIDATE_MIN_INSTANCES`) are the larger cost: a
few instances kept warm for a day are cents to a dollar or two. Cloud Storage for backups is
negligible. Load tests cost the same again for every run.

## 13. Roll back hosting

Hosting keeps the previous releases. If a deploy breaks the site:

- Console: Hosting > Release history > the previous release > ... > **Roll back**.
- Or from the command line: `pnpm exec firebase hosting:clone <site-id>@<version-id> <site-id>:live`.
  Find the version id in the console under Hosting > Release history (open the release's menu, the
  version id is shown with it); `<site-id>` is the site name shown at the top of the Hosting page
  (usually the project id).
- Candidates with the page open keep the old code until they reload; the functions are
  backward-compatible with the previous release as long as the deploy changed only the web app.

Functions and rules do not roll back with hosting. To go back, check out the previous tested commit
and deploy it (`pnpm build:prod` then `pnpm exec firebase deploy --only functions` and, if the rules changed,
`--only firestore:rules`); Firestore data is not touched by a deploy.

## 14. Known low issues accepted

These are limits recorded in the stage contracts and decisions; none is a blocker for the event:

- **Question cache window.** A question deactivated or edited less than 60 seconds ago can still be
  served to a new attempt, and `saveAnswer` reads question text from a per-instance cache that is up
  to 60 seconds old (Stage D, D7).
- **Resume needs the token.** A candidate who clears browser data or switches phone mid-quiz cannot
  resume; an admin must void the attempt and grant one more (Decision 1).
- **Answers are final** once the candidate presses Next (Decision 7).
- **Admin sign-in is email and password only** (Decision 6), and admin sign-up is open unless you
  disable it (section 5).
- **App Check is not wired in the web app** (section 7); abuse protection is rate limiting only.
- **Rate limiting is per IP and per minute with sharded counters**; a venue sharing one IP needs the
  higher limit in section 11. A limiter that fails answers `rate_limited` rather than letting the
  request through.
- **Cold starts.** With `CANDIDATE_MIN_INSTANCES=0` the first requests after a quiet period are
  slower. Keep a few instances warm on event day (`CANDIDATE_MIN_INSTANCES`). Starting a quiz does
  not depend on warm instances or on the quiz being locked already (`load/README.md`).
- **Backups are daily, not continuous**: at most one day of data can be lost; trigger a manual export
  before and after the event. Authentication users are not in the export.
- **Phase 2 items are not built**: the redo request form, audit log screens, images in questions and
  certificates (`PLAN.md`).

If you accepted other low issues in review that are not listed here, add them to this list.
