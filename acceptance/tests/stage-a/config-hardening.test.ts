import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockedFieldChanges, validateQuizConfig, type QuizConfig } from '@quiz/shared';

// Cases added after the Stage B review (contract revision 94b6759).
function base(): any {
  return {
    title: 'Test', slug: 'test-quiz', durationSec: 600, questionsPerAttempt: 10,
    categories: [ { id: 'a', name: 'Fiqh', count: 6 }, { id: 'b', name: 'Seerah', count: 4 } ],
    languages: ['en', 'ur'], marksPerQuestion: 1,
    negativeMarking: { enabled: true, penalty: 0.25 },
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    display: { shuffleOptions: true, autoSubmitAfterSwitches: 0, tabWarningText: {} },
  };
}
const codes = (c: any) => {
  const r = validateQuizConfig(c as QuizConfig);
  return r.ok ? [] : r.errors.map((e) => `${e.code}@${e.field}`);
};

describe('A8 config hardening', () => {
  it('A8.1 wrong types are type_invalid', () => {
    const c1 = base(); c1.negativeMarking.enabled = { deep: 1 };
    expect(codes(c1)).toContain('type_invalid@negativeMarking.enabled');
    const c2 = base(); c2.display.shuffleOptions = 'no';
    expect(codes(c2)).toContain('type_invalid@display.shuffleOptions');
    const c3 = base(); c3.title = 42;
    expect(codes(c3).some((x) => x.endsWith('@title'))).toBe(true);
    const c4 = base(); c4.display.tabWarningText = { fr: 'x' };
    expect(codes(c4).some((x) => x.startsWith('type_invalid@display.tabWarningText'))).toBe(true);
    const c5 = base(); c5.display.tabWarningText = { ur: 5 };
    expect(codes(c5).some((x) => x.startsWith('type_invalid@display.tabWarningText'))).toBe(true);
  });
  it('A8.2 newNameOnSamePhone must be exactly auto/approval', () => {
    const c = base(); c.rules.newNameOnSamePhone = 'Approval';
    expect(codes(c)).toContain('new_name_rule_invalid@rules.newNameOnSamePhone');
    const ok = base(); ok.rules.newNameOnSamePhone = 'approval';
    expect(validateQuizConfig(ok).ok).toBe(true);
  });
  it('A8.3 length and count limits', () => {
    const t = base(); t.title = 'x'.repeat(201);
    expect(codes(t)).toContain('title_too_long@title');
    const t2 = base(); t2.title = 'x'.repeat(200);
    expect(validateQuizConfig(t2).ok).toBe(true);
    const n = base(); n.categories[0].name = 'y'.repeat(101);
    expect(codes(n)).toContain('category_name_too_long@categories[0].name');
    const w = base(); w.display.tabWarningText = { ur: 'z'.repeat(1001) };
    expect(codes(w)).toContain('tab_warning_too_long@display.tabWarningText.ur');
    const many = base();
    many.categories = Array.from({ length: 51 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, count: 1 }));
    many.questionsPerAttempt = 51;
    expect(codes(many)).toContain('too_many_categories@categories');
  });
  it('A8.4 numeric upper bounds', () => {
    const d = base(); d.durationSec = 86401; expect(codes(d)).toContain('duration_invalid@durationSec');
    const d2 = base(); d2.durationSec = 86400; expect(validateQuizConfig(d2).ok).toBe(true);
    const m = base(); m.marksPerQuestion = 1e300; expect(codes(m)).toContain('marks_invalid@marksPerQuestion');
    const p = base(); p.negativeMarking.penalty = Infinity; expect(codes(p).some((x) => x === 'penalty_invalid@negativeMarking.penalty' || x === 'type_invalid@negativeMarking.penalty')).toBe(true);
    const p2 = base(); p2.negativeMarking.penalty = 1001; expect(codes(p2)).toContain('penalty_invalid@negativeMarking.penalty');
    const a = base(); a.rules.autoNamesPerPhone = 51; expect(codes(a)).toContain('auto_names_invalid@rules.autoNamesPerPhone');
    const s = base(); s.display.autoSubmitAfterSwitches = 101; expect(codes(s)).toContain('auto_submit_invalid@display.autoSubmitAfterSwitches');
    const q = base(); q.questionsPerAttempt = 501; q.categories = [{ id: 'a', name: 'A', count: 501 }];
    expect(codes(q)).toContain('questions_per_attempt_invalid@questionsPerAttempt');
  });
  it('A8.5 country code is locked', () => {
    const b = base(); const a = base(); a.rules.defaultCountryCode = '1';
    expect(lockedFieldChanges(b, a)).toEqual(['rules.defaultCountryCode']);
    const r = base(); r.rules.autoNamesPerPhone = 5;
    expect(lockedFieldChanges(b, r)).toEqual([]);
  });
});

describe('A9 fresh clone', () => {
  it('A9.1 a fresh clone installs, typechecks and builds', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quiz-clone-'));
    try {
      const opts = { cwd: dir, stdio: 'pipe' as const, timeout: 600_000 };
      execSync(`git clone -q ${join(__dirname, '../../../.')} app`, opts);
      const app = { ...opts, cwd: join(dir, 'app') };
      execSync('pnpm install --frozen-lockfile --offline || pnpm install --frozen-lockfile', app);
      execSync('pnpm typecheck', app);
      execSync('pnpm build', app);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
