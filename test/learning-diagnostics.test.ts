import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { LearningService } from '../src/main/learning'
import { diagnose } from '../src/main/learning/diagnostics'
import { retryFingerprint } from '../src/main/learning/retry'
import type { RunResult } from '../src/shared/contracts'
import type { DiagnosticCategory } from '../src/shared/learning'
import type { RunLanguage } from '../src/shared/run-console'

interface Fixture {
  id: string
  language: RunLanguage
  compiler: string
  path: string
  phase: 'compile' | 'runtime'
  expected: DiagnosticCategory
  output: string
}

const fixtures = () => readFile(resolve('test/fixtures/language-diagnostics.json'), 'utf8')
  .then((data) => JSON.parse(data) as Fixture[])

function result(fixture: Fixture, changes: Partial<RunResult> = {}): RunResult {
  return {
    status: fixture.phase === 'compile' ? 'compile-error' : 'runtime-error',
    compiler: fixture.compiler,
    compileOutput: fixture.phase === 'compile' ? fixture.output : '',
    programOutput: fixture.phase === 'runtime' ? fixture.output : '',
    exitCode: 1,
    durationMs: 1,
    message: 'Tool exited with code 1.',
    ...changes,
  }
}

test('recorded Java, Python, C++, and Node.js failures map to existing lessons or abstain', async () => {
  const corpus = await fixtures()
  assert.equal(corpus.length, 29)
  const languages = [...new Set(corpus.map(({ language }) => language))]
  const lessons = new Map(await Promise.all(languages.map(async (language) => {
    const data = await readFile(resolve('src/main/learning/catalog', language + '.json'), 'utf8')
    const pack = JSON.parse(data) as { lessons: Array<{ id: string }> }
    return [language, new Set(pack.lessons.map(({ id }) => id))] as const
  })))
  for (const fixture of corpus) {
    const [diagnostic] = diagnose(result(fixture), fixture.language, fixture.path)
    const { id, language, phase, expected } = fixture
    assert.equal(diagnostic.language, language, id)
    assert.equal(diagnostic.phase, phase, id)
    assert.equal(diagnostic.category, expected, id)
    const originalLine = diagnostic.raw.split('\n')[phase === 'runtime' ? 1 : 0]
    assert.ok(originalLine && fixture.output.includes(originalLine), id)
    if (expected.startsWith('unclassified')) {
      assert.equal(diagnostic.confidence, 'uncertain', id)
      assert.equal(diagnostic.packTopic, undefined, id)
      assert.equal(diagnostic.guidance, undefined, id)
    } else {
      assert.equal(diagnostic.confidence, 'high', id)
      assert.ok(diagnostic.location?.line, id)
      assert.ok(diagnostic.packTopic && lessons.get(language)?.has(diagnostic.packTopic), id)
      assert.ok(diagnostic.guidance, id)
    }
  }
})

test('diagnostics require the reviewed tool, matching source, and complete trace evidence', async () => {
  const corpus = await fixtures()
  const java = corpus.find(({ id }) => id === 'java-name')!
  const python = corpus.find(({ id }) => id === 'python-name')!
  const js = corpus.find(({ id }) => id === 'js-name')!
  const cases = [
    diagnose(result(java, { compiler: 'mvn' }), java.language, java.path),
    diagnose(result(python, { programOutput: "NameError: name 'missing' is not defined" }), python.language, python.path),
    diagnose(result(python, { outputComplete: false }), python.language, python.path),
    diagnose(result(js), js.language, '/somewhere-else/fixture.cjs'),
    diagnose(result(js, { exitCode: 7 }), js.language, js.path),
    diagnose(result(js, { programOutput: js.output.replace(/Node\.js v[^\n]+$/, '') }), js.language, js.path),
  ]
  for (const [diagnostic] of cases) {
    assert.equal(diagnostic.confidence, 'uncertain')
    assert.equal(diagnostic.packTopic, undefined)
    assert.ok(diagnostic.raw)
  }
  const [colored] = diagnose(result(python, { programOutput: python.output.replace(/^NameError:/m, '\x1b[35mNameError:\x1b[0m') }), python.language, python.path)
  assert.equal(colored.category, 'python-undefined-name')
  assert.doesNotMatch(colored.raw, /\x1b/)
})

