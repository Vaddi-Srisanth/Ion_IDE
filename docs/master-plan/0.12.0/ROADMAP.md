# Ion IDE 0.12.0 — Implementation Roadmap

Sequenced so each phase is independently reviewable and leaves the app building and shippable. Branch: `ion-0.12.0-dev`. Each phase ends with typecheck + relevant tests green on macOS; native Windows gates run on CI.

## Phase 0 — Planning (this step)
- Architecture, feature spec, roadmap, acceptance criteria committed to `docs/master-plan/0.12.0/`.
- Resolve the four open decisions (content host, Copilot Chat, diagrams, versioning).
- **Gate:** maintainer approval of the plan + decisions before any code change.

## Phase 1 — Remove legacy learning/practice (data layer first)
- Export existing offline Learn/Practice user data to `userData/legacy-learning-backup/<timestamp>/` (migration shim added before deletion).
- Delete `src/main/learning/*`, `src/renderer/learning/*`, `src/shared/learning*.ts`, `learning-*` IPC, esbuild entries; remove offline practice catalog/judge-wiring/UI and `practice-*` IPC while **keeping** the run/compile/test-eval engine and Monaco.
- Retire `learn`/`practice` workspace modes; clean `App.tsx`, activity bar, command palette, welcome.
- Prune now-unused deps/dead exports; bump version to `0.12.0`.
- **Gate:** app builds; editor/SCM/Test Explorer/notebooks/Project Lens/Copilot/updater unaffected (regression suite green); backup archive verified.

## Phase 2 — Content platform
- Stand up the content host (branch or repo) with an initial course set, `catalog.json` manifest, signing key, and license.
- Implement `content-client.ts`, `content-cache.ts`, `content-verify.ts` (signature + SHA-256/size, hardened fetch), `src/shared/learn.ts` model.
- Implement `progress-store.ts` (progress, bookmarks, revision history) and `exercise-run.ts` adapter onto the reused engine.
- **Gate:** content fetch/verify/cache unit tests; offline cache + tamper-rejection tests; no startup cost (lazy).

## Phase 3 — Learn workspace (three panes)
- `LearnWorkspace` shell: resizable/collapsible/persisted layout.
- `LessonPane` (right: explanations, SVG diagrams, interactive examples), `ExercisePane` (center: Monaco + output + test cases), `TutorPane` (left: Chat seeded with concept/exercise).
- Course/chapter catalog browser; prerequisites + assessments flow; bookmarks/history UI.
- **Gate:** end-to-end learn flow on real fetched content; a11y + keyboard nav; reduced-motion.

## Phase 4 — App-wide AI Chat
- `chat/` main modules (session, stream reuse, context, provider routing) + `src/shared/chat.ts`.
- `ChatPanel` dockable surface available in every workspace; context chips with opt-in preview; streaming, cancel, history (local, capped).
- Capabilities: explain selection/error, progressive hints, quizzes, code review (manual-apply diff). Typed tool-request seam defined but inert (no autonomous access).
- Copilot Chat via official interface **iff** available; else custom-provider only, labeled.
- **Gate:** streaming + cancel + history tests; context redaction/secret-exclusion tests; provider-change invalidation (reuse 0.11.0 patterns).

## Phase 5 — Visual overhaul
- Design-token layer over the theme engine; refresh shell, activity bar, sidebar, tabs, status bar, command palette, settings, welcome, Chat, Learn.
- Remove brittle legacy style hacks where safe. Enforce no-heavy-animation / reduced-motion / contrast rules.
- **Gate:** visual consistency pass; light/dark; contrast/a11y; no measurable startup or paint regression vs 0.11.0.

## Phase 6 — Hardening, paired build & verification
- Full macOS ARM64 + Windows x64 native suites; matched performance benchmark vs 0.11.0 (startup, idle RSS, tab paint) — must be within noise.
- Security testing (content tamper, context redaction, fetch hardening); 0.11.0→0.12.0 upgrade preserves settings/recents/workspaces/source/themes/vault; data-backup migration verified.
- Rebuild both installers from one revision on CI; checksums + receipts; update docs (CHANGELOG, release notes, README, checklist).
- **Gate:** all acceptance criteria met; maintainer approval required to publish (no premature publication).

## Cross-cutting discipline
- Every phase: paired-parity in the single `source/` tree (no OS-only divergence); lazy-load preserved; no new always-on work.
- No repo/content push to any destination without explicit authorization.
- Honest evidence; no "bug-free"/blanket-speedup claims.

## Rough sizing (not a commitment)
Phase 1 small–medium · Phase 2 medium · Phase 3 large · Phase 4 large · Phase 5 medium · Phase 6 medium. Phases 3 and 4 share the Chat engine, so Phase 4's engine lands first and Phase 3's Tutor consumes it.
