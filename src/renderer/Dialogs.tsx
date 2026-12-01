import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import type { Accent, Settings } from '../shared/contracts';
import type { ThemeData } from '../shared/themes';
import { Icon } from './icons';
import { appearanceFor } from './appearance';
import { ThemeSettings } from './themes/ThemeSettings';
import { ShortcutSettings } from './ShortcutSettings';
import { UpdateSettings } from './UpdateSettings';
import { errorMessage } from './documents';
import type { UpdateControls } from './useUpdates';
import type { ShortcutOverrides } from '../shared/shortcuts';
import { starterLanguages, type StarterLanguage } from '../shared/starter-code';
import { ProviderConfiguration } from './explanations/ProviderConfiguration';
import type { ProviderSettings } from '../shared/projects';

/** Centralized custom-AI provider config (endpoint, model, key) + a cancellable connection test. */
function AiProviderSettings() {
  const [provider, setProvider] = useState<ProviderSettings | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [test, setTest] = useState<{ state: 'idle' | 'testing' | 'ok' | 'error'; message?: string }>({ state: 'idle' });
  const request = useRef(0);
  useEffect(() => {
    let open = true;
    void window.ion.projects.provider().then(
      (value) => { if (open) setProvider(value); },
      (reason) => { if (open) setLoadError(errorMessage(reason)); },
    );
    return () => {
      open = false;
      request.current++;
      void window.ion.copilot.cancelTest().catch(() => {});
    };
  }, []);
  async function runTest() {
    const pending = ++request.current;
    setTest({ state: 'testing' });
    try {
      const result = await window.ion.copilot.testProvider();
      if (request.current === pending) setTest({ state: 'ok', message: `Connected. ${result.model} responded.` });
    } catch (reason) {
      if (request.current === pending) setTest({ state: 'error', message: errorMessage(reason) });
    }
  }
  async function cancelTest() {
    const pending = ++request.current;
    setTest({ state: 'idle', message: 'Connection test cancelled.' });
    try { await window.ion.copilot.cancelTest(); }
    catch (reason) {
      if (request.current === pending) setTest({ state: 'error', message: errorMessage(reason) });
    }
  }
  if (loadError) return <p className="setting-hint" role="alert">{loadError}</p>;
  if (!provider) return <p className="setting-hint" role="status">Loading provider…</p>;
  return <div className="ai-provider-config">
    <ProviderConfiguration provider={provider}
      onConfigure={async (update) => {
        const pending = ++request.current;
        setTest({ state: 'idle' });
        const next = await window.ion.projects.configure(update);
        if (request.current === pending) setProvider(next);
        return next;
      }}
      onChange={setProvider}/>
    <div className="ai-test">
      {test.state === 'testing'
        ? <button className="button" type="button" onClick={() => void cancelTest()}>Cancel test</button>
        : <button className="button" type="button" disabled={!provider.hasKey || !provider.model} onClick={() => void runTest()} data-testid="ai-test">Test connection</button>}
      {test.message && <span className={`ai-test-msg ${test.state}`} role="status">{test.message}</span>}
    </div>
  </div>;
}

