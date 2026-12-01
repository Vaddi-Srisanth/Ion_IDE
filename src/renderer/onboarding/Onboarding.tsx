import { useLayoutEffect, useRef } from 'react';
import type { WorkspaceMode } from '../../shared/contracts';
import { Icon, type IconName } from '../icons';
import './onboarding.css';

const routes: { id: WorkspaceMode; title: string; detail: string; icon: IconName }[] = [
  { id: 'free', title: 'Code', detail: 'An open editor for whatever you’re building.', icon: 'code' },
  { id: 'projects', title: 'Project Lens', detail: 'See what your project is about at a glance.', icon: 'map' },
  { id: 'learn', title: 'Learn a Language', detail: 'Explore lessons and exercises offline.', icon: 'book' },
  { id: 'practice', title: 'Practice Coding', detail: 'Solve local challenges and revisit saved attempts.', icon: 'flask' },
];

interface OnboardingProps {
  replay: boolean;
  error?: string;
  onClose(): void;
  onStart(): void;
  onOpenFolder(): void;
  onWorkspace(mode: WorkspaceMode): void;
}

export function Onboarding({ replay, error, onClose, onStart, onOpenFolder, onWorkspace }: OnboardingProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useLayoutEffect(() => { firstAction.current?.focus(); }, []);

  return <dialog ref={dialog} className="ion-onboarding"
    aria-label="Get started with Ion IDE" data-testid="onboarding"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="onboarding-setup">
      <div className="onboarding-banner">
        <div className="onboarding-index"><span className="signal"/> ION IDE <span>///</span> {replay ? 'INTRO' : 'FIRST LAUNCH'}</div>
        <div className="onboarding-mark"><Icon name="logo" size={54}/></div>
        <h1>Write code.<br/>Understand errors.<br/><em>Learn offline.</em></h1>
        {!replay && <p>Choose a starter, make it yours, then press Run. Ion checks for the local compiler or runtime when you run it.</p>}
        <div className="onboarding-actions">
          {replay
            ? <button ref={firstAction} className="button primary" type="button" onClick={onClose}>Back to Ion</button>
            : <>
              <button ref={firstAction} className="button primary" type="button" data-testid="onboarding-start" onClick={onStart}>
                Get Started <Icon name="arrow" size={15}/>
              </button>
              <button className="button" type="button" data-testid="onboarding-open-folder" onClick={onOpenFolder}>
                <Icon name="open" size={16}/> Open Existing Folder
              </button>
              <button className="button onboarding-skip" type="button" data-testid="onboarding-skip-setup" onClick={onClose}>Skip Setup</button>
            </>}
        </div>
        {error && <p className="onboarding-error" role="alert">{error}</p>}
      </div>
      {!replay && <section className="onboarding-routes" aria-label="Choose a workspace">
        <div className="onboarding-index">CHOOSE A WORKSPACE</div>
        {routes.map((route) => <button key={route.id} type="button" data-testid={`onboarding-${route.id}`}
          onClick={() => onWorkspace(route.id)}>
          <span className="onboarding-route-icon"><Icon name={route.icon} size={18}/></span>
          <span><strong>{route.title}</strong><small>{route.detail}</small></span>
          <Icon name="arrow" size={14}/>
        </button>)}
      </section>}
    </div>
  </dialog>;
}
