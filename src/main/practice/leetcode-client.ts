import type { LeetCodeSession } from './leetcode-session'
import type { LeetCodeDifficulty, LeetCodeFilters, LeetCodeProblem, LeetCodeProblemList,
  LeetCodeProblemSummary, LeetCodeRunResult } from '../../shared/leetcode'

const ORIGIN = 'https://leetcode.com'
const slugPattern = /^[a-z0-9-]{1,120}$/
const langPattern = /^[a-z0-9+#.-]{1,24}$/

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function str(value: unknown, max = 20_000): string { return typeof value === 'string' ? value.slice(0, max) : '' }
function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}
function stringList(value: unknown, maxItems = 64, maxLen = 8192): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, maxItems).map(item => item.slice(0, maxLen)) : []
}
function difficulty(value: unknown): LeetCodeDifficulty {
  return value === 'Easy' || value === 'Medium' || value === 'Hard' ? value : 'Medium'
}

const LIST_QUERY = `query ionProblemList($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
  problemsetQuestionList: questionList(categorySlug: $categorySlug, limit: $limit, skip: $skip, filters: $filters) {
    total: totalNum
    questions: data { frontendId: questionFrontendId titleSlug title difficulty paidOnly: isPaidOnly status acRate topicTags { slug } }
  }
}`

const DETAIL_QUERY = `query ionQuestion($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    questionId questionFrontendId title titleSlug content difficulty isPaidOnly status acRate
    sampleTestCase exampleTestcaseList hints topicTags { name } codeSnippets { langSlug code }
  }
}`

const ID_QUERY = `query ionQuestionId($titleSlug: String!) { question(titleSlug: $titleSlug) { questionId } }`

export class LeetCodeClient {
  constructor(private readonly session: LeetCodeSession) {}

