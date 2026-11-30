import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import type { RunResult } from '../../shared/contracts'
import {
  diagnosticConcepts, type CompilerFamily, type CompilerProblem, type DiagnosticCategory,
  type DiagnosticSeverity, type LearningDiagnostic,
} from '../../shared/learning'
import type { RunLanguage } from '../../shared/run-console'

interface ParsedDiagnostic extends CompilerProblem {
  message: string
}

interface Classification {
  category: DiagnosticCategory
  context?: string
}

export interface ClassifiedDiagnostic extends LearningDiagnostic {
  context?: string
}

const maxDiagnostics = 24
const maxRawLength = 2200
const severity = '(fatal error|error|warning|note)'
const clangLocation = new RegExp(`^(.*?):(\\d+):(\\d+): ${severity}: (.+)$`)
const gccLocation = new RegExp(`^(.*?):(\\d+)(?::(\\d+))?: ${severity}: (.+)$`)
const compilerHeader = new RegExp(`^(?:(?:clang(?:-\\d+)?|gcc(?:-\\d+)?|cc1|ld): )?${severity}: (.+)$`)

export const packDiagnostics: Partial<Record<DiagnosticCategory, { packTopic: string; guidance?: string }>> = {
  'missing-semicolon': { packTopic: 'program' },
  'undeclared-identifier': { packTopic: 'program' },
  'scope-conflict': { packTopic: 'program' },
  'incompatible-types': { packTopic: 'program' },
  'argument-count': { packTopic: 'functions' },
  'argument-types': { packTopic: 'functions' },
  'invalid-dereference': { packTopic: 'pointers' },
  'runtime-memory-fault': { packTopic: 'allocation' },
  'format-argument-type': {
    packTopic: 'program', guidance: 'A conversion in the format string requires a specific argument type. Compare the expected and actual types in the compiler message, then check whether the conversion or the supplied argument should change.',
  },
  'java-statement-boundary': {
    packTopic: 'entry', guidance: 'The parser expected a semicolon to finish a statement. Check the reported line and the statement immediately before it.',
  },
  'java-unresolved-variable': {
    packTopic: 'flow', guidance: 'The compiler could not find that variable at this position. Check the spelling and whether its declaration is inside a block that has already ended.',
  },
  'java-incompatible-types': {
    packTopic: 'entry', guidance: 'The expression cannot be converted to the type required here. Compare the expression type with the destination type named in the diagnostic.',
  },
  'java-null-reference': {
    packTopic: 'exceptions', guidance: 'This operation needs an object or array. Trace how the reference got its value before the reported line.',
  },
  'java-array-index': {
    packTopic: 'flow', guidance: 'Array indices start at zero. Check that the index is at least zero and smaller than the array length.',
  },
  'python-undefined-name': {
    packTopic: 'values', guidance: 'Python could not resolve the name. Check the spelling and follow the path through the program to see whether the assignment or import ran first.',
  },
  'python-statement-colon': {
    packTopic: 'flow', guidance: 'The parser expected a colon at the end of the block header. Check the header near the reported line.',
  },
  'python-indentation': {
    packTopic: 'flow', guidance: 'The header needs an indented body. Check the first statement under the header and align the statements that belong to its block.',
  },
  'python-index-range': {
    packTopic: 'collections', guidance: 'The list or tuple has no item at that index. Inspect its length at the point of access. Valid negative indices count back from the end.',
  },
  'python-operand-types': {
    packTopic: 'values', guidance: 'The two types named in the exception do not support this operator together. Inspect both values and decide which type each operand should have.',
  },
  'cpp-statement-boundary': {
    packTopic: 'program', guidance: 'The parser expected a semicolon. Check the statement before the location as well as the reported line.',
  },
  'cpp-unresolved-name': {
    packTopic: 'flow', guidance: 'The compiler could not find a declaration for this name here. Check spelling, scope, namespace qualification, and any needed header.',
  },
  'cpp-incompatible-types': {
    packTopic: 'program', guidance: 'The types named by the compiler are incompatible in this context. Compare the expression type with the type required at this location.',
  },
  'cpp-reference-binding': {
    packTopic: 'references', guidance: 'An ordinary non-const lvalue reference needs a suitable object that already exists. The expression here provides a temporary value.',
  },
  'cpp-memory-access': {
    packTopic: 'ownership', guidance: 'The operating system reported a memory access fault. Inspect object lifetimes, pointer validity, and indices near the last operation the program reached.',
  },
  'javascript-undefined-name': {
    packTopic: 'values', guidance: 'JavaScript could not resolve this name in the current scope. Check the spelling and where the binding is declared or imported.',
  },
  'javascript-null-property': {
    packTopic: 'json', guidance: 'The base value is null or undefined. Inspect the expression before the property access and decide whether the missing value is expected.',
  },
  'javascript-not-callable': {
    packTopic: 'flow', guidance: 'The value being called is not a function. Inspect what the name refers to at this point, including any later reassignment.',
  },
  'javascript-redeclared-binding': {
    packTopic: 'values', guidance: 'The parser found two declarations that conflict in the same scope. Find both declarations and check whether they are meant to share one binding.',
  },
}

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
    const location = (family === 'clang' ? clangLocation : gccLocation).exec(line)
    const header = location ? null : compilerHeader.exec(line)
    if (location || header) {
      if (records.length === maxDiagnostics) break
      if (location) {
        const [, file, row, column, level, message] = location
        const lineNumber = Number(row)
        const columnNumber = Number(column)
        current = {
          message, raw: line.slice(0, maxRawLength), severity: level as DiagnosticSeverity,
        }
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

export function compilerProblems(result: RunResult, language: RunLanguage): CompilerProblem[] {
  return compileRecords(result, compilerFamily(result.compiler, language)).slice(0, maxDiagnostics)
    .map(({ message: _message, ...problem }) => problem)
}

function classifyClang(message: string): Classification | undefined {
  if (/^expected ';' (?:after (?:expression|return statement|break statement|continue statement)|at end of declaration)$/.test(message)) {
    return { category: 'missing-semicolon' }
  }
  const name = /^use of undeclared identifier '([a-z_]\w*)'(?:; did you mean '[^']+'\?)?$/i.exec(message)
  if (name) return { category: 'undeclared-identifier', context: name[1] }
  const redefinition = /^redefinition of '([a-z_]\w*)'(?: with a different type: .+)?$/i.exec(message)
  if (redefinition) return { category: 'scope-conflict', context: redefinition[1] }
  if (/^too (?:few|many) arguments to function call, (?:expected |single argument ).+$/.test(message)) {
    return { category: 'argument-count' }
  }
  if (/^incompatible (?:(?:integer to pointer|pointer to integer) conversion|pointer types) passing .+ to parameter of type .+$/.test(message)
    || /^passing .+ to parameter of incompatible type .+$/.test(message)) {
    return { category: 'argument-types' }
  }
  if (/^incompatible (?:(?:integer to pointer|pointer to integer) conversion|pointer types) (?:initializing|assigning to|returning) .+$/.test(message)
    || /^(?:initializing|assigning to) .+ (?:with an expression of|from) incompatible type .+$/.test(message)
    || /^returning .+ from a function with incompatible result type .+$/.test(message)) {
    return { category: 'incompatible-types' }
  }
  if (/^indirection requires pointer operand \('.+' invalid\)$/.test(message)) {
    return { category: 'invalid-dereference' }
  }
}

function classifyGcc(message: string): Classification | undefined {
  if (/^expected (?:',' or )?';' before '(?:return|break|continue|\})'(?: token)?$/.test(message)) {
    return { category: 'missing-semicolon' }
  }
  const name = /^'([a-z_]\w*)' undeclared(?: \(first use in this function\))?$/i.exec(message)
  if (name) return { category: 'undeclared-identifier', context: name[1] }
  const redeclaration = /^(?:redeclaration of '([a-z_]\w*)' with no linkage|redefinition of '([a-z_]\w*)')$/i.exec(message)
  if (redeclaration) return { category: 'scope-conflict', context: redeclaration[1] ?? redeclaration[2] }
  const call = /^too (?:few|many) arguments to function '([a-z_]\w*)'(?:; expected \d+, have \d+)?$/i.exec(message)
  if (call) return { category: 'argument-count', context: call[1] }
  const argument = /^passing argument (\d+) of '([a-z_]\w*)' (?:makes (?:integer from pointer|pointer from integer) without a cast|from incompatible pointer type|from incompatible type)$/i.exec(message)
  if (argument) return { category: 'argument-types', context: `${argument[2]}:${argument[1]}` }
  if (/^(?:initialization|assignment) of '.+' from (?:'.+' makes (?:integer from pointer|pointer from integer) without a cast|incompatible pointer type '.+')$/.test(message)
    || /^(?:incompatible types when (?:initializing|assigning) type '.+' (?:using|to) type '.+'|returning '.+' from a function with incompatible return type '.+')$/.test(message)) {
    return { category: 'incompatible-types' }
  }
  if (/^invalid type argument of unary '\*' \(have '.+'\)$/.test(message)) {
    return { category: 'invalid-dereference' }
  }
}

function sameSource(file: string, source: string | undefined): boolean {
  if (!source) return false
  const windows = /^[a-z]:[/\\]/i.test(source)
  if (file.startsWith('file:')) {
    try { file = fileURLToPath(file, { windows }) } catch { return false }
  }
  if (windows) return file.replaceAll('\\', '/').toLowerCase() === source.replaceAll('\\', '/').toLowerCase()
  return file === source
}

function classifyJavaCompiler(message: string, raw: string): Classification | undefined {
  if (message === "';' expected") return { category: 'java-statement-boundary' }
  if (/^incompatible types: .+ cannot be converted to .+$/.test(message)) return { category: 'java-incompatible-types' }
  const variable = message === 'cannot find symbol' && /^\s+symbol:[ \t]+variable[ \t]+([\w$]+)$/m.exec(raw)
  if (variable) return { category: 'java-unresolved-variable', context: variable[1] }
}

function classifyCppCompiler(message: string, family: CompilerFamily): Classification | undefined {
  const statement = family === 'clang' ? classifyClang(message) : family === 'gcc' ? classifyGcc(message) : undefined
  if (statement?.category === 'missing-semicolon') return { category: 'cpp-statement-boundary' }
  if (family === 'clang') {
    if (statement?.category === 'undeclared-identifier') {
      return { category: 'cpp-unresolved-name', context: statement.context }
    }
    if (/^cannot initialize a variable of type '.+' with an (?:lvalue|rvalue) of type '.+'$/.test(message)) {
      return { category: 'cpp-incompatible-types' }
    }
    if (/^non-const lvalue reference to type '.+' cannot bind to a temporary of type '.+'$/.test(message)) {
      return { category: 'cpp-reference-binding' }
    }
  } else if (family === 'gcc') {
    const name = /^'([a-z_]\w*)' was not declared in this scope(?:; did you mean '[^']+'\?)?$/i.exec(message)
    if (name) return { category: 'cpp-unresolved-name', context: name[1] }
    if (/^invalid conversion from '.+' to '.+' \[-fpermissive\]$/.test(message)) return { category: 'cpp-incompatible-types' }
    if (/^cannot bind non-const lvalue reference of type '.+' to an rvalue of type '.+'$/.test(message)) {
      return { category: 'cpp-reference-binding' }
    }
  }
}

function classifyFormatArgument(message: string, option: string | undefined, family: CompilerFamily): Classification | undefined {
  let types: RegExpExecArray | null = null
  if (family === 'clang' && (option === '-Wformat' || option === '-Werror,-Wformat')) {
    types = /^format specifies type '([^']+)' but the argument has type '([^']+)'$/.exec(message)
  } else if (family === 'gcc' && (option === '-Wformat=' || option === '-Werror=format=')) {
    types = /^format '%[^']+' expects argument of type '([^']+)', but argument \d+ has type '([^']+)'$/.exec(message)
  }
  if (types) return { category: 'format-argument-type', context: types[1] + '|' + types[2] }
}

function classifyCompiler(
  record: ParsedDiagnostic, family: CompilerFamily, language: RunLanguage, source: string | undefined, complete: boolean,
): ClassifiedDiagnostic {
  const { raw, severity: level, location } = record
  const option = /\s+\[(-W[^\]\r\n]+)\]$/.exec(record.message)
  const message = (option ? record.message.slice(0, option.index) : record.message).replace(/[‘’]/g, "'")
  // A preprocessor #error can contain arbitrary text, including a genuine diagnostic phrase.
  const sourceDirective = /^[ \t]*(?:\d+[ \t]*\|[ \t]*)?#[ \t]*(?:error\b|pragma[ \t]+(?:GCC|clang)[ \t]+error\b)/m.test(raw)
  let known: Classification | undefined
  if (complete && location && level !== 'note' && !sourceDirective) {
    if (language === 'c') {
      known = classifyFormatArgument(message, option?.[1], family)
      if (!known && family === 'clang') known = classifyClang(message)
      else if (!known && family === 'gcc') known = classifyGcc(message)
    } else if (sameSource(location.file, source)) {
      if (language === 'java' && family === 'javac') known = classifyJavaCompiler(message, raw)
      else if (language === 'cpp' && /^[ \t]*\d+[ \t]*\|/m.test(raw)) known = classifyCppCompiler(message, family)
    }
  }
  const category = known?.category ?? 'unclassified-compiler'
  return {
    language, compiler: family, phase: 'compile', severity: level, location,
    category, raw, concepts: diagnosticConcepts[category] ?? [], confidence: known ? 'high' : 'uncertain',
    ...packDiagnostics[category],
    ...(known?.context ? { context: known.context } : {}),
  }
}

