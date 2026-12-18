# Acceptance suites

Independent tests written from the stage contracts in `docs/contracts/` and kept apart from the builders during development. They test the app through its public contracts (source files, emulators, built bundles, k6 script) and run against the repo they live in.

`acceptance/` is its own pnpm project (own `pnpm-workspace.yaml` and lockfile), not part of the root workspace. Install once:

    pnpm test:acceptance:install      # from the repo root
    # or: pnpm --dir acceptance install --frozen-lockfile

Run from `acceptance/`:

| Stage | Command |
| --- | --- |
| A shared core, workspace checks | `pnpm test:a:unit`, `pnpm test:a:rules` (emulator), `pnpm test:a` (both) |
| B rules/functions | `pnpm test:b` |
| C CSV/functions | `pnpm test:c:unit`, `pnpm test:c` |
| D attempts, rate limit | `pnpm test:d` |
| E candidate bundle | `pnpm test:e` |
| F | `pnpm test:f:unit`, `pnpm test:f` |
| G backup, load | `pnpm test:g:unit`, `pnpm test:g` |

The `test:b`..`test:g` commands build the app, then run the suite inside `firebase emulators:exec`, so they need the Firebase CLI (`firebase-tools` from the root install) and Java for the emulators. Stage G load tests also need `k6` on the PATH.

The rate-limit test is opt-in:

    RUN_RATE_LIMIT_TEST=1 START_RATE_LIMIT_PER_MIN=3 RATE_LIMIT_SHARDS=1 pnpm test:d:ratelimit

`pnpm typecheck` in `acceptance/` type-checks the tests.