// Constructed from the actual CSI/OSC envelope observed in Windows CI job
//132751971378; only disposable paths and diagnostic text are synthetic. This is
//not a claim that the path-masked CI console preserved every original byte.
const conptyPath = 'C:\\Ion disposable fixture\\undefined name.py'
const pythonTrace = `Traceback (most recent call last):\r\n  File "${conptyPath}", line 1, in <module>\r\n    print(undefined_study_value)\r\n          ^^^^^^^^^^^^^^^^^^^^^\r\nNameError: name 'undefined_study_value' is not defined`
const conptyPrefix = '\x1b[?9001h\x1b[?1004h\x1b[?25l\x1b[2J\x1b[m\x1b[H' + '\r\n'.repeat(6)
  + '\x1b[H\x1b]0;C:\\Fixture toolchain\\python.exe\x07'
const conptySuffix = '\x1b[7;1H\x1b[?9001l\x1b[?1004l\n'
function conptyResult(output: string): RunResult {
  return { status: 'runtime-error', compiler: 'C:\\Fixture toolchain\\python.exe', compileOutput: '', programOutput: output,
    exitCode: 1, durationMs: 1, message: 'Program failed (exit code 1).', outputComplete: true }
}

test('reviewed ConPTY framing is normalized only for classification, preserving original raw evidence', () => {
  const output = conptyPrefix + pythonTrace + conptySuffix
  const executed = conptyResult(output)
  const [diagnostic] = diagnose(executed, 'python', conptyPath)
  assert.equal(diagnostic.category, 'python-undefined-name')
  assert.equal(diagnostic.confidence, 'high')
  assert.deepEqual(diagnostic.location, { file: conptyPath, line: 1 })
  assert.ok(diagnostic.raw.includes('\x1b]0;C:\\Fixture toolchain\\python.exe\x07'))
  assert.ok(diagnostic.raw.includes('\x1b[7;1H'))
  assert.equal(executed.programOutput, output)
})

test('Python 3.14 colored Windows NameError formatting is normalized only in the classifier copy', () => {
  const colored = '\x1b[?9001h\x1b[?1004h\x1b[?25l\x1b[2J\x1b[m\x1b[H\r\n\r\n\x1b[H'
    + '\x1b]0;C:\\Fixture\\python.exe\x07\r\n  File \x1b[35m"' + conptyPath
    + '"\x1b[m, line \x1b[35m1\x1b[m, in \x1b[35m<module>\x1b[m\r\n'
    + '    print(\x1b[31m\x1b[1mundefined_study_value\x1b[m)\r\n'
    + '\x1b[10X\x1b[31m\x1b[1m\x1b[10C^^^^^^^^^^^^^^^^^^^^^\x1b[35m\r\n'
    + "NameError\x1b[m: \x1b[35mname 'undefined_study_value' is not defined\x1b[7;1H"
    + '\x1b[?9001l\x1b[?1004l\x1b[m\n'
  const executed = conptyResult(colored)
  const [diagnostic] = diagnose(executed, 'python', conptyPath)
  assert.equal(diagnostic.category, 'python-undefined-name')
  assert.equal(diagnostic.confidence, 'high')
  assert.ok(diagnostic.raw.includes('\x1b[10X'), 'Original terminal evidence remains available for review.')
  assert.equal(executed.programOutput, colored)
})