interface RuntimeClassification extends Classification {
  location?: LearningDiagnostic['location']
}

function classifyJavaRuntime(lines: string[], source: string): RuntimeClassification | undefined {
  const header = lines.findLastIndex((line) => /^Exception in thread "[^"]+" /.test(line))
  if (header === -1) return
  const frame = /^\s+at [^(]+\(([^():]+\.java):(\d+)\)$/.exec(lines[header + 1] ?? '')
  if (!frame || filename(source) !== frame[1]) return
  const location = { file: frame[1], line: Number(frame[2]) }
  if (/^Exception in thread "[^"]+" java\.lang\.NullPointerException: Cannot .+ because .+ is null$/.test(lines[header])) {
    return { category: 'java-null-reference', location }
  }
  if (/^Exception in thread "[^"]+" java\.lang\.ArrayIndexOutOfBoundsException: Index -?\d+ out of bounds for length \d+$/.test(lines[header])) {
    return { category: 'java-array-index', location }
  }
}

function classifyPython(lines: string[], source: string): RuntimeClassification | undefined {
  const message = lines.at(-1) ?? ''
  const framePattern = /^  File "([^"]+)", line (\d+)(, in .+)?$/
  const traceback = lines.lastIndexOf('Traceback (most recent call last):')
  const stack = lines.slice(traceback + 1, -1)
  const frame = stack.map((line) => framePattern.exec(line)).findLast((item) => item !== null)
  if (!frame || !sameSource(frame[1], source)) return
  const location = { file: frame[1], line: Number(frame[2]) }
  if (traceback === -1) {
    const name = /^NameError: name '([a-z_]\w*)' is not defined$/i.exec(message)
    if (frame[3] && stack.some((line) => /^\s+\^+\s*$/.test(line)) && name) {
      return { category: 'python-undefined-name', location, context: name[1] }
    }
    if (frame[3] || !stack.some((line) => /^\s+\^+\s*$/.test(line))) return
    if (message === "SyntaxError: expected ':'") return { category: 'python-statement-colon', location }
    if (/^IndentationError: expected an indented block after .+ on line \d+$/.test(message)) {
      return { category: 'python-indentation', location }
    }
    return
  }
  if (!frame[3]) return
  const name = /^NameError: name '([a-z_]\w*)' is not defined$/i.exec(message)
  if (name) return { category: 'python-undefined-name', location, context: name[1] }
  if (/^IndexError: (?:list|tuple) index out of range$/.test(message)) return { category: 'python-index-range', location }
  if (/^TypeError: unsupported operand type\(s\) for [^:\s]+: '[^']+' and '[^']+'$/.test(message)) {
    return { category: 'python-operand-types', location }
  }
}

