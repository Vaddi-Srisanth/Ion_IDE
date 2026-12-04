# Ion IDE 0.12.0 — Implementation Tracker (living)

Updated continuously. Status legend: ✅ done+verified · 🔶 in progress · ⬜ not started · ⛔ blocked.

- **Branch:** `ion-0.12.0-dev` · **Draft PR:** #2 · **Baseline:** `v0.11.0` (`7ce92f5`)
- **Rule:** nothing is marked ✅ unless it is implemented *and* verified (tests/typecheck/build). No merge/publish/updater/installed-app changes without explicit approval.

## Phase status

| Phase | Status | Notes |
| --- | --- | --- |
| 1. Remove legacy Learn/Practice | ✅ | Done. Online-ready migration + full learning/practice removal; core infra preserved; full unit suite green (544/0, 33 Windows-only skips). |
| 2. Online content platform | ✅ | Content model, Ed25519-signed + SHA-256-verified manifest, hardened client, integrity cache, local progress store, exercise grader, signing pipeline (21 tests). **Production signing key generated** (private key at `~/.ion-learn-signing/`, 0600, outside repo; public key shipped in `content-key.ts`, keyId `ion-learn-202612`). **`ion-learn-content` branch is live** with 5 genuine foundation courses (Python, C, Java, DSA, SQL; 12 graded exercises) — verified signature-valid and digest-matching via the real GitHub Raw URL. IPC wiring lands with Phase 3 UI. |
| 3. Three-pane Learn workspace | ✅ | Learn IPC bridge wired; three-pane `LearnWorkspace` (Tutor · exercise editor+run+per-sample results · concept material + assessments), catalog + concept nav, progress/bookmarks, resizable/collapsible panes, offline state, consent-gated isolated exercise runs. Activity-bar entry restored. **Phase 5 made it immersive** (full width) and upgraded the exercise editor to Monaco. |
| 4. App-wide streaming AI Chat | ✅ | Streaming chat client over the encrypted ProviderVault (hardened SSE reader; decrypted key stays in main, guarded incrementally against transcript leaks); local conversation store (history/rename/delete/cancel, context folding, secret-context drop); app-wide ChatPanel drawer (streaming Markdown + highlighted code, context chips, errors, provider-setup state); Learn Tutor opens Chat seeded with the concept. 21 tests. build/typecheck/suite green. |
| 5. Premium visual pass + content depth | ✅ | **Monaco editor** now backs the Learn exercise panel (reuses the existing MonacoSurface chunk via `loadEditor()` — no startup cost; textarea fallback; ⌘↵ run). **Immersive Learn** — the three-pane workspace fills the content area instead of a 460px side strip (fixed the squeezed layout; Tutor/exercise/concept panes get real width); Project Lens/SCM/Debug keep their sidebar. Ion Learn surfaced on Welcome. **Content depth pass** on `ion-learn-content` (live): 29 concepts, 46 runnable exercises (120 sample checks all verified via real python3/gcc/javac/node under the grader's normalize rule), 23 assessments, 70 blocks; manifest re-signed, signature + digests verified live via GitHub Raw against the shipped key. Shell (Welcome/workspace/settings) was already a mature "precision and energy" token system — kept, not reskinned, to avoid generic AI aesthetics. All surfaces visually verified via `scripts/capture-new-surfaces.mjs` (real production build screenshots). |
| 6. Hardening + paired verification | 🔶 | **Done (macOS ARM64, measured):** unit suite 578/0 (33 Win-only skips); typecheck + production build green; desktop smoke 10/10 (real C compile/run, live stdin, autosave, theme persistence, relaunch durability); data-integrity 4/4 + recovery 4/4 (data preservation, crash recovery, journal survival, symlink-escape defense); content signatures/digests + 120 exercise checks verified live; benchmark vs 0.11.0-era baseline within run-to-run noise (startup +1.4%, idle RSS +0.5%, idle CPU ~0, typing ≈ equal — lazy Chat/Learn add no startup cost). **Remaining (needs Windows PC):** produce 0.12.0 production installers for both platforms (mac packages natively here; Windows cross-builds via NSIS) and verify Windows x64 **runtime** correctness + matched benchmarks on the user's hardware (`npm run test:release:win` / `scripts/verify-windows-release.mjs`). Per AGENTS.md a cross-build does not prove Windows runtime; that evidence must come from the user's machine. |

## Checkpoints (newest first)

| Commit | Date | Summary | Verification |
| --- | --- | --- | --- |
| `ce378fc` | 2026-12-04 | **Phase 6 reconcile** — remove 17 orphaned learning/practice test/bench scripts + dead npm script entries; fix `test:regression` chain | all 71 package scripts resolve; unit 578/0 |
| `fa0721a` | 2026-12-04 | **Phase 5b** — Ion Learn surfaced on Welcome | visual verify; smoke 10/10 |
| `8a56fb4` | 2026-12-04 | **Phase 5b** — immersive full-width Learn workspace + `capture-new-surfaces.mjs` visual QA | visual verify (catalog/workspace/chat); typecheck+build; unit 578/0; smoke 10/10 |
| `4be50ef` | 2026-12-04 | **Phase 5a** — Monaco editor in the Learn exercise panel (lazy; textarea fallback; ⌘↵) | typecheck + build green |
| `9931fb3` (content) | 2026-12-04 | **Content depth pass** — all five courses expanded (29 concepts, 46 exercises, 23 assessments) | 120 exercise sample checks pass via real toolchains; manifest re-signed; signature + digests verified live |
| _pending_ | 2026-12-04 | **Phase 1b complete** — remove learning + offline-practice subsystems; keep run/compile/test-eval engine + compiler-diagnostics parser; fix backup/explanations/profile-export and all retained-core tests | typecheck green (src+tests); full unit suite 544 pass / 0 fail / 33 Windows-only skips |
| `e5c1d2a` | 2026-12-04 | Map the atomic learning+practice deletion cascade | docs only |
| _earlier_ | 2026-12-04 | Migration review fixes: SHA-256 content verify + deterministic resume + fault-injection tests | typecheck clean; 9/9 migration tests (all interrupt stages) |
| `27904c8` | 2026-12-04 | Phase 1b: relocate run-samples engine → `run-console/sample-runner.ts`, decoupled from practice | typecheck clean; 9/9 engine tests pass |
| `6f99e46` | 2026-12-04 | Phase 1a-hardening: copy→verify→delete migration + tracker | typecheck clean; 5/5 migration tests pass |
| `d0f6ec5` | 2026-12-04 | Phase 1a: legacy data migration + 0.12.0 bump | typecheck clean; 3/3 migration tests pass |
| `35e6396` | 2026-12-04 | Plan docs (architecture/spec/roadmap/acceptance) | docs only |

## Phase 1 detail (active)

- [x] 1a — one-time data-safe migration of `learning.json`/`learning-library/`/`practice/` → `legacy-learning-backup/<ts>/`; version → 0.12.0; migration tests.
- [x] 1a-hardening — copy→verify→delete (verify backup before removing originals); resumable after interruption (stale staging cleaned); ENOSPC-safe (never delete on copy failure); downgrade-safe; repeated-launch idempotent; 5 tests.
- [x] 1b — preserve the editor run-samples engine (`run-console/sample-runner.ts`), decoupled from practice. (`27904c8`)
- [x] **1b-0 — relocated the general compiler-diagnostics parser** to `run-console/compiler-diagnostics.ts` (+ shared `diagnostics.ts` types); repointed `projects/suite.ts`; 8/8 projects tests green. Legacy `learning/diagnostics.ts` left as-is (deleted wholesale next).
  The learning-lens classifier (`diagnose`, `packDiagnostics`, `ClassifiedDiagnostic`) is learning-specific and is removed with learning.
- [ ] 1b-1+1b-2+1b-3 — **atomic learning+practice deletion** (one green transition; sites mapped). Delete `src/main/{learning,practice}/*`, `src/renderer/{learning,practice}/*`, `src/shared/{learning,learning-packs,practice}.ts`, obsolete `learning-*`/`practice-*` tests. Then fix the cascade:
  - `contracts.ts`: `OptionalPanel`→`'projects'`, `WorkspaceMode`→`'free'|'projects'`, drop `learningLens`, `learning?: LearningFeedback`, and the `learning`/`learningPacks`/`practice` bridges; repoint `CompilerProblem` import to `./diagnostics`.
  - `index.ts`: remove stores+`observesLearning` (≈409–431), learning IPC (≈2566–2657) incl. `withLearning`/`learningLesson` helpers, practice IPC + `judgePractice`/`practiceRun`/`practiceProgress`/`runPracticeSamples` (≈2713–2769, `stop-run`), run-result learning feedback (≈1159–1170), `learningLens` reads (≈416,1562–1563,2880–2885), `panel==='learn'|'practice'` branches (≈422,478,485,548–566,583,888,2643,2714,2748), imports (18,144), drains (569,1237).
  - `preload/index.ts`: drop learning/practice bridge groups.
  - `backup/{profile,restore}.ts` + `shared/backup.ts`: drop `learning`/`practice` categories (preserve other categories' guarantees).
  - `explanations/{context,session}.ts`: drop the `lesson` action + pack-format import. `profile-export.ts`: drop learning export. `preferences.ts`/`Dialogs.tsx`: drop `learningLens`. `onboarding/Onboarding.tsx`: default mode off `'learn'`. `Problems.tsx`: drop learning-lens.
  - `scripts/build.mjs`: drop `learning`/`practice` esbuild entries + catalog compile/copy + `./judge.cjs` resolve.
  - Fix remaining tests (`backup`, `explanation-context`, `languages`, `profile-export`, `service-lifecycle`).
- [ ] 1b-2 — delete `src/main/learning/*`, `src/renderer/learning/*`, `src/shared/learning*.ts`, `learning-*` IPC, preload bridges, esbuild entries + catalog compile; retire `learn` mode; drop obsolete learning tests.
- [ ] 1b-3 — remove offline practice (catalog/store/judge/index/UI/`practice-*` IPC/backup category); retire `practice` mode; keep the sample-runner engine + Monaco.
- [ ] 1b-4 — prune unused deps/dead exports; clean activity bar, welcome, command palette; typecheck + targeted regression green; push checkpoint.

## Open risks / watch

- `src/main/run-console/index.ts` re-exports `runPracticeBatch` from `practice/execute-samples` — confirm whether the editor Run path uses it before deletion.
- Backup/restore integrity system references `learning`/`practice` categories — must stay consistent (no dangling category).
- Reposition copy "offline-first" → "lightweight" across README/docs (Phase 5 / docs pass).