test('a matching ConPTY redraw of a colored Python traceback preserves its diagnosis', () => {
  const frame = '  File \x1b[35m"' + conptyPath + '"\x1b[m, line \x1b[35m1\x1b[m, in \x1b[35m<module>'
  const source = '    print(\x1b[31m\x1b[1mundefined_study_value\x1b[m)'
  const caret = '\x1b[10X\x1b[31m\x1b[1m\x1b[10C^^^^^^^^^^^^^^^^^^^^^'
  const error = "NameError\x1b[m: \x1b[35mname 'undefined_study_value' is not defined"
  const first = '\x1b[?9001h\x1b[?1004h\x1b[?25l\x1b[2J\x1b[m\x1b[HTraceback (most recent call last):\r\n'
    + '\x1b]0;C:\\Fixture\\python.exe\x07' + frame + '\x1b[m\r\n' + source + '\r\n' + caret + '\x1b[35m\r\n' + error
  const boundary = '\x1b[7;1H\x1b[?25l\x1b[?9001l\x1b[?1004l\x1b[m\n\x1b[H'
  const repaint = frame + '\x1b[K\x1b[m\r\n' + source + '\x1b[K\x1b[m\r\n' + caret
    + '\x1b[m\x1b[K\x1b[35m\x1b[1m\r\n' + error + '\x1b[m\r\n\x1b[K\x1b[?25h'
  const output = first + boundary + repaint
  const [diagnostic] = diagnose(conptyResult(output), 'python', conptyPath)
  assert.equal(diagnostic.category, 'python-undefined-name')
  assert.equal(diagnostic.confidence, 'high')
  assert.deepEqual(diagnostic.location, { file: conptyPath, line: 1 })
  assert.ok(diagnostic.raw.includes('\x1b[7;1H') && diagnostic.raw.includes('\x1b[K'))

  for (const altered of [repaint.replace('line \x1b[35m1', 'line \x1b[35m2'),
    repaint.replace('undefined_study_value', 'another_value'), repaint.replace('\x1b[10C', '\x1b[11C'),
    repaint.replace('print(', 'print(\x1b[2J'), repaint + '\x1b[2J', repaint.replace('print(', 'print(' + '\x1b[m'.repeat(257))]) {
    assert.equal(diagnose(conptyResult(first + boundary + altered), 'python', conptyPath)[0].category, 'unclassified-runtime')
  }
  assert.equal(diagnose(conptyResult(output), 'python', 'C:\\other.py')[0].category, 'unclassified-runtime')
})

test('a final ConPTY cursor echo cannot hide or replace the Python diagnostic', () => {
  const output = conptyPrefix + pythonTrace + '\x1b[6;54Hd\r\n' + conptySuffix
  const executed = conptyResult(output)
  const [diagnostic] = diagnose(executed, 'python', conptyPath)
  assert.equal(diagnostic.category, 'python-undefined-name')
  assert.equal(diagnostic.confidence, 'high')
  assert.ok(diagnostic.raw.includes('\x1b[6;54Hd'), 'Original terminal evidence remains available for review.')
  assert.equal(executed.programOutput, output)

  const overwritten = conptyResult(conptyPrefix + pythonTrace + '\x1b[6;54Hx\r\n' + conptySuffix)
  assert.equal(diagnose(overwritten, 'python', conptyPath)[0].category, 'unclassified-runtime')
})

test('malformed, overwritten, unknown and source-mismatched terminal diagnostics remain uncertain', () => {
  const cases = [
    { output: '\x1b]0;unfinished title' + pythonTrace },
    { output: '\x1b[?9001' + pythonTrace },
    { output: conptyPrefix + pythonTrace.replace('\r\n  File', '\r\n\x1b[1;1H  File') + conptySuffix },
    { output: conptyPrefix + pythonTrace + '\x1b[2J' },
    { output: 'overwritten\r' + pythonTrace },
    { output: conptyPrefix + pythonTrace.replace('NameError: name \'undefined_study_value\' is not defined', 'RuntimeError: an unreviewed failure') + conptySuffix },
    { output: conptyPrefix + pythonTrace + conptySuffix, source: 'C:\\Other fixture\\undefined name.py' },
  ]
  for (const item of cases) {
    const [diagnostic] = diagnose(conptyResult(item.output), 'python', item.source ?? conptyPath)
    assert.equal(diagnostic.category, 'unclassified-runtime')
    assert.equal(diagnostic.confidence, 'uncertain')
    assert.equal(diagnostic.packTopic, undefined)
    assert.ok(diagnostic.raw)
  }
})

