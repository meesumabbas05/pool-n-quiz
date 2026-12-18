// Bundles the functions into functions/deploy/ so @quiz/shared (an unpublished
// workspace package) is inlined. deploy/ gets its own minimal package.json with
// only the runtime dependencies, because Cloud Build's `npm install` cannot
// resolve the `workspace:*` protocol used by the dev package.json.
import { build } from 'esbuild'
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const out = join(root, 'deploy')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

await build({
  entryPoints: [join(root, 'src/index.ts')],
  outfile: join(out, 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  conditions: ['source'],
  external: Object.keys(pkg.dependencies ?? {}).flatMap((d) => [d, `${d}/*`]),
})

writeFileSync(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name: pkg.name,
      private: true,
      type: 'module',
      main: 'index.js',
      engines: pkg.engines,
      dependencies: pkg.dependencies,
    },
    null,
    2,
  ) + '\n',
)

// Environment files (functions/.env, functions/.env.<projectId>, git-ignored) are copied next to the
// bundle: Firebase (deploy and emulators) reads them from the functions source directory, which is
// deploy/, and this script recreates that directory on every build. `.env.example` is not copied.
for (const f of readdirSync(root)) {
  if (/^\.env(\..+)?$/.test(f) && f !== '.env.example') copyFileSync(join(root, f), join(out, f))
}

// Local emulator only: let the SDK be found from deploy/. firebase.json ignores node_modules,
// so this link is never uploaded and Cloud Build installs the dependencies itself.
symlinkSync('../node_modules', join(out, 'node_modules'), 'dir')
