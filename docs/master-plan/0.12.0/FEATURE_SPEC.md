# Ion IDE 0.12.0 — Feature Specification

Mapped to the seven requirements. "MUST" = acceptance-gating; "SHOULD" = targeted; "LATER" = foundation only.

## R1 — Remove the legacy offline learning system

- MUST delete bundled lessons/question banks: `src/main/learning/catalog/*.json`, `src/main/learning/packs/*.json`.
- MUST delete legacy services/UI: `src/main/learning/*`, `src/renderer/learning/*`, `src/shared/learning.ts`, `src/shared/learning-packs.ts`, all `learning-*` IPC handlers and their lazy stores, and the `learning-packs`/`learning-catalog` esbuild entries.
- MUST remove the offline **Practice** catalog, judge wiring, and bespoke UI (`src/renderer/practice/*` incl. `*Walkthrough.tsx`, `src/shared/practice.ts`, `practice-*` IPC) — no fallback/compat mode.
- MUST reuse (not delete) the execution/compile/test-case evaluation engine (`run-console`, the judge core) and Monaco; Ion Learn drives them.
- MUST remove now-unused dependencies/dead code revealed by the above (verified via typecheck + dead-export scan).
- MUST preserve existing offline Learn/Practice **user data** by exporting it to `userData/legacy-learning-backup/<timestamp>/` before retiring the old stores (no silent destruction).

## R2 — Ion Learn, built from scratch (online)

- MUST fetch content online from a dedicated content host under the user's GitHub (branch or repo — open decision #1); content updates **without** an app update.
- MUST model: **Course → Chapter → Concept**, with **prerequisites**, **Exercises**, and **Assessments** (`src/shared/learn.ts`).
- MUST render high-quality explanations and **interactive examples**; diagrams as pre-rendered SVG/images in content (open decision #3).
- MUST provide **coding challenges** that run through the reused execution/test engine with pass/fail test cases, runtime feedback.
- MUST store **local** progress, **bookmarks**, and **revision history** (`learn-progress.ts`, under `userData`), local-only.
- MUST NOT require paid hosting or subscriptions; served via free GitHub Raw/Releases.
- MUST deliver content **securely**: manifest signature + per-asset SHA-256/size validation, HTTPS-only, host allowlist, bounded/timed fetches; explicit content license + attribution surfaced in UI.
- SHOULD support background refresh with last-good offline cache; clear "connect to load courses" empty state when uncached + offline.

## R3 — Three-pane learning workspace

- MUST provide a three-pane `LearnWorkspace`:
  - **Left:** contextual **AI Tutor** (the Chat engine, seeded with the active concept/exercise).
  - **Center:** interactive coding editor (Monaco) + execution output + test cases.
  - **Right:** detailed concept/learning material (explanations, diagrams, interactive examples).
- MUST make all panels **resizable**, **collapsible**, and **customizable** (layout persisted locally per workspace).
- SHOULD support keyboard navigation and `prefers-reduced-motion`; MUST meet the a11y bar in acceptance criteria.

## R4 — App-wide AI Chat

- MUST be available **throughout Ion** (any workspace), via activity bar + command palette, as a dockable panel — not restricted to Learn.
- MUST support: **streaming** responses, **conversation history**, **selected-code context**, **error/stack explanations**, **debugging help**, **progressive hints**, **quizzes**, and **code reviews** (read-only; rendered as a diff the user applies manually).
- MUST reuse the secure `ProviderVault`; support **custom OpenAI-compatible providers**. GitHub Copilot Chat only via an officially supported interface (open decision #2) — otherwise custom-provider only, clearly labeled; Copilot **completions** unchanged.
- MUST show and gate outbound context (opt-in preview) and exclude secret-looking files/lines.
- LATER: a typed tool-request seam for future agentic AI; in 0.12.0 **no** autonomous terminal/file-write access — any action stays behind explicit per-action approval.

## R5 — Major UI improvement

- MUST refresh the whole shell: title bar, activity bar, sidebar, editor tabs, status bar, command palette, **settings**, **welcome**, the **AI interface**, and the **Learn workspace** — into one consistent, premium, bold, modern system.
- MUST avoid: generic AI-dashboard aesthetics, excessive gradients, unnecessary cards, expensive animations.
- MUST build on the existing theme engine via design tokens (no new UI framework); motion subtle and GPU-cheap; respect reduced-motion.

## R6 — Protect Ion's core philosophy

- MUST keep Learn and AI services **lazy-loaded**; zero added startup cost and no background resource use during plain coding (no new always-on timers/watchers/fetches).
- MUST preserve all verified 0.11.0 functionality, security fixes, Copilot integration, and update mechanisms (regression-gated).
- MUST add no heavy runtime dependencies; reuse `marked`/`dompurify`, Monaco, existing fetch/security utilities.

## R7 — Engineering & release discipline

- MUST baseline on verified 0.11.0; develop on `ion-0.12.0-dev`.
- MUST produce this planning set (architecture, spec, roadmap, acceptance criteria) **before** implementation. ← current step.
- MUST run native macOS ARM64 + Windows x64 verification, matched performance benchmarks, security testing, and 0.11.0→0.12.0 upgrade testing before release.
- MUST keep mac/Windows feature parity and matching version numbers; rebuild both deliverables with recorded evidence (AGENTS.md).
- MUST NOT publish without explicit maintainer approval (same gate as 0.11.0).
