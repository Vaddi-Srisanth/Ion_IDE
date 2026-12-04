# Ion IDE 0.12.0 — Visual review (before / after)

Screenshots are from the **real production builds** captured via the desktop
harness (Playwright-over-Electron). "Before" = v0.11.0 (`7ce92f5`), "After" =
0.12.0 (`ion-0.12.0-dev`). Dark theme unless noted.

## How to read this

The premium visual work in 0.12.0 is **concentrated where it changes the
product**: the entire learning experience and the new AI surfaces. The core
shell (titlebar, activity bar, explorer, editor, status bar, Welcome, Settings)
was already a mature, deliberately non-generic "precision and energy" design
system — so it was **refined and preserved, not reskinned**, specifically to
avoid the generic AI-dashboard look the brief warned against. The before/after
below is honest about that: the shell is near-identical by design; the Learn and
Chat surfaces are transformed.

## 1. Welcome — refined, Learn repositioned
- Before: [before/01-welcome.png](before/01-welcome.png) — "A little further"
  offered **Continue Learning** + **Practice Lab** (the old offline modes).
- After: [after/01-welcome.png](after/01-welcome.png) — same editorial hero,
  now offering a single **Ion Learn** destination ("Structured courses in
  Python, Java, C, SQL and DSA — concept, runnable exercise and AI tutor").

## 2. Code workspace — Material file icons + deeper palette
- Before: [before/02-workspace.png](before/02-workspace.png) — generic
  monochrome file/folder glyphs; flatter palette.
- After (dark): [after/02-workspace.png](after/02-workspace.png) — **Material
  Icon Theme** file/folder icons (language-, framework- and filename-specific,
  consistent across Explorer, tabs, breadcrumbs, Quick Open and search), plus a
  **deeper editor background** so content is the focal plane and the chrome
  (titlebar / activity bar / explorer) layers cleanly above it.
- After (light): [after/02-workspace-light.png](after/02-workspace-light.png) —
  crisp white editor, softer separators, the same Material icons.

## 3. Settings — icon-theme selector
- Before: [before/03-settings.png](before/03-settings.png)
- After: [after/03-settings.png](after/03-settings.png) — adds **Appearance →
  File icons: Material | Minimal**. Material is the default; Minimal restores the
  prior monochrome set. The preferences surface is otherwise retained.

## 4. The Learn experience — transformed (the headline change)
- **Before:** [before/04-learn.png](before/04-learn.png) — the old Learn was a
  cramped ~460px **side panel** wedged next to the editor ("Choose a language or
  topic", a **disabled** "Ask Tutor", offline topics), with the editor still
  showing "Ready to code". Learning and practice were separate, offline, and
  visually boxed in.
- **After — catalog:** [after/04-learn-catalog.png](after/04-learn-catalog.png)
  — online, signed, structured courses.
- **After — immersive three-pane workspace:**
  [after/05-learn-workspace.png](after/05-learn-workspace.png) — full-width:
  **left** the AI Tutor *embedded in the pane* (grounded in the concept, with
  Explain / Hint / Quiz actions — not a redirect), **center** a real **Monaco**
  editor with Run + per-sample grading, **right** rich concept material with
  tables, diagrams and assessments, plus a full chapter/concept navigator.

## 5. Application-wide AI Chat — new
- [after/06-chat-drawer.png](after/06-chat-drawer.png) — a streaming assistant
  over the user's own encrypted provider, available anywhere (shown here in its
  provider-setup state). Streaming Markdown + highlighted code, conversation
  history, cancellation, explicit context chips.

## Summary for evaluation
- **New / rebuilt surfaces:** Learn catalog, immersive three-pane Learn workspace,
  inline AI Tutor, Monaco exercise editor, app-wide Chat drawer.
- **Shell refinement pass:** Material Icon Theme across Explorer / tabs /
  breadcrumbs / Quick Open / search (with a Material|Minimal setting); deeper,
  more layered dark palette and a crisper light palette; refined active-tab and
  separators. Typography, spacing and the editorial Welcome are retained — the
  precision-and-energy identity is kept and sharpened, not replaced with a
  generic dashboard look.
- The changes are shown here in dark and light. Further direction (a bolder
  accent, denser chrome, etc.) can be iterated the same way — screenshot-reviewed,
  benchmark-checked — if you want to push it further.