test('runtime control normalization abstains at bounded text and control-count limits', () => {
  for (const output of ['\n'.repeat(65537) + pythonTrace, '\x1b[?9001h'.repeat(257) + pythonTrace]) {
    const [diagnostic] = diagnose(conptyResult(output), 'python', conptyPath)
    assert.equal(diagnostic.category, 'unclassified-runtime')
    assert.equal(diagnostic.confidence, 'uncertain')
    assert.equal(diagnostic.packTopic, undefined)
    assert.ok(diagnostic.raw.includes('undefined_study_value'))
    assert.ok(diagnostic.raw.length <= 2200)
  }
})

test('framing treats ASCII and Unicode whitespace consistently without hiding visible text', () => {
  for (const prefix of [' \t\r\n', '\u00a0\u2003\ufeff\r\n']) {
    const [diagnostic] = diagnose(conptyResult(prefix + conptyPrefix + pythonTrace + conptySuffix), 'python', conptyPath)
    assert.equal(diagnostic.category, 'python-undefined-name')
  }
  for (const prefix of ['A\r\n', '\u03bb\r\n']) {
    const [diagnostic] = diagnose(conptyResult(prefix + conptyPrefix + pythonTrace + conptySuffix), 'python', conptyPath)
    assert.equal(diagnostic.category, 'unclassified-runtime')
    assert.equal(diagnostic.confidence, 'uncertain')
  }
})

test('Node file URLs and compiler paths work with Windows paths and spaces', async () => {
  const corpus = await fixtures()
  const node = corpus.find(({ id }) => id === 'js-esm-name')!
  const file = 'C:\\Workspace with spaces\\fixture.mjs'
  const [runtime] = diagnose(result(node, {
    compiler: 'C:\\Program Files\\nodejs\\node.exe',
    programOutput: node.output.replaceAll('file:///workspace%20with%20spaces/', 'file:///c:/Workspace%20with%20spaces/'),
  }), 'javascript', file)
  assert.equal(runtime.category, 'javascript-undefined-name')
  assert.equal(runtime.location?.file, file)
  const java = corpus.find(({ id }) => id === 'java-name')!
  const path = 'C:\\Workspace with spaces\\Fixture.java'
  const [compiler] = diagnose(result(java, {
    compiler: 'C:\\Program Files\\JDK\\bin\\javac.exe', compileOutput: java.output.replace(java.path, path),
  }), 'java', path)
  assert.equal(compiler.category, 'java-unresolved-variable')
  assert.equal(compiler.location?.file, path)
})

test('language diagnostics retain history and resolve a runtime failure only after success', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ion-language-diagnostics-'))
  try {
    const file = join(directory, 'learning.json')
    const corpus = await fixtures()
    const runtime = corpus.find(({ id }) => id === 'java-null')!
    const compilation = corpus.find(({ id }) => id === 'java-name')!
    const service = new LearningService(file)
    const observe = (source: string, input: RunResult, instance = service) => instance.observe({
      path: runtime.path, language: runtime.language, result: input,
      sourceHash: createHash('sha256').update(source).digest('hex'),
      readSource: async () => source,
    })
    const first = await observe('first edit', result(runtime))
    assert.equal(first.language, 'java')
    assert.equal(first.diagnostics[0].occurrence, 'new')
    assert.equal((await observe('first edit', result(runtime))).diagnostics[0].occurrence, 'unchanged')
    assert.equal((await observe('second edit', result(runtime))).diagnostics[0].occurrence, 'repeated')
    assert.deepEqual((await observe('compile failure', result(compilation))).resolved, [])
    const reloaded = new LearningService(file)
    const fixed = await observe('successful edit', result(runtime, { status: 'success', exitCode: 0, programOutput: '' }), reloaded)
    assert.deepEqual(new Set(fixed.resolved), new Set(['java-null-reference', 'java-unresolved-variable']))
    assert.ok((await reloaded.getHistory()).categories.some(({ category, repeated, resolved }) =>
      category === 'java-null-reference' && repeated === 1 && resolved === 1))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})


