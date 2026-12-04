import type { RunResult } from '../../shared/contracts'
import type { CompilerFamily, CompilerProblem, DiagnosticSeverity } from '../../shared/diagnostics'
import type { RunLanguage } from '../../shared/run-console'

/**
 * Parses compiler output (clang/gcc/javac and friends) from a run result into
 * structured problems with severity and source location. This is core IDE
 * infrastructure — used by project test evidence to locate compile errors —
 * and carries no learning/practice coupling.
 */

interface ParsedDiagnostic extends CompilerProblem { message: string }

const maxDiagnostics = 24
const maxRawLength = 2200
const severity = '(fatal error|error|warning|note)'
const clangLocation = new RegExp(`^(.*?):(\\d+):(\\d+): ${severity}: (.+)$`)
const gccLocation = new RegExp(`^(.*?):(\\d+)(?::(\\d+))?: ${severity}: (.+)$`)
const compilerHeader = new RegExp(`^(?:(?:clang(?:-\\d+)?|gcc(?:-\\d+)?|cc1|ld): )?${severity}: (.+)$`)

function filename(path: string): string {
  return path.split(/[/\\]/).at(-1) ?? ''
}

function compilerFamily(executable: string | null, language: RunLanguage): CompilerFamily {
  if (!executable) return 'unknown'
  const name = filename(executable).toLowerCase()
  if (language === 'c') {
    if (/^(?:[\w]+-)*clang(?:-\d+)?(?:\.exe)?$/.test(name)) return 'clang'
    if (/^(?:[\w]+-)*gcc(?:-\d+)?(?:\.exe)?$/.test(name)) return 'gcc'
  } else if (language === 'cpp') {
    if (/^(?:[\w]+-)*clang\+\+(?:-\d+)?(?:\.exe)?$/.test(name)) return 'clang'
    if (/^(?:[\w]+-)*g\+\+(?:-\d+)?(?:\.exe)?$/.test(name)) return 'gcc'
  } else if (language === 'java' && /^javac(?:\.exe)?$/.test(name)) return 'javac'
  else if (language === 'python' && /^python(?:3(?:\.\d+)?)?(?:\.exe)?$/.test(name)) return 'python'
  else if (language === 'javascript' && /^node(?:\.exe)?$/.test(name)) return 'node'
  return 'unknown'
}

function parseOutput(output: string, family: CompilerFamily): ParsedDiagnostic[] {
  const records: ParsedDiagnostic[] = []
  let current: ParsedDiagnostic | undefined
  for (const line of output.split(/\r?\n/)) {
    const location = line.match(family === 'clang' ? clangLocation : gccLocation)
    const header = location ? null : line.match(compilerHeader)
    if (location || header) {
      if (records.length === maxDiagnostics) break
      if (location) {
        const [, file, row, column, level, message] = location
        const lineNumber = Number(row)
        const columnNumber = Number(column)
        current = { message, raw: line.slice(0, maxRawLength), severity: level as DiagnosticSeverity }
        if (file && Number.isSafeInteger(lineNumber) && lineNumber > 0) {
          current.location = { file, line: lineNumber }
          if (Number.isSafeInteger(columnNumber) && columnNumber > 0) current.location.column = columnNumber
        }
      } else if (header) {
        const [, level, message] = header
        current = { message, raw: line.slice(0, maxRawLength), severity: level as DiagnosticSeverity }
      }
      if (current) records.push(current)
      continue
    }
    if (current && line && current.raw.length < maxRawLength
      && !/^\d+ (?:error|warning)s? generated\.$/.test(line)) {
      current.raw = (current.raw + '\n' + line).slice(0, maxRawLength)
    }
  }
  return records
}

function compileRecords(result: RunResult, compiler: CompilerFamily): ParsedDiagnostic[] {
  const records = parseOutput(result.compileOutput, compiler)
  if (result.status === 'compile-error' && !records.some(({ severity: level }) => level === 'error' || level === 'fatal error')) {
    records.unshift({
      severity: 'error', message: '', raw: (result.compileOutput.trim() || result.message).slice(0, maxRawLength),
    })
  }
  return records
}

/** Structured compiler problems parsed from a run result, capped at a sane maximum. */
export function compilerProblems(result: RunResult, language: RunLanguage): CompilerProblem[] {
  return compileRecords(result, compilerFamily(result.compiler, language)).slice(0, maxDiagnostics)
    .map(({ message: _message, ...problem }) => problem)
}
