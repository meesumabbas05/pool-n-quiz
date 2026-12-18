/**
 * Stage E automated checks (E1.1, E1.2, E6.1, E1.3) against the built web app.
 * `pnpm test:e` builds @quiz/web first. Paths: QUIZ_APP_DIR (default: the repo root),
 * QUIZ_WEB_DIR (default <app>/apps/web).
 *
 * First-load set for /q/:slug (computed here, independently of the app's check:budget):
 *   dist/index.html
 *   + every /assets/ JS/CSS file referenced by dist/index.html (entry script, modulepreload, stylesheets)
 *   + the manifest entry for index.html with all its static `imports` (recursively) and their `css`
 *   + the candidate route chunk(s): `dynamicImports` reachable from that set whose source path contains
 *     "candidate" (not "admin"), with their static imports and css.
 * Only .html/.js/.css count; font files are excluded. Sizes: raw bytes and per-file gzip (zlib level 9),
 * budgets 300 KiB raw / 120 KiB gzip (1 KB = 1024 bytes).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const APP_DIR = process.env.QUIZ_APP_DIR ?? fileURLToPath(new URL('../../../.', import.meta.url));
const WEB_DIR = process.env.QUIZ_WEB_DIR ?? join(APP_DIR, 'apps/web');
const DIST = join(WEB_DIR, 'dist');
const RAW_BUDGET = 300 * 1024;
const GZIP_BUDGET = 120 * 1024;
const FORBIDDEN = ['firebase/firestore', '@firebase/firestore', '@firebase/auth', 'papaparse', 'xlsx', 'qrcode'];
const FIREBASE_APP_NAME_MAP = /["'`]@firebase\/[a-z-]+["'`]\s*:\s*["'`]fire-[a-z-]+["'`]/g;
const FONT_RE = /\.(woff2?|ttf|otf|eot)$/i;
const COUNTED_RE = /\.(html|js|mjs|css)$/i;

type ManifestChunk = {
  file: string;
  src?: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
  assets?: string[];
};

function readManifest(): Record<string, ManifestChunk> {
  for (const p of [join(DIST, '.vite/manifest.json'), join(DIST, 'manifest.json')]) {
    if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8'));
  }
  throw new Error(`No Vite manifest in ${DIST} (.vite/manifest.json). E1 requires build.manifest (contract: check:budget uses it).`);
}

function htmlAssetRefs(html: string): string[] {
  const refs = new Set<string>();
  for (const m of html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)=["']([^"']+)["'][^>]*>/gi)) {
    const tag = m[0];
    const url = m[1]!;
    if (/^(https?:)?\/\//.test(url) || url.startsWith('data:')) continue;
    if (/rel=["']?(icon|manifest|apple-touch-icon)/i.test(tag)) continue;
    refs.add(url.replace(/^\.?\//, '').split(/[?#]/)[0]!);
  }
  return [...refs];
}

export type FirstLoad = { files: string[]; manifestKeys: string[]; candidateKeys: string[] };

export function firstLoadSet(): FirstLoad {
  const manifest = readManifest();
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  const files = new Set<string>(['index.html']);
  for (const ref of htmlAssetRefs(html)) files.add(ref);

  const visited = new Set<string>();
  const visit = (key: string) => {
    if (visited.has(key)) return;
    const c = manifest[key];
    if (!c) return;
    visited.add(key);
    files.add(c.file);
    for (const css of c.css ?? []) files.add(css);
    for (const imp of c.imports ?? []) visit(imp);
  };
  const entryKeys = Object.keys(manifest).filter(
    (k) => manifest[k]!.isEntry && (k.endsWith('index.html') || files.has(manifest[k]!.file)),
  );
  expect(entryKeys.length, 'manifest entry for index.html').toBeGreaterThan(0);
  entryKeys.forEach(visit);
  // Manifest chunks whose file is referenced by index.html are part of the static set too.
  for (const [k, c] of Object.entries(manifest)) if (files.has(c.file)) visit(k);

  const isCandidate = (k: string) => /candidate/i.test(k) && !/admin/i.test(k);
  const dyn = new Set<string>();
  for (const k of visited) for (const d of manifest[k]!.dynamicImports ?? []) if (isCandidate(d)) dyn.add(d);
  const candidateKeys = [...dyn];
  candidateKeys.forEach(visit);
  return {
    files: [...files].filter((f) => COUNTED_RE.test(f) && !FONT_RE.test(f)).sort(),
    manifestKeys: [...visited].sort(),
    candidateKeys,
  };
}

function sizes(files: string[]) {
  return files.map((f) => {
    const p = join(DIST, f);
    expect(existsSync(p), `${f} referenced but missing from dist`).toBe(true);
    const buf = readFileSync(p);
    return { file: f, raw: buf.length, gzip: gzipSync(buf, { level: 9 }).length };
  });
}

describe('E1 candidate bundle', () => {
  it('E1.1 first-load set for /q/:slug <= 300 KB raw and <= 120 KB gzip', () => {
    expect(existsSync(join(DIST, 'index.html')), `${DIST}/index.html (run pnpm test:e, which builds @quiz/web)`).toBe(true);
    const fl = firstLoadSet();
    if (fl.candidateKeys.length === 0) {
      console.warn('E1.1: no lazily loaded candidate route chunk found; assuming the candidate page is in the entry chunk');
    }
    const s = sizes(fl.files);
    const raw = s.reduce((n, x) => n + x.raw, 0);
    const gz = s.reduce((n, x) => n + x.gzip, 0);
    console.info(
      `E1.1 first-load set (${fl.files.length} files): raw ${(raw / 1024).toFixed(1)} KiB, gzip ${(gz / 1024).toFixed(1)} KiB\n` +
        s.map((x) => `  ${x.file}  ${x.raw} B raw, ${x.gzip} B gzip`).join('\n'),
    );
    expect(fl.files.some((f) => f.endsWith('.js'))).toBe(true);
    expect(raw, 'raw bytes').toBeLessThanOrEqual(RAW_BUDGET);
    expect(gz, 'gzip bytes').toBeLessThanOrEqual(GZIP_BUDGET);
  });

  it('E1.2 no first-load chunk contains Firestore/Auth/papaparse/xlsx/qrcode, and no admin chunk loads', () => {
    const fl = firstLoadSet();
    const hits: string[] = [];
    for (const f of fl.files.filter((x) => /\.(js|mjs|css)$/.test(x))) {
      // firebase/app itself carries a name map ("@firebase/firestore":"fire-fst", "@firebase/auth":"fire-auth", ...)
      // for its platform-logging header; those entries are not the SDKs and are ignored. The real SDKs still
      // contain their package names elsewhere (logger names, registerVersion).
      const text = readFileSync(join(DIST, f), 'utf8').replace(FIREBASE_APP_NAME_MAP, '');
      for (const s of FORBIDDEN) if (text.includes(s)) hits.push(`${f}: ${s}`);
    }
    expect(hits).toEqual([]);
    const adminChunks = fl.manifestKeys.filter((k) => /(^|\/)src\/admin\//.test(k));
    expect(adminChunks, 'admin modules in the candidate first-load set').toEqual([]);
  });
});

// ---------- E6.1 dictionaries ----------

const I18N_DIR = join(WEB_DIR, 'src/candidate/i18n');
const EXTS = ['.ts', '.tsx', '.js', '.mjs', '.json'];

function dictFile(lang: string): string | undefined {
  for (const e of EXTS) if (existsSync(join(I18N_DIR, lang + e))) return join(I18N_DIR, lang + e);
  for (const e of EXTS) if (existsSync(join(I18N_DIR, lang, 'index' + e))) return join(I18N_DIR, lang, 'index' + e);
  return undefined;
}

async function loadDict(lang: string): Promise<Record<string, unknown>> {
  const file = dictFile(lang);
  expect(file, `${I18N_DIR}/${lang}.{ts,tsx,js,json} should exist (have: ${existsSync(I18N_DIR) ? readdirSync(I18N_DIR).join(', ') : 'no dir'})`).toBeDefined();
  if (file!.endsWith('.json')) return JSON.parse(readFileSync(file!, 'utf8'));
  const mod: any = await import(/* @vite-ignore */ pathToFileURL(resolve(file!)).href);
  const isObj = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (isObj(mod.default)) return mod.default;
  if (isObj(mod[lang])) return mod[lang];
  const objs = Object.values(mod).filter(isObj);
  expect(objs.length, `${file} should export one dictionary object (default, named '${lang}', or a single object export)`).toBe(1);
  return objs[0] as Record<string, unknown>;
}

