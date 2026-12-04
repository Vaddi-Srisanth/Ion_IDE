import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  LearnBlock, LearnCatalog, LearnConcept, LearnCourse, LearnExercise, LearnExerciseResult, LearnProgress, LearnSample,
} from '../../shared/learn';
import { emptyLearnProgress } from '../../shared/learn';
import type { Settings } from '../../shared/contracts';
import type { ThemeData } from '../../shared/themes';
import MarkdownPreview from '../markdown/MarkdownPreview';
import LearnCodeEditor from './LearnCodeEditor';
import { Icon } from '../icons';
import './learn.css';

type Bridge = typeof window.ion.learn;

interface Located { course: LearnCourse; chapterId: string; concept: LearnConcept }

function findConcept(course: LearnCourse, conceptId: string): Located | undefined {
  for (const chapter of course.chapters) {
    const concept = chapter.concepts.find((c) => c.id === conceptId);
    if (concept) return { course, chapterId: chapter.id, concept };
  }
  return undefined;
}

export function LearnWorkspace({ bridge, onClose, onAskTutor, settings, activeTheme, accentColor }: {
  bridge: Bridge;
  onClose(): void;
  onAskTutor?(context: { kind: 'concept'; label: string; text: string }): void;
  settings: Settings;
  activeTheme: ThemeData | null;
  accentColor?: string;
}) {
  const [catalog, setCatalog] = useState<LearnCatalog | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'offline'>('loading');
  const [course, setCourse] = useState<LearnCourse | null>(null);
  const [conceptId, setConceptId] = useState<string | null>(null);
  const [progress, setProgress] = useState<LearnProgress>(emptyLearnProgress);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightWidth, setRightWidth] = useState(440);
  const [leftWidth, setLeftWidth] = useState(300);

  useEffect(() => {
    let live = true;
    void bridge.catalog().then((value) => { if (live) { setCatalog(value); setStatus('ready'); } },
      () => { if (live) setStatus('offline'); });
    void bridge.getProgress().then((value) => { if (live) setProgress(value); });
    return () => { live = false; };
  }, [bridge]);

  const openCourse = useCallback(async (id: string) => {
    setCourse(null); setConceptId(null);
    try {
      const loaded = await bridge.course(id);
      setCourse(loaded);
      setConceptId(loaded.chapters[0]?.concepts[0]?.id ?? null);
    } catch { setStatus('offline'); }
  }, [bridge]);

  const located = course && conceptId ? findConcept(course, conceptId) : undefined;

  if (status === 'loading') return <section className="learn-root" data-testid="learn"><p className="learn-note" role="status">Loading Ion Learn…</p></section>;
  if (status === 'offline' && !catalog) {
    return <section className="learn-root" data-testid="learn">
      <div className="learn-empty"><Icon name="book" size={28}/><h2>Connect to load courses</h2>
        <p>Ion Learn fetches the latest lessons online. Reconnect and reopen Learn to continue.</p>
        <button className="button" type="button" onClick={() => { setStatus('loading'); void bridge.catalog().then((v) => { setCatalog(v); setStatus('ready'); }, () => setStatus('offline')); }}>Retry</button>
      </div>
    </section>;
  }

  if (!course) {
    const courses = [...(catalog?.courses ?? [])].sort((a, b) => a.order - b.order);
    return <section className="learn-root" data-testid="learn">
      <header className="learn-topbar"><h1>Ion Learn</h1><button className="icon-button" type="button" aria-label="Close Learn" onClick={onClose}><Icon name="down" size={15}/></button></header>
      <div className="learn-catalog" role="list">
        {courses.map((c) => (
          <button className="learn-course-card" type="button" role="listitem" key={c.id} data-testid={`learn-course-${c.id}`} onClick={() => void openCourse(c.id)}>
            <span className="learn-course-title">{c.title}</span>
            <span className="learn-course-summary">{c.summary}</span>
          </button>
        ))}
      </div>
    </section>;
  }

  const bookmarked = conceptId ? progress.bookmarks.includes(conceptId) : false;
  const completed = conceptId ? progress.concepts[conceptId]?.completedAt != null : false;

  return <section className="learn-root learn-workspace" data-testid="learn">
    <header className="learn-topbar">
      <button className="learn-back" type="button" onClick={() => { setCourse(null); setConceptId(null); }}><Icon name="arrow" size={13}/> Courses</button>
      <h1>{course.title}</h1>
      <nav className="learn-concept-nav" aria-label="Concepts">
        {course.chapters.map((chapter) => (
          <div className="learn-chapter" key={chapter.id}>
            <span className="learn-chapter-title">{chapter.title}</span>
            {chapter.concepts.map((concept) => (
              <button type="button" key={concept.id} className={'learn-concept-link' + (concept.id === conceptId ? ' active' : '')}
                aria-current={concept.id === conceptId || undefined}
                onClick={() => setConceptId(concept.id)} data-testid={`learn-concept-${concept.id}`}>
                {progress.concepts[concept.id]?.completedAt != null && <Icon name="check" size={12}/>}
                {concept.title}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <button className="icon-button" type="button" aria-label="Close Learn" onClick={onClose}><Icon name="down" size={15}/></button>
    </header>

    {located && <div className="learn-panes">
      <aside className="learn-pane learn-tutor" style={{ width: leftOpen ? leftWidth : 0 }} aria-hidden={!leftOpen} data-collapsed={!leftOpen}>
        <div className="learn-pane-head"><h2>Tutor</h2></div>
        <div className="learn-pane-body">
          <p className="learn-tutor-intro">Ask Ion's AI Tutor about <strong>{located.concept.title}</strong> — explanations, hints, and reasoning about your own code.</p>
          {onAskTutor && <button className="button primary" type="button" onClick={() => onAskTutor({
            kind: 'concept', label: located.concept.title,
            text: ('Concept: ' + located.concept.title + '\n\n' + located.concept.blocks.filter((b) => b.kind === 'prose').map((b) => (b as { markdown: string }).markdown).join('\n\n')).slice(0, 4000),
          })}>Ask the Tutor about this concept</button>}
          <div className="learn-progress-controls">
            <button className="button" type="button" aria-pressed={completed}
              onClick={() => void bridge.recordConcept(located.concept.id, !completed).then(setProgress)}>
              {completed ? 'Completed ✓' : 'Mark concept complete'}
            </button>
            <button className="button subtle" type="button" aria-pressed={bookmarked}
              onClick={() => void bridge.toggleBookmark(located.concept.id).then(setProgress)}>
              {bookmarked ? 'Bookmarked ★' : 'Bookmark'}
            </button>
          </div>
        </div>
      </aside>
      <button className="learn-collapse" type="button" aria-label={leftOpen ? 'Collapse Tutor' : 'Expand Tutor'} aria-expanded={leftOpen} onClick={() => setLeftOpen((v) => !v)}><Icon name={leftOpen ? 'arrow' : 'arrow'} size={12}/></button>
      <Splitter onResize={(dx) => setLeftWidth((w) => Math.max(0, Math.min(520, w + dx)))} hidden={!leftOpen}/>

      <main className="learn-pane learn-center">
        <div className="learn-pane-head"><h2>Practice</h2></div>
        <div className="learn-pane-body">
          {located.concept.exercises.length === 0
            ? <p className="learn-note">This concept is reading-only. Use the concept check on the right to test your understanding.</p>
            : located.concept.exercises.map((exercise) => (
              <ExercisePanel key={exercise.id} exercise={exercise} bridge={bridge}
                settings={settings} activeTheme={activeTheme} accentColor={accentColor}
                onOutcome={(passed) => void bridge.recordExercise(exercise.id, passed ? 'passed' : 'attempted').then(setProgress)}/>
            ))}
        </div>
      </main>

      <Splitter onResize={(dx) => setRightWidth((w) => Math.max(260, Math.min(720, w - dx)))}/>
      <aside className="learn-pane learn-concept" style={{ width: rightWidth }}>
        <div className="learn-pane-head"><h2>{located.concept.title}</h2></div>
        <div className="learn-pane-body">
          {located.concept.prerequisites.length > 0 && <p className="learn-prereq">Builds on: {located.concept.prerequisites.join(', ')}</p>}
          {located.concept.blocks.map((block, index) => <BlockView key={index} block={block} bridge={bridge}/>)}
          {located.concept.assessment && <Assessment assessment={located.concept.assessment}
            onScore={(score, total) => void bridge.recordAssessment(located.concept.assessment!.id, score, total).then(setProgress)}/>}
        </div>
      </aside>
    </div>}
  </section>;
}

function Splitter({ onResize, hidden }: { onResize(dx: number): void; hidden?: boolean }) {
  const start = useRef(0);
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    start.current = event.clientX;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const dx = event.clientX - start.current; start.current = event.clientX; onResize(dx);
  };
  if (hidden) return null;
  return <div className="learn-splitter" role="separator" aria-orientation="vertical" onPointerDown={onPointerDown} onPointerMove={onPointerMove}/>;
}

function BlockView({ block, bridge }: { block: LearnBlock; bridge: Bridge }) {
  if (block.kind === 'prose') return <div className="learn-prose"><MarkdownPreview source={block.markdown} path={null} onOpenEntry={() => {}}/></div>;
  if (block.kind === 'example') return <figure className="learn-example">
    <pre className="learn-code" data-language={block.language}><code>{block.code}</code></pre>
    {block.explanation && <figcaption>{block.explanation}</figcaption>}
  </figure>;
  return <LearnImage asset={block.asset} alt={block.alt} bridge={bridge}/>;
}

function LearnImage({ asset, alt, bridge }: { asset: string; alt: string; bridge: Bridge }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null, live = true;
    void bridge.asset(asset).then(({ bytes, mediaType }) => {
      if (!live) return;
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mediaType }));
      setSrc(url);
    }, () => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [asset, bridge]);
  return src ? <img className="learn-diagram" src={src} alt={alt}/> : <div className="learn-diagram-pending" aria-label={alt}/>;
}

function ExercisePanel({ exercise, bridge, onOutcome, settings, activeTheme, accentColor }: {
  exercise: LearnExercise; bridge: Bridge; onOutcome(passed: boolean): void;
  settings: Settings; activeTheme: ThemeData | null; accentColor?: string;
}) {
  const [code, setCode] = useState(exercise.starter);
  const [result, setResult] = useState<LearnExerciseResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runningRef = useRef(false);
  const codeRef = useRef(code);
  codeRef.current = code;

  const run = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true); setError(null);
    try {
      const outcome = await bridge.runExercise(exercise.id, exercise.language, codeRef.current, exercise.samples as LearnSample[]);
      setResult(outcome); onOutcome(outcome.passed);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not run the exercise.'); }
    finally { runningRef.current = false; setRunning(false); }
  }, [bridge, exercise, onOutcome]);

  return <article className="learn-exercise">
    <h3>{exercise.title}</h3>
    <p className="learn-exercise-prompt">{exercise.prompt}</p>
    <LearnCodeEditor value={code} language={exercise.language} label={`Solution for ${exercise.title}`}
      settings={settings} activeTheme={activeTheme} accentColor={accentColor}
      onChange={setCode} onRun={() => void run()}/>
    <div className="learn-exercise-actions">
      <button className="button primary" type="button" disabled={running} onClick={() => void run()}>{running ? 'Running…' : 'Run ⌘↵'}</button>
      <button className="button subtle" type="button" disabled={running} onClick={() => { setCode(exercise.starter); setResult(null); setError(null); }}>Reset</button>
      {result && <span className={'learn-verdict ' + (result.passed ? 'pass' : 'fail')}>{result.passed ? 'All samples passed ✓' : 'Some samples failed'}</span>}
    </div>
    {error && <p className="learn-error" role="alert">{error}</p>}
    {result && <ul className="learn-cases">
      {result.cases.map((c) => (
        <li key={c.id} className={'learn-case ' + c.status}>
          <span className="learn-case-label">{c.status === 'passed' ? '✓' : c.status === 'failed' ? '✗' : '!'} {c.label}</span>
          {c.status === 'failed' && <span className="learn-case-detail">{c.expected !== undefined ? `expected ${JSON.stringify(c.expected)}, got ${JSON.stringify(c.actual ?? '')}` : 'output did not match'}</span>}
          {c.status === 'error' && c.message && <span className="learn-case-detail">{c.message}</span>}
        </li>
      ))}
    </ul>}
  </article>;
}

