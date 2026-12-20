/**
 * Stage I §I2: createQuiz / updateQuiz / duplicateQuiz store ageLimit
 * (docs/contracts/stage-i-dob-age-submission-id.md). Runs against the emulators (see `pnpm test:i`).
 */
import { Timestamp } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, callFn, expectCallError, expectOk, resetEmulators, type TestUser } from '../../harness/emulators';
import { uniqueSlug, validConfig } from '../../harness/fixtures';
import { newOwner } from '../../stage-d/helpers';

const LIMIT = { minAge: 8, maxAge: 14, asOf: '2027-01-01' };

let owner: TestUser;

beforeEach(async () => {
  await resetEmulators();
  owner = await newOwner('i2');
});

const quizDoc = async (id: string) => (await adminDb().doc(`quizzes/${id}`).get()).data()!;
const quizCount = async () => (await adminDb().collection('quizzes').get()).size;

async function create(config: Record<string, unknown>): Promise<string> {
  return expectOk(await callFn<{ quizId: string }>('createQuiz', { config }, owner.idToken)).quizId;
}
const update = (quizId: string, config: Record<string, unknown>) => callFn('updateQuiz', { quizId, config }, owner.idToken);

const INVALID: [unknown, { field: string; code: string }][] = [
  ['8-14', { field: 'ageLimit', code: 'type_invalid' }],
  [{ minAge: '8', maxAge: null, asOf: '2027-01-01' }, { field: 'ageLimit.minAge', code: 'type_invalid' }],
  [{ minAge: 0, maxAge: null, asOf: '2027-01-01' }, { field: 'ageLimit.minAge', code: 'age_invalid' }],
  [{ minAge: null, maxAge: 101, asOf: '2027-01-01' }, { field: 'ageLimit.maxAge', code: 'age_invalid' }],
  [{ minAge: null, maxAge: 8.5, asOf: '2027-01-01' }, { field: 'ageLimit.maxAge', code: 'age_invalid' }],
  [{ minAge: 15, maxAge: 14, asOf: '2027-01-01' }, { field: 'ageLimit', code: 'age_range_invalid' }],
  [{ minAge: null, maxAge: null, asOf: '2027-02-30' }, { field: 'ageLimit.asOf', code: 'age_as_of_invalid' }],
  [{ minAge: 8, maxAge: null, asOf: null }, { field: 'ageLimit.asOf', code: 'age_as_of_required' }],
];

describe('I2 createQuiz ageLimit', () => {
  it('I2.9 stores ageLimit as given', async () => {
    const id = await create({ ...validConfig(uniqueSlug('i2c')), ageLimit: LIMIT });
    expect((await quizDoc(id)).ageLimit).toEqual(LIMIT);
    const asOfOnly = { minAge: null, maxAge: null, asOf: '2027-03-01' };
    const id2 = await create({ ...validConfig(uniqueSlug('i2c')), ageLimit: asOfOnly });
    expect((await quizDoc(id2)).ageLimit).toEqual(asOfOnly);
    const minOnly = { minAge: 10, maxAge: null, asOf: '2027-03-01' };
    const id3 = await create({ ...validConfig(uniqueSlug('i2c')), ageLimit: minOnly });
    expect((await quizDoc(id3)).ageLimit).toEqual(minOnly);
  });

  it('I2.9 missing or null ageLimit is stored as null', async () => {
    const id1 = await create(validConfig(uniqueSlug('i2n')));
    const d1 = await quizDoc(id1);
    expect('ageLimit' in d1, 'ageLimit field stored').toBe(true);
    expect(d1.ageLimit).toBeNull();
    const id2 = await create({ ...validConfig(uniqueSlug('i2n')), ageLimit: null });
    expect((await quizDoc(id2)).ageLimit).toBeNull();
  });

  it('I2.10 invalid ageLimit -> validation_failed with the field error; nothing written', async () => {
    for (const [ageLimit, err] of INVALID) {
      const res = await callFn('createQuiz', { config: { ...validConfig(uniqueSlug('i2bad')), ageLimit } }, owner.idToken);
      const e = expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
      expect(e.details.errors, JSON.stringify(ageLimit)).toContainEqual(err);
    }
    expect(await quizCount()).toBe(0);
  });
});

