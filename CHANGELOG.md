# Changelog

## 0.12.0 — Online Ion Learn, app-wide AI Chat (release candidate), 4 December 2026

A major advancement of Ion's learning and AI capabilities over 0.11.0, developed on `ion-0.12.0-dev` in draft PR #2. The bundled offline Learn/Practice is fully removed (prior data preserved, not deleted); the repositioning is from "offline-first" to "lightweight". **Release candidate — not published.** Full evidence in [Phase 6 verification](docs/master-plan/0.12.0/PHASE6_VERIFICATION.md), [visual review](docs/master-plan/0.12.0/visual-review/VISUAL_REVIEW.md) and the [release-readiness report](docs/master-plan/0.12.0/RELEASE_READINESS.md).

- **Ion Learn — online, signed, structured courses.** Content (Python, Java, C, SQL, DSA — 29 concepts, 46 runnable auto-graded exercises, 23 assessments) is hosted on a dedicated `ion-learn-content` branch and updates independently of the app with no reinstall. Delivery is integrity-protected: an Ed25519-signed manifest verified against a public key shipped in the app, plus per-asset SHA-256 + size; HTTPS-only, host-allowlisted, redirect-refusing, bounded and timed fetches, with an offline last-good cache. Every exercise's expected output was verified by running a reference solution through the real toolchains. Content is original, CC BY-SA 4.0, attributed in-app. Progress/bookmarks are local-only.
- **Immersive three-pane Learn workspace.** Full-width: an **inline AI Tutor** (grounded in the current concept, streaming, with Explain/Hint/Quiz), a **Monaco** exercise editor with Run + per-sample grading, and rich concept material with assessments — replacing the old cramped offline side panel.
- **Application-wide AI Chat.** Streaming assistant over your encrypted OpenAI-compatible provider (the same ProviderVault as completions), available anywhere from the title bar and command palette. Incremental Markdown + highlighted code, cancellation, local history, explicit opt-in context (selection/file/diagnostic/concept) with secret-looking content excluded. No autonomous terminal/file access; the decrypted key never reaches the renderer and is guarded against transcript leaks.
- **Material Icon Theme file/folder icons.** Language-, framework- and filename-specific icons (a curated 282-icon subset of the MIT-licensed `material-icon-theme`, vendored locally as one lazy SVG sprite) across the Explorer, editor tabs, breadcrumbs, Quick Open and search — with a **Settings → Appearance → File icons: Material | Minimal** switch (Material default). No network, extension host or background service; large-directory expansion is not slower.
- **Premium visual pass.** Deeper, more layered dark theme and a crisper light theme (AA contrast held), refined active-tab and separators, Material icons throughout — the editorial Welcome, typography and spacing retained. Distinctive and cohesive, not a generic dashboard.
- **Lightweight core preserved (measured).** vs a same-machine 0.11.0 baseline: warm startup −3.7% (308 ms), idle RSS +0.7% (432 MiB), idle CPU ≈0, typing latency ≈ equal, 1000-file tree expand 401 ms (with icons). Learn/Chat load only on first open (idle CPU ≈0, no new background timers). Actively open: Learn 561 MiB, Chat +2 MiB; a 12-cycle open/close leak check showed +0.6 MiB JS heap post-GC (no leak). Copilot completions and all verified 0.11.0 behavior pass regression (desktop smoke 10/10; terminal, debugger, editor, source-control, integrity, recovery all green).
- **Upgrade safety.** 0.11.0→0.12.0 preserves settings/recents; the retired offline Learn/Practice data and old backups are non-destructively archived (SHA-verified copy under `legacy-learning-backup/`), idempotent on relaunch.
- **Limits.** Native **Windows x64 runtime** verification, the Windows installer build (its pipe/PTY helper cannot cross-compile from macOS) and the matched Windows benchmark remain to be completed on physical Windows hardware — a self-contained [verification package](docs/master-plan/0.12.0/WINDOWS_VERIFICATION.md) is prepared. Live AI streaming/cancellation is exercised by tests but not against a real provider (no credentials configured). The macOS DMG is adhoc-signed (no Apple Developer certificate). No blanket speed-up or leak-free claim beyond the measurements above.

## 0.11.0 — macOS Apple Silicon and Windows x64 (qualifying), 1 December 2026