export function Modal({ title, className = '', children, onClose, busy = false, style }: {
  title: string; className?: string; children: ReactNode; onClose(): void; busy?: boolean; style?: CSSProperties;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog className={`modal ${className}`} ref={ref} aria-label={title} style={style}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className="modal-content">
        <header className="modal-header">
          <h2>{title}</h2>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}><Icon name="x" size={16}/></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

const accents: Accent[] = ['cyan', 'violet', 'lime', 'amber'];

export function PreferencesDialog({ settings, activeTheme, onThemeChange, onThemePreview, onThemeFavorite, startBrowsing, onLanguageSupport, onChange, onUpdateLaunchChange,
  preferencesReady, updates, onInstallUpdate, onShortcutChange, onExportProfile, onBackup, onReplayIntro, onLearningContent, onClose }: {
  settings: Settings;
  activeTheme: ThemeData | null;
  onThemeChange(id: string, loaded?: ThemeData): Promise<void>;
  onThemePreview(theme: ThemeData | null): void;
  onThemeFavorite(id: string): Promise<void>;
  startBrowsing?: boolean;
  onLanguageSupport(): void;
  onChange(patch: Partial<Settings>): void;
  onUpdateLaunchChange(enabled: boolean): Promise<void>;
  preferencesReady: boolean;
  updates: UpdateControls;
  onInstallUpdate(): void;
  onShortcutChange(overrides: ShortcutOverrides): Promise<void>;
  onExportProfile(): Promise<string | null>;
  onBackup(mode: 'backup' | 'restore'): void;
  onReplayIntro(): void;
  onLearningContent(): void;
  onClose(): void;
}) {
  // The preview changes the workbench while the picker controls keep a stable
  // palette. Applying a preview updates both.
  const settingsStyle = useMemo(() => {
    const appearance = appearanceFor(activeTheme, settings.accent);
    return { ...appearance.style, colorScheme: appearance.kind };
  }, [activeTheme, settings.accent]);
  const themeSupportsAccent = ['dark', 'light', 'system'].includes(settings.theme);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportStatus, setExportStatus] = useState<{ message: string; error?: boolean } | null>(null);
  const [trustBusy, setTrustBusy] = useState(false);
  const [trustStatus, setTrustStatus] = useState('');
  const forgetTrust = async () => {
    setTrustBusy(true);
    setTrustStatus('');
    try {
      await window.ion.clearRunTrust();
      setTrustStatus('Remembered Run approvals cleared. Ion will ask again next time.');
    } catch (reason) { setTrustStatus(errorMessage(reason)); }
    finally { setTrustBusy(false); }
  };
  const exportProfile = async () => {
    setExportBusy(true);
    setExportStatus(null);
    try {
      const path = await onExportProfile();
      if (path) setExportStatus({ message: `Exported local profile to ${path}` });
    } catch (reason) {
      setExportStatus({ message: reason instanceof Error ? reason.message : String(reason), error: true });
    } finally {
      setExportBusy(false);
    }
  };
  return (
    <Modal title="Preferences" className="preferences" onClose={onClose} busy={exportBusy || trustBusy} style={settingsStyle}>
      <UpdateSettings onLaunch={settings.checkUpdatesOnLaunch} onChange={onUpdateLaunchChange} ready={preferencesReady} updates={updates}
        onInstall={onInstallUpdate}/>
      <div className="settings-group">
        <h3>Window</h3>
        <div className="setting">
          <div><label htmlFor="open-full-screen"><b>Open in full screen</b></label>
            <p id="open-full-screen-hint">Applies the next time Ion opens a window.</p>
          </div>
          <input id="open-full-screen" type="checkbox" aria-describedby="open-full-screen-hint"
            checked={settings.openFullScreen} onChange={(event) => onChange({ openFullScreen: event.target.checked })}/>
        </div>
        <div className="setting">
          <div><b>Ion introduction</b><p>Replay the first-launch sequence.</p></div>
          <button className="button" type="button" data-testid="onboarding-replay" onClick={onReplayIntro}>Replay Setup</button>
        </div>
      </div>
      <div className="settings-group appearance-settings">
        <h3>Appearance</h3>
        <ThemeSettings selection={settings.theme} activeTheme={activeTheme} onSelect={onThemeChange}
          onPreview={onThemePreview} onFavorite={onThemeFavorite} favorites={settings.themeFavorites}
          recent={settings.recentThemes} startBrowsing={startBrowsing}/>
        {themeSupportsAccent && <div className="setting">
          <div><b>Accent</b><p>Color for controls and active panes.</p></div>
          <div className="swatches" aria-label="Accent color">
            {accents.map((accent) => <button className={`swatch ${accent}`} key={accent} aria-label={accent === 'cyan' ? 'Theme default accent' : accent}
              aria-pressed={settings.accent === accent} onClick={() => onChange({ accent })}>
              {settings.accent === accent && <Icon name="check" size={13}/>}
            </button>)}
          </div>
        </div>}
      </div>

      <div className="settings-group">
        <h3>Learning</h3>
        <div className="setting"><div><b>Learning content</b><p>Built-in languages are ready in Learn. Import, export or manage saved content.</p></div>
          <button className="button" type="button" data-testid="manage-learning-content" onClick={onLearningContent}>Manage Content</button>
        </div>
      </div>
      <div className="settings-group">
        <h3>Resources</h3>
        <div className="setting">
          <div><label htmlFor="resource-profile"><b>Resource profile</b></label>
            <p>Full Mode allows the online planner and opt-in project tests on save.</p>
          </div>
          <select id="resource-profile" data-testid="resource-profile" value={settings.resourceProfile}
            onChange={(event) => onChange({ resourceProfile: event.target.value === 'full' ? 'full' : 'minimal' })}>
            <option value="minimal">Minimal Mode</option>
            <option value="full">Full Mode</option>
          </select>
        </div>
      </div>

      <div className="settings-group">
        <h3>Editor</h3>
        <div className="setting">
          <label htmlFor="font-size">Font size</label>
          <select id="font-size" value={settings.fontSize} onChange={(event) => onChange({ fontSize: Number(event.target.value) })}>
            {Array.from({ length: 23 }, (_, i) => i + 10).map((size) => <option key={size} value={size}>{size} px</option>)}
          </select>
        </div>
        <div className="setting">
          <label htmlFor="tab-size">Tab width</label>
          <select id="tab-size" value={settings.tabSize} onChange={(event) => onChange({ tabSize: Number(event.target.value) })}>
            {Array.from({ length: 8 }, (_, i) => i + 1).map((size) => <option key={size} value={size}>{size} spaces</option>)}
          </select>
        </div>
        <label className="setting">Line numbers<input type="checkbox" checked={settings.lineNumbers}
          onChange={(event) => onChange({ lineNumbers: event.target.checked })}/></label>
        <label className="setting">Word wrap<input type="checkbox" checked={settings.wordWrap}
          onChange={(event) => onChange({ wordWrap: event.target.checked })}/></label>
      </div>

      <div className="settings-group">
        <h3>Language tools</h3>
        <div className="setting">
          <span>See which tools each language supports.</span>
          <button className="button" type="button" onClick={onLanguageSupport}>Language Support…</button>
        </div>
        <label className="setting">
          <span><b>Smart C/C++</b><small>Use local clangd for definitions and references. Results are limited to the current translation unit.</small></span>
          <input type="checkbox" checked={settings.smartLanguages.includes('c') && settings.smartLanguages.includes('cpp')}
            onChange={(event) => {
              const others = settings.smartLanguages.filter((id) => id !== 'c' && id !== 'cpp');
              onChange({ smartLanguages: event.target.checked ? [...others, 'c', 'cpp'] : others });
            }}/>
        </label>
        <label className="setting">
          <span><b>Smart Java</b><small>Use a local JDK (17+) for semantic suggestions and live diagnostics in saved Java files.</small></span>
          <input type="checkbox" checked={settings.smartLanguages.includes('java')}
            onChange={(event) => onChange({ smartLanguages: event.target.checked ? [...settings.smartLanguages, 'java'] : settings.smartLanguages.filter((id) => id !== 'java') })}/>
        </label>
        <label className="setting">
          <span><b>Smart Python</b><small>Use an installed Pyright or Python LSP Server. Ion never downloads or starts it until a Python semantic action is requested.</small></span>
          <input type="checkbox" checked={settings.smartLanguages.includes('python')}
            onChange={(event) => onChange({ smartLanguages: event.target.checked ? [...settings.smartLanguages, 'python'] : settings.smartLanguages.filter((id) => id !== 'python') })}/>
        </label>
        <label className="setting">
          <span><b>Smart JS/TypeScript</b><small>Use an installed TypeScript Language Server on demand. JavaScript and TypeScript share one project service.</small></span>
          <input type="checkbox" checked={settings.smartLanguages.includes('javascript') && settings.smartLanguages.includes('typescript')}
            onChange={(event) => {
              const others = settings.smartLanguages.filter((id) => id !== 'javascript' && id !== 'typescript');
              onChange({ smartLanguages: event.target.checked ? [...others, 'javascript', 'typescript'] : others });
            }}/>
        </label>
        <label className="setting">
          <span><b>Automatic suggestions</b><small>Show language suggestions as you type. Press Ctrl+Space for manual suggestions.</small></span>
          <input type="checkbox" checked={settings.automaticSuggestions}
            onChange={(event) => onChange({ automaticSuggestions: event.target.checked })}/>
        </label>
        <div className="setting">
          <label htmlFor="copilot-provider"><span><b>AI inline completions</b><small>GitHub Copilot, or your own OpenAI-compatible key (configured under Ask Ion). Enable from the status bar or command palette.</small></span></label>
          <select id="copilot-provider" data-testid="copilot-provider" value={settings.copilotProvider}
            onChange={(event) => onChange({ copilotProvider: event.target.value === 'custom' ? 'custom' : 'github' })}>
            <option value="github">GitHub Copilot</option>
            <option value="custom">Custom (your API key)</option>
          </select>
        </div>
        {settings.copilotProvider === 'custom' && <AiProviderSettings/>}
        {settings.copilotProvider === 'custom' && <label className="setting">
          <span><b>Multi-file context</b><small>Include bounded saved excerpts from eligible open files in the same workspace folder. Off by default. Re-enable completions after changing this setting.</small></span>
          <input type="checkbox" checked={settings.aiMultiFileContext} data-testid="ai-multifile"
            onChange={(event) => onChange({ aiMultiFileContext: event.target.checked })}/>
        </label>}
      </div>

      <div className="settings-group">
        <h3>Formatting</h3>
        <div className="setting">
          <label htmlFor="java-formatter">Java formatter</label>
          <select id="java-formatter" value={settings.javaFormatter ?? 'auto'} onChange={(event) =>
            onChange({ javaFormatter: event.target.value as Settings['javaFormatter'] })}>
            <option value="auto">Automatic</option><option value="clang-format">clang-format</option>
            <option value="google-java-format">Google Java Format</option>
          </select>
        </div>
        <div className="setting">
          <label htmlFor="python-formatter">Python formatter</label>
          <select id="python-formatter" value={settings.pythonFormatter ?? 'auto'} onChange={(event) =>
            onChange({ pythonFormatter: event.target.value as Settings['pythonFormatter'] })}>
            <option value="auto">Automatic</option><option value="ruff">Ruff</option><option value="black">Black</option>
          </select>
        </div>
      </div>

      <div className="settings-group">
        <h3>Files</h3>
        <label className="setting">
          <span><b>Autosave</b><small>Save changes to files that already have a location.</small></span>
          <input type="checkbox" checked={settings.autoSave} onChange={(event) => onChange({ autoSave: event.target.checked })}/>
        </label>
        <div className="setting">
          <label htmlFor="save-delay">Autosave delay</label>
          <select id="save-delay" value={settings.autoSaveDelay} disabled={!settings.autoSave}
            onChange={(event) => onChange({ autoSaveDelay: Number(event.target.value) })}>
            {[...new Set([500, 900, 1500, 3000, 5000, settings.autoSaveDelay])].sort((a, b) => a - b)
              .map((delay) => <option key={delay} value={delay}>{delay} ms</option>)}
          </select>
        </div>
      </div>

      <div className="settings-group">
        <h3>Run Console</h3>
        <div className="setting">
          <span><b>Trusted Run folders</b><small>Folder trust is optional in the first Run confirmation. It survives edits and restarts; builds and tests keep separate approval.</small></span>
          <button className="button" type="button" disabled={trustBusy} onClick={() => void forgetTrust()}>Forget Trusted Run Folders</button>
        </div>
        {trustStatus && <p role="status">{trustStatus}</p>}
        <label className="setting">
          <span><b>Save before Run</b><small>Run the latest editor contents. Turn off to use the saved file.</small></span>
          <input type="checkbox" checked={settings.saveBeforeRun} onChange={(event) => onChange({ saveBeforeRun: event.target.checked })}/>
        </label>
        <label className="setting">
          <span><b>Keep previous run output</b><small>Show the previous run alongside the current run.</small></span>
          <input type="checkbox" checked={settings.keepRunOutput} onChange={(event) => onChange({ keepRunOutput: event.target.checked })}/>
        </label>
        <label className="setting">
          <span><b>Learning Lens</b><small>Connect C diagnostics to offline explanations and track retries in Learn.</small></span>
          <input type="checkbox" checked={settings.learningLens} onChange={(event) => onChange({ learningLens: event.target.checked })}/>
        </label>
      </div>
      <ShortcutSettings overrides={settings.shortcuts} platform={window.ion.platform} onSave={onShortcutChange}/>
      <div className="settings-group">
        <h3>Local Data</h3>
        <div className="setting"><div><b>Protect and restore your work</b><p>Back up notes, practice, roadmaps, custom content and unsaved drafts. Review every restore before replacing data.</p></div></div>
        <div className="setting"><button className="button" data-testid="backup-data" onClick={() => onBackup('backup')}>Back Up My Ion Data</button>
          <button className="button" data-testid="restore-data" onClick={() => onBackup('restore')}>Restore From Backup</button></div>
        <div className="setting">
          <div>
            <b>Portable profile</b>
            <p>Copy settings, custom themes, learning history, and project metadata to a folder.</p>
            <p>Keep the copy private. It can contain local paths and test output. Provider credentials and source files stay out of the export.</p>
          </div>
          <button className="button" data-testid="export-local-profile" disabled={exportBusy}
            onClick={() => void exportProfile()}>{exportBusy ? 'Exporting…' : 'Export Local Profile…'}</button>
        </div>
        {exportStatus && <p data-testid="profile-export-status" className={`profile-export-status ${exportStatus.error ? 'form-error' : ''}`}
          role={exportStatus.error ? 'alert' : 'status'}>{exportStatus.message}</p>}
      </div>
      <footer className="modal-footer"><button className="button primary" onClick={onClose} disabled={exportBusy}>Done</button></footer>
    </Modal>
  );
}

