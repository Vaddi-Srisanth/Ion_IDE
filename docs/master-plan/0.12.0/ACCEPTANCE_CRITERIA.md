# Ion IDE 0.12.0 — Acceptance Criteria

Each item is testable and gating unless marked SHOULD. Grouped by requirement.

## R1 — Legacy removal
- [ ] No `src/main/learning`, `src/renderer/learning`, `src/shared/learning*.ts`, `learning-*` IPC, or `catalog/packs` JSON remain; grep for `learning-` / `learn mode` returns only the new system.
- [ ] No offline practice catalog/judge-wiring/bespoke UI or `practice-*` IPC remain; the run/compile/test-eval engine and Monaco still function.
- [ ] `npm run typecheck` clean; dead-export scan shows no orphaned learning/practice code; removed deps gone from `package.json` + lockfile.
- [ ] First 0.12.0 launch writes a verifiable `userData/legacy-learning-backup/<timestamp>/` archive of prior Learn/Practice data; old stores retired; no silent data loss.

## R2 — Online learning
- [ ] App loads courses/chapters/concepts/exercises/assessments purely from the online content host; editing content on the host and refreshing updates the app with **no** app reinstall.
- [ ] Manifest signature validated against the shipped public key; each asset validated by SHA-256 + size before use; a tampered asset/manifest is rejected and last-good cache is kept.
- [ ] All content fetches are HTTPS-only, host-allowlisted, `redirect:'error'`, bounded, timed.
- [ ] Prerequisites enforced/surfaced; assessments scored; coding challenges run through the reused engine with correct pass/fail per test case.
- [ ] Progress, bookmarks, revision history persist locally across restarts; local-only (no upload).
- [ ] Offline with warm cache: courses still open; offline without cache: clear "connect to load courses" state (no bundled fallback).
- [ ] Content license + attribution present and shown in UI.

## R3 — Three-pane workspace
- [ ] Left Tutor / center editor+output+tests / right concepts all present and functional.
- [ ] Each pane resizes, collapses, and restores; layout persists per workspace.
- [ ] Keyboard-navigable; respects `prefers-reduced-motion`; meets contrast AA on text.

## R4 — App-wide AI Chat
- [ ] Chat opens in any workspace (not only Learn) from activity bar + command palette.
- [ ] Streaming renders incrementally and is cancellable mid-stream; history persists locally and is prunable/capped.
- [ ] Selected-code / error / current-concept context is shown and opt-in before send; secret-looking files/lines excluded; verified by test.
- [ ] Works with a custom OpenAI-compatible provider via `ProviderVault`; readable errors on bad key/endpoint; provider change invalidates an in-flight request before send.
- [ ] Code review renders as a diff the user applies manually; no auto-apply, no execution, no terminal/file-write.
- [ ] Copilot completions unchanged; Copilot Chat present only if an official interface is used, else absent and clearly labeled.
- [ ] Tool-request seam exists in types but no tool can act autonomously (compile-time + runtime assertion).

## R5 — Visual overhaul
- [ ] Shell, activity bar, sidebar, tabs, status bar, command palette, settings, welcome, Chat, and Learn share one consistent token-based design in light and dark.
- [ ] No generic-dashboard look / excessive gradients / unnecessary cards / expensive animations; motion respects reduced-motion.
- [ ] No new UI framework dependency added.

## R6 — Lightweight core
- [ ] Cold start with no Learn/Chat opened: startup time and idle RSS within noise of 0.11.0 on matched native benchmarks (both OSes).
- [ ] Learn/Chat modules load only on first open (verified by bundle/startup trace); no new always-on timers/watchers/background fetches.
- [ ] All verified 0.11.0 behavior passes regression: editor, SCM, Test Explorer, notebooks, Project Lens, Copilot completions, updater, security fixes.

## R7 — Engineering & release
- [ ] Built on `ion-0.12.0-dev` from the verified 0.11.0 baseline; version `0.12.0` in `package.json` and both deliverable filenames.
- [ ] Native macOS ARM64 + Windows x64 suites pass; matched performance benchmark within noise; security tests pass; 0.11.0→0.12.0 upgrade preserves settings/recents/workspaces/source/themes/provider vault.
- [ ] Both installers rebuilt from one revision with recorded checksums/receipts; CHANGELOG/release notes/README/checklist updated.
- [ ] No publication without explicit maintainer approval; no unauthorized repo/content push.

## Global exit gate
- [ ] All MUST items above checked, evidence recorded in the release checklist, and maintainer sign-off obtained before publishing v0.12.0.
