import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { candidateKey, normalizeName, normalizePhone } from '@quiz/shared';

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('A2 normalizePhone', () => {
  it.each([
    '0300 1234567',
    '03001234567',
    '+92 300 1234567',
    '+923001234567',
    '92300-1234567',
    '0092 300 1234567',
    '+92 (0)300 1234567',
    '+92 0300 1234567',
    '3001234567',
  ])('A2.1 %j -> 923001234567', (input) => {
    expect(normalizePhone(input)).toBe('923001234567');
  });

  it.each([
    ['tab', '0300\t1234567'],
    ['tabs around', '\t0300\t123\t4567\t'],
    ['non-breaking spaces', '0300 1234567'],
    ['non-breaking spaces with +92', '+92 300 1234567'],
    ['dots', '0300.123.4567'],
    ['dots with +92', '+92.300.1234567'],
  ])('A2.2 whitespace variant (%s) -> 923001234567', (_label, input) => {
    expect(normalizePhone(input)).toBe('923001234567');
  });

  it.each(['', '   ', 'abc', '0300-12345a7'])('A2.3 %j -> null', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it('A2.4 too short 0300123 -> null', () => {
    expect(normalizePhone('0300123')).toBeNull();
  });

  it('A2.4 too long +92 300 1234567 89 -> null', () => {
    expect(normalizePhone('+92 300 1234567 89')).toBeNull();
  });

  it('A2.5 other default country code: 07911 123456 with 44 -> 447911123456', () => {
    expect(normalizePhone('07911 123456', '44')).toBe('447911123456');
  });

  it('A2.5 explicit country code kept: +1 415 555 2671 with default 92 -> 14155552671', () => {
    expect(normalizePhone('+1 415 555 2671', '92')).toBe('14155552671');
  });

  it('A2.6 already international without plus is not double-prefixed', () => {
    expect(normalizePhone('923001234567')).toBe('923001234567');
    expect(normalizePhone('923001234567', '92')).toBe('923001234567');
  });

  it('A2.7 return value contains digits only', () => {
    const inputs = [
      '0300 1234567',
      '+92 (0)300 1234567',
      '0092 300 1234567',
      '92300-1234567',
      '0300.123.4567',
      '+92 300 1234567',
    ];
    for (const input of inputs) {
      const out = normalizePhone(input);
      expect(out).not.toBeNull();
      expect(out).toMatch(/^\d+$/);
    }
    const other = normalizePhone('+1 415 555 2671', '92');
    expect(other).toMatch(/^\d+$/);
    const uk = normalizePhone('07911 123456', '44');
    expect(uk).toMatch(/^\d+$/);
  });
});

describe('A2 normalizeName', () => {
  it.each(['  Muhammad   Ali ', 'muhammad ali', 'MUHAMMAD-ALI', 'Muhammad.Ali', "Muhammad 'Ali"])(
    'A2.8 %j -> muhammadali',
    (input) => {
      expect(normalizeName(input)).toBe('muhammadali');
    },
  );

  // محمد = U+0645 U+062D U+0645 U+062F ; علی = U+0639 U+0644 U+06CC
  const MUHAMMAD = 'محمد';
  const ALI = 'علی';
  it.each([
    ['space', `${MUHAMMAD} ${ALI}`],
    ['zero-width space', `${MUHAMMAD}​${ALI}`],
    ['ZWNJ', `${MUHAMMAD}‌${ALI}`],
  ])('A2.9 Urdu with %s -> محمدعلی', (_label, input) => {
    expect(normalizeName(input)).toBe(`${MUHAMMAD}${ALI}`);
  });

  it('A2.9 all Urdu variants give the same output', () => {
    const outs = [`${MUHAMMAD} ${ALI}`, `${MUHAMMAD}​${ALI}`, `${MUHAMMAD}‌${ALI}`].map(normalizeName);
    expect(new Set(outs).size).toBe(1);
  });

  it('A2.10 fullwidth forms fold: ＡＬＩ -> ali', () => {
    expect(normalizeName('ＡＬＩ')).toBe('ali');
  });

  it('A2.11 digits are kept: Ali 2 -> ali2', () => {
    expect(normalizeName('Ali 2')).toBe('ali2');
  });

  it.each(['...', "-'.!?", ' - . , ; : ( ) '])('A2.12 only punctuation %j -> empty string', (input) => {
    expect(normalizeName(input)).toBe('');
  });
});

describe('A2 candidateKey', () => {
  it('A2.13 returns a 64-char lowercase hex string', async () => {
    const key = await candidateKey('923001234567', 'muhammadali', 'ahmed');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  it('A2.14 equals SHA-256 hex of phone|name|father (computed with node:crypto)', async () => {
    const expected = sha256('923001234567|muhammadali|ahmed');
    expect(await candidateKey('923001234567', 'muhammadali', 'ahmed')).toBe(expected);
  });

  it('A2.15 swapped name/father gives a different key; same inputs give the same key', async () => {
    const a = await candidateKey('923001234567', 'muhammadali', 'ahmed');
    const b = await candidateKey('923001234567', 'ahmed', 'muhammadali');
    const a2 = await candidateKey('923001234567', 'muhammadali', 'ahmed');
    expect(a).not.toBe(b);
    expect(a).toBe(a2);
  });

  it('A2.16 Urdu names hash as UTF-8 (matches node:crypto)', async () => {
    const name = 'محمدعلی'; // محمدعلی
    const father = 'احمد'; // احمد
    const expected = sha256(`923001234567|${name}|${father}`);
    expect(await candidateKey('923001234567', name, father)).toBe(expected);
  });
});