function Assessment({ assessment, onScore }: { assessment: NonNullable<LearnConcept['assessment']>; onScore(score: number, total: number): void }) {
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [checked, setChecked] = useState(false);
  const score = useMemo(() => assessment.questions.reduce((n, q) => n + (chosen[q.id] === q.answer ? 1 : 0), 0), [assessment, chosen]);
  return <section className="learn-assessment">
    <h3>Concept check</h3>
    {assessment.questions.map((q) => (
      <fieldset className="learn-question" key={q.id} disabled={checked}>
        <legend>{q.prompt}</legend>
        {q.choices.map((choice, index) => (
          <label key={index} className={checked ? (index === q.answer ? 'correct' : chosen[q.id] === index ? 'wrong' : '') : ''}>
            <input type="radio" name={q.id} checked={chosen[q.id] === index} onChange={() => setChosen((c) => ({ ...c, [q.id]: index }))}/>
            {choice}
          </label>
        ))}
        {checked && q.explanation && <p className="learn-explain">{q.explanation}</p>}
      </fieldset>
    ))}
    {checked
      ? <p className="learn-score">You scored {score} / {assessment.questions.length}.</p>
      : <button className="button primary" type="button" disabled={Object.keys(chosen).length < assessment.questions.length}
          onClick={() => { setChecked(true); onScore(score, assessment.questions.length); }}>Check answers</button>}
  </section>;
}
