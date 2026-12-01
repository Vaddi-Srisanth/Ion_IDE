import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { Icon } from '../icons'
import { leetcodeLanguageSlugs, type LeetCodeBridge, type LeetCodeDifficulty, type LeetCodeHelpKind, type LeetCodeProblem,
  type LeetCodeProblemSummary, type LeetCodeRunResult, type LeetCodeStatus } from '../../shared/leetcode'
import './leetcode.css'

const helpKinds: { kind: LeetCodeHelpKind; label: string }[] = [
  { kind: 'hint', label: 'Hint' }, { kind: 'explain', label: 'Explain' },
  { kind: 'complexity', label: 'Complexity' }, { kind: 'debug', label: 'Debug' },
]

interface Props {
  bridge: LeetCodeBridge
  onClose?(): void
}

const languageLabels: Record<keyof typeof leetcodeLanguageSlugs, string> = {
  python: 'Python', javascript: 'JavaScript', java: 'Java', c: 'C', cpp: 'C++',
}
const difficulties: LeetCodeDifficulty[] = ['Easy', 'Medium', 'Hard']

/** Renders provider HTML only after DOMPurify sanitization, written imperatively (no dangerouslySetInnerHTML). */
function SafeHtml({ html, className }: { html: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } })
  }, [html])
  return <div ref={ref} className={className}/>
}

