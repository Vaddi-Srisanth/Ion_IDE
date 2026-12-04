# Ion IDE 0.12.0 — Architecture

## 1. Goals and non-goals

**Goals**
- Remove the legacy offline Learn/Practice system completely (no fallback/compat mode).
- Rebuild **Ion Learn** as an online, independently-updatable learning product.
- Add an **app-wide AI Chat** system with streaming, history, and code context.
- Overhaul the application shell visually; keep Ion lightweight and offline-first for plain coding.

**Non-goals (0.12.0)**
- No autonomous agent with terminal/file-write access (only the *foundation* for future agentic AI).
- No mandatory account, paid hosting, or subscription.
- No regression of verified 0.11.0 behavior (editor, SCM, Test Explorer, notebooks, Project Lens, Copilot completions, updater, security fixes).

## 2. Current state (0.11.0) — what exists

| Area | Modules | 0.12.0 disposition |
| --- | --- | --- |
| Offline learning | `src/main/learning/*` (index, catalog-store, pack-format, retry, diagnostics, `catalog/*.json`, `packs/*.json`), `src/renderer/learning/*`, `src/shared/learning*.ts`, ~25 `learning-*` IPC handlers, esbuild `learning-packs`/`learning-catalog` entries | **Remove** |
| Offline practice | `src/main/practice/*`, `src/renderer/practice/*` (incl. `*Walkthrough.tsx`), `src/shared/practice.ts`, `practice-*` IPC | **Remove the offline catalog/judge-wiring and bespoke UI**; keep the underlying execution/test-evaluation engine |
| Code execution / compile / tests | `src/main/run-console/*`, the practice judge (sample run + verdict), Monaco editor host | **Reuse** (Ion Learn exercises drive these) |
| AI explain (streaming) | `src/main/explanations/{context,session,stream}.ts`, `src/renderer/explanations/{ExplanationDialog,ProviderConfiguration,editor-context}.tsx` | **Reuse + extend** into AI Chat |
| Provider security | `src/main/provider-vault.ts`, `src/main/projects/provider.ts` (`ProviderVault`, `safeStorage`) | **Reuse** |
| Copilot | `src/main/copilot/{service,client,custom,boundary,runtime}.ts` (official LSP completions + OpenAI-compatible custom completions) | **Preserve**; Chat reuses the custom-provider path |
| Panels / lazy-load | `src/renderer/App.tsx` `loadPanel()` dynamic import, `WorkspaceMode`/`OptionalPanel` | **Reuse pattern**; retire `learn`/`practice` modes, add new Learn workspace + Chat surface |

## 3. Target module map (0.12.0)

```
src/shared/
  learn.ts            # NEW content model: Course, Chapter, Concept, Exercise, Assessment, Prereq
  learn-progress.ts   # NEW local progress model (completion, bookmarks, revision history)
  chat.ts             # NEW chat protocol: messages, roles, context refs, stream chunks
src/main/
  learn/
    content-client.ts  # fetch + cache signed content manifests/assets over HTTPS
    content-cache.ts   # on-disk cache (userData), ETag/version aware, integrity-checked
    content-verify.ts  # manifest signature + per-asset SHA-256 validation
    progress-store.ts  # local progress/bookmarks/history (reuses the safe JSON-store pattern)
    exercise-run.ts    # adapter: Learn exercise -> existing run/compile/test-eval engine
  chat/
    session.ts         # conversation state, turn orchestration, cancellation
    stream.ts          # (reuse explanations/stream.ts) provider streaming
    context.ts         # selected code / errors / current concept -> bounded, redacted context
    provider.ts        # route to custom OpenAI-compatible provider (ProviderVault)
  (removed) learning/, practice catalog+judge-wiring
src/renderer/
  learn/
    LearnWorkspace.tsx # three-pane shell (resizable/collapsible)
    TutorPane.tsx      # left: contextual AI Tutor (Chat bound to current concept/exercise)
    LessonPane.tsx     # right: concepts, explanations, diagrams, interactive examples
    ExercisePane.tsx   # center: Monaco + run output + test cases (reuses editor + judge UI primitives)
    catalog/           # course/chapter browser
  chat/
    ChatPanel.tsx      # app-wide dockable chat (sidebar or bottom dock)
    ChatMessage.tsx, ChatComposer.tsx, ContextChips.tsx
  shell/               # NEW visual system (see §7)
```

## 4. Online learning content delivery

**Source of truth:** a content host under the user's GitHub (branch or separate repo — open decision #1). Content is **data, not code**, and updates **without an app release**.

