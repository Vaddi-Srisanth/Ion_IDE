import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { RunResult } from '../src/shared/contracts'
import type { LearnSample } from '../src/shared/learn'
import { LearnProgressStore } from '../src/main/learn/progress-store'
import { gradeExercise } from '../src/main/learn/exercise-run'

async function storeAt(t: TestContext): Promise<{ store: LearnProgressStore; file: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'ion-learn-progress-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'learn-progress.json')
  return { store: new LearnProgressStore(file), file }
}

test('records concept completion with deduped, capped history and persists across instances', async (t) => {
  const { store, file } = await storeAt(t)
  await store.recordConcept('vars', true)
  await store.recordConcept('loops', false)
  const p = await store.recordConcept('vars', true)
  assert.equal(p.concepts.vars.completedAt !== null, true)
  assert.equal(p.concepts.loops.completedAt, null)
  assert.equal(p.history.filter((h) => h.conceptId === 'vars').length, 1, 'history dedupes repeated concepts')
  const reloaded = await new LearnProgressStore(file).get()
  assert.equal(reloaded.concepts.vars.completedAt !== null, true)
})

test('exercise outcome is sticky-passed and counts attempts', async (t) => {
  const { store } = await storeAt(t)
  await store.recordExercise('ex1', 'attempted')
  let p = await store.recordExercise('ex1', 'passed')
  assert.equal(p.exercises.ex1.outcome, 'passed')
  assert.equal(p.exercises.ex1.attempts, 2)
  p = await store.recordExercise('ex1', 'attempted')
  assert.equal(p.exercises.ex1.outcome, 'passed', 'a later attempt does not downgrade a passed exercise')
  assert.equal(p.exercises.ex1.attempts, 3)
})

test('assessment scores are clamped; bookmarks toggle', async (t) => {
  const { store } = await storeAt(t)
  const a = await store.recordAssessment('quiz1', 9, 5)
  assert.deepEqual([a.assessments.quiz1.score, a.assessments.quiz1.total], [5, 5])
  let p = await store.toggleBookmark('vars')
  assert.deepEqual(p.bookmarks, ['vars'])
  p = await store.toggleBookmark('vars')
  assert.deepEqual(p.bookmarks, [])
})

test('a malformed progress file is ignored and starts empty', async (t) => {
  const { store, file } = await storeAt(t)
  await writeFile(file, '{ not valid json')
  assert.deepEqual((await store.get()).bookmarks, [])
  const other = new LearnProgressStore(file)
  await writeFile(file, JSON.stringify({ schemaVersion: 2, bookmarks: ['x'] }))
  assert.deepEqual((await other.get()).bookmarks, [], 'an unknown schema is not trusted')
})

test('concurrent mutations are serialized without losing writes', async (t) => {
  const { store, file } = await storeAt(t)
  await Promise.all([store.toggleBookmark('a'), store.toggleBookmark('b'), store.toggleBookmark('c')])
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual(saved.bookmarks.sort(), ['a', 'b', 'c'])
})

const sample = (id: string, expectedOutput: string, hidden = false): LearnSample => ({ id, label: id, input: '', expectedOutput, hidden })
const ok = (stdout: string): RunResult => ({ status: 'success', message: 'ok', compiler: 'node', compileOutput: '', programOutput: stdout, programStdout: stdout, exitCode: 0, durationMs: 1 })
const failRun = (status: RunResult['status'], message = 'boom'): RunResult => ({ status, message, compiler: 'node', compileOutput: '', programOutput: '', exitCode: 1, durationMs: 1 })

test('gradeExercise passes only when every sample output matches (whitespace-normalized)', () => {
  const samples = [sample('s1', '3'), sample('s2', 'a\nb')]
  const result = gradeExercise('ex', samples, [ok('3\n'), ok('a \nb\n\n')])
  assert.equal(result.passed, true)
  assert.deepEqual(result.cases.map((c) => c.status), ['passed', 'passed'])
})

test('gradeExercise reports failures with actual output, hides expected for hidden samples', () => {
  const samples = [sample('s1', '3'), sample('s2', '42', true)]
  const result = gradeExercise('ex', samples, [ok('4'), ok('0')])
  assert.equal(result.passed, false)
  assert.equal(result.cases[0].status, 'failed')
  assert.equal(result.cases[0].expected, '3')
  assert.equal(result.cases[0].actual, '4')
  assert.equal(result.cases[1].expected, undefined, 'a hidden sample does not reveal its expected output')
})

test('gradeExercise marks compile/runtime errors and missing results as errors, never passing', () => {
  const samples = [sample('s1', '1'), sample('s2', '2')]
  const result = gradeExercise('ex', samples, [failRun('compile-error'), ok('2')]) // second index present, first errored
  assert.equal(result.cases[0].status, 'error')
  assert.equal(result.passed, false)
  const missing = gradeExercise('ex', [sample('s1', '1')], [])
  assert.equal(missing.cases[0].status, 'error')
  assert.equal(missing.passed, false)
})
