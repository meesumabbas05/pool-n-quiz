import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestContext,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { afterAll, beforeAll, describe, it } from 'vitest';

// QUIZ_RULES_PATH can override the rules file (used only to self-check this test).
const RULES =
  process.env.QUIZ_RULES_PATH ?? fileURLToPath(new URL('../../../../firestore.rules', import.meta.url));

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-quiz',
    firestore: {
      rules: readFileSync(RULES, 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

// Stage B allows a user to read their own admins/{uid} doc, so the signed-in
// client here is 'u' and the admins path belongs to someone else.
const PATHS = ['quizzes/x', 'admins/other', 'anything/else'];

function clients(): [string, () => RulesTestContext][] {
  return [
    ['unauthenticated', () => env.unauthenticatedContext()],
    ['authenticated', () => env.authenticatedContext('u')],
  ];
}

describe('A0.4 firestore.rules denies everything', () => {
  for (const [label, ctx] of clients()) {
    for (const path of PATHS) {
      it(`A0.4 ${label} client cannot read ${path}`, async () => {
        const db = ctx().firestore();
        await assertFails(getDoc(doc(db, path)));
      });

      it(`A0.4 ${label} client cannot write ${path}`, async () => {
        const db = ctx().firestore();
        await assertFails(setDoc(doc(db, path), { a: 1 }));
      });
    }
  }
});
