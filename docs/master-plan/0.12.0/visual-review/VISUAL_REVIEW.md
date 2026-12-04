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

## 2. Code workspace — preserved
- Before: [before/02-workspace.png](before/02-workspace.png)
- After: [after/02-workspace.png](after/02-workspace.png)
- Intentionally unchanged: the editor-first workspace, activity bar, run console
  and status bar were already VS-Code-competitive. Copilot remains in the status
  bar. (The only structural change here is invisible until you open Learn.)

## 3. Settings — preserved
- Before: [before/03-settings.png](before/03-settings.png)
- After: [after/03-settings.png](after/03-settings.png)
- The light theme and preferences surface are retained as-is (excellent light +
  dark were an existing strength).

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
- **Transformed surfaces** (new or rebuilt): Learn catalog, immersive three-pane
  Learn workspace, inline AI Tutor, Monaco exercise editor, app-wide Chat drawer.
- **Refined + preserved** (deliberate): Welcome, Code workspace, Settings,
  activity/status bars — the existing premium shell.
- If a bolder shell restyle (new palette, denser chrome, motion) is wanted on top
  of this, it can be done as a focused, screenshot-reviewed pass — but it would
  be a change to a design that already reads as premium, not a fix for a generic
  one. These images are provided so that call is yours to make.
