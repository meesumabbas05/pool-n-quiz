import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { candidateKey, isEnglishName, normalizeName, normalizePhone } from './identity.js'

describe('normalizePhone (default country code 92)', () => {
  it.each([
    ['03001234567', '923001234567'],
    ['0300 1234567', '923001234567'],
    ['0300-123-4567', '923001234567'],
    ['(0300) 123.4567', '923001234567'],
    ['[0300]1234567', '923001234567'],
    ['3001234567', '923001234567'],
    ['923001234567', '923001234567'],
    ['+923001234567', '923001234567'],
    ['+92 300 1234567', '923001234567'],
    ['+92-300-1234567', '923001234567'],
    ['00923001234567', '923001234567'],
    ['0092 300 1234567', '923001234567'],
    ['+92 0300 1234567', '923001234567'],
    ['0092 0300 1234567', '923001234567'],
    ['  0300 1234567  ', '923001234567'],
    ['0300 1234567', '923001234567'],
    ['۰۳۰۰۱۲۳۴۵۶۷', '923001234567'],
    ['٠٣٠٠١٢٣٤٥٦٧', '923001234567'],
    ['０３００１２３４５６７', '923001234567'],
    ['0321 1234567', '923211234567'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected)
  })

  it.each([
    [''],
    ['   '],
    ['+'],
    ['abc'],
    ['0300ABC4567'],
    ['0300 123 456x'],
    ['0300123456'], // too short (11 digits after prefix)
    ['030012345678'], // too long
    ['+92 300 123456'],
    ['+92 300 12345678'],
    ['92300123456'], // 11 digits starting with 92: treated as national, becomes 13 digits
    ['+03001234567'], // country code cannot start with 0
    ['0003001234567'],
    ['03+001234567'],
    ['0300/1234567'],
  ])('rejects %j', (input) => {
    expect(normalizePhone(input)).toBeNull()
  })

  it('accepts foreign numbers with + or 00 (8-15 digits)', () => {
    expect(normalizePhone('+44 7700 900123')).toBe('447700900123')
    expect(normalizePhone('0044 7700 900123')).toBe('447700900123')
    expect(normalizePhone('+1 415 555 2671')).toBe('14155552671')
    expect(normalizePhone('+966 5 5123 4567')).toBe('966551234567')
  })

  it('rejects foreign numbers outside 8-15 digits', () => {
    expect(normalizePhone('+1234567')).toBeNull()
    expect(normalizePhone('+1234567890123456')).toBeNull()
  })

  it('is idempotent on its own output', () => {
    const once = normalizePhone('0300 1234567')!
    expect(normalizePhone(once)).toBe(once)
  })
})

describe('normalizePhone with another default country code', () => {
  it('replaces trunk 0 with the default code', () => {
    expect(normalizePhone('07700 900123', '44')).toBe('447700900123')
  })
  it('prepends the code when there is no trunk 0', () => {
    expect(normalizePhone('7700900123', '44')).toBe('447700900123')
  })
  it('does not double the code on a full international number', () => {
    expect(normalizePhone('447700900123', '44')).toBe('447700900123')
    expect(normalizePhone('+44 07700 900123', '44')).toBe('447700900123')
  })
  it('uses 8-15 digits for plausibility', () => {
    expect(normalizePhone('012345', '44')).toBeNull() // 442345.. too short (8 needed)
    expect(normalizePhone('0123456', '44')).toBe('44123456')
    expect(normalizePhone('0123456789012345', '44')).toBeNull()
  })
  it('still accepts a Pakistani number given with +92', () => {
    expect(normalizePhone('+92 300 1234567', '44')).toBe('923001234567')
  })
})

describe('normalizePhone default country code validation (R-A3)', () => {
  it('tolerates and strips + or 00 on the default code', () => {
    expect(normalizePhone('0300 1234567', '+92')).toBe('923001234567')
    expect(normalizePhone('0300 1234567', '0092')).toBe('923001234567')
    expect(normalizePhone('07700 900123', '+44')).toBe('447700900123')
  })
  it.each([[''], ['+'], ['0'], ['092'], ['abc'], ['12345'], ['9 2'], ['+0'], ['-92'], ['++92']])(
    'returns null for invalid default code %j',
    (cc) => {
      expect(normalizePhone('03001234567', cc)).toBeNull()
    },
  )
  it('accepts 1 to 4 digit codes', () => {
    expect(normalizePhone('4155552671', '1')).toBe('14155552671')
    expect(normalizePhone('012345678', '1264')).toBe('1264' + '12345678')
  })
})

