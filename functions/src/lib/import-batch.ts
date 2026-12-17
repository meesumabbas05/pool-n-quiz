// Batched question writes for imports and undo (Stage C, C2). Firestore allows at most 500
// operations per batch and 1 MiB per document, so writes are split into chunks of
// BATCH_LIMIT and import batch documents hold ids only.
import {
  FieldValue,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type WriteBatch,
} from 'firebase-admin/firestore'
import type { ColumnMapping } from '@quiz/shared'
import { fail } from './errors.js'
import type { CleanQuestion } from './questions.js'

export const BATCH_LIMIT = 500
const READ_CHUNK = 300

type Op = (batch: WriteBatch) => void

/** Commits the operations in sequential batches of at most `limit`; rejects on the first failure. */
export async function commitOps(
  firestore: Firestore,
  ops: Op[],
  limit = BATCH_LIMIT,
  afterChunk?: (chunkIndex: number) => void,
) {
  for (let i = 0; i < ops.length; i += limit) {
    const batch = firestore.batch()
    for (const op of ops.slice(i, i + limit)) op(batch)
    await batch.commit()
    afterChunk?.(i / limit)
  }
}

/** Reads many documents (getAll in chunks); returns the existing ones by id. */
export async function readExisting(firestore: Firestore, refs: DocumentReference[]) {
  const found = new Map<string, DocumentData>()
  for (let i = 0; i < refs.length; i += READ_CHUNK) {
    const snaps = await firestore.getAll(...refs.slice(i, i + READ_CHUNK))
    for (const s of snaps) if (s.exists) found.set(s.id, s.data() as DocumentData)
  }
  return found
}

export type ImportMeta = {
  fileName: string
  mapping: ColumnMapping
  rowsTotal: number
  problemCount: number
  onExisting: 'update' | 'skip'
}

export type ImportResult = { batchId: string; created: number; updated: number; skipped: number }

/** Test hook: called after each committed chunk of question writes; may throw to simulate a failure. */
export type ImportHooks = { afterQuestionChunk?: (chunkIndex: number) => void }

/** Restores/deletes what a batch wrote. Idempotent, so a failed undo can simply be retried. */
export async function undoBatchWrites(
  firestore: Firestore,
  quizId: string,
  batchId: string,
  createdIds: string[],
  updatedIds: string[],
): Promise<{ deleted: number; restored: number }> {
  const questions = `quizzes/${quizId}/questions`
  const batchPath = `quizzes/${quizId}/importBatches/${batchId}`
  const ops: Op[] = createdIds.map((id) => (b) => b.delete(firestore.doc(`${questions}/${id}`)))
  const previous = await readExisting(
    firestore,
    updatedIds.map((id) => firestore.doc(`${batchPath}/previous/${id}`)),
  )
  for (const [id, data] of previous) {
    ops.push((b) => b.set(firestore.doc(`${questions}/${id}`), data))
  }
  await commitOps(firestore, ops)
  return { deleted: createdIds.length, restored: previous.size }
}

/**
 * Writes an import in this order, so a failure at any point can be cleaned up:
 *  1. `previous` copies of the questions about to be overwritten,
 *  2. the importBatch document (ids only), 3. the questions themselves.
 * If any step fails, what was written is rolled back (so the quiz is as before) and the
 * error is rethrown; if even that fails, the importBatch document stays so the admin can
 * Undo it. The audit entry is the caller's job, after success.
 */
export async function writeImport(opts: {
  firestore: Firestore
  quizId: string
  uid: string
  meta: ImportMeta
  questions: CleanQuestion[]
  hooks?: ImportHooks
}): Promise<ImportResult> {
  const { firestore, quizId, uid, meta, questions } = opts
  const qCol = firestore.collection(`quizzes/${quizId}/questions`)
  const batchRef = firestore.collection(`quizzes/${quizId}/importBatches`).doc()

  const planned = questions.map((q) => {
    const ref = q.externalId ? qCol.doc(q.externalId) : qCol.doc()
    return { q, ref, id: ref.id }
  })
  const existing = await readExisting(
    firestore,
    planned.filter((p) => p.q.externalId).map((p) => p.ref),
  )

  const createdIds: string[] = []
  const updatedIds: string[] = []
  let skipped = 0
  const previousOps: Op[] = []
  const questionOps: Op[] = []
  for (const { q, ref, id } of planned) {
    const before = existing.get(id)
    if (before && meta.onExisting === 'skip') {
      skipped++
      continue
    }
    const doc = {
      externalId: q.externalId ?? id,
      categoryId: q.categoryId,
      text: q.text,
      options: q.options,
      correctIndex: q.correctIndex,
      image: q.image,
      active: q.active,
      importBatchId: batchRef.id,
      createdAt: before?.createdAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }
    if (before) {
      updatedIds.push(id)
      previousOps.push((b) => b.set(batchRef.collection('previous').doc(id), before))
    } else {
      createdIds.push(id)
    }
    questionOps.push((b) => b.set(ref, doc))
  }

  let batchDocWritten = false
  try {
    await commitOps(firestore, previousOps)
    await batchRef.create({
      fileName: meta.fileName,
      mapping: meta.mapping,
      rowsTotal: meta.rowsTotal,
      rowsImported: createdIds.length + updatedIds.length,
      problemCount: meta.problemCount,
      createdIds,
      updatedIds,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      undone: false,
    })
    batchDocWritten = true
    await commitOps(firestore, questionOps, BATCH_LIMIT, opts.hooks?.afterQuestionChunk)
  } catch (err) {
    try {
      if (batchDocWritten)
        await undoBatchWrites(firestore, quizId, batchRef.id, createdIds, updatedIds)
      await firestore.recursiveDelete(batchRef)
    } catch (cleanupErr) {
      console.error('import rollback failed; batch kept for manual undo', batchRef.id, cleanupErr)
      throw fail(
        'internal',
        'import_incomplete',
        'The import failed part way and could not be fully rolled back. Undo it from the import list.',
        { batchId: batchRef.id },
      )
    }
    throw err
  }
  return { batchId: batchRef.id, created: createdIds.length, updated: updatedIds.length, skipped }
}
