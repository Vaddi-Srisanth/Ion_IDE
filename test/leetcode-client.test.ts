import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LeetCodeClient } from '../src/main/practice/leetcode-client'
import type { LeetCodeSession } from '../src/main/practice/leetcode-session'

function stubSession(responses: {
  graphql?: (query: string, variables: Record<string, unknown>) => unknown
  post?: () => unknown
  getJson?: () => unknown
}): LeetCodeSession {
  return {
    graphql: async (query: string, variables: Record<string, unknown>) => responses.graphql?.(query, variables),
    post: async () => responses.post?.(),
    getJson: async () => responses.getJson?.(),
  } as unknown as LeetCodeSession
}

test('list maps the problemset questions with difficulty, premium and solved state', async () => {
  const client = new LeetCodeClient(stubSession({
    graphql: () => ({ problemsetQuestionList: { total: 2, questions: [
      { frontendId: '1', titleSlug: 'two-sum', title: 'Two Sum', difficulty: 'Easy', paidOnly: false, status: 'ac', acRate: 50.2, topicTags: [{ slug: 'array' }] },
      { frontendId: '2', titleSlug: 'premium-x', title: 'Premium X', difficulty: 'Hard', paidOnly: true, status: null, acRate: 30, topicTags: [] },
    ] } }),
  }))
  const result = await client.list({ difficulty: 'Easy', search: 'sum' })
  assert.equal(result.total, 2)
  assert.equal(result.problems.length, 2)
  assert.equal(result.problems[0].slug, 'two-sum')
  assert.equal(result.problems[0].solved, true)
  assert.deepEqual(result.problems[0].topics, ['array'])
  assert.equal(result.problems[1].paidOnly, true)
  assert.equal(result.problems[1].difficulty, 'Hard')
})

test('get rejects an unavailable (premium-locked) problem clearly', async () => {
  const client = new LeetCodeClient(stubSession({ graphql: () => ({ question: null }) }))
  await assert.rejects(client.get('premium-x'), /unavailable|Premium/)
})

test('run posts to interpret_solution and maps the SUCCESS verdict with runtime and memory', async () => {
  let interpreted = false
  const client = new LeetCodeClient(stubSession({
    graphql: () => ({ question: { questionId: '1' } }),
    post: () => { interpreted = true; return { interpret_id: 'interp_1' } },
    getJson: () => ({ state: 'SUCCESS', status_msg: 'Accepted', total_correct: 3, total_testcases: 3,
      status_runtime: '12 ms', status_memory: '16.1 MB', runtime_percentile: 88.5, memory_percentile: 60 }),
  }))
  const result = await client.run('two-sum', 'python3', 'print(1)', '1\n2')
  assert.equal(interpreted, true)
  assert.equal(result.kind, 'run')
  assert.equal(result.accepted, true)
  assert.equal(result.status, 'Accepted')
  assert.equal(result.runtimeMs, 12)
  assert.equal(result.memoryMb, 16.1)
  assert.equal(result.totalCorrect, 3)
  assert.equal(result.totalTestcases, 3)
})

test('submit maps a wrong-answer verdict with the failing case', async () => {
  const client = new LeetCodeClient(stubSession({
    graphql: () => ({ question: { questionId: '1' } }),
    post: () => ({ submission_id: 42 }),
    getJson: () => ({ state: 'SUCCESS', status_msg: 'Wrong Answer', total_correct: 1, total_testcases: 5,
      last_testcase: '3\n4', code_answer: ['7'], expected_code_answer: ['12'] }),
  }))
  const result = await client.submit('two-sum', 'python3', 'print(1)')
  assert.equal(result.kind, 'submit')
  assert.equal(result.accepted, false)
  assert.equal(result.status, 'Wrong Answer')
  assert.equal(result.lastInput, '3\n4')
  assert.deepEqual(result.codeAnswer, ['7'])
  assert.deepEqual(result.expectedCodeAnswer, ['12'])
})

test('run rejects invalid input before any network call', async () => {
  const client = new LeetCodeClient(stubSession({}))
  await assert.rejects(client.run('BAD SLUG', 'python3', 'x', ''), /Invalid LeetCode problem/)
  await assert.rejects(client.run('two-sum', 'python3', '', ''), /Write some code/)
})
