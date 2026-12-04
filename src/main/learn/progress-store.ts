import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { emptyLearnProgress, type LearnExerciseOutcome, type LearnProgress } from '../../shared/learn'

/**
 * Local-only Ion Learn progress: concept completion, exercise outcomes,
 * assessment scores, bookmarks and a capped visit history. Stored as a single
 * JSON file in the Ion profile; never uploaded. Writes are serialized and
 * atomic, and a malformed file is ignored (progress starts empty) rather than
 * crashing the editor.
 */

const maxHistory = 200
const maxBytes = 512 * 1024
const idPattern = /^[a-z0-9][a-z0-9/-]{0,127}$/i

function sanitize(value: unknown): LearnProgress {
  const base = emptyLearnProgress()
  if (!value || typeof value !== 'object') return base
  const v = value as Partial<LearnProgress>
  if (v.schemaVersion !== 1) return base
  if (v.concepts && typeof v.concepts === 'object') {
    for (const [id, rec] of Object.entries(v.concepts)) {
      if (idPattern.test(id) && rec && typeof rec === 'object' && typeof rec.lastViewedAt === 'number') {
        base.concepts[id] = { completedAt: typeof rec.completedAt === 'number' ? rec.completedAt : null, lastViewedAt: rec.lastViewedAt }
      }
    }
  }
  if (v.exercises && typeof v.exercises === 'object') {
    for (const [id, rec] of Object.entries(v.exercises)) {
      if (idPattern.test(id) && rec && typeof rec === 'object' && (rec.outcome === 'passed' || rec.outcome === 'attempted')) {
        base.exercises[id] = { outcome: rec.outcome, attempts: Number.isSafeInteger(rec.attempts) ? rec.attempts : 1, lastAt: typeof rec.lastAt === 'number' ? rec.lastAt : 0 }
      }
    }
  }
  if (v.assessments && typeof v.assessments === 'object') {
    for (const [id, rec] of Object.entries(v.assessments)) {
      if (idPattern.test(id) && rec && typeof rec === 'object' && Number.isSafeInteger(rec.score) && Number.isSafeInteger(rec.total)) {
        base.assessments[id] = { score: rec.score, total: rec.total, takenAt: typeof rec.takenAt === 'number' ? rec.takenAt : 0 }
      }
    }
  }
  if (Array.isArray(v.bookmarks)) base.bookmarks = v.bookmarks.filter((id) => typeof id === 'string' && idPattern.test(id)).slice(0, 500)
  if (Array.isArray(v.history)) {
    base.history = v.history.filter((h): h is { conceptId: string; at: number } =>
      Boolean(h) && typeof h === 'object' && typeof (h as { conceptId?: unknown }).conceptId === 'string'
      && idPattern.test((h as { conceptId: string }).conceptId) && typeof (h as { at?: unknown }).at === 'number').slice(0, maxHistory)
  }
  return base
}

export class LearnProgressStore {
  private loaded?: LearnProgress
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private readonly path: string) {}

  private async load(): Promise<LearnProgress> {
    if (this.loaded) return this.loaded
    try {
      const raw = await readFile(this.path, 'utf8')
      this.loaded = sanitize(raw.length <= maxBytes ? JSON.parse(raw) : undefined)
    } catch { this.loaded = emptyLearnProgress() }
    return this.loaded
  }

  async get(): Promise<LearnProgress> {
    return structuredClone(await this.load())
  }

  /** Apply a mutation and persist atomically; mutations are serialized. */
  private mutate(change: (progress: LearnProgress) => void): Promise<LearnProgress> {
    const run = this.queue.then(async () => {
      const progress = await this.load()
      change(progress)
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
      const temp = join(dirname(this.path), '.' + randomUUID() + '.tmp')
      try {
        await writeFile(temp, JSON.stringify(progress), { mode: 0o600 })
        await rename(temp, this.path)
      } finally { await rm(temp, { force: true }).catch(() => undefined) }
      return structuredClone(progress)
    })
    this.queue = run.catch(() => undefined)
    return run
  }

  recordConcept(conceptId: string, completed: boolean): Promise<LearnProgress> {
    return this.mutate((p) => {
      const now = Date.now()
      const prev = p.concepts[conceptId]
      p.concepts[conceptId] = { completedAt: completed ? now : null, lastViewedAt: now }
      if (!prev || prev.completedAt === null) {
        p.history = [{ conceptId, at: now }, ...p.history.filter((h) => h.conceptId !== conceptId)].slice(0, maxHistory)
      }
    })
  }

  recordExercise(exerciseId: string, outcome: LearnExerciseOutcome): Promise<LearnProgress> {
    return this.mutate((p) => {
      const prev = p.exercises[exerciseId]
      p.exercises[exerciseId] = {
        outcome: outcome === 'passed' || prev?.outcome === 'passed' ? 'passed' : 'attempted',
        attempts: (prev?.attempts ?? 0) + 1, lastAt: Date.now(),
      }
    })
  }

  recordAssessment(assessmentId: string, score: number, total: number): Promise<LearnProgress> {
    return this.mutate((p) => {
      const safeTotal = Math.max(0, Math.trunc(total))
      p.assessments[assessmentId] = { score: Math.max(0, Math.min(Math.trunc(score), safeTotal)), total: safeTotal, takenAt: Date.now() }
    })
  }

  toggleBookmark(conceptId: string): Promise<LearnProgress> {
    return this.mutate((p) => {
      p.bookmarks = p.bookmarks.includes(conceptId) ? p.bookmarks.filter((id) => id !== conceptId) : [...p.bookmarks, conceptId].slice(0, 500)
    })
  }
}
