// Firestore reads for the results page (owner read rules). Thin on purpose: all mapping lives in results-data.
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
} from 'firebase/firestore'
import { firestore } from './firebase.js'
import {
  loadAllPages,
  toAttemptRecord,
  toCandidateRecord,
  type AttemptRecord,
  type CandidateRecord,
} from './results-data.js'
import {
  toAttemptDetail,
  toBankQuestion,
  type AttemptDetail,
  type BankQuestion,
} from './results-detail.js'

type Obj = Record<string, unknown>

/** Pages of a subcollection ordered by document id (no index needed), `size` documents per read. */
function pager(path: string) {
  return async (after: string | null, size: number) => {
    const col = collection(firestore, path)
    const q = query(
      col,
      orderBy(documentId()),
      ...(after === null ? [] : [startAfter(after)]),
      limit(size),
    )
    const snap = await getDocs(q)
    return snap.docs.map((d) => ({ id: d.id, data: d.data() as Obj }))
  }
}

export type ResultsData = { records: AttemptRecord[]; candidates: Record<string, CandidateRecord> }

/** Every attempt and candidate of the quiz, read in pages of 500; `onProgress` gets the running count. */
export async function loadResultsData(
  quizId: string,
  onProgress?: (loaded: number) => void,
): Promise<ResultsData> {
  const attempts = await loadAllPages(pager(`quizzes/${quizId}/attempts`), 500, onProgress)
  const cands = await loadAllPages(pager(`quizzes/${quizId}/candidates`), 500)
  return {
    records: attempts.map((a) => toAttemptRecord(a.id, a.data)),
    candidates: Object.fromEntries(
      cands.map((c) => [c.id, toCandidateRecord(c.id, c.data)] as const),
    ),
  }
}

export async function loadBank(quizId: string): Promise<Map<string, BankQuestion>> {
  const docs = await loadAllPages(pager(`quizzes/${quizId}/questions`), 500)
  return new Map(docs.map((d) => [d.id, toBankQuestion(d.id, d.data)] as const))
}

export async function loadAttemptDetail(
  quizId: string,
  attemptId: string,
): Promise<AttemptDetail | null> {
  const snap = await getDoc(doc(firestore, `quizzes/${quizId}/attempts/${attemptId}`))
  const data = snap.data()
  return snap.exists() && data ? toAttemptDetail(snap.id, data as Obj) : null
}

/** The attempt's current status, read fresh (null when the attempt does not exist). */
export async function loadAttemptStatus(quizId: string, attemptId: string): Promise<string | null> {
  const snap = await getDoc(doc(firestore, `quizzes/${quizId}/attempts/${attemptId}`))
  const status = snap.exists() ? snap.data()?.status : null
  return typeof status === 'string' ? status : null
}
