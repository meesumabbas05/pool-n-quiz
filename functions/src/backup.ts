// G4: daily Firestore export to Cloud Storage (NFR Backups).
// @google-cloud/firestore is CommonJS: Node ESM exposes `v1` only through the default export.
import firestore from '@google-cloud/firestore'
import { logger } from 'firebase-functions/v2'
import { onSchedule } from 'firebase-functions/v2/scheduler'
import { REGION } from './lib/firebase.js'

export interface ExportClient {
  exportDocuments(req: {
    name: string
    outputUriPrefix: string
    collectionIds: string[]
  }): Promise<unknown>
}

const BUCKET_RE = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/
/** Asia/Karachi is UTC+5 all year (no DST). */
const KARACHI_OFFSET_MS = 5 * 3_600_000

/** YYYY-MM-DD of `now` in Asia/Karachi. */
const karachiDate = (now: Date) =>
  new Date(now.getTime() + KARACHI_OFFSET_MS).toISOString().slice(0, 10)

/** Normalises BACKUP_BUCKET (`name`, `gs://name` or `gs://name/`); null when blank. */
function bucketName(raw: string | undefined): string | null {
  let b = raw?.trim() ?? ''
  if (b === '') return null
  if (b.startsWith('gs://')) {
    b = b.slice(5)
    if (b.endsWith('/')) b = b.slice(0, -1) // a trailing slash is only valid after gs://
  }
  if (!BUCKET_RE.test(b)) throw new Error(`BACKUP_BUCKET is not a valid bucket name: ${raw}`)
  return b
}

export async function runFirestoreExport(
  client: ExportClient,
  projectId: string,
  bucket: string | undefined,
  now: Date,
): Promise<{ status: 'skipped' } | { status: 'started'; outputUriPrefix: string }> {
  const name = bucketName(bucket)
  if (name === null) return { status: 'skipped' }
  const outputUriPrefix = `gs://${name}/firestore/${karachiDate(now)}`
  await client.exportDocuments({
    name: `projects/${projectId}/databases/(default)`,
    outputUriPrefix,
    collectionIds: [],
  })
  return { status: 'started', outputUriPrefix }
}

/** Every day 02:00 Pakistan time. Errors propagate so Cloud Scheduler shows the failure. */
export const dailyFirestoreExport = onSchedule(
  { schedule: 'every day 02:00', timeZone: 'Asia/Karachi', region: REGION, timeoutSeconds: 120 },
  async () => {
    const projectId = process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT
    if (!projectId) throw new Error('no project id in the environment')
    const bucket = process.env.BACKUP_BUCKET
    try {
      const result = await runFirestoreExport(
        new firestore.v1.FirestoreAdminClient() as unknown as ExportClient,
        projectId,
        bucket,
        new Date(),
      )
      if (result.status === 'skipped') {
        logger.warn('BACKUP_BUCKET is not set: skipping the daily Firestore export')
      } else {
        logger.info('Firestore export started', { outputUriPrefix: result.outputUriPrefix })
      }
    } catch (err) {
      logger.error('Firestore export failed', err)
      throw err
    }
  },
)