  async list(filters: LeetCodeFilters, signal?: AbortSignal): Promise<LeetCodeProblemList> {
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100)
    const skip = Math.min(Math.max(filters.skip ?? 0, 0), 10_000)
    const graphFilters: Record<string, unknown> = {}
    if (filters.difficulty) graphFilters.difficulty = filters.difficulty.toUpperCase()
    if (filters.status) graphFilters.status = filters.status.toUpperCase()
    if (filters.search?.trim()) graphFilters.searchKeywords = filters.search.trim().slice(0, 120)
    const data = record(await this.session.graphql(LIST_QUERY, { categorySlug: '', limit, skip, filters: graphFilters }, signal))
    const listing = record(data.problemsetQuestionList)
    const questions = Array.isArray(listing.questions) ? listing.questions : []
    const problems: LeetCodeProblemSummary[] = questions.slice(0, 100).map(raw => {
      const q = record(raw)
      const tags = Array.isArray(q.topicTags) ? q.topicTags : []
      return {
        id: str(q.frontendId, 16), slug: str(q.titleSlug, 120), title: str(q.title, 400),
        difficulty: difficulty(q.difficulty), paidOnly: q.paidOnly === true,
        solved: q.status === 'ac', acRate: num(q.acRate),
        topics: tags.map(tag => str(record(tag).slug, 64)).filter(Boolean).slice(0, 8),
      }
    }).filter(problem => slugPattern.test(problem.slug))
    return { total: num(listing.total) ?? problems.length, problems }
  }

  async get(slug: string, signal?: AbortSignal): Promise<LeetCodeProblem> {
    if (!slugPattern.test(slug)) throw new Error('Invalid LeetCode problem.')
    const data = record(await this.session.graphql(DETAIL_QUERY, { titleSlug: slug }, signal))
    const q = record(data.question)
    if (!q.titleSlug) throw new Error('This LeetCode problem is unavailable. A Premium problem requires a Premium account signed in.')
    const tags = Array.isArray(q.topicTags) ? q.topicTags : []
    const snippets = Array.isArray(q.codeSnippets) ? q.codeSnippets : []
    return {
      id: str(q.questionFrontendId, 16), slug: str(q.titleSlug, 120), title: str(q.title, 400),
      questionId: str(q.questionId, 16), difficulty: difficulty(q.difficulty), paidOnly: q.isPaidOnly === true,
      solved: q.status === 'ac', acRate: num(q.acRate),
      topics: tags.map(tag => str(record(tag).name, 64)).filter(Boolean).slice(0, 12),
      contentHtml: str(q.content, 200_000),
      sampleTestCase: str(q.sampleTestCase, 16_000),
      exampleTestcases: stringList(q.exampleTestcaseList, 32, 16_000),
      hints: stringList(q.hints, 16, 4096),
      codeSnippets: snippets.map(raw => { const s = record(raw); return { langSlug: str(s.langSlug, 24), code: str(s.code, 32_000) } })
        .filter(snippet => langPattern.test(snippet.langSlug)),
    }
  }

  private async questionId(slug: string, signal?: AbortSignal): Promise<string> {
    const data = record(await this.session.graphql(ID_QUERY, { titleSlug: slug }, signal))
    const id = str(record(data.question).questionId, 16)
    if (!id) throw new Error('This LeetCode problem is unavailable.')
    return id
  }

  async run(slug: string, langSlug: string, code: string, input: string, signal?: AbortSignal): Promise<LeetCodeRunResult> {
    this.validate(slug, langSlug, code)
    const questionId = await this.questionId(slug, signal)
    const referer = `${ORIGIN}/problems/${slug}/`
    const started = record(await this.session.post(`/problems/${slug}/interpret_solution/`, referer, {
      lang: langSlug, question_id: questionId, typed_code: code, data_input: input.slice(0, 32_000),
    }, signal))
    const id = str(started.interpret_id, 128)
    if (!id) throw new Error('LeetCode did not accept the run request.')
    return this.poll(id, referer, 'run', signal)
  }

  async submit(slug: string, langSlug: string, code: string, signal?: AbortSignal): Promise<LeetCodeRunResult> {
    this.validate(slug, langSlug, code)
    const questionId = await this.questionId(slug, signal)
    const referer = `${ORIGIN}/problems/${slug}/`
    const started = record(await this.session.post(`/problems/${slug}/submit/`, referer, {
      lang: langSlug, question_id: questionId, typed_code: code,
    }, signal))
    const id = num(started.submission_id)
    if (id === undefined) throw new Error('LeetCode did not accept the submission.')
    return this.poll(String(id), referer, 'submit', signal)
  }

  private validate(slug: string, langSlug: string, code: string): void {
    if (!slugPattern.test(slug)) throw new Error('Invalid LeetCode problem.')
    if (!langPattern.test(langSlug)) throw new Error('Unsupported language for LeetCode.')
    if (typeof code !== 'string' || !code.trim()) throw new Error('Write some code before running or submitting.')
    if (code.length > 128 * 1024) throw new Error('Solution is too large to submit.')
  }

  private async poll(checkId: string, referer: string, kind: 'run' | 'submit', signal?: AbortSignal): Promise<LeetCodeRunResult> {
    for (let attempt = 0; attempt < 40; attempt++) {
      signal?.throwIfAborted()
      await new Promise(resolve => setTimeout(resolve, 800))
      const result = record(await this.session.getJson(`/submissions/detail/${encodeURIComponent(checkId)}/check/`, referer, signal))
      if (result.state === 'SUCCESS') return this.parseCheck(result, kind)
    }
    throw new Error('LeetCode judging timed out. Try again.')
  }

  private parseCheck(result: Record<string, unknown>, kind: 'run' | 'submit'): LeetCodeRunResult {
    const status = str(result.status_msg, 80) || 'Unknown'
    const runtime = str(result.status_runtime, 40)
    return {
      kind, status, accepted: status === 'Accepted',
      totalCorrect: num(result.total_correct), totalTestcases: num(result.total_testcases),
      runtimeMs: runtime ? num(runtime.replace(/[^\d.]/g, '')) : undefined,
      runtimePercentile: num(result.runtime_percentile),
      memoryMb: num(typeof result.status_memory === 'string' ? result.status_memory.replace(/[^\d.]/g, '') : result.memory),
      memoryPercentile: num(result.memory_percentile),
      lastInput: str(result.last_testcase, 16_000) || undefined,
      codeAnswer: stringList(result.code_answer), expectedCodeAnswer: stringList(result.expected_code_answer),
      stdout: stringList(result.std_output_list).length ? stringList(result.std_output_list) : stringList(result.std_output ? [result.std_output] : []),
      compileError: str(result.full_compile_error, 8192) || str(result.compile_error, 2048) || undefined,
      runtimeError: str(result.full_runtime_error, 8192) || str(result.runtime_error, 2048) || undefined,
    }
  }
}