export function LeetCodePane({ bridge, onClose }: Props) {
  const [status, setStatus] = useState<LeetCodeStatus | null>(null)
  const [list, setList] = useState<LeetCodeProblemSummary[]>([])
  const [search, setSearch] = useState('')
  const [difficulty, setDifficulty] = useState<LeetCodeDifficulty | ''>('')
  const [problem, setProblem] = useState<LeetCodeProblem | null>(null)
  const [language, setLanguage] = useState<keyof typeof leetcodeLanguageSlugs>('python')
  const [code, setCode] = useState('')
  const [input, setInput] = useState('')
  const [result, setResult] = useState<LeetCodeRunResult | null>(null)
  const [help, setHelp] = useState<{ kind: LeetCodeHelpKind; text: string } | null>(null)
  const [helping, setHelping] = useState<LeetCodeHelpKind | null>(null)
  const [busy, setBusy] = useState<'status' | 'list' | 'problem' | 'run' | 'submit' | 'auth' | null>('status')
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const fail = useCallback((reason: unknown) => {
    if (mounted.current) setError(reason instanceof Error ? reason.message : 'Something went wrong with LeetCode.')
  }, [])

  const refreshStatus = useCallback(async () => {
    setBusy('status'); setError(null)
    try { const value = await bridge.status(); if (mounted.current) setStatus(value) }
    catch (reason) { fail(reason) } finally { if (mounted.current) setBusy(null) }
  }, [bridge, fail])
  useEffect(() => { void refreshStatus() }, [refreshStatus])

  const loadList = useCallback(async () => {
    setBusy('list'); setError(null)
    try {
      const value = await bridge.list({ search: search.trim() || undefined, difficulty: difficulty || undefined, limit: 50 })
      if (mounted.current) setList(value.problems)
    } catch (reason) { fail(reason) } finally { if (mounted.current) setBusy(null) }
  }, [bridge, search, difficulty, fail])
  useEffect(() => { if (status?.signedIn) void loadList() }, [status?.signedIn, loadList])

  async function signIn() {
    setBusy('auth'); setError(null)
    try { const value = await bridge.signIn(); if (mounted.current) setStatus(value) }
    catch (reason) { fail(reason) } finally { if (mounted.current) setBusy(null) }
  }
  async function signOut() {
    setBusy('auth')
    try { const value = await bridge.signOut(); if (mounted.current) { setStatus(value); setProblem(null); setList([]); setResult(null) } }
    catch (reason) { fail(reason) } finally { if (mounted.current) setBusy(null) }
  }

  async function openProblem(slug: string) {
    setBusy('problem'); setError(null); setResult(null)
    try {
      const value = await bridge.get(slug)
      if (!mounted.current) return
      setProblem(value)
      const snippet = value.codeSnippets.find(item => item.langSlug === leetcodeLanguageSlugs[language])
        ?? value.codeSnippets.find(item => item.langSlug === 'python3')
      if (snippet) {
        const picked = (Object.keys(leetcodeLanguageSlugs) as (keyof typeof leetcodeLanguageSlugs)[])
          .find(key => leetcodeLanguageSlugs[key] === snippet.langSlug) ?? language
        setLanguage(picked); setCode(snippet.code)
      } else setCode('')
      setInput(value.sampleTestCase || value.exampleTestcases[0] || '')
    } catch (reason) { fail(reason) } finally { if (mounted.current) setBusy(null) }
  }

  function chooseLanguage(next: keyof typeof leetcodeLanguageSlugs) {
    setLanguage(next)
    const snippet = problem?.codeSnippets.find(item => item.langSlug === leetcodeLanguageSlugs[next])
    if (snippet) setCode(snippet.code)
  }

  async function run() {
    if (!problem) return
    setBusy('run'); setError(null); setResult(null)
    try { const value = await bridge.run(problem.slug, leetcodeLanguageSlugs[language], code, input); if (mounted.current) setResult(value) }
    catch (reason) { fail(reason) } finally { if (mounted.current) setBusy(null) }
  }
  async function submit() {
    if (!problem) return
    setBusy('submit'); setError(null); setResult(null)
    try { const value = await bridge.submit(problem.slug, leetcodeLanguageSlugs[language], code); if (mounted.current) setResult(value) }
    catch (reason) { fail(reason) } finally { if (mounted.current) setBusy(null) }
  }

  async function askHelp(kind: LeetCodeHelpKind) {
    if (!problem) return
    setHelping(kind); setError(null)
    try {
      const text = await bridge.aiHelp(kind, { title: problem.title, statement: problem.contentHtml, code, language: leetcodeLanguageSlugs[language] })
      if (mounted.current) setHelp({ kind, text })
    } catch (reason) { fail(reason) } finally { if (mounted.current) setHelping(null) }
  }

  const statement = useMemo(() => problem?.contentHtml ?? '', [problem])

  return <section className="leetcode" data-testid="leetcode" aria-label="LeetCode practice">
    <header className="leetcode-head">
      <h3><Icon name="flask" size={14}/> LeetCode</h3>
      <div className="leetcode-account">
        {status?.signedIn
          ? <><span className="leetcode-user">{status.user ?? 'Signed in'}{status.premium ? ' · Premium' : ''}</span>
            <button className="button" type="button" disabled={busy === 'auth'} onClick={() => void signOut()}>Sign out</button></>
          : <button className="button primary" type="button" disabled={busy === 'auth'} data-testid="leetcode-signin" onClick={() => void signIn()}>
            {busy === 'auth' ? 'Opening…' : 'Sign in to LeetCode'}</button>}
        {onClose && <button className="icon-button" type="button" aria-label="Close LeetCode" onClick={onClose}><Icon name="x" size={13}/></button>}
      </div>
    </header>

    {error && <p className="leetcode-error" role="alert">{error}</p>}

    {!status?.signedIn && <p className="leetcode-note">Sign in with your own LeetCode account to browse problems and run or submit solutions inside Ion. A Premium account unlocks Premium problems automatically. Your session stays encrypted on this computer.</p>}

    {status?.signedIn && !problem && <div className="leetcode-browser">
      <form className="leetcode-filters" onSubmit={event => { event.preventDefault(); void loadList() }}>
        <input type="search" placeholder="Search problems…" value={search} onChange={event => setSearch(event.target.value)} aria-label="Search LeetCode problems"/>
        <select value={difficulty} onChange={event => setDifficulty(event.target.value as LeetCodeDifficulty | '')} aria-label="Difficulty">
          <option value="">All</option>{difficulties.map(level => <option key={level} value={level}>{level}</option>)}
        </select>
        <button className="button" type="submit" disabled={busy === 'list'}>{busy === 'list' ? 'Loading…' : 'Search'}</button>
      </form>
      <ul className="leetcode-list">
        {list.map(item => <li key={item.slug}>
          <button type="button" className="leetcode-item" onClick={() => void openProblem(item.slug)} disabled={item.paidOnly && !status.premium}>
            <span className="leetcode-item-title">{item.solved && <Icon name="check" size={12}/>}{item.id}. {item.title}</span>
            <span className={`leetcode-diff diff-${item.difficulty.toLowerCase()}`}>{item.difficulty}</span>
            {item.paidOnly && <span className="leetcode-paid" title="Premium only">Premium</span>}
          </button>
        </li>)}
        {!list.length && busy !== 'list' && <li className="leetcode-note">No problems — try a different search.</li>}
      </ul>
    </div>}

    {status?.signedIn && problem && <div className="leetcode-workspace">
      <div className="leetcode-toolbar">
        <button className="icon-button" type="button" aria-label="Back to problems" onClick={() => { setProblem(null); setResult(null) }}><Icon name="arrow" size={14}/></button>
        <strong>{problem.id}. {problem.title}</strong>
        <span className={`leetcode-diff diff-${problem.difficulty.toLowerCase()}`}>{problem.difficulty}</span>
      </div>
      <SafeHtml className="leetcode-statement" html={statement}/>
      {problem.hints.length > 0 && <details className="leetcode-hints"><summary>Hints ({problem.hints.length})</summary>
        <ol>{problem.hints.map((hint, index) => <li key={index}><SafeHtml html={hint}/></li>)}</ol></details>}
      <div className="leetcode-editor">
        <div className="leetcode-editor-head">
          <select value={language} onChange={event => chooseLanguage(event.target.value as keyof typeof leetcodeLanguageSlugs)} aria-label="Language">
            {(Object.keys(languageLabels) as (keyof typeof leetcodeLanguageSlugs)[]).map(key => <option key={key} value={key}>{languageLabels[key]}</option>)}
          </select>
          <div className="leetcode-actions">
            <button className="button" type="button" disabled={busy === 'run' || busy === 'submit'} onClick={() => void run()}>{busy === 'run' ? 'Running…' : 'Run'}</button>
            <button className="button primary" type="button" disabled={busy === 'run' || busy === 'submit'} onClick={() => void submit()}>{busy === 'submit' ? 'Submitting…' : 'Submit'}</button>
          </div>
        </div>
        <textarea className="leetcode-code" spellCheck={false} value={code} onChange={event => setCode(event.target.value)} aria-label="Solution code"/>
        <label className="leetcode-input">Test input<textarea spellCheck={false} value={input} onChange={event => setInput(event.target.value)} aria-label="Run input"/></label>
      </div>
      <div className="leetcode-ai">
        <span className="leetcode-ai-label">AI help</span>
        {helpKinds.map(({ kind, label }) => <button key={kind} type="button" className="button"
          disabled={helping !== null} onClick={() => void askHelp(kind)}>{helping === kind ? '…' : label}</button>)}
      </div>
      {help && <div className="leetcode-ai-response" role="status">
        <div className="leetcode-ai-head"><h5>{helpKinds.find(item => item.kind === help.kind)?.label ?? help.kind}</h5>
          <button type="button" className="icon-button" aria-label="Dismiss AI help" onClick={() => setHelp(null)}><Icon name="x" size={12}/></button></div>
        <p>{help.text}</p>
      </div>}
      {result && <LeetCodeResult result={result}/>}
    </div>}
  </section>
}