test('reviewed retries ignore trivia, preserve Python indentation, and abstain on ambiguous syntax', () => {
  const fingerprint = (language: RunLanguage, source: string) => retryFingerprint(language, source,
    createHash('sha256').update(source).digest('hex'))
  for (const [language, original, cosmetic] of [
    ['java', 'class A { int x = missing + 0; }', '// note\nclass A { int x=missing /* note */ + 0; }'],
    ['python', 'if True:\n    print(missing + 0)\n', '# note\n\nif True: # note\n    print( missing + 0 )\n'],
    ['javascript', 'console.log(missing + 0);', '// note\nconsole.log( missing /* note */ + 0 );'],
  ] as const) {
    assert.ok(fingerprint(language, original), language)
    assert.equal(fingerprint(language, cosmetic), fingerprint(language, original), language)
    assert.notEqual(fingerprint(language, original.replace('+ 0', '+ 1')), fingerprint(language, original), language)
  }
  assert.notEqual(fingerprint('python', 'if True:\n    x = 1\nprint(x)'), fingerprint('python', 'if True:\n    x = 1\n    print(x)'))
  assert.equal(fingerprint('python', 'value=++missing'), fingerprint('python', 'value = + +missing'))
  for (const [language, source] of [
    ['java', 'class A { String x = """text"""; }'], ['java', String.raw`class A { int \u0078 = 0; }`],
    ['javascript', 'const x = /pattern/;'], ['javascript', 'const x = `template ${value}`;'],
    ['python', 'x = f"value {item}"'], ['python', 'if True:\n\tprint(value)'], ['python', 'print([missing)'],
  ] as const) assert.equal(fingerprint(language, source), undefined)
  assert.equal(retryFingerprint('java', 'class A {}', '0'.repeat(64)), undefined)
  assert.equal(fingerprint('java', 'a'.repeat(128 * 1024 + 1)), undefined)
})

test('Java, Python and JS cosmetic retries persist without inflation; uncertain source abstains', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ion-language-retry-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const corpus = await fixtures()
  for (const [id, source, comment, uncertain] of [
    ['java-name', 'class Fixture { int attempt = 0; int x = missing; }', '// explanation\n', 'class A { String x = """text"""; }'],
    ['python-name', 'attempt = 0\nprint(missing)\n', '# explanation\n', 'print(f"{missing}")'],
    ['js-name', 'let attempt = 0; console.log(missing);', '// explanation\n', 'const x = /ambiguous/;'],
  ]) {
    const fixture = corpus.find((row) => row.id === id)!
    const file = join(directory, fixture.language + '.json')
    let service = new LearningService(file)
    const observe = (text: string, read: string | undefined = text) => service.observe({ path: fixture.path,
      language: fixture.language, result: result(fixture), sourceHash: createHash('sha256').update(text).digest('hex'),
      readSource: async () => read })
    assert.equal((await observe(source)).diagnostics[0].occurrence, 'new')
    service = new LearningService(file)
    assert.equal((await observe(comment + source)).diagnostics[0].occurrence, 'unchanged')
    assert.equal((await observe(source.replace('= 0', '= 1'))).diagnostics[0].occurrence, 'repeated')
    assert.equal((await observe(uncertain)).diagnostics[0].occurrence, 'unchanged')
    assert.equal((await observe(source.replace('= 0', '= 2'), 'stale file')).diagnostics[0].occurrence, 'unchanged')
    assert.equal((await service.getHistory()).categories.find((row) => row.category === fixture.expected)?.repeated, 1)
    assert.doesNotMatch(await readFile(file, 'utf8'), /attempt|explanation|missing;/)
  }
})
