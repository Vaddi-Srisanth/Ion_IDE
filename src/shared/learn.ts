import type { RunLanguage } from './run-console'

/**
 * Ion Learn 0.12.0 content model. Lessons are authored online and delivered as
 * signed, checksum-verified JSON (see src/main/learn). These types describe the
 * learner-facing content and the local-only progress record. All content is
 * data, never executable instructions to the app.
 */

// ---- Content model: Course -> Chapter -> Concept -> Exercise / Assessment ----

export interface LearnCourseSummary {
  id: string
  title: string
  summary: string
  /** Primary language the course teaches, when applicable. */
  language?: RunLanguage
  /** Sort order within the catalog. */
  order: number
  /** Course ids that should be completed first. */
  prerequisites: string[]
}

export interface LearnCatalog {
  contentVersion: string
  courses: LearnCourseSummary[]
}

export interface LearnCourse extends LearnCourseSummary {
  chapters: LearnChapter[]
}

export interface LearnChapter {
  id: string
  title: string
  concepts: LearnConcept[]
}

/** A block of rendered lesson material. Prose is Markdown (rendered with the
 *  existing marked + DOMPurify pipeline); diagrams and images are pre-rendered
 *  assets referenced by path, never fetched from arbitrary origins. */
export type LearnBlock =
  | { kind: 'prose'; markdown: string }
  | { kind: 'image'; asset: string; alt: string }
  | { kind: 'example'; language: RunLanguage; code: string; explanation?: string }

export interface LearnConcept {
  id: string
  title: string
  /** Concept ids within the course that should be understood first. */
  prerequisites: string[]
  blocks: LearnBlock[]
  exercises: LearnExercise[]
  assessment?: LearnAssessment
}

export interface LearnSample {
  id: string
  label: string
  input: string
  expectedOutput: string
  /** A hidden sample is graded but its expected output is not shown up front. */
  hidden?: boolean
}

export interface LearnExercise {
  id: string
  title: string
  prompt: string
  language: RunLanguage
  starter: string
  samples: LearnSample[]
}

export interface LearnAssessment {
  id: string
  questions: LearnQuizQuestion[]
}

export interface LearnQuizQuestion {
  id: string
  prompt: string
  choices: string[]
  /** Index into `choices`. */
  answer: number
  explanation?: string
}

// ---- Delivery integrity: signed manifest + per-asset SHA-256 ----

export interface LearnAssetDigest {
  bytes: number
  sha256: string
}

/** The manifest lists every deliverable file with its size and SHA-256, and the
 *  catalog of courses. It is signed as a whole (see SignedLearnManifest). */
export interface LearnManifest {
  schemaVersion: 1
  contentVersion: string
  keyId: string
  catalog: LearnCatalog
  /** posix relative path -> digest, for every fetchable content/asset file. */
  files: Record<string, LearnAssetDigest>
}

/** Envelope fetched first: the canonical manifest JSON plus a detached
 *  signature over those exact bytes, verified against a public key shipped in
 *  the app before any content is trusted. */
export interface SignedLearnManifest {
  manifest: string
  /** base64url Ed25519 signature over the UTF-8 bytes of `manifest`. */
  signature: string
  keyId: string
}

// ---- Local-only progress, bookmarks, revision history ----

export type LearnExerciseOutcome = 'passed' | 'attempted'

export interface LearnProgress {
  schemaVersion: 1
  concepts: Record<string, { completedAt: number | null; lastViewedAt: number }>
  exercises: Record<string, { outcome: LearnExerciseOutcome; attempts: number; lastAt: number }>
  assessments: Record<string, { score: number; total: number; takenAt: number }>
  bookmarks: string[]
  /** Most-recent-first visit history (concept ids with timestamps), capped. */
  history: Array<{ conceptId: string; at: number }>
}

export const emptyLearnProgress = (): LearnProgress => ({
  schemaVersion: 1, concepts: {}, exercises: {}, assessments: {}, bookmarks: [], history: [],
})

/** Renderer-facing result of running an exercise against its samples. */
export interface LearnExerciseResult {
  exerciseId: string
  cases: Array<{ id: string; label: string; status: 'passed' | 'failed' | 'error'; expected?: string; actual?: string; message?: string }>
  passed: boolean
}

export interface LearnBridge {
  /** Current catalog (cached, refreshed in the background when online). */
  catalog(): Promise<LearnCatalog>
  course(id: string): Promise<LearnCourse>
  /** Resolve a content asset (e.g. a diagram) to local bytes, verified. */
  asset(path: string): Promise<{ bytes: Uint8Array; mediaType: string }>
  getProgress(): Promise<LearnProgress>
  recordConcept(conceptId: string, completed: boolean): Promise<LearnProgress>
  recordExercise(exerciseId: string, outcome: LearnExerciseOutcome): Promise<LearnProgress>
  recordAssessment(assessmentId: string, score: number, total: number): Promise<LearnProgress>
  toggleBookmark(conceptId: string): Promise<LearnProgress>
  /** Run the learner's solution text against the exercise samples and grade it.
   *  The code runs in an isolated scratch directory via Ion's execution engine. */
  runExercise(exerciseId: string, language: RunLanguage, source: string, samples: LearnSample[]): Promise<LearnExerciseResult>
}
