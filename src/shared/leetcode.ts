import type { RunLanguage } from './run-console'

/** Ion run languages → LeetCode language slugs used by its run/submit endpoints. */
export const leetcodeLanguageSlugs = {
  python: 'python3', javascript: 'javascript', java: 'java', c: 'c', cpp: 'cpp',
} satisfies Record<RunLanguage, string>

export type LeetCodeDifficulty = 'Easy' | 'Medium' | 'Hard'

export interface LeetCodeStatus {
  signedIn: boolean
  user?: string
  premium?: boolean
}

export interface LeetCodeProblemSummary {
  id: string
  slug: string
  title: string
  difficulty: LeetCodeDifficulty
  paidOnly: boolean
  solved: boolean
  acRate?: number
  topics: string[]
}

export interface LeetCodeProblemList {
  total: number
  problems: LeetCodeProblemSummary[]
}

export interface LeetCodeProblem extends LeetCodeProblemSummary {
  questionId: string
  /** Sanitized before display in the renderer. */
  contentHtml: string
  sampleTestCase: string
  exampleTestcases: string[]
  codeSnippets: { langSlug: string; code: string }[]
  hints: string[]
}

export interface LeetCodeRunResult {
  kind: 'run' | 'submit'
  /** Human verdict, e.g. "Accepted", "Wrong Answer", "Runtime Error", "Compile Error", "Time Limit Exceeded". */
  status: string
  accepted: boolean
  totalCorrect?: number
  totalTestcases?: number
  runtimeMs?: number
  runtimePercentile?: number
  memoryMb?: number
  memoryPercentile?: number
  lastInput?: string
  codeAnswer?: string[]
  expectedCodeAnswer?: string[]
  stdout?: string[]
  compileError?: string
  runtimeError?: string
}

export type LeetCodeHelpKind = 'hint' | 'explain' | 'complexity' | 'debug'

export interface LeetCodeFilters {
  difficulty?: LeetCodeDifficulty
  search?: string
  status?: 'ac' | 'notac' | 'todo'
  skip?: number
  limit?: number
}

/** Narrow IPC surface. The LeetCode session cookie lives only in the main process, encrypted at rest. */
export interface LeetCodeBridge {
  status(): Promise<LeetCodeStatus>
  signIn(): Promise<LeetCodeStatus>
  signOut(): Promise<LeetCodeStatus>
  list(filters: LeetCodeFilters): Promise<LeetCodeProblemList>
  get(slug: string): Promise<LeetCodeProblem>
  run(slug: string, langSlug: string, code: string, input: string): Promise<LeetCodeRunResult>
  submit(slug: string, langSlug: string, code: string): Promise<LeetCodeRunResult>
  /** AI hint/explanation/complexity/debugging via the user's configured provider. Requires a configured AI provider. */
  aiHelp(kind: LeetCodeHelpKind, input: { title: string; statement: string; code: string; language: string }): Promise<string>
}
