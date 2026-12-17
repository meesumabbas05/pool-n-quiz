# Quiz app — working rules

Read first: [PLAN.md](PLAN.md) (stages, decisions), [docs/requirements.md](docs/requirements.md) (FR-1…FR-46, data model, CSV format), and the contract for the current stage in [docs/contracts/](docs/contracts/). Decisions in PLAN.md override the requirements doc. Contracts are binding: names, signatures, file paths, error codes and data shapes must match exactly, because independent acceptance tests are run against them.

## Stack
- pnpm workspace, TypeScript strict, ESM. Node 22 target for functions (local Node may be newer).
- `packages/shared` (`@quiz/shared`): pure logic, no Firebase imports, runs in browser and Node. Entry `packages/shared/src/index.ts` re-exports everything public.
- `functions/` (`@quiz/functions`): Cloud Functions 2nd gen, region `asia-south1`, `firebase-admin` + `firebase-functions` v2 callable functions.
- `apps/web` (`@quiz/web`): Vite + Preact. Candidate routes under `/q/:slug`, admin under `/admin`, lazily split so admin code never loads on the candidate page.
- Firebase emulators, project id `demo-quiz` (the `demo-` prefix keeps everything offline). Ports: auth 9099, firestore 8080, functions 5001, hosting 5002 (5000 is taken by macOS AirPlay), UI 4000.
- Tests: Vitest. Firestore rules tests with `@firebase/rules-unit-testing`.

## How to work
- Test-driven: for each unit, write the failing test first, then the code. Every contract item needs tests of its own. `pnpm test` at the root must run all workspace tests and pass before any commit.
- `pnpm typecheck` and `pnpm lint` must pass before any commit.
- Stay inside this repository. Don't read, list or search folders outside it.
- Don't push, don't add a git remote, don't deploy to a real Firebase project.

## Commits
Commit in small, working steps (each one builds and passes tests). Commit messages must let a reader who never saw the conversation understand the change:

```
<type>(<scope>): <short summary, imperative, ≤ 72 chars>

What: the concrete changes (files/modules, behaviour added or changed).
Why: the requirement (FR-n / Decision n / contract item) or reason behind it.
Fix commits: the problem being fixed — the observed wrong behaviour, its root
cause, and how the change fixes it; cite the review item if there is one.
Notes: trade-offs, assumptions, anything deferred.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
```

Types: feat, fix, test, refactor, chore, docs, perf.
