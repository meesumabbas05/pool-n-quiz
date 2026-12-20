/** Stage I §I1 / §I4: submission ID alphabet and search normalisation. */
import { describe, expect, it } from 'vitest';
import { normalizeSubmissionId, SUBMISSION_ID_ALPHABET } from '@quiz/shared';

describe('I1 SUBMISSION_ID_ALPHABET', () => {
  it('I1.6 is exactly the contract string: 31 unique characters, no 0, 1, I, L or O', () => {
    expect(SUBMISSION_ID_ALPHABET).toBe('23456789ABCDEFGHJKMNPQRSTUVWXYZ');
    expect(SUBMISSION_ID_ALPHABET).toHaveLength(31);
    expect(new Set(SUBMISSION_ID_ALPHABET).size).toBe(31);
    for (const c of ['0', '1', 'I', 'L', 'O']) expect(SUBMISSION_ID_ALPHABET).not.toContain(c);
  });
});

describe('I1 normalizeSubmissionId', () => {
  it('I1.5 a canonical ID is returned unchanged', () => {
    expect(normalizeSubmissionId('ABCD-2345')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('2345-6789')).toBe('2345-6789');
    expect(normalizeSubmissionId('ZZZZ-ZZZZ')).toBe('ZZZZ-ZZZZ');
  });

  it('I1.5 trims, upper-cases, removes spaces and dashes, then formats XXXX-XXXX', () => {
    expect(normalizeSubmissionId('abcd2345')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('abcd-2345')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('  AbCd-2345  ')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('\tabcd2345\n')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('AB CD 23 45')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('A-B-C-D-2-3-4-5')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('ABCD--2345')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('-ABCD2345-')).toBe('ABCD-2345');
    expect(normalizeSubmissionId('ABC D2-345')).toBe('ABCD-2345');
  });

  it('I1.5 not exactly 8 characters after normalising -> null', () => {
    for (const s of ['', '   ', '-', 'ABCD-234', 'ABC-2345', 'ABCD-23456', 'ABCDE-2345', 'ABCD', '2345678', '234567892']) {
      expect(normalizeSubmissionId(s), JSON.stringify(s)).toBeNull();
    }
  });

  it('I1.5 characters outside the alphabet -> null (0, 1, I, L, O, symbols)', () => {
    for (const s of [
      'ABCD-2340',
      'ABCD-2341',
      'ABCI-2345',
      'abci2345', // i -> I
      'abcl2345', // l -> L
      'ABCO-2345',
      'abco2345',
      'ABCD_2345',
      'ABCD.2345',
      'ABCD/2345',
      'ABCD-234!',
      'ÀBCD-2345',
    ]) {
      expect(normalizeSubmissionId(s), s).toBeNull();
    }
  });

  it('I1.5 non-strings -> null', () => {
    for (const v of [undefined, null, 42, true, {}, [], ['ABCD-2345']]) {
      expect(normalizeSubmissionId(v), String(v)).toBeNull();
    }
  });
});
