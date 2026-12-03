/**
 * Core compiler-diagnostic types, shared across Ion. These describe a compiler
 * message parsed from run output and are independent of any learning feature.
 */

export type CompilerFamily = 'clang' | 'gcc' | 'javac' | 'python' | 'node' | 'unknown'
export type DiagnosticSeverity = 'error' | 'fatal error' | 'warning' | 'note'

export interface CompilerProblem {
  severity: DiagnosticSeverity
  location?: { file: string; line: number; column?: number }
  raw: string
}
