# Ion IDE 0.12.0 — Implementation Tracker (living)

Updated continuously. Status legend: ✅ done+verified · 🔶 in progress · ⬜ not started · ⛔ blocked.

- **Branch:** `ion-0.12.0-dev` · **Draft PR:** #2 · **Baseline:** `v0.11.0` (`7ce92f5`)
- **Rule:** nothing is marked ✅ unless it is implemented *and* verified (tests/typecheck/build). No merge/publish/updater/installed-app changes without explicit approval.

## Phase status

| Phase | Status | Notes |
| --- | --- | --- |
| 1. Remove legacy Learn/Practice | 🔶 | 1a done (migration + version bump). 1b removals in progress. |
| 2. Online content platform | ⬜ | Content branch + signed manifest + client/cache/verify. |
| 3. Three-pane Learn workspace | ⬜ | Tutor / editor+tests / concepts. |
| 4. App-wide streaming AI Chat | ⬜ | Reuse vault + streaming explain foundation. |
| 5. Visual overhaul | ⬜ | Design-token layer across the shell. |
| 6. Hardening + paired verification | ⬜ | macOS ARM64 + Windows x64, benchmarks, upgrade/security. |

## Checkpoints (newest first)

| Commit | Date | Summary | Verification |
| --- | --- | --- | --- |
| _pending_ | 2026-12-04 | Migration review fixes: SHA-256 content verify + deterministic resume + fault-injection tests | typecheck clean; 9/9 migration tests (all interrupt stages) |
| `27904c8` | 2026-12-04 | Phase 1b: relocate run-samples engine → `run-console/sample-runner.ts`, decoupled from practice | typecheck clean; 9/9 engine tests pass |
| `6f99e46` | 2026-12-04 | Phase 1a-hardening: copy→verify→delete migration + tracker | typecheck clean; 5/5 migration tests pass |
| `d0f6ec5` | 2026-12-04 | Phase 1a: legacy data migration + 0.12.0 bump | typecheck clean; 3/3 migration tests pass |
| `35e6396` | 2026-12-04 | Plan docs (architecture/spec/roadmap/acceptance) | docs only |

## Phase 1 detail (active)

- [x] 1a — one-time data-safe migration of `learning.json`/`learning-library/`/`practice/` → `legacy-learning-backup/<ts>/`; version → 0.12.0; migration tests.
- [x] 1a-hardening — copy→verify→delete (verify backup before removing originals); resumable after interruption (stale staging cleaned); ENOSPC-safe (never delete on copy failure); downgrade-safe; repeated-launch idempotent; 5 tests.
- [x] 1b — preserve the editor run-samples engine (`run-console/sample-runner.ts`), decoupled from practice. (`27904c8`)
- [ ] **1b-0 — relocate the general compiler-diagnostics parser.** `compilerProblems` (+ `CompilerProblem`/`DiagnosticSeverity` types) lives in `learning/diagnostics.ts` but is **core infra** used by `projects/suite.ts` to locate compile-error positions in project test evidence. Move it to a neutral module (`run-console/compiler-diagnostics.ts` + shared types) and repoint `projects/suite.ts`, **before** deleting learning. Green intermediate (learning still present). The learning-lens classifier (`diagnose`, `packDiagnostics`, `ClassifiedDiagnostic`) is learning-specific and is removed with learning.
- [ ] 1b-1 — remove learning-lens: `App.tsx`, `Problems.tsx`, `explanations/{context,session}.ts` (drop the `lesson` action), `index.ts` (`observesLearning`, run feedback), `contracts.ts` (`LearningFeedback`, `learningLens`).
- [ ] 1b-2 — delete `src/main/learning/*`, `src/renderer/learning/*`, `src/shared/learning*.ts`, `learning-*` IPC, preload bridges, esbuild entries + catalog compile; retire `learn` mode; drop obsolete learning tests.
- [ ] 1b-3 — remove offline practice (catalog/store/judge/index/UI/`practice-*` IPC/backup category); retire `practice` mode; keep the sample-runner engine + Monaco.
- [ ] 1b-4 — prune unused deps/dead exports; clean activity bar, welcome, command palette; typecheck + targeted regression green; push checkpoint.

## Open risks / watch

- `src/main/run-console/index.ts` re-exports `runPracticeBatch` from `practice/execute-samples` — confirm whether the editor Run path uses it before deletion.
- Backup/restore integrity system references `learning`/`practice` categories — must stay consistent (no dangling category).
- Reposition copy "offline-first" → "lightweight" across README/docs (Phase 5 / docs pass).