function classifyNode(lines: string[], source: string): RuntimeClassification | undefined {
  if (!/^Node\.js v\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(lines.at(-1) ?? '')) return
  const error = lines.findLastIndex((line) => /^(?:[a-z]*Error)(?: \[ERR_[A-Z_]+\])?: /i.test(line))
  if (error === -1) return
  const message = lines[error]
  const declaration = /^SyntaxError: Identifier '([$a-z_][$\w]*)' has already been declared$/i.exec(message)
  if (declaration) {
    const header = lines.slice(Math.max(0, error - 5), error)
    const sourceLine = header.map((line) => /^(.+):(\d+)$/.exec(line)).find((item) => item && sameSource(item[1], source))
    if (sourceLine && header.some((line) => /^\s*\^+\s*$/.test(line))) {
      return { category: 'javascript-redeclared-binding', context: declaration[1], location: { file: source, line: Number(sourceLine[2]) } }
    }
    return
  }
  const frame = /^\s+at (?:[^()]+ \()?(.+):(\d+):(\d+)\)?$/.exec(lines[error + 1] ?? '')
  if (!frame || !sameSource(frame[1], source)) return
  const location = { file: source, line: Number(frame[2]), column: Number(frame[3]) }
  const name = /^ReferenceError: ([$a-z_][$\w]*) is not defined$/i.exec(message)
  if (name) return { category: 'javascript-undefined-name', location, context: name[1] }
  const property = /^TypeError: Cannot (?:read properties of (?:undefined|null) \(reading|set properties of (?:undefined|null) \(setting) '([^']+)'\)$/.exec(message)
  if (property) return { category: 'javascript-null-property', location, context: property[1] }
  const call = /^TypeError: ([$a-z_][$\w]*) is not a function$/i.exec(message)
  if (call) return { category: 'javascript-not-callable', location, context: call[1] }
}