describe('normalizeName Arabic/Urdu folding (R-A4)', () => {
  it.each([
    ['علي', 'علی'], // Arabic yeh vs Farsi yeh
    ['على', 'علی'], // alef maksura
    ['كامران', 'کامران'], // Arabic kaf vs keheh
    ['محـــمد', 'محمد'], // tatweel
    ['مُحَمَّد', 'محمد'], // harakat
    ['محمّد', 'محمد'], // shadda
    ['İbrahim', 'ibrahim'], // dotted capital I
    ['ہاشم', 'هاشم'], // heh goal vs Arabic heh
    ['فاطمة', 'فاطمۃ'], // teh marbuta
    ['أحمد', 'احمد'], // alef hamza above
    ['إبراهيم', 'ابراہیم'],
    ['آمنہ', 'امنہ'], // alef madda
    ['ہۀ', 'ہہ'], // U+06C0
    ['اَ\u0670', 'ا'], // superscript alef
  ])('%s matches %s', (a, b) => {
    expect(normalizeName(a)).toBe(normalizeName(b))
  })
  it('produces the canonical Urdu forms', () => {
    expect(normalizeName('كاره')).toBe('\u06a9\u0627\u0631\u06c1')
    expect(normalizeName('ي')).toBe('\u06cc')
  })
  it('keeps distinct names distinct', () => {
    expect(normalizeName('علی')).not.toBe(normalizeName('عمر'))
  })
})

describe('normalizeName', () => {
  it('lowercases and removes whitespace and punctuation', () => {
    expect(normalizeName('  Muhammad   Ali ')).toBe('muhammadali')
    expect(normalizeName("O'Brien-Smith, Jr.")).toBe('obriensmithjr')
  })
  it('removes symbols', () => {
    expect(normalizeName('Ali ☆ $Khan+')).toBe('alikhan')
  })
  it('applies NFKC (fullwidth, ligatures, compatibility forms)', () => {
    expect(normalizeName('ＡＬＩ')).toBe('ali')
    expect(normalizeName('ﬁza')).toBe('fiza')
  })
  it('keeps digits and letters of any script', () => {
    expect(normalizeName('Ali 2')).toBe('ali2')
    expect(normalizeName('محمد علی')).toBe('محمدعلی')
    expect(normalizeName('علی، احمد۔')).toBe('علیاحمد')
  })
  it('removes zero-width and directional format characters', () => {
    const noisy = 'م‌ح‍م​د﻿ ‎‏‪‬ علی'
    expect(normalizeName(noisy)).toBe('محمدعلی')
  })
  it('treats names that differ only in invisibles as equal', () => {
    expect(normalizeName('نور‌ محمد')).toBe(normalizeName('نور محمد'))
  })
  it('removes tabs, newlines and non-breaking spaces', () => {
    expect(normalizeName('Ali\tKhan\n Jr')).toBe('alikhanjr')
  })
  it('returns empty string when nothing is left', () => {
    expect(normalizeName('')).toBe('')
    expect(normalizeName(' - . ​')).toBe('')
  })
})

describe('candidateKey', () => {
  it('is lowercase hex sha256 of phone|name|father', async () => {
    const expected = createHash('sha256').update('923001234567|ali|ahmed', 'utf8').digest('hex')
    const key = await candidateKey('923001234567', 'ali', 'ahmed')
    expect(key).toBe(expected)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
  })
  it('hashes Urdu text as UTF-8', async () => {
    const expected = createHash('sha256').update('923001234567|علی|احمد', 'utf8').digest('hex')
    expect(await candidateKey('923001234567', 'علی', 'احمد')).toBe(expected)
  })
  it('changes when any part changes and the separator matters', async () => {
    const a = await candidateKey('1', 'ab', 'c')
    expect(a).not.toBe(await candidateKey('1', 'a', 'bc'))
    expect(a).not.toBe(await candidateKey('2', 'ab', 'c'))
  })
})

describe('isEnglishName', () => {
  it.each([['Ali'], ['  Ali Khan  '], ["Mary-Ann O'Neil"], ['M. Ali'], ['a']])(
    'accepts %j',
    (input) => {
      expect(isEnglishName(input)).toBe(true)
    },
  )

  it.each([
    [''],
    ['   '],
    [". - '"],
    ['علی'],
    ['Ali علی'],
    ['Ali2'],
    ['Candidate_1'],
    ['Zoë'],
    ['Ａli'],
    ['Ali\tKhan'],
    ['Ali😀'],
    ['Ali,Khan'],
    ['Ali\u00a0Khan'],
  ])('rejects %j', (input) => {
    expect(isEnglishName(input)).toBe(false)
  })
})
