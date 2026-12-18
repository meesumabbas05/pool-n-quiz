import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../../../load/k6/attempt.js', import.meta.url));

describe('G3/G6 k6 script', () => {
  it('G6.7 declares the three thresholds', () => {
    const out = execFileSync('k6', ['inspect', script], {
      encoding: 'utf8',
      env: { ...process.env, BASE_URL: 'http://127.0.0.1:5001/demo-quiz/asia-south1', SLUG: 'x' },
    });
    const opts = JSON.parse(out) as { thresholds?: Record<string, unknown> };
    const t = JSON.stringify(opts.thresholds ?? {});
    expect(Object.keys(opts.thresholds ?? {})).toEqual(
      expect.arrayContaining(['http_req_failed', 'save_answer_duration', 'attempts_submitted']),
    );
    expect(t).toMatch(/rate\s*<\s*0?\.01/);
    expect(t).toMatch(/p\(95\)\s*<\s*1000/);
    expect(t).toMatch(/rate\s*>\s*0?\.99/);
  });
});