export function StarterDialog({ onChoose, onClose }: {
  onChoose(language?: StarterLanguage): void;
  onClose(): void;
}) {
  return <Modal title="New File from Starter" className="starter-picker" onClose={onClose}>
    <p className="starter-help">Choose a language to open a new file with the basic structure already in place.</p>
    <div className="starter-choices">
      {starterLanguages.map((language, index) => <button className="button" type="button" key={language.id}
        autoFocus={index === 0} data-testid={'starter-' + language.id} onClick={() => onChoose(language)}>
        <strong>{language.label}</strong><span>.{language.extension}</span>
      </button>)}
    </div>
    <footer className="modal-footer">
      <button className="button" type="button" data-testid="starter-blank" onClick={() => onChoose()}>Blank File</button>
    </footer>
  </Modal>;
}

export function EntryDialog({ title, initial, hasStarter, onSubmit, onClose }: {
  title: string; initial: string; hasStarter?(name: string): boolean;
  onSubmit(name: string, useStarter: boolean): Promise<void>; onClose(): void;
}) {
  const [name, setName] = useState(initial);
  const [withStarter, setWithStarter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const starterAvailable = hasStarter?.(name.trim()) ?? false;
  useEffect(() => field.current?.select(), []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(name.trim(), starterAvailable && withStarter);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <form className="entry-form" onSubmit={(event) => void submit(event)}>
        <label htmlFor="entry-name">Name</label>
        <input id="entry-name" data-testid="entry-name" ref={field} value={name} onChange={(event) => setName(event.target.value)}
          maxLength={200} required autoFocus disabled={busy}/>
        {starterAvailable && <label className="entry-starter-option">
          <input type="checkbox" data-testid="create-with-starter" checked={withStarter} disabled={busy}
            onChange={(event) => setWithStarter(event.target.checked)}/>
          Include starter code
        </label>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer className="modal-footer">
          <button className="button" type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="button primary" data-testid="entry-submit" type="submit" disabled={busy || !name.trim()}>{busy ? 'Working…' : title}</button>
        </footer>
      </form>
    </Modal>
  );
}

export function ConfirmDialog({ title, message, action, alternative, error, onConfirm, onAlternative, onClose, extra }: {
  title: string; message: string; action: string; alternative?: string; error?: string;
  onConfirm(): Promise<void> | void; onAlternative?(): Promise<void> | void; onClose(): void;
  extra?: { label: string; action(): Promise<void> | void };
}) {
  const [busy, setBusy] = useState(false);
  const activate = async (callback: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await callback();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <p className="confirm-message">{message}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="modal-footer">
        <button className="button" onClick={onClose} autoFocus disabled={busy}>Cancel</button>
        {alternative && onAlternative && <button className="button danger" onClick={() => void activate(onAlternative)}
          disabled={busy}>{alternative}</button>}
        {extra && <button className="button" onClick={() => void activate(extra.action)}
          disabled={busy}>{extra.label}</button>}
        <button className="button primary" onClick={() => void activate(onConfirm)} disabled={busy}>{action}</button>
      </footer>
    </Modal>
  );
}
