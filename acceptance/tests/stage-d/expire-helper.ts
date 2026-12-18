/**
 * Locates the app's exported `expireOverdueAttempts(now: number)` helper (Stage D §D6) so it can be
 * called directly from the test process. The helper talks to the Firestore emulator through the
 * app's own firebase-admin (FIRESTORE_EMULATOR_HOST / GCLOUD_PROJECT are set by the harness).
 *
 * Search order:
 *   1. EXPIRE_HELPER_MODULE (absolute path to a JS/TS module exporting it), if set;
 *   2. <functions>/deploy/index.js (the bundle the emulator runs);
 *   3. any non-test .ts file under <functions>/src that exports it.
 * <functions> = QUIZ_FUNCTIONS_DIR, default ../functions.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type ExpireFn = (now: number) => unknown;

const FUNCTIONS_DIR =
  process.env.QUIZ_FUNCTIONS_DIR ?? fileURLToPath(new URL('../../../functions', import.meta.url));

const EXPORT_RE =
  /export\s+(?:async\s+)?function\s+expireOverdueAttempts\b|export\s+(?:const|let|var)\s+expireOverdueAttempts\b|export\s*\{[^}]*\bexpireOverdueAttempts\b[^}]*\}/;

function tsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'node_modules') return [];
    if (statSync(p).isDirectory()) return tsFiles(p);
    return /\.(m?ts)$/.test(name) && !/\.test\.m?ts$/.test(name) ? [p] : [];
  });
}

export async function loadExpireOverdueAttempts(): Promise<{ fn: ExpireFn; from: string }> {
  const tried: string[] = [];
  const candidates: string[] = [];
  if (process.env.EXPIRE_HELPER_MODULE) candidates.push(process.env.EXPIRE_HELPER_MODULE);
  candidates.push(join(FUNCTIONS_DIR, 'deploy/index.js'));
  candidates.push(...tsFiles(join(FUNCTIONS_DIR, 'src')).filter((f) => EXPORT_RE.test(readFileSync(f, 'utf8'))));
  for (const file of candidates) {
    if (!existsSync(file)) {
      tried.push(`${file}: missing`);
      continue;
    }
    try {
      const mod: any = await import(/* @vite-ignore */ pathToFileURL(file).href);
      if (typeof mod.expireOverdueAttempts === 'function') return { fn: mod.expireOverdueAttempts, from: file };
      tried.push(`${file}: no expireOverdueAttempts export`);
    } catch (e) {
      tried.push(`${file}: import failed: ${(e as Error).message}`);
    }
  }
  throw new Error(`expireOverdueAttempts not found. Tried:\n${tried.join('\n')}`);
}