function LeetCodeResult({ result }: { result: LeetCodeRunResult }) {
  return <div className={`leetcode-result ${result.accepted ? 'ok' : 'bad'}`} role="status" data-testid="leetcode-result">
    <div className="leetcode-verdict"><strong>{result.status}</strong>
      {typeof result.totalCorrect === 'number' && typeof result.totalTestcases === 'number'
        && <span>{result.totalCorrect}/{result.totalTestcases} cases</span>}</div>
    <div className="leetcode-metrics">
      {result.runtimeMs !== undefined && <span>Runtime {result.runtimeMs} ms{result.runtimePercentile !== undefined ? ` · beats ${result.runtimePercentile.toFixed(1)}%` : ''}</span>}
      {result.memoryMb !== undefined && <span>Memory {result.memoryMb} MB{result.memoryPercentile !== undefined ? ` · beats ${result.memoryPercentile.toFixed(1)}%` : ''}</span>}
    </div>
    {result.compileError && <pre className="leetcode-trace">{result.compileError}</pre>}
    {result.runtimeError && <pre className="leetcode-trace">{result.runtimeError}</pre>}
    {result.lastInput && !result.accepted && <div className="leetcode-case"><h5>Last input</h5><pre>{result.lastInput}</pre>
      {result.codeAnswer?.length ? <><h5>Your output</h5><pre>{result.codeAnswer.join('\n')}</pre></> : null}
      {result.expectedCodeAnswer?.length ? <><h5>Expected</h5><pre>{result.expectedCodeAnswer.join('\n')}</pre></> : null}
    </div>}
    {result.stdout?.length ? <details className="leetcode-stdout"><summary>stdout</summary><pre>{result.stdout.join('\n')}</pre></details> : null}
  </div>
}

export default LeetCodePane
