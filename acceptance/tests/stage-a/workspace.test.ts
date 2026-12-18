import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../../', import.meta.url));
const TEN_MIN = 10 * 60 * 1000;

function run(cmd: string): void {
  try {
    execSync(cmd, { cwd: APP, stdio: 'pipe', timeout: TEN_MIN, env: { ...process.env, CI: 'true' } });
  } catch (err) {
    const e = err as { status?: number; stdout?: Buffer; stderr?: Buffer };
    const out = `${e.stdout?.toString() ?? ''}\n${e.stderr?.toString() ?? ''}`.slice(-4000);
    throw new Error(`\`${cmd}\` failed (exit ${e.status}) in ${APP}:\n${out}`);
  }
}

function readJson(rel: string): any {
  const p = `${APP}${rel}`;
  expect(existsSync(p), `${rel} should exist`).toBe(true);
  return JSON.parse(readFileSync(p, 'utf8'));
}

describe('A0 workspace', () => {
  it('A0.1 pnpm install --frozen-lockfile succeeds', () => {
    run('pnpm install --frozen-lockfile');
  }, TEN_MIN);

  it('A0.2 pnpm typecheck exits 0', () => {
    run('pnpm typecheck');
  }, TEN_MIN);

  it('A0.2 pnpm lint exits 0', () => {
    run('pnpm lint');
  }, TEN_MIN);

  it('A0.2 pnpm test exits 0', () => {
    run('pnpm test');
  }, TEN_MIN);

  it('A0.2 pnpm build exits 0', () => {
    run('pnpm build');
  }, TEN_MIN);

  it('A0.3 firebase.json emulator ports and hosting public; .firebaserc default demo-quiz', () => {
    const fb = readJson('firebase.json');
    expect(fb.emulators?.auth?.port).toBe(9099);
    expect(fb.emulators?.firestore?.port).toBe(8080);
    expect(fb.emulators?.functions?.port).toBe(5001);
    expect(fb.emulators?.hosting?.port).toBe(5002);
    const hosting = Array.isArray(fb.hosting) ? fb.hosting[0] : fb.hosting;
    expect(hosting?.public).toBe('apps/web/dist');

    const rc = readJson('.firebaserc');
    expect(rc.projects?.default).toBe('demo-quiz');
  });
});