/** A classifier copy, not a terminal emulator or a rewrite of original evidence. */
function removeConptyPythonCursorEcho(output: string): string {
  // Windows ConPTY can finish a Python traceback by moving the cursor to its
  // final cell and echoing the last character there. Treat only the observed,
  // single-character duplicate after a complete NameError as framing. Any
  // different character or cursor activity still fails closed below.
  const echo = /(\x1b\[(?:\d{1,5}(?:;\d{1,5})?)?H)([A-Za-z])((?:\r?\n|\x1b\[(?:\d{1,5}(?:;\d{1,5})?)?H|\x1b\[\?(?:9001|1004|25)[hl])*)$/.exec(output)
  if (!echo) return output
  const prefix = output.slice(0, echo.index)
  const visible = stripVTControlCharacters(prefix).trimEnd()
  if (!/^NameError: name '[a-z_]\w*' is not defined$/i.test(visible.split(/\r?\n/).at(-1) ?? '')
    || echo[2] !== visible.at(-1)) return output
  return prefix + echo[1] + echo[3]
}

function normalizeConptyPythonNameErrorDecoration(output: string): string {
  // Python 3.14 on Windows can render a NameError traceback with an ECH and
  // cursor-forward sequence on its caret row. Accept only the exact observed
  // shape: a module frame, its source line, a red caret row, and a red
  // NameError message. Classification uses this copy; the original terminal
  // bytes remain in the diagnostic evidence.
  const decoration = /\r\n\x1b\[10X\x1b\[31m\x1b\[1m\x1b\[10C(\^+)\x1b\[35m\r\nNameError\x1b\[m:/
  const match = decoration.exec(output)
  if (!match) return output
  const before = output.slice(0, match.index)
  const after = output.slice(match.index + match[0].length)
  if (!/\r\n  File \x1b\[35m"[^"\r\n]+"\x1b\[m, line \x1b\[35m\d+\x1b\[m, in \x1b\[35m<module>\x1b\[m\r\n {4}[^\r\n]+$/.test(before)
    || !/^ \x1b\[35mname '[a-z_]\w*' is not defined\x1b\[7;1H/.test(after)) return output
  return before + '\r\n          ' + match[1] + '\r\nNameError:' + after
}

function normalizeConptyPythonNameErrorRedraw(output: string): string {
  if (output.length > 64 * 1024) return output
  // ConPTY may repaint the same traceback as it tears down. Accept only the
  // observed shutdown frame and require the visible rows on both sides to match.
  const cursor = '\x1b[7;1H'
  const boundary = cursor + '\x1b[?25l\x1b[?9001l\x1b[?1004l\x1b[m\n\x1b[H'
  const split = output.indexOf(boundary)
  if (split === -1) return output
  if ((output.match(/\x1b/g)?.length ?? 0) > 256) return output
  const rows = output.slice(split + boundary.length).split('\r\n')
  if (rows.length !== 5 || rows[4] !== '\x1b[K\x1b[?25h') return output
  const frame = /^(  File \x1b\[35m"[^"\x00-\x1f\x7f-\x9f]+"\x1b\[m, line \x1b\[35m\d+\x1b\[m, in \x1b\[35m<module>)\x1b\[K\x1b\[m$/.exec(rows[0])?.[1]
  const sourceLine = /^( {4}.+)\x1b\[K\x1b\[m$/.exec(rows[1])?.[1]
  const caret = /^\x1b\[10X\x1b\[31m\x1b\[1m\x1b\[10C(\^+)\x1b\[m\x1b\[K\x1b\[35m\x1b\[1m$/.exec(rows[2])?.[1]
  const message = /^(NameError\x1b\[m: \x1b\[35mname '[a-z_]\w*' is not defined)\x1b\[m$/.exec(rows[3])?.[1]
  if (!frame || !sourceLine || !caret || !message || /[\x00-\x1f\x7f-\x9f]/.test(sourceLine.replace(/\x1b\[[0-9;]*m/g, ''))) return output
  // A window title can be emitted immediately before the traceback frame.
  const first = output.slice(0, split).replace(/\x1b\]0;[^\x00-\x1f\x7f-\x9f]*(?:\x07|\x1b\\)/g, '')
  const text = runtimeClassificationText(normalizeConptyPythonNameErrorDecoration(first + cursor))
  const duplicate = ['Traceback (most recent call last):', frame, sourceLine, '          ' + caret, message]
    .map(stripVTControlCharacters).join('\r\n')
  return text === duplicate ? text : output
}

function runtimeClassificationText(output: string): string | undefined {
  if (output.length > 64 * 1024) return
  const control = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\]0;[^\x00-\x1f\x7f-\x9f]*(?:\x07|\x1b\\))/y
  const framing: Array<{ start: number; end: number; cursor: boolean }> = []
  let firstText = Number.POSITIVE_INFINITY, lastText = -1, controls = 0
  for (let index = 0; index < output.length;) {
    const code = output.charCodeAt(index)
    if (code === 0x1b) {
      control.lastIndex = index
      const sequence = control.exec(output)?.[0]
      if (!sequence || ++controls > 256) return
      const end = index + sequence.length
      if (!/^\x1b\[[0-9;]*m$/.test(sequence) && !/^\x1b\[\?(?:9001|1004|25)[hl]$/.test(sequence)
        && !sequence.startsWith('\x1b]0;')) {
        const cursor = /^\x1b\[(?:[0-9]{1,5}(?:;[0-9]{1,5})?)?H$/.test(sequence)
        if (!cursor && sequence !== '\x1b[2J') return
        framing.push({ start: index, end, cursor })
      }
      index = end
      continue
    }
    // A bare CR/backspace/other unreviewed control may overwrite visible text.
    if (code === 13 && output.charCodeAt(index + 1) !== 10 || code < 32 && ![9, 10, 13].includes(code)
      || code >= 0x7f && code <= 0x9f) return
    if (code > 32 && (code < 127 || !/\s/.test(output[index]))) {
      firstText = Math.min(firstText, index); lastText = index
    }
    index++
  }
  // The observed ConPTY home/clear prefix precedes diagnostic text; its final
  // cursor positioning prints nothing afterward. Interior moves/erases are
  // ambiguous and must not manufacture an apparently ordered traceback.
  if (framing.some(item => item.end > firstText && !(item.cursor && item.start > lastText))) return
  return stripVTControlCharacters(output).trimEnd()
}

function runtimeDiagnostic(result: RunResult, language: RunLanguage, compiler: CompilerFamily, source: string | undefined): ClassifiedDiagnostic {
  const rawOutput = (result.programStderr?.trim() || result.programOutput).trimEnd()
  const output = rawOutput.replace(/\x1b\[[0-9;]*m/g, '')
  let known: RuntimeClassification | undefined
  if (result.programSignal === 'SIGSEGV' || result.programSignal === 'SIGBUS') {
    if (language === 'c') known = { category: 'runtime-memory-fault' }
    else if (language === 'cpp') known = { category: 'cpp-memory-access' }
  } else if (source && result.exitCode === 1 && result.outputComplete !== false && output
    && (compiler === 'javac' || compiler === 'python' || compiler === 'node')) {
    const classifierInput = compiler === 'python'
      ? normalizeConptyPythonNameErrorDecoration(removeConptyPythonCursorEcho(normalizeConptyPythonNameErrorRedraw(rawOutput)))
        .replace(/\x1b\[[0-9;]*m/g, '')
      : output
    const classifiedOutput = runtimeClassificationText(classifierInput)
    if (classifiedOutput) {
      const lines = classifiedOutput.split(/\r?\n/)
      if (compiler === 'javac') known = classifyJavaRuntime(lines, source)
      else if (compiler === 'python') known = classifyPython(lines, source)
      else if (compiler === 'node') known = classifyNode(lines, source)
    }
  }
  const category = known?.category ?? 'unclassified-runtime'
  const raw = [result.message, output.slice(-(maxRawLength - Math.min(result.message.length, 400) - 1))]
    .filter(Boolean).join('\n').slice(0, maxRawLength)
  return {
    language, compiler, phase: 'runtime', severity: 'error', category, raw,
    concepts: diagnosticConcepts[category] ?? [], confidence: known ? 'high' : 'uncertain',
    ...(known?.location ? { location: known.location } : {}),
    ...(known?.context ? { context: known.context } : {}),
    ...packDiagnostics[category],
  }
}

export function diagnose(result: RunResult, language: RunLanguage = 'c', source?: string): ClassifiedDiagnostic[] {
  const compiler = compilerFamily(result.compiler, language)
  // A later program can exhaust its output budget after the compiler transcript is complete.
  const complete = result.outputComplete !== false || (language === 'c' && result.compileVerified === true)
  const records = compileRecords(result, compiler).map((record) => classifyCompiler(record, compiler, language, source, complete))
  if (result.status === 'runtime-error') {
    records.unshift(runtimeDiagnostic(result, language, compiler, source))
  }
  return records.slice(0, maxDiagnostics)
}
