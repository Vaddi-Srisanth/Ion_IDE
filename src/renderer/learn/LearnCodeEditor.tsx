import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { editor } from 'monaco-editor/editor/editor.api.js';
import type { RunLanguage } from '../../shared/run-console';
import type { Settings } from '../../shared/contracts';
import type { ThemeData } from '../../shared/themes';
import { loadEditor } from '../load-editor';

interface Props {
  value: string;
  language: RunLanguage;
  label: string;
  settings: Settings;
  activeTheme: ThemeData | null;
  accentColor?: string;
  onChange(value: string): void;
  onRun(): void;
}

interface ActiveEditor {
  widget: editor.IStandaloneCodeEditor;
  model: editor.ITextModel;
  theme(theme: ThemeData | null, accent?: string): void;
}

const MONACO_LANGUAGE: Record<RunLanguage, string> = {
  c: 'c', cpp: 'cpp', java: 'java', python: 'python', javascript: 'javascript',
};

function updateSettings({ widget, model }: ActiveEditor, settings: Settings) {
  widget.updateOptions({ fontSize: settings.fontSize, wordWrap: settings.wordWrap ? 'on' : 'off',
    lineNumbers: settings.lineNumbers ? 'on' : 'off' });
  model.updateOptions({ tabSize: settings.tabSize, insertSpaces: true });
}

export default function LearnCodeEditor(props: Props) {
  const { value, language, label, settings, activeTheme, accentColor } = props;
  const host = useRef<HTMLDivElement>(null);
  const active = useRef<ActiveEditor>(null);
  const latest = useRef(props);
  const updating = useRef(false);
  const [state, setState] = useState<'loading' | 'ready' | 'fallback'>('loading');
  latest.current = props;

  useEffect(() => {
    let current = true;
    let dispose: (() => void) | undefined;
    setState('loading');
    void Promise.all([loadEditor(), import('monaco-editor/editor/editor.api.js'), import('../themes/editor-theme')])
      .then(([, api, { applyEditorTheme }]) => {
        if (!current || !host.current) return;
        const model = api.editor.createModel(latest.current.value, MONACO_LANGUAGE[language]);
        let widget: editor.IStandaloneCodeEditor;
        try {
          widget = api.editor.create(host.current, {
            model, automaticLayout: true, ariaLabel: latest.current.label,
            fontFamily: 'SFMono-Regular, Menlo, Consolas, monospace',
            minimap: { enabled: false }, disableLayerHinting: true,
            overviewRulerLanes: 0, lineDecorationsWidth: 8, lineNumbersMinChars: 2,
            padding: { top: 10, bottom: 10 }, scrollBeyondLastLine: false,
            scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9 },
            quickSuggestions: false, suggestOnTriggerCharacters: false,
            wordBasedSuggestions: 'off', inlineSuggest: { enabled: false },
            renderValidationDecorations: 'off', stickyScroll: { enabled: false }, links: false,
          });
        } catch (error) {
          model.dispose();
          throw error;
        }
        const listener = widget.onDidChangeModelContent(() => {
          if (!updating.current) latest.current.onChange(model.getValue());
        });
        dispose = () => { listener.dispose(); widget.dispose(); model.dispose(); };
        const live: ActiveEditor = { widget, model, theme(theme, accent) {
          if (theme) applyEditorTheme(theme, accent);
          else api.editor.setTheme('vs-dark');
        } };
        active.current = live;
        updateSettings(live, latest.current.settings);
        live.theme(latest.current.activeTheme, latest.current.accentColor);
        widget.addCommand(api.KeyMod.CtrlCmd | api.KeyCode.Enter, () => latest.current.onRun());
        setState('ready');
      }).catch(() => {
        if (!current) return;
        dispose?.();
        dispose = undefined;
        active.current = null;
        setState('fallback');
      });
    return () => { current = false; active.current = null; dispose?.(); };
  }, [language]);

  useLayoutEffect(() => {
    const live = active.current;
    if (!live || live.model.getValue() === value) return;
    const position = live.widget.getPosition();
    updating.current = true;
    try {
      live.model.setValue(value);
      if (position) live.widget.setPosition(live.model.validatePosition(position));
    } finally { updating.current = false; }
  }, [value]);

  useLayoutEffect(() => { if (active.current) updateSettings(active.current, settings); }, [settings]);
  useLayoutEffect(() => { active.current?.theme(activeTheme, accentColor); }, [activeTheme, accentColor]);

  return <div className="learn-code-editor" data-testid="learn-code-editor">
    {state === 'loading' && <p className="learn-edit-loading" role="status">Opening editor…</p>}
    {state === 'fallback' && <textarea className="learn-editor" spellCheck={false} aria-label={label} value={value}
      onChange={(event) => props.onChange(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); props.onRun(); } }}/>}
    <div className="learn-monaco" ref={host} data-hidden={state !== 'ready'}/>
  </div>;
}
