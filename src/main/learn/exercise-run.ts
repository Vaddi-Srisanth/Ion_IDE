import type { RunResult } from '../../shared/contracts'
import type { LearnExerciseResult, LearnSample } from '../../shared/learn'

/**
 * Grades an Ion Learn coding exercise by comparing the program output of each
 * sample run against its expected output. Reuses the existing run-samples
 * execution engine (run-console/sample-runner) via an injected runner — this
 * module only turns run results into pass/fail verdicts; it executes nothing
 * itself and never fabricates a passing result.
 */

/** Normalize output for comparison: unify newlines and trim trailing whitespace. */
function normalize(text: string): string {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '')
}

export function gradeExercise(exerciseId: string, samples: readonly LearnSample[], results: readonly RunResult[]): LearnExerciseResult {
  const cases = samples.map((sample, index) => {
    const result = results[index]
    if (!result || result.status === 'missing-toolchain') {
      return { id: sample.id, label: sample.label, status: 'error' as const, message: result?.message ?? 'The sample did not run.' }
    }
    if (result.status === 'compile-error' || result.status === 'runtime-error' || result.status === 'timeout'
      || result.status === 'output-limit' || result.status === 'rejected' || result.status === 'cancelled') {
      return { id: sample.id, label: sample.label, status: 'error' as const, message: result.message }
    }
    const actual = normalize(result.programStdout ?? result.programOutput ?? '')
    const expected = normalize(sample.expectedOutput)
    return actual === expected
      ? { id: sample.id, label: sample.label, status: 'passed' as const }
      : { id: sample.id, label: sample.label, status: 'failed' as const, expected: sample.hidden ? undefined : sample.expectedOutput, actual: result.programStdout ?? result.programOutput ?? '' }
  })
  return { exerciseId, cases, passed: cases.length > 0 && cases.every((c) => c.status === 'passed') }
}

/** A run-samples executor with the shape of run-console/sample-runner#runSampleBatch. */
export type SampleRunner = (
  path: string, text: string, inputs: readonly string[], stillCurrent: () => Promise<boolean>, signal: AbortSignal,
) => Promise<RunResult[]>

/** Run an exercise's samples through the shared engine and grade the outcome. */
export async function runLearnExercise(
  runner: SampleRunner, exerciseId: string, path: string, text: string,
  samples: readonly LearnSample[], stillCurrent: () => Promise<boolean>, signal: AbortSignal,
): Promise<LearnExerciseResult> {
  if (samples.length < 1) throw new Error('This exercise has no samples to run.')
  const results = await runner(path, text, samples.map((sample) => sample.input), stillCurrent, signal)
  return gradeExercise(exerciseId, samples, results)
}