function flatKeys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) =>
    v !== null && typeof v === 'object' && !Array.isArray(v) ? flatKeys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('E6 candidate dictionaries', () => {
  it('E6.1 ur, en and ro dictionaries exist and have identical key sets', async () => {
    expect(existsSync(I18N_DIR) && statSync(I18N_DIR).isDirectory(), I18N_DIR).toBe(true);
    const keys: Record<string, string[]> = {};
    for (const lang of ['ur', 'en', 'ro']) keys[lang] = flatKeys(await loadDict(lang)).sort();
    expect(keys.en!.length).toBeGreaterThan(0);
    expect(keys.ur).toEqual(keys.en);
    expect(keys.ro).toEqual(keys.en);
  });
});

// ---------- E1.3 (last: it may rebuild dist) ----------

describe('E1.3 check:budget', () => {
  it('E1.3 pnpm --filter @quiz/web check:budget exits 0', { timeout: 300_000 }, () => {
    const r = spawnSync('pnpm', ['--filter', '@quiz/web', 'check:budget'], { cwd: APP_DIR, encoding: 'utf8', timeout: 290_000 });
    console.info(`E1.3 check:budget output:\n${(r.stdout ?? '').slice(-3000)}\n${(r.stderr ?? '').slice(-2000)}`);
    expect(r.error, String(r.error)).toBeUndefined();
    expect(r.status, 'exit code').toBe(0);
  });
});
