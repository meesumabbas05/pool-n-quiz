import { describe, expect, it, vi } from 'vitest'
import { runFirestoreExport, type ExportClient } from './backup.js'

const fake = () => {
  const exportDocuments = vi.fn(async (_req: unknown) => [{ name: 'op' }])
  return { client: { exportDocuments } as ExportClient, exportDocuments }
}
const NOON = new Date('2026-12-21T12:00:00Z')

describe('runFirestoreExport', () => {
  it('skips, without calling the client, when the bucket is unset, empty or blank', async () => {
    for (const b of [undefined, '', '   ']) {
      const { client, exportDocuments } = fake()
      await expect(runFirestoreExport(client, 'p', b, NOON)).resolves.toEqual({ status: 'skipped' })
      expect(exportDocuments).not.toHaveBeenCalled()
    }
  })

  it('exports the whole database to gs://bucket/firestore/<date> with exactly one call', async () => {
    const { client, exportDocuments } = fake()
    const r = await runFirestoreExport(client, 'my-proj', 'quiz-backups', NOON)
    expect(r).toEqual({
      status: 'started',
      outputUriPrefix: 'gs://quiz-backups/firestore/2026-12-21',
    })
    expect(exportDocuments).toHaveBeenCalledTimes(1)
    expect(exportDocuments).toHaveBeenCalledWith({
      name: 'projects/my-proj/databases/(default)',
      outputUriPrefix: 'gs://quiz-backups/firestore/2026-12-21',
      collectionIds: [],
    })
  })

  it('accepts gs://name and gs://name/ and surrounding spaces', async () => {
    for (const b of ['gs://quiz-backups', 'gs://quiz-backups/', ' gs://quiz-backups/ ']) {
      const { client, exportDocuments } = fake()
      const r = await runFirestoreExport(client, 'p', b, NOON)
      expect(r).toEqual({
        status: 'started',
        outputUriPrefix: 'gs://quiz-backups/firestore/2026-12-21',
      })
      expect(exportDocuments).toHaveBeenCalledTimes(1)
    }
  })

  it('rejects invalid bucket names without calling the client', async () => {
    const bad = [
      'ab', // too short
      'a'.repeat(64), // too long
      'Upper-Case',
      '-leading',
      'trailing-',
      '.dot',
      'has space',
      'gs://bucket/some/path',
      'gs://',
      'gs://gs://x-y',
      'bucket/path',
      'quiz-backups/', // a trailing slash is only allowed after gs://
      'gcs:bucket',
    ]
    for (const b of bad) {
      const { client, exportDocuments } = fake()
      await expect(runFirestoreExport(client, 'p', b, NOON), b).rejects.toThrow()
      expect(exportDocuments).not.toHaveBeenCalled()
    }
  })

  it('accepts the boundary names (3 and 63 characters, dots, underscores, digits)', async () => {
    for (const b of ['abc', 'a'.repeat(63), 'a.b_c-1', '1ab', 'ab1']) {
      const { client } = fake()
      await expect(runFirestoreExport(client, 'p', b, NOON), b).resolves.toMatchObject({
        status: 'started',
      })
    }
  })

  it('uses the Asia/Karachi (UTC+5) calendar date', async () => {
    const date = async (iso: string) =>
      (
        await runFirestoreExport(fake().client, 'p', 'bkt', new Date(iso)).then((r) =>
          r.status === 'started' ? r.outputUriPrefix : '',
        )
      ).slice(-10)
    expect(await date('2026-12-20T18:59:59Z')).toBe('2026-12-20') // 23:59:59 PKT
    expect(await date('2026-12-20T19:00:00Z')).toBe('2026-12-21') // 00:00:00 PKT
    expect(await date('2026-12-20T21:00:00Z')).toBe('2026-12-21') // 02:00 PKT, the schedule
    expect(await date('2026-12-31T20:00:00Z')).toBe('2027-01-01') // year rollover
    expect(await date('2028-02-28T19:30:00Z')).toBe('2028-02-29') // leap day
  })

  it('propagates client errors', async () => {
    const exportDocuments = vi.fn(async () => {
      throw new Error('PERMISSION_DENIED')
    })
    await expect(
      runFirestoreExport({ exportDocuments } as ExportClient, 'p', 'bkt', NOON),
    ).rejects.toThrow('PERMISSION_DENIED')
  })
})
