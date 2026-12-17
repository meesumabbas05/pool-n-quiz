import { FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore'
import { db } from './firebase.js'

/** FR-44 audit entry: auditLog/{autoId}. `before`/`after` are plain objects or null. */
export type AuditEntry = {
  quizId: string | null
  actorUid: string
  action: string
  before: unknown
  after: unknown
}

/** Adds an audit entry to a transaction, so it commits atomically with the change. */
export function auditInTx(tx: Transaction, entry: AuditEntry): void {
  tx.create(db().collection('auditLog').doc(), { ...entry, at: FieldValue.serverTimestamp() })
}

/** Writes an audit entry outside a transaction. */
export async function writeAudit(firestore: Firestore, entry: AuditEntry): Promise<void> {
  await firestore
    .collection('auditLog')
    .doc()
    .create({ ...entry, at: FieldValue.serverTimestamp() })
}