describe('I2 updateQuiz ageLimit', () => {
  it('I2.11 sets, changes and clears ageLimit; omitted -> null', async () => {
    const config = validConfig(uniqueSlug('i2u'));
    const id = await create(config);
    expect(expectOk(await update(id, { ...config, ageLimit: LIMIT }))).toEqual({ ok: true });
    expect((await quizDoc(id)).ageLimit).toEqual(LIMIT);
    const next = { minAge: null, maxAge: 16, asOf: '2027-06-30' };
    expectOk(await update(id, { ...config, ageLimit: next }));
    expect((await quizDoc(id)).ageLimit).toEqual(next);
    expectOk(await update(id, { ...config, ageLimit: null }));
    expect((await quizDoc(id)).ageLimit).toBeNull();
    expectOk(await update(id, { ...config, ageLimit: LIMIT }));
    expectOk(await update(id, { ...config }));
    expect((await quizDoc(id)).ageLimit).toBeNull();
  });

  it('I2.12 invalid ageLimit on update -> validation_failed; stored value unchanged', async () => {
    const config = validConfig(uniqueSlug('i2ub'));
    const id = await create({ ...config, ageLimit: LIMIT });
    for (const [ageLimit, err] of INVALID) {
      const e = expectCallError(await update(id, { ...config, ageLimit }), 'INVALID_ARGUMENT', 'validation_failed');
      expect(e.details.errors, JSON.stringify(ageLimit)).toContainEqual(err);
    }
    expect((await quizDoc(id)).ageLimit).toEqual(LIMIT);
  });

  it('I2.13 ageLimit can change after the quiz is locked (not a locked field)', async () => {
    const config = validConfig(uniqueSlug('i2l'));
    const id = await create({ ...config, ageLimit: LIMIT });
    await adminDb().doc(`quizzes/${id}`).update({ lockedAt: Timestamp.now() });
    const next = { minAge: 9, maxAge: 15, asOf: '2027-02-01' };
    expect(expectOk(await update(id, { ...config, ageLimit: next }))).toEqual({ ok: true });
    expect((await quizDoc(id)).ageLimit).toEqual(next);
    expectOk(await update(id, { ...config, ageLimit: null }));
    expect((await quizDoc(id)).ageLimit).toBeNull();
    expectOk(await update(id, { ...config, ageLimit: LIMIT }));
    expect((await quizDoc(id)).ageLimit).toEqual(LIMIT);
    expect((await quizDoc(id)).lockedAt).not.toBeNull();
    // a locked field still refuses alongside
    const res = await update(id, { ...config, durationSec: config.durationSec + 60, ageLimit: next });
    expectCallError(res, 'FAILED_PRECONDITION', 'locked_fields');
    expect(res.error!.details.fields).not.toContain('ageLimit');
    expect((await quizDoc(id)).ageLimit).toEqual(LIMIT);
  });
});

describe('I2 duplicateQuiz ageLimit', () => {
  it('I2.14 duplicateQuiz copies ageLimit (set or null)', async () => {
    const id = await create({ ...validConfig(uniqueSlug('i2d')), ageLimit: LIMIT });
    const dup = expectOk(await callFn<{ quizId: string }>('duplicateQuiz', { quizId: id, slug: uniqueSlug('i2dn') }, owner.idToken));
    expect((await quizDoc(dup.quizId)).ageLimit).toEqual(LIMIT);

    const id2 = await create(validConfig(uniqueSlug('i2d')));
    const dup2 = expectOk(await callFn<{ quizId: string }>('duplicateQuiz', { quizId: id2, slug: uniqueSlug('i2dn') }, owner.idToken));
    expect((await quizDoc(dup2.quizId)).ageLimit ?? null).toBeNull();
  });
});
