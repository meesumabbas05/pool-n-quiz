// Per-instance cache of a quiz's question bank (D7): saveAnswer and friends read question
// text from memory, so an answer costs one attempt read and one attempt write.
import { db } from './firebase.js'
import { parseBankDoc, type BankQuestion } from './question-view.js'

export const BANK_TTL_MS = 60_000
const MAX_QUIZZES = 50
/** A missing question reloads the bank at most this often (a deleted question must not hammer it). */
const MISS_RELOAD_MIN_MS = 2_000

type Loader = (quizId: string) => Promise<Map<string, BankQuestion>>
type Entry = { at: number; questions: Map<string, BankQuestion> }

export class BankCache {
  private entries = new Map<string, Entry>()
  private inflight = new Map<string, Promise<Entry>>()

  constructor(
    private readonly load: Loader,
    private readonly ttlMs: number = BANK_TTL_MS,
    private readonly maxQuizzes: number = MAX_QUIZZES,
  ) {}

  get size(): number {
    return this.entries.size
  }

  /** Loads the bank (sharing a load already in flight) and stores it. */
  private refresh(quizId: string, now: number): Promise<Entry> {
    const running = this.inflight.get(quizId)
    if (running) return running
    const p = this.load(quizId)
      .then((questions) => {
        const entry = { at: now, questions }
        this.entries.delete(quizId)
        this.entries.set(quizId, entry)
        while (this.entries.size > this.maxQuizzes) {
          this.entries.delete(this.entries.keys().next().value as string)
        }
        return entry
      })
      .finally(() => this.inflight.delete(quizId))
    this.inflight.set(quizId, p)
    return p
  }

  /** Always reads the bank from Firestore and caches it. */
  async fresh(quizId: string, now: number): Promise<Map<string, BankQuestion>> {
    return (await this.refresh(quizId, now)).questions
  }

  /** The whole bank, from the cache when it is at most the TTL old, else reloaded (used when starting an attempt). */
  async get(quizId: string, now: number): Promise<Map<string, BankQuestion>> {
    const entry = this.entries.get(quizId)
    if (entry && now - entry.at <= this.ttlMs) return entry.questions
    return (await this.refresh(quizId, now)).questions
  }

  /** Forgets a quiz's cached bank so the next read reloads it. */
  invalidate(quizId: string): void {
    this.entries.delete(quizId)
  }

  /**
   * One question from the cached bank. An entry older than the TTL is reloaded first, and
   * a question the entry does not know triggers one reload (the bank may have changed), at
   * most every 2 s.
   */
  async lookup(quizId: string, questionId: string, now: number): Promise<BankQuestion | null> {
    let entry = this.entries.get(quizId)
    if (!entry || now - entry.at > this.ttlMs) entry = await this.refresh(quizId, now)
    let q = entry.questions.get(questionId)
    if (!q && now - entry.at >= MISS_RELOAD_MIN_MS) {
      entry = await this.refresh(quizId, now)
      q = entry.questions.get(questionId)
    }
    return q ?? null
  }
}

/** Reads every question of a quiz without its correct answer. */
async function loadBank(quizId: string): Promise<Map<string, BankQuestion>> {
  const snap = await db()
    .collection(`quizzes/${quizId}/questions`)
    .select('categoryId', 'active', 'text', 'options', 'image')
    .get()
  return new Map(snap.docs.map((d) => [d.id, parseBankDoc(d.id, d.data())]))
}

export const bankCache = new BankCache(loadBank)