Code-first refinements over 0.10.0, focused on inline AI and update/privacy safety. Offline Learn and Practice, the reviewed Git/GitHub workflows, Test Explorer and the document viewers are retained. Independently qualified in draft PR #1; not yet published. [Qualification report](docs/releases/0.11.0-qualification.md)

- **Provider-agnostic inline completions.** Choose GitHub Copilot (official language server, device flow; macOS Apple Silicon / Windows x64) or your own OpenAI-compatible provider with an encrypted key. Ghost-text suggestions, cancellable sign-in and completion, serialized document lifecycle, and canonical Windows path handling constructed in the main process. Device authorization accepts the server's saved-authorization response and verifies entitlement separately. Optional multi-file context is off by default, limited to saved files inside the active workspace, screened for recognizable credentials, enforced in main, and discarded on editor or settings changes.
- **Fuller Project Lens overview.** An offline "what is this project?" summary — primary language, frameworks, dependencies, entry points and structure — retaining lazy load, bounded inspection, cancellation and accessible toggle state. No source/doc scanning, execution or upload.
- **Static first-run setup.** The cinematic intro is replaced by a static onboarding that exercises keyboard focus, dismissal, replay and every workspace route.
- **Update safety.** Keeps the released checksum-verified NSIS installer path. The proposed staged-ZIP updater was removed after audit — interruption between directory moves could leave the app path missing, and the staged payload lacked a handoff digest binding. Cached installer authorizations are now bound to the full asset identity (URL, filename, byte length, SHA-256), so a superseded download cannot be reused.
- **Removed the unauthorized in-app LeetCode client.** Distribution permission for the unofficial authenticated integration was not established; its session window, endpoints and AI forwarding were removed from the production app. LeetCode remains available on its website; the offline Practice Lab covers local exercises. Prior development-profile files are left in place. [LeetCode terms](https://leetcode.com/terms/)
- **Security and metadata.** Patched packaging dependencies `cross-spawn` (7.1.0) and `glob` (14.0.6); the runtime dependency audit is clean. Lockfile version fields updated to 0.11.0; scripts and pins intact.
- **Performance.** Independent Apple M3 and hosted A/B against 0.10.0 show similar idle behavior (idle process-tree RSS within measurement noise — no blanket saving claim) and a roughly 10 MiB higher ten-tab RSS in some runs. A scoped CSS correction keeps button transitions off the editor tab-switch paint path while preserving Welcome/dialog transitions and reduced-motion. Copilot, provider, runtime and service code ship as on-demand chunks.
- **Limits.** Live GitHub Copilot authorization and suggestions were verified in an isolated session; Copilot sign-out and custom-provider live key + suggestions need one user account session. Hard interruption after Windows Setup begins remains a manual recovery case. Distribution signing/notarization, manual assistive-technology review, and cold-cache/display-presentation timings remain separate gates. No blanket speed-up or leak-free claim is made.

## 0.10.0 — macOS Apple Silicon and Windows x64, 30 November 2026

- Complete the accepted Phase 2 editor scope, including Test Explorer, then add the reviewed Git/GitHub workflows and offline Practice Arena with saved attempts, hints and recommendations.
- Add optional, on-demand AI provider infrastructure, officially supported Copilot language-server integration, Ask/Tutor actions and review-gated single-selection AI Edit. No source is uploaded without an explicit reviewed request; live provider and Copilot account journeys remain unverified.
- Add offline DSA lessons and local-evidence-based learning suggestions, plus declarative reviewed learning-pack updates. Executable extension isolation and autonomous Agent mode remain open.
- Pass the clean Phase 10 native macOS ARM64 and Windows x64 checkpoint at source `a3115a702e3b4ab60f33bc9eb6dafc7d188f6fbf` in [Desktop verification run 46342656793](https://github.com/Vaddi-Srisanth/Ion_IDE/actions/runs/46342656793). The focused Windows notebook save/kernel rerun passed in [run 46342656794](https://github.com/Vaddi-Srisanth/Ion_IDE/actions/runs/46342656794).
- Disposable installations upgraded from the published 0.9.9 build on macOS and Windows at the earlier `61df270` checkpoint. [Installer run 46368646019](https://github.com/Vaddi-Srisanth/Ion_IDE/actions/runs/46368646019)
- Exact-tag `v0.10.0` passed desktop verification at `5ffba4d` after retrying the stalled macOS regression job. Both verified installers and their checksums come from attempt 1 of the same installer and upgrade run. [Desktop run 46431100886](https://github.com/Vaddi-Srisanth/Ion_IDE/actions/runs/46431100886) · [Installer run 46434975848](https://github.com/Vaddi-Srisanth/Ion_IDE/actions/runs/46434975848)
- Published the Apple Silicon DMG, Windows x64 installer and SHA-256 checksums. The original 0.9.9 updater discovered the correct 0.10.0 installer on both platforms. [v0.10.0 release](https://github.com/Vaddi-Srisanth/Ion_IDE/releases/tag/v0.10.0)
- Physical low-memory hardware, manual accessibility review, longer sessions and trusted signing/notarization remain separate qualification items. [Release checklist](RELEASE_CHECKLIST.md)

## 0.9.9 — macOS Apple Silicon and Windows x64, 27 November 2026

- Promote the accepted development checkpoint `23dff68d29b07fd519d5b7b83857857bfe6ef20c`, whose application/build source is identical to native-tested `036781e7fe99be4480e5f0803fb6b22124be72a8`.
- Include Phase 1 backup/restore and safety, editor groups, multi-root workspaces, shared LSP services, Editor Essentials, C/C++ DAP and the accepted Build/Tasks adapter foundation. Exact scope, native runs, preserved failures and remaining debt are in the [checkpoint report](docs/master-plan/ION_ENGINEERING_HANDOFF_THROUGH_2_5.md).
- Corrected eager task-backend bundling after a real macOS warm-start regression. The eager bundle fell from 303,441 to 291,846 bytes; matched resource checks and final functional/full-suite jobs passed on macOS ARM64 and Windows x64. Measured memory increases and sample limits remain disclosed.
- Pause unfinished Phase 2.6 Test Explorer on `codex/ion-core-excellence-phase-2-tests`; exclude its implementation from this main checkpoint. Phase 2 overall remains incomplete.
- Published the Apple Silicon DMG, Windows x64 per-user installer and SHA-256 checksums from `b883f8512dadcd56d6e36e57bef2821ba32ab226`. [0.9.9 release notes](docs/releases/0.9.9.md)

## Earlier next-generation development checkpoint (included in accepted source)

- Code-first Welcome/workbench, theme-compatible design tokens and guarded navigation.
- Direct offline language lessons; imported content managed in Preferences, preserving saved progress and attempts.
- Three introductory practical Python/Java/C lessons with editable scaffolds, graduated hints, honest local activity/manual/sample evidence and saved-sample execution beside Learn.
- Explicit offline Project Lens foundation with bounded metadata/manifest inspection, evidence links, cancellation and validated source navigation. No source/docs scanning, project execution or AI upload during analysis.
- Retained failed native fixtures, corrected test input/cleanup boundaries and benchmark process ownership; performance comparisons include remaining regressions.
- Added lazy, explicitly reviewed Tutor/Lens explanation actions using the existing encrypted provider settings, exact bounded context review, one-use revision-bound send/citation capabilities and cancellation/shutdown draining. No live-provider or model-quality claim.
- Added editable, unselected-by-default roadmap proposals through existing revision-aware Projects saves; manual/test evidence and approvals remain distinct and preserved. No automatic code edits or test execution.
- Native E/F13checks/platform and20repeated-use cycles pass on Mac/Windows with measured20/60s recovery and process cleanup. All13selected exact-candidate native jobs pass, with2optional diagnostic lanes unselected. Matched measurements retain an observed Mac renderer footprint increase; no blanket optimization claim. No published version, installer/update feed, main merge or installed-app change.

## 0.9.8 stabilization candidate — 15 November 2026

- Collects completed metadata-only notebook interpreter discovery and approval checks, durable recovery checkpoints, macOS file-metadata preservation, and pre-save content-hash conflict checks.
- Retains the verified stdin-boundary, terminal-readiness, eventual Git refresh, repeated-error history and Windows process/updater corrections. Existing offline editor, learning, practice, document and execution features remain present.
- Preserves compiler lifecycle traces, observer corrections, failed samples, platform-qualified test evidence and matched performance reports. The historical 12.67-second Windows GCC delay is still unexplained; no universal speed-up or leak-free claim is made.
- Restores ordinary push/PR desktop verification using the existing native gates and retains verified macOS/Windows installer artifacts. No public release or update-feed change is automatic.
- Packaged a new Windows x64 setup candidate from source commit `a108a01` on 25 November 2026 and recorded its exact byte count, SHA-256, verification results and environmental test limits. The unsigned installer remains a candidate until an authorized GitHub release publishes it. [Windows candidate build record](docs/releases/0.9.8-windows-x64.md)
- Excludes the canceled Code-OSS reuse audit and unfinished experiments. No new production dependency, service, editor engine or feature is introduced in this handoff.

See [candidate notes and limitations](docs/releases/0.9.8.md).

## 0.9.7 preview

- Added explicit **Install and Restart** after a verified GitHub download. The Mac helper waits for the normal save/quit flow, atomically replaces the running app at its existing location and retains a rollback archive. The Windows helper waits for exit, protects the verified installer, backs up the application and runs per-user Setup in place; failed Setup restores the prior app.
- Updates use a bounded local cache and resume a previously verified download offline. They preserve quarantine/Internet-zone metadata and can require native OS approval. No updater process starts during normal editing. Versions through 0.9.6 need one bootstrap installation before this new flow is available.
- Added optional remembered workspace-folder approval for single-file Runs, with exact directory identity, bounded local persistence and a **Forget Trusted Run Folders** action. Unchecked or cancelled prompts grant no persistent trust; builds and tests keep their own approval.
- Added native updater failure/race tests, real editor quit/recovery integration tests and an on-demand whole-process-family runtime sampler with local HTML, Markdown, CSV and JSON output.

## 0.9.6 preview

- Stabilized Git configuration loading with a validated per-operation snapshot, preserved Git LFS storage, and deterministic late-configuration tests. Stage/Unstage publish through an owned index transaction and cancel on panel/window close.
- Preserved Git's racy-index timestamps so rapid same-size changes stage their actual bytes. Repaired rooted Windows file renames and cross-file C/C++ and Java navigation without relaxing workspace path checks.
- Improved shutdown diagnostics and cleanup after natural app exit. Added launch/quit, recovery and child-process stress tests and natural memory recovery measurements at 20 seconds, two minutes and five minutes. [Stabilization audit](ENGINEERING_AUDIT.md#stabilization-follow-up-from-9adcdea)
- Added on-demand Source Control with Explorer badges, staged and working-tree diffs, stage, unstage, and local commits using installed Git.
- Added **Run Tests** for saved, approved C cases and suites. Reuses the local runner for exit status, output comparisons, reliable compiler locations, reruns, and Stop.
- Added shared language capabilities, source breadcrumbs and navigation history, and optional clangd definitions and references for C/C++.
- Added a searchable offline theme collection with 16 built-in palettes, live preview, favorites, recent themes, and automatic appearance.
- Expanded native regression coverage for Windows and macOS. See the [coverage audit](TEST_COVERAGE_AUDIT.md), [platform matrix](docs/windows/FEATURE_PARITY.md), and [performance report](PERFORMANCE.md#git-and-saved-run-tests).
- Hardened late file changes with exclusive native rename, retained save replacement, and scoped Trash staging. Commit captures the reviewed Git tree and checks its branch ref before updating it. [Engineering audit](ENGINEERING_AUDIT.md) · [Bottleneck report](BOTTLENECK_REPORT.md)

## 0.9.5 preview

- Added a quiet **Update available** button in the title bar. Clicking it downloads and verifies the matching GitHub installer, which you can open from Downloads.
- Added Format Document beside Autosave and in the command palette. It uses installed local formatters, applies the result as one undoable edit, and cancels stale requests. [Formatter setup](docs/USAGE.md#format-a-source-file) · [Performance measurements](PERFORMANCE.md#format-document)
- Added Java snippets and optional Smart Java suggestions, signatures, navigation, and live diagnostics using an installed JDK. [Java editing guide](docs/USAGE.md#java-suggestions-and-diagnostics) · [Performance measurements](PERFORMANCE.md#smart-java)
- Added a first-launch introduction, static setup for reduced motion, and a Replay Intro action in Preferences. Setup reuses the four existing workspaces and local language starters. [First-launch guide](docs/USAGE.md#first-launch) · [Playback measurements](PERFORMANCE.md#first-launch-and-onboarding)
- Added Learning Lens for recognized C compiler errors. Open an explanation from Problems, jump to the corresponding source highlight, revisit the explanation after a meaningful retry, and see when a successful compile resolves the error. Ion keeps the original compiler message and lets you turn the Lens off. [Candidate notes](docs/releases/0.9.5.md) · [Performance measurements](PERFORMANCE.md#learning-lens)
- Expanded the offline Learning Marketplace to 19 packs and 162 lessons. Added practice exercises with sample tests for supported languages and refined reviewed diagnostic explanations for C, C++, Java, Python, and JavaScript. [Learning packs](docs/LEARNING_PACKS.md)
- Added a general-purpose Terminal alongside the Run Console. Verified zsh on macOS and Command Prompt on hosted Windows x64 before Learning Lens. Shell sessions start on demand and keep running when you hide the panel. [Terminal measurements](PERFORMANCE.md#integrated-terminal-on-macos)
- Added explicit multi-file C and C++ builds and launchers for offline Windows Maven and Gradle projects with local toolchains and dependencies. Hardened Windows file saves, recovery, and Open With handling. [Windows verification](WINDOWS_RELEASE_READINESS.md)

## 0.9.4 public preview

- Added a Windows x64 installer target and Windows-specific toolchain discovery, line input, and process cleanup. [Platform comparison](docs/windows/FEATURE_PARITY.md) · [Native CI](https://github.com/Vaddi-Srisanth/Ion_IDE/actions/workflows/desktop-build.yml)
- Hardened the macOS terminal helper against losing unread output when a short program exits.
- Added an Updates panel for checking GitHub Releases, verifying installer downloads, and revealing the downloaded file. Checking at launch is opt-in.
- Updated the bundled DOMPurify sanitizer to 3.4.17 and included the Monaco and DOMPurify notices in production builds.
- Updated Welcome to describe the local runner accurately. Added installer, development, testing, and security reporting instructions. [Public release and downloads](https://github.com/Vaddi-Srisanth/Ion_IDE/releases/tag/v0.9.4) · [Release notes](docs/releases/0.9.4.md)

## 0.9.4 editor reliability

- Added on-demand Search in Files with grouped matches, jump to line, and cancellation.
- Added a paged read-only view for large UTF-8 source files and strengthened Save As and local profile handling.
- Reduced measured peak macOS attributed footprint in the mixed document workload while retaining the bounded editor model cache. Whole-process-tree summed RSS rose in the same peak workload. [Measurements](PERFORMANCE.md#094-editor-reliability-and-workspace-search)

## 0.9.0 guided practice

- Added a filterable catalog of 27 offline challenges, with statements, examples, and 108 sample tests. Users can start or resume solutions in five languages and save separate attempts. [Implementation and measurements](PERFORMANCE.md#090-guided-practice)

## 0.8.0 Learning Marketplace

- Added 11 individually installable offline language packs and validated imports. Learn opens on Topics and allows the user to select an installed language. [Implementation and measurements](PERFORMANCE.md#080-learning-marketplace)

## 0.7.1 Markdown preview

- Added Source, Preview, and resizable live Split View for Markdown. Preview reads the current buffer and resolves approved workspace images and links. [Implementation and measurements](PERFORMANCE.md#071-offline-markdown-preview)

## 0.7.0 Jupyter notebooks

- Added local notebook tabs, cell editing, saved outputs, metadata, and optional execution through a local Python kernel. [Implementation and measurements](PERFORMANCE.md#070-macos-offline-notebook-support)

## 0.6.4 editor residency

- Bounded live Monaco models and measured repeated large-file opens and closes on macOS. [Implementation and measurements](PERFORMANCE.md#064-macos-large-file-reopen-memory)

## 0.6.3 macOS startup and memory

- Investigated slow first launch and compared active editor and viewer memory in packaged macOS builds. [Measurements](PERFORMANCE.md#063-macos-editor-and-viewer-memory)

## 0.6.2 and 0.6.1 stabilization

- Verified local recovery and file conflict handling, editor keyboard navigation, interactive runs in five languages, and mounted Apple Silicon packages. [Release evidence](RELEASE_CHECKLIST.md)

## Earlier milestones

- Built the local editing and C runner foundation, C learning and diagnostics, project plans and verification, theme customization, read-only document viewers, and the interactive Run Console. [Roadmap](ROADMAP.md) · [Performance history](PERFORMANCE.md)