**Delivery pipeline**
1. App requests a top-level **catalog manifest** (`catalog.json`) over HTTPS from the pinned content base URL (GitHub Raw or a Release asset).
2. Manifest lists courses → chapters → concepts/exercises/assessments, each with a content URL, `bytes`, and `sha256`, plus a `schemaVersion` and a `signature` field.
3. `content-verify.ts` validates: (a) manifest **signature** against a public key shipped in the app; (b) each fetched asset's **SHA-256 + size** against the manifest before use. Mismatch → reject, keep last-good cache.
4. `content-cache.ts` stores validated assets under `userData/learn-cache/`, keyed by version/ETag; serves offline from cache; refreshes in the background when online.
5. All requests: `redirect: 'error'`, bounded response sizes, timeouts, host allowlist (content base + GitHub asset hosts) — mirroring the hardened `updates.ts`/`copilot` fetch rules.

**Licensing:** content repo carries its own explicit license; manifest records per-asset license/attribution; app surfaces attribution in the lesson UI. No scraping of third-party copyrighted material — content is authored/curated.

**Offline:** if there is no connection and no cache, the Learn workspace shows a clear "connect to load the latest courses" state. There is **no** bundled lesson fallback (per requirement #1).

## 5. AI Chat architecture

- **Surface:** app-wide. A dockable `ChatPanel` reachable from the activity bar and command palette in any workspace (not gated to Learn). In Learn, the same engine powers the left **Tutor** pane, pre-seeded with the current concept/exercise context.
- **Providers:** custom **OpenAI-compatible** providers via the existing `ProviderVault` (encrypted `safeStorage`). GitHub Copilot **completions** remain as in 0.11.0. Copilot **Chat** only if an officially supported interface exists (open decision #2) — otherwise Chat is custom-provider only, clearly labeled.
- **Streaming:** reuse `explanations/stream.ts`; render incremental chunks; cancellable mid-stream (reuse the 0.11.0 completion-cancellation discipline).
- **Context:** `chat/context.ts` builds bounded, **redacted** context from: current selection, open file, diagnostics/errors, and (in Learn) the active concept. Secret-looking files/lines excluded (reuse `copilot/custom.ts` redaction rules). Context is **opt-in and shown to the user** before send (reuse the explanations consent/preview pattern).
- **Capabilities:** Q&A, explain selection, explain error/stack, progressive hints (lesson-aware), quizzes, and code review (read-only suggestions rendered as a diff the user applies manually — no auto-apply, no execution).
- **Agentic foundation, bounded:** a typed "tool request" seam is defined in `chat.ts` but **no tool grants autonomous terminal or file-write access in 0.12.0**. Any future tool must pass through explicit, per-action user approval (same posture as AI Edit today).
- **History:** per-workspace conversation history stored locally (`userData/chat/`), capped and prunable; never uploaded except as the user's own messages to their configured provider.

## 6. Panel model and lazy-loading (performance)

- `loadPanel()` keeps dynamic `import()`; add `learn` (new `LearnWorkspace`) and a lazily-imported `ChatPanel`. Retire `learn` (old) and `practice` modes.
- **Nothing learning/AI loads at startup or during plain coding.** The content client, chat engine, Monaco-for-learning, and their CSS are imported only when the user opens Learn or Chat. No new always-on timers, watchers, or background fetches; content refresh is triggered on Learn open, not on a schedule.
- No heavy new runtime dependencies: markdown via existing `marked` + `dompurify`; diagrams as pre-rendered SVG/images in content (open decision #3); no new editor or UI framework.

## 7. Visual system (shell overhaul)

- Extend the existing theme engine (`src/main/themes/`, `appearance.ts`, `styles.css`) into a cohesive **design-token** layer (color roles, spacing scale, radius, elevation, motion durations) — not a new framework.
- Surfaces refreshed: title bar, activity bar, sidebar, editor tabs, status bar, command palette, settings, welcome, the AI Chat surface, and the Learn workspace.
- Constraints (requirement #5): distinctive/premium/bold/modern/consistent; **avoid** generic AI-dashboard look, excessive gradients, unnecessary cards, and expensive animations. Motion is subtle, GPU-cheap, and respects `prefers-reduced-motion`.
- Follow `ION_DESIGN_SYSTEM.md`, the `frontend-design` and `ui-ux-pro-max` guidance. Remove brittle legacy hacks (e.g. magic paddings) where safe.

## 8. Security posture (carried from 0.11.0)

- Content and chat payloads are **data**, never instructions to the app; no content can trigger side-effectful actions.
- Hardened fetch everywhere: HTTPS-only, host allowlist, `redirect:'error'`, bounded bodies, timeouts, integrity checks.
- Secrets never leave `safeStorage`; context redaction excludes secret-looking files/lines; the user previews/opts into any outbound context.
- No telemetry. Progress/history/bookmarks are local-only.

## 9. Data migration

- Existing offline Learn/Practice **user data** (progress/attempts under `userData`) is **exported to a timestamped archive** under `userData/legacy-learning-backup/` on first 0.12.0 launch, then the old stores are retired. Nothing is silently destroyed; the new progress store starts clean (different model).
- 0.11.0 → 0.12.0 upgrade must preserve editor settings, recents, workspaces, source, themes, and provider vault.
